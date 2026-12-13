"""HTTP SLOs count explicit request events, not worker capacity or out-of-window rows."""

from datetime import datetime, timedelta, timezone

from test_task32_reliability_release import _actors, _fresh_app


BASE = "/api/reliability"


def test_slo_uses_exact_window_and_nearest_rank_for_http_only(tmp_path, monkeypatch):
    app = _fresh_app(tmp_path, monkeypatch)
    headers = _actors(app)
    client = app.test_client()
    from database import get_connection
    from services import reliability_service as service
    from services import task37_harness_service as harness

    now = datetime(2030, 1, 3, 12, 10, 5, 600000, tzinfo=timezone.utc)
    monkeypatch.setattr(service, "_now", lambda: now)
    monkeypatch.setattr(harness, "now_iso", now.isoformat)
    response = client.post(
        BASE + "/computation-harness/heartbeat",
        headers=headers["admin-t32"], json={"worker_id": "w-slo", "capacity": 2, "active_jobs": 2},
    )
    assert response.status_code == 200
    with app.app_context():
        for index, (age, code, latency) in enumerate([
            (60.000001, 200, 9999), (60, 200, 100), (51, 401, 4),
            (18, 403, 3), (0, 502, 20), (-0.000001, 200, 8888),
        ]):
            stamp = now - timedelta(seconds=age)
            monkeypatch.setattr(service, "now_iso", stamp.isoformat)
            service.record_request_event(
                request_id=f"slo-{index}", method="GET", path=BASE + "/public-status",
                actor_scope="anonymous", status_code=code, latency_ms=latency,
                error_code=None, retry_count=2 if code in (200, 502) else 0, recovered=code == 200,
            )
        with get_connection() as conn:
            assert conn.execute("SELECT COUNT(*) FROM observability_events").fetchone()[0] == 7
    monkeypatch.setattr(service, "now_iso", now.isoformat)
    response = client.post(
        BASE + "/slo-snapshots", headers=headers["researcher-t32"], json={"window_minutes": "1"},
    )
    assert response.status_code == 200
    result = response.get_json()["data"]
    assert result["window_minutes"] == 1
    assert result["metrics"] == {
        "other": {
            "requests": 4, "success_rate": .25, "error_rate": .75, "server_error_rate": .25,
            "retry_rate": .5, "recovery_rate": .25, "latency_p50_ms": 4, "latency_p95_ms": 100,
            "server_error_count": 1, "gateway_502_count": 1, "auth_401_count": 1, "forbidden_403_count": 1,
        }
    }


def test_slo_rejects_invalid_window_without_creating_evidence(tmp_path, monkeypatch):
    app = _fresh_app(tmp_path, monkeypatch)
    headers = _actors(app)["admin-t32"]
    client = app.test_client()
    from database import get_connection

    invalid = [{"window_minutes": value} for value in (False, 0, None, 1.2, "60m", 10081, -1)]
    invalid += [["bad"], [], False, {"environment": False}, {"environment": []}]
    for payload in invalid:
        response = client.post(BASE + "/slo-snapshots", headers=headers, json=payload)
        assert response.status_code == 400, payload
    with app.app_context(), get_connection() as conn:
        assert conn.execute("SELECT COUNT(*) FROM reliability_slo_snapshots").fetchone()[0] == 0
    for payload, expected in [({}, 60), ({"window_minutes": 10080}, 10080)]:
        result = client.post(BASE + "/slo-snapshots", headers=headers, json=payload).get_json()["data"]
        assert result["metrics"] == {}
        assert result["window_minutes"] == expected


def test_drill_rejects_wrong_shape_without_claiming_measured_evidence(tmp_path, monkeypatch):
    app = _fresh_app(tmp_path, monkeypatch)
    headers = _actors(app)["admin-t32"]
    client = app.test_client()
    invalid = client.post(BASE + "/drills", headers=headers, json=["database_timeout"])
    assert invalid.status_code == 400
    valid = client.post(BASE + "/drills", headers=headers, json={"scenario": "database_timeout"})
    data = valid.get_json()["data"]
    assert data["observed_is_measured"] is False
    assert data["production_approval_inferred"] is False
