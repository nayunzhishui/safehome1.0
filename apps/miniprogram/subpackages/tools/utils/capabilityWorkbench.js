// Author: Antigravity | Date: 2026-12-13 | Tool created by Antigravity
// 图 1 个人能力与情境工具台纯函数模块：4 大能力->10 工坊目录、纯中文熟练度视图、
// 长期情境锚点迁移合并、近期模式图谱触发词提取、三组顺手卡挑选、提醒状态与旧路由归正。

const CAPABILITY_CATALOG = [
  {
    key: "body",
    title: "稳住身体",
    shortHint: "先接住紧绷与睡前打转",
    workshops: [
      { key: "up", title: "先降温，再对自己说", durationMinutes: 3 },
      { key: "bedtime", title: "睡前 90 秒合上今天", durationMinutes: 2 },
    ],
    recommendedCardIds: ["three_second_pause", "emotion_naming", "pp_six_part_slice"],
  },
  {
    key: "thought",
    title: "看清念头",
    shortHint: "松开自责独白与对比心慌",
    workshops: [
      { key: "referee", title: "内在裁判调音台", durationMinutes: 3 },
      { key: "compare", title: "刷群 60 秒降温断比较", durationMinutes: 3 },
    ],
    recommendedCardIds: ["nonjudgmental_response", "pp_inner_referee", "pp_comparison_cooldown"],
  },
  {
    key: "flexibility",
    title: "松动要求",
    shortHint: "给满分规条留出弹性余地",
    workshops: [
      { key: "pie", title: "自我价值饼图", durationMinutes: 4 },
      { key: "experiment", title: "微瑕小实验", durationMinutes: 4 },
      { key: "rule", title: "规则松动与三层拆解", durationMinutes: 4 },
      { key: "handoff", title: "低风险放手分工小约定", durationMinutes: 5 },
    ],
    recommendedCardIds: [
      "one_open_question",
      "pp_safe_micro_experiment",
      "pp_rule_to_guide",
      "pp_value_basket",
    ],
  },
  {
    key: "repair",
    title: "温和修复",
    shortHint: "换下气话并低羞耻修复",
    workshops: [
      { key: "phrases", title: "气话换法翻卡", durationMinutes: 3 },
      { key: "repair", title: "失控后 3 步去羞耻修复", durationMinutes: 4 },
    ],
    recommendedCardIds: [
      "validation_before_advice",
      "pp_conflict_repair_3step",
      "pp_error_three_layers",
    ],
  },
];

const CAPABILITY_BY_KEY = CAPABILITY_CATALOG.reduce((acc, item) => {
  acc[item.key] = item;
  return acc;
}, {});

const CADENCE_OPTIONS = [
  { value: "daily", label: "每日轻练", shortLabel: "每日轻练" },
  { value: "every_other_day", label: "隔日", shortLabel: "隔日" },
  { value: "three_per_week", label: "每周 3 次", shortLabel: "每周3次" },
  { value: "weekly", label: "每周 1 次", shortLabel: "每周1次" },
  { value: "as_needed", label: "按需随时", shortLabel: "按需随时" },
];

const ANTI_STREAK_NOTE = "偶尔停几天，之前攒下的手感也都还在";

const ANCHOR_REVIEW_OPTIONS = [
  { value: "worked", label: "用上了" },
  { value: "adjusted", label: "改顺口点" },
  { value: "not_triggered", label: "这周没遇到" },
];

const VALID_REVIEW_STATUSES = new Set(["", "worked", "adjusted", "not_triggered"]);

const DEFAULT_ACTION_CHIPS = [
  "开口前先停三秒",
  "先做 15 秒呼吸",
  "叫出此刻感受词",
  "喝口水退后一步",
];

const DEFAULT_PLAN_B_CHIPS = [
  "直接说我先去透口气",
  "换家人先顶五分钟",
  "先放下这题明早看",
  "去洗手间冷水冲手",
];

const STAGE_TRIGGER_CHIPS = {
  preschool: [
    "睡前收玩具磨蹭时",
    "绘本共读坐不住时",
    "出门穿衣拖拉时",
    "商场哭闹怕被看时",
    "辅食作息被打乱时",
  ],
  primary: [
    "晚饭后催作业想发火时",
    "讲几遍还错忍不住伸手时",
    "早晨催出门像打仗时",
    "刷班群消息心里发慌时",
    "睡前躺下反复回放时",
  ],
  teen: [
    "提醒收手机谈不拢时",
    "孩子关门不想聊时",
    "成绩波动心里发慌时",
    "饭桌上忍不住讲道理时",
    "睡前越想升学越焦虑时",
  ],
  all: [
    "晚饭后催作业想发火时",
    "早晨出门磨蹭催不动时",
    "睡前催收手机拉扯时",
    "孩子顶嘴快压不住火时",
    "刷班群通知心里一紧时",
  ],
};

const DEFAULT_CARD_TITLES = {
  three_second_pause: "开口前停三秒",
  emotion_naming: "先命名情绪",
  pp_six_part_slice: "降温后把一次失控切成六小格复盘",
  nonjudgmental_response: "把批评改成确认",
  pp_inner_referee: "给耳边的「育儿裁判」拧低音量",
  pp_comparison_cooldown: "刷班群和育儿帖心慌时60秒降温断比较",
  one_open_question: "把一串追问砍成一句温和问",
  pp_safe_micro_experiment: "挑一件绝对安全的小事做微瑕实验",
  pp_rule_to_guide: "把「必须做到满分」改成灵活指南",
  pp_value_basket: "别把全部自我价值都押在育儿一个篮子里",
  validation_before_advice: "先接住委屈，再问要不要主意",
  pp_conflict_repair_3step: "发火降温后三句话温和修复不求孩子哄",
  pp_error_three_layers: "把育儿小失误拆成三层拿掉自责定罪",
};

const DEFAULT_SLOT_CATALOG = Object.keys(DEFAULT_CARD_TITLES).map((id) => ({
  id,
  title: DEFAULT_CARD_TITLES[id],
}));

// 旧版主包路径 -> 当前 tools 分包路径（键不带前导斜杠，避免误触静态路由死链扫描）
const LEGACY_MINI_ROUTE_MAP = {
  "pages/personalized-plan/index": "/subpackages/tools/pages/personalized-plan/index",
  "pages/message-detail/index": "/subpackages/tools/pages/message-detail/index",
  "pages/goal-setting/index": "/subpackages/tools/pages/goal-setting/index",
  "pages/growth-dashboard/index": "/subpackages/tools/pages/growth-dashboard/index",
  "pages/training-history/index": "/subpackages/tools/pages/training-history/index",
  "pages/checkin/index": "/subpackages/tools/pages/checkin/index",
};

const DIRTY_SCENE_LABELS = new Set([
  "情绪温度计记录",
  "日常温度快记",
  "首页分诊记录",
  "其他",
]);

const INTERNAL_CODE_RE = /(?:CL-0?\d+|LF-[A-Z]|K-\d{1,3}|E-\d{1,3}|SC-\d{2})/gi;
const LEVEL_CODE_RE = /(^|[^A-Za-z0-9])L[0-3](?:\s*[-–—~]\s*L[0-3])?(?=$|[^A-Za-z0-9])/gi;
const MIDDLE_DOT_RE = /\u00b7+/g;

function toNonNegInt(value) {
  if (typeof value === "boolean") return 0;
  const num = Number(value);
  return Number.isFinite(num) && num >= 0 ? Math.floor(num) : 0;
}

function sanitizeVisibleText(value) {
  const raw = String(value == null ? "" : value);
  if (!raw) return "";
  return raw
    .replace(INTERNAL_CODE_RE, " ")
    .replace(LEVEL_CODE_RE, "$1 ")
    .replace(/\(\s*\)|（\s*）|\[\s*\]|【\s*】/g, " ")
    .replace(MIDDLE_DOT_RE, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function clipClean(value, maxLen) {
  return sanitizeVisibleText(value).slice(0, maxLen).trim();
}

function normalizeCapabilityKey(raw) {
  const key = String(raw || "").trim().toLowerCase();
  return CAPABILITY_BY_KEY[key] ? key : "body";
}

function formatWorkshopMasteryView(workshopKey, masteryMap) {
  const map = masteryMap && typeof masteryMap === "object" && !Array.isArray(masteryMap) ? masteryMap : {};
  const entry = map[workshopKey] && typeof map[workshopKey] === "object" ? map[workshopKey] : {};
  const l1 = toNonNegInt(entry.l1);
  const l2 = toNonNegInt(entry.l2);
  const l3 = toNonNegInt(entry.l3);
  const rawCount = Math.max(toNonNegInt(entry.count), toNonNegInt(entry.practice_count));
  const total = Math.max(rawCount, l1 + l2 + l3);
  const segments = [];
  if (l1 > 0) segments.push(`入门 ${l1}`);
  if (l2 > 0) segments.push(`深化 ${l2}`);
  if (l3 > 0) segments.push(`沉淀 ${l3}`);
  return {
    total,
    l1,
    l2,
    l3,
    badgeText: total > 0 ? `已练 ${total} 次` : "轻起步",
    tierText: segments.length ? segments.join(" / ") : "可随时点开试试",
  };
}

function buildCapabilityWorkshops(focusCapability, masteryMap) {
  const key = normalizeCapabilityKey(focusCapability);
  const capability = CAPABILITY_BY_KEY[key];
  const workshops = capability.workshops.map((ws) => {
    const mastery = formatWorkshopMasteryView(ws.key, masteryMap);
    return {
      key: ws.key,
      title: ws.title,
      durationMinutes: ws.durationMinutes,
      durationText: `${ws.durationMinutes} 分钟`,
      total: mastery.total,
      badgeText: mastery.badgeText,
      tierText: mastery.tierText,
      url: `/subpackages/workshops/pages/workshop-hub/index?workshop=${encodeURIComponent(ws.key)}`,
    };
  });
  return {
    capability: {
      key: capability.key,
      title: capability.title,
      shortHint: capability.shortHint,
      recommendedCardIds: capability.recommendedCardIds.slice(),
    },
    workshops,
  };
}

function normalizeAnchorItem(raw, fallbackId) {
  if (!raw) return null;
  const obj = typeof raw === "string" ? { action: raw } : (typeof raw === "object" && !Array.isArray(raw) ? raw : null);
  if (!obj) return null;
  const trigger = clipClean(obj.trigger !== undefined ? obj.trigger : obj.situation, 140);
  const action = clipClean(obj.action, 160);
  if (!trigger && !action) return null;
  const planB = clipClean(obj.plan_b !== undefined ? obj.plan_b : obj.planB, 140);
  const cadence = clipClean(obj.cadence, 40);
  const rawStatus = String(
    obj.review_status !== undefined ? obj.review_status : (obj.reviewStatus !== undefined ? obj.reviewStatus : ""),
  ).trim();
  const reviewStatus = VALID_REVIEW_STATUSES.has(rawStatus) ? rawStatus : "";
  const id = String(obj.id || fallbackId || `anc-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`)
    .trim()
    .slice(0, 80);
  const source = clipClean(obj.source, 40);
  const savedAt = String(obj.savedAt || obj.saved_at || "").trim().slice(0, 32);
  return {
    id,
    trigger,
    action,
    plan_b: planB,
    cadence,
    review_status: reviewStatus,
    source,
    savedAt,
  };
}

function anchorPairKey(item) {
  return `${String(item.trigger || "").trim().toLowerCase()}|${String(item.action || "").trim().toLowerCase()}`;
}

function mergeAnchorRichFields(target, incoming) {
  if (!target.plan_b && incoming.plan_b) target.plan_b = incoming.plan_b;
  if (!target.review_status && incoming.review_status) target.review_status = incoming.review_status;
  if (!target.cadence && incoming.cadence) target.cadence = incoming.cadence;
  if (!target.source && incoming.source) target.source = incoming.source;
  if (!target.savedAt && incoming.savedAt) target.savedAt = incoming.savedAt;
  return target;
}

function migrateAndMergeAnchors(cloudIfThen, legacyWeeklyAnchors, localAnchors) {
  const cloudList = Array.isArray(cloudIfThen) ? cloudIfThen : [];
  const localList = Array.isArray(localAnchors) ? localAnchors : [];
  const legacyList = Array.isArray(legacyWeeklyAnchors)
    ? legacyWeeklyAnchors
    : (legacyWeeklyAnchors && Array.isArray(legacyWeeklyAnchors.anchors) ? legacyWeeklyAnchors.anchors : []);

  const cloudNormalized = cloudList
    .map((item, idx) => normalizeAnchorItem(item, `anc-cloud-${idx}`))
    .filter(Boolean);
  const cloudIdSet = new Set(cloudNormalized.map((item) => item.id));
  const cloudPairSet = new Set(cloudNormalized.map(anchorPairKey));

  const legacyNormalized = legacyList
    .map((item, idx) => normalizeAnchorItem(item, `anc-legacy-${idx}`))
    .filter(Boolean);
  const migratedFromLegacy = legacyNormalized.some(
    (item) => !cloudIdSet.has(item.id) && !cloudPairSet.has(anchorPairKey(item)),
  );

  const localNormalized = localList
    .map((item, idx) => normalizeAnchorItem(item, `anc-local-${idx}`))
    .filter(Boolean);

  const combined = [...cloudNormalized, ...localNormalized, ...legacyNormalized];
  const byId = new Map();
  const byPair = new Map();
  const deduped = [];

  combined.forEach((item) => {
    const pairKey = anchorPairKey(item);
    const existing = byId.get(item.id) || byPair.get(pairKey);
    if (existing) {
      mergeAnchorRichFields(existing, item);
      return;
    }
    const copy = { ...item };
    byId.set(copy.id, copy);
    byPair.set(pairKey, copy);
    deduped.push(copy);
  });

  return {
    anchors: deduped.slice(0, 50),
    migratedFromLegacy,
  };
}

function formatCompactHours(hoursText) {
  const matched = String(hoursText || "").match(/^(\d{1,2}):\d{2}\s*[-–—~]\s*(\d{1,2}):\d{2}$/);
  if (!matched) return "";
  return `${Number(matched[1])}–${Number(matched[2])} 点`;
}

function isUsableSceneLabel(label) {
  const clean = sanitizeVisibleText(label);
  return Boolean(clean && !DIRTY_SCENE_LABELS.has(clean));
}

function extractTriggerChipsFromDeepReport(report, childStageId, stageProfile) {
  const stageKeyRaw = String(childStageId || (stageProfile && stageProfile.id) || "all").trim().toLowerCase();
  const fallbackList = (STAGE_TRIGGER_CHIPS[stageKeyRaw] || STAGE_TRIGGER_CHIPS.all).slice(0, 6);

  if (!report || typeof report !== "object") {
    return { sourceLabel: "常见高频触发瞬间", chips: fallbackList };
  }
  const content = report.content && typeof report.content === "object" ? report.content : report;
  const suppressed = Boolean(
    report.suppressed
    || content.suppressed
    || (report.safety && report.safety.show_support_first)
    || (content.safety && content.safety.show_support_first),
  );
  if (suppressed) {
    return { sourceLabel: "常见高频触发瞬间", chips: fallbackList };
  }

  const seen = new Set();
  const chips = [];
  const pushChip = (text) => {
    const clean = clipClean(text, 24);
    if (!clean || DIRTY_SCENE_LABELS.has(clean)) return;
    const key = clean.toLowerCase();
    if (seen.has(key) || chips.length >= 6) return;
    seen.add(key);
    chips.push(clean);
  };

  const hourly = content.hourly_drain_profile && Array.isArray(content.hourly_drain_profile.slots)
    ? content.hourly_drain_profile.slots
    : [];
  const activeSlots = hourly
    .filter((slot) => slot && (Number(slot.drain_score) > 0 || Number(slot.count) > 0))
    .slice()
    .sort((a, b) => (
      (Number(b.drain_score) || 0) - (Number(a.drain_score) || 0)
      || (Number(b.count) || 0) - (Number(a.count) || 0)
    ));

  activeSlots.forEach((slot) => {
    const rawScene = slot.top_scene || slot.scene || "";
    if (!isUsableSceneLabel(rawScene)) return;
    const scene = sanitizeVisibleText(rawScene);
    const label = sanitizeVisibleText(slot.label || "");
    const hours = formatCompactHours(slot.hours || "");
    const full = [label, hours, scene].filter(Boolean).join(" ");
    if (full.length <= 24) {
      pushChip(full);
    } else {
      const medium = [label, scene].filter(Boolean).join(" ");
      pushChip(medium.length <= 24 ? medium : scene);
    }
  });

  const drainWindows = content.pattern_map && Array.isArray(content.pattern_map.top_drain_windows)
    ? content.pattern_map.top_drain_windows
    : [];
  drainWindows.forEach((win) => {
    if (!win || !isUsableSceneLabel(win.scene)) return;
    const scene = sanitizeVisibleText(win.scene);
    const slotText = sanitizeVisibleText(String(win.slot_label || "").replace(/[（(][^）)]*[）)]/g, ""));
    const combined = [slotText, scene].filter(Boolean).join(" ");
    pushChip(combined.length <= 24 ? combined : scene);
  });

  const sceneTimeObj = content.scene_time || (content.sections && content.sections.scene_time) || null;
  const sceneTimeItems = sceneTimeObj
    ? (Array.isArray(sceneTimeObj.items) ? sceneTimeObj.items : (Array.isArray(sceneTimeObj.cells) ? sceneTimeObj.cells : []))
    : [];
  sceneTimeItems
    .slice()
    .sort((a, b) => (Number(b && b.count) || 0) - (Number(a && a.count) || 0))
    .forEach((entry) => {
      if (!entry) return;
      const rawScene = typeof entry === "string" ? entry : (entry.scene || entry.label || "");
      if (isUsableSceneLabel(rawScene)) pushChip(rawScene);
    });

  const topScenes = Array.isArray(content.top_scenes) ? content.top_scenes : [];
  topScenes.forEach((entry) => {
    const rawScene = typeof entry === "string" ? entry : (entry && (entry.scene || entry.label || ""));
    if (isUsableSceneLabel(rawScene)) pushChip(rawScene);
  });

  if (chips.length > 0) {
    return { sourceLabel: "来自近期模式图谱", chips };
  }
  return { sourceLabel: "常见高频触发瞬间", chips: fallbackList };
}

function buildGroupedSlotPicker(effectiveCards, focusCapability, planItems, defaultCatalog, selectedCardIds) {
  const titleMap = { ...DEFAULT_CARD_TITLES };
  const registerTitle = (id, title) => {
    const cid = String(id || "").trim();
    const cleanTitle = sanitizeVisibleText(title);
    if (!cid) return;
    if (cleanTitle && cleanTitle !== cid) {
      titleMap[cid] = cleanTitle;
    } else if (!titleMap[cid]) {
      titleMap[cid] = DEFAULT_CARD_TITLES[cid] || cid;
    }
  };

  (Array.isArray(defaultCatalog) ? defaultCatalog : DEFAULT_SLOT_CATALOG).forEach((item) => {
    if (item && item.id) registerTitle(item.id, item.title);
  });
  (Array.isArray(planItems) ? planItems : []).forEach((group) => {
    (Array.isArray(group && group.cards) ? group.cards : []).forEach((card) => {
      if (card && card.id) registerTitle(card.id, card.title);
    });
  });
  (Array.isArray(effectiveCards) ? effectiveCards : []).forEach((entry) => {
    if (entry && entry.card_id) registerTitle(entry.card_id, entry.card_title);
  });

  const selectedSet = new Set(
    (Array.isArray(selectedCardIds) ? selectedCardIds : [])
      .map((id) => String(id || "").trim())
      .filter(Boolean),
  );
  const usedIds = new Set();

  const effectiveGroup = { id: "effective", title: "我实测降温管用的卡", items: [] };
  (Array.isArray(effectiveCards) ? effectiveCards : []).forEach((entry) => {
    if (!entry || !entry.card_id) return;
    const id = String(entry.card_id).trim();
    if (!id || usedIds.has(id)) return;
    const hasDelta = entry.avg_cooling_delta !== null && entry.avg_cooling_delta !== undefined && entry.avg_cooling_delta !== "";
    const delta = hasDelta ? Number(entry.avg_cooling_delta) : null;
    const improved = toNonNegInt(entry.improved_count);
    const positiveDelta = delta !== null && Number.isFinite(delta) && delta > 0;
    const positiveImprovedOnly = improved > 0 && (!hasDelta || (Number.isFinite(delta) && delta >= 0));
    if (!positiveDelta && !positiveImprovedOnly) return;
    usedIds.add(id);
    const badge = positiveDelta
      ? `平均降 ${Number(delta.toFixed(1))} 分`
      : `已稳住 ${improved} 次`;
    effectiveGroup.items.push({
      id,
      title: titleMap[id] || id,
      selected: selectedSet.has(id),
      badge,
    });
  });

  const capKey = normalizeCapabilityKey(focusCapability);
  const capMeta = CAPABILITY_BY_KEY[capKey];
  const planCardIds = [];
  (Array.isArray(planItems) ? planItems : []).forEach((group) => {
    (Array.isArray(group && group.cards) ? group.cards : []).forEach((card) => {
      if (card && card.id) planCardIds.push(String(card.id).trim());
    });
  });

  const capabilityGroup = { id: "capability", title: "当前能力推荐卡", items: [] };
  const capCandidates = [...capMeta.recommendedCardIds, ...planCardIds];
  capCandidates.forEach((rawId) => {
    const id = String(rawId || "").trim();
    if (!id || usedIds.has(id) || capabilityGroup.items.length >= 6) return;
    usedIds.add(id);
    capabilityGroup.items.push({
      id,
      title: titleMap[id] || id,
      selected: selectedSet.has(id),
      badge: "",
    });
  });

  const dailyGroup = { id: "daily", title: "其他日常微卡", items: [] };
  const dailySources = [
    ...planCardIds,
    ...(Array.isArray(defaultCatalog) ? defaultCatalog : DEFAULT_SLOT_CATALOG).map((item) => item && item.id),
    ...Object.keys(DEFAULT_CARD_TITLES),
  ];
  dailySources.forEach((rawId) => {
    const id = String(rawId || "").trim();
    if (!id || usedIds.has(id)) return;
    usedIds.add(id);
    dailyGroup.items.push({
      id,
      title: titleMap[id] || id,
      selected: selectedSet.has(id),
      badge: "",
    });
  });

  return {
    groups: [effectiveGroup, capabilityGroup, dailyGroup].filter((group) => group.items.length > 0),
    titleMap,
  };
}

function reminderView(notification) {
  const status = notification && notification.preference && notification.preference.consent_status
    ? String(notification.preference.consent_status)
    : "unknown";
  if (!notification || !notification.available) {
    return {
      title: "暂未开放",
      text: "微信提醒功能筹备中，开放后即可在此按需开启。",
      accepted: false,
      showRequest: false,
      showSettings: false,
    };
  }
  if (!notification.send_enabled) {
    if (status === "accepted") {
      return {
        title: "已记录提醒偏好",
        text: "当前版本尚未开启自动推送，已为你记下提醒意愿；正式开放推送后将按练习节奏提醒。",
        accepted: true,
        showRequest: false,
        showSettings: false,
      };
    }
    if (status === "banned") {
      return {
        title: "微信设置中已关闭",
        text: "如需恢复，请前往小程序设置调整订阅消息权限。",
        accepted: false,
        showRequest: false,
        showSettings: true,
      };
    }
    return {
      title: "可先留存提醒偏好",
      text: "当前版本暂未开启自动推送；你可先按需留存一次意愿，跳过不影响使用。",
      accepted: false,
      showRequest: true,
      showSettings: false,
    };
  }
  if (status === "accepted") {
    return {
      title: "已预约提醒",
      text: "到达下一次练习日期后发送；一次性授权使用后需要重新开启。",
      accepted: true,
      showRequest: false,
      showSettings: false,
    };
  }
  if (status === "consumed") {
    return {
      title: "上次授权已使用",
      text: "如需下一次提醒，请再次主动开启。",
      accepted: false,
      showRequest: true,
      showSettings: false,
    };
  }
  if (status === "banned") {
    return {
      title: "微信设置中已关闭",
      text: "如需恢复，请前往小程序设置调整订阅消息权限。",
      accepted: false,
      showRequest: false,
      showSettings: true,
    };
  }
  return {
    title: "需要时再开启",
    text: "保存练习节奏后，可按需开启一次微信提醒。",
    accepted: false,
    showRequest: true,
    showSettings: false,
  };
}

function normalizeLegacyMiniProgramUrl(rawUrl) {
  const raw = String(rawUrl || "").trim();
  if (!raw) return "";
  const queryIndex = raw.search(/[?#]/);
  const rawPath = queryIndex >= 0 ? raw.slice(0, queryIndex) : raw;
  const suffix = queryIndex >= 0 ? raw.slice(queryIndex) : "";
  const stripped = rawPath.replace(/^\/+/, "");
  if (LEGACY_MINI_ROUTE_MAP[stripped]) {
    return `${LEGACY_MINI_ROUTE_MAP[stripped]}${suffix}`;
  }
  if (raw.startsWith("/")) return raw;
  if (/^(?:pages|subpackages)\//.test(stripped)) return `/${stripped}${suffix}`;
  return raw;
}

function parseGoalToAnchor(scene, oldReaction, newReaction, smartGoal) {
  const cleanScene = clipClean(scene, 80);
  const cleanOld = clipClean(oldReaction, 60);
  const cleanNew = clipClean(newReaction, 80);
  const cleanGoal = clipClean(smartGoal, 200);

  if (cleanGoal) {
    const matched = cleanGoal.match(/如果(?:遇到)?(.+?)[，,]\s*(?:我就先|我就|那么先|那么)(.+)/);
    if (matched) {
      const parsedTrigger = clipClean(
        matched[1].replace(/[「」“”]/g, "").replace(/^这周/, ""),
        140,
      );
      const parsedAction = clipClean(
        matched[2]
          .replace(/[，,]\s*至少练习.*$/, "")
          .replace(/[。！!]+$/, "")
          .replace(/[「」“”]/g, ""),
        160,
      );
      if (parsedTrigger && parsedAction) {
        return { trigger: parsedTrigger, action: parsedAction };
      }
    }
    const trigger = cleanScene
      ? (cleanOld ? `遇到${cleanScene}快要${cleanOld}时` : `遇到${cleanScene}时`)
      : "遇到高紧绷亲子瞬间时";
    return {
      trigger: clipClean(trigger, 140),
      action: clipClean(cleanGoal.replace(/[。！!]+$/, ""), 160),
    };
  }

  const fallbackTrigger = cleanScene
    ? (cleanOld ? `遇到${cleanScene}快要${cleanOld}时` : `遇到${cleanScene}时`)
    : "遇到高紧绷亲子瞬间时";
  const fallbackAction = cleanNew || "开口前先停三秒";
  return {
    trigger: clipClean(fallbackTrigger, 140),
    action: clipClean(fallbackAction, 160),
  };
}

module.exports = {
  CAPABILITY_CATALOG,
  CADENCE_OPTIONS,
  ANTI_STREAK_NOTE,
  ANCHOR_REVIEW_OPTIONS,
  DEFAULT_ACTION_CHIPS,
  DEFAULT_PLAN_B_CHIPS,
  DEFAULT_CARD_TITLES,
  DEFAULT_SLOT_CATALOG,
  STAGE_TRIGGER_CHIPS,
  sanitizeVisibleText,
  normalizeCapabilityKey,
  formatWorkshopMasteryView,
  buildCapabilityWorkshops,
  normalizeAnchorItem,
  migrateAndMergeAnchors,
  extractTriggerChipsFromDeepReport,
  buildGroupedSlotPicker,
  reminderView,
  normalizeLegacyMiniProgramUrl,
  parseGoalToAnchor,
};
