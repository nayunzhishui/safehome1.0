// Author: Antigravity | Date: 2026-11-25 | Tool created by Antigravity
const DEFAULT_CRISIS_TITLE = "先停下当前书写，安全放在第一位";
const DEFAULT_CRISIS_MESSAGE = "请先停下当前书写，先离开冲突现场，优先保障孩子与自身安全，并拨打下方求助电话或联系身边可信赖的人。";
const DEFAULT_CRISIS_STEPS = [
  "先停下当前书写，放下手机或任何可能造成伤害的物品，先离开冲突现场。",
  "优先保障孩子与自身安全，尽快请身边可信任的家人、亲友或邻居接手照看孩子。",
  "如需紧急倾诉或现场救援，请直接点击下方热线拨打 12356 / 120 / 110 / 12338。",
];
const DEFAULT_CRISIS_HOTLINES = [
  { name: "全国统一心理援助热线", number: "12356", desc: "24 小时公益心理支持与危机疏导" },
  { name: "医疗急救", number: "120", desc: "有人受伤或存在生命危险时请直接拨打" },
  { name: "紧急报警", number: "110", desc: "存在即时人身安全威胁时请直接报警" },
  { name: "全国妇联妇女维权公益服务热线", number: "12338", desc: "家庭暴力与妇女儿童权益保护支持" },
];

function ensureHotlines(list) {
  const incoming = Array.isArray(list) ? list.filter((item) => item && item.number) : [];
  const numbers = new Set(incoming.map((item) => String(item.number)));
  const merged = incoming.map((item) => ({
    name: item.name || item.title || "求助热线",
    number: String(item.number),
    desc: item.desc || item.subtitle || "",
  }));
  for (let i = 0; i < DEFAULT_CRISIS_HOTLINES.length; i += 1) {
    const preset = DEFAULT_CRISIS_HOTLINES[i];
    if (!numbers.has(preset.number)) {
      merged.push({ ...preset });
    }
  }
  return merged;
}

Component({
  options: {
    styleIsolation: "apply-shared",
  },
  properties: {
    mode: { type: String, value: "" }, // "quality" | "feedback" | "crisis" | ""
    crisisIntercept: { type: Boolean, value: false },
    feedback: { type: Object, value: null },
    safetyGuidance: { type: Object, value: null },
    qualityTitle: { type: String, value: "愿意再多补一句具体小事吗？" },
    qualityMessage: { type: String, value: "" },
    refineLabel: { type: String, value: "补一句" },
    submitAnywayLabel: { type: String, value: "先这样提交" },
    crisisTitle: { type: String, value: DEFAULT_CRISIS_TITLE },
    crisisMessage: { type: String, value: "" },
    crisisSteps: { type: Array, value: [] },
    crisisHotlines: { type: Array, value: [] },
    kicker: { type: String, value: "写后回信" },
    quote: { type: String, value: "" },
    mirror: { type: String, value: "" },
    effort: { type: String, value: "" },
    microStep: { type: String, value: "" },
    primaryActionLabel: { type: String, value: "" },
    primaryButtonStyle: { type: String, value: "secondary" }, // "secondary" | "primary"
    secondaryActionLabel: { type: String, value: "" },
    boundaryNote: {
      type: String,
      value: "这份即时回应仅用于日常陪伴与自我观察，不构成医学或心理诊断。",
    },
  },
  data: {
    isCrisis: false,
    displayCrisisTitle: DEFAULT_CRISIS_TITLE,
    displayCrisisMessage: DEFAULT_CRISIS_MESSAGE,
    displayCrisisSteps: DEFAULT_CRISIS_STEPS,
    displayCrisisHotlines: DEFAULT_CRISIS_HOTLINES,
  },
  lifetimes: {
    attached() {
      this.syncCrisisDisplay();
    },
  },
  observers: {
    "mode, crisisIntercept, feedback, safetyGuidance, crisisTitle, crisisMessage, crisisSteps, crisisHotlines"() {
      this.syncCrisisDisplay();
    },
  },
  methods: {
    syncCrisisDisplay() {
      const {
        mode,
        crisisIntercept,
        feedback,
        safetyGuidance,
        crisisTitle,
        crisisMessage,
        crisisSteps,
        crisisHotlines,
      } = this.properties;
      const guidance = safetyGuidance || (feedback && feedback.safetyGuidance) || null;
      const isCrisis = mode === "crisis" || Boolean(crisisIntercept) || Boolean(feedback && feedback.crisisIntercept);

      const resolvedTitle = (guidance && guidance.title) || crisisTitle || DEFAULT_CRISIS_TITLE;
      const resolvedMessage = (guidance && guidance.message) || crisisMessage || DEFAULT_CRISIS_MESSAGE;
      const rawSteps = (guidance && (guidance.steps || guidance.immediate_steps))
        || (Array.isArray(crisisSteps) && crisisSteps.length ? crisisSteps : null);
      const resolvedSteps = Array.isArray(rawSteps) && rawSteps.length ? rawSteps : DEFAULT_CRISIS_STEPS;
      const rawHotlines = (guidance && guidance.hotlines)
        || (Array.isArray(crisisHotlines) && crisisHotlines.length ? crisisHotlines : null);

      this.setData({
        isCrisis,
        displayCrisisTitle: resolvedTitle,
        displayCrisisMessage: resolvedMessage,
        displayCrisisSteps: resolvedSteps,
        displayCrisisHotlines: ensureHotlines(rawHotlines),
      });
    },
    dialHotline(event) {
      const phoneNumber = String(
        (event && event.currentTarget && event.currentTarget.dataset && event.currentTarget.dataset.phone) || "12356"
      );
      if (typeof wx !== "undefined" && typeof wx.makePhoneCall === "function") {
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
      if (typeof wx !== "undefined" && typeof wx.showToast === "function") {
        wx.showToast({ title: `请拨打 ${phoneNumber}`, icon: "none" });
      }
    },
    onRefine() {
      this.triggerEvent("refine");
    },
    onSubmitAnyway() {
      this.triggerEvent("submitanyway");
    },
    onPrimaryAction() {
      this.triggerEvent("primaryaction");
    },
    onSecondaryAction() {
      this.triggerEvent("secondaryaction");
    },
    onEmergencyAction() {
      this.triggerEvent("emergency");
      if (typeof wx !== "undefined" && typeof wx.navigateTo === "function") {
        wx.navigateTo({
          url: "/pages/emergency-guide/index",
          fail: () => {
            if (typeof wx.redirectTo === "function") {
              wx.redirectTo({
                url: "/pages/emergency-guide/index",
                fail: () => {
                  if (typeof wx.showToast === "function") {
                    wx.showToast({ title: "请直接拨打 12356 / 120 / 110 / 12338", icon: "none" });
                  }
                },
              });
            }
          },
        });
      }
    },
  },
});
