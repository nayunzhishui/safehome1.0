"""Round-three mini-program behavior and consumer API contracts."""

import importlib
from pathlib import Path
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
function loadPage(relative) {
  const filename = path.resolve('apps/miniprogram', relative);
  const nativeRequire = createRequire(filename);
  let definition;
  const context = {
    wx, console, Date, Promise,
    setTimeout(callback) { const id = ++timerId; timers.set(id, callback); return id; },
    clearTimeout: id => timers.delete(id),
    setInterval() { return 1; }, clearInterval() {},
    Page: value => { definition = value; }, App: value => { definition = value; },
    require(name) {
      if (name.endsWith('/services/api')) return {createSafeHomeApi: () => api};
      if (name.endsWith('/utils/authGuard')) return auth;
      if (name.endsWith('/utils/safetyState')) return safety;
      if (name.endsWith('/utils/greeting')) return {buildGreeting: () => ({})};
      if (name.endsWith('/utils/nav-metrics')) return {navMetrics: () => ({navBottom: 0})};
      if (name.endsWith('/utils/commerce')) return {getPlatform: () => 'android'};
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
"""


NODE_CASES = {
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
login('alice'); let thermometerCalls = 0; let diaryCalls = 0; let failDiary = true;
const submissionIds = [];
api.createEmotionThermometer = async () => { thermometerCalls += 1; return {}; };
api.createDiary = async payload => { diaryCalls += 1; submissionIds.push(payload.client_submission_id); if (failDiary) throw Error('offline'); return {}; };
const page = home(); page.onRecordAfter({detail: {value: 9}}); await settle();
assert.equal(page.data.afterValue, 9); assert.equal(page.data.grounding, true);
assert.match(page.data.afterMessage, /降温分数已保存/); assert.match(page.data.afterMessage, /练习笔记.*暂未同步/);
const pending = storage.get('safehome_home_micro_records');
assert.equal(pending.length, 1); assert.equal(pending[0].sync_stage, 'diary'); assert.equal(pending[0].owner_id, 'alice');
failDiary = false; await page.loadBootstrap(); await settle();
assert.equal(thermometerCalls, 1); assert.equal(diaryCalls, 2);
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
let thermometerCalls = 0; let diaryCalls = 0; let bootstrapCalls = 0;
api.createEmotionThermometer = async payload => { thermometerCalls += 1; assert.ok(payload.client_submission_id.includes(originalId)); return {}; };
api.createDiary = async payload => { diaryCalls += 1; assert.ok(payload.client_submission_id.includes(originalId)); return {}; };
api.getHomeBootstrap = async () => { bootstrapCalls += 1; return {pattern_progress: {record_count: diaryCalls}}; };
login('alice'); page.onShow(); await settle();
assert.equal(thermometerCalls, 1); assert.equal(diaryCalls, 1);
assert.equal(storage.get('safehome_home_micro_records').length, 0); assert.match(page.data.progress.text, /已记录 1 次/);
page.onShow(); await settle(); assert.equal(thermometerCalls, 1); assert.equal(diaryCalls, 1); assert.ok(bootstrapCalls >= 1);
""",
    "user_scopes_and_retry": r"""
const page = home(); page.onReminderToggle({detail: {value: true}});
assert.equal(storage.get('safehome_gentle_reminder_once:guest').enabled, true);
page.showCard('test-card', page.currentCluster(), {}, false); page.onResonate(); await settle();
assert.ok(storage.get('safehome_peer_resonance:guest')['CL-01']);
login('alice'); page.onShow(); await settle(); assert.equal(page.data.reminderOn, false); assert.equal(page.data.peer?.resonated || false, false);
page.onReminderToggle({detail: {value: true}}); assert.equal(storage.get('safehome_gentle_reminder_once:user:alice').enabled, true);
let thermometerCalls = 0;
api.createEmotionThermometer = async () => { thermometerCalls += 1; throw Error('offline'); };
page.scheduleRecord(5); for (const [id, callback] of [...timers]) { timers.delete(id); callback(); }
await settle(); assert.equal(page._triageRecorded, false);
page.scheduleRecord(5); for (const [id, callback] of [...timers]) { timers.delete(id); callback(); }
await settle(); assert.equal(thermometerCalls, 2);
""",
    "session_switch": r"""
login('alice'); const page = home(); let resolveThermometer; let diaryCalls = 0;
api.createEmotionThermometer = () => new Promise(resolve => {resolveThermometer = resolve;});
api.createDiary = async () => {diaryCalls += 1;};
page.onRecordAfter({detail: {value: 4}}); await settle(); login('bob'); page.onShow(); resolveThermometer({}); await settle();
assert.equal(diaryCalls, 0); assert.equal(storage.get('safehome_home_micro_records')[0].owner_id, 'alice');
assert.equal(storage.get('safehome_home_micro_records')[0].sync_stage, 'diary'); assert.equal(page.data.afterMessage, '');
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
let thermometerCalls = 0; let diaryCalls = 0; let fail = true;
api.createEmotionThermometer = async () => {thermometerCalls += 1; return {};};
api.createDiary = async () => {diaryCalls += 1; if (fail) throw Error('offline'); return {};};
login('alice'); page.onShow(); await settle();
assert.equal(thermometerCalls, 1); assert.equal(diaryCalls, 1);
assert.equal(storage.get('safehome_home_micro_records')[0].sync_stage, 'diary');
login('bob'); page.onShow(); await settle();
assert.equal(thermometerCalls, 1); assert.equal(diaryCalls, 1);
fail = false; login('alice'); page.onShow(); await settle();
assert.equal(thermometerCalls, 1); assert.equal(diaryCalls, 2);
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
