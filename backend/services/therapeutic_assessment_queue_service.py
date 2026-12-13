"""Scoped human queue, duty coverage and fail-closed monitoring for Task37-B02."""

from __future__ import annotations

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
from services.therapeutic_assessment_competency_service import (
    _parse_time,
    _task_authorization_at,
    assert_task_authorized,
)
from services.therapeutic_assessment_service import (
    FORMAL_ROLES,
    REVIEW_ROLES,
    TherapeuticAssessmentError,
    _assert_read,
    _authorization_scope,
    _authorization_scope_matches,
    _can_read,
    _case_row,
    _formal_actor,
    _idempotency,
    _lock_actor,
)


OPEN_STATUSES = {"open", "claimed", "handoff_required"}


def _policy() -> dict:
    return load_content_json("therapeutic_assessment_queue_policy.json")


_DUTY_SELECT = """
    SELECT s.*,
           CASE WHEN u.status = 'active' AND u.role IN ('researcher', 'supervisor', 'admin')
                  AND r.status = 'active' AND r.role IN ('supervisor', 'admin')
                THEN 1 ELSE 0 END AS current_staff_chain
    FROM therapeutic_assessment_duty_shifts s
    LEFT JOIN users u ON u.id = s.user_id
    LEFT JOIN users r ON r.id = s.supervisor_user_id
"""


def _scope_snapshot(item: dict) -> dict:
    try:
        snapshot = json_loads(item.get("scope_snapshot_json"), {})
    except (TypeError, ValueError):
        return {}
    return snapshot if isinstance(snapshot, dict) else {}


def _queue_matches_case(item: dict, case: dict) -> bool:
    scope = _scope_snapshot(item)
    return scope.get("case_id") == case["id"] and all(
        scope.get(field) == case[field] for field in ("complexity_scope", "readiness_level", "safety_state")
    )


def _present_queue(row: dict) -> dict:
    item = dict(row)
    item["scope_snapshot"] = _scope_snapshot(item)
    item.pop("scope_snapshot_json", None)
    item["overdue"] = item["status"] in OPEN_STATUSES and str(item["due_at"]) < now_iso()
    return item


def _present_shift(row: dict, *, at: str | None = None) -> dict:
    item = dict(row)
    timestamp = at or now_iso()
    try:
        types = json_loads(item.pop("queue_types_json", None), [])
    except (TypeError, ValueError):
        types = []
    item["queue_types"] = types if isinstance(types, list) and all(isinstance(t, str) for t in types) else []
    item["scope"] = _authorization_scope(item.pop("scope_json", None))
    item["effective"] = (
        bool(item.pop("current_staff_chain", False))
        and item["status"] == "active"
        and bool(item["queue_types"] and item["scope"] and item.get("evidence_ref"))
        and str(item["starts_at"]) <= timestamp < str(item["expires_at"])
    )
    return item


def _runtime(conn) -> dict:
    row = conn.execute(
        "SELECT * FROM therapeutic_assessment_queue_runtime WHERE id = 'global'"
    ).fetchone()
    if row is None:
        policy = _policy()
        conn.execute(
            """
            INSERT INTO therapeutic_assessment_queue_runtime (
                id, paused, reason, pending_count, overdue_count,
                unattended_urgent_count, policy_version, version, updated_at
            ) VALUES ('global', 0, NULL, 0, 0, 0, ?, 1, ?)
            """,
            (policy["version"], now_iso()),
        )
        row = conn.execute(
            "SELECT * FROM therapeutic_assessment_queue_runtime WHERE id = 'global'"
        ).fetchone()
    return row_to_dict(row)


def _assert_review_role(actor: dict) -> None:
    if str(actor.get("role") or "") not in REVIEW_ROLES:
        raise TherapeuticAssessmentError(
            "forbidden", "只有督导或管理员可以配置人工队列和值守。", 403
        )


def _shift_covers(shift: dict, queue_type: str, case: dict) -> bool:
    return (
        shift["effective"]
        and queue_type in shift["queue_types"]
        and _authorization_scope_matches(shift["scope"], case)
    )


def _active_shift(conn, actor_id: str, queue_type: str, case: dict) -> dict | None:
    timestamp = now_iso()
    rows = conn.execute(
        _DUTY_SELECT + """
        WHERE s.user_id = ? AND s.status = 'active' AND s.starts_at <= ? AND s.expires_at > ?
        ORDER BY s.expires_at DESC
        """,
        (actor_id, timestamp, timestamp),
    ).fetchall()
    for row in rows:
        shift = _present_shift(row_to_dict(row), at=timestamp)
        if _shift_covers(shift, queue_type, case):
            return shift
    return None


def create_duty_shift(
    actor: dict, payload: dict, idempotency_key: str
) -> tuple[dict, int]:
    actor = _formal_actor(actor)
    _assert_review_role(actor)
    key = _idempotency(idempotency_key)
    user_id = str(payload.get("user_id") or "").strip()
    supervisor_id = str(payload.get("supervisor_user_id") or "").strip()
    evidence_ref = str(payload.get("evidence_ref") or "").strip()
    queue_types = payload.get("queue_types")
    scope = payload.get("scope")
    policy = _policy()
    allowed_types = set(policy["queue_types"])
    if (
        not isinstance(queue_types, list)
        or not queue_types
        or not all(isinstance(name, str) and name in allowed_types for name in queue_types)
        or not isinstance(scope, dict)
        or not set(scope).issubset({"case_ids", "complexity_scopes", "readiness_levels"})
        or not _authorization_scope(json_dumps(scope))
    ):
        raise TherapeuticAssessmentError(
            "validation_error", "值守队列类型和对象范围必须明确。"
        )
    starts_at = _parse_time(payload.get("starts_at") or now_iso(), "starts_at")
    expires_at = _parse_time(payload.get("expires_at"), "expires_at")
    if expires_at <= starts_at or not user_id or not supervisor_id or not evidence_ref:
        raise TherapeuticAssessmentError(
            "validation_error", "值守人员、督导、证据和有效期必须完整。"
        )
    with get_connection() as conn:
        _lock_actor(conn, actor)
        replay = conn.execute(
            _DUTY_SELECT + """
            JOIN therapeutic_assessment_duty_events e ON s.id = e.duty_shift_id
            WHERE e.actor_id = ? AND e.idempotency_key = ?
            """,
            (str(actor["id"]), key),
        ).fetchone()
        if replay:
            previous = _present_shift(row_to_dict(replay))
            if (
                previous["user_id"] != user_id or previous["supervisor_user_id"] != supervisor_id
                or set(previous["queue_types"]) != set(queue_types) or previous["scope"] != scope
                or previous["evidence_ref"] != evidence_ref or previous["expires_at"] != expires_at
                or (payload.get("starts_at") and previous["starts_at"] != starts_at)
            ):
                raise TherapeuticAssessmentError("idempotency_conflict", "该提交标识已用于其他值守安排。", 409)
            return previous, 200
        target = conn.execute(
            "SELECT role, status FROM users WHERE id = ?", (user_id,)
        ).fetchone()
        supervisor = conn.execute(
            "SELECT role, status FROM users WHERE id = ?", (supervisor_id,)
        ).fetchone()
        if (
            target is None
            or str(target["role"]) not in FORMAL_ROLES
            or str(target["status"]) != "active"
            or supervisor is None
            or str(supervisor["role"]) not in REVIEW_ROLES
            or str(supervisor["status"]) != "active"
        ):
            raise TherapeuticAssessmentError(
                "validation_error", "值守人员和督导必须是有效正式角色。", 422
            )
        shift_id = new_id("ta_duty")
        timestamp = now_iso()
        conn.execute(
            """
            INSERT INTO therapeutic_assessment_duty_shifts (
                id, user_id, supervisor_user_id, queue_types_json, scope_json,
                starts_at, expires_at, status, version, evidence_ref,
                created_by, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, 'active', 1, ?, ?, ?, ?)
            """,
            (
                shift_id,
                user_id,
                supervisor_id,
                json_dumps(list(dict.fromkeys(queue_types))),
                json_dumps(scope),
                starts_at,
                expires_at,
                evidence_ref,
                str(actor["id"]),
                timestamp,
                timestamp,
            ),
        )
        conn.execute(
            """
            INSERT INTO therapeutic_assessment_duty_events (
                id, duty_shift_id, actor_id, action, metadata_json,
                idempotency_key, created_at
            ) VALUES (?, ?, ?, 'created', ?, ?, ?)
            """,
            (
                new_id("ta_duty_evt"),
                shift_id,
                str(actor["id"]),
                json_dumps({"queue_types": queue_types}),
                key,
                timestamp,
            ),
        )
        write_audit_log(
            conn,
            "therapeutic_assessment_duty_created",
            str(actor["id"]),
            "therapeutic_assessment_duty_shift",
            shift_id,
            {"user_id": user_id, "queue_types": queue_types},
        )
        row = conn.execute(
            _DUTY_SELECT + " WHERE s.id = ?",
            (shift_id,),
        ).fetchone()
        conn.commit()
    return _present_shift(row_to_dict(row)), 201


def list_duty_shifts(actor: dict, params: dict) -> dict:
    actor = _formal_actor(actor)
    if str(actor.get("role") or "") not in FORMAL_ROLES:
        raise TherapeuticAssessmentError("forbidden", "当前账号不能查看值守状态。", 403)
    requested = str(params.get("user_id") or "").strip()
    if not requested and str(actor.get("role")) not in REVIEW_ROLES:
        requested = str(actor["id"])
    if requested and requested != str(actor["id"]) and str(actor.get("role")) not in REVIEW_ROLES:
        raise TherapeuticAssessmentError("forbidden", "只能查看自己的值守状态。", 403)
    with get_connection() as conn:
        query = _DUTY_SELECT + (" WHERE s.user_id = ?" if requested else "") + " ORDER BY s.created_at DESC"
        rows = rows_to_dicts(conn.execute(query, (requested,) if requested else ()).fetchall())
    return {"items": [_present_shift(row) for row in rows], "count": len(rows)}


def _ordinary_work_open(conn, case: dict, queue_type: str) -> bool:
    # Independent safety/supervision workflows have their own exit responsibilities.
    if queue_type in {"risk", "supervision"}:
        return True
    if case["status"] == "withdrawn" or case["consent_status"] != "active":
        return False
    return conn.execute(
        "SELECT 1 FROM users WHERE id = ? AND status = 'active'", (case["participant_user_id"],)
    ).fetchone() is not None


def _queue_item(conn, item_id: str, lock: str = "") -> dict:
    row = conn.execute(
        "SELECT * FROM therapeutic_assessment_work_queue WHERE id = ?" + lock, (item_id,)
    ).fetchone()
    if not row:
        raise TherapeuticAssessmentError("not_found", "没有找到人工队列任务。", 404)
    return row_to_dict(row)


def _queue_retry(conn, actor: dict, key: str, item: dict, action: str, expected: int, *, reason: str = "") -> bool:
    event = conn.execute(
        """SELECT queue_item_id, action, before_version, after_version, metadata_json
           FROM therapeutic_assessment_queue_events WHERE actor_id = ? AND idempotency_key = ?""",
        (actor["id"], key),
    ).fetchone()
    if not event:
        return False
    try:
        metadata = json_loads(event["metadata_json"], {}) if reason else {}
    except (TypeError, ValueError):
        metadata = {}
    if (
        event["queue_item_id"] != item["id"]
        or event["action"] != action
        or event["before_version"] != expected
        or event["after_version"] != item["version"]
        or (reason and (not isinstance(metadata, dict) or metadata.get("reason") != reason[:500]))
    ):
        raise TherapeuticAssessmentError("idempotency_conflict", "该提交标识与当前任务或版本不一致。", 409)
    return True


def create_work_item(
    actor: dict, case_id: str, payload: dict, idempotency_key: str
) -> tuple[dict, int]:
    actor = _formal_actor(actor)
    _assert_review_role(actor)
    key = _idempotency(idempotency_key)
    queue_type = str(payload.get("queue_type") or "").strip()
    policy = _policy()
    queue_config = policy["queue_types"].get(queue_type)
    if not queue_config:
        raise TherapeuticAssessmentError("validation_error", "人工队列类型无效。")
    drafted_by = str(payload.get("drafted_by") or "").strip() or None
    with get_connection() as conn:
        _lock_actor(conn, actor)
        case = _case_row(conn, case_id, for_update=True)
        _assert_read(conn, actor, case)
        if not _ordinary_work_open(conn, case, queue_type):
            raise TherapeuticAssessmentError("not_found", "没有找到该协作记录。", 404)
        replay = conn.execute(
            """
            SELECT q.*, e.action AS event_action FROM therapeutic_assessment_queue_events e
            JOIN therapeutic_assessment_work_queue q ON q.id = e.queue_item_id
            WHERE e.actor_id = ? AND e.idempotency_key = ?
            """,
            (str(actor["id"]), key),
        ).fetchone()
        if replay:
            prior = row_to_dict(replay)
            if (
                prior.pop("event_action") != "created" or prior["case_id"] != case_id
                or prior["queue_type"] != queue_type or prior["drafted_by"] != drafted_by
            ):
                raise TherapeuticAssessmentError("idempotency_conflict", "该提交标识已用于其他队列任务。", 409)
            return _present_queue(prior), 200
        timestamp = now_iso()
        due_at = (
            datetime.now(timezone.utc)
            + timedelta(hours=int(queue_config["sla_hours"]))
        ).isoformat()
        item_id = new_id("ta_queue")
        snapshot = {
            "case_id": case["id"],
            "complexity_scope": case["complexity_scope"],
            "readiness_level": case["readiness_level"],
            "safety_state": case["safety_state"],
        }
        conn.execute(
            """
            INSERT INTO therapeutic_assessment_work_queue (
                id, case_id, queue_type, task_code, required_competency,
                priority, status, scope_snapshot_json, drafted_by, due_at,
                version, created_by, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, 'open', ?, ?, ?, 1, ?, ?, ?)
            """,
            (
                item_id,
                case_id,
                queue_type,
                queue_config["task_code"],
                queue_config["required_competency"],
                queue_config["priority"],
                json_dumps(snapshot),
                drafted_by,
                due_at,
                str(actor["id"]),
                timestamp,
                timestamp,
            ),
        )
        conn.execute(
            """
            INSERT INTO therapeutic_assessment_queue_events (
                id, queue_item_id, actor_id, action, before_version,
                after_version, metadata_json, idempotency_key, created_at
            ) VALUES (?, ?, ?, 'created', NULL, 1, ?, ?, ?)
            """,
            (
                new_id("ta_queue_evt"),
                item_id,
                str(actor["id"]),
                json_dumps(snapshot),
                key,
                timestamp,
            ),
        )
        write_audit_log(
            conn,
            "therapeutic_assessment_queue_item_created",
            str(actor["id"]),
            "therapeutic_assessment_queue_item",
            item_id,
            {"case_id": case_id, "queue_type": queue_type},
        )
        item = _queue_item(conn, item_id)
        conn.commit()
    return _present_queue(item), 201


def list_work_items(actor: dict, params: dict) -> dict:
    actor = _formal_actor(actor)
    if str(actor.get("role") or "") not in FORMAL_ROLES:
        raise TherapeuticAssessmentError("forbidden", "当前账号不能查看人工队列。", 403)
    status = str(params.get("status") or "").strip()
    with get_connection() as conn:
        # The queue needs only scope metadata, not assessment questions or case notes.
        query = """
            SELECT q.*, c.assigned_researcher_id AS case_researcher,
                   c.participant_user_id AS case_participant, c.complexity_scope AS case_complexity,
                   c.readiness_level AS case_readiness, c.safety_state AS case_safety
            FROM therapeutic_assessment_work_queue q
            JOIN therapeutic_assessment_cases c ON c.id = q.case_id
            LEFT JOIN users u ON u.id = c.participant_user_id
            WHERE (q.queue_type IN ('risk', 'supervision')
                   OR (u.status = 'active' AND c.status <> 'withdrawn' AND c.consent_status = 'active'))
        """
        values = []
        if actor["role"] not in REVIEW_ROLES:
            query += " AND (q.assigned_user_id = ? OR q.status IN ('open', 'handoff_required'))"
            values.append(str(actor["id"]))
        if status:
            query += " AND q.status = ?"
            values.append(status)
        query += " ORDER BY q.due_at, q.created_at, q.id"
        rows = []
        for row in rows_to_dicts(conn.execute(query, tuple(values)).fetchall()):
            case = {
                "id": row["case_id"],
                "assigned_researcher_id": row.pop("case_researcher"),
                "participant_user_id": row.pop("case_participant"),
                "complexity_scope": row.pop("case_complexity"),
                "readiness_level": row.pop("case_readiness"),
                "safety_state": row.pop("case_safety"),
            }
            if actor["role"] in REVIEW_ROLES:
                if _can_read(conn, actor, case):
                    rows.append(row)
                continue
            # Keep an existing assignee's handoff available even when duty expires.
            if row.get("assigned_user_id") == actor["id"] and row["status"] == "claimed":
                rows.append(row)
                continue
            if not _queue_matches_case(row, case):
                continue
            if _active_shift(conn, str(actor["id"]), row["queue_type"], case) is None:
                continue
            try:
                assert_task_authorized(conn, actor, case, row["task_code"])
            except TherapeuticAssessmentError:
                continue
            rows.append(row)
    return {"items": [_present_queue(row) for row in rows], "count": len(rows)}


def claim_work_item(
    actor: dict, item_id: str, payload: dict, idempotency_key: str
) -> dict:
    actor = _formal_actor(actor)
    key = _idempotency(idempotency_key)
    expected = payload.get("expected_version")
    if str(actor.get("role") or "") not in FORMAL_ROLES or type(expected) is not int or expected < 1:
        raise TherapeuticAssessmentError(
            "validation_error", "领取者必须是正式角色并提供expected_version。"
        )
    with get_connection() as conn:
        lock = _lock_actor(conn, actor)
        runtime = _runtime(conn)
        if int(runtime["paused"]):
            raise TherapeuticAssessmentError(
                "queue_runtime_paused", "人工队列已暂停，请先完成值守或积压修复。", 409
            )
        item = _queue_item(conn, item_id, lock)
        replay = _queue_retry(conn, actor, key, item, "claimed", expected)
        if replay:
            if item["status"] != "claimed" or item["assigned_user_id"] != actor["id"]:
                raise TherapeuticAssessmentError("version_conflict", "队列任务已变化，请重新读取。", 409)
        elif item["status"] not in {"open", "handoff_required"}:
            raise TherapeuticAssessmentError("invalid_state", "该任务当前不能领取。", 409)
        elif int(item["version"]) != expected:
            raise TherapeuticAssessmentError("version_conflict", "队列任务已变化，请重新读取。", 409)
        case = _case_row(conn, item["case_id"], for_update=True)
        if not _ordinary_work_open(conn, case, item["queue_type"]):
            raise TherapeuticAssessmentError("not_found", "没有找到人工队列任务。", 404)
        queue_config = _policy()["queue_types"].get(item["queue_type"])
        if (
            not _queue_matches_case(item, case) or not queue_config
            or queue_config["task_code"] != item["task_code"]
            or queue_config["required_competency"] != item["required_competency"]
        ):
            raise TherapeuticAssessmentError(
                "object_scope_changed", "对象范围已变化，需要重新建队列任务。", 409
            )
        if _active_shift(conn, str(actor["id"]), item["queue_type"], case) is None:
            raise TherapeuticAssessmentError(
                "duty_coverage_required", "当前账号没有覆盖该对象和队列的有效值守班次。", 403
            )
        assert_task_authorized(conn, actor, case, item["task_code"])
        if (
            queue_config["draft_reviewer_separation"]
            and str(item.get("drafted_by") or "") == str(actor["id"])
        ):
            raise TherapeuticAssessmentError(
                "independent_reviewer_required", "起草者不能领取最终复核任务。", 409
            )
        if replay:
            return _present_queue(item)
        timestamp = now_iso()
        cursor = conn.execute(
            """
            UPDATE therapeutic_assessment_work_queue
            SET status = 'claimed', assigned_user_id = ?, claimed_at = ?,
                version = version + 1, updated_at = ?
            WHERE id = ? AND version = ? AND status IN ('open', 'handoff_required')
            """,
            (str(actor["id"]), timestamp, timestamp, item_id, expected),
        )
        if cursor.rowcount != 1:
            raise TherapeuticAssessmentError("version_conflict", "队列任务已被领取。", 409)
        conn.execute(
            """
            INSERT INTO therapeutic_assessment_queue_events (
                id, queue_item_id, actor_id, action, before_version,
                after_version, metadata_json, idempotency_key, created_at
            ) VALUES (?, ?, ?, 'claimed', ?, ?, '{}', ?, ?)
            """,
            (
                new_id("ta_queue_evt"),
                item_id,
                str(actor["id"]),
                expected,
                expected + 1,
                key,
                timestamp,
            ),
        )
        write_audit_log(
            conn,
            "therapeutic_assessment_queue_item_claimed",
            str(actor["id"]),
            "therapeutic_assessment_queue_item",
            item_id,
            {"case_id": item["case_id"]},
        )
        claimed = _queue_item(conn, item_id)
        conn.commit()
        return _present_queue(claimed)


def handoff_work_item(
    actor: dict, item_id: str, payload: dict, idempotency_key: str
) -> dict:
    actor = _formal_actor(actor)
    if actor.get("role") not in FORMAL_ROLES:
        raise TherapeuticAssessmentError("forbidden", "只有正式角色可以交接队列任务。", 403)
    key = _idempotency(idempotency_key)
    expected = payload.get("expected_version")
    reason = str(payload.get("reason") or "").strip()
    if type(expected) is not int or expected < 1 or not reason:
        raise TherapeuticAssessmentError(
            "validation_error", "交接原因和expected_version不能为空。"
        )
    with get_connection() as conn:
        lock = _lock_actor(conn, actor)
        item = _queue_item(conn, item_id, lock)
        if _queue_retry(conn, actor, key, item, "handoff_requested", expected, reason=reason):
            if item["status"] != "handoff_required" or item["assigned_user_id"] is not None:
                raise TherapeuticAssessmentError("version_conflict", "任务状态已变化。", 409)
            return _present_queue(item)
        if item.get("assigned_user_id") != actor["id"]:
            _assert_review_role(actor)
            _assert_read(conn, actor, _case_row(conn, item["case_id"], for_update=True))
        if item["status"] != "claimed" or int(item["version"]) != expected:
            raise TherapeuticAssessmentError("version_conflict", "任务状态已变化。", 409)
        timestamp = now_iso()
        cursor = conn.execute(
            """
            UPDATE therapeutic_assessment_work_queue
            SET status = 'handoff_required', assigned_user_id = NULL,
                claimed_at = NULL, version = version + 1, updated_at = ?
            WHERE id = ? AND version = ? AND status = 'claimed'
            """,
            (timestamp, item_id, expected),
        )
        if cursor.rowcount != 1:
            raise TherapeuticAssessmentError("version_conflict", "任务状态已变化。", 409)
        conn.execute(
            """
            INSERT INTO therapeutic_assessment_queue_events (
                id, queue_item_id, actor_id, action, before_version,
                after_version, metadata_json, idempotency_key, created_at
            ) VALUES (?, ?, ?, 'handoff_requested', ?, ?, ?, ?, ?)
            """,
            (
                new_id("ta_queue_evt"),
                item_id,
                str(actor["id"]),
                expected,
                expected + 1,
                json_dumps({"reason": reason[:500]}),
                key,
                timestamp,
            ),
        )
        write_audit_log(
            conn, "therapeutic_assessment_queue_item_handed_off", actor["id"],
            "therapeutic_assessment_queue_item", item_id,
            {"before_version": expected, "after_version": expected + 1},
        )
        released = _queue_item(conn, item_id)
        conn.commit()
        return _present_queue(released)


def _urgent_covered(conn, item, case, shifts, config, timestamp) -> bool:
    """Match the prerequisites for claiming an urgent task, not just the rota."""
    if not config or config["task_code"] != item["task_code"] or not _queue_matches_case(item, case):
        return False
    for shift in shifts:
        actor_id = shift["user_id"]
        if item["status"] == "claimed" and actor_id != item["assigned_user_id"]:
            continue
        if config["draft_reviewer_separation"] and actor_id == item["drafted_by"]:
            continue
        if not _shift_covers(shift, item["queue_type"], case):
            continue
        try:
            _task_authorization_at(conn, {"id": actor_id}, case, item["task_code"], timestamp)
        except TherapeuticAssessmentError:
            continue
        return True
    return False


def refresh_queue_runtime(conn, *, timestamp: str, actor_id: str) -> dict:
    """Refresh queue safety state from an active clock using the caller transaction."""
    policy = _policy()
    pending_count = int(conn.execute(
        "SELECT COUNT(*) AS count FROM therapeutic_assessment_work_queue WHERE status IN ('open', 'claimed', 'handoff_required')"
    ).fetchone()["count"])
    overdue_count = int(conn.execute(
        "SELECT COUNT(*) AS count FROM therapeutic_assessment_work_queue WHERE status IN ('open', 'claimed', 'handoff_required') AND due_at < ?",
        (timestamp,),
    ).fetchone()["count"])
    urgent_rows = rows_to_dicts(conn.execute(
        """SELECT case_id, queue_type, task_code, status, assigned_user_id, drafted_by, scope_snapshot_json
           FROM therapeutic_assessment_work_queue
           WHERE priority = 'urgent' AND status IN ('open', 'handoff_required', 'claimed')"""
    ).fetchall())
    shifts = [
        _present_shift(row_to_dict(row), at=timestamp)
        for row in conn.execute(
            _DUTY_SELECT + " WHERE s.status = 'active' AND s.starts_at <= ? AND s.expires_at > ?",
            (timestamp, timestamp),
        ).fetchall()
    ] if urgent_rows else []
    unattended = 0
    claimed_rechecks = 0
    for item in urgent_rows:
        case = _case_row(conn, item["case_id"])
        config = policy["queue_types"].get(item["queue_type"])
        if _urgent_covered(conn, item, case, shifts, config, timestamp):
            continue
        # B02's pause metric is defined for unassigned work. A claimed task
        # needing recheck is separate audit evidence, not an automatic handoff.
        if item["status"] == "claimed":
            claimed_rechecks += 1
        else:
            unattended += 1
    limits = policy["runtime_pause"]
    reasons = []
    if pending_count > int(limits["max_pending"]):
        reasons.append("pending_threshold")
    if overdue_count > int(limits["max_overdue"]):
        reasons.append("overdue_threshold")
    if limits["pause_when_urgent_queue_unattended"] and unattended:
        reasons.append("urgent_queue_unattended")
    runtime = _runtime(conn)
    conn.execute(
        """UPDATE therapeutic_assessment_queue_runtime
        SET paused = ?, reason = ?, pending_count = ?, overdue_count = ?,
            unattended_urgent_count = ?, policy_version = ?,
            version = version + 1, updated_at = ? WHERE id = 'global'""",
        (int(bool(reasons)), ",".join(reasons) or None, pending_count, overdue_count,
         unattended, policy["version"], timestamp),
    )
    write_audit_log(conn, "therapeutic_assessment_queue_monitored", actor_id,
                    "therapeutic_assessment_queue_runtime", "global",
                    {"paused": bool(reasons), "reasons": reasons, "before_version": runtime["version"],
                     "claimed_urgent_recheck_count": claimed_rechecks})
    return _runtime(conn)


def queue_runtime_status() -> dict:
    with get_connection() as conn:
        return _runtime(conn)


def run_queue_monitor(actor: dict) -> dict:
    actor = _formal_actor(actor)
    _assert_review_role(actor)
    timestamp = now_iso()
    with get_connection() as conn:
        _lock_actor(conn, actor)
        result = refresh_queue_runtime(conn, timestamp=timestamp, actor_id=str(actor["id"]))
        conn.commit()
        return result
