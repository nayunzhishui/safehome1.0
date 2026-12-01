# Author: Antigravity | Date: 2026-12-01 | Tool created by Antigravity
"""W6-03 executable release boundaries and required CI contracts."""

import json
import importlib.util
from pathlib import Path
import subprocess
import sys

import pytest
import yaml


ROOT = Path(__file__).resolve().parents[2]


def run_script(name, *arguments):
    return subprocess.run(
        [sys.executable, "-B", str(ROOT / "backend/scripts" / name), *map(str, arguments)],
        cwd=ROOT, capture_output=True, text=True, encoding="utf-8", timeout=60,
    )


def test_miniprogram_release_gate_and_strict_size_failure():
    passed = run_script("check_miniprogram_release_gate.py")
    assert passed.returncode == 0, passed.stdout + passed.stderr
    report = json.loads(passed.stdout)
    assert report["ok"] is True
    failed = run_script("check_miniprogram_release_gate.py", "--max-main-bytes", "1000")
    assert failed.returncode != 0
    assert "main_package_size" in {item["rule"] for item in json.loads(failed.stdout)["violations"]}


@pytest.fixture
def mini_tree(tmp_path):
    main = [f"pages/page{index}/index" for index in range(16)]
    tools = [f"pages/tool{index}/index" for index in range(14)]
    manifest = {
        "pages": main, "subpackages": [{"root": "subpackages/tools", "pages": tools}],
        "tabBar": {"list": [{"pagePath": page} for page in main[:3]]},
    }
    (tmp_path / "app.json").write_text(json.dumps(manifest), encoding="utf-8")
    for route in main + ["subpackages/tools/" + page for page in tools]:
        for extension in (".js", ".wxml"):
            target = tmp_path / (route + extension)
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_text("", encoding="utf-8")
    return tmp_path


@pytest.mark.parametrize("filename,source,rule", [
    ("services/api-contract.generated.js", "", "full_api_contract_forbidden"),
    ("app.js", "wx.createCanvasContext('chart')", "legacy_canvas_context"),
    ("pages/page0/index.wxml", '<canvas canvas-id="chart" />', "legacy_canvas_id"),
    ("pages/page0/index.wxss", ".a { font-size: 25.5rpx; }", "small_font"),
    ("pages/page0/index.wxss", ".a { font-weight: 700; }", "heavy_font"),
    ("pages/page0/index.wxss", ".a { font-weight: bold; }", "heavy_font"),
    ("pages/page0/index.wxss", ".a { color: #FFaa0011; }", "raw_hex_color"),
    ("pages/page0/index.wxss", ".a { background: linear-gradient(red, blue); }", "gradient"),
    ("pages/page0/index.wxss", ".a { background: radial-gradient(red, blue); }", "gradient"),
    ("pages/page0/index.wxml", '<p3-icon name="absent" size="24" tone="ink" />', "missing_static_icon"),
    ("app.js", 'wx.navigateTo({url: "/pages/missing/index?from=test"})', "static_route_dead_link"),
    ("app.js", 'wx.navigateTo({url: "/subpackages/tools/pages/missing/index"})', "static_route_dead_link"),
])
def test_miniprogram_each_release_redline_fails_closed(mini_tree, filename, source, rule):
    baseline = run_script("check_miniprogram_release_gate.py", "--miniprogram-dir", mini_tree)
    assert baseline.returncode == 0, baseline.stdout
    target = mini_tree / filename
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(source, encoding="utf-8")
    result = run_script("check_miniprogram_release_gate.py", "--miniprogram-dir", mini_tree)
    assert result.returncode == 1, result.stdout + result.stderr
    assert rule in {item["rule"] for item in json.loads(result.stdout)["violations"]}


@pytest.mark.parametrize("change,rule", [
    ("tabs", "three_tabs_required"), ("subpackage", "tools_subpackage_required"),
    ("main_pages", "main_page_count"), ("whitelist", "thirty_page_whitelist"),
])
def test_miniprogram_manifest_redlines(mini_tree, change, rule):
    manifest_path = mini_tree / "app.json"
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    if change == "tabs":
        manifest["tabBar"]["list"].pop()
    elif change == "subpackage":
        manifest["subpackages"] = []
    elif change == "main_pages":
        manifest["pages"].append("pages/extra/index")
    else:
        manifest["subpackages"][0]["pages"].pop()
    manifest_path.write_text(json.dumps(manifest), encoding="utf-8")
    result = run_script("check_miniprogram_release_gate.py", "--miniprogram-dir", mini_tree)
    assert result.returncode == 1
    assert rule in {item["rule"] for item in json.loads(result.stdout)["violations"]}


def test_miniprogram_size_limit_is_exclusive(mini_tree):
    baseline = run_script("check_miniprogram_release_gate.py", "--miniprogram-dir", mini_tree)
    size = json.loads(baseline.stdout)["packages"]["main"]["bytes"]
    result = run_script("check_miniprogram_release_gate.py", "--miniprogram-dir", mini_tree, "--max-main-bytes", size)
    assert result.returncode == 1
    assert json.loads(result.stdout)["violations"][0]["rule"] == "main_package_size"


@pytest.fixture
def public_dist(tmp_path):
    (tmp_path / "assets").mkdir()
    (tmp_path / "index.html").write_text(
        '<div id="root"></div><script type="module" src="/assets/index.js"></script>'
        '<link rel="stylesheet" href="/assets/index.css">', encoding="utf-8",
    )
    (tmp_path / "assets/index.js").write_text('console.log("public-2c")', encoding="utf-8")
    (tmp_path / "assets/index.css").write_text("body {}", encoding="utf-8")
    for chunk in ("LandingPage", "H5TriagePage", "H5CheckoutPage"):
        (tmp_path / f"assets/{chunk}-test.js").write_text('export default "public-2c"', encoding="utf-8")
    return tmp_path


def test_web_public_isolation_passes(public_dist):
    result = run_script("check_web_public_isolation.py", "--dist-dir", public_dist)
    assert result.returncode == 0, result.stdout + result.stderr
    assert json.loads(result.stdout)["scanned_files"] == 6


@pytest.mark.parametrize("symbol", [
    "echarts", "zrender", "/dashboard", "/ai-sandbox", "/research/analysis",
    "TherapeuticAssessment", "SupervisionManagement", "CompanionSupervisionPage",
    "CompanionHomePage", "CompanionGrowthPage", "mock演示解锁",
])
@pytest.mark.parametrize("extension", ["js", "css", "html"])
def test_web_public_isolation_scans_every_built_file(public_dist, symbol, extension):
    (public_dist / f"assets/orphan.{extension}").write_text(symbol, encoding="utf-8")
    result = run_script("check_web_public_isolation.py", "--dist-dir", public_dist)
    assert result.returncode == 1
    assert symbol in {item.get("symbol") for item in json.loads(result.stdout)["violations"]}


@pytest.mark.parametrize("missing", [
    "index.html", "assets/index.js", "assets/index.css", "assets/LandingPage-test.js",
    "assets/H5TriagePage-test.js", "assets/H5CheckoutPage-test.js",
])
def test_web_public_isolation_requires_physical_entry_assets(public_dist, missing):
    (public_dist / missing).unlink()
    result = run_script("check_web_public_isolation.py", "--dist-dir", public_dist)
    assert result.returncode == 1
    assert json.loads(result.stdout)["violations"]


def workflow(name):
    return yaml.safe_load((ROOT / ".github/workflows" / name).read_text(encoding="utf-8"))


def commands(job):
    return "\n".join(step.get("run", "") for step in job["steps"])


def test_ci_workflows_are_valid_utf8_and_have_all_five_gates():
    check = workflow("check.yml")
    security = workflow("security-gate.yml")
    for document in (check, security):
        assert document["env"]["PYTHONUTF8"] == "1"
        assert document["jobs"]
    source = (ROOT / ".github/workflows/check.yml").read_text(encoding="utf-8")
    assert "analysis/" not in source
    jobs = check["jobs"]
    backend_tests = next(step for step in jobs["backend"]["steps"] if step.get("name") == "Run backend tests")
    assert backend_tests["working-directory"] == "backend"
    assert "python -B -m pytest tests -q" in backend_tests["run"]
    mysql = jobs["mysql-redis"]
    assert mysql["services"]["mysql"]["image"] == "mysql:8.4"
    assert mysql["env"]["DB_PROVIDER"] == "mysql"
    assert mysql["env"]["MYSQL_POOL_ENABLED"] == "1"
    assert mysql["env"]["MYSQL_POOL_MAX_CONNECTIONS"] == "12"
    for step in mysql["steps"]:
        assert step.get("env", {}).get("DB_PROVIDER", "mysql") == "mysql"
    expected = {
        "artifact": ("docker build --pull --tag safehome-ci:",),
        "mysql-redis": ("python backend/scripts/infrastructure_smoke.py", "test_mysql_integration_gate.py"),
        "web": ("npm run typecheck", "npm run build", "python3 backend/scripts/check_web_public_isolation.py",
                "node scripts/audit_web_domain_boundaries.mjs", "npm run build:admin"),
        "miniprogram": ("python backend/scripts/check_miniprogram_release_gate.py", "compile_risk_rules.py --check",
                        "compile-triage-clusters.py --check", "build_phrase_library.py --check"),
        "content-api": ("build_api_contract.py --audience parent-2c --check", "sync_api_governance_registries.py --check"),
        "risk-triage-gate": ("compile_risk_rules.py --check", "test_unified_risk_triage_adversarial.py",
                             "test_w2_03_suppression_channel_privacy.py", "test_gpt_audit_remediation.py"),
    }
    for job, required in expected.items():
        assert all(command in commands(jobs[job]) for command in required), job
    web_commands = commands(jobs["web"])
    assert web_commands.index("check_web_public_isolation.py") < web_commands.index("npm run build:admin")


def test_release_aggregator_exactly_matches_workflow_and_rejects_each_failed_job():
    jobs = workflow("check.yml")["jobs"]
    required = set(jobs) - {"release-gate"}
    aggregator_path = ROOT / "scripts/verify_ci_release_gate.py"
    spec = importlib.util.spec_from_file_location("w603_ci_gate", aggregator_path)
    aggregator = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(aggregator)
    assert set(aggregator.REQUIRED_JOBS) == required == set(jobs["release-gate"]["needs"])
    aggregate_step = next(step for step in jobs["release-gate"]["steps"] if "env" in step)
    assert set(json.loads(aggregate_step["env"]["REQUIRED_RESULTS_JSON"])) == required
    success = {name: "success" for name in required}
    variants = [(success, True)]
    variants += [(success | {job: status}, False) for job in required for status in ("failure", "cancelled", "skipped")]
    variants += [({job: value for job, value in success.items() if job != "risk-triage-gate"}, False),
                 (success | {"unknown-job": "success"}, False)]
    for results, expected in variants:
        result = subprocess.run(
            [sys.executable, "-B", str(aggregator_path), "--results-json", json.dumps(results)],
            cwd=ROOT, capture_output=True, text=True, encoding="utf-8", timeout=10,
        )
        assert (result.returncode == 0) is expected, result.stdout + result.stderr
        report = json.loads(result.stdout)
        assert report["ci_gate_eligible"] is expected
        assert report["production_gate_eligible"] is False
