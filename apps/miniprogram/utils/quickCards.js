// B1 急救卡：分组、卡片内容和本地缓存。见 docs/11_商业化开发/开发框架.md 第 3 节。
// 先调用 GET /api/cards/quick 获取后端分组顺序、audio_file_id 和 ai_notice（失败时回退本地 GROUPS），
// 同时调用 GET /api/cards 取卡片步骤正文（不写死在前端，test_rc0810_f20 会检查），按 id 合并后缓存 7 天。
const GROUPS = {
  heat: ["three_second_pause", "parent_body_signal_check", "parent_body_grounding", "emotion_naming"],
  after: ["parent_after_conflict_repair", "parent_repair_question"],
};
const CACHE_KEY = "safehome.quickCard.texts";
const CACHE_MS = 7 * 24 * 3600 * 1000; // 缓存 7 天：第二次打开不用等网络

function pick(card, meta = {}, aiNotice = "") {
  return {
    id: card.id,
    title: meta.title || card.user_facing_title || card.title || "",
    duration_minutes: meta.duration_minutes != null ? meta.duration_minutes : (card.duration_minutes || 0),
    steps: Array.isArray(card.steps) ? card.steps : [],
    example: card.example_phrase || card.example || "",
    stopRule: Array.isArray(card.stop_rules) && card.stop_rules.length ? card.stop_rules[0] : "",
    audio_file_id: meta.audio_file_id || card.audio_file_id || "",
    audio_url: meta.audio_url || card.audio_url || "",
    // 只有后端明确 audio_ready=true 且有真实文件/地址时才允许播放（DEF-20），否则只展示文字与呼吸节拍。
    audio_ready: meta.audio_ready === true || card.audio_ready === true,
    ai_notice: aiNotice || "",
  };
}

function readCache() {
  try {
    const cached = wx.getStorageSync(CACHE_KEY);
    if (!cached || !cached.savedAt || Date.now() - cached.savedAt >= CACHE_MS) return null;
    if (cached.cards) return cached;
    return null;
  } catch (error) {
    return null;
  }
}

function writeCache(payload) {
  try {
    wx.setStorageSync(CACHE_KEY, { savedAt: Date.now(), ...payload });
  } catch (error) {
    // 存不进去就每次都等网络
  }
}

function cardsFor(group, byId, groups = GROUPS) {
  const ids = (groups && groups[group]) || GROUPS[group] || GROUPS.heat;
  return ids.map((id) => byId[id]).filter(Boolean);
}

// 有缓存先用缓存马上显示，再去接口拿最新的；onUpdate 可能被调用两次。
function loadQuickCards(api, group, onUpdate) {
  const cached = readCache();
  if (cached) onUpdate(cardsFor(group, cached.cards, cached.groups || GROUPS), { fromCache: true, failed: false });

  const quickPromise = api && api.getQuickCards
    ? api.getQuickCards().catch(() => null)
    : Promise.resolve(null);
  const cardsPromise = api && api.listCards
    ? api.listCards()
    : Promise.resolve({ items: [] });

  return Promise.all([quickPromise, cardsPromise])
    .then(([quickData, listData]) => {
      const groups = {};
      const quickMetaById = {};
      const aiNotice = (quickData && quickData.ai_notice) || "";

      if (quickData && Array.isArray(quickData.groups) && quickData.groups.length) {
        quickData.groups.forEach((entry) => {
          if (!entry || !entry.key || !Array.isArray(entry.cards)) return;
          groups[entry.key] = entry.cards.map((item) => item && item.id).filter(Boolean);
          entry.cards.forEach((item) => {
            if (item && item.id) quickMetaById[item.id] = item;
          });
        });
      }

      const activeGroups = Object.keys(groups).length ? groups : GROUPS;
      const wanted = new Set(
        Object.keys(activeGroups).reduce((acc, key) => acc.concat(activeGroups[key] || []), []),
      );

      const byId = {};
      ((listData && listData.items) || []).forEach((card) => {
        if (wanted.has(card.id)) {
          byId[card.id] = pick(card, quickMetaById[card.id] || {}, aiNotice);
        }
      });

      writeCache({ groups: activeGroups, cards: byId, ai_notice: aiNotice });
      const result = cardsFor(group, byId, activeGroups);
      onUpdate(result, { fromCache: false, failed: !result.length });
    })
    .catch(() => {
      if (!cached) onUpdate([], { fromCache: false, failed: true });
    });
}

module.exports = { GROUPS, loadQuickCards };
