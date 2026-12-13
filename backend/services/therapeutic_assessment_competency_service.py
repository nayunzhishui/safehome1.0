from __future__ import annotations

from datetime import datetime, timezone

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
from services.therapeutic_assessment_service import (
    FORMAL_ROLES,
    REVIEW_ROLES,
    TherapeuticAssessmentError,
    _authorization_scope,
    _authorization_scope_matches,
    _formal_actor,
    _lock_actor,
    _idempotency,
)


LEVEL_RANK = {"T1": 1, "T2": 2, "T3": 3}


def _policy() -> dict:
    return load_content_json("therapeutic_assessment_competency_policy.json")


def _parse_time(value: object, field: str) -> str:
    text = str(value or "").strip()
    try:
        parsed = datetime.fromisoformat(text.replace("Z", "+00:00"))
        if parsed.tzinfo is None:
            parsed = parsed.replace(tzinfo=timezone.utc)
        return parsed.astimezone(timezone.utc).isoformat()
    except (ValueError, OverflowError) as exc:
        raise TherapeuticAssessmentError("validation_error", f"{field}必须是ISO时间。") from exc


def _present(row: dict, *, at: str | None = None) -> dict:
    item = dict(row)
    item["scope"] = _authorization_scope(item.pop("scope_json", None))
    timestamp = at or now_iso()
    active_chain = bool(item.pop("current_staff_chain", True))
    item["effective"] = (
        bool(item["scope"]) and item.get("status") == "active"
        and bool(item.get("evidence_ref"))
        and active_chain
        and str(item.get("starts_at") or "") <= timestamp < str(item.get("expires_at") or "")
    )
    return item


def _normalize_scope(conn, scope: object) -> dict:
    if not isinstance(scope, dict):
        raise TherapeuticAssessmentError("validation_error", "授权范围必须是对象。")
    normalized: dict[str, object] = {}
    for field in ("case_ids", "complexity_scopes", "readiness_levels"):
        value = scope.get(field)
        if value is None:
            continue
        if not isinstance(value, list) or not value:
            raise TherapeuticAssessmentError("validation_error", f"{field}必须是非空数组。")
        if not all(isinstance(item, str) for item in value):
            raise TherapeuticAssessmentError("validation_error", f"{field}只能包含字符串。")
        items = [item.strip() for item in value]
        if any(not item for item in items):
            raise TherapeuticAssessmentError("validation_error", f"{field}不能包含空值。")
        normalized[field] = list(dict.fromkeys(items))
    if not normalized:
        raise TherapeuticAssessmentError("validation_error", "授权必须明确case、复杂度或准备度范围。")
    case_ids = normalized.get("case_ids", [])
    if case_ids:
        snapshots: dict[str, dict[str, str]] = {}
        for case_id in case_ids:
            row = conn.execute(
                """
                SELECT id, complexity_scope, readiness_level
                FROM therapeutic_assessment_cases
                WHERE id = ?
                """,
                (case_id,),
            ).fetchone()
            if row is None:
                raise TherapeuticAssessmentError("validation_error", f"授权范围中的case不存在：{case_id}", 422)
            snapshots[str(case_id)] = {
                "complexity_scope": str(row["complexity_scope"]),
                "readiness_level": str(row["readiness_level"]),
            }
        normalized["case_scope_snapshots"] = snapshots
    return normalized


def create_authorization(
    actor: dict,
    payload: dict,
    idempotency_key: str,
) -> tuple[dict, int]:
    key = _idempotency(idempotency_key)
    actor = _formal_actor(actor)
    if str(actor.get("role") or "") not in REVIEW_ROLES:
        raise TherapeuticAssessmentError("forbidden", "只有督导或管理员可以授予任务授权。", 403)
    if not isinstance(payload, dict):
        raise TherapeuticAssessmentError("validation_error", "授权参数须为对象。")
    user_id = str(payload.get("user_id") or "").strip()
    level = str(payload.get("competency_level") or "").upper()
    task_code = str(payload.get("task_code") or "").strip()
    supervisor_id = str(payload.get("supervisor_user_id") or "").strip()
    evidence_ref = str(payload.get("evidence_ref") or "").strip()
    scope = payload.get("scope")
    starts_at = _parse_time(payload.get("starts_at") or now_iso(), "starts_at")
    expires_at = _parse_time(payload.get("expires_at"), "expires_at")
    policy = _policy()
    if level not in LEVEL_RANK or task_code not in policy["minimum_level"]:
        raise TherapeuticAssessmentError("validation_error", "胜任力级别或任务代码无效。")
    if LEVEL_RANK[level] < LEVEL_RANK[policy["minimum_level"][task_code]]:
        raise TherapeuticAssessmentError("insufficient_competency", "该级别不能承担所选任务。", 422)
    if not user_id or not supervisor_id or not evidence_ref or expires_at <= starts_at:
        raise TherapeuticAssessmentError("validation_error", "授权对象、督导、证据和有效期必须完整。")
    with get_connection() as conn:
        _lock_actor(conn, actor)
        replay = conn.execute(
            """
            SELECT a.*, e.action AS prior_action FROM therapeutic_assessment_authorization_events e
            JOIN therapeutic_assessment_authorizations a ON a.id = e.authorization_id
            WHERE e.actor_id = ? AND e.idempotency_key = ?
            """,
            (str(actor["id"]), key),
        ).fetchone()
        normalized_scope = _normalize_scope(conn, scope)
        if replay is not None:
            replay = row_to_dict(replay)
            prior = _authorization_scope(replay["scope_json"])
            if (
                replay.pop("prior_action") != "granted" or replay["user_id"] != user_id
                or replay["task_code"] != task_code or replay["competency_level"] != level
                or replay["supervisor_user_id"] != supervisor_id or replay["evidence_ref"] != evidence_ref
                or replay["expires_at"] != expires_at or (payload.get("starts_at") and replay["starts_at"] != starts_at)
                or any(set(prior.get(name, [])) != set(normalized_scope.get(name, []))
                       for name in ("complexity_scopes", "readiness_levels", "case_ids"))
            ):
                raise TherapeuticAssessmentError("idempotency_conflict", "该提交标识已用于其他授权。", 409)
            return _present(row_to_dict(replay)), 200
        target = conn.execute("SELECT role, status FROM users WHERE id = ?", (user_id,)).fetchone()
        supervisor = conn.execute("SELECT role, status FROM users WHERE id = ?", (supervisor_id,)).fetchone()
        if target is None or str(target["role"]) not in FORMAL_ROLES or str(target["status"]) != "active":
            raise TherapeuticAssessmentError("validation_error", "授权对象必须是有效研究角色。", 422)
        if supervisor is None or str(supervisor["role"]) not in REVIEW_ROLES or str(supervisor["status"]) != "active":
            raise TherapeuticAssessmentError("validation_error", "督导者必须是有效督导或管理员。", 422)
        authorization_id = new_id("ta_authz")
        timestamp = now_iso()
        conn.execute(
            """
            INSERT INTO therapeutic_assessment_authorizations (
                id, user_id, competency_level, task_code, scope_json,
                supervisor_user_id, evidence_ref, starts_at, expires_at,
                status, version, granted_by, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', 1, ?, ?, ?)
            """,
            (
                authorization_id,
                user_id,
                level,
                task_code,
                json_dumps(normalized_scope),
                supervisor_id,
                evidence_ref,
                starts_at,
                expires_at,
                str(actor["id"]),
                timestamp,
                timestamp,
            ),
        )
        conn.execute(
            """
            INSERT INTO therapeutic_assessment_authorization_events (
                id, authorization_id, actor_id, action, before_version,
                after_version, reason, idempotency_key, created_at
            ) VALUES (?, ?, ?, 'granted', NULL, 1, ?, ?, ?)
            """,
            (new_id("ta_authz_evt"), authorization_id, str(actor["id"]), evidence_ref, key, timestamp),
        )
        write_audit_log(
            conn,
            "therapeutic_assessment_authorization_granted",
            str(actor["id"]),
            "therapeutic_assessment_authorization",
            authorization_id,
            {"user_id": user_id, "competency_level": level, "task_code": task_code},
        )
        conn.commit()
        row = conn.execute(
            "SELECT * FROM therapeutic_assessment_authorizations WHERE id = ?",
            (authorization_id,),
        ).fetchone()
        return _present(row_to_dict(row)), 201


def revoke_authorization(
    actor: dict,
    authorization_id: str,
    payload: dict,
    idempotency_key: str,
) -> dict:
    key = _idempotency(idempotency_key)
    actor = _formal_actor(actor)
    if str(actor.get("role") or "") not in REVIEW_ROLES:
        raise TherapeuticAssessmentError("forbidden", "只有督导或管理员可以撤销任务授权。", 403)
    if not isinstance(payload, dict) or not isinstance(payload.get("reason"), str):
        raise TherapeuticAssessmentError("validation_error", "撤销原因必须是文字。")
    reason = payload["reason"].strip()
    expected = payload.get("expected_version")
    if not reason or type(expected) is not int or expected < 1:
        raise TherapeuticAssessmentError("validation_error", "撤销原因和expected_version不能为空。")
    with get_connection() as conn:
        lock = _lock_actor(conn, actor)
        row = conn.execute(
            "SELECT * FROM therapeutic_assessment_authorizations WHERE id = ?" + lock,
            (authorization_id,),
        ).fetchone()
        if row is None:
            raise TherapeuticAssessmentError("not_found", "没有找到该任务授权。", 404)
        item = row_to_dict(row)
        replay = conn.execute(
            """SELECT authorization_id, action, before_version, reason FROM therapeutic_assessment_authorization_events
               WHERE actor_id = ? AND idempotency_key = ?""",
            (str(actor["id"]), key),
        ).fetchone()
        if replay:
            if (
                replay["authorization_id"] != authorization_id or replay["action"] != "revoked"
                or replay["before_version"] != expected or replay["reason"] != reason
            ):
                raise TherapeuticAssessmentError("idempotency_conflict", "该提交标识已用于其他授权操作。", 409)
            return _present(item)
        if item["status"] != "active":
            raise TherapeuticAssessmentError("invalid_state", "该授权已不处于有效状态。", 409)
        if int(item["version"]) != expected:
            raise TherapeuticAssessmentError("version_conflict", "授权已变化，请重新读取。", 409)
        timestamp = now_iso()
        cursor = conn.execute(
            """
            UPDATE therapeutic_assessment_authorizations
            SET status = 'revoked', version = version + 1, revoked_by = ?,
                revoked_at = ?, revocation_reason = ?, updated_at = ?
            WHERE id = ? AND version = ?
            """,
            (str(actor["id"]), timestamp, reason, timestamp, authorization_id, expected),
        )
        if cursor.rowcount != 1:
            raise TherapeuticAssessmentError("version_conflict", "授权已变化，请重新读取。", 409)
        conn.execute(
            """
            INSERT INTO therapeutic_assessment_authorization_events (
                id, authorization_id, actor_id, action, before_version,
                after_version, reason, idempotency_key, created_at
            ) VALUES (?, ?, ?, 'revoked', ?, ?, ?, ?, ?)
            """,
            (new_id("ta_authz_evt"), authorization_id, str(actor["id"]), expected, expected + 1, reason, key, timestamp),
        )
        write_audit_log(
            conn,
            "therapeutic_assessment_authorization_revoked",
            str(actor["id"]),
            "therapeutic_assessment_authorization",
            authorization_id,
            {"reason": reason},
        )
        conn.commit()
        return _present(
            row_to_dict(
                conn.execute(
                    "SELECT * FROM therapeutic_assessment_authorizations WHERE id = ?",
                    (authorization_id,),
                ).fetchone()
            )
        )


def list_authorizations(actor: dict, params: dict) -> dict:
    actor = _formal_actor(actor)
    requested_user = str(params.get("user_id") or "").strip()
    role = str(actor.get("role") or "")
    if requested_user and requested_user != str(actor["id"]) and role not in REVIEW_ROLES:
        raise TherapeuticAssessmentError("forbidden", "只能查看自己的任务授权。", 403)
    user_id = requested_user or str(actor["id"])
    with get_connection() as conn:
        rows = rows_to_dicts(
            conn.execute(
                    """SELECT a.*, CASE WHEN u.status = 'active' AND u.role IN ('researcher','supervisor','admin')
                               AND s.status = 'active' AND s.role IN ('supervisor','admin')
                               THEN 1 ELSE 0 END AS current_staff_chain
                       FROM therapeutic_assessment_authorizations a
                       LEFT JOIN users u ON u.id = a.user_id
                       LEFT JOIN users s ON s.id = a.supervisor_user_id
                       WHERE a.user_id = ? ORDER BY a.created_at DESC""",
                (user_id,),
            ).fetchall()
        )
        write_audit_log(
            conn,
            "therapeutic_assessment_authorizations_viewed",
            str(actor["id"]),
            "user",
            user_id,
            {"count": len(rows)},
        )
        conn.commit()
    return {
        "items": [_present(row) for row in rows],
        "count": len(rows),
        "default_decision": "deny",
        "temporary_showcase_bypass_counts": False,
    }


def assert_task_authorized(conn, actor: dict, case: dict, task_code: str) -> dict:
    return _task_authorization_at(conn, actor, case, task_code, now_iso())


def _task_authorization_at(conn, actor: dict, case: dict, task_code: str, timestamp: str) -> dict:
    """Use the scheduler's own clock for monitoring; request handlers always use now."""
    policy = _policy()
    required_level = policy["minimum_level"].get(task_code)
    if not required_level:
        raise TherapeuticAssessmentError("validation_error", "未知的胜任力任务代码。")
    user = conn.execute(
        "SELECT role, status FROM users WHERE id = ?",
        (str(actor["id"]),),
    ).fetchone()
    if user is None or str(user["status"]) != "active" or str(user["role"]) not in FORMAL_ROLES:
        raise TherapeuticAssessmentError(
            "competency_authorization_required",
            "当前账号已离岗、停用或不再属于正式研究角色，需要重新核验。",
            403,
        )
    rows = rows_to_dicts(
        conn.execute(
            """
            SELECT a.* FROM therapeutic_assessment_authorizations a
            JOIN users s ON s.id = a.supervisor_user_id AND s.role IN ('supervisor','admin') AND s.status = 'active'
            WHERE a.user_id = ? AND a.task_code = ? AND a.status = 'active' AND a.evidence_ref <> ''
              AND a.starts_at <= ? AND a.expires_at > ?
            ORDER BY a.competency_level DESC, a.expires_at DESC
            """,
            (str(actor["id"]), task_code, timestamp, timestamp),
        ).fetchall()
    )
    for row in rows:
        if LEVEL_RANK.get(str(row["competency_level"]), 0) < LEVEL_RANK[required_level]:
            continue
        if str(row["competency_level"]) == "T2" and (
            str(case["complexity_scope"]) not in set(policy["low_risk_scope"]["complexity_scopes"])
            or str(case["readiness_level"]) not in set(policy["low_risk_scope"]["readiness_levels"])
        ):
            continue
        scope = _authorization_scope(row.get("scope_json"))
        if _authorization_scope_matches(scope, case):
            return _present(row, at=timestamp)
    raise TherapeuticAssessmentError(
        "competency_authorization_required",
        "当前账号没有这项任务的有效授权，或授权范围/有效期不匹配。",
        403,
    )


def require_reauthorization_after_major_event(
    conn,
    case: dict,
    event_id: str,
    actor_id: str,
) -> int:
    timestamp = now_iso()
    rows = rows_to_dicts(
        conn.execute(
            """
            SELECT * FROM therapeutic_assessment_authorizations
            WHERE status = 'active' AND starts_at <= ? AND expires_at > ?
            """,
            (timestamp, timestamp),
        ).fetchall()
    )
    affected = [
        row for row in rows
        if _authorization_scope_matches(_authorization_scope(row.get("scope_json")), case)
    ]
    changed = 0
    for row in affected:
        before = int(row["version"])
        cursor = conn.execute(
            """
            UPDATE therapeutic_assessment_authorizations
            SET status = 'review_required', version = version + 1,
                status_reason = 'major_incident_recheck',
                updated_at = ?
            WHERE id = ? AND version = ?
            """,
            (timestamp, row["id"], before),
        )
        if cursor.rowcount != 1:
            continue
        changed += 1
        conn.execute(
            """
            INSERT INTO therapeutic_assessment_authorization_events (
                id, authorization_id, actor_id, action, before_version,
                after_version, reason, idempotency_key, created_at
            ) VALUES (?, ?, ?, 'review_required', ?, ?, ?, ?, ?)
            """,
            (
                new_id("ta_authz_evt"),
                row["id"],
                actor_id,
                before,
                before + 1,
                f"major_incident:{event_id}",
                f"major-incident:{event_id}:{row['id']}",
                timestamp,
            ),
        )
    return changed


def effective_authorization(actor: dict, params: dict) -> dict:
    case_id = str(params.get("case_id") or "").strip()
    task_code = str(params.get("task_code") or "").strip()
    if not case_id or not task_code:
        raise TherapeuticAssessmentError("validation_error", "case_id和task_code不能为空。")
    with get_connection() as conn:
        case = conn.execute(
            "SELECT * FROM therapeutic_assessment_cases WHERE id = ?",
            (case_id,),
        ).fetchone()
        if case is None:
            raise TherapeuticAssessmentError("not_found", "没有找到协作记录。", 404)
        try:
            authorization = assert_task_authorized(conn, actor, row_to_dict(case), task_code)
        except TherapeuticAssessmentError as exc:
            if exc.code != "competency_authorization_required":
                raise
            return {"authorized": False, "task_code": task_code, "reason": exc.message}
        return {
            "authorized": True,
            "task_code": task_code,
            "authorization_id": authorization["id"],
            "competency_level": authorization["competency_level"],
            "expires_at": authorization["expires_at"],
        }
