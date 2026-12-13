# Author: Antigravity | Date: 2026-12-13 | Tool created by Antigravity
"""Batch 2A-4 tests: slimmed root governance docs, deterministic hard gates & CI wiring."""

from __future__ import annotations

import importlib.util
import json
import subprocess
import sys
from pathlib import Path

import pytest
import yaml


ROOT = Path(__file__).resolve().parents[2]
BACKEND = ROOT / "backend"


def _load_module(name: str, path: Path):
    spec = importlib.util.spec_from_file_location(name, path)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def _run_py(*args: str) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        [sys.executable, "-B", *args],
        cwd=ROOT,
        capture_output=True,
        text=True,
        encoding="utf-8",
        timeout=60,
    )


# ---------------------------------------------------------------------------
# 1. Root active documentation slimming, factual calibration & archival
# ---------------------------------------------------------------------------

def test_agents_md_slimmed_accurate_and_hygienic():
    agents_path = ROOT / "AGENTS.md"
    raw = agents_path.read_bytes()
    assert b"\r\n" not in raw, "AGENTS.md must use pure LF"
    assert 2500 <= len(raw) <= 8500, f"AGENTS.md must be <= 8500 bytes, got {len(raw)}"

    text = raw.decode("utf-8")
    for required in (
        "2026_12_01_087",
        "public_2c",
        "internal_admin",
        "12356",
        "X-Admin-Token",
        "check_all.ps1",
        "validate_content.py",
        "check_miniprogram_release_gate.py",
        "check-anti-slop-gate.py",
        "audit_runtime_architecture.py",
        "audit_non_ui_client_engineering.py",
        "scan_task31_security.py",
        "DESIGN.md",
        "ARCHITECTURE.md",
        "CONTEXT.md",
    ):
        assert required in text, f"AGENTS.md missing required fact/reference: {required}"

    for forbidden in (
        "prod-d3gl35otiaa7c8d24",
        "flask-gh3l",
        "pages/integration-test/index",
        "design/function-truth-table.md",
        "docs/MVP1.0验收清单.md",
        "docs/MVP1.1功能迭代方案.md",
        "docs/代码审查.md",
        "C:/Users/",
        "C:\\Users\\",
        "AppData/Local/Temp",
    ):
        assert forbidden not in text, f"AGENTS.md must not contain stale/sensitive string: {forbidden}"


def test_design_architecture_readme_calibrated_and_obsolete_root_docs_archived():
    design_raw = (ROOT / "DESIGN.md").read_bytes()
    assert b"\r\n" not in design_raw, "DESIGN.md must use pure LF"
    design = design_raw.decode("utf-8")
    for forbidden in ("--cp-bg", "--cp-accent", "pitfall_tip", "84 张训练卡", "84 张"):
        assert forbidden not in design, f"DESIGN.md still has stale item: {forbidden}"
    for required in (
        "--cp-paper",
        "--cp-primary",
        "plan_b",
        "86",
        "探索与复盘",
        "/companion/growth",
        "public-2c",
        "9",
        "24",
        "250",
        "80",
        "330",
        "subpackages/workshops",
        "10",
        "单屏一个主动作",
    ):
        assert required in design, f"DESIGN.md missing calibrated fact: {required}"

    arch_raw = (ROOT / "ARCHITECTURE.md").read_bytes()
    assert b"\r\n" not in arch_raw, "ARCHITECTURE.md must use pure LF"
    arch = arch_raw.decode("utf-8")
    for required in ("2026_12_01_087", "public_2c", "internal_admin", "54", "5"):
        assert required in arch, f"ARCHITECTURE.md missing 2026-12 fact: {required}"

    readme_raw = (ROOT / "README.md").read_bytes()
    assert b"\r\n" not in readme_raw, "README.md must use pure LF"
    readme = readme_raw.decode("utf-8")
    assert "\nanalysis " not in readme and "\nanalysis\t" not in readme
    assert "当前定向修复分支不得自动合并" not in readme
    for required in ("2026_12_01_087", "public_2c", "internal_admin", "check_all.ps1"):
        assert required in readme, f"README.md missing 2026-12 fact: {required}"

    archive_dir = ROOT / "docs" / "09_历史归档"
    for name in ("PROJECT_STATUS.md", "design-qa.md", "PRODUCT.md"):
        assert not (ROOT / name).exists(), f"{name} must be removed from repo root"
        archived = archive_dir / name
        assert archived.is_file(), f"{name} must be archived in docs/09_历史归档/"
        assert b"\r\n" not in archived.read_bytes(), f"archived {name} must use pure LF"


# ---------------------------------------------------------------------------
# 2. Mini-program release gate (budget 1,450,000 B + LF + journal-slip + 10 workshops)
# ---------------------------------------------------------------------------

def _build_mini_fixture(tmp_path: Path, *, with_workshops: bool = True) -> Path:
    tmp_path.mkdir(parents=True, exist_ok=True)
    main = [f"pages/page{index}/index" for index in range(16)]
    tools = [f"pages/tool{index}/index" for index in range(14)]
    subpackages = [{"root": "subpackages/tools", "pages": tools}]
    if with_workshops:
        subpackages.append({"root": "subpackages/workshops", "pages": ["pages/workshop-hub/index"]})
    manifest = {
        "pages": main,
        "subpackages": subpackages,
        "tabBar": {"list": [{"pagePath": page} for page in main[:3]]},
    }
    (tmp_path / "app.json").write_bytes((json.dumps(manifest, indent=2) + "\n").encode("utf-8"))
    all_routes = list(main) + [f"subpackages/tools/{p}" for p in tools]
    if with_workshops:
        all_routes.append("subpackages/workshops/pages/workshop-hub/index")
    for route in all_routes:
        for ext in (".js", ".wxml"):
            target = tmp_path / f"{route}{ext}"
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(b"Page({});\n" if ext == ".js" else b"<view class=\"journal-slip\">ok</view>\n")
    if with_workshops:
        utils_dir = tmp_path / "subpackages" / "workshops" / "utils"
        utils_dir.mkdir(parents=True, exist_ok=True)
        (utils_dir / "workshopSeriesEngine.js").write_bytes(
            (
                "const WORKSHOP_CATALOG = [\n"
                "  { key: 'referee' }, { key: 'pie' }, { key: 'experiment' },\n"
                "  { key: 'up' }, { key: 'phrases' },\n"
                "];\n"
            ).encode("utf-8")
        )
        (utils_dir / "workshopExtensionEngine.js").write_bytes(
            (
                "const EXTENSION_WORKSHOPS = [\n"
                "  { key: 'rule' }, { key: 'bedtime' }, { key: 'compare' },\n"
                "  { key: 'handoff' }, { key: 'repair' },\n"
                "];\n"
            ).encode("utf-8")
        )
    return tmp_path


def test_miniprogram_release_gate_tightened_budget_lf_nested_slip_and_workshops(tmp_path: Path):
    gate_mod = _load_module("p2a04_mp_gate", BACKEND / "scripts" / "check_miniprogram_release_gate.py")
    assert gate_mod.DEFAULT_MAX_MAIN_BYTES == 1450000

    # Real repo passes under tightened default limit
    res = _run_py("backend/scripts/check_miniprogram_release_gate.py")
    assert res.returncode == 0, res.stdout + res.stderr
    report = json.loads(res.stdout)
    assert report["ok"] is True
    assert report["violations"] == []
    assert report["packages"]["main"]["bytes"] < 1450000

    # Fixture baseline with 10 workshops passes
    tree = _build_mini_fixture(tmp_path / "mp_ok", with_workshops=True)
    ok_res = gate_mod.check(tree)
    assert ok_res["ok"] is True, ok_res["violations"]

    # Sibling journal-slip cards remain valid
    (tree / "pages/page0/index.wxml").write_bytes(
        b'<view class="journal-slip">a</view>\n<view class="journal-slip">b</view>\n'
    )
    assert gate_mod.check(tree)["ok"] is True

    # CRLF line ending rejected
    (tree / "pages/page0/index.js").write_bytes(b"Page({});\r\n")
    crlf_res = gate_mod.check(tree)
    assert crlf_res["ok"] is False
    assert "crlf_line_ending" in {v["rule"] for v in crlf_res["violations"]}
    (tree / "pages/page0/index.js").write_bytes(b"Page({});\n")

    # Nested journal-slip card rejected
    (tree / "pages/page0/index.wxml").write_bytes(
        b'<view class="journal-slip"><view class="inner"><view class="journal-slip">bad</view></view></view>\n'
    )
    nest_res = gate_mod.check(tree)
    assert nest_res["ok"] is False
    assert "nested_journal_slip" in {v["rule"] for v in nest_res["violations"]}
    (tree / "pages/page0/index.wxml").write_bytes(b'<view class="journal-slip">ok</view>\n')

    # Missing workshop key rejected
    ext_file = tree / "subpackages/workshops/utils/workshopExtensionEngine.js"
    ext_file.write_bytes(
        b"const EXTENSION_WORKSHOPS = [{ key: 'rule' }, { key: 'bedtime' }, { key: 'compare' }, { key: 'handoff' }];\n"
    )
    ws_res = gate_mod.check(tree)
    assert ws_res["ok"] is False
    ws_violations = [v for v in ws_res["violations"] if v["rule"] == "workshops_incomplete"]
    assert ws_violations and "repair" in ws_violations[0]["missing"]


# ---------------------------------------------------------------------------
# 3. Anti-slop gate content scanning + validate_content clinical guard & schema
# ---------------------------------------------------------------------------

def test_anti_slop_gate_scans_content_whitelist_without_false_positives(tmp_path: Path):
    res = _run_py("backend/scripts/check-anti-slop-gate.py", "--scope", "all", "--json")
    assert res.returncode == 0, res.stdout + res.stderr
    payload = json.loads(res.stdout)
    assert payload["ok"] is True
    assert payload["total_violations"] == 0
    assert payload["scanned_files"]["content"] == 4

    gate = _load_module("p2a04_anti_slop", BACKEND / "scripts" / "check-anti-slop-gate.py")
    sample = tmp_path / "sample_content.json"
    sample.write_text(
        json.dumps(
            {
                "voice_disclosure": "样本均已去识别化处理",
                "boundary_notice": "提供24小时免费热线咨询",
                "items": [
                    {
                        "id": "card_·_meta",
                        "title": "作业磨蹭 · 正常吗",
                        "theory_source": "作者 · 2024 · 均已去识别化",
                        "reviewer_note": "7 簇分诊 · 内部记录",
                    }
                ],
            },
            ensure_ascii=False,
        ),
        encoding="utf-8",
    )
    findings = gate.scan_content_file(sample)
    rules = {f["rule"] for f in findings}
    fields = {f["field"] for f in findings}
    assert {"forbidden-internal-jargon", "forbidden-free-emergency", "forbidden-middle-dot"} <= rules
    assert not any(meta in f["field"] for f in findings for meta in ("theory_source", "reviewer_note", "id"))
    assert "voice_disclosure" in fields


def test_validate_content_clinical_terms_negation_window_and_card_schema():
    schema = json.loads((ROOT / "content/schemas/training_cards.schema.json").read_text(encoding="utf-8"))
    required_fields = set(schema["lists"][0]["item_required"])
    assert {"suitable_scene", "today_goal", "example_phrase", "plan_b"} <= required_fields

    validator = _load_module("p2a04_validate_content", BACKEND / "scripts" / "validate_content.py")
    for term in ("控制型人格", "人格问题", "病态互动", "焦虑症", "抑郁症"):
        assert term in validator.FORBIDDEN_TERMS

    # Real repo passes
    assert validator.validate_content(ROOT / "content", ROOT / "content/schemas") == []

    # Positive diagnostic/labeling statements must fail
    bad_payload = {
        "cards": [
            {"summary": "孩子有焦虑症需要干预"},
            {"summary": "家长属于控制型人格"},
            {"summary": "这是典型的病态互动"},
            {"summary": "不构成焦虑症，但存在人格问题"},
        ]
    }
    bad_errors = validator.validate_forbidden_terms("test.json", bad_payload)
    assert len(bad_errors) == 4

    # Negated context within 8 chars and bibliographic source_file metadata must pass
    safe_payload = {
        "boundary_notice": "本练习不构成焦虑症诊疗，也不是抑郁症判断，并非控制型人格标签，避免病态互动与人格问题定性。",
        "source_file": "精选-PHQ-9抑郁症筛查量表.doc",
        "source_files": ["精选-PHQ-9抑郁症筛查量表.doc"],
    }
    assert validator.validate_forbidden_terms("test.json", safe_payload) == []


def test_validate_content_enforces_training_card_steps_range(tmp_path: Path):
    import shutil

    validator = _load_module("p2a04_validate_steps", BACKEND / "scripts" / "validate_content.py")
    cdir = tmp_path / "content"
    cdir.mkdir()
    for fname in (
        "training_cards.json",
        "feedback_rules.json",
        "risk_keywords.json",
        "student_profile_rules.json",
        "scales_catalog.json",
        "assessment_worksheets.json",
        "scale_item_drafts.json",
        "assessment_training_map.json",
        "diary_training_map.json",
        "programs.json",
        "content_governance_manifest.json",
        "synthetic_content_replay_cases.json",
    ):
        shutil.copy(ROOT / "content" / fname, cdir / fname)

    tc_path = cdir / "training_cards.json"
    tc = json.loads(tc_path.read_text(encoding="utf-8"))
    tc["cards"][0]["steps"] = ["只有一步", "两步不够"]
    tc["cards"][1]["steps"] = ["一", "二", "三", "四", "五步超限"]
    tc["cards"][2]["steps"] = ["第一步", "   ", "第三步"]
    tc_path.write_text(json.dumps(tc, ensure_ascii=False), encoding="utf-8")

    errors = validator.validate_cross_content_rules(cdir)
    for idx in (0, 1, 2):
        cid = tc["cards"][idx]["id"]
        assert any(f"training_cards.json.cards[{cid}].steps" in e for e in errors), f"Missing steps error for {cid}"


# ---------------------------------------------------------------------------
# 4. Non-UI client engineering audit & Task 31 root docs hygiene + CI wiring
# ---------------------------------------------------------------------------

def test_audit_non_ui_client_engineering_passes_and_blocks_local_storage(tmp_path: Path):
    audit_mod = _load_module("p2a04_client_audit", ROOT / "scripts" / "audit_non_ui_client_engineering.py")
    assert "pages/debug/index.js" not in audit_mod.ALLOWED_CONTAINER_CALLERS

    res = _run_py("scripts/audit_non_ui_client_engineering.py")
    assert res.returncode == 0, res.stdout + res.stderr

    # Negative: persisting AUTH_TOKEN_KEY via safeStorageSet("local", ...) must fail
    bad_auth = (
        'safeStorageSet("session", AUTH_TOKEN_KEY, token);\n'
        'safeStorageSet("local", AUTH_TOKEN_KEY, token);\n'
        'safeStorageRemove("local", AUTH_TOKEN_KEY);\n'
    )
    bad_failures = audit_mod.check_web_auth_source(bad_auth)
    assert bad_failures, "Persisting token to local storage via safeStorageSet must fail"

    bad_direct = (
        "window.sessionStorage.setItem(AUTH_TOKEN_KEY, token);\n"
        "window.localStorage.setItem(AUTH_TOKEN_KEY, token);\n"
        "window.localStorage.removeItem(AUTH_TOKEN_KEY);\n"
    )
    assert audit_mod.check_web_auth_source(bad_direct)

    good_auth = (
        'safeStorageSet("session", AUTH_TOKEN_KEY, token);\n'
        'safeStorageRemove("local", AUTH_TOKEN_KEY);\n'
    )
    assert audit_mod.check_web_auth_source(good_auth) == []


def test_scan_task31_security_root_docs_hygiene_and_ci_wiring(tmp_path: Path):
    scanner = _load_module("p2a04_sec_scan", BACKEND / "scripts" / "scan_task31_security.py")
    result = scanner.run_scan(ROOT)
    assert result["hard_checks_passed"] is True
    assert result["blockers"] == []
    by_id = {c["id"]: c for c in result["checks"]}
    assert by_id["root_docs_dead_links_and_budget"]["status"] == "passed"
    assert by_id["root_docs_local_path_leak"]["status"] == "passed"

    # Synthetic negative cases for root doc hygiene
    (tmp_path / "docs").mkdir()
    (tmp_path / "docs/real.md").write_text("# ok\n", encoding="utf-8")
    (tmp_path / "AGENTS.md").write_text(
        "Ref: `docs/real.md`, template `apps/web/src/*.ts`, dead `docs/missing_ghost.md`.\n" + ("x" * 10300),
        encoding="utf-8",
    )
    (tmp_path / "DESIGN.md").write_text(
        "Target: C:/Users/32257/AppData/Local/Temp/leak.png\n",
        encoding="utf-8",
    )
    hygiene = scanner.check_root_docs_hygiene(tmp_path)
    assert any("docs/missing_ghost.md" in item for item in hygiene["dead_links"])
    assert not any("*.ts" in item for item in hygiene["dead_links"])
    assert hygiene["agents_over_budget"] is True
    assert hygiene["local_path_leaks"]

    # CI workflow & check_all.ps1 wiring checks
    check_yml = yaml.safe_load((ROOT / ".github/workflows/check.yml").read_text(encoding="utf-8"))
    all_runs = "\n".join(
        step.get("run", "")
        for job in check_yml["jobs"].values()
        for step in job.get("steps", [])
    )
    for expected_cmd in (
        "backend/scripts/check_miniprogram_release_gate.py",
        "backend/scripts/check-anti-slop-gate.py --scope all",
        "backend/scripts/audit_runtime_architecture.py",
        "scripts/audit_non_ui_client_engineering.py",
        "backend/scripts/scan_task31_security.py",
    ):
        assert expected_cmd in all_runs, f"CI check.yml missing command: {expected_cmd}"

    ps1_raw = (ROOT / "scripts/check_all.ps1").read_bytes()
    assert b"\r\n" not in ps1_raw, "scripts/check_all.ps1 must use pure LF"
    ps1 = ps1_raw.decode("utf-8")
    for required in (
        "PYTHONDONTWRITEBYTECODE",
        "$Scope",
        "check_miniprogram_release_gate.py",
        "check-anti-slop-gate.py",
        "check_design_tokens.py",
        "audit_miniprogram_frontend.py",
        "audit_miniprogram_ui_governance.py",
        "validate_content.py",
        "compile_risk_rules.py",
        "compile-triage-clusters.py",
        "audit_runtime_architecture.py",
        "audit_non_ui_client_engineering.py",
        "scan_task31_security.py",
    ):
        assert required in ps1, f"scripts/check_all.ps1 missing: {required}"
