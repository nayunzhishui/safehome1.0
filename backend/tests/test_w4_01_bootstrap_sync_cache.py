"""W4-01 bootstrap, single-source content, cloud sync and cache contracts."""

from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
import importlib
import json
from pathlib import Path
import random
import subprocess
import sys
from unittest.mock import patch

import pytest


ROOT = Path(__file__).resolve().parents[2]
BACKEND = ROOT / "backend"
if str(BACKEND) not in sys.path:
    sys.path.insert(0, str(BACKEND))
PUBLIC_PATHS = [
    "/api/content-map/triage-clusters", "/api/content-map/library", "/api/content-map/phrases",
    "/api/content-map/posters", "/api/content-map/perfectionism-grid", "/api/cards", "/api/cards/quick",
    "/api/insights/peer-scene-counts",
]


@pytest.fixture(scope="module")
def app(tmp_path_factory):
    environment = pytest.MonkeyPatch()
    environment.setenv("APP_ENV", "development")
    environment.setenv("DB_PROVIDER", "sqlite")
    environment.setenv("DATABASE_PATH", str(tmp_path_factory.mktemp("w4-db") / "w4.sqlite3"))
    environment.setenv("CONTENT_DIR", str(ROOT / "content"))
    environment.setenv("CONTENT_GOVERNANCE_PUBLISH_ENABLED", "0")
    for name in list(sys.modules):
        if name in {"app", "config", "database", "models"} or name.startswith(("routes.", "services.")):
            sys.modules.pop(name, None)
    application = importlib.import_module("app").app
    application.config["TESTING"] = True
    yield application
    environment.undo()


@pytest.fixture
def owner(app):
    database = importlib.import_module("database")
    user_id = database.new_id("w4-parent")
    with app.app_context(), database.get_connection() as conn:
        database.ensure_user(conn, user_id)
        conn.execute("UPDATE users SET role = 'parent', status = 'active' WHERE id = ?", (user_id,))
        user = dict(conn.execute("SELECT * FROM users WHERE id = ?", (user_id,)).fetchone())
        conn.commit()
        token = importlib.import_module("routes.auth_utils").generate_auth_token(user)
    return user_id, {"Authorization": "Bearer " + token}


def _diary(conn, user_id, scene="作业拖延", created_at=None):
    database = importlib.import_module("database")
    timestamp = created_at or database.now_iso()
    record_id = database.new_id("w4-diary")
    conn.execute(
        "INSERT INTO emotion_diaries (id, user_id, scene, event_description, parent_emotion, parent_emotion_intensity, created_at, updated_at) VALUES (?, ?, ?, '合成记录', '着急', 5, ?, ?)",
        (record_id, user_id, scene, timestamp, timestamp),
    )
    return record_id


def test_phrase_source_zero_drift_and_triage_redline():
    result = subprocess.run([sys.executable, "-B", str(BACKEND / "scripts/build_phrase_library.py"), "--check"], cwd=ROOT, capture_output=True, text=True, encoding="utf-8")
    assert result.returncode == 0, result.stdout + result.stderr
    content = json.loads((ROOT / "content/phrase_library.json").read_text(encoding="utf-8"))
    assert [len(content[key]) for key in ("phrases", "swaps", "parent_voices")] == [250, 80, 60]
    assert all(item["reply_when_resisted"] for item in content["swaps"][48:])
    assert [p["id"] for p in content["phrases"] if p.get("review_status") == "production_approved"] == [
        f"P-{n:03d}" for n in range(187, 251)
    ]
    assert [s["id"] for s in content["swaps"] if s.get("review_status") == "production_approved"] == [
        f"G-{n:02d}" for n in range(49, 81)
    ]
    triage = json.loads((ROOT / "content/scene_cluster_triage_routing.json").read_text(encoding="utf-8"))
    assert triage["enabled_for_production"] is True
    assert triage["review_status"] == "production_approved"
    assert triage["safety_redline_interceptor"]["emergency_routes"] == ["/pages/emergency-guide/index", "/pages/emergency-resources/index"]
    assert [item["cluster_id"] for item in triage["scene_clusters"]] == [f"CL-{index:02d}" for index in range(1, 8)]


@pytest.mark.parametrize("authenticated", [False, True])
def test_bootstrap_single_connection_and_private_cache(app, owner, monkeypatch, authenticated):
    original = importlib.import_module("database").get_connection
    calls = []

    def counted(*args, **kwargs):
        calls.append(True)
        return original(*args, **kwargs)

    for module in list(sys.modules.values()):
        if module and getattr(module, "__name__", "").startswith(("routes.", "services.", "database")) and getattr(module, "get_connection", None) is original:
            monkeypatch.setattr(module, "get_connection", counted)
    importlib.import_module("services.peer_scene_count_service").clear_cache()
    response = app.test_client().get("/api/home/bootstrap", headers=owner[1] if authenticated else {})
    assert response.status_code == 200, response.get_json()
    assert len(calls) == (2 if authenticated else 1)
    data = response.get_json()["data"]
    assert set(data) == {
        "triage_clusters",
        "card_previews",
        "today_thermometer",
        "recent_entry",
        "pattern_progress",
        "peer_counts",
        "safety_state",
        "unread_messages_count",
        "commerce_enabled",
    }
    assert isinstance(data["card_previews"], dict)
    assert len(data["triage_clusters"]["scene_clusters"]) == len(data["peer_counts"]["clusters"]) == 7
    assert "streak_days" not in json.dumps(data)
    assert "recovery_prompt_eligible" in data["safety_state"]
    assert "commerce_suppression" in data["safety_state"]
    assert response.headers["Cache-Control"] == "no-store"


def test_bootstrap_recent_entry_omits_diary_idempotency_fields(app, owner):
    database = importlib.import_module("database")
    client = app.test_client()
    payload = {
        "scene": "作业拖延",
        "event_description": "合成记录",
        "parent_emotion": "着急",
        "parent_emotion_intensity": 5,
        "client_submission_id": "bootstrap-diary-projection",
    }
    created = client.post("/api/diaries", headers=owner[1], json=payload)
    assert created.status_code == 201
    diary_id = created.get_json()["data"]["id"]
    with database.get_connection() as conn:
        row = conn.execute(
            "SELECT client_submission_id, request_hash FROM emotion_diaries WHERE id = ?", (diary_id,),
        ).fetchone()
        assert row["client_submission_id"] == payload["client_submission_id"]
        assert row["request_hash"]

    response = client.get("/api/home/bootstrap", headers=owner[1])
    assert response.status_code == 200
    recent = response.get_json()["data"]["recent_entry"]
    assert recent["id"] == diary_id
    assert recent["event_description"] == payload["event_description"]
    assert "request_hash" not in recent
    assert "client_submission_id" not in recent


def test_bootstrap_30_day_progress_and_owner_isolation(app, owner):
    database = importlib.import_module("database")
    with database.get_connection() as conn:
        for index in range(3):
            _diary(conn, owner[0], created_at=(datetime.now(timezone.utc) - timedelta(days=90 + index)).isoformat())
        conn.commit()
    client = app.test_client()
    data = client.get("/api/home/bootstrap", headers=owner[1]).get_json()["data"]
    assert data["pattern_progress"] == {"record_count": 0, "initial_threshold": 3, "deepened_threshold": 7, "unlock_stage": "locked"}
    with database.get_connection() as conn:
        base_time = datetime.now(timezone.utc) - timedelta(minutes=1)
        for index in range(4):
            recent_id = _diary(conn, owner[0], created_at=(base_time + timedelta(seconds=index)).isoformat())
        conn.commit()
    data = client.get("/api/home/bootstrap", headers=owner[1]).get_json()["data"]
    assert data["pattern_progress"]["record_count"] == 4
    assert data["pattern_progress"]["unlock_stage"] == "initial_preview"
    assert data["recent_entry"]["id"] == recent_id
    preview = client.get("/api/home/bootstrap?user_id=" + owner[0]).get_json()["data"]
    assert preview["recent_entry"] is None
    assert preview["today_thermometer"]["latest"] is None
    assert preview["pattern_progress"]["record_count"] == 0
    assert client.get("/api/home/bootstrap", headers={"Authorization": "Bearer invalid"}).status_code == 401


def test_workshop_state_versions_and_owner_isolation(app, owner):
    client = app.test_client()
    assert client.get("/api/perfectionism/state").status_code == 401
    assert client.post("/api/perfectionism/state", json={}).status_code == 401
    initial = client.get("/api/perfectionism/state", headers=owner[1]).get_json()["data"]
    assert initial["version"] == 0
    state = {
        "value_weights": {"self": 40, "family": 60}, "judge_scales": {"strictness": 5},
        "imperfection_list": [{"text": "少检查一次", "done": True}],
        "repair_records": [{"text": "合成修复练习"}], "self_check_grid": {"1": True, "9": False},
    }
    response = client.post("/api/perfectionism/state", headers=owner[1], json={"state": state, "expected_version": 0})
    assert response.status_code == 200, response.get_json()
    assert response.get_json()["data"] == {"state": state, "version": 1}
    conflict = client.post("/api/perfectionism/state", headers=owner[1], json={"state": {}, "expected_version": 0})
    assert conflict.status_code == 409
    assert conflict.get_json()["error"]["code"] == "version_conflict"
    assert conflict.get_json()["error"]["details"] == {"state": state, "version": 1}
    with ThreadPoolExecutor(max_workers=2) as pool:
        responses = list(pool.map(lambda _: app.test_client().post("/api/perfectionism/state", headers=owner[1], json={"state": state, "expected_version": 1}), range(2)))
    assert sorted(response.status_code for response in responses) == [200, 409]
    final = client.get("/api/perfectionism/state?user_id=another-user", headers=owner[1])
    assert final.get_json()["data"] == {"state": state, "version": 2}
    assert final.headers["Cache-Control"] == "no-store"


@pytest.mark.parametrize("payload", [
    {"state": []}, {"state": {"unknown": 1}}, {"state": {"value_weights": {"self": -1}}},
    {"state": {"judge_scales": {"strictness": True}}}, {"state": {"self_check_grid": {"10": True}}},
    {"state": {"imperfection_list": "bad"}}, {"state": {"repair_records": [42]}},
    {"state": {}, "expected_version": True}, {"state": {}, "expected_version": -1},
])
def test_workshop_rejects_invalid_structure(app, owner, payload):
    payload.setdefault("expected_version", 0)
    assert app.test_client().post("/api/perfectionism/state", headers=owner[1], json=payload).status_code == 400


def test_workshop_limits_body_and_privacy_deletes_state(app, owner):
    client = app.test_client()
    assert client.post("/api/perfectionism/state", headers=owner[1], json={"state": {"repair_records": ["合成" * 40000]}, "expected_version": 0}).status_code == 413
    assert client.post("/api/perfectionism/state", headers=owner[1], json={"state": {}, "expected_version": 0}).status_code == 200
    privacy = importlib.import_module("services.privacy_request_service")
    assert "perfectionism_states" in privacy.SCOPE_TABLES["feedback_and_training"]
    with importlib.import_module("database").get_connection() as conn:
        privacy._delete_table_rows(conn, "perfectionism_states", owner[0], "deleted")
        conn.commit()
    assert client.get("/api/perfectionism/state", headers=owner[1]).get_json()["data"]["version"] == 0


@pytest.mark.parametrize("path", PUBLIC_PATHS)
def test_public_content_etag_revalidation(app, path):
    client = app.test_client()
    response = client.get(path)
    assert response.status_code == 200, response.get_json()
    assert response.headers["Cache-Control"] == "public, max-age=300"
    assert response.headers["ETag"]
    cached = client.get(path, headers={"If-None-Match": response.headers["ETag"]})
    assert cached.status_code == 304
    assert cached.data == b""
    assert cached.headers["Cache-Control"] == "public, max-age=300"
    assert client.get(path, headers={"If-None-Match": '"different"'}).status_code == 200


def test_parsed_content_cache_readonly_no_database_and_invalidation(app, tmp_path, monkeypatch):
    loader = importlib.import_module("services.content_loader")
    database = importlib.import_module("database")
    path = tmp_path / "cached.json"
    path.write_text('{"items": [{"text": "first"}]}', encoding="utf-8")
    monkeypatch.setitem(app.config, "CONTENT_DIR", tmp_path)
    loader.clear_parsed_content_cache()
    with app.app_context(), patch.object(database, "get_connection", side_effect=AssertionError("unexpected database")), patch.object(loader.json, "loads", wraps=json.loads) as loads:
        first = loader.load_required_content("cached.json")
        assert loader.load_required_content("cached.json") is first
        assert database.load_content_json("cached.json") is first
        assert loads.call_count == 1
        with pytest.raises(TypeError):
            first["items"][0]["text"] = "changed"
        with pytest.raises(TypeError):
            first["items"].append({})
        path.write_text('{"items": [{"text": "updated with longer content"}]}', encoding="utf-8")
        second = loader.load_required_content("cached.json")
        assert second["items"][0]["text"] == "updated with longer content"
        assert loads.call_count == 2
        loader.clear_parsed_content_cache()
        assert loader.load_required_content("cached.json") is not second
        assert loads.call_count == 3


def test_public_content_etag_does_not_reparse_response_json(app):
    loader = importlib.import_module("services.content_loader")
    with app.app_context():
        loader.load_required_content("phrase_library.json")
    with patch.object(loader.json, "loads", wraps=json.loads) as loads:
        first = app.test_client().get("/api/content-map/phrases")
        second = app.test_client().get("/api/content-map/phrases", headers={"If-None-Match": first.headers["ETag"]})
        assert second.status_code == 304
        assert loads.call_count == 0


def test_thermometer_range_queries_and_timezone_boundaries(app, owner):
    database = importlib.import_module("database")
    thermometer = importlib.import_module("routes.emotion_thermometer")
    with database.get_connection() as conn:
        for index, timestamp in enumerate(("2026-11-30T15:59:59+00:00", "2026-11-30T16:00:00+00:00", "2026-12-01T15:59:59+00:00", "2026-12-01T23:59:59+08:00", "2026-12-01T16:00:00+00:00", "2020-01-01T00:00:00+00:00")):
            conn.execute("INSERT INTO emotion_thermometer (id, user_id, intensity_level, created_at, updated_at) VALUES (?, ?, 5, ?, ?)", (f"{owner[0]}-{index}", owner[0], timestamp, timestamp))
        conn.commit()
        statements = []
        conn.set_trace_callback(statements.append)
        items = thermometer.thermometer_day_items(conn, owner[0], "2026-12-01")
        assert len(items) == 3
        receipt = thermometer._build_receipt(conn, owner[0], items[0])
        assert receipt
        selects = [sql for sql in statements if "FROM emotion_thermometer" in sql]
        assert len(selects) == 2
        assert all("created_at >=" in sql and "created_at <=" in sql for sql in selects)
        plan = conn.execute("EXPLAIN QUERY PLAN SELECT * FROM emotion_thermometer WHERE user_id = ? AND created_at >= ? AND created_at <= ?", (owner[0], *thermometer._date_bounds("2026-12-01"))).fetchone()
        assert "idx_emotion_thermometer_user_created" in plan["detail"]
    response = app.test_client().get("/api/emotion-thermometer/day?date=2026-12-01", headers=owner[1])
    assert response.get_json()["data"]["summary"]["count"] == 3
    assert app.test_client().get("/api/emotion-thermometer/day?date=2026-02-30", headers=owner[1]).status_code == 400
    created = app.test_client().post("/api/emotion-thermometer", headers=owner[1], json={"intensity_level": 5, "created_at": "2026-12-02T01:00:00+14:00"})
    assert created.status_code == 201, created.get_json()
    assert created.get_json()["data"]["created_at"] == "2026-12-01T11:00:00+00:00"


def test_peer_week_cache_bound_and_anonymous_cluster_contract(app):
    service = importlib.import_module("services.peer_scene_count_service")
    service.clear_cache()
    with app.app_context():
        for number in random.Random(401).sample(range(1, 900000), 200):
            try:
                service.count_peers_by_scene(f"random-{number}")
            except ValueError:
                pass
        monday = service._week_start(None)
        assert service._window(monday - timedelta(weeks=1))[1].date() == monday - timedelta(days=1)
        for offset in range(8):
            service.count_peers_by_scene((monday - timedelta(weeks=offset)).isoformat())
        for offset in (-1, 8):
            with pytest.raises(ValueError):
                service.count_peers_by_scene((monday - timedelta(weeks=offset)).isoformat())
    assert len(service._CACHE) <= 64
    response = app.test_client().get("/api/insights/peer-scene-counts")
    assert response.status_code == 200
    assert len(response.get_json()["data"]["clusters"]) == 7
    assert response.get_json()["data"]["window_days"] == 30


def test_peer_rolling_window_privacy_resonance_and_rate_limit(app):
    service = importlib.import_module("services.peer_scene_count_service")
    database = importlib.import_module("database")
    with database.get_connection() as conn:
        conn.execute("DELETE FROM emotion_diaries")
        for index in range(10):
            user_id = f"w4-peer-{index}"
            database.ensure_user(conn, user_id)
            conn.execute("UPDATE users SET role = 'parent', status = 'active' WHERE id = ?", (user_id,))
            _diary(conn, user_id, created_at=(datetime.now(timezone.utc) - timedelta(days=25)).isoformat())
            _diary(conn, user_id, scene="考试出分")
            if index < 9:
                _diary(conn, user_id, scene="手机使用")
            _diary(conn, user_id, scene="出门准备", created_at=(datetime.now(timezone.utc) - timedelta(days=31)).isoformat())
        conn.commit()
    service.clear_cache()
    client = app.test_client()
    data = client.get("/api/insights/peer-scene-counts").get_json()["data"]
    by_id = {item["cluster_id"]: item for item in data["clusters"]}
    assert by_id["CL-01"]["n"] == 10
    assert by_id["CL-03"]["n"] is None
    assert by_id["CL-02"]["n"] is None
    assert "user_id" not in json.dumps(data)
    for _ in range(7):
        assert client.post("/api/insights/peer-resonance", json={"cluster_id": "CL-01"}).status_code == 200
    limited = client.post("/api/insights/peer-resonance", json={"cluster_id": "CL-01"})
    assert limited.status_code == 429
    assert limited.headers["Retry-After"]
    assert client.post("/api/insights/peer-resonance", json={"cluster_id": "CL-01", "text": "no UGC"}).status_code == 400
    with database.get_connection() as conn:
        assert conn.execute("SELECT SUM(resonance_count) AS n FROM peer_resonance_counts WHERE cluster_id = 'CL-01'").fetchone()["n"] == 7


def test_migration_086_is_additive_and_idempotent(app):
    migrations = importlib.import_module("services.schema_migration_service")
    with importlib.import_module("database").get_connection() as conn:
        migrations._apply_2026_12_01_086(conn)
        migrations._apply_2026_12_01_086(conn)
        index = conn.execute("SELECT name FROM sqlite_master WHERE name = 'idx_emotion_diaries_created_scene'").fetchone()
        columns = {item["name"] for item in conn.execute("PRAGMA table_info(perfectionism_states)")}
        assert index
        assert columns == {"user_id", "state_json", "version", "updated_at", "created_at"}
        assert conn.execute("SELECT COUNT(*) AS n FROM explicit_schema_migrations WHERE version = '2026_12_01_086'").fetchone()["n"] == 1


def test_bootstrap_preserves_cooldown_and_recovery_prompt(app, owner):
    database = importlib.import_module("database")
    engine = importlib.import_module("services.unified_risk_engine")
    with app.app_context(), database.get_connection() as conn:
        engine.evaluate_and_persist(conn, owner[0], {"text": "我想结束自己的生命"}, source_type="text")
        conn.commit()
    client = app.test_client()
    safety = client.get("/api/home/bootstrap", headers=owner[1]).get_json()["data"]["safety_state"]
    assert safety["commerce_suppression"]["scope"] == "global_72h_cooldown"
    assert safety["commerce_suppression"]["suppressed"] is True
    with database.get_connection() as conn:
        conn.execute("UPDATE user_safety_states SET cooldown_until_iso = ? WHERE user_id = ?", ((datetime.now(timezone.utc) - timedelta(hours=1)).isoformat(), owner[0]))
        conn.commit()
    recovered = client.get("/api/home/bootstrap", headers=owner[1]).get_json()["data"]["safety_state"]
    assert recovered["recovery_prompt_eligible"] is True
    assert recovered["forbid_shame_recall_banner"] is True


def test_workshop_rejects_cross_user_writes_and_authenticated_card_preview_is_private(app, owner):
    client = app.test_client()
    assert client.post("/api/perfectionism/state", headers=owner[1], json={"state": {}, "expected_version": 0, "user_id": "other-user"}).status_code == 200
    database = importlib.import_module("database")
    with database.get_connection() as conn:
        assert conn.execute("SELECT version FROM perfectionism_states WHERE user_id = 'other-user'").fetchone() is None
    denied = client.get("/api/cards?include_unapproved=true", headers=owner[1])
    assert denied.status_code == 403
    assert denied.headers["Cache-Control"] == "no-store"


def test_production_bootstrap_does_not_republish_pending_triage(app, monkeypatch):
    app.config.update(APP_ENV="production")
    monkeypatch.delenv("SAFEHOME_ALLOW_CLINICAL_PREVIEW", raising=False)
    client = app.test_client()
    triage = client.get("/api/home/bootstrap").get_json()["data"]["triage_clusters"]
    assert triage == client.get("/api/content-map/triage-clusters").get_json()["data"]
    assert len(triage["scene_clusters"]) == 7 and len(triage["expanded_scenes"]) == 16
    assert triage["safety_redline_interceptor"]["bypass_paywall_on_high_risk"] is True

    # 合成待审或关闭路由在生产环境仍不得发布，仅保留紧急求助兜底。
    content_map_routes = importlib.import_module("routes.content_map")
    source = content_map_routes.load_required_content("scene_cluster_triage_routing.json")
    pending_payload = {**source, "review_status": "pending_clinical_review", "enabled_for_production": False}
    monkeypatch.setattr(content_map_routes, "load_required_content", lambda _: pending_payload)
    blocked = client.get("/api/home/bootstrap").get_json()["data"]["triage_clusters"]
    assert blocked == client.get("/api/content-map/triage-clusters").get_json()["data"]
    assert blocked["scene_clusters"] == blocked["expanded_scenes"] == []
    assert blocked["safety_redline_interceptor"]["bypass_paywall_on_high_risk"] is True
