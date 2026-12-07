// Author: Antigravity | Date: 2026-12-07 | Tool created by Antigravity
import { useCallback, useEffect, useMemo, useState } from "react";

import type {
  ResearchMethodologyCheck,
  ResearchMethodologyConfig,
  ResearchMethodologyEvidence,
  ResearchMethodologyRegistry,
  ResearchMethodologySimulation,
  ResearchMethodologyVersion,
} from "../../../../shared/types/api";
import { copyToClipboard, downloadTextFile } from "../components/admin/benchmarkLabels";
import { PageHeader } from "../components/WebUi";
import { getStoredAuthUser } from "../services/authState";
import { formatSafeHomeError, safeHomeApi } from "../services/safehomeApi";

type MethodologyTabKey = "overview" | "measures" | "blockers";

interface ToastMessage {
  text: string;
  tone: "success" | "info" | "error";
}

const FREEZE_STATUS_LABELS: Record<string, string> = {
  draft_before_freeze: "草案待签字",
  pending_human_review: "待人工核对",
  frozen: "已签字冻结",
  blocked: "待补齐材料",
};

const REVIEW_STATUS_META: Record<string, { label: string; tone: "teal" | "warn" | "neutral" }> = {
  production_approved: { label: "已核准上线", tone: "teal" },
  approved: { label: "已核准", tone: "teal" },
  pending_clinical_review: { label: "待临床复核", tone: "warn" },
  pending_review: { label: "待复核", tone: "warn" },
  draft: { label: "草案核对中", tone: "neutral" },
};

const POPULATION_LABELS: Record<string, string> = {
  student: "学生",
  adult: "成人",
  parent: "家长",
};

const REPORTING_STANDARD_TITLES: Record<string, string> = {
  APA_JARS_QUANT: "APA JARS-Quant",
  STROBE: "STROBE",
  SPIRIT_2025: "SPIRIT 2025",
  CONSORT_2025: "CONSORT 2025",
  SPIRIT_AI_CONSORT_AI: "SPIRIT-AI / CONSORT-AI",
  DECIDE_AI: "DECIDE-AI",
  PRISMA: "PRISMA",
};

const REPORTING_STATUS_META: Record<
  string,
  { label: string; tone: "teal" | "warn" | "neutral"; detail: string }
> = {
  applicable: {
    label: "当前适用",
    tone: "teal",
    detail: "适用于定量心理学研究方案与结果报告。",
  },
  conditional: {
    label: "条件适用",
    tone: "warn",
    detail: "若正式选定观察性或纵向队列设计时按该清单核对。",
  },
  not_currently_applicable: {
    label: "暂不适用",
    tone: "neutral",
    detail: "仅当正式采用随机对照试验设计时启用。",
  },
  not_currently_applicable_legacy_extension_to_reconcile_with_2025_core: {
    label: "暂不适用（待衔接 2025 核心版）",
    tone: "neutral",
    detail: "仅在获批开展真实 AI 随机对照试验后适用，并需与 2025 核心规范对齐。",
  },
  future_conditional_not_for_current_synthetic_sandbox: {
    label: "未来条件适用",
    tone: "neutral",
    detail: "仅面向早期真实临床 AI 现场评估，当前合成沙盒阶段不适用。",
  },
  excluded_not_a_systematic_review: {
    label: "已排除（非系统综述）",
    tone: "neutral",
    detail: "本项目非系统综述或 Meta 分析，不适用该规范。",
  },
};

const REPORTING_APPLIES_ZH: Record<string, string> = {
  quantitative_psychology_reports: "定量心理学研究报告",
  observational_or_longitudinal_reporting_if_selected: "观察性或纵向研究报告",
  randomized_trial_protocol_only_if_design_selected: "随机对照试验方案（如选定）",
  randomized_trial_results_only_if_design_selected: "随机对照试验结果（如选定）",
  AI_randomized_trial_only_after_live_trial_approval: "获批后的真实 AI 随机试验",
  early_live_clinical_AI_evaluation_only: "早期真实临床 AI 评估",
  systematic_review_only: "系统综述与 Meta 分析",
};

const HARD_CHECK_LABELS: Record<string, string> = {
  all_worksheets_registered: "全部 33 份量表均已在方法注册表登记",
  nine_point_raw_range_is_1_to_9: "九点原始量尺保持 1 至 9 分独立存储",
  five_point_model_input_separate: "五点模型换算分列独立保存",
  nine_point_raw_values_preserved: "九点原始作答完整留存不覆盖",
  product_lines_have_prohibited_interpretation: "五条核心研究主线均明确解读禁区",
  metrics_have_denominator_and_dedup: "全部过程与安全指标均定义分母与去重口径",
  between_within_separated: "纵向计划已区分个体间与个体内变动",
  real_outcomes_not_accessed: "冻结前未读取任何真实结局数据",
  formal_freeze_not_auto_granted: "系统禁止自动授予正式签字冻结",
  confirmatory_analysis_blocked: "冻结前确认性主分析已安全锁定",
};

interface BlockerMeta {
  title: string;
  owner: string;
  guidance: string;
}

const BLOCKER_META: Record<string, BlockerMeta> = {
  unique_primary_outcome: {
    title: "唯一主要结局指标",
    owner: "研究负责人",
    guidance: "在签字前锁定唯一主要结局指标及其对应量表与计分口径，避免多重检验与事后挑选。",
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

const MISSING_STATE_ZH: Record<string, string> = {
  not_exposed: "未暴露入口",
  not_started: "未开始作答",
  started_not_completed: "已开始未完成",
  submission_failed: "提交技术失败",
  active_withdrawal: "参与者主动退出",
  research_withdrawal: "撤回研究授权",
  technical_failure: "系统或网络异常",
  lost_to_followup: "随访失联",
};

const FORBIDDEN_DEFAULT_ZH: Record<string, string> = {
  mean_imputation_without_plan: "禁止无预先方案的简单均值插补",
  zero_imputation: "禁止默认填零替代缺失作答",
  last_observation_carried_forward_as_default: "禁止默认沿用末次观测值（LOCF）",
};

const CANDIDATE_METHOD_ZH: Record<string, string> = {
  complete_case_with_bias_limits: "完整病例分析（同步报告偏倚边界）",
  fiml_when_model_and_assumptions_support: "全信息极大似然估计（FIML，模型假设满足时）",
  multiple_imputation_with_predefined_predictors: "基于预定义预测变量的多重插补",
};

const SENSITIVITY_ZH: Record<string, string> = {
  best_worst_bounds: "最佳与最差情境边界检验",
  pattern_mixture_or_delta_shift_when_feasible: "模式混合或偏移敏感性检验（可行时）",
  completion_vs_noncompletion_baseline_comparison: "完成者与未完成者基线特征对比",
};

const SIGNATURE_ROLE_ZH: Record<string, string> = {
  research_lead: "研究负责人",
  ethics_or_governance_lead: "伦理与治理负责人",
  data_lead: "数据与测量负责人",
  engineering_lead: "工程与复现负责人",
};

const SIGNATURE_EVIDENCE_ZH: Record<string, string> = {
  primary_question_estimand_timepoint_sample_basis: "研究主线、主估计量、主时间点与样本量依据",
  ethics_consent_safety_data_use: "伦理审批、知情同意、安全边界与数据用途",
  measure_scoring_missingness_access_freeze: "量表计分、缺失值方案与数据访问冻结",
  version_hash_code_environment_recovery: "版本哈希、代码提交、运行环境与恢复预案",
};

function freezeLabel(value?: string) {
  return FREEZE_STATUS_LABELS[value || ""] || "待核对";
}

function reviewStatusMeta(value?: unknown) {
  const key = String(value || "");
  return REVIEW_STATUS_META[key] || { label: "待核对", tone: "neutral" as const };
}

function formatResponseScale(item: Record<string, unknown>): { rangeText: string; reverseNote: string } {
  const scales = Array.isArray(item.response_scales)
    ? (item.response_scales as Array<{ min?: number; max?: number; option_count?: number }>)
    : [];
  const reverse = Array.isArray(item.reverse_items) ? item.reverse_items : [];
  if (!scales.length) {
    return { rangeText: "按题本计分", reverseNote: reverse.length ? `含 ${reverse.length} 反向题` : "" };
  }
  const primary = scales[0];
  const minVal = typeof primary.min === "number" ? primary.min : 1;
  const maxVal = typeof primary.max === "number" ? primary.max : 5;
  const optCount = typeof primary.option_count === "number" ? primary.option_count : Math.round(maxVal - minVal + 1);
  const label = optCount === 2 ? `${minVal} 至 ${maxVal} 分（是非）` : `${minVal} 至 ${maxVal} 分（${optCount} 级）`;
  return {
    rangeText: label,
    reverseNote: reverse.length ? `含 ${reverse.length} 反向题` : "全正向计分",
  };
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

export function ResearchMethodologyWorkbench() {
  const actor = getStoredAuthUser();
  const isAdmin = actor?.role === "admin";
  const canPackage = ["supervisor", "admin"].includes(actor?.role || "");

  const [activeTab, setActiveTab] = useState<MethodologyTabKey>("overview");
  const [config, setConfig] = useState<ResearchMethodologyConfig | null>(null);
  const [registry, setRegistry] = useState<ResearchMethodologyRegistry | null>(null);
  const [versions, setVersions] = useState<ResearchMethodologyVersion[]>([]);
  const [evidence, setEvidence] = useState<ResearchMethodologyEvidence>({
    checks: [],
    simulations: [],
    packages: [],
  });
  const [latestCheck, setLatestCheck] = useState<ResearchMethodologyCheck | null>(null);
  const [latestSimulation, setLatestSimulation] = useState<ResearchMethodologySimulation | null>(
    null,
  );
  const [query, setQuery] = useState("");
  const [populationFilter, setPopulationFilter] = useState("all");
  const [freezeFilter, setFreezeFilter] = useState("all");
  const [toast, setToast] = useState<ToastMessage | null>(null);
  const [partialError, setPartialError] = useState("");
  const [busy, setBusy] = useState(false);

  const notify = useCallback((text: string, tone: ToastMessage["tone"] = "success") => {
    setToast({ text, tone });
  }, []);

  useEffect(() => {
    if (!toast || toast.tone === "error") return;
    const timer = window.setTimeout(() => setToast(null), 4200);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const load = useCallback(async (showToast = false) => {
    const results = await Promise.allSettled([
      safeHomeApi.getResearchMethodologyConfig(),
      safeHomeApi.getResearchMethodologyRegistry(),
      safeHomeApi.listResearchMethodologyVersions(),
      safeHomeApi.getResearchMethodologyEvidence(),
    ]);
    const failures: string[] = [];
    if (results[0].status === "fulfilled") setConfig(results[0].value);
    else failures.push("配置状态");
    if (results[1].status === "fulfilled") setRegistry(results[1].value);
    else failures.push("方法注册表");
    if (results[2].status === "fulfilled") setVersions(results[2].value.items);
    else failures.push("历史版本");
    if (results[3].status === "fulfilled") setEvidence(results[3].value);
    else failures.push("检查证据");

    if (failures.length) {
      setPartialError(`部分研究方法数据暂未加载（${failures.join(" / ")}），请稍后刷新重试。`);
    } else {
      setPartialError("");
      if (showToast) notify("研究方法与测量登记已刷新。", "success");
    }
  }, [notify]);

  useEffect(() => {
    void load(false);
  }, [load]);

  async function runAction(label: string, action: () => Promise<void>) {
    setBusy(true);
    notify(`正在执行：${label}...`, "info");
    try {
      await action();
      notify(`${label}已完成并已留存审计记录。`, "success");
    } catch (error) {
      notify(formatSafeHomeError(error, `${label}失败，请核对账号权限。`), "error");
    } finally {
      setBusy(false);
    }
  }

  async function handleCopyText(value: string, label: string) {
    const ok = await copyToClipboard(value);
    notify(ok ? `已复制${label}。` : "复制失败，请手动选中复制。", ok ? "success" : "error");
  }

  const latestVersion = versions[0] || null;
  const blockers = registry?.unresolved_blockers || [];
  const totalMeasures = registry?.measures.length || 0;

  const measures = useMemo(() => {
    const normalized = query.trim().toLowerCase();
    return (registry?.measures || []).filter((item) => {
      const pop = String(item.target_population || "");
      if (populationFilter !== "all" && pop !== populationFilter) return false;
      if (freezeFilter !== "all" && item.freeze_status !== freezeFilter) return false;
      if (!normalized) return true;
      const hay = `${item.display_name} ${item.measure_id} ${String(item.construct || "")}`.toLowerCase();
      return hay.includes(normalized);
    });
  }, [freezeFilter, populationFilter, query, registry]);

  const ninePoint = registry?.measures.find(
    (item) => item.measure_id === "regulatory_focus_relationship_18",
  );

  // Resolve latest check details either from fresh run or saved evidence list.
  const activeCheckDetail = useMemo(() => {
    if (latestCheck) {
      return {
        id: latestCheck.id,
        passed: latestCheck.hard_check_passed,
        artifactHash: latestCheck.artifact_hash,
        hardChecks: latestCheck.hard_checks,
        createdAt: null as string | null,
      };
    }
    const saved = evidence.checks[0];
    if (!saved) return null;
    const results = asRecord(saved.results) || {};
    const hardChecks = asRecord(results.hard_checks) as Record<string, boolean> | null;
    return {
      id: String(saved.id || ""),
      passed: Boolean(results.hard_check_passed),
      artifactHash: String(saved.artifact_hash || ""),
      hardChecks: hardChecks || {},
      createdAt: saved.created_at ? String(saved.created_at) : null,
    };
  }, [evidence.checks, latestCheck]);

  // Resolve latest simulation details either from fresh run or saved evidence list.
  const activeSimDetail = useMemo(() => {
    const source = latestSimulation || evidence.simulations[0];
    if (!source) return null;
    const metrics = asRecord(source.metrics) || {};
    const params = asRecord(source.parameters) || {};
    return {
      id: String(source.id || ""),
      artifactHash: String(source.artifact_hash || ""),
      seed: params.seed,
      createdAt: "created_at" in source && source.created_at ? String(source.created_at) : null,
      completionPrecision: Array.isArray(metrics.completion_precision)
        ? (metrics.completion_precision as Array<{
            n: number;
            assumed_for_sensitivity_only: number;
            wilson_half_width: number;
          }>)
        : [],
      attritionSensitivity: Array.isArray(metrics.attrition_sensitivity)
        ? (metrics.attrition_sensitivity as Array<{
            attrition: number;
            starting_n: number;
            effective_n: number;
          }>)
        : [],
      longitudinal: asRecord(metrics.longitudinal_identifiability),
      cluster: asRecord(metrics.cluster_stability),
    };
  }, [evidence.simulations, latestSimulation]);

  const latestPackage = evidence.packages[0] || null;

  function buildFreezeChecklistMarkdown() {
    const versionText = latestVersion?.version || config?.registry_version || "尚未同步";
    const hashText = latestVersion?.registry_hash || "尚未生成";
    const lines: string[] = [
      "# 心安处研究方法冻结前待签字核对清单",
      "",
      `- 注册表版本：${versionText}`,
      `- 注册表哈希：${hashText}`,
      `- 登记测量工具：${totalMeasures} 项`,
      `- 结构检查留存：${evidence.checks.length} 次 | 合成仿真留存：${evidence.simulations.length} 次 | 证据包：${evidence.packages.length} 份`,
      `- 导出时间：${new Date().toLocaleString("zh-CN")}`,
      "",
      "> 边界声明：本清单仅供研究负责人、伦理治理、数据与工程责任人线下核对签字，系统不自动冻结，且冻结前不读取任何真实结局数据。",
      "",
      "## 一、冻结前待确认事项（9 项）",
      "",
    ];
    blockers.forEach((code, idx) => {
      const meta = BLOCKER_META[code];
      lines.push(
        `- [ ] ${idx + 1}. **${meta?.title || code}**（责任人：${meta?.owner || "研究负责人"}）`,
      );
      if (meta?.guidance) lines.push(`  - 补齐指引：${meta.guidance}`);
      lines.push(`  - 规范项代码：\`${code}\``);
    });
    lines.push("", "## 二、签字留痕栏", "");
    (registry?.signature_requirements || []).forEach((sig) => {
      lines.push(
        `- [ ] ${SIGNATURE_ROLE_ZH[sig.role] || sig.role}：__________________（核对内容：${
          SIGNATURE_EVIDENCE_ZH[sig.evidence_required] || sig.evidence_required
        }）  日期：____-__-__`,
      );
    });
    return lines.join("\n");
  }

  function handleExportChecklistMd() {
    downloadTextFile(
      buildFreezeChecklistMarkdown(),
      "safehome_methodology_freeze_checklist.md",
      "text/markdown; charset=utf-8",
    );
    notify("已导出待签字方法学核对清单（Markdown）。", "success");
  }

  function handleExportChecklistCsv() {
    const rows: string[][] = [
      ["序号", "中文方法学条目", "责任人", "补齐指引", "规范项代码", "核对状态"],
    ];
    blockers.forEach((code, idx) => {
      const meta = BLOCKER_META[code];
      rows.push([
        String(idx + 1),
        meta?.title || code,
        meta?.owner || "研究负责人",
        meta?.guidance || "请由研究负责人确认并留存签字记录。",
        code,
        "待人工签字确认",
      ]);
    });
    const escape = (cell: string) =>
      /[",\r\n]/.test(cell) ? `"${cell.replace(/"/g, '""')}"` : cell;
    const csv = `\uFEFF${rows.map((line) => line.map(escape).join(",")).join("\n")}`;
    downloadTextFile(csv, "safehome_methodology_freeze_checklist.csv", "text/csv; charset=utf-8");
    notify("已导出待签字方法学核对清单（CSV）。", "success");
  }

  function handleDownloadEvidencePackageJson(pkgRecord?: Record<string, unknown> | null) {
    const target = pkgRecord || latestPackage;
    const payload = target
      ? target
      : {
          status: "draft_snapshot_before_package",
          registry_version: latestVersion?.version || config?.registry_version,
          registry_hash: latestVersion?.registry_hash || null,
          latest_check: activeCheckDetail,
          latest_simulation: activeSimDetail,
          unresolved_blockers: blockers,
          exported_at: new Date().toISOString(),
        };
    downloadTextFile(
      JSON.stringify(payload, null, 2),
      `safehome_methodology_evidence_${latestVersion?.version || "draft"}.json`,
      "application/json; charset=utf-8",
    );
    notify("已下载待签字研究方法证据包 JSON。", "success");
  }

  const missingnessPlan = asRecord(registry?.missingness_plan) || {};
  const distinctStates = Array.isArray(missingnessPlan.distinct_states)
    ? (missingnessPlan.distinct_states as string[])
    : [];
  const forbiddenDefaults = Array.isArray(missingnessPlan.forbidden_defaults)
    ? (missingnessPlan.forbidden_defaults as string[])
    : [];
  const candidateMethods = Array.isArray(missingnessPlan.candidate_methods)
    ? (missingnessPlan.candidate_methods as string[])
    : [];
  const requiredSensitivity = Array.isArray(missingnessPlan.required_sensitivity)
    ? (missingnessPlan.required_sensitivity as string[])
    : [];

  return (
    <section
      className="dashboardShell methodologyWorkbench researchNotebook"
      aria-label="研究方法与测量登记"
    >
      <PageHeader className="dashboardHeader">
        <div>
          <h1>研究方法与测量登记</h1>
          <p className="summary">
            统一管理研究问题定义、量表量尺口径、缺失值处理规范与分析前可行性仿真，为正式研究方案签字冻结准备完整证据包。
          </p>
        </div>
        <div className="dashboardActions">
          <a className="secondaryButton" href="/dashboard">
            返回总览
          </a>
          <button
            type="button"
            className="secondaryButton"
            disabled={busy}
            onClick={() => void load(true)}
          >
            刷新
          </button>
          <span className="wbPill wbPill--warn">
            {config?.status === "draft_before_freeze" ? "待人工签字冻结" : "核对中"}
          </span>
        </div>
      </PageHeader>

      {toast ? (
        <div
          className={`wbToast wbToast--${toast.tone} wbFloatingToast`}
          role={toast.tone === "error" ? "alert" : "status"}
          aria-live="polite"
        >
          <span>{toast.text}</span>
          <button
            type="button"
            className="wbToastDismiss"
            aria-label="关闭提示"
            onClick={() => setToast(null)}
          >
            ×
          </button>
        </div>
      ) : null}

      {partialError ? (
        <div className="wbInlineConfirm" role="status">
          <span>{partialError}</span>
          <button
            type="button"
            className="wbGhostBtn wbCompactBtn"
            onClick={() => setPartialError("")}
          >
            知道了
          </button>
        </div>
      ) : null}

      <div className="metricGrid wbBenchMetrics" aria-label="方法准备概况">
        <button
          type="button"
          className="metricCard wbKpiClickable"
          onClick={() => setActiveTab("measures")}
        >
          <span>登记测量工具</span>
          <strong className="wbTabular">{totalMeasures}</strong>
          <small className="wbMetricSub">点击查看量尺口径表</small>
        </button>
        <button
          type="button"
          className="metricCard wbKpiClickable"
          onClick={() => setActiveTab("overview")}
        >
          <span>结构检查记录</span>
          <strong className="wbTabular">{evidence.checks.length}</strong>
          <small className="wbMetricSub">不读取真实结局数据</small>
        </button>
        <button
          type="button"
          className="metricCard wbKpiClickable"
          onClick={() => setActiveTab("overview")}
        >
          <span>合成仿真记录</span>
          <strong className="wbTabular">{evidence.simulations.length}</strong>
          <small className="wbMetricSub">可行性与可识别性核验</small>
        </button>
        <button
          type="button"
          className="metricCard wbKpiClickable"
          onClick={() => setActiveTab("blockers")}
        >
          <span>待签字阻断项</span>
          <strong className="wbTabular">{config?.unresolved_blocker_count ?? blockers.length}</strong>
          <small className="wbMetricSub">点击查看 9 项补齐指引</small>
        </button>
      </div>

      <div className="wbToolbar wbToolbar--split">
        <div className="wbSegmented" role="tablist" aria-label="研究方法工作区页签">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "overview"}
            className="wbSegmentedBtn"
            onClick={() => setActiveTab("overview")}
          >
            版本与仿真检查
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "measures"}
            className="wbSegmentedBtn"
            onClick={() => setActiveTab("measures")}
          >
            测量与量尺登记
            <span className="wbSegmentedCount wbTabular">{totalMeasures}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "blockers"}
            className="wbSegmentedBtn"
            onClick={() => setActiveTab("blockers")}
          >
            缺失值与待决项
            <span className="wbSegmentedCount wbTabular">{blockers.length}</span>
          </button>
        </div>
        {latestVersion ? (
          <span className="wbMuted wbMono">当前版本：{latestVersion.version}</span>
        ) : null}
      </div>

      {activeTab === "overview" ? (
        <div className="wbMethodSplit">
          <section className="wbPane wbBenchPane" aria-label="版本与结构检查">
            <div className="wbPaneHeader">
              <div>
                <h2>版本同步与可行性检查</h2>
                <p className="rdScopeFootnote">
                  依次完成版本同步、结构完整性检查、合成数据仿真，并打包下载待签字证据材料。
                </p>
              </div>
              {isAdmin ? (
                <button
                  className="secondaryButton wbAutoBtn"
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    void runAction("同步研究方法版本", async () => {
                      await safeHomeApi.syncResearchMethodologyRegistry();
                      await load(false);
                    })
                  }
                >
                  同步版本
                </button>
              ) : null}
            </div>

            {latestVersion ? (
              <div className="wbCodeCopyRow">
                <div>
                  <strong>当前版本：{latestVersion.version}</strong>
                  <div className="wbMuted wbMono">
                    注册表哈希：{latestVersion.registry_hash.slice(0, 18)}...
                  </div>
                </div>
                <div className="wbActionRow">
                  <span className="wbPill wbPill--warn">{freezeLabel(latestVersion.status)}</span>
                  <button
                    type="button"
                    className="wbGhostBtn wbCompactBtn"
                    onClick={() =>
                      void handleCopyText(latestVersion.registry_hash, "研究方法注册表哈希")
                    }
                  >
                    复制哈希
                  </button>
                </div>
              </div>
            ) : (
              <div className="wbEmptyPane wbEmptyPane--compact">
                <p>请先由管理员点击右上角「同步版本」，再运行结构检查与合成仿真。</p>
              </div>
            )}

            <div className="wbActionRow">
              <button
                className="primaryButton wbAutoBtn"
                type="button"
                disabled={busy || !latestVersion || !config?.workbench_enabled}
                onClick={() =>
                  void runAction("结构完整性检查", async () => {
                    const result = await safeHomeApi.runResearchMethodologyChecks(latestVersion?.id);
                    setLatestCheck(result);
                    await load(false);
                  })
                }
              >
                运行结构检查
              </button>
              <button
                className="secondaryButton wbAutoBtn"
                type="button"
                disabled={busy || !latestVersion || !config?.workbench_enabled}
                onClick={() =>
                  void runAction("合成可行性仿真", async () => {
                    const result = await safeHomeApi.runResearchMethodologySimulation(
                      latestVersion?.id,
                    );
                    setLatestSimulation(result);
                    await load(false);
                  })
                }
              >
                运行合成仿真
              </button>
              {canPackage ? (
                <button
                  className="secondaryButton wbAutoBtn"
                  type="button"
                  disabled={busy || evidence.checks.length === 0 || evidence.simulations.length === 0}
                  onClick={() =>
                    void runAction("生成待签字证据包", async () => {
                      await safeHomeApi.createResearchMethodologyEvidencePackage(latestVersion?.id);
                      await load(false);
                    })
                  }
                >
                  打包待签字材料
                </button>
              ) : null}
            </div>

            <div className="wbMethodEvidenceRow">
              <div className="wbBenchKpiCell">
                <span>结构检查</span>
                <strong>
                  {activeCheckDetail
                    ? activeCheckDetail.passed
                      ? "10 / 10 项通过"
                      : "存在待修项"
                    : "待运行"}
                </strong>
              </div>
              <div className="wbBenchKpiCell">
                <span>仿真口径</span>
                <strong>{activeSimDetail ? "纯合成样本" : "待运行"}</strong>
              </div>
              <div className="wbBenchKpiCell">
                <span>待签字材料包</span>
                <strong className="wbTabular">{evidence.packages.length} 份</strong>
              </div>
            </div>

            <div className="wbActionRow">
              <button
                type="button"
                className="wbTonalBtn wbAutoBtn"
                onClick={() => handleDownloadEvidencePackageJson(latestPackage)}
              >
                {latestPackage ? "下载待签字证据包 JSON" : "下载当前草案快照 JSON"}
              </button>
              <button
                type="button"
                className="secondaryButton wbAutoBtn"
                onClick={handleExportChecklistMd}
              >
                下载待签字摘要 (MD)
              </button>
            </div>

            <details className="wbSourceDetails" open={Boolean(activeCheckDetail)}>
              <summary>
                结构检查明细（
                {activeCheckDetail
                  ? `${Object.values(activeCheckDetail.hardChecks).filter(Boolean).length} / ${
                      Object.keys(activeCheckDetail.hardChecks).length
                    } 项通过`
                  : "尚未运行"}
                ）
              </summary>
              {activeCheckDetail ? (
                <div className="wbDetailStack">
                  <div className="wbCodeCopyRow">
                    <span className="wbMono">
                      检查校验码：{activeCheckDetail.artifactHash.slice(0, 18)}...
                    </span>
                    <button
                      type="button"
                      className="wbGhostBtn wbCompactBtn"
                      onClick={() =>
                        void handleCopyText(activeCheckDetail.artifactHash, "结构检查校验码")
                      }
                    >
                      复制校验码
                    </button>
                  </div>
                  <ul className="wbCheckList">
                    {Object.entries(activeCheckDetail.hardChecks).map(([key, passed]) => (
                      <li key={key} className="wbCheckListRow">
                        <span>{HARD_CHECK_LABELS[key] || key}</span>
                        <span className={`wbPill ${passed ? "wbPill--teal" : "wbPill--danger"}`}>
                          {passed ? "通过" : "未通过"}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : (
                <p className="wbMuted" style={{ marginTop: "8px" }}>
                  点击上方「运行结构检查」后，可在此逐项查看 10 条结构与安全边界核验结果。
                </p>
              )}
            </details>

            <details className="wbSourceDetails" open={Boolean(activeSimDetail)}>
              <summary>
                合成可行性仿真明细（{activeSimDetail ? "纯合成样本，不构成功效依据" : "尚未运行"}）
              </summary>
              {activeSimDetail ? (
                <div className="wbDetailStack">
                  <div className="wbCodeCopyRow">
                    <span className="wbMono">
                      仿真校验码：{activeSimDetail.artifactHash.slice(0, 18)}...
                    </span>
                    <button
                      type="button"
                      className="wbGhostBtn wbCompactBtn"
                      onClick={() =>
                        void handleCopyText(activeSimDetail.artifactHash, "仿真结果校验码")
                      }
                    >
                      复制校验码
                    </button>
                  </div>
                  {activeSimDetail.completionPrecision.length ? (
                    <table className="wbMiniTable">
                      <thead>
                        <tr>
                          <th>模拟样本量</th>
                          <th className="wbNumCol">假设完成率</th>
                          <th className="wbNumCol">Wilson 95% 半宽</th>
                        </tr>
                      </thead>
                      <tbody>
                        {activeSimDetail.completionPrecision.map((row) => (
                          <tr key={row.n}>
                            <td className="wbTabular">n = {row.n}</td>
                            <td className="wbNumCol wbTabular">
                              {Math.round(row.assumed_for_sensitivity_only * 100)}%
                            </td>
                            <td className="wbNumCol wbTabular">
                              ±{(row.wilson_half_width * 100).toFixed(2)}%
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  ) : null}
                  {activeSimDetail.attritionSensitivity.length ? (
                    <div className="wbPillGroup">
                      {activeSimDetail.attritionSensitivity.map((item) => (
                        <span key={item.attrition} className="wbPill wbPill--neutral wbTabular">
                          脱落 {Math.round(item.attrition * 100)}%：有效样本 {item.effective_n} /{" "}
                          {item.starting_n}
                        </span>
                      ))}
                    </div>
                  ) : null}
                  {activeSimDetail.longitudinal ? (
                    <p className="wbMuted wbTabular" style={{ margin: 0 }}>
                      三波个体内斜率恢复：真实值{" "}
                      {String(activeSimDetail.longitudinal.true_within_slope ?? "0.2")}，均值恢复{" "}
                      {String(activeSimDetail.longitudinal.mean_recovered_slope ?? "—")}，RMSE{" "}
                      {String(activeSimDetail.longitudinal.rmse ?? "—")}。
                    </p>
                  ) : null}
                  {activeSimDetail.cluster ? (
                    <p className="wbMuted wbTabular" style={{ margin: 0 }}>
                      扰动聚类稳定性：平均分配一致率{" "}
                      {String(activeSimDetail.cluster.mean_assignment_stability ?? "—")}，最小类占比{" "}
                      {String(activeSimDetail.cluster.minimum_cluster_ratio ?? "—")}。
                    </p>
                  ) : null}
                </div>
              ) : (
                <p className="wbMuted" style={{ marginTop: "8px" }}>
                  点击上方「运行合成仿真」后，可查看不同样本量精度、脱落率敏感性与三波斜率恢复指标。
                </p>
              )}
            </details>

            {evidence.packages.length ? (
              <details className="wbSourceDetails">
                <summary>已生成待签字证据包（{evidence.packages.length} 份）</summary>
                <div className="wbDetailStack">
                  {evidence.packages.slice(0, 5).map((pkg) => {
                    const pkgId = String(pkg.id || "");
                    const pkgHash = String(pkg.artifact_hash || "");
                    return (
                      <div key={pkgId} className="wbCodeCopyRow">
                        <div>
                          <strong className="wbMono">{pkgId}</strong>
                          <div className="wbMuted wbTabular">
                            {pkg.created_at
                              ? new Date(String(pkg.created_at)).toLocaleString("zh-CN")
                              : "已留存"}
                            {" | "}
                            <span className="wbMono">{pkgHash.slice(0, 12)}</span>
                          </div>
                        </div>
                        <div className="wbActionRow">
                          <button
                            type="button"
                            className="wbGhostBtn wbCompactBtn"
                            onClick={() => void handleCopyText(pkgHash, "证据包哈希")}
                          >
                            复制哈希
                          </button>
                          <button
                            type="button"
                            className="secondaryButton wbCompactBtn"
                            onClick={() => handleDownloadEvidencePackageJson(pkg)}
                          >
                            下载 JSON
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </details>
            ) : null}
          </section>

          <section className="wbPane wbBenchPane" aria-label="研究问题与报告规范">
            <div className="wbPaneHeader">
              <div>
                <h2>五条核心研究主线</h2>
                <p className="rdScopeFootnote">每条研究主线均锁定允许解释范围与禁止越界推断。</p>
              </div>
            </div>

            <ol className="wbQuestionListClean">
              {(registry?.product_lines || []).map((item, idx) => (
                <li key={item.id} className="wbQuestionItem">
                  <span className="wbStepIndex">{idx + 1}</span>
                  <div className="wbQuestionItemBody">
                    <strong>{item.primary_question}</strong>
                    <span className="wbMuted">解读约束：{item.prohibited_interpretation}</span>
                  </div>
                </li>
              ))}
            </ol>

            <div className="wbDetailBlock">
              <h3 className="wbDetailBlockTitle">参考报告规范</h3>
              <p className="wbMuted" style={{ margin: 0 }}>
                保留国际方法学规范简称，中文状态徽章标明本项目当前阶段适用性；悬停或展开可查看依据与原状态码。
              </p>
              <div className="wbStandardGrid">
                {(registry?.reporting_standards || []).map((item) => {
                  const statusInfo = REPORTING_STATUS_META[item.status] || {
                    label: "待核对适用性",
                    tone: "neutral" as const,
                    detail: "请结合最终研究设计人工核对。",
                  };
                  const appliesKey = String(item.applies_to || "");
                  return (
                    <article
                      key={item.id}
                      className="wbStandardCard"
                      title={`${statusInfo.detail}（原状态码：${item.status}）`}
                    >
                      <div className="wbBenchSubCardTop">
                        <strong>{REPORTING_STANDARD_TITLES[item.id] || item.id}</strong>
                        <span className={`wbPill wbPill--${statusInfo.tone}`}>
                          {statusInfo.label}
                        </span>
                      </div>
                      <p className="wbMuted" style={{ margin: 0, fontSize: "12.5px" }}>
                        {REPORTING_APPLIES_ZH[appliesKey] || statusInfo.detail}
                      </p>
                      <div className="wbStandardCardFoot">
                        <span className="wbMuted wbTabular">核验日期 {item.accessed_on}</span>
                        <a href={item.official_url} target="_blank" rel="noreferrer">
                          官方规范 ↗
                        </a>
                      </div>
                    </article>
                  );
                })}
              </div>
            </div>
          </section>
        </div>
      ) : null}

      {activeTab === "measures" ? (
        <section className="wbPane wbBenchPane" aria-label="测量工具与量尺口径登记">
          <div className="wbPaneHeader">
            <div>
              <h2>测量工具与量尺口径登记（{totalMeasures} 项）</h2>
              <p className="rdScopeFootnote">
                保留 AAQ-II、MAAS、RFQ-8、PBA、PRFQ、PHQ-9、GAD-7 等国际量表简称，统一登记原始量尺与适用对象。
              </p>
            </div>
            <span className="wbPill wbPill--neutral wbTabular">
              当前显示 {measures.length} / {totalMeasures} 项
            </span>
          </div>

          <div className="wbScaleNoticeBar">
            <div className="wbScalePillBlock">
              <strong>九点原始量尺</strong>
              <span className="wbTabular">1 至 9 分（原始作答独立留存）</span>
            </div>
            <span className="wbScaleArrow" aria-hidden="true">
              →
            </span>
            <div className="wbScalePillBlock">
              <strong>五点兼容换算</strong>
              <span className="wbTabular">1 至 5 分（模型输入分列保存）</span>
            </div>
            <p className="wbMuted" style={{ margin: 0 }}>
              {ninePoint
                ? "两种计分口径分字段独立存储，报告与数据导出均明确标注原始与换算量尺。"
                : "正在读取量尺映射说明。"}
            </p>
          </div>

          <div className="wbToolbar wbToolbar--split">
            <div className="wbToolbarGroup">
              <div className="wbSearchBox">
                <input
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder="检索量表名称、国际简称或构念..."
                  aria-label="检索测量工具"
                />
                {query ? (
                  <button
                    type="button"
                    className="wbSearchClear"
                    aria-label="清空检索"
                    onClick={() => setQuery("")}
                  >
                    ×
                  </button>
                ) : null}
              </div>

              <select
                className="wbSelect"
                aria-label="按适用对象筛选"
                value={populationFilter}
                onChange={(event) => setPopulationFilter(event.target.value)}
              >
                <option value="all">全部适用对象</option>
                <option value="student">学生</option>
                <option value="adult">成人</option>
                <option value="parent">家长</option>
              </select>

              <select
                className="wbSelect"
                aria-label="按冻结状态筛选"
                value={freezeFilter}
                onChange={(event) => setFreezeFilter(event.target.value)}
              >
                <option value="all">全部冻结状态</option>
                <option value="draft_before_freeze">草案待签字</option>
                <option value="frozen">已签字冻结</option>
              </select>
            </div>
            {(query || populationFilter !== "all" || freezeFilter !== "all") ? (
              <button
                type="button"
                className="wbGhostBtn wbCompactBtn"
                onClick={() => {
                  setQuery("");
                  setPopulationFilter("all");
                  setFreezeFilter("all");
                }}
              >
                重置筛选
              </button>
            ) : null}
          </div>

          <div className="wbMeasureTableScroll" role="region" aria-label="测量工具登记表" tabIndex={0}>
            <table className="wbMiniTable wbStickyTable">
              <thead>
                <tr>
                  <th>测量名称</th>
                  <th>适用对象</th>
                  <th>原始量尺口径</th>
                  <th className="wbNumCol">题目数</th>
                  <th>核对状态</th>
                  <th>冻结状态</th>
                </tr>
              </thead>
              <tbody>
                {measures.length ? (
                  measures.map((item) => {
                    const pop = String(item.target_population || "");
                    const scaleInfo = formatResponseScale(item);
                    const review = reviewStatusMeta(item.review_status);
                    return (
                      <tr key={item.measure_id}>
                        <td>
                          <strong>{item.display_name}</strong>
                          {item.construct ? (
                            <div className="wbMuted">{String(item.construct)}</div>
                          ) : null}
                        </td>
                        <td>
                          <span className="wbPill wbPill--neutral">
                            {POPULATION_LABELS[pop] || "通用"}
                          </span>
                        </td>
                        <td>
                          <span className="wbTabular">{scaleInfo.rangeText}</span>
                          <div className="wbMuted wbTabular">{scaleInfo.reverseNote}</div>
                        </td>
                        <td className="wbNumCol wbTabular">{item.item_count} 题</td>
                        <td>
                          <span className={`wbPill wbPill--${review.tone}`}>{review.label}</span>
                        </td>
                        <td>
                          <span
                            className={`wbPill ${
                              item.freeze_status === "draft_before_freeze"
                                ? "wbPill--warn"
                                : "wbPill--teal"
                            }`}
                          >
                            {freezeLabel(item.freeze_status)}
                          </span>
                        </td>
                      </tr>
                    );
                  })
                ) : (
                  <tr>
                    <td colSpan={6}>
                      <div className="wbEmptyPane wbEmptyPane--compact">
                        <p>未找到匹配的测量工具，可放宽关键词或筛选条件。</p>
                      </div>
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}

      {activeTab === "blockers" ? (
        <div className="wbBenchStack">
          <section className="wbPane wbBenchPane" aria-label="冻结前待确认事项">
            <div className="wbPaneHeader">
              <div>
                <h2>冻结前待确认事项（{blockers.length} 项）</h2>
                <p className="rdScopeFootnote">
                  以下 9 项方法学关键参数须由研究团队在线下逐项核定并签字留档，方可进入正式冻结与主分析。
                </p>
              </div>
              <div className="wbActionRow">
                <button
                  type="button"
                  className="primaryButton wbAutoBtn"
                  onClick={handleExportChecklistMd}
                >
                  导出核对清单 (Markdown)
                </button>
                <button
                  type="button"
                  className="secondaryButton wbAutoBtn"
                  onClick={handleExportChecklistCsv}
                >
                  导出清单 (CSV)
                </button>
              </div>
            </div>

            <div className="wbBlockerGrid">
              {blockers.map((code, idx) => {
                const meta = BLOCKER_META[code] || {
                  title: code,
                  owner: "研究负责人",
                  guidance: "请由研究负责人人工核定并留存签字证据。",
                };
                return (
                  <article key={code} className="wbBlockerCard">
                    <div className="wbBenchSubCardTop">
                      <span className="wbBlockerIndex wbTabular">{idx + 1}</span>
                      <strong>{meta.title}</strong>
                      <span className="wbPill wbPill--warn">{meta.owner}</span>
                    </div>
                    <p className="wbBlockerGuide">{meta.guidance}</p>
                    <small className="wbMuted wbMono">规范项代码：{code}</small>
                  </article>
                );
              })}
            </div>
          </section>

          <div className="wbBenchTwoCol">
            <section className="wbPane wbBenchPane" aria-label="缺失值与纵向分析规范">
              <div className="wbPaneHeader">
                <div>
                  <h2>缺失值与纵向分析规范</h2>
                  <p className="rdScopeFootnote">
                    严格区分 8 类缺失状态，禁止默认填零、均值插补或 LOCF。
                  </p>
                </div>
              </div>

              <div className="wbDetailBlock">
                <h3 className="wbDetailBlockTitle">区分登记的缺失状态</h3>
                <div className="wbPillGroup">
                  {distinctStates.map((stateCode) => (
                    <span key={stateCode} className="wbPill wbPill--neutral">
                      {MISSING_STATE_ZH[stateCode] || stateCode}
                    </span>
                  ))}
                </div>
              </div>

              <div className="wbDetailBlock">
                <h3 className="wbDetailBlockTitle">禁用默认插补</h3>
                <ul className="wbValidationList">
                  {forbiddenDefaults.map((item) => (
                    <li key={item}>{FORBIDDEN_DEFAULT_ZH[item] || item}</li>
                  ))}
                </ul>
              </div>

              <div className="wbDetailBlock">
                <h3 className="wbDetailBlockTitle">候选处理方法与敏感性检验</h3>
                <ul className="wbPlainList">
                  {candidateMethods.map((item) => (
                    <li key={item}>{CANDIDATE_METHOD_ZH[item] || item}</li>
                  ))}
                  {requiredSensitivity.map((item) => (
                    <li key={item}>{SENSITIVITY_ZH[item] || item}</li>
                  ))}
                </ul>
              </div>
            </section>

            <section className="wbPane wbBenchPane" aria-label="签字责任与纵向约束">
              <div className="wbPaneHeader">
                <div>
                  <h2>签字角色与纵向边界</h2>
                  <p className="rdScopeFootnote">四方责任人签字齐备前不解锁确认性主分析。</p>
                </div>
              </div>

              <div className="wbDetailBlock">
                <h3 className="wbDetailBlockTitle">四方待签字责任角色</h3>
                <div className="wbDetailStack">
                  {(registry?.signature_requirements || []).map((sig) => (
                    <div key={sig.role} className="wbCodeCopyRow">
                      <div>
                        <strong>{SIGNATURE_ROLE_ZH[sig.role] || sig.role}</strong>
                        <div className="wbMuted">
                          {SIGNATURE_EVIDENCE_ZH[sig.evidence_required] || sig.evidence_required}
                        </div>
                      </div>
                      <span className="wbPill wbPill--warn">待人工签字</span>
                    </div>
                  ))}
                </div>
              </div>

              <div className="wbDetailBlock">
                <h3 className="wbDetailBlockTitle">纵向与聚类边界约束</h3>
                <p className="wbMuted" style={{ margin: 0, lineHeight: 1.65 }}>
                  趋势描述至少需要 2 个实际时间波次，模型拟合至少需要 3 个波次；个体间差异与个体内变化严格分列分析。
                  {registry?.longitudinal_plan &&
                  typeof registry.longitudinal_plan.cluster_boundary === "string"
                    ? ` ${registry.longitudinal_plan.cluster_boundary}`
                    : ""}
                </p>
              </div>
            </section>
          </div>
        </div>
      ) : null}
    </section>
  );
}
