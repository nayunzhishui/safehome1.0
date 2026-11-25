"""B6 内容分流：一条内容之后的“下一步”。

见 docs/11_商业化开发/开发框架.md 第 8 节。
"""

import re
from flask import Blueprint, request, send_file, send_from_directory

from config import DEFAULT_CONTENT_DIR
from routes.utils import fail, ok
from services.content_map_service import (
    ContentMapError,
    evaluate_writing_feedback,
    get_item,
    get_next_steps,
    load_library,
    load_phrase_library,
    load_poster_manifest,
    load_scale_explainers,
    resolve_scale_explainer_video,
)

POSTER_EDITIONS = {"watercolor", "celadon"}
POSTER_ID_RE = re.compile(r"^K-(?:0[1-9]|[1-5]\d|6[0-4])$")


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


@bp.get("/library")
def get_content_library():
    """GET /api/content-map/library?scene=...。不要求登录，只返回已发布知识卡与陪伴故事。"""
    return ok(load_library(request.args.get("scene")))


@bp.get("/phrases")
def get_phrase_library():
    """GET /api/content-map/phrases?scene=...。不要求登录，返回 10 场景说法库、急话换法与去识别化家长原声。"""
    return ok(load_phrase_library(request.args.get("scene")))


@bp.get("/posters")
def get_poster_manifest():
    """GET /api/content-map/posters。不要求登录，返回双版本（博物学手账水彩 × 青瓷叠层书页）52 张知识卡成图清单。"""
    return ok(load_poster_manifest())


@bp.get("/scale-explainers")
def get_scale_explainers():
    """GET /api/content-map/scale-explainers?worksheet_id=...。不要求登录，返回核心量表科普动画与测评前三句导览清单。"""
    return ok(load_scale_explainers(request.args.get("worksheet_id")))


@bp.get("/scale-explainers/<explainer_id>/video")
def get_scale_explainer_video(explainer_id: str):
    """GET /api/content-map/scale-explainers/<explainer_id>/video?orientation=landscape|portrait。

    严格按 scale_explainers_manifest.json 白名单映射磁盘真实 MP4，支持 HTTP Range 拖动播放（206 Partial Content）。
    """
    orientation = request.args.get("orientation") or "landscape"
    try:
        video_path = resolve_scale_explainer_video(explainer_id, orientation)
    except ValueError as exc:
        return fail("validation_error", str(exc), status=400)
    if video_path is None:
        return fail("not_found", "未找到对应的量表科普视频。", status=404)
    resp = send_file(
        video_path,
        mimetype="video/mp4",
        conditional=True,
        etag=True,
        max_age=86400,
    )
    resp.headers.setdefault("Accept-Ranges", "bytes")
    resp.headers["Cache-Control"] = "public, max-age=86400"
    return resp


@bp.post("/writing-feedback")
def post_writing_feedback():
    """POST /api/content-map/writing-feedback。不要求登录，基于可审计规则返回危机拦截、温柔自检与三段式即时回应。"""
    payload = request.get_json(silent=True)
    if payload is None or not isinstance(payload, dict):
        return fail("validation_error", "请提交合法的 JSON 请求体。", status=400)
    try:
        result = evaluate_writing_feedback(payload)
    except ValueError as exc:
        return fail("validation_error", str(exc), status=400)
    return ok(result)


@bp.get("/posters/<edition>/<filename>")
def get_poster_image(edition: str, filename: str):
    """GET /api/content-map/posters/<watercolor|celadon>/<K-01.jpg>。公开静态返回对应风格高清知识卡海报。"""
    ed = str(edition or "").strip().lower()
    if ed not in POSTER_EDITIONS:
        return fail("not_found", "未找到该海报风格版本。", status=404)
    stem = str(filename or "").strip()
    if stem.lower().endswith(".jpg"):
        stem = stem[:-4]
    stem = stem.upper()
    if not POSTER_ID_RE.match(stem):
        return fail("not_found", "未找到对应编号的知识卡海报。", status=404)
    poster_dir = DEFAULT_CONTENT_DIR / "posters" / ed
    target = poster_dir / f"{stem}.jpg"
    if not target.is_file():
        return fail("not_found", "知识卡海报图片尚未就绪。", status=404)
    resp = send_from_directory(poster_dir, f"{stem}.jpg", mimetype="image/jpeg", max_age=86400)
    resp.headers["Cache-Control"] = "public, max-age=86400"
    return resp
