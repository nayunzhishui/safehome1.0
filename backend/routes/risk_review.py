"""Staff-only risk review queue endpoints."""

from functools import wraps

from flask import Blueprint, request

from routes.auth_utils import AuthError, auth_error_response, require_role
from routes.utils import fail, ok
from services.idempotency_service import IdempotencyConflictError, IdempotencyValidationError
from services.input_validation_service import InputValidationError
from services.risk_review_service import (
    RiskReviewServiceError, _transaction, get_risk_review_detail, list_risk_review_records,
    require_formal_risk_staff, update_risk_review_record,
)

bp = Blueprint("risk_review", __name__, url_prefix="/api/risk-review")


def _staff_endpoint(view):
    @wraps(view)
    def wrapped(*args, **kwargs):
        try:
            actor = require_formal_risk_staff(require_role("supervisor", "admin", allow_legacy_admin=False))
            with _transaction() as conn:
                return ok(view(conn, actor, *args, **kwargs))
        except AuthError as exc:
            return auth_error_response(exc)
        except RiskReviewServiceError as exc:
            return fail(exc.code, exc.message, status=exc.status, details=exc.details)
        except InputValidationError as exc:
            return fail(exc.code, exc.message, details={"field": exc.field})
        except IdempotencyValidationError as exc:
            return fail(exc.code, exc.message)
        except IdempotencyConflictError:
            return fail("idempotency_conflict", "该提交标识已用于另一份请求。", status=409)

    return wrapped


@bp.get("")
@_staff_endpoint
def list_reviews(conn, actor):
    return list_risk_review_records(conn, actor, request.args)


@bp.get("/<review_id>/detail")
@_staff_endpoint
def review_detail(conn, actor, review_id: str):
    return get_risk_review_detail(conn, actor, review_id)


@bp.post("/<review_id>/review")
@_staff_endpoint
def update_review(conn, actor, review_id: str):
    return update_risk_review_record(
        conn, actor, review_id, request.get_json(silent=True), request.headers.get("Idempotency-Key"),
    )
