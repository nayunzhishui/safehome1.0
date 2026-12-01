"""Weekly report endpoints."""

from flask import Blueprint, request

from database import get_connection, json_dumps, new_id, now_iso
from routes.auth_utils import AuthError, auth_error_response, resolve_actor_user_id
from routes.utils import fail, ok
from services.report_service import build_weekly_report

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


def _persist_weekly_report(user_id: str, report: dict) -> tuple[dict, bool]:
    report_values = _report_values(report)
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
            SELECT id
            FROM weekly_reports
            WHERE user_id = ? AND week_start = ?
            ORDER BY created_at DESC
            LIMIT 1
            """ + lock_clause,
            (user_id, report["week_start"]),
        ).fetchone()
        if existing is not None:
            report_id = existing["id"]
            conn.execute(
                """
                UPDATE weekly_reports
                SET week_end = ?, frequent_scenes_json = ?, frequent_emotions_json = ?,
                    common_patterns_json = ?, completed_cards_json = ?,
                    assessment_summary_json = ?, thermometer_summary_json = ?,
                    training_effectiveness_summary_json = ?, next_week_suggestion = ?
                WHERE id = ?
                """,
                (*report_values, report_id),
            )
            replayed = True
        else:
            report_id = new_id("weekly")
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
                    now_iso(),
                ),
            )
            replayed = False
        conn.commit()
    return {"id": report_id, **report, "idempotency_replayed": replayed}, replayed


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
    report, error_response = _build_report(
        user_id,
        payload.get("week_start") or request.args.get("week_start"),
    )
    if error_response:
        return error_response
    saved, replayed = _persist_weekly_report(user_id, report)
    return ok(saved, status=200 if replayed else 201)
