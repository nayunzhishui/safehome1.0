import json
from pathlib import Path


PROJECT_ROOT = Path(__file__).resolve().parents[2]


def _read(relative_path: str) -> str:
    return (PROJECT_ROOT / relative_path).read_text(encoding="utf-8")


def test_home_two_step_seven_cluster_triage_order_and_safety_boundaries():
    wxml = _read("apps/miniprogram/pages/home/index.wxml")
    source = _read("apps/miniprogram/pages/home/index.js")
    triage_bundle = _read("apps/miniprogram/utils/generatedTriageClusters.js")

    step1_index = wxml.index('class="home-clusters"')
    step2_index = wxml.index("<p3-intensity-slider")
    card_index = wxml.index("<micro-action-card")
    footer_index = wxml.index('class="home-footer"')
    assert step1_index < step2_index < card_index < footer_index

    for required_text in ["第 1 步", "第 2 步", "我现在稳住多了，回到日常轻练习", "紧急求助", "求助资源"]:
        assert required_text in wxml
    assert "<safety-confirm-card" in wxml
    assert "<paywall-sheet" not in wxml
    for cluster_id in [f"CL-0{i}" for i in range(1, 8)]:
        assert cluster_id in triage_bundle

    for forbidden in ["streak_days", "HOME_TOUR_STEPS", "onboarding-guide", "quick-route-chooser", "usage-map-guide"]:
        assert forbidden not in source
        assert forbidden not in wxml


def test_home_uses_single_bootstrap_and_keeps_error_state_recoverable():
    source = _read("apps/miniprogram/pages/home/index.js")
    wxml = _read("apps/miniprogram/pages/home/index.wxml")
    config = json.loads(_read("apps/miniprogram/pages/home/index.json"))

    assert "getHomeBootstrap" in source
    assert "homeOverviewError" in source
    assert "retryHomeData" in source
    assert "onSafetyConfirmResolve" in source
    assert "resumeSafetyNormal" in source
    assert "resolveOfflineConfirmation" in source
    assert 'bind:action="retryHomeData"' in wxml
    assert "page-state" in (config.get("usingComponents") or {})


def test_journey_and_bootstrap_endpoints_are_shared_by_clients():
    shared = _read("shared/constants/api.ts")
    miniprogram = _read("apps/miniprogram/services/api.js")
    web = _read("apps/web/src/services/safehomeApi.ts")
    assert 'journeyToday: "/api/journey/today"' in shared
    assert 'journeyToday: "/api/journey/today"' in miniprogram
    assert 'homeBootstrap: "/api/home/bootstrap"' in miniprogram
    assert "getHomeBootstrap" in miniprogram
    assert "getTodayJourney" in miniprogram
    assert "getTodayJourney" in web


def test_micro_action_card_has_five_cells_no_fake_audio_and_timer_cleanup():
    wxml = _read("apps/miniprogram/components/micro-action-card/index.wxml")
    js = _read("apps/miniprogram/components/micro-action-card/index.js")
    wxss = _read("apps/miniprogram/components/micro-action-card/index.wxss")

    assert 'styleIsolation: "apply-shared"' in js
    assert "card.audioReady && card.audioSrc && !audioFailed" in wxml
    assert "60 秒呼吸节拍" in wxml
    assert "clearInterval" in js
    assert "detached()" in js
    assert "pageLifetimes" in js
    assert "记下这次降温" in wxml
    assert "min-height: 88rpx" in wxss


def test_home_cluster_and_footer_touch_targets_do_not_clip():
    wxss = _read("apps/miniprogram/pages/home/index.wxss")
    label_block = wxss.split(".home-cluster__label {", 1)[1].split("}", 1)[0]
    assert "white-space: normal" in label_block
    assert "min-width: 0" in label_block
    cluster_block = wxss.split(".home-cluster {", 1)[1].split("}", 1)[0]
    assert "min-height: 96rpx" in cluster_block
    assert "border-radius: 16rpx" in cluster_block
    footer_link_block = wxss.split(".home-footer__link {", 1)[1].split("}", 1)[0]
    assert "min-height: 88rpx" in footer_link_block
