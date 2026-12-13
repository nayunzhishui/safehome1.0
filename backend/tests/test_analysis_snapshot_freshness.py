"""Synthetic enrollment snapshots: history stays readable, unverified evidence stays hidden."""

import hashlib
import json
from datetime import datetime, timedelta, timezone

import pytest

from test_analysis_workbench_pagination import workbench
from test_computation_metrics_visibility import BASE, _rates, _sample
from test_task36_online_analysis_views import _snapshot


def _legacy_digest(conn, snapshot_id):
    # Exact pre-event-binding payload from 47ae1bf4, independent of the current writer.
    snapshot = conn.execute(
        "SELECT participant_user_id, purpose_code, consent_version FROM research_analysis_snapshots WHERE id=?",
        (snapshot_id,),
    ).fetchone()
    sources = conn.execute(
        """SELECT source_type, source_id, COALESCE(source_version, '') AS source_version, source_hash
           FROM research_analysis_snapshot_links WHERE snapshot_id=? ORDER BY source_type, source_id""",
        (snapshot_id,),
    ).fetchall()
    payload = {**dict(snapshot), "source_refs": [dict(row) for row in sources]}
    raw = json.dumps(payload, ensure_ascii=False, sort_keys=True, separators=(",", ":"))
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()


def _receipt(conn, job):
    return conn.execute(
        "SELECT result_artifact_id FROM research_analysis_jobs WHERE id=?", (job,),
    ).fetchone()[0]


def _hidden(client, headers, job, artifact):
    assert _rates(client, headers) == (0, 0)
    staff = headers["researcher-f14"]
    direct = client.get(f"{BASE}/artifacts/{artifact}", headers=staff)
    assert direct.status_code == 409
    listing = client.get(BASE + "/jobs", headers=staff).get_json()["data"]
    detail = client.get(f"{BASE}/jobs/{job}", headers=staff).get_json()["data"]
    for item in (listing["items"][0], detail):
        assert item["artifact"] is None and item["result_artifact_id"] is None


def test_same_timestamp_reconsent_needs_new_snapshot(workbench):
    _, client, headers, connect, _ = workbench
    state = _snapshot(client, headers)
    job, old_rates = _sample(client, headers, state)
    with connect() as conn:
        artifact = _receipt(conn, job)
        conn.execute(
            """INSERT INTO consent_records
               (id, user_id, subject_id, actor_id, source, event_type, event_version, consent_type,
                consent_version, agreed, agreed_at, created_at)
               SELECT 'new-event', c.user_id, c.subject_id, c.actor_id, c.source, c.event_type,
                      2, c.consent_type, c.consent_version, 1, s.created_at, s.created_at
               FROM consent_records c JOIN research_analysis_snapshots s ON s.participant_user_id=c.user_id
               WHERE c.id='consent-f14'"""
        )
        conn.commit()
    _hidden(client, headers, job, artifact)
    _sample(client, headers, _snapshot(client, headers), key="after-reconsent")
    assert _rates(client, headers) == old_rates


@pytest.mark.parametrize("legacy", [False, True])
def test_absolute_time_not_zone_spelling_controls_freshness(workbench, legacy):
    _, client, headers, connect, _ = workbench
    state = _snapshot(client, headers)
    with connect() as conn:
        if legacy:
            conn.execute(
                "UPDATE research_analysis_snapshots SET snapshot_hash=? WHERE id=?",
                (_legacy_digest(conn, state), state),
            )
            conn.commit()
        created = datetime.fromisoformat(conn.execute(
            "SELECT created_at FROM research_analysis_snapshots WHERE id=?", (state,),
        ).fetchone()[0])
    job, expected = _sample(client, headers, state)
    with connect() as conn:
        artifact = _receipt(conn, job)
        before = (created - timedelta(seconds=1)).astimezone(timezone(timedelta(hours=8)))
        conn.execute("UPDATE consent_records SET created_at=?", (before.isoformat(),))
        conn.commit()
    assert _rates(client, headers) == expected
    reader = headers["researcher-f14"]
    assert client.get(f"{BASE}/artifacts/{artifact}", headers=reader).status_code == 200
    with connect() as conn:
        metadata = conn.execute(
            """SELECT metadata_json FROM audit_logs WHERE action='research_analysis_artifact_viewed'
               AND target_id=? ORDER BY sequence_no DESC LIMIT 1""", (artifact,),
        ).fetchone()[0]
        assert json.loads(metadata)["snapshot_check"] == ("legacy" if legacy else "current")
        after = (created + timedelta(microseconds=1)).astimezone(timezone(timedelta(hours=-5)))
        conn.execute("UPDATE consent_records SET created_at=?", (after.isoformat(),))
        conn.commit()
    _hidden(client, headers, job, artifact)


@pytest.mark.parametrize("incomplete", [
    "DELETE FROM consent_records",
    "UPDATE consent_records SET source='provenance_unknown'",
    "UPDATE consent_records SET created_at='2023-01-01T01:00:00'",
    "UPDATE research_analysis_snapshots SET source_count=2",
    "UPDATE research_analysis_snapshot_links SET source_version='changed'",
    "DELETE FROM research_analysis_snapshot_links",
])
def test_unverifiable_snapshot_is_not_rewritten_as_withdrawn(workbench, incomplete):
    _, client, headers, connect, _ = workbench
    job, _ = _sample(client, headers, _snapshot(client, headers))
    with connect() as conn:
        artifact = _receipt(conn, job)
        conn.execute(incomplete)
        conn.commit()
    _hidden(client, headers, job, artifact)
    with connect() as conn:
        metadata = conn.execute(
            """SELECT metadata_json FROM audit_logs WHERE action='research_analysis_job_viewed'
               AND target_id=? ORDER BY sequence_no DESC LIMIT 1""", (job,),
        ).fetchone()[0]
        assert json.loads(metadata)["snapshot_check"].startswith("unverified")
        assert conn.execute("SELECT authorization_status FROM research_analysis_snapshots").fetchone()[0] == "active"
        assert conn.execute("SELECT status FROM research_analysis_jobs").fetchone()[0] == "succeeded"
        assert conn.execute("SELECT status FROM research_analysis_artifacts").fetchone()[0] == "active"
