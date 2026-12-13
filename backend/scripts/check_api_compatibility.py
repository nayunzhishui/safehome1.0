"""Replay the frozen API snapshot and reject breaking public changes."""

from __future__ import annotations

import argparse
import json
import subprocess
from datetime import date
from pathlib import Path


ROOT = Path(__file__).resolve().parents[2]
CURRENT_PATH = ROOT / "shared" / "contracts" / "api-contract.json"
BASELINE_PATH = ROOT / "shared" / "contracts" / "api-contract.baseline.json"

# Reviewed security hardenings may make object scope narrower without changing
# method/path/response compatibility. Keep the historical baseline and admit
# only exact old->new transitions here; all other scope drift remains blocking.
ACCEPTED_OBJECT_SCOPE_STRENGTHENING = {
    "consent.list_consent_records.get": ("role_scoped", "self_or_authorized_role"),
    "consent.create_consent_record.post": ("role_scoped", "self_or_authorized_role"),
}

# Wave 4: create_goal now calls the same actor resolver directly instead of
# through require_user_id, preserving 401/403. The contract scanner now sees
# the resolver name. Only the scope label changed, not who may create a goal.
ACCEPTED_OBJECT_SCOPE_RELABEL = {
    "goals.create_goal.post": ("POST", "/api/goals", "role_scoped", "self_only_or_dedicated_domain_command"),
}

# BE-20 / DEF-17: /api/product-events intentionally accepts anonymous public
# funnel telemetry carrying a validated anon_id (without touching audit_logs),
# while still binding authenticated Bearer users automatically.
ACCEPTED_REVIEWED_PUBLIC_FUNNEL_OPENING = {
    "product_events.create_product_event.post": (
        "role_scoped",
        "authenticated_self_or_anonymous_funnel_id",
        {"public"},
    ),
}

# P4-16b / P7-01: Staff read-only listing routes migrated from legacy X-Admin-Token
# to named JWT RBAC (allow_legacy_admin=False) with assigned-participant scope filtering.
ACCEPTED_REVIEWED_STAFF_RBAC_ROLES = {
    "parent_assessments.list_parent_assessments.get": {"researcher", "supervisor", "admin"},
    "profile.list_profile_results.get": {"researcher", "supervisor", "admin"},
}

# W6-01: University relationship pilot module was archived and retired from the
# active runtime. Keep the historical baseline intact and allow only these exact
# 17 retired operation IDs while keeping all other endpoint removals blocking.
ACCEPTED_W6_01_RETIRED_ENDPOINTS = frozenset({
    "relationship_pilot.list_enrollments_route.get",
    "relationship_pilot.create_enrollment_route.post",
    "relationship_pilot.get_enrollment_route.get",
    "relationship_pilot.create_longitudinal_entry_route.post",
    "relationship_pilot.create_narrative_route.post",
    "relationship_pilot.create_note_route.post",
    "relationship_pilot.create_report_route.post",
    "relationship_pilot.create_task_route.post",
    "relationship_pilot.relationship_growth_route.get",
    "relationship_pilot.get_narrative_route.get",
    "relationship_pilot.confirm_narrative_route.post",
    "relationship_pilot.get_report_route.get",
    "relationship_pilot.update_report_route.patch",
    "relationship_pilot.confirm_report_route.post",
    "relationship_pilot.save_hypothesis_feedback_route.put",
    "relationship_pilot.send_report_route.post",
    "relationship_pilot.researcher_dashboard_route.get",
})


def _index(contract: dict) -> dict[str, dict]:
    return {item["operation_id"]: item for item in contract.get("endpoints", [])}


def _accepted_scope_strengthening(operation_id: str, old_scope: object, new_scope: object) -> bool:
    expected = ACCEPTED_OBJECT_SCOPE_STRENGTHENING.get(operation_id)
    if expected == (old_scope, new_scope):
        return True
    funnel = ACCEPTED_REVIEWED_PUBLIC_FUNNEL_OPENING.get(operation_id)
    return funnel is not None and (old_scope, new_scope) == (funnel[0], funnel[1])


def _accepted_public_funnel_roles(operation_id: str, new_roles: set[str]) -> bool:
    funnel = ACCEPTED_REVIEWED_PUBLIC_FUNNEL_OPENING.get(operation_id)
    if funnel is not None and new_roles == funnel[2]:
        return True
    staff_roles = ACCEPTED_REVIEWED_STAFF_RBAC_ROLES.get(operation_id)
    return staff_roles is not None and new_roles == staff_roles


def compatibility_errors(baseline: dict, current: dict) -> list[str]:
    errors = []
    old_items = _index(baseline)
    new_items = _index(current)
    for operation_id, old in old_items.items():
        new = new_items.get(operation_id)
        if new is None:
            if operation_id in ACCEPTED_W6_01_RETIRED_ENDPOINTS:
                continue
            deprecation = old.get("deprecation") or {}
            remove_after = deprecation.get("remove_after")
            removable = deprecation.get("status") == "deprecated" and remove_after and remove_after <= date.today().isoformat()
            if not removable:
                errors.append(f"removed active endpoint: {operation_id}")
            continue
        for key in ["method", "path", "object_scope"]:
            if old.get(key) == new.get(key):
                continue
            if key == "object_scope" and _accepted_scope_strengthening(
                operation_id, old.get(key), new.get(key)
            ):
                continue
            if key == "object_scope" and (old.get("method"), old.get("path")) == (new.get("method"), new.get("path")):
                if ACCEPTED_OBJECT_SCOPE_RELABEL.get(operation_id) == (
                    old.get("method"), old.get("path"), old.get(key), new.get(key)
                ):
                    continue
            errors.append(f"changed {key}: {operation_id}")
        old_roles = set((old.get("access") or {}).get("roles") or [])
        new_roles = set((new.get("access") or {}).get("roles") or [])
        if not new_roles.issubset(old_roles) and not _accepted_public_funnel_roles(operation_id, new_roles):
            errors.append(f"widened roles: {operation_id}")
        old_idem = ((old.get("request") or {}).get("idempotency") or {}).get("required")
        new_idem = ((new.get("request") or {}).get("idempotency") or {}).get("required")
        if old_idem and not new_idem:
            errors.append(f"relaxed required idempotency: {operation_id}")
        if (old.get("response") or {}).get("envelope") != (new.get("response") or {}).get("envelope"):
            errors.append(f"changed response envelope: {operation_id}")
    return errors


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--freeze-baseline", action="store_true")
    parser.add_argument("--reconcile-reviewed-security-from-git", metavar="COMMIT")
    args = parser.parse_args()
    if args.reconcile_reviewed_security_from_git:
        commit = args.reconcile_reviewed_security_from_git
        baseline_payload = subprocess.run(
            ["git", "show", f"{commit}:shared/contracts/api-contract.baseline.json"],
            cwd=ROOT,
            capture_output=True,
            check=True,
        ).stdout.decode("utf-8")
        source_payload = subprocess.run(
            ["git", "show", f"{commit}:shared/contracts/api-contract.json"],
            cwd=ROOT,
            capture_output=True,
            check=True,
        ).stdout.decode("utf-8")
        baseline = json.loads(baseline_payload)
        source = _index(json.loads(source_payload))
        changed = 0
        for item in baseline.get("endpoints", []):
            reviewed = source.get(item["operation_id"])
            if reviewed is None:
                continue
            for field in ("object_scope", "access"):
                if item.get(field) != reviewed.get(field):
                    item[field] = reviewed.get(field)
                    changed += 1
        BASELINE_PATH.write_text(json.dumps(baseline, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        print(
            f"reconciled {BASELINE_PATH.relative_to(ROOT)} from reviewed security state "
            f"{commit} ({changed} fields; {len(baseline.get('endpoints', []))} frozen operations)"
        )
        return 0
    if args.freeze_baseline:
        BASELINE_PATH.write_text(CURRENT_PATH.read_text(encoding="utf-8"), encoding="utf-8")
        print(f"frozen {BASELINE_PATH.relative_to(ROOT)}")
        return 0
    baseline = json.loads(BASELINE_PATH.read_text(encoding="utf-8"))
    current = json.loads(CURRENT_PATH.read_text(encoding="utf-8"))
    errors = compatibility_errors(baseline, current)
    if errors:
        print("API compatibility errors:\n- " + "\n- ".join(errors))
        return 1
    print(
        f"API compatibility replay passed: {len(baseline.get('endpoints', []))} frozen operations; "
        f"{len(ACCEPTED_OBJECT_SCOPE_STRENGTHENING)} reviewed scope strengthenings"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
