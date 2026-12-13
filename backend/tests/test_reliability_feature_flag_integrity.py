"""Concurrent admin updates must form one auditable, append-only version chain."""

from concurrent.futures import ThreadPoolExecutor
from threading import Barrier

from test_task32_reliability_release import _actors, _fresh_app


FLAG = "training_feedback_adaptive_ranking"
URL = f"/api/reliability/feature-flags/{FLAG}"
CHANGE = {"enabled": False, "role_scope": ["parent"], "rollout_percent": 100, "reason_code": "owner_decision"}
REVERT = {"target_version": 1, "reason_code": "rollback_test"}


def _setup(tmp_path, monkeypatch):
    app = _fresh_app(tmp_path, monkeypatch, drills=False)
    return app, _actors(app)["admin-t32"]


def _chain(app):
    with app.app_context():
        from database import get_connection

        with get_connection() as conn:
            versions = conn.execute(
                "SELECT version, previous_version FROM feature_flag_versions WHERE flag_name = ? ORDER BY version",
                (FLAG,),
            ).fetchall()
            count = conn.execute(
                """SELECT COUNT(*) FROM audit_logs WHERE target_id = ?
                   AND action IN ('feature_flag_changed', 'feature_flag_rolled_back')""", (FLAG,),
            ).fetchone()[0]
            return list(map(tuple, versions)), count


def test_parallel_first_write_and_rollback_have_unbroken_version_chain(tmp_path, monkeypatch):
    app, admin = _setup(tmp_path, monkeypatch)

    def batch(actions):
        start = Barrier(len(actions))

        def change(action):
            client = app.test_client()
            start.wait(timeout=10)
            if action == "rollback":
                return client.post(URL + "/rollback", headers=admin, json=REVERT)
            return client.patch(URL, headers=admin, json=CHANGE)

        with ThreadPoolExecutor(max_workers=len(actions)) as pool:
            requests = [pool.submit(change, action) for action in actions]
            responses = [request.result(timeout=20) for request in requests]
        assert [response.status_code for response in responses] == [200] * len(actions)
        receipts = [response.get_json()["data"] for response in responses]
        assert [item["enabled"] for item in receipts] == [action == "rollback" for action in actions]
        return sorted(item["version"] for item in receipts)

    assert batch(["change"] * 3) == [2, 3, 4]
    assert batch(["rollback", "change", "rollback"]) == [5, 6, 7]
    assert _chain(app) == ([(1, None)] + [(v, v - 1) for v in range(2, 8)], 6)


def test_bad_flag_shapes_never_create_a_new_version(tmp_path, monkeypatch):
    app, admin = _setup(tmp_path, monkeypatch)
    client = app.test_client()
    assert client.patch(URL, headers=admin, json=CHANGE).status_code == 200
    for bad in ({"role_scope": [{}]}, {"role_scope": ["unknown"]}, {"rollout_percent": True}):
        response = client.patch(URL, headers=admin, json={**CHANGE, **bad})
        assert response.status_code == 400
        assert response.get_json()["error"]["code"] == "validation_error"
    for invalid in (True, 2.5, 2**80):
        response = client.post(URL + "/rollback", headers=admin, json={**REVERT, "target_version": invalid})
        assert response.status_code == 400
    missing = client.post(URL + "/rollback", headers=admin, json={**REVERT, "target_version": 99})
    assert missing.status_code == 404
    assert _chain(app) == ([(1, None), (2, 1)], 1)


def test_corrupt_old_scope_cannot_be_reactivated_by_rollback(tmp_path, monkeypatch):
    app, admin = _setup(tmp_path, monkeypatch)
    client = app.test_client()
    assert client.patch(URL, headers=admin, json=CHANGE).status_code == 200
    with app.app_context():
        from database import get_connection

        with get_connection() as conn:
            conn.execute(
                "UPDATE feature_flag_versions SET role_scope_json = ? WHERE flag_name = ? AND version = 1",
                ("broken-scope", FLAG),
            )
            conn.commit()
    response = client.post(URL + "/rollback", headers=admin, json=REVERT)
    assert response.status_code == 400
    assert response.get_json()["error"]["code"] == "validation_error"
    assert _chain(app) == ([(1, None), (2, 1)], 1)
