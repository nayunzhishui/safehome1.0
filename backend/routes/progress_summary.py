"""Progress summary endpoints for staged, non-diagnostic feedback."""

from flask import Blueprint, current_app, request

from routes.auth_utils import AuthError, auth_error_response, require_login, resolve_actor_user_id
from routes.utils import fail, ok
from services.deep_report_service import parse_window_days
from services.ink_scroll_service import build_ink_scroll
from services.participant_safeguard_service import (
    ParticipantSafeguardError,
    assert_participant_capability,
    safeguards_enforced,
)
from services.progress_summary_service import (
    build_profile_convergence,
    build_progress_summary,
    build_training_effectiveness,
)


bp = Blueprint("progress_summary", __name__, url_prefix="/api")


@bp.get("/progress-summary")
def get_progress_summary():
    try:
        user_id = resolve_actor_user_id(request.args.get("user_id"))
    except AuthError as exc:
        return auth_error_response(exc)
    range_key = request.args.get("range") or "7d"
    return ok(build_progress_summary(user_id=user_id, range_key=range_key))


@bp.get("/profile-trend")
def get_profile_trend():
    try:
        user_id = resolve_actor_user_id(request.args.get("user_id"))
    except AuthError as exc:
        return auth_error_response(exc)
    return ok(build_profile_convergence(user_id=user_id, worksheet_id=request.args.get("worksheet_id")))


@bp.get("/training-effectiveness")
def get_training_effectiveness():
    try:
        user_id = resolve_actor_user_id(request.args.get("user_id"))
    except AuthError as exc:
        return auth_error_response(exc)
    range_key = request.args.get("range") or "30d"
    return ok(build_training_effectiveness(user_id=user_id, range_key=range_key))


@bp.get("/progress-summary/ink-scroll")
def get_ink_scroll():
    """The scroll has no staff lookup or legacy anonymous mode."""
    try:
        user_id = require_login(allow_legacy_admin=False)["id"]
    except AuthError as exc:
        return auth_error_response(exc)
    if "user_id" in request.args:
        return fail("forbidden", "长卷仅支持查看本人记录。", status=403)
    days, tension = request.args.getlist("window_days"), request.args.getlist("current_tension")
    if days and (len(days) != 1 or days[0] not in ("7", "30", "90")):
        return fail("validation_error", "统计窗口仅支持 7、30 或 90 天。")
    if tension and (len(tension) != 1 or tension[0] not in {str(n) for n in range(11)}):
        return fail("validation_error", "当前紧绷程度必须是 0 到 10 之间的整数。")
    try:
        if safeguards_enforced():
            assert_participant_capability(user_id, "profile")
    except ParticipantSafeguardError as exc:
        return fail(exc.code, exc.message, status=exc.status, details=exc.details)

    scroll = build_ink_scroll(
        user_id, window_days=parse_window_days(days[0] if days else None),
        current_tension=int(tension[0]) if tension else None,
        commerce_enabled=bool(current_app.config.get("COMMERCE_ENABLED")),
    )
    if scroll is None:
        return fail("entitlement_required", "可先查看 7 天基础速览。", status=403, details={"free_window_days": 7})
    response, status = ok(scroll)
    response.headers["Cache-Control"] = "private, no-store"
    return response, status
