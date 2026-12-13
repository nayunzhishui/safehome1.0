"""Structured course content and progress endpoints."""

import json

from flask import Blueprint, current_app, make_response, request

from database import ensure_user, get_connection, json_loads, load_content_json, new_id, now_iso, row_to_dict
from routes.auth_utils import AuthError, auth_error_response, get_current_actor, require_role, resolve_actor_user_id
from routes.utils import fail, ok, parse_bool, parse_int
from services.commerce_service import has_entitlement
from services.media_url_service import enrich_course_sections_media
from services.content_catalog_service import course_available, production_course_mode
from services.release_gate_service import content_release_gate


bp = Blueprint("courses", __name__, url_prefix="/api/courses")
APPROVED_REVIEW_STATUSES = {"production_approved"}


def _load_courses_payload() -> dict:
    return load_content_json("courses.json")


def _course_summary(course: dict) -> dict:
    sections = course.get("sections") or []
    return {
        "id": course.get("id"),
        "title": course.get("title"),
        "theme": course.get("theme"),
        "scene": course.get("scene"),
        "duration_minutes": course.get("duration_minutes"),
        "course_kind": course.get("course_kind") or "text_guide",
        "section_count": len(sections),
        "section_ids": [s.get("id") or "" for s in sections],
        "first_section_title": (sections or [{}])[0].get("title"),
        "curriculum_node": course.get("curriculum_node"),
        "learning_objectives": course.get("learning_objectives", []),
        "review_status": course.get("review_status"),
        "relation_to_cards_or_programs": course.get("relation_to_cards_or_programs", []),
        "boundary_notice": course.get("boundary_notice"),
    }


def _is_course_available(course: dict) -> bool:
    return course_available(course)


def _reviewer_preview_requested() -> tuple[bool, object | None]:
    if not parse_bool(request.args.get("include_unapproved"), False):
        return False, None
    try:
        require_role("researcher", "supervisor", "admin")
    except AuthError as exc:
        return False, auth_error_response(exc)
    # 生产站点不提供草案审校通道，显式预览也不能越过正式发布门禁。
    return not production_course_mode(), None


def _available_pathways(payload: dict) -> list[dict]:
    available_ids = {
        item.get("id")
        for item in payload.get("courses", [])
        if _is_course_available(item)
    }
    pathways = []
    for pathway in payload.get("pathways", []):
        if not content_release_gate(pathway)["allowed"] or (
            production_course_mode() and pathway.get("review_status") not in APPROVED_REVIEW_STATUSES
        ):
            continue
        nodes = []
        for node in pathway.get("nodes", []):
            course_ids = [course_id for course_id in node.get("course_ids", []) if course_id in available_ids]
            if course_ids:
                nodes.append({**node, "course_ids": course_ids})
        if nodes:
            pathways.append({**pathway, "nodes": nodes})
    return pathways


@bp.get("")
def list_courses():
    payload = _load_courses_payload()
    include_unapproved, error_response = _reviewer_preview_requested()
    if error_response is not None:
        return error_response
    all_courses = payload.get("courses", [])
    courses = [item for item in all_courses if _is_course_available(item)]
    return ok(
        {
            "version": payload.get("version"),
            "boundary_notice": payload.get("boundary_notice"),
            "pathways": _available_pathways(payload),
            "items": [_course_summary(course) for course in courses],
            "preview_mode": include_unapproved,
            "pending_review_count": sum(1 for item in all_courses if item.get("review_status") not in APPROVED_REVIEW_STATUSES),
        }
    )


@bp.get("/pathways")
def list_course_pathways():
    payload = _load_courses_payload()
    return ok(
        {
            "version": payload.get("version"),
            "boundary_notice": payload.get("boundary_notice"),
            "items": _available_pathways(payload),
        }
    )


@bp.get("/progress")
def list_course_progress():
    try:
        user_id = resolve_actor_user_id(request.args.get("user_id"))
    except AuthError as exc:
        return auth_error_response(exc)
    limit = max(1, min(parse_int(request.args.get("limit"), 100) or 100, 200))
    with get_connection() as conn:
        rows = conn.execute(
            """
            SELECT id, user_id, module_type, source_id, data_json, created_at, updated_at, export_allowed
            FROM (
                SELECT id, user_id, module_type, source_id, data_json, created_at, updated_at, export_allowed,
                       ROW_NUMBER() OVER (
                           PARTITION BY source_id
                           ORDER BY created_at DESC, id DESC
                       ) AS rn
                FROM records
                WHERE user_id = ? AND module_type = 'course_progress'
            ) ranked
            WHERE rn = 1
            ORDER BY created_at DESC, id DESC
            LIMIT ?
            """,
            (user_id, limit),
        ).fetchall()
    items = []
    for row in rows:
        item = row_to_dict(row)
        item["progress"] = json_loads(item.get("data_json"), {})
        items.append(item)
    return ok({"user_id": user_id, "items": items})


@bp.get("/<course_id>/progress")
def get_course_progress(course_id: str):
    try:
        user_id = resolve_actor_user_id(request.args.get("user_id"))
    except AuthError as exc:
        return auth_error_response(exc)
    with get_connection() as conn:
        row = conn.execute(
            """
            SELECT * FROM records
            WHERE user_id = ? AND module_type = 'course_progress' AND source_id = ?
            ORDER BY created_at DESC LIMIT 1
            """,
            (user_id, course_id),
        ).fetchone()
    if not row:
        return ok({"user_id": user_id, "course_id": course_id, "progress": None})
    item = row_to_dict(row)
    item["progress"] = json_loads(item.get("data_json"), {})
    return ok({"user_id": user_id, "course_id": course_id, "record": item, "progress": item["progress"]})


@bp.post("/<course_id>/progress")
def save_course_progress(course_id: str):
    body = request.get_json(silent=True) or {}
    try:
        user_id = resolve_actor_user_id(payload=body)
    except AuthError as exc:
        return auth_error_response(exc)
    courses_payload = _load_courses_payload()
    course = next((item for item in courses_payload.get("courses", []) if item.get("id") == course_id and _is_course_available(item)), None)
    if not course:
        return fail("not_found", "未找到对应课程内容。", status=404)
    status = str(body.get("status") or "in_progress")
    if status not in {"in_progress", "completed", "skipped"}:
        return fail("invalid_course_progress_status", "课程进度状态不在允许范围内。", status=400)
    completed_sections = parse_int(body.get("completed_section_count"), None)
    if completed_sections is None:
        return fail("invalid_completed_section_count", "完成章节数必须是整数。", status=400)
    if not 0 <= completed_sections <= len(course.get("sections", [])):
        return fail("invalid_completed_section_count", "完成章节数不符合课程结构。", status=400)
    raw_check_ids = body.get("knowledge_check_completed_ids", [])
    if not isinstance(raw_check_ids, list):
        return fail("invalid_knowledge_check", "理解检查必须是ID列表。", status=400)
    check_ids = [str(item) for item in raw_check_ids if str(item)]
    valid_check_ids = {str(item.get("id")) for item in course.get("knowledge_checks", []) if isinstance(item, dict)}
    if any(item not in valid_check_ids for item in check_ids):
        return fail("invalid_knowledge_check", "理解检查不属于当前课程版本。", status=400)
    linked_card_id = body.get("linked_card_id")
    if linked_card_id and linked_card_id not in (course.get("relation_to_cards_or_programs") or []):
        return fail("invalid_linked_card", "关联训练卡不属于当前课程。", status=400)
    progress = {
        "course_id": course_id,
        "course_version": courses_payload.get("version"),
        "status": status,
        "completed_section_count": completed_sections,
        "knowledge_check_completed_ids": list(dict.fromkeys(check_ids)),
        "transfer_task_status": str(body.get("transfer_task_status") or "not_started"),
        "linked_card_id": linked_card_id,
        "completion_note": "完成表示已浏览结构内容并尝试理解检查；不代表掌握、疗效或心理状态改善。",
    }
    if progress["transfer_task_status"] not in {"not_started", "planned", "attempted", "skipped"}:
        return fail("invalid_transfer_task_status", "迁移任务状态不在允许范围内。", status=400)
    timestamp = now_iso()
    record_id = new_id("record")
    with get_connection() as conn:
        ensure_user(conn, user_id, body.get("nickname"))
        conn.execute(
            """
            INSERT INTO records (id, user_id, module_type, source_id, data_json, created_at, updated_at, export_allowed)
            VALUES (?, ?, 'course_progress', ?, ?, ?, ?, 0)
            """,
            (record_id, user_id, course_id, json.dumps(progress, ensure_ascii=False), timestamp, timestamp),
        )
        conn.commit()
        row = conn.execute("SELECT * FROM records WHERE id = ?", (record_id,)).fetchone()
    item = row_to_dict(row)
    item["progress"] = progress
    return ok({"record": item, "progress": progress}, status=201)


@bp.get("/<course_id>")
def get_course(course_id: str):
    payload = _load_courses_payload()
    include_unapproved, error_response = _reviewer_preview_requested()
    if error_response is not None:
        return error_response
    for course in payload.get("courses", []):
        if course.get("id") == course_id and _is_course_available(course):
            sections = course.get("sections", [])
            commerce_enabled = current_app.config.get("COMMERCE_ENABLED")
            is_production = production_course_mode()
            if not include_unapproved and (commerce_enabled or is_production) and any(
                section.get("free_preview") is False for section in sections
            ):
                try:
                    actor = get_current_actor(allow_legacy_admin=False)
                except AuthError as exc:
                    return auth_error_response(exc)
                if not (commerce_enabled and actor and has_entitlement(actor["id"], "full_courses")):
                    course = {
                        **course,
                        "sections": [
                            section if section.get("free_preview", index == 0) else
                            {"title": section.get("title"), "free_preview": False}
                            for index, section in enumerate(sections)
                            if commerce_enabled or section.get("free_preview", index == 0)
                        ],
                    }
            course = enrich_course_sections_media(course)
            resp = make_response(ok({"version": payload.get("version"), "course": course, "preview_mode": include_unapproved}))
            if current_app.config.get("MEDIA_CDN_BASE_URL"):
                resp.headers["Cache-Control"] = "private, no-store"
            return resp
    return fail("not_found", "未找到对应课程内容。", status=404)
