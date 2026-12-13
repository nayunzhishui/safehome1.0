# Author: Antigravity | Date: 2026-12-13 | Tool created by Antigravity
"""Regression tests for P2A-6 Web frontend opening (auth, privacy, relationship growth)."""

from __future__ import annotations

from pathlib import Path


ROOT = Path(__file__).resolve().parents[2]
WEB_SRC = ROOT / "apps" / "web" / "src"


def _read(rel: str) -> str:
    return (WEB_SRC / rel).read_text(encoding="utf-8")


def test_web_auth_and_privacy_pages_do_not_hide_2c_features_behind_build_mode():
    login = _read("pages/LoginPage.tsx")
    register = _read("pages/RegisterPage.tsx")
    privacy = _read("pages/PrivacyCenterPage.tsx")
    account_api = _read("services/domains/publicAccountApi.ts")

    for name, src in (("LoginPage", login), ("RegisterPage", register), ("PrivacyCenterPage", privacy)):
        assert "IS_INTERNAL_ADMIN" not in src, f"{name} must not gate 2C features behind build mode"

    assert 'authCapabilities: "/api/auth/capabilities"' in account_api
    assert "getAuthCapabilities" in register
    assert "student_entry_enabled" in register
    assert 'to="/family"' in privacy
    assert "InternalResearchPrivacyPanel" in privacy


def test_web_relationship_growth_dashboard_is_open_to_all_roles_via_domain_api():
    page = _read("pages/RelationshipAssessmentPage.tsx")
    api = _read("services/domains/relationshipPilotApi.ts")
    shell = _read("components/CompanionShell.tsx")

    assert "safehomeApi" not in page
    assert "safehomeApi" not in api
    assert 'user?.role === "student"' not in page
    for role in ('"parent"', '"student"', '"researcher"', '"supervisor"', '"admin"'):
        assert role in page, f"RelationshipAssessmentPage must allow {role}"
    assert "CompanionShell" in page
    assert "getRelationshipGrowth" in page
    assert "/api/relationship-pilot/growth" in api
    assert "/api/relationship-pilot/enrollments" in api
    assert '{ path: "/relationship-assessment", label: "关系成长" }' in shell
