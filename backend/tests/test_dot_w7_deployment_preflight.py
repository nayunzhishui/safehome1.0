"""Offline Wave 7B contract: no host inheritance, no generated env or secret output."""

from __future__ import annotations

import json
import os
import subprocess
import sys
from pathlib import Path

import pytest


ROOT = Path(__file__).resolve().parents[2]
SCRIPT = ROOT / "backend/scripts/check_production_switches.py"
EXAMPLE = ROOT / "config/production_features.enabled.example.env"
PUBLIC = "APP_ENV=production\nDEPLOYMENT_CHANNEL=public_2c\nAI_QA_ENABLED=0\n"
INTERNAL = PUBLIC.replace("public_2c", "internal_admin")


def run_check(path, channel, expected):
    # A bad surrounding port would break a direct Config import. Outside
    # flags must neither provision missing settings nor overrule this file.
    env = {key: os.environ[key] for key in (
        "SYSTEMROOT", "WINDIR", "PATH", "TEMP", "TMP", "TMPDIR", "PYTHONPATH",
    ) if key in os.environ}
    env.update(PYTHONDONTWRITEBYTECODE="1", MYSQL_PORT="invalid-host-value",
               DEPLOYMENT_CHANNEL="internal_admin", AI_QA_ENABLED="1",
               WECHAT_SECRET="outside-canary", STUDENT_ENTRY_ENABLED="0")
    result = subprocess.run(
        [sys.executable, "-B", str(SCRIPT), "--env-file", str(path), "--channel", channel],
        capture_output=True, text=True, encoding="utf-8", env=env, cwd=ROOT, timeout=20,
    )
    assert result.returncode == expected, result.stdout
    assert not result.stderr and "canary" not in result.stdout
    return json.loads(result.stdout)


def check(tmp_path, content, channel="public_2c", expected=0):
    path = tmp_path / "canary.env"
    path.write_text(content, encoding="utf-8")
    before = path.read_bytes()
    report = run_check(path, channel, expected)
    assert before == path.read_bytes()
    assert list(tmp_path.iterdir()) == [path]
    return report


def test_example_is_internal_only_and_not_ready_to_ship():
    result = run_check(EXAMPLE, "internal_admin", 1)
    assert result["channel_matches"] and result["ai_disabled"]
    assert not result["switches"]["commerce_enabled"]
    assert not result["switches"]["payment_ready"]
    assert result["switches"]["student_entry_enabled"]
    assert result["switches"]["research_operations_write_enabled"]
    assert result["switches"]["content_governance_publish_enabled"]
    missing = result["missing_or_placeholder"]
    assert "WECHAT_TRAINING_DUE_TEMPLATE_ID" in missing["wechat_send"]
    assert "WECHAT_PAY_PRIVATE_KEY" in missing["wechat_v3"]
    assert "WECHAT_XPAY_TOKEN" in missing["xpay"]
    assert "PRIVACY_TOMBSTONE_SECRET" in missing["privacy"]
    assert {"privacy_secret_missing_or_short", "wechat_send_unconfigured",
            "disabled_ai_requires_inactive_provider"} <= set(result["blockers"])
    assert not run_check(EXAMPLE, "public_2c", 1)["channel_matches"]


def test_public_and_internal_defaults_and_overrides(tmp_path):
    public = check(tmp_path, PUBLIC)
    assert public["ok"] and public["ai_disabled"]
    assert public["switches"]["student_entry_enabled"]
    for key in ("research_operations_write_enabled", "content_governance_publish_enabled"):
        assert not public["switches"][key]
    internal = check(tmp_path, INTERNAL + "RESEARCH_PARTICIPANT_SCOPE=all\n", "internal_admin")
    assert internal["switches"]["research_operations_write_enabled"]
    assert internal["switches"]["content_governance_publish_enabled"]
    off = check(tmp_path, INTERNAL + "RESEARCH_OPERATIONS_WRITE_ENABLED=0\n"
                "CONTENT_GOVERNANCE_PUBLISH_ENABLED=0\nSTUDENT_ENTRY_ENABLED=0\n", "internal_admin")
    assert not any(off["switches"].values())


@pytest.mark.parametrize("key", [
    "CONTENT_GOVERNANCE_PUBLISH_ENABLED", "RESEARCH_OPERATIONS_WRITE_ENABLED",
    "HUMAN_REVIEW_QUEUE_ENABLED", "OPERATIONS_LOCAL_RELEASE_ENABLED",
    "PRIVACY_PRODUCTION_EXECUTION_ENABLED",
])
def test_public_explicit_internal_flags_blocked(tmp_path, key):
    report = check(tmp_path, PUBLIC + f"{key}=1\n", expected=1)
    assert "internal_only:" + key in report["blockers"]


@pytest.mark.parametrize("key", [
    "AI_QA_ENABLED", "AI_QA_SANDBOX_ENABLED", "AI_QA_REAL_PROVIDER_ENABLED",
    "SAFETY_SCHEDULER_ENABLED", "OFFLINE_PRODUCTION_REPLACEMENT_ALLOWED",
    "OFFLINE_EXTERNAL_INGEST_ENABLED", "RELIABILITY_FAULT_INJECTION_ENABLED",
    "TRUST_CLOUDBASE_IDENTITY_HEADERS",
])
def test_requested_forbidden_flags_cannot_hide_behind_effective_values(tmp_path, key):
    content = INTERNAL.replace("AI_QA_ENABLED=0\n", "") + f"{key}=true\n"
    report = check(tmp_path, content, "internal_admin", 1)
    assert "must_be_off:" + key in report["blockers"]


def test_privacy_requires_separate_approval_and_provisioned_secret(tmp_path):
    content = INTERNAL + "PRIVACY_PRODUCTION_EXECUTION_ENABLED=1\n"
    short = check(tmp_path, content + "PRIVACY_TOMBSTONE_SECRET=" + "x" * 31, "internal_admin", 1)
    assert {"privacy_prerequisites_missing", "privacy_secret_missing_or_short"} <= set(short["blockers"])
    enabled = content + "PRIVACY_RETENTION_POLICY_APPROVED=1\nPRIVACY_EXECUTION_ENABLED=1\n"
    result = check(tmp_path, enabled + "PRIVACY_TOMBSTONE_SECRET=canary" + "x" * 26, "internal_admin")
    assert result["ok"] and not result["missing_or_placeholder"]["privacy"]


def test_payment_falls_back_without_secrets_and_xpay_does_not_leak(tmp_path):
    base = PUBLIC + "COMMERCE_ENABLED=1\n"
    incomplete = check(tmp_path, base + "WECHAT_XPAY_APP_KEY=__FROM_CLOUDBASE_SECRET_STORE__\n")
    assert "payment_unavailable_free_fallback" in incomplete["warnings"]
    assert not incomplete["switches"]["payment_ready"]
    populated = check(tmp_path, base + "WECHAT_XPAY_OFFER_ID=12345678\n"
                      "WECHAT_XPAY_APP_KEY=canary" + "x" * 28 + "\nWECHAT_XPAY_TOKEN=canary" + "y" * 28)
    assert populated["switches"]["wechat_virtual_configured"]
    assert not populated["switches"]["wechat_virtual_ready"]
    assert not populated["switches"]["payment_ready"]
    assert "xpay_refunds_unavailable" in populated["warnings"]
    assert not populated["switches"]["wechat_jsapi_ready"]


def test_no_env_expansion_or_host_provisioning(tmp_path):
    content = PUBLIC + (
        "WECHAT_SUBSCRIBE_SEND_ENABLED=1\nWECHAT_SECRET=${WECHAT_SECRET}\n"
        "WECHAT_APPID=canary\nWECHAT_TRAINING_DUE_TEMPLATE_ID=canary\n"
        "WECHAT_TRAINING_DUE_TEMPLATE_FIELDS=canary\nNOTIFICATION_SCHEDULER_TOKEN=canary\n"
    )
    report = check(tmp_path, content, expected=1)
    assert report["missing_or_placeholder"]["wechat_send"] == ["WECHAT_SECRET"]
    assert "wechat_send_unconfigured" in report["blockers"]


@pytest.mark.parametrize("bad", [
    "AI_QA_ENABLED=canary", "canary line", "INVALID='canary", "export canary=unused",
])
def test_ambiguous_input_returns_redacted_json(tmp_path, bad):
    report = check(tmp_path, PUBLIC + bad, expected=2)
    assert report["blockers"] == ["invalid_arguments_or_env_file"]


def test_missing_file_and_invalid_channel_are_redacted(tmp_path):
    for channel in ("public_2c", "canary"):
        assert not run_check(tmp_path / "canary.env", channel, 2)["ok"]


@pytest.mark.parametrize("setting", [
    "STUDENT_ENTRY_ENABLED=canary", "RESEARCH_PARTICIPANT_SCOPE=all",
    "RESEARCH_PARTICIPANT_SCOPE=canary", "CONTENT_GOVERNANCE_PUBLISH_ENABLED=on",
])
def test_unrecognized_or_inappropriate_public_settings_are_not_silently_ignored(tmp_path, setting):
    assert not check(tmp_path, PUBLIC + setting, expected=1)["ok"]


def test_v3_requires_https_and_exact_key_bytes(tmp_path):
    profile = PUBLIC + (
        "COMMERCE_ENABLED=1\nWECHAT_OA_APPID=canary-app\nWECHAT_PAY_MCHID=12345678\n"
        "WECHAT_PAY_SERIAL_NO=canary-serial\nWECHAT_PAY_PRIVATE_KEY=canary-private\n"
        "WECHAT_PAY_PLATFORM_CERT=canary-cert\nWECHAT_PAY_NOTIFY_URL=https://billing.invalid/hook\n"
        "WECHAT_PAY_API_V3_KEY=canary" + "v" * 26
    )
    enabled = check(tmp_path, profile)
    assert enabled["switches"]["wechat_jsapi_ready"] and enabled["switches"]["payment_ready"]
    assert not enabled["missing_or_placeholder"]["wechat_v3"]
    for invalid in (profile[:-1], profile.replace("https://", "http://")):
        assert not check(tmp_path, invalid)["switches"]["payment_ready"]


def test_no_development_fallback_in_production_checker(tmp_path):
    report = check(tmp_path, PUBLIC.replace("production", "development") + "COMMERCE_ENABLED=1\n",
                   expected=1)
    assert "production_env_required" in report["blockers"]
    assert not report["switches"]["payment_ready"]


def test_research_freeze_needs_explicit_release_gate(tmp_path):
    report = check(tmp_path, INTERNAL + "RESEARCH_METHODOLOGY_FORMAL_FREEZE_ALLOWED=1\n",
                   "internal_admin", 1)
    assert "production_features_locked" in report["blockers"]
