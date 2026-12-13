"""Owner-only workshop snapshots with atomic optimistic concurrency."""

import json
import math

from flask import Blueprint, request

from database import get_connection, now_iso
from routes.auth_utils import AuthError, auth_error_response, require_login
from routes.utils import fail, ok
from services.participant_safeguard_service import (
    ParticipantSafeguardError,
    assert_participant_capability,
    safeguards_enforced,
)
from services.risk_review_service import screen_text


bp = Blueprint("perfectionism", __name__, url_prefix="/api/perfectionism")
MAX_STATE_BYTES = 64 * 1024


def initial_state():
    return {"value_weights": {}, "judge_scales": {}, "imperfection_list": [], "repair_records": [], "self_check_grid": {}}


OPTIONAL_WEIGHT_KEYS = {"desired_value_weights"}
OPTIONAL_LIST_KEYS = {
    "pie_snapshots",
    "custom_swaps",
    "tonight_phrases",
    "referee_rewrites",
    "cool_down_notes",
    "rule_rewrites",
    "bedtime_closures",
    "prevention_notes",
    "self_check_history",
    "if_then_anchors",
    "effective_phrases",
    "custom_scenes",
}
OPTIONAL_STRING_LIST_KEYS = {"saved_knowledge_card_ids", "read_knowledge_card_ids"}
OPTIONAL_STRUCT_KEYS = {"weekly_plan_anchors", "workshop_mastery"}
ALLOWED_STATE_KEYS = set(initial_state()) | OPTIONAL_WEIGHT_KEYS | OPTIONAL_LIST_KEYS | OPTIONAL_STRING_LIST_KEYS | OPTIONAL_STRUCT_KEYS
VALID_CLUSTER_IDS = {f"CL-0{index}" for index in range(1, 8)}
VALID_ANCHOR_REVIEW_STATUSES = {"worked", "adjusted", "not_triggered", ""}
MASTERY_COUNTER_KEYS = {
    "count", "counts", "total", "times", "uses", "sessions",
    "completions", "completed", "days", "practices", "runs",
}


def _snapshot(conn, user_id):
    row = conn.execute("SELECT state_json, version FROM perfectionism_states WHERE user_id = ?", (user_id,)).fetchone()
    return {"state": json.loads(row["state_json"]), "version": int(row["version"])} if row else {"state": initial_state(), "version": 0}


def _valid_custom_scenes(value):
    if not isinstance(value, list) or len(value) > 12:
        return False
    for item in value:
        if isinstance(item, str):
            if not item.strip() or len(item) > 40:
                return False
        elif isinstance(item, dict):
            raw_label = item.get("label") if "label" in item else item.get("name")
            if not isinstance(raw_label, str) or not raw_label.strip() or len(raw_label) > 40:
                return False
            if "cluster_id" in item and item["cluster_id"] not in (None, ""):
                cluster_id = item["cluster_id"]
                if not isinstance(cluster_id, str) or cluster_id.strip() not in VALID_CLUSTER_IDS:
                    return False
        else:
            return False
    return True


def _valid_if_then_anchors(value):
    if not isinstance(value, list) or len(value) > 50:
        return False
    for item in value:
        if isinstance(item, str):
            if not item.strip() or len(item) > 500:
                return False
        elif isinstance(item, dict):
            status = item.get("review_status")
            if status is not None and (not isinstance(status, str) or status not in VALID_ANCHOR_REVIEW_STATUSES):
                return False
            for text_key in ("trigger", "action", "plan_b", "cadence"):
                if text_key in item and item[text_key] is not None and not isinstance(item[text_key], str):
                    return False
        else:
            return False
    return True


def _valid_workshop_mastery(value):
    if not isinstance(value, dict) or len(value) > 20:
        return False
    for workshop_key, entry in value.items():
        if not isinstance(workshop_key, str) or not workshop_key.strip() or len(workshop_key) > 64 or not isinstance(entry, dict):
            return False
        for metric_key, metric_val in entry.items():
            if not isinstance(metric_key, str) or not metric_key.strip():
                return False
            is_counter = (
                metric_key in MASTERY_COUNTER_KEYS
                or metric_key.endswith(("_count", "_times", "_days", "_total", "_sessions", "_runs"))
            )
            if is_counter:
                if isinstance(metric_val, bool) or not isinstance(metric_val, (int, float)) or not math.isfinite(metric_val) or metric_val < 0:
                    return False
            elif isinstance(metric_val, (int, float)) and not isinstance(metric_val, bool):
                if not math.isfinite(metric_val):
                    return False
                if not any(token in metric_key for token in ("delta", "change", "drop")) and metric_val < 0:
                    return False
    return True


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
        elif field == "custom_scenes":
            if not _valid_custom_scenes(value):
                return False
        elif field == "if_then_anchors":
            if not _valid_if_then_anchors(value):
                return False
        elif field == "workshop_mastery":
            if not _valid_workshop_mastery(value):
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
    if safeguards_enforced():
        try:
            assert_participant_capability(actor["id"], "sensitive_text")
        except ParticipantSafeguardError as exc:
            return fail(exc.code, exc.message, status=exc.status, details=exc.details)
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
        risk_result = screen_text(
            conn, actor["id"], "perfectionism", actor["id"], encoded,
            repeatable_source=True,
        )
        conn.commit()
    if risk_result.get("risk_level") == "high":
        snapshot["risk_level"] = "high"
        snapshot["safe_response"] = risk_result.get("safe_response")
        if risk_result.get("risk_assessment"):
            snapshot["risk_assessment"] = risk_result["risk_assessment"]
    return ok(snapshot)
