"""End-to-end synthetic shadow, runtime control and monitor transaction checks."""

from concurrent.futures import ThreadPoolExecutor
from threading import Barrier

import pytest

from test_shadow_prediction_evidence import BASE, _register
from test_task37_a02_annotation_governance import _app, _headers


def _action(client, headers, action, **options):
    return client.post(
        BASE + "/runtime-actions/" + action,
        headers=headers["admin-a"],
        json={"reason": "合成影子运行停用与回滚测试", **options},
    )


def test_model_stop_is_effective_for_new_runs_and_replays_but_history_remains(tmp_path, monkeypatch):
    app = _app(tmp_path, monkeypatch)
    headers = _headers(app)
    client = app.test_client()
    version = _register(client, headers)
    actor = headers["annotator-a"]
    run = client.post(BASE + "/shadow-runs", headers=actor, json=version).get_json()["data"]
    assert _action(client, headers, "full_disable").status_code == 200
    for suffix in ("", "/" + run["id"] + "/replay"):
        response = client.post(BASE + "/shadow-runs" + suffix, headers=actor, json=version)
        assert response.status_code == 409
    history = client.get(BASE + "/shadow-runs", headers=actor).get_json()["data"]["items"]
    assert [row["id"] for row in history] == [run["id"]]
    assert _action(client, headers, "model_rollback", **version).status_code == 200
    assert client.post(BASE + "/shadow-runs", headers=actor, json=version).status_code == 200


def test_runtime_change_during_computation_cannot_save_a_stale_result(tmp_path, monkeypatch):
    app = _app(tmp_path, monkeypatch)
    headers = _headers(app)
    client = app.test_client()
    version = _register(client, headers)
    with app.app_context():
        from services import affect_shadow_service as shadow
        from services.affect_monitor_service import apply_runtime_action

        evaluate = shadow.evaluate_shadow_candidate

        def change_control(*args):
            result = evaluate(*args)
            admin = {"id": "admin-a"}
            apply_runtime_action(admin, "full_disable", {"reason": "合成测试期间停用"})
            apply_runtime_action(admin, "model_rollback", {"reason": "合成测试恢复版本", **version})
            return result

        monkeypatch.setattr(shadow, "evaluate_shadow_candidate", change_control)
    response = client.post(BASE + "/shadow-runs", headers=headers["annotator-a"], json=version)
    assert response.status_code == 409
    for route in ("/shadow-runs", "/shadow-review-queue"):
        assert not client.get(BASE + route, headers=headers["admin-a"]).get_json()["data"]["items"]


def test_red_monitor_and_runtime_change_are_one_audited_transaction(tmp_path, monkeypatch):
    app = _app(tmp_path, monkeypatch)
    with app.app_context():
        from services import affect_monitor_service as monitor

        audit = monitor.write_audit_log

        def fail_runtime_audit(conn, action, *args):
            if action == "offline_model_runtime_changed":
                raise RuntimeError("synthetic audit failure")
            return audit(conn, action, *args)

        monkeypatch.setattr(monitor, "write_audit_log", fail_runtime_audit)
        with pytest.raises(RuntimeError, match="synthetic audit failure"):
            monitor.run_monitor_drill({"id": "admin-a"}, "provider_exception", None)
        status = monitor.get_monitoring_status()
        assert not status["recent_runs"]
        assert status["runtime_control"]["version"] == 0


def test_concurrent_control_actions_do_not_lose_versions_or_weaken_a_stop(tmp_path, monkeypatch):
    app = _app(tmp_path, monkeypatch)
    headers = _headers(app)
    start = Barrier(2)

    def change(action):
        with app.test_client() as client:
            start.wait(timeout=10)
            result = _action(client, headers, action)
            assert result.status_code == 200
            return result.get_json()["data"]["version"]

    with ThreadPoolExecutor(max_workers=2) as executor:
        versions = list(executor.map(change, ("readonly_degrade", "full_disable")))
    assert sorted(versions) == [1, 2]
    later = _action(app.test_client(), headers, "readonly_degrade").get_json()["data"]
    assert later["version"] == 3
    assert later["mode"] == "off"
