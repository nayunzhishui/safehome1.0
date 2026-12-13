# Author: Antigravity | Date: 2026-12-01 | Tool created by Antigravity
"""W2-03 tests: commerce hard suppression contract, 2C/2B channel isolation, self-delete & audit chain."""

from __future__ import annotations

import importlib
import json
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

import pytest


PROJECT_ROOT = Path(__file__).resolve().parents[2]
BACKEND_ROOT = PROJECT_ROOT / "backend"
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

FAKE_SKU = {
    "id": "deep_report_single",
    "name": "深度报告（单次）",
    "price_fen": 990,
    "on_sale": True,
    "platforms": ["android", "pc"],
    "entitlements": [{"type": "deep_report", "valid_days": 7}],
}


def _fresh_app(tmp_path, monkeypatch, *, app_env="development", extra_env=None):
    for name in list(sys.modules):
        if name in {"app", "config", "database", "models"} or name.startswith(("routes.", "services.")):
            sys.modules.pop(name, None)
    effective_env = "validation" if app_env == "production" else app_env
    monkeypatch.setenv("APP_ENV", effective_env)
    monkeypatch.setenv("DB_PROVIDER", "sqlite")
    monkeypatch.setenv(
        "DATABASE_DATA_WATERMARK",
        "synthetic_validation_only" if effective_env == "validation" else "local_fake_only",
    )
    monkeypatch.setenv("DATABASE_PATH", str(tmp_path / f"w2_03_{app_env}.sqlite3"))
    monkeypatch.setenv("CONTENT_DIR", str(PROJECT_ROOT / "content"))
    monkeypatch.setenv("COMMERCE_ENABLED", "1")
    monkeypatch.setenv("SECRET_KEY", "w2-03-test-secret-key-at-least-32-chars")
    monkeypatch.setenv("ADMIN_EXPORT_TOKEN", "w2-03-test-admin-export-token")
    for key in (
        "DEPLOYMENT_CHANNEL",
        "HUMAN_REVIEW_QUEUE_ENABLED",
        "DUTY_SUPERVISOR_ROSTER_CONFIGURED",
        "SIGNED_EMERGENCY_PROTOCOL_ID",
        "SUPERVISION_LEGACY_DEV_ALLOW",
    ):
        monkeypatch.delenv(key, raising=False)
    for key, val in (extra_env or {}).items():
        monkeypatch.setenv(key, str(val))
    app = importlib.import_module("app").app
    if app_env == "production":
        app.config["APP_ENV"] = "production"
    app.config["TESTING"] = True
    return app


def _register(client, username: str, role: str = "parent"):
    resp = client.post(
        "/api/auth/register",
        json={"username": username, "password": "W203-StrongPassword!", "role": role},
    )
    assert resp.status_code == 201, resp.get_json()
    data = resp.get_json()["data"]
    return data["user"]["id"], data["token"], {"Authorization": f"Bearer {data['token']}"}


def test_commerce_hard_suppression_exact_contract_and_recovery(tmp_path, monkeypatch):
    app = _fresh_app(tmp_path, monkeypatch)
    commerce_service = importlib.import_module("services.commerce_service")
    commerce_routes = importlib.import_module("routes.commerce")
    monkeypatch.setattr(commerce_service, "load_skus", lambda include_off_sale=False: [FAKE_SKU])
    monkeypatch.setattr(commerce_routes, "load_skus", lambda include_off_sale=False: [FAKE_SKU])

    client = app.test_client()
    user_id, _token, headers = _register(client, "w203-commerce-parent")

    # Baseline before safety event: SKUs listed & deep report preview allows commerce.
    baseline_skus = client.get("/api/commerce/skus", headers=headers)
    assert baseline_skus.status_code == 200
    assert len(baseline_skus.get_json()["data"]["items"]) == 1
    assert baseline_skus.get_json()["data"]["commerce_suppression"]["suppressed"] is False

    baseline_preview = client.get("/api/deep-report/preview", headers=headers)
    assert baseline_preview.status_code == 200
    assert baseline_preview.get_json()["data"]["commerce_enabled"] is True

    # Trigger high risk -> 72h global cooldown.
    diary_resp = client.post(
        "/api/diaries",
        headers=headers,
        json={
            "scene": "高压崩溃",
            "event_description": "今天真的活不下去了，想结束自己的生命。",
            "parent_emotion": "绝望",
            "parent_emotion_intensity": 9,
        },
    )
    assert diary_resp.status_code == 201
    assert diary_resp.get_json()["data"]["risk_assessment"]["risk_tier"] == "high"

    # 1) GET /api/commerce/skus MUST return HTTP 200 with empty items + suppression reason.
    suppressed_skus = client.get("/api/commerce/skus", headers=headers)
    assert suppressed_skus.status_code == 200
    skus_data = suppressed_skus.get_json()["data"]
    assert skus_data["enabled"] is True
    assert skus_data["items"] == []
    assert skus_data["commerce_suppression"]["suppressed"] is True
    assert skus_data["commerce_suppression"]["scope"] == "global_72h_cooldown"

    # 2) POST /api/commerce/orders MUST return HTTP 403 with exact error code.
    blocked_order = client.post(
        "/api/commerce/orders",
        headers=headers,
        json={"sku_id": "deep_report_single", "platform": "android"},
    )
    assert blocked_order.status_code == 403
    err = blocked_order.get_json()["error"]
    assert err["code"] == "commerce_suppressed_for_safety"
    assert err["details"]["commerce_suppression"]["suppressed"] is True
    assert err["details"]["commerce_suppression"]["scope"] == "global_72h_cooldown"

    # 3) Direct commerce_service.create_order() fallback guard also blocks bypass.
    payment_provider = importlib.import_module("services.payment_provider").get_provider("development")
    with app.app_context():
        with pytest.raises(commerce_service.CommerceError) as exc_info:
            commerce_service.create_order(user_id, "deep_report_single", "android", payment_provider)
    assert exc_info.value.code == "commerce_suppressed_for_safety"
    assert exc_info.value.status == 403

    # 4) deep_report preview MUST force commerce_enabled=False with suppression payload.
    suppressed_preview = client.get("/api/deep-report/preview", headers=headers)
    assert suppressed_preview.status_code == 200
    preview_data = suppressed_preview.get_json()["data"]
    assert preview_data["commerce_enabled"] is False
    assert preview_data["commerce_suppression"]["suppressed"] is True
    assert preview_data["commerce_suppression"]["scope"] == "global_72h_cooldown"

    # 5) After 72h expiry and user-initiated resume, commerce works again.
    database = importlib.import_module("database")
    with database.get_connection() as conn:
        conn.execute(
            "UPDATE user_safety_states SET cooldown_until_iso = ? WHERE user_id = ?",
            ((datetime.now(timezone.utc) - timedelta(hours=1)).isoformat(), user_id),
        )
        conn.commit()
    resumed = client.post("/api/safety/resume-normal", headers=headers)
    assert resumed.status_code == 200
    assert resumed.get_json()["data"]["commerce_suppression"]["suppressed"] is False

    recovered_skus = client.get("/api/commerce/skus", headers=headers)
    assert recovered_skus.status_code == 200
    assert len(recovered_skus.get_json()["data"]["items"]) == 1

    recovered_order = client.post(
        "/api/commerce/orders",
        headers=headers,
        json={"sku_id": "deep_report_single", "platform": "android"},
    )
    assert recovered_order.status_code == 201

    recovered_preview = client.get("/api/deep-report/preview", headers=headers)
    assert recovered_preview.status_code == 200
    assert recovered_preview.get_json()["data"]["commerce_enabled"] is True


def test_channel_isolation_public_2c_vs_contracted_2b_batch(tmp_path, monkeypatch):
    # 1) Explicit public_2c -> participant async supervision (POST /mine /withdraw) allowed without live queue;
    #    all staff/detail routes remain physically absent (404/405).
    app_2c = _fresh_app(
        tmp_path / "public2c",
        monkeypatch,
        app_env="development",
        extra_env={"DEPLOYMENT_CHANNEL": "public_2c", "HUMAN_REVIEW_QUEUE_ENABLED": "1"},
    )
    config_mod = importlib.import_module("config")
    eff_2c = config_mod.effective_deployment_channel(app_2c.config)
    assert eff_2c["deployment_channel"] == "public_2c"
    assert eff_2c["human_review_queue_enabled"] is False
    assert eff_2c["requires_human_review_allowed"] is False

    client_2c = app_2c.test_client()
    _uid, _tok, headers_2c = _register(client_2c, "w203-public2c-parent")
    resp_2c_post = client_2c.post(
        "/api/supervision",
        headers=headers_2c,
        json={"message": "希望有老师看一下我的情况"},
    )
    assert resp_2c_post.status_code == 201, resp_2c_post.get_json()
    item_2c = resp_2c_post.get_json()["data"]
    assert item_2c["priority"] == "normal" and item_2c["due_at"] is None
    assert "非实时" in item_2c["sla_notice"]
    assert item_2c["risk"]["requires_human_review"] is False
    mine_2c = client_2c.get("/api/supervision/mine", headers=headers_2c)
    assert mine_2c.status_code == 200
    assert [row["id"] for row in mine_2c.get_json()["data"]["items"]] == [item_2c["id"]]
    withdraw_2c = client_2c.post(f"/api/supervision/{item_2c['id']}/withdraw", headers=headers_2c)
    assert withdraw_2c.status_code == 200
    assert withdraw_2c.get_json()["data"]["status"] == "closed"
    assert withdraw_2c.get_json()["data"]["resolution_code"] == "user_withdrawn"
    assert client_2c.get("/api/supervision", headers=headers_2c).status_code == 405
    assert client_2c.get("/api/supervision/nonexistent", headers=headers_2c).status_code == 404
    assert client_2c.post(f"/api/supervision/{item_2c['id']}/reply", headers=headers_2c, json={"reply": "no"}).status_code == 404

    high_2c = client_2c.post(
        "/api/supervision",
        headers=headers_2c,
        json={"message": "女儿刚才哭着说她不想活了，想从窗口跳下去。"},
    )
    assert high_2c.status_code == 201
    high_data = high_2c.get_json()["data"]
    assert high_data["risk"]["risk_level"] == "high"
    assert high_data["risk"]["requires_human_review"] is False
    assert high_data["risk"]["safety_route"] == "deterministic_crisis_handoff"
    assert high_data["priority"] == "normal" and high_data["due_at"] is None
    db_2c = importlib.import_module("database")
    with app_2c.app_context(), db_2c.get_connection() as conn:
        assert conn.execute("SELECT COUNT(*) FROM risk_review_records").fetchone()[0] == 0

    ure = importlib.import_module("services.unified_risk_engine")
    with app_2c.app_context():
        eval_2c = ure.evaluate_unified_risk({"text": "女儿刚才哭着说她不想活了，想从窗口跳下去。"})
        assert eval_2c["requires_human_review"] is False
        assert eval_2c["deployment_channel"] == "public_2c"

    # 2) Production default (no DEPLOYMENT_CHANNEL set) -> public_2c async participant routes open, staff routes absent.
    app_prod = _fresh_app(tmp_path / "prod2c", monkeypatch, app_env="production")
    client_prod = app_prod.test_client()
    _uid_p, _tok_p, headers_p = _register(client_prod, "w203-prod2c-parent")
    resp_prod = client_prod.post(
        "/api/supervision",
        headers=headers_p,
        json={"message": "测试生产 2C 异步留言"},
    )
    assert resp_prod.status_code == 201, resp_prod.get_json()
    prod_item = resp_prod.get_json()["data"]
    assert prod_item["priority"] == "normal" and prod_item["due_at"] is None
    assert "非实时" in prod_item["sla_notice"]
    assert client_prod.get("/api/supervision/mine", headers=headers_p).status_code == 200
    assert client_prod.post(f"/api/supervision/{prod_item['id']}/withdraw", headers=headers_p).status_code == 200
    assert client_prod.get("/api/supervision", headers=headers_p).status_code == 405
    assert client_prod.get(f"/api/supervision/{prod_item['id']}", headers=headers_p).status_code == 404
    assert client_prod.post(f"/api/supervision/{prod_item['id']}/reply", headers=headers_p, json={"reply": "no"}).status_code == 404

    # 3) Incomplete contracted_2b_batch deployments do not register supervision.
    incomplete_configs = [
        {"DEPLOYMENT_CHANNEL": "contracted_2b_batch", "HUMAN_REVIEW_QUEUE_ENABLED": "0", "DUTY_SUPERVISOR_ROSTER_CONFIGURED": "1", "SIGNED_EMERGENCY_PROTOCOL_ID": "PROTO-001"},
        {"DEPLOYMENT_CHANNEL": "contracted_2b_batch", "HUMAN_REVIEW_QUEUE_ENABLED": "1", "DUTY_SUPERVISOR_ROSTER_CONFIGURED": "0", "SIGNED_EMERGENCY_PROTOCOL_ID": "PROTO-001"},
        {"DEPLOYMENT_CHANNEL": "contracted_2b_batch", "HUMAN_REVIEW_QUEUE_ENABLED": "1", "DUTY_SUPERVISOR_ROSTER_CONFIGURED": "1", "SIGNED_EMERGENCY_PROTOCOL_ID": ""},
    ]
    for idx, env_map in enumerate(incomplete_configs):
        app_bad = _fresh_app(tmp_path / f"bad2b_{idx}", monkeypatch, extra_env=env_map)
        cfg_bad = importlib.import_module("config")
        eff_bad = cfg_bad.effective_deployment_channel(app_bad.config)
        assert eff_bad["deployment_channel"] == "public_2c"
        assert eff_bad["downgraded"] is True
        assert len(eff_bad["missing_preconditions"]) == 1

        client_bad = app_bad.test_client()
        _, _, hdr_bad = _register(client_bad, f"w203-bad2b-{idx}")
        resp_bad = client_bad.post("/api/supervision", headers=hdr_bad, json={"message": "需要人工督导"})
        assert resp_bad.status_code == 404
        assert "supervision" not in app_bad.blueprints

    # 4) contracted_2b_batch with all 3 preconditions -> allowed (201) + risk engine marks human review.
    app_ok = _fresh_app(
        tmp_path / "ok2b",
        monkeypatch,
        extra_env={
            "DEPLOYMENT_CHANNEL": "contracted_2b_batch",
            "HUMAN_REVIEW_QUEUE_ENABLED": "1",
            "DUTY_SUPERVISOR_ROSTER_CONFIGURED": "1",
            "SIGNED_EMERGENCY_PROTOCOL_ID": "PROTO-2B-2026-001",
        },
    )
    cfg_ok = importlib.import_module("config")
    eff_ok = cfg_ok.effective_deployment_channel(app_ok.config)
    assert eff_ok["deployment_channel"] == "contracted_2b_batch"
    assert eff_ok["preconditions_met"] is True

    client_ok = app_ok.test_client()
    _, _, hdr_ok = _register(client_ok, "w203-ok2b-parent")
    resp_ok = client_ok.post("/api/supervision", headers=hdr_ok, json={"message": "想请签约督导老师协助梳理"})
    assert resp_ok.status_code == 201, resp_ok.get_json()
    req_id = resp_ok.get_json()["data"]["id"]
    assert client_ok.get(f"/api/supervision/{req_id}", headers=hdr_ok).status_code == 200

    ure_ok = importlib.import_module("services.unified_risk_engine")
    with app_ok.app_context():
        eval_2b = ure_ok.evaluate_unified_risk({"text": "女儿刚才哭着说她不想活了，想从窗口跳下去。"})
        assert eval_2b["requires_human_review"] is True
        assert eval_2b["deployment_channel"] == "contracted_2b_batch"


def test_2c_self_delete_full_lifecycle_and_immutable_audit_chain(tmp_path, monkeypatch):
    app = _fresh_app(
        tmp_path,
        monkeypatch,
        extra_env={"DEPLOYMENT_CHANNEL": "public_2c"},
    )
    commerce_service = importlib.import_module("services.commerce_service")
    commerce_routes = importlib.import_module("routes.commerce")
    monkeypatch.setattr(commerce_service, "load_skus", lambda include_off_sale=False: [FAKE_SKU])
    monkeypatch.setattr(commerce_routes, "load_skus", lambda include_off_sale=False: [FAKE_SKU])

    client = app.test_client()
    user_id, _token, headers = _register(client, "w203-self-delete-user")

    # Seed personal diary, emotion thermometer, and a paid financial order.
    assert client.post(
        "/api/diaries",
        headers=headers,
        json={"scene": "作业", "event_description": "普通情绪记录待清理", "parent_emotion": "着急", "parent_emotion_intensity": 5},
    ).status_code == 201
    assert client.post(
        "/api/emotion-thermometer",
        headers=headers,
        json={"intensity_level": 5, "brief_text": "记录体温"},
    ).status_code == 201
    order_resp = client.post(
        "/api/commerce/orders",
        headers=headers,
        json={"sku_id": "deep_report_single", "platform": "android"},
    )
    assert order_resp.status_code == 201
    order_id = order_resp.get_json()["data"]["order_id"]

    # Initial status: none
    status0 = client.get("/api/privacy/self-delete/status", headers=headers)
    assert status0.status_code == 200
    assert status0.get_json()["data"]["status"] == "none"

    # Missing or false double confirmation -> 400
    assert client.post("/api/privacy/self-delete/request", headers=headers, json={}).status_code == 400
    bad_confirm = client.post(
        "/api/privacy/self-delete/request",
        headers=headers,
        json={"confirm_delete": False},
    )
    assert bad_confirm.status_code == 400
    assert bad_confirm.get_json()["error"]["code"] == "confirmation_required"

    # Confirmed request -> 201 with 7-day cooling-off
    req1 = client.post(
        "/api/privacy/self-delete/request",
        headers=headers,
        json={"confirm_delete": True, "reason": "账号不再使用"},
    )
    assert req1.status_code == 201
    req1_data = req1.get_json()["data"]
    assert req1_data["status"] == "cooling_off"
    assert req1_data["cooling_off_days"] == 7
    assert req1_data["can_cancel"] is True
    assert req1_data["scheduled_delete_at"]

    # Cancel during cooling-off -> status becomes cancelled
    cancel_resp = client.post("/api/privacy/self-delete/cancel", headers=headers)
    assert cancel_resp.status_code == 200
    assert cancel_resp.get_json()["data"]["status"] == "cancelled"
    assert cancel_resp.get_json()["data"]["can_cancel"] is False

    # Re-request self-delete -> enters new 7-day cooling-off
    req2 = client.post(
        "/api/privacy/self-delete/request",
        headers=headers,
        json={"confirm_delete": True},
    )
    assert req2.status_code == 201
    scheduled_at = datetime.fromisoformat(req2.get_json()["data"]["scheduled_delete_at"])

    privacy_service = importlib.import_module("services.privacy_request_service")
    database = importlib.import_module("database")

    # Before 7 days elapsed: nothing executed
    with app.app_context():
        early = privacy_service.execute_due_self_deletions(now=scheduled_at - timedelta(hours=1))
    assert early["executed_count"] == 0

    # After 7 days elapsed: executed automatically without 5-gate admin approval
    with app.app_context():
        due = privacy_service.execute_due_self_deletions(now=scheduled_at + timedelta(minutes=1))
    assert due["executed_count"] == 1
    replacement = due["executed"][0]["replacement_user_id"]
    assert replacement.startswith("deleted_")

    with database.get_connection() as conn:
        # Personal tables cleared
        assert conn.execute("SELECT COUNT(*) FROM emotion_diaries WHERE user_id = ?", (user_id,)).fetchone()[0] == 0
        assert conn.execute("SELECT COUNT(*) FROM emotion_thermometer WHERE user_id = ?", (user_id,)).fetchone()[0] == 0
        assert conn.execute("SELECT COUNT(*) FROM user_safety_states WHERE user_id = ?", (user_id,)).fetchone()[0] == 0
        # Financial order preserved for reconciliation with anonymized user_id
        order_row = conn.execute("SELECT user_id, amount_fen FROM orders WHERE id = ?", (order_id,)).fetchone()
        assert order_row is not None
        assert order_row["user_id"] == replacement
        assert order_row["user_id"] != user_id
        assert order_row["amount_fen"] == 990
        # User anonymized and auth_epoch bumped
        user_row = conn.execute("SELECT status, username, password_hash, auth_epoch FROM users WHERE id = ?", (user_id,)).fetchone()
        assert user_row["status"] == "deleted"
        assert user_row["username"] is None
        assert user_row["password_hash"] is None
        assert int(user_row["auth_epoch"]) >= 1
        # Tamper-evident audit chain remains 100% intact!
        chain = database.verify_audit_chain(conn)
        assert chain["valid"] is True, chain
        assert chain["ok"] is True, chain
        assert conn.execute("SELECT COUNT(*) FROM audit_logs WHERE action = 'privacy_self_delete_executed'").fetchone()[0] == 1

    # Old JWT token is rejected after deletion (deleted account / revoked auth_epoch)
    me_after = client.get("/api/auth/me", headers=headers)
    assert me_after.status_code in {401, 403}


def test_consent_pagination_and_public_2c_production_filter(tmp_path, monkeypatch):
    # 1) Pagination in development
    app = _fresh_app(tmp_path / "consent_dev", monkeypatch, app_env="development")
    client = app.test_client()
    _uid, _tok, headers = _register(client, "w203-consent-page")

    consent_types = [
        "user_agreement",
        "privacy_policy",
        "non_diagnostic_notice",
        "service_data",
        "quality_evaluation",
        "contact_permission",
        "anonymous_research",
    ]
    for ctype in consent_types:
        resp = client.post("/api/consent", headers=headers, json={"consent_type": ctype, "agreed": True})
        assert resp.status_code == 201, resp.get_json()

    page1 = client.get("/api/consent?limit=2&offset=0", headers=headers)
    assert page1.status_code == 200
    d1 = page1.get_json()["data"]
    assert d1["count"] == 2
    assert d1["total"] == 7
    assert d1["limit"] == 2
    assert d1["offset"] == 0
    assert d1["has_more"] is True

    page2 = client.get("/api/consent?limit=2&offset=2", headers=headers)
    d2 = page2.get_json()["data"]
    assert d2["count"] == 2
    assert d2["offset"] == 2
    assert d2["has_more"] is True
    assert {i["id"] for i in d1["items"]}.isdisjoint({i["id"] for i in d2["items"]})

    page_last = client.get("/api/consent?limit=2&offset=6", headers=headers)
    d_last = page_last.get_json()["data"]
    assert d_last["count"] == 1
    assert d_last["has_more"] is False

    clamped = client.get("/api/consent?limit=999&offset=0", headers=headers).get_json()["data"]
    assert clamped["limit"] == 200
    assert clamped["count"] == 7
    assert clamped["has_more"] is False

    # 2) Production + public_2c rejects all 5 non-2C research consent types
    app_prod = _fresh_app(
        tmp_path / "consent_prod",
        monkeypatch,
        app_env="production",
        extra_env={"DEPLOYMENT_CHANNEL": "public_2c"},
    )
    client_prod = app_prod.test_client()
    _, _, headers_prod = _register(client_prod, "w203-consent-prod")

    blocked_types = (
        "model_training",
        "ai_assistance",
        "relationship_analysis",
        "secondary_research",
        "research_authorization",
    )
    for ctype in blocked_types:
        resp = client_prod.post(
            "/api/consent",
            headers=headers_prod,
            json={"consent_type": ctype, "agreed": True},
        )
        assert resp.status_code == 403, (ctype, resp.get_json())
        assert resp.get_json()["error"]["code"] == "consent_type_not_allowed_in_public_2c"

    for allowed_type in ("user_agreement", "privacy_policy", "non_diagnostic_notice", "service_data"):
        resp = client_prod.post(
            "/api/consent",
            headers=headers_prod,
            json={"consent_type": allowed_type, "agreed": True},
        )
        assert resp.status_code == 201, (allowed_type, resp.get_json())

    # Guard: production risk triage flag remains false pending clinical review
    contract = json.loads((PROJECT_ROOT / "content" / "unified_risk_triage.json").read_text(encoding="utf-8"))
    assert contract["enabled_for_production"] is False
    assert contract["review_status"] == "pending_clinical_review"


def test_admin_privacy_execution_never_updates_audit_logs_and_keeps_chain_valid(tmp_path, monkeypatch):
    service_source = (BACKEND_ROOT / "services" / "privacy_request_service.py").read_text(encoding="utf-8")
    assert "UPDATE audit_logs" not in service_source

    app = _fresh_app(tmp_path / "admin_priv", monkeypatch)
    app.config.update(PRIVACY_EXECUTION_ENABLED=True, PRIVACY_RETENTION_POLICY_APPROVED=True)
    client = app.test_client()
    owner_id, _owner_tok, owner_headers = _register(client, "w203-admin-del-owner")
    admin_id, _admin_tok, admin_headers = _register(client, "w203-admin-del-admin")

    database = importlib.import_module("database")
    with database.get_connection() as conn:
        conn.execute("UPDATE users SET role = 'admin' WHERE id = ?", (admin_id,))
        conn.commit()

    assert client.post(
        "/api/diaries",
        headers=owner_headers,
        json={"scene": "作业", "event_description": "ADMIN_DELETE_RAW_TEXT", "parent_emotion": "着急"},
    ).status_code == 201
    req = client.post("/api/privacy/delete-my-data", headers=owner_headers, json={"reason": "申请删除"})
    assert req.status_code == 201
    req_id = req.get_json()["data"]["id"]

    start = client.post(
        f"/api/privacy/admin/requests/{req_id}/transition",
        headers={**admin_headers, "Idempotency-Key": "w203-start"},
        json={"action": "start_processing", "scope": ["account_identity", "participant_records"], "note": "start"},
    )
    assert start.status_code == 200
    version = start.get_json()["data"]["request"]["version"]

    executed = client.post(
        f"/api/privacy/admin/requests/{req_id}/execute",
        headers={**admin_headers, "Idempotency-Key": "w203-exec"},
        json={"dry_run": False, "expected_version": version},
    )
    assert executed.status_code == 200, executed.get_json()

    with database.get_connection() as conn:
        chain = database.verify_audit_chain(conn)
        assert chain["valid"] is True, chain
        assert chain["ok"] is True, chain
        assert conn.execute("SELECT COUNT(*) FROM audit_logs WHERE action = 'privacy_account_deleted_redaction'").fetchone()[0] == 1
        assert conn.execute("SELECT COUNT(*) FROM emotion_diaries WHERE user_id = ?", (owner_id,)).fetchone()[0] == 0
