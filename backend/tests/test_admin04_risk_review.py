"""Admin-04: synthetic safety tickets are not an authorization for research data."""

import json
import sqlite3
from datetime import datetime, timezone

import pytest

from test_p7_01_workbench_and_self_routes import app, get_data, insert


BASE = "/api/risk-review"


def seed(conn, rid="r1", kind="diary", source="d0", uid="p1", status="pending", **values):
    created = values.pop("created_at", "2026-12-01T12:00:00Z")
    insert(conn, "risk_review_records", id=rid, user_id=uid, source_type=kind, source_id=source,
           risk_level=values.pop("risk_level", "medium"), review_status=status,
           created_at=created, updated_at=created, **values)


def post(app, payload, rid="r1", key=None, role="supervisor"):
    headers = dict(app.test_headers[role])
    if key is not None:
        headers["Idempotency-Key"] = key
    return app.test_client().post(f"{BASE}/{rid}/review", headers=headers, json=payload)


def error(response, status, code):
    assert response.status_code == status, response.get_json()
    assert response.get_json()["error"]["code"] == code


def detail(app, rid="r1", role="supervisor"):
    return get_data(app, f"{BASE}/{rid}/detail", role)


def test_all_endpoints_require_formal_staff(app, monkeypatch):
    from routes import risk_review

    client = app.test_client()
    for role in ("researcher", "p1", "p3"):
        headers = app.test_headers[role]
        assert client.get(BASE, headers=headers).status_code == 403
        assert client.get(BASE + "/missing/detail", headers=headers).status_code == 403
        assert post(app, {}, role=role).status_code == 403
    error(client.get(BASE + "/missing/detail", headers=app.test_headers["admin"]), 404, "not_found")
    error(post(app, {}), 404, "not_found")
    for flags in ({"original_role": "researcher"}, {"showcase_access": True},
                  {"showcase_full_access": True}, {"legacy_auth": True}):
        actor = {"id": "admin", "role": "admin", **flags}
        monkeypatch.setattr(risk_review, "require_role", lambda *a, **kw: actor)
        error(client.get(BASE, headers=app.test_headers["admin"]), 403, "forbidden")
        error(client.get(BASE + "/missing/detail", headers=app.test_headers["admin"]), 403, "forbidden")
        error(post(app, {}), 403, "forbidden")


def test_filters_utc_ordering_paging_and_private_keyword_audit(app, monkeypatch):
    from database import connection_scope
    from services import risk_review_service as service

    class Clock(datetime):
        @classmethod
        def now(cls, tz=None):
            return cls(2026, 12, 10, tzinfo=timezone.utc)

    monkeypatch.setattr(service, "datetime", Clock)
    with app.app_context(), connection_scope() as conn:
        seed(conn, due_at="2026-12-10T08:00:00+08:00", priority="urgent", risk_level="high",
             status="priority_review", safety_route="urgent_human_review", matched_categories_json='["synthetic"]')
        seed(conn, "r2", "feedback", "f2", "p2", due_at="2026-12-09T20:00:00-05:00", priority="urgent")
        seed(conn, "r3", "goal", "g3", "p3", due_at="2026-12-09T23:59:59", priority="high")
        seed(conn, "r4", "checkin", "c0", status="follow_up_needed", review_note="KEY_PRIVATE")
        seed(conn, "r5", "assessment", "missing", status="reviewed", action_taken="OP_PRIVATE",
             due_at="2020-01-01T00:00:00Z", created_at="2026-12-02T00:00:00Z")
        seed(conn, "r6", "student_profile", "sp0", status="closed")
        seed(conn, "r7", "supervision", "s1", due_at="invalid")

    def listing(query=""):
        return get_data(app, BASE + query, "supervisor")

    def ids(query=""):
        return [row["id"] for row in listing(query)["items"]]

    assert ids() == ["r1", "r2", "r3", "r7", "r4", "r5", "r6"]
    assert ids("?sort=newest&page_size=2") == ["r5", "r7"]
    assert ids("?sort=due_asc&page_size=4") == ["r5", "r3", "r1", "r2"]
    assert ids("?status_group=pending&page=2&page_size=2") == ["r3", "r7"]
    assert ids("?status_group=follow_up") == ["r4"]
    assert ids("?status_group=processed") == ["r5", "r6"]
    assert ids("?status=priority_review&risk_level=high&priority=urgent&source_type=diary"
               "&safety_route=urgent_human_review&date_from=2026-12-01&date_to=2026-12-01") == ["r1"]
    assert ids("?date_from=2026-12-02") == ["r5"]
    assert ids("?q=synthetic") == ["r1"]
    assert ids("?q=f2") == ["r2"]
    assert ids("?q=checkin") == ["r4"]
    assert ids("?q=KEY_PRIVATE") == ["r4"]
    assert ids("?q=op_private") == ["r5"]
    assert ids("?q=%25") == []
    assert ids("?q=anon_") == ids()
    assert ids("?q=r7") == ["r7"]
    for value in ("1", "true", "yes", "on"):
        assert ids("?overdue=" + value) == ["r1", "r3"]
    assert ids("?overdue=1&sort=newest") == ["r3", "r1"]
    page = listing("?status_group=pending&limit=1")
    assert page["counts"] == {"total": 7, "pending": 5, "reviewed": 2, "high_risk": 1}
    assert [page[key] for key in ("initial_pending_count", "follow_up_count", "overdue_count")] == [4, 1, 2]
    assert [page[key] for key in ("total", "count", "page", "page_size", "has_more")] == [4, 1, 1, 1, True]
    assert page["items"][0]["is_overdue"] is True
    assert listing()["page_size"] == 20
    assert listing("?limit=200")["page_size"] == 200
    assert listing("?limit=2&page_size=1")["count"] == 1
    assert not listing("?page=99")["has_more"]
    anon = page["items"][0]["anonymous_id"]
    assert anon.startswith("anon_") and len(anon) == 15
    assert ids("?q=" + anon[:14]) == ids("?q=" + anon) == ["r1", "r7", "r4", "r5", "r6"]
    with app.app_context(), connection_scope() as conn:
        logs = [json.loads(row[0]) for row in conn.execute(
            "SELECT metadata_json FROM audit_logs WHERE action = 'list_risk_review'")]
        assert any(log["has_keyword"] for log in logs)
        assert not any("q" in log or "PRIVATE" in str(log).upper() or anon in str(log) for log in logs)
    for query in ("status=other", "status_group=other", "page=0", "page_size=101", "page_size=0",
                  "page=999999999999999999999", "sort=other", "risk_level=other", "priority=other",
                  "source_type=other", "safety_route=other", "date_from=2026-02-29", "date_to=20260201",
                  "date_from=2026-12-12&date_to=2026-12-11", "q=" + "a" * 61):
        error(app.test_client().get(BASE + "?" + query, headers=app.test_headers["admin"]), 400, "validation_error")


def test_sources_owner_redaction_and_independent_research_scope(app):
    from database import connection_scope, now_iso
    from services.field_crypto_service import encrypt_field

    now = now_iso()
    with app.app_context(), connection_scope() as conn:
        seed(conn)
        seed(conn, "r2", "feedback", "f0")
        seed(conn, "r3", "student_profile", "sp0")
        seed(conn, "r4", "supervision", "s&1")
        seed(conn, "r5", "diary", "d2", uid="p1")  # d2 actually belongs to p2.
        seed(conn, "r6", "diary", "d1")
        seed(conn, "r7", "goal", "g0")
        insert(conn, "supervision_requests", id="s&1", user_id="p1", message="合成留言", created_at=now)
        conn.execute("UPDATE emotion_diaries SET event_description = ? WHERE id = 'd0'",
                     (encrypt_field("联系 1234567 / 13800138000 / a@example.test " + "甲" * 110 + " 99887766 " + "乙" * 200),))
        conn.execute("UPDATE emotion_diaries SET event_description='v1:bad' WHERE id='d1'")
    diary = detail(app)
    assert not diary["can_open_link"] and not diary["source_context"]["href"]
    assert diary["can_review"] and diary["source_context"]["available"]
    excerpt = diary["record"]["source_excerpt"]
    assert len(excerpt) == 180 and excerpt == diary["source_context"]["excerpt"]
    assert not any(value in excerpt for value in ("1234567", "13800138000", "a@example.test", "99887766"))
    assert detail(app, role="admin")["source_context"]["href"] == "/diaries?id=d0"
    for rid in ("r5", "r6"):
        source = detail(app, rid, "admin")["source_context"]
        assert not source["available"] and not source["excerpt"] and not source["href"]
    assert detail(app, "r4")["source_context"]["href"] == "/supervision?id=s%261"
    assert not detail(app, "r7", "admin")["can_open_link"]
    for rid in ("r2", "r3"):
        assert not detail(app, rid)["can_open_link"]
        assert detail(app, rid, "admin")["can_open_link"]
    with app.app_context(), connection_scope() as conn:
        insert(conn, "research_scope_assignments", id="assigned", enrollment_id="en-p1", actor_id="supervisor",
               assignment_role="supervisor", status="active", assigned_by="admin", created_at=now, updated_at=now)
    assert not detail(app)["can_open_link"]
    assert detail(app, "r2")["source_context"]["href"] == "/feedback"
    assert detail(app, "r3")["source_context"]["href"] == "/profiles/sp0"
    with app.app_context(), connection_scope() as conn:
        insert(conn, "consent_records", id="withdraw", user_id="p1", consent_type="anonymous_research",
               consent_version="v1", agreed=0, agreed_at=now, created_at=now)
    assert not detail(app, "r2")["can_open_link"]
    assert not detail(app, "r3", "admin")["can_open_link"]
    assert not detail(app, role="admin")["can_open_link"]
    assert post(app, {"review_status": "reviewed"}).status_code == 200
    with app.app_context(), connection_scope() as conn:
        conn.execute("UPDATE users SET status='deleted' WHERE id='p1'")
    assert get_data(app, BASE, "supervisor")["total"] == 7
    assert detail(app, "r4")["can_open_link"]
    assert post(app, {"review_status": "transferred"}, "r3").status_code == 200


def test_strict_body_identity_and_scheduler_version(app):
    from database import connection_scope
    from services.safety_scheduler_service import _escalate_risks

    with app.app_context(), connection_scope() as conn:
        seed(conn, due_at="2020-01-01T00:00:00Z")
        assert _escalate_risks(conn, "2021-01-01T00:00:00Z") == 1
    for body in ([], [1], "x", 42, False, {"review_status": []}, {"review_status": "invalid"},
                 {"review_note": {}}, {"note": 99}, {"reviewer_id": False}, {"action_taken": 42},
                 {"closed_reason": None}, {"expected_version": True}, {"expected_version": "1"},
                 {"expected_version": None}, {"note": "x" * 5001}):
        assert post(app, body).status_code == 400
    error(post(app, {"reviewer_id": "admin"}), 403, "reviewer_identity_mismatch")
    assert post(app, {}, key="k" * 121).status_code == 400
    error(post(app, {"expected_version": 0}, key="retry"), 409, "state_conflict")
    assert detail(app)["record"]["review_version"] == 1
    current = post(app, {"expected_version": 1, "note": "复核备注"}, key="retry").get_json()["data"]
    assert current["reviewer_id"] == "supervisor" and current["review_version"] == 2
    assert current["review_note"] == "复核备注"
    for status in ("pending", "priority_review"):
        error(post(app, {"review_status": status}), 409, "invalid_status_transition")


def test_minimal_receipt_replays_live_record_and_whitelists_timeline(app):
    from database import connection_scope, write_audit_log

    with app.app_context(), connection_scope() as conn:
        seed(conn)
        seed(conn, "r2", "feedback", "f0")
        write_audit_log(conn, "risk_review_created", "system", "risk_review", "r1", {"private": "NEVER_SHOW"})
    payload = {"review_status": "follow_up_needed", "expected_version": 0, "review_note": "PRIVATE_NOTE",
               "action_taken": "已跟进", "closed_reason": "暂不关闭"}
    first = post(app, payload, key="same").get_json()["data"]
    assert first["closed_reason"] == "暂不关闭" and first["review_version"] == 1
    assert post(app, {"review_status": "closed"}, role="admin").status_code == 200
    replay = post(app, payload, key="same")
    assert replay.status_code == 200 and replay.get_json()["data"]["review_status"] == "closed"
    error(post(app, {**payload, "review_note": "changed"}, key="same"), 409, "idempotency_conflict")
    error(post(app, payload, rid="r2", key="same"), 409, "idempotency_conflict")
    error(post(app, {"review_status": "reviewed"}), 409, "invalid_status_transition")
    review = detail(app)
    assert not review["can_review"]
    events = review["timeline"]
    assert [e["actor_label"] for e in events] == ["系统", "督导", "管理员"]
    assert all(set(e) == {"id", "action", "actor_role", "actor_label", "review_status", "action_taken",
                          "closed_reason", "review_version", "created_at"} for e in events)
    assert "NEVER_SHOW" not in str(events) and "PRIVATE_NOTE" not in str(events)
    with app.app_context(), connection_scope() as conn:
        receipt = conn.execute("SELECT response_json FROM core_idempotency_records WHERE idempotency_key='same'").fetchone()
        assert json.loads(receipt[0]) == {"review_id": "r1", "review_version": 1, "review_status": "follow_up_needed"}
        conn.execute("DELETE FROM risk_review_records WHERE id='r1'")
    error(post(app, payload, key="same"), 409, "idempotency_state_conflict")


def test_work_item_requires_formal_conclusion_and_rolls_back_with_it(app, monkeypatch):
    from database import connection_scope
    from services import risk_review_service as service

    app.config.update(RESEARCH_OPERATIONS_WRITE_ENABLED=True)
    with app.app_context(), connection_scope() as conn:
        seed(conn, due_at="2026-12-03T11:00:00Z")
    item = get_data(app, "/api/research/queues?queue=risk_review")["items"][0]
    assert item["due_at"] == "2026-12-03T11:00:00Z"
    path = "/api/research/work-items/" + item["id"] + "/actions"
    for version, action in enumerate(("claim", "complete")):
        result = app.test_client().post(path, headers=app.test_headers["admin"], json={
            "action": action, "expected_version": version, "resolution_code": "done", "idempotency_key": action,
        })
        if action == "claim":
            assert result.status_code == 200
        else:
            error(result, 409, "invalid_work_item_transition")
    assert post(app, {"review_status": "priority_review"}).status_code == 200
    complete = service.complete_active_work_item_for_source

    def fail_after_write(*args, **kwargs):
        assert complete(*args, **kwargs) == 1
        raise RuntimeError("synthetic failure")

    with monkeypatch.context() as m:
        m.setattr(service, "complete_active_work_item_for_source", fail_after_write)
        error(post(app, {"review_status": "follow_up_needed"}, key="conclusion"), 409, "state_conflict")
    with app.app_context(), connection_scope() as conn:
        assert conn.execute("SELECT status FROM research_work_items WHERE id=?", (item["id"],)).fetchone()[0] == "claimed"
        assert conn.execute("SELECT review_version FROM risk_review_records WHERE id='r1'").fetchone()[0] == 1
        assert conn.execute("SELECT COUNT(*) FROM core_idempotency_records WHERE idempotency_key='conclusion'").fetchone()[0] == 0
        assert conn.execute("SELECT COUNT(*) FROM audit_logs WHERE action='review_risk'").fetchone()[0] == 1
    assert post(app, {"review_status": "follow_up_needed"}, key="conclusion").status_code == 200
    with app.app_context(), connection_scope() as conn:
        row = conn.execute("SELECT status, resolution_code, assignee_id FROM research_work_items WHERE id=?",
                           (item["id"],)).fetchone()
        assert tuple(row) == ("completed", "source_resolved", None)
        assert conn.execute("SELECT COUNT(*) FROM research_work_item_actions WHERE action='complete'").fetchone()[0] == 1


def test_scoped_erasure_of_risk_notes_and_slim_schema(app):
    from database import connection_scope, now_iso
    from services.privacy_request_service import _delete_table_rows, _table_count
    from services.research_work_item_service import ensure_work_item

    table = "research_work_item_notes"
    with app.app_context(), connection_scope() as conn:
        for name, queue, kind, uid in (
            ("risk", "risk_review", "risk_review_records", "p1"),
            ("feedback", "feedback_review", "feedback_ledger", "p1"),
            ("support", "supervision", "supervision_requests", "p1"),
            ("other", "risk_review", "risk_review_records", "p2"),
            ("wrong-source", "risk_review", "feedback_ledger", "p1"),
            ("wrong-queue", "supervision", "risk_review_records", "p1"),
        ):
            item = ensure_work_item(conn, queue, kind, {"id": name, "user_id": uid})
            insert(conn, table, id=name, work_item_id=item["id"], actor_id="admin", actor_role="admin",
                   note_type="handling", content=name, created_at=now_iso())
        assert _table_count(conn, table, "p1") == _delete_table_rows(conn, table, "p1") == 3
        assert {r[0] for r in conn.execute("SELECT id FROM research_work_item_notes")} == {
            "other", "wrong-source", "wrong-queue",
        }
    with sqlite3.connect(":memory:") as slim:
        assert _table_count(slim, table, "p1") == _delete_table_rows(slim, table, "p1") == 0
