# Author: Antigravity | Date: 2026-12-01 | Tool created by Antigravity
"""Privacy-minimised product funnel events backed by the standalone product_events table."""

from flask import Blueprint, request

from database import get_connection
from routes.auth_utils import AuthError, auth_error_response, get_current_actor, require_login
from routes.utils import fail, ok
from services.product_events_service import (
    ALLOWED_CHANNELS,
    ALLOWED_EVENTS,
    ALLOWED_METADATA_VALUES,
    SAFE_TOKEN_PATTERN,
    merge_anon_events,
    record_product_event,
    validate_anon_id,
    validate_metadata,
)


bp = Blueprint("product_events", __name__, url_prefix="/api/product-events")


@bp.post("")
def create_product_event():
    """支持未登录公域访客携带 anon_id 直接上报 6 步漏斗，已登录用户自动填充 user_id。"""
    try:
        actor = get_current_actor(allow_legacy_admin=False)
    except AuthError as exc:
        return auth_error_response(exc)

    payload = request.get_json(silent=True)
    if not isinstance(payload, dict):
        return fail("validation_error", "请求体必须是JSON对象", status=400)

    raw_anon_id = payload.get("anon_id")
    if raw_anon_id is None:
        raw_anon_id = payload.get("anonymous_id")
    try:
        anon_id = validate_anon_id(raw_anon_id)
    except ValueError as exc:
        return fail("validation_error", str(exc), status=400)

    if actor is None and not anon_id:
        return fail("unauthorized", "需要登录或提供合法的匿名访客标识 anon_id", status=401)

    event_name = str(payload.get("event_name") or "").strip()
    if event_name not in ALLOWED_EVENTS:
        return fail("validation_error", "event_name 不是允许的产品事件", status=400)

    raw_event_key = payload.get("event_key")
    if raw_event_key is None:
        raw_event_key = payload.get("client_event_id")
    event_key = str(raw_event_key or "").strip()
    if len(event_key) > 120:
        return fail("validation_error", "event_key / client_event_id 过长", status=400)

    metadata, metadata_error = validate_metadata(payload.get("metadata"))
    if metadata_error:
        return fail("validation_error", metadata_error, status=400)

    top_channel = str(payload.get("channel") or "").strip()
    meta_channel = str((metadata or {}).get("channel") or "").strip()
    channel = top_channel or meta_channel or None
    if channel is not None and channel not in ALLOWED_CHANNELS:
        return fail("validation_error", "channel 不是允许的渠道标识", status=400)

    utm_source = str(payload.get("utm_source") or "").strip() or None
    if utm_source and (len(utm_source) > 64 or not SAFE_TOKEN_PATTERN.fullmatch(utm_source)):
        return fail("validation_error", "utm_source 格式不正确", status=400)

    target_type = str(payload.get("target_type") or "").strip() or None
    if target_type and (len(target_type) > 64 or not SAFE_TOKEN_PATTERN.fullmatch(target_type)):
        return fail("validation_error", "target_type 格式不正确", status=400)

    target_id = str(payload.get("target_id") or "").strip() or None
    if target_id and (len(target_id) > 120 or not SAFE_TOKEN_PATTERN.fullmatch(target_id)):
        return fail("validation_error", "target_id 格式不正确", status=400)

    result = record_product_event(
        event_name=event_name,
        user_id=actor["id"] if actor is not None else None,
        anon_id=anon_id,
        event_key=event_key or None,
        channel=channel,
        utm_source=utm_source,
        target_type=target_type,
        target_id=target_id,
        metadata=metadata,
    )
    return ok(result, status=200 if result.get("duplicate") else 201)


@bp.post("/merge-anon")
def merge_anonymous_events_route():
    """登录后显式将指定 anon_id 下未归属的历史漏斗事件归并到当前用户。"""
    try:
        actor = require_login(allow_legacy_admin=False)
    except AuthError as exc:
        return auth_error_response(exc)

    payload = request.get_json(silent=True)
    if not isinstance(payload, dict):
        return fail("validation_error", "请求体必须是JSON对象", status=400)

    raw_anon_id = payload.get("anon_id")
    if raw_anon_id is None:
        raw_anon_id = payload.get("anonymous_id")
    try:
        anon_id = validate_anon_id(raw_anon_id)
    except ValueError as exc:
        return fail("validation_error", str(exc), status=400)
    if not anon_id:
        return fail("validation_error", "缺少 anon_id", status=400)

    with get_connection() as conn:
        merged_count = merge_anon_events(conn, anon_id, actor["id"])
        conn.commit()
    return ok({"merged_count": merged_count, "anon_id": anon_id, "user_id": actor["id"]})
