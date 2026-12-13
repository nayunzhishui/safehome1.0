"""Admin-05: independent, synthetic SQLite tests of the reviewer service boundary."""

import importlib
import json
import sqlite3
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
from threading import Barrier
from types import SimpleNamespace

import pytest

from test_task24_privacy_lifecycle_complete import _fresh_app


ADMIN = {"id": "admin05", "role": "admin"}
FIRST = {"id": "first05", "role": "supervisor"}
SECOND = {"id": "second05", "role": "supervisor"}
OWNER = {"id": "participant05", "role": "parent"}


@pytest.fixture
def review(tmp_path, monkeypatch):
    monkeypatch.setenv("DB_PROVIDER", "sqlite")
    app = _fresh_app(tmp_path, monkeypatch)
    assert app.config["DB_PROVIDER"] == "sqlite" and str(tmp_path) in str(app.config["DATABASE_PATH"])
    db = importlib.import_module("database")
    service = importlib.import_module("services.privacy_request_service")
    with app.app_context():
        with db.get_connection() as conn:
            for actor in (ADMIN, FIRST, SECOND, OWNER):
                db.ensure_user(conn, actor["id"])
                conn.execute("UPDATE users SET role = ? WHERE id = ?", (actor["role"], actor["id"]))
        yield SimpleNamespace(app=app, db=db, service=service)


def _simulate_gate(review, monkeypatch):
    # Simulate only the service's policy read. The app, DB and policy file remain in development.
    service = review.service
    policy = dict(service._load_policy(), approval_status="approved")
    config = dict(review.app.config, APP_ENV="production", PRIVACY_EXECUTION_ENABLED=True,
                  PRIVACY_RETENTION_POLICY_APPROVED=True, PRIVACY_PRODUCTION_EXECUTION_ENABLED=True)
    monkeypatch.setattr(service, "_load_policy", lambda: policy)
    monkeypatch.setattr(service, "current_app", SimpleNamespace(config=config))
    return config, policy


def _transition(service, rid, actor, action, key):
    return service.transition_reviewer_request(
        rid, actor, action=action, scope=["account_identity"] if action == "start_processing" else [],
        note="internal-note-only", idempotency_key=key,
    )


def _claim(service, actor=ADMIN, owner=OWNER):
    request, status = service.create_participant_delete_request(owner["id"], owner, "reason-only")
    assert status == 201
    rid = request["id"]
    _transition(service, rid, actor, "start_processing", "claim-" + rid)
    return rid


def _approve(service, preview, actor, key):
    return service.approve_privacy_execution(
        preview["request_id"], actor, preview["scope_hash"], preview["policy_version"], key,
    )


def _execute(service, preview, actor, key, *, dry=False):
    return service.execute_privacy_request(
        preview["request_id"], actor, dry_run=dry, idempotency_key=key,
        expected_version=preview["request_version"],
    )


@contextmanager
def _error(service, code, status=409):
    with pytest.raises(service.PrivacyRequestError) as raised:
        yield
    assert (raised.value.status, raised.value.code) == (status, code)


def _audit_count(review, rid, action):
    with review.db.get_connection() as conn:
        return conn.execute(
            "SELECT COUNT(*) FROM audit_logs WHERE target_id = ? AND action = ?", (rid, action),
        ).fetchone()[0]


def test_independent_approval_and_verification_use_one_transaction_per_action(review, monkeypatch):
    service = review.service
    config, policy = _simulate_gate(review, monkeypatch)
    rid = _claim(service)
    preview = service.preview_privacy_request(rid, FIRST)
    initial = service.get_reviewer_request(rid, FIRST)
    gate = initial["execution_gate"]
    assert gate["can_approve"] and not gate["is_handler_or_admin"] and not gate["can_dry_run"]
    assert initial["request"]["handled_by_label"] == "管理员"
    assert gate["current_scope_hash"] == preview["scope_hash"]
    with _error(service, "processing_conflict"):
        _execute(service, preview, FIRST, "not-handler", dry=True)
    _approve(service, preview, FIRST, "first")
    _approve(service, preview, ADMIN, "admin")
    detail = service.get_reviewer_request(rid, ADMIN)
    assert {row["actor_label"] for row in detail["approvals"]} == {"督导", "管理员"}
    gate = detail["execution_gate"]
    assert gate["current_actor_approved"] and not gate["can_approve"]
    assert gate["can_execute"] and gate["can_dry_run"] and gate["blocking_reasons"] == []
    for field, code, status in [
        ("PRIVACY_EXECUTION_ENABLED", "execution_disabled", 503),
        ("PRIVACY_RETENTION_POLICY_APPROVED", "policy_not_approved", 409),
        ("PRIVACY_PRODUCTION_EXECUTION_ENABLED", "production_execution_disabled", 503),
    ]:
        config[field] = False
        assert code in service.get_reviewer_request(rid, ADMIN)["execution_gate"]["blocking_reasons"]
        with _error(service, code, status):
            _execute(service, preview, ADMIN, "execute")
        config[field] = True
    policy["approval_status"] = "pending"
    with _error(service, "policy_not_approved"):
        _execute(service, preview, ADMIN, "execute")
    policy["approval_status"] = "approved"
    original = _execute(service, preview, ADMIN, "execute")
    replay = _execute(service, preview, ADMIN, "execute")
    assert not original["already_processed"] and replay["already_processed"]
    assert original["result"] == replay["result"] and original["execution"] == replay["execution"]
    assert {"preview_json", "result_json"}.isdisjoint(replay["execution"])
    assert _approve(service, preview, FIRST, "first")["already_processed"]
    assert service.get_reviewer_request(rid, ADMIN)["can_view_verification"]
    assert not service.get_reviewer_request(rid, FIRST)["can_view_verification"]
    with _error(service, "forbidden", 403):
        service.get_deletion_verification(rid, FIRST)
    verification = service.get_deletion_verification(rid, ADMIN)
    assert "subject_hash" not in verification and verification["status"] == "verified"
    assert _audit_count(review, rid, "privacy_request_previewed") == 1
    assert _audit_count(review, rid, "privacy_execution_approved") == 2
    assert _audit_count(review, rid, "privacy_request_executed") == 1
    assert _audit_count(review, rid, "privacy_deletion_verification_viewed") == 1
    deleted = service.list_reviewer_requests(ADMIN, status="completed", q="DELETED_", page=1, page_size=1)
    assert deleted["items"][0]["anonymous_id"] == original["result"]["replacement_user_id"]


def test_two_supervisors_cannot_replace_admin_or_reuse_prior_round(review, monkeypatch):
    service = review.service
    _simulate_gate(review, monkeypatch)
    rid = _claim(service, FIRST)
    for index, action in enumerate(("return_to_pending", "reject")):
        old = service.preview_privacy_request(rid, SECOND)
        _approve(service, old, FIRST, f"one-{index}")
        _approve(service, old, SECOND, f"two-{index}")
        gate = service.get_reviewer_request(rid, FIRST)["execution_gate"]
        assert gate["approval_count"] == 2 and not gate["has_admin_approval"]
        assert not gate["can_execute"] and "dual_approval_required" in gate["blocking_reasons"]
        with _error(service, "dual_approval_required"):
            _execute(service, old, FIRST, f"blocked-{index}")
        _approve(service, old, ADMIN, f"admin-{index}")
        _execute(service, old, FIRST, f"dry-{index}", dry=True)
        gate = service.get_reviewer_request(rid, FIRST)["execution_gate"]
        assert gate["can_execute"] and gate["has_dry_run"]
        _transition(service, rid, FIRST, action, f"change-{index}")
        if action == "reject":
            service.appeal_participant_request(rid, OWNER, "appeal", "reconsider")
        result = _transition(service, rid, FIRST, "start_processing", f"restart-{index}")
        gate = result["execution_gate"]
        assert gate["current_scope_hash"] != old["scope_hash"]
        assert not gate["has_dry_run"] and gate["approval_count"] == 0 and not gate["can_execute"]
        assert len(result["approvals"]) == 3 * (index + 1) and len(result["executions"]) == index + 1
        assert _approve(service, old, FIRST, f"one-{index}")["already_processed"]
        with _error(service, "preview_changed"):
            _approve(service, old, SECOND, f"obsolete-{index}")
        with _error(service, "state_conflict"):
            _execute(service, old, FIRST, f"obsolete-{index}")
        queue = service.list_reviewer_requests(ADMIN, status="", page=1, page_size=1)
        assert queue["awaiting_dual_approval_count"] == 1 and not queue["items"][0]["has_dry_run"]


def test_parallel_keys_have_one_receipt_and_different_requests_conflict(review):
    service = review.service
    rid = _claim(service)
    preview = service.preview_privacy_request(rid, FIRST)

    def race(call):
        barrier = Barrier(2)

        def worker():
            with review.app.app_context():
                barrier.wait(timeout=10)
                return call()

        with ThreadPoolExecutor(max_workers=2) as pool:
            futures = [pool.submit(worker) for _ in range(2)]
            results = [future.result(timeout=20) for future in futures]
        assert sorted(bool(item.get("already_processed")) for item in results) == [False, True]
        return results

    approvals = race(lambda: _approve(service, preview, FIRST, "same-approval"))
    assert approvals[0]["id"] == approvals[1]["id"]
    runs = race(lambda: _execute(service, preview, ADMIN, "same-run", dry=True))
    assert runs[0]["execution"] == runs[1]["execution"]
    assert {"preview_json", "result_json"}.isdisjoint(runs[0]["execution"])
    assert _audit_count(review, rid, "privacy_request_dry_run") == 1
    assert _audit_count(review, rid, "privacy_execution_approved") == 1
    with _error(service, "approval_conflict"):
        _approve(service, preview, FIRST, "another-key")
    for field in ("scope_hash", "policy_version"):
        with _error(service, "idempotency_conflict"):
            _approve(service, {**preview, field: "changed"}, FIRST, "same-approval")
    other = _claim(service, owner={"id": "other-owner", "role": "parent"})
    other_preview = service.preview_privacy_request(other, ADMIN)
    with _error(service, "idempotency_conflict"):
        _approve(service, other_preview, FIRST, "same-approval")
    with _error(service, "idempotency_conflict"):
        _execute(service, other_preview, ADMIN, "same-run", dry=True)
    with _error(service, "idempotency_conflict"):
        _execute(service, preview, ADMIN, "same-run")


def test_search_precedes_pagination_and_only_matches_safe_labels(review):
    service = review.service
    rid = _claim(service)
    preview = service.preview_privacy_request(rid, FIRST)
    _approve(service, preview, FIRST, "one")
    _approve(service, preview, ADMIN, "two")
    _execute(service, preview, ADMIN, "rehearsal", dry=True)
    with review.db.get_connection() as conn:
        for index, status in enumerate(("pending", "pending", "processing")):
            conn.execute(
                """INSERT INTO privacy_requests(id, user_id, status, request_type, created_at, updated_at)
                   VALUES (?, ?, ?, 'delete_my_data', '2026', '2026')""",
                (f"synthetic-{index}", f"private-{index}", status),
            )
    def query(q, status="", page=1):
        return service.list_reviewer_requests(ADMIN, status=status, page=page, page_size=1, q=q)

    first = query("SYNTHETIC-", "pending")
    second = query("synthetic-", "pending", 2)
    assert first["total"] == 2 and first["has_more"] and not second["has_more"]
    assert second["items"][0]["id"] == "synthetic-1"
    assert first["counts"]["total"] == 4 and first["awaiting_dual_approval_count"] == 1
    assert query("synthetic-2")["items"][0]["approval_count"] == 0
    item = query(rid.upper())["items"][0]
    assert not {"reason", "handled_note"}.intersection(item)
    assert item["approval_count"] == 2 and item["has_admin_approval"] and item["has_dry_run"]
    assert item["anonymous_id"] == "anon_" + service.anonymized_digest(OWNER["id"])[:10]
    assert query(item["anonymous_id"].upper())["items"][0]["id"] == rid
    for q in ("reason-only", "internal-note-only", OWNER["id"], "private-1", "%"):
        assert query(q)["total"] == 0
    with _error(service, "validation_error", 400):
        query("x" * 61)
    with review.db.get_connection() as conn:
        audits = conn.execute(
            "SELECT metadata_json FROM audit_logs WHERE action = 'privacy_request_queue_viewed'"
        ).fetchall()
    assert audits and all(json.loads(row[0])["has_keyword"] for row in audits)
    assert all("reason-only" not in row[0] and "private-1" not in row[0] for row in audits)


def test_work_item_conflict_rolls_back_identity_and_all_proof_rows(review, monkeypatch):
    service = review.service
    review.app.config.update(PRIVACY_EXECUTION_ENABLED=True, PRIVACY_RETENTION_POLICY_APPROVED=True)
    rid = _claim(service)
    preview = service.preview_privacy_request(rid, ADMIN)
    work = importlib.import_module("services.research_work_item_service")

    def conflict(conn, **kwargs):
        assert conn.in_transaction and kwargs["user_id"] == OWNER["id"]
        assert conn.execute("SELECT status FROM privacy_requests WHERE id = ?", (rid,)).fetchone()[0] == "completed"
        raise work.WorkItemError("work_item_conflict", "synthetic", 409)

    monkeypatch.setattr(work, "complete_active_work_item_for_source", conflict)
    with _error(service, "state_conflict"):
        _execute(service, preview, ADMIN, "rollback")
    with review.db.get_connection() as conn:
        assert conn.execute("SELECT status FROM users WHERE id = ?", (OWNER["id"],)).fetchone()[0] == "active"
        assert conn.execute("SELECT status FROM privacy_requests WHERE id = ?", (rid,)).fetchone()[0] == "processing"
        for table in ("privacy_request_executions", "privacy_deletion_tombstones", "privacy_deletion_verifications"):
            assert not conn.execute(f"SELECT 1 FROM {table} WHERE request_id = ?", (rid,)).fetchone()
    assert _audit_count(review, rid, "privacy_request_executed") == 0


def test_service_rejects_nonformal_actors_and_preserves_unexpected_integrity_errors(review, monkeypatch):
    service = review.service
    rid = _claim(service)
    preview = service.preview_privacy_request(rid, ADMIN)
    for flags in ({"legacy_auth": True}, {"showcase_access": True}, {"showcase_full_access": True},
                  {"original_role": "researcher"}, {"role": "parent"}):
        actor = {**ADMIN, **flags}
        for call in (
            lambda: service.list_reviewer_requests(actor, status="", page=1, page_size=1),
            lambda: service.get_reviewer_request(rid, actor),
            lambda: service.preview_privacy_request(rid, actor),
            lambda: _approve(service, preview, actor, "denied"),
            lambda: _execute(service, preview, actor, "denied", dry=True),
            lambda: _transition(service, rid, actor, "reject", "denied"),
            lambda: service.get_deletion_verification(rid, actor),
        ):
            with _error(service, "forbidden", 403):
                call()
    original_id = service.new_id
    monkeypatch.setattr(service, "new_id", lambda kind: "fixed" if kind == "privacy_approval" else original_id(kind))
    _approve(service, preview, FIRST, "one")
    with pytest.raises(sqlite3.IntegrityError):
        _approve(service, preview, ADMIN, "two")
    assert _audit_count(review, rid, "privacy_execution_approved") == 1


def test_slim_participant_database_needs_no_work_items(review):
    service = review.service
    with review.db.get_connection() as conn:
        conn.execute("DROP TABLE research_work_items")
    rid = _claim(service)
    _transition(service, rid, ADMIN, "reject", "reject")
    pending = service.appeal_participant_request(rid, OWNER, "appeal", "retry")
    assert pending["status"] == "pending"
    cancelled = service.cancel_participant_request(rid, OWNER, "cancel", "stop")
    assert cancelled["status"] == "cancelled"
    assert service.cancel_participant_request(rid, OWNER, "cancel", "stop")["already_processed"]
