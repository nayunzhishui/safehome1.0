"""The analysis router must not silently turn malformed requests into actions."""

import pytest

from test_task36_online_analysis_views import _catalog, _fresh_app, _job, _seed, _snapshot


BASE = "/api/research/analysis"


@pytest.fixture
def session(tmp_path, monkeypatch):
    app = _fresh_app(tmp_path, monkeypatch)
    with app.app_context():
        from database import get_connection

        client = app.test_client()
        headers = _seed(app)
        pipeline = _catalog(client, headers)["pipelines"][0]
        snapshot = _snapshot(client, headers)
        yield client, headers, get_connection, pipeline, snapshot


def test_non_objects_and_unparsed_bodies_never_claim_or_suspend(session):
    client, headers, connect, pipeline, snapshot = session
    job = _job(client, headers, snapshot, pipeline)
    url = f"{BASE}/jobs/{job}"
    admin = headers["admin-f14"]
    for path in ("claim", "suspend", "complete", "fail", "recover"):
        for body in ("[]", "false", "null", "[1]", "{"):
            response = client.post(f"{url}/{path}", headers=admin, data=body, content_type="application/json")
            assert response.status_code == 400, (path, body)
    with connect() as conn:
        assert conn.execute("SELECT status FROM research_analysis_jobs").fetchone()[0] == "queued"
        assert conn.execute("SELECT COUNT(*) FROM research_analysis_events").fetchone()[0] == 1
    assert client.post(url + "/claim", headers=admin).status_code == 200


def test_control_fields_must_have_their_declared_types(session):
    client, headers, connect, pipeline, snapshot = session
    job = _job(client, headers, snapshot, pipeline)
    url = f"{BASE}/jobs/{job}"
    admin = headers["admin-f14"]
    assert client.post(url + "/suspend", headers=admin, json={"reason_code": ["resource_disabled"]}).status_code == 400
    assert client.post(url + "/claim", headers=admin, json={"force_due": "false"}).status_code == 400
    assert client.post(url + "/claim", headers=admin, json={"force_due": False}).status_code == 200
    for code in (["worker_timeout"], True, "not a code", "x" * 65):
        assert client.post(url + "/fail", headers=admin, json={"error_code": code}).status_code == 400
    with connect() as conn:
        assert conn.execute("SELECT status FROM research_analysis_jobs").fetchone()[0] == "running"
    assert client.post(url + "/fail", headers=admin, json={"error_code": "worker_timeout"}).status_code == 200


def test_explicit_enqueue_cannot_coerce_synthetic_pipeline_arguments(session):
    client, headers, connect, pipeline, snapshot = session
    job = {
        "snapshot_id": snapshot,
        "analysis_type": pipeline["analysis_type"],
        "analysis_version": pipeline["analysis_version"],
        "resource_hash": pipeline["resource_hash"],
    }
    for key, values in {
        "synthetic_sample_size": (False, 0, 241, 4.5, "5", []),
        "minimum_count": (True, 0, 51, 4.5, "5"),
        "random_seed": (False, 2**31, -(2**31) - 1, "0"),
    }.items():
        for index, value in enumerate(values):
            response = client.post(
                BASE + "/jobs", headers={**headers["researcher-f14"], "Idempotency-Key": f"params-{key}-{index}"},
                json={**job, "parameters": {"synthetic_sample_size": 12, key: value}},
            )
            assert response.status_code == 400, (key, value)
    with connect() as conn:
        assert not conn.execute("SELECT id FROM research_analysis_jobs").fetchall()


def test_invalid_pagination_cannot_silently_repeat_the_first_page(session):
    client, headers, _, _, _ = session
    for query in ("offset=first", "offset=0.5", "limit=2.5"):
        response = client.get(BASE + "/jobs?" + query, headers=headers["researcher-f14"])
        assert response.status_code == 400
    assert client.get(BASE + "/jobs?offset=0", headers=headers["researcher-f14"]).status_code == 200
