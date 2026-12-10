import json
from pathlib import Path


PROJECT_ROOT = Path(__file__).resolve().parents[2]
MINIPROGRAM = PROJECT_ROOT / "apps" / "miniprogram"


def _read(relative_path: str) -> str:
    return (PROJECT_ROOT / relative_path).read_text(encoding="utf-8")


def test_nine_point_scale_uses_compact_grid_layout():
    markup = _read("apps/miniprogram/pages/assessment-detail/index.wxml")
    styles = _read("apps/miniprogram/pages/assessment-detail/index.wxss")

    assert "item.options.length === 9" in markup
    assert ".option-row--nine" in styles
    assert "grid-template-columns: repeat(3" in styles


def test_getting_started_layout_contains_overflow_guards():
    styles = _read("apps/miniprogram/subpackages/tools/pages/getting-started/index.wxss")
    markup = _read("apps/miniprogram/pages/task-detail/index.wxml")

    assert "overflow-x: hidden" in styles
    assert "min-width: 0" in styles
    assert 'title="练习步骤"' in markup


def test_miniprogram_three_tab_subpackage_size_and_canvas2d_contract():
    app = json.loads((MINIPROGRAM / "app.json").read_text(encoding="utf-8"))
    tabs = (app.get("tabBar") or {}).get("list") or []
    assert [tab["text"] for tab in tabs] == ["此刻", "练习", "档案"]
    assert [tab["pagePath"] for tab in tabs] == ["pages/home/index", "pages/training/index", "pages/profile/index"]

    main_pages = app.get("pages") or []
    subpackages = app.get("subpackages") or []
    subpkg_pages = [f"{pkg['root']}/{p}" for pkg in subpackages for p in (pkg.get("pages") or [])]
    assert len(main_pages) == 16
    assert len(subpkg_pages) >= 14

    main_bytes = sum(
        p.stat().st_size
        for p in MINIPROGRAM.rglob("*")
        if p.is_file() and p.relative_to(MINIPROGRAM).parts[0] != "subpackages"
    )
    assert main_bytes < int(1.8 * 1024 * 1024), f"Main package {main_bytes} bytes exceeds 1.8 MB"

    for legacy in [
        "components/onboarding-guide",
        "components/quick-route-chooser",
        "components/usage-map-guide",
        "utils/entryGuidance.js",
    ]:
        assert not (MINIPROGRAM / legacy).exists(), f"Legacy patch still present: {legacy}"

    for js_file in MINIPROGRAM.rglob("*.js"):
        assert "createCanvasContext" not in js_file.read_text(encoding="utf-8"), f"Legacy Canvas 1.0 in {js_file}"
    for wxml_file in MINIPROGRAM.rglob("*.wxml"):
        assert "canvas-id=" not in wxml_file.read_text(encoding="utf-8"), f"Legacy canvas-id in {wxml_file}"
