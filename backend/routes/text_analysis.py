"""Admin/researcher read-only text-analysis summaries."""

from flask import Blueprint

from database import get_connection, write_audit_log
from routes.auth_utils import AuthError, auth_error_response, require_role
from routes.utils import ok
from services.text_analysis_service import load_text_analysis_summary


bp = Blueprint("text_analysis", __name__, url_prefix="/api/text-analysis")


@bp.get("/summary")
def text_analysis_summary():
    try:
        actor = require_role("admin", "researcher", allow_legacy_admin=False)
    except AuthError as exc:
        return auth_error_response(exc)
    payload = load_text_analysis_summary()
    with get_connection() as conn:
        write_audit_log(
            conn, "text_analysis_summary_viewed", str(actor["id"]), "text_analysis", "offline_summary",
            {"available_modules": sorted(key for key, item in payload.items() if item["available"]),
             "raw_text_included": False},
        )
        conn.commit()
    return ok(
        {
            "items": payload,
            "actor_id": actor["id"],
            "raw_text_included": False,
            "boundary_notice": "仅展示通过校验的离线汇总指标，不返回自由文本、人员标识或明细。文本共现不等同于现实人际关系；不用于诊断、个体评价或危机判断。",
        }
    )
