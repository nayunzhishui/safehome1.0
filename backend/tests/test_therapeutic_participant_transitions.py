"""Ordinary participant writes share one exit rule; safety remains independent."""

from concurrent.futures import ThreadPoolExecutor
from threading import Barrier

import pytest

from test_task38_f04_question_quality import _app, _case, _seed


@pytest.fixture
def case_flow(tmp_path, monkeypatch):
    app = _app(tmp_path, monkeypatch)
    headers = _seed(app)
    case = _case(app.test_client(), headers)
    return app, headers, case, f"/api/therapeutic-assessment/cases/{case['id']}"


def _disagree(client, headers, path, key="disagree", note="这与我的感觉不一样", **extra):
    return client.post(
        path + "/disagree", json={"note": note, **extra},
        headers={**headers, "Idempotency-Key": key},
    )


def test_retry_cannot_repeat_or_rewrite_disagreement(case_flow):
    app, headers, case, path = case_flow
    client = app.test_client()
    first = _disagree(client, headers, path).get_json()["data"]
    assert first["version"] == case["version"] + 1
    assert _disagree(client, headers, path).get_json()["data"] == first
    assert _disagree(client, headers, path, note="这与我的感受不一样").status_code == 409
    assert _disagree(client, headers, path, expected_version=first["version"]).status_code == 409
    assert _disagree(client, headers, path, key="new", note="另一个原因").status_code == 200
    assert _disagree(client, headers, path).status_code == 409


def test_exit_keeps_optional_version_but_bad_versions_are_not_coerced(case_flow):
    app, headers, case, path = case_flow
    client = app.test_client()
    for i, invalid in enumerate(("missing", False, True, 1.5, [])):
        assert _disagree(client, headers, path, key=f"invalid-{i}", expected_version=invalid).status_code == 400
    response = client.post(path + "/withdraw", headers={**headers, "Idempotency-Key": "exit"}, json={})
    assert response.status_code == 200
    assert response.get_json()["data"]["version"] == case["version"] + 1
    assert _disagree(client, headers, path).status_code == 409


@pytest.mark.parametrize("state", ["workflow_state = 'withdrawn'", "withdrawn_at = created_at"])
def test_no_new_disagreement_or_scope_after_any_exit(case_flow, state):
    app, headers, case, path = case_flow
    client = app.test_client()
    with app.app_context():
        from database import get_connection

        with get_connection() as conn:
            conn.execute(f"UPDATE therapeutic_assessment_cases SET {state} WHERE id = ?", (case["id"],))
            conn.commit()
    scope = client.patch(
        path + "/scope",
        headers={**headers, "Idempotency-Key": "new-scope"},
        json={"shared_scope": ["question"], "expected_version": case["version"]},
    )
    assert scope.status_code == 409
    assert _disagree(client, headers, path).status_code == 409


def test_same_key_concurrent_disagreement_returns_exactly_one_transition(case_flow):
    app, headers, case, path = case_flow
    barrier = Barrier(2, timeout=10)

    def submit(_):
        with app.test_client() as client:
            barrier.wait()
            response = _disagree(client, headers, path)
            assert response.status_code == 200
            return response.get_json()["data"]

    with ThreadPoolExecutor(max_workers=2) as pool:
        one, two = pool.map(submit, (1, 2))
    assert one == two
    assert one["version"] == case["version"] + 1
    with app.app_context():
        from database import get_connection

        with get_connection() as conn:
            row = conn.execute(
                "SELECT COUNT(*) AS n FROM therapeutic_assessment_events WHERE case_id = ? AND action = 'disagree'",
                (case["id"],),
            ).fetchone()
            assert row["n"] == 1


def test_participant_edit_payloads_require_json_objects(case_flow):
    app, headers, case, path = case_flow
    client = app.test_client()
    for i, (method, endpoint) in enumerate((
        (client.post, "/disagree"), (client.patch, "/scope"), (client.put, "/participant-drafts/issue"),
    )):
        result = method(path + endpoint, headers={**headers, "Idempotency-Key": f"bad-{i}"}, json=["note"])
        assert result.status_code == 400
