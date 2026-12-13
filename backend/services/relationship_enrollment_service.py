"""Enrollment module for relationship-pilot participation and dossier access."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

from database import get_connection, json_dumps, json_loads, load_content_json, new_id, now_iso, row_to_dict, rows_to_dicts, write_audit_log
from services.assessment_profile_service import ProfilePositionUnavailable, build_assessment_profile_position
from services.research_access_service import sees_all_participants
from services.showcase_access_service import allow_showcase_program_participation


RELATIONSHIP_WORKSHEET_IDS = {
    "regulatory_focus_relationship_18",
    "micro_ysq_relationship_18",
    "relationship_initiation_intention_action",
}
SENTENCE_CONTEXTS = {"表白", "争吵", "冷战", "靠近", "边界表达", "被拒绝", "真实表达"}
REPORT_VERSION = "2026.07-relationship-screening-v1"
BOUNDARY = "本报告用于关系体验的阶段性自我观察、访谈准备和项目任务选择，不构成诊断、筛查、人格标签、关系能力评价或疗效证明。"
RESEARCH_ROLES = {"researcher", "admin", "supervisor"}


@dataclass(frozen=True)
class ServiceResult:
    data: Any
    status: int = 200


class RelationshipPilotError(Exception):
    def __init__(self, code: str, message: str, status: int = 400, details: dict | None = None):
        super().__init__(message)
        self.code = code
        self.message = message
        self.status = status
        self.details = details or {}


def worksheet(worksheet_id: str) -> dict | None:
    for item in load_content_json("assessment_worksheets.json").get("worksheets", []):
        if item.get("id") == worksheet_id:
            return item
    return None


def expand_enrollment(item: dict) -> dict:
    item["dimensions"] = json_loads(item.get("dimensions_json"), [])
    item["radar_features"] = json_loads(item.get("radar_features_json"), [])
    item["profile"] = json_loads(item.get("profile_json"), {})
    return item


def expand_report(item: dict) -> dict:
    item["report"] = json_loads(item.get("report_json"), {})
    return item


def expand_task(item: dict, include_sensitive: bool = True) -> dict:
    item["drawing_data"] = json_loads(item.get("drawing_data_json"), {}) if include_sensitive else {}
    item["answers"] = json_loads(item.get("answers_json"), {}) if include_sensitive else {}
    return item


def minimize_claimable_enrollment(item: dict) -> dict:
    """Return queue metadata without profile, report or task material."""

    minimized = {
        key: item.get(key)
        for key in ("id", "nickname", "status", "review_status", "created_at", "updated_at")
        if key in item
    }
    return {
        **minimized,
        "scope_status": "claimable",
        "profile": {},
        "dimensions": [],
        "radar_features": [],
    }


def own_or_researcher(actor: dict, user_id: str) -> bool:
    return actor.get("role") in RESEARCH_ROLES or str(actor.get("id")) == str(user_id)


def enrollment_by_id(conn, enrollment_id: str) -> dict | None:
    row = conn.execute("SELECT * FROM relationship_pilot_enrollments WHERE id = ?", (enrollment_id,)).fetchone()
    return row_to_dict(row)


def ensure_researcher_assignment(conn, actor: dict, enrollment: dict) -> dict:
    """Require an explicit assignment for cross-participant research writes."""

    if actor.get("role") == "admin":
        return enrollment
    if actor.get("role") not in {"researcher", "supervisor"}:
        return enrollment
    ensure_researcher_access(actor, enrollment, conn=conn)
    return enrollment


def ensure_researcher_access(actor: dict, enrollment: dict, *, conn=None) -> None:
    if actor.get("role") not in RESEARCH_ROLES:
        return
    from services.research_access_service import ResearchAccessError, require_object_scope

    try:
        if conn is not None:
            require_object_scope(conn, actor, enrollment, "research.participant.read")
            return
        with get_connection() as access_conn:
            require_object_scope(access_conn, actor, enrollment, "research.participant.read")
    except ResearchAccessError as exc:
        raise RelationshipPilotError(exc.code, exc.message, exc.status, exc.details) from exc


def dimension_lookup(dimensions: list[dict]) -> dict[str, float]:
    result = {}
    for row in dimensions:
        key = row.get("key") or row.get("code")
        score = row.get("score")
        if key and isinstance(score, (int, float)):
            result[str(key)] = float(score)
    return result


def four_layer_profile(enrollment: dict, rounds_count: int = 1, changes: list[dict] | None = None) -> dict:
    expanded = expand_enrollment(dict(enrollment))
    dimensions = dimension_lookup(expanded["dimensions"])
    profile_name = expanded["profile"].get("profile_name") or "阶段性关系探索位置"
    tensions = []
    if "BI" in dimensions and "RAP" in dimensions and dimensions["BI"] - dimensions["RAP"] >= 0.5:
        tensions.append("行动意愿高于近期实际尝试，可能适合讨论怎样把意愿拆成更小行动。")
    if "THREAT" in dimensions and "BENEFIT" in dimensions and dimensions["THREAT"] > dimensions["BENEFIT"]:
        tensions.append("担心线索与靠近期待同时存在，可能需要兼顾安全感与探索节奏。")
    if not tensions:
        tensions.append("本次未发现需要突出命名的分数张力，仍可结合现实事件继续观察。")
    mechanisms = []
    if "PBC" in dimensions:
        mechanisms.append("行动可控感可能影响把关系意愿转为实际尝试；这只是访谈假设，需要由用户经验核对。")
    if "EMS_M" in dimensions:
        mechanisms.append("关系担心线索可能与安全感和行动节奏有关；不能据此推断人格或因果。")
    if not mechanisms:
        mechanisms.append("当前机制线索不足，不自动推断深层原因。")
    return {
        "basic": {"stage_name": profile_name, "dimensions": expanded["dimensions"], "description": "基础画像描述本次群体相对位置和核心维度。"},
        "tension": {"clues": tensions, "status": "exploratory"},
        "mechanism": {"hypotheses": mechanisms, "status": "requires_user_and_researcher_review"},
        "dynamic": {"rounds_count": rounds_count, "changes": changes or [], "description": "动态画像只记录多次变化，不构成疗效证明。"},
    }


def public_report_payload(item: dict) -> dict:
    report = item.get("report") or {}
    return {
        "title": report.get("title"),
        "status": item.get("status"),
        "version": report.get("version") or item.get("version"),
        "generated_at": report.get("generated_at"),
        "confirmed_at": item.get("confirmed_at"),
        "sent_at": item.get("sent_at"),
        "profile_name": report.get("profile_name"),
        "profile_description": report.get("profile_description"),
        "confidence": report.get("confidence"),
        "interpretation_status": report.get("interpretation_status"),
        "dimensions": report.get("dimensions", []),
        "personalized_interpretation": report.get("personalized_interpretation"),
        "suggested_assessment_questions": report.get("suggested_assessment_questions", []),
        "recommended_project_tasks": report.get("recommended_project_tasks", []),
        "four_layer_profile": report.get("four_layer_profile", {}),
        "boundary_notice": report.get("boundary_notice") or BOUNDARY,
    }


def create_enrollment(actor: dict, payload: dict) -> ServiceResult:
    if (
        actor.get("role") not in {"parent", "student", "researcher", "supervisor", "admin"}
        and not allow_showcase_program_participation()
    ):
        raise RelationshipPilotError("forbidden", "请先登录后再开启关系探索与成长记录。", 403)
    if payload.get("research_consent") is not True:
        raise RelationshipPilotError("consent_required", "参加第二阶段前需要明确同意研究用途说明。")
    user_id = str(actor["id"])
    requested_result_id = str(payload.get("assessment_result_id") or "").strip()
    with get_connection() as conn:
        where = ["user_id = ?", f"worksheet_id IN ({','.join('?' for _ in RELATIONSHIP_WORKSHEET_IDS)})"]
        params = [user_id, *sorted(RELATIONSHIP_WORKSHEET_IDS)]
        if requested_result_id:
            where.append("id = ?")
            params.append(requested_result_id)
        row = conn.execute(
            f"SELECT * FROM assessment_results WHERE {' AND '.join(where)} ORDER BY created_at DESC LIMIT 1",
            params,
        ).fetchone()
        if row is None:
            raise RelationshipPilotError("assessment_required", "需先完成一份亲密关系试点测一测。", 409)
        result = row_to_dict(row)
        existing = conn.execute(
            "SELECT * FROM relationship_pilot_enrollments WHERE assessment_result_id = ?",
            (result["id"],),
        ).fetchone()
        if existing:
            existing_item = row_to_dict(existing)
            if str(existing_item["user_id"]) != user_id:
                raise RelationshipPilotError("association_conflict", "该测评结果已关联其他报名记录。", 409)
            expanded_existing = expand_enrollment(existing_item)
            expanded_existing.pop("assigned_researcher_id", None)
            return ServiceResult(expanded_existing)

        worksheet_item = worksheet(result["worksheet_id"])
        if not worksheet_item:
            raise RelationshipPilotError("worksheet_unavailable", "测评内容暂不可用。", 409)
        result["answers"] = json_loads(result.get("answers_json"), [])
        scores = json_loads(result.get("scores_json"), {})
        try:
            profile = build_assessment_profile_position(result, worksheet_item)
        except ProfilePositionUnavailable as exc:
            raise RelationshipPilotError("profile_unavailable", exc.reason, 409) from exc
        selected = next(
            (cluster for cluster in profile.get("clusters", []) if cluster.get("cluster_id") == profile.get("position", {}).get("cluster_id")),
            {},
        )
        dimensions = scores.get("dimensions", [])
        radar_features = [
            {"code": item.get("code"), "z_score": selected.get("dimension_z", {}).get(item.get("code"))}
            for item in profile.get("radar_support", {}).get("dimensions", [])
            if isinstance(selected.get("dimension_z", {}).get(item.get("code")), (int, float))
        ]
        review_status = "pending_review" if worksheet_item.get("review_status") != "approved" or not profile.get("position", {}).get("can_use_interpretation") else "ready"
        enrollment_id = new_id("rel_enroll")
        timestamp = now_iso()
        profile_snapshot = {
            "model_id": profile.get("model_id"),
            "cluster_id": profile.get("position", {}).get("cluster_id"),
            "profile_name": profile.get("position", {}).get("display_name") or profile.get("position", {}).get("profile_name"),
            "profile_description": profile.get("explanation"),
            "confidence": profile.get("position", {}).get("confidence"),
            "interpretation_status": profile.get("position", {}).get("interpretation_status"),
            "suggested_assessment_questions": profile.get("suggested_assessment_questions", []),
            "recommended_project_tasks": profile.get("recommended_project_tasks", []),
            "boundary_notice": profile.get("boundary_notice") or BOUNDARY,
        }
        try:
            conn.execute(
                """
                INSERT INTO relationship_pilot_enrollments (
                    id, user_id, assessment_result_id, worksheet_id, profile_model_id, profile_cluster_id,
                    dimensions_json, radar_features_json, profile_json, consent_scope, status, review_status,
                    created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'enrolled', ?, ?, ?)
                """,
                (
                    enrollment_id, user_id, result["id"], result["worksheet_id"], profile.get("model_id"),
                    profile.get("position", {}).get("cluster_id"), json_dumps(dimensions), json_dumps(radar_features),
                    json_dumps(profile_snapshot), "relationship_pilot_stage2_v1", review_status, timestamp, timestamp,
                ),
            )
        except Exception:
            existing = conn.execute(
                "SELECT * FROM relationship_pilot_enrollments WHERE assessment_result_id = ?",
                (result["id"],),
            ).fetchone()
            if existing:
                expanded_existing = expand_enrollment(row_to_dict(existing))
                expanded_existing.pop("assigned_researcher_id", None)
                return ServiceResult(expanded_existing)
            raise
        write_audit_log(conn, "relationship_enrollment_created", user_id, "relationship_pilot_enrollment", enrollment_id, {"assessment_result_id": result["id"], "consent_scope": "relationship_pilot_stage2_v1"})
        conn.commit()
        created = conn.execute("SELECT * FROM relationship_pilot_enrollments WHERE id = ?", (enrollment_id,)).fetchone()
    created_item = expand_enrollment(row_to_dict(created))
    created_item.pop("assigned_researcher_id", None)
    return ServiceResult(created_item, 201)


def list_enrollments(actor: dict) -> ServiceResult:
    sees_all = sees_all_participants(actor)
    if sees_all:
        where = ""
        params = []
    elif actor.get("role") == "researcher":
        where = """
        WHERE (
            (e.assigned_researcher_id IS NULL AND e.status IN ('enrolled', 'active'))
            OR e.assigned_researcher_id = ?
            OR EXISTS (
                SELECT 1 FROM research_scope_assignments a
                WHERE a.enrollment_id = e.id AND a.actor_id = ?
                  AND a.assignment_role = 'researcher' AND a.status = 'active'
            )
        )
        """
        params = [actor["id"], actor["id"]]
    elif actor.get("role") == "supervisor":
        where = """
        WHERE EXISTS (
            SELECT 1 FROM research_scope_assignments a
            WHERE a.enrollment_id = e.id AND a.actor_id = ?
              AND a.assignment_role = 'supervisor' AND a.status = 'active'
        )
        """
        params = [actor["id"]]
    else:
        where = "WHERE user_id = ?"
        params = [actor["id"]]
    with get_connection() as conn:
        rows = conn.execute(
            f"""
            SELECT e.*,
                   (SELECT id FROM relationship_screening_reports r WHERE r.enrollment_id = e.id ORDER BY created_at DESC LIMIT 1) AS report_id,
                   (SELECT status FROM relationship_screening_reports r WHERE r.enrollment_id = e.id ORDER BY created_at DESC LIMIT 1) AS report_status,
                   (SELECT COUNT(*) FROM relationship_pilot_tasks t WHERE t.enrollment_id = e.id) AS tasks_count
            FROM relationship_pilot_enrollments e {where}
            ORDER BY e.created_at DESC
            """,
            params,
        ).fetchall()
    items = [expand_enrollment(item) for item in rows_to_dicts(rows)]
    if actor.get("role") == "researcher" and not sees_all:
        items = [
            item
            if str(item.get("assigned_researcher_id") or "") == str(actor["id"])
            else minimize_claimable_enrollment(item)
            for item in items
        ]
    if actor.get("role") not in RESEARCH_ROLES:
        for item in items:
            item.pop("assigned_researcher_id", None)
    return ServiceResult({"items": items, "count": len(items)})


def get_enrollment(actor: dict, enrollment_id: str) -> ServiceResult:
    with get_connection() as conn:
        item = enrollment_by_id(conn, enrollment_id)
        if not item:
            raise RelationshipPilotError("not_found", "没有找到报名记录。", 404)
        if not own_or_researcher(actor, item["user_id"]):
            raise RelationshipPilotError("not_found", "没有找到可访问的报名记录。", 404)
        ensure_researcher_access(actor, item)
        tasks = rows_to_dicts(conn.execute("SELECT * FROM relationship_pilot_tasks WHERE enrollment_id = ? ORDER BY created_at", (enrollment_id,)).fetchall())
        reports = rows_to_dicts(conn.execute("SELECT id, status, version, created_at, confirmed_at FROM relationship_screening_reports WHERE enrollment_id = ? ORDER BY created_at DESC", (enrollment_id,)).fetchall())
        notes = []
        if actor.get("role") in RESEARCH_ROLES:
            notes = rows_to_dicts(conn.execute("SELECT * FROM relationship_research_notes WHERE enrollment_id = ? ORDER BY created_at", (enrollment_id,)).fetchall())
        write_audit_log(conn, "relationship_enrollment_viewed", actor["id"], "relationship_pilot_enrollment", enrollment_id, {"role": actor.get("role"), "contains_sensitive_material": bool(tasks)})
        conn.commit()
    expanded = expand_enrollment(item)
    if actor.get("role") not in RESEARCH_ROLES:
        expanded.pop("assigned_researcher_id", None)
    expanded["tasks"] = [expand_task(task) for task in tasks]
    expanded["reports"] = reports
    expanded["research_notes"] = notes
    return ServiceResult(expanded)
