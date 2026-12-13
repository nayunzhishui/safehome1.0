"""Per-item data control and dynamic consent for collaborative assessment."""
from __future__ import annotations
from datetime import datetime, timezone
from database import get_connection, json_dumps, json_loads, new_id, now_iso, row_to_dict, write_audit_log
from services.therapeutic_assessment_service import (
    TherapeuticAssessmentError, _assert_participant, _case_row, _idempotency, _lock_actor,
)

VISIBILITIES = {"private", "professionals", "confirmed_shared_feedback"}
PURPOSES = {"collaborative_assessment", "human_review", "shared_feedback"}
PREVIEW = "你有一项协作资料状态更新，请进入小程序查看。"
CREATE_FIELDS = {"subject_user_id", "involved_user_ids", "content_ref", "content_sha256", "purpose", "visibility", "allowed_viewer_ids", "expires_at"}
CONSENT_FIELDS = {"action", "expected_version", "visibility", "allowed_viewer_ids", "expires_at", "purpose", "legal_hold_reason"}


def _parse_time(value: str) -> datetime:
    try:
        return datetime.fromisoformat(value.replace("Z", "+00:00")).astimezone(timezone.utc)
    except (ValueError, OverflowError, OSError) as exc:
        raise TherapeuticAssessmentError("validation_error", "expires_at格式无效。") from exc

def _present(row: dict, include_ref: bool = True) -> dict:
    item = dict(row)
    item["involved_user_ids"] = json_loads(item.pop("involved_user_ids_json", None), [])
    item["allowed_viewer_ids"] = json_loads(item.pop("allowed_viewer_ids_json", None), [])
    item["retained_under_legal_hold"] = bool(item.pop("legal_hold_reason", None))
    item.pop("idempotency_key", None)
    item["notification_preview"] = PREVIEW
    if not include_ref:
        item.pop("content_ref", None)
        item.pop("content_sha256", None)
    return item

def _expired(item: dict) -> bool:
    return _parse_time(str(item["expires_at"])) <= datetime.now(timezone.utc)


def _id_set(raw: str) -> set[str] | None:
    """Malformed lists are not equivalent to a consent with no other parties."""
    try:
        ids = json_loads(raw, None)
    except (TypeError, ValueError):
        return None
    if not isinstance(ids, list) or not all(isinstance(uid, str) and uid.strip() for uid in ids):
        return None
    return set(ids)


def _current_confirmations(conn, item: dict, audience: set[str], required: set[str]) -> bool:
    """Walk the current consent round only. Reverting a change does not revive older receipts."""
    version = int(item["consent_version"])
    if item["status"] == "withdrawn":
        # Only identify a previously authorized reader for the documented 403, never release data.
        version -= 1
    rows = conn.execute(
        """SELECT actor_id, action, visibility, allowed_viewer_ids_json, purpose, expires_at, consent_version
           FROM therapeutic_assessment_data_consents
           WHERE data_item_id = ? AND consent_version <= ? ORDER BY consent_version DESC""",
        (item["id"], version),
    ).fetchall()
    outstanding = required.copy()
    for index, row in enumerate(rows):
        if (
            row["consent_version"] != version
            or row["visibility"] != item["visibility"]
            or row["purpose"] != item["purpose"]
            or row["expires_at"] != item["expires_at"]
            or _id_set(row["allowed_viewer_ids_json"]) != audience
            or (index + 1 < len(rows) and rows[index + 1]["consent_version"] == version)
        ):
            return False
        if row["action"] == "modify" and item["visibility"] == "professionals":
            # Only the subject's own designation can grant an individual professional access.
            return row["actor_id"] == item["subject_user_id"]
        if row["action"] != "approve":
            return False
        outstanding.discard(row["actor_id"])
        if not outstanding:
            return True
        version -= 1
    return False


def _in_audience(conn, actor: dict, item: dict) -> bool:
    actor_id = str(actor["id"])
    if actor_id in {item["controller_user_id"], item["provider_user_id"]}:
        return True
    if item["status"] not in {"active", "withdrawn"}:
        return False
    audience = _id_set(item["allowed_viewer_ids_json"])
    if not audience or actor_id not in audience:
        return False
    required = {item["subject_user_id"]}
    if item["visibility"] == "professionals":
        formal_role = actor.get("original_role", None if actor.get("showcase_access") else actor.get("role"))
        if formal_role not in {"researcher", "supervisor", "admin"}:
            return False
    elif item["visibility"] == "confirmed_shared_feedback":
        involved = _id_set(item["involved_user_ids_json"])
        if involved is None:
            return False
        required.update(involved)
    else:
        return False
    return _current_confirmations(conn, item, audience, required)


def _can_read(conn, actor: dict, item: dict) -> bool:
    return item["status"] in {"active", "pending_subject_consent"} and not _expired(item) and _in_audience(conn, actor, item)


def _receipt(conn, actor: dict, item: dict) -> dict:
    # The right to change consent does not itself convey the right to see a reference.
    include_ref = _can_read(conn, actor, item)
    return _present(item, include_ref=include_ref)


def _validate_fields(payload: dict, fields: set[str]) -> None:
    if not isinstance(payload, dict):
        raise TherapeuticAssessmentError("validation_error", "资料请求必须是对象。")
    unknown = set(payload) - fields
    if unknown:
        raise TherapeuticAssessmentError("validation_error", "资料包含未支持字段。", details={"unknown_fields": sorted(unknown)})
    for field in ("allowed_viewer_ids", "involved_user_ids"):
        ids = payload.get(field, [])
        if not isinstance(ids, list) or any(not isinstance(uid, str) or not uid.strip() for uid in ids):
            raise TherapeuticAssessmentError("validation_error", "查看者或涉及者列表格式无效。")
    for field in fields - {"allowed_viewer_ids", "involved_user_ids", "expected_version"}:
        if field in payload and not isinstance(payload[field], str):
            raise TherapeuticAssessmentError("validation_error", "资料字段类型无效。")
    if "expires_at" in payload:
        _parse_time(payload["expires_at"])


def _locked_item(conn, actor: dict, item_id: str) -> dict:
    lock = _lock_actor(conn, actor)
    row = conn.execute(
        "SELECT * FROM therapeutic_assessment_data_items WHERE id = ?" + lock, (item_id,)
    ).fetchone()
    if row is None:
        raise TherapeuticAssessmentError("not_found", "没有找到该资料。", 404)
    return row_to_dict(row)


def _terms_match(payload: dict, receipt) -> bool:
    for field in ("visibility", "expires_at", "purpose"):
        if field in payload and payload[field] != receipt[field]:
            return False
    return (
        "allowed_viewer_ids" not in payload
        or set(payload["allowed_viewer_ids"]) == _id_set(receipt["allowed_viewer_ids_json"])
    )


def _check_creation_retry(conn, item: dict, case_id: str, payload: dict) -> None:
    if (
        item["case_id"] != case_id
        or item["subject_user_id"] != payload["subject_user_id"]
        or item["content_ref"] != payload["content_ref"].strip()
        or item["content_sha256"] != payload["content_sha256"].lower()
        or item["purpose"] != payload["purpose"]
        or _id_set(item["involved_user_ids_json"]) != set(payload.get("involved_user_ids", []))
    ):
        raise TherapeuticAssessmentError("idempotency_conflict", "幂等键已用于其他资料。", 409)
    # A third-party submission has no initial subject receipt; never invent one.
    original = item if item["version"] == 1 else conn.execute(
        """SELECT visibility, allowed_viewer_ids_json, purpose, expires_at
           FROM therapeutic_assessment_data_consents WHERE data_item_id = ? AND consent_version = 1""",
        (item["id"],),
    ).fetchone()
    if original and not _terms_match({"allowed_viewer_ids": [], **payload}, original):
        raise TherapeuticAssessmentError("idempotency_conflict", "幂等键已用于其他资料范围。", 409)


def create_data_item(actor: dict, case_id: str, payload: dict, idempotency_key: str) -> tuple[dict, int]:
    key = _idempotency(idempotency_key)
    _validate_fields(payload, CREATE_FIELDS)
    role = str(actor.get("role") or "")
    if role not in {"parent", "student"}:
        raise TherapeuticAssessmentError("forbidden", "多方资料由参与者本人控制。", 403)
    subject = str(payload.get("subject_user_id") or "")
    involved = payload.get("involved_user_ids", [])
    viewers = payload.get("allowed_viewer_ids", [])
    visibility = str(payload.get("visibility") or "")
    purpose = str(payload.get("purpose") or "")
    content_ref = str(payload.get("content_ref") or "").strip()
    digest = str(payload.get("content_sha256") or "").lower()
    expires = str(payload.get("expires_at") or "")
    if not subject.strip():
        raise TherapeuticAssessmentError("validation_error", "资料主体、涉及者和查看者格式无效。")
    if visibility not in VISIBILITIES or purpose not in PURPOSES:
        raise TherapeuticAssessmentError("validation_error", "资料用途或可见范围无效。")
    if not content_ref or len(digest) != 64 or any(char not in "0123456789abcdef" for char in digest):
        raise TherapeuticAssessmentError("validation_error", "资料引用或摘要无效。")
    if not expires:
        raise TherapeuticAssessmentError("validation_error", "缺少资料有效期。")
    with get_connection() as conn:
        lock = _lock_actor(conn, actor)
        case = _case_row(conn, case_id)
        _assert_participant(actor, case)
        existing = conn.execute(
            "SELECT * FROM therapeutic_assessment_data_items WHERE provider_user_id = ? AND idempotency_key = ?" + lock,
            (str(actor["id"]), key),
        ).fetchone()
        if existing:
            _check_creation_retry(conn, row_to_dict(existing), case_id, payload)
            return _receipt(conn, actor, row_to_dict(existing)), 200
        if conn.execute(
            "SELECT id FROM therapeutic_assessment_data_consents WHERE actor_id = ? AND idempotency_key = ?",
            (str(actor["id"]), key),
        ).fetchone():
            raise TherapeuticAssessmentError("idempotency_conflict", "幂等键已用于同意操作。", 409)
        timestamp = now_iso()
        item_id = new_id("ta_data")
        status = "active" if subject == str(actor["id"]) else "pending_subject_consent"
        conn.execute(
            """INSERT INTO therapeutic_assessment_data_items
            (id, case_id, subject_user_id, provider_user_id, involved_user_ids_json, controller_user_id,
             visibility, allowed_viewer_ids_json, purpose, expires_at, status, content_ref, content_sha256,
             version, idempotency_key, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)""",
            (item_id, case_id, subject, str(actor["id"]), json_dumps(involved), subject, visibility,
             json_dumps(viewers), purpose, expires, status, content_ref, digest, key, timestamp, timestamp),
        )
        if subject == str(actor["id"]):
            conn.execute(
                """INSERT INTO therapeutic_assessment_data_consents
                (id, data_item_id, actor_id, action, visibility, allowed_viewer_ids_json, purpose,
                 expires_at, consent_version, idempotency_key, created_at)
                VALUES (?, ?, ?, 'approve', ?, ?, ?, ?, 1, ?, ?)""",
                (new_id("ta_consent"), item_id, subject, visibility, json_dumps(viewers), purpose, expires, key, timestamp),
            )
        write_audit_log(conn, "therapeutic_assessment_data_item_created", str(actor["id"]), "therapeutic_assessment_data_item", item_id, {"visibility": visibility, "purpose": purpose, "status": status})
        created = conn.execute("SELECT * FROM therapeutic_assessment_data_items WHERE id = ?", (item_id,)).fetchone()
        result = _receipt(conn, actor, row_to_dict(created))
        conn.commit()
        return result, 201

def get_data_item(actor: dict, item_id: str) -> dict:
    with get_connection() as conn:
        item = _locked_item(conn, actor, item_id)
        if not _in_audience(conn, actor, item):
            raise TherapeuticAssessmentError("not_found", "没有找到该资料。", 404)
        if item["status"] == "withdrawn":
            raise TherapeuticAssessmentError("forbidden", "该资料授权已撤回。", 403)
        if _expired(item):
            raise TherapeuticAssessmentError("expired", "该资料授权已过期。", 410)
        write_audit_log(conn, "therapeutic_assessment_data_item_viewed", str(actor["id"]), "therapeutic_assessment_data_item", item_id, {"visibility": item["visibility"]})
        conn.commit()
        return _present(item)

def update_consent(actor: dict, item_id: str, payload: dict, idempotency_key: str) -> dict:
    key = _idempotency(idempotency_key)
    _validate_fields(payload, CONSENT_FIELDS)
    action = payload.get("action")
    expected = payload.get("expected_version")
    if action not in {"approve", "modify", "withdraw"} or type(expected) is not int or expected < 1:
        raise TherapeuticAssessmentError("validation_error", "需要有效action和expected_version。")
    with get_connection() as conn:
        item = _locked_item(conn, actor, item_id)
        actor_id = str(actor["id"])
        involved = {str(item["subject_user_id"]), *json_loads(item["involved_user_ids_json"], [])}
        if actor_id not in involved:
            raise TherapeuticAssessmentError("not_found", "没有找到该资料。", 404)
        replay = conn.execute(
            """SELECT data_item_id, action, consent_version, visibility, allowed_viewer_ids_json, purpose, expires_at
            FROM therapeutic_assessment_data_consents
            WHERE actor_id = ? AND idempotency_key = ?""",
            (actor_id, key),
        ).fetchone()
        if replay is not None:
            if (
                replay["data_item_id"] != item_id or replay["action"] != action
                or replay["consent_version"] != expected + 1
                or not _terms_match(payload, replay)
                or (action == "withdraw" and (payload.get("legal_hold_reason") or "").strip()[:500] != (item.get("legal_hold_reason") or ""))
            ):
                raise TherapeuticAssessmentError("idempotency_conflict", "幂等键已用于不同的同意操作。", 409)
            return _receipt(conn, actor, item)
        if conn.execute(
            "SELECT id FROM therapeutic_assessment_data_items WHERE provider_user_id = ? AND idempotency_key = ?",
            (actor_id, key),
        ).fetchone():
            raise TherapeuticAssessmentError("idempotency_conflict", "幂等键已用于创建资料。", 409)
        if int(item["version"]) != expected:
            raise TherapeuticAssessmentError("version_conflict", "资料已更新，请刷新后重试。", 409)
        if payload.get("purpose", item["purpose"]) != item["purpose"]:
            raise TherapeuticAssessmentError("validation_error", "本条资料的用途不能变更。")
        visibility = payload.get("visibility", item["visibility"])
        viewers = payload.get("allowed_viewer_ids", json_loads(item["allowed_viewer_ids_json"], []))
        expires = payload.get("expires_at", item["expires_at"])
        if visibility not in VISIBILITIES or not isinstance(viewers, list):
            raise TherapeuticAssessmentError("validation_error", "可见范围或查看者无效。")
        status = item["status"]
        if action == "withdraw":
            status = "withdrawn"
        elif actor_id == item["subject_user_id"]:
            status = "active"
        legal_hold = str(payload.get("legal_hold_reason") or "").strip()[:500] if action == "withdraw" else item.get("legal_hold_reason")
        timestamp = now_iso()
        changed = conn.execute(
            """UPDATE therapeutic_assessment_data_items SET visibility = ?, allowed_viewer_ids_json = ?,
            expires_at = ?, status = ?, legal_hold_reason = ?, withdrawn_at = ?,
            consent_version = consent_version + 1, version = version + 1, updated_at = ?
            WHERE id = ? AND version = ?""",
            (visibility, json_dumps(viewers), expires, status, legal_hold,
             timestamp if action == "withdraw" else item.get("withdrawn_at"), timestamp, item_id, expected),
        )
        if changed.rowcount != 1:
            raise TherapeuticAssessmentError("version_conflict", "资料已更新，请刷新后重试。", 409)
        conn.execute(
            """INSERT INTO therapeutic_assessment_data_consents
            (id, data_item_id, actor_id, action, visibility, allowed_viewer_ids_json, purpose,
             expires_at, consent_version, idempotency_key, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
            (new_id("ta_consent"), item_id, actor_id, action, visibility, json_dumps(viewers),
             item["purpose"], expires, int(item["consent_version"]) + 1, key, timestamp),
        )
        write_audit_log(conn, "therapeutic_assessment_data_consent_updated", actor_id, "therapeutic_assessment_data_item", item_id, {"action": action, "visibility": visibility})
        updated = conn.execute("SELECT * FROM therapeutic_assessment_data_items WHERE id = ?", (item_id,)).fetchone()
        result = _receipt(conn, actor, row_to_dict(updated))
        conn.commit()
        return result
