"""Admin-05: formal reviewer routes and transactional work-item projections, synthetic SQLite only."""

import importlib
import json

import pytest

from conftest import admin_bearer_headers
from test_task24_privacy_lifecycle_complete import _fresh_app, _headers, _login


ADMIN = "/api/privacy/admin/requests"
QUEUE = "/api/research/queues?queue=privacy_request&status=active"
REVIEW_ROUTES = [
    ("GET", ""), ("GET", "/sample"), ("GET", "/sample/preview"), ("GET", "/sample/verification"),
    ("POST", "/sample/transition"), ("POST", "/sample/approvals"), ("POST", "/sample/execute"),
]


@pytest.fixture
def desk(tmp_path, monkeypatch):
    monkeypatch.setenv("DB_PROVIDER", "sqlite")
    monkeypatch.setenv("DATABASE_DATA_WATERMARK", "local_fake_only")
    monkeypatch.setenv("REDIS_ENABLED", "0")
    monkeypatch.setenv("SAFETY_SCHEDULER_ENABLED", "0")
    app = _fresh_app(tmp_path, monkeypatch)
    app.config.update(TESTING=True, RESEARCH_OPERATIONS_WRITE_ENABLED=True, PRIVACY_PRODUCTION_EXECUTION_ENABLED=False)
    client = app.test_client()
    owner = _login(client, "synthetic-admin05-owner")
    admin = admin_bearer_headers(app, "synthetic-admin05-reviewer")
    db = importlib.import_module("database")
    with app.app_context():
        yield client, admin, owner, db


def _data(response, status=200):
    assert response.status_code == status, response.get_data(as_text=True)
    return response.get_json()["data"]


def _error(response, status, code):
    assert response.status_code == status
    assert response.get_json()["error"]["code"] == code


def _create(client, owner):
    response = client.post("/api/privacy/delete-my-data", headers=_headers(owner["token"]), json={})
    return _data(response, 201)["id"]


def _transition(client, admin, request_id, action):
    return client.post(
        f"{ADMIN}/{request_id}/transition",
        headers={**admin, "Idempotency-Key": f"{request_id}-{action}"},
        json={"action": action, "scope": ["account_identity"] if action == "start_processing" else [],
              "note": "合成测试核对范围"},
    )


def _participant(client, owner, request_id, action):
    return client.post(
        f"/api/privacy/requests/{request_id}/{action}",
        headers=_headers(owner["token"], f"{request_id}-{action}"), json={"reason": "补充范围说明"},
    )


def _work_action(client, admin, item, action):
    return client.post(
        f"/api/research/work-items/{item['id']}/actions", headers=admin,
        json={"action": action, "expected_version": item["version"], "resolution_code": "reviewed",
              "idempotency_key": f"{item['id']}-{action}-{item['version']}"},
    )


def _shell(db, request_id):
    # Read directly before any queue reconciliation: a later GET must not mask a missed write.
    with db.get_connection() as conn:
        row = conn.execute(
            """SELECT * FROM research_work_items WHERE queue_type = 'privacy_request'
               AND source_type = 'privacy_requests' AND source_id = ?""", (request_id,),
        ).fetchone()
        actions = conn.execute(
            """SELECT action, from_status, to_status FROM research_work_item_actions
               WHERE work_item_id = ? AND actor_role = 'system'""", (row["id"],),
        ).fetchall()
    return dict(row), sorted((a["action"], a["from_status"], a["to_status"]) for a in actions)


def test_all_seven_routes_require_formal_reviewer(desk, monkeypatch):
    client, _, owner, _ = desk
    routes = importlib.import_module("routes.privacy")
    for method, suffix in REVIEW_ROUTES:
        path = ADMIN + suffix
        _error(client.open(path, method=method, headers=_headers(owner["token"])), 403, "forbidden")
        _error(client.open(path, method=method, headers={"X-Admin-Token": "retired"}),
               401, "legacy_admin_token_disabled")

    for flags in ({"showcase_access": True}, {"showcase_full_access": True}, {"legacy_auth": True},
                  {"original_role": "researcher"}, {"role": "researcher"}):
        actor = {"id": "reviewer", "role": "admin", **flags}

        def require_role(*roles, allow_legacy_admin):
            assert roles == ("supervisor", "admin") and allow_legacy_admin is False
            return actor

        monkeypatch.setattr(routes, "require_role", require_role)
        for method, suffix in REVIEW_ROUTES:
            _error(client.open(ADMIN + suffix, method=method), 403, "forbidden")


def test_review_routes_validate_json_and_forward_trimmed_keyword(desk, monkeypatch):
    client, admin, _, _ = desk
    for suffix in ("transition", "approvals", "execute"):
        for payload in (None, [], ["not an object"], "", 0, False):
            response = client.post(f"{ADMIN}/sample/{suffix}", headers=admin, data=json.dumps(payload),
                                   content_type="application/json")
            _error(response, 400, "validation_error")

    routes = importlib.import_module("routes.privacy")
    received = []

    def capture(actor, **kwargs):
        received.append(kwargs)
        return {"items": []}

    monkeypatch.setattr(routes, "list_reviewer_requests", capture)
    _error(client.get(ADMIN, headers=admin, query_string={"q": "字" * 61}), 400, "validation_error")
    _data(client.get(ADMIN, headers=admin, query_string={
        "q": "  " + "字" * 60 + "  ", "status": "pending", "page": 2, "page_size": 4,
    }))
    assert received == [{"q": "字" * 60, "status": "pending", "page": 2, "page_size": 4}]


def test_generic_complete_blocked_but_return_to_pending_releases_claim(desk):
    client, admin, owner, db = desk
    request_id = _create(client, owner)
    item, = _data(client.get(QUEUE, headers=admin))["items"]
    claimed = _data(_work_action(client, admin, item, "claim"))["work_item"]
    renewed = _data(_work_action(client, admin, claimed, "renew"))["work_item"]
    _error(_work_action(client, admin, renewed, "complete"), 409, "invalid_work_item_transition")
    before, events = _shell(db, request_id)
    assert before["status"] == "claimed" and before["version"] == renewed["version"] and not events
    _data(_transition(client, admin, request_id, "start_processing"))
    returned = _data(_transition(client, admin, request_id, "return_to_pending"))
    assert returned["request"]["status"] == "pending"
    row, events = _shell(db, request_id)
    assert row["status"] == "open" and row["version"] == before["version"] + 1
    assert row["assignee_id"] is row["lease_expires_at"] is row["closed_at"] is row["resolution_code"] is None
    assert events == [("return", "claimed", "open")]


@pytest.mark.parametrize("action", ["cancel", "reject", "execute"])
def test_terminal_transition_closes_shell_before_refresh_and_appeal_reopens(desk, action):
    client, admin, owner, db = desk
    request_id = _create(client, owner)
    item, = _data(client.get(QUEUE, headers=admin))["items"]
    claimed = _data(_work_action(client, admin, item, "claim"))["work_item"]
    if action == "cancel":
        assert _data(_participant(client, owner, request_id, action))["status"] == "cancelled"
    elif action == "reject":
        assert _data(_transition(client, admin, request_id, action))["request"]["status"] == "rejected"
    else:
        client.application.config.update(PRIVACY_EXECUTION_ENABLED=True, PRIVACY_RETENTION_POLICY_APPROVED=True)
        version = _data(_transition(client, admin, request_id, "start_processing"))["request"]["version"]
        path = f"{ADMIN}/{request_id}/execute"
        for dry_run in (True, False):
            _data(client.post(path, headers={**admin, "Idempotency-Key": f"execute-{dry_run}"},
                              json={"dry_run": dry_run, "expected_version": version}))
            if dry_run:
                assert _shell(db, request_id)[0]["status"] == "claimed"

    row, events = _shell(db, request_id)
    assert row["status"] == "completed" and row["version"] == claimed["version"] + 1
    assert row["closed_at"] and row["resolution_code"] == "source_resolved"
    assert row["assignee_id"] is row["lease_expires_at"] is None
    assert events == [("complete", "claimed", "completed")]
    assert _data(client.get(QUEUE, headers=admin))["total"] == 0
    if action == "reject":
        assert _data(_participant(client, owner, request_id, "appeal"))["status"] == "pending"
        assert _data(_participant(client, owner, request_id, "appeal"))["already_processed"]
        reopened, events = _shell(db, request_id)
        assert reopened["status"] == "open" and reopened["version"] == row["version"] + 1
        assert reopened["closed_at"] is reopened["resolution_code"] is None
        assert events == [("complete", "claimed", "completed"), ("reopen", "completed", "open")]
        active, = _data(client.get(QUEUE, headers=admin))["items"]
        assert active["id"] == item["id"] and active["status"] == "open"


def test_slim_database_without_work_items_allows_cancel_and_appeal(desk):
    client, admin, owner, db = desk
    with db.get_connection() as conn:
        conn.execute("ALTER TABLE research_work_items RENAME TO unavailable_work_items")
        conn.commit()
        assert not db.list_database_columns(conn, "research_work_items")
    first = _create(client, owner)
    assert _data(_participant(client, owner, first, "cancel"))["status"] == "cancelled"
    second = _create(client, owner)
    _data(_transition(client, admin, second, "reject"))
    assert _data(_participant(client, owner, second, "appeal"))["status"] == "pending"


def test_source_projections_rollback_with_caller_and_reject_lost_cas(desk):
    client, admin, owner, db = desk
    service = importlib.import_module("services.research_work_item_service")
    request_id = _create(client, owner)
    item, = _data(client.get(QUEUE, headers=admin))["items"]
    _data(_work_action(client, admin, item, "claim"))
    baseline = _shell(db, request_id)
    source = dict(queue_type="privacy_request", source_type="privacy_requests",
                  source_id=request_id, user_id=owner["user"]["id"])
    with db.get_connection() as conn:
        conn.execute("BEGIN IMMEDIATE")
        for apply in (service.release_active_work_item_for_source, service.complete_active_work_item_for_source,
                      service.reopen_work_item_for_source):
            assert apply(conn, **{**source, "user_id": "different-owner"}) == 0
            assert apply(conn, **source) == 1
            assert apply(conn, **source) == 0
        conn.rollback()
    assert _shell(db, request_id) == baseline

    with db.get_connection() as conn:
        # Force a zero-row compare-and-set without timing-dependent concurrent threads.
        conn.execute("""CREATE TEMP TRIGGER skip_update BEFORE UPDATE ON research_work_items
                        BEGIN SELECT RAISE(IGNORE); END""")
        with pytest.raises(service.WorkItemError) as caught:
            service.release_active_work_item_for_source(conn, **source)
        assert caught.value.code == "work_item_conflict" and caught.value.status == 409
        conn.rollback()
    assert _shell(db, request_id) == baseline
