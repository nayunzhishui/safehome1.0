import importlib
import json
from contextlib import contextmanager
from pathlib import Path

import pytest


PROJECT_ROOT = Path(__file__).resolve().parents[2]


def _read(relative_path: str) -> str:
    return (PROJECT_ROOT / relative_path).read_text(encoding="utf-8")


def test_home_two_step_seven_cluster_triage_order_and_safety_boundaries():
    wxml = _read("apps/miniprogram/pages/home/index.wxml")
    source = _read("apps/miniprogram/pages/home/index.js")
    triage_bundle = _read("apps/miniprogram/utils/generatedTriageClusters.js")

    step1_index = wxml.index('class="home-clusters"')
    step2_index = wxml.index("<p3-intensity-slider")
    card_index = wxml.index("<micro-action-card")
    footer_index = wxml.index('class="home-footer"')
    assert step1_index < step2_index < card_index < footer_index

    for required_text in ["第 1 步", "第 2 步", "我现在稳住多了，回到日常轻练习", "紧急求助", "求助资源"]:
        assert required_text in wxml
    assert "<safety-confirm-card" in wxml
    assert "<paywall-sheet" not in wxml
    for cluster_id in [f"CL-0{i}" for i in range(1, 8)]:
        assert cluster_id in triage_bundle

    for forbidden in ["streak_days", "HOME_TOUR_STEPS", "onboarding-guide", "quick-route-chooser", "usage-map-guide"]:
        assert forbidden not in source
        assert forbidden not in wxml


def test_home_uses_single_bootstrap_and_keeps_error_state_recoverable():
    source = _read("apps/miniprogram/pages/home/index.js")
    wxml = _read("apps/miniprogram/pages/home/index.wxml")
    config = json.loads(_read("apps/miniprogram/pages/home/index.json"))

    assert "getHomeBootstrap" in source
    assert "homeOverviewError" in source
    assert "retryHomeData" in source
    assert "onSafetyConfirmResolve" in source
    assert "resumeSafetyNormal" in source
    assert "resolveOfflineConfirmation" in source
    assert 'bind:action="retryHomeData"' in wxml
    assert "page-state" in (config.get("usingComponents") or {})


def test_journey_and_bootstrap_endpoints_are_shared_by_clients():
    import subprocess

    shared = _read("shared/constants/api.ts")
    miniprogram = _read("apps/miniprogram/services/api.js")
    web = _read("apps/web/src/services/safehomeApi.ts")
    assert 'journeyToday: "/api/journey/today"' in shared
    result = subprocess.run(
        ["node", "-e", 'const { API_ENDPOINTS } = require("./apps/miniprogram/services/api.js"); '
         'console.log(JSON.stringify(API_ENDPOINTS));'],
        cwd=PROJECT_ROOT, capture_output=True, text=True, encoding="utf-8", timeout=30,
    )
    assert result.returncode == 0, result.stderr
    endpoints = json.loads(result.stdout)
    assert endpoints["journeyToday"] == "/api/journey/today"
    assert endpoints["homeBootstrap"] == "/api/home/bootstrap"
    assert "getHomeBootstrap" in miniprogram
    assert "getTodayJourney" in miniprogram
    assert "getTodayJourney" in web


def test_micro_action_card_has_five_cells_no_fake_audio_and_timer_cleanup():
    wxml = _read("apps/miniprogram/components/micro-action-card/index.wxml")
    js = _read("apps/miniprogram/components/micro-action-card/index.js")
    wxss = _read("apps/miniprogram/components/micro-action-card/index.wxss")

    assert 'styleIsolation: "apply-shared"' in js
    assert "card.audioReady && card.audioSrc && !audioFailed" in wxml
    assert "60 秒呼吸节拍" in wxml
    assert "clearInterval" in js
    assert "detached()" in js
    assert "pageLifetimes" in js
    assert "记下这次降温" in wxml
    assert "min-height: 88rpx" in wxss


def test_home_cluster_and_footer_touch_targets_do_not_clip():
    import re

    wxss = re.sub(r"/\*.*?\*/", "", _read("apps/miniprogram/pages/home/index.wxss"), flags=re.S)

    def declarations(selector):
        match = re.search(r"(?:^|(?<=}))\s*" + re.escape(selector) + r"\s*\{([^{}]*)\}", wxss, re.M)
        assert match, f"Missing WXSS rule for {selector}"
        pairs = (declaration.partition(":") for declaration in match.group(1).split(";"))
        return {name.strip(): value.strip() for name, colon, value in pairs if colon}

    label = declarations(".home-cluster__label")
    assert label["white-space"] == "normal"
    assert label["min-width"] == "0"
    cluster = declarations(".home-cluster")
    assert cluster["min-height"] == "96rpx"
    assert cluster["border-radius"] == "16rpx"
    assert declarations(".home-footer__link")["min-height"] == "88rpx"


@pytest.fixture
def home_contract_client(tmp_path, monkeypatch):
    monkeypatch.syspath_prepend(str(PROJECT_ROOT / "backend"))
    config = {
        "APP_ENV": "development",
        "DB_PROVIDER": "sqlite",
        "DATABASE_PATH": str(tmp_path / "home-contract.sqlite3"),
        "CONTENT_DIR": str(PROJECT_ROOT / "content"),
        "CONTENT_GOVERNANCE_PUBLISH_ENABLED": False,
        "TESTING": True,
    }
    for name in ("APP_ENV", "DB_PROVIDER", "DATABASE_PATH", "CONTENT_DIR"):
        monkeypatch.setenv(name, config[name])
    monkeypatch.setenv("CONTENT_GOVERNANCE_PUBLISH_ENABLED", "0")
    app = importlib.import_module("app").create_app(config_overrides=config)
    database = importlib.import_module("database")
    with app.app_context(), database.get_connection() as conn:
        database.ensure_user(conn, "home-contract-owner")
        user = dict(conn.execute("SELECT * FROM users WHERE id = ?", ("home-contract-owner",)).fetchone())
        conn.commit()
        token = importlib.import_module("routes.auth_utils").generate_auth_token(user)
    return app.test_client(), database, {"Authorization": "Bearer " + token}


def test_home_bootstrap_unread_messages_anonymous_owner_and_read(home_contract_client, monkeypatch):
    client, database, headers = home_contract_client
    messages = importlib.import_module("services.message_service")
    with client.application.app_context(), database.get_connection() as conn:
        database.ensure_user(conn, "home-contract-other")
        for user_id in ("home-contract-owner", "home-contract-owner", "home-contract-other"):
            messages.create_message(conn, user_id, "Test message")
        read_message = messages.create_message(conn, "home-contract-owner", "Already read")
        conn.execute("UPDATE messages SET status = 'read' WHERE id = ?", (read_message["id"],))
        conn.commit()

    statements = []
    connections = []

    @contextmanager
    def traced_connection():
        with database.get_connection() as conn:
            connections.append(conn)
            conn.set_trace_callback(statements.append)
            try:
                yield conn
            finally:
                conn.set_trace_callback(None)

    monkeypatch.setattr(importlib.import_module("routes.home"), "get_connection", traced_connection)
    preview = client.get("/api/home/bootstrap?user_id=home-contract-owner")
    assert preview.status_code == 200
    preview_data = preview.get_json()["data"]
    count = preview_data["unread_messages_count"]
    assert type(count) is int and count == 0
    assert type(preview_data["commerce_enabled"]) is bool
    assert preview_data["commerce_enabled"] is False
    assert len(connections) == 1
    assert not any("messages" in sql.lower() for sql in statements)

    response = client.get("/api/home/bootstrap", headers=headers)
    assert response.status_code == 200
    resp_data = response.get_json()["data"]
    count = resp_data["unread_messages_count"]
    assert type(count) is int and count == 2
    assert resp_data["commerce_enabled"] is False
    assert len(connections) == 2
    assert any("from messages" in sql.lower() for sql in statements)
    assert client.post("/api/messages/read-all", headers=headers).status_code == 200
    response = client.get("/api/home/bootstrap", headers=headers)
    assert response.status_code == 200
    assert response.get_json()["data"]["unread_messages_count"] == 0


def test_checkins_card_title_prefers_user_facing_title(home_contract_client, monkeypatch):
    client, database, headers = home_contract_client
    cards = [
        {"id": "display-title", "user_facing_title": "  Friendly title  ", "title": "Internal title"},
        {"id": "legacy-title", "user_facing_title": "  ", "title": "  Legacy title  "},
        {"id": "missing-title", "user_facing_title": None, "title": "  "},
    ]
    monkeypatch.setattr(importlib.import_module("routes.checkins"), "load_content_json", lambda _: {"cards": cards})
    with client.application.app_context(), database.get_connection() as conn:
        for card in cards:
            conn.execute(
                "INSERT INTO checkins (id, user_id, card_id, completed, created_at) VALUES (?, ?, ?, 1, ?)",
                (database.new_id("checkin"), "home-contract-owner", card["id"], database.now_iso()),
            )
        conn.commit()
    response = client.get("/api/checkins", headers=headers)
    assert response.status_code == 200
    assert {item["card_id"]: item["card_title"] for item in response.get_json()["data"]["items"]} == {
        "display-title": "Friendly title",
        "legacy-title": "Legacy title",
        "missing-title": "missing-title",
    }
