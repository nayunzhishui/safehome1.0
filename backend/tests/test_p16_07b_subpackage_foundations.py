# Author: Antigravity | Date: 2026-12-13 | Tool created by Antigravity
"""P16-07b subpackage daily foundation regression tests.

Covers runtime Node VM behavior and static anti-slop / design-token redlines for:
1. subpackages/tools/pages/checkin (card prompts & tap-to-append reflection chips)
2. subpackages/tools/pages/training-history (summary, effective cards, local timezone, logout clear)
3. subpackages/ta/pages/therapeutic-assessment-issue (self_check snapshots, cloud merge, diff, deep_report compat)
4. subpackages/ta/pages/therapeutic-assessment-quality (Astra W20b: guard withdraw when feedback_id missing)
5. subpackages/staff/pages/supervision (title, starter chips, privacy hint, local timezone, withdrawn copy)
"""

from __future__ import annotations

import json
import os
from pathlib import Path
import re
import subprocess
import sys


ROOT = Path(__file__).resolve().parents[2]
BACKEND = ROOT / "backend"
MINIPROGRAM = ROOT / "apps" / "miniprogram"

if str(BACKEND) not in sys.path:
    sys.path.insert(0, str(BACKEND))

TARGET_MINIPROGRAM_FILES = [
    "subpackages/tools/pages/checkin/index.js",
    "subpackages/tools/pages/checkin/index.wxml",
    "subpackages/tools/pages/checkin/index.wxss",
    "subpackages/tools/pages/training-history/index.js",
    "subpackages/tools/pages/training-history/index.wxml",
    "subpackages/tools/pages/training-history/index.wxss",
    "subpackages/ta/pages/therapeutic-assessment-issue/index.js",
    "subpackages/ta/pages/therapeutic-assessment-issue/index.wxml",
    "subpackages/ta/pages/therapeutic-assessment-issue/index.wxss",
    "subpackages/ta/pages/therapeutic-assessment-quality/index.js",
    "subpackages/ta/pages/therapeutic-assessment-quality/index.wxml",
    "subpackages/ta/pages/therapeutic-assessment-quality/index.wxss",
    "subpackages/staff/pages/supervision/index.js",
    "subpackages/staff/pages/supervision/index.wxml",
    "subpackages/staff/pages/supervision/index.wxss",
    "subpackages/staff/pages/supervision/index.json",
]


def _run_node(script: str) -> str:
    env = {**os.environ, "TZ": "Asia/Shanghai"}
    result = subprocess.run(
        ["node", "-e", script],
        cwd=ROOT,
        env=env,
        capture_output=True,
        text=True,
        encoding="utf-8",
        timeout=30,
    )
    assert result.returncode == 0, result.stdout + "\n" + result.stderr
    return result.stdout


def test_p16_07b_01_checkin_prompts_and_resilient_submission_runtime():
    script = r"""
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { createRequire } = require("node:module");

const pagePath = path.resolve("apps/miniprogram/subpackages/tools/pages/checkin/index.js");
const nativeReq = createRequire(pagePath);

const flushMicrotasks = () => new Promise((resolve) => setImmediate(resolve));

(async () => {
  const storage = {
    auth_user: { id: "u-checkin-1", role: "parent" },
    "safehome:selectedTrainingCard": { id: "emotion_naming", title: "先命名情绪" },
  };
  const toasts = [];
  const createdPayloads = [];
  let listCardsMode = "ok";
  let listCardsCalls = 0;
  let draftScheduleCount = 0;

  const mockApi = {
    listCards: async () => {
      listCardsCalls += 1;
      if (listCardsMode === "fail") throw new Error("network down");
      return {
        items: [
          {
            id: "emotion_naming",
            user_facing_title: "先命名情绪",
            before_note_prompt: "  开始前 · 给此刻心里的紧绷打个分（0–10 分） ",
            after_note_prompt: "结束后 · 记下叫出感受词后身体有没有松一点",
            reflection_questions: [
              "压在火气底下的感受更接近着急 · 担心，还是疲惫？",
              "叫出那个词后，开口时的音量有没有放轻一点？",
              "留出退路后，对方的防备有没有少一点？",
              "第四条应当被截断，不展示",
            ],
          },
        ],
      };
    },
    createCheckin: async (payload) => {
      createdPayloads.push(payload);
      return { id: "chk-1" };
    },
  };

  const wx = {
    getStorageSync: (k) => (k in storage ? storage[k] : ""),
    setStorageSync: (k, v) => { storage[k] = v; },
    removeStorageSync: (k) => { delete storage[k]; },
    showToast: (opts) => toasts.push(opts),
    vibrateShort() {},
    navigateTo() {},
    redirectTo() {},
    reLaunch() {},
    switchTab() {},
  };

  function loadPage() {
    let def;
    vm.runInNewContext(fs.readFileSync(pagePath, "utf8"), {
      Page: (cfg) => { def = cfg; },
      wx, console, Date, Promise, setTimeout, clearTimeout, encodeURIComponent, decodeURIComponent,
      require(name) {
        if (name.endsWith("services/api")) return { createSafeHomeApi: () => mockApi };
        if (name.endsWith("utils/serviceConsent")) {
          return {
            beginServiceEntry: (page, _api, _service, options) => {
              page.setData({ serviceReady: true });
              page.loadAfterConsent(options || {});
              return Promise.resolve(true);
            },
            finishServiceConsent() {},
          };
        }
        if (name.endsWith("utils/authGuard")) {
          return { isLoggedIn: () => true, requireLogin: () => true };
        }
        if (name.endsWith("utils/resilientForm")) {
          return {
            createResilientForm: () => ({
              restore: () => null,
              flush: () => ({ saveStatus: "已保存" }),
              schedule: (_data, cb) => { draftScheduleCount += 1; if (cb) cb({ saveStatus: "已自动保存" }); },
              clear() {},
              getSubmissionId: () => "sub-checkin-001",
            }),
          };
        }
        return nativeReq(name);
      },
    }, { filename: pagePath });
    const page = Object.create(def);
    page.data = JSON.parse(JSON.stringify(def.data));
    page.setData = (patch, cb) => { Object.assign(page.data, patch); if (typeof cb === "function") cb(); };
    return page;
  }

  // 1. Even with explicit card_title in URL, prompts are still fetched when cache lacks full prompt fields
  const page = loadPage();
  await page.onLoad({ card_id: "emotion_naming", card_title: "先命名情绪" });
  await flushMicrotasks();
  assert.equal(listCardsCalls, 1);
  assert.equal(page.data.beforeNotePrompt, "开始前、给此刻心里的紧绷打个分（0–10 分）");
  assert.equal(page.data.afterNotePrompt, "结束后、记下叫出感受词后身体有没有松一点");
  assert.equal(page.data.reflectionPrompts.length, 3);
  assert.ok(page.data.reflectionPrompts.every((p) => !p.includes("\u00b7")));
  assert.equal(page.data.reflectionPrompts[0], "压在火气底下的感受更接近着急、担心，还是疲惫？");

  // 2. Tap reflection prompt appends without overwriting user text and prevents duplicates
  page.onReflectionInput({ detail: { value: "今天先停了两秒。" } });
  const beforeSchedule = draftScheduleCount;
  page.tapReflectionPrompt({ currentTarget: { dataset: { prompt: page.data.reflectionPrompts[1] } } });
  assert.equal(page.data.notesOpen, true);
  assert.equal(page.data.reflection, `今天先停了两秒。\n${page.data.reflectionPrompts[1]}`);
  assert.ok(draftScheduleCount > beforeSchedule);

  const toastCountBeforeDup = toasts.length;
  page.tapReflectionPrompt({ currentTarget: { dataset: { prompt: page.data.reflectionPrompts[1] } } });
  assert.equal(page.data.reflection, `今天先停了两秒。\n${page.data.reflectionPrompts[1]}`);
  assert.equal(toasts.length, toastCountBeforeDup + 1);

  // 3. Score 0 (平静) & client_submission_id remain intact
  page.onEmotionBeforeChange({ detail: { value: 0 } });
  page.onEmotionAfterChange({ detail: { value: 0 } });
  assert.equal(page.data.beforeSet, true);
  assert.equal(page.data.afterSet, true);
  assert.equal(page.data.emotionBefore, 0);
  assert.equal(page.data.emotionAfter, 0);
  assert.ok(page.data.beforeText.includes("平静"));
  assert.ok(page.data.afterText.includes("平静"));
  await page.submitCheckin();
  assert.equal(createdPayloads.length, 1);
  assert.equal(createdPayloads[0].emotion_before, 0);
  assert.equal(createdPayloads[0].emotion_after, 0);
  assert.equal(createdPayloads[0].client_submission_id, "sub-checkin-001");
  page.onUnload();

  // 4. listCards failure falls back gracefully and never blocks submission
  listCardsMode = "fail";
  delete storage["safehome:selectedTrainingCard"];
  const fallbackPage = loadPage();
  await fallbackPage.onLoad({ card_id: "three_second_pause" });
  await flushMicrotasks();
  assert.equal(fallbackPage.data.reflectionPrompts.length, 3);
  await fallbackPage.submitCheckin();
  assert.equal(createdPayloads.length, 2);
  fallbackPage.onUnload();

  console.log("OK_CHECKIN_RUNTIME");
})().catch((err) => { console.error(err); process.exit(1); });
"""
    assert "OK_CHECKIN_RUNTIME" in _run_node(script)


def test_p16_07b_02_training_history_summary_effective_cards_timezone_and_logout():
    script = r"""
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { createRequire } = require("node:module");

const pagePath = path.resolve("apps/miniprogram/subpackages/tools/pages/training-history/index.js");
const nativeReq = createRequire(pagePath);

(async () => {
  let loggedIn = true;
  let sessionId = "sess-a";
  const navigated = [];
  let apiPayload = {
    items: [
      {
        id: "c-1",
        card_id: "three_second_pause",
        card_title: "开口前停三秒",
        completed: true,
        emotion_before: 7,
        emotion_after: 4,
        reflection: "停了三秒没有吼",
        created_at: "2026-12-12T16:30:00Z",
      },
      {
        id: "c-2",
        card_id: "emotion_naming",
        card_title: "先命名情绪",
        completed: true,
        emotion_before: 6,
        emotion_after: 5,
        created_at: "2026-11-30T16:30:00Z",
      },
    ],
    page: 1,
    page_size: 50,
    total: 2,
    counts: {
      total: 3,
      completed: 2,
      skipped: 1,
      avg_delta: -2.1,
      worsened_count: 0,
      completion_rate: 0.67,
    },
    effective_cards: [
      { card_id: "three_second_pause", card_title: "开口前停三秒", completed_count: 3, improved_count: 3, avg_cooling_delta: 2.33 },
      { card_id: "pp_inner_referee", card_title: "pp_inner_referee", completed_count: 2, improved_count: 1, avg_cooling_delta: 1.5 },
      { card_id: "no_effect_card", card_title: "无变化卡", completed_count: 2, improved_count: 0, avg_cooling_delta: 0 },
      { card_id: "worsened_card", card_title: "上升卡", completed_count: 1, improved_count: 0, avg_cooling_delta: -1.0 },
      { card_id: "card_3", card_title: "CL-01 情绪命名", completed_count: 2, improved_count: 2, avg_cooling_delta: 1.2 },
      { card_id: "card_4", card_title: "呼气放慢", completed_count: 2, improved_count: 1, avg_cooling_delta: 1.0 },
      { card_id: "card_5", card_title: "温和复述", completed_count: 1, improved_count: 1, avg_cooling_delta: 0.8 },
      { card_id: "card_6", card_title: "第六张应截断", completed_count: 1, improved_count: 1, avg_cooling_delta: 0.5 },
    ],
    has_more: false,
  };

  const mockApi = {
    listCheckins: async () => JSON.parse(JSON.stringify(apiPayload)),
  };

  const wx = {
    navigateTo: (opts) => navigated.push(opts.url),
    switchTab: (opts) => navigated.push(opts.url),
    showToast() {},
    vibrateShort() {},
    getStorageSync: () => "",
    setStorageSync() {},
  };

  let def;
  vm.runInNewContext(fs.readFileSync(pagePath, "utf8"), {
    Page: (cfg) => { def = cfg; },
    wx, console, Date, Promise, encodeURIComponent, decodeURIComponent,
    require(name) {
      if (name.endsWith("services/api")) return { createSafeHomeApi: () => mockApi };
      if (name.endsWith("utils/authGuard")) {
        return {
          isLoggedIn: () => loggedIn,
          requireLogin: () => loggedIn,
          captureAuthSession: () => ({ id: sessionId }),
          isCurrentAuthSession: (s) => Boolean(s && s.id === sessionId),
        };
      }
      if (name.endsWith("utils/errorDiagnostics")) {
        return { buildErrorDiagnostic: () => ({}), copyErrorDiagnostic: async () => {} };
      }
      return nativeReq(name);
    },
  }, { filename: pagePath });

  const page = Object.create(def);
  page.data = JSON.parse(JSON.stringify(def.data));
  page.setData = (patch, cb) => { Object.assign(page.data, patch); if (typeof cb === "function") cb(); };

  page.onLoad();
  await new Promise((r) => setImmediate(r));

  // 1. Summary counts & negative avg_delta -> cooling text
  assert.equal(page.data.summaryCompleted, 2);
  assert.equal(page.data.summaryDeltaText, "平均降 2.1 分");
  assert.equal(page.data.summaryDeltaTone, "calm");

  // 2. Effective cards: filter non-cooling, cap at 5, never expose raw code
  assert.equal(page.data.effectiveCards.length, 5);
  assert.equal(page.data.effectiveCards[0].cardTitle, "开口前停三秒");
  assert.ok(page.data.effectiveCards[0].effectText.includes("平均降 2.3 分"));
  assert.ok(page.data.effectiveCards[0].effectText.includes("有效 3 次"));
  assert.equal(page.data.effectiveCards[1].cardTitle, "常用练习卡");
  assert.ok(page.data.effectiveCards.every((c) => !/pp_inner_referee|CL-01|no_effect_card|worsened_card/.test(c.cardTitle)));

  // 3. Local timezone conversion: 2026-12-12T16:30:00Z -> 12月13日 00:30 (Asia/Shanghai)
  assert.equal(page.data.items[0].createdAtText, "12月13日 00:30");
  assert.equal(page.data.items[1].createdAtText, "12月1日 00:30");
  assert.equal(page.data.items[1].monthKey, "2026-12");

  // 4. openCard handles data-id + data-title from effective cards
  page.openCard({ currentTarget: { dataset: { id: "three_second_pause", title: "开口前停三秒" } } });
  assert.ok(navigated[0].startsWith("/pages/task-detail/index?card_id=three_second_pause&source=repeat"));
  assert.ok(navigated[0].includes("card_title="));

  // 5. avg_delta === 0 and > 0 messaging
  apiPayload.counts.avg_delta = 0;
  await page.loadPage(1);
  assert.equal(page.data.summaryDeltaText, "整体保持平稳");
  assert.equal(page.data.summaryDeltaTone, "flat");

  apiPayload.counts.avg_delta = 1.4;
  await page.loadPage(1);
  assert.equal(page.data.summaryDeltaText, "平均波动 +1.4 分");
  assert.equal(page.data.summaryDeltaTone, "warm");

  // 6. Logout clears summaryCounts & effectiveCards
  loggedIn = false;
  sessionId = "";
  page.onShow();
  assert.equal(page.data.needsLogin, true);
  assert.equal(page.data.summaryCounts, null);
  assert.equal(page.data.summaryDeltaText, "");
  assert.deepEqual(Array.from(page.data.effectiveCards), []);
  page.onUnload();

  console.log("OK_TRAINING_HISTORY_RUNTIME");
})().catch((err) => { console.error(err); process.exit(1); });
"""
    assert "OK_TRAINING_HISTORY_RUNTIME" in _run_node(script)


def test_p16_07b_03_self_check_snapshots_cloud_merge_diff_and_deep_report_interop():
    script = r"""
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { createRequire } = require("node:module");

const pagePath = path.resolve("apps/miniprogram/subpackages/ta/pages/therapeutic-assessment-issue/index.js");
const nativeReq = createRequire(pagePath);
const flush = () => new Promise((resolve) => setImmediate(resolve));

(async () => {
  const storage = {
    auth_token: "tok-1",
    auth_user: { id: "u-sc-1", role: "parent" },
  };
  const navigated = [];
  const patchedPayloads = [];
  let cloudStateResp = {
    version: 3,
    state: {
      self_check_grid: { "1": false, "2": true, "3": true },
      self_check_history: [
        {
          id: "sc-cloud-old",
          selected_ids: ["pp_cell_01_outcome_self_worth", "pp_cell_02_public_crying_shame"],
          grid: { "1": true, "2": true, "3": false },
          stage: "primary",
          saved_at: "2026-11-10T10:00:00Z",
          date_iso: "2026-11-10",
        },
        {
          id: "sc-cloud-latest",
          selected_ids: ["pp_cell_02_public_crying_shame", "pp_cell_03_bedtime_self_replay"],
          grid: { "1": false, "2": true, "3": true },
          stage: "primary",
          saved_at: "2026-12-01T10:00:00Z",
          date_iso: "2026-12-01",
        },
      ],
    },
  };

  const mockApi = {
    getPerfectionismState: async () => JSON.parse(JSON.stringify(cloudStateResp)),
    savePerfectionismState: async (state, expectedVersion) => {
      patchedPayloads.push({ state: JSON.parse(JSON.stringify(state)), expectedVersion });
      return { state, version: expectedVersion + 1 };
    },
  };

  const wx = {
    getStorageSync: (k) => (k in storage ? storage[k] : ""),
    setStorageSync: (k, v) => { storage[k] = v; },
    removeStorageSync: (k) => { delete storage[k]; },
    navigateTo: (opts) => navigated.push(opts.url),
    setNavigationBarTitle() {},
    showToast() {},
    vibrateShort() {},
  };

  // Pre-seed local selection matching sc-cloud-latest so page opens comparing latest vs previous
  storage["safehome:perfectionismSelfCheck:user:u-sc-1"] = {
    selectedIds: ["pp_cell_02_public_crying_shame", "pp_cell_03_bedtime_self_replay"],
  };
  // Pre-seed 1 local snapshot (only 1 before cloud merge)
  storage["safehome:perfectionismSelfCheckHistory:user:u-sc-1"] = [
    {
      id: "sc-cloud-latest",
      selected_ids: ["pp_cell_02_public_crying_shame", "pp_cell_03_bedtime_self_replay"],
      grid: { "1": false, "2": true, "3": true },
      stage: "primary",
      saved_at: "2026-12-01T10:00:00Z",
      date_iso: "2026-12-01",
    },
  ];

  const baseOnLoadCalls = [];
  let def;
  vm.runInNewContext(fs.readFileSync(pagePath, "utf8"), {
    Page: (cfg) => { def = cfg; },
    wx, console, Date, Promise, Math, encodeURIComponent, decodeURIComponent,
    require(name) {
      if (name.endsWith("therapeuticAssessmentParticipantFlow")) {
        return {
          createTherapeuticAssessmentStepPageConfig: () => ({
            data: { uiThemeClass: "", nextLabel: "保存并继续", value: "" },
            syncUiTheme() {},
            onLoad(opts) { baseOnLoadCalls.push(opts); },
            onShow() {},
            onUnload() {},
            onValueChange() {},
            onContinue() {},
            validate() { return ""; },
          }),
        };
      }
      if (name.endsWith("services/api")) return { createSafeHomeApi: () => mockApi };
      if (name.endsWith("utils/authGuard")) {
        return {
          isLoggedIn: () => true,
          getAuthUser: () => storage.auth_user,
          captureAuthSession: () => ({ userId: "u-sc-1", token: "tok-1" }),
          isCurrentAuthSession: () => true,
        };
      }
      if (name.endsWith("utils/perfectionismFlow")) {
        // Inject same wx/authGuard via vm or direct load with global wx
        const flowPath = path.resolve("apps/miniprogram/utils/perfectionismFlow.js");
        const flowMod = { exports: {} };
        vm.runInNewContext(fs.readFileSync(flowPath, "utf8"), {
          module: flowMod, exports: flowMod.exports, wx, console, Date, Promise, Math, Symbol, encodeURIComponent,
          require(sub) {
            if (sub.endsWith("authGuard")) {
              return {
                isLoggedIn: () => true,
                getAuthUser: () => storage.auth_user,
                captureAuthSession: () => ({ userId: "u-sc-1", token: "tok-1" }),
                isCurrentAuthSession: () => true,
              };
            }
            return nativeReq(sub);
          },
        }, { filename: flowPath });
        return flowMod.exports;
      }
      return nativeReq(name);
    },
  }, { filename: pagePath });

  const page = Object.create(def);
  page.data = JSON.parse(JSON.stringify(def.data));
  page.setData = (patch, cb) => { Object.assign(page.data, patch); if (typeof cb === "function") cb(); };

  // 1. Sync initial local snapshot (single -> quiet hint), then async cloud merge -> full diff
  page.onLoad({ mode: "self_check" });
  assert.equal(page.data.selfCheckMode, true);
  assert.equal(page.data.selfCheckDiff.hasDiff, false);
  assert.ok(page.data.selfCheckDiff.singleSnapshotHint.includes("12月1日"));

  await flush();
  await flush();
  assert.equal(page.data.selfCheckHistory.length, 2);
  assert.equal(page.data.selfCheckDiff.hasDiff, true);
  assert.equal(page.data.selfCheckDiff.baselineLabel, "11月10日");
  assert.deepEqual(Array.from(page.data.selfCheckDiff.easedTitles), ["小岔子就怀疑自己"]);
  assert.deepEqual(Array.from(page.data.selfCheckDiff.newTitles), ["睡前反复回放失误"]);
  assert.deepEqual(Array.from(page.data.selfCheckDiff.steadyTitles), ["公开场合怕被评判"]);
  // Verify zero raw pp_cell_ codes leaked
  const allTitles = [
    ...page.data.selfCheckDiff.easedTitles,
    ...page.data.selfCheckDiff.newTitles,
    ...page.data.selfCheckDiff.steadyTitles,
  ];
  assert.ok(allTitles.every((t) => !t.includes("pp_cell_")));

  // 2. Live toggle updates diff against latest saved snapshot (12月1日)
  page.toggleSelfCheckTile({ currentTarget: { dataset: { id: "pp_cell_03_bedtime_self_replay" } } });
  page.toggleSelfCheckTile({ currentTarget: { dataset: { id: "pp_cell_04_homework_micro_correct" } } });
  assert.equal(page.data.selfCheckDiff.baselineLabel, "12月1日");
  assert.deepEqual(Array.from(page.data.selfCheckDiff.easedTitles), ["睡前反复回放失误"]);
  assert.deepEqual(Array.from(page.data.selfCheckDiff.newTitles), ["忍不住处处纠偏接管"]);
  assert.deepEqual(Array.from(page.data.selfCheckDiff.steadyTitles), ["公开场合怕被评判"]);

  // 3. Save appends snapshot, patches cloud state with grid & self_check_history, and navigates
  page.saveSelfCheckAndPractice();
  await flush();
  await flush();
  assert.equal(page.data.selfCheckHistory.length, 3);
  assert.equal(patchedPayloads.length, 1);
  const syncedState = patchedPayloads[0].state;
  assert.equal(syncedState.self_check_grid["2"], true);
  assert.equal(syncedState.self_check_grid["4"], true);
  assert.equal(syncedState.self_check_grid["3"], false);
  assert.equal(syncedState.self_check_history.length, 3);
  assert.ok(navigated[0].startsWith("/pages/training-card/index?mode=perfectionism&"));

  // 4. Saving again same day with identical selection does not duplicate snapshot
  page.saveSelfCheckAndPractice();
  await flush();
  assert.equal(page.data.selfCheckHistory.length, 3);

  // 5. Regular issue mode remains untouched
  const regularPage = Object.create(def);
  regularPage.data = JSON.parse(JSON.stringify(def.data));
  regularPage.setData = (patch, cb) => { Object.assign(regularPage.data, patch); if (typeof cb === "function") cb(); };
  regularPage.onLoad({ caseId: "case-1" });
  assert.equal(regularPage.data.selfCheckMode, false);
  assert.equal(baseOnLoadCalls.length, 1);

  // Output latest saved snapshot for Python deep_report_service interop assertion
  console.log("SNAPSHOT_JSON=" + JSON.stringify(syncedState.self_check_history[2]));
  console.log("OK_SELF_CHECK_RUNTIME");
})().catch((err) => { console.error(err); process.exit(1); });
"""
    out = _run_node(script)
    assert "OK_SELF_CHECK_RUNTIME" in out
    match = re.search(r"SNAPSHOT_JSON=(\{.*\})", out)
    assert match, f"Snapshot output missing: {out}"
    snapshot = json.loads(match.group(1))

    # Cross-check with backend/services/deep_report_service.py:_extract_checked_tiles
    from services.deep_report_service import _extract_checked_tiles, _self_check_title_map

    title_map = _self_check_title_map()
    extracted = _extract_checked_tiles(snapshot, title_map)
    assert extracted == {"公开场合怕被评判", "忍不住处处纠偏接管"}


def test_p16_07b_04_quality_w20b_guard_withdraw_without_feedback_id():
    script = r"""
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { createRequire } = require("node:module");

const pagePath = path.resolve("apps/miniprogram/subpackages/ta/pages/therapeutic-assessment-quality/index.js");
const nativeReq = createRequire(pagePath);

(async () => {
  const toasts = [];
  const modals = [];
  const resolveCalls = [];

  const incidentsDataset = [
    {
      id: "inc-no-fb",
      case_id: "case-1",
      feedback_id: "",
      status: "independent_review",
      category: "complaint",
      description: "未绑定反馈的事件",
      requested_resolution: "补记不同理解",
      version: 2,
    },
    {
      id: "inc-with-fb",
      case_id: "case-1",
      feedback_id: "fb-001",
      status: "independent_review",
      category: "withdrawal_request",
      description: "已绑定原反馈的事件",
      requested_resolution: "撤回原反馈",
      version: 3,
    },
  ];

  const mockTaApi = {
    listTherapeuticAssessmentCases: async () => ({ items: [] }),
    listTherapeuticAssessmentQualityIncidents: async () => ({ items: JSON.parse(JSON.stringify(incidentsDataset)) }),
    listTherapeuticAssessmentQualityReviews: async () => ({ items: [], runtime: null }),
    getTherapeuticAssessmentQualityRuntime: async () => null,
    getTherapeuticAssessmentProductionGate: async () => null,
    resolveTherapeuticAssessmentQualityIncident: async (id, payload) => {
      resolveCalls.push({ id, payload });
      return { id, status: "resolved" };
    },
  };

  const wx = {
    showToast: (opts) => toasts.push(opts),
    showModal: (opts) => { modals.push(opts); if (opts.success) opts.success({ confirm: true }); },
    setNavigationBarTitle() {},
    stopPullDownRefresh() {},
    vibrateShort() {},
    getStorageSync: () => "",
    setStorageSync() {},
  };

  let def;
  vm.runInNewContext(fs.readFileSync(pagePath, "utf8"), {
    Page: (cfg) => { def = cfg; },
    wx, console, Date, Promise, decodeURIComponent, encodeURIComponent,
    require(name) {
      if (name.endsWith("services/taApi")) return { createTaApi: () => mockTaApi };
      if (name.endsWith("utils/authGuard")) {
        return {
          getAuthUser: () => ({ id: "sup-1", role: "supervisor" }),
          isLoggedIn: () => true,
          requireLogin: () => true,
        };
      }
      if (name.endsWith("utils/uiTheme")) {
        return { getUiThemeClass: () => "theme-journal", subscribeUiTheme: () => () => {} };
      }
      return nativeReq(name);
    },
  }, { filename: pagePath });

  const page = Object.create(def);
  page.data = JSON.parse(JSON.stringify(def.data));
  page.setData = (patch, cb) => { Object.assign(page.data, patch); if (typeof cb === "function") cb(); };

  await page.onLoad({});

  // 1. Default selected incident has no feedback_id -> narrowed to no_change only
  assert.equal(page.data.selectedIncident.id, "inc-no-fb");
  assert.equal(page.data.canWithdrawIncidentFeedback, false);
  assert.deepEqual(Array.from(page.data.resolutionActionOptions), ["保留原记录并附注不同理解"]);
  assert.deepEqual(Array.from(page.data.resolutionActionValues), ["no_change"]);
  assert.equal(page.data.resolutionActionIndex, 0);

  // 2. Out-of-bounds picker change is clamped safely to 0
  page.onResolutionAction({ detail: { value: 99 } });
  assert.equal(page.data.resolutionActionIndex, 0);

  // 3. Switch to incident WITH feedback_id -> restores both options and permits selecting withdraw
  page.selectIncident({ currentTarget: { dataset: { id: "inc-with-fb" } } });
  assert.equal(page.data.canWithdrawIncidentFeedback, true);
  assert.deepEqual(Array.from(page.data.resolutionActionOptions), ["保留原记录并附注不同理解", "撤回原反馈"]);
  assert.deepEqual(Array.from(page.data.resolutionActionValues), ["no_change", "withdraw"]);
  page.onResolutionAction({ detail: { value: 1 } });
  assert.equal(page.data.resolutionActionIndex, 1);

  // 4. Switch back to incident WITHOUT feedback_id -> resets resolutionActionIndex to 0
  page.selectIncident({ currentTarget: { dataset: { id: "inc-no-fb" } } });
  assert.equal(page.data.canWithdrawIncidentFeedback, false);
  assert.deepEqual(Array.from(page.data.resolutionActionValues), ["no_change"]);
  assert.equal(page.data.resolutionActionIndex, 0);

  // 5. Negative security test: forged withdraw action on unbound incident is blocked before API call
  page.setData({
    resolutionActionValues: ["no_change", "withdraw"],
    resolutionActionIndex: 1,
    resolutionSummary: "尝试绕过撤回",
  });
  page.resolveIncident();
  assert.equal(resolveCalls.length, 0);
  assert.equal(modals.length, 0);
  assert.ok(toasts.some((t) => String(t.title || "").includes("未绑定原反馈")));
  page.onUnload();

  console.log("OK_QUALITY_W20B_RUNTIME");
})().catch((err) => { console.error(err); process.exit(1); });
"""
    assert "OK_QUALITY_W20B_RUNTIME" in _run_node(script)


def test_p16_07b_05_supervision_polish_starters_timezone_and_withdrawn_copy():
    sup_json = json.loads((MINIPROGRAM / "subpackages/staff/pages/supervision/index.json").read_text(encoding="utf-8"))
    sup_wxml = (MINIPROGRAM / "subpackages/staff/pages/supervision/index.wxml").read_text(encoding="utf-8")
    assert sup_json["navigationBarTitleText"] == "督导补充支持"
    assert 'aria-label="督导补充支持"' in sup_wxml
    assert "督导补充支持" in sup_wxml
    assert "为保护家人隐私，请勿填写孩子全名、学校班级、电话或证件号等可直接识别身份的信息。" in sup_wxml

    script = r"""
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { createRequire } = require("node:module");

const pagePath = path.resolve("apps/miniprogram/subpackages/staff/pages/supervision/index.js");
const nativeReq = createRequire(pagePath);

(async () => {
  const toasts = [];
  let draftScheduleCount = 0;

  const mockStaffApi = {
    listDiaries: async () => ({
      items: [
        { id: "d-1", scene: "陪写作业", created_at: "2026-12-12T16:30:00Z" },
      ],
    }),
    listAssessmentResults: async () => ({ items: [] }),
    listOwnSupervisionRequests: async () => ({
      items: [
        {
          id: "sup-w",
          status: "closed",
          resolution_reason: "user_withdrawn",
          message: "昨晚发过的一段话",
          created_at: "2026-12-12T16:30:00Z",
        },
      ],
      total: 1,
    }),
  };

  const wx = {
    showToast: (opts) => toasts.push(opts),
    showModal: (opts) => opts.success && opts.success({ confirm: true }),
    navigateTo() {},
    switchTab() {},
    getStorageSync: () => "",
    setStorageSync() {},
  };

  let def;
  vm.runInNewContext(fs.readFileSync(pagePath, "utf8"), {
    Page: (cfg) => { def = cfg; },
    wx, console, Date, Promise, setTimeout, clearTimeout, encodeURIComponent, decodeURIComponent,
    require(name) {
      if (name.endsWith("services/staffApi")) return { createStaffApi: () => mockStaffApi };
      if (name.endsWith("utils/staffConsent")) {
        return {
          beginSupervisionEntry: async (page, _api, options) => {
            page.setData({ serviceReady: true });
            await page.loadAfterConsent(options || {});
            return true;
          },
          finishServiceConsent() {},
        };
      }
      if (name.endsWith("utils/authGuard")) {
        return {
          getAuthUser: () => ({ id: "u-p", role: "parent" }),
          isLoggedIn: () => true,
          requireLogin: () => true,
        };
      }
      if (name.endsWith("utils/resilientForm")) {
        return {
          createResilientForm: () => ({
            restore: () => null,
            flush: () => ({ saveStatus: "已保存" }),
            schedule: (_d, cb) => { draftScheduleCount += 1; if (cb) cb({ saveStatus: "已自动保存" }); },
            clear() {},
            getSubmissionId: () => "sub-sup-1",
          }),
        };
      }
      if (name.endsWith("utils/safetyState")) return { applyRiskAssessment() {} };
      return nativeReq(name);
    },
  }, { filename: pagePath });

  const page = Object.create(def);
  page.data = JSON.parse(JSON.stringify(def.data));
  page.setData = (patch, cb) => { Object.assign(page.data, patch); if (typeof cb === "function") cb(); };

  await page.onLoad({});

  // 1. Local timezone fix: 2026-12-12T16:30:00Z -> 12月13日 & 2026-12-13 00:30
  assert.equal(page.data.sourceOptions[1].title, "12月13日 的情绪记录");
  assert.equal(page.data.historyItems[0].createdText, "2026-12-13 00:30");

  // 2. Withdrawn copy & statusLabel
  assert.equal(page.data.historyItems[0].statusLabel, "已撤回");
  assert.ok(page.data.historyItems[0].emptyReplyHint.includes("你已主动撤回这条留言"));

  // 3. Starter chips: fill when empty, append newline when non-empty, dedupe with toast
  assert.equal(page.data.starterChips.length, 3);
  page.applyStarterChip({ currentTarget: { dataset: { id: "stuck_talk" } } });
  assert.equal(page.data.message, "最近和孩子卡住的一段对话是：");
  assert.equal(draftScheduleCount, 1);

  page.onTextInput({ currentTarget: { dataset: { key: "message" } }, detail: { value: "我先写了两句。" } });
  page.applyStarterChip({ currentTarget: { dataset: { id: "ease_burnout" } } });
  assert.equal(page.data.message, "我先写了两句。\n这几天让我最累、最想先松一点的是：");

  const toastBefore = toasts.length;
  page.applyStarterChip({ currentTarget: { dataset: { id: "ease_burnout" } } });
  assert.equal(page.data.message, "我先写了两句。\n这几天让我最累、最想先松一点的是：");
  assert.equal(toasts.length, toastBefore + 1);
  page.onUnload();

  console.log("OK_SUPERVISION_POLISH_RUNTIME");
})().catch((err) => { console.error(err); process.exit(1); });
"""
    assert "OK_SUPERVISION_POLISH_RUNTIME" in _run_node(script)


def test_p16_07b_06_static_lf_anti_slop_and_token_redlines():
    forbidden_copy = (
        "降低标准",
        "别那么要强",
        "知足就好",
        "灾难分",
        "打卡连胜",
        "徽章",
        "免费紧急",
        "免费热线",
        "5 个工作日",
        "\u00b7",
    )
    hex_re = re.compile(r"#[0-9a-fA-F]{3,8}\b")
    grad_re = re.compile(r"(?:linear|radial)-gradient\s*\(", re.I)
    small_font_re = re.compile(r"font-size\s*:\s*([01]?\d|2[0-5])\s*rpx\b", re.I)
    heavy_weight_re = re.compile(r"font-weight\s*:\s*(700|800|900|bold(?:er)?)\b", re.I)

    for rel in TARGET_MINIPROGRAM_FILES:
        path = MINIPROGRAM / rel
        raw_bytes = path.read_bytes()
        assert b"\r\n" not in raw_bytes, f"CRLF found in {rel}"
        text = raw_bytes.decode("utf-8")

        if path.suffix == ".wxss":
            clean = re.sub(r"/\*[\s\S]*?\*/", "", text)
            assert not hex_re.search(clean), f"Raw hex color in {rel}"
            assert not grad_re.search(clean), f"Gradient in {rel}"
            assert not small_font_re.search(clean), f"Font < 26rpx in {rel}"
            assert not heavy_weight_re.search(clean), f"Font weight >= 700 / bold in {rel}"

        if path.suffix in {".js", ".wxml"}:
            stripped = re.sub(r"<!--[\s\S]*?-->", "", text)
            stripped = re.sub(r"/\*[\s\S]*?\*/", "", stripped)
            stripped = re.sub(r"(^|[^:])//.*$", r"\1", stripped, flags=re.M)
            for bad in forbidden_copy:
                assert bad not in stripped, f"Forbidden token {bad!r} in {rel}"

        if path.suffix == ".wxml":
            slip_stack: list[bool] = []
            for token in re.finditer(r"<view\b([^>]*)>|</view>", text):
                if token.group(0).startswith("<view"):
                    attrs = token.group(1) or ""
                    cls_match = re.search(r'class="([^"]*)"', attrs)
                    classes = set((cls_match.group(1) if cls_match else "").split())
                    is_slip = "journal-slip" in classes
                    if is_slip:
                        assert not any(slip_stack), f"Nested journal-slip card in {rel}"
                    slip_stack.append(is_slip)
                elif slip_stack:
                    slip_stack.pop()

    # Self test file must also be pure LF
    assert b"\r\n" not in Path(__file__).read_bytes(), "CRLF found in test_p16_07b_subpackage_foundations.py"
