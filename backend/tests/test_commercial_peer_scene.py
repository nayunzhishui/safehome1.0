import importlib
import os
import sys
from datetime import datetime, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo


PROJECT_ROOT = Path(__file__).resolve().parents[2]
BACKEND_ROOT = PROJECT_ROOT / "backend"
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

BEIJING = ZoneInfo("Asia/Shanghai")


def _fresh_app(tmp_path):
    for name in list(sys.modules):
        if name in {"app", "config", "database", "models"} or name.startswith("routes.") or name.startswith("services."):
            sys.modules.pop(name, None)
    os.environ["APP_ENV"] = "development"
    os.environ["DATABASE_PATH"] = str(tmp_path / "safehome-peer-scene.sqlite3")
    os.environ["CONTENT_DIR"] = str(PROJECT_ROOT / "content")
    return importlib.import_module("app").app


def _register(client, username):
    response = client.post(
        "/api/auth/register",
        json={"username": username, "password": "password123", "role": "parent"},
    )
    data = response.get_json()["data"]
    return data["user"]["id"], {"Authorization": f"Bearer {data['token']}"}


def _insert_diary(database, user_id, scene, created_at):
    with database.get_connection() as conn:
        database.ensure_user(conn, user_id)
        conn.execute("UPDATE users SET role = 'parent', status = 'active' WHERE id = ?", (user_id,))
        conn.execute(
            """
            INSERT INTO emotion_diaries (
                id, user_id, scene, event_description, parent_emotion,
                parent_emotion_intensity, created_at, updated_at
            ) VALUES (?, ?, ?, '合成记录', '着急', 5, ?, ?)
            """,
            (database.new_id("diary"), user_id, scene, created_at, created_at),
        )
        conn.commit()


def test_peer_scene_counts_aggregates_seven_clusters_without_login(tmp_path):
    app = _fresh_app(tmp_path)
    client = app.test_client()
    _, headers = _register(client, "peer-scene")
    database = importlib.import_module("database")

    today = datetime.now(BEIJING).date()
    monday = today - timedelta(days=today.weekday())
    created_at = f"{monday.isoformat()}T04:00:00+00:00"
    for index in range(10):
        _insert_diary(database, f"peer-a-{index}", "作业拖延", created_at)
        _insert_diary(database, f"peer-a-{index}", "合成自填场景", created_at)
        _insert_diary(database, f"peer-student-{index}", "出门准备", created_at)
    for index in range(9):
        _insert_diary(database, f"peer-b-{index}", "睡前冲突", created_at)
    _insert_diary(database, "peer-c-0", "手机使用", f"{monday.isoformat()}T04:00:00+00:00")
    with database.get_connection() as conn:
        conn.execute("UPDATE users SET role = 'student' WHERE id LIKE 'peer-student-%'")
        conn.commit()

    assert client.get("/api/insights/peer-scene-counts").status_code == 200

    response = client.get("/api/insights/peer-scene-counts", headers=headers)

    assert response.status_code == 200
    data = response.get_json()["data"]
    assert data["week_start"] == monday.isoformat()
    assert data["min_n"] == 10
    assert data["items"] == [
        {"scene": "作业考分催不动", "cluster_id": "CL-01", "n": 10},
        {"scene": "睡前手机拉扯烦", "cluster_id": "CL-03", "n": 10},
    ]
    assert len(data["clusters"]) == 7

    invalid = client.get("/api/insights/peer-scene-counts?week=2026-11-08", headers=headers)
    assert invalid.status_code == 400

    last_week = (monday - timedelta(weeks=1)).isoformat()
    empty = client.get("/api/insights/peer-scene-counts?week=" + last_week, headers=headers)
    assert empty.status_code == 200
    assert empty.get_json()["data"]["items"] == []
