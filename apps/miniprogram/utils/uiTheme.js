// Author: Antigravity | Date: 2026-12-08 | Tool created by Antigravity
// 视觉皮肤状态单源：默认“博物馆手账风”(journal)，并保留 V1“简洁清雅版”(minimal) 切换能力。

const STORAGE_KEY = "safehome_ui_theme";
const THEME_JOURNAL = "journal";
const THEME_MINIMAL = "minimal";

const THEME_META = {
  [THEME_JOURNAL]: {
    value: THEME_JOURNAL,
    className: "theme-journal",
    label: "博物馆手账风",
  },
  [THEME_MINIMAL]: {
    value: THEME_MINIMAL,
    className: "theme-minimal",
    label: "简洁清雅版",
  },
};

let memoryTheme = null;
const listeners = new Set();

function normalizeUiTheme(theme) {
  return theme === THEME_MINIMAL ? THEME_MINIMAL : THEME_JOURNAL;
}

function readStoredTheme() {
  if (typeof wx !== "undefined" && typeof wx.getStorageSync === "function") {
    try {
      const stored = wx.getStorageSync(STORAGE_KEY);
      if (stored === THEME_JOURNAL || stored === THEME_MINIMAL) {
        memoryTheme = stored;
        return stored;
      }
    } catch (error) {
      // 存储读取异常时平滑回退到内存值或默认手账主题。
    }
  }
  return memoryTheme ? normalizeUiTheme(memoryTheme) : THEME_JOURNAL;
}

function getUiTheme() {
  return readStoredTheme();
}

function setUiTheme(theme) {
  const next = normalizeUiTheme(theme);
  memoryTheme = next;
  if (typeof wx !== "undefined" && typeof wx.setStorageSync === "function") {
    try {
      wx.setStorageSync(STORAGE_KEY, next);
    } catch (error) {
      // 存储写入失败时不阻塞界面即时切换。
    }
  }
  if (typeof getApp === "function") {
    try {
      const app = getApp({ allowDefault: true });
      if (app && app.globalData) {
        app.globalData.uiTheme = next;
      }
    } catch (error) {
      // 启动阶段或单测环境无 App 实例时忽略即可。
    }
  }
  listeners.forEach((listener) => {
    try {
      listener(next);
    } catch (error) {
      // 单个订阅者异常不影响其余页面同步。
    }
  });
  return next;
}

function getUiThemeClass(theme) {
  const resolved = theme === undefined ? getUiTheme() : normalizeUiTheme(theme);
  return THEME_META[resolved].className;
}

function getUiThemeLabel(theme) {
  const resolved = theme === undefined ? getUiTheme() : normalizeUiTheme(theme);
  return THEME_META[resolved].label;
}

function subscribeUiTheme(fn) {
  if (typeof fn !== "function") {
    return function unsubscribeNoop() {};
  }
  listeners.add(fn);
  return function unsubscribe() {
    listeners.delete(fn);
  };
}

module.exports = {
  STORAGE_KEY,
  THEME_JOURNAL,
  THEME_MINIMAL,
  getUiTheme,
  setUiTheme,
  getUiThemeClass,
  getUiThemeLabel,
  subscribeUiTheme,
};
