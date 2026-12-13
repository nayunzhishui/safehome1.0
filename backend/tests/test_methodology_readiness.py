"""A machine-ready draft must match the registered measure definitions, not just their IDs."""

from copy import deepcopy
import json

from test_methodology_control import BASE, methodology
from test_task30_research_methodology import _sync


def _load(path):
    return json.loads(path.read_text(encoding="utf-8"))


def _save(path, value):
    path.write_text(json.dumps(value, ensure_ascii=False), encoding="utf-8")


def test_bad_or_non_draft_source_is_unavailable_not_synced(methodology):
    app, client, headers, connect, _ = methodology
    path = app.config["CONTENT_DIR"] / "research_methodology_registry.json"
    draft = _load(path)
    for change in (
        {"formal_freeze_allowed": True}, {"real_outcome_data_accessed": True},
        {"signature_requirements": []}, {"status": "not_a_draft"},
        {"generated_from": {"outcome_rows_read": 1}}, {"simulation_plan": {"random_seed": False}},
        {"signature_requirements": [{**draft["signature_requirements"][0], "status": "not_pending"}]},
        {"unresolved_blockers": {}},
    ):
        _save(path, {**draft, **change})
        assert client.get(BASE + "/public-status").status_code == 503, list(change)
        assert client.post(BASE + "/versions/sync", headers=headers["admin-a"]).status_code == 503
    for malformed in (b"[]", b"{", bytes([255]), b'{"version":NaN}'):
        path.write_bytes(malformed)
        assert client.get(BASE + "/public-status").status_code == 503
    with connect() as conn:
        assert conn.execute("SELECT COUNT(*) FROM research_methodology_versions").fetchone()[0] == 0


def test_missing_duplicate_and_incomplete_rows_never_pass_vacuously(methodology):
    app, client, headers, _, _ = methodology
    path = app.config["CONTENT_DIR"] / "research_methodology_registry.json"
    draft = _load(path)
    changes = [
        ("all_worksheets_registered", {"measures": draft["measures"] + [draft["measures"][0]]}),
        ("product_lines_have_prohibited_interpretation", {"product_lines": []}),
        ("metrics_have_denominator_and_dedup", {"metrics": []}),
        ("metrics_have_denominator_and_dedup", {"metrics": [{**draft["metrics"][0], "window": ""}]}),
        ("metrics_have_denominator_and_dedup", {"metrics": draft["metrics"] + [draft["metrics"][0]]}),
    ]
    nine = deepcopy(draft["measures"])
    row = next(item for item in nine if item["measure_id"] == "regulatory_focus_relationship_18")
    row["score_separation"]["transformation_version"] = "wrong"
    changes.append(("five_point_model_input_separate", {"measures": nine}))
    for idx, (key, delta) in enumerate(changes):
        _save(path, {**draft, "version": f"sample-{idx}", **delta})
        version = _sync(client, headers)
        result = client.post(
            BASE + "/checks/run", headers=headers["researcher-a"], json={"version_id": version["id"]},
        ).get_json()["data"]
        assert result["hard_checks"][key] is False, key
        assert result["hard_check_passed"] is False and result["status"] == "machine_structure_failed"


def test_worksheet_drift_with_unchanged_ids_blocks_readiness(methodology):
    app, client, headers, _, _ = methodology
    version = _sync(client, headers)
    path = app.config["CONTENT_DIR"] / "assessment_worksheets.json"
    original = _load(path)
    for case in ("duplicate", "changed_item_count", "reverse", "worksheet_version", "source_version"):
        payload = deepcopy(original)
        worksheet = payload["worksheets"][0]
        if case == "duplicate":
            payload["worksheets"].append(worksheet)
        elif case == "changed_item_count":
            worksheet["questions"].pop()
        elif case == "reverse":
            item = worksheet["questions"][0]
            item["reverse_scored"] = not item.get("reverse_scored")
        elif case == "source_version":
            worksheet["source_version"] = "synthetic-drift"
        else:
            payload["version"] = "synthetic-drift"
        _save(path, payload)
        result = client.post(
            BASE + "/checks/run", headers=headers["researcher-a"], json={"version_id": version["id"]},
        ).get_json()["data"]
        assert result["hard_checks"]["all_worksheets_registered"] is False, case
        assert result["formal_freeze_ready"] is False and result["real_outcome_rows_read"] == 0


def test_changed_version_row_is_not_reused_for_checks_or_simulation(methodology):
    _, client, headers, connect, _ = methodology
    version = _sync(client, headers)
    with connect() as conn:
        conn.execute("UPDATE research_methodology_versions SET registry_hash='unverified'")
        conn.commit()
    for endpoint in ("checks/run", "simulations/run"):
        response = client.post(
            f"{BASE}/{endpoint}", headers=headers["researcher-a"], json={"version_id": version["id"]},
        )
        assert response.status_code == 409
        assert response.get_json()["error"]["code"] == "methodology_version_immutable"
    with connect() as conn:
        assert conn.execute("SELECT COUNT(*) FROM research_methodology_checks").fetchone()[0] == 0
        assert conn.execute("SELECT COUNT(*) FROM research_methodology_simulation_runs").fetchone()[0] == 0
