import importlib
import json
import os
import sys
from pathlib import Path


PROJECT_ROOT = Path(__file__).resolve().parents[2]
BACKEND_ROOT = PROJECT_ROOT / "backend"
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))


def _fresh_app(tmp_path):
    for name in list(sys.modules):
        if name in {"app", "config", "database", "models"} or name.startswith("routes.") or name.startswith("services."):
            sys.modules.pop(name, None)
    os.environ["APP_ENV"] = "development"
    os.environ["DATABASE_PATH"] = str(tmp_path / "safehome-anchors.sqlite3")
    os.environ["CONTENT_DIR"] = str(PROJECT_ROOT / "content")
    return importlib.import_module("app").app


def _register(client, username):
    response = client.post(
        "/api/auth/register",
        json={"username": username, "password": "password123", "role": "student"},
    )
    data = response.get_json()["data"]
    return data["user"]["id"], {"Authorization": f"Bearer {data['token']}"}


def _save(client, headers, anchors):
    return client.put("/api/thermometer-anchors/me", headers=headers, json={"anchors": anchors})


def test_default_anchors_work_without_login(tmp_path):
    app = _fresh_app(tmp_path)
    client = app.test_client()

    response = client.get("/api/thermometer-anchors")

    assert response.status_code == 200
    data = response.get_json()["data"]
    assert data["version"] == "2026.11-anchors-v1"
    assert data["bands"][0] == {"min": 0, "max": 0, "label": "平静"}
    assert [band["label"] for band in data["bands"][1:]] == [
        "有点不舒服，还能好好说话",
        "明显着急，声音开始变大",
        "快控制不住了",
    ]
    assert data["mine"] == []


def test_save_and_read_back_my_anchors(tmp_path):
    app = _fresh_app(tmp_path)
    client = app.test_client()
    user_id, headers = _register(client, "anchor-student")

    saved = _save(client, headers, [{"level": 8, "text": "我开始拍桌子"}])

    assert saved.status_code == 200
    assert saved.get_json()["data"]["anchors"] == [{"level": 8, "text": "我开始拍桌子"}]

    mine = client.get("/api/thermometer-anchors", headers=headers).get_json()["data"]["mine"]
    assert mine == [{"level": 8, "text": "我开始拍桌子"}]

    anonymous = client.get("/api/thermometer-anchors").get_json()["data"]["mine"]
    assert anonymous == []

    database = importlib.import_module("database")
    with database.get_connection() as conn:
        record_count = conn.execute(
            "SELECT COUNT(*) AS count FROM records WHERE user_id = ? AND module_type = ?",
            (user_id, "thermometer_anchor"),
        ).fetchone()["count"]
        audit = conn.execute(
            "SELECT metadata_json FROM audit_logs WHERE action = ?",
            ("thermometer_anchor_saved",),
        ).fetchone()
    assert record_count == 1
    assert json.loads(audit["metadata_json"]) == {"count": 1}
    assert "拍桌子" not in audit["metadata_json"]


def test_save_overwrites_previous_anchors(tmp_path):
    app = _fresh_app(tmp_path)
    client = app.test_client()
    user_id, headers = _register(client, "anchor-overwrite")

    _save(client, headers, [{"level": 8, "text": "第一次写的"}])
    _save(client, headers, [{"level": 9, "text": "第二次写的"}])

    database = importlib.import_module("database")
    with database.get_connection() as conn:
        record_count = conn.execute(
            "SELECT COUNT(*) AS count FROM records WHERE user_id = ? AND module_type = ?",
            (user_id, "thermometer_anchor"),
        ).fetchone()["count"]
    assert record_count == 1
    mine = client.get("/api/thermometer-anchors", headers=headers).get_json()["data"]["mine"]
    assert mine == [{"level": 9, "text": "第二次写的"}]


def test_save_requires_login_and_rejects_invalid_values(tmp_path):
    app = _fresh_app(tmp_path)
    client = app.test_client()
    _, headers = _register(client, "anchor-invalid")

    assert _save(client, {}, [{"level": 8, "text": "未登录"}]).status_code == 401
    assert _save(client, headers, [{"level": 11, "text": "超范围"}]).status_code == 400
    assert _save(client, headers, [{"level": True, "text": "布尔"}]).status_code == 400
    assert _save(client, headers, [{"level": 8, "text": "字" * 41}]).status_code == 400
    assert _save(client, headers, [{"level": 8, "text": "   "}]).status_code == 400
    assert _save(
        client,
        headers,
        [{"level": level, "text": "四" + str(level)} for level in (1, 2, 3, 4)],
    ).status_code == 400
    assert _save(
        client,
        headers,
        [{"level": 8, "text": "第一条"}, {"level": 8, "text": "重复分"}],
    ).status_code == 400
    assert client.put("/api/thermometer-anchors/me", headers=headers, json={"anchors": "x"}).status_code == 400

    # 不同分数会按 level 升序排列
    ordered = _save(
        client,
        headers,
        [{"level": 9, "text": "快控制不住"}, {"level": 4, "text": "有点急"}],
    )
    assert ordered.status_code == 200
    assert ordered.get_json()["data"]["anchors"] == [
        {"level": 4, "text": "有点急"},
        {"level": 9, "text": "快控制不住"},
    ]


def test_save_anchors_risk_screening_and_safeguards(tmp_path, monkeypatch):
    app = _fresh_app(tmp_path)
    app.config.update(
        DEPLOYMENT_CHANNEL="contracted_2b_batch", HUMAN_REVIEW_QUEUE_ENABLED=True,
        DUTY_SUPERVISOR_ROSTER_CONFIGURED=True, SIGNED_EMERGENCY_PROTOCOL_ID="anchor-test-contract",
    )
    client = app.test_client()
    user_id, headers = _register(client, "anchor-risk-student")

    high_risk = _save(client, headers, [{"level": 10, "text": "我觉得活着没意思我想伤害自己"}])
    assert high_risk.status_code == 200
    body = high_risk.get_json()["data"]
    assert body["risk_level"] == "high"
    assert body["safe_response"]

    database = importlib.import_module("database")
    with database.get_connection() as conn:
        review = conn.execute(
            "SELECT source_type, source_id, risk_level FROM risk_review_records WHERE user_id = ? AND source_type = 'thermometer_anchor'",
            (user_id,),
        ).fetchone()
    assert review is not None
    assert review["source_id"] == f"anchor_{user_id}"
    assert review["risk_level"] == "high"
    with database.get_connection() as conn:
        assert conn.execute(
            "SELECT export_allowed FROM records WHERE id = ?", (f"anchor_{user_id}",),
        ).fetchone()["export_allowed"] == 0
        conn.execute(
            "UPDATE risk_review_records SET review_status = 'closed' WHERE user_id = ? AND source_type = 'thermometer_anchor'",
            (user_id,),
        )
        conn.commit()

    assert _save(client, headers, [{"level": 9, "text": "我想伤害自己"}]).status_code == 200
    assert _save(client, headers, [{"level": 9, "text": "我想伤害自己"}]).status_code == 200
    with database.get_connection() as conn:
        assert conn.execute(
            "SELECT COUNT(*) AS n FROM risk_review_records "
            "WHERE user_id = ? AND source_type = 'thermometer_anchor' AND review_status <> 'closed'",
            (user_id,),
        ).fetchone()["n"] == 1

    app.config["MINOR_SAFEGUARDS_ENFORCED"] = True
    blocked = _save(client, headers, [{"level": 3, "text": "有点累"}])
    assert blocked.status_code == 403
    assert blocked.get_json()["error"]["code"] == "age_verification_required"
