"""Contract and state transitions for scoped research analysis jobs."""
import importlib
from concurrent.futures import ThreadPoolExecutor
from threading import Barrier

import pytest

from test_task36_research_analysis_jobs import SHA, _fresh_app, _seed, _snapshot


BASE = "/api/research/analysis"
JOB = {
    "analysis_type": "affect_aggregate", "analysis_version": "v1",
    "resource_hash": SHA, "max_attempts": 2, "parameters": {"window_days": 14, "include_unknown": True},
}


@pytest.fixture
def context(tmp_path, monkeypatch):
    app = _fresh_app(tmp_path, monkeypatch)
    with app.app_context():
        client, headers = app.test_client(), _seed(app)
        snapshot = _snapshot(client, headers).get_json()["data"]
        yield client, headers, snapshot["id"], importlib.import_module("database")


def _enqueue(context, key="initial-key", **overrides):
    client, headers, snapshot_id, _ = context
    return client.post(
        f"{BASE}/jobs", headers={**headers["researcher-f13"], "Idempotency-Key": key},
        json={**JOB, "snapshot_id": snapshot_id, **overrides},
    )


def test_retry_identity_binds_snapshot_analysis_parameters_and_policy(context):
    client, headers, _, db = context
    job = _enqueue(context).get_json()["data"]
    same = _enqueue(context, resource_hash=SHA.upper(), parameters={"include_unknown": True, "window_days": 14})
    assert same.status_code == 200 and same.get_json()["data"]["id"] == job["id"]
    other = _snapshot(client, headers).get_json()["data"]["id"]
    for changes in (
        {"snapshot_id": other}, {"analysis_type": "semantic_network"}, {"analysis_version": "v2"},
        {"resource_hash": "b" * 64}, {"parameters": {"window_days": 30}}, {"max_attempts": 3},
    ):
        response = _enqueue(context, **changes)
        assert response.status_code == 409
        assert response.get_json()["error"]["code"] == "idempotency_conflict"
    with db.get_connection() as conn:
        assert conn.execute("SELECT COUNT(*) FROM research_analysis_jobs").fetchone()[0] == 1
        assert conn.execute("SELECT COUNT(*) FROM research_analysis_events").fetchone()[0] == 1


def test_invalid_input_returns_validation_errors_before_mutation(context):
    client, headers, _, db = context
    ref = {"source_type": "emotion_diary", "source_id": "test-ref", "source_hash": SHA}
    payload = {
        "participant_user_id": "parent-f13", "enrollment_id": "enrollment-f13",
        "purpose_code": "affect_research", "source_refs": [ref],
    }
    for changes in (
        {"expires_in_days": 0}, {"expires_in_days": "unknown"}, {"expires_in_days": True},
        {"source_refs": [ref, ref]}, {"source_refs": [{**ref, "source_hash": "x" * 64}]},
    ):
        response = client.post(f"{BASE}/snapshots", headers=headers["researcher-f13"], json={**payload, **changes})
        assert response.status_code == 400 and response.get_json()["error"]["code"] == "validation_error"
    for index, changes in enumerate((
        {"max_attempts": 0}, {"max_attempts": False}, {"max_attempts": 1.5}, {"max_attempts": "invalid"},
        {"parameters": ["window_days"]}, {"parameters": []}, {"resource_hash": "x" * 64},
    )):
        response = _enqueue(context, key=f"bad-{index}", **changes)
        assert response.status_code == 400 and response.get_json()["error"]["code"] == "validation_error"
    with db.get_connection() as conn:
        assert conn.execute("SELECT COUNT(*) FROM research_analysis_snapshots").fetchone()[0] == 1
        assert conn.execute("SELECT COUNT(*) FROM research_analysis_jobs").fetchone()[0] == 0


def test_invalid_lease_does_not_start_job(context):
    client, headers, _, db = context
    job = _enqueue(context).get_json()["data"]
    for value in ("invalid", True, 1.5):
        reply = client.post(f"{BASE}/jobs/{job['id']}/claim", headers=headers["admin-f13"], json={"lease_seconds": value})
        assert reply.status_code == 400 and reply.get_json()["error"]["code"] == "validation_error"
    with db.get_connection() as conn:
        assert conn.execute("SELECT status FROM research_analysis_jobs").fetchone()[0] == "queued"


def _claim(context):
    client, headers, _, _ = context
    job = _enqueue(context).get_json()["data"]
    url = f"{BASE}/jobs/{job['id']}"
    assert client.post(url + "/claim", headers=headers["admin-f13"], json={}).status_code == 200
    return url


def test_expired_running_snapshot_releases_lease_and_stays_expired(context):
    client, headers, _, db = context
    url = _claim(context)
    with db.get_connection() as conn:
        conn.execute("UPDATE research_analysis_snapshots SET expires_at = '2000-01-01T00:00:00+00:00'")
        conn.commit()
    item = client.get(url, headers=headers["researcher-f13"]).get_json()["data"]
    assert item["status"] == "expired" and not item["lease_expires_at"]
    assert client.post(url + "/fail", headers=headers["admin-f13"], json={}).status_code == 409
    with db.get_connection() as conn:
        record = conn.execute("SELECT status, lease_owner FROM research_analysis_jobs").fetchone()
        assert record["status"] == "expired" and record["lease_owner"] is None


def test_expired_worker_cannot_set_failed_before_reclaim(context):
    client, headers, _, db = context
    url = _claim(context)
    with db.get_connection() as conn:
        conn.execute("UPDATE research_analysis_jobs SET lease_expires_at = '2000-01-01T00:00:00+00:00'")
        conn.commit()
    response = client.post(url + "/fail", headers=headers["admin-f13"], json={})
    assert response.status_code == 409 and response.get_json()["error"]["code"] == "job_lease_conflict"
    assert client.post(url + "/claim", headers=headers["admin-f13"], json={}).status_code == 200
    with db.get_connection() as conn:
        assert conn.execute("SELECT attempt_count FROM research_analysis_jobs").fetchone()[0] == 0
        assert conn.execute("SELECT COUNT(*) FROM research_analysis_events WHERE action='reclaim'").fetchone()[0] == 1


@pytest.mark.parametrize("action", ["fail", "cancel", "suspend"])
def test_late_transition_does_not_overwrite_a_newer_state(context, monkeypatch, action):
    client, headers, _, db = context
    url = _claim(context)
    service = importlib.import_module("services.research_analysis_service")
    load_job = service._job
    changed = []

    def intervening_update(conn, job_id):
        item = load_job(conn, job_id)
        if not changed:
            with db.get_connection() as other:
                other.execute(
                    """UPDATE research_analysis_jobs SET status='canceled', lease_owner=NULL,
                       lease_expires_at=NULL, updated_at=? WHERE id=?""", (db.now_iso(), job_id),
                )
                other.commit()
            changed.append(job_id)
        return item

    monkeypatch.setattr(service, "_job", intervening_update)
    response = client.post(url + "/" + action, headers=headers["admin-f13"], json={})
    assert response.status_code == 409
    with db.get_connection() as conn:
        assert conn.execute("SELECT status FROM research_analysis_jobs").fetchone()[0] == "canceled"
        assert conn.execute("SELECT COUNT(*) FROM research_analysis_events WHERE action=?", (action,)).fetchone()[0] == 0


def test_cancel_during_synthetic_completion_leaves_no_artifact(tmp_path, monkeypatch):
    import test_task36_online_analysis_views as online

    app = online._fresh_app(tmp_path, monkeypatch)
    headers = online._seed(app)
    client = app.test_client()
    pipeline = online._catalog(client, headers)["pipelines"][0]
    job_id = online._job(client, headers, online._snapshot(client, headers), pipeline)
    db = importlib.import_module("database")
    service = importlib.import_module("services.research_analysis_service")
    validate = service.validate_completion_manifest

    def cancel_after_verification(conn, **kwargs):
        proof = validate(conn, **kwargs)
        with db.get_connection() as other:
            other.execute(
                """UPDATE research_analysis_jobs SET status='canceled', lease_owner=NULL,
                   lease_expires_at=NULL, updated_at=? WHERE id=?""", (db.now_iso(), job_id),
            )
            other.commit()
        return proof

    monkeypatch.setattr(service, "validate_completion_manifest", cancel_after_verification)
    response = client.post(f"{BASE}/jobs/{job_id}/execute-synthetic", headers=headers["admin-f14"])
    assert response.status_code == 409
    with app.app_context(), db.get_connection() as conn:
        assert conn.execute("SELECT status FROM research_analysis_jobs WHERE id=?", (job_id,)).fetchone()[0] == "canceled"
        assert conn.execute("SELECT COUNT(*) FROM research_analysis_artifacts WHERE job_id=?", (job_id,)).fetchone()[0] == 0
        assert conn.execute("SELECT status FROM research_execution_manifests WHERE job_id=?", (job_id,)).fetchone()[0] == "failed"


def test_job_limits_and_filtered_status_tabs(context):
    client, headers, _, db = context
    assert _enqueue(context, key="x" * 192).status_code == 400
    assert _enqueue(context, analysis_version="v" * 192).status_code == 400
    assert _enqueue(context, analysis_version=["v1"]).status_code == 400
    assert _enqueue(context, key="x" * 191, analysis_version="v" * 191).status_code == 201
    ids = [_enqueue(context, key=f"entry-{i}", analysis_version="Pilot_A").get_json()["data"]["id"]
           for i in range(3)]
    assert _enqueue(context, key="other", analysis_type="semantic_network", analysis_version="Pilot_A").status_code == 201
    assert _enqueue(context, key="literal", analysis_version="PilotXA").status_code == 201
    researcher = headers["researcher-f13"]
    assert client.post(f"{BASE}/jobs/{ids[0]}/cancel", headers=researcher).status_code == 200
    with db.get_connection() as conn:
        conn.execute("UPDATE research_analysis_jobs SET created_at='2026-01-01T00:00:00+00:00'")
        conn.commit()
    params = {"pipeline": "affect_aggregate", "status": "queued", "q": "pilot_a", "limit": 1, "offset": 1}
    data = client.get(BASE + "/jobs", headers=researcher, query_string=params).get_json()["data"]
    assert [item["id"] for item in data["items"]] == [min(ids[1:])]
    assert data["total"] == 2 and data["counts"]["total"] == 3 and data["counts"]["canceled"] == 1
    for key, value in (("pipeline", "other"), ("status", "other"), ("q", "z" * 101),
                       ("offset", -1), ("offset", 10001), ("limit", 0), ("limit", 201)):
        assert client.get(BASE + "/jobs", headers=researcher, query_string={key: value}).status_code == 400


def test_quick_retry_reuses_job_snapshot_and_execution(context):
    client, headers, _, db = context

    def quick(key, **changes):
        return client.post(
            BASE + "/quick-synthetic", headers={**headers["researcher-f13"], "Idempotency-Key": key},
            json={"analysis_type": "affect_aggregate", **changes},
        )

    assert quick("k" * 192).status_code == 400
    assert _enqueue(context, key="regular").status_code == 201
    assert quick("regular").status_code == 409
    first = quick("stable-key")
    replay = quick("stable-key", random_seed=0)
    assert first.status_code == 201 and replay.status_code == 200
    assert first.get_json()["data"]["job"]["id"] == replay.get_json()["data"]["job"]["id"]
    assert quick("stable-key", random_seed=1).status_code == 409
    with db.get_connection() as conn:
        assert conn.execute("SELECT COUNT(*) FROM research_analysis_snapshots").fetchone()[0] == 2
        assert conn.execute("SELECT COUNT(*) FROM research_analysis_jobs").fetchone()[0] == 2
        assert conn.execute("SELECT COUNT(*) FROM research_analysis_artifacts").fetchone()[0] == 1
        assert conn.execute("SELECT COUNT(*) FROM research_analysis_events WHERE action='claim'").fetchone()[0] == 1


def test_concurrent_artifact_deletes_are_a_single_audited_transition(context):
    client, headers, _, db = context
    result = client.post(BASE + "/quick-synthetic", headers=headers["researcher-f13"],
                         json={"analysis_type": "affect_aggregate"})
    artifact_id = result.get_json()["data"]["job"]["result_artifact_id"]
    start = Barrier(2)

    def delete(reason):
        with client.application.test_client() as local:
            start.wait(timeout=5)
            response = local.delete(f"{BASE}/artifacts/{artifact_id}", headers=headers["admin-f13"],
                                    json={"reason_code": reason})
            assert response.status_code == 200
            return reason, response.get_json()["data"]

    with ThreadPoolExecutor(max_workers=2) as pool:
        outputs = list(pool.map(delete, ("correction", "model_retired")))
    assert sorted(data.get("idempotent", False) for _, data in outputs) == [False, True]
    assert {data["status"] for _, data in outputs} == {"deleted"}
    winner = next(reason for reason, data in outputs if not data.get("idempotent"))
    with db.get_connection() as conn:
        row = conn.execute("SELECT * FROM research_analysis_artifacts WHERE id=?", (artifact_id,)).fetchone()
        assert row["metrics_json"] == "{}" and row["deletion_reason_code"] == winner
        assert all(data["deleted_at"] == row["deleted_at"] for _, data in outputs)
        assert conn.execute(
            "SELECT COUNT(*) FROM audit_logs WHERE action='research_analysis_artifact_deleted'"
        ).fetchone()[0] == 1
