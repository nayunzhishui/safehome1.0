"""Parent report access uses staff scope without changing the participant's own report."""

import pytest

from test_p7_01_workbench_and_self_routes import app, insert


URL = "/api/parent-assessments"


@pytest.fixture
def reports(app):
    from database import get_connection, now_iso

    with app.app_context(), get_connection() as conn:
        stamp = now_iso()
        for uid in ("p1", "p2", "p3"):
            insert(conn, "parent_assessment_submissions", id=f"form-{uid}", user_id=uid,
                   anonymous_id="synthetic", answers_json='{"scale_answers":{"item":"2"}}',
                   scores_json="{}", report_json="{}", request_hash="synthetic-internal-digest",
                   research_consent=0, created_at=stamp, updated_at=stamp)
        conn.commit()
    return app


def _items(app, actor, **headers):
    request_headers = {**app.test_headers[actor], **headers}
    response = app.test_client().get(URL, headers=request_headers)
    assert response.status_code == 200
    return response.get_json()["data"]["items"]


def _detail(app, actor, uid):
    return app.test_client().get(f"{URL}/form-{uid}", headers=app.test_headers[actor])


def test_scoped_list_matches_live_assignments_and_details(reports):
    app = reports
    for role, allowed in [("researcher", {"p1"}), ("supervisor", set()), ("admin", {"p1", "p2", "p3"})]:
        assert {item["user_id"] for item in _items(app, role)} == allowed
        for uid in ("p1", "p2", "p3"):
            assert _detail(app, role, uid).status_code == (200 if uid in allowed else 404)
    display = {"X-SafeHome-Researcher-Workspace": "1"}
    assert [item["user_id"] for item in _items(app, "researcher", **display)] == ["p1"]
    assert app.test_client().get(URL, headers={**app.test_headers["p1"], **display}).status_code == 403


def test_internal_receipt_metadata_is_not_part_of_the_list(reports):
    for item in _items(reports, "admin"):
        assert "request_hash" not in item
        assert item["answers_json"] == '{"scale_answers":{"item":"2"}}'


@pytest.mark.parametrize("stop", ["deleted", "anonymous_research", "research_authorization"])
def test_all_mode_is_not_a_reason_to_ignore_closed_records(reports, stop):
    from database import get_connection, now_iso

    app = reports
    app.config["RESEARCH_PARTICIPANT_SCOPE"] = "all"
    for actor in ("researcher", "supervisor", "admin"):
        assert {item["user_id"] for item in _items(app, actor)} == {"p1", "p2", "p3"}
        assert _detail(app, actor, "p2").status_code == 200
    with app.app_context(), get_connection() as conn:
        if stop == "deleted":
            conn.execute("UPDATE users SET status='deleted' WHERE id='p2'")
        else:
            stamp = now_iso()
            insert(conn, "consent_records", id="decline", user_id="p2", consent_type=stop,
                   consent_version="v1", agreed=0, agreed_at=stamp, revoked_at=stamp, created_at=stamp)
        conn.commit()
    for actor in ("researcher", "supervisor", "admin"):
        assert {item["user_id"] for item in _items(app, actor)} == {"p1", "p3"}
        assert _detail(app, actor, "p2").status_code == 404
    if stop != "deleted":
        assert _detail(app, "p2", "p2").status_code == 200
        action = app.test_client().post(URL + "/form-p2/actions", headers=app.test_headers["p2"],
                                        json={"action_key": "saved"})
        assert action.status_code == 201


def test_withdrawn_assignment_drops_from_staff_list_not_personal_history(reports):
    from database import get_connection

    with reports.app_context(), get_connection() as conn:
        conn.execute("UPDATE research_scope_assignments SET status='revoked' WHERE id='assign-p1'")
        conn.commit()
    assert _items(reports, "researcher") == []
    assert _detail(reports, "researcher", "p1").status_code == 404
    assert _detail(reports, "p1", "p1").status_code == 200
