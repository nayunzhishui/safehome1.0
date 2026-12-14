"""Atomic, owner-scoped workshop mutations. No application-wide writer lock."""

import hashlib
import json
import math
import random
import sqlite3
import time

from database import connection_scope, now_iso
from services.idempotency_service import (
    IdempotencyConflictError,
    IdempotencyValidationError,
    canonical_request_hash,
    reserve_idempotency,
    store_idempotency_response,
)


ENDPOINT = "/api/perfectionism/state/merge"
MAX_STATE_BYTES = 64 * 1024
MAX_ATTEMPTS = 5
# Use the existing persisted keys, so legacy GET and POST never see a 23rd key.
ALIASES = {
    "referee_records": "referee_rewrites",
    "micro_experiments": "imperfection_list",
    "soothing_quotes": "tonight_phrases",
    "selected_tiles": "self_check_grid",
    "grid_state": "self_check_grid",
}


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


class MergeError(Exception):
    def __init__(self, code="validation_error", message="工坊合并内容无效。", status=400, details=None):
        super().__init__(message)
        self.code, self.status, self.details = code, status, details


class _RetryWrite(Exception):
    """The row appeared or its version changed after our read."""


def _compact(value):
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"), allow_nan=False, sort_keys=True)


def encode_state(state):
    encoded = _compact(state)
    if len(encoded.encode("utf-8")) > MAX_STATE_BYTES:
        raise MergeError("state_budget_exceeded", "工坊状态不能超过 64 KB。", 413)
    return encoded


def _digest(*path):
    return hashlib.sha256(_compact(path).encode("utf-8")).hexdigest()


class _Changes:
    """Conflict footprints, not state copies. Different paths can rebase safely."""

    def __init__(self):
        self.writes = set()
        self.guards = set()

    def touch(self, *path):
        key = _digest(*path)
        self.writes.add(key)
        self.guards.add(key)

    def additive(self, *path):
        # Two increments commute; neither commutes with an absolute assignment.
        self.writes.add(_digest(*path))
        self.guards.add(_digest(*path, "absolute"))

    def record(self, field, item_id, update):
        # An upsert guards only its own fields plus a prior deletion. Deletion
        # guards every earlier change to this ID, including partial updates.
        self.writes.add(_digest(field, item_id))
        if update is None:
            self.guards.add(_digest(field, item_id))
            self.writes.add(_digest(field, item_id, "removed"))
        else:
            self.guards.add(_digest(field, item_id, "removed"))
            for key in update.keys() - {"id"}:
                self.touch(field, item_id, "field", key)


def _valid_id(value):
    return (isinstance(value, str) and bool(value.strip())) or type(value) is int


def _merge_list(field, current, ops, changes):
    if not isinstance(current, list) or ops.keys() - {"upsert", "remove_ids", "add", "remove"}:
        raise MergeError()
    if any(not isinstance(values, list) for values in ops.values()) or not any(ops.values()):
        raise MergeError()
    updates = {}
    for item in ops.get("upsert", []):
        if not isinstance(item, dict) or not _valid_id(item.get("id")) or item["id"] in updates:
            raise MergeError()
        updates[item["id"]] = item
    for item_id in ops.get("remove_ids", []):
        if not _valid_id(item_id) or item_id in updates:
            raise MergeError()
        updates[item_id] = None
    for item_id, update in updates.items():
        changes.record(field, item_id, update)

    # Legacy lists may contain both plain values and records. Never guess a
    # record's identity from its position or replace a whole list by union.
    plain = {}
    for operation in ("remove", "add"):
        values = {}
        for item in ops.get(operation, []):
            if not (isinstance(item, str) or isinstance(item, dict) and "id" not in item):
                raise MergeError()
            values[_compact(item)] = item
            changes.touch(field, "plain", item)
        plain[operation] = values
    if plain["add"].keys() & plain["remove"].keys():
        raise MergeError()

    result, seen = [], set()
    for old in current:
        item_id = old.get("id") if isinstance(old, dict) else None
        if _valid_id(item_id) and item_id in updates:
            if item_id in seen:
                raise MergeError(message="原记录标识重复，请先核对最新状态。")
            seen.add(item_id)
            if updates[item_id] is not None:
                result.append({**old, **updates[item_id]})
        elif plain["remove"] or plain["add"]:
            token = _compact(old)
            if token not in plain["remove"]:
                result.append(old)
                plain["add"].pop(token, None)
        else:
            result.append(old)
    result.extend(item for key, item in updates.items() if key not in seen and item is not None)
    result.extend(plain["add"].values())
    return result


def _merge_mastery(state, patch, changes):
    mastery = state.setdefault("workshop_mastery", {})
    absolute = patch.get("workshop_mastery", {})
    deltas = patch.get("mastery_deltas", {})
    for group, additive in ((absolute, False), (deltas, True)):
        if not isinstance(group, dict) or not isinstance(mastery, dict):
            raise MergeError()
        for workshop, entry in group.items():
            if not isinstance(entry, dict) or not entry:
                raise MergeError()
            record = mastery.setdefault(workshop, {})
            if not isinstance(record, dict):
                raise MergeError()
            for metric, value in entry.items():
                path = ("workshop_mastery", workshop, metric)
                is_count = metric in {"l1", "l2", "l3", *MASTERY_COUNTER_KEYS} or metric.endswith(
                    ("_count", "_times", "_days", "_total", "_sessions", "_runs")
                )
                if is_count and (type(value) is not int or value < 0):
                    raise MergeError()
                if not additive:
                    changes.touch(*path)
                    changes.writes.add(_digest(*path, "absolute"))
                    record[metric] = value
                    continue
                if metric in absolute.get(workshop, {}):
                    raise MergeError()
                changes.additive(*path)
                if is_count:
                    previous = record.get(metric, 0)
                    if type(previous) is not int or previous < 0:
                        raise MergeError()
                    record[metric] = previous + value
                elif metric in {"last_stamp_code", "updated_at"} and isinstance(value, str):
                    record[metric] = value
                else:
                    raise MergeError()


def _operations(payload):
    raw = {k: v for k, v in payload.items() if k not in {"client_mutation_id", "expected_version"}}
    if "patch" in raw:
        nested = raw.pop("patch")
        if not isinstance(nested, dict) or raw.keys() - {"mastery_deltas"} or raw.keys() & nested.keys():
            raise MergeError()
        raw.update(nested)
    patch = {}
    for name, change in raw.items():
        field = ALIASES.get(name, name)
        if field in patch or not isinstance(change, dict) or not change:
            raise MergeError()
        patch[field] = change
    if not patch or patch.keys() - ALLOWED_STATE_KEYS - {"mastery_deltas"}:
        raise MergeError()
    return patch


def _merge(state, patch):
    changes = _Changes()
    for field, ops in patch.items():
        if field in {"workshop_mastery", "mastery_deltas"}:
            continue
        if field in {"judge_scales", "self_check_grid", "weekly_plan_anchors"}:
            old = state.get(field, {})
            if not isinstance(old, dict):
                raise MergeError(message="旧版周计划不是分字段对象，请先核对最新状态。")
            for key in ops:
                changes.touch(field, key)
            state[field] = {**old, **ops}
        elif field in {"value_weights", "desired_value_weights"}:
            if any(type(v) not in (int, float) or not 0 <= v <= 100 for v in ops.values()):
                raise MergeError()
            if not math.isclose(sum(ops.values()), 100, rel_tol=0, abs_tol=1e-8):
                raise MergeError(message="请一次提交合计为 100 的完整权重。")
            changes.touch(field)
            state[field] = ops
        else:
            state[field] = _merge_list(field, state.get(field, []), ops, changes)
    if "workshop_mastery" in patch or "mastery_deltas" in patch:
        _merge_mastery(state, patch, changes)
    return changes


def _can_rebase(conn, actor, generation, expected, version, changes):
    # A missing receipt (including a full POST), a reset, or an unverifiable
    # history is never proof that a stale mutation is safe. Bound DB work.
    if not 0 < version - expected <= 128:
        return False
    required = {f"{generation}:{n}" for n in range(expected + 1, version + 1)}
    marks = ",".join("?" for _ in required)
    rows = conn.execute(
        "SELECT resource_id, response_json FROM core_idempotency_records "
        f"WHERE actor_id = ? AND endpoint = ? AND resource_id IN ({marks})",
        (actor, ENDPOINT, *required),
    ).fetchall()
    for row in rows:
        if row["resource_id"] not in required or not row["response_json"]:
            return False
        required.remove(row["resource_id"])
        touched = json.loads(row["response_json"]).get("touched")
        if not touched or not changes.guards.isdisjoint(touched):
            return False
    return not required


def _persist(conn, actor, encoded, version, timestamp):
    if version:
        cursor = conn.execute(
            "UPDATE perfectionism_states SET state_json = ?, version = version + 1, updated_at = ? "
            "WHERE user_id = ? AND version = ?",
            (encoded, timestamp, actor, version),
        )
        if cursor.rowcount != 1:
            raise _RetryWrite()
    else:
        try:
            conn.execute(
                "INSERT INTO perfectionism_states (user_id, state_json, version, updated_at, created_at) "
                "VALUES (?, ?, 1, ?, ?)",
                (actor, encoded, timestamp, timestamp),
            )
        except Exception as exc:
            if (isinstance(exc, sqlite3.IntegrityError) and "perfectionism_states.user_id" in str(exc)) or (
                exc.__class__.__name__ == "IntegrityError" and exc.args and exc.args[0] == 1062
            ):
                raise _RetryWrite() from exc
            raise


def _screening_text(encoded):
    # The unified engine joins text and free_text with one newline. For long
    # states, evaluate *all* overlapping windows without writing, then pass
    # the highest-priority signal to screen_text exactly once. Multiple writes
    # would turn one edit into several events in the rolling safety state.
    from services.input_validation_service import MAX_RISK_TEXT_CHARS
    from services.risk_service import RISK_ORDER, check_text_risk
    from services.unified_risk_engine import load_compiled_rules

    width = MAX_RISK_TEXT_CHARS - 1
    if len(encoded) <= width:
        return encoded
    priority = load_compiled_rules()[0]["high_risk_subtypes"]["priority_order"]

    def rank(text):
        result = check_text_risk(text, source="perfectionism")
        assessment = result["risk_assessment"]
        subtype = assessment["risk_subtype"]
        order = priority.index(subtype) if subtype in priority else len(priority)
        return RISK_ORDER[result["risk_level"]], -order, bool(assessment.get("needs_confirmation"))

    start = 0
    windows = []
    while start + width < len(encoded):
        windows.append(encoded[start:start + width])
        start += width - 256
    windows.append(encoded[start:])
    return max(windows, key=rank)


def screen_snapshot(conn, actor, encoded, screen_text):
    try:
        risk = screen_text(conn, actor, "perfectionism", actor, _screening_text(encoded), repeatable_source=True)
    except Exception as exc:
        if _transient(exc):
            raise
        raise MergeError("screening_unavailable", "暂时无法完成安全检查，请稍后重试。", 503) from exc
    if risk.get("risk_level") != "high":
        return {}
    result = {"risk_level": "high", "safe_response": risk.get("safe_response")}
    if risk.get("risk_assessment"):
        result["risk_assessment"] = risk["risk_assessment"]
    return result


def _write(conn, actor, payload, key, request_hash, screen_text):
    mysql = getattr(conn, "provider", "sqlite") == "mysql"
    if not mysql:
        conn.execute("BEGIN IMMEDIATE")
    row = conn.execute(
        "SELECT state_json, version, created_at FROM perfectionism_states WHERE user_id = ?"
        + (" FOR UPDATE" if mysql else ""),
        (actor,),
    ).fetchone()
    timestamp = now_iso()
    generation = row["created_at"] if row else timestamp
    version = int(row["version"]) if row else 0
    reservation = reserve_idempotency(
        conn, actor_id=actor, endpoint=ENDPOINT, idempotency_key=key, request_hash=request_hash,
        resource_type="perfectionism_state", resource_id=f"{generation}:{version + 1}",
    )
    if not reservation.created:
        receipt = (reservation.response or {}).get("receipt", {})
        number = receipt.get("version")
        if type(number) is not int or number > version or reservation.resource_id != f"{generation}:{number}":
            raise IdempotencyConflictError("已提交的状态已不可用。")
        return receipt

    expected = payload.get("expected_version", version)
    if type(expected) is not int or expected < 0:
        raise MergeError()
    state = initial_state()
    if row:
        state.update(json.loads(row["state_json"]))
    changes = _merge(state, _operations(payload))
    if expected != version and not _can_rebase(conn, actor, generation, expected, version, changes):
        latest = json.loads(row["state_json"]) if row else initial_state()
        raise MergeError("version_conflict", "另一端已更新，请合并最新状态后重试。", 409,
                         {"state": latest, "version": version})
    encoded = encode_state(state)
    if not _valid_state(state):
        raise MergeError()
    _persist(conn, actor, encoded, version, timestamp)
    receipt = {"version": version + 1, **screen_snapshot(conn, actor, encoded, screen_text)}
    # Do not retain another copy of free text. Over-large footprints cause a
    # conservative conflict on stale writes rather than unbounded receipts.
    store_idempotency_response(
        conn, idempotency_record_id=reservation.id, response_status=200,
        response={"receipt": receipt, "touched": sorted(changes.writes) if len(changes.writes) <= 900 else None},
    )
    return receipt


def _transient(exc):
    if isinstance(exc, _RetryWrite):
        return True
    if isinstance(exc, sqlite3.OperationalError):
        return (getattr(exc, "sqlite_errorcode", 0) & 255) in (5, 6) or "locked" in str(exc).lower()
    return bool(exc.args and exc.args[0] in (1205, 1213))


def _backoff(attempt):
    time.sleep(random.uniform(0.005, 0.015) * 2 ** attempt)


def merge_state(actor, payload, key, screen_text):
    if not isinstance(payload, dict) or not isinstance(key, str) or not key.strip():
        raise MergeError("missing_idempotency_key", "请提供提交标识。")
    if "client_mutation_id" in payload and payload["client_mutation_id"] != key:
        raise MergeError("invalid_idempotency_key", "两个提交标识不一致。")
    try:
        digest = canonical_request_hash(
            actor_id=actor, endpoint=ENDPOINT, version="1", payload=payload, ignored_fields={"client_mutation_id"},
        )
        for attempt in range(MAX_ATTEMPTS):
            try:
                with connection_scope() as conn:
                    try:
                        return _write(conn, actor, payload, key, digest, screen_text)
                    except Exception:
                        conn.rollback()
                        raise
            except Exception as exc:
                if not _transient(exc):
                    raise
                if attempt + 1 == MAX_ATTEMPTS:
                    raise MergeError("state_busy", "工坊正在同步，请使用原提交标识重试。", 503) from exc
                _backoff(attempt)
    except IdempotencyConflictError as exc:
        raise MergeError(exc.code, str(exc), 409) from exc
    except IdempotencyValidationError as exc:
        if exc.code == "idempotency_payload_too_large":
            raise MergeError("state_budget_exceeded", "工坊状态不能超过 64 KB。", 413) from exc
        raise MergeError(exc.code, exc.message) from exc
