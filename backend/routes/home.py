"""Single-connection home bootstrap; anonymous previews never read user records."""

from flask import Blueprint

from database import get_connection, row_to_dict
from routes.auth_utils import AuthError, auth_error_response, get_current_actor
from routes.content_map import triage_cluster_config
from routes.emotion_thermometer import _summary, _today_key, thermometer_day_items
from routes.utils import ok
from services.peer_scene_count_service import count_peers_by_scene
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
        count = conn.execute("SELECT COUNT(*) AS n FROM emotion_diaries WHERE user_id = ?", (user_id,)).fetchone()["n"] if user_id else 0
        peers = count_peers_by_scene(conn=conn)
        safety = get_user_safety_state(user_id, conn=conn)
        conn.commit()
    return ok({
        "triage_clusters": triage_cluster_config(),
        "today_thermometer": {"date": today, "summary": _summary(items), "latest": items[-1] if items else None},
        "recent_entry": row_to_dict(recent) if recent else None,
        "pattern_progress": {
            "record_count": int(count), "initial_threshold": 3, "deepened_threshold": 7,
            "unlock_stage": "deepened" if count >= 7 else "initial" if count >= 3 else "locked",
        },
        "peer_counts": peers,
        "safety_state": safety,
    })
