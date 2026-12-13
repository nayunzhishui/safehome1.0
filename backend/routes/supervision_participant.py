"""Participant-only alternative to the full supervision blueprint. Mount only one."""

from flask import Blueprint

from routes.supervision import (
    create_supervision_request,
    enforce_supervision_channel,
    list_my_supervision_requests,
    withdraw_my_supervision_request,
)

participant_bp = Blueprint("supervision", __name__, url_prefix="/api/supervision")


@participant_bp.before_request
def _enforce_channel_isolation():
    return enforce_supervision_channel(participant_only=True)


# Keep the legacy Flask endpoint IDs while sharing the exact same view functions.
participant_bp.post("")(create_supervision_request)
participant_bp.get("/mine", endpoint="list_own_supervision_requests")(list_my_supervision_requests)
participant_bp.post("/<request_id>/withdraw", endpoint="withdraw_own_supervision_request")(
    withdraw_my_supervision_request
)
