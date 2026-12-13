"""A corrupt synthetic benchmark cannot be reviewed as a verified artifact."""

import hashlib
import json

import pytest

from test_task29_offline_benchmarks import _actors, _fresh_app


RUNS = "/api/research/benchmarks/runs"


@pytest.fixture
def history(tmp_path, monkeypatch):
    app = _fresh_app(tmp_path, monkeypatch)
    client = app.test_client()
    roles = _actors(app)
    first, second = (
        client.post(RUNS + "/network", headers=roles[user]).get_json()["data"]
        for user in ("researcher-a", "researcher-b")
    )
    return app, client, roles, first, second


def _runs(client, headers):
    result = client.get(RUNS, headers=headers)
    assert result.status_code == 200
    return result.get_json()["data"]


def _change(app, run, **changes):
    with app.app_context():
        from database import get_connection

        with get_connection() as conn:
            fields = ", ".join(f"{field} = ?" for field in changes)
            conn.execute(
                f"UPDATE offline_benchmark_runs SET {fields} WHERE id = ?",
                (*changes.values(), run["id"]),
            )
            conn.commit()


@pytest.mark.parametrize("change", [
    {"metrics_json": "unreadable"},
    {"parameters_json": "[]"},
    {"artifact_hash": "0" * 64},
    {"raw_text_included": 1},
    {"production_replacement_allowed": 1},
    {"dataset_card_id": "other"},
])
def test_invalid_record_is_withheld_without_breaking_other_rows(history, change):
    app, client, roles, first, second = history
    _change(app, second, **change)
    result = _runs(client, roles["supervisor-a"])
    assert result["items"] == [first]
    assert result["count"] == 1
    assert result["counts"]["integrity_withheld"] == 1
    own = _runs(client, roles["researcher-a"])
    assert own["items"] == [first]
    assert own["counts"]["integrity_withheld"] == 0
    assert _runs(client, roles["researcher-b"])["items"] == []


def test_review_rechecks_digest_before_recording_decision(history):
    app, client, roles, first, second = history
    fields = {"decision": "engineering_reviewed", "evidence_path": "evidence/engineering.md"}
    url = f"{RUNS}/{second['id']}/reviews"
    _change(app, second, metrics_json=json.dumps({**second["metrics"], "suppressed": True}))
    response = client.post(url, headers=roles["supervisor-a"], json=fields)
    assert response.status_code == 503
    assert response.get_json()["error"]["code"] == "benchmark_content_invalid"
    with app.app_context():
        from database import get_connection

        with get_connection() as conn:
            assert conn.execute("SELECT COUNT(*) AS n FROM offline_benchmark_reviews").fetchone()["n"] == 0
            assert conn.execute("SELECT COUNT(*) AS n FROM offline_benchmark_runs").fetchone()["n"] == 2
    ok = client.post(f"{RUNS}/{first['id']}/reviews", headers=roles["supervisor-a"], json=fields)
    assert ok.status_code == 200 and ok.get_json()["data"]["production_replacement_allowed"] is False


def test_legacy_report_is_not_regraded_or_mutated(history):
    app, client, roles, first, second = history
    metrics = {"passed": True, "failed_cases": []}
    parameters = {"random_seed": 29, "weight_distance": "1/weight", "thresholds": [0.0, 0.5]}
    body = {
        "type": "network_algorithms", "metrics": metrics,
        "parameters": parameters, "algorithm": first["algorithm_version"],
    }
    encoded = json.dumps(body, ensure_ascii=False, sort_keys=True, separators=(",", ":")).encode()
    digest = hashlib.sha256(encoded).hexdigest()
    _change(
        app, first, benchmark_type=body["type"], metrics_json=json.dumps(metrics),
        parameters_json=json.dumps(parameters), artifact_hash=digest, status="engineering_threshold_passed",
    )
    old = _runs(client, roles["researcher-a"])["items"][0]
    assert old["artifact_hash"] == digest
    assert old["metrics"] == metrics and old["status"] == "engineering_threshold_passed"
