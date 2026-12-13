"""F06: participant drafts remain versioned, participant-owned and retry-safe."""

from concurrent.futures import ThreadPoolExecutor
from threading import Barrier

import pytest

from test_task38_f06_participant_flow import _app, _case, _save, _seed


@pytest.fixture
def flow(tmp_path, monkeypatch):
    app = _app(tmp_path, monkeypatch)
    headers = _seed(app)["p1-f06"]
    case = _case(app.test_client(), headers)
    return app, headers, case["id"]


def _counts(app):
    with app.app_context():
        from database import get_connection

        with get_connection() as conn:
            events = conn.execute(
                "SELECT COUNT(*) AS n FROM therapeutic_assessment_participant_draft_events"
            ).fetchone()["n"]
            saves = conn.execute(
                "SELECT COUNT(*) AS n FROM audit_logs WHERE action = 'therapeutic_assessment_draft_saved'"
            ).fetchone()["n"]
            return events, saves


def test_replay_binds_step_body_version_and_action_not_clock(flow):
    app, headers, case_id = flow
    client = app.test_client()
    url = f"/api/therapeutic-assessment/cases/{case_id}/participant-drafts/issue"
    key = "retry-draft"
    first = _save(client, headers, case_id, "issue", 0, key, True)
    assert first.status_code == 200
    request = {"expected_version": 0, "payload": {"selected": "", "value": True}}

    def retry(**changes):
        return client.put(url, headers={**headers, "Idempotency-Key": key}, json={**request, **changes})

    assert retry(client_updated_at="2026-12-12T09:00:00Z").get_json()["data"] == first.get_json()["data"]
    assert retry(expected_version=1).status_code == 409
    assert retry(status="discarded").status_code == 409
    assert retry(payload={"selected": "", "value": 1}).status_code == 409
    assert _save(client, headers, case_id, "summary", 0, key).status_code == 409
    assert _save(client, headers, case_id, "issue", 1, "next-draft", "第二版").status_code == 200
    replay = retry().get_json()["data"]
    assert replay["payload"]["value"] == "第二版"
    assert replay["version"] == 2
    assert not {"action", "result_version", "idempotency_key"}.intersection(replay)
    assert retry(status="discarded").status_code == 409
    assert _counts(app) == (2, 2)


def test_draft_rejects_non_versions_and_non_json_numbers(flow):
    app, headers, case_id = flow
    client = app.test_client()
    for version in (False, True, -1, "0"):
        assert _save(client, headers, case_id, "issue", version, "draft-invalid").status_code == 400
    for number in (float("nan"), float("inf"), float("-inf")):
        assert _save(client, headers, case_id, "issue", 0, "numeric", [number]).status_code == 400
    assert _counts(app) == (0, 0)


@pytest.mark.parametrize("change", ["workflow_state = 'withdrawn'", "withdrawn_at = created_at"])
def test_draft_cannot_resume_after_exit_even_with_older_status_fields(flow, change):
    app, headers, case_id = flow
    client = app.test_client()
    assert _save(client, headers, case_id, "issue", 0, "draft-first").status_code == 200
    with app.app_context():
        from database import get_connection

        with get_connection() as conn:
            conn.execute(f"UPDATE therapeutic_assessment_cases SET {change} WHERE id = ?", (case_id,))
            conn.commit()
    assert _save(client, headers, case_id, "issue", 1, "draft-next").status_code == 409
    assert _save(client, headers, case_id, "issue", 0, "draft-first").status_code == 409
    assert _counts(app) == (1, 1)


@pytest.mark.parametrize("shared_key", [False, True])
def test_two_devices_compete_for_first_save(flow, shared_key):
    app, headers, case_id = flow
    barrier = Barrier(2, timeout=10)

    def put(device):
        with app.test_client() as client:
            barrier.wait()
            key = "draft-shared" if shared_key else f"draft-{device}"
            return _save(client, headers, case_id, "issue", 0, key).status_code

    with ThreadPoolExecutor(max_workers=2) as pool:
        codes = sorted(pool.map(put, ("one", "two")))
    assert codes == ([200, 200] if shared_key else [200, 409])
    assert _counts(app) == (1, 1)
