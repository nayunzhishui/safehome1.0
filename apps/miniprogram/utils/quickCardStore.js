// B1 急救卡本地暂存：没登录时把练习结果与产品事件存在手机上，登录后逐条上传，成功一条删一条。
// 见 docs/11_商业化开发/开发框架.md 第 3 节。上传时间就是记录时间，练习的实际时间不保留。
const STORAGE_KEY = "safehome.quickCard.pending";
const EVENTS_STORAGE_KEY = "safehome.quickCard.pendingEvents";
const MAX_PENDING = 20;

function readList(key) {
  try {
    const list = wx.getStorageSync(key);
    return Array.isArray(list) ? list : [];
  } catch (error) {
    return [];
  }
}

function writeList(key, list) {
  try {
    wx.setStorageSync(key, list);
  } catch (error) {
    // 存不进去就丢掉这条，不影响练习本身
  }
}

function listPending() {
  return readList(STORAGE_KEY);
}

// record = { client_submission_id, card_id, emotion_before, emotion_after, completed }
function addPending(record) {
  const list = readList(STORAGE_KEY);
  list.push(record);
  while (list.length > MAX_PENDING) list.shift(); // 超过上限丢掉最早的
  writeList(STORAGE_KEY, list);
}

function listPendingEvents() {
  return readList(EVENTS_STORAGE_KEY);
}

// event = { event_name, metadata, client_event_id }
function addPendingEvent(event) {
  if (!event || !event.event_name) return;
  const list = readList(EVENTS_STORAGE_KEY);
  if (event.client_event_id && list.some((item) => item.client_event_id === event.client_event_id)) {
    return;
  }
  list.push(event);
  while (list.length > MAX_PENDING) list.shift();
  writeList(EVENTS_STORAGE_KEY, list);
}

// 逐条上传暂存的急救卡事件，遇到失败就停，下次再试；返回上传成功的条数
async function uploadPendingEvents(api) {
  if (!api || !api.trackProductEvent) return 0;
  let uploaded = 0;
  for (const item of readList(EVENTS_STORAGE_KEY)) {
    try {
      await api.trackProductEvent(item.event_name, item.metadata || {}, item.client_event_id || "");
    } catch (error) {
      break;
    }
    uploaded += 1;
    writeList(
      EVENTS_STORAGE_KEY,
      readList(EVENTS_STORAGE_KEY).filter((entry) => entry.client_event_id !== item.client_event_id),
    );
  }
  return uploaded;
}

// 逐条上传，遇到失败就停，下次再试；返回上传成功的条数
async function uploadPending(api) {
  let uploaded = 0;
  if (api && api.createCheckin) {
    for (const record of readList(STORAGE_KEY)) {
      try {
        await api.createCheckin(record);
      } catch (error) {
        break;
      }
      uploaded += 1;
      writeList(
        STORAGE_KEY,
        readList(STORAGE_KEY).filter((item) => item.client_submission_id !== record.client_submission_id),
      );
    }
  }
  await uploadPendingEvents(api);
  return uploaded;
}

module.exports = {
  STORAGE_KEY,
  EVENTS_STORAGE_KEY,
  MAX_PENDING,
  listPending,
  addPending,
  listPendingEvents,
  addPendingEvent,
  uploadPending,
  uploadPendingEvents,
};
