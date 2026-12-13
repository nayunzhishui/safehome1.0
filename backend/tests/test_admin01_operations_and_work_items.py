"""Synthetic, local-only Admin-01 integration checks."""

import importlib

import pytest

from test_research_operations import _fresh_app, _seed_operations
from test_task36_research_access import _seed


@pytest.fixture
def desk(tmp_path, monkeypatch):
    monkeypatch.setenv("DB_PROVIDER", "sqlite")
    monkeypatch.setenv("DATABASE_PATH", str(tmp_path / "admin01.sqlite3"))
    monkeypatch.setenv("APP_ENV", "development")
    monkeypatch.setenv("RESEARCH_PARTICIPANT_SCOPE", "assigned")
    app = _fresh_app(tmp_path)
    app.config.update(RESEARCH_OPERATIONS_WRITE_ENABLED=True, RESEARCH_PARTICIPANT_SCOPE="assigned")
    headers = _seed(app)
    with app.app_context():
        db = importlib.import_module("database")
        _seed_operations("researcher-a")
        with db.get_connection() as conn:
            now = db.now_iso()
            conn.execute(
                """INSERT INTO research_scope_assignments
                   (id, enrollment_id, actor_id, assignment_role, status, assigned_by, created_at, updated_at)
                   VALUES ('super', 'enroll-assigned', 'supervisor-a', 'supervisor', 'active', 'admin-a', ?, ?)""",
                (now, now),
            )
            for suffix in ("assigned", "other"):
                conn.execute(
                    """INSERT INTO privacy_requests
                       (id, user_id, request_type, reason, status, created_at, updated_at)
                       VALUES (?, ?, 'delete_my_data', 'PRIVATE_REQUEST', 'pending', ?, ?)""",
                    (f"privacy-{suffix}", f"participant-{suffix}", now, now),
                )
                conn.execute(
                    """INSERT INTO feedback_ledger
                       (id, user_id, source_type, source_id, content_version, evaluation, review_status, created_at, updated_at)
                       VALUES (?, ?, 'report', ?, 'v1', 'unhelpful', 'pending_review', ?, ?)""",
                    (f"feedback-{suffix}", f"participant-{suffix}", suffix, now, now),
                )
            conn.commit()
        yield app, app.test_client(), db, headers


def _get(client, headers, path):
    response = client.get("/api/research/" + path, headers=headers)
    assert response.status_code == 200, response.get_data(as_text=True)
    return response.get_json()["data"]


def _revoke(db, user_id):
    with db.get_connection() as conn:
        now = db.now_iso()
        conn.execute(
            """INSERT INTO consent_records
               (id, user_id, consent_type, consent_version, agreed, agreed_at, created_at)
               VALUES (?, ?, 'anonymous_research', 'v1', 0, ?, ?)""",
            (f"revoke-{user_id}", user_id, now, now),
        )
        conn.commit()


def test_withdrawal_is_correlated_and_rechecked_for_existing_work_items(desk):
    app, client, db, headers = desk
    admin = headers["admin-a"]
    _revoke(db, "participant-other")
    data = _get(client, admin, "operations")
    assert data["backlog"]["stage_feedback"] == data["activity_summary"]["pending_feedback_reviews"] == 1
    paths = ["queues?queue=stage_feedback", "queues?queue=feedback_review"]
    ids = []
    for path in paths:
        result = _get(client, admin, path)
        assert result["total"] == 1
        assert result["items"][0]["user_id"] == "participant-assigned"
        ids.append(result["items"][0]["id"])
    enrollment = "/api/relationship-pilot/enrollments/enroll-assigned"
    assert client.get(enrollment, headers=headers["supervisor-a"]).status_code == 200
    _revoke(db, "participant-assigned")
    assert client.get(enrollment, headers=headers["supervisor-a"]).status_code == 404
    for path, item_id in zip(paths, ids):
        detail = "/api/research/work-items/" + item_id
        assert client.get(detail, headers=admin).status_code == 403
        assert client.post(detail + "/actions", headers=admin, json={
            "action": "claim", "expected_version": 0, "idempotency_key": "claim-" + item_id,
        }).status_code == 403
        assert _get(client, admin, path + "&status=all")["total"] == 0
    assert _get(client, admin, "operations")["backlog"]["stage_feedback"] == 0


def test_privacy_risk_rbac_transfer_and_scoped_counts(desk):
    app, client, db, headers = desk
    sup, researcher = headers["supervisor-a"], headers["researcher-a"]
    for who, total in (("researcher-a", 0), ("supervisor-a", 1), ("admin-a", 2)):
        data = _get(client, headers[who], "operations")
        assert data["privacy_management_available"] is bool(total)
        assert data["backlog"]["privacy_requests"] == total
        assert data["operations_write_enabled"] is True
    for queue in ("privacy_request", "risk_review", "supervision"):
        item = _get(client, sup, "queues?queue=" + queue)["items"][0]
        path = "/api/research/work-items/" + item["id"]
        assert client.get(path, headers=researcher).status_code == 403
        denied = client.post(path + "/actions", headers=sup, json={
            "action": "transfer", "assignee_id": "researcher-a", "expected_version": 0, "idempotency_key": queue,
        })
        assert denied.status_code == 403
        claimed = {"action": "claim", "expected_version": 0, "idempotency_key": queue + "-claim"}
        assert client.post(path + "/actions", headers=sup, json=claimed).status_code == 200
        replay = client.post(path + "/actions", headers=sup, json=claimed).get_json()["data"]
        assert replay["already_processed"] and replay["work_item"]["version"] == 1
        detail = client.get(path, headers=sup).get_json()["data"]
        assert detail["assignee_label"] == "督导"
        assert detail["source_summary"]["status"] == "pending"
        assert "PRIVATE_" not in str(detail)
    assert client.get("/api/research/queues?queue=supervision", headers=researcher).status_code == 403
    stub = _get(client, researcher, "queues?queue=risk_review")["items"][0]
    assert not {"user_id", "source_id", "risk_level", "assignee_id"}.intersection(stub)
    app.config.update(RESEARCH_PARTICIPANT_SCOPE="all", RESEARCH_OPERATIONS_WRITE_ENABLED=False)
    data = _get(client, sup, "operations")
    assert data["backlog"]["privacy_requests"] == 2 and not data["operations_write_enabled"]
    for path in ("queues?queue=privacy_request", "work-items/metrics"):
        assert _get(client, sup, path)["scope"] == "all_participants"


def test_persistent_history_survives_source_resolution_and_deletion(desk):
    app, client, db, headers = desk
    who = headers["supervisor-a"]
    base = "queues?queue=supervision"
    item = _get(client, who, base)["items"][0]
    with db.get_connection() as conn:
        conn.execute("DELETE FROM supervision_requests WHERE id = ?", (item["source_record_id"],))
        conn.commit()
    assert not _get(client, who, base)["items"]
    assert _get(client, who, base + "&status=completed")["items"][0]["id"] == item["id"]
    closed = client.post("/api/research/work-items/" + item["id"] + "/actions", headers=who, json={
        "action": "close", "resolution_code": "done", "expected_version": 1, "idempotency_key": "close",
    })
    assert closed.status_code == 200
    assert _get(client, who, base + "&status=closed")["total"] == 1
    assert _get(client, who, base + "&status=all")["total"] == 1
    assert client.get("/api/research/" + base + "&status=all", headers=headers["researcher-b"]).status_code == 403
    assert _get(client, who, base + "&status=all&page=2&page_size=1")["items"] == []


def test_beijing_monday_boundaries_and_scoped_aggregates(desk, monkeypatch):
    app, client, db, headers = desk
    workspace = importlib.import_module("routes.research_workspace")
    monkeypatch.setattr(workspace, "now_iso", lambda: "2026-12-06T17:00:00+00:00")
    with db.get_connection() as conn:
        for i, when in enumerate((
            "2026-12-06T15:59:59+00:00", "2026-12-06T16:00:00+00:00",
            "2026-12-07T16:00:00+00:00", "2026-12-13T16:00:00+00:00", "2026-12-06T18:00:00+00:00",
        )):
            user = "participant-assigned" if i < 4 else "participant-other"
            conn.execute(
                """INSERT INTO emotion_diaries
                   (id, user_id, scene, event_description, parent_emotion, parent_emotion_intensity, created_at, updated_at)
                   VALUES (?, ?, 'demo', 'PRIVATE_DIARY', 'demo', 1, ?, ?)""", (str(i), user, when, when),
            )
            conn.execute(
                "INSERT INTO checkins (id, user_id, card_id, completed, created_at) VALUES (?, ?, 'demo', 1, ?)",
                (str(i), user, when),
            )
            conn.execute(
                """INSERT INTO risk_review_records (id, user_id, source_type, source_id, risk_level,
                   review_status, created_at, updated_at) VALUES (?, ?, 'diary', ?, 'high', 'pending', ?, ?)""",
                (str(i), user, str(i), when, when),
            )
        conn.commit()
    data = _get(client, headers["researcher-a"], "operations")["activity_summary"]
    assert data["today_diaries"] == data["today_high_risk"] == 1
    assert data["weekly_checkins"] == 2
    assert data["total_checkins"] == data["total_diaries"] == 4
    assert data["pending_risk_reviews"] == 5


def test_staff_directory_and_invitation_scope_and_dashboard(desk):
    app, client, db, headers = desk
    path = "/api/research/staff-directory"
    assert client.get(path, headers=headers["researcher-a"]).status_code == 403
    assert client.get(path + "?limit=101", headers=headers["admin-a"]).status_code == 400
    with db.get_connection() as conn:
        conn.execute("UPDATE users SET nickname = 'staff@example.org' WHERE id = 'researcher-a'")
        conn.execute("UPDATE users SET status = 'disabled' WHERE id = 'researcher-b'")
        conn.execute(
            """INSERT INTO messages
               (id, user_id, sender_id, message_type, source_id, title, created_at)
               VALUES ('invite', 'participant-assigned', 'researcher-a', 'assessment_invitation', 'scale', 'demo', ?)""",
            (db.now_iso(),),
        )
        conn.commit()
    staff = _get(client, headers["supervisor-a"], "staff-directory?role=researcher&q=researcher")
    assert staff["items"] == [{"id": "researcher-a", "role": "researcher", "nickname": "工作人员"}]
    participants = _get(client, headers["researcher-a"], "participants")
    anon = participants["items"][0]["anonymous_id"].upper()
    assert _get(client, headers["researcher-a"], "participants?q=" + anon)["total"] == 1
    assert _get(client, headers["researcher-a"], "participants?q=" + anon[:-1])["total"] == 0
    withdraw = "/api/research/participants/participant-assigned/assessment-invitations/invite/withdraw"
    assert client.post(withdraw.replace("-assigned", "-other"), headers=headers["researcher-a"]).status_code == 404
    preview = {"X-SafeHome-Researcher-Workspace": "1"}
    assert client.post(withdraw, headers={**headers["parent-a"], **preview}).status_code == 403
    assert client.get(path, headers={**headers["researcher-a"], **preview}).status_code == 403
    for replay in (False, True):
        response = client.post(withdraw, headers={**headers["researcher-a"], **preview}, json={"reason": "demo"})
        assert response.status_code == 200
        assert response.get_json()["data"]["already_withdrawn"] is replay
    url = "/api/relationship-pilot/researcher/dashboard"
    assert client.get(url + "?limit=-1", headers=headers["supervisor-a"]).status_code == 400
    data = client.get(url + "?q=enroll-assigned&status=enrolled&offset=0&limit=1",
                      headers=headers["supervisor-a"]).get_json()["data"]
    assert data["total"] == data["count"] == 1 and not data["has_more"]
    assert data["items"][0]["id"] == "enroll-assigned"


def test_showcase_does_not_expand_staff_privileges_or_write_scope(desk):
    _, client, _, headers = desk
    preview = {"X-SafeHome-Researcher-Workspace": "1"}
    researcher = {**headers["researcher-a"], **preview}
    parent = {**headers["parent-a"], **preview}
    supervisor = {**headers["supervisor-a"], **preview}
    for actor in (researcher, parent):
        data = _get(client, actor, "operations")
        assert not data["privacy_management_available"]
        assert data["backlog"]["privacy_requests"] == 0
        for path in ("staff-directory", "queues?queue=privacy_request"):
            assert client.get("/api/research/" + path, headers=actor).status_code == 403
    assert _get(client, supervisor, "operations")["backlog"]["privacy_requests"] == 1
    assert client.get("/api/research/work-items/metrics", headers=parent).status_code == 403
    metrics = _get(client, researcher, "work-items/metrics")
    assert metrics["scope"] == "assigned_participants"
    assert metrics["totals"] == _get(client, headers["researcher-a"], "work-items/metrics")["totals"]

    invitations = "/api/research/participants/participant-other/assessment-invitations"
    scale = _get(client, researcher, "assessment-catalog")["items"][0]["id"]
    assert client.post(invitations, headers=researcher, json={"worksheet_id": scale}).status_code == 404
    assert client.post(invitations + "/invite/withdraw", headers=researcher).status_code == 404
    items = _get(client, headers["admin-a"], "queues?queue=supervision")["items"]
    item = next(row for row in items if row["user_id"] == "participant-other")
    action = "/api/research/work-items/" + item["id"] + "/actions"
    claim = {"action": "claim", "expected_version": 0, "idempotency_key": "preview-claim"}
    assert client.post(action, headers=researcher, json=claim).status_code == 403
    for path in (invitations, action, "/api/research/deliveries", "/api/research/deliveries/draft/send"):
        assert client.post(path, headers=parent, json={}).status_code == 403
    assert client.patch("/api/research/deliveries/draft", headers=parent, json={}).status_code == 403
