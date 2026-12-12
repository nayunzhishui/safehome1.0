"""Emotion thermometer endpoints for lightweight daily mood tracking."""

import re
from datetime import date, datetime, time, timedelta, timezone
from zoneinfo import ZoneInfo

from flask import Blueprint, request

from services.participant_safeguard_service import ParticipantSafeguardError, assert_participant_capability, safeguards_enforced

from database import ensure_user, get_connection, new_id, now_iso, row_to_dict, rows_to_dicts, write_audit_log
from routes.auth_utils import AuthError, auth_error_response, require_login, resolve_actor_user_id
from routes.utils import fail, ok
from services.risk_review_service import ensure_risk_review_record, should_create_risk_review
from services.unified_risk_engine import evaluate_and_persist
from services.idempotency_service import (
    IdempotencyConflictError,
    IdempotencyValidationError,
    canonical_request_hash,
    reserve_idempotency,
    store_idempotency_response,
)


bp = Blueprint("emotion_thermometer", __name__, url_prefix="/api/emotion-thermometer")
DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
LOCAL_TZ = ZoneInfo("Asia/Shanghai")


def _today_key() -> str:
    return datetime.now(LOCAL_TZ).date().isoformat()


def _local_datetime(value: str) -> datetime:
    normalized = str(value or "").strip().replace("Z", "+00:00")
    parsed = datetime.fromisoformat(normalized)
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=LOCAL_TZ)
    return parsed.astimezone(LOCAL_TZ)


def _local_day_key(value: str) -> str:
    return _local_datetime(value).date().isoformat()


def _date_bounds(day: str, previous_days=0):
    local_day = date.fromisoformat(day)
    start = datetime.combine(local_day - timedelta(days=previous_days), time.min, tzinfo=LOCAL_TZ)
    end = datetime.combine(local_day, time.max, tzinfo=LOCAL_TZ)
    return start.astimezone(timezone.utc).isoformat(), end.isoformat()


def thermometer_day_items(conn, user_id, day):
    start, end = _date_bounds(day)
    rows = conn.execute(
        "SELECT * FROM emotion_thermometer WHERE user_id = ? AND created_at >= ? AND created_at <= ? ORDER BY created_at ASC",
        (user_id, start, end),
    ).fetchall()
    items = [item for item in rows_to_dicts(rows) if _local_day_key(str(item["created_at"])) == day]
    items.sort(key=lambda item: _local_datetime(item["created_at"]))
    return items


def _normalize_level(value, minimum=1) -> int | None:
    if isinstance(value, bool) or (isinstance(value, float) and not value.is_integer()):
        return None
    try:
        level = int(value)
    except (TypeError, ValueError, OverflowError):
        return None
    if level < minimum or level > 10:
        return None
    return level


def _summary(items: list[dict]) -> dict:
    levels = [int(item["intensity_level"]) for item in items]
    valence_levels = [int(item["valence_level"]) for item in items if item.get("valence_level") is not None]
    arousal_levels = [int(item["arousal_level"]) for item in items if item.get("arousal_level") is not None]
    control_levels = [int(item["control_level"]) for item in items if item.get("control_level") is not None]
    if not levels:
        return {
            "count": 0,
            "min": None,
            "max": None,
            "avg": None,
            "valence_avg": None,
            "arousal_avg": None,
            "control_avg": None,
        }
    def avg(values: list[int]) -> float | None:
        return round(sum(values) / len(values), 2) if values else None

    return {
        "count": len(levels),
        "min": min(levels),
        "max": max(levels),
        "avg": round(sum(levels) / len(levels), 2),
        "valence_avg": avg(valence_levels),
        "arousal_avg": avg(arousal_levels),
        "control_avg": avg(control_levels),
    }


def _build_receipt(conn, user_id: str, record: dict) -> dict:
    """生成非评判、描述性的记录回执；不推断好坏或疗效。"""
    record_day = _local_datetime(str(record["created_at"])).date()
    start, end = _date_bounds(record_day.isoformat(), previous_days=7)
    rows = conn.execute(
        """
        SELECT intensity_level, control_level, created_at
        FROM emotion_thermometer
        WHERE user_id = ? AND created_at >= ? AND created_at <= ?
        ORDER BY created_at ASC
        """,
        (user_id, start, end),
    ).fetchall()
    today_rows = [row for row in rows if _local_datetime(str(row["created_at"])).date() == record_day]
    previous_week_rows = [
        row
        for row in rows
        if record_day - timedelta(days=7)
        <= _local_datetime(str(row["created_at"])).date()
        < record_day
    ]

    today_levels = [int(row["intensity_level"]) for row in today_rows]
    week_levels = [int(row["intensity_level"]) for row in previous_week_rows]
    today_average = round(sum(today_levels) / len(today_levels), 1)
    week_average = round(sum(week_levels) / len(week_levels), 1) if week_levels else None
    sequence = len(today_rows)
    level = int(record["intensity_level"])

    messages = [f"这是你今天的第 {sequence} 次记录。"]
    if sequence > 1:
        messages.append(f"今天记录的强度平均在 {today_average} 左右。")
    elif week_average is None:
        messages.append("继续记录几次后，可以在今日曲线里看看自己的变化。")
    if week_average is not None:
        difference = round(level - week_average, 1)
        if abs(difference) < 0.5:
            messages.append(f"这次和近七天平均值（约 {week_average}）比较接近。")
        elif difference > 0:
            messages.append(f"这次比近七天平均值（约 {week_average}）高一些；单次记录不代表趋势。")
        else:
            messages.append(f"这次比近七天平均值（约 {week_average}）低一些；单次记录不代表趋势。")

    return {
        "sequence_today": sequence,
        "local_date": record_day.isoformat(),
        "today_intensity_avg": today_average,
        "recent_week_intensity_avg": week_average,
        "messages": messages,
        "practice_available": True,
        "boundary_notice": "这是对你所记录内容的描述性回顾，不评价好坏，也不构成诊断或疗效判断。",
    }


@bp.post("")
def create_emotion_thermometer_record():
    payload = request.get_json(silent=True) or {}
    if not isinstance(payload, dict):
        return fail("validation_error", "请求正文必须是JSON对象。", status=400)
    try:
        user_id = resolve_actor_user_id(payload=payload)
    except AuthError as exc:
        return auth_error_response(exc)
    if safeguards_enforced():
        try:
            assert_participant_capability(user_id, "sensitive_text")
        except ParticipantSafeguardError as exc:
            return fail(exc.code, exc.message, status=exc.status, details=exc.details)

    level = _normalize_level(payload.get("intensity_level"), minimum=0)
    if level is None:
        return fail("invalid_intensity_level", "情绪强度必须是 0 到 10 之间的整数", status=400)
    valence_level = _normalize_level(payload.get("valence_level")) if payload.get("valence_level") is not None else None
    arousal_level = _normalize_level(payload.get("arousal_level")) if payload.get("arousal_level") is not None else None
    control_level = _normalize_level(payload.get("control_level")) if payload.get("control_level") is not None else None
    if payload.get("valence_level") is not None and valence_level is None:
        return fail("invalid_valence_level", "情绪愉悦度必须是 1 到 10 之间的整数", status=400)
    if payload.get("arousal_level") is not None and arousal_level is None:
        return fail("invalid_arousal_level", "身体唤起程度必须是 1 到 10 之间的整数", status=400)
    if payload.get("control_level") is not None and control_level is None:
        return fail("invalid_control_level", "可控感必须是 1 到 10 之间的整数", status=400)

    emotion_label = str(payload.get("emotion_label") or "").strip()
    if len(emotion_label) > 40:
        return fail("emotion_label_too_long", "情绪名称不能超过 40 字", status=400)

    brief_text = str(payload.get("brief_text") or "").strip()
    if len(brief_text) > 200:
        return fail("brief_text_too_long", "简短备注不能超过 200 字", status=400)

    scene_label = payload.get("scene_label")
    if scene_label is not None and not isinstance(scene_label, str):
        return fail("validation_error", "场景名称必须是文本。", status=400)
    scene_label = (scene_label or "").strip()
    if len(scene_label) > 40:
        return fail("validation_error", "场景名称不能超过 40 字。", status=400)
    if re.search(r"(?:CL|K)-\d+", scene_label, re.IGNORECASE):
        return fail("validation_error", "请填写场景名称，不要使用编码。", status=400)

    created_at = str(payload.get("created_at") or now_iso())
    try:
        created_at = _local_datetime(created_at).astimezone(timezone.utc).isoformat()
    except (TypeError, ValueError):
        return fail("invalid_created_at", "created_at 必须是有效的ISO时间", status=400)
    submission_id = str(request.headers.get("Idempotency-Key") or payload.get("client_submission_id") or "").strip()
    try:
        request_hash = canonical_request_hash(
            actor_id=user_id, endpoint="POST /api/emotion-thermometer", version="v1",
            payload={
                "intensity_level": level, "valence_level": valence_level,
                "arousal_level": arousal_level, "control_level": control_level,
                "emotion_label": emotion_label, "brief_text": brief_text,
                "scene_cluster": payload.get("scene_cluster"),
                **({"scene_label": scene_label} if scene_label else {}),
                "created_at": created_at if payload.get("created_at") else None,
            },
        ) if submission_id else None
    except IdempotencyValidationError as exc:
        return fail(exc.code, exc.message, status=400)
    record_id = new_id("thermo")
    with get_connection() as conn:
        ensure_user(conn, user_id, payload.get("nickname"))
        if submission_id:
            try:
                reservation = reserve_idempotency(
                    conn, actor_id=user_id, endpoint="POST /api/emotion-thermometer",
                    idempotency_key=submission_id, request_hash=request_hash,
                    resource_type="emotion_thermometer", resource_id=record_id,
                )
            except IdempotencyValidationError as exc:
                return fail(exc.code, exc.message, status=400)
            except IdempotencyConflictError:
                return fail("idempotency_conflict", "该提交标识已用于另一份请求。", status=409)
            if not reservation.created:
                if reservation.response is None:
                    return fail("idempotency_state_conflict", "原提交结果不可用。", status=409)
                return ok(reservation.response)
        risk_result = evaluate_and_persist(conn, user_id, {
            "text": [emotion_label, brief_text, scene_label], "temperature": level,
            "scene_cluster": payload.get("scene_cluster"),
        }, source_type="temperature")
        # Hash and screen the complete note before clipping only the stored display text.
        if scene_label and scene_label not in brief_text:
            brief_text = (f"【{scene_label}】{brief_text}" if brief_text else scene_label)[:200]
        conn.execute(
            """
            INSERT INTO emotion_thermometer (
                id, user_id, intensity_level, valence_level, arousal_level,
                control_level, emotion_label, brief_text, created_at, updated_at
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                record_id,
                user_id,
                level,
                valence_level,
                arousal_level,
                control_level,
                emotion_label,
                brief_text,
                created_at,
                now_iso(),
            ),
        )
        if should_create_risk_review(risk_result):
            ensure_risk_review_record(conn, user_id, "emotion_thermometer", record_id, risk_result)
        row = conn.execute("SELECT * FROM emotion_thermometer WHERE id = ?", (record_id,)).fetchone()
        record = row_to_dict(row)
        record["receipt"] = _build_receipt(conn, user_id, record)
        record["risk_level"] = risk_result["risk_level"]
        record["risk_assessment"] = risk_result
        if risk_result.get("risk_level") == "high":
            record["safe_response"] = risk_result.get("safe_response")
        if submission_id:
            store_idempotency_response(conn, idempotency_record_id=reservation.id, response=record, response_status=201)
        conn.commit()
    return ok(record, status=201)


@bp.delete("/<record_id>")
def delete_own_emotion_thermometer_record(record_id: str):
    try:
        actor = require_login(allow_legacy_admin=False)
    except AuthError as exc:
        return auth_error_response(exc)
    with get_connection() as conn:
        row = conn.execute("SELECT user_id FROM emotion_thermometer WHERE id = ?", (record_id,)).fetchone()
        if row is None:
            return fail("not_found", "没有找到对应的情绪温度记录。", status=404)
        if row["user_id"] != actor["id"]:
            return fail("forbidden", "只能删除本人的情绪温度记录。", status=403)
        conn.execute("DELETE FROM emotion_thermometer WHERE id = ? AND user_id = ?", (record_id, actor["id"]))
        conn.execute(
            "UPDATE core_idempotency_records SET response_json = NULL WHERE actor_id = ? AND resource_type = 'emotion_thermometer' AND resource_id = ?",
            (actor["id"], record_id),
        )
        write_audit_log(conn, "delete_own_emotion_thermometer", str(actor["id"]), "emotion_thermometer", record_id, {})
        conn.commit()
    return ok({"id": record_id, "deleted": True})


RANGE_DAYS = {"today": 1, "7d": 7, "30d": 30}


def thermometer_range_items(conn, user_id: str, end_day: str, days: int) -> tuple[str, list[dict], list[dict]]:
    start, end = _date_bounds(end_day, previous_days=max(0, days - 1))
    end_local = date.fromisoformat(end_day)
    start_local = end_local - timedelta(days=max(0, days - 1))
    start_key = start_local.isoformat()
    rows = conn.execute(
        "SELECT id, user_id, intensity_level, valence_level, arousal_level, control_level, emotion_label, brief_text, created_at, updated_at FROM emotion_thermometer WHERE user_id = ? AND created_at >= ? AND created_at <= ? ORDER BY created_at ASC",
        (user_id, start, end),
    ).fetchall()
    items = [
        item
        for item in rows_to_dicts(rows)
        if start_key <= _local_day_key(str(item["created_at"])) <= end_day
    ]
    items.sort(key=lambda item: _local_datetime(item["created_at"]))
    grouped: dict[str, list[dict]] = {}
    for item in items:
        grouped.setdefault(_local_day_key(str(item["created_at"])), []).append(item)
    daily_series = []
    for day_key in sorted(grouped):
        day_rows = grouped[day_key]
        levels = [int(row["intensity_level"]) for row in day_rows]
        latest = day_rows[-1]
        daily_series.append(
            {
                "date": day_key,
                "count": len(levels),
                "min": min(levels),
                "max": max(levels),
                "avg": round(sum(levels) / len(levels), 2),
                "latest_level": int(latest["intensity_level"]),
                "latest_emotion": str(latest.get("emotion_label") or ""),
                "latest_note": str(latest.get("brief_text") or ""),
                "latest_at": str(latest.get("created_at") or ""),
            }
        )
    return start_key, items, daily_series


@bp.get("/day")
def get_emotion_thermometer_day():
    try:
        user_id = resolve_actor_user_id(request.args.get("user_id"))
    except AuthError as exc:
        return auth_error_response(exc)

    day = request.args.get("date") or _today_key()
    if not DATE_RE.match(day):
        return fail("invalid_date", "date 必须使用 YYYY-MM-DD 格式", status=400)
    try:
        _date_bounds(day)
    except ValueError:
        return fail("invalid_date", "date 必须是有效日期", status=400)
    range_param = str(request.args.get("range") or "").strip().lower()
    if range_param and range_param not in RANGE_DAYS:
        return fail("invalid_range", "range 仅支持 today、7d 或 30d", status=400)
    with get_connection() as conn:
        if range_param and range_param != "today":
            start_day, items, daily_series = thermometer_range_items(conn, user_id, day, RANGE_DAYS[range_param])
            return ok(
                {
                    "user_id": user_id,
                    "date": day,
                    "range": range_param,
                    "start_date": start_day,
                    "end_date": day,
                    "items": items,
                    "daily_series": daily_series,
                    "summary": _summary(items),
                    "boundary_notice": "情绪温度计只用于自我观察和练习提示，不构成诊断或筛查。",
                }
            )
        items = thermometer_day_items(conn, user_id, day)
    return ok(
        {
            "user_id": user_id,
            "date": day,
            "items": items,
            "summary": _summary(items),
            "boundary_notice": "情绪温度计只用于自我观察和练习提示，不构成诊断或筛查。",
        }
    )


@bp.get("/trend")
def get_emotion_thermometer_trend():
    try:
        user_id = resolve_actor_user_id(request.args.get("user_id"))
    except AuthError as exc:
        return auth_error_response(exc)

    range_param = str(request.args.get("range") or "7d").strip().lower()
    if range_param not in RANGE_DAYS:
        return fail("invalid_range", "range 仅支持 today、7d 或 30d", status=400)
    day = request.args.get("date") or _today_key()
    if not DATE_RE.match(day):
        return fail("invalid_date", "date 必须使用 YYYY-MM-DD 格式", status=400)
    try:
        _date_bounds(day)
    except ValueError:
        return fail("invalid_date", "date 必须是有效日期", status=400)
    with get_connection() as conn:
        start_day, items, daily_series = thermometer_range_items(conn, user_id, day, RANGE_DAYS[range_param])
    return ok(
        {
            "user_id": user_id,
            "range": range_param,
            "date": day,
            "start_date": start_day,
            "end_date": day,
            "items": items,
            "daily_series": daily_series,
            "summary": _summary(items),
            "boundary_notice": "情绪温度计只用于自我观察和练习提示，不构成诊断或筛查。",
        }
    )
