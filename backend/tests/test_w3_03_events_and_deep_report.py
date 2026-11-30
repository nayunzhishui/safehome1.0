# Author: Antigravity | Date: 2026-12-01 | Tool created by Antigravity
"""W3-03 tests: standalone product_events anonymous funnel table + login merge,
3/7-record deep report pattern_map (CL-01~CL-07 -> LF-A~LF-E), <=2 connection budget,
>550 diaries without LIMIT 500 truncation, and permanent readability of purchased snapshots.
"""

from __future__ import annotations

import importlib
import json
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path
from zoneinfo import ZoneInfo


PROJECT_ROOT = Path(__file__).resolve().parents[2]
BACKEND_ROOT = PROJECT_ROOT / "backend"
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

BEIJING = ZoneInfo("Asia/Shanghai")

FORBIDDEN_DIAGNOSTIC_WORDS = (
    "抑郁症",
    "焦虑症",
    "确诊",
    "临床分级",
    "精神障碍",
    "病态",
    "治疗方案",
    "完美主义型父母",
    "购买",
)


def _fresh_app(tmp_path, monkeypatch, *, commerce_enabled=False):
    for name in list(sys.modules):
        if name in {"app", "config", "database", "models"} or name.startswith(("routes.", "services.")):
            sys.modules.pop(name, None)
    monkeypatch.setenv("APP_ENV", "development")
    monkeypatch.setenv("DB_PROVIDER", "sqlite")
    monkeypatch.setenv("DATABASE_DATA_WATERMARK", "local_fake_only")
    monkeypatch.setenv("DATABASE_PATH", str(tmp_path / "w3_03.sqlite3"))
    monkeypatch.setenv("CONTENT_DIR", str(PROJECT_ROOT / "content"))
    monkeypatch.setenv("COMMERCE_ENABLED", "1" if commerce_enabled else "0")
    monkeypatch.setenv("SECRET_KEY", "w3-03-test-secret-key-at-least-32-chars")
    monkeypatch.setenv("ADMIN_EXPORT_TOKEN", "w3-03-test-admin-export-token")
    app = importlib.import_module("app").app
    app.config["TESTING"] = True
    return app


def _register(client, username: str):
    resp = client.post(
        "/api/auth/register",
        json={"username": username, "password": "W303-StrongPassword!", "role": "parent"},
    )
    assert resp.status_code == 201, resp.get_json()
    data = resp.get_json()["data"]
    return data["user"]["id"], {"Authorization": f"Bearer {data['token']}"}


def _insert_diary(conn, database, user_id: str, scene: str, intensity: int, day_iso: str, hour: int = 20, emotion: str = "着急"):
    diary_id = database.new_id("diary")
    # Convert Beijing hour to UTC iso for created_at
    moment_bj = datetime.fromisoformat(f"{day_iso}T{hour:02d}:15:00+08:00")
    created_utc = moment_bj.astimezone(timezone.utc).isoformat()
    conn.execute(
        """
        INSERT INTO emotion_diaries (
            id, user_id, scene, event_description, parent_emotion,
            parent_emotion_intensity, event_time, raw_text, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            diary_id,
            user_id,
            scene,
            f"{scene}记录",
            emotion,
            intensity,
            moment_bj.isoformat(),
            f"{scene}原句",
            created_utc,
            created_utc,
        ),
    )
    return diary_id


def _insert_thermometer(conn, database, user_id: str, intensity: int, day_iso: str, label: str = "疲惫"):
    tid = database.new_id("thermo")
    moment_bj = datetime.fromisoformat(f"{day_iso}T21:30:00+08:00")
    created_utc = moment_bj.astimezone(timezone.utc).isoformat()
    conn.execute(
        """
        INSERT INTO emotion_thermometer (
            id, user_id, intensity_level, emotion_label, brief_text, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?)
        """,
        (tid, user_id, intensity, label, f"{label}简记", created_utc, created_utc),
    )
    return tid


def test_anonymous_funnel_events_zero_audit_log_writes_dedup_and_login_merge(tmp_path, monkeypatch):
    app = _fresh_app(tmp_path / "funnel", monkeypatch)
    database = importlib.import_module("database")
    migration = importlib.import_module("services.schema_migration_service")
    privacy = importlib.import_module("services.privacy_request_service")
    client = app.test_client()

    with database.get_connection() as conn:
        audit_before = conn.execute("SELECT COUNT(*) FROM audit_logs").fetchone()[0]

    # 1. Missing both auth and anon_id -> 401
    no_id = client.post("/api/product-events", json={"event_name": "landing_view", "channel": "xhs"})
    assert no_id.status_code == 401

    # 2. Malformed anon_id -> 400
    bad_anon = client.post(
        "/api/product-events",
        json={"event_name": "landing_view", "channel": "xhs", "anon_id": "short"},
    )
    assert bad_anon.status_code == 400

    # 3. Unauthenticated public visitor with anon_id + channel="xhs" reports full 6-step funnel -> 201, 0 audit_logs!
    anon_id = "anon_xhs_visitor_001"
    funnel_steps = [
        "landing_view",
        "triage_complete",
        "micro_practice_done",
        "sample_report_view",
        "order_created",
        "order_paid",
    ]
    for idx, step in enumerate(funnel_steps):
        resp = client.post(
            "/api/product-events",
            json={
                "event_name": step,
                "anon_id": anon_id,
                "channel": "xhs",
                "utm_source": "xhs_note_202612",
                "event_key": f"xhs:{anon_id}:{step}:{idx}",
                "target_type": "funnel_step",
                "target_id": step,
                "metadata": {"status": "completed"},
            },
        )
        assert resp.status_code == 201, resp.get_json()
        data = resp.get_json()["data"]
        assert data["accepted"] is True
        assert data["duplicate"] is False
        assert data["anon_id"] == anon_id
        assert data["user_id"] is None

    # 4. Duplicate event_key -> 200 duplicate=True, no extra DB row
    dup = client.post(
        "/api/product-events",
        json={
            "event_name": "landing_view",
            "anon_id": anon_id,
            "channel": "xhs",
            "event_key": f"xhs:{anon_id}:landing_view:0",
        },
    )
    assert dup.status_code == 200
    assert dup.get_json()["data"]["duplicate"] is True

    with database.get_connection() as conn:
        audit_after = conn.execute("SELECT COUNT(*) FROM audit_logs").fetchone()[0]
        assert audit_after == audit_before  # ZERO audit_logs / audit_chain_state writes!
        pe_count = conn.execute("SELECT COUNT(*) FROM product_events WHERE anon_id = ?", (anon_id,)).fetchone()[0]
        assert pe_count == 6
        unowned = conn.execute(
            "SELECT COUNT(*) FROM product_events WHERE anon_id = ? AND user_id IS NULL",
            (anon_id,),
        ).fetchone()[0]
        assert unowned == 6

    # 5. Login via wechat-h5-login carrying anon_id automatically merges all 6 events to user_id
    h5_login = client.post(
        "/api/auth/wechat-h5-login",
        json={"code": "w303-h5-merge-code", "anon_id": anon_id},
    )
    assert h5_login.status_code == 200, h5_login.get_json()
    h5_data = h5_login.get_json()["data"]
    user_id = h5_data["user"]["id"]
    user_headers = {"Authorization": f"Bearer {h5_data['token']}"}

    with database.get_connection() as conn:
        merged_rows = conn.execute(
            "SELECT COUNT(*) FROM product_events WHERE anon_id = ? AND user_id = ?",
            (anon_id, user_id),
        ).fetchone()[0]
        assert merged_rows == 6

    # 6. Explicit POST /api/product-events/merge-anon merges a second anonymous device/session
    anon_dy = "anon_dy_visitor_002"
    dy_resp = client.post(
        "/api/product-events",
        json={"event_name": "landing_view", "anon_id": anon_dy, "channel": "dy"},
    )
    assert dy_resp.status_code == 201
    merge_resp = client.post(
        "/api/product-events/merge-anon",
        headers=user_headers,
        json={"anon_id": anon_dy},
    )
    assert merge_resp.status_code == 200
    assert merge_resp.get_json()["data"]["merged_count"] == 1

    # 7. IP rate limiting on POST /api/product-events
    app.config["PRODUCT_EVENTS_RATE_LIMIT_PER_MINUTE"] = 2
    ip_env = {"REMOTE_ADDR": "203.0.113.55"}
    assert client.post(
        "/api/product-events",
        json={"event_name": "landing_view", "anon_id": "anon_rl_visitor_01", "channel": "oak"},
        environ_base=ip_env,
    ).status_code == 201
    assert client.post(
        "/api/product-events",
        json={"event_name": "triage_complete", "anon_id": "anon_rl_visitor_01", "channel": "school"},
        environ_base=ip_env,
    ).status_code == 201
    blocked = client.post(
        "/api/product-events",
        json={"event_name": "sample_report_view", "anon_id": "anon_rl_visitor_01", "channel": "h5"},
        environ_base=ip_env,
    )
    assert blocked.status_code == 429
    assert int(blocked.headers["Retry-After"]) > 0

    # 8. Migration 085 idempotency, indexes, and privacy deletion cleanup
    with database.get_connection() as conn:
        migration._apply_2026_12_01_085(conn)
        migration._apply_2026_12_01_085(conn)
        indexes = {row["name"] for row in conn.execute("PRAGMA index_list('product_events')").fetchall()}
        assert {
            "uq_product_events_key",
            "idx_product_events_anon",
            "idx_product_events_user",
            "idx_product_events_channel_name",
        } <= indexes
        assert "product_events" in privacy.SCOPE_TABLES["participant_records"]
        deleted = privacy._delete_table_rows(conn, "product_events", user_id, "deleted_u")
        conn.commit()
        assert deleted == 7
        assert conn.execute("SELECT COUNT(*) FROM product_events WHERE user_id = ?", (user_id,)).fetchone()[0] == 0


def test_deep_report_3_initial_7_deepened_4_module_pattern_map_no_diagnostic_words(tmp_path, monkeypatch):
    app = _fresh_app(tmp_path / "thresholds", monkeypatch, commerce_enabled=False)
    database = importlib.import_module("database")
    client = app.test_client()
    user_id, headers = _register(client, "w303-pattern-parent")
    today = datetime.now(BEIJING).date()

    # 2 records -> locked
    with database.get_connection() as conn:
        _insert_diary(conn, database, user_id, "作业拖延", 8, today.isoformat(), hour=20, emotion="着急")
        _insert_thermometer(conn, database, user_id, 7, (today - timedelta(days=1)).isoformat(), label="疲惫")
        conn.commit()

    p2 = client.get("/api/deep-report/preview", headers=headers).get_json()["data"]
    assert p2["eligible"] is False
    assert p2["record_count"] == 2
    assert p2["threshold"] == 3
    assert p2["initial_threshold"] == 3
    assert p2["deepened_threshold"] == 7
    assert p2["unlock_stage"] == "locked"

    # 3rd record -> initial_preview (eligible=True!)
    with database.get_connection() as conn:
        _insert_diary(conn, database, user_id, "完美标准自责", 9, (today - timedelta(days=2)).isoformat(), hour=21, emotion="内疚")
        conn.commit()

    p3 = client.get("/api/deep-report/preview", headers=headers).get_json()["data"]
    assert p3["eligible"] is True
    assert p3["record_count"] == 3
    assert p3["unlock_stage"] == "initial_preview"

    # Add 4 more records (total 7: diaries + thermometer + perfectionism_grid triage) + cooling checkins -> deepened
    with database.get_connection() as conn:
        d4 = _insert_diary(conn, database, user_id, "作业拖延", 8, (today - timedelta(days=3)).isoformat(), hour=20, emotion="着急")
        d5 = _insert_diary(conn, database, user_id, "睡前冲突", 7, (today - timedelta(days=4)).isoformat(), hour=22, emotion="懊悔")
        _insert_thermometer(conn, database, user_id, 6, (today - timedelta(days=5)).isoformat(), label="分工疲惫")
        now_ts = database.now_iso()
        conn.execute(
            "INSERT INTO records (id, user_id, module_type, source_id, data_json, created_at, updated_at, export_allowed) "
            "VALUES (?, ?, 'perfectionism_grid', 'grid_1', ?, ?, ?, 0)",
            (database.new_id("rec"), user_id, json.dumps({"scene": "家长群比较眼光", "intensity": 7}), now_ts, now_ts),
        )
        for idx, diary_ref in enumerate((d4, d5)):
            conn.execute(
                "INSERT INTO checkins (id, user_id, card_id, diary_id, completed, emotion_before, emotion_after, created_at) "
                "VALUES (?, ?, 'three_second_pause', ?, 1, 8, 5, ?)",
                (database.new_id("ck"), user_id, diary_ref, now_ts),
            )
        conn.commit()

    p7 = client.get("/api/deep-report/preview", headers=headers).get_json()["data"]
    assert p7["eligible"] is True
    assert p7["record_count"] == 7
    assert p7["unlock_stage"] == "deepened"

    resp = client.post("/api/deep-report", headers=headers, json={})
    assert resp.status_code == 200, resp.get_json()
    report = resp.get_json()["data"]

    assert report["eligibility"]["records"] == 7
    assert report["eligibility"]["unlock_stage"] == "deepened"
    assert report["eligibility"]["initial_threshold"] == 3
    assert report["eligibility"]["deepened_threshold"] == 7

    pm = report["pattern_map"]
    assert pm["unlock_stage"] == "deepened"
    assert 1 <= len(pm["top_drain_windows"]) <= 2
    assert [f["code"] for f in pm["five_factor_profile"]] == ["LF-A", "LF-B", "LF-C", "LF-D", "LF-E"]
    assert all(f["non_diagnostic"] is True for f in pm["five_factor_profile"])
    assert any(f["load_index"] > 0 for f in pm["five_factor_profile"])
    assert pm["mapping_transparency"]["has_combined_total_score"] is False
    assert pm["mapping_transparency"]["non_diagnostic"] is True
    assert len(pm["protective_strengths"]["top_cooling_cards"]) >= 1
    assert len(pm["protective_strengths"]["already_doing_well"]) >= 1
    assert pm["two_week_micro_route"]["week_1"]["micro_action"]
    assert pm["two_week_micro_route"]["week_2"]["micro_action"]

    serialized = json.dumps(report, ensure_ascii=False)
    for bad_word in FORBIDDEN_DIAGNOSTIC_WORDS:
        assert bad_word not in serialized, f"Forbidden clinical/sales word found: {bad_word}"


def test_deep_report_single_connection_budget_and_over_550_diaries_no_truncation(tmp_path, monkeypatch):
    app = _fresh_app(tmp_path / "perf_550", monkeypatch, commerce_enabled=False)
    database = importlib.import_module("database")
    deep_service = importlib.import_module("services.deep_report_service")
    auth_utils = importlib.import_module("routes.auth_utils")
    client = app.test_client()
    user_id, headers = _register(client, "w303-550-diaries")
    today = datetime.now(BEIJING).date()

    # Insert 560 diaries inside the 30-day window + 10 old diaries from 90 days ago
    with database.get_connection() as conn:
        for i in range(560):
            day = (today - timedelta(days=i % 28)).isoformat()
            _insert_diary(conn, database, user_id, "作业拖延", 6, day, hour=19)
        old_day = (today - timedelta(days=90)).isoformat()
        for i in range(10):
            _insert_diary(conn, database, user_id, "作业拖延", 5, old_day, hour=19)
        conn.commit()

    real_get_connection = database.get_connection
    call_count = {"n": 0}

    def counting_get_connection(*args, **kwargs):
        call_count["n"] += 1
        return real_get_connection(*args, **kwargs)

    monkeypatch.setattr(database, "get_connection", counting_get_connection)
    monkeypatch.setattr(deep_service, "get_connection", counting_get_connection)
    monkeypatch.setattr(auth_utils, "get_connection", counting_get_connection)

    # POST /api/deep-report MUST open <= 2 connections (1 auth + 1 single-conn deep report) and NOT truncate at 500!
    resp = client.post("/api/deep-report", headers=headers, json={})
    assert resp.status_code == 200, resp.get_json()
    assert call_count["n"] <= 2, f"Expected <= 2 DB connections for POST /api/deep-report, got {call_count['n']}"
    report = resp.get_json()["data"]
    assert report["eligibility"]["records"] == 560

    # Preview cache: repeat preview call reuses cached preview and invalidates when a new record arrives
    deep_service.clear_preview_cache()
    p1 = client.get("/api/deep-report/preview", headers=headers).get_json()["data"]
    assert p1["record_count"] == 560
    p2 = client.get("/api/deep-report/preview", headers=headers).get_json()["data"]
    assert p2 == p1
    with real_get_connection() as conn:
        _insert_diary(conn, database, user_id, "睡前冲突", 7, today.isoformat(), hour=21)
        conn.commit()
    p3 = client.get("/api/deep-report/preview", headers=headers).get_json()["data"]
    assert p3["record_count"] == 561


def test_deep_report_purchased_snapshot_permanently_readable_after_entitlement_expires(tmp_path, monkeypatch):
    app = _fresh_app(tmp_path / "perm_read", monkeypatch, commerce_enabled=True)
    database = importlib.import_module("database")
    commerce_service = importlib.import_module("services.commerce_service")
    client = app.test_client()
    today = datetime.now(BEIJING).date()

    # User A: purchases order -> generates snapshot -> entitlement later expires -> STILL returns 200!
    user_a, headers_a = _register(client, "w303-paid-user")
    with database.get_connection() as conn:
        for i in range(3):
            _insert_diary(conn, database, user_a, "作业拖延", 7, (today - timedelta(days=i)).isoformat())
        now_ts = database.now_iso()
        future_end = (datetime.now(timezone.utc) + timedelta(days=7)).isoformat()
        conn.execute(
            "INSERT INTO orders (id, user_id, sku_id, amount_fen, currency, provider, payment_channel, status, out_trade_no, created_at, updated_at) "
            "VALUES ('ord_perm_1', ?, 'deep_report_single', 990, 'CNY', 'mock', 'mock', 'delivered', 'SH-PERM-1', ?, ?)",
            (user_a, now_ts, now_ts),
        )
        conn.execute(
            "INSERT INTO entitlements (id, user_id, entitlement_type, source_order_id, starts_at, ends_at, status, created_at, updated_at) "
            "VALUES ('ent_perm_1', ?, 'deep_report', 'ord_perm_1', ?, ?, 'active', ?, ?)",
            (user_a, now_ts, future_end, now_ts, now_ts),
        )
        conn.commit()

    gen = client.post("/api/deep-report", headers=headers_a, json={})
    assert gen.status_code == 200, gen.get_json()
    gen_data = gen.get_json()["data"]
    assert gen_data["unlocked_by_order_id"] == "ord_perm_1"
    assert gen_data["permanently_readable"] is True

    # Expire User A's entitlement (ends_at in the past, status remains 'active' / not refunded)
    past_end = (datetime.now(timezone.utc) - timedelta(days=30)).isoformat()
    with database.get_connection() as conn:
        conn.execute("UPDATE entitlements SET ends_at = ? WHERE id = 'ent_perm_1'", (past_end,))
        conn.commit()
    assert commerce_service.has_entitlement(user_a, "deep_report") is False

    # Expired entitlement STILL reads purchased historical snapshot with HTTP 200!
    latest_after_expiry = client.get("/api/deep-report/latest", headers=headers_a)
    assert latest_after_expiry.status_code == 200, latest_after_expiry.get_json()
    assert latest_after_expiry.get_json()["data"]["unlocked_by_order_id"] == "ord_perm_1"

    # If the order is actually refunded / revoked -> returns 403
    with database.get_connection() as conn:
        conn.execute("UPDATE entitlements SET status = 'revoked' WHERE id = 'ent_perm_1'")
        conn.execute("UPDATE orders SET status = 'refunded' WHERE id = 'ord_perm_1'")
        conn.commit()
    assert client.get("/api/deep-report/latest", headers=headers_a).status_code == 403

    # User B: never bought -> POST returns 403; unpurchased snapshot on /latest returns 403
    user_b, headers_b = _register(client, "w303-unpaid-user")
    with database.get_connection() as conn:
        for i in range(3):
            _insert_diary(conn, database, user_b, "作业拖延", 6, (today - timedelta(days=i)).isoformat())
        conn.commit()

    assert client.post("/api/deep-report", headers=headers_b, json={}).status_code == 403
    with database.get_connection() as conn:
        ts = database.now_iso()
        conn.execute(
            "INSERT INTO records (id, user_id, module_type, source_id, data_json, created_at, updated_at, export_allowed) "
            "VALUES (?, ?, 'deep_report', ?, ?, ?, ?, 0)",
            (f"deep_report:{user_b}:{today.isoformat()}", user_b, today.isoformat(), json.dumps({"sections": {}, "safety": {}}), ts, ts),
        )
        conn.commit()
    latest_b = client.get("/api/deep-report/latest", headers=headers_b)
    assert latest_b.status_code == 403
    assert latest_b.get_json()["error"]["code"] == "entitlement_required"
