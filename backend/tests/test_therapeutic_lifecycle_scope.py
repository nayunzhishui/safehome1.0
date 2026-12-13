"""B04: case history and aggregate counts share the same audience and case identity."""
import pytest

from test_task37_b04_feedback_lifecycle import _app, _draft_review_send, _feedback_payload, _ready_case, _seed


API = "/api/therapeutic-assessment"


@pytest.fixture
def flow(tmp_path, monkeypatch):
    app = _app(tmp_path, monkeypatch)
    headers = _seed(app)
    client = app.test_client()
    return client, headers, _ready_case(client, headers)


def _history(flow, who="p-b04"):
    client, headers, case = flow
    response = client.get(f"{API}/cases/{case}/lifecycle", headers=headers[who])
    assert response.status_code == 200
    return response.get_json()["data"]


def _metrics(flow, who="s-b04"):
    client, headers, _ = flow
    response = client.get(API + "/lifecycle/metrics", headers=headers[who])
    assert response.status_code == 200
    return response.get_json()["data"]


def _second_case(flow):
    client, headers, _ = flow
    created = client.post(
        API + "/cases", headers={**headers["p2-b04"], "Idempotency-Key": "another"},
        json={"assessment_question": "第二个合成问题", "shared_scope": ["question"], "consent": True},
    )
    assert created.status_code == 201
    return created.get_json()["data"]["id"]


def test_participant_lifecycle_does_not_publish_an_internal_draft(flow):
    client, headers, case = flow
    draft = client.post(
        f"{API}/cases/{case}/feedback-versions",
        headers={**headers["r-b04"], "Idempotency-Key": "internal-draft"},
        json={**_feedback_payload(), "letter_title": "内部待核标题", "evidence": ["synthetic:internal-note"]},
    )
    assert draft.status_code == 201
    staff = _history(flow, "r-b04")
    assert staff["feedback_versions"][0]["evidence"] == ["synthetic:internal-note"]
    own = _history(flow)
    assert own["feedback_versions"] == [] and own["metrics"]["process_quality"]["feedback_version_count"] == 0
    assert "internal-draft" not in str(own) and "内部待核标题" not in str(own)
    assert all(event["actor_id"] == "p-b04" for event in own["events"])
    assert "risk_level" not in str(own)


def test_chunked_totals_do_not_drop_the_final_case(flow):
    client, headers, case = flow
    _draft_review_send(client, headers, case, "batch")
    with client.application.app_context():
        from database import get_connection
        from services.therapeutic_assessment_lifecycle_service import _quality_totals
        with get_connection() as conn:
            totals = _quality_totals(conn, [f"empty-{n}" for n in range(800)] + [case])
    assert totals["feedback"] == totals["receipts"] == 1
    assert totals["orphaned"] == totals["failed"] == 0


def test_delivered_and_withdrawn_receipts_are_preserved_without_staff_metadata(flow):
    client, headers, case = flow
    sent = _draft_review_send(client, headers, case, "staff-proof")
    current = _history(flow)
    assert current["feedback_versions"][0]["id"] == sent["id"]
    assert current["delivery_receipts"][0]["status"] == "sent"
    assert not {"author_id", "reviewed_by", "evidence"} & current["feedback_versions"][0].keys()
    assert not {"sent_by", "idempotency_key"} & current["delivery_receipts"][0].keys()
    assert "staff-proof" not in str(current)
    closed = client.post(
        f"{API}/feedback-versions/{sent['id']}/withdraw",
        headers={**headers["s-b04"], "Idempotency-Key": "withdraw"},
        json={"reason": "内部核实备注", "expected_lifecycle_version": 1},
    )
    assert closed.status_code == 200
    history = _history(flow)
    assert history["delivery_receipts"][0]["status"] == "withdrawn"
    assert history["recovery"]["withdrawal_propagation_ok"] is True
    assert "内部核实备注" not in str(history)


def test_supervisors_cannot_count_cases_outside_their_visible_queue_and_assignment(flow):
    client, headers, case = flow
    _second_case(flow)
    for who in ("s-b04", "r-b04"):
        assert _metrics(flow, who)["process_quality"]["case_count"] == 1
    with client.application.app_context():
        from database import get_connection
        with get_connection() as conn:
            conn.execute("UPDATE therapeutic_assessment_work_queue SET status='completed' WHERE case_id=?", (case,))
            conn.execute("UPDATE therapeutic_assessment_authorizations SET status='revoked'")
            conn.commit()
    assert _metrics(flow)["process_quality"]["case_count"] == 0
    assert _metrics(flow, "r-b04")["process_quality"]["case_count"] == 1


def test_receipt_from_another_case_is_orphaned_not_an_unpropagated_withdrawal(flow):
    client, headers, first = flow
    second = _second_case(flow)
    feedback = _draft_review_send(client, headers, first, "mislinked")
    with client.application.app_context():
        from database import get_connection
        with get_connection() as conn:
            conn.execute("UPDATE therapeutic_assessment_cases SET assigned_researcher_id='r-b04' WHERE id=?", (second,))
            conn.execute("UPDATE therapeutic_assessment_feedback_versions SET status='withdrawn' WHERE id=?",
                         (feedback["id"],))
            conn.execute("UPDATE therapeutic_assessment_feedback_deliveries SET case_id=? WHERE feedback_id=?",
                         (second, feedback["id"]))
            conn.commit()
    counts = _metrics(flow, "r-b04")
    assert counts["process_quality"]["case_count"] == 2
    assert counts["implementation_quality"]["orphan_delivery_receipt_count"] == 1
    assert counts["implementation_quality"]["withdrawal_propagation_failures"] == 0
    history = client.get(f"{API}/cases/{second}/lifecycle", headers=headers["p2-b04"]).get_json()["data"]
    assert not history["delivery_receipts"]


def test_aggregates_do_not_count_deleted_people_and_empty_shape_stays_useful(flow):
    with flow[0].application.app_context():
        from database import get_connection
        with get_connection() as conn:
            conn.execute("UPDATE users SET status='deleted' WHERE id='p-b04'")
            conn.commit()
    data = _metrics(flow)
    assert data["process_quality"]["case_count"] == data["process_quality"]["delivery_receipt_count"] == 0
    assert data["implementation_quality"]["orphan_delivery_receipt_count"] == 0
    client, headers, case = flow
    assert client.get(f"{API}/cases/{case}/lifecycle", headers=headers["r-b04"]).status_code == 404
