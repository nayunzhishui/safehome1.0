import importlib
import sys
from pathlib import Path

from werkzeug.security import generate_password_hash


ROOT = Path(__file__).resolve().parents[2]
BACKEND = ROOT / "backend"


def _fresh_app(tmp_path, monkeypatch):
    sys.path.insert(0, str(BACKEND))
    for name in list(sys.modules):
        if name in {"app", "config", "database", "models"} or name.startswith("routes.") or name.startswith("services."):
            sys.modules.pop(name, None)
    monkeypatch.setenv("APP_ENV", "validation")
    monkeypatch.setenv("DATABASE_DATA_WATERMARK", "synthetic_validation_only")
    monkeypatch.setenv("DATABASE_PATH", str(tmp_path / "supervision-contact.sqlite3"))
    monkeypatch.setenv("CONTENT_DIR", str(ROOT / "content"))
    monkeypatch.setenv("DB_PROVIDER", "sqlite")
    monkeypatch.setenv("SECRET_KEY", "supervision-contact-privacy-secret-key")
    monkeypatch.setenv("ADMIN_EXPORT_TOKEN", "legacy-admin-token")
    monkeypatch.delenv("LEGACY_ADMIN_TOKEN_ENABLED", raising=False)
    app = importlib.import_module("app").create_app(config_overrides={"DEPLOYMENT_CHANNEL": "internal_admin"})
    monkeypatch.setattr(importlib.import_module("config").Config, "MINOR_SAFEGUARDS_ENFORCED", True, raising=False)
    return app


def _register(client, username, role="parent"):
    response = client.post(
        "/api/auth/register",
        json={
            "username": username,
            "password": "StrongPass123!",
            "role": role,
            "nickname": username,
        },
    )
    assert response.status_code == 201, response.get_json()
    return response.get_json()["data"]


def _headers(token):
    return {"Authorization": f"Bearer {token}"}


def _promote(app, user_id, role):
    with app.app_context():
        from database import get_connection

        with get_connection() as conn:
            conn.execute(
                "UPDATE users SET role = ?, password_hash = ? WHERE id = ?",
                (role, generate_password_hash("StrongPass123!"), user_id),
            )
            conn.commit()


def test_state_transitions_do_not_implicitly_disclose_contact(tmp_path, monkeypatch):
    app = _fresh_app(tmp_path, monkeypatch)
    client = app.test_client()
    participant = _register(client, "contact-participant")
    reviewer = _register(client, "contact-reviewer")
    reviewer_id = reviewer["user"]["id"]
    _promote(app, reviewer_id, "supervisor")

    created = client.post(
        "/api/supervision",
        headers=_headers(participant["token"]),
        json={
            "message": "需要和老师确认后续支持安排。",
            "contact": "13800138000",
        },
    )
    assert created.status_code == 201
    request_id = created.get_json()["data"]["id"]
    reviewer_headers = _headers(reviewer["token"])

    explicit_read = client.get(
        f"/api/supervision/{request_id}/reviewer",
        headers=reviewer_headers,
    )
    assert explicit_read.status_code == 200
    assert explicit_read.get_json()["data"]["contact"] == "13800138000"

    acknowledged = client.post(
        f"/api/supervision/{request_id}/acknowledge",
        headers=reviewer_headers,
        json={},
    )
    assert acknowledged.status_code == 200
    acknowledged_data = acknowledged.get_json()["data"]
    assert "contact" not in acknowledged_data
    assert acknowledged_data["contact_masked"] == "138****8000"

    replied = client.post(
        f"/api/supervision/{request_id}/reply",
        headers=reviewer_headers,
        json={"reply": "已收到，将按支持流程继续处理。"},
    )
    assert replied.status_code == 200
    replied_data = replied.get_json()["data"]
    assert "contact" not in replied_data
    assert replied_data["contact_masked"] == "138****8000"

    resolved = client.post(
        f"/api/supervision/{request_id}/resolve",
        headers=reviewer_headers,
        json={"resolution_code": "support_completed"},
    )
    assert resolved.status_code == 200
    resolved_data = resolved.get_json()["data"]
    assert "contact" not in resolved_data
    assert resolved_data["contact_masked"] == "138****8000"

    with app.app_context():
        from database import get_connection

        with get_connection() as conn:
            raw_contact_reads = conn.execute(
                """
                SELECT COUNT(*) AS count
                FROM audit_logs
                WHERE action = 'supervision_sensitive_contact_viewed'
                  AND target_id = ?
                """,
                (request_id,),
            ).fetchone()["count"]

    assert raw_contact_reads == 1


def test_participant_can_withdraw_pending_supervision_request(tmp_path, monkeypatch):
    app = _fresh_app(tmp_path, monkeypatch)
    client = app.test_client()
    owner = _register(client, "withdraw-owner")
    other = _register(client, "withdraw-other")
    reviewer = _register(client, "withdraw-reviewer")
    _promote(app, reviewer["user"]["id"], "supervisor")

    created = client.post(
        "/api/supervision",
        headers=_headers(owner["token"]),
        json={"message": "想请老师帮我看看昨天晚上的沟通片段。", "contact": "13900139000"},
    )
    assert created.status_code == 201
    req_id = created.get_json()["data"]["id"]

    # Unauthenticated -> 401
    unauth = client.post(f"/api/supervision/{req_id}/withdraw")
    assert unauth.status_code == 401

    # Another participant -> 403
    forbidden = client.post(f"/api/supervision/{req_id}/withdraw", headers=_headers(other["token"]))
    assert forbidden.status_code == 403

    # Nonexistent -> 404
    missing = client.post("/api/supervision/missing-id/withdraw", headers=_headers(owner["token"]))
    assert missing.status_code == 404

    # Owner withdraws pending request -> 200 closed + user_withdrawn + contact masked
    withdrawn = client.post(f"/api/supervision/{req_id}/withdraw", headers=_headers(owner["token"]))
    assert withdrawn.status_code == 200
    wdata = withdrawn.get_json()["data"]
    assert wdata["status"] == "closed"
    assert wdata["resolution_code"] == "user_withdrawn"
    assert "contact" not in wdata
    assert wdata["contact_masked"] == "139****9000"

    # Second withdraw on already closed request -> 409
    again = client.post(f"/api/supervision/{req_id}/withdraw", headers=_headers(owner["token"]))
    assert again.status_code == 409

    # Neither an acknowledgement, a reply nor a resolution can revive a withdrawal.
    for action in ("acknowledge", "reply", "resolve"):
        denied = client.post(
            f"/api/supervision/{req_id}/{action}", headers=_headers(reviewer["token"]),
            json={"reply": "补充反馈"},
        )
        assert denied.status_code == 409
    with app.app_context():
        from database import get_connection

        with get_connection() as conn:
            actions = conn.execute(
                "SELECT action FROM supervision_request_events WHERE request_id = ?", (req_id,)
            ).fetchall()
            assert sorted(row["action"] for row in actions) == ["created", "withdrawn"]

    # Already acknowledged request cannot be withdrawn -> 409
    second = client.post(
        "/api/supervision",
        headers=_headers(owner["token"]),
        json={"message": "第二条需要老师回看的互动记录。"},
    )
    second_id = second.get_json()["data"]["id"]
    ack = client.post(f"/api/supervision/{second_id}/acknowledge", headers=_headers(reviewer["token"]), json={})
    assert ack.status_code == 200
    blocked = client.post(f"/api/supervision/{second_id}/withdraw", headers=_headers(owner["token"]))
    assert blocked.status_code == 409

    # Appears in GET /api/supervision/mine with resolution_reason = user_withdrawn
    mine = client.get("/api/supervision/mine", headers=_headers(owner["token"]))
    assert mine.status_code == 200
    by_id = {item["id"]: item for item in mine.get_json()["data"]["items"]}
    assert by_id[req_id]["status"] == "closed"
    assert by_id[req_id]["resolution_reason"] == "user_withdrawn"


def test_lost_status_update_returns_conflict_without_side_effects(tmp_path, monkeypatch):
    """Force a zero-row CAS after a valid read, for all four mutation paths."""
    app = _fresh_app(tmp_path, monkeypatch)
    client = app.test_client()
    owner = _register(client, "cas-owner")
    reviewer = _register(client, "cas-reviewer")
    _promote(app, reviewer["user"]["id"], "supervisor")
    created = client.post("/api/supervision", headers=_headers(owner["token"]), json={"message": "想留言。"})
    assert created.status_code == 201
    req_id = created.get_json()["data"]["id"]
    with app.app_context():
        from database import get_connection

        with get_connection() as conn:
            conn.execute("""
                CREATE TRIGGER simulate_lost_transition BEFORE UPDATE OF status ON supervision_requests
                BEGIN SELECT RAISE(IGNORE); END
            """)
            conn.commit()
        for action in ("withdraw", "acknowledge", "reply", "resolve"):
            account = owner if action == "withdraw" else reviewer
            result = client.post(
                f"/api/supervision/{req_id}/{action}", headers=_headers(account["token"]),
                json={"reply": "补充反馈"},
            )
            assert result.status_code == 409, action
            assert result.get_json()["error"]["code"] == "invalid_status_transition"
        with get_connection() as conn:
            for query, expected in (
                ("SELECT action FROM supervision_request_events WHERE request_id = ?", "created"),
                ("SELECT action FROM audit_logs WHERE target_id = ?", "supervision_requested"),
                ("SELECT status FROM supervision_requests WHERE id = ?", "pending"),
            ):
                assert [row[0] for row in conn.execute(query, (req_id,))] == [expected]
