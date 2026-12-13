from __future__ import annotations

import hashlib
from datetime import datetime, timedelta, timezone

from database import (
    get_connection,
    json_dumps,
    json_loads,
    load_content_json,
    new_id,
    now_iso,
    row_to_dict,
    rows_to_dicts,
    write_audit_log,
)
from services.message_service import create_message
from services.therapeutic_assessment_service import (
    REVIEW_ROLES,
    TherapeuticAssessmentError,
    _assert_read,
    _case_row,
    _idempotency,
    _formal_actor,
    _lock_actor,
    _page_number,
)


OPEN_REVIEW_STATUSES = {"pending", "in_review"}
OPEN_INCIDENT_STATUSES = {"reported", "independent_review"}


def _policy() -> dict:
    return load_content_json("therapeutic_assessment_quality_policy.json")


def _deadline_key(value: str | None) -> str:
    """Normalize explicit offsets; do not assign a timezone to old local values."""
    raw = str(value or "")
    try:
        instant = datetime.fromisoformat(raw.replace("Z", "+00:00"))
        if instant.tzinfo is not None:
            return instant.astimezone(timezone.utc).isoformat(timespec="microseconds")
    except (ValueError, OverflowError):
        pass
    return raw


def _present_review(row: dict) -> dict:
    item = dict(row)
    item["dimensions"] = json_loads(item.pop("dimensions_json", None), {})
    item["overdue"] = item.get("status") in OPEN_REVIEW_STATUSES and _deadline_key(item.get("due_at")) <= _deadline_key(now_iso())
    return item


def _present_incident(row: dict, actor: dict) -> dict:
    # Project every path, including write receipts and their idempotent replays.
    fields = (
        "id", "case_id", "source_type", "category", "status", "version", "created_at",
        "updated_at", "resolution_action", "resolution_summary", "notification_status", "notified_at",
    )
    item = {key: row[key] for key in fields}
    item["has_feedback"] = bool(row.get("feedback_id"))
    staff = actor.get("role") in REVIEW_ROLES | {"researcher"}
    if staff or row["reporter_user_id"] == str(actor["id"]):
        item.update(description=row["description"], requested_resolution=row["requested_resolution"])
    if staff:
        for key in ("feedback_id", "replacement_feedback_id", "quality_review_id", "analyzed_at"):
            item[key] = row.get(key)
    if actor.get("role") in REVIEW_ROLES:
        analysis = json_loads(row.get("impact_analysis_json"), {})
        # Do not return arbitrary extra keys stored in a historical analysis.
        item["impact_analysis"] = {
            key: analysis[key] for key in (
                "severity", "affected_scope", "affected_participant_count", "immediate_action", "evidence_refs",
            ) if key in analysis
        }
    return item


def _quality_page(params: dict) -> tuple[int, int]:
    # Keep page/page_size for legacy callers; never silently choose between two windows.
    for key in ("limit", "offset", "page", "page_size", "status", "case_id"):
        if hasattr(params, "getlist") and len(params.getlist(key)) > 1:
            raise TherapeuticAssessmentError("validation_error", "请勿重复提供筛选或分页参数。")
    if "limit" in params or "offset" in params:
        if "page" in params or "page_size" in params:
            raise TherapeuticAssessmentError("validation_error", "请只使用一种分页方式。")
        limit = _page_number(params.get("limit", 20), "limit", minimum=1, maximum=100)
        return limit, _page_number(params.get("offset", 0), "offset")
    page = _page_number(params.get("page", 1), "page", minimum=1)
    size = min(100, _page_number(params.get("page_size", 20), "page_size", minimum=1))
    return size, _page_number((page - 1) * size, "offset")


def _quality_case_filter(conn, actor, source, values, tasks):
    """Authorize unique case scopes, never full review or complaint bodies."""
    from services.therapeutic_assessment_competency_service import assert_task_authorized

    cases = conn.execute(
        f"SELECT DISTINCT c.id, c.complexity_scope, c.readiness_level {source}", tuple(values),
    ).fetchall()
    allowed = []
    for case in cases:
        for task in tasks:
            try:
                assert_task_authorized(conn, actor, dict(case), task)
            except TherapeuticAssessmentError as exc:
                if exc.code != "competency_authorization_required":
                    raise
            else:
                allowed.append(case["id"])
                break
    if not allowed:
        return " AND 1 = 0", ()
    return " AND c.id IN (" + ", ".join("?" for _ in allowed) + ")", tuple(allowed)


def _quality_event(
    conn,
    *,
    entity_type: str,
    entity_id: str,
    actor_id: str,
    action: str,
    idempotency_key: str,
    before_version: int | None,
    after_version: int | None,
    metadata: dict,
) -> None:
    conn.execute(
        """
        INSERT INTO therapeutic_assessment_quality_events (
            id, entity_type, entity_id, actor_id, action, before_version,
            after_version, metadata_json, idempotency_key, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            new_id("ta_quality_evt"),
            entity_type,
            entity_id,
            actor_id,
            action,
            before_version,
            after_version,
            json_dumps(metadata),
            idempotency_key,
            now_iso(),
        ),
    )


def quality_runtime_status() -> dict:
    policy = _policy()
    limits = policy["queue_pause"]
    with get_connection() as conn:
        # Reserve the singleton before taking the queue snapshot. This covers
        # first use and prevents a stale reader overwriting a newer decision.
        mysql = getattr(conn, "provider", None) == "mysql"
        reserve = " ON DUPLICATE KEY UPDATE id = id" if mysql else " ON CONFLICT(id) DO NOTHING"
        conn.execute(
            """INSERT INTO therapeutic_assessment_quality_runtime (id, paused, pending_count, overdue_count, policy_version, version, updated_at)
               VALUES ('quality-runtime', 0, 0, 0, ?, 0, ?)""" + reserve,
            (str(policy["version"]), now_iso()),
        )
        lock = " FOR UPDATE" if mysql else ""
        current = conn.execute(
            "SELECT paused, version FROM therapeutic_assessment_quality_runtime WHERE id = 'quality-runtime'" + lock
        ).fetchone()
        timestamp = now_iso()
        now = _deadline_key(timestamp)
        open_rows = conn.execute(
            "SELECT due_at FROM therapeutic_assessment_quality_reviews WHERE status IN ('pending', 'in_review')"
        ).fetchall()
        pending_count = len(open_rows)
        overdue_count = sum(_deadline_key(row["due_at"]) <= now for row in open_rows)
        paused = pending_count >= int(limits["max_pending"]) or overdue_count >= int(limits["max_overdue"])
        reason = "quality_queue_sla_exceeded" if paused else None
        conn.execute(
            """
            UPDATE therapeutic_assessment_quality_runtime
            SET paused = ?, reason = ?, pending_count = ?, overdue_count = ?,
                policy_version = ?, version = version + 1, updated_at = ?
            WHERE id = 'quality-runtime'
            """,
            (int(paused), reason, pending_count, overdue_count, str(policy["version"]), timestamp),
        )
        if current["version"] == 0 or bool(current["paused"]) != paused:
            write_audit_log(
                conn,
                "therapeutic_assessment_quality_runtime_changed",
                None,
                "therapeutic_assessment_quality_runtime",
                "quality-runtime",
                {
                    "paused": paused,
                    "pending_count": pending_count,
                    "overdue_count": overdue_count,
                    "reason": reason,
                },
            )
        conn.commit()
    return {
        "paused": paused,
        "reason": reason,
        "pending_count": pending_count,
        "overdue_count": overdue_count,
        "policy_version": str(policy["version"]),
        "new_case_intake_enabled": not paused,
    }


def assert_new_case_intake_allowed() -> None:
    status = quality_runtime_status()
    if status["paused"]:
        raise TherapeuticAssessmentError(
            "quality_queue_paused",
            "当前人工质量队列已超过承诺时限，新的协作记录暂时暂停进入。",
            503,
            {
                "pending_count": status["pending_count"],
                "overdue_count": status["overdue_count"],
            },
        )


def enqueue_quality_review(conn, feedback: dict, case: dict) -> dict | None:
    existing = conn.execute(
        "SELECT * FROM therapeutic_assessment_quality_reviews WHERE feedback_id = ?",
        (feedback["id"],),
    ).fetchone()
    if existing is not None:
        return _present_review(row_to_dict(existing))
    policy = _policy()
    level = str(case.get("readiness_level") or "L0")
    level_policy = policy["service_levels"].get(level, policy["service_levels"]["L0"])
    sample_rate = float(level_policy["sample_rate"])
    bucket = int(hashlib.sha256(str(feedback["id"]).encode("utf-8")).hexdigest()[:8], 16) / 0xFFFFFFFF
    mandatory = level in {"L2", "L3"}
    if not mandatory and bucket >= sample_rate:
        return None
    timestamp = datetime.now(timezone.utc)
    review_id = new_id("ta_quality_review")
    reason = f"mandatory_{level.lower()}" if mandatory else "deterministic_sample"
    conn.execute(
        """
        INSERT INTO therapeutic_assessment_quality_reviews (
            id, case_id, feedback_id, service_level, sample_reason,
            status, due_at, dimensions_json, version, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, 'pending', ?, '{}', 1, ?, ?)
        """,
        (
            review_id,
            case["id"],
            feedback["id"],
            level,
            reason,
            (timestamp + timedelta(hours=int(level_policy["queue_sla_hours"]))).isoformat(),
            timestamp.isoformat(),
            timestamp.isoformat(),
        ),
    )
    write_audit_log(
        conn,
        "therapeutic_assessment_quality_review_enqueued",
        None,
        "therapeutic_assessment_quality_review",
        review_id,
        {"case_id": case["id"], "feedback_id": feedback["id"], "sample_reason": reason},
    )
    return _present_review(
        row_to_dict(
            conn.execute(
                "SELECT * FROM therapeutic_assessment_quality_reviews WHERE id = ?",
                (review_id,),
            ).fetchone()
        )
    )


def list_quality_queue(actor: dict, params: dict) -> dict:
    actor = _formal_actor(actor)
    if str(actor.get("role") or "") not in REVIEW_ROLES:
        raise TherapeuticAssessmentError("forbidden", "只有督导或管理员可以查看质量队列。", 403)
    limit, offset = _quality_page(params)
    page = offset // limit + 1
    status = str(params.get("status") or "").strip()
    where = []
    values: list[object] = []
    if status:
        if status not in OPEN_REVIEW_STATUSES | {"passed", "remediation_required"}:
            raise TherapeuticAssessmentError("validation_error", "质量复核状态无效。")
        where.append("q.status = ?")
        values.append(status)
    clause = " AND ".join(where) if where else "1 = 1"
    source = f"""FROM therapeutic_assessment_quality_reviews q
                 JOIN therapeutic_assessment_feedback_versions f ON f.id = q.feedback_id AND f.case_id = q.case_id
                 JOIN therapeutic_assessment_cases c ON c.id = q.case_id
                 WHERE {clause}"""
    with get_connection() as conn:
        scope, ids = _quality_case_filter(conn, actor, source, values, ("quality_review",))
        # ISO deadlines may carry different UTC offsets. Sort only the narrow keys
        # by absolute time, then hydrate a single page of question and review text.
        keys = conn.execute(
            f"SELECT q.id, q.status, q.due_at, q.created_at {source}{scope}", (*values, *ids),
        ).fetchall()
        keys = sorted(keys, key=lambda row: (
            row["status"] not in OPEN_REVIEW_STATUSES, _deadline_key(row["due_at"]), row["created_at"], row["id"],
        ))
        total = len(keys)
        page_ids = [row["id"] for row in keys[offset:offset + limit]]
        rows = []
        if page_ids:
            marks = ", ".join("?" for _ in page_ids)
            records = conn.execute(
                f"""SELECT q.*, f.author_id AS feedback_created_by, c.assessment_question, c.participant_user_id
                    {source}{scope} AND q.id IN ({marks})""", (*values, *ids, *page_ids),
            ).fetchall()
            by_id = {row["id"]: dict(row) for row in records}
            rows = [by_id[key] for key in page_ids if key in by_id]
        write_audit_log(
            conn,
            "therapeutic_assessment_quality_queue_viewed",
            str(actor["id"]),
            "therapeutic_assessment_quality_queue",
            "quality-queue",
            {"page": page, "page_size": limit, "offset": offset, "status": status, "count": len(rows)},
        )
        conn.commit()
    return {
        "items": [_present_review(row) for row in rows],
        "total": total,
        "page": page,
        "page_size": limit,
        "limit": limit,
        "offset": offset,
        "runtime": quality_runtime_status(),
        "policy": {
            "version": _policy()["version"],
            "review_dimensions": _policy()["review_dimensions"],
        },
    }


def _version(payload: dict) -> int:
    expected = payload.get("expected_version") if isinstance(payload, dict) else None
    if type(expected) is not int or expected < 1:
        raise TherapeuticAssessmentError("validation_error", "请提供有效的任务版本。")
    return expected


def _receipt_conflict() -> TherapeuticAssessmentError:
    return TherapeuticAssessmentError("idempotency_conflict", "该提交标识已用于其他操作或内容。", 409)


def _receipt(
    conn, actor: dict, key: str, entity_type: str, entity_id: str, action: str, before: int | None,
) -> dict | None:
    # Check after current authorization, not instead of authorization. Existing
    # event rows bind the actor and transition; compare the saved fields below.
    event = conn.execute(
        """SELECT entity_type, entity_id, action, before_version, after_version, metadata_json
           FROM therapeutic_assessment_quality_events WHERE actor_id = ? AND idempotency_key = ?""",
        (str(actor["id"]), key),
    ).fetchone()
    if event is None:
        return None
    if (
        event["entity_type"] != entity_type or event["entity_id"] != entity_id
        or event["action"] != action or event["before_version"] != before
        or event["after_version"] != (before or 0) + 1
    ):
        raise _receipt_conflict()
    try:
        metadata = json_loads(event["metadata_json"], {})
    except (TypeError, ValueError) as exc:
        raise _receipt_conflict() from exc
    if not isinstance(metadata, dict):
        raise _receipt_conflict()
    return metadata


def _review_for_write(conn, actor: dict, review_id: str) -> dict:
    lock = _lock_actor(conn, actor)
    row = conn.execute(
        """
        SELECT q.*, f.author_id AS feedback_created_by, c.complexity_scope, c.readiness_level
        FROM therapeutic_assessment_quality_reviews q
        JOIN therapeutic_assessment_feedback_versions f ON f.id = q.feedback_id AND f.case_id = q.case_id
        JOIN therapeutic_assessment_cases c ON c.id = q.case_id
        WHERE q.id = ?
        """ + lock,
        (review_id,),
    ).fetchone()
    if row is None:
        raise TherapeuticAssessmentError("not_found", "没有找到质量复核任务。", 404)
    from services.therapeutic_assessment_competency_service import assert_task_authorized

    item = row_to_dict(row)
    scope = {
        "id": item["case_id"],
        "complexity_scope": item.pop("complexity_scope"),
        "readiness_level": item.pop("readiness_level"),
    }
    assert_task_authorized(conn, actor, scope, "quality_review")
    if str(item.pop("feedback_created_by")) == str(actor["id"]):
        raise TherapeuticAssessmentError("independent_review_required", "起草者不能最终复核自己的反馈。", 409)
    return item


def _review_after_write(conn, review_id: str) -> dict:
    row = conn.execute(
        "SELECT * FROM therapeutic_assessment_quality_reviews WHERE id = ?", (review_id,),
    ).fetchone()
    return _present_review(row_to_dict(row))


def claim_quality_review(
    actor: dict,
    review_id: str,
    payload: dict,
    idempotency_key: str,
) -> dict:
    actor = _formal_actor(actor)
    key = _idempotency(idempotency_key)
    if str(actor.get("role") or "") not in REVIEW_ROLES:
        raise TherapeuticAssessmentError("forbidden", "只有督导或管理员可以认领质量复核。", 403)
    expected = _version(payload)
    with get_connection() as conn:
        item = _review_for_write(conn, actor, review_id)
        if _receipt(conn, actor, key, "quality_review", review_id, "claimed", expected) is not None:
            if str(item["claimed_by"]) != str(actor["id"]):
                raise _receipt_conflict()
            return _present_review(item)
        if item["status"] != "pending":
            raise TherapeuticAssessmentError("invalid_state", "该质量任务当前不能认领。", 409)
        if expected != int(item["version"]):
            raise TherapeuticAssessmentError("version_conflict", "质量任务已变化，请重新读取。", 409)
        timestamp = now_iso()
        changed = conn.execute(
            """
            UPDATE therapeutic_assessment_quality_reviews
            SET status = 'in_review', claimed_by = ?, claimed_at = ?,
                version = version + 1, updated_at = ?
            WHERE id = ? AND version = ? AND status = 'pending'
            """,
            (str(actor["id"]), timestamp, timestamp, review_id, expected),
        )
        if int(changed.rowcount or 0) != 1:
            raise TherapeuticAssessmentError("version_conflict", "质量任务已被其他人认领。", 409)
        _quality_event(
            conn,
            entity_type="quality_review",
            entity_id=review_id,
            actor_id=str(actor["id"]),
            action="claimed",
            idempotency_key=key,
            before_version=expected,
            after_version=expected + 1,
            metadata={},
        )
        write_audit_log(
            conn,
            "therapeutic_assessment_quality_review_claimed",
            str(actor["id"]),
            "therapeutic_assessment_quality_review",
            review_id,
            {"case_id": item["case_id"], "feedback_id": item["feedback_id"]},
        )
        return _review_after_write(conn, review_id)


def _validate_dimensions(payload: dict) -> tuple[dict, str, str]:
    policy = _policy()
    dimensions = payload.get("dimensions")
    if not isinstance(dimensions, dict):
        raise TherapeuticAssessmentError("validation_error", "请完整填写六项质量复核。")
    normalized: dict[str, dict[str, str]] = {}
    statuses = set(policy["dimension_statuses"])
    for name in policy["review_dimensions"]:
        entry = dimensions.get(name)
        if not isinstance(entry, dict) or str(entry.get("status") or "") not in statuses:
            raise TherapeuticAssessmentError("validation_error", f"质量维度{name}缺少有效结论。")
        status = str(entry["status"])
        note = entry.get("note") or ""
        evidence_ref = entry.get("evidence_ref") or ""
        if not isinstance(note, str) or not isinstance(evidence_ref, str):
            raise TherapeuticAssessmentError("validation_error", "说明和依据必须是文字。")
        note, evidence_ref = note.strip(), evidence_ref.strip()
        if len(note) > 1000 or len(evidence_ref) > 500:
            raise TherapeuticAssessmentError("validation_error", "说明不能超过1000字，依据不能超过500字。")
        if status == "concern" and (not note or not evidence_ref):
            raise TherapeuticAssessmentError("validation_error", f"质量维度{name}标记关注时必须给出说明和依据。")
        normalized[name] = {"status": status, "note": note, "evidence_ref": evidence_ref}
    decision = str(payload.get("decision") or "")
    if decision not in set(policy["decisions"]):
        raise TherapeuticAssessmentError("validation_error", "质量复核结论无效。")
    has_concern = any(entry["status"] == "concern" for entry in normalized.values())
    if has_concern != (decision == "remediation_required"):
        raise TherapeuticAssessmentError("validation_error", "关注项与质量复核结论不一致。")
    remediation_summary = payload.get("remediation_summary") or ""
    if not isinstance(remediation_summary, str) or len(remediation_summary.strip()) > 2000:
        raise TherapeuticAssessmentError("validation_error", "修复方向应为不超过2000字的文字。")
    remediation_summary = remediation_summary.strip()
    if decision == "remediation_required" and not remediation_summary:
        raise TherapeuticAssessmentError("validation_error", "需要修复时必须写明问题和修复方向。")
    return normalized, decision, remediation_summary


def complete_quality_review(
    actor: dict,
    review_id: str,
    payload: dict,
    idempotency_key: str,
) -> dict:
    actor = _formal_actor(actor)
    key = _idempotency(idempotency_key)
    if str(actor.get("role") or "") not in REVIEW_ROLES:
        raise TherapeuticAssessmentError("forbidden", "只有督导或管理员可以完成质量复核。", 403)
    expected = _version(payload)
    dimensions, decision, remediation_summary = _validate_dimensions(payload)
    with get_connection() as conn:
        item = _review_for_write(conn, actor, review_id)
        receipt = _receipt(conn, actor, key, "quality_review", review_id, "completed", expected)
        if receipt is not None:
            saved = _present_review(item)
            if (
                saved["completed_by"] != str(actor["id"]) or saved["decision"] != decision
                or saved["dimensions"] != dimensions or (saved["remediation_summary"] or "") != remediation_summary
                or receipt.get("decision") != decision
                or (decision == "remediation_required") != bool(receipt.get("incident_id"))
            ):
                raise _receipt_conflict()
            saved["incident_id"] = receipt.get("incident_id")
            return saved
        if item["status"] != "in_review" or str(item.get("claimed_by") or "") != str(actor["id"]):
            raise TherapeuticAssessmentError("invalid_state", "请先由当前账号认领该质量任务。", 409)
        if expected != int(item["version"]):
            raise TherapeuticAssessmentError("version_conflict", "质量任务已变化，请重新读取。", 409)
        timestamp = now_iso()
        changed = conn.execute(
            """
            UPDATE therapeutic_assessment_quality_reviews
            SET status = ?, decision = ?, dimensions_json = ?,
                remediation_summary = ?, completed_by = ?, completed_at = ?,
                version = version + 1, updated_at = ?
            WHERE id = ? AND version = ? AND status = 'in_review' AND claimed_by = ?
            """,
            (
                "passed" if decision == "pass" else "remediation_required",
                decision,
                json_dumps(dimensions),
                remediation_summary or None,
                str(actor["id"]),
                timestamp,
                timestamp,
                review_id,
                expected,
                str(actor["id"]),
            ),
        )
        if changed.rowcount != 1:
            raise TherapeuticAssessmentError("version_conflict", "质量任务已变化，请重新读取。", 409)
        incident_id = None
        if decision == "remediation_required":
            if conn.execute(
                "SELECT 1 FROM therapeutic_assessment_quality_incidents WHERE reporter_user_id = ? AND idempotency_key = ?",
                (str(actor["id"]), f"{key}:incident"),
            ).fetchone():
                raise _receipt_conflict()
            incident_id = new_id("ta_quality_incident")
            conn.execute(
                """
                INSERT INTO therapeutic_assessment_quality_incidents (
                    id, case_id, feedback_id, quality_review_id, reporter_user_id,
                    source_type, category, description, requested_resolution,
                    status, impact_analysis_json, idempotency_key, version, created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, 'quality_sample', 'quality_review', ?,
                          '请完成影响分析、修复、通知与独立复核', 'reported', '{}', ?, 1, ?, ?)
                """,
                (
                    incident_id,
                    item["case_id"],
                    item["feedback_id"],
                    review_id,
                    str(actor["id"]),
                    remediation_summary,
                    f"{key}:incident",
                    timestamp,
                    timestamp,
                ),
            )
        _quality_event(
            conn,
            entity_type="quality_review",
            entity_id=review_id,
            actor_id=str(actor["id"]),
            action="completed",
            idempotency_key=key,
            before_version=expected,
            after_version=expected + 1,
            metadata={"decision": decision, "incident_id": incident_id},
        )
        write_audit_log(
            conn,
            "therapeutic_assessment_quality_review_completed",
            str(actor["id"]),
            "therapeutic_assessment_quality_review",
            review_id,
            {"decision": decision, "incident_id": incident_id},
        )
        result = _review_after_write(conn, review_id)
        result["incident_id"] = incident_id
        return result


def _incident_for_write(conn, actor: dict, incident_id: str, task: str) -> dict:
    lock = _lock_actor(conn, actor)
    row = conn.execute(
        """
        SELECT i.*, c.participant_user_id, c.complexity_scope, c.readiness_level,
               f.author_id AS feedback_created_by, f.status AS feedback_status,
               f.lifecycle_version AS feedback_lifecycle_version
        FROM therapeutic_assessment_quality_incidents i
        JOIN therapeutic_assessment_cases c ON c.id = i.case_id
        LEFT JOIN therapeutic_assessment_feedback_versions f ON f.id = i.feedback_id AND f.case_id = i.case_id
        WHERE i.id = ?
        """ + lock,
        (incident_id,),
    ).fetchone()
    if row is None:
        raise TherapeuticAssessmentError("not_found", "没有找到质量事件。", 404)
    from services.therapeutic_assessment_competency_service import assert_task_authorized

    item = row_to_dict(row)
    scope = {
        "id": item["case_id"],
        "complexity_scope": item["complexity_scope"],
        "readiness_level": item["readiness_level"],
    }
    assert_task_authorized(conn, actor, scope, task)
    return item


def _incident_result(conn, incident_id: str, actor: dict) -> dict:
    row = conn.execute(
        "SELECT * FROM therapeutic_assessment_quality_incidents WHERE id = ?", (incident_id,),
    ).fetchone()
    return _present_incident(row_to_dict(row), actor)


def create_quality_incident(
    actor: dict,
    case_id: str,
    payload: dict,
    idempotency_key: str,
) -> tuple[dict, int]:
    actor = _formal_actor(actor)
    if not isinstance(payload, dict) or any(
        not isinstance(payload.get(name), str) for name in ("description", "requested_resolution")
    ):
        raise TherapeuticAssessmentError("validation_error", "请完整填写问题说明和希望的处理方式。")
    key = _idempotency(idempotency_key)
    policy = _policy()
    category = str(payload.get("category") or "")
    if category not in set(policy["incident_categories"]) - {"quality_review"}:
        raise TherapeuticAssessmentError("validation_error", "问题类型无效。")
    description = str(payload.get("description") or "").strip()
    requested_resolution = str(payload.get("requested_resolution") or "").strip()
    if not description or len(description) > 4000 or not requested_resolution or len(requested_resolution) > 1000:
        raise TherapeuticAssessmentError("validation_error", "请完整填写问题说明和希望的处理方式。")
    feedback_id = str(payload.get("feedback_id") or "").strip() or None
    with get_connection() as conn:
        _lock_actor(conn, actor)
        case = _case_row(conn, case_id, for_update=True)
        _assert_read(conn, actor, case)
        if str(actor.get("role") or "") in {"parent", "student"} and str(actor["id"]) != str(case["participant_user_id"]):
            raise TherapeuticAssessmentError("forbidden", "只能为自己的协作记录提交更正或投诉。", 403)
        source_type = "participant_report" if str(actor.get("role") or "") in {"parent", "student"} else "staff_report"
        replay = conn.execute(
            """
            SELECT * FROM therapeutic_assessment_quality_incidents
            WHERE reporter_user_id = ? AND idempotency_key = ?
            """,
            (str(actor["id"]), key),
        ).fetchone()
        # Reports share the actor's quality event namespace with staff actions.
        receipt = _receipt(conn, actor, key, "quality_incident", replay["id"] if replay else "", "reported", None)
        if replay:
            if (
                replay["case_id"] != case_id or replay["source_type"] != source_type
                or replay["feedback_id"] != feedback_id or replay["category"] != category
                or replay["description"] != description or replay["requested_resolution"] != requested_resolution
            ):
                raise _receipt_conflict()
            return _present_incident(row_to_dict(replay), actor), 200
        if receipt is not None:
            raise _receipt_conflict()
        if feedback_id:
            feedback = conn.execute(
                "SELECT id FROM therapeutic_assessment_feedback_versions WHERE id = ? AND case_id = ?",
                (feedback_id, case_id),
            ).fetchone()
            if feedback is None:
                raise TherapeuticAssessmentError("validation_error", "所选反馈不属于本次协作记录。", 422)
        incident_id = new_id("ta_quality_incident")
        timestamp = now_iso()
        conn.execute(
            """
            INSERT INTO therapeutic_assessment_quality_incidents (
                id, case_id, feedback_id, reporter_user_id, source_type,
                category, description, requested_resolution, status,
                impact_analysis_json, idempotency_key, version, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'reported', '{}', ?, 1, ?, ?)
            """,
            (
                incident_id,
                case_id,
                feedback_id,
                str(actor["id"]),
                source_type,
                category,
                description,
                requested_resolution,
                key,
                timestamp,
                timestamp,
            ),
        )
        _quality_event(
            conn,
            entity_type="quality_incident",
            entity_id=incident_id,
            actor_id=str(actor["id"]),
            action="reported",
            idempotency_key=key,
            before_version=None,
            after_version=1,
            metadata={"category": category, "feedback_id": feedback_id},
        )
        write_audit_log(
            conn,
            "therapeutic_assessment_quality_incident_reported",
            str(actor["id"]),
            "therapeutic_assessment_quality_incident",
            incident_id,
            {"case_id": case_id, "category": category, "source_type": source_type},
        )
        return _incident_result(conn, incident_id, actor), 201


def list_quality_incidents(actor: dict, params: dict) -> dict:
    actor = _formal_actor(actor)
    case_id = str(params.get("case_id") or "").strip()
    status = str(params.get("status") or "").strip()
    where: list[str] = []
    values: list[object] = []
    role = str(actor.get("role") or "")
    if role in {"parent", "student"}:
        where.append("c.participant_user_id = ?")
        values.append(str(actor["id"]))
    elif role == "researcher":
        where.append("c.assigned_researcher_id = ?")
        values.append(str(actor["id"]))
    elif role not in REVIEW_ROLES:
        raise TherapeuticAssessmentError("forbidden", "当前账号不能查看质量事件。", 403)
    if case_id:
        where.append("i.case_id = ?")
        values.append(case_id)
    if status:
        if status not in OPEN_INCIDENT_STATUSES | {"resolved"}:
            raise TherapeuticAssessmentError("validation_error", "质量事件状态无效。")
        where.append("i.status = ?")
        values.append(status)
    limit, offset = _quality_page(params)
    clause = " AND ".join(where) if where else "1 = 1"
    source = f"""FROM therapeutic_assessment_quality_incidents i
                 JOIN therapeutic_assessment_cases c ON c.id = i.case_id
                 WHERE {clause}"""
    with get_connection() as conn:
        if role in REVIEW_ROLES:
            scope, ids = _quality_case_filter(
                conn, actor, source, values, ("quality_incident_analysis", "quality_incident_resolution"),
            )
            source += scope
            values.extend(ids)
        total = conn.execute(f"SELECT COUNT(*) AS n {source}", tuple(values)).fetchone()["n"]
        columns = """i.id, i.case_id, i.source_type, i.category, i.status, i.version, i.created_at,
                     i.updated_at, i.resolution_action, i.resolution_summary, i.notification_status,
                     i.notified_at, i.feedback_id, i.reporter_user_id, i.description, i.requested_resolution"""
        if role in REVIEW_ROLES | {"researcher"}:
            columns += ", i.replacement_feedback_id, i.quality_review_id, i.analyzed_at"
        if role in REVIEW_ROLES:
            columns += ", i.impact_analysis_json"
        rows = rows_to_dicts(conn.execute(
            f"""SELECT {columns} {source}
                ORDER BY CASE WHEN i.status = 'resolved' THEN 1 ELSE 0 END, i.created_at DESC, i.id DESC
                LIMIT ? OFFSET ?""", (*values, limit, offset),
        ).fetchall())
        write_audit_log(
            conn,
            "therapeutic_assessment_quality_incidents_viewed",
            str(actor["id"]),
            "therapeutic_assessment_quality_incident",
            case_id or "quality-incidents",
            {"count": len(rows), "status": status, "limit": limit, "offset": offset},
        )
        conn.commit()
    return {
        "items": [_present_incident(row, actor) for row in rows], "count": len(rows),
        "total": total, "limit": limit, "offset": offset,
    }


def analyze_quality_incident(
    actor: dict,
    incident_id: str,
    payload: dict,
    idempotency_key: str,
) -> dict:
    actor = _formal_actor(actor)
    key = _idempotency(idempotency_key)
    if str(actor.get("role") or "") not in REVIEW_ROLES:
        raise TherapeuticAssessmentError("forbidden", "只有督导或管理员可以完成影响分析。", 403)
    expected = _version(payload)
    analysis = payload.get("impact_analysis")
    required = {"severity", "affected_scope", "affected_participant_count", "immediate_action", "evidence_refs"}
    if not isinstance(analysis, dict) or not required.issubset(analysis):
        raise TherapeuticAssessmentError("validation_error", "影响分析必须包含严重度、影响范围、人数、立即措施和依据。")
    if str(analysis.get("severity") or "") not in {"low", "medium", "high", "critical"}:
        raise TherapeuticAssessmentError("validation_error", "影响严重度无效。")
    count = analysis["affected_participant_count"]
    if type(count) is not int or not 1 <= count <= 100000:
        raise TherapeuticAssessmentError("validation_error", "预计影响人数须为1至100000的整数。")
    if any(not isinstance(analysis[k], str) or not analysis[k].strip() for k in ("affected_scope", "immediate_action")):
        raise TherapeuticAssessmentError("validation_error", "请填写影响范围和立即措施。")
    refs = analysis["evidence_refs"]
    if not isinstance(refs, list) or not refs or not all(isinstance(ref, str) and ref.strip() for ref in refs):
        raise TherapeuticAssessmentError("validation_error", "影响分析至少需要一条依据。")
    with get_connection() as conn:
        item = _incident_for_write(conn, actor, incident_id, "quality_incident_analysis")
        if str(item.get("feedback_created_by") or "") == str(actor["id"]):
            raise TherapeuticAssessmentError("independent_review_required", "反馈起草者不能分析自己的质量事件。", 409)
        if _receipt(conn, actor, key, "quality_incident", incident_id, "impact_analyzed", expected) is not None:
            if item["analyzed_by"] != str(actor["id"]) or json_loads(item["impact_analysis_json"], {}) != analysis:
                raise _receipt_conflict()
            return _present_incident(item, actor)
        if item["status"] != "reported":
            raise TherapeuticAssessmentError("invalid_state", "该事件当前不能重复分析。", 409)
        if expected != int(item["version"]):
            raise TherapeuticAssessmentError("version_conflict", "质量事件已变化，请重新读取。", 409)
        timestamp = now_iso()
        changed = conn.execute(
            """
            UPDATE therapeutic_assessment_quality_incidents
            SET status = 'independent_review', impact_analysis_json = ?,
                analyzed_by = ?, analyzed_at = ?, version = version + 1,
                updated_at = ?
            WHERE id = ? AND version = ? AND status = 'reported'
            """,
            (json_dumps(analysis), str(actor["id"]), timestamp, timestamp, incident_id, expected),
        )
        if changed.rowcount != 1:
            raise TherapeuticAssessmentError("version_conflict", "质量事件已变化，请重新读取。", 409)
        _quality_event(
            conn,
            entity_type="quality_incident",
            entity_id=incident_id,
            actor_id=str(actor["id"]),
            action="impact_analyzed",
            idempotency_key=key,
            before_version=expected,
            after_version=expected + 1,
            metadata={"severity": analysis["severity"]},
        )
        write_audit_log(
            conn,
            "therapeutic_assessment_quality_incident_analyzed",
            str(actor["id"]),
            "therapeutic_assessment_quality_incident",
            incident_id,
            {"severity": analysis["severity"], "affected_participant_count": analysis["affected_participant_count"]},
        )
        return _incident_result(conn, incident_id, actor)


def resolve_quality_incident(
    actor: dict,
    incident_id: str,
    payload: dict,
    idempotency_key: str,
) -> dict:
    actor = _formal_actor(actor)
    if str(actor.get("role") or "") not in REVIEW_ROLES:
        raise TherapeuticAssessmentError("forbidden", "只有督导或管理员可以完成独立复核。", 403)
    expected = _version(payload)
    key = _idempotency(idempotency_key)
    policy = _policy()
    action = str(payload.get("resolution_action") or "")
    if action not in set(policy["resolution_actions"]):
        raise TherapeuticAssessmentError("validation_error", "修复动作无效。")
    summary = payload.get("resolution_summary")
    if not isinstance(summary, str) or not summary.strip() or len(summary.strip()) > 2000:
        raise TherapeuticAssessmentError("validation_error", "请填写不超过2000字的处理说明。")
    summary = summary.strip()
    blocked = [
        phrase
        for phrase in load_content_json("therapeutic_assessment_feedback_policy.json").get("blocked_phrases") or []
        if phrase in summary
    ]
    if blocked:
        raise TherapeuticAssessmentError("feedback_language_blocked", "处理说明包含不适合直接展示的表达。", 422)
    replacement_feedback_id = str(payload.get("replacement_feedback_id") or "").strip() or None
    with get_connection() as conn:
        item = _incident_for_write(conn, actor, incident_id, "quality_incident_resolution")
        if str(actor["id"]) in {
            str(item["reporter_user_id"]),
            str(item.get("feedback_created_by") or ""),
            str(item.get("analyzed_by") or ""),
        }:
            raise TherapeuticAssessmentError("independent_review_required", "最终复核者必须独立于报告、起草和影响分析人员。", 409)
        if _receipt(conn, actor, key, "quality_incident", incident_id, "resolved", expected) is not None:
            if (
                item["independent_reviewer_id"] != str(actor["id"]) or item["resolution_action"] != action
                or item["resolution_summary"] != summary or item["replacement_feedback_id"] != replacement_feedback_id
                or (action == "withdraw" and not item["feedback_id"])
            ):
                raise _receipt_conflict()
            return _incident_result(conn, incident_id, actor)
        if item["status"] != "independent_review":
            raise TherapeuticAssessmentError("invalid_state", "该事件尚未完成影响分析或已经关闭。", 409)
        if expected != int(item["version"]):
            raise TherapeuticAssessmentError("version_conflict", "质量事件已变化，请重新读取。", 409)
        if action == "correct":
            replacement = conn.execute(
                """
                SELECT id FROM therapeutic_assessment_feedback_versions
                WHERE id = ? AND case_id = ? AND supersedes_feedback_id = ? AND status = 'sent'
                """,
                (replacement_feedback_id, item["case_id"], item.get("feedback_id")),
            ).fetchone()
            if replacement is None:
                raise TherapeuticAssessmentError(
                    "replacement_feedback_required",
                    "更正完成前必须先发送一份明确承接原版本的修订反馈。",
                    409,
                )
        if action == "withdraw" and (not item.get("feedback_id") or not item.get("feedback_status")):
            raise TherapeuticAssessmentError(
                "invalid_state", "该事件没有可撤回的原反馈，请重新核对处理方式。", 409, {"has_feedback": False},
            )
        timestamp = now_iso()
        if action == "withdraw":
            changed = conn.execute(
                """
                UPDATE therapeutic_assessment_feedback_versions
                SET status = 'withdrawn',
                    withdrawn_at = ?, withdrawal_reason = ?,
                    lifecycle_version = lifecycle_version + 1
                WHERE id = ? AND case_id = ? AND lifecycle_version = ? AND status != 'withdrawn'
                """,
                (timestamp, summary, item["feedback_id"], item["case_id"], item["feedback_lifecycle_version"]),
            )
            if item["feedback_status"] != "withdrawn" and changed.rowcount != 1:
                raise TherapeuticAssessmentError("version_conflict", "反馈版本已变化，请重新读取。", 409)
            conn.execute(
                """
                UPDATE therapeutic_assessment_feedback_deliveries
                SET status = 'withdrawn', withdrawn_by = ?, withdrawn_at = ?,
                    withdrawal_reason = ?
                WHERE feedback_id = ? AND case_id = ? AND status = 'sent'
                """,
                (str(actor["id"]), timestamp, summary, item["feedback_id"], item["case_id"]),
            )
        changed = conn.execute(
            """
            UPDATE therapeutic_assessment_quality_incidents
            SET status = 'resolved', resolution_action = ?,
                replacement_feedback_id = ?, notification_status = 'sent',
                notified_at = ?, independent_reviewer_id = ?,
                resolution_summary = ?, version = version + 1, updated_at = ?
            WHERE id = ? AND version = ? AND status = 'independent_review'
            """,
            (
                action,
                replacement_feedback_id,
                timestamp,
                str(actor["id"]),
                summary,
                timestamp,
                incident_id,
                expected,
            ),
        )
        if changed.rowcount != 1:
            raise TherapeuticAssessmentError("version_conflict", "质量事件已变化，请重新读取。", 409)
        create_message(
            conn,
            str(item["participant_user_id"]),
            "你提交的更正或投诉已有处理结果",
            "处理记录已更新。你可以在本次协作的“更正与投诉”中查看，也可以继续提出异议。",
            message_type="therapeutic_assessment_quality",
            source_type="therapeutic_assessment_quality_incident",
            source_id=incident_id,
            sender_id=str(actor["id"]),
            sender_role=str(actor.get("role") or ""),
            idempotency_key=f"quality-resolution:{incident_id}:{expected + 1}",
        )
        _quality_event(
            conn,
            entity_type="quality_incident",
            entity_id=incident_id,
            actor_id=str(actor["id"]),
            action="resolved",
            idempotency_key=key,
            before_version=expected,
            after_version=expected + 1,
            metadata={"resolution_action": action, "replacement_feedback_id": replacement_feedback_id},
        )
        write_audit_log(
            conn,
            "therapeutic_assessment_quality_incident_resolved",
            str(actor["id"]),
            "therapeutic_assessment_quality_incident",
            incident_id,
            {
                "resolution_action": action,
                "participant_notified": True,
                "original_history_preserved": True,
            },
        )
        return _incident_result(conn, incident_id, actor)
