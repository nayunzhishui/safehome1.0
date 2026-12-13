const { getCloudConfig, migrateLegacyCloudConfig } = require("./services/cloudConfig");
const apiMod = require("./services/api");
const { loadDisplayFonts } = require("./utils/display-font");
const { parseChannel, rememberChannel, flushChannelEvent } = require("./utils/channel");
const { getUiTheme } = require("./utils/uiTheme");
const safetyState = require("./utils/safetyState");
function fallbackClearCaches(userId) {
 const keys = [
  "safehome_saved_pattern_snapshots", "safehome_peer_resonance", "safehome_gentle_reminder_once",
  "safehome_dismissed_data_claim_id", "safehome:selectedTrainingCard", "safehome:taskDetailCheckinHandoff",
  "safehome:latestTrainingRecommendation", "safehome:threeDayLightPlan",
  "safehome.quickCard.pending", "safehome.quickCard.pendingEvents", "safehome.channel", "safehome_safety_state",
 ];
 if (userId) keys.push(`safehome_saved_pattern_snapshots:${userId}`, `safehome_peer_resonance:user:${userId}`, `safehome_gentle_reminder_once:user:${userId}`);
 try {
  ((wx.getStorageInfoSync && wx.getStorageInfoSync().keys) || []).forEach((k) => {
   if (k.startsWith("safehome_saved_pattern_snapshots:") || k.startsWith("safehome_peer_resonance:user:") || k.startsWith("safehome_gentle_reminder_once:user:")) keys.push(k);
  });
 } catch (e) {}
 keys.forEach((k) => { try { wx.removeStorageSync(k); } catch (e) {} });
 if (safetyState && typeof safetyState.resetInMemory === "function") safetyState.resetInMemory();
}
function noteChannel(options) {
 try {
  rememberChannel(parseChannel(options || {}));
 } catch (error) {
 }
}
function reportChannel() {
 try {
  const { createSafeHomeApi } = require("./services/api");
  flushChannelEvent(createSafeHomeApi());
 } catch (error) {
 }
}
App({
 globalData: {
  token: "",
  user: null,
  cloudConfigError: null,
  uiTheme: "journal",
 },
 onLaunch(options) {
  this.globalData.uiTheme = getUiTheme();
  noteChannel(options);
  loadDisplayFonts();
  migrateLegacyCloudConfig();
  if (wx.cloud && wx.cloud.init) {
   try {
    const cloudConfig = getCloudConfig();
    if (!cloudConfig.useLocalHttp) {
     wx.cloud.init({
      env: cloudConfig.cloudEnvId,
      traceUser: false,
     });
    }
   } catch (error) {
    this.globalData.cloudConfigError = {
     code: error.code || "cloud_config_invalid",
     message: error.userMessage || "连接配置不可用，请检查配置后重试。",
     recoverable: true,
    };
   }
  }
  this.globalData.token = wx.getStorageSync("auth_token") || "";
  this.globalData.user = wx.getStorageSync("auth_user") || null;
  reportChannel();
 },
 onShow(options) {
  noteChannel(options);
 },
 setAuthSession(token, user) {
  if (!token) {
   this.logout();
   return;
  }
  const prevId = String(((this.globalData.user || wx.getStorageSync("auth_user")) || {}).id || "");
  const nextId = String((user && user.id) || "");
  if (prevId !== nextId) {
   if (typeof apiMod.clearSessionTempCaches === "function") apiMod.clearSessionTempCaches(prevId);
   else fallbackClearCaches(prevId);
  }
  this.globalData.token = token;
  this.globalData.user = user || null;
  wx.setStorageSync("auth_token", token);
  wx.setStorageSync("auth_user", user || null);
  wx.removeStorageSync("safehome_anonymous_user_id");
  if (safetyState && typeof safetyState.resetInMemory === "function") safetyState.resetInMemory();
  reportChannel();
 },
 logout() {
  const userId = String(((this.globalData.user || wx.getStorageSync("auth_user")) || {}).id || "");
  this.globalData.token = "";
  this.globalData.user = null;
  if (typeof apiMod.clearAuthSession === "function") {
   apiMod.clearAuthSession(userId);
   return;
  }
  fallbackClearCaches(userId);
  wx.removeStorageSync("auth_token");
  wx.removeStorageSync("auth_user");
 },
});
