"""A07 synthetic ledger tests. No evidence here represents a live sign-off."""

import hashlib
import json
from concurrent.futures import ThreadPoolExecutor
from threading import Barrier

import pytest

from test_task37_a07_release_gate import _app, _headers


API = "/api/research/benchmarks/release-gate"
GATE = "test_cloud_shadow"
ENTRY = {
    "gate_id": GATE,
    "evidence_type": "test_cloud_report",
    "signer_name": "测试负责人",
    "source_environment": "test-cloud",
    "evidence_hash": hashlib.sha256(b"fixture-a").hexdigest(),
    "simulated_agent": False,
    "notes": "internal fixture notes",
}


@pytest.fixture
def bench(tmp_path, monkeypatch):
    app = _app(tmp_path, monkeypatch)
    assert app.config["CONTENT_DIR"].resolve() == (tmp_path / "content").resolve()
    return app, app.test_client(), _headers(app)


def _record(client, headers, **changes):
    return client.post(API + "/evidence", headers=headers, json={**ENTRY, **changes})


def _package(client, headers):
    response = client.post(API + "/packages", headers=headers)
    assert response.status_code == 200
    package = response.get_json()["data"]
    assert package["production_release_approved"] is False
    assert package["runtime_activation_allowed"] is False
    return package


def _status(client, headers):
    response = client.get(API, headers=headers)
    assert response.status_code == 200
    return response.get_json()["data"]


def _change(app, statement, args=()):
    with app.app_context():
        from database import get_connection

        with get_connection() as conn:
            conn.execute(statement, args)
            conn.commit()


def test_only_structured_evidence_from_a_formal_admin_can_be_registered(bench):
    app, client, roles = bench
    elevated = {**roles["researcher-a"], "X-SafeHome-Researcher-Workspace": "1"}
    assert _record(client, elevated).status_code == 403
    for field in ("evidence_type", "signer_name", "source_environment", "notes"):
        assert _record(client, roles["admin-a"], **{field: ["not a field"]}).status_code == 400
    assert _record(client, roles["admin-a"], source_environment="synthetic").status_code == 400
    assert _record(client, roles["admin-a"], signer_name="模拟Agent").status_code == 400
    assert _status(client, roles["researcher-a"])["evidence"] == {}


def test_concurrent_retries_record_once_and_cannot_replace_metadata(bench):
    app, client, roles = bench
    barrier = Barrier(2, timeout=10)

    def record(_):
        with app.test_client() as caller:
            barrier.wait()
            response = _record(caller, roles["admin-a"])
            assert response.status_code == 200
            return response.get_json()["data"]

    with ThreadPoolExecutor(max_workers=2) as pool:
        left, right = pool.map(record, (1, 2))
    assert left["id"] == right["id"]
    assert _record(client, roles["admin-a"], signer_name="另一位负责人").status_code == 409
    assert _record(client, roles["admin-a"], notes="other").status_code == 409
    status = _status(client, roles["researcher-a"])
    assert len(status["evidence"][GATE]) == 1
    assert not {"notes", "recorded_by"}.intersection(status["evidence"][GATE][0])
    with app.app_context():
        from database import get_connection

        with get_connection() as conn:
            count = conn.execute(
                "SELECT COUNT(*) AS n FROM audit_logs WHERE action = 'offline_model_release_evidence_recorded'"
            ).fetchone()["n"]
            assert count == 1


@pytest.mark.parametrize("assignment", [
    "simulated_agent = 1", "evidence_hash = 'bad'", "source_environment = 'demo'", "signer_name = ''",
])
def test_invalid_historical_evidence_cannot_clear_a_gate(bench, assignment):
    app, client, roles = bench
    assert _record(client, roles["admin-a"]).status_code == 200
    _change(app, f"UPDATE offline_model_release_evidence SET {assignment}")
    package = _package(client, roles["supervisor-a"])
    assert GATE in package["blockers"]
    check = next(entry for entry in package["checks"] if entry["gate_id"] == GATE)
    assert check["evidence_count"] == 0
    assert _status(client, roles["researcher-a"])["evidence"] == {}


def test_package_is_bound_to_evidence_and_not_just_counts(bench):
    app, client, roles = bench
    assert _record(client, roles["admin-a"]).status_code == 200
    original = _package(client, roles["supervisor-a"])
    assert GATE not in original["blockers"]
    assert _status(client, roles["researcher-a"])["latest"]["id"] == original["id"]
    _change(app, "UPDATE offline_model_release_evidence SET evidence_hash = ?",
            (hashlib.sha256(b"fixture-b").hexdigest(),))
    changed = _status(client, roles["researcher-a"])
    assert changed["latest"] is None
    assert "重新生成" in changed["boundary_notice"]
    assert _package(client, roles["supervisor-a"])["artifact_hash"] != original["artifact_hash"]


@pytest.mark.parametrize("assignment", [
    "checks_json = 'invalid'", "production_release_approved = 1", "artifact_hash = 'invalid'",
])
def test_corrupt_package_is_not_published_or_replaced_with_an_older_one(bench, assignment):
    app, client, roles = bench
    _package(client, roles["supervisor-a"])
    current = _package(client, roles["supervisor-a"])
    _change(app, f"UPDATE offline_model_release_gate_runs SET {assignment} WHERE id = ?", (current["id"],))
    status = _status(client, roles["researcher-a"])
    assert status["latest"] is None
    assert status["runtime_activation_allowed"] is False
    assert status["production_release_approved"] is False


def test_legacy_valid_package_digest_is_still_readable(bench):
    app, client, roles = bench
    package = _package(client, roles["supervisor-a"])
    keys = ("policy_version", "status", "checks", "blockers", "runtime_activation_allowed",
            "production_release_approved")
    old_payload = {name: package[name] for name in keys}
    # v1 hashed insertion order in Python, before Flask sorted the response's JSON keys.
    fields = ("gate_id", "passed", "source", "evidence_count")
    old_payload["checks"] = [{key: item[key] for key in fields} for item in package["checks"]]
    digest = hashlib.sha256(json.dumps(old_payload, ensure_ascii=False).encode("utf-8")).hexdigest()
    _change(app, "UPDATE offline_model_release_gate_runs SET artifact_hash = ?", (digest,))
    assert _status(client, roles["researcher-a"])["latest"]["artifact_hash"] == digest
    assert _record(client, roles["admin-a"]).status_code == 200
    assert _status(client, roles["researcher-a"])["latest"] is None


def test_gate_policy_missing_required_checks_cannot_generate_a_trivial_pass(bench):
    app, client, roles = bench
    path = app.config["CONTENT_DIR"] / "affect_release_gate_policy.json"
    policy = json.loads(path.read_text(encoding="utf-8"))
    for key in ("gate_order", "prohibited_outputs"):
        incomplete = {**policy, key: policy[key][:-1]}
        path.write_text(json.dumps(incomplete), encoding="utf-8")
        result = client.post(API + "/packages", headers=roles["supervisor-a"])
        assert result.status_code == 503
        assert result.get_json()["error"]["code"] == "benchmark_content_invalid"
    path.write_text(json.dumps(policy), encoding="utf-8")
    assert _status(client, roles["researcher-a"])["latest"] is None


def test_changed_role_at_record_time_does_not_write_evidence(bench):
    app, client, roles = bench
    _change(app, "UPDATE users SET role = 'researcher' WHERE id = 'admin-a'")
    with app.app_context():
        from services.affect_release_gate_service import record_external_evidence
        from services.affect_shadow_service import AffectShadowError

        with pytest.raises(AffectShadowError) as error:
            record_external_evidence({"id": "admin-a", "role": "admin"}, ENTRY)
        assert error.value.status == 403
    assert _status(client, roles["researcher-a"])["evidence"] == {}
