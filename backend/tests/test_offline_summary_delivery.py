"""Researcher summary downloads contain aggregate metrics, never rejected contents."""
import importlib
import json

import pytest

from test_research_group_insights import ADMIN_HEADERS, BACKEND_ROOT, _fresh_app, _participant


BASE = {"quality_status": "valid", "privacy_gate_passed": True, "raw_text_included": False, "record_count": 10}


@pytest.fixture
def reports(tmp_path, monkeypatch):
    monkeypatch.syspath_prepend(str(BACKEND_ROOT))
    service = importlib.import_module("services.text_analysis_service")
    monkeypatch.setattr(service, "OUTPUT_DIR", tmp_path)
    return service


def _save(service, key, payload):
    path = service.OUTPUT_DIR / service.ALLOWED_FILES[key]
    path.write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")
    return path


@pytest.mark.parametrize("fields", [
    {"raw_text": "synthetic-private"},
    {"records": [{"message": "synthetic-private"}]},
    {"summary": {"event_description": "synthetic-private"}},
    {"summary": {"reflection": "synthetic-private"}},
    {"summary": {"user_id": "synthetic-private"}},
    {"filters": {"user_scope_applied": True}},
    {"manifest": {"privacy_rules": {"stable_identity_exported": True}}},
    {"raw_text_included": True},
    {"privacy_gate_passed": "false"},
    {"privacy_gate_passed": False},
    {"quality_status": "empty"},
    {"available": False},
    {"record_count": 4},
    {"record_count": True},
    {"record_count": 7.5},
    {"record_count": -1},
    {"record_count": 8, "minimum_support": 12},
])
def test_rejected_modules_return_safe_metadata_only(reports, fields):
    _save(reports, "summary", {**BASE, "reason": "synthetic-private", "opaque": "synthetic-private", **fields})
    result = reports.load_text_analysis_summary()["summary"]
    assert result["available"] is False
    assert "synthetic-private" not in json.dumps(result)
    assert result["raw_text_included"] is False and "record_count" not in result


@pytest.mark.parametrize("contents", [b"[]", b"null", b"false", b"\xff", b'{"quality_status": "valid", "coverage_rate": NaN}'])
def test_invalid_report_does_not_break_other_modules(reports, contents):
    _save(reports, "features", {**BASE, "coverage_rate": 0.75, "opaque": "synthetic-private"})
    bad = _save(reports, "summary", BASE)
    bad.write_bytes(contents)
    results = reports.load_text_analysis_summary()
    assert results["summary"]["reason"] == "offline_output_invalid"
    assert not results["summary"]["available"]
    assert results["features"]["available"] and results["features"]["coverage_rate"] == 0.75
    assert "synthetic-private" not in json.dumps(results)


def test_semantic_and_topology_require_their_own_quality_gates(reports):
    _save(reports, "semantic_network", {**BASE, "metrics": {"metrics_status": "insufficient_data"}})
    topology = {**BASE, "input_edge_count": 22, "node_count": 4, "edge_count": 3,
                "minimum_group_size": 5, "stable_pseudonyms_exported": False}
    del topology["record_count"]
    _save(reports, "family_topology", topology)
    results = reports.load_text_analysis_summary()
    assert not results["semantic_network"]["available"] and not results["family_topology"]["available"]
    _save(reports, "family_topology", {**topology, "node_count": 8, "edge_count": 7})
    _save(reports, "semantic_network", {**BASE, "metrics": {"metrics_status": "valid"},
                                       "nodes": [{"id": "A"}, {"id": "B"}, {"id": "C"}],
                                       "edges": [{"source": "A", "target": "B"}, {"source": "B", "target": "C"}]})
    results = reports.load_text_analysis_summary()
    assert results["family_topology"]["available"] and results["family_topology"]["node_count"] == 8
    assert results["semantic_network"]["available"] and results["semantic_network"]["metrics"]["metrics_status"] == "valid"


def test_source_strata_are_count_bounded_and_never_echo_free_labels(reports):
    sentiment = {
        "user_text": {"record_count": 8, "coverage_rate": 1.25, "emotion_keywords": [["synthetic-private", 5]]},
        "supervisor_text": {"record_count": 2, "coverage_rate": 1.0},
        "synthetic-private": {"record_count": 8},
    }
    _save(reports, "features", {**BASE, "sentiment_by_source_type": sentiment})
    payload = reports.load_text_analysis_summary()["features"]
    assert payload["available"] and "synthetic-private" not in json.dumps(payload)
    # Releasing only one of two strata would reveal the small group's size by subtraction.
    assert not payload.get("sentiment_by_source_type")
    sentiment.pop("synthetic-private")
    sentiment["user_text"]["record_count"] = sentiment["supervisor_text"]["record_count"] = 5
    _save(reports, "features", {**BASE, "sentiment_by_source_type": sentiment})
    payload = reports.load_text_analysis_summary()["features"]
    assert payload["sentiment_by_source_type"]["user_text"]["coverage_rate"] == 1.25
    assert "synthetic-private" not in json.dumps(payload)


def test_summary_download_and_audit_are_bounded_to_aggregate_fields(tmp_path, monkeypatch):
    app = _fresh_app(tmp_path, monkeypatch)
    assert app.config["DB_PROVIDER"] == "sqlite" and str(tmp_path) in str(app.config["DATABASE_PATH"])
    service = importlib.import_module("services.text_analysis_service")
    monkeypatch.setattr(service, "OUTPUT_DIR", tmp_path)
    _save(service, "features", {**BASE, "coverage_rate": 0.75, "extra_note": "synthetic-private"})
    _save(service, "summary", {**BASE, "nested": {"message": "synthetic-private"}})
    client = app.test_client()
    path = "/api/text-analysis/summary"
    assert client.get(path).status_code == 401
    _, parent = _participant(client, "summary-parent", consent=False)
    assert client.get(path, headers=parent).status_code == 403
    response = client.get(path, headers=ADMIN_HEADERS)
    assert response.status_code == 200
    assert "synthetic-private" not in response.get_data(as_text=True)
    items = response.get_json()["data"]["items"]
    assert items["features"]["available"] and not items["summary"]["available"]
    db = importlib.import_module("database")
    with app.app_context(), db.get_connection() as conn:
        rows = conn.execute("SELECT metadata_json FROM audit_logs WHERE action = 'text_analysis_summary_viewed'").fetchall()
        assert len(rows) == 1
        assert json.loads(rows[0]["metadata_json"])["available_modules"] == ["features"]
        assert "synthetic-private" not in rows[0]["metadata_json"]
