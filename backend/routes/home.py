"""Single-connection home bootstrap; anonymous previews never read user records."""

from flask import Blueprint, current_app

from database import get_connection
from routes.auth_utils import AuthError, auth_error_response, get_current_actor
from routes.content_map import triage_cluster_config
from routes.emotion_thermometer import _summary, _today_key, thermometer_day_items
from routes.utils import ok
from services.peer_scene_count_service import count_peers_by_scene
from services.field_crypto_service import decrypt_diary_fields
from services.deep_report_service import effective_record_progress
from services.unified_risk_engine import get_user_safety_state


bp = Blueprint("home", __name__, url_prefix="/api/home")


@bp.get("/bootstrap")
def get_home_bootstrap():
    try:
        actor = get_current_actor(allow_legacy_admin=False)
    except AuthError as exc:
        return auth_error_response(exc)
    user_id = str(actor["id"]) if actor else None
    today = _today_key()
    with get_connection() as conn:
        items = thermometer_day_items(conn, user_id, today) if user_id else []
        recent = conn.execute("SELECT * FROM emotion_diaries WHERE user_id = ? ORDER BY created_at DESC, id DESC LIMIT 1", (user_id,)).fetchone() if user_id else None
        progress = effective_record_progress(user_id, conn=conn)
        peers = count_peers_by_scene(conn=conn)
        safety = get_user_safety_state(user_id, conn=conn)
        unread_messages_count = int(conn.execute(
            "SELECT COUNT(*) AS count FROM messages WHERE user_id = ? AND status = 'unread' AND withdrawn_at IS NULL",
            (user_id,),
        ).fetchone()["count"]) if user_id else 0
    return ok({
        "triage_clusters": triage_cluster_config(),
        "today_thermometer": {"date": today, "summary": _summary(items), "latest": items[-1] if items else None},
        "recent_entry": decrypt_diary_fields(recent),
        "pattern_progress": progress,
        "peer_counts": peers,
        "safety_state": safety,
        "unread_messages_count": unread_messages_count,
        "commerce_enabled": bool(current_app.config.get("COMMERCE_ENABLED")),
    })
