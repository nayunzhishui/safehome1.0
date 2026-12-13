"""W6-01 deployment-channel registration and production slimming contracts."""

import ast
import importlib
from pathlib import Path
import sys

import pytest


ROOT = Path(__file__).resolve().parents[2]
BACKEND = ROOT / "backend"
CORE_BLUEPRINT_NAMES = {
    "auth", "goals", "journey", "home", "perfectionism", "diaries",
    "emotion_thermometer", "safety", "feedback", "family", "minor_safeguards",
    "general_growth", "messages", "notifications", "profile", "progress_summary",
    "parent_assessments", "assessments", "cards", "checkins", "consent", "courses",
    "privacy", "product_events", "programs", "reports", "training_plan", "insights",
    "thermometer_anchors", "deep_report", "commerce", "content_map",
}
INTERNAL_PATHS = (
    "/api/admin/overview", "/api/research/dashboard", "/api/supervision",
    "/api/ai-qa/config", "/api/ai-qa/sessions", "/api/relationship-pilot/enrollments",
    "/api/therapeutic-assessment/cases", "/api/supportive-review/guide",
    "/api/research/benchmarks/status", "/api/reliability/public-status",
    "/api/ux-governance/public-status", "/api/operations-governance/public-status",
    "/api/security/public-status", "/api/content-review/versions",
    "/api/risk-review", "/api/showcase-access/status", "/api/text-analysis/config",
    "/api/feedback-ledger",
)


@pytest.fixture
def make_app(tmp_path, monkeypatch):
    monkeypatch.syspath_prepend(str(BACKEND))
    for name in list(sys.modules):
        if name in {"app", "config", "database", "models"} or name.startswith(("routes.", "services.")):
            sys.modules.pop(name, None)
    for key, value in {
        "APP_ENV": "development", "DB_PROVIDER": "sqlite",
        "DATABASE_PATH": str(tmp_path / "w601.sqlite3"),
        "DATABASE_DATA_WATERMARK": "local_fake_only",
        "CONTENT_DIR": str(ROOT / "content"), "DEPLOYMENT_CHANNEL": "public_2c",
        "HUMAN_REVIEW_QUEUE_ENABLED": "0", "DUTY_SUPERVISOR_ROSTER_CONFIGURED": "0",
        "SIGNED_EMERGENCY_PROTOCOL_ID": "", "CONTENT_GOVERNANCE_PUBLISH_ENABLED": "0",
        "REDIS_ENABLED": "0", "SAFETY_SCHEDULER_ENABLED": "0",
    }.items():
        monkeypatch.setenv(key, value)
    module = importlib.import_module("app")

    def factory(channel="public_2c", **overrides):
        return module.create_app(config_overrides={
            "TESTING": True, "DEPLOYMENT_CHANNEL": channel, **overrides,
        })

    return factory


def test_public_2c_registers_only_core_and_internal_paths_are_404(make_app):
    app = make_app(COMMERCE_ENABLED=True)
    participant_safe = {
        "supervision",
        "supportive_review",
        "feedback_ledger",
        "therapeutic_assessment",
        "relationship_pilot",
    }
    assert set(app.blueprints) == CORE_BLUEPRINT_NAMES | participant_safe
    assert len(app.blueprints) == 37
    supervision_rules = {
        (rule.rule, method)
        for rule in app.url_map.iter_rules()
        if str(rule.rule).startswith("/api/supervision")
        for method in rule.methods - {"HEAD", "OPTIONS"}
    }
    assert supervision_rules == {
        ("/api/supervision", "POST"),
        ("/api/supervision/mine", "GET"),
        ("/api/supervision/<request_id>/withdraw", "POST"),
    }
    feedback_ledger_rules = {
        (rule.rule, method)
        for rule in app.url_map.iter_rules()
        if str(rule.rule).startswith("/api/feedback-ledger")
        for method in rule.methods - {"HEAD", "OPTIONS"}
    }
    assert feedback_ledger_rules == {("/api/feedback-ledger", "POST")}
    ta_rules = {
        rule.rule
        for rule in app.url_map.iter_rules()
        if str(rule.rule).startswith("/api/therapeutic-assessment")
    }
    for forbidden_fragment in (
        "/work-queue", "/duty-shifts", "/publication-candidates", "/researcher-workbench",
        "/lifecycle/metrics", "/production-gate", "/research-export", "/research-protocol",
        "/pilot-evidence", "/ai-assist", "/quality/reviews",
    ):
        assert not any(forbidden_fragment in r for r in ta_rules), forbidden_fragment
    assert not any(
        "routes." + name in sys.modules
        for name in importlib.import_module("app").INTERNAL_ADMIN_BLUEPRINT_MODULES
        if name not in participant_safe
    )
    client = app.test_client()
    assert client.get("/healthz").status_code == 200
    ready = client.get("/readyz")
    assert ready.status_code == 200, ready.get_json()
    for path in INTERNAL_PATHS:
        if path in {"/api/supervision", "/api/feedback-ledger"}:
            assert client.get(path).status_code == 405, path
            assert client.post(path, json={}).status_code == 401, path
            continue
        if path == "/api/supportive-review/guide":
            assert client.get(path).status_code == 401, path
            continue
        if path in {"/api/therapeutic-assessment/cases", "/api/relationship-pilot/enrollments"}:
            assert client.get(path).status_code == 401, path
            assert client.post(path, json={}).status_code == 401, path
            continue
        assert client.get(path).status_code == 404, path
        assert client.post(path, json={}).status_code == 404, path
    for staff_internal_path in (
        "/api/supervision/demo",
        "/api/supervision/demo/reviewer",
        "/api/supervision/demo/acknowledge",
        "/api/supervision/demo/reply",
        "/api/supervision/demo/resolve",
        "/api/feedback-ledger/summary",
        "/api/feedback-ledger/demo",
        "/api/feedback-ledger/demo/review",
        "/api/therapeutic-assessment/work-queue",
        "/api/therapeutic-assessment/production-gate",
        "/api/therapeutic-assessment/duty-shifts",
        "/api/relationship-pilot/researcher/dashboard",
        "/api/relationship-pilot/enrollments/demo/report",
        "/api/relationship-pilot/enrollments/demo/notes",
        "/api/relationship-pilot/enrollments/demo/narrative",
        "/api/relationship-pilot/reports/demo/confirm",
        "/api/relationship-pilot/reports/demo/send",
        "/api/relationship-pilot/narratives/demo/confirm",
    ):
        assert client.get(staff_internal_path).status_code == 404, staff_internal_path
        assert client.post(staff_internal_path, json={}).status_code == 404, staff_internal_path
    assert client.get("/api/commerce/admin/orders").status_code in {401, 403}
    assert client.get("/api/privacy/admin/requests").status_code in {401, 403}


def test_internal_admin_keeps_all_retained_blueprints_and_auth(make_app):
    app = make_app("internal_admin")
    module = importlib.import_module("app")
    assert set(app.blueprints) == CORE_BLUEPRINT_NAMES | set(module.INTERNAL_ADMIN_BLUEPRINT_MODULES)
    client = app.test_client()
    ready = client.get("/readyz")
    assert ready.status_code == 200, ready.get_json()
    for path in ("/api/admin/worksheets", "/api/research/participants", "/api/relationship-pilot/enrollments"):
        assert client.get(path).status_code in {401, 403}, path
    assert client.post("/api/supervision", json={"message": "测试督导请求"}).status_code in {401, 403}
    assert client.get("/api/ai-qa/config").status_code == 404


@pytest.mark.parametrize("queue,roster,protocol,registered", [
    (False, True, "signed-protocol", False),
    (True, False, "signed-protocol", False),
    (True, True, "", False),
    (True, True, "signed-protocol", True),
])
def test_contracted_batch_registers_supervision_only_with_all_preconditions(make_app, queue, roster, protocol, registered):
    app = make_app("contracted_2b_batch", HUMAN_REVIEW_QUEUE_ENABLED=queue,
                   DUTY_SUPERVISOR_ROSTER_CONFIGURED=roster, SIGNED_EMERGENCY_PROTOCOL_ID=protocol)
    assert set(app.blueprints) == CORE_BLUEPRINT_NAMES | ({"supervision"} if registered else set())
    assert app.test_client().post("/api/supervision", json={"message": "测试督导请求"}).status_code == (401 if registered else 404)


def test_core_readiness_does_not_depend_on_internal_content_or_tables(make_app, tmp_path):
    app = make_app()
    module = importlib.import_module("app")
    database = importlib.import_module("database")
    content_dir = tmp_path / "core-content"
    content_dir.mkdir()
    for filename in module.CORE_2C_CONTENT_FILES:
        (content_dir / filename).write_bytes((ROOT / "content" / filename).read_bytes())
    app.config["CONTENT_DIR"] = content_dir
    with app.app_context(), database.get_connection() as conn:
        conn.execute("DROP TABLE offline_benchmark_runs")
        conn.commit()
    client = app.test_client()
    assert client.get("/readyz").status_code == 200
    app.config["DEPLOYMENT_CHANNEL"] = "internal_admin"
    ready = client.get("/readyz")
    assert ready.status_code == 503
    assert "offline_benchmark_runs" in ready.get_json()["database"]["missing_tables"]
    assert "offline_benchmark_registry.json" in ready.get_json()["content"]["missing_files"]
    app.config["DEPLOYMENT_CHANNEL"] = "public_2c"
    (content_dir / "commerce_skus.json").unlink()
    assert client.get("/readyz").status_code == 503


def test_schema_layers_and_user_indexes_are_not_duplicated(make_app):
    app = make_app()
    database = importlib.import_module("database")
    models = importlib.import_module("models")
    assert not set(models.CORE_2C_SCHEMA_STATEMENTS) & set(models.INTERNAL_SCHEMA_STATEMENTS)
    assert set(models.SCHEMA_SQL) == set(models.CORE_2C_SCHEMA_STATEMENTS + models.INTERNAL_SCHEMA_STATEMENTS)
    with app.app_context(), database.get_connection() as conn:
        for column in ("username", "wechat_openid", "phone_hash"):
            conn.execute(f"CREATE INDEX idx_users_{column} ON users({column})")
        conn.commit()
    with app.app_context():
        database.init_db()
    with app.app_context(), database.get_connection() as conn:
        indexes = conn.execute("PRAGMA index_list(users)").fetchall()
        for column in ("username", "wechat_openid", "phone_hash"):
            matching = []
            for index in indexes:
                columns = [row["name"] for row in conn.execute('PRAGMA index_info("' + index["name"] + '")')]
                if columns == [column]:
                    matching.append(index)
            assert len(matching) == 1, (column, matching)
            assert matching[0]["unique"] == 1
    tree = ast.parse((BACKEND / "database.py").read_text(encoding="utf-8"))
    assignment = next(node for node in tree.body if isinstance(node, ast.Assign)
                      and any(isinstance(target, ast.Name) and target.id == "MYSQL_VARCHAR_COLUMNS" for target in node.targets))
    elements = assignment.value.keys if isinstance(assignment.value, ast.Dict) else assignment.value.elts
    names = [ast.literal_eval(element) for element in elements]
    assert len(names) == len(set(names))


@pytest.mark.parametrize("has_legacy_data", [False, True])
def test_privacy_summary_and_erasure_handle_retired_tables(make_app, has_legacy_data):
    app = make_app()
    database = importlib.import_module("database")
    service = importlib.import_module("services.privacy_request_service")
    with app.app_context(), database.get_connection() as conn:
        database.ensure_user(conn, "w601-owner")
        database.ensure_user(conn, "w601-other")
        if has_legacy_data:
            conn.execute("CREATE TABLE IF NOT EXISTS ai_qa_sessions (id TEXT PRIMARY KEY, user_id TEXT)")
            enroll_cols = {col["name"] for col in database.list_database_columns(conn, "relationship_pilot_enrollments")}
            if not enroll_cols:
                conn.execute("CREATE TABLE relationship_pilot_enrollments (id TEXT PRIMARY KEY, user_id TEXT)")
            decision_cols = {col["name"] for col in database.list_database_columns(conn, "ai_capability_decisions")}
            if not decision_cols:
                conn.execute("CREATE TABLE ai_capability_decisions (id TEXT PRIMARY KEY, actor_id TEXT)")
            for owner_id in ("w601-owner", "w601-other"):
                conn.execute("INSERT INTO ai_qa_sessions (id, user_id) VALUES (?, ?)", (owner_id, owner_id))
                if "assessment_result_id" in enroll_cols:
                    conn.execute(
                        "INSERT INTO relationship_pilot_enrollments "
                        "(id, user_id, assessment_result_id, worksheet_id, consent_scope, created_at, updated_at) "
                        "VALUES (?, ?, ?, ?, ?, ?, ?)",
                        (owner_id, owner_id, f"ar-{owner_id}", "ws-retired", "pilot", "2026-12-01T00:00:00Z", "2026-12-01T00:00:00Z"),
                    )
                else:
                    conn.execute("INSERT INTO relationship_pilot_enrollments (id, user_id) VALUES (?, ?)", (owner_id, owner_id))
                if "operation" in decision_cols:
                    conn.execute(
                        "INSERT INTO ai_capability_decisions "
                        "(id, actor_id, actor_role, operation, environment, audience, enabled, provider, "
                        "real_provider_allowed, reason_code, policy_version, data_mode, created_at) "
                        "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                        (owner_id, owner_id, "parent", "retired_qa", "development", "parent", 0, "fake", 0, "retired", "w6-01", "synthetic", "2026-12-01T00:00:00Z"),
                    )
                else:
                    conn.execute("INSERT INTO ai_capability_decisions (id, actor_id) VALUES (?, ?)", (owner_id, owner_id))
        else:
            for retired_table in ("ai_qa_sessions", "ai_capability_decisions", "relationship_pilot_enrollments"):
                conn.execute(f"DROP TABLE IF EXISTS {retired_table}")
        user = dict(conn.execute("SELECT * FROM users WHERE id = ?", ("w601-owner",)).fetchone())
        conn.commit()
        token = importlib.import_module("routes.auth_utils").generate_auth_token(user)
    client = app.test_client()
    headers = {"Authorization": "Bearer " + token}
    summary = client.get("/api/privacy/export-my-data", headers=headers)
    assert summary.status_code == 200, summary.get_json()
    counts = summary.get_json()["data"]["counts"]
    assert counts["ai_qa_sessions"] == int(has_legacy_data)
    assert counts["ai_capability_decisions"] == int(has_legacy_data)
    assert client.get("/api/privacy/export-my-data?user_id=w601-other", headers=headers).status_code in {403, 404}
    with app.app_context(), database.get_connection() as conn:
        for table in service.RETIRED_PRIVACY_TABLES:
            changed = service._delete_table_rows(conn, table, "w601-owner", "deleted-owner")
            expected = int(has_legacy_data and table in {"ai_qa_sessions", "ai_capability_decisions", "relationship_pilot_enrollments"})
            assert changed == expected, (table, changed, expected)
            assert service._table_count(conn, table, "w601-owner") == 0
        if has_legacy_data:
            assert service._table_count(conn, "ai_qa_sessions", "w601-other") == 1
            assert service._table_count(conn, "ai_capability_decisions", "w601-other") == 1
            assert service._table_count(conn, "relationship_pilot_enrollments", "w601-other") == 1
        conn.commit()


def test_retained_backend_has_no_imports_of_removed_local_modules():
    missing = []
    for source in BACKEND.rglob("*.py"):
        if "tests" in source.relative_to(BACKEND).parts:
            continue
        for node in ast.walk(ast.parse(source.read_text(encoding="utf-8-sig"))):
            modules = []
            if isinstance(node, ast.ImportFrom):
                if node.module and node.module.startswith(("services.", "routes.")):
                    modules = [node.module]
                elif node.module in {"services", "routes"}:
                    modules = [f"{node.module}.{alias.name}" for alias in node.names]
            elif isinstance(node, ast.Import):
                modules = [alias.name for alias in node.names if alias.name.startswith(("services.", "routes."))]
            for module in modules:
                target = BACKEND.joinpath(*module.split("."))
                if not target.with_suffix(".py").is_file() and not target.is_dir():
                    missing.append((str(source.relative_to(ROOT)), module))
    assert not missing


def test_production_dependencies_and_archived_assets_are_slim():
    dependencies = (BACKEND / "requirements-prod.txt").read_text(encoding="utf-8").lower()
    assert not any(name in dependencies for name in ("pytest", "scikit-learn", "numpy", "scipy"))
    assert "cryptography==" in dependencies
    for directory in ("design", "analysis", "rag", "agents"):
        assert not (ROOT / directory).exists(), directory
    for directory, patterns in (
        (BACKEND / "routes", ("ai_qa.py",)),
        (BACKEND / "services", ("ai_qa_*.py",)),
        (ROOT / "content", ("ai_qa_*.json",)),
        (BACKEND / "tests", ("test_ai_qa_*.py", "test_ai_sandbox_hardening.py", "test_task28_ai_qa_contract.py", "test_task36_ai_qa_full_closure.py")),
    ):
        for pattern in patterns:
            assert not list(directory.glob(pattern)), pattern
    import json

    skus = json.loads((ROOT / "content/commerce_skus.json").read_text(encoding="utf-8"))
    assert all(sku["price_fen"] is None and sku["on_sale"] is False for sku in skus["skus"])
    unified_risk = json.loads((ROOT / "content" / "unified_risk_triage.json").read_text(encoding="utf-8"))
    assert unified_risk["enabled_for_production"] is False
    assert unified_risk["review_status"] == "pending_clinical_review"
    triage_routing = json.loads((ROOT / "content" / "scene_cluster_triage_routing.json").read_text(encoding="utf-8"))
    assert triage_routing["enabled_for_production"] is True
    assert triage_routing["review_status"] == "production_approved"
