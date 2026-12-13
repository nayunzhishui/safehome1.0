# Author: Antigravity | Date: 2026-12-13 | Tool created by Antigravity
"""Batch 2A-3 regression suite: Prompt 3 stickiness friction elimination & 7-node zero-PII retention funnel."""

from __future__ import annotations

import importlib
import json
import subprocess
import sys
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
BACKEND = ROOT / "backend"
MP = ROOT / "apps" / "miniprogram"


def _run_node(script: str) -> str:
    result = subprocess.run(
        ["node", "-e", script],
        cwd=str(ROOT),
        capture_output=True,
        text=True,
        encoding="utf-8",
        timeout=40,
        check=False,
    )
    assert result.returncode == 0, f"Node test failed:\nSTDOUT:\n{result.stdout}\nSTDERR:\n{result.stderr}"
    return result.stdout


@pytest.fixture
def funnel_app(tmp_path, monkeypatch):
    monkeypatch.syspath_prepend(str(BACKEND))
    for name in list(sys.modules):
        if name in {"app", "config", "database", "models"} or name.startswith(("routes.", "services.")):
            sys.modules.pop(name, None)
    for key, val in {
        "APP_ENV": "development",
        "DATABASE_PATH": str(tmp_path / "p2a03.sqlite3"),
        "CONTENT_DIR": str(ROOT / "content"),
        "COMMERCE_ENABLED": "0",
    }.items():
        monkeypatch.setenv(key, val)
    application = importlib.import_module("app").create_app()
    application.config.update(TESTING=True, LEGACY_ADMIN_TOKEN_ENABLED=False)
    with application.app_context():
        database = importlib.import_module("database")
        auth_utils = importlib.import_module("routes.auth_utils")
        with database.get_connection() as conn:
            database.ensure_user(conn, "p2a03-parent")
            conn.commit()
        token = auth_utils.generate_auth_token({"id": "p2a03-parent", "role": "parent"})
        application.parent_headers = {"Authorization": f"Bearer {token}"}
        application.database = database
    return application


def test_cl07_internal_code_removed_and_triage_sync():
    routing = json.loads((ROOT / "content" / "scene_cluster_triage_routing.json").read_text(encoding="utf-8"))
    cl07 = next(c for c in routing["scene_clusters"] if c.get("cluster_id") == "CL-07")
    high_why = cl07["routes_by_temperature"]["8_to_10_high"]["why_this_card"]
    for forbidden in ("SC-35", "SC-36", "强制"):
        assert forbidden not in high_why
    for required in ("12356", "110", "12338"):
        assert required in high_why

    bundle = (MP / "utils" / "generatedTriageClusters.js").read_text(encoding="utf-8")
    assert "SC-35" not in bundle and "SC-36" not in bundle
    assert high_why in bundle


def test_home_bootstrap_inlines_card_previews_in_single_connection(funnel_app, monkeypatch):
    client = funnel_app.test_client()
    database = funnel_app.database
    home_mod = importlib.import_module("routes.home")
    connections = []

    @contextmanager
    def traced():
        with database.get_connection() as conn:
            connections.append(conn)
            yield conn

    monkeypatch.setattr(home_mod, "get_connection", traced)
    res = client.get("/api/home/bootstrap", headers=funnel_app.parent_headers)
    assert res.status_code == 200
    data = res.get_json()["data"]
    assert len(connections) == 1
    previews = data.get("card_previews") or {}
    assert len(previews) >= 7
    sample = next(iter(previews.values()))
    assert sample["id"] and sample["title"] and isinstance(sample["steps"], list) and 1 <= len(sample["steps"]) <= 3


def test_seven_node_zero_pii_product_events_merge_and_commercial_metrics(funnel_app):
    client = funnel_app.test_client()
    database = funnel_app.database
    anon_id = "anon-p2a03-guest-001"

    # 1. Anonymous guest emits 7-node zero-PII enum events -> accepted & NEVER enters audit_logs
    valid_events = [
        ("app_entry", {"channel": "miniprogram", "is_logged_in": False}),
        ("landing_view", {"channel": "xhs"}),
        ("triage_complete", {"cluster_id": "CL-01", "temp_band": "mid", "stage": "primary"}),
        ("micro_practice_done", {"source": "home_micro", "cluster_id": "CL-01", "card_id": "three_second_pause", "delta_bucket": "down_3plus"}),
        ("auth_converted", {"auth_method": "wechat", "had_guest_practice": True}),
        ("retention_hook_set", {"hook_type": "if_then_anchor", "source": "personalized_plan"}),
        ("pattern_map_viewed", {"view_type": "pattern_initial_3", "window_days": 30}),
        ("workshop_step_completed", {"workshop_key": "referee", "tier": "l1"}),
    ]
    for idx, (event_name, meta) in enumerate(valid_events):
        resp = client.post(
            "/api/product-events",
            json={
                "event_name": event_name,
                "anon_id": anon_id,
                "channel": "miniprogram",
                "client_event_id": f"p2a03-ev-{idx}",
                "metadata": meta,
            },
        )
        assert resp.status_code == 201, f"{event_name} rejected: {resp.get_json()}"

    # 2. Free-text / PII / unknown enum values are strictly rejected with 400
    bad_payloads = [
        {"event_name": "triage_complete", "anon_id": anon_id, "metadata": {"scene_label": "孩子名字张三数学60分"}},
        {"event_name": "triage_complete", "anon_id": anon_id, "metadata": {"cluster_id": "CL-99"}},
        {"event_name": "micro_practice_done", "anon_id": anon_id, "metadata": {"delta_bucket": "custom_text"}},
        {"event_name": "micro_practice_done", "anon_id": anon_id, "metadata": {"card_id": "13800138000 phone"}},
        {"event_name": "workshop_step_completed", "anon_id": anon_id, "metadata": {"workshop_key": "unknown_ws", "tier": "l1"}},
        {"event_name": "retention_hook_set", "anon_id": anon_id, "metadata": {"hook_type": "free_note"}},
        {"event_name": "pattern_map_viewed", "anon_id": anon_id, "metadata": {"view_type": "weekly", "window_days": 14}},
    ]
    for bad in bad_payloads:
        r = client.post("/api/product-events", json=bad)
        assert r.status_code == 400, f"Expected 400 for {bad}, got {r.status_code}"

    # 3. Verify zero audit_logs pollution from anonymous product events and merge_anon_events binds user_id
    pe_svc = importlib.import_module("services.product_events_service")
    with funnel_app.app_context(), database.get_connection() as conn:
        audit_cnt = conn.execute("SELECT COUNT(*) AS c FROM audit_logs").fetchone()["c"]
        assert audit_cnt == 0
        merged = pe_svc.merge_anon_events(conn, anon_id, "p2a03-parent")
        conn.commit()
        assert merged == len(valid_events)
        bound = conn.execute(
            "SELECT COUNT(*) AS c FROM product_events WHERE user_id = ? AND anon_id = ?",
            ("p2a03-parent", anon_id),
        ).fetchone()["c"]
        assert bound == len(valid_events)

        # Seed D0 / D1 / D7 events and checkins for commercial_metrics_summary verification
        now = datetime.now(timezone.utc)
        d0 = (now - timedelta(days=8)).isoformat()
        d1 = (now - timedelta(days=7)).isoformat()
        d7 = (now - timedelta(days=1)).isoformat()
        conn.execute(
            "UPDATE product_events SET created_at = ? WHERE event_name IN ('app_entry', 'landing_view', 'triage_complete', 'micro_practice_done')",
            (d0,),
        )
        conn.execute(
            "UPDATE product_events SET created_at = ? WHERE event_name = 'pattern_map_viewed'",
            (d1,),
        )
        conn.execute(
            "UPDATE product_events SET created_at = ? WHERE event_name = 'workshop_step_completed'",
            (d7,),
        )
        conn.execute(
            "INSERT INTO checkins (id, user_id, card_id, completed, emotion_before, emotion_after, reflection, created_at) VALUES (?, ?, ?, 1, 7, 3, ?, ?)",
            ("chk-p2a03-1", "p2a03-parent", "three_second_pause", "secret parent diary text 13800138000", d0),
        )
        conn.commit()

    # 4. commercial_metrics_summary aggregates 7-node funnel, retention, avg_delta & suppresses small cells
    sys.path.insert(0, str(BACKEND / "scripts"))
    cms = importlib.import_module("commercial_metrics_summary")
    since_str = (now - timedelta(days=30)).strftime("%Y-%m-%d")
    cutoff = cms.since_cutoff_utc(since_str)
    with funnel_app.app_context(), database.get_connection() as conn:
        inputs = cms.load_inputs(conn, cutoff)
    summary = cms.build_metrics_summary(**inputs, since=since_str, excluded=set())
    assert summary["funnel_7_nodes"]["entry"]["users"] >= 1
    assert summary["funnel_7_nodes"]["triage_complete"]["users"] >= 1
    assert summary["funnel_7_nodes"]["micro_practice_done"]["users"] >= 1
    assert summary["funnel_7_nodes"]["auth_converted"]["users"] >= 1
    assert summary["funnel_7_nodes"]["retention_hook_set"]["users"] >= 1
    assert summary["funnel_7_nodes"]["pattern_map_viewed"]["users"] >= 1
    assert summary["funnel_7_nodes"]["workshop_step_completed"]["users"] >= 1
    assert summary["activation_rate"] == 1.0
    assert summary["micro_practice_completion_rate"] == 1.0
    assert summary["d1_retention"]["rate"] == 1.0
    assert summary["d7_retention"]["rate"] == 1.0
    assert summary["avg_delta"] == 4.0
    assert summary["privacy_min_n"] == 5
    # Single-user cells (< 5) MUST be suppressed
    ch_cells = summary["breakdowns"]["by_channel"]
    assert ch_cells and all(cell["status"] == "suppressed" and cell["count"] is None for cell in ch_cells.values())
    serialized = json.dumps(summary, ensure_ascii=False)
    for pii in ("p2a03-parent", anon_id, "13800138000", "secret parent diary"):
        assert pii not in serialized


def test_auth_consent_deadlock_cleared_and_guest_workshop_migration_node_vm():
    script = r"""
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { createRequire } = require("node:module");

const storage = new Map();
const navigations = [];
const tracked = [];
const wx = {
  getStorageSync: (k) => (storage.has(k) ? storage.get(k) : ""),
  setStorageSync: (k, v) => storage.set(k, JSON.parse(JSON.stringify(v))),
  removeStorageSync: (k) => storage.delete(k),
  showToast() {},
  showModal: (o) => o.success && o.success({ confirm: true }),
  getPrivacySetting: (o) => o.success && o.success({ needAuthorization: false }),
  navigateTo: (o) => navigations.push({ kind: "navigateTo", url: o.url }),
  redirectTo: (o) => navigations.push({ kind: "redirectTo", url: o.url }),
  switchTab: (o) => navigations.push({ kind: "switchTab", url: o.url }),
  reLaunch: (o) => navigations.push({ kind: "reLaunch", url: o.url }),
  login: (o) => o.success && o.success({ code: "wx-code-1" }),
};

function loadModule(rel, overrides = {}) {
  const filename = path.resolve("apps/miniprogram", rel);
  const nativeReq = createRequire(filename);
  const mod = { exports: {} };
  vm.runInNewContext(fs.readFileSync(filename, "utf8"), {
    module: mod, exports: mod.exports, wx, console, Date, Promise, setTimeout, clearTimeout,
    require(name) {
      if (overrides[name]) return overrides[name];
      if (name.endsWith("authGuard")) return authMod;
      return nativeReq(name);
    },
  }, { filename });
  return mod.exports;
}

const authMod = loadModule("utils/authGuard.js");
const scMod = loadModule("utils/serviceConsent.js");
const pfMod = loadModule("utils/perfectionismFlow.js");

function loadPage(rel, mockApi, extras = {}) {
  const filename = path.resolve("apps/miniprogram", rel);
  const nativeReq = createRequire(filename);
  let def;
  vm.runInNewContext(fs.readFileSync(filename, "utf8"), {
    wx, console, Date, Promise, setTimeout, clearTimeout,
    getApp: () => ({ refreshSessionFromStorage() {}, setAuthSession(t, u) { storage.set("auth_token", t); storage.set("auth_user", u); } }),
    Page: (d) => { def = d; },
    require(name) {
      if (name.endsWith("/services/api")) return { createSafeHomeApi: () => mockApi };
      if (name.endsWith("/utils/authGuard")) return authMod;
      if (name.endsWith("/utils/serviceConsent")) return scMod;
      if (name.endsWith("/utils/perfectionismFlow")) return pfMod;
      if (name.endsWith("/utils/uiTheme")) return { getUiTheme: () => "journal", getUiThemeClass: () => "theme-journal", THEME_MINIMAL: "minimal" };
      if (extras[name]) return extras[name];
      return nativeReq(name);
    },
  }, { filename });
  const page = { ...def, data: JSON.parse(JSON.stringify(def.data || {})) };
  page.setData = (p, cb) => { Object.assign(page.data, p); if (cb) cb(); };
  return page;
}

(async () => {
  // 1. serviceConsent: unsigned without local notice throws dead-end error; signed session auto-accepts!
  const consentApi = {
    listConsentRecords: async () => ({
      items: [{ consent_type: "service_data", agreed: true, event_version: 1, consent_version: scMod.VERSION, purpose: "diary_record" }],
    }),
    createConsent: async () => ({ ok: true }),
  };
  const dummyPage = { setData() {} };
  let threwUnsigned = false;
  try { await scMod.ensureServiceConsent(dummyPage, consentApi, "diary"); } catch (e) { threwUnsigned = e.message.includes("返回首页阅读隐私"); }
  assert.equal(threwUnsigned, true, "Unsigned user without local notice must still be prompted");

  storage.set("auth_token", "tok-alice");
  storage.set("auth_user", { id: "alice", role: "parent" });
  storage.delete("safehome_privacy_notice_seen");
  const okSigned = await scMod.ensureServiceConsent(dummyPage, consentApi, "diary");
  assert.equal(okSigned, true);
  assert.equal(scMod.hasLocalNotice(), true, "Signed session must auto-accept local notice and clear deadlock");

  // 2. perfectionismFlow: zero fake seeds & guest workshop records migrate cleanly on login without leaking to bob
  storage.clear();
  assert.equal(pfMod.loadPracticeLogs().length, 0, "Fresh guest must NOT see fake 11 月 18 日 seeds");
  pfMod.appendPracticeLog({ kind: "experiment", title: "游客真实尝试", worryScore: 6, worryText: "怕出错" });
  pfMod.saveRefereeRewrite({ thought: "游客苛责", volume: 3, reply: "先缓一缓" });
  assert.equal(pfMod.hasGuestPerfectionismData(), true);

  // 3. Login with redirectUrl: accepts local notice, migrates guest workshop state, emits auth_converted, SKIPS profile sheet!
  let pulledCloud = 0;
  const loginApi = {
    getAuthCapabilities: async () => ({ wechat_login_enabled: true, wechat_phone_login_enabled: false }),
    wechatLogin: async () => ({
      token: "tok-alice-2",
      user: { id: "alice", role: "parent", nickname: "微信用户" },
      profile_needs_completion: true,
    }),
    trackProductEvent: async (name, props) => { tracked.push({ name, props }); return {}; },
    getPerfectionismState: async () => ({ state: {}, version: 0 }),
    savePerfectionismState: async (state, v) => { pulledCloud += 1; return { state, version: v + 1 }; },
  };
  const loginPage = loadPage("subpackages/tools/pages/login/index.js", loginApi);
  loginPage.onLoad({ redirect: encodeURIComponent("/pages/weekly-report/index?tab=pattern") });
  loginPage.setData({ agreed: true });
  await loginPage.submitWechatLogin();
  for (let i = 0; i < 30; i += 1) await Promise.resolve();

  assert.equal(scMod.hasLocalNotice(), true, "Login must call acceptLocalNotice()");
  assert.equal(loginPage.data.profileSheetVisible, false, "Login with redirectUrl must skip wechat-profile-sheet");
  assert.ok(navigations.some((n) => n.url.includes("/pages/weekly-report/index?tab=pattern")));
  assert.ok(tracked.some((e) => e.name === "auth_converted" && e.props.auth_method === "wechat" && e.props.had_guest_practice === true));

  // Verify alice received guest workshop data, guest keys were wiped, and bob sees nothing
  assert.equal(pfMod.loadPracticeLogs().length, 1);
  assert.equal(pfMod.loadPracticeLogs()[0].title, "游客真实尝试");
  assert.equal(pfMod.loadRefereeRewrites().length, 1);
  assert.equal(pfMod.hasGuestPerfectionismData(), false, "Guest keys must be cleared after migration");
  assert.ok(pulledCloud >= 1, "Migrated guest state should trigger cloud sync");

  storage.set("auth_token", "tok-bob");
  storage.set("auth_user", { id: "bob", role: "parent" });
  assert.equal(pfMod.loadPracticeLogs().length, 0, "Bob must NOT see Alice's migrated guest data");
  console.log("OK_AUTH_MIGRATION");
})().catch((e) => { console.error(e); process.exit(1); });
"""
    assert "OK_AUTH_MIGRATION" in _run_node(script)


def test_home_friction_zero_modal_previews_hooks_and_subscribe_node_vm():
    script = r"""
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { createRequire } = require("node:module");

const storage = new Map();
const scrolls = [];
const navigations = [];
const modals = [];
const toasts = [];
const subscribed = [];
const savedConsent = [];
const checkins = [];
const thermometers = [];
const tracked = [];

const wx = {
  getStorageSync: (k) => (storage.has(k) ? storage.get(k) : ""),
  setStorageSync: (k, v) => storage.set(k, JSON.parse(JSON.stringify(v))),
  removeStorageSync: (k) => storage.delete(k),
  pageScrollTo: (o) => scrolls.push(o),
  navigateTo: (o) => navigations.push(o.url),
  redirectTo: (o) => navigations.push(o.url),
  switchTab: (o) => navigations.push(o.url),
  showModal: (o) => { modals.push(o); o.success && o.success({ confirm: true }); },
  showToast: (o) => toasts.push(o),
  requestSubscribeMessage: (o) => { subscribed.push(o.tmplIds); o.success && o.success({ [o.tmplIds[0]]: "accept" }); },
};

const auth = {
  getAuthUser: () => storage.get("auth_user") || null,
  isLoggedIn: () => Boolean(storage.get("auth_token")),
  captureAuthSession: () => ({ userId: String((storage.get("auth_user") || {}).id || ""), token: storage.get("auth_token") || "" }),
  isCurrentAuthSession: (s) => Boolean(s) && s.userId === String((storage.get("auth_user") || {}).id || "") && s.token === (storage.get("auth_token") || ""),
};

let notifConfig = { available: true, template_id: "tmpl-gentle-001" };
let getCardDetailCalls = 0;
const api = {
  getHomeBootstrap: async () => ({
    pattern_progress: { record_count: 2 },
    card_previews: {
      three_second_pause: { id: "three_second_pause", title: "三秒暂停", user_facing_title: "先停三秒稳一稳", steps: ["吐一口长气", "松开肩膀", "低半度开口"] },
    },
  }),
  getCardDetail: async (id) => { getCardDetailCalls += 1; return { id, title: "完整版三秒暂停", steps: ["完整一步", "完整二步", "完整三步"] }; },
  createCheckin: async (p) => { checkins.push(p); return { id: "chk-1" }; },
  createEmotionThermometer: async (p) => { thermometers.push(p); return {}; },
  trackProductEvent: async (name, props) => { tracked.push({ name, props }); return {}; },
  getNotificationConfig: async () => notifConfig,
  saveNotificationConsent: async (p) => { savedConsent.push(p); return {}; },
};

const pfFile = path.resolve("apps/miniprogram/utils/perfectionismFlow.js");
const pfMod = { exports: {} };
vm.runInNewContext(fs.readFileSync(pfFile, "utf8"), { module: pfMod, exports: pfMod.exports, wx, Date, require: () => auth }, { filename: pfFile });
const pf = pfMod.exports;

const scFile = path.resolve("apps/miniprogram/utils/serviceConsent.js");
const scMod = { exports: {} };
vm.runInNewContext(fs.readFileSync(scFile, "utf8"), { module: scMod, exports: scMod.exports, wx, Date, require: () => auth }, { filename: scFile });
const sc = scMod.exports;

// Fixed night time (22:15) to verify nighttime bedtime shortcut
class NightDate extends Date {
  constructor(...args) { super(...(args.length ? args : ["2026-12-13T22:15:00+08:00"])); }
  getHours() { return 22; }
}

const timers = new Map();
let tid = 0;
const homeFile = path.resolve("apps/miniprogram/pages/home/index.js");
const nativeReq = createRequire(homeFile);
let def;
vm.runInNewContext(fs.readFileSync(homeFile, "utf8"), {
  wx, console, Date: NightDate, Promise,
  setTimeout: (fn) => { const id = ++tid; timers.set(id, fn); return id; },
  clearTimeout: (id) => timers.delete(id),
  Page: (d) => { def = d; },
  require(name) {
    if (name.endsWith("/services/api")) return { createSafeHomeApi: () => api };
    if (name.endsWith("/utils/authGuard")) return auth;
    if (name.endsWith("/utils/serviceConsent")) return sc;
    if (name.endsWith("/utils/perfectionismFlow")) return pf;
    if (name.endsWith("/utils/safetyState")) return { getEngineState: () => ({}), applyRiskAssessment() {}, isCommerceSuppressed: () => false };
    if (name.endsWith("/utils/greeting")) return { buildGreeting: () => ({ greeting: "晚上好", dateText: "12月13日" }) };
    if (name.endsWith("/utils/nav-metrics")) return { navMetrics: () => ({ navBottom: 88 }) };
    return nativeReq(name);
  },
}, { filename: homeFile });

const page = { ...def, data: JSON.parse(JSON.stringify(def.data || {})) };
page.setData = (p, cb) => { Object.assign(page.data, p); if (cb) cb(); };
const settle = async () => { for (let i = 0; i < 30; i += 1) await Promise.resolve(); };

(async () => {
  // Seed an If-Then anchor for logged-in alice & open home
  storage.set("auth_token", "tok-alice");
  storage.set("auth_user", { id: "alice", role: "parent" });
  pf.saveIfThenAnchor({ trigger: "九点催作业绷紧", action: "先退半步慢呼气" });

  page.onLoad();
  page.onShow();
  await settle();
  assert.equal(page.data.privacyNoticeVisible, true);
  assert.equal(page.data.homeSpecialtyCard.url, "/subpackages/workshops/pages/workshop-hub/index?workshop=bedtime");
  assert.ok(page.data.homeAnchorEcho && page.data.homeAnchorEcho.includes("九点催作业绷紧"));
  assert.ok(page.data.homeProgressLink && page.data.homeProgressLink.includes("已记 2 次"));

  // 1. Clicking scene auto-dismisses privacy bar & scrolls smoothly to Step 2
  page.selectCluster({ currentTarget: { dataset: { id: "CL-01" } } });
  assert.equal(page.data.privacyNoticeVisible, false);
  assert.equal(sc.hasLocalNotice(), true);
  assert.ok(scrolls.some((s) => s.selector === "#home-step-2"));

  // 2. loadCard uses bootstrap card_previews immediately (no "正在准备这张小卡" flicker)
  page.loadCard("three_second_pause", page.currentCluster(), {}, false);
  assert.equal(page.data.card.title, "先停三秒稳一稳");
  assert.equal(page.data.card.steps[0], "吐一口长气");
  assert.equal(page.data.card.loading, false);
  await settle();
  assert.ok(getCardDetailCalls >= 1);

  // 3. Temperature commit fires triage_complete with ZERO thermometer ambush & ZERO wx.showModal
  page.onTempCommit({ detail: { value: 6 } });
  for (const [id, fn] of [...timers]) { timers.delete(id); fn(); }
  await settle();
  assert.equal(thermometers.length, 0);
  assert.equal(modals.length, 0);
  assert.ok(tracked.some((e) => e.name === "triage_complete" && e.props.temp_band === "mid"));

  // 4. onRecordAfter writes single unified checkin + emits micro_practice_done(down_3plus)
  page.onRecordAfter({ detail: { value: 2 } });
  await settle();
  assert.equal(checkins.length, 1);
  assert.equal(checkins[0].completed, true);
  assert.equal(checkins[0].emotion_before, 6);
  assert.equal(checkins[0].emotion_after, 2);
  assert.ok(tracked.some((e) => e.name === "micro_practice_done" && e.props.delta_bucket === "down_3plus"));

  // 5. Real WeChat single-time subscribe message when configured, honest fallback when not
  await page.onReminderToggle({ detail: { value: true } });
  await settle();
  assert.equal(subscribed.length, 1);
  assert.equal(subscribed[0][0], "tmpl-gentle-001");
  assert.equal(savedConsent.length, 1);
  assert.ok(tracked.some((e) => e.name === "retention_hook_set" && e.props.hook_type === "wechat_reminder"));

  notifConfig = { available: false, template_id: "" };
  toasts.length = 0;
  await page.onReminderToggle({ detail: { value: true } });
  await settle();
  assert.ok(toasts.some((t) => t.title === "下次打开小程序时提醒"));

  // 6. openWeeklyReport routes to ?tab=pattern
  navigations.length = 0;
  page.openWeeklyReport();
  assert.equal(navigations[0], "/pages/weekly-report/index?tab=pattern");
  console.log("OK_HOME_P2A03");
})().catch((e) => { console.error(e); process.exit(1); });
"""
    assert "OK_HOME_P2A03" in _run_node(script)


def test_seven_pages_friction_plan_mapping_and_channel_node_vm():
    script = r"""
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { createRequire } = require("node:module");

const storage = new Map();
const navigations = [];
const scrolls = [];
const tracked = [];
const wx = {
  getStorageSync: (k) => (storage.has(k) ? storage.get(k) : ""),
  setStorageSync: (k, v) => storage.set(k, JSON.parse(JSON.stringify(v))),
  removeStorageSync: (k) => storage.delete(k),
  showToast() {},
  vibrateShort() {},
  setNavigationBarTitle() {},
  pageScrollTo: (o) => scrolls.push(o),
  navigateTo: (o) => navigations.push({ kind: "navigateTo", url: o.url }),
  redirectTo: (o) => navigations.push({ kind: "redirectTo", url: o.url }),
  switchTab: (o) => navigations.push({ kind: "switchTab", url: o.url }),
  reLaunch: (o) => navigations.push({ kind: "reLaunch", url: o.url }),
};
const auth = {
  getAuthUser: () => storage.get("auth_user") || { id: "u1", role: "parent" },
  isLoggedIn: () => Boolean(storage.get("auth_token")),
  requireLogin: () => true,
  captureAuthSession: () => ({ userId: String((storage.get("auth_user") || {}).id || "u1"), token: storage.get("auth_token") || "tok1" }),
  isCurrentAuthSession: () => true,
};
storage.set("auth_token", "tok1");
storage.set("auth_user", { id: "u1", role: "parent" });

const pfFile = path.resolve("apps/miniprogram/utils/perfectionismFlow.js");
const pfMod = { exports: {} };
vm.runInNewContext(fs.readFileSync(pfFile, "utf8"), { module: pfMod, exports: pfMod.exports, wx, Date, require: () => auth }, { filename: pfFile });
const pf = pfMod.exports;

let mockApi = {};
function loadPage(rel) {
  const filename = path.resolve("apps/miniprogram", rel);
  const nativeReq = createRequire(filename);
  let def;
  vm.runInNewContext(fs.readFileSync(filename, "utf8"), {
    wx, console, Date, Promise, setTimeout, clearTimeout, Math, Number, String, Array, Object, Set, JSON, encodeURIComponent, decodeURIComponent,
    Page: (d) => { def = d; },
    require(name) {
      if (name.endsWith("/services/api")) return { createSafeHomeApi: () => mockApi };
      if (name.endsWith("/utils/authGuard")) return auth;
      if (name.endsWith("/utils/perfectionismFlow")) return pf;
      if (name.endsWith("/utils/safetyState")) return { applyRiskAssessment() {}, getEngineState: () => ({}), isCommerceSuppressed: () => false, subscribe: () => () => {} };
      if (name.endsWith("/utils/uiTheme")) return { getUiTheme: () => "journal", getUiThemeClass: () => "theme-journal", THEME_MINIMAL: "minimal" };
      if (name.endsWith("/utils/serviceConsent")) return { beginServiceEntry: (p, _a, _f, q) => { p.setData({ serviceReady: true }); return p.loadAfterConsent ? p.loadAfterConsent(q) : true; }, ensureServiceConsent: async () => ({ agreed: true }), finishServiceConsent() {} };
      if (name.endsWith("/utils/resilientForm")) return { createResilientForm: () => ({ restore: () => null, flush: () => ({ saveStatus: "已保存" }), schedule() {}, clear() {}, getSubmissionId: () => "sub-1" }) };
      if (name.endsWith("/utils/commerce")) return { getPlatform: () => "android" };
      return nativeReq(name);
    },
  }, { filename });
  const page = { ...def, data: JSON.parse(JSON.stringify(def.data || {})) };
  page.setData = (p, cb) => { Object.assign(page.data, p); if (cb) cb(); };
  return page;
}
const settle = async () => { for (let i = 0; i < 30; i += 1) await Promise.resolve(); };

(async () => {
  // 1. channel.js: anonymous natural cold start reports daily-idempotent app_entry(channel=miniprogram)
  storage.delete("auth_token");
  storage.delete("auth_user");
  const chFile = path.resolve("apps/miniprogram/utils/channel.js");
  const chMod = { exports: {} };
  vm.runInNewContext(fs.readFileSync(chFile, "utf8"), {
    module: chMod, exports: chMod.exports, wx, Date,
    require(n) {
      if (n.endsWith("authGuard")) return auth;
      if (n.endsWith("userIdentity")) return { getAnonymousUserId: () => "anon-cold-1" };
      return require(n);
    },
  }, { filename: chFile });
  const chEvents = [];
  const chApi = { trackProductEvent: (name, props, cid) => { chEvents.push({ name, props, cid }); return Promise.resolve(); } };
  chMod.exports.rememberChannel(chMod.exports.parseChannel({}));
  await chMod.exports.flushChannelEvent(chApi);
  await chMod.exports.flushChannelEvent(chApi); // same-day idempotent
  assert.equal(chEvents.length, 1);
  assert.equal(chEvents[0].name, "app_entry");
  assert.equal(chEvents[0].props.channel, "miniprogram");
  assert.equal(chEvents[0].props.is_logged_in, false);

  storage.set("auth_token", "tok1");
  storage.set("auth_user", { id: "u1", role: "parent" });

  // 2. personalized-plan: openPracticeLog maps all 10 workshops accurately (repair->repair, phrases/compare/handoff)
  mockApi = { trackProductEvent: async (n, p) => { tracked.push({ n, p }); } };
  const plan = loadPage("subpackages/tools/pages/personalized-plan/index.js");
  for (const [kind, expectedWs] of [["repair", "repair"], ["phrases", "phrases"], ["compare", "compare"], ["handoff", "handoff"], ["referee", "referee"]]) {
    navigations.length = 0;
    plan.openPracticeLog({ currentTarget: { dataset: { kind } } });
    assert.equal(navigations[0].url, `/subpackages/workshops/pages/workshop-hub/index?workshop=${expectedWs}`);
  }
  navigations.length = 0;
  plan.openBedtimeClosure();
  assert.equal(navigations[0].url, "/pages/training-card/index?mode=perfectionism&workshop=bedtime");

  // 3. weekly-report: 1-2 records auto-switches deepWindowDays to 7 + emits pattern_map_viewed + anchor CTA
  const deepCalls = [];
  mockApi = {
    getWeeklyReport: async () => ({ summary: { record_count: 2 }, highlights: [], suggestions: [] }),
    getDeepReportPreview: async ({ window_days }) => {
      deepCalls.push(window_days);
      return { eligible: false, record_count: 2, remaining_records: 1, stage: "quick_trend" };
    },
    getLatestDeepReport: async () => null,
    trackProductEvent: async (n, p) => { tracked.push({ n, p }); },
  };
  const wr = loadPage("pages/weekly-report/index.js");
  wr.onLoad({ tab: "pattern" });
  await settle();
  assert.equal(wr.data.deepWindowDays, 7, "1-2 records must auto-switch to 7d quick trend");
  assert.deepEqual(deepCalls, [30, 7]);
  assert.ok(tracked.some((e) => e.n === "pattern_map_viewed" && String(e.p.window_days) === "7"));
  navigations.length = 0;
  wr.openNextWeekAnchor();
  assert.equal(navigations[0].url, "/subpackages/tools/pages/personalized-plan/index?tab=rhythm");

  // 4. thermometer: 0 today + >0 in 7d auto-switches range to 7d
  mockApi = {
    getThermometerAnchors: async () => ({ items: [] }),
    getEmotionThermometerDay: async () => ({ items: [], summary: { count: 0 } }),
    getEmotionThermometerTrend: async ({ range }) => ({
      items: range === "today" ? [] : [{ id: "t1", intensity_level: 5, scene_label: "睡前拉锯", created_at: "2026-12-12T20:00:00Z" }],
      summary: { count: range === "today" ? 0 : 1, avg_intensity: 5, max_intensity: 5 },
      points: range === "today" ? [] : [{ date: "2026-12-12", avg_intensity: 5, count: 1 }],
    }),
  };
  const thermo = loadPage("pages/thermometer/index.js");
  thermo.onLoad({});
  await settle();
  assert.equal(thermo.data.activeRange, "7d", "0 today with 7d history must auto-switch to 7d");
  assert.equal(thermo.data.recentRecords.length, 1);

  // 5. diary-form: accepts scene param, allows short 8-char entry without <12 hard block, scrolls to feedback
  const createdDiaries = [];
  mockApi = {
    listDiaries: async () => ({ items: [] }),
    createDiary: async (p) => { createdDiaries.push(p); return { id: "d1", risk_level: "low", feedback: { empathy: "看见你了", next_say: "今晚先缓一缓" } }; },
  };
  const df = loadPage("pages/diary-form/index.js");
  df.onLoad({ intensity: "4", scene: encodeURIComponent("作业催促") });
  await settle();
  assert.equal(df.data.selectedScene || df.data.customScene, "作业催促");
  df.setData({ eventDescription: "今晚又有点急了", parentEmotions: [], childReaction: "" });
  scrolls.length = 0;
  await df.submitDiary();
  assert.equal(createdDiaries.length, 1, "Short 7-char diary in free mode must be accepted");
  assert.ok(scrolls.some((s) => s.selector === "#diary-feedback-card"));

  // 6. feedback-result: save next_say as anchor + weekly-report exit
  tracked.length = 0;
  mockApi = {
    generateFeedback: async () => ({
      id: "d1", scene: "作业催促", risk_level: "low",
      structured_feedback: { empathy: "很辛苦", next_say: "我们先停三秒再看这一题" },
      feedback: { empathy: "很辛苦", next_say: "我们先停三秒再看这一题" },
      emotion_overview: { scene: "作业催促", parent_emotion: "烦躁", intensity: 5 },
    }),
    listCards: async () => ({ items: [] }),
    trackProductEvent: async (n, p) => { tracked.push({ n, p }); },
  };
  const fr = loadPage("pages/feedback-result/index.js");
  fr.onLoad({ diary_id: "d1" });
  await settle();
  fr.saveNextSayAsAnchor();
  assert.equal(fr.data.anchorSaved, true);
  assert.ok(pf.loadIfThenAnchors().some((a) => a.action.includes("先停三秒")));
  assert.ok(tracked.some((e) => e.n === "retention_hook_set" && e.p.source === "feedback_result"));
  navigations.length = 0;
  fr.openWeeklyReport();
  assert.equal(navigations[0].url, "/pages/weekly-report/index?tab=pattern");

  // 7. checkin: emits micro_practice_done, goHome uses switchTab, openWeeklyReport works
  tracked.length = 0;
  mockApi = {
    listCards: async () => ({ items: [{ id: "three_second_pause", title: "三秒暂停" }] }),
    createCheckin: async () => ({ id: "c1" }),
    trackProductEvent: async (n, p) => { tracked.push({ n, p }); },
  };
  const ck = loadPage("subpackages/tools/pages/checkin/index.js");
  ck.onLoad({ card_id: "three_second_pause", title: "三秒暂停" });
  await settle();
  ck.setData({ beforeSet: true, emotionBefore: 7, afterSet: true, emotionAfter: 3 });
  await ck.submitCheckin();
  assert.ok(tracked.some((e) => e.n === "micro_practice_done" && e.p.source === "checkin" && e.p.delta_bucket === "down_3plus"));
  navigations.length = 0;
  ck.goHome();
  assert.equal(navigations[0].kind, "switchTab");
  assert.equal(navigations[0].url, "/pages/home/index");
  ck.openWeeklyReport();
  assert.equal(navigations[1].url, "/pages/weekly-report/index?tab=pattern");

  // 8. task-detail: single card uses getCardDetail, finishPractice does NOT re-call listCards, onHide keeps progress
  let detailCalls = 0, listCalls = 0;
  mockApi = {
    getCardDetail: async (id) => { detailCalls += 1; return { id, title: "三秒暂停", steps: ["一步", "二步"] }; },
    listCards: async () => { listCalls += 1; return { items: [{ id: "three_second_pause", title: "三秒暂停", steps: ["一步"] }] }; },
  };
  const td = loadPage("pages/task-detail/index.js");
  td.onLoad({ card_id: "three_second_pause" });
  await td.onShow();
  assert.equal(detailCalls, 1);
  assert.equal(listCalls, 0);
  td.setData({ reflection: "留下的想法", stepCheckedMap: { 0: true } });
  td.onHide();
  assert.equal(td.data.reflection, "留下的想法", "onHide must preserve reflection");
  assert.equal(td.data.stepCheckedMap[0], true, "onHide must preserve stepCheckedMap");
  assert.ok(td.data.task && td.data.task.cardId === "three_second_pause", "onHide must preserve task");
  await td.finishPractice();
  assert.equal(listCalls, 0, "finishPractice must not redundantly call listCards");

  // 9. goal-setting: empty smartGoal auto-adopts ifThenDraft + emits retention_hook_set
  tracked.length = 0;
  const savedGoals = [];
  mockApi = {
    getCurrentGoal: async () => null,
    listGoals: async () => ({ items: [] }),
    createGoal: async (p) => { savedGoals.push(p); return { id: "g-1", ...p, risk_level: "low" }; },
    saveGoal: async (p) => { savedGoals.push(p); return { id: "g-1", ...p, risk_level: "low" }; },
    trackProductEvent: async (n, p) => { tracked.push({ n, p }); },
  };
  const gs = loadPage("subpackages/tools/pages/goal-setting/index.js");
  gs.onLoad({});
  await settle();
  gs.setData({ smartGoal: "", ifThenDraft: "如果九点作业卡壳，我就先停三秒慢呼气" });
  await gs.submitGoal();
  assert.equal(savedGoals.length, 1);
  assert.equal(savedGoals[0].smart_goal, "如果九点作业卡壳，我就先停三秒慢呼气");
  assert.ok(tracked.some((e) => e.n === "retention_hook_set" && e.p.hook_type === "goal_set"));

  console.log("OK_SEVEN_PAGES");
})().catch((e) => { console.error(e); process.exit(1); });
"""
    assert "OK_SEVEN_PAGES" in _run_node(script)


def test_workshop_hub_lazy_load_ladder_and_guest_sync_node_vm():
    script = r"""
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { createRequire } = require("node:module");

const storage = new Map();
const scrolls = [];
const navigations = [];
const tracked = [];
let phraseCalls = 0, diaryCalls = 0;

const wx = {
  getStorageSync: (k) => (storage.has(k) ? storage.get(k) : ""),
  setStorageSync: (k, v) => storage.set(k, JSON.parse(JSON.stringify(v))),
  removeStorageSync: (k) => storage.delete(k),
  showToast() {},
  vibrateShort() {},
  setNavigationBarTitle() {},
  pageScrollTo: (o) => scrolls.push(o),
  navigateTo: (o) => navigations.push(o.url),
  redirectTo: (o) => navigations.push(o.url),
  getAccountInfoSync: () => ({ miniProgram: { envVersion: "develop" } }),
};
const auth = {
  getAuthUser: () => storage.get("auth_user") || null,
  isLoggedIn: () => Boolean(storage.get("auth_token")),
  captureAuthSession: () => ({ userId: String((storage.get("auth_user") || {}).id || ""), token: storage.get("auth_token") || "" }),
  isCurrentAuthSession: (s) => Boolean(s) && s.userId === String((storage.get("auth_user") || {}).id || "") && s.token === (storage.get("auth_token") || ""),
};
const api = {
  getPhraseLibrary: async () => { phraseCalls += 1; return { scenes: ["作业拖延"], phrases: [], swaps: [], parent_voices: [] }; },
  listDiaries: async () => { diaryCalls += 1; return { items: [{ id: "d1", scene: "作业拖延", event_description: "催作业急了" }] }; },
  getPerfectionismState: async () => ({ state: {}, version: 0 }),
  savePerfectionismState: async (state, v) => ({ state, version: v + 1 }),
  evaluateWritingFeedback: async () => ({ feedback: { quote: "", mirror: "看见了", effort: "很用心", microStep: "留余地" } }),
  trackProductEvent: async (n, p) => { tracked.push({ n, p }); return {}; },
};
const pfFile = path.resolve("apps/miniprogram/utils/perfectionismFlow.js");
const pfMod = { exports: {} };
vm.runInNewContext(fs.readFileSync(pfFile, "utf8"), { module: pfMod, exports: pfMod.exports, wx, Date, require: () => auth }, { filename: pfFile });

const hubFile = path.resolve("apps/miniprogram/subpackages/workshops/pages/workshop-hub/index.js");
const nativeReq = createRequire(hubFile);
let def;
vm.runInNewContext(fs.readFileSync(hubFile, "utf8"), {
  wx, console, Date, Promise, setTimeout, clearTimeout, setInterval, clearInterval,
  Page: (d) => { def = d; },
  require(name) {
    if (name.endsWith("/services/api")) return { createSafeHomeApi: () => api };
    if (name.endsWith("/utils/authGuard")) return auth;
    if (name.endsWith("/utils/perfectionismFlow")) return pfMod.exports;
    if (name.endsWith("/utils/safetyState")) return { applyRiskAssessment() {}, getEngineState: () => ({}), isCommerceSuppressed: () => false };
    if (name.endsWith("/utils/uiTheme")) return { getUiTheme: () => "journal", getUiThemeClass: () => "theme-journal", THEME_MINIMAL: "minimal" };
    if (name.endsWith("/utils/companionGuides")) return {
      fetchWorkshopVideoUrl: async () => "",
      requestWritingFeedback: async () => ({ feedback: { quote: "", mirror: "看见了", effort: "很用心", microStep: "留余地" }, boundaryNote: "" }),
      createGentleSpeaker: () => ({ play() {}, stop() {} }),
      evaluateWritingAndBuildFeedback: () => ({ feedback: { quote: "", mirror: "看见了", effort: "很用心", microStep: "留余地" } }),
    };
    return nativeReq(name);
  },
}, { filename: hubFile });

const page = { ...def, data: JSON.parse(JSON.stringify(def.data || {})) };
page.setData = (p, cb) => { Object.assign(page.data, p); if (cb) cb(); };
const settle = async () => { for (let i = 0; i < 30; i += 1) await Promise.resolve(); };

(async () => {
  // Guest opens referee -> ZERO phraseLibrary or diary API calls!
  page.onLoad({ workshop: "referee", tier: "l1" });
  await settle();
  assert.equal(phraseCalls, 0, "Entering referee must NOT call getPhraseLibrary");
  assert.equal(diaryCalls, 0, "Entering referee must NOT call listDiaries");

  // Save L1 -> scrolls to feedback card, emits workshop_step_completed, shows L2 next CTA
  scrolls.length = 0;
  tracked.length = 0;
  page.toggleExternalizeThought();
  await page.submitCurrentWorkshop();
  assert.ok(scrolls.some((s) => s.selector === "#workshop-feedback-card"));
  assert.ok(tracked.some((e) => e.n === "workshop_step_completed" && e.p.workshop_key === "referee" && e.p.tier === "l1"));

  // Switch to phrases -> lazy-loads phrase library
  page.switchWorkshop({ currentTarget: { dataset: { workshop: "phrases" } } });
  await settle();
  assert.equal(phraseCalls, 1, "Switching to phrases must lazy-load getPhraseLibrary");

  // WXML checks for L1->L2->L3 ladder CTA, L3 empty CTA, footer links, and guest cloud sync CTA
  const wxml = fs.readFileSync(path.resolve("apps/miniprogram/subpackages/workshops/pages/workshop-hub/index.wxml"), "utf8");
  assert.ok(wxml.includes("workshop-feedback-card"));
  assert.ok(wxml.includes("先做一次入门（约 3 分钟）"));
  assert.ok(wxml.includes("登录后同步到云端"));
  assert.ok(wxml.includes("查看模式图谱"));

  page.onUnload();
  console.log("OK_WORKSHOP_HUB");
})().catch((e) => { console.error(e); process.exit(1); });
"""
    assert "OK_WORKSHOP_HUB" in _run_node(script)


def test_p2a_03_static_guardrails_budget_and_pure_lf():
    # 1. training-card intact & < 1,050 lines
    tc_lines = len((MP / "pages" / "training-card" / "index.js").read_text(encoding="utf-8").splitlines())
    assert tc_lines < 1050

    # 2. Main package budget strictly <= 1,450,000 B via official release gate
    gate = subprocess.run(
        [sys.executable, "-B", str(BACKEND / "scripts" / "check_miniprogram_release_gate.py"), "--max-main-bytes", "1450001"],
        cwd=str(ROOT),
        capture_output=True,
        text=True,
        encoding="utf-8",
        check=False,
    )
    assert gate.returncode == 0, gate.stdout + gate.stderr
    payload = json.loads(gate.stdout)
    assert payload["ok"] is True
    assert payload["packages"]["main"]["bytes"] <= 1_450_000

    # 3. No streaks / red dots / badges / AI diagnosis introduced in modified WXML/JS
    forbidden_tokens = ("打卡连胜", "连续打卡", "连胜天数", "排行榜", "AI诊断", "AI 诊断")
    for rel in (
        "pages/home/index.wxml",
        "pages/home/index.js",
        "components/micro-action-card/index.wxml",
        "subpackages/workshops/pages/workshop-hub/index.wxml",
        "pages/weekly-report/index.wxml",
        "pages/feedback-result/index.wxml",
    ):
        raw = (MP / rel).read_bytes()
        assert b"\r" not in raw, f"CRLF detected in {rel}"
        txt = raw.decode("utf-8")
        for bad in forbidden_tokens:
            assert bad not in txt, f"Forbidden token {bad!r} in {rel}"
