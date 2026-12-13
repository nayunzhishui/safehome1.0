import importlib.util
from contextlib import nullcontext
import inspect
import json
import os
import re
import sys
from pathlib import Path
from types import SimpleNamespace

import pytest


PROJECT_ROOT = Path(__file__).resolve().parents[2]
BACKEND_ROOT = PROJECT_ROOT / "backend"


def _fresh_app(tmp_path, monkeypatch):
    sys.path.insert(0, str(BACKEND_ROOT))
    for name in list(sys.modules):
        if name in {"app", "config", "database", "models"} or name.startswith("routes.") or name.startswith("services."):
            sys.modules.pop(name, None)
    monkeypatch.setenv("APP_ENV", "development")
    monkeypatch.setenv("DEPLOYMENT_CHANNEL", "internal_admin")
    monkeypatch.setenv("DATABASE_PATH", str(tmp_path / "task26.sqlite3"))
    monkeypatch.setenv("CONTENT_DIR", str(PROJECT_ROOT / "content"))
    return __import__("app").app


def _login(client, code="task26-user"):
    response = client.post("/api/auth/wechat-login", json={"code": code, "nickname": code})
    token = response.get_json()["data"]["token"]
    return {"Authorization": f"Bearer {token}"}


def _load_script(name: str):
    path = PROJECT_ROOT / "backend" / "scripts" / f"{name}.py"
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    assert spec.loader is not None
    spec.loader.exec_module(module)
    return module


def test_contract_inventory_and_generated_artifacts_match_flask(tmp_path, monkeypatch):
    app = _fresh_app(tmp_path, monkeypatch)
    builder = _load_script("build_api_contract")
    contract = builder.build_contract(app)
    stored = json.loads(builder.CONTRACT_PATH.read_text(encoding="utf-8"))

    assert contract == stored
    assert len(contract["endpoints"]) >= 130
    assert len({item["operation_id"] for item in contract["endpoints"]}) == len(contract["endpoints"])
    assert builder.generated_files(contract)[builder.TS_PATH] == builder.TS_PATH.read_text(encoding="utf-8")
    assert builder.generated_files(contract)[builder.PARENT_2C_PATH] == builder.PARENT_2C_PATH.read_text(encoding="utf-8")
    assert builder.DOC_PATH not in builder.generated_files(contract)
    assert builder.generated_files(contract, include_docs=True)[builder.DOC_PATH] == builder.render_markdown(contract)


def test_parent_2c_contract_excludes_internal_endpoints():
    builder = _load_script("build_api_contract")
    contract = json.loads(builder.CONTRACT_PATH.read_text(encoding="utf-8"))
    parent_contract = json.loads(builder.PARENT_2C_PATH.read_text(encoding="utf-8"))
    assert parent_contract["audience"] == "parent-2c"
    assert 0 < len(parent_contract["endpoints"]) < len(contract["endpoints"])
    assert not list((PROJECT_ROOT / "apps" / "miniprogram").rglob("api-contract.generated.js"))
    allowed_parent_supervision = {
        ("POST", "/api/supervision"),
        ("GET", "/api/supervision/mine"),
        ("POST", "/api/supervision/<request_id>/withdraw"),
    }
    internal_paths = re.compile(
        r"/api/(?:admin|research|ai-qa|therapeutic-assessment|offline-benchmarks|"
        r"operations-governance|security(?:-controls)?|reliability|ux-governance|"
        r"relationship-pilot|supervision|content-review|risk-review|showcase-access)(?:/|$)"
        r"|/admin(?:/|-|$)|/api/profile-results/[^/]+/reviews?(?:/|$)"
        r"|/api/auth/(?:owner-claim|accounts)(?:/|$)"
    )
    for endpoint in parent_contract["endpoints"]:
        assert endpoint in contract["endpoints"]
        assert endpoint["access"]["mode"] == "public" or "parent" in endpoint["access"]["roles"]
        if endpoint["path"].startswith("/api/supervision"):
            assert (endpoint["method"], endpoint["path"]) in allowed_parent_supervision, endpoint
        else:
            assert not internal_paths.search(endpoint["path"]), endpoint["path"]
    operations = {(endpoint["method"], endpoint["path"]) for endpoint in parent_contract["endpoints"]}
    assert allowed_parent_supervision <= operations
    for forbidden_supervision in (
        ("GET", "/api/supervision"),
        ("GET", "/api/supervision/<request_id>"),
        ("GET", "/api/supervision/<request_id>/reviewer"),
        ("POST", "/api/supervision/<request_id>/acknowledge"),
        ("POST", "/api/supervision/<request_id>/reply"),
        ("POST", "/api/supervision/<request_id>/resolve"),
    ):
        assert forbidden_supervision not in operations, forbidden_supervision
    assert {
        ("GET", "/healthz"), ("GET", "/readyz"), ("POST", "/api/goals"),
        ("POST", "/api/diaries"), ("POST", "/api/feedback/generate"),
        ("GET", "/api/cards/recommend"), ("POST", "/api/checkins"),
        ("GET", "/api/weekly-report"), ("POST", "/api/privacy/delete-my-data"),
        ("GET", "/api/home/bootstrap"), ("POST", "/api/emotion-thermometer"),
    } <= operations


@pytest.mark.parametrize("audience", ["all", "parent-2c"])
def test_contract_cli_checks_selected_artifacts(tmp_path, monkeypatch, audience):
    builder = _load_script("build_api_contract")
    contract = json.loads(builder.CONTRACT_PATH.read_text(encoding="utf-8"))
    for name in ["CONTRACT_PATH", "TS_PATH", "PARENT_2C_PATH", "DOC_PATH"]:
        monkeypatch.setattr(builder, name, tmp_path / getattr(builder, name).name)
    monkeypatch.setattr(builder, "ROOT", tmp_path)
    monkeypatch.setattr(builder, "_load_runtime_app", lambda deployment_channel="internal_admin": nullcontext(None))
    monkeypatch.setattr(builder, "build_contract", lambda app: contract)
    arguments = ["build_api_contract.py"] + (["--audience", audience] if audience != "all" else [])
    monkeypatch.setattr(sys, "argv", arguments)
    assert builder.main() == 0
    files = builder.generated_files(contract, audience=audience)
    assert set(tmp_path.iterdir()) == set(files)
    assert len(files) == (3 if audience == "all" else 1)
    monkeypatch.setattr(sys, "argv", arguments + ["--check"])
    assert builder.main() == 0
    builder.PARENT_2C_PATH.write_text("{}", encoding="utf-8")
    assert builder.main() == 1


@pytest.mark.parametrize("temp_variable", ["TMP", "TEMP", None])
def test_runtime_contract_database_uses_selected_temp_root_and_cleans_on_error(tmp_path, monkeypatch, temp_variable):
    builder = _load_script("build_api_contract")
    monkeypatch.setattr(builder, "ROOT", tmp_path)
    monkeypatch.setattr(sys, "path", sys.path.copy())
    monkeypatch.setitem(sys.modules, "app", SimpleNamespace(app=object(), create_app=lambda **kwargs: object()))
    for name in ["APP_ENV", "DB_PROVIDER", "DATABASE_PATH", "CONTENT_DIR"]:
        monkeypatch.setenv(name, os.environ.get(name, ""))
    monkeypatch.delenv("TMP", raising=False)
    monkeypatch.delenv("TEMP", raising=False)
    temp_root = tmp_path
    if temp_variable:
        temp_root = tmp_path / "temporary"
        temp_root.mkdir()
        monkeypatch.setenv(temp_variable, str(temp_root))
    with pytest.raises(RuntimeError, match="contract failure"):
        with builder._load_runtime_app():
            database_path = Path(os.environ["DATABASE_PATH"])
            assert database_path.parent.parent == temp_root
            assert os.environ["DB_PROVIDER"] == "sqlite"
            database_path.write_bytes(b"temporary database")
            raise RuntimeError("contract failure")
    assert not database_path.parent.exists()
    assert not list(tmp_path.rglob("safehome.sqlite3"))


def test_miniprogram_endpoint_references_and_error_keys_remain_valid():
    root = PROJECT_ROOT / "apps" / "miniprogram"
    source = (root / "services" / "api.js").read_text(encoding="utf-8")
    endpoint_block = re.search(r"const API_ENDPOINTS = \{(.*?)\n\};", source, re.S).group(1)
    endpoint_keys = set(re.findall(r"^\s+(\w+):", endpoint_block, re.M))
    error_block = re.search(r"const ERROR_MESSAGES_BY_CODE = \{(.*?)\n\};", source, re.S).group(1)
    error_keys = re.findall(r"^\s+(\w+):", error_block, re.M)
    assert len(error_keys) == len(set(error_keys))
    assert error_keys.count("account_inactive") == 1
    for directory in ["pages", "components", "utils", "services"]:
        for path in (root / directory).rglob("*.js"):
            references = set(re.findall(r"API_ENDPOINTS\.(\w+)", path.read_text(encoding="utf-8")))
            assert references <= endpoint_keys, f"{path}: {references - endpoint_keys}"


def test_every_operation_declares_access_scope_error_request_id_and_compatibility_metadata():
    contract = json.loads((PROJECT_ROOT / "shared" / "contracts" / "api-contract.json").read_text(encoding="utf-8"))
    for item in contract["endpoints"]:
        assert item["access"]["roles"]
        assert item["object_scope"]
        assert item["response"]["request_id"] is True
        assert item["error_envelope"]["error"] == {"code": "string", "message": "string"}
        assert item["deprecation"]["status"] in {"active", "deprecated"}
        pagination = item["request"]["pagination"]
        if pagination:
            assert pagination["response"] == ["items", "page", "page_size", "total", "has_more"]
            assert pagination["max_page_size"] == 100


def test_read_only_operations_do_not_declare_json_body_fields():
    contract = json.loads((PROJECT_ROOT / "shared" / "contracts" / "api-contract.json").read_text(encoding="utf-8"))
    for item in contract["endpoints"]:
        if item["method"] in {"GET", "HEAD"}:
            assert item["request"]["body_fields"] == []


def test_compatibility_snapshot_has_no_breaking_change():
    checker = _load_script("check_api_compatibility")
    baseline = json.loads(checker.BASELINE_PATH.read_text(encoding="utf-8"))
    current = json.loads(checker.CURRENT_PATH.read_text(encoding="utf-8"))
    assert checker.compatibility_errors(baseline, current) == []


def test_boundary_scan_has_no_blocker_and_snapshot_is_current():
    audit = _load_script("audit_api_boundaries")
    snapshot = audit.build_snapshot()
    stored = json.loads(audit.SNAPSHOT_PATH.read_text(encoding="utf-8"))
    assert audit.snapshots_semantically_equal(stored, snapshot)
    assert snapshot["counts"]["blocker"] == 0


def test_standard_success_and_error_envelopes_include_request_id(tmp_path, monkeypatch):
    client = _fresh_app(tmp_path, monkeypatch).test_client()
    success = client.get("/api/auth/capabilities", headers={"X-Request-ID": "task26-success-001"})
    missing = client.get("/api/not-a-real-endpoint", headers={"X-Request-ID": "task26-error-001"})

    assert success.status_code == 200
    assert success.get_json()["request_id"] == "task26-success-001"
    assert success.headers["X-Request-ID"] == "task26-success-001"
    assert missing.status_code == 404
    assert missing.get_json() == {
        "ok": False,
        "error": {"code": "not_found", "message": "没有找到对应接口。"},
        "request_id": "task26-error-001",
    }


def test_legacy_limit_parameter_remains_compatible_for_messages(tmp_path, monkeypatch):
    client = _fresh_app(tmp_path, monkeypatch).test_client()
    response = client.get("/api/messages?limit=1", headers=_login(client))
    assert response.status_code == 200
    data = response.get_json()["data"]
    assert data["page"] == 1 and data["page_size"] == 1
    assert response.headers["Deprecation"] == "true"
    assert "31 Oct 2026" in response.headers["Sunset"]
    assert "Link" not in response.headers
    contract = json.loads((PROJECT_ROOT / "shared" / "contracts" / "api-contract.json").read_text(encoding="utf-8"))
    operation = next(item for item in contract["endpoints"] if item["path"] == "/api/messages" and item["method"] == "GET")
    assert operation["request"]["pagination"]["deprecated_aliases"][0]["replacement"] == "page_size"


def test_sensitive_http_adapters_delegate_to_deep_services(tmp_path, monkeypatch):
    _fresh_app(tmp_path, monkeypatch)
    import routes.messages as messages_route
    import routes.privacy as privacy_route
    import routes.research_workspace as research_route

    assert "conn.execute" not in inspect.getsource(messages_route.list_messages)
    assert "conn.execute" not in inspect.getsource(messages_route.send_researcher_message)
    assert "conn.execute" not in inspect.getsource(privacy_route.consent_status)
    assert "conn.execute" not in inspect.getsource(privacy_route.export_my_data)
    assert "conn.execute" not in inspect.getsource(research_route.get_research_queue)


def test_shared_web_and_miniprogram_endpoint_literals_are_registered():
    contract = json.loads((PROJECT_ROOT / "shared" / "contracts" / "api-contract.json").read_text(encoding="utf-8"))

    def normalized(path: str) -> str:
        path = re.sub(r"<(?:(?:int|string|path|uuid):)?[^>]+>", ":*", path)
        return re.sub(r":[A-Za-z_][A-Za-z0-9_]*", ":*", path)

    contract_paths = {normalized(item["path"]) for item in contract["endpoints"]}
    sources = [
        PROJECT_ROOT / "shared" / "constants" / "api.ts",
        PROJECT_ROOT / "apps" / "web" / "src" / "services" / "safehomeApi.ts",
        PROJECT_ROOT / "apps" / "miniprogram" / "services" / "api.js",
    ]
    for source_path in sources:
        literals = set(re.findall(r"[\"'`](/api/[A-Za-z0-9_:/<>.-]+)[\"'`]", source_path.read_text(encoding="utf-8")))
        for literal in literals:
            candidate = normalized(literal)
            assert candidate in contract_paths or any(path.startswith(candidate + "/") for path in contract_paths), f"unregistered endpoint literal {literal} in {source_path}"
