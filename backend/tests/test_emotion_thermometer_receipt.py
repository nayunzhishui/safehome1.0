"""情绪温度计支持性回执、本地日期边界与本人删除回归。"""

import json
import pytest
import sys
from pathlib import Path


BACKEND = Path(__file__).resolve().parents[1]
if str(BACKEND) not in sys.path:
    sys.path.insert(0, str(BACKEND))


def test_local_day_key_uses_asia_shanghai_timezone():
    from routes.emotion_thermometer import _local_day_key

    assert _local_day_key("2026-07-05T17:00:00+00:00") == "2026-07-06"
    assert _local_day_key("2026-07-06T01:00:00+08:00") == "2026-07-06"


@pytest.mark.parametrize("level,scene,tier,pending,allowed", [
    (0, "CL-07", "low", False, True),
    (8, "CL-01", "medium", False, True),
    (8, "CL-07", "medium", True, False),
])
def test_receipt_contract_is_supportive_and_non_diagnostic(app, level, scene, tier, pending, allowed):
    from database import get_connection

    client = app.test_client()
    headers = app.test_headers["owner"]
    payload = {"intensity_level": level, "scene_cluster": scene, "client_submission_id": "receipt-risk"}
    created = client.post("/api/emotion-thermometer", json=payload, headers=headers)
    assert created.status_code == 201
    record = created.get_json()["data"]
    risk, receipt = record["risk_assessment"], record["receipt"]
    assert record["risk_level"] == tier
    assert risk["needs_confirmation"] is pending
    assert risk["allow_recommended_training_cards"] is allowed
    assert receipt["practice_available"] is allowed
    assert "不评价好坏" in receipt["boundary_notice"]
    assert "疗效判断" in receipt["boundary_notice"]
    if pending:
        assert risk["confirmation_card"]
        assert all("练习" not in message for message in receipt["messages"])
        # Simulate a pre-fix snapshot where medium risk always exposed practice.
        legacy = {**record, "receipt": {**receipt, "practice_available": True}}
        with app.app_context(), get_connection() as conn:
            conn.execute("UPDATE core_idempotency_records SET response_json = ? WHERE resource_id = ?",
                         (json.dumps(legacy), record["id"]))
            conn.commit()
    replay = client.post("/api/emotion-thermometer", json=payload, headers=headers)
    assert replay.status_code == 200
    assert replay.get_json()["data"] == record
    with app.app_context(), get_connection() as conn:
        assert conn.execute("SELECT COUNT(*) FROM emotion_thermometer WHERE user_id = 'owner'").fetchone()[0] == 1
        assert conn.execute("SELECT COUNT(*) FROM risk_triage_telemetry WHERE source_type = 'temperature'").fetchone()[0] == 1


@pytest.mark.parametrize("restriction", [
    {"allow_recommended_training_cards": False},
    {"needs_confirmation": True},
    {"safety_state": {"current_tier": "high"}},
])
def test_receipt_respects_independent_restrictions(restriction):
    from routes.emotion_thermometer import _practice_permitted

    risk = {"risk_level": "medium", "allow_recommended_training_cards": True, **restriction}
    assert _practice_permitted({"risk_level": "medium", "risk_assessment": risk}) is False


@pytest.mark.parametrize("value", [True, False, 1.9, "1.9", None, [], 0, 11])
def test_thermometer_rejects_non_integer_or_out_of_range_values(value):
    from routes.emotion_thermometer import _normalize_level
    assert _normalize_level(value) is None


@pytest.mark.parametrize("value, expected", [(1, 1), ("5", 5), (10, 10), (6.0, 6)])
def test_thermometer_preserves_valid_integer_levels(value, expected):
    from routes.emotion_thermometer import _normalize_level
    assert _normalize_level(value) == expected


@pytest.fixture
def app(tmp_path):
    from app import create_app
    from database import get_connection, now_iso
    from routes.auth_utils import generate_auth_token

    app = create_app({
        "TESTING": True,
        "APP_ENV": "development",
        "DB_PROVIDER": "sqlite",
        "DATABASE_PATH": tmp_path / "thermometer.sqlite3",
        "CONTENT_DIR": BACKEND.parent / "content",
        "DEPLOYMENT_CHANNEL": "public_2c",
        "COMMERCE_ENABLED": False,
        "MINOR_SAFEGUARDS_ENFORCED": False,
        "SECRET_KEY": "thermometer-route-test-secret",
    })
    roles = {"owner": "parent", "other": "parent", "student": "student", "admin": "admin"}
    with app.app_context():
        with get_connection() as conn:
            for user_id, role in roles.items():
                conn.execute(
                    "INSERT INTO users (id, role, nickname, status, created_at, updated_at) VALUES (?, ?, ?, 'active', ?, ?)",
                    (user_id, role, user_id, now_iso(), now_iso()),
                )
            conn.commit()
        app.test_headers = {
            user_id: {"Authorization": f"Bearer {generate_auth_token({'id': user_id, 'role': role})}"}
            for user_id, role in roles.items()
        }
    return app


def create_record(app, actor="owner", intensity_level=0, submission_id=None):
    payload = {
        "intensity_level": intensity_level,
        "emotion_label": "平静",
        "brief_text": "记录当下感受",
        "created_at": "2026-12-10T10:00:00+08:00",
    }
    if submission_id:
        payload["client_submission_id"] = submission_id
    response = app.test_client().post(
        "/api/emotion-thermometer", json=payload, headers=app.test_headers[actor],
    )
    assert response.status_code == 201, response.get_json()
    return response.get_json()["data"], payload


@pytest.mark.parametrize("actor,intensity_level", [("owner", 0), ("student", 5), ("admin", 10)])
def test_owner_can_create_and_delete_record_from_trend(app, actor, intensity_level):
    from database import get_connection

    client = app.test_client()
    headers = app.test_headers[actor]
    record, _ = create_record(app, actor, intensity_level)
    assert record["intensity_level"] == intensity_level
    trend_url = "/api/emotion-thermometer/trend?date=2026-12-10&range=7d"
    before = client.get(trend_url, headers=headers)
    assert before.status_code == 200
    assert [item["id"] for item in before.get_json()["data"]["items"]] == [record["id"]]

    response = client.delete(f"/api/emotion-thermometer/{record['id']}", headers=headers)
    assert response.status_code == 200
    assert response.get_json()["ok"] is True
    assert response.get_json()["data"] == {"id": record["id"], "deleted": True}
    after = client.get(trend_url, headers=headers)
    assert after.status_code == 200
    data = after.get_json()["data"]
    assert data["items"] == []
    assert data["daily_series"] == []
    assert data["summary"]["count"] == 0
    with app.app_context(), get_connection() as conn:
        assert conn.execute("SELECT id FROM emotion_thermometer WHERE id = ?", (record["id"],)).fetchone() is None
        logs = conn.execute(
            "SELECT actor_id, target_type, target_id, metadata_json FROM audit_logs WHERE action = 'delete_own_emotion_thermometer'",
        ).fetchall()
        assert [dict(row) for row in logs] == [{
            "actor_id": actor, "target_type": "emotion_thermometer",
            "target_id": record["id"], "metadata_json": "{}",
        }]
    repeated = client.delete(f"/api/emotion-thermometer/{record['id']}", headers=headers)
    assert repeated.status_code == 404


@pytest.mark.parametrize("actor", ["other", "student", "admin"])
def test_other_user_cannot_delete_record_even_with_owner_id(app, actor):
    from database import get_connection

    record, _ = create_record(app, submission_id="owner-record")
    response = app.test_client().delete(
        f"/api/emotion-thermometer/{record['id']}?user_id=owner",
        headers=app.test_headers[actor], json={"user_id": "owner"},
    )
    assert response.status_code == 403
    assert response.get_json()["error"] == {"code": "forbidden", "message": "只能删除本人的情绪温度记录。"}
    with app.app_context(), get_connection() as conn:
        assert conn.execute("SELECT id FROM emotion_thermometer WHERE id = ?", (record["id"],)).fetchone()
        assert conn.execute("SELECT response_json FROM core_idempotency_records WHERE resource_id = ?", (record["id"],)).fetchone()["response_json"] is not None
        assert conn.execute("SELECT id FROM audit_logs WHERE action = 'delete_own_emotion_thermometer'").fetchone() is None


def test_delete_nonexistent_record_returns_not_found(app):
    response = app.test_client().delete("/api/emotion-thermometer/missing", headers=app.test_headers["owner"])
    assert response.status_code == 404
    assert response.get_json()["error"] == {"code": "not_found", "message": "没有找到对应的情绪温度记录。"}


@pytest.mark.parametrize("headers", [{}, {"Authorization": "Bearer invalid"}, {"X-Admin-Token": "legacy-token"}])
def test_delete_requires_authenticated_user(app, headers):
    from database import get_connection

    record, _ = create_record(app)
    response = app.test_client().delete(f"/api/emotion-thermometer/{record['id']}", headers=headers)
    assert response.status_code == 401
    assert response.get_json()["ok"] is False
    assert response.get_json()["error"]["code"] == (
        "legacy_admin_token_disabled" if "X-Admin-Token" in headers else "unauthorized"
    )
    with app.app_context(), get_connection() as conn:
        assert conn.execute("SELECT id FROM emotion_thermometer WHERE id = ?", (record["id"],)).fetchone()


def test_delete_clears_only_target_cache_and_prevents_replay(app):
    from database import get_connection

    record, payload = create_record(app, submission_id="delete-target")
    retained, _ = create_record(app, submission_id="keep-record")
    other, _ = create_record(app, actor="other", submission_id="delete-target")
    client = app.test_client()
    response = client.delete(f"/api/emotion-thermometer/{record['id']}", headers=app.test_headers["owner"])
    assert response.status_code == 200
    with app.app_context(), get_connection() as conn:
        cached = {row["resource_id"]: row["response_json"] for row in conn.execute(
            "SELECT resource_id, response_json FROM core_idempotency_records WHERE resource_type = 'emotion_thermometer'",
        ).fetchall()}
        assert cached[record["id"]] is None
        assert cached[retained["id"]] is not None
        assert cached[other["id"]] is not None
    replay = client.post("/api/emotion-thermometer", json=payload, headers=app.test_headers["owner"])
    assert replay.status_code == 409
    assert replay.get_json()["error"]["code"] == "idempotency_state_conflict"
    trend = client.get("/api/emotion-thermometer/trend?date=2026-12-10", headers=app.test_headers["owner"])
    assert trend.status_code == 200
    assert [item["id"] for item in trend.get_json()["data"]["items"]] == [retained["id"]]


def test_audit_failure_rolls_back_delete_and_cache_clear(app, monkeypatch):
    from database import get_connection
    from routes import emotion_thermometer

    record, _ = create_record(app, submission_id="rollback-record")

    def fail_audit(*args, **kwargs):
        raise RuntimeError("audit unavailable")

    monkeypatch.setattr(emotion_thermometer, "write_audit_log", fail_audit)
    response = app.test_client().delete(f"/api/emotion-thermometer/{record['id']}", headers=app.test_headers["owner"])
    assert response.status_code == 500
    assert response.get_json()["error"]["code"] == "internal_error"
    with app.app_context(), get_connection() as conn:
        assert conn.execute("SELECT id FROM emotion_thermometer WHERE id = ?", (record["id"],)).fetchone()
        assert conn.execute("SELECT response_json FROM core_idempotency_records WHERE resource_id = ?", (record["id"],)).fetchone()["response_json"] is not None
