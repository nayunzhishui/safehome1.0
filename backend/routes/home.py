"""Single-connection home bootstrap; anonymous previews never read user records."""

from flask import Blueprint, current_app, request

from database import get_connection
from routes.auth_utils import AuthError, auth_error_response, get_current_actor, require_login
from routes.checkins import _effective_cards
from routes.content_map import triage_cluster_config
from routes.emotion_thermometer import _summary, _today_key, thermometer_day_items
from routes.utils import fail, ok
from services.card_service import list_cards
from services.peer_scene_count_service import count_peers_by_scene
from services.field_crypto_service import decrypt_diary_fields
from services.idempotency_service import public_idempotent_resource
from services.deep_report_service import effective_record_progress
from services.next_light_step_service import STAGE_STARTS, build_next_light_step
from services.participant_safeguard_service import ParticipantSafeguardError
from services.unified_risk_engine import get_user_safety_state


bp = Blueprint("home", __name__, url_prefix="/api/home")


def _inline_triage_card_previews(triage_cfg: dict) -> dict[str, dict]:
    """Return compact title + 3-step previews for triage primary cards (zero extra DB connection)."""
    if not isinstance(triage_cfg, dict) or triage_cfg.get("enabled_for_production") is False:
        return {}
    wanted: set[str] = set()
    redline = triage_cfg.get("safety_redline_interceptor") or {}
    fallback_id = str(redline.get("safe_confirmed_grounding_fallback_card") or "").strip()
    if fallback_id:
        wanted.add(fallback_id)
    for cluster in triage_cfg.get("scene_clusters") or ():
        for route in (cluster.get("routes_by_temperature") or {}).values():
            cid = str((route or {}).get("primary_card_id") or "").strip()
            if cid:
                wanted.add(cid)
    if not wanted:
        return {}
    previews: dict[str, dict] = {}
    for card in list_cards(enabled_only=True):
        cid = str(card.get("id") or "").strip()
        if cid not in wanted:
            continue
        steps = [str(s or "").strip() for s in (card.get("steps") or ()) if str(s or "").strip()][:3]
        previews[cid] = {
            "id": cid,
            "title": str(card.get("title") or "").strip(),
            "user_facing_title": str(card.get("user_facing_title") or card.get("title") or "").strip(),
            "steps": steps,
        }
    return previews


@bp.get("/bootstrap")
def get_home_bootstrap():
    try:
        actor = get_current_actor(allow_legacy_admin=False)
    except AuthError as exc:
        return auth_error_response(exc)
    user_id = str(actor["id"]) if actor else None
    today = _today_key()
    triage_cfg = triage_cluster_config()
    with get_connection() as conn:
        items = thermometer_day_items(conn, user_id, today) if user_id else []
        recent = conn.execute("SELECT * FROM emotion_diaries WHERE user_id = ? ORDER BY created_at DESC, id DESC LIMIT 1", (user_id,)).fetchone() if user_id else None
        progress = effective_record_progress(user_id, conn=conn)
        peers = count_peers_by_scene(conn=conn)
        safety = get_user_safety_state(user_id, conn=conn)
        card_previews = _inline_triage_card_previews(triage_cfg)
        unread_messages_count = int(conn.execute(
            "SELECT COUNT(*) AS count FROM messages WHERE user_id = ? AND status = 'unread' AND withdrawn_at IS NULL",
            (user_id,),
        ).fetchone()["count"]) if user_id else 0
    recent_entry = public_idempotent_resource(decrypt_diary_fields(recent))
    if recent_entry is not None:
        recent_entry.pop("client_submission_id", None)
    return ok({
        "triage_clusters": triage_cfg,
        "card_previews": card_previews,
        "today_thermometer": {"date": today, "summary": _summary(items), "latest": items[-1] if items else None},
        "recent_entry": recent_entry,
        "pattern_progress": progress,
        "peer_counts": peers,
        "safety_state": safety,
        "unread_messages_count": unread_messages_count,
        "commerce_enabled": bool(current_app.config.get("COMMERCE_ENABLED")),
    })


@bp.get("/next-light-step")
def get_next_light_step():
    try:
        user_id = require_login(allow_legacy_admin=False)["id"]
    except AuthError as exc:
        return auth_error_response(exc)
    if "user_id" in request.args:
        return fail("forbidden", "这里只能查看自己的练习建议。", status=403)
    if any(key not in {"child_stage", "current_tension"} or len(request.args.getlist(key)) != 1
           for key in request.args):
        return fail("validation_error", "只支持各填写一次学段和当前紧绷程度。")
    stage = request.args.get("child_stage", "all")
    tension = request.args.get("current_tension")
    if stage not in STAGE_STARTS:
        return fail("validation_error", "请选通用、学龄前、小学或初高中。")
    if tension is not None and tension not in {str(n) for n in range(11)}:
        return fail("validation_error", "当前紧绷程度必须是 0 到 10 之间的整数。")

    try:
        with get_connection() as conn:
            data = build_next_light_step(
                conn, user_id, child_stage=stage, current_tension=int(tension) if tension else None,
                load_effective_cards=_effective_cards, load_triage=triage_cluster_config,
            )
    except ParticipantSafeguardError as exc:
        return fail(exc.code, exc.message, status=exc.status, details=exc.details)
    response, status = ok(data)
    response.headers["Cache-Control"] = "private, no-store"
    return response, status
