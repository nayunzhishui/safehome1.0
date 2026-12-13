const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { webcrypto } = require("node:crypto");
const root = path.resolve(__dirname, "..");
const ts = require(path.join(root, "apps/web/node_modules/typescript"));

function storage() {
  const values = new Map();
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, String(value)),
    removeItem: (key) => values.delete(key),
  };
}

function browser() {
  const timers = new Map();
  let nextTimer = 0;
  return {
    localStorage: storage(), sessionStorage: storage(), crypto: webcrypto, timers,
    setTimeout(callback) { timers.set(++nextTimer, callback); return nextTimer; },
    clearTimeout(timer) { timers.delete(timer); },
    runTimers() {
      const pending = [...timers.values()];
      timers.clear();
      pending.forEach((callback) => callback());
    },
  };
}

function hooks() {
  const slots = [];
  const effects = [];
  let cursor = 0;
  let render;
  let dirty = true;
  const same = (first, second) => first && second && first.length === second.length && first.every((value, index) => Object.is(value, second[index]));
  const react = {
    createElement: (type, props, ...children) => ({ type, props, children }),
    useState(initial) {
      const index = cursor++;
      if (!slots[index]) slots[index] = { value: typeof initial === "function" ? initial() : initial };
      return [slots[index].value, (value) => {
        const next = typeof value === "function" ? value(slots[index].value) : value;
        if (!Object.is(next, slots[index].value)) { slots[index].value = next; dirty = true; }
      }];
    },
    useRef(value) {
      const index = cursor++;
      if (!slots[index]) slots[index] = { current: value };
      return slots[index];
    },
    useEffect(callback, deps) {
      const index = cursor++;
      if (!slots[index] || !same(slots[index].deps, deps)) {
        const previous = slots[index];
        slots[index] = { deps, cleanup: previous?.cleanup };
        effects.push(() => {
          slots[index].cleanup?.();
          slots[index].cleanup = callback();
        });
      }
    },
    useMemo(callback) { return callback(); },
    useCallback(callback) { return callback; },
    useSyncExternalStore(subscribe, snapshot) {
      react.useEffect(() => subscribe(() => { dirty = true; }), [subscribe]);
      return snapshot();
    },
  };
  return {
    react, slots,
    mount(callback) { render = callback; dirty = true; },
    update() { dirty = true; },
    async settle() {
      for (let turn = 0; turn < 16; turn += 1) {
        if (dirty) {
          dirty = false;
          cursor = 0;
          render();
          effects.splice(0).forEach((effect) => effect());
        }
        await new Promise((resolve) => setImmediate(resolve));
      }
      assert.equal(dirty, false, "hook effects did not settle");
    },
    unmount() { slots.forEach((slot) => slot?.cleanup?.()); },
  };
}

function load(relativePath, window, dependencies = {}) {
  const filename = path.join(root, relativePath);
  const source = ts.transpileModule(fs.readFileSync(filename, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React, esModuleInterop: true },
  }).outputText;
  const module = { exports: {} };
  vm.runInNewContext(source, {
    window, module, exports: module.exports, URLSearchParams, console, Uint8Array,
    require(name) {
      if (name.endsWith(".css")) return {};
      assert.ok(Object.hasOwn(dependencies, name), "unmocked dependency: " + name);
      return dependencies[name];
    },
  }, { filename });
  return module.exports;
}

const emptyCloud = () => ({ value_weights: {}, judge_scales: {}, imperfection_list: [], repair_records: [], self_check_grid: {} });
class DomainApiError extends Error {
  constructor(status, details) { super("domain error"); this.status = status; this.details = details; }
}

async function workshopIsolation() {
  const window = browser();
  const runtime = hooks();
  const auth = load("apps/web/src/services/authState.ts", window);
  const posts = [];
  let offline = true;
  let nextGet;
  let nextSave;
  const cloud = {
    async getPerfectionismState() {
      if (nextGet) { const pending = nextGet; nextGet = null; return pending; }
      if (offline) throw new Error("offline");
      return { version: 0, state: emptyCloud() };
    },
    async savePerfectionismState(state, version) {
      posts.push({ owner: auth.getUser().id, state });
      if (nextSave) { const pending = nextSave; nextSave = null; return pending; }
      if (offline) throw new Error("offline");
      return { version: version + 1, state };
    },
  };
  const slices = [{ id: "rest", label: "rest", pct: 100, color: "green" }];
  const sync = load("apps/web/src/components/topic/perfectionismCloudSync.ts", window, {
    react: runtime.react,
    "../../services/authState": auth,
    "../../services/domains/httpClient": { DomainApiError },
    "../../services/domains/parentCompanionApi": cloud,
    "./ValuePieWorkshop": { INITIAL_NOW_SLICES: slices, PIE_SLICE_PALETTE: ["green"], rebalanceSlices: (value) => value },
    "./MicroExperimentWorkshop": { SAFE_EXPERIMENTS: [{ id: "test", defaultWorry: "" }] },
  });
  let local = { nowSlices: slices, refereeVolume: 4, worryScale: 7, actualScale: null, expId: "test", worryText: "", actualText: "", tonightPhrases: [] };
  const apply = (patch) => {
    const changed = JSON.stringify(local) !== JSON.stringify({ ...local, ...patch });
    local = { ...local, ...patch };
    if (changed) runtime.update();
  };
  auth.saveAuthSession("token-A", { id: "A", role: "parent" });
  runtime.mount(() => sync.usePerfectionismCloudSync(local, apply));
  await runtime.settle();
  local = { ...local, actualText: "A-private-offline-draft", tonightPhrases: ["A-private-phrase"] };
  runtime.update();
  await runtime.settle();
  const draftA = JSON.parse(window.localStorage.getItem("safehome:perfectionism:sync:user:A"));
  assert.equal(draftA.owner_user_id, "A");
  assert.equal(draftA.dirty, true);
  assert.equal(window.timers.size, 1);
  auth.clearAuthSession();
  assert.equal(window.timers.size, 0, "logout must cancel debounce synchronously");
  auth.saveAuthSession("token-B", { id: "B", role: "parent" });
  offline = false;
  await runtime.settle();
  window.runTimers();
  await runtime.settle();
  assert.equal(posts.length, 0, "A's dirty cache must not upload during B hydration");
  assert.equal(local.actualText, "");
  assert.equal(local.tonightPhrases.length, 0);
  local = { ...local, actualText: "B-owned-edit" };
  runtime.update();
  await runtime.settle();
  window.runTimers();
  await runtime.settle();
  assert.equal(posts.length, 1);
  assert.equal(posts[0].owner, "B");
  assert.ok(!JSON.stringify(posts[0]).includes("A-private"));
  auth.saveAuthSession("token-A2", { id: "A", role: "parent" });
  await runtime.settle();
  assert.equal(posts.at(-1).owner, "A");
  assert.ok(JSON.stringify(posts.at(-1)).includes("A-private-offline-draft"));
  local = { ...local, actualText: "A-new-pending-edit" };
  runtime.update();
  await runtime.settle();
  assert.equal(window.timers.size, 1);
  auth.saveAuthSession("token-B2", { id: "B", role: "parent" });
  assert.equal(window.timers.size, 0, "direct account switch must cancel debounce");
  await runtime.settle();
  window.localStorage.setItem("safehome:perfectionism:sync:user:B", JSON.stringify(draftA));
  auth.saveAuthSession("token-B3", { id: "B", role: "parent" });
  const beforeTampered = posts.length;
  await runtime.settle();
  assert.equal(posts.length, beforeTampered, "wrong owner in partition must be ignored");
  let resolveOldGet;
  nextGet = new Promise((resolve) => { resolveOldGet = resolve; });
  auth.saveAuthSession("token-A3", { id: "A", role: "parent" });
  await runtime.settle();
  auth.saveAuthSession("token-B4", { id: "B", role: "parent" });
  await runtime.settle();
  resolveOldGet({ version: 8, state: { ...emptyCloud(), repair_records: ["late-A-secret"] } });
  await runtime.settle();
  assert.ok(!JSON.stringify(local).includes("late-A-secret"));
  let rejectOldSave;
  nextSave = new Promise((resolve, reject) => { rejectOldSave = reject; });
  local = { ...local, actualText: "B-conflict" };
  runtime.update();
  await runtime.settle();
  window.runTimers();
  await runtime.settle();
  auth.clearAuthSession();
  await runtime.settle();
  const beforeConflict = posts.length;
  rejectOldSave(new DomainApiError(409, { version: 9, state: emptyCloud() }));
  await runtime.settle();
  assert.equal(posts.length, beforeConflict, "stale request must not retry with a different session");
  local = { ...local, actualText: "guest-only-draft" };
  runtime.update();
  await runtime.settle();
  assert.equal(JSON.parse(window.localStorage.getItem("safehome:perfectionism:sync:guest")).owner_user_id, "");
  auth.saveAuthSession("token-C", { id: "C", role: "parent" });
  await runtime.settle();
  assert.equal(posts.length, beforeConflict, "guest cache must not merge into a new user");
  assert.ok(!JSON.stringify(local).includes("guest-only-draft"));
  runtime.unmount();
}

async function oauthStateAndCallback() {
  const window = browser();
  const auth = load("apps/web/src/services/authState.ts", window);
  const requests = [];
  const flow = load("apps/web/src/services/domains/h5FlowApi.ts", window, {
    "../authState": auth,
    "./httpClient": {
      DomainApiError, createIdempotencyKey: () => "test-key",
      async requestDomainJson(route) {
        requests.push(route);
        return { token: "oauth-token", user: { id: "oauth-user", role: "parent" } };
      },
    },
  });
  const key = "safehome:h5:wechat_oauth_state";
  const first = flow.createWechatOAuthState();
  assert.equal(first.length, 64);
  assert.equal(flow.consumeAndVerifyWechatOAuthState(first), true);
  assert.equal(flow.consumeAndVerifyWechatOAuthState(first), false);
  flow.createWechatOAuthState();
  assert.equal(flow.consumeAndVerifyWechatOAuthState("wrong-state"), false);
  assert.equal(window.sessionStorage.getItem(key), null);
  flow.createWechatOAuthState();
  assert.equal(flow.consumeAndVerifyWechatOAuthState(null), false);
  const expired = flow.createWechatOAuthState();
  window.sessionStorage.setItem(key, JSON.stringify({ state: expired, created_at: Date.now() - 600001 }));
  assert.equal(flow.consumeAndVerifyWechatOAuthState(expired), false);
  window.sessionStorage.setItem(key, "malformed-json");
  assert.equal(flow.consumeAndVerifyWechatOAuthState(first), false);
  const superseded = flow.createWechatOAuthState();
  const replacement = flow.createWechatOAuthState();
  assert.notEqual(superseded, replacement);
  assert.equal(flow.consumeAndVerifyWechatOAuthState(superseded), false);
  for (const mode of ["missing", "mismatch", "expired", "valid", "replay"]) {
    auth.saveAuthSession("existing-token", { id: "existing-user", role: "parent" });
    const state = flow.createWechatOAuthState();
    if (mode === "expired") window.sessionStorage.setItem(key, JSON.stringify({ state, created_at: Date.now() - 600001 }));
    if (mode === "replay") assert.equal(flow.consumeAndVerifyWechatOAuthState(state), true);
    const search = "?code=foreign-code&utm_source=kept" + (mode === "missing" ? "" : "&state=" + (mode === "mismatch" ? "attacker-state" : state));
    const runtime = hooks();
    const navigations = [];
    const page = load("apps/web/src/pages/h5/H5CheckoutPage.tsx", window, {
      react: runtime.react,
      "../../router": { AppLink: () => null, useLocationState: () => ({ search }), navigate: (url) => navigations.push(url) },
      "../../services/authState": auth,
      "../../services/domains/httpClient": { DomainApiError, createIdempotencyKey: () => "test-key" },
      "../../services/domains/h5FlowApi": {
        ...flow, trackH5Event: async () => {},
        fetchH5Skus: async () => ({ enabled: false, items: [], commerce_suppression: { suppressed: false } }),
      },
    });
    const before = requests.length;
    runtime.mount(() => page.H5CheckoutPage());
    await runtime.settle();
    assert.deepEqual(navigations, ["/h5/checkout?utm_source=kept"]);
    if (mode === "valid") {
      assert.equal(requests.length, before + 1);
      assert.equal(auth.getUser().id, "oauth-user");
    } else {
      assert.equal(requests.length, before, mode + " state must not call login");
      assert.equal(auth.getToken(), "existing-token");
      assert.equal(auth.getUser().id, "existing-user");
      assert.ok(runtime.slots.some((slot) => slot?.value === "登录链接已失效或来源异常，请重新发起授权"));
    }
    runtime.unmount();
  }
}

async function workshopPageCaches() {
  const window = browser();
  const auth = load("apps/web/src/services/authState.ts", window);
  const snapshotsKey = "safehome:web:topicPieSnapshots";
  const phrasesKey = "safehome:web:tonightPhrases";
  const logsKey = "safehome:web:topicPracticeLogs";
  window.localStorage.setItem(snapshotsKey + ":user:A", JSON.stringify({
    owner_user_id: "A", values: [{ id: "A-snapshot", summary: "A-private-snapshot", note: "A-private-note", savedAt: "2026-12-01 12:00", modeLabel: "now" }],
  }));
  window.localStorage.setItem(phrasesKey + ":user:A", JSON.stringify({ owner_user_id: "A", values: ["A-private-phrase"] }));
  const elements = (node) => {
    if (!node || typeof node !== "object") return [];
    if (Array.isArray(node)) return node.flatMap(elements);
    return [node, ...elements(node.children)];
  };
  for (const owner of ["A", "B", ""]) {
    if (owner) auth.saveAuthSession("token-" + owner, { id: owner, role: "parent" });
    else auth.clearAuthSession();
    const runtime = hooks();
    const noop = () => null;
    const cloudSyncMock = {
      usePerfectionismCloudSync: () => "guest",
      appendIfThenAnchor: (list, item) => [item, ...(list || [])],
      markPhraseEffective: (list, item) => [item, ...(list || [])],
      normalizePhraseText: (v) => String(v || "").trim(),
      nowIsoStamp: () => "2026-12-14T00:00:00.000Z",
      recordWorkshopMastery: (map) => map || {},
    };
    const workshopSeries = load("apps/web/src/components/topic/workshopSeriesData.ts", window, {
      "./perfectionismCloudSync": cloudSyncMock,
      "./ValuePieWorkshop": { PIE_SLICE_PALETTE: ["green"] },
    });
    const page = load("apps/web/src/pages/companion/CompanionTopicPage.tsx", window, {
      react: runtime.react,
      "../../services/authState": auth,
      "../../router": { AppLink: noop, navigate: noop, useLocationState: () => ({ search: "" }) },
      "../../components/CompanionMediaStrip": { CompanionMediaStrip: noop },
      "../../components/CompanionShell": { CompanionShell: noop },
      "../../components/topic/CoolingCompassionWorkshop": { CoolingCompassionWorkshop: noop, FRIEND_PRESETS: [""] },
      "../../components/topic/CoreWorkshopTiersPanel": { CoreWorkshopTiersPanel: noop },
      "../../components/topic/ExtensionWorkshopsPanel": { ExtensionWorkshopsPanel: noop },
      "../../components/topic/MicroExperimentWorkshop": { MicroExperimentWorkshop: noop, SAFE_EXPERIMENTS: [{ id: "test", defaultWorry: "" }] },
      "../../components/topic/PhraseFlipWorkshop": { PhraseFlipWorkshop: noop, normalizeUnifiedPhraseScene: (v) => v || "" },
      "../../components/topic/RefereeMixerWorkshop": { RefereeMixerWorkshop: noop, REFEREE_PRESETS: [""], generateRefereeReply: () => "" },
      "../../components/topic/ValuePieWorkshop": { ValuePieWorkshop: noop, INITIAL_NOW_SLICES: [{ id: "rest", label: "rest", pct: 100 }] },
      "../../components/topic/WritingFeedbackPanel": { WritingFeedbackPanel: noop },
      "../../components/topic/workshopSeriesData": workshopSeries,
      "../../components/topic/perfectionismCloudSync": cloudSyncMock,
      "../../services/domains/contentLibraryApi": {
        getPhraseLibrary: async () => ({ swaps: [] }),
        requestWritingFeedback: async () => ({ crisis_intercept: false }),
      },
    });
    let tree;
    runtime.mount(() => {
      const keyed = page.CompanionTopicPage();
      assert.equal(keyed.props.key, owner);
      assert.equal(keyed.props.ownerUserId, owner);
      tree = keyed.type(keyed.props);
    });
    await runtime.settle();
    assert.equal(JSON.stringify(tree).includes("A-private-snapshot"), owner === "A");
    const primary = elements(tree).find((element) => element.props?.className === "cp-btn cp-btn-primary cp-btn-full");
    primary.props.onClick();
    await runtime.settle();
    const suffix = owner ? ":user:" + owner : ":guest";
    for (const key of [snapshotsKey, logsKey]) {
      const saved = JSON.parse(window.localStorage.getItem(key + suffix));
      assert.equal(saved.owner_user_id, owner);
      if (owner !== "A") assert.ok(!JSON.stringify(saved).includes("A-private"));
    }
    const phrasesButton = elements(tree).find((element) => element.props?.role === "tab" && element.props.key === "phrases");
    phrasesButton.props.onClick();
    await runtime.settle();
    const phrasesWorkshop = elements(tree).find((element) => element.props?.onSaveTonightPhrase);
    assert.equal(JSON.stringify(phrasesWorkshop.props.tonightPhrases).includes("A-private-phrase"), owner === "A");
    phrasesWorkshop.props.onSaveTonightPhrase("owned-" + owner);
    await runtime.settle();
    const savedPhrases = JSON.parse(window.localStorage.getItem(phrasesKey + suffix));
    assert.equal(savedPhrases.owner_user_id, owner);
    if (owner !== "A") assert.ok(!JSON.stringify(savedPhrases).includes("A-private"));
    runtime.unmount();
  }
}

Promise.resolve().then(workshopIsolation).then(workshopPageCaches).then(oauthStateAndCallback).then(() => {
  console.log("Web P1 security regressions passed");
}).catch((error) => { console.error(error); process.exitCode = 1; });
