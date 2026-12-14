"""S17-09. Real Flask requests against a fresh, synthetic SQLite database."""

from datetime import datetime, timedelta, timezone
import importlib
import json
from pathlib import Path
import sys

import pytest


ROOT = Path(__file__).resolve().parents[2]
URL = "/api/home/next-light-step"
CANARY = "自定义私密备注示例13800000000"


@pytest.fixture
def home(tmp_path, monkeypatch):
    monkeypatch.syspath_prepend(str(ROOT / "backend"))
    for name in list(sys.modules):
        if name in {"app", "config", "database", "models"} or name.startswith(("routes.", "services.")):
            sys.modules.pop(name, None)
    for key, value in {
        "APP_ENV": "development", "DB_PROVIDER": "sqlite", "DATABASE_DATA_WATERMARK": "local_fake_only",
        "DATABASE_PATH": str(tmp_path / "light.sqlite3"), "CONTENT_DIR": str(ROOT / "content"),
        "DEPLOYMENT_CHANNEL": "public_2c", "COMMERCE_ENABLED": "0",
        "SECRET_KEY": "s17-light-synthetic-test-secret-for-fixtures",
        "ADMIN_EXPORT_TOKEN": "light-fixture-only",
    }.items():
        monkeypatch.setenv(key, value)
    app = importlib.import_module("app").create_app({"DEPLOYMENT_CHANNEL": "public_2c", "TESTING": True})
    client = app.test_client()
    response = client.post("/api/auth/register", json={
        "username": "light-parent", "password": "Light-Example9!", "role": "parent",
    })
    assert response.status_code == 201
    data = response.get_json()["data"]
    return client, data["user"]["id"], {"Authorization": "Bearer " + data["token"]}, importlib.import_module("database")


def _get(home, query=""):
    client, _, headers, _ = home
    response = client.get(URL + query, headers=headers)
    assert response.status_code == 200, response.get_json()
    assert "no-store" in response.headers["Cache-Control"]
    data = response.get_json()["data"]
    assert CANARY not in json.dumps(data, ensure_ascii=False)
    steps = [data["primary_step"], *data["secondary_steps"]]
    assert 1 <= len(steps) <= 3 and len({s["route"] for s in steps}) == len(steps)
    assert all(s["rationale_cn"] and s["title"] for s in steps)
    return data


def _quiet(body):
    assert body["quiet_safety_mode"] is True
    assert body["primary_step"]["kind"] == "grounding" and body["primary_step"]["route"] == "/emergency"
    assert "card_id" not in body["primary_step"] and "workshop_key" not in body["primary_step"]
    assert body["secondary_steps"] == [] and "avg_cooling_delta" not in body
    assert [h["number"] for h in body["hotlines"]] == ["12356", "120", "110", "12338"]


def _stamp(hours=0):
    return (datetime.now(timezone.utc) - timedelta(hours=hours)).isoformat()


def _save(conn, uid, state):
    conn.execute("""INSERT INTO perfectionism_states(user_id,state_json,created_at,updated_at)
        VALUES (?,?,?,?)""", (uid, json.dumps(state), _stamp(), _stamp()))


def _practice(conn, uid, card, i, before, after, completed=1):
    conn.execute("""INSERT INTO checkins(id,user_id,card_id,completed,emotion_before,emotion_after,reflection,created_at)
        VALUES (?,?,?,?,?,?,?,?)""", (str(i), uid, card, completed, before, after, CANARY, _stamp(2)))


def test_self_only_strict_query_and_stage_starts(home):
    client, uid, headers, db = home
    assert client.get(URL).status_code == 401
    assert client.get(URL, headers={"X-Admin-Token": "light-fixture-only"}).status_code in (401, 403)
    with db.get_connection() as conn:
        db.ensure_user(conn, "other-parent")
        _practice(conn, "other-parent", "emotion_naming", 1, 10, 0)
        _save(conn, "other-parent", {"workshop_mastery": {"experiment": {"l2": 3}}})
        conn.commit()
    for value in ("", "other-parent", uid + "&user_id=other-parent"):
        assert client.get(URL + "?user_id=" + value, headers=headers).status_code == 403
    for query in ("scope=all", "child_stage=adult", "child_stage=teen&child_stage=all", "child_stage=",
                  "current_tension=11", "current_tension=-1", "current_tension=7.5", "current_tension=",
                  "current_tension=7&current_tension=8", "current_tension=08"):
        assert client.get(URL + "?" + query, headers=headers).status_code == 400
    for stage, key in (("all", "three_second_pause"), ("primary", "specific_request_replace_threat"),
                       ("teen", "one_open_question"), ("preschool", "alternative_behavior")):
        body = _get(home, "?child_stage=" + stage)
        assert body["primary_step"]["card_id"] == key and not body["secondary_steps"]
        assert body["avg_cooling_delta"] is None and not body["quiet_safety_mode"]


def test_exact_checkin_average_missing_data_and_catalog(home, monkeypatch):
    client, uid, headers, db = home
    with db.get_connection() as conn:
        for i, (key, before, after) in enumerate((
            ("emotion_naming", 7, 2), ("emotion_naming", 1, 3), ("emotion_naming", None, 1),
            ("emotion_naming", 0, 0), ("emotion_naming", "invalid", 1), ("three_second_pause", 5, None),
            ("one_open_question", 7, 0), ("cognitive_flexibility", 6, 0), ("unlisted", 9, 0),
        )):
            _practice(conn, uid, key, i, before, after)
        _practice(conn, uid, "emotion_naming", 20, 9, 0, completed=0)
        conn.commit()
    expected = client.get("/api/checkins", headers=headers).get_json()["data"]["effective_cards"]
    expected = next(row for row in expected if row["card_id"] == "emotion_naming")
    service = importlib.import_module("services.next_light_step_service")
    with client.application.app_context():
        catalog = service.recommendation_catalog()
    catalog["cognitive_flexibility"] = dict(catalog["cognitive_flexibility"], enabled_for_production=False)
    monkeypatch.setattr(service, "recommendation_catalog", lambda: catalog)
    assert _get(home)["primary_step"]["card_id"] == "one_open_question"
    step = _get(home, "?child_stage=preschool")["primary_step"]
    assert step["card_id"] == "emotion_naming" and step["route"] == "/companion/training?card_id=emotion_naming"
    assert step["avg_cooling_delta"] == expected["avg_cooling_delta"] == 1.0
    assert step["measured_count"] == expected["measured_count"] == 3
    catalog["emotion_naming"] = dict(catalog["emotion_naming"], review_status="pending_clinical_review")
    assert _get(home, "?child_stage=preschool")["avg_cooling_delta"] is None


def test_no_assumed_benefit_from_missing_neutral_or_worse(home):
    _, uid, _, db = home
    with db.get_connection() as conn:
        _practice(conn, uid, "three_second_pause", 1, None, 3)
        _practice(conn, uid, "emotion_naming", 2, 6, 2)
        _practice(conn, uid, "emotion_naming", 3, 0, 6)
        _practice(conn, uid, "one_open_question", 4, 2, 2)
        conn.commit()
    step = _get(home)["primary_step"]
    assert step["card_id"] == "three_second_pause" and step["avg_cooling_delta"] is None
    assert step["measured_count"] == 0 and "平均" not in step["rationale_cn"]


def test_temperature_silence_is_reversible_and_never_escalates(home):
    _, uid, _, db = home
    for i, level in enumerate((8, 7)):
        with db.get_connection() as conn:
            conn.execute("""INSERT INTO emotion_thermometer(id,user_id,intensity_level,created_at,updated_at)
                VALUES (?,?,?,?,?)""", (str(i), uid, level, _stamp(3-i), _stamp()))
            conn.commit()
        if level == 8:
            _quiet(_get(home, "?current_tension=0"))
        else:
            assert not _get(home, "?current_tension=7")["quiet_safety_mode"]
    for value in (8, 9, 10):
        _quiet(_get(home, "?current_tension=" + str(value)))
    with db.get_connection() as conn:
        for table in ("user_safety_states", "risk_review_records", "perfectionism_states", "product_events"):
            assert not conn.execute(f"SELECT 1 FROM {table} WHERE user_id=?", (uid,)).fetchone()


def test_crisis_high_pending_and_cooldown_each_suppress_personalization(home, monkeypatch):
    _, uid, _, db = home
    with db.get_connection() as conn:
        _practice(conn, uid, "emotion_naming", 1, 5, 0)
        conn.execute("INSERT INTO user_safety_states(user_id,updated_at) VALUES (?,?)", (uid, _stamp()))
        conn.commit()
    for tier, subtype, until in (("low", "H2_child_crisis_reported", None), ("high", "none", None),
                                 ("medium", "H1_self_harm_parent", None), ("low", "none", _stamp(-3)),
                                 ("medium", "none", _stamp(3))):
        with db.get_connection() as conn:
            conn.execute("UPDATE user_safety_states SET current_tier=?,active_subtype=?,cooldown_until_iso=? "
                         "WHERE user_id=?", (tier, subtype, until, uid))
            conn.commit()
        if until and until < _stamp():
            assert _get(home)["primary_step"]["card_id"] == "emotion_naming"
        else:
            _quiet(_get(home))
    engine = importlib.import_module("services.unified_risk_engine")
    for flag in ("needs_confirmation", "dk09_crisis"):
        monkeypatch.setattr(engine, "get_user_safety_state", lambda *a, **kw: {flag: True})
        _quiet(_get(home))


def test_recent_triage_crisis_and_checkin_temperature(home):
    _, uid, _, db = home
    with db.get_connection() as conn:
        conn.execute("""INSERT INTO records(id,user_id,module_type,data_json,created_at,updated_at)
            VALUES ('t',?,'home_triage',?,?,?)""", (uid, '{"dk09_crisis":true,"temperature":0}', _stamp(25), _stamp()))
        conn.commit()
    assert not _get(home)["quiet_safety_mode"]
    with db.get_connection() as conn:
        conn.execute("UPDATE records SET created_at=? WHERE id='t'", (_stamp(4),))
        conn.commit()
    _quiet(_get(home))
    with db.get_connection() as conn:
        conn.execute("UPDATE records SET data_json='{}' WHERE id='t'")
        _practice(conn, uid, "three_second_pause", 1, 5, 8)
        conn.commit()
    _quiet(_get(home))


def test_ten_workshops_natural_progression_and_invalid_values(home):
    _, uid, _, db = home
    with db.get_connection() as conn:
        _save(conn, uid, {})
        conn.commit()
    for key in ("pie", "referee", "experiment", "up", "phrases", "rule", "bedtime", "compare", "handoff", "repair"):
        for mastery, tier in (({"l1": 1}, "l2"), ({"l1": 1, "l2": 2}, "l3"),
                              ({"l1": 2, "l2": 2, "l3": 1}, None), ({"l1": True}, None)):
            with db.get_connection() as conn:
                state = {"workshop_mastery": {key: mastery, "unregistered": {"l1": 1}}}
                conn.execute("UPDATE perfectionism_states SET state_json=? WHERE user_id=?", (json.dumps(state), uid))
                conn.commit()
            step = _get(home)["primary_step"]
            assert step.get("tier") == tier
            if tier:
                assert step["workshop_key"] == key and step["route"] == "/companion/topic?workshop=" + key


def test_real_drain_and_private_custom_scene_with_progression_and_card(home):
    _, uid, _, db = home
    now = datetime.now(timezone.utc).astimezone(timezone(timedelta(hours=8)))
    with db.get_connection() as conn:
        _save(conn, uid, {"custom_scenes": [{"label": CANARY, "cluster_id": "CL-06"}],
                          "workshop_mastery": {"pie": {"l1": 2}}})
        _practice(conn, uid, "emotion_naming", 1, 6, 2)
        for i, (hour, level) in enumerate(((20, 7), (6, 5), (8, 5))):
            at = (now - timedelta(days=2)).replace(hour=hour).astimezone(timezone.utc).isoformat()
            conn.execute("""INSERT INTO emotion_thermometer(id,user_id,intensity_level,brief_text,created_at,updated_at)
                VALUES (?,?,?,?,?,?)""", (str(i), uid, level, CANARY, at, at))
        conn.commit()
    body = _get(home)
    assert body["primary_step"]["card_id"] == "emotion_naming"
    assert [s["workshop_key"] for s in body["secondary_steps"]] == ["pie", "handoff"]
    assert "清晨" in body["secondary_steps"][1]["rationale_cn"]
