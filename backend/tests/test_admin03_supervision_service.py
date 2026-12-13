"""Admin-03: isolated synthetic checks for support, linked records and note lifecycles."""

import json
from datetime import datetime, timezone
from importlib import import_module

import pytest

from test_task23_feedback_ledger import _fresh_app


STAFF = {"id": "staff-03", "role": "supervisor"}
ADMIN = {"id": "admin-03", "role": "admin"}
NOW = "2026-01-10T09:00:00+00:00"


@pytest.fixture
def case(tmp_path, monkeypatch):
    monkeypatch.setenv("DB_PROVIDER", "sqlite")
    app = _fresh_app(tmp_path, monkeypatch)
    app.config.update(TESTING=True, RESEARCH_PARTICIPANT_SCOPE="assigned")
    from database import connection_scope, ensure_user

    with app.app_context(), connection_scope() as conn:
        ensure_user(conn, "subject", "合成参与者")
        conn.execute(
            """INSERT INTO supervision_requests
               (id, user_id, status, message, contact, source_type, source_id, created_at)
               VALUES ('support', 'subject', 'pending', '合成留言', '1234567', 'diary', 'source', ?)""",
            (NOW,),
        )
        conn.commit()
        yield conn, import_module("services.supervision_service")


def test_contact_mask_and_formal_staff(case):
    _, service = case
    cases = {
        None: None, "  ": None, "  demo@example.org  ": "d***@example.org",
        "13800138000": "138****8000", "1234567890": "12***90", "1234567": "12***67",
        "123456": "1***6", "1234": "1***4", "123": "1***", "小明": "小***",
    }
    for contact, expected in cases.items():
        assert service.mask_contact(contact) == expected
    for actor in (STAFF, ADMIN):
        assert service.require_formal_supervision_staff(actor) == actor
    for change in ({"role": "researcher"}, {"role": "parent"}, {"showcase_access": True},
                   {"showcase_full_access": True}, {"original_role": "researcher"}, {"legacy_auth": True}):
        with pytest.raises(service.SupervisionServiceError) as exc:
            service.require_formal_supervision_staff({**STAFF, **change})
        assert (exc.value.code, exc.value.status) == ("forbidden", 403)


def test_sla_uses_one_instant_and_ignores_invalid_dates(case):
    _, service = case
    for due, expected in (("2026-01-10T17:00:00+08:00", True), ("2026-01-10T09:00:00Z", True),
                          ("2026-01-10T09:00:00.000001", False), ("invalid", False), (None, False)):
        row = {"user_id": "subject", "status": "pending", "request_hash": "private", "due_at": due, "contact": "1234567"}
        for status in service.SUPERVISION_STATUSES:
            item = service.serialize_staff_supervision_item(
                {**row, "status": status}, now_utc=datetime(2026, 1, 10, 9, tzinfo=timezone.utc),
            )
            assert item["is_overdue"] == (expected and status == "pending")
            assert item["has_contact"] and item["contact_masked"] == "12***67"
            assert "contact" not in item and "request_hash" not in item
            assert item["anonymous_id"] == service.anonymous_participant_id("subject")


def test_mixed_zone_pending_sort_page_boundary_and_missing_user(case):
    conn, service = case
    for pk, due, status in (
        ("earlier", "2001-01-10T16:00:00+08:00", "pending"),
        ("later", "2001-01-10T09:00:00Z", "pending"),
        ("claimed", "2001-01-09T09:00:00Z", "acknowledged"),
    ):
        conn.execute(
            """INSERT INTO supervision_requests (id, user_id, status, message, due_at, created_at)
               VALUES (?, 'legacy', ?, '合成消息', ?, ?)""", (pk, status, due, NOW),
        )
    for index, ids in enumerate((["earlier", "later"], ["support", "claimed"])):
        result = service.list_staff_supervision_requests(conn, STAFF, page=index + 1, page_size=2, offset=index * 2)
        assert [r["id"] for r in result["items"]] == ids
        assert result["total"] == 4 and result["overdue_count"] == 2
        assert result["has_more"] == (index == 0)
    assert service.list_staff_supervision_requests(conn, STAFF, overdue_only=True)["total"] == 2
    conn.execute("UPDATE users SET status = 'deleted' WHERE id = 'subject'")
    assert service.list_staff_supervision_requests(conn, ADMIN)["counts"]["total"] == 3
    for view in (service.get_staff_supervision_detail, service.get_staff_supervision_reviewer_contact):
        with pytest.raises(service.SupervisionServiceError) as exc:
            view(conn, ADMIN, "support")
        assert exc.value.status == 404


def test_support_and_authorized_diary_have_separate_lifetimes(case):
    conn, service = case
    from services.field_crypto_service import encrypt_field
    from services.research_access_service import _insert_assignment

    text = "合成日记 13800138000 example@test.org 7654321 " + "文字" * 70
    conn.execute(
        """INSERT INTO emotion_diaries
           (id, user_id, scene, event_description, parent_emotion, parent_emotion_intensity, created_at, updated_at)
           VALUES ('source', 'subject', '家里', ?, '担心', 4, ?, ?)""", (encrypt_field(text), NOW, NOW),
    )
    detail = service.get_staff_supervision_detail
    item = detail(conn, STAFF, "support")
    assert item["can_act"] and item["can_reveal_contact"] and "contact" not in item["request"]
    assert item["source_context"] is None and item["source_context_notice"]
    assert detail(conn, ADMIN, "support")["source_context"]["can_open_link"]
    conn.execute(
        """INSERT INTO relationship_pilot_enrollments (
            id, user_id, assessment_result_id, worksheet_id, dimensions_json, radar_features_json, profile_json,
            consent_scope, status, review_status, created_at, updated_at)
            VALUES ('enroll', 'subject', 'assessment', 'sheet', '[]', '[]', '{}',
                    'supervision', 'active', 'pending_review', ?, ?)""", (NOW, NOW),
    )
    _insert_assignment(conn, "enroll", STAFF["id"], STAFF["role"], ADMIN["id"], "assigned")
    source = detail(conn, STAFF, "support")["source_context"]
    assert source["excerpt"].startswith("合成日记") and len(source["excerpt"]) == 140
    assert not source["can_open_link"]
    assert all(raw not in str(source) for raw in ("13800138000", "example@test.org", "7654321"))
    conn.execute(
        """INSERT INTO consent_records
           (id, user_id, consent_type, consent_version, agreed, agreed_at, revoked_at, created_at)
           VALUES ('revoke', 'subject', 'research_authorization', 'v1', 0, ?, ?, ?)""", (NOW, NOW, NOW),
    )
    for actor in STAFF, ADMIN:
        result = detail(conn, actor, "support")
        assert not result["source_context_available"] and result["source_context"] is None
        assert result["can_act"] and result["request"]["message"] == "合成留言"
    assert not conn.execute("SELECT 1 FROM research_work_items").fetchone()
    assert not conn.execute("SELECT 1 FROM audit_logs WHERE action='supervision_sensitive_contact_viewed'").fetchone()


def test_assessment_context_is_a_masked_projection_bound_to_owner(case):
    conn, service = case
    conn.execute("UPDATE supervision_requests SET source_type='assessment'")
    conn.execute(
        """INSERT INTO assessment_results
           (id, user_id, worksheet_id, worksheet_title, answers_json, scores_json, result_summary, created_at)
           VALUES ('source', 'subject', 'sheet', '合成量表', '["PRIVATE-ANSWER"]',
                   '{"risk":{"risk_level":"medium","details":"PRIVATE-RISK"},"profile":"PRIVATE-PROFILE"}',
                   '摘要 example@test.org 13800138000', ?)""", (NOW,),
    )
    source = service.get_staff_supervision_detail(conn, ADMIN, "support")["source_context"]
    assert source["risk_level"] == "medium" and source["result_summary"].startswith("摘要")
    assert all(raw not in str(source) for raw in ("PRIVATE", "example@test.org", "13800138000"))
    conn.execute("UPDATE assessment_results SET user_id='other'")
    assert service.get_staff_supervision_detail(conn, ADMIN, "support")["source_context"] is None
    conn.execute("DELETE FROM assessment_results")
    assert service.get_staff_supervision_detail(conn, ADMIN, "support")["source_context"] is None


def _note(conn, service, content="合成内部备注", key="staff-note"):
    return service.add_supervision_internal_note(
        conn, STAFF, "support", note=content, idempotency_key=key, operations_write_enabled=True,
    )


def test_note_receipt_replay_and_precise_erasure(case):
    conn, service = case
    from services.privacy_request_service import _delete_table_rows, _table_count
    from services.research_work_item_service import ensure_work_item

    created = _note(conn, service)
    conn.commit()
    assert not created["already_processed"]
    replay = _note(conn, service)
    assert replay["already_processed"] and replay["note"] == created["note"]
    assert set(created["note"]) == {"id", "actor_role", "actor_label", "note_type", "content", "created_at"}
    log = conn.execute("SELECT metadata_json FROM audit_logs WHERE action='supervision_internal_note_added'").fetchall()
    assert len(log) == 1 and created["note"]["content"] not in log[0][0]
    receipt = conn.execute(
        "SELECT response_json FROM core_idempotency_records WHERE endpoint='POST /api/supervision/support/notes'"
    ).fetchone()[0]
    assert set(json.loads(receipt)) == {"note_id", "work_item_id"} and created["note"]["content"] not in receipt
    with pytest.raises(service.SupervisionServiceError) as exc:
        _note(conn, service, "另一条备注")
    assert exc.value.code == "idempotency_conflict"
    conn.rollback()

    for key, queue, source, uid in (
        ("other", "supervision", "supervision_requests", "someone"),
        ("unrelated", "supervision", "feedback_ledger", "subject"),
        ("feedback", "feedback_review", "feedback_ledger", "subject"),
    ):
        work = ensure_work_item(conn, queue, source, {"id": key, "user_id": uid})
        conn.execute(
            """INSERT INTO research_work_item_notes (id,work_item_id,actor_id,actor_role,note_type,content,created_at)
               VALUES (?, ?, 'operator', 'admin', 'handling', ?, ?)""", (key, work["id"], key, NOW),
        )
    table = "research_work_item_notes"
    assert _table_count(conn, table, "subject") == 2
    assert _delete_table_rows(conn, table, "subject") == 2
    conn.commit()
    assert _table_count(conn, table, "subject") == 0
    assert {r["content"] for r in conn.execute("SELECT content FROM research_work_item_notes")} == {"unrelated", "other"}
    assert service.get_staff_supervision_detail(conn, STAFF, "support")["notes"] == []
    with pytest.raises(service.SupervisionServiceError) as exc:
        _note(conn, service)
    assert exc.value.code == "idempotency_state_conflict"


def test_nonpending_note_never_creates_open_work(case):
    conn, service = case
    conn.execute("UPDATE supervision_requests SET status='acknowledged'")
    _note(conn, service)
    row = conn.execute("SELECT status, resolution_code, closed_at FROM research_work_items").fetchone()
    assert row["status"] == "completed" and row["resolution_code"] == "source_resolved" and row["closed_at"]
    assert service.sync_supervision_work_item_on_leave_pending(conn, "support", "subject") == 0


def test_no_internal_tables_no_shell_no_implicit_notes(case):
    conn, service = case
    from services.privacy_request_service import _delete_table_rows, _table_count

    assert service.sync_supervision_work_item_on_leave_pending(conn, "support", "subject") == 0
    assert not conn.execute("SELECT id FROM research_work_items").fetchone()
    conn.execute("DROP TABLE research_work_item_notes")
    conn.execute("DROP TABLE research_work_items")
    assert service.sync_supervision_work_item_on_leave_pending(conn, "support", "subject") == 0
    assert service.get_staff_supervision_detail(conn, ADMIN, "support")["notes"] == []
    assert _table_count(conn, "research_work_item_notes", "subject") == 0
    assert _delete_table_rows(conn, "research_work_item_notes", "subject") == 0


@pytest.mark.parametrize("state", ["open", "claimed", "processing", "waiting", "completed", "closed", "dead_letter"])
def test_source_sync_is_atomic_idempotent_and_preserves_manual_closure(case, state):
    conn, service = case
    _note(conn, service)
    conn.execute(
        """UPDATE research_work_items SET status=?, assignee_id='staff-03',
           lease_expires_at=?, resolution_code='manual', version=7""", (state, NOW),
    )
    conn.commit()
    before = dict(conn.execute("SELECT * FROM research_work_items").fetchone())
    sync = service.sync_supervision_work_item_on_leave_pending
    assert sync(conn, "support", "someone") == 0
    active = state in {"open", "claimed", "processing", "waiting"}
    conn.execute("UPDATE supervision_requests SET status='replied'")
    assert sync(conn, "support", "subject", timestamp=NOW) == int(active)
    conn.rollback()
    assert dict(conn.execute("SELECT * FROM research_work_items").fetchone()) == before
    assert conn.execute("SELECT status FROM supervision_requests").fetchone()[0] == "pending"
    assert not conn.execute("SELECT id FROM research_work_item_actions").fetchone()
    conn.execute("UPDATE supervision_requests SET status='replied'")
    assert sync(conn, "support", "subject", timestamp=NOW) == int(active)
    assert sync(conn, "support", "subject", timestamp=NOW) == 0
    after = dict(conn.execute("SELECT * FROM research_work_items").fetchone())
    actions = conn.execute("SELECT * FROM research_work_item_actions").fetchall()
    if not active:
        assert after == before and not actions
        return
    assert after["status"] == "completed" and after["resolution_code"] == "source_resolved"
    assert after["version"] == 8 and after["assignee_id"] is after["lease_expires_at"] is None
    assert after["closed_at"] == after["last_action_at"] == after["updated_at"] == NOW
    assert len(actions) == 1
    assert actions[0]["actor_role"] == "system" and actions[0]["action"] == "complete"
    assert actions[0]["idempotency_key"] == f"source_resolved:{before['id']}:7"


def test_work_item_conflict_maps_to_supervision_transaction_error(case, monkeypatch):
    conn, service = case
    from services.research_work_item_service import WorkItemError

    def concurrent_update(*args, **kwargs):
        raise WorkItemError("work_item_conflict", "工作项状态已变化，请刷新重试。", 409)

    monkeypatch.setattr(service, "complete_active_work_item_for_source", concurrent_update)
    with pytest.raises(service.SupervisionServiceError) as exc:
        service.sync_supervision_work_item_on_leave_pending(conn, "support", "subject")
    assert (exc.value.status, exc.value.code) == (409, "work_item_conflict")
