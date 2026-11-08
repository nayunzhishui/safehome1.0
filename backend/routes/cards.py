"""Training card endpoints."""

from flask import Blueprint, current_app, request

from routes.auth_utils import AuthError, auth_error_response, require_role
from routes.utils import fail, ok, parse_bool, parse_int
from services.card_service import list_cards, recommend_cards
from services.quick_card_service import QuickCardConfigError, load_quick_cards

bp = Blueprint("cards", __name__, url_prefix="/api/cards")


@bp.get("")
def get_cards():
    include_unapproved = parse_bool(request.args.get("include_unapproved"), False)
    if include_unapproved:
        try:
            require_role("researcher", "supervisor", "admin")
        except AuthError as exc:
            return auth_error_response(exc)
    return ok({"items": list_cards(enabled_only=True, include_unapproved=include_unapproved), "preview_mode": include_unapproved})


@bp.get("/quick")
def get_quick_cards():
    """急救卡：不要求登录，只返回卡名、分组、时长和音频文件 ID。"""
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
    return ok({"items": recommend_cards(tags=tags, limit=limit), "matched_tags": tags})
