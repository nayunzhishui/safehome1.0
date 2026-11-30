"""Consent record endpoints for user agreement and research authorization."""

from flask import Blueprint, current_app, request

from config import effective_deployment_channel
from database import get_connection, row_to_dict, rows_to_dicts
from routes.auth_utils import AuthError, auth_error_response, require_capability, require_login
from routes.utils import fail, ok, parse_bool, parse_int
from services.participant_safeguard_service import ParticipantSafeguardError, public_status, safeguards_enforced
from services.consent_service import (
    ConsentError,
    append_consent_event,
    create_consent_annotation,
    latest_consent_event,
)

bp = Blueprint("consent", __name__, url_prefix="/api/consent")

ALLOWED_CONSENT_TYPES = {
    "user_agreement",
    "privacy_policy",
    "non_diagnostic_notice",
    "research_authorization",
    "anonymous_research",
    "contact_permission",
    "service_data",
    "quality_evaluation",
    "model_training",
    "ai_assistance",
    "relationship_analysis",
    "secondary_research",
}

PUBLIC_2C_EXCLUDED_CONSENT_TYPES = {
    "model_training",
    "ai_assistance",
    "relationship_analysis",
    "secondary_research",
    "research_authorization",
}

PUBLIC_2C_CONSENT_TYPES = ALLOWED_CONSENT_TYPES - PUBLIC_2C_EXCLUDED_CONSENT_TYPES

CONSENT_RECORD_COLUMNS = (
    "id, user_id, actor_id, subject_id, consent_type, consent_version, "
    "purpose, processor, text_hash, source, reason, evidence_ref, "
    "supersedes_id, event_type, event_version, agreed, agreed_at, revoked_at, created_at"
)

DEFAULT_CONSENT_VERSION = "2026.07-consent-v2"


def get_latest_consent(conn, user_id: str, consent_type: str) -> dict | None:
    return latest_consent_event(conn, user_id, consent_type)


@bp.post("")
def create_consent_record():
    payload = request.get_json(silent=True) or {}
    try:
        actor = require_login(allow_legacy_admin=False)
    except AuthError as exc:
        return auth_error_response(exc)

    user_id = str(payload.get("user_id") or payload.get("subject_id") or actor["id"]).strip()
    if user_id != str(actor["id"]):
        return fail("consent_self_only", "普通同意接口只能记录本人决定。", status=403)

    consent_type = str(payload.get("consent_type") or "").strip()
    if consent_type not in ALLOWED_CONSENT_TYPES:
        return fail("validation_error", "consent_type 不在支持范围内")

    channel_info = effective_deployment_channel(current_app.config)
    is_prod = str(current_app.config.get("APP_ENV", "development")).strip().lower() == "production"
    if (
        channel_info["deployment_channel"] == "public_2c"
        and is_prod
        and consent_type not in PUBLIC_2C_CONSENT_TYPES
    ):
        return fail(
            "consent_type_not_allowed_in_public_2c",
            "当前公开 2C 端仅开放日常基础服务授权类型，不支持非 2C 科研或 AI 授权类型。",
            status=403,
            details={
                "consent_type": consent_type,
                "allowed_consent_types": sorted(PUBLIC_2C_CONSENT_TYPES),
            },
        )

    if "agreed" not in payload:
        return fail("validation_error", "缺少 agreed 字段")

    agreed = parse_bool(payload.get("agreed"), False)
    consent_version = str(payload.get("consent_version") or DEFAULT_CONSENT_VERSION).strip()
    if not consent_version or len(consent_version) > 120:
        return fail("validation_error", "consent_version 无效")

    # From security/p0-p1-boundary-fixes-20260822: AI consent alone is not enough
    # for an under-14 participant; guardian consent and child assent must already
    # be active in enforced environments.
    if consent_type == "ai_assistance" and agreed and safeguards_enforced():
        try:
            with get_connection() as conn:
                safeguard_status = public_status(conn, str(actor["id"]))
        except ParticipantSafeguardError as exc:
            return fail(exc.code, exc.message, status=exc.status, details=exc.details or None)
        if safeguard_status.get("age_verification_required"):
            return fail("age_verification_required", "同意 AI 辅助处理前需要先完成年龄确认。", status=403, details=safeguard_status)
        if safeguard_status.get("minor_safeguards_required") and safeguard_status.get("status") != "active":
            return fail(
                "minor_safeguards_required",
                "未满14周岁参与者需要先完成监护人授权和儿童确认，才能同意 AI 辅助处理。",
                status=403,
                details=safeguard_status,
            )

    try:
        with get_connection() as conn:
            item, created = append_consent_event(
                conn,
                actor_id=str(actor["id"]),
                subject_id=str(actor["id"]),
                consent_type=consent_type,
                consent_version=consent_version,
                agreed=agreed,
                purpose=payload.get("purpose"),
                processor=str(payload.get("processor") or "safehome"),
                text_hash=payload.get("text_hash"),
                source="participant_self",
                reason=payload.get("reason"),
                evidence_ref=payload.get("evidence_ref"),
                expected_latest_id=payload.get("expected_latest_id"),
                require_latest_guard=True,
            )
            conn.commit()
    except ConsentError as exc:
        return fail(exc.code, str(exc), status=exc.status)
    return ok(item, status=201 if created else 200)


@bp.get("")
def list_consent_records():
    try:
        actor = require_login(allow_legacy_admin=False)
    except AuthError as exc:
        return auth_error_response(exc)
    user_id = str(request.args.get("user_id") or actor["id"]).strip()
    if user_id != str(actor["id"]):
        return fail("consent_self_only", "只能查看本人的同意记录。", status=403)

    raw_limit = parse_int(request.args.get("limit"), 50)
    raw_offset = parse_int(request.args.get("offset"), 0)
    limit = max(1, min(raw_limit if raw_limit is not None else 50, 200))
    offset = max(0, raw_offset if raw_offset is not None else 0)

    with get_connection() as conn:
        total_row = conn.execute(
            "SELECT COUNT(*) AS count FROM consent_records WHERE user_id = ?",
            (user_id,),
        ).fetchone()
        rows = conn.execute(
            f"""
            SELECT {CONSENT_RECORD_COLUMNS} FROM consent_records
            WHERE user_id = ?
            ORDER BY created_at DESC, id DESC
            LIMIT ? OFFSET ?
            """,
            (user_id, limit, offset),
        ).fetchall()

    items = rows_to_dicts(rows)
    total = int(total_row["count"] if total_row else 0)
    return ok(
        {
            "items": items,
            "count": len(items),
            "total": total,
            "limit": limit,
            "offset": offset,
            "has_more": offset + len(items) < total,
        }
    )


@bp.post("/<consent_record_id>/annotations")
def add_consent_annotation(consent_record_id: str):
    payload = request.get_json(silent=True) or {}
    try:
        actor = require_capability("privacy.consent.annotate", allow_legacy_admin=False)
        with get_connection() as conn:
            item = create_consent_annotation(
                conn,
                actor_id=str(actor["id"]),
                consent_record_id=consent_record_id,
                annotation_type=str(payload.get("annotation_type") or "").strip(),
                reason=str(payload.get("reason") or ""),
                evidence_ref=str(payload.get("evidence_ref") or ""),
                supersedes_id=payload.get("supersedes_id"),
            )
            conn.commit()
    except AuthError as exc:
        return auth_error_response(exc)
    except ConsentError as exc:
        return fail(exc.code, str(exc), status=exc.status)
    return ok(item, status=201)
