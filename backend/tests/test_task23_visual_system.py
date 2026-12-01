import re
from pathlib import Path


PROJECT_ROOT = Path(__file__).resolve().parents[2]
MINIPROGRAM = PROJECT_ROOT / "apps" / "miniprogram"


def _read(relative_path: str) -> str:
    return (PROJECT_ROOT / relative_path).read_text(encoding="utf-8")


def test_shared_participant_state_components_are_accessible_and_touch_safe():
    state_markup = _read("apps/miniprogram/components/page-state/index.wxml")
    state_style = _read("apps/miniprogram/components/page-state/index.wxss")
    status_markup = _read("apps/miniprogram/components/status-pill/index.wxml")
    journey_markup = _read("apps/miniprogram/components/journey-action-card/index.wxml")
    journey_style = _read("apps/miniprogram/components/journey-action-card/index.wxss")

    assert 'aria-live="polite"' in state_markup
    assert 'aria-label="{{actionAriaLabel || actionLabel}}"' in state_markup
    assert "min-height: var(--safe-touch, 88rpx)" in state_style
    assert 'role="status"' in status_markup
    assert 'aria-label="{{ariaLabel || label}}"' in status_markup
    assert 'aria-label="{{regionAriaLabel}}"' in journey_markup
    assert 'value: "今天的一小步"' in _read("apps/miniprogram/components/journey-action-card/index.js")
    assert "重新读取" in journey_markup
    assert "min-height: var(--safe-touch, 88rpx)" in journey_style


def test_home_and_p3_surfaces_obey_strict_visual_guardrails():
    markup = _read("apps/miniprogram/pages/home/index.wxml")
    config = _read("apps/miniprogram/pages/home/index.json")

    assert markup.count("<micro-action-card") == 1
    assert markup.count("<safety-confirm-card") == 1
    for comp in ["micro-action-card", "p3-intensity-slider", "safety-confirm-card", "page-state"]:
        assert f'"{comp}"' in config

    # Verify P3 tokens & zero legacy violations across key 2C surfaces
    p3_dirs = [
        "pages/home",
        "pages/training",
        "pages/profile",
        "pages/weekly-report",
        "components/micro-action-card",
        "components/paywall-sheet",
        "components/deep-report-view",
    ]
    hex_re = re.compile(r"#[0-9a-fA-F]{3,8}\b")
    grad_re = re.compile(r"(?:linear|radial)-gradient\s*\(", re.I)
    small_font_re = re.compile(r"font-size\s*:\s*([01]?\d|2[0-5])\s*rpx", re.I)
    heavy_weight_re = re.compile(r"font-weight\s*:\s*(700|800|900|bold)\b", re.I)
    for rel_dir in p3_dirs:
        wxss = (MINIPROGRAM / rel_dir / "index.wxss").read_text(encoding="utf-8")
        clean_wxss = re.sub(r"/\*[\s\S]*?\*/", "", wxss)
        assert not hex_re.search(clean_wxss), f"Raw hex color in {rel_dir}/index.wxss"
        assert not grad_re.search(clean_wxss), f"Gradient in {rel_dir}/index.wxss"
        assert not small_font_re.search(clean_wxss), f"Font < 26rpx in {rel_dir}/index.wxss"
        assert not heavy_weight_re.search(clean_wxss), f"Font-weight >= 700 in {rel_dir}/index.wxss"
        if rel_dir.startswith("components/"):
            js = (MINIPROGRAM / rel_dir / "index.js").read_text(encoding="utf-8")
            assert 'styleIsolation: "apply-shared"' in js, f"Missing apply-shared in {rel_dir}/index.js"


def test_growth_and_messages_share_loading_error_empty_and_status_components():
    for page in ["growth-dashboard", "messages"]:
        markup = _read(f"apps/miniprogram/subpackages/tools/pages/{page}/index.wxml")
        config = _read(f"apps/miniprogram/subpackages/tools/pages/{page}/index.json")
        assert "<page-state" in markup
        assert '"page-state"' in config

    messages_markup = _read("apps/miniprogram/subpackages/tools/pages/messages/index.wxml")
    messages_config = _read("apps/miniprogram/subpackages/tools/pages/messages/index.json")
    assert "<message-row" in messages_markup
    assert '"message-row"' in messages_config
    row = _read("apps/miniprogram/components/message-row/index.wxml")
    assert "message.is_unread" in row and "message.is_withdrawn" in row
    assert "aria-label=" in row


def test_feedback_rating_exposes_selected_state_and_save_status():
    markup = _read("apps/miniprogram/components/feedback-rating/index.wxml")
    assert 'aria-pressed="{{value === item.value}}"' in markup
    assert 'role="status"' in markup
    assert "已记录你的核对" in markup


def test_key_participant_pages_keep_bottom_safe_area_and_one_primary_action():
    for page in ["messages", "message-detail", "growth-dashboard"]:
        style = _read(f"apps/miniprogram/subpackages/tools/pages/{page}/index.wxss")
        assert "env(safe-area-inset-bottom)" in style

    message_markup = _read("apps/miniprogram/subpackages/tools/pages/message-detail/index.wxml")
    assert message_markup.count('class="safe-primary-button bottom-action"') <= 1
    assert 'class="safe-outline-button return-action"' in message_markup


def test_visual_audit_covers_required_viewports_overflow_touch_and_names():
    source = _read("scripts/audit_task23_visual_system.mjs")
    assert "const VIEWPORTS = [375, 430, 768, 1440]" in source
    assert "TASK37_38_MINIPROGRAM_PAGES" in source
    assert "therapeutic-assessment-feedback-check" in source
    assert "researcher-dashboard" in source
    assert "auditActualPageSources" in source
    assert "scrollWidth" in source
    assert "44" in source
    assert "aria-label" in source
    assert "screenshot" in source
    assert "shared-component-rendered-matrix" in source
