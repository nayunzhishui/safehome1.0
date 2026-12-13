# Author: Antigravity | Date: 2026-12-12 | Tool created by Antigravity
"""Stage 16 practice cadence, card history and diary search contracts."""

import importlib
import json
import sys
from pathlib import Path

import pytest


ROOT = Path(__file__).resolve().parents[2]


@pytest.fixture
def client(tmp_path, monkeypatch):
    monkeypatch.syspath_prepend(str(ROOT / "backend"))
    for name in list(sys.modules):
        if name in {"app", "config", "database", "models"} or name.startswith(("routes.", "services.")):
            sys.modules.pop(name, None)
    monkeypatch.setenv("DATABASE_PATH", str(tmp_path / "p16.sqlite3"))
    monkeypatch.setenv("DB_PROVIDER", "sqlite")
    monkeypatch.setenv("APP_ENV", "development")
    monkeypatch.setenv("CONTENT_DIR", str(ROOT / "content"))
    app = importlib.import_module("app").create_app({
        "TESTING": True, "DEPLOYMENT_CHANNEL": "internal_admin",
        "RESEARCH_PARTICIPANT_SCOPE": "assigned", "COMMERCE_ENABLED": False,
    })
    from database import get_connection, now_iso
    from routes.auth_utils import generate_auth_token

    roles = {"owner": "parent", "other": "parent", "admin": "admin", "reader": "researcher"}
    with app.app_context():
        with get_connection() as conn:
            for uid, role in roles.items():
                conn.execute(
                    "INSERT INTO users (id, role, nickname, status, created_at, updated_at) VALUES (?, ?, ?, 'active', ?, ?)",
                    (uid, role, uid, now_iso(), now_iso()),
                )
        client = app.test_client()
        client.auth = {
            uid: {"Authorization": f"Bearer {generate_auth_token({'id': uid, 'role': role})}"}
            for uid, role in roles.items()
        }
    return client


def _get(client, path, actor="owner", **params):
    response = client.get(path, headers=client.auth[actor], query_string=params)
    assert response.status_code == 200, response.get_json()
    return response.get_json()["data"]


def test_assignment_on_demand_round_trip_and_validation(client):
    path = "/api/training-plan/assignment"
    payload = {"phase": "practice", "cadence": "as_needed", "start_date": "2026-01-01"}
    for focus in ("body", "thought", "flexibility", "repair", ""):
        saved = client.post(path, headers=client.auth["owner"], json={**payload, "focus_capability": focus})
        assert saved.status_code == 200, saved.get_json()
        plan = _get(client, "/api/training-plan")
        assert plan["today_plan_items"] == []
        for item in (saved.get_json()["data"], plan["assignment"]):
            assert item["cadence"] == "as_needed" and item["cadence_label"] == "按需随时"
            assert item["focus_capability"] == focus
            assert item["is_due_today"] is False and item["next_practice_date"] is None
            assert item["due_reason"] == "按需随时练习，需要时打开即可，不设打卡期限。"

    invalid = client.post(path, headers=client.auth["owner"], json={**payload, "focus_capability": "unknown"})
    assert invalid.status_code == 400
    assert invalid.get_json()["error"]["code"] == "invalid_focus_capability"
    legacy = client.post(path, headers=client.auth["owner"], json={**payload, "cadence": "weekly"})
    assert legacy.status_code == 200
    assert legacy.get_json()["data"]["focus_capability"] == ""
    assert _get(client, "/api/training-plan")["assignment"]["cadence"] == "weekly"


def test_effective_cards_are_private_and_independent_of_paging(client, monkeypatch):
    from database import get_connection

    route = importlib.import_module("routes.checkins")
    monkeypatch.setattr(route, "load_content_json", lambda _: {"cards": [
        {"id": "a", "user_facing_title": "  暂停 ", "title": "内部名称"}, {"id": "b", "title": "呼吸"},
    ]})
    records = [
        ("owner", "a", 1, 7, 0), ("owner", "a", 1, 6, 4), ("owner", "a", 1, 4, 5),
        ("owner", "a", 1, 3, None), ("owner", "a", 0, 10, 0),
        ("owner", "b", 1, 4, 3), ("owner", "b", 1, 2, 6),
        ("owner", "flat", 1, 5, 5), ("owner", "missing", 1, None, None),
        ("owner", "skip", 0, 9, 0), ("other", "a", 1, 10, 0), ("other", "private", 1, 9, 0),
    ]
    with client.application.app_context(), get_connection() as conn:
        for i, record in enumerate(records):
            conn.execute(
                "INSERT INTO checkins (id, user_id, card_id, completed, emotion_before, emotion_after, created_at) "
                "VALUES (?, ?, ?, ?, ?, ?, ?)", (str(i), *record, f"2026-12-{i+1:02d}"),
            )

    calls = []
    def connect():
        calls.append(1)
        return get_connection()

    monkeypatch.setattr(route, "get_connection", connect)
    data = _get(client, "/api/checkins", completed="false", page_size=1)
    assert len(calls) == 1
    assert data["total"] == 2 and data["counts"]["total"] == 10 and data["has_more"]
    cards = data["effective_cards"]
    assert [card["card_id"] for card in cards] == ["a", "b", "flat", "missing"]
    assert cards[0] == {
        "card_id": "a", "card_title": "暂停", "completed_count": 4, "measured_count": 3,
        "avg_cooling_delta": 2.67, "improved_count": 2, "last_completed_at": "2026-12-04",
    }
    assert cards[1]["card_title"] == "呼吸" and cards[1]["avg_cooling_delta"] == -1.5
    assert cards[-1]["card_title"] == "missing" and cards[-1]["measured_count"] == 0
    assert cards[-1]["avg_cooling_delta"] is None and cards[-1]["improved_count"] == 0
    assert "effective_cards" not in _get(client, "/api/checkins", "admin", scope="all")


def test_own_diary_keyword_truncation_uses_scoped_candidates_not_hits_or_page_size(client, monkeypatch):
    route = importlib.import_module("routes.diaries")
    monkeypatch.setattr(route, "DIARY_KEYWORD_SCAN_LIMIT", 2)
    path = "/api/diaries"
    for actor, emotion in [("owner", "担心"), ("owner", "担心"), ("owner", "着急"), ("other", "担心")]:
        response = client.post(path, headers=client.auth[actor], json={
            "scene": "作业", "parent_emotion": emotion, "event_description": "一起读书",
            "automatic_thought": "线索ABC",
        })
        assert response.status_code == 201, response.get_json()

    partial = _get(client, path, q="线索abc", limit=1, offset=1)
    assert partial["keyword_truncated"] is True and partial["keyword_scan_limit"] == 2
    assert partial["total"] == 2 and len(partial["items"]) == 1
    assert partial["items"][0]["user_id"] == "owner"
    no_hits = _get(client, path, q="不存在的词")
    assert no_hits["total"] == 0 and no_hits["keyword_truncated"] is True

    exact = _get(client, path, q="线索abc", emotion="担心", limit=1)
    assert exact["keyword_truncated"] is False and exact["keyword_scan_limit"] == 2
    assert exact["total"] == 2 and len(exact["items"]) == 1
    below = _get(client, path, q="线索abc", emotion="着急")
    assert below["keyword_truncated"] is False and below["total"] == 1
    unfiltered = _get(client, path, limit=1)
    assert set(unfiltered) == {"items", "total", "limit", "offset"}
    assert unfiltered["total"] == 3
    for empty_query in ("", "  "):
        explicit = _get(client, path, q=empty_query, limit=1)
        assert explicit["keyword_truncated"] is False and explicit["keyword_scan_limit"] == 2
        assert {key: explicit[key] for key in unfiltered} == unfiltered


def test_diary_search_scopes_encrypted_fields_and_pages_after_matching(client):
    from database import get_connection

    path = "/api/diaries"
    for actor, day, emotion, field in [
        ("owner", "2026-11-29", "担心", "behavior"),
        ("owner", "2026-11-30", "担心", "automatic_thought"),
        ("owner", "2026-12-01", "担心", "raw_text"),
        ("owner", "2026-12-01", "着急", "body_sensation"),
        ("other", "2026-12-01", "担心", "event_description"),
    ]:
        payload = {
            "scene": "作业", "parent_emotion": emotion, "event_time": day + "T19:00:00",
            "event_description": "一起读书", field: "线索ABC",
        }
        saved = client.post(path, headers=client.auth[actor], json=payload)
        assert saved.status_code == 201, saved.get_json()

    with client.application.app_context(), get_connection() as conn:
        raw = conn.execute("SELECT raw_text FROM emotion_diaries WHERE raw_text IS NOT NULL").fetchone()
        assert raw["raw_text"].startswith("v1:") and "线索" not in raw["raw_text"]
        conn.execute(
            "INSERT INTO relationship_pilot_enrollments "
            "(id, user_id, assessment_result_id, worksheet_id, consent_scope, status, created_at, updated_at) "
            "VALUES ('en', 'owner', 'ar', 'student_profile_v1', 'relationship_pilot_stage2_v1', 'enrolled', '2026', '2026')"
        )
        conn.execute(
            "INSERT INTO research_scope_assignments "
            "(id, enrollment_id, actor_id, assignment_role, status, assigned_by, created_at, updated_at) "
            "VALUES ('as1', 'en', 'reader', 'researcher', 'active', 'admin', '2026', '2026')"
        )

    filters = {"emotion": " 担心 ", "date_from": "2026-11-30", "date_to": "2026-12-01"}
    data = _get(client, path, **filters)
    assert {row["event_time"][:10] for row in data["items"]} == {"2026-11-30", "2026-12-01"}
    assert _get(client, path, q="线索abc")["total"] == 4
    assert _get(client, path, q="一起读书")["total"] == 4
    filters["q"] = " 线索abc "
    page = _get(client, path, **filters, limit=1, offset=1)
    assert page["total"] == 2 and len(page["items"]) == 1
    assert page["items"][0]["id"] == data["items"][1]["id"]
    assert "request_hash" not in page["items"][0]
    staff = _get(client, path, "reader", scope="all", **filters)
    assert staff["total"] == 2 and staff["counts"]["total"] == 4
    assert {row["user_id"] for row in staff["items"]} == {"owner"}
    assert _get(client, path, "reader", scope="all", user_id="other", **filters)["total"] == 0
    assert _get(client, path, "admin", scope="all", **filters)["total"] == 3
    with client.application.app_context(), get_connection() as conn:
        logs = conn.execute("SELECT metadata_json FROM audit_logs WHERE action = 'list_diaries_admin'").fetchall()
        assert logs and all("线索" not in row["metadata_json"] for row in logs)


@pytest.mark.parametrize("params", [
    {"date_from": "2026-02-29"}, {"date_to": "20261201"}, {"date_from": "2026-1-02"},
    {"date_from": "2026-12-01", "date_to": "2026-11-30"},
])
def test_diary_invalid_range(client, params):
    response = client.get("/api/diaries", headers=client.auth["owner"], query_string=params)
    assert response.status_code == 400
    assert response.get_json()["error"]["code"] == "validation_error"


def test_thermometer_notice():
    anchors = json.loads((ROOT / "content" / "thermometer_anchors.json").read_text(encoding="utf-8"))
    assert anchors["updated_at"] == "2026-12-12"
    assert "0–10 分均可用于日常情绪温度记录、记一件事与练习前后打卡" in anchors["notice"]
    assert "0 分表示“平静”，不作好坏评判。" in anchors["notice"]
    assert anchors["bands"][0] == {"min": 0, "max": 0, "label": "平静"}
