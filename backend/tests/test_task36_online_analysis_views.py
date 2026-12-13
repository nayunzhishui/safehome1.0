import hashlib
import importlib
import json
import sys
from pathlib import Path


ROOT = Path(__file__).resolve().parents[2]
BACKEND = ROOT / "backend"


def _fresh_app(tmp_path, monkeypatch):
    sys.path.insert(0, str(BACKEND))
    for name in list(sys.modules):
        if name in {"app", "config", "database", "models"} or name.startswith("routes.") or name.startswith("services."):
            sys.modules.pop(name, None)
    monkeypatch.setenv("APP_ENV", "testing")
    monkeypatch.setenv("DATABASE_PATH", str(tmp_path / "task36-f14.sqlite3"))
    monkeypatch.setenv("CONTENT_DIR", str(ROOT / "content"))
    monkeypatch.setenv("RESEARCH_ANALYSIS_JOB_EXECUTION_ENABLED", "1")
    monkeypatch.setenv("AI_QA_ENABLED", "0")
    monkeypatch.setenv("AI_QA_PROVIDER", "fake")
    return importlib.import_module("app").create_app({"DEPLOYMENT_CHANNEL": "internal_admin"})


def _seed(app):
    with app.app_context():
        from database import get_connection, now_iso
        from routes.auth_utils import generate_auth_token

        now = now_iso()
        actors = {
            "parent-f14": "parent", "researcher-f14": "researcher", "admin-f14": "admin",
            "supervisor-f14": "supervisor", "researcher-other-f14": "researcher",
        }
        with get_connection() as conn:
            for actor_id, role in actors.items():
                conn.execute(
                    "INSERT INTO users (id, nickname, role, status, created_at, updated_at) VALUES (?, ?, ?, 'active', ?, ?)",
                    (actor_id, actor_id, role, now, now),
                )
            conn.execute(
                """INSERT INTO relationship_pilot_enrollments
                   (id, user_id, assessment_result_id, worksheet_id, dimensions_json, radar_features_json,
                    profile_json, consent_scope, status, review_status, assigned_researcher_id, created_at, updated_at)
                   VALUES ('enrollment-f14', 'parent-f14', 'result-f14', 'regulatory_focus_relationship_18',
                           '[]', '[]', '{}', 'relationship_pilot_stage2_v1', 'enrolled', 'pending_review',
                           'researcher-f14', ?, ?)""",
                (now, now),
            )
            conn.execute(
                """INSERT INTO consent_records
                   (id, user_id, subject_id, actor_id, source, event_type,
                    consent_type, consent_version, agreed, agreed_at, created_at)
                   VALUES ('consent-f14', 'parent-f14', 'parent-f14', 'parent-f14', 'participant_self',
                           'self_agreed', 'research_authorization', 'research-v1', 1, ?, ?)""",
                (now, now),
            )
            conn.execute(
                """INSERT INTO research_scope_assignments
                   (id, enrollment_id, actor_id, assignment_role, status, version,
                    idempotency_key, assigned_by, expires_at, created_at, updated_at)
                   VALUES ('assignment-f14', 'enrollment-f14', 'researcher-f14',
                           'researcher', 'active', 1, 'seed-assignment-f14',
                           'admin-f14', '2099-01-01T00:00:00+00:00', ?, ?)""",
                (now, now),
            )
            conn.commit()
        return {
            actor_id: {"Authorization": f"Bearer {generate_auth_token({'id': actor_id, 'role': role})}"}
            for actor_id, role in actors.items()
        }


def _catalog(client, headers):
    response = client.get("/api/research/analysis/catalog", headers=headers["researcher-f14"])
    assert response.status_code == 200
    return response.get_json()["data"]


def _snapshot(client, headers, source_type="synthetic_fixture"):
    fixture_hash = hashlib.sha256((ROOT / "content" / "synthetic_affect_benchmark_240.json").read_bytes()).hexdigest()
    response = client.post(
        "/api/research/analysis/snapshots",
        headers=headers["researcher-f14"],
        json={
            "participant_user_id": "parent-f14",
            "enrollment_id": "enrollment-f14",
            "purpose_code": "affect_research",
            "source_refs": [{
                "source_type": source_type,
                "source_id": "safehome_synthetic_affect_240_v1" if source_type == "synthetic_fixture" else "diary-f14",
                "source_version": "v1",
                "source_hash": fixture_hash,
            }],
        },
    )
    assert response.status_code == 201
    return response.get_json()["data"]["id"]


def _job(client, headers, snapshot_id, pipeline, *, sample_size=240, key="f14-job"):
    response = client.post(
        "/api/research/analysis/jobs",
        headers={**headers["researcher-f14"], "Idempotency-Key": key},
        json={
            "snapshot_id": snapshot_id,
            "analysis_type": pipeline["analysis_type"],
            "analysis_version": pipeline["analysis_version"],
            "resource_hash": pipeline["resource_hash"],
            "parameters": {"minimum_count": 5, "synthetic_sample_size": sample_size},
        },
    )
    assert response.status_code == 201
    return response.get_json()["data"]["id"]


def test_catalog_and_three_synthetic_pipelines_are_versioned_and_non_diagnostic(tmp_path, monkeypatch):
    app = _fresh_app(tmp_path, monkeypatch)
    headers = _seed(app)
    client = app.test_client()
    catalog = _catalog(client, headers)
    assert catalog["real_participant_processing_enabled"] is False
    assert catalog["external_datasets_downloaded"] is False
    assert len(catalog["pipelines"]) == 3
    snapshot_id = _snapshot(client, headers)

    for index, pipeline in enumerate(catalog["pipelines"]):
        job_id = _job(client, headers, snapshot_id, pipeline, key=f"f14-{index}")
        executed = client.post(
            f"/api/research/analysis/jobs/{job_id}/execute-synthetic",
            headers=headers["admin-f14"],
        )
        assert executed.status_code == 200
        detail = client.get(
            f"/api/research/analysis/jobs/{job_id}",
            headers=headers["researcher-f14"],
        ).get_json()["data"]
        metrics = detail["artifact"]["metrics"]
        assert detail["status"] == "succeeded"
        assert metrics["sample_size"] == 240
        assert metrics["result"]["data_mode"] == "project_owned_synthetic_only"
        assert "诊断" in detail["artifact"]["boundary_notice"]
        assert detail["raw_text_included"] is False
        assert "我特别害怕" not in str(detail)


def test_small_sample_is_suppressed_and_job_list_contains_quality(tmp_path, monkeypatch):
    app = _fresh_app(tmp_path, monkeypatch)
    headers = _seed(app)
    client = app.test_client()
    pipeline = _catalog(client, headers)["pipelines"][1]
    snapshot_id = _snapshot(client, headers)
    job_id = _job(client, headers, snapshot_id, pipeline, sample_size=3, key="f14-small")
    executed = client.post(
        f"/api/research/analysis/jobs/{job_id}/execute-synthetic",
        headers=headers["admin-f14"],
    )
    assert executed.status_code == 200
    listing = client.get("/api/research/analysis/jobs", headers=headers["researcher-f14"]).get_json()["data"]
    item = next(item for item in listing["items"] if item["id"] == job_id)
    assert item["artifact"]["metrics"]["quality_status"] == "insufficient"
    assert item["artifact"]["metrics"]["result"]["suppressed"] is True
    assert item["artifact"]["metrics"]["result"]["nodes"] == []
    assert "small_sample_suppressed" in item["artifact"]["metrics"]["warnings"]


def test_real_source_and_version_drift_are_blocked_before_execution(tmp_path, monkeypatch):
    app = _fresh_app(tmp_path, monkeypatch)
    headers = _seed(app)
    client = app.test_client()
    pipeline = _catalog(client, headers)["pipelines"][0]
    real_snapshot = _snapshot(client, headers, "emotion_diary")
    blocked_job = _job(client, headers, real_snapshot, pipeline, key="f14-real")
    blocked = client.post(
        f"/api/research/analysis/jobs/{blocked_job}/execute-synthetic",
        headers=headers["admin-f14"],
    )
    assert blocked.status_code == 409
    assert blocked.get_json()["error"]["code"] == "real_participant_analysis_blocked"

    synthetic_snapshot = _snapshot(client, headers)
    drift = dict(pipeline)
    drift["analysis_version"] = "stale-version"
    drift_job = _job(client, headers, synthetic_snapshot, drift, key="f14-drift")
    rejected = client.post(
        f"/api/research/analysis/jobs/{drift_job}/execute-synthetic",
        headers=headers["admin-f14"],
    )
    assert rejected.status_code == 409
    assert rejected.get_json()["error"]["code"] == "analysis_version_mismatch"


def _quick(client, headers, analysis_type="affect_aggregate", actor="researcher-f14", **parameters):
    return client.post(
        "/api/research/analysis/quick-synthetic",
        headers=headers[actor],
        json={"analysis_type": analysis_type, **parameters},
    )


def test_quick_synthetic_runs_all_pipelines_without_participant_authorization(tmp_path, monkeypatch):
    app = _fresh_app(tmp_path, monkeypatch)
    headers = _seed(app)
    client = app.test_client()
    with app.app_context():
        from database import get_connection
        from services import research_analysis_service

        with get_connection() as conn:
            conn.execute("DELETE FROM consent_records")
            conn.execute("DELETE FROM research_scope_assignments")
            conn.commit()
        monkeypatch.setattr(research_analysis_service, "_latest_research_consent", lambda *_: (_ for _ in ()).throw(AssertionError("synthetic consent lookup")))
    fixture_hash = hashlib.sha256((ROOT / "content" / "synthetic_affect_benchmark_240.json").read_bytes()).hexdigest()
    for actor in ("researcher-f14", "supervisor-f14", "admin-f14"):
        for analysis_type, purpose in (
            ("affect_aggregate", "affect_research"),
            ("semantic_network", "semantic_network_research"),
            ("family_topology", "family_topology_research"),
        ):
            response = _quick(client, headers, analysis_type, actor)
            assert response.status_code == 201, response.get_json()
            job = response.get_json()["data"]["job"]
            artifact = job["artifact"]
            assert job["status"] == "succeeded"
            assert job["created_by"] == actor
            assert job["parameters"] == {"synthetic_sample_size": 240, "minimum_count": 5, "random_seed": 0}
            assert artifact["metrics"]["sample_size"] == 240
            assert artifact["quality_status"] == "sufficient"
            assert artifact["id"] == job["result_artifact_id"]
            assert artifact["status"] == "active"
            assert "我特别害怕" not in str(job)
            with app.app_context(), get_connection() as conn:
                snapshot = dict(conn.execute("SELECT * FROM research_analysis_snapshots WHERE id = ?", (job["snapshot_id"],)).fetchone())
                assert snapshot["consent_type"] == "synthetic_fixture"
                assert snapshot["participant_user_id"] == "synthetic_benchmark_cohort"
                assert snapshot["enrollment_id"] == "synthetic_benchmark_240"
                assert snapshot["purpose_code"] == purpose
                assert snapshot["snapshot_hash"] == fixture_hash
                link = conn.execute("SELECT * FROM research_analysis_snapshot_links WHERE snapshot_id = ?", (snapshot["id"],)).fetchone()
                assert link["source_type"] == "synthetic_fixture"
                assert link["source_id"] == "safehome_synthetic_affect_240_v1"
                assert link["source_hash"] == fixture_hash
                manifest = conn.execute("SELECT * FROM research_execution_manifests WHERE job_id = ?", (job["id"],)).fetchone()
                assert manifest["status"] == "consumed"
                assert manifest["source_hash"] == fixture_hash
                assert manifest["id"] == artifact["execution_manifest_id"]
                actions = {row["action"] for row in conn.execute("SELECT action FROM audit_logs WHERE target_id = ?", (job["id"],)).fetchall()}
                assert {"research_analysis_job_enqueued", "research_analysis_job_completed", "research_analysis_synthetic_executed"} <= actions
    for actor in ("researcher-other-f14", "supervisor-f14", "admin-f14"):
        listing = client.get("/api/research/analysis/jobs", headers=headers[actor]).get_json()["data"]
        assert listing["count"] == 9
        assert client.get(f"/api/research/analysis/jobs/{job['id']}", headers=headers[actor]).status_code == 200
        assert client.get(f"/api/research/analysis/artifacts/{artifact['id']}", headers=headers[actor]).status_code == 200
    with app.app_context(), get_connection() as conn:
        assert conn.execute("SELECT COUNT(*) AS count FROM users").fetchone()["count"] == 5
        assert conn.execute("SELECT COUNT(*) AS count FROM relationship_pilot_enrollments").fetchone()["count"] == 1


def test_quick_synthetic_validates_payload_and_execution_capability_before_writes(tmp_path, monkeypatch):
    app = _fresh_app(tmp_path, monkeypatch)
    headers = _seed(app)
    client = app.test_client()
    invalid_payloads = [None, [], "synthetic", {}, {"analysis_type": []}, {"analysis_type": "unknown"}]
    for field, values in {
        "synthetic_sample_size": (0, 241, -1, True, 4.5, "4", None),
        "minimum_count": (4, 51, False, 5.5, "5", None),
        "random_seed": (-(2**31) - 1, 2**31, True, 0.5, "0", None),
        "participant_user_id": ("parent-f14",),
        "source_refs": ([],),
        "raw_text": ("真实参与者原文",),
        "contains_real_data": (False,),
    }.items():
        invalid_payloads.extend({"analysis_type": "affect_aggregate", field: value} for value in values)
    for payload in invalid_payloads:
        response = client.post("/api/research/analysis/quick-synthetic", headers=headers["researcher-f14"], json=payload)
        assert response.status_code == 400, payload
    assert _quick(client, headers, actor="parent-f14").status_code == 403
    assert client.post("/api/research/analysis/quick-synthetic", json={"analysis_type": "affect_aggregate"}).status_code == 401
    app.config["RESEARCH_ANALYSIS_JOB_EXECUTION_ENABLED"] = False
    assert _quick(client, headers).status_code == 503
    with app.app_context():
        from database import get_connection
        with get_connection() as conn:
            for table in ("research_analysis_snapshots", "research_analysis_jobs", "research_analysis_artifacts"):
                assert conn.execute(f"SELECT COUNT(*) AS count FROM {table}").fetchone()["count"] == 0


def test_quick_synthetic_small_samples_and_parameter_boundaries(tmp_path, monkeypatch):
    app = _fresh_app(tmp_path, monkeypatch)
    headers = _seed(app)
    client = app.test_client()
    for pipeline in _catalog(client, headers)["pipelines"]:
        response = _quick(client, headers, pipeline["analysis_type"], synthetic_sample_size=4)
        assert response.status_code == 201
        artifact = response.get_json()["data"]["job"]["artifact"]
        metrics = artifact["metrics"]
        assert metrics["sample_size"] == 4
        assert metrics["quality_status"] == "insufficient"
        assert metrics["result"]["suppressed"] is True
        assert "small_sample_suppressed" in metrics["warnings"]
        for field in ("categories", "nodes", "edges"):
            assert metrics["result"].get(field, []) == []
        exported = client.get(f"/api/research/analysis/artifacts/{artifact['id']}", headers=headers["researcher-other-f14"])
        assert exported.status_code == 200
        assert exported.get_json()["data"]["metrics"] == metrics
    for sample_size, minimum_count, seed in ((1, 5, -(2**31)), (30, 50, 2**31 - 1), (120, 5, 42)):
        response = _quick(client, headers, synthetic_sample_size=sample_size, minimum_count=minimum_count, random_seed=seed)
        assert response.status_code == 201
        job = response.get_json()["data"]["job"]
        assert job["parameters"]["random_seed"] == seed
        assert job["artifact"]["metrics"]["sample_size"] == sample_size
        assert job["artifact"]["metrics"]["result"]["suppressed"] is (sample_size < minimum_count)


def test_synthetic_job_full_lifecycle_and_non_admin_worker_routes_stay_locked(tmp_path, monkeypatch):
    app = _fresh_app(tmp_path, monkeypatch)
    headers = _seed(app)
    client = app.test_client()
    initial = _quick(client, headers).get_json()["data"]["job"]
    pipeline = _catalog(client, headers)["pipelines"][0]
    snapshot_id = initial["snapshot_id"]
    job_id = _job(client, headers, snapshot_id, pipeline, key="quick-lifecycle")
    endpoint = f"/api/research/analysis/jobs/{job_id}"
    for operation in ("claim", "complete", "fail", "execute-synthetic", "suspend", "recover"):
        assert client.post(endpoint + "/" + operation, headers=headers["researcher-f14"], json={}).status_code == 403
    assert client.post(endpoint + "/cancel", headers=headers["researcher-other-f14"]).status_code == 403
    assert client.post(endpoint + "/suspend", headers=headers["admin-f14"]).get_json()["data"]["status"] == "suspended"
    recovered = client.post(endpoint + "/recover", headers=headers["admin-f14"], json={"reason_code": "operator_retry"})
    assert recovered.get_json()["data"]["status"] == "queued"
    assert client.post(endpoint + "/claim", headers=headers["admin-f14"], json={}).get_json()["data"]["status"] == "running"
    assert client.post(endpoint + "/suspend", headers=headers["admin-f14"]).get_json()["data"]["status"] == "suspended"
    assert client.post(endpoint + "/recover", headers=headers["admin-f14"], json={"reason_code": "operator_retry"}).status_code == 200
    from services import research_online_analysis_service
    original_finalize = research_online_analysis_service.finalize_execution_manifest
    def fail_finalize(*_args):
        raise research_online_analysis_service.ResearchManifestError("partial_output_rejected", "执行失败。", 409)
    monkeypatch.setattr(research_online_analysis_service, "finalize_execution_manifest", fail_finalize)
    assert client.post(endpoint + "/execute-synthetic", headers=headers["admin-f14"]).status_code == 409
    failed = client.get(endpoint, headers=headers["researcher-f14"]).get_json()["data"]
    assert failed["status"] == "failed" and failed["artifact"] is None
    assert failed["attempt_count"] == 1
    assert client.post(endpoint + "/suspend", headers=headers["admin-f14"]).status_code == 200
    assert client.post(endpoint + "/recover", headers=headers["admin-f14"], json={"reason_code": "operator_retry"}).status_code == 200
    monkeypatch.setattr(research_online_analysis_service, "finalize_execution_manifest", original_finalize)
    assert client.post(endpoint + "/execute-synthetic", headers=headers["admin-f14"]).get_json()["data"]["status"] == "succeeded"
    assert client.post(endpoint + "/cancel", headers=headers["researcher-f14"]).status_code == 409
    for index, cancel_actor in enumerate(("researcher-f14", "admin-f14")):
        canceled_id = _job(client, headers, snapshot_id, pipeline, key=f"quick-cancel-{index}")
        canceled_endpoint = f"/api/research/analysis/jobs/{canceled_id}"
        assert client.post(canceled_endpoint + "/suspend", headers=headers["admin-f14"]).status_code == 200
        assert client.post(canceled_endpoint + "/cancel", headers=headers[cancel_actor]).get_json()["data"]["status"] == "canceled"
        assert client.post(canceled_endpoint + "/recover", headers=headers["admin-f14"], json={"reason_code": "operator_retry"}).status_code == 409


def test_synthetic_expiry_and_suspension_block_artifact_in_all_read_paths(tmp_path, monkeypatch):
    app = _fresh_app(tmp_path, monkeypatch)
    headers = _seed(app)
    client = app.test_client()
    for expire in (True, False):
        job = _quick(client, headers).get_json()["data"]["job"]
        with app.app_context():
            from database import get_connection
            with get_connection() as conn:
                if expire:
                    conn.execute("UPDATE research_analysis_snapshots SET expires_at = '2000-01-01T00:00:00+00:00' WHERE id = ?", (job["snapshot_id"],))
                else:
                    conn.execute("UPDATE research_analysis_snapshots SET authorization_status = 'suspended' WHERE id = ?", (job["snapshot_id"],))
                conn.commit()
        listing = client.get("/api/research/analysis/jobs", headers=headers["researcher-other-f14"]).get_json()["data"]["items"]
        assert next(item for item in listing if item["id"] == job["id"])["artifact"] is None
        detail = client.get(f"/api/research/analysis/jobs/{job['id']}", headers=headers["supervisor-f14"])
        assert detail.get_json()["data"]["artifact"] is None
        assert client.get(f"/api/research/analysis/artifacts/{job['result_artifact_id']}", headers=headers["supervisor-f14"]).status_code == 409
        assert client.get(f"/api/research/analysis/artifacts/{job['result_artifact_id']}", headers=headers["parent-f14"]).status_code == 403


def test_real_snapshot_scope_and_consent_are_not_bypassed_by_synthetic_sources(tmp_path, monkeypatch):
    app = _fresh_app(tmp_path, monkeypatch)
    headers = _seed(app)
    client = app.test_client()
    snapshot_id = _snapshot(client, headers)
    pipeline = _catalog(client, headers)["pipelines"][0]
    job_id = _job(client, headers, snapshot_id, pipeline, key="quick-real-scope")
    assert client.post(f"/api/research/analysis/jobs/{job_id}/execute-synthetic", headers=headers["admin-f14"]).status_code == 200
    job = client.get(f"/api/research/analysis/jobs/{job_id}", headers=headers["researcher-f14"]).get_json()["data"]
    artifact_id = job["result_artifact_id"]
    assert client.get(f"/api/research/analysis/jobs/{job_id}", headers=headers["researcher-other-f14"]).status_code == 404
    assert client.get(f"/api/research/analysis/artifacts/{artifact_id}", headers=headers["researcher-other-f14"]).status_code == 404
    assert client.get("/api/research/analysis/jobs", headers=headers["researcher-other-f14"]).get_json()["data"]["items"] == []
    with app.app_context():
        from database import get_connection
        with get_connection() as conn:
            conn.execute("UPDATE consent_records SET agreed = 0")
            conn.commit()
    listing = client.get("/api/research/analysis/jobs", headers=headers["researcher-f14"]).get_json()["data"]["items"]
    assert listing[0]["artifact"] is None
    assert listing[0]["status"] == "suspended"
    assert client.get(f"/api/research/analysis/artifacts/{artifact_id}", headers=headers["admin-f14"]).status_code == 409
    blocked = client.post("/api/research/analysis/jobs", headers={**headers["researcher-f14"], "Idempotency-Key": "quick-real-revoked"}, json={
        "snapshot_id": snapshot_id, "analysis_type": pipeline["analysis_type"],
        "analysis_version": pipeline["analysis_version"], "resource_hash": pipeline["resource_hash"],
    })
    assert blocked.status_code == 409


def test_quick_synthetic_rejects_real_data_fixture_and_checks_schema_constraints(tmp_path, monkeypatch):
    app = _fresh_app(tmp_path, monkeypatch)
    headers = _seed(app)
    client = app.test_client()
    from services import research_online_analysis_service
    fixture = json.loads((ROOT / "content" / "synthetic_affect_benchmark_240.json").read_text(encoding="utf-8"))
    fixture["contains_real_data"] = True
    monkeypatch.setattr(research_online_analysis_service, "_fixture_bytes", lambda: json.dumps(fixture).encode("utf-8"))
    assert _quick(client, headers).status_code == 409
    with app.app_context():
        from database import get_connection, mysqlize_schema_statement
        from models import INTERNAL_SCHEMA_STATEMENTS
        tables = ("research_analysis_snapshots", "research_analysis_jobs", "research_analysis_artifacts", "research_analysis_snapshot_links")
        with get_connection() as conn:
            assert conn.execute("PRAGMA foreign_keys").fetchone()[0] == 1
            for table in tables:
                assert conn.execute(f"PRAGMA foreign_key_list({table})").fetchall() == []
                assert conn.execute(f"SELECT COUNT(*) AS count FROM {table}").fetchone()["count"] == 0
                statement = next(item for item in INTERNAL_SCHEMA_STATEMENTS if f"CREATE TABLE IF NOT EXISTS {table} (" in item)
                assert "FOREIGN KEY" not in mysqlize_schema_statement(statement).upper()
