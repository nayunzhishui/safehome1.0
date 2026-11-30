import importlib
import importlib.util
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
    os.environ["DATABASE_PATH"] = str(tmp_path / "safehome-channel.sqlite3")
    os.environ["CONTENT_DIR"] = str(PROJECT_ROOT / "content")
    return importlib.import_module("app").app


def _student_headers(client, username):
    response = client.post(
        "/api/auth/register",
        json={"username": username, "password": "password123", "role": "student"},
    )
    token = response.get_json()["data"]["token"]
    return {"Authorization": f"Bearer {token}"}


def _load_summary_module():
    path = BACKEND_ROOT / "scripts" / "channel_summary.py"
    spec = importlib.util.spec_from_file_location("channel_summary_for_test", path)
    module = importlib.util.module_from_spec(spec)
    assert spec.loader is not None
    spec.loader.exec_module(module)
    return module


def test_app_entry_accepts_allowlisted_channel(tmp_path):
    app = _fresh_app(tmp_path)
    client = app.test_client()
    headers = _student_headers(client, "channel-student")

    response = client.post(
        "/api/product-events",
        headers=headers,
        json={
            "event_name": "app_entry",
            "metadata": {"channel": "gzh"},
            "client_event_id": "app_entry:gzh:2026-11-01",
        },
    )

    assert response.status_code == 201
    database = importlib.import_module("database")
    with database.get_connection() as conn:
        row = conn.execute(
            "SELECT channel, payload_json FROM product_events WHERE event_name = ?",
            ("app_entry",),
        ).fetchone()
    assert row is not None
    assert row["channel"] == "gzh"
    assert json.loads(row["payload_json"]) == {"channel": "gzh"}


def test_app_entry_rejects_unknown_channel(tmp_path):
    app = _fresh_app(tmp_path)
    client = app.test_client()
    headers = _student_headers(client, "channel-bad")

    response = client.post(
        "/api/product-events",
        headers=headers,
        json={"event_name": "app_entry", "metadata": {"channel": "wechat"}},
    )

    assert response.status_code == 400


def test_channel_summary_counts_users_and_seven_day_retention():
    module = _load_summary_module()

    assert module.since_cutoff_utc("2026-11-01").isoformat() == "2026-10-31T16:00:00+00:00"

    entries = [
        {"actor_id": "u1", "metadata_json": '{"channel":"gzh"}', "created_at": "2026-11-01T02:00:00+00:00"},
        {"actor_id": "u2", "metadata_json": '{"channel":"gzh"}', "created_at": "2026-11-01T03:00:00+00:00"},
        {"actor_id": "u3", "metadata_json": '{"channel":"sph"}', "created_at": "2026-11-02T00:00:00+00:00"},
        {"actor_id": "u4", "metadata_json": '{"channel":"sph"}', "created_at": "2026-11-02T01:00:00+00:00"},
        # 同一个人后来换了渠道进：渠道仍算第一次的 gzh
        {"actor_id": "u1", "metadata_json": '{"channel":"sph"}', "created_at": "2026-11-04T00:00:00+00:00"},
        # 未知渠道单独计数，不混进五类
        {"actor_id": "u5", "metadata_json": '{"channel":"wechat"}', "created_at": "2026-11-03T00:00:00+00:00"},
    ]
    activity = [
        {"user_id": "u1", "created_at": "2026-11-01T02:00:00+00:00"},  # 进入当天，不算回访
        {"user_id": "u1", "created_at": "2026-11-03T02:00:00+00:00"},  # 第 2 天，算留存
        {"user_id": "u2", "created_at": "2026-11-10T03:00:00+00:00"},  # 第 9 天，不算
        {"user_id": "u3", "created_at": "2026-11-09T00:00:00+00:00"},  # 恰好第 7 天，算
        {"user_id": "u5", "created_at": "2026-11-12T00:00:00+00:00"},  # 超出 7 天
    ]

    summary = module.build_summary(entries, activity, "2026-11-01")

    assert summary["channels"]["gzh"] == {"users": 2, "retained_7d": 1}
    assert summary["channels"]["sph"] == {"users": 2, "retained_7d": 1}
    assert summary["channels"]["group"] == {"users": 0, "retained_7d": 0}
    assert summary["unknown_channel"] == {"users": 1, "retained_7d": 0}
    assert summary["total"] == {"users": 5, "retained_7d": 2}
    assert "u1" not in json.dumps(summary)

    excluded = module.build_summary(entries, activity, "2026-11-01", {"u2"})
    assert excluded["channels"]["gzh"] == {"users": 1, "retained_7d": 1}
    assert excluded["total"] == {"users": 4, "retained_7d": 2}


def test_channel_summary_same_day_next_day_and_old_user_reentry(tmp_path):
    app = _fresh_app(tmp_path)
    assert app is not None
    module = _load_summary_module()
    database = importlib.import_module("database")

    # 北京时间 2026-11-01 00:00:00 对应 UTC 2026-10-31T16:00:00+00:00
    with database.get_connection() as conn:
        # 1) cutoff 前老用户重发 app_entry：全局最早进入在 cutoff 前，不应计入
        conn.execute(
            "INSERT INTO audit_logs (id, actor_id, action, target_type, metadata_json, created_at) "
            "VALUES (?, ?, 'product_event_app_entry', 'product_event', ?, ?)",
            ("a-old-1", "u_old", '{"channel":"gzh"}', "2026-10-25T02:00:00+00:00"),
        )
        conn.execute(
            "INSERT INTO audit_logs (id, actor_id, action, target_type, metadata_json, created_at) "
            "VALUES (?, ?, 'product_event_app_entry', 'product_event', ?, ?)",
            ("a-old-2", "u_old", '{"channel":"sph"}', "2026-11-02T02:00:00+00:00"),
        )
        # 2) 新用户 u_same_day：当天内（北京时间 11-01 10:00 进、22:00 再次操作）不算留存
        conn.execute(
            "INSERT INTO audit_logs (id, actor_id, action, target_type, metadata_json, created_at) "
            "VALUES (?, ?, 'product_event_app_entry', 'product_event', ?, ?)",
            ("a-same-1", "u_same_day", '{"channel":"gzh"}', "2026-11-01T02:00:00+00:00"),
        )
        conn.execute(
            "INSERT INTO audit_logs (id, actor_id, action, target_type, metadata_json, created_at) "
            "VALUES (?, ?, 'product_event_card_done', 'product_event', '{}', ?)",
            ("a-same-2", "u_same_day", "2026-11-01T14:00:00+00:00"),
        )
        # 3) 新用户 u_next_day：北京时间 11-01 23:00 (15:00 UTC) 进，次日 11-02 00:30 (16:30 UTC) 操作算留存
        conn.execute(
            "INSERT INTO audit_logs (id, actor_id, action, target_type, metadata_json, created_at) "
            "VALUES (?, ?, 'product_event_app_entry', 'product_event', ?, ?)",
            ("a-next-1", "u_next_day", '{"channel":"gzh"}', "2026-11-01T15:00:00+00:00"),
        )
        conn.execute(
            "INSERT INTO audit_logs (id, actor_id, action, target_type, metadata_json, created_at) "
            "VALUES (?, ?, 'product_event_card_done', 'product_event', '{}', ?)",
            ("a-next-2", "u_next_day", "2026-11-01T16:30:00+00:00"),
        )
        conn.commit()

        cutoff = module.since_cutoff_utc("2026-11-01")
        loaded_entries = module.load_app_entries(conn, cutoff)
        loaded_activity = module.load_activity(conn, cutoff)

    assert {row["actor_id"] for row in loaded_entries} == {"u_same_day", "u_next_day"}
    summary = module.build_summary(loaded_entries, loaded_activity, "2026-11-01")
    assert summary["channels"]["gzh"] == {"users": 2, "retained_7d": 1}
    assert summary["channels"]["sph"] == {"users": 0, "retained_7d": 0}
    assert summary["total"] == {"users": 2, "retained_7d": 1}

    # 直接传入包含老用户全量 entry 时 build_summary 也不应计入老用户
    direct = module.build_summary(
        [
            {"actor_id": "u_old", "metadata_json": '{"channel":"gzh"}', "created_at": "2026-10-25T02:00:00+00:00"},
            {"actor_id": "u_old", "metadata_json": '{"channel":"sph"}', "created_at": "2026-11-02T02:00:00+00:00"},
        ],
        [{"user_id": "u_old", "created_at": "2026-11-03T02:00:00+00:00"}],
        "2026-11-01",
    )
    assert direct["total"] == {"users": 0, "retained_7d": 0}


def test_commercial_events_and_metrics_summary(tmp_path):
    app = _fresh_app(tmp_path)
    client = app.test_client()
    headers = _student_headers(client, "metrics-student")

    assert client.post(
        "/api/product-events",
        headers=headers,
        json={"event_name": "weekly_report_viewed", "metadata": {"stage": "growth", "status": "shown"}},
    ).status_code == 201
    assert client.post(
        "/api/product-events",
        headers=headers,
        json={"event_name": "paywall_shown", "metadata": {"paywall_source": "four_week_plan", "status": "shown"}},
    ).status_code == 201
    assert client.post(
        "/api/product-events",
        headers=headers,
        json={"event_name": "paywall_shown", "metadata": {"paywall_source": "invalid_source"}},
    ).status_code == 400

    path = BACKEND_ROOT / "scripts" / "commercial_metrics_summary.py"
    spec = importlib.util.spec_from_file_location("commercial_metrics_summary_for_test", path)
    metrics_mod = importlib.util.module_from_spec(spec)
    assert spec.loader is not None
    spec.loader.exec_module(metrics_mod)

    summary = metrics_mod.build_metrics_summary(
        entries=[
            {"actor_id": "u1", "created_at": "2026-11-01T02:00:00+00:00"},
            {"actor_id": "u2", "created_at": "2026-11-01T03:00:00+00:00"},
            {"actor_id": "u_excluded", "created_at": "2026-11-01T04:00:00+00:00"},
        ],
        activity=[
            {"user_id": "u1", "created_at": "2026-11-08T13:00:00+00:00"},
            {"user_id": "u3", "created_at": "2026-11-02T02:00:00+00:00", "is_record": False},
        ],
        product_events=[
            {"actor_id": "u1", "action": "product_event_quick_card_started", "metadata_json": "{}", "created_at": "2026-11-01T02:10:00+00:00"},
            {"actor_id": "u1", "action": "product_event_quick_card_completed", "metadata_json": "{}", "created_at": "2026-11-01T02:15:00+00:00"},
            {"actor_id": "u2", "action": "product_event_quick_card_started", "metadata_json": "{}", "created_at": "2026-11-01T03:10:00+00:00"},
            {"actor_id": "u1", "action": "product_event_weekly_report_viewed", "metadata_json": "{}", "created_at": "2026-11-02T02:00:00+00:00"},
            {"actor_id": "u3", "action": "product_event_weekly_report_viewed", "metadata_json": "{}", "created_at": "2026-11-02T02:00:00+00:00"},
            {"actor_id": "u1", "action": "product_event_paywall_shown", "metadata_json": '{"paywall_source":"deep_report"}', "created_at": "2026-11-02T03:00:00+00:00"},
            {"actor_id": "u2", "action": "product_event_paywall_shown", "metadata_json": '{"paywall_source":"four_week_plan"}', "created_at": "2026-11-02T04:00:00+00:00"},
        ],
        practice_rows=[
            {"user_id": "u1", "completed": 1, "emotion_before": 8, "emotion_after": 4, "created_at": "2026-11-01T05:00:00+00:00"},
            {"user_id": "u2", "completed": 1, "emotion_before": 6, "emotion_after": 4, "created_at": "2026-11-01T06:00:00+00:00"},
            {"user_id": "u2", "completed": 0, "emotion_before": 9, "emotion_after": 1, "created_at": "2026-11-01T07:00:00+00:00"},
        ],
        orders=[
            {"user_id": "u1", "status": "delivered", "amount_fen": 990, "created_at": "2026-11-02T03:05:00+00:00", "paid_at": "2026-11-02T03:06:00+00:00"},
            {"user_id": "u2", "status": "delivered", "amount_fen": 990, "created_at": "2026-11-02T03:05:00+00:00", "paid_at": "2026-11-02T03:06:00+00:00"},
            {"user_id": "u3", "status": "delivered", "amount_fen": 990, "created_at": "2026-11-02T03:05:00+00:00", "paid_at": "2026-11-02T03:06:00+00:00"},
            {"user_id": "u_excluded", "status": "delivered", "amount_fen": 9900, "created_at": "2026-11-02T03:05:00+00:00"},
        ],
        since="2026-11-01",
        excluded={"u_excluded"},
    )
    assert summary["retention_7d"] == {"cohort_users": 2, "retained_users": 1, "rate": 0.5}
    assert summary["quick_card_completion"]["event_completion_rate"] == 0.5
    assert summary["practice_before_after_change"]["paired_count"] == 2
    assert summary["practice_before_after_change"]["mean_drop"] == 3.0
    assert summary["practice_before_after_change"]["median_drop"] == 3.0
    assert summary["weekly_report_view"]["rate"] == 0.5
    assert summary["payment_conversion"]["paid_users"] == 3
    assert summary["payment_conversion"]["paywall_to_paid_rate"] == 0.5
    assert summary["payment_conversion"]["paid_amount_fen"] == 2970
    assert "u1" not in json.dumps(summary)
    assert "u_excluded" not in json.dumps(summary)
