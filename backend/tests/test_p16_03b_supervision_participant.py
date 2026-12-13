# Author: Antigravity | Date: 2026-12-12 | Tool created by Antigravity
"""Standalone participant blueprint acceptance checks. No production app registration."""

import importlib
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from threading import Barrier

import pytest
from flask import Flask


ROOT = Path(__file__).resolve().parents[2]
URL = "/api/supervision"
HIGH = {"message": "女儿刚说不想活了想去跳楼"}
CONTRACTED = {
    "DEPLOYMENT_CHANNEL": "contracted_2b_batch",
    "HUMAN_REVIEW_QUEUE_ENABLED": True,
    "DUTY_SUPERVISOR_ROSTER_CONFIGURED": True,
    "SIGNED_EMERGENCY_PROTOCOL_ID": "synthetic-2b",
}


@pytest.fixture
def app(tmp_path, monkeypatch):
    monkeypatch.syspath_prepend(str(ROOT / "backend"))
    for name in list(sys.modules):
        if name in {"app", "config", "database", "models"} or name.startswith(("routes.", "services.")):
            sys.modules.pop(name, None)
    for key, value in {
        "APP_ENV": "validation",
        "DATABASE_DATA_WATERMARK": "synthetic_validation_only",
        "DATABASE_PATH": str(tmp_path / "participant.sqlite3"),
        "DB_PROVIDER": "sqlite",
        "CONTENT_DIR": str(ROOT / "content"),
        "SECRET_KEY": "test-only-supervision-participant-secret",
    }.items():
        monkeypatch.setenv(key, value)
    from config import Config
    from database import get_connection, init_db, now_iso
    from routes.auth_utils import generate_auth_token
    from routes.supervision_participant import participant_bp
    from services.schema_migration_service import apply_pending_schema_migrations

    app = Flask(__name__, static_folder=None)
    app.config.from_object(Config)
    app.config.update(TESTING=True, APP_ENV="production", MINOR_SAFEGUARDS_ENFORCED=True,
                      DEPLOYMENT_CHANNEL="public_2c", LEGACY_ADMIN_TOKEN_ENABLED=False)
    app.register_blueprint(participant_bp)
    app.headers_for = {}
    with app.app_context():
        init_db()
        with get_connection() as conn:
            apply_pending_schema_migrations(conn)
            for uid in ("parent", "other", "student", "supervisor", "researcher", "admin"):
                role = "parent" if uid == "other" else uid
                conn.execute(
                    "INSERT INTO users (id, nickname, role, status, auth_epoch, created_at, updated_at) "
                    "VALUES (?, ?, ?, 'active', 1, ?, ?)", (uid, uid, role, now_iso(), now_iso()),
                )
                token = generate_auth_token({"id": uid, "role": role, "auth_epoch": 1})
                app.headers_for[uid] = {"Authorization": f"Bearer {token}"}
            conn.commit()
    return app


def test_exact_rule_set_and_legacy_ids(app):
    full = Flask("full", static_folder=None)
    full.register_blueprint(importlib.import_module("routes.supervision").bp)
    rules = {
        (rule.rule, method): rule.endpoint
        for rule in app.url_map.iter_rules() for method in rule.methods - {"HEAD", "OPTIONS"}
    }
    assert rules == {
        (URL, "POST"): "supervision.create_supervision_request",
        (URL + "/mine", "GET"): "supervision.list_own_supervision_requests",
        (URL + "/<request_id>/withdraw", "POST"): "supervision.withdraw_own_supervision_request",
    }
    for endpoint in rules.values():
        assert app.view_functions[endpoint] is full.view_functions[endpoint]
    client = app.test_client()
    assert client.get(URL).status_code == 405
    for path in ("/abc", "/abc/reviewer", "/abc/acknowledge", "/abc/reply", "/abc/resolve"):
        assert client.options(URL + path).status_code == 404


def test_default_channel_owner_lifecycle_and_replay(app):
    app.config.pop("DEPLOYMENT_CHANNEL")
    client = app.test_client()
    owner, other = app.headers_for["parent"], app.headers_for["other"]
    payload = {"message": "希望得到沟通建议。", "contact": "13800138000", "client_submission_id": "only-once"}
    created = client.post(URL, headers=owner, json=payload)
    assert created.status_code == 201, created.get_json()
    item = created.get_json()["data"]
    assert item["contact_masked"] == "138****8000" and "contact" not in item
    replay = client.post(URL, headers=owner, json=payload).get_json()["data"]
    assert replay["id"] == item["id"] and replay["idempotency_replayed"] is True
    assert client.post(URL, headers=owner, json={**payload, "message": "另一条"}).status_code == 409
    mine = client.get(URL + "/mine?user_id=other", headers=owner).get_json()["data"]
    assert mine["total"] == 1 and mine["items"][0]["id"] == item["id"]
    assert set(mine["items"][0]) == {
        "id", "message", "source_type", "source_id", "source_title", "status",
        "created_at", "reply_text", "replied_at", "resolution_reason",
    }
    assert client.get(URL + "/mine", headers=other).get_json()["data"]["items"] == []
    path = f"{URL}/{item['id']}/withdraw"
    assert client.post(path, headers=other).status_code == 403
    result = client.post(path, headers=owner)
    assert result.status_code == 200
    assert result.get_json()["data"]["resolution_code"] == "user_withdrawn"
    assert client.post(path, headers=owner).status_code == 409


def test_identity_minor_source_and_production_showcase_gates(app):
    client = app.test_client()
    for role in (None, "admin", "supervisor", "researcher"):
        headers = app.headers_for.get(role, {})
        status = 401 if role is None else 403
        assert client.post(URL, headers=headers, json=HIGH).status_code == status
        assert client.get(URL + "/mine", headers=headers).status_code == status
        assert client.post(URL + "/abc/withdraw", headers=headers).status_code == status
    blocked = client.post(URL, headers=app.headers_for["student"], json=HIGH)
    assert blocked.status_code == 403 and blocked.get_json()["error"]["code"] == "age_verification_required"
    for kind in ("assessment", "diary"):
        response = client.post(URL, headers=app.headers_for["parent"],
                               json={**HIGH, "source_type": kind, "source_id": "missing"})
        assert response.status_code == 404
    with app.app_context():
        from services.showcase_access_service import load_showcase_access

        policy = load_showcase_access()
        assert policy["blocked_by_profile"] and not policy["enabled"]
        assert not policy["researcher_platform_full_access"] and not policy["read_only_role_bypass"]
    headers = {**app.headers_for["parent"], "X-SafeHome-Researcher-Workspace": "1"}
    assert client.get(URL + "/mine", headers=headers).status_code == 200


def test_public_high_risk_keeps_safety_response_without_duty_queue(app):
    client = app.test_client()
    headers = {**app.headers_for["parent"], "Idempotency-Key": "high-once"}
    for status in (201, 200):
        result = client.post(URL, headers=headers, json=HIGH)
        assert result.status_code == status, result.get_json()
        item = result.get_json()["data"]
        risk = item["risk"]
        assessment = risk["risk_assessment"]
        assert risk["risk_level"] == item["risk_level"] == assessment["risk_tier"] == "high"
        assert risk["requires_human_review"] is assessment["requires_human_review"] is False
        assert risk["safety_route"] == assessment["safety_route"] == "deterministic_crisis_handoff"
        assert risk["safe_response"] and assessment["safe_response"]
        assert risk["allow_recommended_training_cards"] is False
        assert {h["number"] for h in assessment["hotlines_ordered"]} == {"12356", "120", "110", "12338"}
        assert item["priority"] == "normal" and item["due_at"] is None
        assert "非实时" in item["sla_notice"] and "15" not in item["sla_notice"]
    with app.app_context():
        from database import get_connection

        with get_connection() as conn:
            assert conn.execute("SELECT COUNT(*) FROM risk_review_records").fetchone()[0] == 0
            rows = conn.execute("SELECT priority, due_at, risk_level FROM supervision_requests").fetchall()
            assert [tuple(row) for row in rows] == [("normal", None, "high")]


@pytest.mark.parametrize("missing", ["HUMAN_REVIEW_QUEUE_ENABLED", "DUTY_SUPERVISOR_ROSTER_CONFIGURED",
                                     "SIGNED_EMERGENCY_PROTOCOL_ID"])
def test_incomplete_2b_cannot_fall_back_to_public(app, missing):
    app.config.update(CONTRACTED)
    app.config[missing] = "" if missing == "SIGNED_EMERGENCY_PROTOCOL_ID" else False
    client = app.test_client()
    for method, path in (("POST", URL), ("GET", URL + "/mine"), ("POST", URL + "/abc/withdraw")):
        assert client.options(path).status_code == 204
        result = client.open(path, method=method, headers=app.headers_for["parent"], json=HIGH)
        assert result.status_code == 403
        error = result.get_json()["error"]
        assert error["code"] == "supervision_preconditions_unmet"
        assert error["details"]["missing_preconditions"] == [missing]


@pytest.mark.parametrize("channel", ["contracted_2b_batch", "internal_admin"])
def test_staffed_channel_policy_preserved(app, channel):
    app.config.update(CONTRACTED)
    app.config["DEPLOYMENT_CHANNEL"] = channel
    response = app.test_client().post(URL, headers=app.headers_for["parent"], json=HIGH)
    assert response.status_code == 201
    item = response.get_json()["data"]
    assert item["due_at"] is not None
    if channel == "contracted_2b_batch":
        assert item["priority"] == "urgent" and item["risk"]["requires_human_review"] is True
        with app.app_context():
            from database import get_connection

            with get_connection() as conn:
                assert conn.execute("SELECT COUNT(*) FROM risk_review_records").fetchone()[0] == 1


def test_parallel_withdrawals_have_only_one_winner_and_one_audit(app):
    headers = app.headers_for["parent"]
    client = app.test_client()
    payload = {"message": "希望得到支持。"}
    req_id = client.post(URL, headers=headers, json=payload).get_json()["data"]["id"]
    barrier = Barrier(2, timeout=10)

    def withdraw():
        with app.test_client() as thread_client:
            barrier.wait()
            return thread_client.post(f"{URL}/{req_id}/withdraw", headers=headers).status_code

    with ThreadPoolExecutor(max_workers=2) as workers:
        responses = [workers.submit(withdraw) for _ in range(2)]
        assert sorted(f.result(timeout=20) for f in responses) == [200, 409]
    claimed_id = client.post(URL, headers=headers, json=payload).get_json()["data"]["id"]
    with app.app_context():
        from database import get_connection

        with get_connection() as conn:
            assert conn.execute(
                "SELECT COUNT(*) FROM supervision_request_events WHERE request_id=? AND action='withdrawn'", (req_id,)
            ).fetchone()[0] == 1
            assert conn.execute(
                "SELECT COUNT(*) FROM audit_logs WHERE target_id=? AND action='supervision_withdrawn'", (req_id,)
            ).fetchone()[0] == 1
            conn.execute("UPDATE supervision_requests SET status='acknowledged' WHERE id=?", (claimed_id,))
            conn.commit()
    assert client.post(f"{URL}/{claimed_id}/withdraw", headers=headers).status_code == 409


def test_real_create_app_public_2c_and_research_workspace_supervision_isolation(tmp_path, monkeypatch):
    monkeypatch.syspath_prepend(str(ROOT / "backend"))
    for name in list(sys.modules):
        if name in {"app", "config", "database", "models"} or name.startswith(("routes.", "services.")):
            sys.modules.pop(name, None)
    db_path = tmp_path / "factory-e2e.sqlite3"
    for key, value in {
        "APP_ENV": "development",
        "DATABASE_DATA_WATERMARK": "local_fake_only",
        "DATABASE_PATH": str(db_path),
        "DB_PROVIDER": "sqlite",
        "CONTENT_DIR": str(ROOT / "content"),
        "SECRET_KEY": "test-only-factory-supervision-secret",
        "RESEARCH_PARTICIPANT_SCOPE": "assigned",
    }.items():
        monkeypatch.setenv(key, value)

    app_mod = importlib.import_module("app")
    public_app = app_mod.create_app({
        "TESTING": True,
        "DEPLOYMENT_CHANNEL": "public_2c",
        "DATABASE_PATH": db_path,
        "CONTENT_DIR": ROOT / "content",
        "LEGACY_ADMIN_TOKEN_ENABLED": False,
    })
    internal_app = app_mod.create_app(
        {
            "TESTING": True,
            "DEPLOYMENT_CHANNEL": "internal_admin",
            "DATABASE_PATH": db_path,
            "CONTENT_DIR": ROOT / "content",
            "LEGACY_ADMIN_TOKEN_ENABLED": False,
            "RESEARCH_OPERATIONS_WRITE_ENABLED": True,
            "RESEARCH_PARTICIPANT_SCOPE": "assigned",
        },
        init_database=False,
    )

    sup_rules = {
        (rule.rule, method)
        for rule in public_app.url_map.iter_rules()
        if str(rule.rule).startswith(URL)
        for method in rule.methods - {"HEAD", "OPTIONS"}
    }
    assert sup_rules == {
        (URL, "POST"),
        (URL + "/mine", "GET"),
        (URL + "/<request_id>/withdraw", "POST"),
    }

    from database import get_connection, now_iso
    from routes.auth_utils import generate_auth_token

    headers = {}
    with public_app.app_context(), get_connection() as conn:
        now = now_iso()
        for uid, role in (("p-e2e", "parent"), ("r-e2e", "researcher"), ("s-e2e", "supervisor"), ("a-e2e", "admin")):
            conn.execute(
                "INSERT INTO users (id, nickname, role, status, auth_epoch, created_at, updated_at) "
                "VALUES (?, ?, ?, 'active', 1, ?, ?)",
                (uid, uid, role, now, now),
            )
            headers[uid] = {"Authorization": f"Bearer {generate_auth_token({'id': uid, 'role': role, 'auth_epoch': 1})}"}
        conn.execute(
            """INSERT INTO relationship_pilot_enrollments
               (id, user_id, assessment_result_id, worksheet_id, dimensions_json, radar_features_json,
                profile_json, consent_scope, assigned_researcher_id, status, review_status, created_at, updated_at)
               VALUES ('en-e2e', 'p-e2e', 'ar-e2e', 'student_profile_v1', '[]', '[]', '{}',
                       'pilot', 'r-e2e', 'enrolled', 'pending_review', ?, ?)""",
            (now, now),
        )
        for assign_id, actor_id, role in (("as-r", "r-e2e", "researcher"), ("as-s", "s-e2e", "supervisor")):
            conn.execute(
                """INSERT INTO research_scope_assignments
                   (id, enrollment_id, actor_id, assignment_role, status, assigned_by, created_at, updated_at)
                   VALUES (?, 'en-e2e', ?, ?, 'active', 'a-e2e', ?, ?)""",
                (assign_id, actor_id, role, now, now),
            )
        conn.commit()

    pub_client = public_app.test_client()
    # Public 2C staff endpoints physically absent.
    assert pub_client.get(URL, headers=headers["a-e2e"]).status_code == 405
    for suffix in ("/any", "/any/reviewer", "/any/acknowledge", "/any/reply", "/any/resolve"):
        assert pub_client.post(URL + suffix, headers=headers["a-e2e"], json={}).status_code == 404

    # High-risk 2C submission stays async with zero live risk_review_records.
    created = pub_client.post(URL, headers=headers["p-e2e"], json=HIGH)
    assert created.status_code == 201, created.get_json()
    item = created.get_json()["data"]
    assert item["priority"] == "normal" and item["due_at"] is None
    assert item["risk"]["requires_human_review"] is False
    assert item["risk"]["safety_route"] == "deterministic_crisis_handoff"
    with public_app.app_context(), get_connection() as conn:
        assert conn.execute("SELECT COUNT(*) FROM risk_review_records").fetchone()[0] == 0

    # Internal research workspace enforces supervisor/admin isolation for supervision queue, work item & human_support.
    int_client = internal_app.test_client()
    sup_queue = int_client.get("/api/research/queues?queue=supervision", headers=headers["s-e2e"])
    assert sup_queue.status_code == 200, sup_queue.get_json()
    work_item_id = sup_queue.get_json()["data"]["items"][0]["work_item_id"]

    assert int_client.get("/api/research/queues?queue=supervision", headers=headers["r-e2e"]).status_code == 403
    assert int_client.get(f"/api/research/work-items/{work_item_id}", headers=headers["r-e2e"]).status_code == 403
    assert int_client.post(
        f"/api/research/work-items/{work_item_id}/actions",
        headers={**headers["r-e2e"], "Idempotency-Key": "r-denied"},
        json={"action": "claim", "expected_version": 0},
    ).status_code == 403
    assert int_client.get(
        "/api/research/participants/p-e2e/modules/human_support", headers=headers["r-e2e"]
    ).status_code == 403

    sup_dossier = int_client.get(
        "/api/research/participants/p-e2e/modules/human_support", headers=headers["s-e2e"]
    )
    assert sup_dossier.status_code == 200 and sup_dossier.get_json()["data"]["total"] == 1

    # Once participant withdraws, the work item can no longer be claimed or listed as active.
    assert pub_client.post(f"{URL}/{item['id']}/withdraw", headers=headers["p-e2e"]).status_code == 200
    blocked_claim = int_client.post(
        f"/api/research/work-items/{work_item_id}/actions",
        headers={**headers["s-e2e"], "Idempotency-Key": "s-after-withdraw"},
        json={"action": "claim", "expected_version": 0},
    )
    assert blocked_claim.status_code == 409
    assert int_client.get("/api/research/queues?queue=supervision", headers=headers["s-e2e"]).get_json()["data"]["items"] == []
