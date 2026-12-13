"""Participant consent is distinct from the synthetic-only quick analysis path."""
import importlib

import pytest

from test_task36_research_analysis_jobs import _fresh_app, _job, _seed, _snapshot


@pytest.fixture
def analysis(tmp_path, monkeypatch):
    app = _fresh_app(tmp_path, monkeypatch)
    with app.app_context():
        yield app.test_client(), _seed(app), importlib.import_module("database")


def _decision(db, kind, agreed, version=1):
    with db.get_connection() as conn:
        now = db.now_iso()
        conn.execute(
            """INSERT INTO consent_records (id, user_id, actor_id, subject_id, source, event_type,
               event_version, consent_type, consent_version, agreed, agreed_at, created_at)
               VALUES (?, 'parent-f13', 'parent-f13', 'parent-f13', 'participant_self', ?, ?, ?,
                       'research-v1', ?, ?, ?)""",
            (db.new_id("decision"), "self_agreed" if agreed else "self_withdrawn",
             version, kind, int(agreed), now, now),
        )
        conn.commit()


@pytest.mark.parametrize("case", ["unknown", "embedded", "different_actor", "other_subject", "deleted", "withdrawn"])
def test_new_analysis_requires_current_personal_consent(analysis, case):
    client, headers, db = analysis
    changes = {
        "unknown": "UPDATE consent_records SET actor_id = NULL, source = 'provenance_unknown'",
        "embedded": "UPDATE consent_records SET source = 'embedded_parent_assessment'",
        "different_actor": "UPDATE consent_records SET actor_id = 'researcher-f13'",
        "other_subject": "UPDATE consent_records SET subject_id = 'other-subject'",
        "deleted": "UPDATE users SET status = 'deleted' WHERE id = 'parent-f13'",
        "withdrawn": "UPDATE relationship_pilot_enrollments SET status = 'withdrawn'",
    }
    with db.get_connection() as conn:
        conn.execute(changes[case])
        conn.commit()
    denied = _snapshot(client, headers)
    assert denied.status_code in (404, 409)
    with db.get_connection() as conn:
        assert conn.execute("SELECT COUNT(*) FROM research_analysis_snapshots").fetchone()[0] == 0
    if case == "unknown":
        _decision(db, "research_authorization", True, version=2)
        assert _snapshot(client, headers).status_code == 201


@pytest.mark.parametrize("reason", ["other_refusal", "same_version_reconsent", "another_type", "pilot_withdrawn", "deleted"])
def test_invalidated_snapshot_cannot_be_reused(analysis, reason):
    client, headers, db = analysis
    snapshot = _snapshot(client, headers).get_json()["data"]
    job = _job(client, headers, snapshot["id"]).get_json()["data"]
    if reason == "other_refusal":
        _decision(db, "anonymous_research", False)
    elif reason == "same_version_reconsent":
        _decision(db, "research_authorization", False, 2)
        _decision(db, "research_authorization", True, 3)
    elif reason == "another_type":
        with db.get_connection() as conn:
            conn.execute("UPDATE consent_records SET consent_type = 'anonymous_research'")
            conn.commit()
    else:
        with db.get_connection() as conn:
            if reason == "pilot_withdrawn":
                conn.execute("UPDATE relationship_pilot_enrollments SET status = 'withdrawn'")
            else:
                conn.execute("UPDATE users SET status = 'deleted' WHERE id = 'parent-f13'")
            conn.commit()
    claim = client.post(f"/api/research/analysis/jobs/{job['id']}/claim", headers=headers["admin-f13"], json={})
    assert claim.status_code == 409
    with db.get_connection() as conn:
        frozen = conn.execute("SELECT authorization_status FROM research_analysis_snapshots WHERE id = ?", (snapshot["id"],)).fetchone()
        assert frozen["authorization_status"] == "suspended"
        record = conn.execute("SELECT status, lease_owner FROM research_analysis_jobs WHERE id = ?", (job["id"],)).fetchone()
        assert record["status"] == "suspended" and record["lease_owner"] is None
    assert _job(client, headers, snapshot["id"]).status_code in (404, 409)
    if reason == "same_version_reconsent":
        assert _snapshot(client, headers).status_code == 201


def test_creator_cannot_cancel_after_assignment_revocation(analysis):
    client, headers, db = analysis
    snapshot = _snapshot(client, headers).get_json()["data"]
    job = _job(client, headers, snapshot["id"]).get_json()["data"]
    with db.get_connection() as conn:
        conn.execute("UPDATE research_scope_assignments SET status = 'revoked' WHERE id = 'assignment-f13'")
        conn.commit()
    base = "/api/research/analysis/jobs"
    url = f"{base}/{job['id']}/cancel"
    researcher = headers["researcher-f13"]
    assert client.post(url, headers=researcher).status_code == 404
    hidden = client.get(base, headers=researcher, query_string={"q": job["id"]}).get_json()["data"]
    assert hidden["items"] == [] and hidden["total"] == hidden["counts"]["total"] == 0
    with db.get_connection() as conn:
        assert conn.execute("SELECT status FROM research_analysis_jobs").fetchone()[0] == "queued"
        assert not conn.execute("SELECT id FROM research_analysis_events WHERE action='cancel'").fetchone()
    assert client.post(url, headers=headers["admin-f13"]).status_code == 200
