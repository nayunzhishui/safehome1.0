"""Round-three mini-program behavior and consumer API contracts."""

import importlib
import json
from pathlib import Path
import re
import subprocess
import sys

import pytest


ROOT = Path(__file__).resolve().parents[2]
BACKEND = ROOT / "backend"
if str(BACKEND) not in sys.path:
    sys.path.insert(0, str(BACKEND))


NODE_HARNESS = r"""
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const { createRequire } = require('node:module');
const storage = new Map();
const timers = new Map();
const intervals = new Map();
let timerId = 0;
const wx = {
  getStorageSync: key => storage.get(key) ?? '',
  setStorageSync: (key, value) => storage.set(key, JSON.parse(JSON.stringify(value))),
  removeStorageSync: key => storage.delete(key),
  getStorageInfoSync: () => ({ keys: [...storage.keys()] }),
  showToast() {}, navigateTo() {},
};
const auth = {
  getAuthUser: () => storage.get('auth_user') || null,
  isLoggedIn: () => Boolean(storage.get('auth_token')),
  captureAuthSession: () => ({userId: String((storage.get('auth_user') || {}).id || ''), token: storage.get('auth_token') || ''}),
  requireLogin: () => Boolean(storage.get('auth_token')),
};
auth.isCurrentAuthSession = session => Boolean(session) && session.userId === auth.captureAuthSession().userId && session.token === auth.captureAuthSession().token;
function login(id) { storage.set('auth_token', `token-${id}`); storage.set('auth_user', {id}); }
const safety = { applyRiskAssessment() {}, getEngineState: () => ({}), isCommerceSuppressed: () => false };
const api = {
  trackProductEvent: async () => ({}), getCardDetail: async () => ({}),
  getHomeBootstrap: async () => ({pattern_progress: {record_count: 0}}),
  createEmotionThermometer: async () => ({}), createDiary: async () => ({}),
  postPeerResonance: async () => ({}),
};
const perfectionismModule = {exports: {}};
vm.runInNewContext(fs.readFileSync('apps/miniprogram/utils/perfectionismFlow.js', 'utf8'), {
  module: perfectionismModule, wx, Date,
  require(name) { assert.equal(name, './authGuard'); return auth; },
});
const perfectionismFlow = perfectionismModule.exports;
function loadPage(relative) {
  const filename = path.resolve('apps/miniprogram', relative);
  const nativeRequire = createRequire(filename);
  let definition;
  const context = {
    wx, console, Date, Promise,
    setTimeout(callback) { const id = ++timerId; timers.set(id, callback); return id; },
    clearTimeout: id => timers.delete(id),
    setInterval(callback) { const id = ++timerId; intervals.set(id, callback); return id; },
    clearInterval: id => intervals.delete(id),
    Page: value => { definition = value; }, App: value => { definition = value; },
    require(name) {
      if (name.endsWith('/services/api')) return {createSafeHomeApi: () => api};
      if (name.endsWith('/utils/authGuard')) return auth;
      if (name.endsWith('/utils/perfectionismFlow')) return perfectionismFlow;
      if (name.endsWith('/utils/safetyState')) return safety;
      if (name.endsWith('/utils/greeting')) return {buildGreeting: () => ({})};
      if (name.endsWith('/utils/nav-metrics')) return {navMetrics: () => ({navBottom: 0})};
      if (name.endsWith('/utils/commerce')) return {getPlatform: () => 'android'};
      if (name.endsWith('/utils/companionGuides')) {
        const speakerFilename = nativeRequire.resolve(name);
        const speakerModule = {exports: {}};
        vm.runInNewContext(fs.readFileSync(speakerFilename, 'utf8'), {
          ...context, module: speakerModule, require: createRequire(speakerFilename),
        }, {filename: speakerFilename});
        return speakerModule.exports;
      }
      return nativeRequire(name);
    },
  };
  vm.runInNewContext(fs.readFileSync(filename, 'utf8'), context, {filename});
  const page = {...definition, data: JSON.parse(JSON.stringify(definition.data || {}))};
  page.setData = (values, callback) => { Object.assign(page.data, values); if (callback) callback(); };
  return page;
}
const settle = async () => { for (let turn = 0; turn < 40; turn += 1) await Promise.resolve(); };
let consent = async () => true;
function loadApi() {
  const filename = path.resolve('apps/miniprogram/services/api.js');
  const module = {exports: {}};
  vm.runInNewContext(fs.readFileSync(filename, 'utf8'), {
    wx, console, module, getCurrentPages: () => [{}],
    require(name) {
      if (name === './userIdentity') return {getAnonymousUserId: () => 'guest'};
      if (name === '../utils/authGuard') return auth;
      if (name === '../utils/serviceConsent') return {ensureServiceConsent: (...args) => consent(...args)};
      if (name === './cloudConfig') return {DEFAULT_CLOUD_CONFIG: {}, getCloudConfig: () => ({useLocalHttp: true, localHttpBaseUrl: 'http://localhost'})};
      throw Error(`Unexpected import ${name}`);
    },
  }, {filename});
  return module.exports.createSafeHomeApi();
}
function home() {
  const page = loadPage('pages/home/index.js');
  page.onLoad();
  page.selectCluster({currentTarget: {dataset: {id: 'CL-01'}}});
  page.data.tempValue = 5;
  page.data.card = {id: 'test-card', title: '合成练习'};
  return page;
}
async function hotTopics() {
  api.getContentLibrary = async () => ({knowledge_cards: [], stories: []});
  api.getScaleExplainers = async () => ({items: []});
  api.getPhraseLibrary = async () => ({
    scenes: ['作业拖延', '睡前收尾'],
    phrases: [
      {scene: '作业拖延', text: '  我们先做一小步  '},
      {scene: '作业拖延', text: '我们先做一小步'},
      {scene: '作业拖延', text: ''},
      {scene: '作业拖延', text: '我愿意先听听你的想法'},
      {scene: '睡前收尾', text: '我们一起收尾吧'},
    ],
    swaps: [
      {id: 'example-homework', scene: '作业拖延', raw_phrase: '快写！', better_phrase: '我们先做一小步', card_ids: ['pp_rule_to_guide']},
      {id: 'example-pause', scene: '作业拖延', raw_phrase: '别磨蹭！', better_phrase: '我们先停三秒'},
      {id: 'example-help', scene: '作业拖延', raw_phrase: '这都不会！', better_phrase: '需要我怎么陪你'},
      {id: 'example-more', scene: '作业拖延', raw_phrase: '马上写！', better_phrase: '从你愿意的地方开始'},
      {id: 'example-bedtime', scene: '睡前收尾', raw_phrase: '马上睡！', better_phrase: '我们一起收尾吧'},
    ],
  });
  const page = loadPage('pages/hot-topics/index.js');
  page.onLoad({tab: 'phrases'});
  page.onShow();
  await settle();
  assert.equal(page.data.loading, false);
  assert.equal(page.data.errorMessage, '');
  return page;
}
"""


NODE_CASES = {
    "custom_swap_storage": r"""
login('alice');
const {loadCustomSwapCards, saveCustomSwapCard, removeCustomSwapCard} = perfectionismFlow;
assert.equal(loadCustomSwapCards().length, 0);
const input = {scene: ' 作业拖延 ', raw_phrase: ' 快写！ ', better_phrase: ' 我愿意陪你慢慢开始 '};
const original = JSON.stringify(input);
const first = saveCustomSwapCard(input)[0];
assert.equal(JSON.stringify(input), original);
assert.equal(first.scene, '作业拖延');
assert.equal(first.raw_phrase, '快写！');
assert.equal(first.better_phrase, '我愿意陪你慢慢开始');
assert.equal(first.isCustom, true);
assert.ok(first.id);
assert.ok(Number.isFinite(Date.parse(first.createdAt)));
assert.deepEqual(Object.keys(first).sort(), ['better_phrase', 'createdAt', 'id', 'isCustom', 'raw_phrase', 'scene']);
assert.equal(saveCustomSwapCard({scene: '作业拖延', raw_phrase: '   ', better_phrase: '好'}).length, 1);
const longCard = saveCustomSwapCard({scene: '作业拖延', raw_phrase: '急'.repeat(90), better_phrase: '缓'.repeat(130)})[0];
assert.equal(longCard.raw_phrase.length, 80);
assert.equal(longCard.better_phrase.length, 120);
for (let index = 0; index < 25; index += 1) {
  saveCustomSwapCard({scene: '作业拖延', raw_phrase: '急话' + index, better_phrase: '慢说' + index});
}
const cards = loadCustomSwapCards();
assert.equal(cards.length, 20);
assert.equal(new Set(cards.map(card => card.id)).size, 20);
assert.equal(cards[0].raw_phrase, '急话24');
assert.equal(cards[19].raw_phrase, '急话5');
assert.equal(storage.get('safehome:customSwapCards:user:alice').length, 20);
assert.equal(removeCustomSwapCard(cards[0].id).length, 19);
assert.equal(loadCustomSwapCards()[0].raw_phrase, '急话23');
const aliceSnapshot = JSON.stringify(loadCustomSwapCards());
storage.set('safehome:customSwapCards', [first]);
login('bob');
assert.equal(loadCustomSwapCards().length, 0);
assert.equal(removeCustomSwapCard(cards[1].id).length, 0);
const bobCard = saveCustomSwapCard({scene: '睡前收尾', raw_phrase: '睡觉！', better_phrase: '一起收尾'})[0];
assert.equal(storage.get('safehome:customSwapCards:user:bob')[0].id, bobCard.id);
storage.delete('auth_token'); storage.delete('auth_user');
saveCustomSwapCard({scene: '睡前收尾', raw_phrase: '关灯！', better_phrase: '先安静下来'});
assert.ok(storage.has('safehome:customSwapCards:guest'));
login('alice');
assert.equal(JSON.stringify(loadCustomSwapCards()), aliceSnapshot);
login('bob');
assert.equal(loadCustomSwapCards().length, 1);
assert.equal(loadCustomSwapCards()[0].id, bobCard.id);
""",
    "custom_swap_workshop": r"""
login('alice');
const page = await hotTopics();
const presetSnapshot = JSON.stringify(page.data.allSwaps);
assert.equal(page.data.customWorkshopOpen, false);
page.toggleCustomWorkshop();
assert.equal(page.data.customPhraseScene, page.data.activePhraseScene);
assert.equal(page.data.customSceneIndex, 0);
assert.deepEqual([...page.data.customSuggestions], ['我们先做一小步', '我愿意先听听你的想法', '我们先停三秒', '需要我怎么陪你']);
page.onCustomRawPhraseInput({detail: {value: '  说了八百遍怎么还是磨蹭！  '}});
page.selectCustomSuggestion({currentTarget: {dataset: {text: page.data.customSuggestions[0]}}});
page.onCustomBetterPhraseInput({detail: {value: page.data.customBetterPhrase + '，我在这里。'}});
page.generateCustomSwap();
const custom = page.data.currentSwap;
assert.equal(custom.isCustom, true);
assert.equal(custom.raw_phrase, '说了八百遍怎么还是磨蹭！');
assert.equal(custom.better_phrase, '我们先做一小步，我在这里。');
assert.equal(page.data.sceneSwaps[0].id, custom.id);
assert.equal(page.data.sceneSwaps.length, 5);
assert.equal(page.data.swapIndexDisplay, '01');
assert.equal(page.data.swapTotalDisplay, '05');
assert.equal(page.data.customRawPhrase, '');
assert.equal(page.data.customBetterPhrase, '');
assert.equal(page.data.customWorkshopOpen, false);
page.toggleCustomWorkshop();
page.onCustomSceneChange({detail: {value: '1'}});
assert.equal(page.data.customPhraseScene, '睡前收尾');
assert.deepEqual([...page.data.customSuggestions], ['我们一起收尾吧']);
page.onCustomRawPhraseInput({detail: {value: '快点睡！'}});
page.selectCustomSuggestion({currentTarget: {dataset: {text: page.data.customSuggestions[0]}}});
page.generateCustomSwap();
assert.equal(page.data.activePhraseScene, '睡前收尾');
assert.equal(page.data.currentSwap.scene, '睡前收尾');
assert.equal(page.data.sceneSwaps.length, 2);
page.applyPhraseScene('作业拖延');
assert.equal(page.data.currentSwap.id, custom.id);
page.nextSwap();
assert.equal(page.data.currentSwap.id, 'example-homework');
assert.equal(page.data.currentSwap.isCustom, undefined);
const navigations = [];
wx.navigateTo = options => navigations.push(options.url);
page.openCardById({currentTarget: {dataset: {cardId: page.data.currentSwap.card_ids[0]}}});
assert.ok(navigations[0].includes('pp_rule_to_guide'));
page.deleteCurrentCustomSwap();
assert.equal(page.data.customSwapCards.length, 2);
assert.equal(JSON.stringify(page.data.allSwaps), presetSnapshot);
page.onUnload();
""",
    "custom_swap_flip_read_save_delete": r"""
login('alice');
perfectionismFlow.saveCustomSwapCard({scene: '作业拖延', raw_phrase: '别磨蹭！', better_phrase: '我们慢慢来，我陪着你。'});
const page = await hotTopics();
const custom = page.data.currentSwap;
function flushFlip() {
  while (timers.size) {
    const [id, callback] = timers.entries().next().value;
    timers.delete(id); callback();
  }
}
page.toggleSwapFlip(); flushFlip();
assert.equal(page.data.swapFlipped, true);
assert.equal(page.data.swapFlipping, false);
page.toggleSwapFlip(); flushFlip();
assert.equal(page.data.swapFlipped, false);
page.toggleSwapReadAlong();
assert.equal(page.data.swapFlipped, true);
assert.equal(page.data.swapSpeaking, true);
assert.ok(page.data.swapSubtitle);
const captions = [page.data.swapSubtitle];
while (intervals.size) {
  intervals.values().next().value(); captions.push(page.data.swapSubtitle);
}
assert.ok(captions.join('').includes(custom.better_phrase));
assert.equal(page.data.swapSpeaking, false);
page.toggleSwapReadAlong(); page.toggleSwapReadAlong();
assert.equal(page.data.swapSpeaking, false);
assert.equal(intervals.size, 0);
page.saveCurrentSwapTonight(); page.saveCurrentSwapTonight();
assert.equal(page.data.currentSwapSaved, true);
assert.deepEqual([...perfectionismFlow.loadTonightPhrases()], [custom.better_phrase]);
page.nextSwap();
assert.equal(page.data.currentSwap.id, 'example-homework');
page.toggleSwapFlip(); flushFlip();
assert.equal(page.data.swapFlipped, true);
page.toggleSwapReadAlong();
assert.equal(page.data.swapSpeaking, true);
page.saveCurrentSwapTonight();
assert.equal(page.data.currentSwapSaved, true);
page.refreshSwapCards();
assert.equal(page.data.currentSwap.id, custom.id);
page.toggleSwapReadAlong(); page.deleteCurrentCustomSwap();
assert.equal(perfectionismFlow.loadCustomSwapCards().length, 0);
assert.equal(page.data.customSwapCards.length, 0);
assert.equal(page.data.currentSwap.id, 'example-homework');
assert.equal(page.data.swapFlipped, false);
assert.equal(page.data.swapSpeaking, false);
assert.equal(intervals.size, 0);
assert.ok(perfectionismFlow.loadTonightPhrases().includes(custom.better_phrase));
page.onUnload();
""",
    "custom_swap_empty_and_account_refresh": r"""
login('alice');
const page = await hotTopics();
const toasts = [];
wx.showToast = value => toasts.push(value);
for (const [raw, better] of [['', '好'], ['急', ''], ['   ', '好'], ['急', String.fromCharCode(9, 10)]]) {
  page.data.customRawPhrase = raw; page.data.customBetterPhrase = better;
  page.generateCustomSwap();
  assert.equal(perfectionismFlow.loadCustomSwapCards().length, 0);
  assert.equal(toasts.at(-1).title, '请先写下气话和想换成的说法');
  assert.equal(toasts.at(-1).icon, 'none');
}
page.data.customRawPhrase = '急话甲'; page.data.customBetterPhrase = '温和说法甲';
page.generateCustomSwap(); page.saveCurrentSwapTonight();
const aliceId = page.data.currentSwap.id;
page.toggleCustomWorkshop();
page.onCustomRawPhraseInput({detail: {value: '甲的草稿'}});
page.onCustomBetterPhraseInput({detail: {value: '甲的背面草稿'}});
page.toggleSwapReadAlong(); page.toggleSwapFlip();
login('bob'); page.onShow();
assert.equal(page.data.customSwapCards.length, 0);
assert.equal(page.data.currentSwap.id, 'example-homework');
assert.equal(page.data.tonightPhrases.length, 0);
assert.equal(page.data.currentSwapSaved, false);
assert.equal(page.data.customRawPhrase, '');
assert.equal(page.data.customBetterPhrase, '');
assert.equal(page.data.customWorkshopOpen, false);
assert.equal(page.data.swapFlipping, false);
assert.equal(page.data.swapSpeaking, false);
assert.equal(page.data.swapSubtitle, '');
assert.equal(timers.size, 0);
assert.equal(intervals.size, 0);
page.data.customRawPhrase = '急话乙'; page.data.customBetterPhrase = '温和说法乙';
page.generateCustomSwap();
const bobId = page.data.currentSwap.id;
assert.notEqual(bobId, aliceId);
login('alice'); page.onShow();
assert.equal(page.data.currentSwap.id, aliceId);
assert.equal(page.data.customSwapCards.length, 1);
assert.equal(page.data.currentSwapSaved, true);
page.deleteCurrentCustomSwap();
login('bob'); page.onShow();
assert.equal(page.data.currentSwap.id, bobId);
assert.equal(page.data.customSwapCards.length, 1);
page.onUnload();
""",
    "experiment_feedback_checks": r"""
login('alice');
const page = loadPage('pages/training-card/index.js');
page.data.activeWorkshop = 'experiment';
page.selectSafeExperiment({currentTarget: {dataset: {id: 'custom_safe_exp'}}});
page.data.customSafeExpLabel = '自己的便笺不再重新誊写';
api.evaluateWritingFeedback = async () => ({quality_check: {needs_gentle_followup: true}});
await page.completePerfectionismPractice();
assert.equal(page.data.instantFeedbackMode, 'quality');
assert.equal(page.data.recentExperimentLogs.length, 0);
await page.completePerfectionismPractice(true);
assert.equal(page.data.recentExperimentLogs.length, 1);
const previousCount = perfectionismFlow.loadPracticeLogs().length;
page.data.customSafeExpLabel = '我想自杀';
api.evaluateWritingFeedback = async () => ({});
await page.completePerfectionismPractice(true);
assert.equal(page.data.instantFeedbackMode, 'crisis');
assert.equal(perfectionismFlow.loadPracticeLogs().length, previousCount);
""",
    "experiment_custom_submission": r"""
login('alice');
const requests = []; const toasts = [];
wx.showToast = value => toasts.push(value);
api.evaluateWritingFeedback = async request => { requests.push(request); return {}; };
const page = loadPage('pages/training-card/index.js');
page.data.activeWorkshop = 'experiment';
page.selectSafeExperiment({currentTarget: {dataset: {id: 'custom_safe_exp'}}});
for (const label of ['', '   ', String.fromCharCode(9, 10)]) {
  page.data.customSafeExpLabel = label;
  assert.equal(page.buildWorkshopSubmissionPayload(), null);
  await page.completePerfectionismPractice(true);
  assert.equal(requests.length, 0);
  assert.equal(toasts.at(-1).title, '请先写一件安全低后果小事');
  assert.equal(toasts.at(-1).icon, 'none');
  assert.equal(page.data.submittingFeedback, false);
}
page.data.customSafeExpLabel = '  朋友圈配文只看一遍直接发  ';
page.data.worryScore = 6;
page.data.worryText = '担心有个错别字会被朋友笑话';
await page.completePerfectionismPractice();
assert.equal(requests.length, 1);
assert.ok(requests[0].text.includes('朋友圈配文只看一遍直接发'));
assert.equal(page.data.instantFeedbackMode, 'feedback');
const record = page.data.recentExperimentLogs[0];
assert.equal(record.title, '朋友圈配文只看一遍直接发');
assert.equal(record.kind, 'experiment');
assert.equal(record.experimentId, 'custom_safe_exp');
assert.equal(record.isCustomExperiment, true);
assert.equal(record.worryScore, 6);
assert.equal(record.afterWorrySet, false);
assert.equal(record.actualText, '');
assert.match(record.body, /待补/);
const cloud = page.buildCurrentCloudPayload();
assert.deepEqual(Object.keys(cloud).sort(), ['imperfection_list', 'judge_scales', 'repair_records', 'self_check_grid', 'value_weights']);
assert.equal(cloud.imperfection_list[0].title, record.title);
assert.equal(cloud.imperfection_list[0].isCustomExperiment, true);
assert.equal(cloud.imperfection_list[0].worryText, record.worryText);
assert.equal(cloud.judge_scales.worry_before, 6);
assert.equal(cloud.judge_scales.worry_after, undefined);
assert.equal(cloud.imperfection_list.length, 1);
storage.set(perfectionismFlow.scopedStorageKey('safehome:perfectionismPracticeLogs'), [
  ...perfectionismFlow.loadPracticeLogs(),
  {id: 'real-legacy-1', dateLabel: '12 月 1 日', title: '旧记录', body: '已存旧格式'},
]);
const cloudWithLegacy = page.buildCurrentCloudPayload();
const legacyCloudRecord = cloudWithLegacy.imperfection_list.find(item => !item.kind);
assert.deepEqual(Object.keys(legacyCloudRecord).sort(), ['body', 'date', 'title']);
""",
    "experiment_refill_and_recent": r"""
login('alice');
wx.pageScrollTo = options => assert.equal(options.selector, '#safe-experiment-form');
api.evaluateWritingFeedback = async () => ({});
const page = loadPage('pages/training-card/index.js');
page.data.activeWorkshop = 'experiment';
page.selectChildStage({currentTarget: {dataset: {stage: 'primary'}}});
page.buildWorkshopSubmissionPayload().saveLocal();
const preset = page.data.recentExperimentLogs[0];
assert.equal(preset.isCustomExperiment, false);
page.selectSafeExperiment({currentTarget: {dataset: {id: 'custom_safe_exp'}}});
for (const label of ['便笺留一处涂改', '靠垫不必摆齐', '照片不再反复挑选']) {
  page.data.customSafeExpLabel = label;
  page.buildWorkshopSubmissionPayload().saveLocal();
}
assert.equal(page.data.recentExperimentLogs.length, 3);
assert.equal(page.data.recentExperimentLogs[0].title, '照片不再反复挑选');
const record = page.data.recentExperimentLogs[1];
page.selectChildStage({currentTarget: {dataset: {stage: 'teen'}}});
page.editExperimentLogActual({currentTarget: {dataset: {id: record.id}}});
assert.equal(page.data.activeChildStage, 'primary');
assert.equal(page.data.selectedSafeExpId, 'custom_safe_exp');
assert.equal(page.data.customSafeExpLabel, record.title);
assert.equal(page.data.editingExperimentLogId, record.id);
assert.equal(page.data.worryScore, record.worryScore);
page.onAfterWorryScoreChange({detail: {value: 0}});
page.onActualTextInput({detail: {value: '靠垫歪一点也没有影响聊天'}});
const count = perfectionismFlow.loadPracticeLogs().length;
await page.completePerfectionismPractice(true);
assert.equal(perfectionismFlow.loadPracticeLogs().length, count);
const updated = perfectionismFlow.loadPracticeLogs().find(item => item.id === record.id);
assert.equal(updated.afterWorrySet, true);
assert.equal(updated.afterWorryScore, 0);
assert.equal(updated.title, record.title);
assert.equal(updated.dateLabel, record.dateLabel);
assert.match(updated.body, /实际 0/);
assert.equal(page.data.editingExperimentLogId, '');
assert.equal(page.buildCurrentCloudPayload().judge_scales.worry_after, 0);
page.editExperimentLogActual({currentTarget: {dataset: {id: preset.id}}});
assert.equal(page.data.selectedSafeExpId, preset.experimentId);
assert.equal(page.buildWorkshopSubmissionPayload().behavior, preset.title);
""",
    "experiment_account_isolation": r"""
const flow = perfectionismFlow;
login('alice');
const record = flow.appendPracticeLog({kind: 'experiment', title: '便笺留涂改', isCustomExperiment: true, worryScore: 4});
login('bob');
assert.equal(flow.filterExperimentLogs(flow.loadPracticeLogs()).length, 0);
assert.equal(flow.saveExperimentLogActual(record.id, {actualText: '不应该写入'}), null);
login('alice');
assert.equal(flow.loadPracticeLogs()[0].actualText, '');
let finish;
api.evaluateWritingFeedback = () => new Promise(resolve => { finish = resolve; });
const page = loadPage('pages/training-card/index.js');
page.data.activeWorkshop = 'experiment';
page.selectSafeExperiment({currentTarget: {dataset: {id: 'custom_safe_exp'}}});
page.data.customSafeExpLabel = '照片不反复挑选';
const pending = page.completePerfectionismPractice(true);
login('bob'); finish({}); await pending;
assert.equal(flow.filterExperimentLogs(flow.loadPracticeLogs()).length, 0);
login('alice'); assert.equal(flow.filterExperimentLogs(flow.loadPracticeLogs()).length, 1);
storage.delete('auth_token'); storage.delete('auth_user');
storage.set('safehome:perfectionismPracticeLogs', [{id: 'legacy', title: '旧格式', body: '原内容'}]);
assert.equal(flow.loadPracticeLogs()[0].id, 'legacy');
login('bob');
assert.equal(flow.loadPracticeLogs().some(item => item.id === 'legacy'), false);
""",
    "experiment_presets": r"""
const flow = perfectionismFlow;
assert.equal(flow.CUSTOM_SAFE_EXPERIMENT_ID, 'custom_safe_exp');
const previousIds = {
  all: ['all_wechat', 'all_livingroom', 'all_meal', 'all_repair'],
  preschool: ['pre_toy', 'pre_book', 'pre_meal', 'pre_handoff'],
  primary: ['pri_handwriting', 'pri_group', 'pri_plan', 'pri_repair'],
  teen: ['teen_desk', 'teen_one_sentence', 'teen_chat', 'teen_repair'],
};
const pools = [flow.SAFE_EXPERIMENT_OPTIONS];
for (const [stage, ids] of Object.entries(previousIds)) {
  const options = flow.getChildStageProfile(stage).safeExperiments;
  assert.ok(ids.every(id => options.some(item => item.id === id)));
  pools.push(options);
}
assert.ok(['wechat', 'livingroom', 'meal', 'stain', 'repair'].every(id => pools[0].some(item => item.id === id)));
for (const options of pools) {
  assert.equal(options.length, 6);
  assert.equal(new Set(options.map(item => item.id)).size, 6);
  for (const item of options) {
    assert.deepEqual(Object.keys(item).sort(), ['id', 'label', 'worry']);
    assert.ok(item.id && item.label && item.worry);
    assert.notEqual(item.id, flow.CUSTOM_SAFE_EXPERIMENT_ID);
  }
}
""",
    "experiment_log_helpers": r"""
const flow = perfectionismFlow;
const legacy = {id: 'legacy', title: '旧格式练习', body: '原来的回看内容'};
const records = [legacy, ...[4, 3, 2, 1].map(id => ({
  id: String(id), kind: 'experiment', title: '随手便笺', dateLabel: '12 月 4 日',
  isCustomExperiment: true, worryScore: 7, worryText: '怕写得不好', afterWorrySet: false,
  afterWorryScore: 0, actualText: '', body: '原内容',
}))];
const before = JSON.stringify(records);
assert.equal(flow.filterExperimentLogs(null).length, 0);
assert.deepEqual(Array.from(flow.filterExperimentLogs(records), item => item.id), ['4', '3', '2']);
const updated = flow.updateExperimentLogActual(records, '3', {actualText: '照样能看懂', afterWorrySet: true, afterWorryScore: 0});
assert.equal(JSON.stringify(records), before);
assert.strictEqual(updated[0], legacy);
assert.equal(updated[2].title, records[2].title);
assert.equal(updated[2].worryScore, 7);
assert.equal(updated[2].afterWorryScore, 0);
assert.match(updated[2].body, /实际 0/);
assert.match(updated[2].body, /照样能看懂/);
const merged = flow.mergeCloudAndLocalState({imperfection_list: [records[2], legacy]}, {imperfection_list: [updated[2]]});
assert.equal(merged.imperfection_list.length, 2);
assert.equal(merged.imperfection_list[0].actualText, '照样能看懂');
assert.equal(merged.imperfection_list[1].body, legacy.body);
assert.equal(flow.updateExperimentLogActual(null, 'missing', {}).length, 0);
login('alice');
storage.set(flow.scopedStorageKey('safehome:perfectionismPracticeLogs'), [legacy]);
const first = flow.appendPracticeLog(records[1]);
const second = flow.appendPracticeLog(records[2]);
assert.notEqual(first.id, second.id);
assert.equal(flow.loadPracticeLogs().find(item => item.id === 'legacy').body, legacy.body);
assert.equal(first.kind, 'experiment');
assert.equal(first.isCustomExperiment, true);
assert.equal(first.afterWorrySet, false);
assert.match(first.body, /待补/);
""",
    "experiment_selection_and_guide": r"""
const page = loadPage('pages/training-card/index.js');
const choose = id => page.selectSafeExperiment({currentTarget: {dataset: {id}}});
assert.equal(page.data.guideStripExpanded, false);
assert.ok(page.data.friendComfortText.includes('好家长'));
assert.ok(page.data.selfCommonText.includes('家长'));
choose('custom_safe_exp');
assert.equal(page.data.worryText, '');
page.onCustomSafeExpLabelInput({detail: {value: '朋友圈配文只看一遍直接发'}});
page.onWorryTextInput({detail: {value: '担心措辞不够好看'}});
page.onAfterWorryScoreChange({detail: {value: 0}});
page.onActualTextInput({detail: {value: '朋友照常回复了'}});
for (const stage of ['preschool', 'primary', 'teen', 'all']) {
  page.selectChildStage({currentTarget: {dataset: {stage}}});
  assert.equal(page.data.selectedSafeExpId, 'custom_safe_exp');
  assert.equal(page.data.customSafeExpLabel, '朋友圈配文只看一遍直接发');
  assert.equal(page.data.worryText, '担心措辞不够好看');
  assert.equal(page.data.actualText, '朋友照常回复了');
  assert.equal(page.data.afterWorrySet, true);
}
const option = page.data.safeExperimentOptions[1];
choose(option.id);
assert.equal(page.data.worryText, option.worry);
assert.equal(page.data.actualText, '');
assert.equal(page.data.afterWorrySet, false);
page.onWorryTextInput({detail: {value: '我自己写的担心'}});
choose('custom_safe_exp');
assert.equal(page.data.worryText, '我自己写的担心');
assert.equal(page.data.customSafeExpLabel, '朋友圈配文只看一遍直接发');
page.toggleGuideStrip(); assert.equal(page.data.guideStripExpanded, true);
page.switchWorkshop({currentTarget: {dataset: {workshop: 'experiment'}}});
assert.equal(page.data.guideStripExpanded, false);
page.toggleGuideStrip(); page.toggleGuideStrip();
assert.equal(page.data.guideStripExpanded, false);
""",
    "p601_labels": r"""
const assessment = loadPage('pages/assessment/index.js');
assessment.data.activeAudience = 'all';
assessment.data.allAssessments = [
  {id: 'ordinary', display_title: '日常自评', sensitive_category: 'none'},
  {id: 'sensitive', display_title: '敏感自评', sensitive_category: 'high'},
];
assessment.refreshVisibleAssessments();
const items = assessment.data.categories.flatMap(section => section.items);
assert.equal(items.find(item => item.id === 'ordinary').sensitive_label, '');
assert.equal(items.find(item => item.id === 'sensitive').sensitive_label, '需边界提示');
const flow = {exports: {}};
vm.runInNewContext(fs.readFileSync('apps/miniprogram/utils/perfectionismFlow.js', 'utf8'), {
  module: flow, wx, require: name => {
    assert.equal(name, './authGuard');
    return auth;
  },
});
assert.equal(flow.exports.PIE_INITIAL_NOW[0].id, 'mother');
assert.equal(flow.exports.PIE_INITIAL_NOW[0].label, '养育与陪伴');
assert.equal(flow.exports.PIE_INITIAL_EASE[0].id, 'mother');
assert.equal(flow.exports.PIE_INITIAL_EASE[0].label, '养育与陪伴');
assert.ok(!flow.exports.SELF_CHECK_GRID_META.boundaryNotice.includes('L0'));
""",
    "snapshots": r"""
login('alice');
storage.set('safehome_saved_pattern_snapshots', [{id: 'legacy', snapshot: {sections: []}}]);
api.getDeepReportPreview = async () => ({});
api.getLatestDeepReport = async () => ({id: 'alice-report', user_id: 'alice', sections: [], permanently_readable: true});
const page = loadPage('pages/weekly-report/index.js');
page.loadReport = () => {};
page.onLoad({tab: 'deep'}); await settle();
assert.equal(storage.has('safehome_saved_pattern_snapshots'), false);
assert.equal(storage.get('safehome_saved_pattern_snapshots:alice')[0].snapshot.user_id, 'alice');
login('bob');
storage.set('safehome_saved_pattern_snapshots:bob', storage.get('safehome_saved_pattern_snapshots:alice'));
page.onShow(); assert.equal(page.data.historySnapshots.length, 0);
page.onSelectHistorySnapshot({detail: {id: 'alice-report'}});
assert.notEqual(page.data.deepReport?.user_id, 'alice'); await settle();
assert.equal(page.data.historySnapshots.length, 0);
""",
    "logout": r"""
login('alice');
for (const key of ['safehome_saved_pattern_snapshots', 'safehome_saved_pattern_snapshots:alice', 'safehome_peer_resonance', 'safehome_peer_resonance:user:alice', 'safehome_gentle_reminder_once:user:alice']) storage.set(key, {});
storage.set('safehome_home_micro_records', [{owner_id: 'alice', client_id: 'pending', sync_stage: 'diary'}]);
storage.set('safehome_peer_resonance:guest', {guest: true});
const app = loadPage('app.js');
app.globalData = {user: {id: 'alice'}, token: 'token-alice'};
storage.delete('auth_user'); storage.delete('auth_token'); app.logout();
for (const key of ['safehome_saved_pattern_snapshots', 'safehome_saved_pattern_snapshots:alice', 'safehome_peer_resonance', 'safehome_peer_resonance:user:alice', 'safehome_gentle_reminder_once:user:alice']) assert.equal(storage.has(key), false, key);
assert.equal(storage.has('safehome_peer_resonance:guest'), true);
assert.equal(storage.get('safehome_home_micro_records')[0].owner_id, 'alice');
""",
    "guest_grounding": r"""
const page = home(); page.onRecordAfter({detail: {value: 9}}); await settle();
assert.equal(page.data.grounding, true); assert.equal(page.data.afterValue, 9);
assert.match(page.data.afterMessage, /更紧|别硬撑/); assert.match(page.data.afterMessage, /手机|本机/);
const pending = storage.get('safehome_home_micro_records');
assert.ok(pending[0].client_id); assert.ok(pending[0].at);
""",
    "partial_save": r"""
login('alice'); let thermometerCalls = 0; let diaryCalls = 0; let checkinCalls = 0; let failCheckin = true;
const submissionIds = [];
api.createEmotionThermometer = async () => { thermometerCalls += 1; return {}; };
api.createDiary = async () => { diaryCalls += 1; return {}; };
api.createCheckin = async payload => { checkinCalls += 1; submissionIds.push(payload.client_submission_id); if (failCheckin) throw Error('offline'); return {}; };
const page = home(); page.onRecordAfter({detail: {value: 9}}); await settle();
assert.equal(page.data.afterValue, 9); assert.equal(page.data.grounding, true);
assert.match(page.data.afterMessage, /暂未同步/);
const pending = storage.get('safehome_home_micro_records');
assert.equal(pending.length, 1); assert.equal(pending[0].sync_stage, 'checkin'); assert.equal(pending[0].owner_id, 'alice');
failCheckin = false; await page.loadBootstrap(); await settle();
assert.equal(thermometerCalls, 0); assert.equal(diaryCalls, 0); assert.equal(checkinCalls, 2);
assert.ok(submissionIds[0]); assert.equal(submissionIds[0], submissionIds[1]);
assert.equal(storage.get('safehome_home_micro_records').length, 0);
""",
    "legacy_unowned_queue": r"""
storage.set('safehome_home_micro_records', [{at: 1700000000000, after: 4, before: 6, cluster_id: 'CL-01'}]);
let thermometerCalls = 0; let diaryCalls = 0;
api.createEmotionThermometer = async () => {thermometerCalls += 1; return {};};
api.createDiary = async () => {diaryCalls += 1; return {};};
login('alice'); const page = home(); page.onShow(); await settle();
assert.equal(thermometerCalls, 0); assert.equal(diaryCalls, 0);
assert.equal(storage.get('safehome_home_micro_records').length, 1);
""",
    "guest_sync": r"""
const page = home(); page.onRecordAfter({detail: {value: 4}}); await settle();
const originalId = storage.get('safehome_home_micro_records')[0].client_id;
let thermometerCalls = 0; let diaryCalls = 0; let checkinCalls = 0; let bootstrapCalls = 0;
api.createEmotionThermometer = async () => { thermometerCalls += 1; return {}; };
api.createDiary = async () => { diaryCalls += 1; return {}; };
api.createCheckin = async payload => { checkinCalls += 1; assert.ok(payload.client_submission_id.includes(originalId)); assert.equal(payload.completed, true); assert.equal(payload.emotion_before, 5); assert.equal(payload.emotion_after, 4); return {}; };
api.getHomeBootstrap = async () => { bootstrapCalls += 1; return {pattern_progress: {record_count: checkinCalls}}; };
login('alice'); page.onShow(); await settle();
assert.equal(thermometerCalls, 0); assert.equal(diaryCalls, 0); assert.equal(checkinCalls, 1);
assert.equal(storage.get('safehome_home_micro_records').length, 0); assert.match(page.data.progress.text, /已记录 1 次/);
page.onShow(); await settle(); assert.equal(checkinCalls, 1); assert.ok(bootstrapCalls >= 1);
""",
    "user_scopes_and_retry": r"""
const page = home(); page.onReminderToggle({detail: {value: true}});
assert.equal(storage.get('safehome_gentle_reminder_once:guest').enabled, true);
page.showCard('test-card', page.currentCluster(), {}, false); page.onResonate(); await settle();
assert.ok(storage.get('safehome_peer_resonance:guest')['CL-01']);
login('alice'); page.onShow(); await settle(); assert.equal(page.data.reminderOn, false); assert.equal(page.data.peer?.resonated || false, false);
page.onReminderToggle({detail: {value: true}}); assert.equal(storage.get('safehome_gentle_reminder_once:user:alice').enabled, true);
let thermometerCalls = 0; const tracked = [];
api.createEmotionThermometer = async () => { thermometerCalls += 1; return {}; };
api.trackProductEvent = async (name, props) => { tracked.push({name, props}); return {}; };
page.scheduleRecord(5); for (const [id, callback] of [...timers]) { timers.delete(id); callback(); }
await settle(); assert.equal(thermometerCalls, 0); assert.equal(page._triageRecorded, true);
assert.equal(tracked.filter(e => e.name === 'triage_complete').length, 1);
page._triageRecorded = false;
page.scheduleRecord(5); for (const [id, callback] of [...timers]) { timers.delete(id); callback(); }
await settle(); assert.equal(thermometerCalls, 0); assert.equal(tracked.filter(e => e.name === 'triage_complete').length, 2);
""",
    "session_switch": r"""
login('alice'); const page = home(); let resolveCheckin; let checkinCalls = 0;
api.createCheckin = () => { checkinCalls += 1; return new Promise(resolve => {resolveCheckin = resolve;}); };
page.onRecordAfter({detail: {value: 4}}); await settle(); login('bob'); page.onShow();
assert.equal(storage.get('safehome_home_micro_records')[0].owner_id, 'alice');
assert.equal(storage.get('safehome_home_micro_records')[0].sync_stage, 'checkin');
resolveCheckin({}); await settle();
assert.equal(checkinCalls, 1); assert.equal(storage.get('safehome_home_micro_records').length, 0);
assert.equal(page.data.afterMessage, '');
""",
    "canvas": r"""
const page = loadPage('pages/training-card/index.js');
page.pieCanvasRect = {left: 20, top: 500, width: 300, height: 300};
const point = page.resolveCanvasTouchPoint({touches: [{x: 30, y: 40, clientX: 50, clientY: 140}]});
assert.equal(point.x, 30); assert.equal(point.y, 40);
wx.createSelectorQuery = () => ({in() {return this;}, select() {return this;}, boundingClientRect() {return this;}, exec(callback) {callback([{left: 20, top: 100, width: 300, height: 300}]);}});
page.onPageScroll({scrollTop: 400}); for (const [id, callback] of [...timers]) { timers.delete(id); callback(); }
const fallback = page.resolveCanvasTouchPoint({changedTouches: [{clientX: 50, clientY: 140}]});
assert.equal(fallback.x, 30); assert.equal(fallback.y, 40);
page.onPageScroll({scrollTop: 450});
const immediate = page.resolveCanvasTouchPoint({touches: [{clientX: 50, clientY: 90}]});
assert.equal(immediate.y, 40);
""",
    "failed_guest_retry_and_owner": r"""
const page = home(); page.onRecordAfter({detail: {value: 4}}); await settle();
let checkinCalls = 0; let fail = true;
api.createCheckin = async () => {checkinCalls += 1; if (fail) throw Error('offline'); return {};};
login('alice'); page.onShow(); await settle();
assert.equal(checkinCalls, 1);
assert.equal(storage.get('safehome_home_micro_records')[0].sync_stage, 'checkin');
assert.equal(storage.get('safehome_home_micro_records')[0].owner_id, 'alice');
login('bob'); page.onShow(); await settle();
assert.equal(checkinCalls, 1);
fail = false; login('alice'); page.onShow(); await settle();
assert.equal(checkinCalls, 2);
assert.equal(storage.get('safehome_home_micro_records').length, 0);
""",
    "late_snapshot_and_bootstrap": r"""
login('alice');
let resolveLatest; let resolveBootstrap;
api.getDeepReportPreview = async () => ({});
api.getLatestDeepReport = () => new Promise(resolve => {resolveLatest = resolve;});
const report = loadPage('pages/weekly-report/index.js');
report.loadDeepTab();
api.getHomeBootstrap = () => new Promise(resolve => {resolveBootstrap = resolve;});
const page = home(); page.onShow(); await settle();
login('bob');
resolveLatest({id: 'alice', sections: {}, permanently_readable: true});
resolveBootstrap({pattern_progress: {record_count: 99}}); await settle();
assert.equal(storage.has('safehome_saved_pattern_snapshots:bob'), false);
assert.equal(report.data.deepReport, null);
assert.doesNotMatch(page.data.progress.text, /99/);
""",
    "api_transport_and_consent_session": r"""
login('alice'); const calls = [];
wx.request = options => {calls.push(options); options.success({statusCode: 200, data: {ok: true, data: {id: 'saved'}}});};
const client = loadApi();
await client.createEmotionThermometer({intensity_level: 4, client_submission_id: 'stable-temp'});
await client.createDiary({scene: '作业', event_description: '合成', parent_emotion: '紧张', client_submission_id: 'stable-diary'});
await client.getWeeklyReport(); await client.getCardDetail('three_second_pause');
assert.equal(calls[0].header['Idempotency-Key'], 'stable-temp');
assert.equal(calls[1].header['Idempotency-Key'], 'stable-diary');
assert.equal(calls[0].data.user_id, 'alice');
assert.match(calls[2].url, /\/api\/weekly-report\?/);
assert.match(calls[3].url, /\/api\/cards\/three_second_pause$/);
let finishConsent;
consent = () => new Promise(resolve => {finishConsent = resolve;});
const pending = client.createDiary({scene: '作业', event_description: 'A的合成记录', parent_emotion: '紧张'});
login('bob'); finishConsent(true);
await assert.rejects(pending, error => error.code === 'auth_session_changed');
assert.equal(calls.length, 4);
wx.request = options => options.success({statusCode: 403, data: {ok: false, error: {code: 'wechat_phone_permission_denied'}}});
await assert.rejects(client.phoneLogin({}), error => error.message === '手机号登录暂不可用，请使用微信或账号登录。');
""",
}


def test_experiment_structured_cloud_roundtrip(app, owner):
    script = NODE_HARNESS + r"""
login('alice');
const page = loadPage('pages/training-card/index.js');
page.data.activeWorkshop = 'experiment';
page.selectSafeExperiment({currentTarget: {dataset: {id: 'custom_safe_exp'}}});
page.data.customSafeExpLabel = '便笺留一处涂改';
page.data.worryText = '担心字迹不够整齐';
page.data.actualText = '我照样看懂了便笺';
page.data.afterWorrySet = true;
page.data.afterWorryScore = 0;
page.buildWorkshopSubmissionPayload().saveLocal();
console.log(JSON.stringify(page.buildCurrentCloudPayload()));
"""
    result = subprocess.run(["node", "-e", script], cwd=ROOT, capture_output=True, text=True, encoding="utf-8", timeout=20)
    assert result.returncode == 0, result.stdout + result.stderr
    state = json.loads(result.stdout)
    client = app.test_client()
    saved = client.post("/api/perfectionism/state", headers=owner[1], json={"state": state, "expected_version": 0})
    assert saved.status_code == 200, saved.get_json()
    assert saved.get_json()["data"]["state"] == state
    restored = client.get("/api/perfectionism/state", headers=owner[1]).get_json()["data"]["state"]
    record = restored["imperfection_list"][0]
    assert record["title"] == "便笺留一处涂改"
    assert record["kind"] == "experiment"
    assert record["isCustomExperiment"] is True
    assert record["afterWorrySet"] is True
    assert record["afterWorryScore"] == 0
    assert record["actualText"] == "我照样看懂了便笺"


def test_experiment_layout_contract():
    page = ROOT / "apps/miniprogram/pages/training-card"
    markup = (page / "index.wxml").read_text(encoding="utf-8")
    styles = (page / "index.wxss").read_text(encoding="utf-8")
    experiment = markup.split('<!-- 微练 3：微瑕小实验 -->', 1)[1].split('<!-- 微练 4：先降温再写 -->', 1)[0]
    assert experiment.index('wx:for="{{safeExperimentOptions}}"') < experiment.index('data-id="custom_safe_exp"')
    assert '''aria-checked="{{selectedSafeExpId === 'custom_safe_exp'}}"''' in experiment
    assert '''wx:if="{{selectedSafeExpId === 'custom_safe_exp'}}"''' in experiment
    custom_input = re.search(r'<input\s[^>]*value="{{customSafeExpLabel}}"[^>]*/>', experiment).group()
    assert 'maxlength="60"' in custom_input
    assert 'placeholder="例如：朋友圈配文只看一遍直接发"' in custom_input
    assert 'bindinput="onCustomSafeExpLabelInput"' in custom_input
    assert 'bindtap="editExperimentLogActual"' in experiment
    assert 'wx:for="{{recentExperimentLogs}}"' in experiment
    guide = re.search(r'<block wx:if="{{guideStripExpanded}}">(.*?)</block>', markup, re.S).group(1)
    assert '<companion-guide-strip' in guide
    assert 'aria-expanded="{{guideStripExpanded}}"' in markup
    assert '查看 1 分钟做法与写法示例' in markup
    for selector in ('.pp-guide-toggle', '.pp-experiment-input', '.pp-experiment-refill', '.pp-option-row'):
        rule = re.search(re.escape(selector) + r'\s*{([^}]+)}', styles).group(1)
        assert int(re.search(r'min-height:\s*(\d+)rpx', rule).group(1)) >= 88


def test_custom_swap_workshop_layout_contract():
    page = ROOT / "apps/miniprogram/pages/hot-topics"
    markup = (page / "index.wxml").read_text(encoding="utf-8")
    styles = (page / "index.wxss").read_text(encoding="utf-8")
    workshop_start = markup.index('<view class="p3-card phrase-card custom-swap-workshop">')
    workshop = markup[workshop_start:markup.index('<!-- 卡 2：', workshop_start)]
    assert markup.index('bindtap="toggleSwapFlip"') < workshop_start < markup.index('<!-- 卡 2：')
    assert 'aria-expanded="{{customWorkshopOpen}}"' in workshop
    assert 'wx:if="{{customWorkshopOpen}}"' in workshop
    assert '+ 写下我的气话，做一张专属翻卡' in workshop
    for field, limit, handler in (
        ("customRawPhrase", 80, "onCustomRawPhraseInput"),
        ("customBetterPhrase", 120, "onCustomBetterPhraseInput"),
    ):
        control = re.search(r'<textarea[^>]*value="{{' + field + r'}}"[^>]*/>', workshop).group()
        assert f'maxlength="{limit}"' in control
        assert f'bindinput="{handler}"' in control
        assert 'class="custom-swap-input"' in control
    assert 'placeholder="例如：说了八百遍怎么还是磨蹭！"' in workshop
    assert 'range="{{phraseScenes}}" value="{{customSceneIndex}}"' in workshop
    assert 'bindchange="onCustomSceneChange"' in workshop
    assert 'wx:for="{{customSuggestions}}"' in workshop
    assert 'aria-pressed="{{customBetterPhrase === item}}"' in workshop
    assert 'bindtap="selectCustomSuggestion"' in workshop
    assert 'bindtap="generateCustomSwap">生成我的翻卡</button>' in workshop
    assert "{{currentSwap.isCustom ? '我的翻卡' : '示例'}}" in markup
    assert '<button wx:if="{{currentSwap.isCustom}}" class="custom-swap-delete" bindtap="deleteCurrentCustomSwap">删除这张自建卡</button>' in markup
    for handler in ("toggleSwapFlip", "nextSwap", "toggleSwapReadAlong", "saveCurrentSwapTonight", "openCardById"):
        assert f'bindtap="{handler}"' in markup
    assert '好妈妈' not in markup
    assert '其他妈妈' not in markup
    assert '好家长' in markup
    assert '其他家长的心里话' in markup
    for forbidden in ("·", "免费紧急", "免费拨打"):
        assert forbidden not in workshop
    for selector in (
        ".custom-swap-toggle", ".custom-swap-input", ".custom-swap-scene",
        ".custom-swap-suggestion", ".custom-swap-generate", ".custom-swap-delete",
    ):
        rule = re.search(re.escape(selector) + r'\s*{([^}]+)}', styles).group(1)
        assert int(re.search(r'min-height:\s*(\d+)rpx', rule).group(1)) >= 88


@pytest.mark.parametrize("case", NODE_CASES)
def test_miniprogram_behavior(case):
    script = NODE_HARNESS + "\n(async () => {\n" + NODE_CASES[case] + "\n})().catch(error => {console.error(error); process.exitCode = 1;});"
    result = subprocess.run(["node", "-e", script], cwd=ROOT, capture_output=True, text=True, encoding="utf-8", timeout=20)
    assert result.returncode == 0, result.stdout + result.stderr


@pytest.fixture(scope="module")
def app(tmp_path_factory):
    environment = pytest.MonkeyPatch()
    for name, value in {
        "APP_ENV": "development", "DB_PROVIDER": "sqlite",
        "DATABASE_PATH": str(tmp_path_factory.mktemp("r3-db") / "r3.sqlite3"),
        "CONTENT_DIR": str(ROOT / "content"), "COMMERCE_ENABLED": "0",
        "CONTENT_GOVERNANCE_PUBLISH_ENABLED": "0",
    }.items():
        environment.setenv(name, value)
    for name in list(sys.modules):
        if name in {"app", "config", "database", "models"} or name.startswith(("routes.", "services.")):
            sys.modules.pop(name, None)
    application = importlib.import_module("app").app
    application.config["TESTING"] = True
    yield application
    environment.undo()


@pytest.fixture
def owner(app):
    database = importlib.import_module("database")
    user_id = database.new_id("r3-parent")
    with app.app_context(), database.get_connection() as conn:
        database.ensure_user(conn, user_id)
        conn.execute("UPDATE users SET role = 'parent', status = 'active' WHERE id = ?", (user_id,))
        user = dict(conn.execute("SELECT * FROM users WHERE id = ?", (user_id,)).fetchone())
        conn.commit()
        token = importlib.import_module("routes.auth_utils").generate_auth_token(user)
    return user_id, {"Authorization": "Bearer " + token}


@pytest.mark.parametrize("key_source", ["body", "header"])
def test_thermometer_retry_is_idempotent_and_actor_scoped(app, owner, key_source):
    client = app.test_client()
    payload = {"intensity_level": 4, "scene_cluster": "CL-01"}
    headers = dict(owner[1])
    if key_source == "body":
        payload["client_submission_id"] = "r3-stable-thermometer"
    else:
        headers["Idempotency-Key"] = "r3-stable-thermometer"
    first = client.post("/api/emotion-thermometer", headers=headers, json=payload)
    replay = client.post("/api/emotion-thermometer", headers=headers, json=payload)
    assert first.status_code == 201, first.get_json()
    assert replay.status_code == 200, replay.get_json()
    assert first.get_json()["data"] == replay.get_json()["data"]
    assert client.post("/api/emotion-thermometer", headers=headers, json={**payload, "intensity_level": 5}).status_code == 409
    database = importlib.import_module("database")
    with database.get_connection() as conn:
        assert conn.execute("SELECT COUNT(*) AS count FROM emotion_thermometer WHERE user_id = ?", (owner[0],)).fetchone()["count"] == 1
        assert conn.execute("SELECT COUNT(*) AS count FROM core_idempotency_records WHERE actor_id = ?", (owner[0],)).fetchone()["count"] == 1
    with app.app_context(), database.get_connection() as conn:
        other_id = database.new_id("r3-other")
        database.ensure_user(conn, other_id)
        user = dict(conn.execute("SELECT * FROM users WHERE id = ?", (other_id,)).fetchone())
        conn.commit()
        other_token = importlib.import_module("routes.auth_utils").generate_auth_token(user)
    other = client.post("/api/emotion-thermometer", headers={**headers, "Authorization": "Bearer " + other_token}, json=payload)
    assert other.status_code == 201, other.get_json()
    assert other.get_json()["data"]["id"] != first.get_json()["data"]["id"]


def test_consumer_diary_weekly_privacy_card_contracts(app, owner):
    client = app.test_client()
    payload = {
        "scene": "作业拖延", "event_description": "首页微动作练习：紧绷分从5分到4分",
        "parent_emotion": "紧张", "parent_emotion_intensity": 4,
        "client_submission_id": "r3-stable-diary",
    }
    first = client.post("/api/diaries", headers=owner[1], json=payload)
    assert first.status_code == 201, first.get_json()
    replay = client.post("/api/diaries", headers=owner[1], json=payload)
    assert replay.status_code == 200
    assert replay.get_json()["data"]["id"] == first.get_json()["data"]["id"]
    assert first.get_json()["data"]["user_id"] == owner[0]
    assert "risk_assessment" in first.get_json()["data"]
    weekly = client.get("/api/weekly-report", headers=owner[1])
    assert weekly.status_code == 200, weekly.get_json()
    report = weekly.get_json()["data"]
    for key in ("frequent_scenes", "frequent_emotions", "common_patterns", "completed_cards", "practice_pairs", "top_intensity_moments"):
        assert isinstance(report[key], list), key
    privacy = client.get("/api/privacy/export-my-data", headers=owner[1])
    assert privacy.status_code == 200, privacy.get_json()
    assert "boundary_notice" in privacy.get_json()["data"]
    assert client.get("/api/privacy/export-my-data?user_id=other-owner", headers=owner[1]).status_code == 403
    cards = client.get("/api/cards").get_json()["data"]["items"]
    assert cards
    detail = client.get("/api/cards/" + cards[0]["id"])
    assert detail.status_code == 200
    card = detail.get_json()["data"]
    assert card["id"] == cards[0]["id"]
    assert isinstance(card["steps"], list)
    assert client.get("/api/cards/does-not-exist").status_code == 404
    assert client.get("/healthz").status_code == 200


@pytest.mark.parametrize("count,stage", [(0, "locked"), (2, "locked"), (3, "initial_preview"), (6, "initial_preview"), (7, "deepened")])
def test_home_and_deep_report_share_3_7_unlock_contract(app, owner, count, stage):
    database = importlib.import_module("database")
    with database.get_connection() as conn:
        for index in range(count):
            timestamp = database.now_iso()
            conn.execute(
                "INSERT INTO emotion_diaries (id, user_id, scene, event_description, parent_emotion, parent_emotion_intensity, created_at, updated_at) VALUES (?, ?, '作业拖延', '合成记录', '紧张', 4, ?, ?)",
                (database.new_id("r3-diary"), owner[0], timestamp, timestamp),
            )
        conn.commit()
    client = app.test_client()
    preview = client.get("/api/deep-report/preview", headers=owner[1]).get_json()["data"]
    progress = client.get("/api/home/bootstrap", headers=owner[1]).get_json()["data"]["pattern_progress"]
    assert preview["record_count"] == progress["record_count"] == count
    assert preview["unlock_stage"] == progress["unlock_stage"] == stage
    assert preview["initial_threshold"] == progress["initial_threshold"] == 3
    assert preview["deepened_threshold"] == progress["deepened_threshold"] == 7
    assert preview["eligible"] is (count >= 3)
    generated = client.post("/api/deep-report", headers=owner[1])
    assert generated.status_code == (409 if count < 3 else 200), generated.get_json()
    if count >= 3:
        assert generated.get_json()["data"]["eligibility"]["unlock_stage"] == stage
