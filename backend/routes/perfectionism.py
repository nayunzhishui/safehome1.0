"""Owner-only workshop snapshots and atomic partial updates."""

import json

from flask import Blueprint, request

from database import connection_scope, now_iso
from routes.auth_utils import AuthError, auth_error_response, require_login
from routes.utils import fail, ok
from services.participant_safeguard_service import (
    ParticipantSafeguardError,
    assert_participant_capability,
    safeguards_enforced,
)
from services.perfectionism_merge_service import (
    MAX_STATE_BYTES,
    MergeError,
    _valid_custom_scenes as _valid_custom_scenes,  # legacy validator imports
    _valid_state,
    encode_state,
    initial_state,
    merge_state,
    screen_snapshot,
)
from services.risk_review_service import screen_text


bp = Blueprint("perfectionism", __name__, url_prefix="/api/perfectionism")


def _snapshot(conn, user_id):
    row = conn.execute("SELECT state_json, version FROM perfectionism_states WHERE user_id = ?", (user_id,)).fetchone()
    return {"state": json.loads(row["state_json"]), "version": int(row["version"])} if row else {"state": initial_state(), "version": 0}


@bp.get("/state")
def get_state():
    try:
        actor = require_login(allow_legacy_admin=False)
    except AuthError as exc:
        return auth_error_response(exc)
    with connection_scope() as conn:
        return ok(_snapshot(conn, actor["id"]))


@bp.post("/state")
def save_state():
    return _write_request(partial=False)


@bp.patch("/state/merge")
def merge_workshop_state():
    return _write_request(partial=True)


def _write_request(*, partial):
    try:
        actor = require_login(allow_legacy_admin=False)
        if safeguards_enforced():
            assert_participant_capability(actor["id"], "sensitive_text")
    except AuthError as exc:
        return auth_error_response(exc)
    except ParticipantSafeguardError as exc:
        return fail(exc.code, exc.message, status=exc.status, details=exc.details)
    if (request.content_length or 0) > MAX_STATE_BYTES:
        return fail("state_budget_exceeded" if partial else "payload_too_large", "工坊状态不能超过 64 KB。", status=413)
    raw_body = request.stream.read(MAX_STATE_BYTES + 1)
    if len(raw_body) > MAX_STATE_BYTES:
        return fail("state_budget_exceeded" if partial else "payload_too_large", "工坊状态不能超过 64 KB。", status=413)
    try:
        payload = json.loads(raw_body.decode("utf-8-sig"))
        if not isinstance(payload, dict):
            raise MergeError()
        if partial:
            key = request.headers.get("Idempotency-Key") or payload.get("client_mutation_id")
            return ok(merge_state(actor["id"], payload, key, screen_text))
        state, expected = payload.get("state"), payload.get("expected_version")
        if not _valid_state(state) or type(expected) is not int or expected < 0:
            raise ValueError("invalid state")
        encoded = encode_state({**initial_state(), **state})
        return ok(_replace_state(actor["id"], expected, encoded))
    except MergeError as exc:
        return fail(exc.code, str(exc), status=exc.status, details=exc.details)
    except (ValueError, TypeError, OverflowError, RecursionError):
        message = "请提交合法的工坊合并内容。" if partial else "请提交合法 state 和非负整数 expected_version。"
        return fail("validation_error", message, status=400)


def _replace_state(user_id, expected, encoded):
    timestamp = now_iso()
    with connection_scope() as conn:
        try:
            if expected == 0:
                mysql = getattr(conn, "provider", "sqlite") == "mysql"
                prefix = "INSERT IGNORE" if mysql else "INSERT"
                suffix = "" if mysql else " ON CONFLICT(user_id) DO NOTHING"
                cursor = conn.execute(
                    prefix + " INTO perfectionism_states (user_id, state_json, version, updated_at, created_at) "
                    "VALUES (?, ?, 1, ?, ?)" + suffix,
                    (user_id, encoded, timestamp, timestamp),
                )
            else:
                cursor = conn.execute(
                    "UPDATE perfectionism_states SET state_json = ?, version = version + 1, updated_at = ? "
                    "WHERE user_id = ? AND version = ?",
                    (encoded, timestamp, user_id, expected),
                )
            snapshot = _snapshot(conn, user_id)
            if cursor.rowcount != 1:
                raise MergeError("version_conflict", "另一端已更新，请合并最新状态后重试。", 409, snapshot)
            snapshot.update(screen_snapshot(conn, user_id, encoded, screen_text))
            return snapshot
        except Exception:
            conn.rollback()
            raise
