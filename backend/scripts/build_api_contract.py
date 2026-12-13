"""Build and verify the machine-readable public API contract.

The Flask route map remains the endpoint inventory source.  This script adds
stable access, pagination, idempotency, error and compatibility metadata, then
derives the shared TypeScript registry and parent-2c contract from the same
JSON contract. Markdown output requires the explicit --include-docs option.
"""

from __future__ import annotations

import argparse
from contextlib import contextmanager
import gc
import importlib
import inspect
import json
import os
import re
import sys
import tempfile
from pathlib import Path
from typing import Any


ROOT = Path(__file__).resolve().parents[2]
BACKEND_ROOT = ROOT / "backend"
CONTRACT_PATH = ROOT / "shared" / "contracts" / "api-contract.json"
TS_PATH = ROOT / "shared" / "contracts" / "api-contract.generated.ts"
PARENT_2C_PATH = ROOT / "shared" / "contracts" / "api-contract.parent-2c.json"
DOC_PATH = ROOT / "docs" / "03_技术真相" / "API机器契约.md"
CONTRACT_VERSION = "2026-08-26.f24"
ALL_AUTHENTICATED_ROLES = ["parent", "student", "researcher", "supervisor", "admin"]
PARENT_2C_MODULES = {
    "routes.assessments", "routes.auth", "routes.cards", "routes.checkins",
    "routes.commerce", "routes.consent", "routes.content_map", "routes.courses",
    "routes.deep_report", "routes.diaries", "routes.emotion_thermometer",
    "routes.family", "routes.feedback",
    "routes.general_growth", "routes.goals", "routes.insights", "routes.journey",
    "routes.messages", "routes.minor_safeguards", "routes.notifications", "routes.home", "routes.perfectionism",
    "routes.parent_assessments", "routes.privacy", "routes.product_events",
    "routes.profile", "routes.progress_summary", "routes.programs", "routes.reports", "routes.safety",
    "routes.thermometer_anchors", "routes.training_plan",
}
PARENT_2C_SUPERVISION_OPERATIONS = frozenset({
    ("POST", "/api/supervision"),
    ("GET", "/api/supervision/mine"),
    ("POST", "/api/supervision/<request_id>/withdraw"),
})
PARENT_2C_INTERNAL_PATHS = re.compile(
    r"/admin(?:/|-|$)|/api/profile-results/[^/]+/reviews?(?:/|$)"
    r"|/api/auth/(?:owner-claim|accounts)(?:/|$)"
    r"|^/api/student-assessment$|^/api/commerce/(?:mock|notify)(?:/|$)"
)


def _source(view_func) -> str:
    try:
        return inspect.getsource(view_func)
    except (OSError, TypeError):
        return ""


def _access_for(path: str, method: str, module: str, source: str) -> dict[str, Any]:
    if path.startswith("/api/therapeutic-assessment"):
        task_authorization = None
        if "/quality/reviews" in path:
            roles = ["supervisor", "admin"]
            task_authorization = "quality_review"
        elif path.endswith("/impact-analysis"):
            roles = ["supervisor", "admin"]
            task_authorization = "quality_incident_analysis"
        elif "/quality/incidents/" in path and path.endswith("/resolve"):
            roles = ["supervisor", "admin"]
            task_authorization = "quality_incident_resolution"
        elif (
            "/feedback-versions/" in path and (path.endswith("/review") or path.endswith("/send"))
        ) or ("/evidence/" in path and path.endswith("/review")):
            roles = ["supervisor", "admin"]
        elif path.endswith("/readiness") or path.endswith("/assign"):
            roles = ["supervisor", "admin"]
        elif path.endswith("/feedback-versions"):
            roles = ["researcher", "supervisor", "admin"]
        else:
            roles = ALL_AUTHENTICATED_ROLES
        access = {
            "mode": "role",
            "roles": roles,
            "legacy_admin_token": True,
            "showcase_read_bypass": False,
        }
        if task_authorization:
            access["task_authorization"] = task_authorization
        return access
    if path.startswith("/api/research/analysis"):
        roles = ["researcher", "supervisor", "admin"]
        if path.endswith("/execute-synthetic") or path.endswith("/claim") or path.endswith("/complete") or path.endswith("/fail") or path.endswith("/recover") or path.endswith("/suspend") or method == "DELETE":
            roles = ["admin"]
        return {"mode": "role", "roles": roles, "legacy_admin_token": True, "showcase_read_bypass": method == "GET"}
    if path.startswith("/api/operations-governance"):
        if path == "/api/operations-governance/public-status":
            return {"mode": "public", "roles": ["public"], "legacy_admin_token": False, "showcase_read_bypass": False}
        if path == "/api/operations-governance/evidence-packages" or path.endswith("/postmortem"):
            return {"mode": "role", "roles": ["supervisor", "admin"], "legacy_admin_token": True, "showcase_read_bypass": False}
        if path.endswith("/release") or path == "/api/operations-governance/packages/<package_id>/<action>" or path == "/api/operations-governance/runtime/rollback" or "/notifications/" in path:
            return {"mode": "role", "roles": ["admin"], "legacy_admin_token": True, "showcase_read_bypass": False}
        return {"mode": "role", "roles": ["researcher", "supervisor", "admin"], "legacy_admin_token": True, "showcase_read_bypass": False}
    if path == "/api/ux-governance/public-status":
        return {"mode": "public", "roles": ["public"], "legacy_admin_token": False, "showcase_read_bypass": False}
    if path.startswith("/api/ux-governance"):
        if path == "/api/ux-governance/audits":
            roles = ["admin"]
        elif path == "/api/ux-governance/evidence-packages":
            roles = ["supervisor", "admin"]
        else:
            roles = ["researcher", "supervisor", "admin"]
        return {"mode": "role", "roles": roles, "legacy_admin_token": True, "showcase_read_bypass": False}
    if path == "/api/reliability/public-status":
        return {"mode": "public", "roles": ["public"], "legacy_admin_token": False, "showcase_read_bypass": False}
    if path.startswith("/api/reliability"):
        if path == "/api/reliability/evidence-packages":
            roles = ["supervisor", "admin"]
        elif method in {"POST", "PATCH"} and path not in {"/api/reliability/slo-snapshots"}:
            roles = ["admin"]
        else:
            roles = ["researcher", "supervisor", "admin"]
        return {"mode": "role", "roles": roles, "legacy_admin_token": True, "showcase_read_bypass": False}
    if path == "/api/security/public-status":
        return {"mode": "public", "roles": ["public"], "legacy_admin_token": False, "showcase_read_bypass": False}
    if path.startswith("/api/security"):
        roles = ["admin"] if path != "/api/security/workbench" else ["researcher", "supervisor", "admin"]
        return {"mode": "role", "roles": roles, "legacy_admin_token": True, "showcase_read_bypass": False}
    if path == "/api/auth/admin-create-account" or path.startswith("/api/auth/admin-accounts/"):
        return {"mode": "admin", "roles": ["admin"], "legacy_admin_token": True, "showcase_read_bypass": False}
    if path in {"/api/auth/accounts", "/api/auth/accounts/<user_id>/role"}:
        # Owner-managed staff roles: named admin only; no legacy token and no showcase elevation.
        return {"mode": "role", "roles": ["admin"], "legacy_admin_token": False, "showcase_read_bypass": False}
    if path == "/api/research/methodology/public-status":
        return {"mode": "public", "roles": ["public"], "legacy_admin_token": False, "showcase_read_bypass": False}
    if path.startswith("/api/research/methodology"):
        if path in {"/api/research/methodology/versions/sync", "/api/research/methodology/disable"}:
            return {"mode": "role", "roles": ["admin"], "legacy_admin_token": True, "showcase_read_bypass": False}
        if path == "/api/research/methodology/evidence-packages":
            return {"mode": "role", "roles": ["supervisor", "admin"], "legacy_admin_token": True, "showcase_read_bypass": False}
        return {"mode": "role", "roles": ["researcher", "supervisor", "admin"], "legacy_admin_token": True, "showcase_read_bypass": False}
    if path.startswith("/api/research/benchmarks"):
        if path in {"/api/research/benchmarks/dataset-cards/sync", "/api/research/benchmarks/disable"}:
            return {"mode": "role", "roles": ["admin"], "legacy_admin_token": True, "showcase_read_bypass": False}
        if path == "/api/research/benchmarks/agreement" or path.endswith("/reviews"):
            return {"mode": "role", "roles": ["supervisor", "admin"], "legacy_admin_token": True, "showcase_read_bypass": False}
        return {"mode": "role", "roles": ["researcher", "supervisor", "admin"], "legacy_admin_token": True, "showcase_read_bypass": False}
    if path == "/api/admin/assessment-results":
        return {"mode": "capability", "roles": ["researcher", "supervisor", "admin"], "legacy_admin_token": True, "showcase_read_bypass": False}
    if path.startswith("/api/admin/content-sync"):
        # Named admin accounts only; the routes pass allow_legacy_admin=False.
        return {"mode": "role", "roles": ["admin"], "legacy_admin_token": False, "showcase_read_bypass": False}
    if path.startswith("/api/supportive-review"):
        # Participant-owned self-help records; staff roles and the legacy admin token have no access.
        return {"mode": "role", "roles": ["parent", "student"], "legacy_admin_token": False, "showcase_read_bypass": False}
    if path.startswith("/api/consent"):
        if path.endswith("/annotations"):
            return {"mode": "capability", "roles": ["admin"], "legacy_admin_token": False, "showcase_read_bypass": False}
        return {"mode": "authenticated", "roles": ALL_AUTHENTICATED_ROLES, "legacy_admin_token": False, "showcase_read_bypass": False}
    if module.endswith("routes.admin"):
        return {"mode": "admin", "roles": ["admin"], "legacy_admin_token": True, "showcase_read_bypass": False}
    if path == "/api/research/staff-directory":
        return {"mode": "role", "roles": ["supervisor", "admin"], "legacy_admin_token": False, "showcase_read_bypass": False}
    if path.startswith("/api/research/"):
        roles = ["researcher", "supervisor", "admin"]
        return {"mode": "role", "roles": roles, "legacy_admin_token": True, "showcase_read_bypass": False}
    if path == "/api/privacy/admin/self-delete/execute-due":
        return {"mode": "role", "roles": ["admin"], "legacy_admin_token": False, "showcase_read_bypass": False}
    if path.startswith("/api/privacy/admin/"):
        return {"mode": "role", "roles": ["supervisor", "admin"], "legacy_admin_token": False, "showcase_read_bypass": False}
    if path.startswith("/api/supervision") and (
        (path == "/api/supervision" and method == "GET")
        or path.endswith(("/detail", "/reviewer", "/notes", "/acknowledge", "/reply", "/resolve"))
    ):
        return {"mode": "role", "roles": ["supervisor", "admin"], "legacy_admin_token": False, "showcase_read_bypass": False}
    if path == "/api/messages" and method == "POST":
        return {"mode": "role", "roles": ["researcher", "supervisor", "admin"], "legacy_admin_token": True, "showcase_read_bypass": False}
    if path.startswith("/api/research/access"):
        if (path == "/api/research/access/assignments" and method == "POST") or method == "PATCH":
            roles = ["admin"]
        elif path.endswith("/claim"):
            roles = ["researcher"]
        elif path.endswith("/capabilities"):
            roles = ALL_AUTHENTICATED_ROLES
        else:
            roles = ["researcher", "supervisor", "admin"]
        return {"mode": "role", "roles": roles, "legacy_admin_token": True, "showcase_read_bypass": False}
    if path.startswith("/api/risk-review"):
        return {"mode": "role", "roles": ["supervisor", "admin"], "legacy_admin_token": False, "showcase_read_bypass": False}
    if path == "/api/profile-results" and method == "GET":
        return {"mode": "role", "roles": ["researcher", "supervisor", "admin"], "legacy_admin_token": False, "showcase_read_bypass": False}
    if path == "/api/profile-results/<profile_id>/reviews" and method == "GET":
        return {"mode": "role", "roles": ["researcher", "supervisor", "admin"], "legacy_admin_token": False, "showcase_read_bypass": False}
    if path == "/api/profile-results/<profile_id>/review" and method == "POST":
        return {"mode": "role", "roles": ["supervisor", "admin"], "legacy_admin_token": False, "showcase_read_bypass": False}
    if path.startswith("/api/profile-results/") or path.startswith("/api/parent-assessments/"):
        return {"mode": "owner_or_authorized", "roles": ALL_AUTHENTICATED_ROLES, "legacy_admin_token": True, "showcase_read_bypass": False}
    role_call = re.search(r"(?:require_role|route_actor|_actor)\(([^)]+)\)", source, flags=re.DOTALL)
    if role_call:
        roles = re.findall(r"['\"](parent|student|researcher|supervisor|admin)['\"]", role_call.group(1))
        if roles or "require_role(" in role_call.group(0):
            return {"mode": "role", "roles": roles or ALL_AUTHENTICATED_ROLES, "legacy_admin_token": "allow_legacy_admin=True" in role_call.group(1), "showcase_read_bypass": False}
    if "_researcher(" in source:
        return {"mode": "role", "roles": ["researcher", "supervisor", "admin"], "legacy_admin_token": True, "showcase_read_bypass": method == "GET"}
    if "require_login(" in source or "_actor()" in source or "_login_error()" in source:
        check_source = source
        if ("_actor()" in source or "_login_error()" in source) and "require_login(" not in source:
            mod = sys.modules.get(module)
            if mod is None and module:
                try:
                    mod = importlib.import_module(module)
                except Exception:
                    mod = None
            for helper_name in ("_actor", "_login_error"):
                if f"{helper_name}()" in source and mod is not None and hasattr(mod, helper_name):
                    check_source += "\n" + _source(getattr(mod, helper_name))
        login_call = re.search(r"require_login\((.*?)\)", check_source, flags=re.DOTALL)
        legacy_admin = "allow_legacy_admin=True" in (login_call.group(1) if login_call else "")
        return {
            "mode": "authenticated",
            "roles": ALL_AUTHENTICATED_ROLES,
            "legacy_admin_token": legacy_admin,
            "showcase_read_bypass": False,
        }
    if any(token in source for token in ["require_user_id(", "resolve_actor_user_id(", "resolve_user_id_for_query(", "require_admin_or_owner(", "resolve_privacy_owner(", "_resolve_message_user_id("]):
        return {"mode": "owner_or_authorized", "roles": ALL_AUTHENTICATED_ROLES, "legacy_admin_token": True, "showcase_read_bypass": False}
    if "require_admin_token(" in source:
        return {"mode": "admin", "roles": ["admin"], "legacy_admin_token": True, "showcase_read_bypass": False}
    if path.startswith("/health") or path == "/readyz" or path.startswith("/api/auth/"):
        return {"mode": "public", "roles": ["public"], "legacy_admin_token": False, "showcase_read_bypass": False}
    return {"mode": "public", "roles": ["public"], "legacy_admin_token": False, "showcase_read_bypass": False}


def _object_scope(path: str, method: str, access: dict[str, Any], source: str) -> str:
    if path == "/api/home/bootstrap":
        return "authenticated_self_or_anonymous_empty_preview_with_public_aggregates"
    if path == "/api/perfectionism/state":
        return "authenticated_self_only_versioned_workshop_state"
    if path.startswith("/api/insights/peer-"):
        return "anonymous_cluster_aggregates_without_user_text_or_identifiers"
    if path == "/api/product-events" and method == "POST":
        return "authenticated_self_or_anonymous_funnel_id"
    if path == "/api/product-events/merge-anon" and method == "POST":
        return "authenticated_self_anon_event_merge"
    if path == "/api/auth/logout":
        return "optional_bearer_revoke_all_account_tokens_idempotent"
    if path in {"/api/auth/login", "/api/auth/wechat-login", "/api/auth/wechat-h5-login", "/api/auth/phone-login"}:
        return "authenticated_identity_match_before_pending_logout_revoke"
    if path == "/api/therapeutic-assessment/quality/runtime":
        return "authenticated_quality_queue_counts_and_pause_state_no_participant_text"
    if "/api/therapeutic-assessment/quality/reviews" in path:
        return "task_authorized_case_scoped_quality_review_with_version_and_independence_gates"
    if "/api/therapeutic-assessment/quality/incidents" in path:
        return "participant_owned_assigned_or_task_authorized_quality_incident_history"
    if path.endswith("/quality-incidents"):
        return "participant_owned_or_authorized_case_quality_incident_append_only"
    if path.startswith("/api/therapeutic-assessment/data-items/"):
        if path.endswith("/consent"):
            return "data_subject_or_involved_participant_consent_control"
        return "data_controller_or_provider_or_explicit_allowed_viewer_with_dynamic_consent"
    if path.startswith("/api/therapeutic-assessment/cases/") and path.endswith("/data-items"):
        return "case_participant_owned_data_item_creation"
    if path.startswith("/api/therapeutic-assessment/cases") or path.startswith(
        (
            "/api/therapeutic-assessment/actions/",
            "/api/therapeutic-assessment/evidence/",
            "/api/therapeutic-assessment/feedback-versions/",
            "/api/therapeutic-assessment/safety-events/",
        )
    ):
        return "participant_owner_or_assigned_researcher_or_claimed_queue_or_supervision_chain_or_admin"
    if path.startswith("/api/therapeutic-assessment"):
        return "module_resource_role_or_owner_scope_without_therapeutic_case_claim"
    if path == "/api/admin/export":
        return "research_export_capability_admin_only"
    if path.startswith("/api/admin/content-sync"):
        return "named_admin_blank_content_definitions_only_no_participant_records"
    if path == "/api/supportive-review/guide":
        return "participant_blank_self_review_guide_content_only"
    if path.startswith("/api/supportive-review/reviews"):
        return "participant_owned_self_review_records_only_no_staff_access"
    if path == "/api/admin/assessment-results":
        return "active_unexpired_assignment_for_researcher_supervisor_full_for_admin"
    if path == "/api/feedback/generate":
        return "self_or_research_feedback_write_capability_and_active_assignment"
    if path.startswith("/api/consent"):
        if path.endswith("/annotations"):
            return "admin_consent_annotation_without_mutating_participant_event"
        return "authenticated_self_only_consent_event_history"
    if path == "/api/operations-governance/public-status":
        return "non_sensitive_operations_gate_status_only"
    if path.startswith("/api/operations-governance"):
        return "internal_immutable_artifact_metadata_aggregate_metrics_and_incident_evidence_refs_no_participant_text"
    if path == "/api/ux-governance/public-status":
        return "non_sensitive_ux_gate_status_only"
    if path.startswith("/api/ux-governance"):
        return "internal_page_inventory_and_redacted_machine_evidence_no_participant_text"
    if path == "/api/reliability/public-status":
        return "non_sensitive_reliability_gate_status_only"
    if path.startswith("/api/reliability"):
        return "internal_redacted_reliability_metadata_no_participant_payload"
    if path == "/api/security/public-status":
        return "non_sensitive_security_gate_status_only"
    if path.startswith("/api/security/accounts/"):
        return "admin_only_account_state_without_credentials"
    if path.startswith("/api/security"):
        return "internal_redacted_security_evidence_no_secret_values"
    if path == "/api/research/methodology/public-status":
        return "non_sensitive_gate_status_only"
    if path.startswith("/api/research/methodology"):
        return "internal_pre_freeze_structure_and_synthetic_evidence_no_outcome_rows"
    if path.startswith("/api/research/benchmarks"):
        return "internal_offline_synthetic_or_metadata_only_runs_creator_scoped_for_researcher"
    if path.startswith("/api/research/access/assignments"):
        return "admin_managed_versioned_assignment_lifecycle"
    if path == "/api/research/access/capabilities":
        return "authenticated_actor_capability_summary"
    if path.startswith("/api/research/access/enrollments/"):
        return "researcher_explicit_enrollment_claim_without_implicit_write_claim"
    if path.startswith("/api/research/analysis/"):
        return "analysis_job_or_artifact_bound_to_authorized_snapshot_or_admin_operation"
    if path.startswith("/api/relationship-pilot"):
        return "self_or_explicit_active_unexpired_assignment_or_admin_capability"
    if path == "/api/research/staff-directory":
        return "active_staff_directory_without_pii_for_supervisor_admin"
    if path.startswith("/api/research/deliveries"):
        return "relationship_delivery_bound_to_active_unexpired_enrollment_assignment"
    if path.startswith("/api/research/"):
        return "active_unexpired_assignment_for_researcher_supervisor_full_for_admin"
    if path.startswith("/api/privacy/admin/"):
        return "full_for_supervisor_admin"
    if path.startswith("/api/privacy/"):
        return "self"
    if path.startswith("/api/messages"):
        if method == "GET":
            return "self_for_participant_active_assignment_for_researcher_supervisor_full_for_admin"
        if path == "/api/messages" and method == "POST":
            return "explicit_active_assignment_for_research_message_send"
        return "self_only_for_message_read_state_writes"
    if any(token in source for token in ["resolve_actor_user_id", "resolve_user_id_for_query", "require_admin_or_owner", "_readable_profile"]):
        if method == "GET":
            return "self_or_active_participant_assignment_or_admin_capability"
        return "self_only_or_dedicated_domain_command"
    if access["mode"] == "public":
        return "not_applicable_or_development_legacy"
    return "role_scoped"


def _pagination(source: str) -> dict[str, Any] | None:
    if not ("page_size" in source and "page" in source):
        return None
    aliases = []
    if "limit" in source:
        aliases.append({"name": "limit", "replacement": "page_size", "remove_after": "2026-10-31"})
    return {"page": "page", "page_size": "page_size", "max_page_size": 100, "response": ["items", "page", "page_size", "total", "has_more"], "deprecated_aliases": aliases}


def _idempotency(path: str, method: str, source: str) -> dict[str, Any]:
    if (path, method) == ("/api/weekly-report", "POST"):
        return {
            "supported": True, "required": False, "header": None,
            "max_length": None, "key_fields": ["user_id", "week_start"],
        }
    supported = "Idempotency-Key" in source or "idempotency_key" in source
    optional_overrides = {
        ("/api/supervision/<request_id>/acknowledge", "POST"),
        ("/api/supervision/<request_id>/reply", "POST"),
        ("/api/supervision/<request_id>/resolve", "POST"),
        ("/api/risk-review/<review_id>/review", "POST"),
        ("/api/profile-results/<profile_id>/review", "POST"),
    }
    required_overrides = {
        ("/api/therapeutic-assessment/cases", "POST"),
        ("/api/auth/data-claim", "POST"),
        ("/api/supportive-review/reviews", "POST"),
        ("/api/supervision/<request_id>/notes", "POST"),
        ("/api/privacy/admin/requests/<request_id>/transition", "POST"),
        ("/api/privacy/admin/requests/<request_id>/approvals", "POST"),
    }
    if (path, method) in required_overrides or (path, method) in optional_overrides:
        supported = True
    required = supported and (
        path.endswith("/actions")
        or path.endswith("/execute")
        or (path, method) in required_overrides
    )
    max_length = 128 if (path, method) == ("/api/therapeutic-assessment/cases", "POST") else 120
    return {"supported": supported, "required": required, "header": "Idempotency-Key" if supported else None, "max_length": max_length if supported else None}


def _request_contract(path: str, method: str, source: str) -> dict[str, Any]:
    query_parameters = sorted(set(re.findall(r"request\.args\.get\(\s*['\"]([^'\"]+)['\"]", source)))
    body_fields: set[str] = set()
    if method in {"POST", "PUT", "PATCH"}:
        body_fields.update(re.findall(r"payload\.get\(\s*['\"]([^'\"]+)['\"]", source))
        body_fields.update(re.findall(r"payload\[\s*['\"]([^'\"]+)['\"]\s*\]", source))
    headers = sorted(set(re.findall(r"request\.headers\.get\(\s*['\"]([^'\"]+)['\"]", source)))
    benchmark_body_fields = {
        ("/api/research/benchmarks/cases/<case_id>/annotations", "POST"): ["emotion_label", "valence", "arousal", "context", "reflex_node", "uncertain", "blind_round"],
        ("/api/research/benchmarks/runs/<run_id>/reviews", "POST"): ["decision", "evidence_path", "notes"],
        ("/api/research/benchmarks/disable", "POST"): ["reason"],
    }
    body_fields.update(benchmark_body_fields.get((path, method), []))
    methodology_body_fields = {
        ("/api/research/methodology/checks/run", "POST"): ["version_id"],
        ("/api/research/methodology/simulations/run", "POST"): ["version_id"],
        ("/api/research/methodology/evidence-packages", "POST"): ["version_id"],
        ("/api/research/methodology/disable", "POST"): ["reason"],
    }
    body_fields.update(methodology_body_fields.get((path, method), []))
    security_body_fields = {
        ("/api/security/accounts/<user_id>/status", "PATCH"): ["status", "reason_code", "expected_auth_epoch"],
    }
    body_fields.update(security_body_fields.get((path, method), []))
    reliability_body_fields = {
        ("/api/reliability/slo-snapshots", "POST"): ["environment", "window_minutes"],
        ("/api/reliability/jobs", "POST"): ["job_type", "source_type", "source_id", "idempotency_key", "max_attempts"],
        ("/api/reliability/jobs/<job_id>/claim", "POST"): ["lease_seconds", "force_due"],
        ("/api/reliability/jobs/<job_id>/fail", "POST"): ["error_code"],
        ("/api/reliability/jobs/<job_id>/recover", "POST"): ["reason_code"],
        ("/api/reliability/feature-flags/<flag_name>", "PATCH"): ["enabled", "role_scope", "rollout_percent", "reason_code"],
        ("/api/reliability/feature-flags/<flag_name>/rollback", "POST"): ["target_version", "reason_code"],
        ("/api/reliability/drills", "POST"): ["scenario"],
    }
    body_fields.update(reliability_body_fields.get((path, method), []))
    ux_body_fields = {
        ("/api/ux-governance/audits", "POST"): ["environment", "platform", "viewport", "results"],
    }
    body_fields.update(ux_body_fields.get((path, method), []))
    operations_body_fields = {
        ("/api/operations-governance/packages", "POST"): ["package_version", "previous_package_id", "risk_level", "target_environment"],
        ("/api/operations-governance/packages/<package_id>/reviews", "POST"): ["decision", "evidence_ref", "note"],
        ("/api/operations-governance/packages/<package_id>/approvals", "POST"): ["domain", "decision", "evidence_ref", "note"],
        ("/api/operations-governance/packages/<package_id>/release", "POST"): ["confirmation"],
        ("/api/operations-governance/packages/<package_id>/<action>", "POST"): ["reason_code"],
        ("/api/operations-governance/runtime/rollback", "POST"): ["target_package_id", "reason_code"],
        ("/api/operations-governance/monitoring/snapshots", "POST"): ["window_days", "environment"],
        ("/api/operations-governance/incidents", "POST"): ["capability_id", "package_id", "incident_type", "severity", "evidence_refs", "summary_code"],
        ("/api/operations-governance/incidents/<incident_id>/postmortem", "POST"): ["root_cause_code", "corrective_actions", "evidence_refs"],
        ("/api/operations-governance/incidents/<incident_id>/notifications/<notification_id>/<action>", "POST"): ["error_code"],
    }
    body_fields.update(operations_body_fields.get((path, method), []))
    auth_body_fields = {
        ("/api/auth/login", "POST"): ["revoke_previous_sessions", "pending_logout_user_id", "pending_logout_auth_epoch"],
        ("/api/auth/wechat-login", "POST"): ["revoke_previous_sessions", "pending_logout_user_id", "pending_logout_auth_epoch"],
        ("/api/auth/wechat-h5-login", "POST"): ["revoke_previous_sessions", "pending_logout_user_id", "pending_logout_auth_epoch"],
        ("/api/auth/phone-login", "POST"): ["revoke_previous_sessions", "pending_logout_user_id", "pending_logout_auth_epoch"],
    }
    body_fields.update(auth_body_fields.get((path, method), []))
    therapeutic_body_fields = {
        ("/api/therapeutic-assessment/cases", "POST"): [
            "assessment_question",
            "complexity_scope",
            "consent",
            "enrollment_id",
            "shared_scope",
        ],
    }
    body_fields.update(therapeutic_body_fields.get((path, method), []))
    supportive_review_body_fields = {
        ("/api/supportive-review/reviews", "POST"): ["question", "question_history", "topic_id"],
        ("/api/supportive-review/reviews/<review_id>", "PATCH"): ["section", "data", "expected_version"],
    }
    body_fields.update(supportive_review_body_fields.get((path, method), []))
    supervision_query_parameters = {
        ("/api/supervision", "GET"): [
            "date_from", "date_to", "limit", "overdue", "page", "page_size",
            "priority", "q", "risk_level", "status", "status_group",
        ],
        ("/api/risk-review", "GET"): [
            "date_from", "date_to", "limit", "overdue", "page", "page_size",
            "priority", "q", "risk_level", "safety_route", "sort", "source_type", "status", "status_group",
        ],
        ("/api/profile-results", "GET"): [
            "limit", "low_confidence", "offset", "page", "page_size", "q", "review_only",
            "review_status", "risk_level", "round", "status_group", "user_id", "view",
        ],
        ("/api/profile-results/<profile_id>/reviews", "GET"): ["page", "page_size"],
        ("/api/admin/export", "GET"): [
            "low_confidence", "q", "review_only", "review_status", "risk_level", "round", "status_group",
        ],
    }
    if (path, method) in supervision_query_parameters:
        query_parameters = sorted(set(query_parameters) | set(supervision_query_parameters[(path, method)]))
    supervision_body_fields = {
        ("/api/supervision/<request_id>/notes", "POST"): ["note"],
        ("/api/supervision/<request_id>/acknowledge", "POST"): ["expected_status"],
        ("/api/supervision/<request_id>/reply", "POST"): ["expected_replied_at", "expected_status", "reply", "supervisor_reply"],
        ("/api/supervision/<request_id>/resolve", "POST"): ["expected_replied_at", "expected_status", "resolution_code"],
        ("/api/risk-review/<review_id>/review", "POST"): [
            "action_taken", "closed_reason", "expected_version", "note",
            "review_note", "review_status", "reviewer_id",
        ],
        ("/api/profile-results/<profile_id>/review", "POST"): [
            "action_summary", "expected_latest_review_id", "note",
            "review_decision", "review_status", "reviewer_id", "visible_to_student",
        ],
    }
    body_fields.update(supervision_body_fields.get((path, method), []))
    if (path, method) in {
        ("/api/supervision/<request_id>/notes", "POST"),
        ("/api/supervision/<request_id>/acknowledge", "POST"),
        ("/api/supervision/<request_id>/reply", "POST"),
        ("/api/supervision/<request_id>/resolve", "POST"),
        ("/api/risk-review/<review_id>/review", "POST"),
        ("/api/profile-results/<profile_id>/review", "POST"),
    }:
        headers = sorted(set(headers) | {"Idempotency-Key"})
    pagination = _pagination(source)
    if pagination is None and (path, method) in {
        ("/api/risk-review", "GET"),
        ("/api/profile-results", "GET"),
        ("/api/profile-results/<profile_id>/reviews", "GET"),
    }:
        aliases = (
            [{"name": "limit", "replacement": "page_size", "remove_after": "2026-10-31"}]
            if path in {"/api/risk-review", "/api/profile-results"}
            else []
        )
        pagination = {
            "page": "page",
            "page_size": "page_size",
            "max_page_size": 100,
            "response": ["items", "page", "page_size", "total", "has_more"],
            "deprecated_aliases": aliases,
        }
    return {
        "content_type": "application/json" if method in {"POST", "PUT", "PATCH"} else None,
        "path_parameters": sorted(re.findall(r"<(?:(?:int|string|path|uuid):)?([^>]+)>", path)),
        "query_parameters": query_parameters,
        "body_fields": sorted(body_fields),
        "headers": headers,
        "pagination": pagination,
        "idempotency": _idempotency(path, method, source),
    }


def _error_codes(path: str, method: str, source: str, access: dict[str, Any]) -> list[str]:
    codes = set(re.findall(r"fail\(\s*['\"]([a-z0-9_]+)['\"]", source))
    if access["mode"] != "public":
        codes.update(["unauthorized", "forbidden"])
    if path == "/api/consent" and method == "POST":
        codes.update(["validation_error", "consent_self_only", "consent_version_conflict"])
    if path == "/api/family/bind-student" and method == "POST":
        codes.update(
            [
                "bind_code_unavailable",
                "family_binding_rate_limited",
                "family_binding_rate_limit_unavailable",
            ]
        )
    if path.endswith("/annotations") and path.startswith("/api/consent/"):
        codes.update(["validation_error", "not_found", "annotation_version_conflict"])
    if path.startswith("/api/research/benchmarks"):
        codes.update(["offline_benchmark_disabled", "offline_benchmark_killed", "benchmark_content_invalid"])
        if "/cases" in path:
            codes.update(["case_not_found", "annotation_label_invalid", "annotation_value_invalid", "annotation_value_out_of_range"])
        if "/runs/" in path:
            codes.update(["run_not_found", "review_invalid"])
    if path.startswith("/api/research/methodology"):
        codes.update([
            "methodology_content_invalid",
            "methodology_workbench_disabled",
            "methodology_workbench_killed",
            "methodology_version_missing",
            "methodology_version_immutable",
            "methodology_evidence_incomplete",
            "methodology_evidence_failed",
            "disable_reason_invalid",
        ])
    if path.startswith("/api/security"):
        codes.update(["security_scan_disabled", "state_conflict", "self_disable_forbidden", "not_found", "validation_error"])
    if path.startswith("/api/reliability"):
        codes.update(["reliability_workbench_disabled", "reliability_job_execution_disabled", "job_state_conflict", "job_lease_conflict", "job_not_due", "not_found", "validation_error"])
    if path.startswith("/api/supportive-review/reviews"):
        codes.update(["validation_error", "not_found"])
        if method == "POST":
            codes.update(["missing_idempotency_key", "invalid_idempotency_key", "idempotency_conflict", "review_limit_reached"])
        if method == "PATCH":
            codes.update(["version_conflict", "experiment_required"])
    if (path, method) == ("/api/therapeutic-assessment/cases", "POST"):
        codes.add("human_review_not_open")
    if path.startswith("/api/supervision"):
        if path.endswith("/detail"):
            codes.add("not_found")
        elif path.endswith("/reviewer"):
            codes.update(["not_found", "contact_unavailable"])
        elif path.endswith("/notes"):
            codes.update([
                "validation_error", "not_found", "invalid_status_transition",
                "operations_write_disabled", "missing_idempotency_key",
                "invalid_idempotency_key", "idempotency_conflict", "idempotency_state_conflict",
            ])
        elif path.endswith("/withdraw"):
            codes.update(["not_found", "invalid_status_transition"])
        elif path.endswith(("/acknowledge", "/reply", "/resolve")):
            codes.update([
                "validation_error", "not_found", "state_conflict",
                "invalid_status_transition", "idempotency_conflict",
                "missing_idempotency_key", "invalid_idempotency_key",
            ])
    if path == "/api/risk-review" and method == "GET":
        codes.add("validation_error")
    elif path == "/api/risk-review/<review_id>/detail" and method == "GET":
        codes.add("not_found")
    elif path == "/api/risk-review/<review_id>/review" and method == "POST":
        codes.update([
            "idempotency_conflict", "idempotency_state_conflict", "invalid_idempotency_key",
            "invalid_status_transition", "not_found", "reviewer_identity_mismatch",
            "state_conflict", "validation_error",
        ])
    if path == "/api/profile-results" and method == "GET":
        codes.add("validation_error")
    elif path in {
        "/api/profile-results/<profile_id>",
        "/api/profile-results/<profile_id>/visuals",
        "/api/profile-results/<profile_id>/followups",
        "/api/profile-results/<profile_id>/sandplay",
    } and method == "GET":
        codes.add("not_found")
    elif path == "/api/profile-results/<profile_id>/reviews" and method == "GET":
        codes.update(["not_found", "validation_error"])
    elif path == "/api/profile-results/<profile_id>/review" and method == "POST":
        codes.update([
            "idempotency_conflict", "idempotency_state_conflict", "invalid_idempotency_key",
            "invalid_review_status", "missing_review_content", "not_found",
            "state_conflict", "validation_error",
        ])
    if path == "/api/privacy/admin/requests" and method == "GET":
        codes.add("validation_error")
    elif path == "/api/privacy/admin/requests/<request_id>" and method == "GET":
        codes.add("not_found")
    elif path == "/api/privacy/admin/requests/<request_id>/transition" and method == "POST":
        codes.update([
            "execution_required", "idempotency_conflict", "invalid_transition",
            "not_found", "processing_conflict", "state_conflict", "validation_error",
        ])
    elif path == "/api/privacy/admin/requests/<request_id>/preview" and method == "GET":
        codes.update([
            "invalid_transition", "not_found", "policy_invalid", "policy_unavailable", "validation_error",
        ])
    elif path == "/api/privacy/admin/requests/<request_id>/approvals" and method == "POST":
        codes.update([
            "approval_conflict", "idempotency_conflict", "invalid_transition", "not_found",
            "policy_invalid", "policy_unavailable", "preview_changed", "validation_error",
        ])
    elif path == "/api/privacy/admin/requests/<request_id>/execute" and method == "POST":
        codes.update([
            "deletion_verification_failed", "dual_approval_required", "execution_disabled",
            "idempotency_conflict", "invalid_transition", "not_found", "policy_invalid",
            "policy_not_approved", "policy_unavailable", "preview_changed",
            "processing_conflict", "production_execution_disabled", "scope_required",
            "state_conflict", "validation_error",
        ])
    elif path == "/api/privacy/admin/requests/<request_id>/verification" and method == "GET":
        codes.add("not_found")
    codes.update(["internal_error", "http_error"])
    return sorted(codes)


def _enum_refs(path: str) -> list[str]:
    refs = []
    mapping = [
        ("/privacy/", "privacy_request_status"),
        ("/research/work-items", "research_work_item_status"),
        ("/risk-review", "risk_level"),
        ("/assessment", "assessment_status"),
        ("/messages", "message_status"),
        ("/supervision", "supervision_status"),
        ("/research/benchmarks", "offline_benchmark_status"),
        ("/research/methodology", "research_methodology_status"),
        ("/security", "security_control_status"),
        ("/reliability", "reliability_control_status"),
    ]
    for token, ref in mapping:
        if token in path:
            refs.append(ref)
    return refs


def build_contract(flask_app) -> dict[str, Any]:
    endpoints = []
    for rule in sorted(flask_app.url_map.iter_rules(), key=lambda item: (item.rule, sorted(item.methods))):
        if rule.endpoint == "static":
            continue
        view_func = flask_app.view_functions[rule.endpoint]
        source = _source(view_func)
        module = str(getattr(view_func, "__module__", ""))
        for method in sorted(set(rule.methods) - {"HEAD", "OPTIONS"}):
            path = str(rule.rule)
            access = _access_for(path, method, module, source)
            pagination = _pagination(source)
            endpoints.append(
                {
                    "operation_id": f"{rule.endpoint}.{method.lower()}",
                    "method": method,
                    "path": path,
                    "handler": rule.endpoint,
                    "module": module,
                    "access": access,
                    "object_scope": _object_scope(path, method, access, source),
                    "request": _request_contract(path, method, source),
                    "response": {
                        "envelope": "health" if path.startswith("/health") or path == "/readyz" else ("standard_or_download" if "download" in source and "Response(" in source else "standard"),
                        "request_id": True,
                        "data_contract": f"{module}.{getattr(view_func, '__name__', rule.endpoint)}.data",
                    },
                    "error_envelope": {"ok": False, "error": {"code": "string", "message": "string"}, "request_id": "string"},
                    "error_codes": _error_codes(path, method, source, access),
                    "enum_refs": _enum_refs(path),
                    "deprecation": {"status": "active", "remove_after": None, "replacement": None},
                }
            )
    return {
        "schema": "safehome.api-contract.v1",
        "version": CONTRACT_VERSION,
        "base_path": "/api",
        "compatibility_policy": {
            "additive_fields_allowed": True,
            "deprecated_parameter_notice_days": 90,
            "error_envelope": "standard",
            "request_id_header": "X-Request-ID",
            "rollback": "restore_previous_contract_snapshot_and_module_adapter_without_changing_public_urls",
        },
        "endpoints": endpoints,
    }


def _json_text(value: Any) -> str:
    return json.dumps(value, ensure_ascii=False, indent=2, sort_keys=False) + "\n"


def render_typescript(contract: dict[str, Any]) -> str:
    payload = json.dumps(contract["endpoints"], ensure_ascii=False, indent=2)
    return "// Generated by backend/scripts/build_api_contract.py. Do not edit.\n" f"export const GENERATED_API_CONTRACT_VERSION = {json.dumps(contract['version'])} as const;\n" f"export const GENERATED_API_ENDPOINTS = {payload} as const;\n" "export type GeneratedApiOperationId = (typeof GENERATED_API_ENDPOINTS)[number]['operation_id'];\n"


def parent_2c_contract(contract: dict[str, Any]) -> dict[str, Any]:
    endpoints = [
        endpoint for endpoint in contract["endpoints"]
        if (
            endpoint["module"] in PARENT_2C_MODULES
            or endpoint["path"] in {"/healthz", "/readyz"}
            or (endpoint["method"], endpoint["path"]) in PARENT_2C_SUPERVISION_OPERATIONS
        )
        and not PARENT_2C_INTERNAL_PATHS.search(endpoint["path"])
        and (endpoint["access"]["mode"] == "public" or "parent" in endpoint["access"]["roles"])
    ]
    return {**contract, "audience": "parent-2c", "endpoints": endpoints}


def render_markdown(contract: dict[str, Any]) -> str:
    lines = [
        "# API机器契约",
        "",
        f"契约版本：`{contract['version']}`。本文件由`backend/scripts/build_api_contract.py`生成，请勿手工编辑。",
        "",
        "统一成功包络为`{ok:true,data,request_id}`，统一错误包络为`{ok:false,error:{code,message},request_id}`；下载接口除外，但响应头仍含`X-Request-ID`。",
        "",
        "| 方法 | 路径 | 权限 | 对象范围 | 分页 | 幂等 | 状态 |",
        "|---|---|---|---|---|---|---|",
    ]
    for item in contract["endpoints"]:
        roles = ",".join(item["access"]["roles"])
        pagination = "page/page_size" if item["request"]["pagination"] else "—"
        idem = "required" if item["request"]["idempotency"]["required"] else ("supported" if item["request"]["idempotency"]["supported"] else "—")
        lines.append(f"| {item['method']} | `{item['path']}` | {item['access']['mode']}:{roles} | {item['object_scope']} | {pagination} | {idem} | {item['deprecation']['status']} |")
    lines.extend(["", "## 兼容与回滚", "", "旧参数在契约标记的期限内继续可用；CI会比较Flask路由、shared/contracts中的全量契约、TypeScript注册表、parent-2c裁剪契约和本文件。parent-2c仅收录公开/家长业务模块及基础健康端点，排除内部管理、科研、AI与停用模块；不改变运行时权限或小程序已有调用。可用--audience parent-2c单独生成或校验；默认all处理全部生成物，小程序目录不存放生成契约。回滚时恢复上一提交的契约快照与对应模块适配器，公开URL保持不变。", ""])
    return "\n".join(lines)


def generated_files(contract: dict[str, Any], audience: str = "all", *, include_docs: bool = False, parent_contract: dict | None = None) -> dict[Path, str]:
    parent_files = {PARENT_2C_PATH: _json_text(parent_2c_contract(parent_contract if parent_contract is not None else contract))}
    if audience == "parent-2c":
        return parent_files
    files = {
        CONTRACT_PATH: _json_text(contract),
        TS_PATH: render_typescript(contract),
        **parent_files,
    }
    if include_docs:
        files[DOC_PATH] = render_markdown(contract)
    return files


@contextmanager
def _load_runtime_app(deployment_channel="internal_admin"):
    temp_root = os.environ.get("TMP") or os.environ.get("TEMP") or str(ROOT)
    overrides = {
        "APP_ENV": "development",
        "DB_PROVIDER": "sqlite",
        "CONTENT_DIR": str(ROOT / "content"),
        "DEPLOYMENT_CHANNEL": deployment_channel,
    }
    saved_env = {name: os.environ.get(name) for name in (*overrides, "DATABASE_PATH")}
    with tempfile.TemporaryDirectory(prefix=".safehome-api-contract-", dir=temp_root) as temp_dir:
        try:
            overrides["DATABASE_PATH"] = str(Path(temp_dir) / "contract.sqlite3")
            os.environ.update(overrides)
            sys.path.insert(0, str(BACKEND_ROOT))
            from app import create_app

            yield create_app(config_overrides={
                **overrides,
                "CONTENT_DIR": Path(overrides["CONTENT_DIR"]),
                "DATABASE_PATH": Path(overrides["DATABASE_PATH"]),
            })
        finally:
            for name, value in saved_env.items():
                if value is None:
                    os.environ.pop(name, None)
                else:
                    os.environ[name] = value
            gc.collect()


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--check", action="store_true", help="fail if generated artifacts differ")
    parser.add_argument("--audience", choices=["all", "parent-2c"], default="all", help="select generated contract audience (default: all)")
    parser.add_argument("--include-docs", action="store_true", help="also generate/check the Markdown reference outside shared/contracts")
    args = parser.parse_args()
    channel = "public_2c" if args.audience == "parent-2c" else "internal_admin"
    with _load_runtime_app(channel) as flask_app:
        contract = build_contract(flask_app)
        parent_contract = contract
        if args.audience == "all":
            with _load_runtime_app("public_2c") as parent_app:
                parent_contract = build_contract(parent_app)
        files = generated_files(contract, audience=args.audience, include_docs=args.include_docs, parent_contract=parent_contract)
        if args.check:
            stale = [str(path.relative_to(ROOT)) for path, expected in files.items() if not path.exists() or path.read_text(encoding="utf-8") != expected]
            if stale:
                print("API contract drift: " + ", ".join(stale))
                return 1
            print(f"API contract check passed: {len(files)} artifacts")
            return 0
        for path, content in files.items():
            if path.exists() and path.read_text(encoding="utf-8") == content:
                continue
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(content, encoding="utf-8")
            print(f"generated {path.relative_to(ROOT)}")
        return 0


if __name__ == "__main__":
    raise SystemExit(main())
