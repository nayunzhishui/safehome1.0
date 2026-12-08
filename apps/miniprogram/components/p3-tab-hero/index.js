// TabHero：练习与专题页顶部卷首。博物学手账风仅展示单层压花枝叶角饰与纯净文字页眉；简洁清雅版回退青瓷底图。
const { navMetrics, FIGMA_NAV_BOTTOM } = require("../../utils/nav-metrics");
const { getUiTheme, subscribeUiTheme, THEME_MINIMAL } = require("../../utils/uiTheme");

const HERO_HEIGHT = 186;

function layout() {
  const nav = navMetrics();
  return {
    offset: Math.max(0, Math.round(nav.offset)),
    padTop: Math.round(nav.navBottom + 6),
    botanicalTop: Math.max(0, Math.round(nav.navBottom - 10)),
    height: Math.round(nav.navBottom + HERO_HEIGHT - FIGMA_NAV_BOTTOM),
  };
}

Component({
  options: { styleIsolation: "apply-shared", multipleSlots: true },
  properties: {
    title: { type: String, value: "" },
    subtitle: { type: String, value: "" },
    folio: { type: String, value: "家庭情绪陪伴手账" },
  },
  data: {
    hero: { offset: 0, padTop: 94, botanicalTop: 78, height: HERO_HEIGHT },
    isMinimal: false,
  },
  lifetimes: {
    attached() {
      this._syncTheme = (theme) => {
        const minimal = (theme || getUiTheme()) === THEME_MINIMAL;
        if (minimal !== this.data.isMinimal) {
          this.setData({ isMinimal: minimal });
        }
      };
      this.setData({
        hero: layout(),
        isMinimal: getUiTheme() === THEME_MINIMAL,
      });
      this._unsubscribeTheme = subscribeUiTheme(this._syncTheme);
    },
    detached() {
      if (this._unsubscribeTheme) {
        this._unsubscribeTheme();
        this._unsubscribeTheme = null;
      }
    },
  },
  pageLifetimes: {
    show() {
      const minimal = getUiTheme() === THEME_MINIMAL;
      if (minimal !== this.data.isMinimal) {
        this.setData({ isMinimal: minimal });
      }
    },
  },
});
