// Author: Antigravity | Date: 2026-12-07 | Tool created by Antigravity
const { createStaffApi } = require("../../services/staffApi");

const api = createStaffApi({ defaultHeaders: { "X-SafeHome-Researcher-Workspace": "1" } });

const STATUS_LABELS = {
  draft_before_freeze: "草案待签字",
  pending_human_review: "待人工核对",
  machine_structure_complete_human_freeze_pending: "结构检查已通过，待人工签字冻结",
  frozen: "已签字冻结",
  blocked: "待补齐材料",
};

// 与 Web 端 Admin-20（ResearchMethodologyWorkbench.tsx）保持 100% 同步的中文映射
const HARD_CHECK_LABELS = {
  all_worksheets_registered: "全部 33 份量表均已在方法注册表登记",
  nine_point_raw_range_is_1_to_9: "九点原始量尺保持 1 至 9 分独立存储",
  five_point_model_input_separate: "五点模型换算分列独立保存",
  nine_point_raw_values_preserved: "九点原始作答完整留存不覆盖",
  product_lines_have_prohibited_interpretation: "核心研究主线均明确解读禁区",
  metrics_have_denominator_and_dedup: "全部过程与安全指标均定义分母与去重口径",
  between_within_separated: "纵向计划已区分个体间与个体内变动",
  real_outcomes_not_accessed: "冻结前未读取任何真实结局数据",
  formal_freeze_not_auto_granted: "系统禁止自动授予正式签字冻结",
  confirmatory_analysis_blocked: "冻结前确认性主分析已安全锁定",
};

const BLOCKER_META = {
  unique_primary_outcome: {
    title: "唯一主要结局指标",
    owner: "研究负责人",
    guidance: "在签字前锁定唯一主要结局指标及对应量表计分口径，避免多重检验与事后挑选。",
  },
  primary_timepoint: {
    title: "主要评估时间点",
    owner: "研究负责人",
    guidance: "明确基线、干预期与主要随访时间窗口（含允许偏差天数），写入冻结版方案。",
  },
  sample_size_basis: {
    title: "样本量计算依据",
    owner: "研究 / 统计负责人",
    guidance: "补齐目标精度或最小效应量假设、预期脱落率及最低有效样本量依据。",
  },
  minimum_interpretable_change: {
    title: "最小可解释变化阈值",
    owner: "研究负责人",
    guidance: "预先界定具有实践与方法学意义的最小分数变化幅度，不以单纯显著性替代实质意义。",
  },
  final_inclusion_exclusion: {
    title: "最终纳入与排除标准",
    owner: "研究 / 伦理负责人",
    guidance: "冻结参与者年龄段、知情同意要求、高风险分流边界与排除条件。",
  },
  missing_data_primary_method: {
    title: "缺失值主要处理策略",
    owner: "数据负责人",
    guidance: "从完整病例分析、全信息极大似然（FIML）或多重插补中锁定主策略并列明敏感性检验。",
  },
  stopping_decision_owner: {
    title: "中止与安全停机决策人",
    owner: "伦理 / 治理负责人",
    guidance: "具名指定可触发研究暂停或安全停机的责任人、应急联系人及明确触发条件。",
  },
  ethics_and_data_governance_evidence: {
    title: "伦理审查与数据治理证据",
    owner: "伦理 / 治理负责人",
    guidance: "归档伦理批件编号、知情同意文本版本、权限矩阵与脱敏导出治理记录。",
  },
  target_journal_if_any: {
    title: "拟投稿期刊与报告规范（如有）",
    owner: "研究负责人",
    guidance: "如有发表计划，提前确认拟投期刊要求及适用的 APA JARS-Quant / STROBE 核对清单。",
  },
};

Component({
  options: { styleIsolation: "apply-shared" },

  properties: {
    owner: { type: Boolean, value: false },
  },

  data: {
    config: null,
    versionId: "",
    result: null,
    busy: "",
    error: "",
  },

  lifetimes: {
    attached() {
      this.load();
    },
  },

  methods: {
    async load() {
      this.setData({ error: "" });
      try {
        const [config, versions] = await Promise.all([
          api.getResearchMethodologyConfig(),
          api.listResearchMethodologyVersions(),
        ]);
        const latest = (versions.items || [])[0];
        this.setData({
          config: {
            ...config,
            statusText: STATUS_LABELS[config.status] || "核对中",
          },
          versionId: latest ? latest.id : "",
        });
      } catch (error) {
        this.setData({ error: error.message || "研究方法状态暂时未能读取，请确认服务端开关与账号权限。" });
      }
    },

    async sync() {
      if (this.data.busy) return;
      this.setData({ busy: "sync" });
      try {
        const version = await api.syncResearchMethodologyVersion();
        this.setData({ versionId: version.id });
        wx.showToast({ title: "登记版本已同步", icon: "success" });
        await this.load();
      } catch (error) {
        wx.showToast({ title: error.message || "同步未完成，请稍后重试", icon: "none" });
      } finally {
        this.setData({ busy: "" });
      }
    },

    async runChecks() {
      if (this.data.busy || !this.data.versionId) return;
      this.setData({ busy: "checks" });
      try {
        const result = await api.runResearchMethodologyChecks(this.data.versionId);
        const checks = Object.entries(result.hard_checks || {});
        const passedCount = checks.filter(([, passed]) => passed).length;
        this.setData({
          result: {
            statusText: STATUS_LABELS[result.status] || "待人工核对",
            passedText: `结构校验 ${passedCount} / ${checks.length} 项通过`,
            failed: checks
              .filter(([, passed]) => !passed)
              .map(([code]) => ({ code, label: HARD_CHECK_LABELS[code] || "未命名结构校验项" })),
            blockers: (result.unresolved_blockers || []).map((code) => {
              const meta = BLOCKER_META[code];
              return {
                code,
                title: meta ? meta.title : "待确认方法学条目",
                owner: meta ? meta.owner : "研究负责人",
                guidance: meta ? meta.guidance : "请由研究负责人完成线下核对并留存签字记录。",
              };
            }),
          },
        });
      } catch (error) {
        wx.showToast({ title: error.message || "结构自检未完成", icon: "none" });
      } finally {
        this.setData({ busy: "" });
      }
    },
  },
});
