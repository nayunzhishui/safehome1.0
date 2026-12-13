# Antigravity / Dot Astra collaboration | Wave 7B
"""Read-only switch preflight. Exit 0: switch checks pass; 1: blocked; 2: bad input.

This reports configured switches, not an authorization to release. It never
sources an env file, connects to a service, or prints user-provided values.
"""

from __future__ import annotations

import argparse
import json
import os
import re
import sys
from pathlib import Path

CHANNELS = ("public_2c", "internal_admin")
AI = ("AI_QA_ENABLED", "AI_QA_REAL_PROVIDER_ENABLED", "AI_QA_SANDBOX_ENABLED")
CLOSED = AI + (
    "SAFETY_SCHEDULER_ENABLED", "OFFLINE_PRODUCTION_REPLACEMENT_ALLOWED",
    "OFFLINE_EXTERNAL_INGEST_ENABLED", "RELIABILITY_FAULT_INJECTION_ENABLED",
    "TRUST_CLOUDBASE_IDENTITY_HEADERS",
)
GUARDED = (
    "RESEARCH_METHODOLOGY_FORMAL_FREEZE_ALLOWED", "RESEARCH_OUTCOME_ANALYSIS_ALLOWED",
    "RELIABILITY_GRADUAL_RELEASE_ENABLED", "RELIABILITY_PRODUCTION_SLO_FROZEN",
    "OPERATIONS_PRODUCTION_RELEASE_ENABLED",
)
INTERNAL = GUARDED + (
    "RESEARCH_OPERATIONS_WRITE_ENABLED", "CONTENT_GOVERNANCE_PUBLISH_ENABLED",
    "HUMAN_REVIEW_QUEUE_ENABLED", "PRIVACY_PRODUCTION_EXECUTION_ENABLED",
    "OFFLINE_BENCHMARK_ENABLED", "RESEARCH_METHODOLOGY_WORKBENCH_ENABLED",
    "RESEARCH_ANALYSIS_JOB_EXECUTION_ENABLED", "SECURITY_SCAN_EXECUTION_ENABLED",
    "RELIABILITY_WORKBENCH_ENABLED", "RELIABILITY_JOB_EXECUTION_ENABLED",
    "UX_GOVERNANCE_WORKBENCH_ENABLED", "OPERATIONS_GOVERNANCE_WORKBENCH_ENABLED",
    "OPERATIONS_LOCAL_RELEASE_ENABLED",
)
SWITCHES = CLOSED + INTERNAL + (
    "COMMERCE_ENABLED", "STUDENT_ENTRY_ENABLED", "PRODUCTION_FEATURES_UNLOCKED",
    "PRIVACY_EXECUTION_ENABLED", "PRIVACY_RETENTION_POLICY_APPROVED",
    "WECHAT_SUBSCRIBE_SEND_ENABLED", "CONTENT_GOVERNANCE_ENFORCED",
    "THERAPEUTIC_ASSESSMENT_LIFECYCLE_ENABLED", "CONTENT_SYNC_ON_STARTUP",
)
PUSH = (
    "WECHAT_APPID", "WECHAT_SECRET", "WECHAT_TRAINING_DUE_TEMPLATE_ID",
    "WECHAT_TRAINING_DUE_TEMPLATE_FIELDS", "NOTIFICATION_SCHEDULER_TOKEN",
)
V3 = (
    "WECHAT_PAY_MCHID", "WECHAT_PAY_APPID", "WECHAT_PAY_SERIAL_NO",
    "WECHAT_PAY_PRIVATE_KEY", "WECHAT_PAY_API_V3_KEY", "WECHAT_PAY_PLATFORM_CERT",
    "WECHAT_PAY_NOTIFY_URL",
)
XPAY = ("WECHAT_XPAY_OFFER_ID", "WECHAT_XPAY_APP_KEY", "WECHAT_XPAY_TOKEN")
TRUE = {"1", "true", "yes"}
FALSE = {"0", "false", "no"}


def read_profile(path: Path) -> dict[str, str]:
    """Accept one literal KEY=value per line. Never execute or expand values."""
    values = {}
    if not path.is_file():
        raise ValueError
    for raw in path.read_text(encoding="utf-8-sig").splitlines():
        line = raw.strip()
        if not line or line.startswith("#"):
            continue
        key, sep, value = line.partition("=")
        if not sep or not re.fullmatch(r"[A-Z_][A-Z_0-9]*", key) or key in values:
            raise ValueError
        value = value.strip()
        if value.startswith(("'", '"')):
            if len(value) < 2 or value[-1] != value[0]:
                raise ValueError
            value = value[1:-1]
        values[key] = value.strip()
    return values


def inspect_profile(values, channel, resolve_status, is_configured):
    def supplied(key):
        return is_configured(values, key)

    problems, warnings = [], []
    if values.get("APP_ENV", "").lower() != "production":
        problems.append("production_env_required")
    declared = values.get("DEPLOYMENT_CHANNEL", "").lower()
    if declared != channel:
        problems.append("deployment_channel_mismatch")
    scope = values.get("RESEARCH_PARTICIPANT_SCOPE", "assigned").lower()
    if scope not in {"assigned", "all"}:
        problems.append("invalid_participant_scope")

    requested = set()
    for key in SWITCHES:
        flag = values.get(key, "0").lower()
        if flag not in TRUE | FALSE:
            problems.append("invalid_boolean:" + key)
        if flag in TRUE:
            requested.add(key)
            if key in CLOSED:
                problems.append("must_be_off:" + key)
            if channel == "public_2c" and key in INTERNAL:
                problems.append("internal_only:" + key)
    if channel == "public_2c" and scope == "all":
        problems.append("internal_only:RESEARCH_PARTICIPANT_SCOPE")
    if requested.intersection(GUARDED) and "PRODUCTION_FEATURES_UNLOCKED" not in requested:
        problems.append("production_features_locked")
    if values.get("AI_QA_PROVIDER", "fake").lower() != "fake":
        problems.append("disabled_ai_requires_inactive_provider")

    missing = {
        label: [key for key in keys if not supplied(key)]
        for label, keys in (("wechat_send", PUSH), ("wechat_v3", V3), ("xpay", XPAY))
    }
    if supplied("WECHAT_OA_APPID") and "WECHAT_PAY_APPID" in missing["wechat_v3"]:
        missing["wechat_v3"].remove("WECHAT_PAY_APPID")
    secret_key = "PRIVACY_TOMBSTONE_SECRET"
    missing["privacy"] = [] if supplied(secret_key) and len(values[secret_key]) >= 32 else [secret_key]
    if "WECHAT_SUBSCRIBE_SEND_ENABLED" in requested and missing["wechat_send"]:
        problems.append("wechat_send_unconfigured")
    if "PRIVACY_PRODUCTION_EXECUTION_ENABLED" in requested:
        if missing["privacy"]:
            problems.append("privacy_secret_missing_or_short")
        if not {"PRIVACY_EXECUTION_ENABLED", "PRIVACY_RETENTION_POLICY_APPROVED"} <= requested:
            problems.append("privacy_prerequisites_missing")

    # Production semantics even if the file mistakenly declares development.
    # Never project arbitrary config keys or values into the output.
    status = resolve_status({**values, "APP_ENV": "production"})
    switches = {key: status[key] is True for key in (
        "student_entry_enabled", "research_operations_write_enabled",
        "content_governance_publish_enabled", "commerce_enabled", "payment_ready",
        "wechat_jsapi_ready", "wechat_virtual_configured", "wechat_virtual_ready",
        "wechat_subscribe_send_enabled",
        "privacy_production_execution_enabled", "ai_qa_enabled", "safety_scheduler_enabled",
    )}
    if switches["wechat_virtual_configured"] and not switches["wechat_virtual_ready"]:
        warnings.append("xpay_refunds_unavailable")
    if switches["commerce_enabled"] and not switches["payment_ready"]:
        warnings.append("payment_unavailable_free_fallback")
    return {
        "ok": not problems, "scope": "static_switches_only", "expected_channel": channel,
        "channel_matches": declared == channel,
        "ai_disabled": all(values.get(key, "0").lower() in FALSE for key in AI),
        "requested_on": sorted(requested), "switches": switches,
        "missing_or_placeholder": missing, "blockers": problems, "warnings": warnings,
    }


class JsonParser(argparse.ArgumentParser):
    def error(self, message):
        raise ValueError


def main():
    parser = JsonParser(description=__doc__, allow_abbrev=False)
    parser.add_argument("--env-file", required=True, type=Path)
    parser.add_argument("--channel", required=True, choices=CHANNELS)
    try:
        args = parser.parse_args()
        profile = read_profile(args.env_file)
    except (ValueError, OSError):
        print(json.dumps({"ok": False, "blockers": ["invalid_arguments_or_env_file"]}))
        return 2

    # CLI only. Config builds class attributes during import. Give that import
    # an empty mapping instead of reading any host settings or secrets. This
    # swaps only the Python reference, never calls setenv/unsetenv.
    previous = os.environ
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
    try:
        os.environ = {}
        from config import is_configured, resolve_production_switch_status

        report = inspect_profile(profile, args.channel, resolve_production_switch_status, is_configured)
    except Exception:
        print(json.dumps({"ok": False, "blockers": ["switch_resolution_failed"]}))
        return 2
    finally:
        os.environ = previous
        sys.path.pop(0)
    print(json.dumps(report, sort_keys=True))
    return 0 if report["ok"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
