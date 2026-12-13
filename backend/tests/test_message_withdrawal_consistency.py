"""One terminal message state across inbox, growth, and the daily journey."""
import importlib
import sys
from contextlib import contextmanager
from pathlib import Path

import pytest


@pytest.fixture
def inbox(tmp_path, monkeypatch):
    root = Path(__file__).resolve().parents[2]
    monkeypatch.syspath_prepend(str(root / "backend"))
    # Config captures its database profile at import. The previous test may have
    # used a validation-only blueprint rather than a development app.
    for name in list(sys.modules):
        if name in {"app", "config", "database", "models"} or name.startswith(("routes.", "services.")):
            sys.modules.pop(name, None)
    settings = {
        "APP_ENV": "development", "DB_PROVIDER": "sqlite",
        "DATABASE_DATA_WATERMARK": "local_fake_only",
        "DATABASE_PATH": str(tmp_path / "inbox.sqlite3"), "CONTENT_DIR": str(root / "content"),
    }
    for name, value in settings.items():
        monkeypatch.setenv(name, value)
    app = importlib.import_module("app").create_app({**settings, "TESTING": True})
    db = importlib.import_module("database")
    messages = importlib.import_module("services.message_service")
    with app.app_context():
        with db.get_connection() as conn:
            db.ensure_user(conn, "inbox-owner")
            user = dict(conn.execute("SELECT * FROM users WHERE id = 'inbox-owner'").fetchone())
            conn.commit()
        token = importlib.import_module("routes.auth_utils").generate_auth_token(user)
        client = app.test_client()
        client.environ_base["HTTP_AUTHORIZATION"] = f"Bearer {token}"
        yield client, db, messages


def _feedback(db, messages, title="原始标题", body="原始正文"):
    with db.get_connection() as conn:
        item = messages.create_message(conn, "inbox-owner", title, body, "relationship_stage_feedback")
        conn.commit()
    return item["id"]


def _withdraw(db, mid, status="withdrawn"):
    with db.get_connection() as conn:
        conn.execute("UPDATE messages SET status = ?, withdrawn_at = ? WHERE id = ?", (status, db.now_iso(), mid))
        conn.commit()


def _assert_withdrawn(item):
    assert item["status"] == "withdrawn" and item["is_withdrawn"]
    assert not item["is_unread"] and item["withdrawn_at"]
    assert "原始" not in item["title"] and "原始" not in (item["body"] or "")


def test_withdrawal_wins_between_open_and_read(inbox, monkeypatch):
    client, db, messages = inbox
    mid = _feedback(db, messages)
    writes = []

    @contextmanager
    def interleaved_connection():
        with db.get_connection() as conn:
            class Interleaved:
                def execute(self, statement, args=()):
                    if statement.strip().upper().startswith("UPDATE MESSAGES") and not writes:
                        _withdraw(db, mid)
                        writes.append(mid)
                    return conn.execute(statement, args)

                def commit(self):
                    conn.commit()

            yield Interleaved()

    monkeypatch.setattr(messages, "get_connection", interleaved_connection)
    opened = client.get(f"/api/messages/{mid}").get_json()["data"]
    assert writes == [mid]
    _assert_withdrawn(opened)
    assert opened["read_at"] is None
    with db.get_connection() as conn:
        row = conn.execute("SELECT status, read_at, body FROM messages WHERE id = ?", (mid,)).fetchone()
        assert (row["status"], row["read_at"], row["body"]) == ("withdrawn", None, "原始正文")


def test_read_then_withdraw_preserves_receipt_and_drops_growth_preview(inbox):
    client, db, messages = inbox
    mid = _feedback(db, messages)
    active = client.get("/api/growth/overview").get_json()["data"]
    assert active["sections"]["researcher_feedback"]["latest"]["id"] == mid
    first = client.post(f"/api/messages/{mid}/read").get_json()["data"]
    assert first["status"] == "read" and first["read_at"]
    _withdraw(db, mid)
    _assert_withdrawn(client.get(f"/api/messages/{mid}").get_json()["data"])
    receipt = client.post(f"/api/messages/{mid}/read").get_json()["data"]
    assert receipt["status"] == "withdrawn" and receipt["read_at"] == first["read_at"]
    growth = client.get("/api/growth/overview").get_json()["data"]
    assert growth["summary"]["feedback_count"] == 0
    assert growth["sections"]["researcher_feedback"]["latest"] is None
    assert all(item["id"] != mid for item in growth["timeline"])


def test_timestamp_has_priority_over_stale_status_on_all_user_surfaces(inbox):
    client, db, messages = inbox
    stale = _feedback(db, messages)
    _withdraw(db, stale, status="unread")
    stale_read = _feedback(db, messages)
    _withdraw(db, stale_read, status="read")
    for status in ("read", "unread"):
        filtered = client.get(f"/api/messages?status={status}").get_json()["data"]
        assert filtered["items"] == [] and filtered["total"] == filtered["unread_count"] == 0
    all_items = client.get("/api/messages").get_json()["data"]["items"]
    assert len(all_items) == 2
    for item in all_items:
        _assert_withdrawn(item)
    assert client.get("/api/home/bootstrap").get_json()["data"]["unread_messages_count"] == 0
    assert client.get("/api/profile/stats").get_json()["data"]["unread_message_count"] == 0
    assert client.get("/api/journey/today").get_json()["data"]["primary_action"]["source_id"] != stale
    assert client.get("/api/growth/overview").get_json()["data"]["summary"]["feedback_count"] == 0
    assert client.post(f"/api/messages/{stale}/read").get_json()["data"]["status"] == "withdrawn"
    _assert_withdrawn(client.get(f"/api/messages/{stale}").get_json()["data"])
    normal = _feedback(db, messages, "新反馈", "保留正文")
    assert client.post("/api/messages/read-all").get_json()["data"]["updated_count"] == 1
    assert client.get(f"/api/messages/{normal}").get_json()["data"]["body"] == "保留正文"
    with db.get_connection() as conn:
        assert conn.execute("SELECT read_at FROM messages WHERE id = ?", (stale,)).fetchone()["read_at"] is None
