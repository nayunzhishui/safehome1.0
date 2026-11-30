"""B3 个人基线、D1 本周同场景记录人数。

见 docs/11_商业化开发/开发框架.md 第 5、9 节。
"""

from flask import Blueprint, make_response, request

from routes.auth_utils import AuthError, auth_error_response, require_login
from routes.utils import fail, ok
from services.peer_scene_count_service import add_peer_resonance, count_peers_by_scene
from services.redis_service import hash_component
from services.request_rate_limit_service import rate_limit
from services.personal_baseline_service import build_personal_baseline


bp = Blueprint("insights", __name__, url_prefix="/api/insights")


@bp.get("/baseline")
def get_personal_baseline():
    """个人基线。返回结构见 personal_baseline_service.build_personal_baseline。"""
    try:
        actor = require_login(allow_legacy_admin=False)
    except AuthError as exc:
        return auth_error_response(exc)
    return ok(build_personal_baseline(actor["id"]))


@bp.get("/peer-scene-counts")
def get_peer_scene_counts():
    """公开的近30天七簇统计；小于10人的计数不披露。"""
    try:
        return ok(count_peers_by_scene(request.args.get("week")))
    except ValueError as exc:
        return fail("validation_error", str(exc), status=400)


@bp.post("/peer-resonance")
def post_peer_resonance():
    payload = request.get_json(silent=True)
    if not isinstance(payload, dict) or set(payload) != {"cluster_id"} or not isinstance(payload["cluster_id"], str):
        return fail("validation_error", "只接受场景簇编号，不接受文字内容。", status=400)
    if payload["cluster_id"] not in {f"CL-{index:02d}" for index in range(1, 8)}:
        return fail("validation_error", "请选择有效场景簇。", status=400)
    client_key = hash_component(str(request.remote_addr or "unknown"), salt="peer-resonance")
    decision = rate_limit("peer-resonance:" + client_key, limit=7, window_seconds=86400)
    if not decision["available"]:
        return fail("rate_limit_unavailable", "请求保护暂不可用，请稍后重试。", status=503)
    if not decision["allowed"]:
        response = make_response(fail("rate_limited", "今天已收到你的共鸣。", status=429))
        response.headers["Retry-After"] = str(max(1, int(decision["retry_after"])))
        return response
    return ok(add_peer_resonance(payload["cluster_id"]))
