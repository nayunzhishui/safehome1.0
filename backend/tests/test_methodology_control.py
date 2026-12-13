"""Draft methodology runs must respect the stop switch through the commit boundary."""

from concurrent.futures import ThreadPoolExecutor
from threading import Barrier

import pytest

from test_task30_research_methodology import _actors, _fresh_app, _sync


BASE = "/api/research/methodology"


@pytest.fixture
def methodology(tmp_path, monkeypatch):
    app = _fresh_app(tmp_path, monkeypatch)
    headers = _actors(app)
    with app.app_context():
        from database import get_connection
        from services import research_methodology_service as service

        yield app, app.test_client(), headers, get_connection, service


def test_config_comes_from_one_registry_and_runtime_observation(methodology, monkeypatch):
    _, client, headers, _, service = methodology
    observed = []
    load = service._content_json

    def registry(name):
        observed.append(name)
        return load(name)

    def control():
        observed.append("runtime")
        return {"disabled": 0 if observed.count("runtime") == 1 else 1, "changed_at": None}

    monkeypatch.setattr(service, "_control", control)
    monkeypatch.setattr(service, "_content_json", registry)
    config = client.get(BASE + "/config", headers=headers["researcher-a"]).get_json()["data"]
    assert config["workbench_enabled"] is True and config["runtime_control"]["disabled"] == 0
    assert observed.count("runtime") == observed.count("research_methodology_registry.json") == 1


def test_bad_selection_cannot_silently_run_the_latest_version(methodology):
    _, client, headers, connect, _ = methodology
    _sync(client, headers)
    for path in ("/checks/run", "/simulations/run", "/evidence-packages"):
        for bad in ([], False, ["wrong"], {"version_id": {}}, {"version_id": False}, {"version_id": ""}):
            response = client.post(BASE + path, headers=headers["supervisor-a"], json=bad)
            assert response.status_code == 400, (path, bad)
            assert response.get_json()["error"]["code"] == "methodology_version_missing"
        response = client.post(BASE + path, headers=headers["supervisor-a"], data="{", content_type="application/json")
        assert response.status_code == 400
    for bad in (["wrong"], {"reason": {"nested": 4}}):
        assert client.post(BASE + "/disable", headers=headers["admin-a"], json=bad).status_code == 400
    with connect() as conn:
        for table in ("checks", "simulation_runs", "evidence_packages", "runtime_control"):
            assert conn.execute(f"SELECT COUNT(*) FROM research_methodology_{table}").fetchone()[0] == 0
    assert client.post(BASE + "/checks/run", headers=headers["researcher-a"]).status_code == 200


def test_concurrent_sync_yields_one_immutable_receipt_and_audit(methodology, monkeypatch):
    app, _, headers, connect, service = methodology
    start, insert = Barrier(3), Barrier(3)

    def trace():
        conn = connect()

        def before_insert(sql):
            if "INSERT INTO research_methodology_versions" in sql and "BEGIN IMMEDIATE" not in commands:
                insert.wait(timeout=3)

        commands = []

        def capture(sql):
            commands.append(sql.strip())
            before_insert(sql)

        conn.set_trace_callback(capture)
        return conn

    monkeypatch.setattr(service, "get_connection", trace)

    def sync(_):
        with app.test_client() as client:
            start.wait(timeout=5)
            response = client.post(BASE + "/versions/sync", headers=headers["admin-a"])
            receipt = (response.get_json() or {}).get("data", {})
            return response.status_code, receipt.get("id"), receipt.get("reused")

    with ThreadPoolExecutor(max_workers=3) as pool:
        results = list(pool.map(sync, range(3)))
    assert {status for status, _, _ in results} == {200}
    assert len({vid for _, vid, _ in results}) == 1 and results[0][1]
    assert sum(reused is True for _, _, reused in results) == 2
    assert sum(reused is False for _, _, reused in results) == 1
    with connect() as conn:
        assert conn.execute("SELECT COUNT(*) FROM research_methodology_versions").fetchone()[0] == 1
        assert conn.execute("SELECT COUNT(*) FROM audit_logs WHERE action='research_methodology_registry_synced'").fetchone()[0] == 1


def test_stop_during_cpu_work_prevents_late_evidence_or_audit(methodology, monkeypatch):
    _, client, headers, connect, service = methodology
    version = _sync(client, headers)
    compute = service._within_person_sensitivity

    def stop_then_finish(seed):
        service.disable_runtime({"id": "admin-a"}, {"reason": "合成运行中停用"})
        return compute(seed)

    monkeypatch.setattr(service, "_within_person_sensitivity", stop_then_finish)
    response = client.post(
        BASE + "/simulations/run", headers=headers["researcher-a"], json={"version_id": version["id"]},
    )
    assert response.status_code == 503
    assert response.get_json()["error"]["code"] == "methodology_workbench_killed"
    with connect() as conn:
        assert conn.execute("SELECT COUNT(*) FROM research_methodology_simulation_runs").fetchone()[0] == 0
        assert conn.execute("SELECT COUNT(*) FROM audit_logs WHERE action='research_methodology_simulation_run'").fetchone()[0] == 0
        assert conn.execute("SELECT disabled FROM research_methodology_runtime_control").fetchone()[0] == 1
