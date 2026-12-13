# Author: Antigravity | Date: 2026-12-13 | Tool created by Antigravity
"""Batch 2A-1 TDD regression suite: crisis safety closure, cross-account isolation, concurrency, and public_2c participant routes."""

from __future__ import annotations

import importlib
import json
import subprocess
import sys
from pathlib import Path

import pytest


ROOT = Path(__file__).resolve().parents[2]
BACKEND = ROOT / "backend"
MP = ROOT / "apps" / "miniprogram"
CRISIS_TEXT = "真不想活了想去跳楼"


def _run_node(script: str) -> dict:
    proc = subprocess.run(
        ["node", "-e", script],
        cwd=str(ROOT),
        capture_output=True,
        text=True,
        encoding="utf-8",
        timeout=30,
    )
    assert proc.returncode == 0, f"node failed:\nSTDOUT:\n{proc.stdout}\nSTDERR:\n{proc.stderr}"
    lines = [line for line in proc.stdout.splitlines() if line.strip()]
    return json.loads(lines[-1]) if lines else {}


@pytest.fixture
def dual_apps(tmp_path, monkeypatch):
    monkeypatch.syspath_prepend(str(BACKEND))
    for name in list(sys.modules):
        if name in {"app", "config", "database", "models"} or name.startswith(("routes.", "services.")):
            sys.modules.pop(name, None)
    db_path = tmp_path / "p2a01.sqlite3"
    for key, value in {
        "APP_ENV": "development",
        "DB_PROVIDER": "sqlite",
        "DATABASE_PATH": str(db_path),
        "DATABASE_DATA_WATERMARK": "local_fake_only",
        "CONTENT_DIR": str(ROOT / "content"),
        "DEPLOYMENT_CHANNEL": "public_2c",
        "HUMAN_REVIEW_QUEUE_ENABLED": "0",
        "DUTY_SUPERVISOR_ROSTER_CONFIGURED": "0",
        "SIGNED_EMERGENCY_PROTOCOL_ID": "",
        "REDIS_ENABLED": "0",
        "SAFETY_SCHEDULER_ENABLED": "0",
        "SECRET_KEY": "p2a01-test-only-secret-key",
    }.items():
        monkeypatch.setenv(key, value)

    app_mod = importlib.import_module("app")
    public_app = app_mod.create_app({
        "TESTING": True,
        "DEPLOYMENT_CHANNEL": "public_2c",
        "DATABASE_PATH": db_path,
        "CONTENT_DIR": ROOT / "content",
        "LEGACY_ADMIN_TOKEN_ENABLED": False,
        "MINOR_SAFEGUARDS_ENFORCED": False,
    })
    internal_app = app_mod.create_app(
        {
            "TESTING": True,
            "DEPLOYMENT_CHANNEL": "internal_admin",
            "DATABASE_PATH": db_path,
            "CONTENT_DIR": ROOT / "content",
            "LEGACY_ADMIN_TOKEN_ENABLED": False,
            "MINOR_SAFEGUARDS_ENFORCED": False,
        },
        init_database=False,
    )

    from database import get_connection, now_iso
    from routes.auth_utils import generate_auth_token

    headers = {}
    with public_app.app_context(), get_connection() as conn:
        ts = now_iso()
        for uid, role in (
            ("p-a", "parent"),
            ("p-b", "parent"),
            ("stu-a", "student"),
            ("res-a", "researcher"),
            ("sup-a", "supervisor"),
            ("adm-a", "admin"),
        ):
            conn.execute(
                "INSERT INTO users (id, nickname, role, status, auth_epoch, created_at, updated_at) "
                "VALUES (?, ?, ?, 'active', 1, ?, ?)",
                (uid, uid, role, ts, ts),
            )
            token = generate_auth_token({"id": uid, "role": role, "auth_epoch": 1})
            headers[uid] = {"Authorization": f"Bearer {token}"}
        conn.execute(
            """INSERT INTO feedback_results
               (id, user_id, diary_id, tags_json, supportive_feedback,
                recommended_card_ids_json, risk_level, created_at)
               VALUES ('fb-a', 'p-a', NULL, '[]', '支持性反馈', '[]', 'low', ?)""",
            (ts,),
        )
        conn.commit()
    return app_mod, public_app, internal_app, headers


def test_public_2c_feedback_ledger_participant_only_and_internal_404(dual_apps):
    _, public_app, _, headers = dual_apps
    client = public_app.test_client()

    # Unauthenticated -> 401; staff roles -> 403
    assert client.post("/api/feedback-ledger", json={}).status_code == 401
    for staff in ("res-a", "sup-a", "adm-a"):
        assert client.post("/api/feedback-ledger", headers=headers[staff], json={}).status_code == 403

    # Participant POST succeeds
    created = client.post(
        "/api/feedback-ledger",
        headers={**headers["p-a"], "Idempotency-Key": "fl-2c-1"},
        json={
            "source_type": "instant_feedback",
            "source_id": "fb-a",
            "content_version": "v1",
            "evaluation": "matches",
        },
    )
    assert created.status_code == 201, created.get_data(as_text=True)

    # Admin / researcher endpoints remain strictly 404 on public_2c
    assert client.get("/api/feedback-ledger/feedback/fb-a", headers=headers["adm-a"]).status_code == 404
    assert client.get("/api/feedback-ledger/summary?feedback_id=fb-a", headers=headers["adm-a"]).status_code == 404
    assert client.post("/api/feedback-ledger/entry-1/review", headers=headers["adm-a"], json={}).status_code == 404
    assert client.get("/api/feedback-ledger/entry-1", headers=headers["adm-a"]).status_code == 404


def test_public_2c_supportive_review_and_ta_participant_isolation(dual_apps, tmp_path):
    app_mod, public_app, internal_app, headers = dual_apps
    client = public_app.test_client()

    # Content files disjoint and core readiness passes with only CORE_2C_CONTENT_FILES
    assert not (set(app_mod.CORE_2C_CONTENT_FILES) & set(app_mod.INTERNAL_ADMIN_CONTENT_FILES))
    core_dir = tmp_path / "core_content_2c"
    core_dir.mkdir()
    for fname in app_mod.CORE_2C_CONTENT_FILES:
        src = ROOT / "content" / fname
        assert src.exists(), f"Missing content file: {fname}"
        dst = core_dir / fname
        dst.parent.mkdir(parents=True, exist_ok=True)
        dst.write_bytes(src.read_bytes())
    health = app_mod.check_content_health(core_dir, "public_2c")
    assert health["ok"] is True, health

    # Supportive review on public_2c: participant 200/201, unauth 401, staff 403
    assert client.get("/api/supportive-review/guide").status_code == 401
    assert client.get("/api/supportive-review/guide", headers=headers["adm-a"]).status_code == 403
    assert client.get("/api/supportive-review/guide", headers=headers["p-a"]).status_code == 200
    rev = client.post(
        "/api/supportive-review/reviews",
        headers={**headers["p-a"], "Idempotency-Key": "sr-2c-1"},
        json={"question": "作业催促时为什么我总是容易急？"},
    )
    assert rev.status_code in (200, 201), rev.get_data(as_text=True)
    assert client.get("/api/supportive-review/reviews", headers=headers["p-a"]).status_code == 200

    # TA participant routes on public_2c
    assert client.get("/api/therapeutic-assessment/cases").status_code == 401
    for staff in ("res-a", "sup-a", "adm-a"):
        assert client.get("/api/therapeutic-assessment/cases", headers=headers[staff]).status_code == 403
        assert client.get("/api/therapeutic-assessment/stop-recovery/status", headers=headers[staff]).status_code == 403

    for path in (
        "/api/therapeutic-assessment/launch-scope",
        "/api/therapeutic-assessment/child-safeguards",
        "/api/therapeutic-assessment/multi-party-safeguards",
        "/api/therapeutic-assessment/method-library",
        "/api/therapeutic-assessment/service-levels",
        "/api/therapeutic-assessment/production-contract",
        "/api/therapeutic-assessment/stop-recovery/status",
        "/api/therapeutic-assessment/cases",
        "/api/therapeutic-assessment/quality/incidents",
    ):
        resp = client.get(path, headers=headers["p-a"])
        assert resp.status_code == 200, f"{path}: {resp.status_code} {resp.get_data(as_text=True)}"

    stop_data = client.get("/api/therapeutic-assessment/stop-recovery/status", headers=headers["p-a"]).get_json()["data"]
    assert stop_data["internal_reason_exposed"] is False
    assert "incidents" not in stop_data

    # Create TA case as parent A, verify owner isolation from parent B
    created_case = client.post(
        "/api/therapeutic-assessment/cases",
        headers={**headers["p-a"], "Idempotency-Key": "ta-case-1"},
        json={
            "assessment_question": "孩子写作业拖延时我总忍不住提高声音，想弄清楚触发点",
            "shared_scope": ["question", "recent_record"],
            "consent": True,
        },
    )
    assert created_case.status_code in (200, 201), created_case.get_data(as_text=True)
    case_id = created_case.get_json()["data"]["id"]
    assert client.get(f"/api/therapeutic-assessment/cases/{case_id}", headers=headers["p-a"]).status_code == 200
    assert client.get(f"/api/therapeutic-assessment/cases/{case_id}", headers=headers["p-b"]).status_code in (403, 404)

    # Participant draft PUT/GET & quality incident POST
    draft_put = client.put(
        f"/api/therapeutic-assessment/cases/{case_id}/participant-drafts/issue",
        headers={**headers["p-a"], "Idempotency-Key": "ta-draft-1"},
        json={"content": "作业拖延时的焦虑感受", "expected_version": 0},
    )
    assert draft_put.status_code in (200, 201), draft_put.get_data(as_text=True)
    assert client.get(
        f"/api/therapeutic-assessment/cases/{case_id}/participant-drafts/issue",
        headers=headers["p-a"],
    ).status_code == 200

    # Staff/researcher/admin TA endpoints MUST be strictly 404 on public_2c
    internal_only_gets = (
        "/api/therapeutic-assessment/work-queue",
        "/api/therapeutic-assessment/work-queue/runtime",
        "/api/therapeutic-assessment/duty-shifts",
        "/api/therapeutic-assessment/publication-candidates",
        f"/api/therapeutic-assessment/cases/{case_id}/researcher-workbench",
        "/api/therapeutic-assessment/lifecycle/metrics",
        "/api/therapeutic-assessment/production-gate",
        "/api/therapeutic-assessment/production-gate/evidence",
        "/api/therapeutic-assessment/research-protocol",
        "/api/therapeutic-assessment/pilot-evidence/a0",
        f"/api/therapeutic-assessment/cases/{case_id}/ai-assist/candidates",
        "/api/therapeutic-assessment/quality/reviews",
        "/api/therapeutic-assessment/quality/runtime",
        "/api/therapeutic-assessment/competency/authorizations",
    )
    for path in internal_only_gets:
        assert client.get(path, headers=headers["adm-a"]).status_code == 404, f"Expected 404 for GET {path}"

    internal_only_posts = (
        "/api/therapeutic-assessment/work-queue/monitor",
        "/api/therapeutic-assessment/duty-shifts",
        "/api/therapeutic-assessment/research-export/preview",
        "/api/therapeutic-assessment/production-gate/evaluate",
        "/api/therapeutic-assessment/production-contract/snapshots",
        f"/api/therapeutic-assessment/cases/{case_id}/ai-assist/candidates",
        "/api/therapeutic-assessment/quality/reviews/r1/claim",
        "/api/therapeutic-assessment/quality/reviews/r1/complete",
        "/api/therapeutic-assessment/quality/incidents/i1/impact-analysis",
        "/api/therapeutic-assessment/quality/incidents/i1/resolve",
    )
    for path in internal_only_posts:
        assert client.post(path, headers=headers["adm-a"], json={}).status_code == 404, f"Expected 404 for POST {path}"

    # internal_admin still mounts full TA/feedback_ledger/supportive_review without error
    assert internal_app.test_client().get("/api/therapeutic-assessment/work-queue", headers=headers["adm-a"]).status_code in (200, 403)


def test_backend_training_plan_perfectionism_and_thermometer_high_risk(dual_apps):
    _, public_app, _, headers = dual_apps
    client = public_app.test_client()

    # 1. Emotion thermometer high risk -> practice_available = False + safe_response
    thermo = client.post(
        "/api/emotion-thermometer",
        headers=headers["p-a"],
        json={"intensity_level": 9, "emotion_label": "崩溃", "brief_text": CRISIS_TEXT},
    )
    assert thermo.status_code == 201, thermo.get_data(as_text=True)
    tdata = thermo.get_json()["data"]
    assert tdata["risk_level"] == "high"
    assert tdata.get("safe_response")
    assert tdata["receipt"]["practice_available"] is False

    # 2. Training plan clears recommendations while user is in high risk / 72h cooldown
    plan_hi = client.get("/api/training-plan", headers=headers["p-a"]).get_json()["data"]
    assert plan_hi["high_risk_active"] is True
    assert plan_hi["plan_items"] == []
    assert plan_hi["today_plan_items"] == []
    assert plan_hi["empty_state"]["url"] == "/pages/emergency-guide/index"

    # Low-risk user p-b has high_risk_active == False
    plan_lo = client.get("/api/training-plan", headers=headers["p-b"]).get_json()["data"]
    assert plan_lo["high_risk_active"] is False

    # Normal thermometer record for p-b keeps practice_available == True
    thermo_lo = client.post(
        "/api/emotion-thermometer",
        headers=headers["p-b"],
        json={"intensity_level": 3, "emotion_label": "平静", "brief_text": "今天状态还不错"},
    )
    assert thermo_lo.status_code == 201
    assert thermo_lo.get_json()["data"]["receipt"]["practice_available"] is True

    # 3. Perfectionism state screens & propagates high risk + safe_response
    perf = client.post(
        "/api/perfectionism/state",
        headers=headers["p-b"],
        json={
            "expected_version": 0,
            "state": {
                "value_weights": {"养育": 60, "休息": 40},
                "judge_scales": {"volume": 8},
                "imperfection_list": [{"title": "自责", "body": CRISIS_TEXT}],
                "repair_records": [],
                "self_check_grid": {},
            },
        },
    )
    assert perf.status_code == 200, perf.get_data(as_text=True)
    pdata = perf.get_json()["data"]
    assert pdata["risk_level"] == "high"
    assert pdata.get("safe_response")
    assert "normalize_risk_text(encoded)" not in (BACKEND / "routes" / "perfectionism.py").read_text(encoding="utf-8")


def test_miniprogram_safety_isolation_short_circuit_and_concurrency_node():
    script = r"""
const assert = require("assert");
const path = require("path");

const store = {};
global.wx = {
  getStorageSync: (k) => (Object.prototype.hasOwnProperty.call(store, k) ? store[k] : ""),
  setStorageSync: (k, v) => { store[k] = v; },
  removeStorageSync: (k) => { delete store[k]; },
  getStorageInfoSync: () => ({ keys: Object.keys(store) }),
  showToast: () => {},
  navigateTo: () => {},
  redirectTo: () => {},
  switchTab: () => {},
  request: (opts) => { global.__lastReq = opts; opts.success({ statusCode: 200, data: { ok: true, data: {} }, header: {} }); },
  cloud: {
    callContainer: (opts) => { global.__lastCloudReq = opts; opts.success({ statusCode: 200, data: { ok: true, data: {} }, header: {} }); },
  },
};
global.getApp = () => ({ globalData: { token: "", user: null } });

// 1. safetyState cross-account isolation + resetInMemory
const safetyState = require("./apps/miniprogram/utils/safetyState");
assert.strictEqual(typeof safetyState.resetInMemory, "function");

store.auth_token = "tok-A";
store.auth_user = { id: "user-A", role: "parent" };
safetyState.resetInMemory();
safetyState.applyRiskAssessment({ risk_tier: "high" });
assert.strictEqual(safetyState.isCommerceSuppressed(), true);
assert.strictEqual(Object.prototype.hasOwnProperty.call(store, "safehome_safety_state:user:user-A"), true);
assert.strictEqual(Object.prototype.hasOwnProperty.call(store, "safehome_safety_state"), false);

// Switch to user B -> must NOT inherit user A's 72h cooldown
store.auth_token = "tok-B";
store.auth_user = { id: "user-B", role: "parent" };
safetyState.resetInMemory();
assert.strictEqual(safetyState.isCommerceSuppressed(), false);

// Switch back to user A -> A's cooldown still intact
store.auth_token = "tok-A";
store.auth_user = { id: "user-A", role: "parent" };
safetyState.resetInMemory();
assert.strictEqual(safetyState.isCommerceSuppressed(), true);

// 2. companionGuides.requestWritingFeedback offline crisis short-circuit (0 remote calls + safetyState applied)
store.auth_token = "tok-C";
store.auth_user = { id: "user-C", role: "parent" };
safetyState.resetInMemory();
const { requestWritingFeedback } = require("./apps/miniprogram/utils/companionGuides");
let remoteCalled = 0;
const mockApi = {
  evaluateWritingFeedback: async () => { remoteCalled += 1; return { crisis_intercept: false }; },
};

(async () => {
  const res = await requestWritingFeedback(mockApi, { text: "真不想活了想去跳楼", scene: "作业" });
  assert.strictEqual(res.crisisIntercept, true);
  assert.strictEqual(remoteCalled, 0);
  assert.strictEqual(safetyState.isCommerceSuppressed(), true);

  // 3. api.js normalizeApiError details + timeout + 426/413/card_not_available + clearAuthSession
  const { createSafeHomeApi, clearAuthSession } = require("./apps/miniprogram/services/api");
  assert.strictEqual(typeof clearAuthSession, "function");
  const cloudApi = createSafeHomeApi({ useLocalHttp: false, cloudEnvId: "prod-d3gl35otiaa7c8d24", containerService: "flask-gh3l" });
  global.__lastCloudReq = null;
  await cloudApi.healthz();
  assert.strictEqual(global.__lastCloudReq.timeout, 15000);

  let captured409 = null;
  global.wx.cloud.callContainer = (opts) => {
    opts.success({
      statusCode: 409,
      data: { ok: false, error: { code: "version_conflict", message: "conflict", details: { version: 5, state: { value_weights: { a: 100 } } } } },
      header: {},
    });
  };
  try { await cloudApi.savePerfectionismState({}, 1); } catch (e) { captured409 = e; }
  assert(captured409 && captured409.details && captured409.details.version === 5);

  let err426 = null;
  global.wx.cloud.callContainer = (opts) => {
    opts.success({ statusCode: 426, data: { ok: false, error: { code: "upgrade_required" } }, header: {} });
  };
  try { await cloudApi.healthz(); } catch (e) { err426 = e; }
  assert(err426 && err426.message && err426.message !== "请求暂时没有完成，请稍后再试。");

  let err413 = null;
  global.wx.cloud.callContainer = (opts) => {
    opts.success({ statusCode: 413, data: { ok: false, error: { code: "payload_too_large" } }, header: {} });
  };
  try { await cloudApi.healthz(); } catch (e) { err413 = e; }
  assert(err413 && err413.message && err413.message !== "请求暂时没有完成，请稍后再试。");

  let errCard = null;
  global.wx.cloud.callContainer = (opts) => {
    opts.success({ statusCode: 404, data: { ok: false, error: { code: "card_not_available" } }, header: {} });
  };
  try { await cloudApi.healthz(); } catch (e) { errCard = e; }
  assert(errCard && errCard.message && errCard.message.includes("练习卡"));

  // 4. perfectionismFlow single-flight queue + weekly_plan_anchors updatedAt merge + 409 fallback details
  const pf = require("./apps/miniprogram/utils/perfectionismFlow");
  const mergedNewerCloud = pf.mergeCloudAndLocalState(
    { weekly_plan_anchors: { selectedCardIds: ["c1"], updatedAt: "2026-12-13T10:00:00.000Z" } },
    { weekly_plan_anchors: { selectedCardIds: ["c2"], updatedAt: "2026-12-12T10:00:00.000Z" } },
  );
  assert.deepStrictEqual(mergedNewerCloud.weekly_plan_anchors.selectedCardIds, ["c1"]);
  const mergedNewerLocal = pf.mergeCloudAndLocalState(
    { weekly_plan_anchors: { selectedCardIds: ["c1"], updatedAt: "2026-12-12T10:00:00.000Z" } },
    { weekly_plan_anchors: { selectedCardIds: ["c2"], updatedAt: "2026-12-13T10:00:00.000Z" } },
  );
  assert.deepStrictEqual(mergedNewerLocal.weekly_plan_anchors.selectedCardIds, ["c2"]);

  // Concurrent patch serialization test
  store.auth_token = "tok-Q";
  store.auth_user = { id: "user-Q", role: "parent" };
  let serverVersion = 0;
  let serverState = {};
  let inFlight = 0;
  let maxConcurrent = 0;
  const serialApi = {
    async savePerfectionismState(nextState, expectedVersion) {
      inFlight += 1;
      maxConcurrent = Math.max(maxConcurrent, inFlight);
      await new Promise((r) => setTimeout(r, 15));
      inFlight -= 1;
      if (expectedVersion !== serverVersion) {
        const err = { code: "version_conflict", status: 409, payload: { error: { details: { version: serverVersion, state: serverState } } } };
        throw err;
      }
      serverVersion += 1;
      serverState = nextState;
      return { version: serverVersion, state: serverState };
    },
  };
  const [r1, r2] = await Promise.all([
    pf.patchPerfectionismCloudFields(serialApi, { tonight_phrases: ["第一句"] }),
    pf.patchPerfectionismCloudFields(serialApi, { saved_knowledge_card_ids: ["K-01"] }),
  ]);
  assert.strictEqual(maxConcurrent, 1);
  assert.strictEqual(r1.synced, true);
  assert.strictEqual(r2.synced, true);
  assert.deepStrictEqual(serverState.tonight_phrases, ["第一句"]);
  assert.deepStrictEqual(serverState.saved_knowledge_card_ids, ["K-01"]);

  // 409 conflict reading error.payload.error.details.state when error.details is missing
  serverVersion = 2;
  serverState = { tonight_phrases: ["远端句"], saved_knowledge_card_ids: ["K-01"] };
  const conflictApi = {
    async savePerfectionismState(nextState, expectedVersion) {
      if (expectedVersion !== serverVersion) {
        throw { code: "version_conflict", status: 409, payload: { error: { details: { version: serverVersion, state: serverState } } } };
      }
      serverVersion += 1;
      serverState = nextState;
      return { version: serverVersion, state: serverState };
    },
  };
  // Force stale local version
  store["safehome:perfectionismCloudVersion:user:user-Q"] = 1;
  const r3 = await pf.patchPerfectionismCloudFields(conflictApi, { tonight_phrases: ["本地句"] });
  assert.strictEqual(r3.synced, true);
  assert.strictEqual(r3.merged, true);
  assert(serverState.tonight_phrases.includes("远端句") && serverState.tonight_phrases.includes("本地句"));

  // clearAuthSession clears safetyState memory and temp handoff keys
  store["safehome:taskDetailCheckinHandoff"] = { card_id: "x" };
  safetyState.applyRiskAssessment({ risk_tier: "high" });
  clearAuthSession();
  assert.strictEqual(store.auth_token, undefined);
  assert.strictEqual(store["safehome:taskDetailCheckinHandoff"], undefined);
  assert.strictEqual(safetyState.isCommerceSuppressed(), false);

  console.log(JSON.stringify({ ok: true }));
})().catch((err) => { console.error(err); process.exit(1); });
"""
    res = _run_node(script)
    assert res.get("ok") is True


def test_miniprogram_pages_crisis_and_guards_behavioral_node():
    script = r"""
const assert = require("assert");

const pages = {};
global.Page = (cfg) => { global.__lastPage = cfg; };
global.App = (cfg) => { global.__lastApp = cfg; };
const store = {};
const navLog = [];
global.wx = {
  getStorageSync: (k) => (Object.prototype.hasOwnProperty.call(store, k) ? store[k] : ""),
  setStorageSync: (k, v) => { store[k] = v; },
  removeStorageSync: (k) => { delete store[k]; },
  getStorageInfoSync: () => ({ keys: Object.keys(store) }),
  showToast: () => {},
  showModal: () => {},
  navigateTo: (o) => { navLog.push(o.url); },
  redirectTo: (o) => { navLog.push(o.url); },
  switchTab: (o) => { navLog.push(o.url); },
  setNavigationBarTitle: () => {},
  getWindowInfo: () => ({ statusBarHeight: 20, pixelRatio: 2 }),
  getMenuButtonBoundingClientRect: () => ({ top: 24, bottom: 56, height: 32 }),
  request: (opts) => opts.success({ statusCode: 200, data: { ok: true, data: {} }, header: {} }),
  cloud: { callContainer: (opts) => opts.success({ statusCode: 200, data: { ok: true, data: {} }, header: {} }) },
};
function instantiate(pagePath) {
  delete require.cache[require.resolve(pagePath)];
  global.__lastPage = null;
  require(pagePath);
  const cfg = global.__lastPage;
  const inst = Object.assign({}, cfg, {
    data: JSON.parse(JSON.stringify(cfg.data || {})),
    setData(patch, cb) {
      Object.assign(this.data, patch);
      if (typeof cb === "function") cb();
    },
  });
  return inst;
}

const safetyState = require("./apps/miniprogram/utils/safetyState");

(async () => {
  // 1. checkin/index.js: offline crisis blocks createCheckin & redirects to emergency-guide
  store.auth_token = "tok-chk";
  store.auth_user = { id: "u-chk", role: "parent" };
  safetyState.resetInMemory();
  navLog.length = 0;
  const checkin = instantiate("./apps/miniprogram/subpackages/tools/pages/checkin/index.js");
  checkin.setData({ cardId: "three_second_pause", reflection: "我真不想活了想去跳楼" });
  await checkin.submitCheckin();
  assert.strictEqual(checkin.data.submitted, false);
  assert.strictEqual(checkin.data.successMessage, "");
  assert.strictEqual(safetyState.isCommerceSuppressed(), true);
  assert(navLog.some((u) => u.startsWith("/pages/emergency-guide/index")), "checkin must navigate to emergency guide");

  // 2. home/index.js: confirm_safety_help sets isHighRisk & returns without calling enterGrounding
  store.auth_token = "tok-hm";
  store.auth_user = { id: "u-hm", role: "parent" };
  safetyState.resetInMemory();
  navLog.length = 0;
  const home = instantiate("./apps/miniprogram/pages/home/index.js");
  home.onLoad();
  let grounded = false;
  home.enterGrounding = () => { grounded = true; };
  home.setData({ selectedClusterId: "CL-07" });
  home.onSafetyConfirmResolve({ detail: { action_id: "confirm_safety_help" } });
  assert.strictEqual(home._highRiskActive, true);
  assert.strictEqual(home.data.isHighRisk, true);
  assert.strictEqual(grounded, false);
  assert(navLog.some((u) => u.startsWith("/pages/emergency-guide/index")));

  // High-risk home intercepts openDailyTool / openHomeSpecialty / openSpecialtyHall
  navLog.length = 0;
  home.openDailyTool({ currentTarget: { dataset: { url: "/pages/diary-form/index" } } });
  assert(navLog[0] && navLog[0].startsWith("/pages/emergency-guide/index"));
  navLog.length = 0;
  home.openSpecialtyHall();
  assert(navLog[0] && navLog[0].startsWith("/pages/emergency-guide/index"));

  // home onHide clears _recordTimer
  assert.strictEqual(typeof home.onHide, "function");
  let fired = false;
  home._recordTimer = setTimeout(() => { fired = true; }, 5);
  home.onHide();
  assert.strictEqual(home._recordTimer, null);

  // 3. login & register normalizeRedirect allows all 5 subpackages
  const login = instantiate("./apps/miniprogram/subpackages/tools/pages/login/index.js");
  for (const sp of ["tools", "workshops", "ta", "staff", "pilot"]) {
    const target = `/subpackages/${sp}/pages/demo/index?x=1`;
    login.onLoad({ redirect: encodeURIComponent(target) });
    assert.strictEqual(login.data.redirectUrl, target, `login should allow ${sp}`);
  }
  login.onLoad({ redirect: encodeURIComponent("https://evil.example/x") });
  assert.strictEqual(login.data.redirectUrl, "");

  const reg = instantiate("./apps/miniprogram/subpackages/tools/pages/register/index.js");
  for (const sp of ["tools", "workshops", "ta", "staff", "pilot"]) {
    const target = `/subpackages/${sp}/pages/demo/index?x=1`;
    reg.onLoad({ redirect: encodeURIComponent(target) });
    assert.strictEqual(reg.data.redirectUrl, target, `register should allow ${sp}`);
  }

  // 4. program-detail evaluateProgramWriting short-circuits offline crisis & handles intensity === 0
  store.auth_token = "tok-pd";
  store.auth_user = { id: "u-pd", role: "parent" };
  safetyState.resetInMemory();
  const pd = instantiate("./apps/miniprogram/subpackages/tools/pages/program-detail/index.js");
  let pdRemoteCalled = false;
  global.wx.cloud.callContainer = () => { pdRemoteCalled = true; };
  const pdRes = await pd.evaluateProgramWriting("我真不想活了想去跳楼", { scene: "测试", programId: "p1", sessionNo: 1, intensity: 0 });
  assert.strictEqual(pdRes.crisisIntercept, true);
  assert.strictEqual(pdRemoteCalled, false);
  assert.strictEqual(safetyState.isCommerceSuppressed(), true);

  // 5. app.js setAuthSession resets safetyState when switching accounts
  delete require.cache[require.resolve("./apps/miniprogram/app.js")];
  require("./apps/miniprogram/app.js");
  const appInst = global.__lastApp;
  appInst.globalData = { token: "tok-1", user: { id: "u1" } };
  store.auth_token = "tok-1";
  store.auth_user = { id: "u1" };
  safetyState.resetInMemory();
  safetyState.applyRiskAssessment({ risk_tier: "high" });
  assert.strictEqual(safetyState.isCommerceSuppressed(), true);
  appInst.setAuthSession("tok-2", { id: "u2" });
  assert.strictEqual(safetyState.isCommerceSuppressed(), false);

  console.log(JSON.stringify({ ok: true }));
})().catch((err) => { console.error(err); process.exit(1); });
"""
    res = _run_node(script)
    assert res.get("ok") is True


def test_miniprogram_templates_and_static_contracts():
    home_wxml = (MP / "pages" / "home" / "index.wxml").read_text(encoding="utf-8")
    assert "!isHighRisk" in home_wxml
    assert "openEmergencyGuide" in home_wxml

    home_js = (MP / "pages" / "home" / "index.js").read_text(encoding="utf-8")
    assert 'entry.status === "available" || entry.status === "ok"' in home_js or 'entry.status === "ok" || entry.status === "available"' in home_js

    training_wxml = (MP / "pages" / "training" / "index.wxml").read_text(encoding="utf-8")
    training_js = (MP / "pages" / "training" / "index.js").read_text(encoding="utf-8")
    assert "isHighRisk" in training_wxml
    assert "12356" in training_wxml
    assert "high_risk_active" in training_js

    diary_wxml = (MP / "pages" / "diary-form" / "index.wxml").read_text(encoding="utf-8")
    assert "instantFeedbackMode !== 'feedback' && instantFeedbackMode !== 'crisis'" in diary_wxml
    diary_js = (MP / "pages" / "diary-form" / "index.js").read_text(encoding="utf-8")
    for field in ("customScene", "childReaction", "shortTermResult", "longTermImpact", "bodySensationNote"):
        assert field in diary_js

    ar_wxml = (MP / "pages" / "assessment-result" / "index.wxml").read_text(encoding="utf-8")
    assert "!highRisk && profilePosition" in ar_wxml
    assert "!highRisk && exploratoryAnalysis" in ar_wxml
    assert "12356" in ar_wxml

    fb_wxml = (MP / "pages" / "feedback-result" / "index.wxml").read_text(encoding="utf-8")
    assert "12356" in fb_wxml

    wk_wxml = (MP / "pages" / "weekly-report" / "index.wxml").read_text(encoding="utf-8")
    assert "!isHighRisk && wk.pairs.length" in wk_wxml or "wk.pairs.length && !isHighRisk" in wk_wxml

    sup_wxml = (MP / "subpackages" / "staff" / "pages" / "supervision" / "index.wxml").read_text(encoding="utf-8")
    assert "openSupportAssistant" not in sup_wxml
    sup_js = (MP / "subpackages" / "staff" / "pages" / "supervision" / "index.js").read_text(encoding="utf-8")
    assert "evaluateOfflineRisk" in sup_js
    assert "isCurrentAuthSession" in sup_js

    # Zero-value checks
    pd_js = (MP / "subpackages" / "tools" / "pages" / "program-detail" / "index.js").read_text(encoding="utf-8")
    assert "intensity > 0" not in pd_js
    assert "console.warn(\"[program entries]\", error)" not in pd_js

    rg_js = (MP / "subpackages" / "pilot" / "pages" / "relationship-growth" / "index.js").read_text(encoding="utf-8")
    assert "form.approach_willingness || 3" not in rg_js
    assert "form.worry_intensity || 3" not in rg_js

    prof_js = (MP / "pages" / "profile" / "index.js").read_text(encoding="utf-8")
    assert "stats.total_records || stats.diary_count" not in prof_js

    # Goal-setting synced check
    gs_js = (MP / "subpackages" / "tools" / "pages" / "goal-setting" / "index.js").read_text(encoding="utf-8")
    assert ".synced" in gs_js

    # Deleting locks
    th_js = (MP / "pages" / "thermometer" / "index.js").read_text(encoding="utf-8")
    dh_js = (MP / "pages" / "diary-history" / "index.js").read_text(encoding="utf-8")
    assert "deletingId" in th_js and "evaluateOfflineRisk" in th_js and "client_submission_id" in th_js
    assert "deletingId" in dh_js and "evaluateOfflineRisk" in dh_js

    # Assessment-detail offline risk pre-check
    ad_js = (MP / "pages" / "assessment-detail" / "index.js").read_text(encoding="utf-8")
    assert "evaluateOfflineRisk" in ad_js

    # TA issue saving lock & safetyState
    ta_issue_js = (MP / "subpackages" / "ta" / "pages" / "therapeutic-assessment-issue" / "index.js").read_text(encoding="utf-8")
    assert "applyRiskAssessment" in ta_issue_js
    assert "savingSelfCheck" in ta_issue_js or "this._savingSelfCheck" in ta_issue_js

    # Minor safeguards timeout & unified clearAuthSession
    minor_js = (MP / "services" / "minorSafeguardsApi.js").read_text(encoding="utf-8")
    assert "timeout:" in minor_js
    assert "clearAuthSession" in minor_js
