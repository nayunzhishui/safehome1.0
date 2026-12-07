// Author: Antigravity | Date: 2026-12-07 | Tool created by Antigravity
import type {
  GroupNetworkAggregateMetrics,
  GroupNetworkAnalysisInput,
  GroupNetworkAnalysisReport,
  OfflineBenchmarkRun,
  OfflineEmotionLabel,
} from "../../../../../shared/types/api";

export type BenchmarkTabKey = "shadow" | "candidates" | "network" | "datasets" | "blind";

export const EMOTION_LABELS: readonly OfflineEmotionLabel[] = [
  "anxiety",
  "fear",
  "anger",
  "irritation",
  "sadness",
  "helplessness",
  "guilt",
  "shame",
  "calm",
  "positive",
  "unknown",
  "unmapped",
];

export const EMOTION_SHORTCUT_KEYS: readonly string[] = [
  "1",
  "2",
  "3",
  "4",
  "5",
  "6",
  "7",
  "8",
  "9",
  "0",
  "-",
  "=",
];

export const EMOTION_LABEL_ZH: Record<OfflineEmotionLabel, string> = {
  anxiety: "焦虑",
  fear: "恐惧",
  anger: "愤怒",
  irritation: "烦躁",
  sadness: "悲伤",
  helplessness: "无助",
  guilt: "愧疚",
  shame: "羞耻",
  calm: "平静",
  positive: "积极",
  unknown: "难以判断",
  unmapped: "其他情绪",
};

export const POLARITY_ZH: Record<string, string> = {
  affirmed: "肯定表达",
  negated: "否定表达",
  uncertain: "语气不确定",
};

export const BENCHMARK_STATUS_ZH: Record<string, string> = {
  registered: "已登记",
  registered_shadow_only: "已登记，仅影子验证",
  completed: "已完成",
  completed_shadow_only: "已完成影子验证",
  shadow: "影子验证",
  shadow_only: "仅影子验证",
  readonly_degrade: "只读降级",
  readonly_degraded: "只读降级",
  off: "已停用",
  synthetic: "合成样本",
  synthetic_only: "仅合成样本",
  ready: "已就绪",
  ready_internal_synthetic: "内部合成样本已就绪",
  local_synthetic_ready: "本地合成样本已就绪",
  blocked_rights_review: "待数据权利复核",
  blocked_license_review: "待许可复核",
  blocked_artifact_and_rights_review: "待模型制品与权利审查",
  runnable_synthetic_engineering_only: "可运行，仅合成工程评测",
  engineering_threshold_passed: "工程阈值已通过",
  engineering_review_required: "待工程复核",
  engineering_reviewed: "工程复核通过",
  changes_required: "需修改",
  stop: "暂停",
  pending: "待处理",
  green: "监测正常",
  yellow_review: "监测提醒，待复核",
  red_stopped: "监测异常，已暂停",
  ready_for_separate_release_decision: "证据已齐备，待独立上线决策",
  blocked_external_gates: "待补外部证据",
};

export const CANDIDATE_KIND_ZH: Record<string, string> = {
  rule_lexicon: "规则词表",
  linear_calibrated: "校准线性模型",
  chinese_pretrained: "中文预训练候选",
};

export const CANDIDATE_DETAIL_ZH: Record<string, string> = {
  fixed_rule_score_not_probability: "固定规则评分，不作为概率解释",
  sigmoid_platt_cv3: "三折交叉验证的概率校准",
  not_run: "尚未执行校准",
  model_artifact_not_admitted: "模型制品尚未准入",
  license_evidence_not_archived: "许可证据尚未归档",
  text_too_short: "文本过短",
  out_of_domain_no_emotion_cue: "超出适用范围或缺少情绪线索",
  conflicting_emotion_cues: "情绪线索冲突",
  low_model_confidence: "模型置信度不足",
};

export const GATE_ZH: Record<string, string> = {
  data_rights_approval: "数据权利批准",
  annotation_manual_and_double_annotation: "标注手册与双人标注",
  independent_test_and_local_validity: "独立测试与本地效度核验",
  abstention_review_and_rollback: "弃权复核与回滚",
  non_diagnostic_output_boundary: "非诊断输出边界",
  test_cloud_shadow: "测试云影子观察",
  accountable_owner_approval: "责任人签字批准",
};

export const DATASET_DETAIL_ZH: Record<string, string> = {
  "zh-CN": "中文",
  en: "英文",
  mixed: "多语言",
  not_applicable: "不适用",
  synthetic: "合成样本",
  "Reddit-derived": "来源于 Reddit 平台",
  multiple_online_networks: "多个在线网络",
  observational_social_network: "观察性社会网络",
  "project-owned-synthetic": "项目自有合成数据",
  "CC-BY-4.0 repository dataset notice": "知识共享署名 4.0，依数据仓库声明",
  dataset_specific_or_unclear: "按数据集单独核验，当前许可不明确",
  source_data_rights_not_confirmed_by_project: "项目尚未确认来源数据权利",
  approved_internal_synthetic: "内部合成数据已批准",
  human_legal_and_platform_review_required: "待人工法务与平台规则复核",
  dataset_specific_human_review_required: "待逐数据集人工复核",
  human_rights_review_required: "待人工数据权利复核",
};

export const BOUNDARY_ZH: Record<string, string> = {
  approved_cohort: "全队列",
  observed_nodes: "已观测节点",
  active_nodes: "活跃节点",
};

export function benchmarkStatusZh(value?: string): string {
  if (!value) return "尚无记录";
  if (BENCHMARK_STATUS_ZH[value]) return BENCHMARK_STATUS_ZH[value];
  return value.startsWith("blocked_") ? "待完成前置审查" : "待核对状态";
}

export function emotionLabelZh(label: string): string {
  return EMOTION_LABEL_ZH[label as OfflineEmotionLabel] || "其他情绪";
}

export function benchmarkTypeName(value: OfflineBenchmarkRun["benchmark_type"]): string {
  return {
    affect_lexicon: "情感词表基准",
    affect_candidate_comparison: "情感候选方案对比",
    network_algorithms: "网络算法基准",
    network_group_descriptive: "群体描述网络基准",
  }[value];
}

export function formatDecimalMetric(value: unknown, digits = 4): string {
  return typeof value === "number" && Number.isFinite(value) ? value.toFixed(digits) : "—";
}

export type ExtendedNetworkMetrics = GroupNetworkAggregateMetrics & {
  average_clustering?: number;
  degree_centralization?: number;
};

export interface HighlightMetricTile {
  label: string;
  value: string;
  note?: string;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

export function extractRunHighlightMetrics(run: OfflineBenchmarkRun): HighlightMetricTile[] {
  const metrics = asRecord(run.metrics) || {};

  if (run.benchmark_type === "network_group_descriptive") {
    const summary = asRecord(metrics.analysis_summary);
    const aggregate = asRecord(metrics.aggregate_metrics);
    const inputSummary = asRecord(metrics.input_summary);
    const temporal = asRecord(metrics.temporal_change);
    const suppressed = Boolean(metrics.suppressed);

    const nodeCount = summary?.node_count ?? aggregate?.node_count ?? inputSummary?.node_count;
    const edgeCount = summary?.edge_count ?? aggregate?.edge_count;
    const windowCount = summary?.window_count ?? temporal?.window_count ?? inputSummary?.window_count;
    const density = summary?.density ?? aggregate?.density;
    const clustering = summary?.average_clustering ?? aggregate?.average_clustering;
    const centralization = summary?.degree_centralization ?? aggregate?.degree_centralization;

    return [
      {
        label: "群体节点 / 连边",
        value:
          typeof nodeCount === "number"
            ? `${nodeCount} 节点${typeof edgeCount === "number" ? ` / ${edgeCount} 边` : ""}`
            : "—",
        note: typeof windowCount === "number" ? `${windowCount} 个观察窗口` : undefined,
      },
      {
        label: "群体网络密度",
        value: suppressed ? "隐私抑制" : formatDecimalMetric(density, 4),
        note: suppressed ? "未达最小阈值" : "仅群体聚合指标",
      },
      {
        label: "平均聚类系数",
        value: suppressed ? "已抑制" : formatDecimalMetric(clustering, 4),
        note:
          !suppressed && typeof centralization === "number"
            ? `度中心势 ${centralization.toFixed(4)}`
            : undefined,
      },
      {
        label: "数据边界与替换",
        value: `${run.raw_text_included ? "含原文" : "无原文"} / ${run.production_replacement_allowed ? "允许替换" : "关闭替换"}`,
        note: suppressed ? "隐私抑制已生效" : "仅合成工程评测",
      },
    ];
  }

  if (
    run.benchmark_type === "affect_candidate_comparison" ||
    run.benchmark_type === "affect_lexicon"
  ) {
    const sampleCount = metrics.sample_count;
    const macroF1 = metrics.macro_f1_against_generator_seed;
    const coverage = metrics.coverage_rate;
    const ece = metrics.calibration_error;
    return [
      {
        label: "合成样本量",
        value: typeof sampleCount === "number" ? `${sampleCount} 例` : "—",
        note: run.raw_text_included ? "含真实原文" : "不含真实原文",
      },
      {
        label: "宏平均 F1",
        value: formatDecimalMetric(macroF1, 4),
        note: "对照合成生成种子",
      },
      {
        label: "预测覆盖率",
        value: typeof coverage === "number" ? `${(coverage * 100).toFixed(1)}%` : "—",
        note: typeof ece === "number" ? `校准误差 ECE ${ece.toFixed(4)}` : undefined,
      },
      {
        label: "线上替换权限",
        value: run.production_replacement_allowed ? "允许" : "关闭",
        note: "需独立门禁审批",
      },
    ];
  }

  const graphs = Array.isArray(metrics.synthetic_graphs) ? metrics.synthetic_graphs.length : null;
  const passed = metrics.passed;
  return [
    {
      label: "合成图组数",
      value: graphs !== null ? `${graphs} 组` : String(metrics.sample_count ?? "—"),
    },
    {
      label: "工程校验结果",
      value: passed === true ? "全部通过" : passed === false ? "存在未过项" : "—",
    },
    {
      label: "真实原文",
      value: run.raw_text_included ? "含" : "不含",
    },
    {
      label: "线上替换",
      value: run.production_replacement_allowed ? "允许" : "关闭",
    },
  ];
}

export function syntheticGroupInput(
  researchQuestion: GroupNetworkAnalysisInput["research_question_id"],
  missingRate: number,
): GroupNetworkAnalysisInput {
  const nodes = Array.from({ length: 15 }, (_, index) => ({
    id: `n_${(index + 1).toString(16).padStart(12, "0")}`,
    approved_cohort: true,
    observed: index < 14,
    active: index < 13,
  }));
  const ringEdges = nodes.map((node, index) => ({
    source: node.id,
    target: nodes[(index + 1) % nodes.length].id,
    weight: 1,
  }));
  const extraEdges = nodes.slice(0, 9).map((node, index) => ({
    source: node.id,
    target: nodes[index + 2].id,
    weight: 2,
  }));
  return {
    contains_real_data: false,
    data_class: "synthetic",
    output_mode: "group_aggregate",
    research_question_id: researchQuestion,
    expected_missing_edge_rate: missingRate,
    nodes,
    windows: [
      {
        id: "window_1",
        start_date: "2026-01-01",
        end_date: "2026-01-30",
        edges: [...ringEdges, ...extraEdges.slice(0, 3)],
      },
      {
        id: "window_2",
        start_date: "2026-02-01",
        end_date: "2026-03-02",
        edges: [...ringEdges, ...extraEdges],
      },
    ],
  };
}

export function buildGroupNetworkCsv(report: GroupNetworkAnalysisReport): string {
  const rows: string[][] = [
    ["分析维度", "比较范围", "节点数", "边数", "网络密度", "平均聚类系数", "度中心势", "连通分量数"],
  ];

  const pushMetrics = (section: string, label: string, m: ExtendedNetworkMetrics) => {
    rows.push([
      section,
      label,
      String(m.node_count ?? ""),
      String(m.edge_count ?? ""),
      formatDecimalMetric(m.density, 4),
      formatDecimalMetric(m.average_clustering, 4),
      formatDecimalMetric(m.degree_centralization, 4),
      String(m.component_count ?? ""),
    ]);
  };

  if (!report.suppressed && report.aggregate_metrics) {
    pushMetrics("最近窗口聚合", "全队列", report.aggregate_metrics as ExtendedNetworkMetrics);
    for (const item of report.boundary_sensitivity || []) {
      pushMetrics(
        "边界敏感性",
        BOUNDARY_ZH[item.boundary] || item.boundary,
        item.metrics as ExtendedNetworkMetrics,
      );
    }
    for (const item of report.missingness_sensitivity || []) {
      pushMetrics(
        "缺失率敏感性",
        `移除 ${Math.round(item.removed_edge_rate * 100)}% 连边`,
        item.metrics as ExtendedNetworkMetrics,
      );
    }
  } else {
    rows.push([
      "隐私抑制",
      report.suppression_reason || "minimum_privacy_threshold_not_met",
      String(report.analysis_summary.node_count ?? ""),
      String(report.analysis_summary.edge_count ?? ""),
      "—",
      "—",
      "—",
      "—",
    ]);
  }

  const escape = (cell: string) =>
    /[",\r\n]/.test(cell) ? `"${cell.replace(/"/g, '""')}"` : cell;
  return `\uFEFF${rows.map((line) => line.map(escape).join(",")).join("\n")}`;
}

export function downloadTextFile(content: string, filename: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

export async function copyToClipboard(text: string): Promise<boolean> {
  if (!text) return false;
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fallback below
  }
  try {
    const area = document.createElement("textarea");
    area.value = text;
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand("copy");
    area.remove();
    return ok;
  } catch {
    return false;
  }
}
