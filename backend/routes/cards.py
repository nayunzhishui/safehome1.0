"""Training card endpoints."""

from flask import Blueprint, current_app, make_response, request

from routes.auth_utils import AuthError, auth_error_response, require_role
from routes.utils import fail, ok, parse_bool, parse_int
from services.card_service import CardCatalogUnavailableError, get_card, list_cards, recommend_cards
from services.release_gate_service import CLINICAL_PREVIEW_BANNER
from services.quick_card_service import QuickCardConfigError, load_quick_cards

bp = Blueprint("cards", __name__, url_prefix="/api/cards")


def _catalog_unavailable_response():
    resp = make_response(fail("card_catalog_unavailable", "训练卡目录暂时不可用，请稍后再试。", status=503))
    resp.headers["Cache-Control"] = "no-store"
    return resp


@bp.get("")
def get_cards():
    include_unapproved = parse_bool(request.args.get("include_unapproved"), False)
    if include_unapproved:
        try:
            require_role("researcher", "supervisor", "admin")
        except AuthError as exc:
            return auth_error_response(exc)
    try:
        items = list_cards(
            enabled_only=True,
            include_unapproved=include_unapproved,
            raise_on_unavailable=True,
        )
    except CardCatalogUnavailableError:
        return _catalog_unavailable_response()
    has_preview = any(item.get("is_clinical_preview") is True for item in items)
    return ok(
        {
            "items": items,
            "preview_mode": include_unapproved,
            "has_clinical_preview": has_preview,
            "preview_banner": CLINICAL_PREVIEW_BANNER if has_preview else "",
        }
    )


@bp.get("/quick")
def get_quick_cards():
    """急救卡：公开返回卡名、分组、时长和音频可用状态，不返回正文。"""
    try:
        return ok(load_quick_cards())
    except QuickCardConfigError as exc:
        current_app.logger.error("quick_card_config_invalid: %s", exc)
        return fail("quick_card_config_invalid", "急救卡配置暂不可用", status=500)


@bp.get("/recommend")
def recommend():
    raw_tags = request.args.get("tags", "")
    tags = [tag.strip() for tag in raw_tags.split(",") if tag.strip()]
    limit = parse_int(request.args.get("limit"), 3)
    try:
        items = recommend_cards(tags=tags, limit=limit, raise_on_unavailable=True)
    except CardCatalogUnavailableError:
        return _catalog_unavailable_response()
    has_preview = any(item.get("is_clinical_preview") is True for item in items)
    return ok(
        {
            "items": items,
            "matched_tags": tags,
            "has_clinical_preview": has_preview,
            "preview_banner": CLINICAL_PREVIEW_BANNER if has_preview else "",
        }
    )


@bp.get("/<card_id>")
def get_card_detail(card_id: str):
    """返回单张训练卡详情；正式生产模式下待临床审校卡片严格屏蔽返回 404。"""
    include_unapproved = parse_bool(request.args.get("include_unapproved"), False)
    if include_unapproved:
        try:
            require_role("researcher", "supervisor", "admin")
        except AuthError as exc:
            return auth_error_response(exc)
    try:
        card = get_card(
            card_id,
            enabled_only=True,
            include_unapproved=include_unapproved,
            raise_on_unavailable=True,
        )
    except CardCatalogUnavailableError:
        return _catalog_unavailable_response()
    if card is None:
        return fail("not_found", "未找到对应的训练卡。", status=404)
    return ok(card)
