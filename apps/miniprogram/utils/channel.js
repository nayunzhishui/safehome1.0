// 渠道标记与按日幂等 app_entry 上报（支持匿名游客与已登录态）
const STORAGE_KEY = "safehome.channel";
const CHANNELS = ["miniprogram", "direct", "xhs", "dy", "h5", "school", "oak", "gzh", "sph", "group", "interview", "other"];
function parseChannel(options = {}) {
 const query = options.query || {};
 let ch = String(query.ch || "").trim().toLowerCase();
 if (!ch && query.scene) {
  try {
   const match = /(?:^|&)ch=([a-z0-9_]+)/i.exec(decodeURIComponent(query.scene));
   ch = match ? match[1].toLowerCase() : "";
  } catch (e) { ch = ""; }
 }
 return CHANNELS.includes(ch) ? ch : "";
}
function readSaved() {
 try {
  const saved = wx.getStorageSync(STORAGE_KEY);
  return saved && saved.ch ? saved : null;
 } catch (e) { return null; }
}
function writeSaved(saved) {
 try { wx.setStorageSync(STORAGE_KEY, saved); } catch (e) {}
}
function beijingDate(iso) {
 const time = iso ? new Date(iso).getTime() : Date.now();
 return new Date((Number.isNaN(time) ? Date.now() : time) + 8 * 3600 * 1000).toISOString().slice(0, 10);
}
function rememberChannel(ch) {
 const prev = readSaved();
 const resolved = ch && CHANNELS.includes(ch) ? ch : (prev ? prev.ch : "miniprogram");
 if (prev) return prev;
 const next = { ch: resolved, firstSeenAt: new Date().toISOString(), reportedDay: "", reportedAuthDay: "" };
 writeSaved(next);
 return next;
}
function flushChannelEvent(api, options = {}) {
 const saved = readSaved() || rememberChannel("miniprogram");
 if (!saved || !api || !api.trackProductEvent) return Promise.resolve(false);
 let loggedIn = Boolean(options.loggedIn);
 let actorKey = "";
 try {
  if (options.loggedIn === undefined) loggedIn = Boolean(wx.getStorageSync("auth_token"));
  const u = wx.getStorageSync("auth_user");
  actorKey = String((loggedIn && u && u.id) || wx.getStorageSync("safehome_anonymous_user_id") || "").replace(/[^A-Za-z0-9_-]/g, "").slice(0, 48);
 } catch (e) {}
 const today = beijingDate();
 const doneKey = loggedIn ? "reportedAuthDay" : "reportedDay";
 if (saved[doneKey] === today) return Promise.resolve(false);
 const clientEventId = actorKey ? `app_entry:${saved.ch}:${today}:${loggedIn ? "u" : "g"}:${actorKey}` : "";
 return api.trackProductEvent("app_entry", { channel: saved.ch, is_logged_in: loggedIn }, clientEventId)
  .then(() => {
   writeSaved({ ...saved, [doneKey]: today, reported: true });
   return true;
  })
  .catch(() => false);
}
module.exports = { STORAGE_KEY, CHANNELS, parseChannel, rememberChannel, flushChannelEvent };
