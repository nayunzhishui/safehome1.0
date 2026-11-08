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

    assert response.status_code == 202
    database = importlib.import_module("database")
    with database.get_connection() as conn:
        row = conn.execute(
            "SELECT metadata_json FROM audit_logs WHERE action = ?",
            ("product_event_app_entry",),
        ).fetchone()
    assert json.loads(row["metadata_json"]) == {"channel": "gzh"}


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
