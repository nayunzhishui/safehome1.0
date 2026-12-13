// Author: Antigravity | Date: 2026-12-14 | Tool created by Antigravity
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { ADMIN_EXPORT_TYPES } from "../../../../shared/constants/api";
import type { RecentExportsSummary, ResearchCapabilitySummary } from "../../../../shared/types/api";
import { copyToClipboard } from "../components/admin/benchmarkLabels";
import {
  useWorkbenchShortcuts,
  WbKpiCard,
  WbPaginationBar,
  WbSegmentedTabs,
  type WbSegmentedOption,
} from "../components/admin/WorkbenchPrimitives";
import { PageHeader } from "../components/WebUi";
import { AppLink } from "../router";
import {
  CODEBOOK_APPLICABLE_TYPES,
  DomainApiError,
  EXPORT_ALL_ROW_CAP,
  exportWorkbenchApi,
  formatResearchSyncError,
  HIGH_RISK_CHECKED_EXPORT_TYPES,
  HIGH_RISK_TEXT_SOURCES,
  parseDelimitedMatrix,
  RESEARCH_TEXT_SOURCES,
  STUDY_BATCH_SUPPORTED_TYPES,
  triggerBlobDownload,
  type ResearchAssessmentCatalogItem,
  type ResearchExportAudience,
  type ResearchExportFormat,
  type ResearchExportLimit,
  type ResearchExportParams,
  type ResearchMissingValue,
  type ResearchTextSourceKey,
  type ResearchWideExportType,
  type TextAnalysisSummaryPayload,
} from "../services/domains/exportWorkbenchApi";

type ExportType = (typeof ADMIN_EXPORT_TYPES)[number];
type ExportTabKey = "research" | "standard" | "summary" | "history";
type DatePresetKey = "all" | "7d" | "30d" | "semester" | "custom";

interface ToastMessage {
  text: string;
  tone: "success" | "info" | "error";
}

interface StructuredError {
  status: number;
  code: string;
  message: string;
}

interface TablePreviewData {
  headers: string[];
  rows: string[][];
  rowCount: number;
  format: ResearchExportFormat;
  rawText: string;
  codebookCount?: number;
}

interface HighRiskConfirmState {
  targetTab: "research" | "standard";
  mode: "preview" | "download";
  exportTypeLabel: string;
  message: string;
  frozenParams: ResearchExportParams;
}

const ADMIN_REFRESH_EVENT = "safehome:admin-refresh";
const MAX_HISTORY_SEARCH_LEN = 100;

const RESEARCH_WIDE_TYPES: ReadonlyArray<{
  id: ResearchWideExportType;
  label: string;
  unit: string;
  scaleMode: "multi" | "one" | "optional" | "none";
  note: string;
}> = [
  {
    id: "assessment_person_wide",
    label: "每人一行多量表并排宽表",
    unit: "人",
    scaleMode: "multi",
    note: "每人一行，所选量表依次并排；同一量表多次填写自动展开为「第 1 次、第 2 次…」并附时间。不勾选则默认导出全部开放量表。",
  },
  {
    id: "assessment_wide",
    label: "单量表逐题宽表（问卷星格式）",
    unit: "份答卷",
    scaleMode: "one",
    note: "选择一份量表，每份答卷一行：总分、各维度分及每道题得分，适合直接导入 SPSS、R 或 Excel。",
  },
  {
    id: "assessment_items",
    label: "测评逐题作答长表",
    unit: "份答卷",
    scaleMode: "optional",
    note: "每道已作答题一行，包含题号、题干、所选选项、得分与所属维度；开放文字题仅导出字数。",
  },
  {
    id: "texts",
    label: "四源脱敏自由文本原文",
    unit: "条",
    scaleMode: "none",
    note: "导出情绪日记、练习感想、温度计备注或量表文字题原文；手机号、邮箱、证件号与 IP 自动遮盖，人名与校名需人工复核，每次导出均记入审计。",
  },
];

const BASE_FORMAT_OPTIONS: ReadonlyArray<{
  value: Exclude<ResearchExportFormat, "codebook">;
  label: string;
  badge: string;
}> = [
  { value: "csv_bom", label: "CSV（UTF-8 BOM，Excel 直接打开推荐）", badge: "CSV BOM" },
  { value: "tsv", label: "TSV（制表符分隔，R / SPSS 友好）", badge: "TSV" },
  { value: "json", label: "JSON（结构化对象数组）", badge: "JSON" },
];

const CODEBOOK_FORMAT_OPTION = {
  value: "codebook" as const,
  label: "宽表 + 变量词典（JSON 打包，词典含家长双量表与学生画像）",
  badge: "宽表+词典",
};

const MISSING_VALUE_OPTIONS: ReadonlyArray<{ value: ResearchMissingValue; label: string }> = [
  { value: "blank", label: "留空（默认）" },
  { value: "NA", label: "NA（R / 统计软件）" },
  { value: "-99", label: "-99（SPSS 数值缺失）" },
];

const AUDIENCE_OPTIONS: ReadonlyArray<{ value: ResearchExportAudience; label: string }> = [
  { value: "all", label: "全部授权人群" },
  { value: "parent", label: "家长" },
  { value: "student", label: "学生" },
  { value: "adult", label: "成人" },
];

const PURPOSE_TEMPLATES: readonly string[] = [
  "阶段性统计描述与质量核验",
  "量表信效度与计分口径核对",
  "试点定性编码复核（仅内部加密环境使用）",
];

const EXPORT_TYPE_LABELS: Record<string, string> = {
  goals: "练习目标",
  diaries: "情绪记录",
  feedback: "支持性反馈",
  checkins: "练习打卡记录",
  assessments: "测评结果摘要",
  assessment_person_wide: "多量表并排宽表",
  assessment_wide: "单量表逐题宽表",
  assessment_items: "测评逐题长表",
  texts: "脱敏自由文本",
  profile: "学生画像摘要",
  student_profiles: "学生画像聚类表",
  records: "统一研究摘要",
  student_followups: "学生追踪记录",
  sandplay: "沙盘表达摘要",
  parent_assessments: "家长双量表报告",
  raw_wide: "家长双量表原始宽表",
  long: "家长双量表长表",
  codebook: "量表变量词典",
  reports: "周报记录",
  supervision: "人工支持记录",
  cards: "训练卡目录快照",
};

const EXPORT_TYPE_NOTES: Record<ExportType, string> = {
  goals: "导出参与者的每周练习目标、场景与状态。",
  diaries: "导出情绪事件记录，默认仅保留脱敏摘要与结构化字段。",
  feedback: "导出规则生成的支持性反馈与推荐训练卡记录。",
  checkins: "导出训练卡练习打卡、前后强度变化与复盘心得。",
  assessments: "导出测评总分与维度得分摘要。",
  profile: "导出学生画像摘要，默认去标识化且不含自由文本。",
  student_profiles: "导出学生画像聚类特征摘要，不含自由文本。",
  records: "导出统一研究记录摘要，支持按模块类型筛选。",
  student_followups: "导出学生画像后的追踪反馈与状态评分。",
  sandplay: "导出沙盘式表达任务摘要。",
  parent_assessments: "导出家长双量表报告均分与质量标记。",
  raw_wide: "导出家长双量表原始宽表（仅含同意研究授权的数据）。",
  long: "导出家长双量表长表（仅含同意研究授权的数据）。",
  codebook: "导出家长双量表与学生画像的题目、维度及反向计分变量说明表。",
  reports: "导出已保存的周度复盘记录。",
  supervision: "导出人工支持请求及处理进度。",
  cards: "导出当前训练卡配置表快照。",
};

const SUMMARY_MODULE_META: Record<
  string,
  { title: string; description: string; fallbackFile: string }
> = {
  features: {
    title: "文本特征统计汇总",
    description: "情绪词频、句长分布与脱敏文本结构特征聚合摘要。",
    fallbackFile: "text_features_summary.json",
  },
  semantic_network: {
    title: "语义共现网络摘要",
    description: "高频主题词共现关系、节点覆盖与网络聚合指标。",
    fallbackFile: "semantic_network_summary.json",
  },
  family_topology: {
    title: "家庭互动拓扑审计",
    description: "群体互动拓扑结构与最小隐私抑制门槛核验汇总。",
    fallbackFile: "family_topology_audit_summary.json",
  },
  summary: {
    title: "综合文本分析总览",
    description: "跨模块聚合统计概览与隐私边界声明汇总。",
    fallbackFile: "text_analysis_summary.json",
  },
};

const SENSITIVE_PREVIEW_FIELDS = new Set([
  "event_description",
  "raw_text",
  "automatic_thought",
  "body_sensation",
  "behavior",
  "supportive_feedback",
  "alternative_response",
  "answers_json",
  "scores_json",
  "data_json",
  "report_json",
  "quality_flags_json",
  "message",
  "contact",
  "risk_hint",
  "supervisor_reply",
  "reflection",
]);

function classifyError(error: unknown, fallback: string): StructuredError {
  if (error instanceof DomainApiError) {
    if (error.status === 401) {
      return {
        status: 401,
        code: error.code,
        message: "当前登录会话已过期或尚未认证，请重新登录后再执行研究数据导出。",
      };
    }
    if (error.status === 403) {
      return {
        status: 403,
        code: error.code,
        message: error.message || "当前账号暂无执行该操作的权限，请联系项目管理员确认授权范围。",
      };
    }
    return {
      status: error.status,
      code: error.code,
      message: formatResearchSyncError(error, fallback),
    };
  }
  return {
    status: 0,
    code: "unknown_error",
    message: formatResearchSyncError(error, fallback),
  };
}

function describeSummaryUnavailable(reasonCode: string): {
  badge: string;
  tone: "wbPill--danger" | "wbPill--warn" | "wbPill--neutral";
  detail: string;
} {
  if (reasonCode === "privacy_gate_structural_failed") {
    return {
      badge: "隐私闸门拦截",
      tone: "wbPill--danger",
      detail:
        "独立结构化隐私校验检测到受限字段或标记异常，该离线摘要已被系统自动拦截，禁止展示或下载。",
    };
  }
  if (reasonCode === "privacy_gate_failed") {
    return {
      badge: "隐私校验未通过",
      tone: "wbPill--danger",
      detail:
        "离线聚合产物的隐私声明校验未通过，已被系统拦截，请核查离线脱敏管线后重新生成。",
    };
  }
  if (reasonCode === "offline_output_insufficient_data") {
    return {
      badge: "样本不足已抑制",
      tone: "wbPill--warn",
      detail: "当前样本量未满足最小隐私保护阈值，统计指标已按规则抑制展示。",
    };
  }
  if (reasonCode === "offline_output_empty") {
    return {
      badge: "产物为空",
      tone: "wbPill--neutral",
      detail: "离线聚合文件已读取但当前无可汇总数据记录。",
    };
  }
  if (reasonCode === "offline_output_validation_failed" || reasonCode === "offline_output_invalid") {
    return {
      badge: "文件校验失败",
      tone: "wbPill--danger",
      detail: "离线聚合产物格式或统计指标完整性校验未通过，请重新执行离线汇总脚本并复核。",
    };
  }
  return {
    badge: "尚未生成",
    tone: "wbPill--warn",
    detail:
      "离线聚合产物尚未生成，须由服务端离线分析脚本生成并通过独立隐私闸门校验后才可下载。",
  };
}

function formatIsoDate(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function computePresetRange(preset: Exclude<DatePresetKey, "custom">): { from: string; to: string } {
  if (preset === "all") return { from: "", to: "" };
  const today = new Date();
  const to = formatIsoDate(today);
  if (preset === "7d") {
    const start = new Date(today);
    start.setDate(start.getDate() - 6);
    return { from: formatIsoDate(start), to };
  }
  if (preset === "30d") {
    const start = new Date(today);
    start.setDate(start.getDate() - 29);
    return { from: formatIsoDate(start), to };
  }
  const month = today.getMonth() + 1;
  const startYear = month === 1 ? today.getFullYear() - 1 : today.getFullYear();
  const startMonth = month >= 2 && month <= 8 ? "02" : "09";
  return { from: `${startYear}-${startMonth}-01`, to };
}

function validateDateRange(dateFrom: string, dateTo: string): string | null {
  if (dateFrom && dateTo && dateFrom > dateTo) {
    return "开始日期不能晚于结束日期，请重新选择日期区间。";
  }
  return null;
}

function formatTime(value?: string | null): string {
  if (!value) return "未记录";
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? value
    : date.toLocaleString("zh-CN", {
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
      });
}

function formatScaleOptionLabel(item: ResearchAssessmentCatalogItem): string {
  if (/\d+\s*题/.test(item.title)) return item.title;
  return `${item.title}（${item.question_count} 题）`;
}

function cleanScaleGridTitle(title: string): string {
  return title
    .replace(/[（(]\s*\d+\s*题\s*[）)]/g, "")
    .replace(/[，,]\s*\d+\s*题(?=[）)])/g, "")
    .replace(/\s*\d+\s*题(?=[（(])/g, "")
    .trim();
}

function formatFormatBadge(value?: string): string {
  if (value === "codebook") return CODEBOOK_FORMAT_OPTION.badge;
  const found = BASE_FORMAT_OPTIONS.find((item) => item.value === value);
  if (found) return found.badge;
  if (value === "csv") return "CSV";
  return value ? value.toUpperCase() : "已审计";
}

function buildStructuredPreview(
  result: {
    text: string;
    rowCount: number;
    format: ResearchExportFormat;
    rows?: Array<Record<string, unknown>>;
    codebookCount?: number;
  },
  maskSensitiveFields: boolean,
): TablePreviewData {
  if (result.format === "json" || result.format === "codebook") {
    const objectRows = result.rows || [];
    if (!objectRows.length) {
      return {
        headers: [],
        rows: [],
        rowCount: result.rowCount,
        format: result.format,
        rawText: result.text,
        codebookCount: result.codebookCount,
      };
    }
    const headers = Array.from(
      objectRows.slice(0, 8).reduce((set, row) => {
        Object.keys(row).forEach((k) => set.add(k));
        return set;
      }, new Set<string>()),
    );
    const previewRows = objectRows.slice(0, 8).map((row) =>
      headers.map((header) => {
        const rawVal = row[header];
        const strVal =
          rawVal === null || rawVal === undefined
            ? ""
            : typeof rawVal === "object"
              ? JSON.stringify(rawVal)
              : String(rawVal);
        return maskSensitiveFields && SENSITIVE_PREVIEW_FIELDS.has(header) && strVal
          ? "[已隐藏]"
          : strVal;
      }),
    );
    return {
      headers,
      rows: previewRows,
      rowCount: result.rowCount,
      format: result.format,
      rawText: result.text,
      codebookCount: result.codebookCount,
    };
  }

  const delimiter: "," | "\t" = result.format === "tsv" ? "\t" : ",";
  const matrix = parseDelimitedMatrix(result.text, delimiter);
  if (!matrix.length || (matrix.length === 1 && matrix[0][0]?.toLowerCase() === "empty")) {
    return {
      headers: [],
      rows: [],
      rowCount: 0,
      format: result.format,
      rawText: result.text,
    };
  }
  const [headers, ...dataRows] = matrix;
  const previewRows = dataRows.slice(0, 8).map((row) =>
    headers.map((header, index) => {
      const value = row[index] ?? "";
      return maskSensitiveFields && SENSITIVE_PREVIEW_FIELDS.has(header) && value
        ? "[已隐藏]"
        : value;
    }),
  );
  return {
    headers,
    rows: previewRows,
    rowCount: result.rowCount,
    format: result.format,
    rawText: result.text,
  };
}

function StructuredExportPreview({
  preview,
  loading,
  emptyHint,
}: {
  preview: TablePreviewData | null;
  loading: boolean;
  emptyHint: string;
}) {
  if (loading) {
    return (
      <div className="wbEmptyPane wbEmptyPane--compact">
        <p>正在生成结构化脱敏预览...</p>
      </div>
    );
  }
  if (!preview) {
    return (
      <div className="wbEmptyPane wbEmptyPane--compact">
        <p>{emptyHint}</p>
      </div>
    );
  }
  if (!preview.headers.length || !preview.rows.length) {
    return (
      <div className="wbEmptyPane wbEmptyPane--compact">
        <p>当前筛选条件下暂无可导出的数据行，可调整日期区间、人群或清空筛选后重试。</p>
      </div>
    );
  }

  return (
    <div className="wbDetailStack">
      <div className="wbPillGroup">
        <span className="wbPill wbPill--teal wbTabular">
          共命中 {preview.rowCount.toLocaleString()} 行（预览前 {preview.rows.length} 行）
        </span>
        <span className="wbPill wbPill--neutral wbTabular">{preview.headers.length} 列字段</span>
        <span className="wbPill wbPill--neutral">{formatFormatBadge(preview.format)}</span>
        {typeof preview.codebookCount === "number" ? (
          <span className="wbPill wbPill--teal wbTabular">
            附带家长双量表与学生画像词典 {preview.codebookCount} 项
          </span>
        ) : null}
      </div>

      <div className="wbPreviewTableWrap" role="region" aria-label="脱敏结构化预览表" tabIndex={0}>
        <table className="wbMiniTable wbStickyTable wbPreviewTable">
          <thead>
            <tr>
              <th className="wbNumCol">#</th>
              {preview.headers.map((header, idx) => (
                <th key={`${header}-${idx}`} className="wbMono">
                  {header}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {preview.rows.map((row, rowIdx) => (
              <tr key={rowIdx}>
                <td className="wbNumCol wbTabular wbMuted">{rowIdx + 1}</td>
                {row.map((cell, colIdx) => (
                  <td key={colIdx}>
                    {cell === "[已隐藏]" ? (
                      <span className="wbRedactedBadge">[已隐藏]</span>
                    ) : cell ? (
                      <span className="wbPreviewCellText" title={cell}>
                        {cell.length > 48 ? `${cell.slice(0, 48)}...` : cell}
                      </span>
                    ) : (
                      <span className="wbMuted">—</span>
                    )}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {preview.format === "json" || preview.format === "codebook" ? (
        <details className="wbSourceDetails">
          <summary>查看原始 JSON 片段</summary>
          <pre className="wbJsonPre">{preview.rawText.slice(0, 3200)}</pre>
        </details>
      ) : null}
    </div>
  );
}

export function ExportManagement() {
  const [activeTab, setActiveTab] = useState<ExportTabKey>("research");
  const [toast, setToast] = useState<ToastMessage | null>(null);
  const [authBannerError, setAuthBannerError] = useState<StructuredError | null>(null);

  const [capabilities, setCapabilities] = useState<ResearchCapabilitySummary | null>(null);
  const [capabilitiesLoading, setCapabilitiesLoading] = useState(true);
  const [capabilitiesError, setCapabilitiesError] = useState<StructuredError | null>(null);

  // Tab 1: 科研宽表与脱敏文本导出（后端 4 类科研表均不支持 study_batch，页面不再提供/提交该参数）
  const [researchType, setResearchType] = useState<ResearchWideExportType>("assessment_person_wide");
  const [researchLimit, setResearchLimit] = useState<ResearchExportLimit>(1000);
  const [researchFormat, setResearchFormat] = useState<Exclude<ResearchExportFormat, "codebook">>("csv_bom");
  const [researchMissingValue, setResearchMissingValue] = useState<ResearchMissingValue>("blank");
  const [researchAudience, setResearchAudience] = useState<ResearchExportAudience>("all");
  const [researchCatalog, setResearchCatalog] = useState<ResearchAssessmentCatalogItem[]>([]);
  const [researchCatalogLoading, setResearchCatalogLoading] = useState(false);
  const [researchCatalogNote, setResearchCatalogNote] = useState("");
  const [scaleSearch, setScaleSearch] = useState("");
  const [selectedWorksheetId, setSelectedWorksheetId] = useState("");
  const [selectedWorksheetIds, setSelectedWorksheetIds] = useState<string[]>([]);
  const [selectedTextSource, setSelectedTextSource] = useState<ResearchTextSourceKey>("diaries");
  const [researchUserId, setResearchUserId] = useState("");
  const [researchDatePreset, setResearchDatePreset] = useState<DatePresetKey>("all");
  const [researchDateFrom, setResearchDateFrom] = useState("");
  const [researchDateTo, setResearchDateTo] = useState("");
  const [researchEthicsPurpose, setResearchEthicsPurpose] = useState("");
  const [researchPurposeError, setResearchPurposeError] = useState("");
  const [confirmRawText, setConfirmRawText] = useState(false);
  const [researchHighRiskConfirmed, setResearchHighRiskConfirmed] = useState(false);
  const [researchLoading, setResearchLoading] = useState(false);
  const [researchError, setResearchError] = useState("");
  const [researchPreview, setResearchPreview] = useState<TablePreviewData | null>(null);

  // Tab 2: 常规业务数据表导出
  const [exportType, setExportType] = useState<ExportType>("diaries");
  const [standardFormat, setStandardFormat] = useState<ResearchExportFormat>("csv_bom");
  const [standardMissingValue, setStandardMissingValue] = useState<ResearchMissingValue>("blank");
  const [standardAudience, setStandardAudience] = useState<ResearchExportAudience>("all");
  const [standardStudyBatch, setStandardStudyBatch] = useState("");
  const [standardLimit, setStandardLimit] = useState<ResearchExportLimit>(1000);
  const [userId, setUserId] = useState("");
  const [moduleType, setModuleType] = useState("");
  const [standardDatePreset, setStandardDatePreset] = useState<DatePresetKey>("all");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [standardEthicsPurpose, setStandardEthicsPurpose] = useState("");
  const [standardPurposeError, setStandardPurposeError] = useState("");
  const [highRiskConfirmed, setHighRiskConfirmed] = useState(false);
  const [standardLoading, setStandardLoading] = useState(false);
  const [standardError, setStandardError] = useState("");
  const [standardPreview, setStandardPreview] = useState<TablePreviewData | null>(null);

  // Unified 409 high-risk secondary confirmation dialog
  const [highRiskPrompt, setHighRiskPrompt] = useState<HighRiskConfirmState | null>(null);
  const highRiskDialogRef = useRef<HTMLDialogElement | null>(null);

  // Tab 3: 离线聚合摘要
  const [textSummary, setTextSummary] = useState<TextAnalysisSummaryPayload | null>(null);
  const [textSummaryLoading, setTextSummaryLoading] = useState(false);
  const [textSummaryError, setTextSummaryError] = useState<StructuredError | null>(null);

  // Tab 4: 导出审计记录（服务端真分页 + reqSeqRef 防旧响应）
  const [exportHistory, setExportHistory] = useState<RecentExportsSummary | null>(null);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState<StructuredError | null>(null);
  const [historyLimit, setHistoryLimit] = useState(20);
  const [historyPage, setHistoryPage] = useState(1);
  const [historyTypeFilter, setHistoryTypeFilter] = useState("");
  const [historySearchDraft, setHistorySearchDraft] = useState("");
  const [historySearchQuery, setHistorySearchQuery] = useState("");
  const [historyReloadNonce, setHistoryReloadNonce] = useState(0);

  // Refs for stale-response guards, aborts, and keyboard shortcuts
  const capReqSeqRef = useRef(0);
  const capAbortRef = useRef<AbortController | null>(null);
  const catalogReqSeqRef = useRef(0);
  const catalogAbortRef = useRef<AbortController | null>(null);
  const summaryReqSeqRef = useRef(0);
  const summaryAbortRef = useRef<AbortController | null>(null);
  const historyReqSeqRef = useRef(0);
  const historyAbortRef = useRef<AbortController | null>(null);
  const scaleSearchInputRef = useRef<HTMLInputElement | null>(null);
  const historySearchInputRef = useRef<HTMLInputElement | null>(null);

  const notify = useCallback((text: string, tone: ToastMessage["tone"] = "success") => {
    setToast({ text, tone });
  }, []);

  useEffect(() => {
    if (!toast || toast.tone === "error") return;
    const timer = window.setTimeout(() => setToast(null), 4200);
    return () => window.clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    const dialog = highRiskDialogRef.current;
    if (!dialog) return;
    if (highRiskPrompt) {
      if (!dialog.open) dialog.showModal();
    } else if (dialog.open) {
      dialog.close();
    }
  }, [highRiskPrompt]);

  const canExportRawTables = Boolean(capabilities?.capability_ids.includes("research.export"));
  const activeResearchMeta = useMemo(
    () => RESEARCH_WIDE_TYPES.find((item) => item.id === researchType) || RESEARCH_WIDE_TYPES[0],
    [researchType],
  );

  const researchSupportsHighRisk =
    researchType === "texts" && HIGH_RISK_TEXT_SOURCES.has(selectedTextSource);

  const canFilterByUser = !["cards", "codebook", "raw_wide", "long"].includes(exportType);
  const canFilterByDate = !["cards", "codebook"].includes(exportType);
  const canFilterByModule = exportType === "records";
  const canFilterByBatch = STUDY_BATCH_SUPPORTED_TYPES.has(exportType);
  const standardSupportsCodebook = CODEBOOK_APPLICABLE_TYPES.has(exportType);
  const standardSupportsHighRisk = HIGH_RISK_CHECKED_EXPORT_TYPES.has(exportType);
  const selectedNote = EXPORT_TYPE_NOTES[exportType];

  const standardFormatOptions = useMemo(() => {
    if (standardSupportsCodebook && exportType !== "codebook") {
      return [...BASE_FORMAT_OPTIONS, CODEBOOK_FORMAT_OPTION];
    }
    return BASE_FORMAT_OPTIONS;
  }, [exportType, standardSupportsCodebook]);

  const filteredScales = useMemo(() => {
    const q = scaleSearch.trim().toLowerCase();
    if (!q) return researchCatalog;
    return researchCatalog.filter(
      (item) =>
        item.title.toLowerCase().includes(q) ||
        item.id.toLowerCase().includes(q) ||
        item.category.toLowerCase().includes(q),
    );
  }, [researchCatalog, scaleSearch]);

  const refreshCapabilities = useCallback(async (switchTabIfRestricted = false) => {
    const seq = ++capReqSeqRef.current;
    capAbortRef.current?.abort();
    const controller = new AbortController();
    capAbortRef.current = controller;

    setCapabilitiesLoading(true);
    setCapabilitiesError(null);
    try {
      const cap = await exportWorkbenchApi.getResearchCapabilities({ signal: controller.signal });
      if (seq !== capReqSeqRef.current) return;
      setCapabilities(cap);
      setAuthBannerError(null);
      if (switchTabIfRestricted && !cap.capability_ids.includes("research.export")) {
        setActiveTab("summary");
      }
    } catch (error) {
      if (error instanceof DomainApiError && error.code === "aborted") return;
      if (seq !== capReqSeqRef.current) return;
      const structured = classifyError(error, "账号研究导出权限核验失败，请刷新重试。");
      setCapabilities(null);
      setCapabilitiesError(structured);
      if (structured.status === 401) {
        setAuthBannerError(structured);
      }
    } finally {
      if (seq === capReqSeqRef.current) {
        setCapabilitiesLoading(false);
      }
    }
  }, []);

  const refreshResearchCatalog = useCallback(async () => {
    const seq = ++catalogReqSeqRef.current;
    catalogAbortRef.current?.abort();
    const controller = new AbortController();
    catalogAbortRef.current = controller;

    setResearchCatalogLoading(true);
    setResearchCatalogNote("");
    try {
      const items = await exportWorkbenchApi.listAssessmentCatalog({ signal: controller.signal });
      if (seq !== catalogReqSeqRef.current) return;
      setResearchCatalog(items);
      setSelectedWorksheetId((current) => current || items[0]?.id || "");
    } catch (error) {
      if (error instanceof DomainApiError && error.code === "aborted") return;
      if (seq !== catalogReqSeqRef.current) return;
      const structured = classifyError(error, "量表目录加载失败，可点击「刷新量表目录」重试。");
      setResearchCatalogNote(structured.message);
      if (structured.status === 401) {
        setAuthBannerError(structured);
      }
    } finally {
      if (seq === catalogReqSeqRef.current) {
        setResearchCatalogLoading(false);
      }
    }
  }, []);

  const refreshTextSummary = useCallback(
    async (showToast = false) => {
      const seq = ++summaryReqSeqRef.current;
      summaryAbortRef.current?.abort();
      const controller = new AbortController();
      summaryAbortRef.current = controller;

      setTextSummaryLoading(true);
      setTextSummaryError(null);
      try {
        const payload = await exportWorkbenchApi.getTextAnalysisSummary({
          signal: controller.signal,
        });
        if (seq !== summaryReqSeqRef.current) return;
        setTextSummary(payload);
        if (showToast) notify("离线聚合摘要已刷新。", "success");
      } catch (error) {
        if (error instanceof DomainApiError && error.code === "aborted") return;
        if (seq !== summaryReqSeqRef.current) return;
        const structured = classifyError(error, "离线文本分析摘要读取失败，已停用旧摘要下载。");
        // Critical: clear stale downloadable summary state on refresh failure.
        setTextSummary(null);
        setTextSummaryError(structured);
        if (structured.status === 401) {
          setAuthBannerError(structured);
        }
        if (showToast) notify(structured.message, "error");
      } finally {
        if (seq === summaryReqSeqRef.current) {
          setTextSummaryLoading(false);
        }
      }
    },
    [notify],
  );

  // Initial mount: capabilities + catalog + summary (history is loaded once by its dedicated effect below)
  useEffect(() => {
    void refreshCapabilities(true);
    void refreshResearchCatalog();
    void refreshTextSummary(false);
    return () => {
      capAbortRef.current?.abort();
      catalogAbortRef.current?.abort();
      summaryAbortRef.current?.abort();
    };
  }, [refreshCapabilities, refreshResearchCatalog, refreshTextSummary]);

  // Single authoritative effect for history loading (no duplicate mount call)
  useEffect(() => {
    const seq = ++historyReqSeqRef.current;
    historyAbortRef.current?.abort();
    const controller = new AbortController();
    historyAbortRef.current = controller;

    setHistoryLoading(true);
    setHistoryError(null);
    const offset = (historyPage - 1) * historyLimit;

    void exportWorkbenchApi
      .getExportHistory(
        {
          limit: historyLimit,
          offset,
          type: historyTypeFilter || undefined,
          q: historySearchQuery || undefined,
        },
        { signal: controller.signal },
      )
      .then((history) => {
        if (seq !== historyReqSeqRef.current) return;
        setExportHistory(history);
      })
      .catch((error) => {
        if (error instanceof DomainApiError && error.code === "aborted") return;
        if (seq !== historyReqSeqRef.current) return;
        const structured = classifyError(error, "导出审计记录读取失败，请稍后重试。");
        setExportHistory(null);
        setHistoryError(structured);
        if (structured.status === 401) {
          setAuthBannerError(structured);
        }
      })
      .finally(() => {
        if (seq === historyReqSeqRef.current) {
          setHistoryLoading(false);
        }
      });

    return () => {
      controller.abort();
    };
  }, [historyLimit, historyPage, historyReloadNonce, historySearchQuery, historyTypeFilter]);

  // Listen to global admin shell refresh event
  useEffect(() => {
    const onGlobalRefresh = () => {
      setToast(null);
      setHighRiskPrompt(null);
      void refreshCapabilities(false);
      void refreshResearchCatalog();
      void refreshTextSummary(false);
      setHistoryReloadNonce((n) => n + 1);
    };
    window.addEventListener(ADMIN_REFRESH_EVENT, onGlobalRefresh);
    return () => window.removeEventListener(ADMIN_REFRESH_EVENT, onGlobalRefresh);
  }, [refreshCapabilities, refreshResearchCatalog, refreshTextSummary]);

  useWorkbenchShortcuts({
    enabled: true,
    onFocusSearch: () => {
      if (activeTab === "research") {
        scaleSearchInputRef.current?.focus();
      } else if (activeTab === "history") {
        historySearchInputRef.current?.focus();
      }
    },
    onEscape: () => {
      if (!researchLoading && !standardLoading) {
        setHighRiskPrompt(null);
      }
    },
  });

  function triggerHistoryReload() {
    setHistoryReloadNonce((n) => n + 1);
  }

  function handleSwitchMainTab(nextTab: ExportTabKey) {
    setActiveTab(nextTab);
    setHighRiskPrompt(null);
  }

  function handleChangeResearchType(nextType: ResearchWideExportType) {
    setResearchType(nextType);
    setConfirmRawText(false);
    setResearchHighRiskConfirmed(false);
    setResearchError("");
    setResearchPreview(null);
    setHighRiskPrompt(null);
  }

  function handleChangeTextSource(nextSource: ResearchTextSourceKey) {
    setSelectedTextSource(nextSource);
    setConfirmRawText(false);
    setResearchHighRiskConfirmed(false);
    setResearchError("");
    setResearchPreview(null);
    setHighRiskPrompt(null);
  }

  function handleChangeStandardType(nextType: ExportType) {
    setExportType(nextType);
    // Synchronously clear high-risk confirmation, errors, preview, and unsupported parameters
    setHighRiskConfirmed(false);
    setStandardError("");
    setStandardPreview(null);
    setHighRiskPrompt(null);
    if (!STUDY_BATCH_SUPPORTED_TYPES.has(nextType)) {
      setStandardStudyBatch("");
    }
    if (["cards", "codebook", "raw_wide", "long"].includes(nextType)) {
      setUserId("");
    }
    if (nextType !== "records") {
      setModuleType("");
    }
    if (["cards", "codebook"].includes(nextType)) {
      setDateFrom("");
      setDateTo("");
      setStandardDatePreset("all");
      setStandardAudience("all");
    }
    if (standardFormat === "codebook" && (!CODEBOOK_APPLICABLE_TYPES.has(nextType) || nextType === "codebook")) {
      setStandardFormat("csv_bom");
    }
  }

  const researchExportParams = useMemo<ResearchExportParams>(
    () => ({
      type: researchType,
      limit: researchLimit,
      format: researchFormat,
      missing_value: researchMissingValue,
      audience: researchAudience,
      // Explicitly omitted: backend rejects study_batch on all 4 research export tables.
      study_batch: undefined,
      research_ethics_purpose: researchEthicsPurpose.trim(),
      user_id: researchUserId.trim() || undefined,
      date_from: researchDateFrom || undefined,
      date_to: researchDateTo || undefined,
      worksheet_id:
        activeResearchMeta.scaleMode === "one" || activeResearchMeta.scaleMode === "optional"
          ? selectedWorksheetId.trim() || undefined
          : undefined,
      worksheet_ids:
        activeResearchMeta.scaleMode === "multi" && selectedWorksheetIds.length > 0
          ? selectedWorksheetIds
          : undefined,
      source: researchType === "texts" ? selectedTextSource : undefined,
      confirm_high_risk: researchHighRiskConfirmed || undefined,
      confirm_raw_text: researchType === "texts" ? confirmRawText : undefined,
      confirm_text_export: researchType === "texts" ? confirmRawText : undefined,
    }),
    [
      activeResearchMeta.scaleMode,
      confirmRawText,
      researchAudience,
      researchDateFrom,
      researchDateTo,
      researchEthicsPurpose,
      researchFormat,
      researchHighRiskConfirmed,
      researchLimit,
      researchMissingValue,
      researchType,
      researchUserId,
      selectedTextSource,
      selectedWorksheetId,
      selectedWorksheetIds,
    ],
  );

  function buildStandardParams(): ResearchExportParams {
    return {
      type: exportType,
      format: standardFormat,
      missing_value: standardMissingValue,
      audience: canFilterByDate ? standardAudience : "all",
      study_batch: canFilterByBatch ? standardStudyBatch.trim() || undefined : undefined,
      limit: standardLimit,
      research_ethics_purpose: standardEthicsPurpose.trim(),
      user_id: canFilterByUser ? userId.trim() || undefined : undefined,
      module_type: canFilterByModule ? moduleType.trim() || undefined : undefined,
      date_from: canFilterByDate ? dateFrom || undefined : undefined,
      date_to: canFilterByDate ? dateTo || undefined : undefined,
      confirm_high_risk: highRiskConfirmed || undefined,
    };
  }

  function toggleMultiWorksheet(worksheetId: string) {
    setSelectedWorksheetIds((current) =>
      current.includes(worksheetId)
        ? current.filter((item) => item !== worksheetId)
        : [...current, worksheetId],
    );
  }

  function applyResearchDatePreset(preset: Exclude<DatePresetKey, "custom">) {
    const { from, to } = computePresetRange(preset);
    setResearchDatePreset(preset);
    setResearchDateFrom(from);
    setResearchDateTo(to);
  }

  function applyStandardDatePreset(preset: Exclude<DatePresetKey, "custom">) {
    const { from, to } = computePresetRange(preset);
    setStandardDatePreset(preset);
    setDateFrom(from);
    setDateTo(to);
  }

  function validateResearchExport(): string | null {
    const dateRangeError = validateDateRange(researchDateFrom, researchDateTo);
    if (dateRangeError) return dateRangeError;
    if (!researchEthicsPurpose.trim()) {
      setResearchPurposeError("请先填写本次导出的伦理与研究用途说明（将同步写入导出审计日志）。");
      return "请先填写「伦理与研究用途说明」，所有研究导出均需记录用途。";
    }
    setResearchPurposeError("");
    if (researchType === "assessment_wide" && !selectedWorksheetId.trim()) {
      return "导出单量表逐题宽表前，请先选择一份量表。";
    }
    if (researchType === "texts" && !confirmRawText) {
      return "请先勾选脱敏自由文本导出二次确认框后再继续。";
    }
    return null;
  }

  function validateStandardExport(): string | null {
    const dateRangeError = canFilterByDate ? validateDateRange(dateFrom, dateTo) : null;
    if (dateRangeError) return dateRangeError;
    if (!standardEthicsPurpose.trim()) {
      setStandardPurposeError("请先填写本次导出的伦理与研究用途说明（将同步写入导出审计日志）。");
      return "请先填写「伦理与研究用途说明」后再执行预览或下载。";
    }
    setStandardPurposeError("");
    return null;
  }

  async function executeExportAction(
    targetTab: "research" | "standard",
    mode: "preview" | "download",
    params: ResearchExportParams,
  ) {
    const isResearch = targetTab === "research";
    if (isResearch) {
      setResearchError("");
      setResearchLoading(true);
    } else {
      setStandardError("");
      setStandardLoading(true);
    }

    try {
      const result =
        mode === "download"
          ? await exportWorkbenchApi.downloadExport(params)
          : await exportWorkbenchApi.previewExport(params);
      const maskSensitive = !(isResearch && params.type === "texts");
      const previewData = buildStructuredPreview(result, maskSensitive);
      if (isResearch) {
        setResearchPreview(previewData);
      } else {
        setStandardPreview(previewData);
      }
      setHighRiskPrompt(null);
      notify(
        mode === "download"
          ? `已下载 ${result.filename}（共 ${result.rowCount.toLocaleString()} 行，用途已写入审计）。`
          : result.rowCount > 0
            ? `预览已加载，共命中 ${result.rowCount.toLocaleString()} 行（展示前 ${previewData.rows.length} 行）。`
            : "当前筛选条件下暂无可导出的数据行。",
        "success",
      );
      triggerHistoryReload();
    } catch (error) {
      if (
        error instanceof DomainApiError &&
        error.status === 409 &&
        error.code === "high_risk_export_confirmation_required" &&
        !params.confirm_high_risk
      ) {
        const exportLabel =
          params.type === "texts"
            ? `${EXPORT_TYPE_LABELS[params.type] || params.type}（${
                RESEARCH_TEXT_SOURCES.find((s) => s.id === params.source)?.label || params.source || "原文"
              }）`
            : EXPORT_TYPE_LABELS[params.type] || params.type;
        setHighRiskPrompt({
          targetTab,
          mode,
          exportTypeLabel: exportLabel,
          message:
            error.message ||
            "本次导出范围包含高风险或需复核记录，请二次确认已获授权后再继续导出。",
          frozenParams: { ...params, confirm_high_risk: true },
        });
        return;
      }

      setHighRiskPrompt(null);
      const structured = classifyError(
        error,
        mode === "download"
          ? "文件下载失败，请检查账号权限或筛选参数后重试。"
          : "结构化预览读取失败，请检查账号权限或筛选参数后重试。",
      );

      if (structured.status === 401) {
        setAuthBannerError(structured);
      } else if (structured.status === 403) {
        void refreshCapabilities(false);
      } else if (structured.status === 409) {
        triggerHistoryReload();
      }

      if (isResearch) {
        setResearchError(structured.message);
      } else {
        setStandardError(structured.message);
      }
    } finally {
      if (isResearch) {
        setResearchLoading(false);
      } else {
        setStandardLoading(false);
      }
    }
  }

  async function previewResearchExport() {
    const validationError = validateResearchExport();
    if (validationError) {
      setResearchError(validationError);
      return;
    }
    await executeExportAction("research", "preview", researchExportParams);
  }

  async function saveResearchExport() {
    const validationError = validateResearchExport();
    if (validationError) {
      setResearchError(validationError);
      return;
    }
    await executeExportAction("research", "download", researchExportParams);
  }

  async function previewStandardExport() {
    const err = validateStandardExport();
    if (err) {
      setStandardError(err);
      return;
    }
    await executeExportAction("standard", "preview", buildStandardParams());
  }

  async function saveStandardExport() {
    const err = validateStandardExport();
    if (err) {
      setStandardError(err);
      return;
    }
    await executeExportAction("standard", "download", buildStandardParams());
  }

  async function handleConfirmHighRiskExport() {
    if (!highRiskPrompt) return;
    const current = highRiskPrompt;
    if (current.targetTab === "research") {
      setResearchHighRiskConfirmed(true);
    } else {
      setHighRiskConfirmed(true);
    }
    await executeExportAction(current.targetTab, current.mode, current.frozenParams);
  }

  function downloadTextSummaryJson() {
    if (!textSummary || textSummaryError) return;
    const jsonText = JSON.stringify(textSummary, null, 2);
    triggerBlobDownload(
      new Blob([jsonText], { type: "application/json; charset=utf-8" }),
      "safehome_text_analysis_summary.json",
    );
    notify("已下载脱敏聚合摘要文件 safehome_text_analysis_summary.json。", "success");
  }

  async function copyTextSummaryJson() {
    if (!textSummary || textSummaryError) return;
    const ok = await copyToClipboard(JSON.stringify(textSummary, null, 2));
    notify(ok ? "已复制聚合摘要 JSON 到剪贴板。" : "复制失败，请手动复制。", ok ? "success" : "error");
  }

  const summaryCards = useMemo(() => {
    if (!textSummary) return [];
    const keys = Object.keys(SUMMARY_MODULE_META);
    const items = textSummary.items || {};
    const extraKeys = Object.keys(items).filter((k) => !keys.includes(k));
    return [...keys, ...extraKeys].map((key) => {
      const meta = SUMMARY_MODULE_META[key] || {
        title: key,
        description: "脱敏离线聚合统计模块。",
        fallbackFile: `${key}.json`,
      };
      const raw = (items[key] || {}) as Record<string, unknown>;
      const available = Boolean(raw.available);
      const reasonCode = String(raw.reason || "");
      const filename = String(raw.filename || meta.fallbackFile);
      const recordCount =
        typeof raw.record_count === "number"
          ? raw.record_count
          : typeof raw.input_edge_count === "number"
            ? raw.input_edge_count
            : null;
      const unavailableInfo = describeSummaryUnavailable(reasonCode);
      return {
        key,
        title: meta.title,
        description: meta.description,
        available,
        badge: available ? "已通过校验" : unavailableInfo.badge,
        badgeTone: available ? ("wbPill--teal" as const) : unavailableInfo.tone,
        reasonText: available
          ? "已通过独立隐私闸门与去标识化校验，可导出脱敏聚合指标。"
          : unavailableInfo.detail,
        filename,
        recordCount,
      };
    });
  }, [textSummary]);

  const availableSummaryCount = useMemo(
    () => summaryCards.filter((card) => card.available).length,
    [summaryCards],
  );

  const totalHistory = exportHistory?.total_count ?? 0;
  const historyItems = exportHistory?.items || [];
  const historyHasMore = Boolean(exportHistory?.has_more);

  const tabOptions = useMemo<ReadonlyArray<WbSegmentedOption<ExportTabKey>>>(
    () => [
      { value: "research", label: "科研宽表与脱敏文本" },
      { value: "standard", label: "常规业务数据表", count: ADMIN_EXPORT_TYPES.length },
      {
        value: "summary",
        label: "离线聚合摘要",
        count: summaryCards.length ? availableSummaryCount : undefined,
      },
      {
        value: "history",
        label: "导出审计记录",
        count: exportHistory ? totalHistory : undefined,
      },
    ],
    [availableSummaryCount, exportHistory, summaryCards.length, totalHistory],
  );

  const exportBusy = researchLoading || standardLoading;

  function renderPermissionGateNotice() {
    if (capabilitiesError) {
      return (
        <section className="wbPane wbBenchPane" aria-label="权限核验异常提示">
          <div className="wbPaneHeader">
            <div>
              <h2>无法确认当前账号导出权限</h2>
              <p className="rdScopeFootnote">{capabilitiesError.message}</p>
            </div>
            <span className="wbPill wbPill--danger">权限核验失败</span>
          </div>
          <div className="wbActionRow">
            {capabilitiesError.status === 401 ? (
              <AppLink className="primaryButton" to="/login">
                前往重新登录
              </AppLink>
            ) : (
              <button
                type="button"
                className="primaryButton wbAutoBtn"
                onClick={() => void refreshCapabilities(false)}
              >
                重新核验导出权限
              </button>
            )}
            <button
              type="button"
              className="secondaryButton wbAutoBtn"
              onClick={() => handleSwitchMainTab("summary")}
            >
              查看离线聚合摘要
            </button>
          </div>
        </section>
      );
    }

    return (
      <section className="wbPane wbBenchPane" aria-label="研究成员导出范围说明">
        <div className="wbPaneHeader">
          <div>
            <h2>当前账号权限范围：聚合摘要与只读目录</h2>
            <p className="rdScopeFootnote">
              原始数据宽表与脱敏自由文本导出仅面向项目管理员开放；研究成员可导出经独立隐私闸门校验的离线聚合摘要，或前往在线分析任务查看合成基准产物。
            </p>
          </div>
          <span className="wbPill wbPill--neutral">
            当前角色：{capabilities?.formal_role === "supervisor" ? "督导" : "研究员"}
          </span>
        </div>
        <div className="wbActionRow">
          <AppLink className="secondaryButton" to="/research/analysis">
            前往在线分析任务（合成基准）
          </AppLink>
          <AppLink className="secondaryButton" to="/research/benchmarks">
            前往离线基准与群体网络
          </AppLink>
          <button
            type="button"
            className="wbTonalBtn wbAutoBtn"
            onClick={() => handleSwitchMainTab("summary")}
          >
            查看离线聚合摘要
          </button>
        </div>
      </section>
    );
  }

  return (
    <section className="dashboardShell exportPage" aria-label="研究数据导出">
      <PageHeader className="dashboardHeader">
        <div>
          <h1>研究数据导出</h1>
          <p className="summary">
            按研究分析需要导出量表宽表、逐题长表、常规结构化数据表或脱敏文本；每次预览与下载均须填写伦理用途并自动写入导出审计。
          </p>
        </div>
        <div className="dashboardActions">
          <AppLink className="secondaryButton" to="/dashboard">
            返回总览
          </AppLink>
          {capabilitiesLoading ? (
            <span className="wbPill wbPill--neutral">核验导出权限中...</span>
          ) : capabilitiesError ? (
            <span className="wbPill wbPill--danger">权限状态待核验</span>
          ) : (
            <span className={`wbPill ${canExportRawTables ? "wbPill--teal" : "wbPill--warn"}`}>
              {canExportRawTables ? "已开通完整研究导出" : "仅开放聚合摘要导出"}
            </span>
          )}
        </div>
      </PageHeader>

      {authBannerError ? (
        <div className="wbToast wbToast--error" role="alert">
          <div className="wbDetailBlock">
            <strong>登录会话已失效</strong>
            <p className="wbMutedNote">{authBannerError.message}</p>
            <div className="wbPillGroup">
              <AppLink className="primaryButton" to="/login">
                前往重新登录
              </AppLink>
            </div>
          </div>
        </div>
      ) : null}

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

      <div className="wbKpiStrip wbKpiStrip--4" aria-label="研究导出状态总览">
        <WbKpiCard
          label="导出权限范围"
          value={
            capabilitiesLoading
              ? "核验中"
              : capabilitiesError
                ? "核验失败"
                : canExportRawTables
                  ? "完整研究导出"
                  : "聚合摘要只读"
          }
          meta={
            capabilitiesError
              ? "请重新登录或重试核验"
              : capabilities?.formal_role
                ? `正式角色：${
                    capabilities.formal_role === "admin"
                      ? "项目管理员"
                      : capabilities.formal_role === "supervisor"
                        ? "督导"
                        : "研究员"
                  }`
                : "待确认账号角色"
          }
          tone={capabilitiesError ? "danger" : canExportRawTables ? "teal" : "warn"}
        />
        <WbKpiCard
          label="开放量表目录"
          value={researchCatalogLoading ? "..." : `${researchCatalog.length} 份`}
          meta={researchCatalogNote ? "目录读取异常，请刷新" : "可用于多量表并排与逐题宽表"}
          tone={researchCatalogNote ? "warn" : "default"}
          onClick={() => handleSwitchMainTab("research")}
          active={activeTab === "research"}
        />
        <WbKpiCard
          label="离线聚合摘要"
          value={
            textSummaryLoading
              ? "..."
              : textSummaryError
                ? "读取失败"
                : `${availableSummaryCount} / ${summaryCards.length}`
          }
          meta={
            textSummaryError
              ? "已锁定旧摘要下载，请重试"
              : "通过独立隐私闸门的可用模块"
          }
          tone={textSummaryError ? "danger" : availableSummaryCount > 0 ? "teal" : "warn"}
          onClick={() => handleSwitchMainTab("summary")}
          active={activeTab === "summary"}
        />
        <WbKpiCard
          label="导出审计记录"
          value={historyLoading && !exportHistory ? "..." : historyError ? "受限 / 失败" : totalHistory}
          meta={
            historyError
              ? historyError.status === 403
                ? "当前角色无审计读取权限"
                : "审计读取异常，请重试"
              : exportHistory?.latest_at
                ? `最近导出：${formatTime(exportHistory.latest_at)}`
                : "暂无导出审计记录"
          }
          tone={historyError ? "danger" : "default"}
          onClick={() => handleSwitchMainTab("history")}
          active={activeTab === "history"}
        />
      </div>

      <div className="wbToolbar wbToolbar--split">
        <WbSegmentedTabs
          options={tabOptions}
          value={activeTab}
          onChange={handleSwitchMainTab}
          ariaLabel="研究数据导出页签"
          layoutId="admin16-export-tabs"
        />
      </div>

      {activeTab === "research" ? (
        !capabilitiesLoading && !canExportRawTables ? (
          renderPermissionGateNotice()
        ) : (
          <div className="wbSplitLayout wbExportSplit">
            <section className="wbPane wbExportParamPane" aria-label="科研宽表参数设置">
              <div className="wbPaneHeader">
                <div>
                  <h2>科研宽表与脱敏文本导出</h2>
                  <p className="rdScopeFootnote">
                    适配 SPSS、R 与 Excel 统计分析，支持多格式、缺失值编码与时间人群筛选。
                  </p>
                </div>
                <button
                  className="secondaryButton wbCompactBtn"
                  type="button"
                  onClick={() => void refreshResearchCatalog()}
                  disabled={researchCatalogLoading}
                >
                  {researchCatalogLoading ? "刷新中..." : "刷新量表目录"}
                </button>
              </div>

              <label className="wbFormField">
                科研表类型
                <select
                  value={researchType}
                  onChange={(event) =>
                    handleChangeResearchType(event.target.value as ResearchWideExportType)
                  }
                >
                  {RESEARCH_WIDE_TYPES.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.label}
                    </option>
                  ))}
                </select>
              </label>
              <p className="wbMuted" style={{ margin: 0 }}>
                {activeResearchMeta.note}
              </p>

              {activeResearchMeta.scaleMode === "one" ||
              activeResearchMeta.scaleMode === "optional" ? (
                <label className="wbFormField">
                  {activeResearchMeta.scaleMode === "one"
                    ? "选择量表（必选）"
                    : "筛选量表（可选，留空为全部）"}
                  <select
                    value={selectedWorksheetId}
                    onChange={(event) => setSelectedWorksheetId(event.target.value)}
                  >
                    <option value="">
                      {activeResearchMeta.scaleMode === "one" ? "请选择一份量表" : "全部量表"}
                    </option>
                    {researchCatalog.map((item) => (
                      <option key={item.id} value={item.id}>
                        {formatScaleOptionLabel(item)}
                      </option>
                    ))}
                  </select>
                </label>
              ) : null}

              {activeResearchMeta.scaleMode === "multi" ? (
                <div className="wbScalePickerBox" aria-label="勾选并排导出的量表">
                  <div className="wbScalePickerHeader">
                    <div>
                      <strong>勾选需要并排导出的量表</strong>
                      <span className="wbMuted">（不勾选默认全部开放量表）</span>
                    </div>
                    <span className="wbPill wbPill--teal wbTabular">
                      已选 {selectedWorksheetIds.length} / {researchCatalog.length} 份
                    </span>
                  </div>
                  <div className="wbScalePickerTools">
                    <div className="wbSearchBox wbScaleSearch">
                      <input
                        ref={scaleSearchInputRef}
                        value={scaleSearch}
                        onChange={(event) => setScaleSearch(event.target.value)}
                        placeholder="按 / 搜索量表名称或国际简称（如 AAQ-II / PHQ-9）..."
                        aria-label="搜索量表"
                      />
                      {scaleSearch ? (
                        <button
                          type="button"
                          className="wbSearchClear"
                          aria-label="清空量表搜索"
                          onClick={() => setScaleSearch("")}
                        >
                          ×
                        </button>
                      ) : null}
                    </div>
                    <div className="wbActionRow">
                      <button
                        type="button"
                        className="wbGhostBtn wbCompactBtn"
                        onClick={() =>
                          setSelectedWorksheetIds((prev) =>
                            Array.from(new Set([...prev, ...filteredScales.map((i) => i.id)])),
                          )
                        }
                      >
                        全选当前
                      </button>
                      <button
                        type="button"
                        className="wbGhostBtn wbCompactBtn"
                        onClick={() => setSelectedWorksheetIds([])}
                        disabled={selectedWorksheetIds.length === 0}
                      >
                        清空
                      </button>
                    </div>
                  </div>
                  {filteredScales.length ? (
                    <div className="wbScaleScrollGrid">
                      {filteredScales.map((item) => {
                        const checked = selectedWorksheetIds.includes(item.id);
                        return (
                          <label
                            key={item.id}
                            className={`wbScaleItemRow ${checked ? "isChecked" : ""}`}
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggleMultiWorksheet(item.id)}
                            />
                            <span className="wbScaleItemTitle">
                              {cleanScaleGridTitle(item.title)}
                            </span>
                            <span className="wbScaleItemCount wbTabular">
                              {item.question_count} 题
                            </span>
                          </label>
                        );
                      })}
                    </div>
                  ) : (
                    <p className="wbMuted" style={{ margin: 0 }}>
                      {researchCatalogNote || "未找到匹配量表，清空关键词可查看全部开放量表。"}
                    </p>
                  )}
                </div>
              ) : null}

              {researchType === "texts" ? (
                <label className="wbFormField">
                  脱敏文本来源
                  <select
                    value={selectedTextSource}
                    onChange={(event) =>
                      handleChangeTextSource(event.target.value as ResearchTextSourceKey)
                    }
                  >
                    {RESEARCH_TEXT_SOURCES.map((source) => (
                      <option key={source.id} value={source.id}>
                        {source.label} — {source.description}
                      </option>
                    ))}
                  </select>
                </label>
              ) : null}

              <div className="wbDetailBlock">
                <div className="wbFieldHeader">
                  <span>时间区间筛选</span>
                  <div className="wbFilterChipRow">
                    {(
                      [
                        ["7d", "近 7 天"],
                        ["30d", "近 30 天"],
                        ["semester", "本学期"],
                        ["all", "全部时间"],
                      ] as const
                    ).map(([key, label]) => (
                      <button
                        key={key}
                        type="button"
                        className={`wbFilterChip ${researchDatePreset === key ? "isActive" : ""}`}
                        onClick={() => applyResearchDatePreset(key)}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="wbEditorGrid2">
                  <label className="wbFormField">
                    开始日期
                    <input
                      type="date"
                      value={researchDateFrom}
                      onChange={(event) => {
                        setResearchDateFrom(event.target.value);
                        setResearchDatePreset("custom");
                      }}
                    />
                  </label>
                  <label className="wbFormField">
                    结束日期
                    <input
                      type="date"
                      value={researchDateTo}
                      onChange={(event) => {
                        setResearchDateTo(event.target.value);
                        setResearchDatePreset("custom");
                      }}
                    />
                  </label>
                </div>
              </div>

              <div className="wbEditorGrid2">
                <label className="wbFormField">
                  人群筛选
                  <select
                    value={researchAudience}
                    onChange={(event) =>
                      setResearchAudience(event.target.value as ResearchExportAudience)
                    }
                  >
                    {AUDIENCE_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="wbFormField">
                  文件格式
                  <select
                    value={researchFormat}
                    onChange={(event) =>
                      setResearchFormat(
                        event.target.value as Exclude<ResearchExportFormat, "codebook">,
                      )
                    }
                  >
                    {BASE_FORMAT_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              <div className="wbEditorGrid2">
                <label className="wbFormField">
                  缺失值编码
                  <select
                    value={researchMissingValue}
                    onChange={(event) =>
                      setResearchMissingValue(event.target.value as ResearchMissingValue)
                    }
                  >
                    {MISSING_VALUE_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="wbFormField">
                  导出上限（{activeResearchMeta.unit}）
                  <select
                    value={String(researchLimit)}
                    onChange={(event) =>
                      setResearchLimit(
                        event.target.value === "all" ? "all" : Number(event.target.value),
                      )
                    }
                  >
                    <option value="1000">最多 1,000 {activeResearchMeta.unit}</option>
                    <option value="5000">最多 5,000 {activeResearchMeta.unit}</option>
                    <option value="all">
                      大批量导出（最多 {EXPORT_ALL_ROW_CAP.toLocaleString()} {activeResearchMeta.unit}）
                    </option>
                  </select>
                </label>
              </div>

              <label className="wbFormField">
                按指定参与者编号筛选（可选）
                <input
                  type="text"
                  value={researchUserId}
                  onChange={(event) => setResearchUserId(event.target.value)}
                  placeholder="留空则导出全部授权参与者"
                />
              </label>

              <div className="wbDetailBlock">
                <label className="wbFormField" htmlFor="research-ethics-purpose">
                  <span className="wbFieldHeader">
                    <span>伦理与研究用途说明（必填，写入审计）</span>
                    <span className="wbCharCount">{researchEthicsPurpose.trim().length} / 300</span>
                  </span>
                  <input
                    id="research-ethics-purpose"
                    type="text"
                    maxLength={300}
                    value={researchEthicsPurpose}
                    onChange={(event) => {
                      setResearchEthicsPurpose(event.target.value);
                      if (event.target.value.trim()) setResearchPurposeError("");
                    }}
                    placeholder="例如：2026 秋季试点阶段性统计分析，仅内部加密环境使用"
                    aria-invalid={Boolean(researchPurposeError)}
                  />
                </label>
                {researchPurposeError ? (
                  <p className="wbFieldError" role="alert">
                    {researchPurposeError}
                  </p>
                ) : null}
                <div className="wbTemplateBar">
                  {PURPOSE_TEMPLATES.map((tpl) => (
                    <button
                      key={tpl}
                      type="button"
                      className="wbTemplateBtn"
                      onClick={() => {
                        setResearchEthicsPurpose(tpl);
                        setResearchPurposeError("");
                      }}
                    >
                      {tpl}
                    </button>
                  ))}
                </div>
              </div>

              {researchType === "texts" ? (
                <label className="wbInlineCheckRow">
                  <input
                    type="checkbox"
                    checked={confirmRawText}
                    onChange={(event) => setConfirmRawText(event.target.checked)}
                  />
                  <span>
                    确认本次导出包含脱敏自由文本（人名与校名需人工复核），仅用于已授权研究且用后清理。
                  </span>
                </label>
              ) : null}

              {researchSupportsHighRisk ? (
                <label className="wbInlineCheckRow">
                  <input
                    type="checkbox"
                    checked={researchHighRiskConfirmed}
                    onChange={(event) => setResearchHighRiskConfirmed(event.target.checked)}
                  />
                  <span>
                    高风险记录二次确认（日记或练习感想命中高风险标记时须确认；未勾选将弹窗提示复核）
                  </span>
                </label>
              ) : null}

              {researchError ? (
                <div className="wbToast wbToast--error" role="alert">
                  <span>{researchError}</span>
                </div>
              ) : null}

              <div className="wbActionRow">
                <button
                  className="secondaryButton wbAutoBtn"
                  type="button"
                  onClick={() => void previewResearchExport()}
                  disabled={exportBusy}
                >
                  {researchLoading ? "读取中..." : "预览结构表格"}
                </button>
                <button
                  className="primaryButton wbAutoBtn"
                  type="button"
                  onClick={() => void saveResearchExport()}
                  disabled={exportBusy}
                >
                  下载 {formatFormatBadge(researchFormat)} 文件
                </button>
              </div>
            </section>

            <section className="wbPane wbExportPreviewPane" aria-label="科研导出预览与口径">
              <div className="wbPaneHeader">
                <div>
                  <h2>预览与脱敏口径</h2>
                  <p className="rdScopeFootnote">确认表头、脱敏遮蔽状态与伦理用途后再下载文件。</p>
                </div>
                <span className="wbPill wbPill--teal">{formatFormatBadge(researchFormat)}</span>
              </div>

              <div className="wbDetailKvList">
                <div className="wbDetailKvRow">
                  <span className="wbDetailKvLabel">导出类型</span>
                  <span className="wbDetailKvValue">{activeResearchMeta.label}</span>
                </div>
                <div className="wbDetailKvRow">
                  <span className="wbDetailKvLabel">日期与人群</span>
                  <span className="wbDetailKvValue wbTabular">
                    {researchDateFrom || researchDateTo
                      ? `${researchDateFrom || "不限"} 至 ${researchDateTo || "不限"}`
                      : "全部时间"}
                    {" | "}
                    {AUDIENCE_OPTIONS.find((item) => item.value === researchAudience)?.label}
                  </span>
                </div>
                <div className="wbDetailKvRow">
                  <span className="wbDetailKvLabel">统计编码口径</span>
                  <span className="wbDetailKvValue">
                    缺失值：{MISSING_VALUE_OPTIONS.find((i) => i.value === researchMissingValue)?.label}
                    {" | "}上限：
                    {researchLimit === "all"
                      ? `最多 ${EXPORT_ALL_ROW_CAP.toLocaleString()} ${activeResearchMeta.unit}`
                      : `最多 ${researchLimit.toLocaleString()} ${activeResearchMeta.unit}`}
                  </span>
                </div>
                <div className="wbDetailKvRow">
                  <span className="wbDetailKvLabel">隐私脱敏口径</span>
                  <span className="wbDetailKvValue">
                    {researchType === "texts"
                      ? "自动遮盖手机号、邮箱、证件号与 IP，人名校名需人工二次核查，命中高风险记录将强制二次确认"
                      : "默认匿名化编号，不含自由文本原文"}
                  </span>
                </div>
              </div>

              <div className="wbDetailBlock">
                <h3 className="wbDetailBlockTitle">结构化脱敏预览</h3>
                <StructuredExportPreview
                  preview={researchPreview}
                  loading={researchLoading}
                  emptyHint="填写伦理用途后点击「预览结构表格」，可核对字段列、样本值与脱敏隐藏徽章。"
                />
              </div>
            </section>
          </div>
        )
      ) : null}

      {activeTab === "standard" ? (
        !capabilitiesLoading && !canExportRawTables ? (
          renderPermissionGateNotice()
        ) : (
          <div className="wbSplitLayout wbExportSplit">
            <section className="wbPane wbExportParamPane" aria-label="常规业务数据表设置">
              <div className="wbPaneHeader">
                <div>
                  <h2>常规业务数据表导出</h2>
                  <p className="rdScopeFootnote">
                    按模块与可选日期区间导出 {ADMIN_EXPORT_TYPES.length} 类常规结构化数据表或变量词典。
                  </p>
                </div>
                <span className="wbPill wbPill--neutral wbTabular">
                  共 {ADMIN_EXPORT_TYPES.length} 类
                </span>
              </div>

              <label className="wbFormField">
                数据表类型
                <select
                  value={exportType}
                  onChange={(event) => handleChangeStandardType(event.target.value as ExportType)}
                >
                  {ADMIN_EXPORT_TYPES.map((type) => (
                    <option key={type} value={type}>
                      {EXPORT_TYPE_LABELS[type] || type}
                    </option>
                  ))}
                </select>
              </label>
              <p className="wbMuted" style={{ margin: 0 }}>
                {selectedNote}
              </p>

              {canFilterByDate ? (
                <div className="wbDetailBlock">
                  <div className="wbFieldHeader">
                    <span>时间区间筛选</span>
                    <div className="wbFilterChipRow">
                      {(
                        [
                          ["7d", "近 7 天"],
                          ["30d", "近 30 天"],
                          ["semester", "本学期"],
                          ["all", "全部时间"],
                        ] as const
                      ).map(([key, label]) => (
                        <button
                          key={key}
                          type="button"
                          className={`wbFilterChip ${standardDatePreset === key ? "isActive" : ""}`}
                          onClick={() => applyStandardDatePreset(key)}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="wbEditorGrid2">
                    <label className="wbFormField">
                      开始日期
                      <input
                        type="date"
                        value={dateFrom}
                        onChange={(event) => {
                          setDateFrom(event.target.value);
                          setStandardDatePreset("custom");
                        }}
                      />
                    </label>
                    <label className="wbFormField">
                      结束日期
                      <input
                        type="date"
                        value={dateTo}
                        onChange={(event) => {
                          setDateTo(event.target.value);
                          setStandardDatePreset("custom");
                        }}
                      />
                    </label>
                  </div>
                </div>
              ) : null}

              <div className="wbEditorGrid2">
                <label className="wbFormField">
                  人群筛选
                  <select
                    value={canFilterByDate ? standardAudience : "all"}
                    disabled={!canFilterByDate}
                    onChange={(event) =>
                      setStandardAudience(event.target.value as ResearchExportAudience)
                    }
                  >
                    {AUDIENCE_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="wbFormField">
                  授权批次（{canFilterByBatch ? "可选" : "当前表不支持"}）
                  <input
                    type="text"
                    value={canFilterByBatch ? standardStudyBatch : ""}
                    disabled={!canFilterByBatch}
                    onChange={(event) => setStandardStudyBatch(event.target.value)}
                    placeholder={
                      canFilterByBatch ? "例如：2026-autumn-pilot" : "仅家长双量表支持批次筛选"
                    }
                  />
                </label>
              </div>

              <label className="wbFormField">
                文件格式
                <select
                  value={standardFormat}
                  onChange={(event) =>
                    setStandardFormat(event.target.value as ResearchExportFormat)
                  }
                >
                  {standardFormatOptions.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </label>

              {standardSupportsCodebook ? (
                <p className="rdScopeFootnote" style={{ margin: 0 }}>
                  词典范围说明：变量词典仅覆盖「家长双量表（SCS / IUS）」与「学生画像」量表题项与维度定义。
                </p>
              ) : null}

              <div className="wbEditorGrid2">
                <label className="wbFormField">
                  缺失值编码
                  <select
                    value={standardMissingValue}
                    onChange={(event) =>
                      setStandardMissingValue(event.target.value as ResearchMissingValue)
                    }
                  >
                    {MISSING_VALUE_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="wbFormField">
                  导出上限
                  <select
                    value={String(standardLimit)}
                    onChange={(event) =>
                      setStandardLimit(
                        event.target.value === "all" ? "all" : Number(event.target.value),
                      )
                    }
                  >
                    <option value="1000">最多 1,000 行</option>
                    <option value="5000">最多 5,000 行</option>
                    <option value="all">
                      大批量导出（最多 {EXPORT_ALL_ROW_CAP.toLocaleString()} 行）
                    </option>
                  </select>
                </label>
              </div>

              <label className="wbFormField">
                按参与者编号筛选（可选）
                <input
                  type="text"
                  value={canFilterByUser ? userId : ""}
                  disabled={!canFilterByUser}
                  onChange={(event) => setUserId(event.target.value)}
                  placeholder={canFilterByUser ? "留空则导出全部授权记录" : "当前类型不按参与者筛选"}
                />
              </label>

              {canFilterByModule ? (
                <label className="wbFormField">
                  模块类型筛选（可选）
                  <input
                    type="text"
                    value={moduleType}
                    onChange={(event) => setModuleType(event.target.value)}
                    placeholder="例如：student_profile"
                  />
                </label>
              ) : null}

              <div className="wbDetailBlock">
                <label className="wbFormField" htmlFor="standard-ethics-purpose">
                  <span className="wbFieldHeader">
                    <span>伦理与研究用途说明（必填，写入审计）</span>
                    <span className="wbCharCount">{standardEthicsPurpose.trim().length} / 300</span>
                  </span>
                  <input
                    id="standard-ethics-purpose"
                    type="text"
                    maxLength={300}
                    value={standardEthicsPurpose}
                    onChange={(event) => {
                      setStandardEthicsPurpose(event.target.value);
                      if (event.target.value.trim()) setStandardPurposeError("");
                    }}
                    placeholder="填写本次业务表导出的研究与审计用途"
                    aria-invalid={Boolean(standardPurposeError)}
                  />
                </label>
                {standardPurposeError ? (
                  <p className="wbFieldError" role="alert">
                    {standardPurposeError}
                  </p>
                ) : null}
                <div className="wbTemplateBar">
                  {PURPOSE_TEMPLATES.slice(0, 2).map((tpl) => (
                    <button
                      key={tpl}
                      type="button"
                      className="wbTemplateBtn"
                      onClick={() => {
                        setStandardEthicsPurpose(tpl);
                        setStandardPurposeError("");
                      }}
                    >
                      {tpl}
                    </button>
                  ))}
                </div>
              </div>

              {standardSupportsHighRisk ? (
                <label className="wbInlineCheckRow">
                  <input
                    type="checkbox"
                    checked={highRiskConfirmed}
                    onChange={(event) => setHighRiskConfirmed(event.target.checked)}
                  />
                  <span>
                    高风险记录二次确认（当导出结果命中高风险或需复核标记时须确认；未勾选将在命中时弹出二次确认框）
                  </span>
                </label>
              ) : null}

              {standardError ? (
                <div className="wbToast wbToast--error" role="alert">
                  <span>{standardError}</span>
                </div>
              ) : null}

              <div className="wbActionRow">
                <button
                  className="secondaryButton wbAutoBtn"
                  type="button"
                  onClick={() => void previewStandardExport()}
                  disabled={exportBusy}
                >
                  {standardLoading ? "读取中..." : "预览结构表格"}
                </button>
                <button
                  className="primaryButton wbAutoBtn"
                  type="button"
                  onClick={() => void saveStandardExport()}
                  disabled={exportBusy}
                >
                  下载 {formatFormatBadge(standardFormat)} 文件
                </button>
              </div>
            </section>

            <section className="wbPane wbExportPreviewPane" aria-label="常规导出预览">
              <div className="wbPaneHeader">
                <div>
                  <h2>数据表结构预览</h2>
                  <p className="rdScopeFootnote">敏感自由文本字段在预览中自动以徽章隐藏。</p>
                </div>
                <span className="wbPill wbPill--teal">
                  {EXPORT_TYPE_LABELS[exportType] || exportType}
                </span>
              </div>

              <div className="wbDetailKvList">
                <div className="wbDetailKvRow">
                  <span className="wbDetailKvLabel">数据表</span>
                  <span className="wbDetailKvValue">{EXPORT_TYPE_LABELS[exportType] || exportType}</span>
                </div>
                <div className="wbDetailKvRow">
                  <span className="wbDetailKvLabel">筛选口径</span>
                  <span className="wbDetailKvValue wbTabular">
                    {canFilterByDate && (dateFrom || dateTo)
                      ? `${dateFrom || "不限"} 至 ${dateTo || "不限"}`
                      : "全部时间"}
                    {" | "}
                    {AUDIENCE_OPTIONS.find((item) => item.value === (canFilterByDate ? standardAudience : "all"))?.label}
                    {canFilterByBatch && standardStudyBatch.trim()
                      ? ` | 批次 ${standardStudyBatch.trim()}`
                      : ""}
                  </span>
                </div>
                <div className="wbDetailKvRow">
                  <span className="wbDetailKvLabel">导出上限</span>
                  <span className="wbDetailKvValue wbTabular">
                    {standardLimit === "all"
                      ? `最多 ${EXPORT_ALL_ROW_CAP.toLocaleString()} 行（服务端单次上限）`
                      : `最多 ${standardLimit.toLocaleString()} 行`}
                  </span>
                </div>
                <div className="wbDetailKvRow">
                  <span className="wbDetailKvLabel">说明</span>
                  <span className="wbDetailKvValue">{selectedNote}</span>
                </div>
              </div>

              <div className="wbDetailBlock">
                <h3 className="wbDetailBlockTitle">前 8 行脱敏预览</h3>
                <StructuredExportPreview
                  preview={standardPreview}
                  loading={standardLoading}
                  emptyHint="填写伦理用途后点击「预览结构表格」查看字段结构；自由文本字段自动标记为 [已隐藏]。"
                />
              </div>
            </section>
          </div>
        )
      ) : null}

      {activeTab === "summary" ? (
        <section className="wbPane wbBenchPane" aria-label="脱敏离线文本分析聚合摘要导出">
          <div className="wbPaneHeader">
            <div>
              <h2>脱敏离线文本分析聚合摘要</h2>
              <p className="rdScopeFootnote">
                面向全部授权研究成员，仅含经独立隐私闸门校验的去标识化离线汇总，不含任何个人或自由文本原文。
              </p>
            </div>
            <div className="wbActionRow">
              <button
                className="secondaryButton wbAutoBtn"
                type="button"
                onClick={() => void refreshTextSummary(true)}
                disabled={textSummaryLoading}
              >
                {textSummaryLoading ? "读取中..." : "刷新聚合摘要"}
              </button>
              <button
                className="primaryButton wbAutoBtn"
                type="button"
                onClick={downloadTextSummaryJson}
                disabled={!textSummary || Boolean(textSummaryError) || textSummaryLoading}
              >
                导出聚合摘要 JSON
              </button>
            </div>
          </div>

          {textSummaryError ? (
            <div className="wbToast wbToast--error" role="alert">
              <div className="wbDetailBlock">
                <strong>
                  {textSummaryError.status === 401
                    ? "登录会话已失效"
                    : textSummaryError.status === 403
                      ? "离线聚合摘要权限边界"
                      : "离线聚合摘要刷新失败（已禁用旧缓存下载）"}
                </strong>
                <p className="wbMutedNote">{textSummaryError.message}</p>
                <div className="wbPillGroup">
                  {textSummaryError.status === 401 ? (
                    <AppLink className="primaryButton" to="/login">
                      前往重新登录
                    </AppLink>
                  ) : (
                    <button
                      type="button"
                      className="secondaryButton"
                      onClick={() => void refreshTextSummary(true)}
                    >
                      重试读取摘要
                    </button>
                  )}
                </div>
              </div>
            </div>
          ) : null}

          {textSummaryLoading && !textSummary ? (
            <div className="wbEmptyPane wbEmptyPane--compact">
              <p>正在读取离线聚合摘要状态...</p>
            </div>
          ) : textSummary ? (
            <>
              <div className="wbSummaryCardGrid" aria-label="离线聚合模块状态">
                {summaryCards.map((card) => (
                  <article key={card.key} className="wbSummaryModuleCard">
                    <div className="wbBenchSubCardTop">
                      <h3>{card.title}</h3>
                      <span className={`wbPill ${card.badgeTone}`}>{card.badge}</span>
                    </div>
                    <p className="wbMuted" style={{ margin: 0, fontSize: "13px" }}>
                      {card.description}
                    </p>
                    <p style={{ margin: 0, fontSize: "13px", lineHeight: 1.55 }}>{card.reasonText}</p>
                    <div className="wbSummaryModuleFoot">
                      <span className="wbMono wbMuted">{card.filename}</span>
                      {card.available && card.recordCount !== null ? (
                        <span className="wbPill wbPill--neutral wbTabular">
                          记录 {card.recordCount.toLocaleString()} 条
                        </span>
                      ) : null}
                    </div>
                  </article>
                ))}
              </div>

              <p className="rdScopeFootnote" style={{ marginTop: "8px" }}>
                边界说明：离线聚合摘要由受控离线脚本产生；在线分析工作台仅支持项目自有合成样本演示，不直接生成此处真实离线摘要。
              </p>

              <details className="wbSourceDetails">
                <summary>查看原始聚合摘要 JSON（脱敏只读）</summary>
                <div className="wbDetailStack" style={{ marginTop: "10px" }}>
                  <div className="wbActionRow">
                    <button
                      type="button"
                      className="secondaryButton wbCompactBtn"
                      onClick={() => void copyTextSummaryJson()}
                    >
                      一键复制 JSON
                    </button>
                  </div>
                  <pre className="wbJsonPre">{JSON.stringify(textSummary, null, 2)}</pre>
                </div>
              </details>
            </>
          ) : null}
        </section>
      ) : null}

      {activeTab === "history" ? (
        <section className="wbPane wbBenchPane" aria-label="导出审计记录">
          <div className="wbPaneHeader">
            <div>
              <h2>导出审计记录</h2>
              <p className="rdScopeFootnote">
                展示受控范围的导出时间、数据类型、操作人角色、导出条数与风险标记，支持按类型与表代码分页检索。
              </p>
            </div>
            <span className="wbPill wbPill--neutral wbTabular">累计 {totalHistory} 次</span>
          </div>

          <div className="wbToolbar wbToolbar--split">
            <div className="wbToolbarGroup">
              <select
                className="wbSelect"
                aria-label="按导出类型筛选"
                value={historyTypeFilter}
                onChange={(event) => {
                  setHistoryTypeFilter(event.target.value);
                  setHistoryPage(1);
                }}
              >
                <option value="">全部数据类型</option>
                {Object.entries(EXPORT_TYPE_LABELS).map(([key, label]) => (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ))}
              </select>

              <form
                className="wbInlineSearchForm"
                onSubmit={(event) => {
                  event.preventDefault();
                  setHistoryPage(1);
                  setHistorySearchQuery(historySearchDraft.trim().slice(0, MAX_HISTORY_SEARCH_LEN));
                }}
              >
                <div className="wbSearchBox">
                  <input
                    ref={historySearchInputRef}
                    maxLength={MAX_HISTORY_SEARCH_LEN}
                    value={historySearchDraft}
                    onChange={(event) => setHistorySearchDraft(event.target.value)}
                    placeholder="按 / 检索导出表代码（如 diaries / texts）..."
                    aria-label="检索导出表类型代码"
                  />
                  {historySearchDraft ? (
                    <button
                      type="button"
                      className="wbSearchClear"
                      aria-label="清空搜索"
                      onClick={() => {
                        setHistorySearchDraft("");
                        setHistorySearchQuery("");
                        setHistoryPage(1);
                      }}
                    >
                      ×
                    </button>
                  ) : null}
                </div>
                <button type="submit" className="secondaryButton wbCompactBtn">
                  检索
                </button>
              </form>
            </div>

            <div className="wbToolbarGroup">
              <select
                className="wbSelect"
                aria-label="每页显示条数"
                value={historyLimit}
                onChange={(event) => {
                  setHistoryLimit(Number(event.target.value));
                  setHistoryPage(1);
                }}
              >
                <option value={10}>每页 10 条</option>
                <option value={20}>每页 20 条</option>
                <option value={50}>每页 50 条</option>
              </select>
              <button
                type="button"
                className="secondaryButton wbCompactBtn"
                disabled={historyLoading}
                onClick={triggerHistoryReload}
              >
                {historyLoading ? "刷新中..." : "刷新"}
              </button>
            </div>
          </div>

          {historyError ? (
            <div className="wbToast wbToast--error" role="alert">
              <div className="wbDetailBlock">
                <strong>
                  {historyError.status === 401
                    ? "登录会话已失效"
                    : historyError.status === 403
                      ? "导出审计记录权限边界"
                      : "导出审计记录读取失败"}
                </strong>
                <p className="wbMutedNote">{historyError.message}</p>
                <div className="wbPillGroup">
                  {historyError.status === 401 ? (
                    <AppLink className="primaryButton" to="/login">
                      前往重新登录
                    </AppLink>
                  ) : historyError.status !== 403 ? (
                    <button type="button" className="secondaryButton" onClick={triggerHistoryReload}>
                      重新加载审计记录
                    </button>
                  ) : null}
                </div>
              </div>
            </div>
          ) : historyItems.length ? (
            <div className="wbTableScroll" role="region" aria-label="导出审计表" tabIndex={0}>
              <table className="wbMiniTable">
                <thead>
                  <tr>
                    <th>导出时间</th>
                    <th>数据类型</th>
                    <th>伦理用途审计</th>
                    <th>操作角色</th>
                    <th className="wbNumCol">导出条数</th>
                    <th>内容范围</th>
                  </tr>
                </thead>
                <tbody>
                  {historyItems.map((record) => (
                    <tr key={record.id}>
                      <td className="wbTabular wbNoWrap">{formatTime(record.created_at)}</td>
                      <td>
                        <strong>{EXPORT_TYPE_LABELS[record.export_type] || record.export_type}</strong>
                        {record.format ? (
                          <div className="wbMuted">{formatFormatBadge(record.format)}</div>
                        ) : null}
                      </td>
                      <td className="wbPurposeCell">
                        {record.research_ethics_purpose ? (
                          <span>{record.research_ethics_purpose}</span>
                        ) : (
                          <span className="wbMuted">已写入受控审计（摘要视图隐藏明细）</span>
                        )}
                      </td>
                      <td className="wbNoWrap">{record.actor_label}</td>
                      <td className="wbNumCol wbTabular wbNoWrap">
                        {record.row_count.toLocaleString()} 行
                      </td>
                      <td>
                        <div className="wbPillGroup">
                          <span
                            className={`wbPill ${
                              record.raw_text_included ? "wbPill--warn" : "wbPill--neutral"
                            }`}
                          >
                            {record.raw_text_included ? "脱敏原文" : "结构化数据"}
                          </span>
                          {record.contains_high_risk ? (
                            <span className="wbPill wbPill--danger">含高风险标记</span>
                          ) : null}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="wbEmptyPane wbEmptyPane--compact">
              <p>
                {historyLoading
                  ? "正在加载导出审计记录..."
                  : "当前筛选条件下暂无导出审计记录。"}
              </p>
            </div>
          )}

          {!historyError ? (
            <WbPaginationBar
              page={historyPage}
              pageSize={historyLimit}
              total={totalHistory}
              hasMore={historyHasMore}
              busy={historyLoading}
              onPageChange={(nextPage) => setHistoryPage(nextPage)}
              summaryLabel="导出审计记录"
            />
          ) : null}
        </section>
      ) : null}

      <dialog
        ref={highRiskDialogRef}
        className="wbNativeConfirm"
        aria-labelledby="export-high-risk-title"
        onCancel={(event) => {
          if (exportBusy) event.preventDefault();
          else setHighRiskPrompt(null);
        }}
      >
        {highRiskPrompt ? (
          <>
            <h2 id="export-high-risk-title">高风险导出二次确认</h2>
            <p>{highRiskPrompt.message}</p>
            <p className="rdScopeFootnote">
              目标数据表：{highRiskPrompt.exportTypeLabel}（操作：
              {highRiskPrompt.mode === "download" ? "下载导出文件" : "预览脱敏结构"}）。确认后将以
              confirm_high_risk 标记重新提交，并同步写入高风险导出审计记录。
            </p>
            <div className="wbModalActions">
              <button
                type="button"
                className="secondaryButton"
                disabled={exportBusy}
                onClick={() => setHighRiskPrompt(null)}
              >
                取消操作
              </button>
              <button
                type="button"
                className="wbDangerBtn"
                disabled={exportBusy}
                onClick={() => void handleConfirmHighRiskExport()}
              >
                {exportBusy ? "确认提交中..." : "确认包含高风险记录并继续"}
              </button>
            </div>
          </>
        ) : null}
      </dialog>
    </section>
  );
}
