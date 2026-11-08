"""B6 内容分流：一条内容之后的“下一步”。

见 docs/11_商业化开发/开发框架.md 第 8 节。
"""

from flask import Blueprint, request

from routes.utils import fail, ok
from services.content_map_service import ContentMapError, get_item, get_next_steps


bp = Blueprint("content_map", __name__, url_prefix="/api/content-map")


@bp.get("/next-step")
def get_next_step():
    """GET /api/content-map/next-step?id=video:v001。不要求登录，只返回已发布的条目。

    页面在高风险时不调用这个接口，直接显示求助入口；接口也接受 risk_level=high，这时返回空列表。
    """
    content_id = str(request.args.get("id") or "").strip()
    if not content_id:
        return fail("validation_error", "缺少内容编号 id", status=400)
    try:
        item = get_item(content_id)
    except ValueError as exc:
        return fail("validation_error", str(exc), status=400)
    except ContentMapError as exc:
        return fail(exc.code, str(exc), status=500)
    if item is None:
        return fail("not_found", "没有找到这条已发布内容。", status=404)
    return ok(
        {
            "id": content_id,
            "next": get_next_steps(content_id, request.args.get("risk_level")),
        }
    )
