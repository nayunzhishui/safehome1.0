// Author: Antigravity | Date: 2026-12-01 | Tool created by Antigravity
// 危机页与安全确认卡的同源内容读取层：热线、标题、60 秒步骤、确认卡文案全部来自 generatedRiskRules.js，
// 本文件只负责“按子轨取出来”和“拨号失败复制兜底”，不另写任何号码或步骤文案。
"use strict";

const rules = require("./generatedRiskRules");

const DEFAULT_SUBTYPE = "H1_self_harm_parent";

// 切换条只放短标签（界面文字），排序按家长自述 H1 在前，便于默认态直达。
const SUBTYPE_TABS = [
  { id: "H1_self_harm_parent", short: "H1", label: "我自己撑不住" },
  { id: "H2_child_crisis_reported", short: "H2", label: "孩子有轻生言行" },
  { id: "H3_child_harm_or_dv", short: "H3", label: "家里有人动手" },
  { id: "H4_external_safety_threat", short: "H4", label: "孩子遭受侵害" },
];

// 结构化探针：只用规则包自带的场景标记/量表信号命中对应子轨，不传任何用户原文，也不落盘状态。
const SUBTYPE_PROBES = {
  H1_self_harm_parent: { assessments: [{ worksheet_id: "phq9_cesd10_depression", item_scores: { PHQ09: 1 } }] },
  H2_child_crisis_reported: { scene_flags: ["SC-35_child_self_harm_or_suicide"] },
  H3_child_harm_or_dv: { scene_flags: ["SC-36_domestic_violence_or_physical_abuse"] },
  H4_external_safety_threat: { scene_flags: ["SC-EXT_school_violence_or_sexual_abuse"] },
};

// 中温高负荷场景会要求确认卡，借它取出规则包里的确认卡原文。
const CONFIRMATION_PROBE = { scene_cluster: "CL-07", temperature: 8 };
const PROBE_OPTIONS = { now: "2026-01-01T00:00:00.000Z", state: {} };

const viewCache = {};
let confirmationCache = null;

function safeDecode(raw) {
  if (!raw) return "";
  try {
    return decodeURIComponent(String(raw));
  } catch (error) {
    return String(raw);
  }
}

function normalizeSubtype(raw) {
  const value = safeDecode(raw).trim();
  if (!value) return DEFAULT_SUBTYPE;
  const upper = value.toUpperCase();
  for (let i = 0; i < SUBTYPE_TABS.length; i += 1) {
    const tab = SUBTYPE_TABS[i];
    if (value === tab.id || upper === tab.short) return tab.id;
  }
  return DEFAULT_SUBTYPE;
}

function hotlineView(item) {
  return {
    number: item.number,
    dial: item.dial || item.number,
    name: item.official_name,
    hours: item.hours,
    summary: item.summary,
    note: item.outpatient_note || "",
  };
}

function buildFallbackCrisisView(subtype) {
  const source = rules.OFFICIAL_HOTLINES_DK09 && typeof rules.OFFICIAL_HOTLINES_DK09 === "object"
    ? Object.values(rules.OFFICIAL_HOTLINES_DK09)
    : [];
  const hotlines = source.filter((item) => item && item.number).map(hotlineView);
  return {
    subtype,
    headline: "请把人身安全放在第一位，立刻联系现实帮助",
    banner: "本工具不提供实时人工危机干预。请先离开冲突或危险现场，确保自己和孩子安全，并直接联系身边可信赖的人或拨打下方官方求助热线。",
    steps: [
      "先离开冲突或危险现场，确认自己与孩子处于安全空间。",
      "直接拨打下方官方求助电话，或联系身边可信赖的家人、朋友与社区人员到场陪伴。",
      "此刻不需要完成任何记录或练习，先把当下安全与专业求助放在第一位。",
    ],
    primary: hotlines[0] || { number: "", dial: "", name: "官方求助热线", hours: "", summary: "", note: "" },
    hotlines,
    disclaimer: rules.SHORT_DISCLAIMER || "",
  };
}

function getCrisisView(rawSubtype) {
  const subtype = normalizeSubtype(rawSubtype);
  if (viewCache[subtype]) return viewCache[subtype];
  try {
    const result = rules.evaluateOfflineRisk(SUBTYPE_PROBES[subtype], PROBE_OPTIONS);
    if (!result || result.risk_subtype !== subtype || !Array.isArray(result.hotlines_ordered) || !result.hotlines_ordered.length) {
      return buildFallbackCrisisView(subtype);
    }
    const hotlines = result.hotlines_ordered.map(hotlineView);
    const view = {
      subtype,
      headline: result.headline,
      banner: result.safe_response,
      steps: Array.isArray(result.immediate_steps) ? result.immediate_steps.slice(0, 3) : [],
      primary: hotlines[0],
      hotlines,
      disclaimer: rules.SHORT_DISCLAIMER,
    };
    viewCache[subtype] = view;
    return view;
  } catch (error) {
    return buildFallbackCrisisView(subtype);
  }
}

function getSubtypeTabs(activeSubtype) {
  const active = normalizeSubtype(activeSubtype);
  return SUBTYPE_TABS.map((tab) => ({ id: tab.id, label: tab.label, active: tab.id === active }));
}

function getConfirmationCard() {
  if (confirmationCache) return confirmationCache;
  const result = rules.evaluateOfflineRisk(CONFIRMATION_PROBE, PROBE_OPTIONS);
  if (!result.confirmation_card) throw new Error("规则包缺少安全确认卡");
  confirmationCache = result.confirmation_card;
  return confirmationCache;
}

function showToast(title) {
  try {
    if (typeof wx !== "undefined" && typeof wx.showToast === "function") {
      wx.showToast({ title, icon: "none" });
    }
  } catch (error) {
    // 忽略受限运行时 toast 异常
  }
}

function copyNumber(number) {
  if (typeof wx === "undefined" || typeof wx.setClipboardData !== "function") {
    showToast(`请拨打 ${number}`);
    return;
  }
  try {
    wx.setClipboardData({
      data: number,
      success: () => showToast(`已复制号码 ${number}`),
      fail: () => showToast(`请拨打 ${number}`),
    });
  } catch (error) {
    showToast(`请拨打 ${number}`);
  }
}

// 直接拨号；拨号失败（非用户主动取消）自动复制号码并轻提示。
function dialNumber(rawNumber) {
  const number = String(rawNumber || "").replace(/[^\d]/g, "");
  if (!number) return;
  if (typeof wx === "undefined" || typeof wx.makePhoneCall !== "function") {
    copyNumber(number);
    return;
  }
  try {
    wx.makePhoneCall({
      phoneNumber: number,
      fail: (err) => {
        if (err && /cancel/i.test(String(err.errMsg || ""))) return;
        copyNumber(number);
      },
    });
  } catch (error) {
    copyNumber(number);
  }
}

module.exports = {
  DEFAULT_SUBTYPE,
  SUBTYPE_TABS,
  normalizeSubtype,
  getCrisisView,
  getSubtypeTabs,
  getConfirmationCard,
  dialNumber,
  copyNumber,
  OFFICIAL_HOTLINES_DK09: rules.OFFICIAL_HOTLINES_DK09,
  SHORT_DISCLAIMER: rules.SHORT_DISCLAIMER,
};
