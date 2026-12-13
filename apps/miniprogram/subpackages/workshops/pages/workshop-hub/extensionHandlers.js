// Author: Antigravity | Date: 2026-12-12 | Tool created by Antigravity
// 独立工坊分包扩展处理器：承载 6 到 10 号工坊（规则松动 / 合上今天 / 断比较 / 放手分工 / 温和修复）的状态、提交规整与交互事件。

const pf = require("../../../../utils/perfectionismFlow");
const ws = require("../../../../utils/perfectionismWorkshops");
const ext = require("../../utils/workshopExtensionEngine");

function vibrateLight() {
  try { if (typeof wx !== "undefined" && typeof wx.vibrateShort === "function") wx.vibrateShort({ type: "light" }); } catch (e) {}
}
function toastNone(title) {
  if (typeof wx !== "undefined" && typeof wx.showToast === "function") wx.showToast({ title, icon: "none" });
}
function buildMap(list) {
  const m = {};
  (Array.isArray(list) ? list : []).forEach((item) => { if (item) m[item] = true; });
  return m;
}
function navigateSafe(url, allowRedirectFallback = false) {
  if (!url || typeof wx === "undefined") return;
  if (typeof wx.navigateTo === "function") {
    wx.navigateTo({
      url,
      fail: () => {
        if (allowRedirectFallback && typeof wx.redirectTo === "function") {
          wx.redirectTo({ url, fail: () => toastNone("请直接联系身边可信赖的人或拨打官方热线") });
        } else {
          toastNone("页面暂时未能打开，请稍后再试");
        }
      },
    });
  }
}

function createExtensionInitialData(stageProfile) {
  const stageId = (stageProfile && stageProfile.id) || "all";
  const rulePresets = ws.getRuleWorkshopPresets(stageId);
  const initRigid = rulePresets.rigidRules[0];
  const initExc = rulePresets.exceptionClauses[0];
  const handoffCands = ext.getHandoffCandidatesForStage(stageId);
  const initHandoffTask = handoffCands[0];
  const initBottomLine = ext.HANDOFF_BOTTOM_LINE_PRESETS[0];
  const initAllowDiff = ext.HANDOFF_ALLOW_DIFF_PRESETS[0];
  const initRestPlan = ext.HANDOFF_REST_PRESETS[0];
  const repairTpl = ext.getRepairTemplateForStage(stageId);

  return {
    // 顶部 4 能力筛选与完整 10 工坊
    capabilityFilters: ext.CAPABILITY_FILTERS,
    activeCapability: "all",
    visibleWorkshops: ext.ALL_WORKSHOPS,

    // 工坊 6：规则松动与失误三层拆解
    ruleSubMode: "guide",
    rulePresets,
    ruleRigidText: initRigid,
    ruleDetectedWords: ws.detectRigidWords(initRigid),
    ruleExceptionText: initExc,
    rulePreviewText: ws.buildFlexibleGuidePreview({ rigidRule: initRigid, exceptionClause: initExc }),
    userEditedRuleText: false,
    userEditedRuleException: false,
    errorFactText: "",
    errorLoadOptions: ws.ERROR_LOAD_OPTIONS,
    errorSelectedLoads: [],
    errorSelectedLoadsMap: {},
    errorLoadsText: "",
    errorConvictionText: "",
    errorConvictionStripped: false,
    errorNextStepText: "",
    errorChildAcceptedPresets: ext.ERROR_CHILD_ACCEPTED_PRESETS,
    errorChildAcceptedText: ext.ERROR_CHILD_ACCEPTED_PRESETS[0],
    ruleExceptionScenes: ext.RULE_EXCEPTION_SCENES,
    activeRuleExceptionScene: ext.RULE_EXCEPTION_SCENES[0],
    ruleExceptionLibrary: ext.buildFatigueExceptionLibrary([], ext.RULE_EXCEPTION_SCENES[0]),
    ruleCustomExceptionInput: "",
    flexibleGuideBook: ext.buildFlexibleFamilyGuideBook([]),
    recentRuleRewrites: [],

    // 工坊 7：睡前 90 秒合上今天
    bedtimeWorryPresets: ws.BEDTIME_WORRY_PRESETS,
    bedtimeSteadyPresets: ws.BEDTIME_STEADY_PRESETS,
    bedtimeDrawerTimes: ext.BEDTIME_DRAWER_TIMES,
    bedtimeDrawerTime: ext.BEDTIME_DRAWER_TIMES[0],
    bedtimeWorryText: "",
    bedtimeSteadyText: "",
    bedtimeDrawerPut: false,
    userEditedBedtimeWorry: false,
    userEditedBedtimeSteady: false,
    bedtimeSlip: ws.buildBedtimeClosureSlip(),
    morningReviewStatuses: ext.MORNING_REVIEW_STATUSES,
    morningDrawerReview: ext.buildMorningDrawerReviewList([]),
    steadyThingsWall: [],
    recentBedtimeClosures: [],

    // 工坊 8：刷群 60 秒降温断比较
    compareTriggerSources: ext.COMPARE_TRIGGER_SOURCES,
    compareTriggerSource: ext.COMPARE_TRIGGER_SOURCES[0],
    compareTemp: 6,
    compareGroundingActive: false,
    compareGroundingRunning: false,
    compareGroundingLeft: 60,
    compareGroundingCompletedNotice: false,
    compareBreathRunning: false,
    compareBreathLeft: 60,
    compareBreathPhaseKind: "",
    compareBreathPhaseText: "准备开始 60 秒扣屏慢呼",
    compareBreathSkipped: false,
    compareRealityPresets: ext.COMPARE_REALITY_CHECK_PRESETS,
    compareRealityNote: ext.COMPARE_REALITY_CHECK_PRESETS[0],
    compareNoiseLayers: ext.COMPARE_NOISE_LAYERS,
    compareNextStepPresets: ext.COMPARE_NEXT_STEP_PRESETS,
    compareNextStep: ext.COMPARE_NEXT_STEP_PRESETS[0],
    compareBoundaryPresets: ext.COMPARE_BOUNDARY_PRESETS,
    compareSelectedBoundaries: [ext.COMPARE_BOUNDARY_PRESETS[0]],
    compareSelectedBoundaryMap: buildMap([ext.COMPARE_BOUNDARY_PRESETS[0]]),
    compareCustomBoundary: "",
    compareSyncAnchor: true,
    compareBoundaryAnchors: [],
    compareAfterScoreChoices: [0, 2, 4, 6, 8],
    compareDropSummary: ext.summarizeComparisonDrop([]),

    // 工坊 9：低风险放手分工小约定
    handoffSafetyConfirmed: false,
    handoffSoloFallback: false,
    handoffSoloFallbackLabel: ext.HANDOFF_SOLO_FALLBACK_LABEL,
    handoffSoloDeferOptions: ext.HANDOFF_SOLO_DEFER_OPTIONS,
    handoffCandidates: handoffCands,
    handoffTaskTitle: initHandoffTask,
    handoffBottomLinePresets: ext.HANDOFF_BOTTOM_LINE_PRESETS,
    handoffBottomLine: initBottomLine,
    handoffAllowDiffPresets: ext.HANDOFF_ALLOW_DIFF_PRESETS,
    handoffAllowDiff: initAllowDiff,
    handoffRestPresets: ext.HANDOFF_REST_PRESETS,
    handoffRestPlan: initRestPlan,
    handoffPhrase: ext.buildHandoffNonBlamePhrase({
      taskTitle: initHandoffTask,
      bottomLine: initBottomLine,
      allowDiff: initAllowDiff,
      restPlan: initRestPlan,
      soloFallback: false,
    }),
    userEditedHandoffPhrase: false,
    handoffReviewStatuses: ext.HANDOFF_REVIEW_STATUSES,
    handoffBookSummary: ext.buildHandoffBookSummary([]),

    // 工坊 10：失控后 3 步去羞耻修复（独立 repairTemp，初值必须为 null，严禁复用 upTemp）
    repairTemp: null,
    repairGuard: ext.evaluateRepairCoolingGuard(null),
    repairTempPresets: ext.REPAIR_TEMP_PRESETS,
    repairGroundingRunning: false,
    repairGroundingLeft: 60,
    repairBoundaryReminders: ext.REPAIR_BOUNDARY_REMINDERS,
    repairStep1Ack: repairTpl.step1Ack,
    repairStep2Separate: repairTpl.step2Separate,
    repairStep3Next: repairTpl.step3Next,
    userEditedRepairSteps: false,
    repairFullPhrase: ext.buildRepairThreeStepPhrase(repairTpl),
    repairWarmthTags: ext.REPAIR_WARMTH_TAGS,
    repairHistory: [],
    repairLatestSavedPhrase: "",
  };
}

function buildExtensionDerivedPatch(data) {
  const rules = pf.loadRuleRewrites();
  const bedtimes = pf.loadBedtimeClosures();
  const prevNotes = pf.loadPreventionNotes();
  const repairs = pf.loadRepairRecords();
  const anchors = pf.loadIfThenAnchors();
  const repairHistory = ext.buildRepairHistoryView(repairs);
  return {
    recentRuleRewrites: ws.formatRecentRuleRewrites(rules, 6),
    ruleExceptionLibrary: ext.buildFatigueExceptionLibrary(rules, data.activeRuleExceptionScene || ext.RULE_EXCEPTION_SCENES[0]),
    flexibleGuideBook: ext.buildFlexibleFamilyGuideBook(rules),
    recentBedtimeClosures: ws.formatRecentBedtimeClosures(bedtimes, 6),
    morningDrawerReview: ext.buildMorningDrawerReviewList(bedtimes),
    steadyThingsWall: ext.buildSteadyThingsWall(bedtimes),
    compareDropSummary: ext.summarizeComparisonDrop(prevNotes),
    compareBoundaryAnchors: anchors.filter((a) => a && a.source === "compare_l2_boundary").slice(0, 6),
    handoffBookSummary: ext.buildHandoffBookSummary(prevNotes),
    repairHistory,
    repairLatestSavedPhrase: (repairHistory[0] && repairHistory[0].fullPhrase) || data.repairFullPhrase || "",
  };
}

function buildExtensionStagePatch(data, profile) {
  const stageId = (profile && profile.id) || "all";
  const rulePresets = ws.getRuleWorkshopPresets(stageId);
  const nextRigid = data.userEditedRuleText ? data.ruleRigidText : rulePresets.rigidRules[0];
  const nextExc = data.userEditedRuleException ? data.ruleExceptionText : rulePresets.exceptionClauses[0];
  const handoffCands = ext.getHandoffCandidatesForStage(stageId);
  const repairTpl = ext.getRepairTemplateForStage(stageId);

  const patch = {
    rulePresets,
    handoffCandidates: handoffCands,
  };
  if (!data.userEditedRuleText) {
    patch.ruleRigidText = nextRigid;
    patch.ruleDetectedWords = ws.detectRigidWords(nextRigid);
  }
  if (!data.userEditedRuleException) patch.ruleExceptionText = nextExc;
  patch.rulePreviewText = ws.buildFlexibleGuidePreview({ rigidRule: nextRigid, exceptionClause: nextExc });

  if (!data.handoffSoloFallback && !data.userEditedHandoffPhrase) {
    patch.handoffTaskTitle = handoffCands[0];
    patch.handoffPhrase = ext.buildHandoffNonBlamePhrase({
      taskTitle: handoffCands[0],
      bottomLine: data.handoffBottomLine,
      allowDiff: data.handoffAllowDiff,
      restPlan: data.handoffRestPlan,
      soloFallback: false,
    });
  }
  if (!data.userEditedRepairSteps) {
    patch.repairStep1Ack = repairTpl.step1Ack;
    patch.repairStep2Separate = repairTpl.step2Separate;
    patch.repairStep3Next = repairTpl.step3Next;
    patch.repairFullPhrase = ext.buildRepairThreeStepPhrase(repairTpl);
  }
  return patch;
}

function computeExtensionPrimarySubmitState(data) {
  const w = data.activeWorkshop;
  const t = data.activeTier;
  if (w === "rule") {
    if (t === "l1") {
      return {
        showPrimarySubmit: true,
        primarySubmitLabel: data.ruleSubMode === "error" ? "保存失误三层拆解并看回应" : "保存灵活指南并看回应",
      };
    }
    if (t === "l2") return { showPrimarySubmit: true, primarySubmitLabel: "保存这条疲惫例外条款并看回应" };
    return { showPrimarySubmit: false, primarySubmitLabel: "" };
  }
  if (w === "bedtime") {
    if (t === "l1") return { showPrimarySubmit: true, primarySubmitLabel: "合上今天并看回应" };
    return { showPrimarySubmit: false, primarySubmitLabel: "" };
  }
  if (w === "compare") {
    if (t === "l1") {
      return {
        showPrimarySubmit: true,
        primarySubmitLabel: data.compareGroundingActive ? "记录本次先着陆降温" : "保存本次断比较并看回应",
      };
    }
    if (t === "l2") return { showPrimarySubmit: true, primarySubmitLabel: "保存消息减噪边界并看回应" };
    return { showPrimarySubmit: false, primarySubmitLabel: "" };
  }
  if (w === "handoff") {
    if (t !== "l1" || !ext.canProceedHandoff(data.handoffSafetyConfirmed)) {
      return { showPrimarySubmit: false, primarySubmitLabel: "" };
    }
    return {
      showPrimarySubmit: true,
      primarySubmitLabel: data.handoffSoloFallback ? "保存今晚单人减负约定并看回应" : "保存放手分工小约定并看回应",
    };
  }
  if (w === "repair") {
    if (t !== "l1" || ext.evaluateRepairCoolingGuard(data.repairTemp).blocked) {
      return { showPrimarySubmit: false, primarySubmitLabel: "" };
    }
    return { showPrimarySubmit: true, primarySubmitLabel: "保存 3 步去羞耻修复并看回应" };
  }
  return null;
}

function buildExtensionSubmissionSpec(page) {
  const d = page.data;
  const w = d.activeWorkshop;
  const t = d.activeTier;
  const stageId = d.activeChildStage || "all";
  const stageScene = `养育完美主义（${(d.activeStageProfile && d.activeStageProfile.label) || "通用养育"}）`;

  if (w === "rule") {
    if (t === "l2") {
      const clause = String(d.ruleCustomExceptionInput || "").trim();
      if (!clause) return { error: "请先写下或补充一条疲惫例外条款" };
      const scene = d.activeRuleExceptionScene || ext.RULE_EXCEPTION_SCENES[0];
      return {
        kind: "pp_rule",
        text: `${scene}场景疲惫例外条款：${clause}`,
        hasUserFreeText: true,
        scene: stageScene,
        intensity: 4,
        thought: `${scene}场景高压规条`,
        behavior: clause,
        saveLocal: () => {
          pf.saveRuleRewrite({ kind: "exception", stage: stageId, scene, exception_clause: clause });
          pf.appendPracticeLog({ kind: "rule", title: `疲惫例外库（${scene}）`, body: clause });
          page.setData({ ruleCustomExceptionInput: "" });
          return true;
        },
      };
    }
    if (d.ruleSubMode === "error") {
      const s = ws.buildErrorThreeLayersSummary({
        fact: d.errorFactText,
        loads: d.errorSelectedLoads,
        selfConviction: d.errorConvictionText,
        stripped: d.errorConvictionStripped,
        nextStep: d.errorNextStepText,
      });
      if (!s.fact) return { error: "请先写下事实发生了什么" };
      const childAccepted = String(d.errorChildAcceptedText || "").trim();
      const bodyParts = [s.plainSummary, childAccepted && `孩子依然被接纳：${childAccepted}`].filter(Boolean).join(" ");
      return {
        kind: "pp_rule",
        text: [s.fact, s.loads.join("、"), s.selfConviction, s.nextStep, childAccepted].filter(Boolean).join("；"),
        hasUserFreeText: true,
        scene: stageScene,
        intensity: 5,
        thought: s.selfConviction || s.fact,
        behavior: s.nextStep || childAccepted || "失误三层拆解",
        saveLocal: () => {
          pf.saveRuleRewrite({
            kind: "error",
            stage: stageId,
            fact: s.fact,
            loads: s.loads,
            self_conviction: s.selfConviction,
            stripped: s.stripped,
            next_step: s.nextStep,
            child_accepted: childAccepted,
            summary: s.reframedSentence,
          });
          pf.appendPracticeLog({ kind: "rule", subMode: "error", title: "失误三层拆解", body: bodyParts, thought: s.selfConviction || s.fact });
          return true;
        },
      };
    }
    const rigidRule = String(d.ruleRigidText || "").trim();
    if (!rigidRule) return { error: "请先写下或点选一条死规条" };
    const exceptionClause = String(d.ruleExceptionText || "").trim();
    const flexibleGuide = String(d.rulePreviewText || "").trim() || ws.buildFlexibleGuidePreview({ rigidRule, exceptionClause });
    return {
      kind: "pp_rule",
      text: [rigidRule, exceptionClause, flexibleGuide].filter(Boolean).join("；"),
      hasUserFreeText: Boolean(d.userEditedRuleText || d.userEditedRuleException),
      scene: stageScene,
      intensity: 5,
      thought: rigidRule,
      behavior: flexibleGuide,
      saveLocal: () => {
        pf.saveRuleRewrite({
          kind: "guide",
          stage: stageId,
          rigid_rule: rigidRule,
          rigid_words: ws.detectRigidWords(rigidRule),
          exception_clause: exceptionClause,
          flexible_guide: flexibleGuide,
        });
        pf.appendPracticeLog({ kind: "rule", subMode: "guide", title: "必须改为灵活指南", body: `旧规条：${rigidRule} / 灵活指南：${flexibleGuide}`, thought: rigidRule });
        return true;
      },
    };
  }

  if (w === "bedtime") {
    const slip = ws.buildBedtimeClosureSlip({
      worryText: d.bedtimeWorryText,
      steadyThing: d.bedtimeSteadyText,
      drawerPut: d.bedtimeDrawerPut,
    });
    if (!slip.worryText && !slip.steadyThing) return { error: "请先选或写一件放进明早抽屉的小事或今天做稳的小事" };
    const drawerTime = String(d.bedtimeDrawerTime || ext.BEDTIME_DRAWER_TIMES[0]).trim();
    return {
      kind: "pp_bedtime",
      text: [slip.worryText, slip.steadyThing].filter(Boolean).join("；"),
      hasUserFreeText: Boolean(d.userEditedBedtimeWorry || d.userEditedBedtimeSteady),
      scene: stageScene,
      intensity: 4,
      thought: slip.worryText,
      behavior: slip.steadyThing || `放进${drawerTime}抽屉`,
      saveLocal: () => {
        pf.saveBedtimeClosure({
          stage: stageId,
          worry_text: slip.worryText,
          steady_thing: slip.steadyThing,
          drawer_put: slip.drawerPut,
          drawer_time: drawerTime,
          morning_status: "",
          closing_line: slip.closingLine,
        });
        pf.appendPracticeLog({ kind: "bedtime", title: "睡前合上今天", body: slip.plainSummary, thought: slip.worryText });
        return true;
      },
    };
  }

  if (w === "compare") {
    if (t === "l2") {
      const rules = [
        ...(Array.isArray(d.compareSelectedBoundaries) ? d.compareSelectedBoundaries : []),
        String(d.compareCustomBoundary || "").trim(),
      ].map((s) => String(s || "").trim()).filter(Boolean);
      if (!rules.length) return { error: "请至少勾选或写下 1 条消息减噪边界" };
      const anchor = ext.buildCompareBoundaryAnchor({ selectedRules: d.compareSelectedBoundaries, customRule: d.compareCustomBoundary });
      const text = `消息减噪边界：${rules.join("；")}`;
      return {
        kind: "pp_compare",
        text,
        hasUserFreeText: Boolean(String(d.compareCustomBoundary || "").trim()),
        scene: "刷班群比较焦虑",
        intensity: d.compareTemp,
        thought: "刷群看育儿帖心慌对比",
        behavior: rules[0],
        saveLocal: () => {
          pf.savePreventionNote({
            kind: "comparison",
            stage: stageId,
            trigger_source: "消息减噪边界清单",
            before_temp: d.compareTemp,
            after_temp: null,
            next_step: rules[0],
            noise_rules: rules,
            note: text,
          });
          if (d.compareSyncAnchor && anchor) pf.saveIfThenAnchor(anchor);
          pf.appendPracticeLog({ kind: "compare", title: "消息环境减噪边界", body: text });
          page.setData({ compareCustomBoundary: "" });
          return true;
        },
      };
    }

    const trigger = String(d.compareTriggerSource || ext.COMPARE_TRIGGER_SOURCES[0]).trim();
    const temp = Math.max(0, Math.min(10, Math.round(Number(d.compareTemp) || 0)));
    if (d.compareGroundingActive) {
      const summary = `刷${trigger}心慌到 ${temp}/10，先做 1 分钟着陆暂停，暂不继续刷群对比。`;
      return {
        kind: "pp_compare",
        text: summary,
        hasUserFreeText: false,
        scene: "刷班群比较焦虑",
        intensity: temp,
        thought: trigger,
        behavior: "先着陆降温 1 分钟",
        saveLocal: () => {
          pf.savePreventionNote({
            kind: "comparison",
            stage: stageId,
            trigger_source: trigger,
            before_temp: temp,
            after_temp: null,
            reality_note: "先停屏着陆降温，暂不陷入对比",
            next_step: "完成 1 分钟着陆暂停",
            note: summary,
          });
          pf.appendPracticeLog({ kind: "compare", title: "刷群高紧绷先着陆降温", body: summary });
          return true;
        },
      };
    }

    const reality = String(d.compareRealityNote || "").trim();
    const nextStep = String(d.compareNextStep || "").trim();
    if (!nextStep && !reality) return { error: "请先选或写一句现实切片核对或自家今晚一小步" };
    const text = `触发：${trigger}（紧绷 ${temp}/10）；现实核对：${reality || "只看自家节奏"}；今晚一小步：${nextStep || "先扣屏喘口气"}`;
    return {
      kind: "pp_compare",
      text,
      hasUserFreeText: true,
      scene: "刷班群比较焦虑",
      intensity: temp,
      thought: `${trigger}，${reality}`,
      behavior: nextStep || reality,
      saveLocal: () => {
        pf.savePreventionNote({
          kind: "comparison",
          stage: stageId,
          trigger_source: trigger,
          before_temp: temp,
          after_temp: null,
          reality_note: reality,
          next_step: nextStep,
          note: text,
        });
        pf.appendPracticeLog({ kind: "compare", title: `刷群断比较（${trigger}）`, body: text, thought: reality });
        return true;
      },
    };
  }

  if (w === "handoff") {
    if (!ext.canProceedHandoff(d.handoffSafetyConfirmed)) {
      return { error: "请先完成首屏安全与无暴力胁迫确认，再整理放手分工约定" };
    }
    const solo = Boolean(d.handoffSoloFallback);
    const taskTitle = String(d.handoffTaskTitle || "").trim();
    const restPlan = String(d.handoffRestPlan || "").trim();
    if (!taskTitle) return { error: solo ? "请先选或写一件今晚延到明天的非必需家务" : "请先选或写一件低风险可交接小事" };
    const bottomLine = solo ? "不涉安全与基本照护，允许明天再处理" : String(d.handoffBottomLine || "").trim();
    const allowDiff = solo ? "今晚不对自己追责，优先护住电量" : String(d.handoffAllowDiff || "").trim();
    const phrase = String(d.handoffPhrase || "").trim() || ext.buildHandoffNonBlamePhrase({
      taskTitle,
      bottomLine,
      allowDiff,
      restPlan,
      soloFallback: solo,
    });
    const text = solo
      ? `单人减负兜底：把「${taskTitle}」延到明天；留出喘息：${restPlan || "歇 15 分钟"}`
      : `低风险放手小约定：${taskTitle}；唯一底线：${bottomLine}；交接话术：${phrase}；我的喘息：${restPlan}`;
    return {
      kind: "pp_handoff",
      text,
      hasUserFreeText: true,
      scene: "低风险放手分工",
      intensity: 4,
      thought: taskTitle,
      behavior: phrase,
      saveLocal: () => {
        pf.savePreventionNote({
          kind: "handoff",
          stage: stageId,
          task_title: taskTitle,
          bottom_line: bottomLine,
          allow_diff: allowDiff,
          handoff_phrase: phrase,
          rest_plan: restPlan,
          solo_fallback: solo,
          safety_confirmed: true,
          review_status: "",
          note: text,
        });
        pf.appendPracticeLog({ kind: "handoff", title: solo ? "单人兜底延后非必需家务" : `放手分工（${taskTitle}）`, body: phrase });
        return true;
      },
    };
  }

  if (w === "repair") {
    const guard = ext.evaluateRepairCoolingGuard(d.repairTemp);
    if (guard.blocked) {
      return { error: guard.message };
    }
    const step1 = String(d.repairStep1Ack || "").trim();
    const step2 = String(d.repairStep2Separate || "").trim();
    const step3 = String(d.repairStep3Next || "").trim();
    if (!step1 && !step2 && !step3) return { error: "请至少写下三步去羞耻修复中的一句" };
    const fullPhrase = ext.buildRepairThreeStepPhrase({ step1Ack: step1, step2Separate: step2, step3Next: step3 });
    return {
      kind: "pp_repair",
      text: fullPhrase,
      hasUserFreeText: true,
      scene: "失控后去羞耻修复",
      intensity: guard.temp,
      thought: step1 || fullPhrase,
      behavior: step3 || fullPhrase,
      saveLocal: () => {
        pf.saveRepairRecord({
          kind: "conflict_repair",
          stage: stageId,
          temp: guard.temp,
          step1_ack: step1,
          step2_separate: step2,
          step3_next: step3,
          full_phrase: fullPhrase,
          warmth_tags: [],
          warmth_note: "",
        });
        pf.appendPracticeLog({ kind: "repair", title: "失控后 3 步去羞耻修复", body: fullPhrase, thought: step1 });
        page.setData({ repairLatestSavedPhrase: fullPhrase });
        return true;
      },
    };
  }

  return null;
}

const EXTENSION_PAGE_METHODS = {
  /* ---------- 顶栏 4 能力筛选 ---------- */
  selectCapabilityFilter(e) {
    const cap = String((e && e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.capability) || "all").trim();
    const visible = ext.filterWorkshopsByCapability(cap);
    const hasActive = visible.some((item) => item.key === this.data.activeWorkshop);
    this.setData({ activeCapability: cap, visibleWorkshops: visible }, () => {
      if (!hasActive && visible.length) {
        this.switchWorkshop({ currentTarget: { dataset: { workshop: visible[0].key } } });
      }
    });
  },

  /* ---------- 工坊 6：规则松动与失误三层拆解 ---------- */
  switchRuleSubMode(e) {
    const mode = e && e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.mode === "error" ? "error" : "guide";
    if (mode === this.data.ruleSubMode) return;
    const patch = { ruleSubMode: mode, instantFeedbackMode: "" };
    Object.assign(patch, this.computePrimarySubmitPatch({ ...this.data, ...patch }));
    this.setData(patch);
  },
  applyRuleFields(rigid, exc, extra = {}) {
    this.setData({
      ruleRigidText: rigid,
      ruleExceptionText: exc,
      ruleDetectedWords: ws.detectRigidWords(rigid),
      rulePreviewText: ws.buildFlexibleGuidePreview({ rigidRule: rigid, exceptionClause: exc }),
      ...extra,
    });
  },
  pickRulePreset(e) {
    const t = String((e && e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.text) || "").trim();
    if (t) this.applyRuleFields(t, this.data.ruleExceptionText, { userEditedRuleText: false, instantFeedbackMode: "" });
  },
  onRuleRigidInput(e) {
    this.applyRuleFields(e.detail.value, this.data.ruleExceptionText, { userEditedRuleText: true, instantFeedbackMode: "" });
  },
  pickRuleException(e) {
    const t = String((e && e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.text) || "").trim();
    if (t) this.applyRuleFields(this.data.ruleRigidText, t, { userEditedRuleException: false, instantFeedbackMode: "" });
  },
  onRuleExceptionInput(e) {
    this.applyRuleFields(this.data.ruleRigidText, e.detail.value, { userEditedRuleException: true, instantFeedbackMode: "" });
  },
  onErrorFactInput(e) { this.setData({ errorFactText: e.detail.value, instantFeedbackMode: "" }); },
  toggleErrorLoad(e) {
    const load = String((e && e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.load) || "").trim();
    if (!load) return;
    const cur = this.data.errorSelectedLoads || [];
    const next = cur.includes(load) ? cur.filter((i) => i !== load) : cur.concat(load);
    this.setData({ errorSelectedLoads: next, errorSelectedLoadsMap: buildMap(next), errorLoadsText: next.join(" / ") });
  },
  onErrorConvictionInput(e) { this.setData({ errorConvictionText: e.detail.value, instantFeedbackMode: "" }); },
  toggleStripErrorConviction() { vibrateLight(); this.setData({ errorConvictionStripped: !this.data.errorConvictionStripped }); },
  onErrorNextStepInput(e) { this.setData({ errorNextStepText: e.detail.value, instantFeedbackMode: "" }); },
  pickErrorChildAccepted(e) {
    const t = String((e && e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.text) || "").trim();
    if (t) this.setData({ errorChildAcceptedText: t });
  },
  onErrorChildAcceptedInput(e) { this.setData({ errorChildAcceptedText: e.detail.value }); },
  selectRuleExceptionScene(e) {
    const scene = String((e && e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.scene) || ext.RULE_EXCEPTION_SCENES[0]);
    this.setData({
      activeRuleExceptionScene: scene,
      ruleExceptionLibrary: ext.buildFatigueExceptionLibrary(pf.loadRuleRewrites(), scene),
    });
  },
  onRuleCustomExceptionInput(e) { this.setData({ ruleCustomExceptionInput: e.detail.value }); },
  applyExceptionToRuleL1(e) {
    const text = String((e && e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.text) || "").trim();
    if (!text) return;
    const nextPatch = {
      activeTier: "l1",
      ruleSubMode: "guide",
      ruleExceptionText: text,
      userEditedRuleException: true,
      rulePreviewText: ws.buildFlexibleGuidePreview({ rigidRule: this.data.ruleRigidText, exceptionClause: text }),
    };
    Object.assign(nextPatch, this.computePrimarySubmitPatch({ ...this.data, ...nextPatch }));
    this.setData(nextPatch);
    toastNone("已带入这条疲惫例外条款");
  },
  deleteCustomRuleException(e) {
    const id = String((e && e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.id) || "");
    if (!id) return;
    const remaining = pf.loadRuleRewrites().filter((item) => item && item.id !== id);
    pf.replaceRuleRewrites(remaining);
    this.refreshAllDerivedCollections();
    this.scheduleCloudSync(this._cloudHydrated ? ["rule_rewrites"] : []);
    toastNone("已删除这条自定义例外条款");
  },
  copyFlexibleRulesBook() {
    const text = (this.data.flexibleGuideBook && this.data.flexibleGuideBook.copyText) || "";
    if (!text) { toastNone("先在「入门」保存 1 条灵活指南即可复制"); return; }
    vibrateLight();
    if (typeof wx !== "undefined" && typeof wx.setClipboardData === "function") {
      wx.setClipboardData({ data: text, success: () => toastNone("已复制我的弹性家规") });
    }
    this.recordMastery("rule", "l3");
    this.scheduleCloudSync();
  },

  /* ---------- 工坊 7：睡前 90 秒合上今天 ---------- */
  updateBedtimeState(patch = {}) {
    const worryText = patch.bedtimeWorryText !== undefined ? patch.bedtimeWorryText : this.data.bedtimeWorryText;
    const steadyThing = patch.bedtimeSteadyText !== undefined ? patch.bedtimeSteadyText : this.data.bedtimeSteadyText;
    const drawerPut = patch.bedtimeDrawerPut !== undefined ? patch.bedtimeDrawerPut : this.data.bedtimeDrawerPut;
    this.setData({ ...patch, bedtimeSlip: ws.buildBedtimeClosureSlip({ worryText, steadyThing, drawerPut }) });
  },
  pickBedtimeWorry(e) {
    const t = String((e && e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.text) || "").trim();
    if (t) this.updateBedtimeState({ bedtimeWorryText: t, userEditedBedtimeWorry: false, instantFeedbackMode: "" });
  },
  onBedtimeWorryInput(e) {
    const v = e.detail.value;
    this.updateBedtimeState({
      bedtimeWorryText: v,
      userEditedBedtimeWorry: Boolean(String(v || "").trim()),
      ...(String(v || "").trim() ? {} : { bedtimeDrawerPut: false }),
      instantFeedbackMode: "",
    });
  },
  selectBedtimeDrawerTime(e) {
    const time = String((e && e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.time) || ext.BEDTIME_DRAWER_TIMES[0]);
    this.setData({ bedtimeDrawerTime: time });
  },
  toggleBedtimeDrawer() {
    if (!this.data.bedtimeDrawerPut && !String(this.data.bedtimeWorryText || "").trim()) {
      toastNone("请先选或写一件今晚打转的小事");
      return;
    }
    vibrateLight();
    this.updateBedtimeState({ bedtimeDrawerPut: !this.data.bedtimeDrawerPut });
  },
  pickBedtimeSteady(e) {
    const t = String((e && e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.text) || "").trim();
    if (t) this.updateBedtimeState({ bedtimeSteadyText: t, userEditedBedtimeSteady: false, instantFeedbackMode: "" });
  },
  onBedtimeSteadyInput(e) {
    const v = e.detail.value;
    this.updateBedtimeState({ bedtimeSteadyText: v, userEditedBedtimeSteady: Boolean(String(v || "").trim()), instantFeedbackMode: "" });
  },
  markMorningDrawerStatus(e) {
    const ds = (e && e.currentTarget && e.currentTarget.dataset) || {};
    const id = String(ds.id || "");
    const status = String(ds.status || "");
    if (!id || !status) return;
    const all = pf.loadBedtimeClosures();
    const target = all.find((item) => item && item.id === id);
    if (!target) return;
    vibrateLight();
    pf.saveBedtimeClosure({ ...target, morning_status: status });
    this.recordMastery("bedtime", "l2");
    this.refreshAllDerivedCollections();
    this.scheduleCloudSync();
    toastNone("已更新次日晨间抽屉状态");
  },

  /* ---------- 工坊 8：刷群 60 秒降温断比较 ---------- */
  pickCompareTrigger(e) {
    const source = String((e && e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.source) || "");
    if (source) this.setData({ compareTriggerSource: source });
  },
  onCompareTempChange(e) {
    const val = Math.max(0, Math.min(10, Math.round(Number(e.detail.value) || 0)));
    const shouldGround = val >= 8;
    if (shouldGround || this.activeCountdownKind === "compare_grounding") this.stopActiveCountdown();
    const patch = {
      compareTemp: val,
      compareGroundingActive: shouldGround,
      compareGroundingLeft: shouldGround ? 60 : this.data.compareGroundingLeft,
      compareGroundingCompletedNotice: shouldGround ? false : this.data.compareGroundingCompletedNotice,
    };
    Object.assign(patch, this.computePrimarySubmitPatch({ ...this.data, ...patch }));
    this.setData(patch);
  },
  toggleCompareGrounding() {
    if (this.data.compareGroundingRunning) { this.stopActiveCountdown(); return; }
    this.startManagedCountdown("compare_grounding", () => {
      const next = this.data.compareGroundingLeft - 1;
      if (next <= 0) {
        this.stopActiveCountdown();
        const patch = { compareGroundingLeft: 0, compareGroundingActive: false, compareGroundingCompletedNotice: true };
        Object.assign(patch, this.computePrimarySubmitPatch({ ...this.data, ...patch }));
        this.setData(patch);
        return;
      }
      this.setData({ compareGroundingLeft: next });
    }, { compareGroundingRunning: true, compareGroundingLeft: this.data.compareGroundingLeft <= 0 ? 60 : this.data.compareGroundingLeft });
  },
  dismissCompareGrounding() {
    this.stopActiveCountdown();
    const patch = { compareGroundingActive: false, compareGroundingCompletedNotice: true };
    Object.assign(patch, this.computePrimarySubmitPatch({ ...this.data, ...patch }));
    this.setData(patch);
  },
  toggleCompareBreath() {
    if (this.data.compareBreathRunning) { this.stopActiveCountdown(); return; }
    const startSec = this.data.compareBreathLeft <= 0 ? 60 : this.data.compareBreathLeft;
    this.startManagedCountdown("compare_breath", () => {
      const next = this.data.compareBreathLeft - 1;
      if (next <= 0) {
        this.stopActiveCountdown();
        this.setData({ compareBreathLeft: 0, compareBreathPhaseKind: "", compareBreathPhaseText: "已完成 60 秒扣屏降温" });
        return;
      }
      const inhale = (60 - next) % 10 < 4;
      this.setData({
        compareBreathLeft: next,
        compareBreathPhaseKind: inhale ? "inhale" : "exhale",
        compareBreathPhaseText: inhale ? "慢慢吸气（4 秒）" : "拉长呼气（6 秒）",
      });
    }, {
      compareBreathRunning: true,
      compareBreathSkipped: false,
      compareBreathLeft: startSec,
      compareBreathPhaseKind: "inhale",
      compareBreathPhaseText: "慢慢吸气（4 秒）",
    });
  },
  skipCompareBreath() {
    this.stopActiveCountdown();
    this.setData({ compareBreathSkipped: true, compareBreathPhaseKind: "", compareBreathPhaseText: "已提前跳过，直接核对现实切片" });
  },
  pickCompareReality(e) {
    const t = String((e && e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.text) || "").trim();
    if (t) this.setData({ compareRealityNote: t });
  },
  onCompareRealityInput(e) { this.setData({ compareRealityNote: e.detail.value }); },
  pickCompareNextStep(e) {
    const t = String((e && e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.text) || "").trim();
    if (t) this.setData({ compareNextStep: t });
  },
  onCompareNextStepInput(e) { this.setData({ compareNextStep: e.detail.value }); },
  toggleCompareBoundary(e) {
    const text = String((e && e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.text) || "").trim();
    if (!text) return;
    const cur = this.data.compareSelectedBoundaries || [];
    const next = cur.includes(text) ? cur.filter((i) => i !== text) : cur.concat(text);
    this.setData({ compareSelectedBoundaries: next, compareSelectedBoundaryMap: buildMap(next) });
  },
  onCompareCustomBoundaryInput(e) { this.setData({ compareCustomBoundary: e.detail.value }); },
  toggleCompareSyncAnchor() { this.setData({ compareSyncAnchor: !this.data.compareSyncAnchor }); },
  recordCompareAfterTemp(e) {
    const ds = (e && e.currentTarget && e.currentTarget.dataset) || {};
    const id = String(ds.id || "");
    const score = ext.parseOptionalTemp(ds.score);
    if (!id || score === null) return;
    const all = pf.loadPreventionNotes();
    const target = all.find((item) => item && item.id === id);
    if (!target) return;
    vibrateLight();
    pf.savePreventionNote({ ...target, after_temp: score });
    this.recordMastery("compare", "l3");
    this.refreshAllDerivedCollections();
    this.scheduleCloudSync();
    toastNone(`已补记降温后心慌 ${score} 分`);
  },

  /* ---------- 工坊 9：低风险放手分工小约定 ---------- */
  openEmergencySafetyGuide() {
    navigateSafe(ext.HANDOFF_EMERGENCY_URL, true);
  },
  confirmHandoffSafety() {
    vibrateLight();
    const patch = { handoffSafetyConfirmed: true };
    Object.assign(patch, this.computePrimarySubmitPatch({ ...this.data, ...patch }));
    this.setData(patch);
  },
  syncHandoffPhrase(patch = {}) {
    const d = { ...this.data, ...patch };
    const next = { ...patch };
    if (!d.userEditedHandoffPhrase || patch._forcePhrase) {
      delete next._forcePhrase;
      next.handoffPhrase = ext.buildHandoffNonBlamePhrase({
        taskTitle: d.handoffTaskTitle,
        bottomLine: d.handoffBottomLine,
        allowDiff: d.handoffAllowDiff,
        restPlan: d.handoffRestPlan,
        soloFallback: d.handoffSoloFallback,
      });
    }
    Object.assign(next, this.computePrimarySubmitPatch({ ...d, ...next }));
    this.setData(next);
  },
  toggleHandoffSoloFallback() {
    const nextSolo = !this.data.handoffSoloFallback;
    const defaultTask = nextSolo ? ext.HANDOFF_SOLO_DEFER_OPTIONS[0] : (this.data.handoffCandidates[0] || "");
    this.syncHandoffPhrase({
      handoffSoloFallback: nextSolo,
      handoffTaskTitle: defaultTask,
      userEditedHandoffPhrase: false,
      _forcePhrase: true,
    });
  },
  pickHandoffCandidate(e) {
    const text = String((e && e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.text) || "").trim();
    if (text) this.syncHandoffPhrase({ handoffTaskTitle: text });
  },
  onHandoffTaskInput(e) { this.syncHandoffPhrase({ handoffTaskTitle: e.detail.value }); },
  pickHandoffBottomLine(e) {
    const text = String((e && e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.text) || "").trim();
    if (text) this.syncHandoffPhrase({ handoffBottomLine: text });
  },
  onHandoffBottomLineInput(e) { this.syncHandoffPhrase({ handoffBottomLine: e.detail.value }); },
  pickHandoffAllowDiff(e) {
    const text = String((e && e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.text) || "").trim();
    if (text) this.syncHandoffPhrase({ handoffAllowDiff: text });
  },
  onHandoffAllowDiffInput(e) { this.syncHandoffPhrase({ handoffAllowDiff: e.detail.value }); },
  pickHandoffRestPlan(e) {
    const text = String((e && e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.text) || "").trim();
    if (text) this.syncHandoffPhrase({ handoffRestPlan: text });
  },
  onHandoffRestPlanInput(e) { this.syncHandoffPhrase({ handoffRestPlan: e.detail.value }); },
  onHandoffPhraseInput(e) {
    const val = e.detail.value;
    this.setData({ handoffPhrase: val, userEditedHandoffPhrase: Boolean(String(val || "").trim()) });
  },
  resetHandoffPhrase() {
    this.syncHandoffPhrase({ userEditedHandoffPhrase: false, _forcePhrase: true });
  },
  markHandoffReviewStatus(e) {
    const ds = (e && e.currentTarget && e.currentTarget.dataset) || {};
    const id = String(ds.id || "");
    const status = String(ds.status || "");
    if (!id || !status) return;
    const all = pf.loadPreventionNotes();
    const target = all.find((item) => item && item.id === id);
    if (!target) return;
    vibrateLight();
    pf.savePreventionNote({ ...target, review_status: status });
    this.recordMastery("handoff", "l2");
    this.refreshAllDerivedCollections();
    this.scheduleCloudSync();
    toastNone("已记录本次分工轻复盘");
  },

  /* ---------- 工坊 10：失控后 3 步去羞耻修复 ---------- */
  applyRepairTemp(rawValue) {
    const parsed = ext.parseOptionalTemp(rawValue);
    const guard = ext.evaluateRepairCoolingGuard(parsed);
    if (!guard.needsGrounding && this.activeCountdownKind === "repair_grounding") this.stopActiveCountdown();
    const patch = {
      repairTemp: parsed,
      repairGuard: guard,
      repairGroundingLeft: guard.needsGrounding ? 60 : this.data.repairGroundingLeft,
    };
    Object.assign(patch, this.computePrimarySubmitPatch({ ...this.data, ...patch }));
    this.setData(patch);
  },
  onRepairTempChange(e) { this.applyRepairTemp(e.detail.value); },
  pickRepairTempPreset(e) { vibrateLight(); this.applyRepairTemp(e && e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.value); },
  toggleRepairGrounding() {
    if (this.data.repairGroundingRunning) { this.stopActiveCountdown(); return; }
    this.startManagedCountdown("repair_grounding", () => {
      const next = this.data.repairGroundingLeft - 1;
      if (next <= 0) {
        this.stopActiveCountdown();
        this.setData({ repairGroundingLeft: 0 });
        toastNone("着陆 1 分钟已完成，重新感受此刻温度再决定");
        return;
      }
      this.setData({ repairGroundingLeft: next });
    }, { repairGroundingRunning: true, repairGroundingLeft: this.data.repairGroundingLeft <= 0 ? 60 : this.data.repairGroundingLeft });
  },
  updateRepairSteps(patch = {}) {
    const next = {
      step1Ack: patch.repairStep1Ack !== undefined ? patch.repairStep1Ack : this.data.repairStep1Ack,
      step2Separate: patch.repairStep2Separate !== undefined ? patch.repairStep2Separate : this.data.repairStep2Separate,
      step3Next: patch.repairStep3Next !== undefined ? patch.repairStep3Next : this.data.repairStep3Next,
    };
    this.setData({ ...patch, userEditedRepairSteps: true, repairFullPhrase: ext.buildRepairThreeStepPhrase(next) });
  },
  onRepairStep1Input(e) { this.updateRepairSteps({ repairStep1Ack: e.detail.value }); },
  onRepairStep2Input(e) { this.updateRepairSteps({ repairStep2Separate: e.detail.value }); },
  onRepairStep3Input(e) { this.updateRepairSteps({ repairStep3Next: e.detail.value }); },
  applyStageRepairTemplate() {
    const tpl = ext.getRepairTemplateForStage(this.data.activeChildStage);
    this.setData({
      repairStep1Ack: tpl.step1Ack,
      repairStep2Separate: tpl.step2Separate,
      repairStep3Next: tpl.step3Next,
      userEditedRepairSteps: false,
      repairFullPhrase: ext.buildRepairThreeStepPhrase(tpl),
    });
    toastNone("已套用当前学段 3 步话术");
  },
  saveRepairPhraseTonight(e) {
    const raw = (e && e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.text) || this.data.repairLatestSavedPhrase || this.data.repairFullPhrase;
    const text = String(raw || "").trim();
    if (!text) { toastNone("请先在「入门」生成或保存一句修复话术"); return; }
    vibrateLight();
    pf.saveTonightPhrase(text);
    this.recordMastery("repair", "l2");
    this.refreshAllDerivedCollections();
    this.scheduleCloudSync();
    toastNone("已存入「今晚试一句」");
  },
  openSixStepDiary() {
    this.recordMastery("repair", "l2");
    this.scheduleCloudSync();
    navigateSafe("/pages/diary-form/index?mode=six_step");
  },
  toggleRepairWarmthTag(e) {
    const ds = (e && e.currentTarget && e.currentTarget.dataset) || {};
    const id = String(ds.id || "");
    const tag = String(ds.tag || "").trim();
    if (!id || !tag) return;
    const all = pf.loadRepairRecords();
    const target = all.find((item) => item && item.id === id);
    if (!target) return;
    vibrateLight();
    const cur = Array.isArray(target.warmth_tags) ? target.warmth_tags.slice() : [];
    const nextTags = cur.includes(tag) ? cur.filter((t) => t !== tag) : cur.concat(tag);
    pf.saveRepairRecord({ ...target, warmth_tags: nextTags });
    this.recordMastery("repair", "l3");
    this.refreshAllDerivedCollections();
    this.scheduleCloudSync();
    toastNone("已更新亲子回暖轻标记");
  },
};

module.exports = {
  createExtensionInitialData,
  buildExtensionDerivedPatch,
  buildExtensionStagePatch,
  computeExtensionPrimarySubmitState,
  buildExtensionSubmissionSpec,
  EXTENSION_PAGE_METHODS,
};
