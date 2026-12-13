"""Weekly report endpoints."""

from datetime import datetime, timezone

from flask import Blueprint, request

from database import get_connection, json_dumps, json_loads, new_id, now_iso, row_to_dict
from routes.auth_utils import AuthError, auth_error_response, require_role, resolve_actor_user_id
from routes.utils import fail, ok, parse_int
from services.field_crypto_service import anonymized_digest
from services.report_service import build_weekly_report
from services.research_access_service import participant_scope_clause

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


@bp.get("/weekly-reports")
def list_weekly_reports_for_staff():
    try:
        actor = require_role("researcher", "supervisor", "admin", allow_legacy_admin=False)
    except AuthError as exc:
        return auth_error_response(exc)

    limit = max(1, min(parse_int(request.args.get("limit"), 100) or 100, 200))
    offset = max(0, parse_int(request.args.get("offset"), 0) or 0)
    scope, params = participant_scope_clause(actor, "r.user_id") if actor["role"] == "researcher" else ("1 = 1", [])
    where = [scope]
    if request.args.get("week"):
        where.append("r.week_start = ?")
        params.append(request.args["week"])
    if request.args.get("q"):
        where.append("(r.next_week_suggestion LIKE ? OR r.frequent_scenes_json LIKE ? OR u.nickname LIKE ?)")
        params.extend([f"%{request.args['q']}%"] * 3)
    where_sql = " AND ".join(where)
    with get_connection() as conn:
        total_row = conn.execute(f"SELECT COUNT(*) AS count FROM weekly_reports r LEFT JOIN users u ON u.id = r.user_id WHERE {where_sql}", params).fetchone()
        rows = conn.execute(
            f"""
            SELECT r.id, r.user_id, r.week_start, r.week_end,
                   r.frequent_scenes_json, r.frequent_emotions_json,
                   r.common_patterns_json, r.completed_cards_json,
                   r.next_week_suggestion, r.created_at,
                   u.nickname AS participant_nickname
            FROM weekly_reports r
            LEFT JOIN users u ON u.id = r.user_id
            WHERE {where_sql}
            ORDER BY r.created_at DESC, r.id DESC
            LIMIT ? OFFSET ?
            """,
            (*params, limit, offset),
        ).fetchall()

    items = []
    for row in rows:
        data = row_to_dict(row)
        raw_user_id = str(data.get("user_id") or "")
        scenes = json_loads(data.get("frequent_scenes_json"), [])
        emotions = json_loads(data.get("frequent_emotions_json"), [])
        patterns = json_loads(data.get("common_patterns_json"), [])
        completed_cards = json_loads(data.get("completed_cards_json"), [])
        items.append(
            {
                "id": data["id"],
                "anonymous_id": f"anon_{anonymized_digest(raw_user_id)[:10]}" if raw_user_id else "匿名参与者",
                "participant_nickname": data.get("participant_nickname") or "",
                "week_start": data.get("week_start") or "",
                "week_end": data.get("week_end") or "",
                "frequent_scenes": scenes if isinstance(scenes, list) else [],
                "frequent_emotions": emotions if isinstance(emotions, list) else [],
                "common_patterns": patterns if isinstance(patterns, list) else [],
                "completed_cards": completed_cards if isinstance(completed_cards, list) else [],
                "next_week_suggestion": data.get("next_week_suggestion") or "",
                "created_at": data.get("created_at") or "",
            }
        )
    return ok({"items": items, "total": int(total_row["count"]) if total_row else len(items), "limit": limit, "offset": offset})
