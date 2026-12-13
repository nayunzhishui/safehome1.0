"""Researcher evidence workbench with scoped reads and recoverable drafts."""

from __future__ import annotations

from database import (
    get_connection,
    json_dumps,
    json_loads,
    new_id,
    now_iso,
    row_to_dict,
    write_audit_log,
)
from services.therapeutic_assessment_evidence_service import (
    EVIDENCE_SCOPES,
    _assert_evidence_available,
    _present as present_evidence,
    _visible_scopes,
    summarize_evidence,
)
from services.therapeutic_assessment_service import (
    TherapeuticAssessmentError,
    _assert_researcher,
    _case_row,
    _formal_actor,
    _idempotency,
    _lock_actor,
    _present_case,
)


ALLOWED_KINDS = {"O", "P", "H", "U"}
ALLOWED_REVIEW_STATUSES = {
    "recorded",
    "candidate",
    "draft",
    "human_reviewed",
    "changes_requested",
    "participant_checked",
}
ALLOWED_VISIBILITY = EVIDENCE_SCOPES


def _filters(query: dict) -> dict:
    kind = str(query.get("kind") or "").upper()
    review_status = str(query.get("review_status") or "")
    visibility = str(query.get("visibility") or "")
    if kind and kind not in ALLOWED_KINDS:
        raise TherapeuticAssessmentError("validation_error", "kind过滤条件无效。")
    if review_status and review_status not in ALLOWED_REVIEW_STATUSES:
        raise TherapeuticAssessmentError("validation_error", "review_status过滤条件无效。")
    if visibility and visibility not in ALLOWED_VISIBILITY:
        raise TherapeuticAssessmentError("validation_error", "visibility过滤条件无效。")
    return {"kind": kind, "review_status": review_status, "visibility": visibility}


def _page(query: dict) -> tuple[int, int]:
    try:
        page = int(query.get("page") or 1)
        page_size = int(query.get("page_size") or 10)
    except (TypeError, ValueError) as exc:
        raise TherapeuticAssessmentError("validation_error", "分页参数必须为整数。") from exc
    if page < 1 or page_size < 1 or page_size > 50:
        raise TherapeuticAssessmentError("validation_error", "分页参数超出允许范围。")
    return page, page_size


def _present_draft(row: dict | None, case_id: str, researcher_id: str) -> dict:
    if row is None:
        return {
            "id": None,
            "case_id": case_id,
            "researcher_user_id": researcher_id,
            "internal_notes": "",
            "participant_visible_draft": "",
            "filters": {},
            "selected_evidence_id": None,
            "version": 0,
            "updated_at": None,
        }
    item = dict(row)
    item["filters"] = json_loads(item.pop("filters_json", None), {})
    return item


def _evidence_page(conn, case_id: str, actor: dict, filters: dict, offset: int, size: int):
    # Summaries cover every authorized item, independently of filters or page.
    # Fetch source metadata once; only load the actual text of the requested page.
    metadata = conn.execute(
        """
        SELECT id, kind, review_status, visibility_scope_json, uncertainty_type,
               source_ref, supporting_evidence_json
        FROM therapeutic_assessment_evidence_items WHERE case_id = ?
        ORDER BY observed_at DESC, created_at DESC, id DESC
        """,
        (case_id,),
    ).fetchall()
    summary_items = []
    matching = []
    for row in metadata:
        scopes = _visible_scopes(actor, row)
        if not scopes:
            continue
        item = row_to_dict(row)
        item["supporting_evidence"] = json_loads(item.pop("supporting_evidence_json"), [])
        summary_items.append(item)
        if filters["kind"] and item["kind"] != filters["kind"]:
            continue
        if filters["review_status"] and item["review_status"] != filters["review_status"]:
            continue
        if filters["visibility"] and filters["visibility"] not in scopes:
            continue
        matching.append(item["id"])

    page_ids = matching[offset:offset + size]
    rows = []
    if page_ids:
        slots = ", ".join("?" for _ in page_ids)
        page_rows = conn.execute(
            f"""SELECT * FROM therapeutic_assessment_evidence_items
                WHERE case_id = ? AND id IN ({slots})
                ORDER BY observed_at DESC, created_at DESC, id DESC""",
            (case_id, *page_ids),
        ).fetchall()
        rows = [row_to_dict(row) for row in page_rows if _visible_scopes(actor, row)]
    return rows, len(matching), summary_items


def get_workbench(actor: dict, case_id: str, query: dict) -> dict:
    actor = _formal_actor(actor)
    filters = _filters(query)
    page, page_size = _page(query)
    offset = (page - 1) * page_size

    with get_connection() as conn:
        case = _case_row(conn, case_id)
        _assert_researcher(conn, actor, case)
        _assert_evidence_available(conn, actor, case)
        rows, total, summary_items = _evidence_page(conn, case_id, actor, filters, offset, page_size)
        draft = conn.execute(
            """
            SELECT * FROM therapeutic_assessment_researcher_workbench_drafts
            WHERE case_id = ? AND researcher_user_id = ?
            """,
            (case_id, str(actor["id"])),
        ).fetchone()
        draft_data = _present_draft(row_to_dict(draft), case_id, str(actor["id"]))
        selected = draft_data["selected_evidence_id"]
        if selected and not any(item["id"] == selected for item in summary_items):
            draft_data["selected_evidence_id"] = None
        write_audit_log(
            conn,
            "therapeutic_assessment_workbench_viewed",
            str(actor["id"]),
            "therapeutic_assessment_case",
            case_id,
            {"page": page, "page_size": page_size, "filters": filters, "returned": len(rows)},
        )
        conn.commit()
        return {
            "case": _present_case(conn, case, actor),
            "evidence_items": [present_evidence(row) for row in rows],
            "evidence_total": total,
            "evidence_summary": summarize_evidence(summary_items),
            "page": page,
            "page_size": page_size,
            "has_more": offset + len(rows) < total,
            "filters": filters,
            "draft": draft_data,
        }


def save_workbench_draft(actor: dict, case_id: str, payload: dict, idempotency_key: str) -> dict:
    actor = _formal_actor(actor)
    key = _idempotency(idempotency_key)
    expected_version = payload.get("expected_version")
    if type(expected_version) is not int or expected_version < 0:
        raise TherapeuticAssessmentError("validation_error", "expected_version必须为非负整数。")
    internal_notes = str(payload.get("internal_notes") or "").strip()
    participant_visible = str(payload.get("participant_visible_draft") or "").strip()
    if len(internal_notes) > 12000 or len(participant_visible) > 6000:
        raise TherapeuticAssessmentError("validation_error", "工作台草稿长度超出允许范围。")
    filters = _filters(payload.get("filters") if isinstance(payload.get("filters"), dict) else {})
    selected_evidence_id = str(payload.get("selected_evidence_id") or "").strip() or None
    actor_id = str(actor["id"])
    timestamp = now_iso()

    with get_connection() as conn:
        _lock_actor(conn, actor)
        case = _case_row(conn, case_id, for_update=True)
        _assert_researcher(conn, actor, case)
        _assert_evidence_available(conn, actor, case, writing=True)
        from services.therapeutic_assessment_competency_service import (
            assert_task_authorized,
        )

        assert_task_authorized(conn, actor, case, "workbench_draft")
        if selected_evidence_id:
            belongs = conn.execute(
                """SELECT kind, review_status, visibility_scope_json FROM therapeutic_assessment_evidence_items
                   WHERE id = ? AND case_id = ?""",
                (selected_evidence_id, case_id),
            ).fetchone()
            if belongs is None or not _visible_scopes(actor, belongs):
                raise TherapeuticAssessmentError("validation_error", "所选证据不属于当前记录。")
        prior_event = conn.execute(
            """
            SELECT d.*, e.result_version FROM therapeutic_assessment_researcher_workbench_draft_events e
            JOIN therapeutic_assessment_researcher_workbench_drafts d ON d.id = e.draft_id
            WHERE e.researcher_user_id = ? AND e.idempotency_key = ?
            """,
            (actor_id, key),
        ).fetchone()
        if prior_event is not None:
            prior = row_to_dict(prior_event)
            result_version = prior.pop("result_version")
            saved = _present_draft(prior, case_id, actor_id)
            # Events deliberately contain no historical note text. Never attribute
            # a newer draft to an old retry just because the draft id is stable.
            if (
                saved["case_id"] != case_id
                or saved["researcher_user_id"] != actor_id
                or result_version != expected_version + 1
                or saved["version"] != result_version
                or saved["internal_notes"] != internal_notes
                or saved["participant_visible_draft"] != participant_visible
                or saved["filters"] != filters
                or saved["selected_evidence_id"] != selected_evidence_id
            ):
                raise TherapeuticAssessmentError("idempotency_conflict", "该提交标识已用于其它记录。", 409)
            return saved
        current = conn.execute(
            """
            SELECT * FROM therapeutic_assessment_researcher_workbench_drafts
            WHERE case_id = ? AND researcher_user_id = ?
            """,
            (case_id, actor_id),
        ).fetchone()
        if current is None:
            if expected_version != 0:
                raise TherapeuticAssessmentError("version_conflict", "工作台草稿已变化，请刷新后重试。", 409)
            draft_id = new_id("ta_workbench_draft")
            result_version = 1
            conn.execute(
                """
                INSERT INTO therapeutic_assessment_researcher_workbench_drafts (
                    id, case_id, researcher_user_id, internal_notes,
                    participant_visible_draft, filters_json, selected_evidence_id,
                    version, created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
                """,
                (
                    draft_id,
                    case_id,
                    actor_id,
                    internal_notes,
                    participant_visible,
                    json_dumps(filters),
                    selected_evidence_id,
                    timestamp,
                    timestamp,
                ),
            )
        else:
            current_dict = row_to_dict(current)
            if int(current_dict["version"]) != expected_version:
                raise TherapeuticAssessmentError("version_conflict", "工作台草稿已变化，请刷新后重试。", 409)
            draft_id = str(current_dict["id"])
            result_version = expected_version + 1
            cursor = conn.execute(
                """
                UPDATE therapeutic_assessment_researcher_workbench_drafts
                SET internal_notes = ?, participant_visible_draft = ?, filters_json = ?,
                    selected_evidence_id = ?, version = version + 1, updated_at = ?
                WHERE id = ? AND version = ?
                """,
                (
                    internal_notes,
                    participant_visible,
                    json_dumps(filters),
                    selected_evidence_id,
                    timestamp,
                    draft_id,
                    expected_version,
                ),
            )
            if cursor.rowcount != 1:
                raise TherapeuticAssessmentError("version_conflict", "工作台草稿已变化，请刷新后重试。", 409)
        conn.execute(
            """
            INSERT INTO therapeutic_assessment_researcher_workbench_draft_events (
                id, draft_id, researcher_user_id, result_version, idempotency_key, created_at
            ) VALUES (?, ?, ?, ?, ?, ?)
            """,
            (new_id("ta_workbench_event"), draft_id, actor_id, result_version, key, timestamp),
        )
        write_audit_log(
            conn,
            "therapeutic_assessment_workbench_draft_saved",
            actor_id,
            "therapeutic_assessment_case",
            case_id,
            {
                "draft_id": draft_id,
                "version": result_version,
                "internal_length": len(internal_notes),
                "participant_visible_length": len(participant_visible),
            },
        )
        saved = conn.execute(
            "SELECT * FROM therapeutic_assessment_researcher_workbench_drafts WHERE id = ?",
            (draft_id,),
        ).fetchone()
        conn.commit()
        return _present_draft(row_to_dict(saved), case_id, actor_id)
