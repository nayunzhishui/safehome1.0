// Author: Antigravity | Date: 2026-11-25 | Tool created by Antigravity
Page({
  data: {
    supportSteps: [
      "离开冲突的房间，站到门外或窗边。",
      "请身边的家人或邻居先照看孩子。",
      "用冷水洗把脸，慢慢呼气，再拨电话。",
    ],
    hotlines: [
      { title: "心理援助热线", subtitle: "24 小时，可以先说说现在的情况", number: "12356" },
      { title: "急救", subtitle: "有人受伤或有生命危险", number: "120" },
      { title: "报警", subtitle: "有人身安全威胁", number: "110" },
      { title: "妇女儿童维权", subtitle: "家庭暴力、儿童保护", number: "12338" },
    ],
  },

  dialHotline(event) {
    const phoneNumber = String((event && event.currentTarget && event.currentTarget.dataset && event.currentTarget.dataset.phone) || "12356");
    if (typeof wx.makePhoneCall === "function") {
      wx.makePhoneCall({
        phoneNumber,
        fail: () => {
          if (typeof wx.setClipboardData === "function") {
            wx.setClipboardData({
              data: phoneNumber,
              success: () => wx.showToast({ title: `已复制号码 ${phoneNumber}`, icon: "none" }),
            });
          }
        },
      });
      return;
    }
    wx.showToast({ title: `请拨打 ${phoneNumber}`, icon: "none" });
  },

  goHome() {
    wx.reLaunch({ url: "/pages/home/index" });
  },

  openResources() {
    wx.navigateTo({ url: "/pages/emergency-resources/index" });
  },
});
