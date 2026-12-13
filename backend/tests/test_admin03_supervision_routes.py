"""Admin-03: synthetic end-to-end contracts for the human supervision workbench."""

import importlib
import json

import pytest

from test_p7_01_workbench_and_self_routes import app, insert


BASE = "/api/supervision"
CONTACT = "13800138000"
NOTE = "合成内部备注"
REPLY = "合成督导回复"
STAFF_ACTIONS = ("acknowledge", "reply", "resolve")


@pytest.fixture(autouse=True)
def synthetic_database(monkeypatch):
    monkeypatch.setenv("DB_PROVIDER", "sqlite")
    monkeypatch.setenv("DATABASE_DATA_WATERMARK", "local_fake_only")


@pytest.fixture
def client(app):
    app.config.update(RESEARCH_OPERATIONS_WRITE_ENABLED=True, RESEARCH_PARTICIPANT_SCOPE="assigned")
    return app.test_client()


def _data(response, expected=200):
    assert response.status_code == expected, response.get_json()
    return response.get_json()["data"]


def _error(response, status, code=None):
    assert response.status_code == status, response.get_json()
    if code:
        assert response.get_json()["error"]["code"] == code


def _pending(client, **fields):
    return _data(client.post(
        BASE, headers=client.application.test_headers["p1"],
        json={"message": "合成留言", "contact": CONTACT, **fields},
    ), 201)["id"]


def _post(client, rid, action, *, role="supervisor", key=None, payload=None):
    headers = dict(client.application.test_headers[role])
    if key is not None:
        headers["Idempotency-Key"] = key
    if payload is None:
        payload = {"reply": REPLY} if action == "reply" else {}
    return client.post(f"{BASE}/{rid}/{action}", headers=headers, json=payload)


def _note(client, rid, *, key="note-key", text=NOTE, role="supervisor"):
    return _post(client, rid, "notes", key=key, payload={"note": text}, role=role)


def _get(client, path="", role="supervisor", **query):
    return client.get(BASE + path, headers=client.application.test_headers[role], query_string=query)


def test_global_counts_paging_filters_order_and_redacted_audit(app, client):
    from database import get_connection

    with app.app_context(), get_connection() as conn:
        conn.execute("UPDATE users SET status='deleted' WHERE id='p3'")
        conn.execute("UPDATE users SET nickname='synthetic-owner' WHERE id='p1'")
        for rid, uid, status, priority, risk, due, day in (
            ("urgent", "p1", "pending", "urgent", "high", None, 1),
            ("early", "p2", "pending", "normal", "medium", "2000-01-01", 1),
            ("late", "p2", "pending", "normal", "low", "2099-01-01", 2),
            ("undated", "p2", "pending", "normal", "low", None, 3),
            ("ack", "p2", "acknowledged", "normal", "low", "2000-01-01", 2),
            ("review", "p2", "in_review", "urgent", "high", None, 2),
            ("reply", "p2", "replied", "high", "low", None, 2),
            ("done-b", "p2", "resolved", "normal", "low", None, 3),
            ("done-a", "p2", "resolved", "normal", "low", None, 3),
            ("deleted", "p3", "pending", "urgent", "high", "2000-01-01", 2),
        ):
            insert(conn, "supervision_requests", id=rid, user_id=uid, contact=CONTACT, risk_level=risk,
                   message=f"private-message-{rid}", source_title=f"private-source-{rid}",
                   risk_hint=f"private-hint-{rid}", status=status, priority=priority,
                   due_at=f"{due}T12:00:00Z" if due else None, created_at=f"2026-02-{day:02}T12:00:00Z")
        conn.commit()

    def listing(**query):
        return _data(_get(client, **query))

    def ids(**query):
        return [item["id"] for item in listing(**query)["items"]]

    result = listing()
    assert ids() == ["urgent", "early", "late", "undated", "ack", "review", "reply", "done-b", "done-a"]
    assert result["counts"] == {"total": 9, "pending": 4, "claimed": 2, "replied": 1, "closed": 2, "high_priority": 3}
    assert result["overdue_count"] == 1
    assert result["page"] == 1 and result["page_size"] == 20
    assert all("contact" not in item and item["contact_masked"] == "138****8000" for item in result["items"])
    assert CONTACT not in str(result)
    assert listing(page_size=1, page=2)["has_more"] and ids(page_size=1, page=2) == ["early"]
    assert not listing(page_size=3, page=3)["has_more"]
    assert listing(limit=250)["page_size"] == 200 and listing(limit="bad")["page_size"] == 100
    assert listing(page_size=105, limit=150)["page_size"] == 100 and listing(page_size=0)["page_size"] == 1
    assert ids(status_group="claimed") == ["ack", "review"]
    assert ids(status="in_review") == ["review"]
    assert ids(status_group="closed") == ["done-b", "done-a"]
    assert ids(priority="urgent", risk_level="high") == ["urgent", "review"]
    assert ids(risk_level="medium") == ["early"]
    assert ids(date_from="2026-02-01", date_to="2026-02-01") == ["urgent", "early"]
    for value in ("1", "true", "yes", "on"):
        assert ids(overdue=value) == ["early"]
    filtered = listing(status="replied")
    assert filtered["total"] == 1 and filtered["counts"] == result["counts"] and filtered["overdue_count"] == 1
    anon = result["items"][0]["anonymous_id"]
    from routes.supervision import anonymous_participant_id
    assert anon == anonymous_participant_id("p1") and anon.startswith("anon_") and len(anon) == 15
    terms = ("private-message-urgent", "private-source-urgent", "private-hint-urgent", "synthetic-owner", anon, anon[:12])
    for term in terms:
        assert ids(q=term) == ["urgent"]
    for query in ({"status": "other"}, {"status_group": "other"}, {"priority": "other"}, {"risk_level": "mid"},
                  {"q": "x" * 61}, {"date_from": "2026-02-29"}, {"date_to": "20260228"},
                  {"date_from": "2026-02-02", "date_to": "2026-02-01"}, {"page": 2**63 + 1, "page_size": 1}):
        _error(_get(client, **query), 400)
    with app.app_context(), get_connection() as conn:
        logs = [row[0] for row in conn.execute(
            "SELECT metadata_json FROM audit_logs WHERE action='supervision_requests_viewed'"
        )]
        assert any(json.loads(meta)["has_keyword"] for meta in logs)
        assert not any(term in str(logs) for term in (*terms, CONTACT))


def test_detail_source_scope_timeline_internal_notes_and_contact_are_separate(app, client):
    from database import get_connection, now_iso
    from services.field_crypto_service import encrypt_field

    rid = _pending(client, diary_id="d0")
    path = f"/{rid}/detail"
    with app.app_context(), get_connection() as conn:
        conn.execute("UPDATE emotion_diaries SET event_description=? WHERE id='d0'",
                     (encrypt_field("合成摘录 13900009999 private@example.org " + "测试" * 100),))
        conn.commit()
    first = _data(_get(client, path))
    assert first["request"]["has_contact"] and first["can_reveal_contact"] and first["can_act"]
    assert first["operations_write_enabled"] and not first["notes"]
    assert not first["source_context_available"] and first["source_context"] is None and first["source_context_notice"]
    assert _data(_get(client, path, "admin"))["source_context"]["can_open_link"] is True
    with app.app_context(), get_connection() as conn:
        assert not conn.execute("SELECT id FROM research_work_items WHERE source_id=?", (rid,)).fetchone()
        insert(conn, "research_scope_assignments", id="supervisor-assign", enrollment_id="en-p1",
               actor_id="supervisor", assignment_role="supervisor", status="active", assigned_by="admin",
               expires_at="2099-01-01T00:00:00Z", created_at=now_iso(), updated_at=now_iso())
        conn.commit()
    _data(_note(client, rid), 201)
    _data(_post(client, rid, "acknowledge"))
    detail = _data(_get(client, path))
    context = detail["source_context"]
    assert detail["source_context_available"] and context["can_open_link"] is False
    assert "合成摘录" in context["excerpt"] and len(context["excerpt"]) <= 140
    assert not any(text in str(detail) for text in (CONTACT, "13900009999", "private@example.org"))
    assert "contact" not in detail["request"]
    assert {event["actor_label"] for event in detail["events"]} == {"参与者本人", "督导"}
    assert all(set(event) <= {"id", "action", "actor_role", "actor_label", "from_status", "to_status",
                              "resolution_code", "created_at"} for event in detail["events"])
    assert detail["notes"][0]["content"] == NOTE and "actor_id" not in detail["notes"][0]
    assert NOTE not in str(_data(_get(client, "/mine", "p1")))
    with app.app_context(), get_connection() as conn:
        assert not conn.execute("SELECT id FROM audit_logs WHERE action='supervision_sensitive_contact_viewed'").fetchone()
        insert(conn, "consent_records", id="refusal", user_id="p1", consent_type="anonymous_research",
               consent_version="v1", agreed=0, agreed_at=now_iso(), created_at=now_iso())
        conn.commit()
    for role in ("admin", "supervisor"):
        after = _data(_get(client, path, role))
        assert after["source_context"] is None and not after["source_context_available"] and after["can_act"]
    assert _data(_get(client, f"/{rid}/reviewer"))["contact"] == CONTACT
    with app.app_context(), get_connection() as conn:
        audits = conn.execute(
            "SELECT metadata_json FROM audit_logs WHERE action='supervision_sensitive_contact_viewed' AND target_id=?",
            (rid,),
        ).fetchall()
        assert len(audits) == 1 and CONTACT not in audits[0][0]


def test_staff_only_including_showcase_context(app, client, monkeypatch):
    rid = _pending(client)
    for role in ("p1", "researcher"):
        for path in ("", f"/{rid}/detail", f"/{rid}/reviewer"):
            _error(_get(client, path, role), 403)
        _error(_note(client, rid, role=role), 403)
        for action in STAFF_ACTIONS:
            _error(_post(client, rid, action, role=role), 403)

    routes = importlib.import_module("routes.supervision")
    for flags in ({"showcase_access": True}, {"showcase_full_access": True}, {"original_role": "parent"}):
        actor = {"role": "admin", "id": "admin", **flags}
        monkeypatch.setattr(routes, "require_role", lambda *a, **kw: actor)
        for path in ("", f"/{rid}/detail", f"/{rid}/reviewer"):
            response = _get(client, path)
            _error(response, 403, "forbidden")
            assert CONTACT not in response.get_data(as_text=True)
        _error(_note(client, rid), 403)
        for action in STAFF_ACTIONS:
            _error(_post(client, rid, action), 403)


def test_withdrawal_and_deleted_user_contact_and_mutations(app, client):
    from database import get_connection

    rid = _pending(client)
    _data(_post(client, rid, "withdraw", role="p1"))
    detail = _data(_get(client, f"/{rid}/detail"))
    assert not detail["can_reveal_contact"] and not detail["can_act"]
    assert all(e["actor_label"] == "参与者本人" for e in detail["events"])
    _error(_get(client, f"/{rid}/reviewer"), 409, "contact_unavailable")
    _error(_note(client, rid), 409)
    active = _pending(client)
    with app.app_context(), get_connection() as conn:
        conn.execute("UPDATE users SET status='deleted' WHERE id='p1'")
        conn.commit()
    for route in ("detail", "reviewer"):
        _error(_get(client, f"/{active}/{route}"), 404)
    _error(_note(client, active), 404)
    for action in STAFF_ACTIONS:
        _error(_post(client, active, action, key="ineligible"), 404)
    with app.app_context(), get_connection() as conn:
        assert not conn.execute("SELECT id FROM audit_logs WHERE action='supervision_sensitive_contact_viewed'").fetchone()
        assert not conn.execute("SELECT id FROM core_idempotency_records WHERE idempotency_key='ineligible'").fetchone()


def test_notes_write_gate_validation_idempotency_and_closed_state(app, client):
    from database import get_connection

    rid = _pending(client)
    app.config["RESEARCH_OPERATIONS_WRITE_ENABLED"] = False
    assert not _data(_get(client, f"/{rid}/detail"))["operations_write_enabled"]
    _error(_note(client, rid), 503, "operations_write_disabled")
    app.config["RESEARCH_OPERATIONS_WRITE_ENABLED"] = True
    for bad in ([], {}, {"note": []}, {"note": "  "}, {"note": "字" * 2001}):
        _error(_post(client, rid, "notes", key="invalid", payload=bad), 400)
    _error(_note(client, rid, key=None), 400)
    _error(_note(client, rid, key="x" * 121), 400)
    created = _data(_note(client, rid, text=f" {NOTE} "), 201)
    replay = _data(_note(client, rid))
    assert not created["already_processed"] and replay["already_processed"]
    assert created["note"]["id"] == replay["note"]["id"] and "actor_id" not in replay["note"]
    _error(_note(client, rid, text="另一条合成备注"), 409, "idempotency_conflict")
    with app.app_context(), get_connection() as conn:
        receipt = conn.execute(
            "SELECT response_json FROM core_idempotency_records WHERE idempotency_key='note-key'"
        ).fetchone()[0]
        assert NOTE not in receipt and set(json.loads(receipt)) == {"note_id", "work_item_id"}
        logs = conn.execute(
            "SELECT metadata_json FROM audit_logs WHERE action='supervision_internal_note_added'"
        ).fetchall()
        assert len(logs) == 1 and NOTE not in logs[0][0]
    _data(_post(client, rid, "resolve"))
    _error(_note(client, rid, key="new"), 409)


@pytest.mark.parametrize("action", STAFF_ACTIONS)
def test_action_expectations_atomic_sync_live_replay_and_minimal_receipts(app, client, action):
    from database import get_connection

    rid = _pending(client)
    _data(_note(client, rid), 201)
    body = {"expected_status": "pending", "expected_replied_at": ""}
    if action == "reply":
        body["reply"] = REPLY
    if action == "resolve":
        body["resolution_code"] = "referred_to_offline_support"

    def send(**changes):
        return _post(client, rid, action, key="act", payload={**body, **changes})

    _error(send(expected_replied_at=None), 400)
    _error(send(expected_status=3), 400)
    _error(_post(client, rid, action, key="x" * 121, payload=body), 400)
    _error(send(expected_status="replied"), 409, "state_conflict")
    _error(send(expected_replied_at="2026-12-01"), 409, "state_conflict")
    with app.app_context(), get_connection() as conn:
        assert not conn.execute("SELECT id FROM core_idempotency_records WHERE idempotency_key='act'").fetchone()
        assert conn.execute("SELECT status FROM research_work_items WHERE source_id=?", (rid,)).fetchone()[0] == "open"
    first = _data(send())
    assert first["contact_masked"] == "138****8000" and "contact" not in first
    target = {"acknowledge": "acknowledged", "reply": "replied", "resolve": "resolved"}[action]
    assert first["status"] == target
    assert _data(send())["status"] == target
    _error(send(expected_status="acknowledged"), 409, "idempotency_conflict")
    if action == "reply":
        _error(send(reply="变更合成回复"), 409, "idempotency_conflict")
    with app.app_context(), get_connection() as conn:
        work = conn.execute("SELECT id,status,resolution_code,closed_at FROM research_work_items WHERE source_id=?",
                            (rid,)).fetchone()
        assert work["status"] == "completed" and work["resolution_code"] == "source_resolved" and work["closed_at"]
        receipt = conn.execute(
            "SELECT response_json FROM core_idempotency_records WHERE idempotency_key='act'"
        ).fetchone()[0]
        assert json.loads(receipt) == {"status": target}
        events = conn.execute("SELECT action FROM supervision_request_events WHERE request_id=? AND action=?",
                              (rid, target)).fetchall()
        assert len(events) == 1
        messages = conn.execute("SELECT id FROM messages WHERE source_type='supervision' AND source_id=?", (rid,))
        assert len(messages.fetchall()) == (1 if action == "reply" else 0)
    if action != "resolve":
        _data(_post(client, rid, "resolve"))
        replay = _data(send())
        assert replay["status"] == "resolved" and "contact" not in replay


def test_owner_withdrawal_synchronizes_open_work_and_preserves_private_notes(app, client):
    from database import get_connection

    rid = _pending(client)
    _data(_note(client, rid), 201)
    withdrawn = _data(_post(client, rid, "withdraw", role="p1"))
    assert withdrawn["status"] == "closed" and NOTE not in str(withdrawn)
    with app.app_context(), get_connection() as conn:
        row = conn.execute(
            """SELECT w.status, w.resolution_code, w.closed_at, a.actor_role, a.action
               FROM research_work_items w JOIN research_work_item_actions a ON a.work_item_id = w.id
               WHERE w.source_id = ? AND a.action = 'complete'""", (rid,),
        ).fetchone()
        assert row["status"] == "completed" and row["resolution_code"] == "source_resolved"
        assert row["actor_role"] == "system" and row["closed_at"] == withdrawn["resolved_at"]


@pytest.mark.parametrize("action", (*STAFF_ACTIONS, "withdraw"))
def test_failed_sync_rolls_back_status_work_receipt_and_notifications(app, client, monkeypatch, action):
    from database import get_connection

    rid = _pending(client)
    _data(_note(client, rid), 201)
    routes = importlib.import_module("routes.supervision")
    sync = routes.sync_supervision_work_item_on_leave_pending

    def fail_after_sync(*args, **kwargs):
        assert sync(*args, **kwargs) == 1
        raise routes.SupervisionServiceError("work_item_conflict", "合成并发冲突", 409)

    monkeypatch.setattr(routes, "sync_supervision_work_item_on_leave_pending", fail_after_sync)
    result = _post(client, rid, action, role="p1" if action == "withdraw" else "supervisor", key="rollback")
    _error(result, 409, "work_item_conflict")
    with app.app_context(), get_connection() as conn:
        assert conn.execute("SELECT status FROM supervision_requests WHERE id=?", (rid,)).fetchone()[0] == "pending"
        assert conn.execute("SELECT status FROM research_work_items WHERE source_id=?", (rid,)).fetchone()[0] == "open"
        assert not conn.execute("SELECT id FROM core_idempotency_records WHERE idempotency_key='rollback'").fetchone()
        assert not conn.execute("SELECT id FROM messages WHERE source_id=?", (rid,)).fetchone()
        assert not conn.execute(
            "SELECT id FROM supervision_request_events WHERE request_id=? AND action!='created'", (rid,),
        ).fetchone()


def test_guarded_zero_row_update_rolls_back_idempotency_reservations(app, client):
    from database import get_connection

    rid = _pending(client)
    with app.app_context(), get_connection() as conn:
        conn.execute("""CREATE TRIGGER simulate_lost_update BEFORE UPDATE OF status ON supervision_requests
                        BEGIN SELECT RAISE(IGNORE); END""")
        conn.commit()
    for action in STAFF_ACTIONS:
        result = _post(client, rid, action, key="lost", payload={"expected_status": "pending", "reply": REPLY})
        _error(result, 409, "state_conflict")
    with app.app_context(), get_connection() as conn:
        assert not conn.execute("SELECT id FROM core_idempotency_records WHERE idempotency_key='lost'").fetchone()
        assert conn.execute("SELECT status FROM supervision_requests WHERE id=?", (rid,)).fetchone()[0] == "pending"
