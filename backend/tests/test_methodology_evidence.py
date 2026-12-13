"""Machine and simulation evidence must be authentic, current and unsigned."""

import json

from test_methodology_control import BASE, methodology
from test_methodology_readiness import _load, _save
from test_task30_research_methodology import _sync


def _ready(client, headers):
    version = _sync(client, headers)
    payload = {"version_id": version["id"]}
    for path in ("checks/run", "simulations/run"):
        response = client.post(f"{BASE}/{path}", headers=headers["researcher-a"], json=payload)
        assert response.status_code == 200
    return payload


def _package(client, headers, payload):
    return client.post(BASE + "/evidence-packages", headers=headers["supervisor-a"], json=payload)


def test_version_history_and_evidence_are_scoped_to_the_selected_draft(methodology):
    app, client, headers, connect, _ = methodology
    old = _ready(client, headers)
    assert _package(client, headers, old).status_code == 200
    path = app.config["CONTENT_DIR"] / "research_methodology_registry.json"
    draft = _load(path)
    _save(path, {**draft, "version": draft["version"] + "-next"})
    new = _sync(client, headers)
    reader = headers["researcher-a"]

    def evidence(version_id):
        response = client.get(BASE + "/evidence", headers=reader, query_string={"version_id": version_id})
        assert response.status_code == 200
        result = response.get_json()["data"]
        assert result["version_id"] == version_id
        return result

    keys = ("checks", "simulations", "packages")
    assert all(not rows for key, rows in evidence(new["id"]).items() if key in keys)
    assert _package(client, headers, {"version_id": new["id"]}).status_code == 409
    assert _package(client, headers, _ready(client, headers)).status_code == 200
    for version_id in (old["version_id"], new["id"]):
        result = evidence(version_id)
        for key in keys:
            assert [row["version_id"] for row in result[key]] == [version_id]
    for query in ("?version_id=", "?version_id=first&version_id=last"):
        assert client.get(BASE + "/evidence" + query, headers=reader).status_code == 400
    history = client.get(BASE + "/evidence", headers=reader).get_json()["data"]
    for key in keys:
        assert {row["version_id"] for row in history[key]} == {old["version_id"], new["id"]}

    full = client.get(BASE + "/versions", headers=reader).get_json()["data"]["items"]
    assert len(full) == 2 and all("registry" in row for row in full)
    for offset in (0, 1, 2):
        page = client.get(BASE + f"/versions?limit=1&offset={offset}&summary=1", headers=reader).get_json()["data"]
        assert page["total"] == 2 and page["offset"] == offset
        assert [item["id"] for item in page["items"]] == [row["id"] for row in full[offset:offset+1]]
        assert all("registry" not in row and row["measure_count"] == 33 for row in page["items"])
    assert client.get(BASE + "/versions?limit=no", headers=reader).status_code == 400
    with connect() as conn:
        conn.execute("UPDATE research_methodology_checks SET results_json='{}' WHERE version_id=?", (old["version_id"],))
        conn.commit()
    assert evidence(new["id"])["checks"]
    assert client.get(BASE + "/evidence", headers=reader, query_string=old).status_code == 409


def test_damaged_result_cannot_be_packaged_or_presented_as_passed(methodology):
    _, client, headers, connect, _ = methodology
    payload = _ready(client, headers)
    for table, field, bad in (
        ("checks", "results_json", "{}"),
        ("checks", "artifact_hash", "changed"),
        ("simulation_runs", "parameters_json", "{"),
        ("simulation_runs", "metrics_json", "{}"),
        ("simulation_runs", "confirmatory_power_claim", 1),
        ("simulation_runs", "contains_real_data", 1),
    ):
        with connect() as conn:
            original = conn.execute(f"SELECT {field} FROM research_methodology_{table}").fetchone()[0]
            conn.execute(f"UPDATE research_methodology_{table} SET {field}=?", (bad,))
            conn.commit()
        blocked = _package(client, headers, payload)
        assert blocked.status_code == 409, (table, field)
        assert blocked.get_json()["error"]["code"] == "methodology_evidence_failed"
        history = client.get(BASE + "/evidence", headers=headers["researcher-a"])
        assert history.status_code == 409, (table, field)
        with connect() as conn:
            assert conn.execute("SELECT COUNT(*) FROM research_methodology_evidence_packages").fetchone()[0] == 0
            conn.execute(f"UPDATE research_methodology_{table} SET {field}=?", (original,))
            conn.commit()
    valid = _package(client, headers, payload)
    assert valid.status_code == 200
    assert valid.get_json()["data"]["formal_freeze_recorded"] is False
    with connect() as conn:
        conn.execute("UPDATE research_methodology_evidence_packages SET package_json='{}'")
        conn.commit()
    assert client.get(BASE + "/evidence", headers=headers["supervisor-a"]).status_code == 409


def test_source_drift_blocks_new_package_without_destroying_history(methodology):
    app, client, headers, connect, _ = methodology
    payload = _ready(client, headers)
    initial = _package(client, headers, payload)
    assert initial.status_code == 200
    path = app.config["CONTENT_DIR"] / "assessment_worksheets.json"
    source = _load(path)
    source["worksheets"][0]["source_version"] = "new-source"
    _save(path, source)
    assert _package(client, headers, payload).status_code == 409
    history = client.get(BASE + "/evidence", headers=headers["researcher-a"]).get_json()["data"]
    assert [p["id"] for p in history["packages"]] == [initial.get_json()["data"]["id"]]
    with connect() as conn:
        assert conn.execute("SELECT COUNT(*) FROM audit_logs WHERE action='research_methodology_evidence_package_created'").fetchone()[0] == 1


def test_simulation_requires_replay_not_only_an_internally_consistent_checksum(methodology):
    _, client, headers, connect, service = methodology
    payload = _ready(client, headers)
    with connect() as conn:
        row = conn.execute("SELECT parameters_json, metrics_json FROM research_methodology_simulation_runs").fetchone()
        parameters, metrics = json.loads(row["parameters_json"]), json.loads(row["metrics_json"])
        metrics["completion_precision"][0]["wilson_half_width"] = 0
        digest = service._canonical_hash({"parameters": parameters, "metrics": metrics})
        conn.execute(
            "UPDATE research_methodology_simulation_runs SET metrics_json=?, artifact_hash=?",
            (json.dumps(metrics), digest),
        )
        conn.commit()
    assert _package(client, headers, payload).status_code == 409


def test_newer_failed_check_is_not_replaced_by_last_good_evidence(methodology):
    app, client, headers, connect, _ = methodology
    payload = _ready(client, headers)
    path = app.config["CONTENT_DIR"] / "assessment_worksheets.json"
    original = _load(path)
    _save(path, {**original, "version": "another-revision"})
    failed = client.post(BASE + "/checks/run", headers=headers["researcher-a"], json=payload)
    assert failed.get_json()["data"]["hard_check_passed"] is False
    _save(path, original)
    assert _package(client, headers, payload).status_code == 409
    history = client.get(BASE + "/evidence", headers=headers["researcher-a"]).get_json()["data"]
    assert len(history["checks"]) == 2
    assert history["checks"][0]["results"]["hard_check_passed"] is False
