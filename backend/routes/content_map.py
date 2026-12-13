"""B6 内容分流：一条内容之后的“下一步”。

见 docs/11_商业化开发/开发框架.md 第 8 节。
"""

import os
import re
from flask import Blueprint, current_app, make_response, redirect, request, send_file, send_from_directory

from routes.utils import fail, ok
from routes.auth_utils import AuthError, auth_error_response, get_current_actor
from services.content_map_service import (
    content_release_gate,
    is_production_release_env,
    ContentMapError,
    evaluate_writing_feedback,
    get_item,
    get_next_steps,
    load_library,
    load_perfectionism_grid,
    load_phrase_library,
    load_poster_manifest,
    load_scale_explainers,
    resolve_scale_explainer_video,
)
from services.redis_service import hash_component
from services.media_url_service import resolve_poster_image
from services.request_rate_limit_service import rate_limit as database_rate_limit
from services.content_loader import load_required_content
from services.training_recommendation_service import training_permitted
from services.training_reference_service import recommendation_catalog, visible_card_ids

POSTER_EDITIONS = {"watercolor", "celadon"}
POSTER_ID_RE = re.compile(r"^K-(?:0[1-9]|[1-5]\d|6[0-4])$")
BYTE_RANGE_SPEC_RE = re.compile(r"^(\d*)-(\d*)$")
WRITING_FEEDBACK_MAX_BODY_BYTES = 32768
WRITING_FEEDBACK_DEFAULT_RATE_LIMIT = 20
WRITING_FEEDBACK_DEFAULT_WINDOW_SECONDS = 60


bp = Blueprint("content_map", __name__, url_prefix="/api/content-map")


def triage_cluster_config():
    payload = load_required_content("scene_cluster_triage_routing.json")
    # 路由未开放时仍保留紧急求助入口，不返回分诊建议或温度映射。
    if not content_release_gate(payload)["allowed"] or (
        is_production_release_env() and (
            payload.get("review_status") != "production_approved"
            or payload.get("enabled_for_production") is not True
        )
    ):
        return {
            "version": payload.get("version", ""),
            "enabled_for_production": False,
            "review_status": payload.get("review_status") or "pending_clinical_review",
            "boundary_notice": payload["safety_redline_interceptor"].get("non_medical_disclaimer", ""),
            "safety_redline_interceptor": payload["safety_redline_interceptor"],
            "temperature_bands": [], "scene_clusters": [], "expanded_scenes": [],
        }
    cluster_keys = (
        "cluster_id",
        "button_label",
        "stage_labels",
        "sub_scenes",
        "recommended_workshop",
        "member_scenarios",
        "routes_by_temperature",
    )
    return {
        "version": payload["version"],
        "enabled_for_production": payload["enabled_for_production"],
        "review_status": payload["review_status"],
        "boundary_notice": payload["methodology_boundary_notice"],
        "temperature_bands": payload["triage_entry_design"]["temperature_bands"],
        "safety_redline_interceptor": payload["safety_redline_interceptor"],
        "scene_clusters": [
            {key: cluster[key] for key in cluster_keys if key in cluster}
            for cluster in payload["scene_clusters"]
        ],
        "expanded_scenes": [dict(item) for item in (payload.get("expanded_scenes") or ())],
    }


@bp.get("/triage-clusters")
def get_triage_clusters():
    return ok(triage_cluster_config())


def _writing_feedback_rate_limit_config() -> tuple[int, int]:
    raw_limit = os.environ.get(
        "WRITING_FEEDBACK_RATE_LIMIT_PER_MINUTE",
        current_app.config.get("WRITING_FEEDBACK_RATE_LIMIT_PER_MINUTE", WRITING_FEEDBACK_DEFAULT_RATE_LIMIT),
    )
    raw_window = os.environ.get(
        "WRITING_FEEDBACK_RATE_LIMIT_WINDOW_SECONDS",
        current_app.config.get("WRITING_FEEDBACK_RATE_LIMIT_WINDOW_SECONDS", WRITING_FEEDBACK_DEFAULT_WINDOW_SECONDS),
    )
    try:
        limit = max(1, int(raw_limit))
    except (TypeError, ValueError):
        limit = WRITING_FEEDBACK_DEFAULT_RATE_LIMIT
    try:
        window_seconds = max(1, int(raw_window))
    except (TypeError, ValueError):
        window_seconds = WRITING_FEEDBACK_DEFAULT_WINDOW_SECONDS
    return limit, window_seconds


def _writing_feedback_client_digest() -> str:
    remote_addr = str(request.remote_addr or "unknown").strip() or "unknown"
    user_agent = str(request.headers.get("User-Agent") or "unknown").strip()[:256] or "unknown"
    return hash_component(f"{remote_addr}|{user_agent}", salt="writing-feedback")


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


@bp.get("/perfectionism-grid")
def get_perfectionism_grid():
    """GET /api/content-map/perfectionism-grid。正式生产模式屏蔽待临床审校九宫格，开发/体验预览返回 9 格契约及预览横幅元数据。"""
    return ok(load_perfectionism_grid())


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
    resp = make_response(ok(load_scale_explainers(request.args.get("worksheet_id"))))
    if current_app.config.get("MEDIA_CDN_BASE_URL"):
        resp.headers["Cache-Control"] = "private, no-store"
    return resp


def _classify_byte_range_header(raw_range: str | None, file_size: int) -> str:
    """按 RFC 9110 Section 14.1.2 分类 Range 头：
    - 'none' / 'ignore': 无 Range 头或单位非 bytes、语法非法、范围倒置 -> 忽略 Range 返回 200 完整视频；
    - 'satisfiable': 合法 bytes 范围且至少一段落在 [0, file_size) 内 -> 返回 206 Partial Content；
    - 'unsatisfiable': 合法 bytes 范围但全部越界或为 -0 -> 返回 416 Range Not Satisfiable。
    """
    header = str(raw_range or "").strip()
    if not header:
        return "none"
    if "=" not in header:
        return "ignore"
    units, range_set = header.split("=", 1)
    if units.strip().lower() != "bytes":
        return "ignore"
    specs = [part.strip() for part in range_set.split(",")]
    if not specs or any(not part for part in specs):
        return "ignore"

    has_satisfiable = False
    for spec in specs:
        match = BYTE_RANGE_SPEC_RE.match(spec)
        if not match:
            return "ignore"
        start_raw, end_raw = match.group(1), match.group(2)
        if not start_raw and not end_raw:
            return "ignore"
        if not start_raw:
            suffix_len = int(end_raw)
            if suffix_len > 0 and file_size > 0:
                has_satisfiable = True
        else:
            start = int(start_raw)
            if end_raw:
                end = int(end_raw)
                if end < start:
                    return "ignore"
            if start < file_size:
                has_satisfiable = True

    return "satisfiable" if has_satisfiable else "unsatisfiable"


@bp.get("/scale-explainers/<explainer_id>/video")
def get_scale_explainer_video(explainer_id: str):
    """GET /api/content-map/scale-explainers/<explainer_id>/video?orientation=landscape|portrait。

    CDN 模式跳转短期签名地址；本地开发按 manifest 白名单映射 MP4，支持 HTTP Range（206 Partial Content），
    并按 RFC 9110 忽略语法非法的 Range 请求头返回 200 完整视频，越界 bytes 范围返回 416。
    """
    orientation = request.args.get("orientation") or "landscape"
    try:
        video_path = resolve_scale_explainer_video(explainer_id, orientation)
    except ValueError as exc:
        return fail("validation_error", str(exc), status=400)
    if video_path is None:
        return fail("not_found", "未找到对应的量表科普视频。", status=404)
    if isinstance(video_path, str):
        resp = redirect(video_path, code=302)
        resp.headers["Cache-Control"] = "private, no-store"
        resp.headers["Cross-Origin-Resource-Policy"] = "cross-origin"
        return resp

    file_size = video_path.stat().st_size
    range_state = _classify_byte_range_header(request.headers.get("Range"), file_size)
    if range_state == "unsatisfiable":
        resp = make_response(
            fail("range_not_satisfiable", "请求的视频字节范围超出文件大小。", status=416)
        )
        resp.headers["Content-Range"] = f"bytes */{file_size}"
        resp.headers["Accept-Ranges"] = "bytes"
        return resp

    resp = send_file(
        video_path,
        mimetype="video/mp4",
        conditional=(range_state != "ignore"),
        etag=True,
        max_age=86400,
    )
    resp.headers.setdefault("Accept-Ranges", "bytes")
    resp.headers["Cache-Control"] = "public, max-age=86400"
    resp.headers["Cross-Origin-Resource-Policy"] = "cross-origin"
    return resp


@bp.post("/writing-feedback")
def post_writing_feedback():
    """POST /api/content-map/writing-feedback。不要求登录，基于可审计规则返回危机拦截、温柔自检与三段式即时回应。"""
    content_length = request.content_length
    if content_length is not None and content_length > WRITING_FEEDBACK_MAX_BODY_BYTES:
        return fail("validation_error", "请求体过大，单次提交请控制在 32KB 以内。", status=400)
    raw_body = request.get_data(cache=True)
    if len(raw_body) > WRITING_FEEDBACK_MAX_BODY_BYTES:
        return fail("validation_error", "请求体过大，单次提交请控制在 32KB 以内。", status=400)

    limit, window_seconds = _writing_feedback_rate_limit_config()
    rate_decision = database_rate_limit(
        "writing-feedback:" + _writing_feedback_client_digest(),
        limit=limit,
        window_seconds=window_seconds,
    )
    if not rate_decision["allowed"]:
        if not rate_decision["available"]:
            return fail("rate_limit_unavailable", "请求保护暂时不可用，请稍后再试。", status=503)
        retry_after = max(1, int(rate_decision.get("retry_after") or window_seconds))
        resp = make_response(
            fail(
                "rate_limited",
                "提交过于频繁，请稍后再试。",
                status=429,
                details={"retry_after": retry_after},
            )
        )
        resp.headers["Retry-After"] = str(retry_after)
        return resp

    payload = request.get_json(silent=True)
    if payload is None or not isinstance(payload, dict):
        return fail("validation_error", "请提交合法的 JSON 请求体。", status=400)
    try:
        actor = get_current_actor(allow_legacy_admin=False)
        result = evaluate_writing_feedback(payload, user_id=actor["id"] if actor else None)
    except AuthError as exc:
        return auth_error_response(exc)
    except ValueError as exc:
        return fail("validation_error", str(exc), status=400)
    if result.get("recommended_card_ids"):
        allowed = (
            not result.get("crisis_intercept")
            and training_permitted(result) and training_permitted(result.get("risk_assessment"))
        )
        catalog = recommendation_catalog() if allowed else {}
        result = {**result, "recommended_card_ids": visible_card_ids(result["recommended_card_ids"], catalog)}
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
    target = resolve_poster_image(ed, f"{stem}.jpg")
    if isinstance(target, str):
        resp = redirect(target, code=302)
        resp.headers["Cache-Control"] = "public, max-age=2592000"
        resp.headers["Cross-Origin-Resource-Policy"] = "cross-origin"
        return resp
    if not target.is_file():
        return fail("not_found", "知识卡海报图片尚未就绪。", status=404)
    resp = send_from_directory(target.parent, target.name, mimetype="image/jpeg", max_age=86400)
    resp.headers["Cache-Control"] = "public, max-age=86400"
    resp.headers["Cross-Origin-Resource-Policy"] = "cross-origin"
    return resp
