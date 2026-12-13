"""Synthetic complaint, impact analysis, independent resolution and notice flow."""

from concurrent.futures import ThreadPoolExecutor
from threading import Barrier

import pytest

from test_task38_f12_quality_supervision import _app, _create_ready_case, _grant, _seed, _send_feedback


BASE = "/api/therapeutic-assessment"
ANALYSIS = {
    "severity": "low", "affected_scope": "single_case", "affected_participant_count": 1,
    "immediate_action": "核对合成记录", "evidence_refs": ["case:synthetic"],
}
REPORT = {
    "category": "complaint", "description": "合成说明甲", "requested_resolution": "记录异议",
}
RESOLUTION = {
    "expected_version": 2, "resolution_action": "no_change", "resolution_summary": "已记下不同意见。",
}


@pytest.fixture
def flow(tmp_path, monkeypatch):
    app = _app(tmp_path, monkeypatch)
    headers = _seed(app)
    client = app.test_client()
    _create_ready_case(client, headers)
    for actor, task in (("s-f12", "quality_incident_analysis"), ("a-f12", "quality_incident_resolution")):
        assert _grant(client, headers, actor, task, "grant-" + task).status_code == 201
    return app, headers


def _post(flow, actor, path, key, body):
    app, headers = flow
    return app.test_client().post(BASE + path, json=body, headers={**headers[actor], "Idempotency-Key": key})


def _report(flow, key="report", **changes):
    return _post(flow, "p-f12", f"/cases/{flow[1]['case_id']}/quality-incidents", key, {**REPORT, **changes})


def _analyze(flow, incident, key="analysis", **changes):
    return _post(flow, "s-f12", f"/quality/incidents/{incident}/impact-analysis", key,
                 {"expected_version": 1, "impact_analysis": {**ANALYSIS, **changes}})


def _resolve(flow, incident, key="resolved", **changes):
    return _post(flow, "a-f12", f"/quality/incidents/{incident}/resolve", key, {**RESOLUTION, **changes})


def _id(response):
    assert response.status_code in (200, 201)
    return response.get_json()["data"]["id"]


def _notice_count(flow, incident):
    from database import get_connection

    with flow[0].app_context(), get_connection() as conn:
        return conn.execute(
            "SELECT COUNT(*) FROM messages WHERE source_type = 'therapeutic_assessment_quality_incident' AND source_id = ?",
            (incident,),
        ).fetchone()[0]


def test_report_analysis_resolution_bind_actual_outcome(flow):
    first = _id(_report(flow))
    second = _id(_report(flow, "another-report"))
    assert first != second and _id(_report(flow)) == first
    assert _report(flow, description="合成说明乙").status_code == 409
    assert _id(_analyze(flow, first)) == _id(_analyze(flow, first)) == first
    assert _analyze(flow, first, immediate_action="另一个行动").status_code == 409
    assert _analyze(flow, second).status_code == 409
    assert _id(_resolve(flow, first)) == _id(_resolve(flow, first)) == first
    assert _resolve(flow, first, resolution_summary="另一个结果").status_code == 409
    assert _notice_count(flow, first) == 1 and _notice_count(flow, second) == 0


def test_complaint_without_target_does_not_confirm_a_withdrawal(flow):
    incident = _id(_report(flow))
    assert _id(_analyze(flow, incident)) == incident
    denied = _resolve(flow, incident, resolution_action="withdraw")
    assert denied.status_code == 409 and denied.get_json()["error"]["code"] == "invalid_state"
    assert _notice_count(flow, incident) == 0
    assert _id(_resolve(flow, incident)) == incident
    assert _notice_count(flow, incident) == 1


def test_impact_fields_reject_non_integer_or_missing_evidence(flow):
    incident = _id(_report(flow))
    for changes in (
        {"affected_participant_count": True}, {"affected_participant_count": 0},
        {"affected_participant_count": 1.5}, {"affected_participant_count": 100001},
        {"affected_scope": "  "}, {"immediate_action": " "}, {"evidence_refs": ["  "]},
    ):
        assert _analyze(flow, incident, **changes).status_code == 400
    assert _id(_analyze(flow, incident, affected_participant_count=100000)) == incident


def test_two_resolution_tabs_send_exactly_one_notice(flow):
    incident = _id(_report(flow))
    _id(_analyze(flow, incident))
    start = Barrier(2)

    def finish(index):
        start.wait(timeout=10)
        return _resolve(flow, incident, key=f"resolve-{index}")

    with ThreadPoolExecutor(max_workers=2) as pool:
        replies = list(pool.map(finish, (1, 2)))
    assert sorted(r.status_code for r in replies) == [200, 409]
    assert _notice_count(flow, incident) == 1


def test_withdrawn_feedback_is_not_rewritten_on_later_resolution(flow):
    app, headers = flow
    feedback = _send_feedback(app.test_client(), headers)
    first = _id(_report(flow, feedback_id=feedback["id"]))
    second = _id(_report(flow, key="second", feedback_id=feedback["id"]))
    from database import get_connection

    def state():
        with app.app_context(), get_connection() as conn:
            row = conn.execute(
                "SELECT status, lifecycle_version, withdrawal_reason FROM therapeutic_assessment_feedback_versions WHERE id = ?",
                (feedback["id"],),
            ).fetchone()
            return tuple(row)

    _id(_analyze(flow, first))
    _id(_resolve(flow, first, resolution_action="withdraw"))
    saved = state()
    assert saved[0] == "withdrawn"
    _id(_resolve(flow, first, resolution_action="withdraw"))
    _id(_analyze(flow, second, key="second-analysis"))
    _id(_resolve(flow, second, key="second-resolution", resolution_action="withdraw", resolution_summary="之前已撤回。"))
    assert state() == saved
    detail = app.test_client().get(f"{BASE}/cases/{headers['case_id']}", headers=headers["p-f12"])
    assert detail.status_code == 200
    assert detail.get_json()["data"]["feedback_versions"] == []
    with app.app_context(), get_connection() as conn:
        deliveries = conn.execute(
            "SELECT status FROM therapeutic_assessment_feedback_deliveries WHERE feedback_id = ?",
            (feedback["id"],),
        ).fetchall()
        assert deliveries and all(row["status"] == "withdrawn" for row in deliveries)
    assert _notice_count(flow, first) == _notice_count(flow, second) == 1
