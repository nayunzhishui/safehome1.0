"""Owner-only workshop snapshots with atomic optimistic concurrency."""

import json
import math

from flask import Blueprint, request

from database import get_connection, now_iso
from routes.auth_utils import AuthError, auth_error_response, require_login
from routes.utils import fail, ok
from services.input_validation_service import normalize_risk_text
from services.risk_review_service import screen_text


bp = Blueprint("perfectionism", __name__, url_prefix="/api/perfectionism")
MAX_STATE_BYTES = 64 * 1024


def initial_state():
    return {"value_weights": {}, "judge_scales": {}, "imperfection_list": [], "repair_records": [], "self_check_grid": {}}


OPTIONAL_WEIGHT_KEYS = {"desired_value_weights"}
OPTIONAL_LIST_KEYS = {"pie_snapshots", "custom_swaps", "tonight_phrases", "referee_rewrites", "cool_down_notes", "rule_rewrites", "bedtime_closures"}
OPTIONAL_STRING_LIST_KEYS = {"saved_knowledge_card_ids", "read_knowledge_card_ids"}
OPTIONAL_STRUCT_KEYS = {"weekly_plan_anchors"}
ALLOWED_STATE_KEYS = set(initial_state()) | OPTIONAL_WEIGHT_KEYS | OPTIONAL_LIST_KEYS | OPTIONAL_STRING_LIST_KEYS | OPTIONAL_STRUCT_KEYS


def _snapshot(conn, user_id):
    row = conn.execute("SELECT state_json, version FROM perfectionism_states WHERE user_id = ?", (user_id,)).fetchone()
    return {"state": json.loads(row["state_json"]), "version": int(row["version"])} if row else {"state": initial_state(), "version": 0}


def _valid_state(state):
    if not isinstance(state, dict) or set(state) - ALLOWED_STATE_KEYS:
        return False
    for field, value in state.items():
        if field in {"value_weights", "desired_value_weights", "judge_scales"}:
            maximum = 100 if field != "judge_scales" else 10
            if not isinstance(value, dict) or any(
                not key or isinstance(level, bool) or not isinstance(level, (int, float))
                or not math.isfinite(level) or not 0 <= level <= maximum
                for key, level in value.items()
            ):
                return False
        elif field in {"imperfection_list", "repair_records", *OPTIONAL_LIST_KEYS}:
            if not isinstance(value, list) or len(value) > 200 or any(not isinstance(item, (dict, str)) for item in value):
                return False
        elif field in OPTIONAL_STRING_LIST_KEYS:
            if not isinstance(value, list) or len(value) > 200 or any(not isinstance(item, str) or not item.strip() or len(item) > 120 for item in value):
                return False
        elif field in OPTIONAL_STRUCT_KEYS:
            if not isinstance(value, (dict, list)):
                return False
        elif not isinstance(value, dict) or len(value) > 9 or any(
            key not in {str(index) for index in range(1, 10)} or not isinstance(checked, bool)
            for key, checked in value.items()
        ):
            return False
    return True


@bp.get("/state")
def get_state():
    try:
        actor = require_login(allow_legacy_admin=False)
    except AuthError as exc:
        return auth_error_response(exc)
    with get_connection() as conn:
        return ok(_snapshot(conn, actor["id"]))


@bp.post("/state")
def save_state():
    try:
        actor = require_login(allow_legacy_admin=False)
    except AuthError as exc:
        return auth_error_response(exc)
    if request.content_length is not None and request.content_length > MAX_STATE_BYTES:
        return fail("payload_too_large", "工坊状态不能超过 64 KB。", status=413)
    raw_body = request.stream.read(MAX_STATE_BYTES + 1)
    if len(raw_body) > MAX_STATE_BYTES:
        return fail("payload_too_large", "工坊状态不能超过 64 KB。", status=413)
    try:
        payload = json.loads(raw_body)
        state = payload.get("state") if isinstance(payload, dict) else None
        expected = payload.get("expected_version") if isinstance(payload, dict) else None
        if not _valid_state(state) or type(expected) is not int or expected < 0:
            raise ValueError("invalid state")
        encoded = json.dumps({**initial_state(), **state}, ensure_ascii=False, allow_nan=False)
    except (ValueError, TypeError, UnicodeDecodeError, RecursionError):
        return fail("validation_error", "请提交合法 state 和非负整数 expected_version。", status=400)
    normalize_risk_text(encoded)
    timestamp = now_iso()
    with get_connection() as conn:
        if expected == 0:
            prefix = "INSERT IGNORE" if getattr(conn, "provider", "sqlite") == "mysql" else "INSERT"
            suffix = "" if getattr(conn, "provider", "sqlite") == "mysql" else " ON CONFLICT(user_id) DO NOTHING"
            cursor = conn.execute(
                prefix + " INTO perfectionism_states (user_id, state_json, version, updated_at, created_at) VALUES (?, ?, 1, ?, ?)" + suffix,
                (actor["id"], encoded, timestamp, timestamp),
            )
        else:
            cursor = conn.execute(
                "UPDATE perfectionism_states SET state_json = ?, version = version + 1, updated_at = ? WHERE user_id = ? AND version = ?",
                (encoded, timestamp, actor["id"], expected),
            )
        snapshot = _snapshot(conn, actor["id"])
        if cursor.rowcount != 1:
            return fail("version_conflict", "另一端已更新，请合并最新状态后重试。", status=409, details=snapshot)
        screen_text(
            conn, actor["id"], "perfectionism", actor["id"], encoded,
            repeatable_source=True,
        )
        conn.commit()
    return ok(snapshot)
