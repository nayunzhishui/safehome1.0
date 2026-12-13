"""Weekly report endpoints."""

import re
from datetime import date, datetime, timezone
from math import isfinite

from flask import Blueprint, current_app, request

from config import effective_deployment_channel
from database import get_connection, json_dumps, json_loads, new_id, now_iso, row_to_dict, write_audit_log
from routes.auth_utils import AuthError, auth_error_response, require_role, resolve_actor_user_id
from routes.utils import fail, ok
from services.field_crypto_service import anonymized_digest
from services.goal_query_service import mask_goal_text
from services.report_service import build_weekly_report
from services.research_access_service import staff_record_scope_clause

bp = Blueprint("reports", __name__, url_prefix="/api")


def _build_report(user_id: str, week_start: str | None):
    try:
        return build_weekly_report(user_id=user_id, week_start=week_start), None
    except (TypeError, ValueError):
        return None, fail("validation_error", "week_start 必须使用 YYYY-MM-DD 格式。", status=400)


def _weekly_report_view_id(user_id: str, week_start: str) -> str:
    return f"weekly-view:{user_id}:{week_start}"


def _report_values(report: dict) -> tuple:
    return (
        report["week_end"],
        json_dumps(report["frequent_scenes"]),
        json_dumps(report["frequent_emotions"]),
        json_dumps(report["common_patterns"]),
        json_dumps(report["completed_cards"]),
        json_dumps(report.get("assessment_summary", {})),
        json_dumps(report.get("thermometer_summary", {})),
        json_dumps(report.get("training_effectiveness_summary", {})),
        report["next_week_suggestion"],
    )


def _parse_ts(value: str | None) -> datetime | None:
    if not value:
        return None
    try:
        parsed = datetime.fromisoformat(str(value).replace("Z", "+00:00"))
    except ValueError:
        return None
    return parsed.astimezone(timezone.utc) if parsed.tzinfo else parsed.replace(tzinfo=timezone.utc)


def _merge_stored_snapshot(report: dict, row: dict) -> dict:
    return {
        **report,
        "id": row["id"],
        "week_end": row.get("week_end") or report["week_end"],
        "frequent_scenes": json_loads(row.get("frequent_scenes_json"), report["frequent_scenes"]),
        "frequent_emotions": json_loads(row.get("frequent_emotions_json"), report["frequent_emotions"]),
        "common_patterns": json_loads(row.get("common_patterns_json"), report["common_patterns"]),
        "completed_cards": json_loads(row.get("completed_cards_json"), report["completed_cards"]),
        "assessment_summary": json_loads(row.get("assessment_summary_json"), report.get("assessment_summary", {})),
        "thermometer_summary": json_loads(row.get("thermometer_summary_json"), report.get("thermometer_summary", {})),
        "training_effectiveness_summary": json_loads(
            row.get("training_effectiveness_summary_json"),
            report.get("training_effectiveness_summary", {}),
        ),
        "next_week_suggestion": row.get("next_week_suggestion") or report["next_week_suggestion"],
    }


def _persist_weekly_report(user_id: str, report: dict, *, computed_at: str | None = None) -> tuple[dict, bool]:
    report_values = _report_values(report)
    effective_computed_at = computed_at or now_iso()
    computed_dt = _parse_ts(effective_computed_at)
    with get_connection() as conn:
        provider = getattr(conn, "provider", "sqlite")
        if provider == "sqlite":
            conn.execute("BEGIN IMMEDIATE")
            lock_clause = ""
        else:
            conn.execute("SELECT id FROM users WHERE id = ? FOR UPDATE", (user_id,)).fetchone()
            lock_clause = " FOR UPDATE"
        existing = conn.execute(
            """
            SELECT id, week_end, frequent_scenes_json, frequent_emotions_json,
                   common_patterns_json, completed_cards_json, assessment_summary_json,
                   thermometer_summary_json, training_effectiveness_summary_json,
                   next_week_suggestion, created_at
            FROM weekly_reports
            WHERE user_id = ? AND week_start = ?
            ORDER BY created_at DESC, id DESC
            LIMIT 1
            """ + lock_clause,
            (user_id, report["week_start"]),
        ).fetchone()
        if existing is not None:
            existing_dict = row_to_dict(existing)
            report_id = existing_dict["id"]
            existing_ts = existing_dict.get("created_at")
            existing_dt = _parse_ts(existing_ts)
            if existing_dt is not None and computed_dt is not None and existing_dt > computed_dt:
                return {**_merge_stored_snapshot(report, existing_dict), "idempotency_replayed": True}, True
            now_ts = now_iso()
            now_dt = _parse_ts(now_ts)
            write_ts = now_ts
            if computed_dt is not None and (now_dt is None or computed_dt > now_dt):
                write_ts = effective_computed_at
            updated = conn.execute(
                """
                UPDATE weekly_reports
                SET week_end = ?, frequent_scenes_json = ?, frequent_emotions_json = ?,
                    common_patterns_json = ?, completed_cards_json = ?,
                    assessment_summary_json = ?, thermometer_summary_json = ?,
                    training_effectiveness_summary_json = ?, next_week_suggestion = ?,
                    created_at = ?
                WHERE id = ? AND created_at = ?
                """,
                (*report_values, write_ts, report_id, existing_ts),
            )
            if updated.rowcount != 1:
                latest = conn.execute(
                    """
                    SELECT id, week_end, frequent_scenes_json, frequent_emotions_json,
                           common_patterns_json, completed_cards_json, assessment_summary_json,
                           thermometer_summary_json, training_effectiveness_summary_json,
                           next_week_suggestion, created_at
                    FROM weekly_reports
                    WHERE id = ?
                    """,
                    (report_id,),
                ).fetchone()
                if latest is not None:
                    return {**_merge_stored_snapshot(report, row_to_dict(latest)), "idempotency_replayed": True}, True
            replayed = True
        else:
            report_id = new_id("weekly")
            now_ts = now_iso()
            now_dt = _parse_ts(now_ts)
            write_ts = now_ts
            if computed_dt is not None and (now_dt is None or computed_dt > now_dt):
                write_ts = effective_computed_at
            conn.execute(
                """
                INSERT INTO weekly_reports (
                    id, user_id, week_start, week_end, frequent_scenes_json,
                    frequent_emotions_json, common_patterns_json,
                    completed_cards_json, assessment_summary_json,
                    thermometer_summary_json, training_effectiveness_summary_json,
                    next_week_suggestion, created_at
                )
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    report_id,
                    user_id,
                    report["week_start"],
                    *report_values,
                    write_ts,
                ),
            )
            replayed = False
        conn.commit()
    return {**report, "id": report_id, "idempotency_replayed": replayed}, replayed


@bp.get("/weekly-report")
def weekly_report():
    try:
        user_id = resolve_actor_user_id(request.args.get("user_id"))
    except AuthError as exc:
        return auth_error_response(exc)
    report, error_response = _build_report(user_id, request.args.get("week_start"))
    if error_response:
        return error_response
    return ok({"id": _weekly_report_view_id(user_id, report["week_start"]), **report})


@bp.post("/weekly-report")
def save_weekly_report():
    payload = request.get_json(silent=True) or {}
    if not isinstance(payload, dict):
        return fail("validation_error", "请求正文必须是 JSON 对象。", status=400)
    try:
        user_id = resolve_actor_user_id(request.args.get("user_id"), payload=payload)
    except AuthError as exc:
        return auth_error_response(exc)
    computed_at = now_iso()
    report, error_response = _build_report(
        user_id,
        payload.get("week_start") or request.args.get("week_start"),
    )
    if error_response:
        return error_response
    saved, replayed = _persist_weekly_report(user_id, report, computed_at=computed_at)
    return ok(saved, status=200 if replayed else 201)


def _staff_report_filters(args):
    week = args.get("week_start", args.get("week"))
    if week is not None:
        try:
            valid = date.fromisoformat(week).isoformat() == week == args.get("week", week)
        except ValueError:
            valid = False
        if not valid:
            raise ValueError("week_start 或 week 必须为一致的 YYYY-MM-DD 日期。")
    keyword = args.get("q", "")
    if len(keyword) > 100:
        raise ValueError("q 最多 100 个字符。")
    limit, offset = args.get("limit", "100"), args.get("offset", "0")
    if not re.fullmatch(r"[0-9]{1,3}", limit) or not 1 <= int(limit) <= 200:
        raise ValueError("limit 必须为 1 至 200 的整数。")
    if not re.fullmatch(r"[0-9]{1,6}", offset) or int(offset) > 100_000:
        raise ValueError("offset 必须为 0 至 100000 的整数。")
    return week, keyword.strip(), int(limit), int(offset)


def _snapshot(data, field, default):
    try:
        value = json_loads(data.get(field + "_json"), default)
    except (TypeError, ValueError):
        return default
    return value if isinstance(value, type(default)) else default


def _numeric_summary(source, *fields):
    if not isinstance(source, dict):
        return {}
    return {key: source[key] for key in fields if key in source and (
        source[key] is None or type(source[key]) is int
        or (type(source[key]) is float and isfinite(source[key]))
    )}


def _staff_report_labels(data, field):
    labels = []
    for item in _snapshot(data, field, []):
        if isinstance(item, str):
            labels.append(mask_goal_text(item)[0])
        elif (isinstance(item, list) and len(item) == 2
              and isinstance(item[0], str) and type(item[1]) is int):
            labels.append([mask_goal_text(item[0])[0], item[1]])
    return labels


def _staff_report_item(data):
    # Stored training summaries may contain free-text skip reasons. Project only
    # the numeric indicators; don't return the personal snapshot wholesale.
    assessment = _snapshot(data, "assessment_summary", {})
    thermometer = _snapshot(data, "thermometer_summary", {})
    training = _snapshot(data, "training_effectiveness_summary", {})
    assessment_view = _numeric_summary(assessment, "count", "profile_position_count", "requires_review_count")
    thermometer_view = _numeric_summary(
        thermometer, "count", "avg_intensity", "min_intensity", "max_intensity",
        "avg_valence", "avg_arousal", "avg_control", "first_half_median", "second_half_median",
    )
    if thermometer.get("intensity_trend") in ("none", "single", "steady", "up", "down"):
        thermometer_view["intensity_trend"] = thermometer["intensity_trend"]
    checkins = _numeric_summary(training.get("checkins"), "count", "completed_count", "average_emotion_delta")
    suggestion = data.get("next_week_suggestion") or ""
    # Personal reports persist the safety message but not next_week_support.
    # This is a historical routing hint, not a live risk assessment.
    support_first = (
        suggestion.startswith("这周的记录里有一些可能需要更多支持")
        or any(s.get("support_first") is True or s.get("show_support_first") is True
               for s in (assessment, thermometer, training))
        or (assessment_view.get("requires_review_count") or 0) > 0
    )
    return {
        "id": data["id"],
        "anonymous_id": (data.get("anonymous_id") or "").strip() or f"anon_{anonymized_digest(data['user_id'])[:12]}",
        "participant_nickname": "",
        "week_start": data.get("week_start") or "",
        "week_end": data.get("week_end") or "",
        "frequent_scenes": _staff_report_labels(data, "frequent_scenes"),
        "frequent_emotions": _staff_report_labels(data, "frequent_emotions"),
        "common_patterns": _staff_report_labels(data, "common_patterns"),
        "completed_cards": _staff_report_labels(data, "completed_cards"),
        "support_first": support_first,
        "assessment_summary": assessment_view,
        "thermometer_summary": thermometer_view,
        "training_effectiveness_summary": {"checkins": checkins} if checkins else {},
        "next_week_suggestion": mask_goal_text(suggestion)[0],
        "created_at": data.get("created_at") or "",
    }


@bp.get("/weekly-reports")
def list_weekly_reports_for_staff():
    try:
        actor = require_role("researcher", "supervisor", "admin", allow_legacy_admin=False)
    except AuthError as exc:
        return auth_error_response(exc)
    role = actor.get("original_role") or actor["role"]
    if role not in {"admin", "researcher", "supervisor"} or (
        effective_deployment_channel(current_app.config)["deployment_channel"] != "internal_admin"
    ):
        return fail("forbidden", "仅限内部工作台工作人员查看周报。", status=403)
    try:
        week, keyword, limit, offset = _staff_report_filters(request.args)
    except ValueError as exc:
        return fail("validation_error", str(exc), status=400)

    scope, params = staff_record_scope_clause(actor, "r.user_id")
    where = [scope]
    if week:
        where.append("r.week_start = ?")
        params.append(week)
    if keyword:
        # Search by anonymous number, never by the participant's real nickname.
        pattern = keyword.replace("!", "!!").replace("%", "!%").replace("_", "!_")
        where.append("(r.next_week_suggestion LIKE ? ESCAPE '!' OR r.frequent_scenes_json LIKE ? ESCAPE '!' "
                     "OR u.anonymous_id LIKE ? ESCAPE '!')")
        params.extend([f"%{pattern}%"] * 3)
    source_sql = "FROM weekly_reports r JOIN users u ON u.id = r.user_id WHERE " + " AND ".join(where)
    with get_connection() as conn:
        total_row = conn.execute(f"SELECT COUNT(*) AS count {source_sql}", params).fetchone()
        rows = conn.execute(
            f"""
            SELECT r.id, r.user_id, r.week_start, r.week_end, u.anonymous_id,
                   r.frequent_scenes_json, r.frequent_emotions_json,
                   r.common_patterns_json, r.completed_cards_json,
                   r.assessment_summary_json, r.thermometer_summary_json,
                   r.training_effectiveness_summary_json, r.next_week_suggestion, r.created_at
            {source_sql}
            ORDER BY r.created_at DESC, r.id DESC
            LIMIT ? OFFSET ?
            """,
            (*params, limit, offset),
        ).fetchall()
        items = [_staff_report_item(row_to_dict(row)) for row in rows]
        write_audit_log(
            conn, action="list_weekly_reports_admin", actor_id=actor["id"],
            target_type="weekly_reports", target_id="all",
            metadata={"route": "/api/weekly-reports", "role": role, "limit": limit, "offset": offset,
                      "row_count": len(items), "has_keyword": bool(keyword), "has_week": bool(week)},
        )
        conn.commit()
    return ok({"items": items, "total": int(total_row["count"]), "limit": limit, "offset": offset})
