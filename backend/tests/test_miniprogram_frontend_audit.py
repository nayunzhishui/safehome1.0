import importlib.util
from pathlib import Path


ROOT = Path(__file__).resolve().parents[2]


def _auditor():
    path = ROOT / "backend" / "scripts" / "audit_miniprogram_frontend.py"
    spec = importlib.util.spec_from_file_location("miniprogram_frontend_auditor", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def test_miniprogram_pages_components_and_sensitive_ui_contracts():
    result = _auditor().audit()
    assert result["pages"] == 30
    assert result["main_pages"] == 16
    assert result["subpackage_pages"] == 14
    assert result["tab_count"] == 3
    assert result["canvas_count"] >= 5
    assert result["ok"] is True, result["issues"]


def test_p601_copy_cleanup_preserves_safety_actions_and_heading_semantics():
    mini = ROOT / "apps/miniprogram"
    forbidden = ("免费紧急", "免费热线", "免费拨打")
    for path in mini.rglob("*"):
        if path.is_file() and path.suffix in {".js", ".json", ".wxml", ".wxss", ".wxs"} and path.name != "generatedRiskRules.js":
            source = path.read_text(encoding="utf-8")
            assert not any(phrase in source for phrase in forbidden), path

    feedback = (mini / "pages/feedback-result/index.wxml").read_text(encoding="utf-8")
    assert 'wx:if="{{isHighRisk}}"' in feedback
    assert 'bindtap="openEmergencyGuide"' in feedback
    assert "这里不是实时危机服务" in feedback
    assert "怎样理解这份反馈" not in feedback
    goal = (mini / "subpackages/tools/pages/goal-setting/index.wxml").read_text(encoding="utf-8")
    assert "goal-step__number" not in goal
    assert goal.count('role="heading" aria-level="2"') == 4
    growth = (mini / "subpackages/tools/pages/growth-dashboard/index.wxml").read_text(encoding="utf-8")
    assert "不合成总分" not in growth
    assert '<text class="p3-footnote">{{growth.boundary_notice}}</text>' in growth
