"""End-to-end scroll tests. All data belong to disposable SQLite fixtures."""

from datetime import datetime, timedelta, timezone
import importlib
import json
from pathlib import Path
import sys

import pytest


ROOT = Path(__file__).resolve().parents[2]
URL = "/api/progress-summary/ink-scroll"
CANARY = "私密原话测试张某 13800000000 private@example.invalid"
if str(ROOT / "backend") not in sys.path:
    sys.path.insert(0, str(ROOT / "backend"))


def _register(client, name):
    response = client.post("/api/auth/register", json={
        "username": name, "password": "Scroll-Example9!", "role": "parent",
    })
    assert response.status_code == 201, response.get_json()
    data = response.get_json()["data"]
    return data["user"]["id"], {"Authorization": "Bearer " + data["token"]}


@pytest.fixture
def scroll(tmp_path, monkeypatch):
    for name in list(sys.modules):
        if name in {"app", "config", "database", "models"} or name.startswith(("routes.", "services.")):
            sys.modules.pop(name, None)
    for key, value in {
        "APP_ENV": "development", "DB_PROVIDER": "sqlite", "DATABASE_DATA_WATERMARK": "local_fake_only",
        "DATABASE_PATH": str(tmp_path / "scroll.sqlite3"), "CONTENT_DIR": str(ROOT / "content"),
        "COMMERCE_ENABLED": "0", "DEPLOYMENT_CHANNEL": "public_2c",
        "SECRET_KEY": "local-scroll-test-secret-at-least-32-chars",
        "ADMIN_EXPORT_TOKEN": "test-scroll-export-disabled",
    }.items():
        monkeypatch.setenv(key, value)
    app = importlib.import_module("app").create_app({"DEPLOYMENT_CHANNEL": "public_2c"})
    app.config.update(TESTING=True, LEGACY_ADMIN_TOKEN_ENABLED=False)
    client = app.test_client()
    uid, headers = _register(client, "scroll-owner")
    return client, uid, headers, importlib.import_module("database")


def _read(scroll, query=""):
    client, _, headers, _ = scroll
    response = client.get(URL + query, headers=headers)
    assert response.status_code == 200, response.get_json()
    assert "no-store" in response.headers["Cache-Control"]
    return response.get_json()["data"]


def _quiet(body):
    assert body["quiet_safety_mode"] is True and body["export_allowed"] is False
    for name in ("chapters", "workshop_stamps", "highlights", "resume_links"):
        assert body[name] == []
    assert {key for key, value in body.items() if value} == {"message", "quiet_safety_mode", "hotlines"}
    assert [h["number"] for h in body["hotlines"]] == ["12356", "120", "110", "12338"]


def _stamp(hours=0):
    return (datetime.now(timezone.utc) - timedelta(hours=hours)).isoformat()


def _save(conn, uid, state):
    conn.execute("""INSERT INTO perfectionism_states(user_id, state_json, created_at, updated_at)
        VALUES (?, ?, ?, ?)""", (uid, json.dumps(state), _stamp(), _stamp()))


def test_auth_strict_windows_and_isolation(scroll):
    client, uid, headers, db = scroll
    assert client.get(URL).status_code == 401
    other, other_headers = _register(client, "scroll-other")
    with db.get_connection() as conn:
        _save(conn, other, {"pie_snapshots": [{"created_at": _stamp()}]})
        conn.commit()
    assert client.get(URL + "?user_id=" + other, headers=headers).status_code == 403
    assert client.get(URL + "?user_id=" + uid + "&user_id=" + other, headers=headers).status_code == 403
    assert _read((client, other, other_headers, db))["resume_links"]
    assert _read(scroll)["window_days"] == 30
    for days in (7, 30, 90):
        body = _read(scroll, "?window_days=" + str(days))
        assert body["window_days"] == days and not body["resume_links"]
        assert body["chapters"][0]["thermometer"]["avg"] is None
    for raw in ("", "0", "1", "31", "-7", "+7", "07", "7.0", "7%20", "30&window_days=7", "NaN"):
        assert client.get(URL + "?window_days=" + raw, headers=headers).status_code == 400
    for raw in ("", "11", "-1", "7.5", "7&current_tension=8"):
        assert client.get(URL + "?current_tension=" + raw, headers=headers).status_code == 400


def test_existing_entitlement_gate_and_quiet_precedence(scroll):
    client, uid, headers, db = scroll
    client.application.config["COMMERCE_ENABLED"] = True
    assert _read(scroll, "?window_days=7")["export_allowed"]
    for days in ("30", "90"):
        result = client.get(URL + "?window_days=" + days, headers=headers)
        assert result.status_code == 403 and result.get_json()["error"]["code"] == "entitlement_required"
    _quiet(_read(scroll, "?current_tension=8"))
    with db.get_connection() as conn:
        conn.execute("""INSERT INTO entitlements(id,user_id,entitlement_type,starts_at,status,created_at,updated_at)
            VALUES ('e',?,'deep_report',?,'active',?,?)""", (uid, _stamp(10), _stamp(), _stamp()))
        conn.commit()
    assert _read(scroll, "?window_days=90")["export_allowed"]


def test_all_ten_workshops_and_no_invented_dates(scroll):
    _, uid, _, db = scroll
    fields = {"pie_snapshots": "pie", "referee_rewrites": "referee", "imperfection_list": "experiment",
              "cool_down_notes": "up", "effective_phrases": "phrases", "rule_rewrites": "rule",
              "bedtime_closures": "bedtime", "repair_records": "repair"}
    state = {k: [{"id": k, "saved_at": _stamp(1), "note": CANARY}] for k in fields}
    state["pie_snapshots"] += [{"id": "old", "created_at": _stamp(800)},
                               {"id": "draft-test", "saved_at": _stamp(1)}]
    state["prevention_notes"] = [{"kind": k, "date_iso": _stamp(2)[:10]} for k in ("comparison", "handoff", "rule")]
    state["if_then_anchors"] = [{"action": CANARY, "created_at": _stamp(3), "review_status": "worked"}, CANARY]
    state["self_check_history"] = [{"date_iso": _stamp(1), "grid": {"1": True}},
                                   {"saved_at": _stamp(72), "grid": {"1": True, "2": True}},
                                   {"created_at": _stamp(96), "grid": {CANARY: True}}]
    with db.get_connection() as conn:
        _save(conn, uid, state)
        conn.commit()
    body = _read(scroll)
    counts = {s["workshop_key"]: s["count"] for s in body["workshop_stamps"]}
    assert counts == {**dict.fromkeys(fields.values(), 1), "compare": 1, "handoff": 1, "rule": 2}
    assert len(body["resume_links"]) == 10
    assert body["chapters"][1]["if_then_anchors"] == {"count": 1, "worked_count": 1, "undated_count": 1}
    assert len(body["export_card_summary"]["eased_tiles"]) == 1
    assert CANARY not in json.dumps(body, ensure_ascii=False)


def test_missing_dates_and_real_event_only_fallback(scroll):
    _, uid, _, db = scroll
    with db.get_connection() as conn:
        _save(conn, uid, {
            "pie_snapshots": [{"id": "pie-1700000000000", "saved_at": "12月15日", "updated_at": _stamp()}],
            "micro_experiments": [{"saved_at": _stamp(2)}],
            "workshop_mastery": {"pie": {"l1": 5, "updated_at": _stamp(), "last_stamp_code": CANARY}},
            "referee_records": [{"created_at": _stamp(8 * 24)}],
        })
        for key in ("repair", "experiment"):
            conn.execute("""INSERT INTO product_events(id,user_id,event_name,payload_json,created_at)
                VALUES (?,?,'workshop_step_completed',?,?)""", (key, uid, json.dumps({"workshop_key": key}), _stamp(2)))
        conn.commit()
    stamps = {s["workshop_key"]: s for s in _read(scroll, "?window_days=7")["workshop_stamps"]}
    assert stamps["pie"]["last_date"] is None and stamps["pie"]["undated_count"] == 1
    assert stamps["pie"]["count"] == stamps["referee"]["count"] == 0
    assert stamps["pie"]["lifetime_counters"] == {"l1": 5}
    assert stamps["repair"]["source"] == "product_events" and stamps["repair"]["last_date"]
    assert stamps["experiment"]["count"] == 1 and stamps["experiment"]["source"] == "records"
    assert _read(scroll)["workshop_stamps"][1]["count"] == 1


def test_current_temperature_is_reversible_and_read_only(scroll):
    _, uid, _, db = scroll
    with db.get_connection() as conn:
        _save(conn, uid, {"effective_phrases": [{"saved_at": _stamp(2)}]})
        conn.commit()
    for i, level in enumerate((7, 8, 7)):
        with db.get_connection() as conn:
            conn.execute("""INSERT INTO emotion_thermometer(id,user_id,intensity_level,created_at,updated_at)
                VALUES (?,?,?,?,?)""", (str(i), uid, level, _stamp(3-i), _stamp()))
            conn.commit()
        if level == 8:
            _quiet(_read(scroll))
            _quiet(_read(scroll, "?current_tension=0"))
        else:
            assert _read(scroll)["resume_links"]
    for level in (8, 9, 10):
        _quiet(_read(scroll, "?current_tension=" + str(level)))
    assert _read(scroll, "?current_tension=7")["export_allowed"]
    with db.get_connection() as conn:
        assert not conn.execute("SELECT 1 FROM user_safety_states WHERE user_id = ?", (uid,)).fetchone()
        assert not conn.execute("SELECT 1 FROM risk_review_records WHERE user_id = ?", (uid,)).fetchone()


def test_independent_live_crisis_high_pending_and_cooldown(scroll):
    _, uid, _, db = scroll
    with db.get_connection() as conn:
        _save(conn, uid, {"repair_records": [{"saved_at": _stamp(1)}]})
        conn.execute("INSERT INTO user_safety_states(user_id, updated_at) VALUES (?,?)", (uid, _stamp()))
        conn.commit()
    for tier, subtype, cooldown in (("low", "H2_child_crisis_reported", None), ("high", "none", None),
                                    ("medium", "H1_self_harm_parent", None), ("low", "none", _stamp(-2)),
                                    ("medium", "none", _stamp(2))):
        with db.get_connection() as conn:
            conn.execute("UPDATE user_safety_states SET current_tier=?,active_subtype=?,cooldown_until_iso=? "
                         "WHERE user_id=?", (tier, subtype, cooldown, uid))
            conn.commit()
        if cooldown and cooldown < _stamp():
            assert _read(scroll)["export_allowed"]
        else:
            _quiet(_read(scroll))


def test_aggregate_privacy_comparability_and_missing_data(scroll):
    _, uid, _, db = scroll
    with db.get_connection() as conn:
        conn.execute("""INSERT INTO emotion_diaries(id,user_id,scene,event_description,parent_emotion,
            parent_emotion_intensity,raw_text,created_at,updated_at) VALUES ('d',?,?,?,?,0,?,?,?)""",
            (uid, CANARY, CANARY, CANARY, CANARY, _stamp(2), _stamp()))
        for i, (card, before, after) in enumerate((("emotion_naming", 6, 2), ("emotion_naming", 1, 3),
                                                    ("emotion_naming", None, 0), (CANARY, 7, 0))):
            conn.execute("""INSERT INTO checkins(id,user_id,card_id,completed,emotion_before,emotion_after,
                reflection,created_at) VALUES (?,?,?,1,?,?,?,?)""", (str(i), uid, card, before, after, CANARY, _stamp(2)))
        for i, version in enumerate(("a", "a", "b")):
            conn.execute("""INSERT INTO assessment_results(id,user_id,worksheet_id,worksheet_title,worksheet_version,
                scoring_version,raw_scale_json,answers_json,scores_json,total_score,created_at)
                VALUES (?,?,'w','量表',?,'score1',?,'{}','{}',?,?)""",
                (str(i), uid, version, '{"ranges":[{"min":0,"max":30}]}', i, _stamp(10-i)))
        conn.commit()
    body = _read(scroll)
    assert body["chapters"][0]["diaries"] == {"count": 1, "measured_count": 1, "avg": 0}
    card, = body["chapters"][1]["effective_cards"]
    assert card["avg_cooling_delta"] == 1 and card["measured_count"] == 2 and card["completed_count"] == 3
    comparisons = body["chapters"][-1]["comparisons"]
    assert [r["comparable_to_previous"] for r in comparisons] == [False, True, False]
    assert [r["total_delta"] for r in comparisons] == [None, 1, None]
    summary = body["export_card_summary"]
    assert summary == {"workshop_counts": {}, "eased_tiles": [], "effective_card_titles": [card["card_title"]]}
    text = json.dumps(body, ensure_ascii=False)
    for forbidden in (uid, "scroll-owner", "13800000000", "private@", "私密原话", "research", "raw_text", "streak"):
        assert forbidden not in text


def test_recent_triage_only_and_explicit_confirmation(scroll, monkeypatch):
    _, uid, _, db = scroll
    with db.get_connection() as conn:
        conn.execute("""INSERT INTO records(id,user_id,module_type,source_id,data_json,created_at,updated_at,export_allowed)
            VALUES ('triage1',?,'home_triage','synthetic',?,?,?,0)""",
            (uid, '{"temperature":10}', _stamp(25), _stamp()))
        conn.commit()
    assert _read(scroll, "?window_days=90")["export_allowed"]
    with db.get_connection() as conn:
        conn.execute("UPDATE records SET created_at=?, data_json=? WHERE id='triage1'",
                     (_stamp(1), '{"dk09_crisis":true,"temperature":0}'))
        conn.commit()
    _quiet(_read(scroll))
    with db.get_connection() as conn:
        conn.execute("UPDATE records SET data_json=? WHERE id='triage1'", ('{"temperature":0}',))
        conn.commit()
    assert _read(scroll)["export_allowed"]
    engine = importlib.import_module("services.unified_risk_engine")
    monkeypatch.setattr(engine, "get_user_safety_state", lambda *a, **kw: {"needs_confirmation": True})
    _quiet(_read(scroll))


def test_beijing_calendar_day_and_window_edges(scroll, monkeypatch):
    _, uid, _, db = scroll
    service = importlib.import_module("services.ink_scroll_service")

    class FixedClock(datetime):
        @classmethod
        def now(cls, tz=None):
            return datetime(2026, 12, 14, 16, 1, tzinfo=timezone.utc).astimezone(tz)

    monkeypatch.setattr(service, "datetime", FixedClock)
    with db.get_connection() as conn:
        _save(conn, uid, {"pie_snapshots": [
            {"date_iso": "2026-12-15"},  # current day, 00:01 Beijing
            {"date_iso": "2026-12-16"},  # tomorrow
            {"saved_at": "2026-12-08T16:00:00Z"},  # inclusive local midnight
            {"created_at": "2026-12-09T00:59:59+09:00"},  # one second too early
            {"saved_at": "2026-12-15T00:01:01+08:00"},  # one second in the future
            {"date_iso": "2026-02-31"},
        ]})
        conn.commit()
    pie = _read(scroll, "?window_days=7")["workshop_stamps"][0]
    assert pie["count"] == 2 and pie["last_date"] == "2026-12-15" and pie["undated_count"] == 1
