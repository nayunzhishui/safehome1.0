"""Quality checks keep a single, current-authority receipt per human action."""

from concurrent.futures import ThreadPoolExecutor
from threading import Barrier

import pytest

from test_task38_f12_quality_supervision import (
    _app, _create_ready_case, _dimensions, _grant, _seed, _send_feedback,
)


BASE = "/api/therapeutic-assessment"
REVIEWS = BASE + "/quality/reviews"


def _header(headers, key):
    return {**headers["a-f12"], "Idempotency-Key": key}


@pytest.fixture
def queue(tmp_path, monkeypatch):
    app = _app(tmp_path, monkeypatch)
    headers = _seed(app)
    client = app.test_client()
    _create_ready_case(client, headers)
    _send_feedback(client, headers)
    grant = _grant(client, headers, "a-f12", "quality_review", "grant-quality")
    assert grant.status_code == 201
    item = client.get(REVIEWS, headers=headers["a-f12"]).get_json()["data"]["items"][0]
    return app, client, headers, grant.get_json()["data"], f"{REVIEWS}/{item['id']}"


def _remediation():
    return {
        "expected_version": 2, "dimensions": _dimensions(concern=True),
        "decision": "remediation_required", "remediation_summary": "补充合成依据",
    }


def _claim(client, headers, url):
    return client.post(url + "/claim", headers=_header(headers, "claim"), json={"expected_version": 1})


def test_completion_replays_its_own_incident_and_requires_current_grant(queue):
    app, client, headers, grant, url = queue
    assert _claim(client, headers, url).status_code == 200
    assert _claim(client, headers, url).status_code == 200

    def complete(body, key="complete"):
        return client.post(url + "/complete", headers=_header(headers, key), json=body)

    original = complete(_remediation())
    assert original.status_code == 200
    incident = original.get_json()["data"]["incident_id"]
    assert incident and complete(_remediation()).get_json()["data"].get("incident_id") == incident
    altered = _remediation()
    altered["dimensions"]["language"]["note"] = "核对不同合成依据"
    for conflict in (
        complete(altered), complete(_remediation(), "claim"),
        complete(dict(_remediation(), remediation_summary="另一个方向")),
        complete(dict(_remediation(), expected_version=1)),
    ):
        assert conflict.status_code == 409
        assert conflict.get_json()["error"]["code"] == "idempotency_conflict"
    revoked = client.patch(
        f"{BASE}/competency/authorizations/{grant['id']}/revoke",
        headers=_header(headers, "revoke"),
        json={"expected_version": grant["version"], "reason": "合成到期"},
    )
    assert revoked.status_code == 200
    assert _claim(client, headers, url).status_code == complete(_remediation()).status_code == 403
    from database import get_connection

    with app.app_context(), get_connection() as conn:
        assert conn.execute("SELECT COUNT(*) FROM therapeutic_assessment_quality_incidents").fetchone()[0] == 1
        logs = conn.execute("SELECT metadata_json FROM therapeutic_assessment_quality_events").fetchall()
        assert len(logs) == 2 and all("合成依据" not in row["metadata_json"] for row in logs)


def test_non_integer_version_and_invalid_form_do_not_claim(queue):
    _, client, headers, _, url = queue
    for body in ({"expected_version": True}, {"expected_version": 1.8}, {"expected_version": {}}, [{}]):
        invalid = client.post(url + "/claim", headers=_header(headers, "claim"), json=body)
        assert invalid.status_code == 400
    assert _claim(client, headers, url).status_code == 200
    invalid = _remediation()
    invalid["dimensions"]["language"]["note"] = "字" * 1001
    assert client.post(url + "/complete", headers=_header(headers, "complete"), json=invalid).status_code == 400
    assert client.post(url + "/complete", headers=_header(headers, "complete"), json=_remediation()).status_code == 200


def test_two_tabs_only_complete_once(queue):
    app, client, headers, _, url = queue
    assert _claim(client, headers, url).status_code == 200
    start = Barrier(2)

    def complete(tab):
        worker = app.test_client()
        start.wait(timeout=10)
        return worker.post(url + "/complete", headers=_header(headers, f"tab-{tab}"), json=_remediation())

    with ThreadPoolExecutor(max_workers=2) as pool:
        replies = list(pool.map(complete, (1, 2)))
    assert sorted(r.status_code for r in replies) == [200, 409]
    from database import get_connection

    with app.app_context(), get_connection() as conn:
        assert conn.execute("SELECT COUNT(*) FROM therapeutic_assessment_quality_incidents").fetchone()[0] == 1
        assert conn.execute(
            "SELECT COUNT(*) FROM therapeutic_assessment_quality_events WHERE action = 'completed'"
        ).fetchone()[0] == 1
