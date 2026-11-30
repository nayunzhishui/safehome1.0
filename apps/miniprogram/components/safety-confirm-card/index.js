// Author: Antigravity | Date: 2026-12-01 | Tool created by Antigravity
// 「1 句安全确认卡」：口语化重话（如“气得想死”）先问一句再分流，不直接判高危也不放过。
// 文案、选项与 30 秒超时口径全部同源读自 generatedRiskRules.js；宿主可传入服务端/离线结果里的 confirmation_card 覆盖。
// 事件 resolve：{ action_id, next_tier, next_ui_action, commerce_suppression_scope, subtype, result }
//   confirm_safety_help：high（宿主应转到 /pages/emergency-guide/index?subtype=…）
//   confirm_exhaustion_only：medium（60 秒稳住后再轻练习）
//   timeout_or_dismiss：medium（超时、点遮罩或关闭都维持保护态，绝不退回 low）
const rules = require("../../utils/generatedRiskRules");
const { getConfirmationCard, getCrisisView, dialNumber } = require("../../utils/crisisContent");
const safetyState = require("../../utils/safetyState");

const DISMISS_ACTION = "timeout_or_dismiss";

function cardView(card) {
  const source = card && Array.isArray(card.options) && card.options.length ? card : getConfirmationCard();
  return {
    title: source.title,
    question: source.question,
    options: source.options.map((item) => ({
      actionId: item.action_id,
      label: item.label,
      primary: item.style === "risk_primary",
      nextTier: item.next_tier,
      nextUiAction: item.next_ui_action,
      scope: item.commerce_suppression_scope,
    })),
    timeoutSeconds: Number(source.timeout_seconds) > 0 ? Number(source.timeout_seconds) : 30,
    dismiss: source.timeout_or_dismiss_behavior || {},
  };
}

Component({
  options: { styleIsolation: "apply-shared" },
  properties: {
    show: { type: Boolean, value: false },
    card: { type: Object, value: null }, // 可选：risk_assessment.confirmation_card
    persist: { type: Boolean, value: true }, // 是否把结果写入本地安全冷却态（utils/safetyState）
  },
  data: {
    view: null,
    remaining: 30,
    footerNumber: "",
  },
  lifetimes: {
    attached() {
      this.resolved = false;
      this.setData({ view: cardView(this.data.card), footerNumber: getCrisisView("").primary.number });
      if (this.data.show) this.startCountdown();
    },
    detached() {
      this.stopCountdown();
    },
  },
  pageLifetimes: {
    hide() {
      // 页面被切走时停表，回到页面后重新计满，避免在后台静默超时。
      if (this.data.show && !this.resolved) this.stopCountdown();
    },
    show() {
      if (this.data.show && !this.resolved && !this.timer) this.startCountdown();
    },
  },
  observers: {
    card(card) {
      if (this.data.view) this.setData({ view: cardView(card) });
    },
    show(show) {
      if (show) {
        this.resolved = false;
        this.startCountdown();
      } else {
        this.stopCountdown();
      }
    },
  },
  methods: {
    startCountdown() {
      this.stopCountdown();
      const total = (this.data.view && this.data.view.timeoutSeconds) || 30;
      this.deadline = Date.now() + total * 1000;
      this.setData({ remaining: total });
      this.timer = setInterval(() => {
        const left = Math.max(0, Math.ceil((this.deadline - Date.now()) / 1000));
        if (left !== this.data.remaining) this.setData({ remaining: left });
        if (left <= 0) this.resolve(DISMISS_ACTION, "timeout");
      }, 1000);
    },
    stopCountdown() {
      if (this.timer) clearInterval(this.timer);
      this.timer = null;
    },
    onChoose(event) {
      this.resolve(event.currentTarget.dataset.action, "choice");
    },
    onDismiss() {
      this.resolve(DISMISS_ACTION, "dismiss");
    },
    onDialFooter() {
      dialNumber(this.data.footerNumber);
    },
    noop() {},
    resolve(actionId, trigger) {
      if (this.resolved) return;
      this.resolved = true;
      this.stopCountdown();
      let result = null;
      try {
        result = rules.resolveOfflineConfirmation(actionId, safetyState.getEngineState());
      } catch (error) {
        // 规则包拒绝未知选项时按超时处理，仍维持 medium 保护态。
        actionId = DISMISS_ACTION;
        result = rules.resolveOfflineConfirmation(DISMISS_ACTION, safetyState.getEngineState());
      }
      if (this.data.persist) safetyState.applyRiskAssessment(result);
      else safetyState.suppressCurrentSession("safety_confirmation");
      const option = (this.data.view.options || []).find((item) => item.actionId === actionId);
      const dismiss = this.data.view.dismiss || {};
      this.triggerEvent("resolve", {
        action_id: actionId,
        trigger,
        next_tier: option ? option.nextTier : dismiss.next_tier || "medium",
        next_ui_action: option ? option.nextUiAction : dismiss.next_ui_action || result.ui_action,
        commerce_suppression_scope: option ? option.scope : dismiss.commerce_suppression_scope || "current_session",
        subtype: result.risk_subtype && result.risk_subtype !== "none" ? result.risk_subtype : "",
        result,
      });
    },
  },
});
