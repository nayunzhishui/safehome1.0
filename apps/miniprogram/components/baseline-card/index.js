// B3 个人基线：参照物是她自己，不和别人比。见 docs/11_商业化开发/开发框架.md 第 5 节。
Component({
  properties: {
    baseline: { type: Object, value: null }, // GET /api/insights/baseline 的返回
  },
  data: { waitingText: "" },
  observers: {
    baseline(value) {
      if (!value || value.available) {
        this.setData({ waitingText: "" });
        return;
      }
      const needRecords = Math.max(0, Number(value.need_records) || 0);
      const needDays = Math.max(0, Number(value.need_days) || 0);
      let waitingText = "继续记录后就能看到你自己的基线";
      if (needRecords > 0 && needDays > 0) {
        waitingText = `再记 ${needRecords} 次、再过 ${needDays} 天，就能看到你自己的基线`;
      } else if (needDays > 0) {
        waitingText = `再过 ${needDays} 天，就能看到你自己的基线`;
      } else if (needRecords > 0) {
        waitingText = `再记 ${needRecords} 次，就能看到你自己的基线`;
      }
      this.setData({ waitingText });
    },
  },
});
