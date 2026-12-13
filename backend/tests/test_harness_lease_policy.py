"""Only a newly dispatched harness job receives the Task37 lease policy."""

from datetime import datetime, timedelta

import pytest

from test_reliable_job_submission import COMPUTATION, DIRECT, HARNESS, JOBS, _setup


@pytest.mark.parametrize("capability", ["affective_computing", "social_network_analysis", "participant_ai_qa"])
def test_harness_budget_is_bound_at_enqueue_and_applies_to_shared_claim(tmp_path, monkeypatch, capability):
    app, headers = _setup(tmp_path, monkeypatch)
    client = app.test_client()
    body = {**COMPUTATION, "capability": capability, "max_attempts": 5}
    invalid = client.post(HARNESS + "/jobs", headers=headers, json={**body, "max_attempts": 6})
    assert invalid.status_code == 400
    assert invalid.get_json()["error"]["code"] == "resource_limit_exceeded"
    for duration in (30, 900, None):
        source = {**body, "idempotency_key": f"approved-{duration}"}
        created = client.post(HARNESS + "/jobs", headers=headers, json=source)
        assert created.status_code == 201
        job = created.get_json()["data"]
        assert job["max_attempts"] == 5
        path = f"{JOBS}/{job['id']}/claim"
        for outside in (29, 901):
            result = client.post(path, headers=headers, json={"lease_seconds": outside})
            assert result.status_code == 400
            assert result.get_json()["error"]["code"] == "validation_error"
        request = {} if duration is None else {"lease_seconds": duration}
        leased = client.post(path, headers=headers, json=request)
        assert leased.status_code == 200
        receipt = leased.get_json()["data"]
        assert datetime.fromisoformat(receipt["lease_expires_at"]) - datetime.fromisoformat(
            receipt["updated_at"]
        ) == timedelta(seconds=duration or 300)


def test_generic_and_unmarked_legacy_jobs_keep_original_lease_range(tmp_path, monkeypatch):
    app, headers = _setup(tmp_path, monkeypatch)
    client = app.test_client()
    generic = client.post(JOBS, headers=headers, json={**DIRECT, "max_attempts": 10})
    assert generic.status_code == 201
    older = client.post(
        HARNESS + "/jobs", headers=headers, json={**COMPUTATION, "idempotency_key": "older-job"}
    )
    assert older.status_code == 201
    legacy_id = older.get_json()["data"]["id"]
    with app.app_context():
        from database import get_connection

        with get_connection() as conn:
            conn.execute(
                "UPDATE reliable_job_actions SET metadata_json = '{}' WHERE job_id = ? AND action = 'enqueue'",
                (legacy_id,),
            )
            conn.commit()
    replay = client.post(
        HARNESS + "/jobs", headers=headers, json={**COMPUTATION, "idempotency_key": "older-job"}
    )
    assert replay.status_code == 200
    for job in (generic.get_json()["data"]["id"], legacy_id):
        response = client.post(f"{JOBS}/{job}/claim", headers=headers, json={"lease_seconds": 3600})
        assert response.status_code == 200
        item = response.get_json()["data"]
        assert datetime.fromisoformat(item["lease_expires_at"]) - datetime.fromisoformat(
            item["updated_at"]
        ) == timedelta(hours=1)


def test_enqueue_policy_cannot_be_set_by_clients_and_corrupt_markers_do_not_widen_scope(tmp_path, monkeypatch):
    app, headers = _setup(tmp_path, monkeypatch)
    client = app.test_client()
    for url, body in ((JOBS, DIRECT), (HARNESS + "/jobs", COMPUTATION)):
        response = client.post(url, headers=headers, json={**body, "metadata": {"lease_seconds_max": 3600}})
        assert response.status_code == 400
    response = client.post(HARNESS + "/jobs", headers=headers, json=COMPUTATION)
    assert response.status_code == 201
    job_id = response.get_json()["data"]["id"]
    from database import get_connection, json_dumps, json_loads

    with app.app_context(), get_connection() as conn:
        metadata = json_loads(conn.execute(
            "SELECT metadata_json FROM reliable_job_actions WHERE action='enqueue' AND job_id = ?", (job_id,)
        ).fetchone()[0], {})
        assert metadata["execution_contract"] == "safehome.task37.execution-harness.v1"
        assert metadata["lease_seconds_min"] == 30 and metadata["lease_seconds_max"] == 900
        for invalid in (
            None, [], {**metadata, "lease_seconds_min": False}, {**metadata, "lease_seconds_max": 3600},
            {**metadata, "job_type": "other"}, {**metadata, "execution_contract": "unknown"},
        ):
            conn.execute(
                "UPDATE reliable_job_actions SET metadata_json = ? WHERE job_id = ? AND action='enqueue'",
                ("broken-json" if invalid is None else json_dumps(invalid), job_id),
            )
            conn.commit()
            blocked = client.post(f"{JOBS}/{job_id}/claim", headers=headers, json={"lease_seconds": 300})
            assert blocked.status_code == 409
            assert blocked.get_json()["error"]["code"] == "job_state_conflict"
