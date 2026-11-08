"""B3 个人基线、D1 本周同场景记录人数。

见 docs/11_商业化开发/开发框架.md 第 5、9 节。
"""

from flask import Blueprint, request

from routes.auth_utils import AuthError, auth_error_response, require_login
from routes.utils import fail, ok
from services.peer_scene_count_service import count_peers_by_scene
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
    """本周各场景记录人数。参数 week=YYYY-MM-DD（北京时间的周一），缺省为本周；N 小于 10 的场景不返回。"""
    try:
        require_login(allow_legacy_admin=False)
    except AuthError as exc:
        return auth_error_response(exc)
    try:
        return ok(count_peers_by_scene(request.args.get("week")))
    except ValueError as exc:
        return fail("validation_error", str(exc), status=400)
