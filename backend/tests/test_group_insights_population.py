"""Population and reporting boundaries for group-level diary statistics."""
import importlib
import json
from datetime import datetime, timedelta, timezone

import pytest

from test_research_group_insights import _fresh_app, _insights


NOW = datetime(2026, 10, 19, 12, tzinfo=timezone.utc)


@pytest.fixture
def sample(tmp_path, monkeypatch):
    app = _fresh_app(tmp_path, monkeypatch)
    assert app.config["DB_PROVIDER"] == "sqlite" and str(tmp_path) in str(app.config["DATABASE_PATH"])
    db = importlib.import_module("database")
    service = importlib.import_module("services.research_group_insights_service")
    with app.app_context(), db.get_connection() as conn:
        yield app, conn, service


def _consent(conn, uid, *, kind="anonymous_research", version=1, actor=None, source="participant_self",
             approved=True, created=NOW, event=None):
    conn.execute(
        """INSERT INTO consent_records (id, user_id, actor_id, subject_id, consent_type, consent_version,
               source, event_type, event_version, agreed, agreed_at, created_at)
           VALUES (?, ?, ?, ?, ?, 'v1', ?, ?, ?, ?, ?, ?)""",
        (f"{uid}-{kind}-{version}", uid, actor or uid, uid, kind, source,
         event or ("self_agreed" if approved else "self_withdrawn"), version, int(approved),
         created.isoformat(), created.isoformat()),
    )


def _person(conn, number, *, role="parent", status="active", scene="亲子沟通",
            created=NOW, intensity=6, child_intensity=None, **consent):
    uid = f"synthetic-group-{number}"
    conn.execute(
        "INSERT INTO users (id, role, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
        (uid, role, status, created.isoformat(), created.isoformat()),
    )
    _consent(conn, uid, **consent)
    conn.execute(
        """INSERT INTO emotion_diaries (id, user_id, scene, event_description, parent_emotion,
               parent_emotion_intensity, child_emotion, child_emotion_intensity, created_at, updated_at)
           VALUES (?, ?, ?, 'private-entry', '着急', ?, '委屈', ?, ?, ?)""",
        (f"{uid}-diary", uid, scene, intensity, child_intensity, created.isoformat(), created.isoformat()),
    )
    return uid


def _group(conn, service, *, clause="1 = 1", params=()):
    return service.build_group_insights(
        conn, window_days=30, scope_clause=clause, scope_params=list(params), scope_label="synthetic", now=NOW,
    )


def test_only_verified_current_consent_can_meet_the_threshold(sample):
    _, conn, service = sample
    for index in range(9):
        _person(conn, index)
    _person(conn, 9, source="provenance_unknown")
    _person(conn, 10, source="embedded_parent_assessment")
    _person(conn, 11, actor="different-actor")
    _person(conn, 12, status="deleted")
    _person(conn, 13, role="student")
    _person(conn, 14, event="self_withdrawn")
    denied = _person(conn, 15)
    _consent(conn, denied, kind="research_authorization", approved=False)
    withdrawn = _person(conn, 16)
    _consent(conn, withdrawn, version=2, approved=False, created=NOW - timedelta(days=1))
    unknown = _person(conn, 17)
    _consent(conn, unknown, kind="research_authorization", source="provenance_unknown")
    assert _group(conn, service)["availability"] == "suppressed"
    _consent(conn, withdrawn, version=3, created=NOW - timedelta(days=2))
    result = _group(conn, service)
    assert result["participant_count"] == result["record_count"] == 10
    assert _group(conn, service, clause="d.user_id <> ?", params=[withdrawn])["availability"] == "suppressed"


def test_exact_window_rejects_future_and_normalizes_time_offsets(sample):
    _, conn, service = sample
    for index in range(9):
        _person(conn, index)
    start = NOW - timedelta(days=30)
    _person(conn, 9, created=start.astimezone(timezone(timedelta(hours=-7))))
    _person(conn, 10, created=(start - timedelta(seconds=1)).astimezone(timezone(timedelta(hours=8))))
    _person(conn, 11, created=NOW + timedelta(seconds=1))
    _person(conn, 12, created=NOW + timedelta(days=2))
    result = _group(conn, service)
    assert result["record_count"] == result["usable_record_count"] == 10
    stamp = "2026-10-18T20:00:00+08:00"
    assert service._parse_time(stamp).isoformat() == "2026-10-18T12:00:00+00:00"


def test_repeated_custom_scene_is_not_returned_verbatim_or_written_to_audit(sample):
    app, conn, _ = sample
    for index in range(10):
        _person(conn, index, scene="private-scene-marker", created=datetime.now(timezone.utc))
    conn.commit()
    payload = _insights(app.test_client())
    assert payload["availability"] == "available"
    text = json.dumps(payload, ensure_ascii=False)
    assert "private-scene-marker" not in text and "private-entry" not in text
    assert all("synthetic-group-" not in str(item) for item in payload.values())
    audit = conn.execute("SELECT metadata_json FROM audit_logs WHERE action = 'research_group_insights_viewed'").fetchall()
    assert len(audit) == 1
    assert "private-scene-marker" not in audit[0]["metadata_json"] and "private-entry" not in audit[0]["metadata_json"]
