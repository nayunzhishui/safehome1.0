// Author: Antigravity | Date: 2026-12-07 | Tool created by Antigravity
import { useCallback, useEffect, useMemo, useState } from "react";

import { ADMIN_EXPORT_TYPES } from "../../../../shared/constants/api";
import type { RecentExportsSummary, ResearchCapabilitySummary } from "../../../../shared/types/api";
import { copyToClipboard } from "../components/admin/benchmarkLabels";
import { PageHeader } from "../components/WebUi";
import { DomainApiError } from "../services/domains/httpClient";
import {
  downloadResearchExport,
  fetchResearchExport,
  formatResearchSyncError,
  listAssessmentCatalog,
  parseDelimitedMatrix,
  RESEARCH_TEXT_SOURCES,
  triggerBlobDownload,
  type ResearchAssessmentCatalogItem,
  type ResearchExportAudience,
  type ResearchExportFormat,
  type ResearchExportLimit,
  type ResearchMissingValue,
  type ResearchTextSourceKey,
  type ResearchWideExportType,
} from "../services/domains/researchSyncApi";
import { formatSafeHomeError, SafeHomeApiClient } from "../services/safehomeApi";

type ExportType = (typeof ADMIN_EXPORT_TYPES)[number];
type ExportTabKey = "research" | "standard" | "summary" | "history";
type DatePresetKey = "all" | "7d" | "30d" | "semester" | "custom";

interface ToastMessage {
  text: string;
  tone: "success" | "info" | "error";
}

interface TablePreviewData {
  headers: string[];
  rows: string[][];
  rowCount: number;
  format: ResearchExportFormat;
  rawText: string;
  codebookCount?: number;
}

const api = new SafeHomeApiClient();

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

const FORMAT_OPTIONS: ReadonlyArray<{ value: ResearchExportFormat; label: string; badge: string }> = [
  { value: "csv_bom", label: "CSV（UTF-8 BOM，Excel 直接打开推荐）", badge: "CSV BOM" },
  { value: "tsv", label: "TSV（制表符分隔，R / SPSS 友好）", badge: "TSV" },
  { value: "json", label: "JSON（结构化对象数组）", badge: "JSON" },
  { value: "codebook", label: "宽表 + 变量词典（JSON 打包）", badge: "宽表+词典" },
];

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
  codebook: "导出量表题目、维度与反向计分变量说明表。",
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

const SUMMARY_REASON_ZH: Record<string, string> = {
  offline_output_missing: "离线聚合产物尚未生成，可前往在线分析任务触发运行。",
  offline_output_invalid: "离线聚合文件校验未通过，请重新生成后复查。",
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
  // 本学期：9 月至次年 1 月按 9 月 1 日起，2 月至 8 月按 2 月 1 日起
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
  const found = FORMAT_OPTIONS.find((item) => item.value === value);
  if (found) return found.badge;
  if (value === "csv") return "CSV";
  return (value || "CSV BOM").toUpperCase();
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
            附带变量词典 {preview.codebookCount} 项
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

  const [capabilities, setCapabilities] = useState<ResearchCapabilitySummary | null>(null);
  const [capabilitiesLoading, setCapabilitiesLoading] = useState(true);

  // Tab 1: 科研宽表与脱敏文本导出
  const [researchType, setResearchType] = useState<ResearchWideExportType>("assessment_person_wide");
  const [researchLimit, setResearchLimit] = useState<ResearchExportLimit>(1000);
  const [researchFormat, setResearchFormat] = useState<ResearchExportFormat>("csv_bom");
  const [researchMissingValue, setResearchMissingValue] = useState<ResearchMissingValue>("blank");
  const [researchAudience, setResearchAudience] = useState<ResearchExportAudience>("all");
  const [researchStudyBatch, setResearchStudyBatch] = useState("");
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

  // Tab 3: 离线聚合摘要
  const [textSummary, setTextSummary] = useState<{
    items: Record<string, Record<string, unknown>>;
    raw_text_included: boolean;
    boundary_notice: string;
  } | null>(null);
  const [textSummaryLoading, setTextSummaryLoading] = useState(false);

  // Tab 4: 导出审计记录（支持 P7-03 分页与筛选）
  const [exportHistory, setExportHistory] = useState<RecentExportsSummary | null>(null);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyLimit, setHistoryLimit] = useState(20);
  const [historyOffset, setHistoryOffset] = useState(0);
  const [historyTypeFilter, setHistoryTypeFilter] = useState("");
  const [historySearchDraft, setHistorySearchDraft] = useState("");
  const [historySearchQuery, setHistorySearchQuery] = useState("");

  const notify = useCallback((text: string, tone: ToastMessage["tone"] = "success") => {
    setToast({ text, tone });
  }, []);

  useEffect(() => {
    if (!toast || toast.tone === "error") return;
    const timer = window.setTimeout(() => setToast(null), 4200);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const canExportRawTables = Boolean(capabilities?.capability_ids.includes("research.export"));
  const activeResearchMeta = useMemo(
    () => RESEARCH_WIDE_TYPES.find((item) => item.id === researchType) || RESEARCH_WIDE_TYPES[0],
    [researchType],
  );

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

  const refreshHistory = useCallback(
    async (opts?: { limit?: number; offset?: number; type?: string; q?: string }) => {
      const nextLimit = opts?.limit ?? historyLimit;
      const nextOffset = opts?.offset ?? historyOffset;
      const nextType = opts?.type ?? historyTypeFilter;
      const nextQ = opts?.q ?? historySearchQuery;
      setHistoryLoading(true);
      try {
        const history = await api.getExportHistory({
          limit: nextLimit,
          offset: nextOffset,
          type: nextType || undefined,
          q: nextQ.trim() || undefined,
        });
        setExportHistory(history);
      } catch {
        // ignore if role lacks access
      } finally {
        setHistoryLoading(false);
      }
    },
    [historyLimit, historyOffset, historySearchQuery, historyTypeFilter],
  );

  const refreshResearchCatalog = useCallback(async () => {
    setResearchCatalogLoading(true);
    setResearchCatalogNote("");
    try {
      const items = await listAssessmentCatalog();
      setResearchCatalog(items);
      setSelectedWorksheetId((current) => current || items[0]?.id || "");
    } catch (error) {
      setResearchCatalogNote(
        formatResearchSyncError(error, "量表目录加载失败，可点击「刷新量表目录」重试。"),
      );
    } finally {
      setResearchCatalogLoading(false);
    }
  }, []);

  const refreshTextSummary = useCallback(async (showToast = false) => {
    setTextSummaryLoading(true);
    try {
      const payload = await api.getTextAnalysisSummary();
      setTextSummary(payload);
      if (showToast) notify("离线聚合摘要已刷新。", "success");
    } catch (error) {
      notify(formatSafeHomeError(error, "离线文本分析摘要读取失败，请稍后重试。"), "error");
    } finally {
      setTextSummaryLoading(false);
    }
  }, [notify]);

  useEffect(() => {
    let active = true;
    async function init() {
      setCapabilitiesLoading(true);
      const [capRes] = await Promise.allSettled([
        api.getResearchCapabilities(),
        refreshResearchCatalog(),
        refreshTextSummary(false),
        refreshHistory({ limit: 20, offset: 0, type: "", q: "" }),
      ]);
      if (!active) return;
      if (capRes.status === "fulfilled") {
        setCapabilities(capRes.value);
        if (!capRes.value.capability_ids.includes("research.export")) {
          setActiveTab("summary");
        }
      } else {
        setCapabilities(null);
      }
      setCapabilitiesLoading(false);
    }
    void init();
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Re-fetch history when filters/pagination change.
  useEffect(() => {
    void refreshHistory();
  }, [refreshHistory]);

  const researchExportParams = useMemo(
    () => ({
      type: researchType,
      limit: researchLimit,
      format: researchFormat,
      missing_value: researchMissingValue,
      audience: researchAudience,
      study_batch: researchStudyBatch.trim() || undefined,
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
      researchStudyBatch,
      researchType,
      researchUserId,
      selectedTextSource,
      selectedWorksheetId,
      selectedWorksheetIds,
    ],
  );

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
      return "请勾选脱敏自由文本导出二次确认框后再继续。";
    }
    return null;
  }

  async function previewResearchExport() {
    const validationError = validateResearchExport();
    if (validationError) {
      setResearchError(validationError);
      return;
    }
    setResearchError("");
    setResearchLoading(true);
    try {
      const result = await fetchResearchExport(researchExportParams);
      setResearchPreview(buildStructuredPreview(result, researchType !== "texts"));
      notify(
        result.rowCount > 0
          ? `预览已加载，共命中 ${result.rowCount.toLocaleString()} 行。`
          : "当前筛选条件下暂无数据行。",
        "success",
      );
      void refreshHistory();
    } catch (error) {
      if (error instanceof DomainApiError && error.code === "high_risk_export_confirmation_required") {
        setResearchError(`${error.message} 请勾选下方「高风险记录二次确认」后重试。`);
        return;
      }
      setResearchError(
        formatResearchSyncError(error, "科研导出预览失败，请确认当前账号具备导出权限。"),
      );
    } finally {
      setResearchLoading(false);
    }
  }

  async function saveResearchExport() {
    const validationError = validateResearchExport();
    if (validationError) {
      setResearchError(validationError);
      return;
    }
    setResearchError("");
    setResearchLoading(true);
    try {
      const result = await downloadResearchExport(researchExportParams);
      setResearchPreview(buildStructuredPreview(result, researchType !== "texts"));
      notify(
        `已下载 ${result.filename}（共 ${result.rowCount.toLocaleString()} 行，用途已写入审计）。`,
        "success",
      );
      await refreshHistory();
    } catch (error) {
      setResearchError(formatResearchSyncError(error, "下载失败，请确认当前账号具备导出权限。"));
    } finally {
      setResearchLoading(false);
    }
  }

  const canFilterByUser = !["cards", "codebook", "raw_wide", "long"].includes(exportType);
  const canFilterByDate = !["cards", "codebook"].includes(exportType);
  const canFilterByModule = exportType === "records";
  const canFilterByBatch = ["parent_assessments", "raw_wide", "long"].includes(exportType);
  const needsHighRiskConfirmation = ["profile", "student_profiles", "records"].includes(exportType);
  const selectedNote = EXPORT_TYPE_NOTES[exportType];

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

  function buildStandardParams() {
    return {
      type: exportType,
      format: standardFormat,
      missing_value: standardMissingValue,
      audience: standardAudience,
      study_batch: standardStudyBatch.trim() || undefined,
      limit: standardLimit,
      research_ethics_purpose: standardEthicsPurpose.trim(),
      user_id: canFilterByUser ? userId.trim() || undefined : undefined,
      module_type: canFilterByModule ? moduleType.trim() || undefined : undefined,
      date_from: canFilterByDate ? dateFrom || undefined : undefined,
      date_to: canFilterByDate ? dateTo || undefined : undefined,
      confirm_high_risk: highRiskConfirmed || undefined,
    };
  }

  async function previewStandardExport() {
    const err = validateStandardExport();
    if (err) {
      setStandardError(err);
      return;
    }
    setStandardError("");
    setStandardLoading(true);
    try {
      const result = await fetchResearchExport(buildStandardParams());
      setStandardPreview(buildStructuredPreview(result, true));
      notify(
        result.rowCount > 0
          ? `已加载前 ${Math.min(8, result.rowCount)} 行脱敏结构预览（共 ${result.rowCount.toLocaleString()} 行）。`
          : "当前筛选条件下暂无可导出记录。",
        "success",
      );
      await refreshHistory();
    } catch (error) {
      setStandardError(
        formatResearchSyncError(error, "读取失败，请确认当前账号已登录并具备导出权限。"),
      );
    } finally {
      setStandardLoading(false);
    }
  }

  async function saveStandardExport() {
    const err = validateStandardExport();
    if (err) {
      setStandardError(err);
      return;
    }
    setStandardError("");
    setStandardLoading(true);
    try {
      const result = await downloadResearchExport(buildStandardParams());
      setStandardPreview(buildStructuredPreview(result, true));
      notify(
        `已下载 ${result.filename}（共 ${result.rowCount.toLocaleString()} 行，用途已记入审计）。`,
        "success",
      );
      await refreshHistory();
    } catch (error) {
      setStandardError(
        formatResearchSyncError(error, "导出失败，请确认当前账号已登录并具备导出权限。"),
      );
    } finally {
      setStandardLoading(false);
    }
  }

  function downloadTextSummaryJson() {
    if (!textSummary) return;
    const jsonText = JSON.stringify(textSummary, null, 2);
    triggerBlobDownload(
      new Blob([jsonText], { type: "application/json; charset=utf-8" }),
      "safehome_text_analysis_summary.json",
    );
    notify("已下载脱敏聚合摘要文件 safehome_text_analysis_summary.json。", "success");
  }

  async function copyTextSummaryJson() {
    if (!textSummary) return;
    const ok = await copyToClipboard(JSON.stringify(textSummary, null, 2));
    notify(ok ? "已复制聚合摘要 JSON 到剪贴板。" : "复制失败，请手动复制。", ok ? "success" : "error");
  }

  const summaryCards = useMemo(() => {
    const keys = Object.keys(SUMMARY_MODULE_META);
    const items = textSummary?.items || {};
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
      return {
        key,
        title: meta.title,
        description: meta.description,
        available,
        reasonText: available
          ? "已通过隐私门槛与去标识化校验，可直接导出聚合指标。"
          : SUMMARY_REASON_ZH[reasonCode] || "离线聚合产物尚未生成，可前往在线分析任务触发运行。",
        filename,
        recordCount,
      };
    });
  }, [textSummary]);

  const totalHistory = exportHistory?.total_count ?? 0;
  const historyItems = exportHistory?.items || [];
  const hasPrevPage = historyOffset > 0;
  const hasNextPage = Boolean(exportHistory?.has_more);
  const pageStart = totalHistory === 0 ? 0 : historyOffset + 1;
  const pageEnd = Math.min(historyOffset + historyItems.length, totalHistory);

  function renderPermissionGateNotice() {
    return (
      <section className="wbPane wbBenchPane" aria-label="研究成员导出范围说明">
        <div className="wbPaneHeader">
          <div>
            <h2>当前账号权限范围：聚合摘要与只读目录</h2>
            <p className="rdScopeFootnote">
              原始数据宽表与脱敏自由文本导出仅面向项目管理员开放；研究成员可直接导出离线聚合分析摘要，或前往在线分析任务导出合成聚合产物。
            </p>
          </div>
          <span className="wbPill wbPill--neutral">
            当前角色：{capabilities?.formal_role === "supervisor" ? "督导" : "研究员"}
          </span>
        </div>
        <div className="wbActionRow">
          <a className="secondaryButton" href="/research/analysis">
            前往在线分析任务导出产物
          </a>
          <a className="secondaryButton" href="/research/benchmarks">
            前往离线基准与群体网络
          </a>
          <button
            type="button"
            className="wbTonalBtn wbAutoBtn"
            onClick={() => setActiveTab("summary")}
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
          <a className="secondaryButton" href="/dashboard">
            返回总览
          </a>
          {capabilitiesLoading ? (
            <span className="wbPill wbPill--neutral">核验导出权限中...</span>
          ) : (
            <span className={`wbPill ${canExportRawTables ? "wbPill--teal" : "wbPill--warn"}`}>
              {canExportRawTables ? "已开通完整研究导出" : "仅开放聚合摘要导出"}
            </span>
          )}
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

      <div className="wbToolbar wbToolbar--split">
        <div className="wbSegmented" role="tablist" aria-label="研究数据导出页签">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "research"}
            className="wbSegmentedBtn"
            onClick={() => setActiveTab("research")}
          >
            科研宽表与脱敏文本
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "standard"}
            className="wbSegmentedBtn"
            onClick={() => setActiveTab("standard")}
          >
            常规业务数据表
            <span className="wbSegmentedCount wbTabular">{ADMIN_EXPORT_TYPES.length}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "summary"}
            className="wbSegmentedBtn"
            onClick={() => setActiveTab("summary")}
          >
            离线聚合摘要
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "history"}
            className="wbSegmentedBtn"
            onClick={() => setActiveTab("history")}
          >
            导出审计记录
            <span className="wbSegmentedCount wbTabular">{totalHistory}</span>
          </button>
        </div>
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
                    适配 SPSS、R 与 Excel 统计分析，支持多格式、缺失值编码、人群与批次筛选。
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
                  onChange={(event) => {
                    setResearchType(event.target.value as ResearchWideExportType);
                    setConfirmRawText(false);
                    setResearchError("");
                  }}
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
                        value={scaleSearch}
                        onChange={(event) => setScaleSearch(event.target.value)}
                        placeholder="搜索量表名称或国际简称（如 AAQ-II / PHQ-9）..."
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
                      {researchCatalogNote || "未找到匹配量表，清空关键词可查看全部 33 份量表。"}
                    </p>
                  )}
                </div>
              ) : null}

              {researchType === "texts" ? (
                <label className="wbFormField">
                  脱敏文本来源
                  <select
                    value={selectedTextSource}
                    onChange={(event) => {
                      setSelectedTextSource(event.target.value as ResearchTextSourceKey);
                      setConfirmRawText(false);
                    }}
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
                  授权批次（可选）
                  <input
                    type="text"
                    value={researchStudyBatch}
                    onChange={(event) => setResearchStudyBatch(event.target.value)}
                    placeholder="例如：2026-autumn-pilot"
                  />
                </label>
              </div>

              <label className="wbFormField">
                文件格式
                <select
                  value={researchFormat}
                  onChange={(event) =>
                    setResearchFormat(event.target.value as ResearchExportFormat)
                  }
                >
                  {FORMAT_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </label>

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
                    <option value="all">全量导出（不截断）</option>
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

              <label className="wbInlineCheckRow">
                <input
                  type="checkbox"
                  checked={researchHighRiskConfirmed}
                  onChange={(event) => setResearchHighRiskConfirmed(event.target.checked)}
                />
                <span>高风险记录二次确认（当导出结果命中高风险标记时需勾选）</span>
              </label>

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
                  disabled={researchLoading}
                >
                  {researchLoading ? "读取中..." : "预览结构表格"}
                </button>
                <button
                  className="primaryButton wbAutoBtn"
                  type="button"
                  onClick={() => void saveResearchExport()}
                  disabled={researchLoading}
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
                    {researchStudyBatch.trim() ? ` | 批次 ${researchStudyBatch.trim()}` : ""}
                  </span>
                </div>
                <div className="wbDetailKvRow">
                  <span className="wbDetailKvLabel">统计编码口径</span>
                  <span className="wbDetailKvValue">
                    缺失值：{MISSING_VALUE_OPTIONS.find((i) => i.value === researchMissingValue)?.label}
                    {" | "}上限：
                    {researchLimit === "all"
                      ? "全量导出"
                      : `最多 ${researchLimit.toLocaleString()} ${activeResearchMeta.unit}`}
                  </span>
                </div>
                <div className="wbDetailKvRow">
                  <span className="wbDetailKvLabel">隐私脱敏口径</span>
                  <span className="wbDetailKvValue">
                    {researchType === "texts"
                      ? "自动遮盖手机号、邮箱、证件号与 IP，人名校名需人工二次核查"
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
                    按模块与可选日期区间导出 17 类常规结构化数据表或变量词典。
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
                  onChange={(event) => {
                    setExportType(event.target.value as ExportType);
                    setStandardError("");
                  }}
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
                    value={standardAudience}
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
                  授权批次（{canFilterByBatch ? "可选" : "当前表不适用"}）
                  <input
                    type="text"
                    value={canFilterByBatch ? standardStudyBatch : ""}
                    disabled={!canFilterByBatch}
                    onChange={(event) => setStandardStudyBatch(event.target.value)}
                    placeholder={canFilterByBatch ? "例如：2026-autumn-pilot" : "仅家长双量表支持批次"}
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
                  {FORMAT_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </label>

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
                    <option value="all">全量导出</option>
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

              {needsHighRiskConfirmation ? (
                <label className="wbInlineCheckRow">
                  <input
                    type="checkbox"
                    checked={highRiskConfirmed}
                    onChange={(event) => setHighRiskConfirmed(event.target.checked)}
                  />
                  <span>确认本次导出可能包含高风险标记记录（不含自由文本原文）。</span>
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
                  disabled={standardLoading}
                >
                  {standardLoading ? "读取中..." : "预览结构表格"}
                </button>
                <button
                  className="primaryButton wbAutoBtn"
                  type="button"
                  onClick={() => void saveStandardExport()}
                  disabled={standardLoading}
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
                    {AUDIENCE_OPTIONS.find((item) => item.value === standardAudience)?.label}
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
                面向全部授权研究成员，仅含去标识化统计汇总，不含任何个人或自由文本原文。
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
                disabled={!textSummary || textSummaryLoading}
              >
                导出聚合摘要 JSON
              </button>
            </div>
          </div>

          <div className="wbSummaryCardGrid" aria-label="离线聚合模块状态">
            {summaryCards.map((card) => (
              <article key={card.key} className="wbSummaryModuleCard">
                <div className="wbBenchSubCardTop">
                  <h3>{card.title}</h3>
                  <span className={`wbPill ${card.available ? "wbPill--teal" : "wbPill--warn"}`}>
                    {card.available ? "已生成" : "待生成"}
                  </span>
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
                  ) : !card.available ? (
                    <a className="wbRuleLinkPill" href="/research/analysis">
                      去在线分析运行 →
                    </a>
                  ) : null}
                </div>
              </article>
            ))}
          </div>

          {textSummary ? (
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
          ) : null}
        </section>
      ) : null}

      {activeTab === "history" ? (
        <section className="wbPane wbBenchPane" aria-label="导出审计记录">
          <div className="wbPaneHeader">
            <div>
              <h2>导出审计记录</h2>
              <p className="rdScopeFootnote">
                完整留存每次数据导出的时间、类型、操作人、伦理用途说明与行数，支持按类型与关键词分页检索。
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
                  setHistoryOffset(0);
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
                  setHistoryOffset(0);
                  setHistorySearchQuery(historySearchDraft.trim());
                }}
              >
                <div className="wbSearchBox">
                  <input
                    value={historySearchDraft}
                    onChange={(event) => setHistorySearchDraft(event.target.value)}
                    placeholder="搜索操作人或伦理用途关键词..."
                    aria-label="搜索操作人或伦理用途"
                  />
                  {historySearchDraft ? (
                    <button
                      type="button"
                      className="wbSearchClear"
                      aria-label="清空搜索"
                      onClick={() => {
                        setHistorySearchDraft("");
                        setHistorySearchQuery("");
                        setHistoryOffset(0);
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
                  setHistoryOffset(0);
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
                onClick={() => void refreshHistory()}
              >
                {historyLoading ? "刷新中..." : "刷新"}
              </button>
            </div>
          </div>

          {historyItems.length ? (
            <div className="wbTableScroll" role="region" aria-label="导出审计表" tabIndex={0}>
              <table className="wbMiniTable">
                <thead>
                  <tr>
                    <th>导出时间</th>
                    <th>数据类型 / 格式</th>
                    <th>伦理与研究用途</th>
                    <th>操作人</th>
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
                        <div className="wbMuted">{formatFormatBadge(record.format)}</div>
                      </td>
                      <td className="wbPurposeCell">
                        {record.research_ethics_purpose ? (
                          <span>{record.research_ethics_purpose}</span>
                        ) : (
                          <span className="wbMuted">历史记录未填写</span>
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

          <div className="wbPagerBar">
            <span className="wbMuted wbTabular">
              显示第 {pageStart} 至 {pageEnd} 条，共 {totalHistory} 条记录
            </span>
            <div className="wbActionRow">
              <button
                type="button"
                className="secondaryButton wbCompactBtn"
                disabled={historyLoading || !hasPrevPage}
                onClick={() => setHistoryOffset((prev) => Math.max(0, prev - historyLimit))}
              >
                上一页
              </button>
              <button
                type="button"
                className="secondaryButton wbCompactBtn"
                disabled={historyLoading || !hasNextPage}
                onClick={() => setHistoryOffset((prev) => prev + historyLimit)}
              >
                下一页
              </button>
            </div>
          </div>
        </section>
      ) : null}
    </section>
  );
}
