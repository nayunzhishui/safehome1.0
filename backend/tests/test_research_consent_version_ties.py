"""Exercise the same synthetic authorization history across three research views."""

import importlib

import pytest

from test_research_analysis_authorization import _decision, _job, _snapshot, analysis


USER = "parent-f13"
KIND = "research_authorization"


def _overlap(db, subject, *, refused=False):
    with db.get_connection() as conn:
        conn.execute("UPDATE consent_records SET created_at = '2026-05-10T11:00:00Z' WHERE id = 'consent-f13'")
        # 11:30 UTC is later despite a lexically earlier clock.
        stamp = "2026-05-10T04:30:00-07:00"
        conn.execute(
            """INSERT INTO consent_records
               (id, user_id, subject_id, consent_type, consent_version, event_version,
                agreed, agreed_at, revoked_at, created_at)
               VALUES ('legacy', ?, ?, ?, 'research-v1', 1, ?, ?, ?, ?)""",
            (USER, subject, KIND, int(not refused), stamp, stamp if refused else None, stamp),
        )


def _permissions(db):
    privacy = importlib.import_module("services.privacy_request_service")
    group = importlib.import_module("services.research_group_insights_service")
    with db.get_connection() as conn:
        included = conn.execute(group.CONSENTED_DIARY_OWNERS).fetchall()
        return (
            USER in privacy.authorized_research_user_ids(conn),
            privacy._latest_research_permissions(conn, strict=True, subjects=[USER], lock=True).get(USER, False),
            any(row["owner_id"] == USER for row in included),
        )


@pytest.mark.parametrize("subject", [None, ""])
def test_unproven_same_version_is_not_permission_or_a_persisted_withdrawal(analysis, subject):
    client, headers, db = analysis
    first = _snapshot(client, headers).get_json()["data"]
    job = _job(client, headers, first["id"]).get_json()["data"]
    _overlap(db, subject)
    assert _permissions(db) == (False, False, False)
    assert _snapshot(client, headers).status_code == 409
    response = client.post(
        f"/api/research/analysis/jobs/{job['id']}/claim", headers=headers["admin-f13"], json={},
    )
    assert response.status_code == 409
    with db.get_connection() as conn:
        assert conn.execute("SELECT authorization_status FROM research_analysis_snapshots").fetchone()[0] == "active"
        assert conn.execute("SELECT status FROM research_analysis_jobs").fetchone()[0] == "queued"
        assert conn.execute("SELECT COUNT(*) FROM consent_records").fetchone()[0] == 2
    _decision(db, KIND, True, 2)
    assert _permissions(db) == (True, True, True)
    assert _snapshot(client, headers).status_code == 201


def test_unambiguous_later_withdrawal_is_not_lost_to_clock_offset(analysis):
    client, headers, db = analysis
    snapshot = _snapshot(client, headers).get_json()["data"]
    job = _job(client, headers, snapshot["id"]).get_json()["data"]
    _overlap(db, None, refused=True)
    response = client.post(
        f"/api/research/analysis/jobs/{job['id']}/claim", headers=headers["admin-f13"], json={},
    )
    assert response.status_code == 409
    assert _permissions(db) == (False, False, False)
    with db.get_connection() as conn:
        assert conn.execute("SELECT authorization_status FROM research_analysis_snapshots").fetchone()[0] == "suspended"
        assert conn.execute("SELECT status FROM research_analysis_jobs").fetchone()[0] == "suspended"
    _decision(db, KIND, True, 2)
    assert _snapshot(client, headers).status_code == 201
    with db.get_connection() as conn:
        assert conn.execute("SELECT authorization_status FROM research_analysis_snapshots WHERE id=?", (snapshot["id"],)).fetchone()[0] == "suspended"


@pytest.mark.parametrize("stamp", ["2026-05-10T10:59:59Z", "2026-05-10T19:00:00+08:00", None])
def test_older_simultaneous_or_undated_refusal_does_not_rewrite_history(analysis, stamp):
    client, headers, db = analysis
    snapshot = _snapshot(client, headers).get_json()["data"]
    job = _job(client, headers, snapshot["id"]).get_json()["data"]
    _overlap(db, None, refused=True)
    with db.get_connection() as conn:
        conn.execute("UPDATE consent_records SET revoked_at = ? WHERE id = 'legacy'", (stamp,))
    assert _permissions(db) == (False, False, False)
    claim = client.post(f"/api/research/analysis/jobs/{job['id']}/claim", headers=headers["admin-f13"], json={})
    assert claim.status_code == 409
    with db.get_connection() as conn:
        assert conn.execute("SELECT authorization_status FROM research_analysis_snapshots").fetchone()[0] == "active"
        assert conn.execute("SELECT status FROM research_analysis_jobs").fetchone()[0] == "queued"
