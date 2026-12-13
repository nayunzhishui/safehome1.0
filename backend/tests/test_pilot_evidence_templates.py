"""Unsigned templates must describe a single, well-defined stage."""

import hashlib
import importlib
import json

import pytest

from test_task38_f19_a0_expert_walkthrough import REGISTRY, _app, _headers


BASE = "/api/therapeutic-assessment/pilot-evidence/"


def test_five_stages_are_unsigned_with_reproducible_hashes(tmp_path, monkeypatch):
    app = _app(tmp_path, monkeypatch)
    client = app.test_client()
    headers = _headers(app, "staff", "researcher")
    for stage in ("A0", "A1", "A2", "A3", "A4"):
        package = client.get(BASE + stage, headers=headers).get_json()["data"]
        assert package["stage"]["id"] == stage
        assert package["stage"]["production_release_approved"] is False
        assert not package["human_reviews"] and not package["human_signoff_complete"]
        digest = package.pop("sha256")
        canonical = json.dumps(package, ensure_ascii=False, sort_keys=True, separators=(",", ":"))
        assert digest == hashlib.sha256(canonical.encode("utf-8")).hexdigest()
    assert client.get(BASE + "unknown", headers=headers).status_code == 404


def test_preview_role_does_not_issue_pilot_packages(tmp_path, monkeypatch):
    app = _app(tmp_path, monkeypatch)
    _headers(app, "family", "parent")
    service = importlib.import_module("services.therapeutic_assessment_pilot_evidence_service")
    actor = {"id": "family", "role": "admin", "original_role": "parent", "showcase_access": True}
    with app.app_context(), pytest.raises(service.TherapeuticAssessmentError, match="正式研究角色"):
        service.build_package(actor, "A0")


def test_incomplete_or_conflicting_templates_are_not_packaged(tmp_path, monkeypatch):
    app = _app(tmp_path, monkeypatch)
    headers = _headers(app, "staff", "researcher")
    client = app.test_client()
    monkeypatch.setitem(app.config, "CONTENT_DIR", tmp_path)
    raw = json.loads(REGISTRY.read_text(encoding="utf-8"))
    stage = raw["stages"][0]
    bad = [
        [], {**raw, "stages": [None]}, {**raw, "stages": raw["stages"] + [stage]},
        {**raw, "boundary_notice": " "},
        {**raw, "stages": [{**stage, "production_release_approved": True}, *raw["stages"][1:]]},
        {**raw, "stages": [{**stage, "automatic_test_may_sign": True}, *raw["stages"][1:]]},
    ]
    for payload in bad:
        (tmp_path / REGISTRY.name).write_text(json.dumps(payload), encoding="utf-8")
        response = client.get(BASE + "A0", headers=headers)
        assert response.status_code == 503
        assert response.get_json()["error"]["code"] == "pilot_evidence_invalid"
