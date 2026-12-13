"""WeChat delivery: no real credentials, sockets or sends; fault at the HTTP boundary."""

from http.client import IncompleteRead
from io import BytesIO

import pytest

from test_p7_03_export_inventory_and_smoke import app, insert


TOKEN = b'{"access_token":"synthetic-receipt-token","expires_in":7200}'
SUCCESS = b'{"errcode":0,"msgid":"stub"}'


@pytest.fixture
def dispatch(app, monkeypatch):
    from database import get_connection, now_iso
    from services import notification_service as service

    app.config.update(
        WECHAT_APPID="synthetic-app", WECHAT_SECRET="synthetic-key",
        WECHAT_TRAINING_DUE_TEMPLATE_FIELDS='{"thing1":"title"}',
        WECHAT_TRAINING_DUE_TEMPLATE_ID="synthetic-template",
        WECHAT_SUBSCRIBE_MODE="once", WECHAT_SUBSCRIBE_SEND_ENABLED=True,
    )
    replies, calls = [], []

    def transport(request, timeout):
        calls.append("token" if request.full_url.endswith("/stable_token") else "send")
        value = replies.pop(0)
        if isinstance(value, Exception):
            raise value
        return BytesIO(value)

    monkeypatch.setattr(service, "urlopen", transport)
    monkeypatch.setattr(service, "_TOKEN_CACHE", {"appid": "", "value": "", "expires_at": 0})
    with app.app_context():
        with get_connection() as conn:
            now = now_iso()
            for uid in ("parent", "student"):
                conn.execute("UPDATE users SET wechat_openid=? WHERE id=?", ("stub-" + uid, uid))
                insert(conn, "records", id="plan-" + uid, user_id=uid, module_type="training_plan_assignment",
                       source_id="current", data_json='{"status":"active","cadence":"daily"}',
                       created_at=now, updated_at=now, export_allowed=0)
            conn.commit()
        for uid in ("parent", "student"):
            service.record_consent(uid, "synthetic-template", "accept")
        assert len(service.due_candidates()) == 2
        yield service, replies, calls, get_connection


def _failed_delivery(connect):
    with connect() as conn:
        results = conn.execute(
            "SELECT status, error_code, error_message, retry_category, next_attempt_at FROM notification_deliveries"
        ).fetchall()
    assert sorted(row["status"] for row in results) == ["failed", "sent"]
    assert "synthetic" not in str([dict(r) for r in results])
    return next(row for row in results if row["status"] == "failed")


@pytest.mark.parametrize("failure", [
    TimeoutError("synthetic-receipt-token"), IncompleteRead(b"x"), b"{", b"\xff",
    ConnectionResetError("synthetic-receipt-token"),
])
def test_uncertain_send_never_reposts_or_stops_the_batch(dispatch, failure):
    service, replies, calls, connect = dispatch
    replies.extend([TOKEN, failure, SUCCESS])
    result = service.run_due_notifications(dry_run=False)
    assert result["sent"] == result["failed"] == 1
    row = _failed_delivery(connect)
    assert row["error_code"] == "receipt_unconfirmed"
    assert row["retry_category"] == "permanent_failure" and row["next_attempt_at"] is None
    assert service.run_due_notifications(dry_run=False)["requires_action"] == 1
    assert calls == ["token", "send", "send"]


@pytest.mark.parametrize("failure", [
    TimeoutError("synthetic-key"), b"\xff", b"[]", b'{"access_token":42}',
    b'{"access_token":"stub","expires_in":"bad"}', b'{"access_token":"stub","expires_in":false}',
    b'{"access_token":"stub","expires_in":0}',
])
def test_bad_token_reply_can_retry_and_does_not_poison_the_cache(dispatch, failure):
    service, replies, calls, connect = dispatch
    replies.extend([failure, TOKEN, SUCCESS])
    result = service.run_due_notifications(dry_run=False)
    assert result["sent"] == result["failed"] == 1
    row = _failed_delivery(connect)
    assert row["retry_category"] == "retryable" and row["next_attempt_at"]
    assert service.run_due_notifications(dry_run=False)["deferred"] == 1
    assert calls == ["token", "token", "send"]


def test_uncertain_reply_after_explicit_token_rejection_is_not_retryable(dispatch):
    service, replies, calls, connect = dispatch
    replies.extend([TOKEN, b'{"errcode":42001}', TOKEN, b"{", SUCCESS])
    service.run_due_notifications(dry_run=False)
    assert _failed_delivery(connect)["error_code"] == "receipt_unconfirmed"
    assert calls == ["token", "send", "token", "send", "send"]
