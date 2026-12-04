import { PageHeader } from "../components/WebUi";
import { useEffect, useMemo, useState } from "react";

import { ADMIN_EXPORT_TYPES } from "../../../../shared/constants/api";
import { formatSafeHomeError, SafeHomeApiClient } from "../services/safehomeApi";
import {
  downloadResearchExport,
  fetchResearchExport,
  formatResearchSyncError,
  listAssessmentCatalog,
  RESEARCH_TEXT_SOURCES,
  triggerBlobDownload,
  type ResearchAssessmentCatalogItem,
  type ResearchExportFormat,
  type ResearchTextSourceKey,
  type ResearchWideExportType,
} from "../services/domains/researchSyncApi";
import { DomainApiError } from "../services/domains/httpClient";
import type { RecentExportsSummary, ResearchCapabilitySummary } from "../../../../shared/types/api";

type ExportType = (typeof ADMIN_EXPORT_TYPES)[number];
type LoadStatus = "idle" | "loading" | "success" | "error";

interface ExportState {
  status: LoadStatus;
  message: string;
  previewText: string;
}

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

const RESEARCH_EXPORT_LIMITS: readonly number[] = [1000, 5000];

const api = new SafeHomeApiClient();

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

function parseCsvRows(text: string): string[][] {
  const rows: string[][] = [];
  let current = "";
  let row: string[] = [];
  let inQuotes = false;

  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    const next = text[index + 1];
    if (char === '"' && next === '"') {
      current += '"';
      index += 1;
    } else if (char === '"') {
      inQuotes = !inQuotes;
    } else if (char === "," && !inQuotes) {
      row.push(current);
      current = "";
    } else if ((char === "\n" || char === "\r") && !inQuotes) {
      if (char === "\r" && next === "\n") index += 1;
      row.push(current);
      rows.push(row);
      row = [];
      current = "";
    } else {
      current += char;
    }
  }
  if (current || row.length > 0) {
    row.push(current);
    rows.push(row);
  }
  return rows;
}

function csvCell(value: string) {
  if (/[",\r\n]/.test(value)) return `"${value.replace(/"/g, '""')}"`;
  return value;
}

function buildSafeCsvPreview(text: string) {
  const normalized = text.replace(/^\uFEFF/, "").trim();
  if (!normalized || normalized.toLowerCase() === "empty") return "";
  const rows = parseCsvRows(normalized);
  const [headers = [], ...dataRows] = rows;
  const previewRows = [headers, ...dataRows.slice(0, 7)].map((row, rowIndex) => {
    if (rowIndex === 0) return row;
    return row.map((value, index) => {
      const fieldName = headers[index] || "";
      return SENSITIVE_PREVIEW_FIELDS.has(fieldName) && value ? "[已隐藏]" : value;
    });
  });
  return previewRows.map((row) => row.map(csvCell).join(",")).join("\n");
}

function validateDateRange(dateFrom: string, dateTo: string): string | null {
  if (dateFrom && dateTo && dateFrom > dateTo) {
    return "开始日期不能晚于结束日期，请重新选择日期区间。";
  }
  return null;
}

function formatTime(value?: string | null) {
  if (!value) return "未记录";
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? value
    : date.toLocaleString("zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
}

export function ExportManagement() {
  const [capabilities, setCapabilities] = useState<ResearchCapabilitySummary | null>(null);
  const [capabilitiesLoading, setCapabilitiesLoading] = useState(true);
  const [textSummary, setTextSummary] = useState<{
    items: Record<string, Record<string, unknown>>;
    raw_text_included: boolean;
    boundary_notice: string;
  } | null>(null);
  const [textSummaryStatus, setTextSummaryStatus] = useState<LoadStatus>("idle");
  const [textSummaryMessage, setTextSummaryMessage] = useState("可预览或导出脱敏离线文本分析聚合摘要 JSON，不含参与者自由文本原文。");

  const [exportType, setExportType] = useState<ExportType>("diaries");
  const [userId, setUserId] = useState("");
  const [moduleType, setModuleType] = useState("");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [highRiskConfirmed, setHighRiskConfirmed] = useState(false);
  const [exportHistory, setExportHistory] = useState<RecentExportsSummary | null>(null);
  const [state, setState] = useState<ExportState>({
    status: "idle",
    message: "选择数据类型与可选日期区间后，可先预览脱敏字段再下载 CSV。",
    previewText: "",
  });

  // 科研宽表与脱敏自由文本导出
  const [researchType, setResearchType] = useState<ResearchWideExportType>("assessment_person_wide");
  const [researchLimit, setResearchLimit] = useState<number>(1000);
  const [researchFormat, setResearchFormat] = useState<ResearchExportFormat>("csv");
  const [researchCatalog, setResearchCatalog] = useState<ResearchAssessmentCatalogItem[]>([]);
  const [researchCatalogStatus, setResearchCatalogStatus] = useState<LoadStatus>("idle");
  const [researchCatalogNote, setResearchCatalogNote] = useState("");
  const [selectedWorksheetId, setSelectedWorksheetId] = useState("");
  const [selectedWorksheetIds, setSelectedWorksheetIds] = useState<string[]>([]);
  const [selectedTextSource, setSelectedTextSource] = useState<ResearchTextSourceKey>("diaries");
  const [researchUserId, setResearchUserId] = useState("");
  const [researchDateFrom, setResearchDateFrom] = useState("");
  const [researchDateTo, setResearchDateTo] = useState("");
  const [researchEthicsPurpose, setResearchEthicsPurpose] = useState("");
  const [confirmRawText, setConfirmRawText] = useState(false);
  const [researchHighRiskConfirmed, setResearchHighRiskConfirmed] = useState(false);
  const [researchState, setResearchState] = useState<ExportState>({
    status: "idle",
    message: "支持 SPSS / R / Excel 常用宽表、逐题长表与脱敏文本导出，全部下载动作自动写入审计记录。",
    previewText: "",
  });

  const canExportRawTables = Boolean(capabilities?.capability_ids.includes("research.export"));
  const activeResearchMeta = useMemo(
    () => RESEARCH_WIDE_TYPES.find((item) => item.id === researchType) || RESEARCH_WIDE_TYPES[0],
    [researchType],
  );

  async function refreshCapabilities() {
    setCapabilitiesLoading(true);
    try {
      const summary = await api.getResearchCapabilities();
      setCapabilities(summary);
    } catch {
      setCapabilities(null);
    } finally {
      setCapabilitiesLoading(false);
    }
  }

  async function refreshTextSummary() {
    setTextSummaryStatus("loading");
    setTextSummaryMessage("正在读取脱敏离线文本分析聚合摘要...");
    try {
      const payload = await api.getTextAnalysisSummary();
      setTextSummary(payload);
      setTextSummaryStatus("success");
      const moduleCount = Object.keys(payload.items || {}).length;
      setTextSummaryMessage(
        moduleCount > 0
          ? `已加载 ${moduleCount} 组离线文本分析聚合摘要，可直接预览或下载 JSON。`
          : "当前暂无已生成的离线文本分析摘要，可前往在线分析任务或离线基准运行合成校验。",
      );
    } catch (error) {
      setTextSummaryStatus("error");
      setTextSummaryMessage(formatSafeHomeError(error, "离线文本分析摘要读取失败，请稍后重试。"));
    }
  }

  function downloadTextSummaryJson() {
    if (!textSummary) return;
    const jsonText = JSON.stringify(textSummary, null, 2);
    triggerBlobDownload(
      new Blob([jsonText], { type: "application/json; charset=utf-8" }),
      "safehome_text_analysis_summary.json",
    );
    setTextSummaryStatus("success");
    setTextSummaryMessage("已下载脱敏聚合摘要文件 safehome_text_analysis_summary.json。");
  }

  async function refreshHistory() {
    try {
      const history = await api.getExportHistory(10);
      setExportHistory(history);
    } catch {
      // ignore if role lacks access
    }
  }

  async function refreshResearchCatalog() {
    setResearchCatalogStatus("loading");
    setResearchCatalogNote("");
    try {
      const items = await listAssessmentCatalog();
      setResearchCatalog(items);
      setResearchCatalogStatus("success");
      setSelectedWorksheetId((current) => current || items[0]?.id || "");
    } catch (error) {
      setResearchCatalogStatus("error");
      setResearchCatalogNote(formatResearchSyncError(error, "量表目录加载失败，可点击「刷新量表目录」重试。"));
    }
  }

  useEffect(() => {
    void refreshCapabilities();
    void refreshResearchCatalog();
    void refreshHistory();
    void refreshTextSummary();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const researchExportParams = useMemo(
    () => ({
      type: researchType,
      limit: researchLimit,
      format: researchFormat,
      user_id: researchUserId.trim() || undefined,
      date_from: researchDateFrom || undefined,
      date_to: researchDateTo || undefined,
      worksheet_id:
        activeResearchMeta.scaleMode === "one" || activeResearchMeta.scaleMode === "optional"
          ? selectedWorksheetId.trim() || undefined
          : undefined,
      worksheet_ids:
        activeResearchMeta.scaleMode === "multi" && selectedWorksheetIds.length > 0 ? selectedWorksheetIds : undefined,
      source: researchType === "texts" ? selectedTextSource : undefined,
      confirm_high_risk: researchHighRiskConfirmed || undefined,
      confirm_raw_text: researchType === "texts" ? confirmRawText : undefined,
      confirm_text_export: researchType === "texts" ? confirmRawText : undefined,
    }),
    [
      activeResearchMeta.scaleMode,
      confirmRawText,
      researchDateFrom,
      researchDateTo,
      researchFormat,
      researchHighRiskConfirmed,
      researchLimit,
      researchType,
      researchUserId,
      selectedTextSource,
      selectedWorksheetId,
      selectedWorksheetIds,
    ],
  );

  function toggleMultiWorksheet(worksheetId: string) {
    setSelectedWorksheetIds((current) =>
      current.includes(worksheetId) ? current.filter((item) => item !== worksheetId) : [...current, worksheetId],
    );
  }

  function validateResearchExport(): string | null {
    const dateRangeError = validateDateRange(researchDateFrom, researchDateTo);
    if (dateRangeError) return dateRangeError;
    if (researchType === "assessment_wide" && !selectedWorksheetId.trim()) {
      return "导出单量表逐题宽表前，请先选择一份量表。";
    }
    if (researchType === "texts") {
      if (!researchEthicsPurpose.trim()) {
        return "导出脱敏自由文本前，请先填写本次研究用途说明。";
      }
      if (!confirmRawText) {
        return "请勾选脱敏原文导出确认框后再继续。";
      }
    }
    return null;
  }

  async function previewResearchExport() {
    const validationError = validateResearchExport();
    if (validationError) {
      setResearchState({ status: "error", message: validationError, previewText: "" });
      return;
    }
    setResearchState({ status: "loading", message: "正在读取科研导出预览...", previewText: "" });
    try {
      const result = await fetchResearchExport(researchExportParams);
      const preview =
        result.rowCount === 0
          ? ""
          : result.format === "json"
            ? result.text.slice(0, 2600)
            : researchType === "texts"
              ? result.text.split(/\r?\n/).slice(0, 8).join("\n")
              : buildSafeCsvPreview(result.text);
      setResearchState({
        status: "success",
        message:
          result.rowCount > 0
            ? `已读取预览（共 ${result.rowCount} 行数据，格式 ${result.format.toUpperCase()}）。`
            : "当前筛选条件下暂无可导出的数据行，可调整日期区间或清空筛选条件后重试。",
        previewText: preview,
      });
      void refreshHistory();
    } catch (error) {
      if (error instanceof DomainApiError && error.code === "high_risk_export_confirmation_required") {
        setResearchState({
          status: "error",
          message: `${error.message} 请勾选下方「高风险记录二次确认」后重试。`,
          previewText: "",
        });
        return;
      }
      setResearchState({
        status: "error",
        message: formatResearchSyncError(error, "科研导出预览失败，请确认当前账号具备导出权限。"),
        previewText: "",
      });
    }
  }

  async function saveResearchExport() {
    const validationError = validateResearchExport();
    if (validationError) {
      setResearchState((current) => ({ ...current, status: "error", message: validationError }));
      return;
    }
    setResearchState((current) => ({ ...current, status: "loading", message: "正在生成并下载科研数据文件..." }));
    try {
      const result = await downloadResearchExport(researchExportParams);
      setResearchState((current) => ({
        ...current,
        status: "success",
        message:
          result.rowCount > 0
            ? `已下载 ${result.filename}（共 ${result.rowCount} 行，已记入导出审计）。`
            : `已下载 ${result.filename}，当前筛选条件下暂无数据行。`,
      }));
      await refreshHistory();
    } catch (error) {
      setResearchState((current) => ({
        ...current,
        status: "error",
        message: formatResearchSyncError(error, "下载失败，请确认当前账号具备导出权限。"),
      }));
    }
  }

  const canFilterByUser = !["cards", "codebook", "raw_wide", "long"].includes(exportType);
  const canFilterByDate = !["cards", "codebook"].includes(exportType);
  const canFilterByModule = exportType === "records";
  const needsHighRiskConfirmation = ["profile", "student_profiles", "records"].includes(exportType);
  const selectedNote = EXPORT_TYPE_NOTES[exportType];

  async function readCsvBlob() {
    return api.downloadAdminExport({
      type: exportType,
      user_id: canFilterByUser ? userId.trim() || undefined : undefined,
      module_type: canFilterByModule ? moduleType.trim() || undefined : undefined,
      date_from: canFilterByDate ? dateFrom || undefined : undefined,
      date_to: canFilterByDate ? dateTo || undefined : undefined,
      confirm_high_risk: highRiskConfirmed,
    });
  }

  async function previewExport() {
    const dateRangeError = canFilterByDate ? validateDateRange(dateFrom, dateTo) : null;
    if (dateRangeError) {
      setState({ status: "error", message: dateRangeError, previewText: "" });
      return;
    }
    setState({ status: "loading", message: "正在读取导出预览...", previewText: "" });
    try {
      const blob = await readCsvBlob();
      const text = (await blob.text()).replace(/^\uFEFF/, "");
      const preview = buildSafeCsvPreview(text);
      setState({
        status: "success",
        message: preview
          ? "已加载脱敏表头与前 7 行预览。"
          : "当前筛选条件下暂无可导出记录，可调整日期区间或清空筛选后重试。",
        previewText: preview,
      });
      await refreshHistory();
    } catch (error) {
      setState({
        status: "error",
        message: formatSafeHomeError(error, "读取失败，请确认当前账号已登录并具备导出权限。"),
        previewText: "",
      });
    }
  }

  async function saveExport() {
    const dateRangeError = canFilterByDate ? validateDateRange(dateFrom, dateTo) : null;
    if (dateRangeError) {
      setState((current) => ({ ...current, status: "error", message: dateRangeError }));
      return;
    }
    setState((current) => ({ ...current, status: "loading", message: "正在生成 CSV 文件..." }));
    try {
      const blob = await readCsvBlob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `safehome_${exportType}.csv`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
      setState((current) => ({ ...current, status: "success", message: "CSV 文件已开始下载并记入审计。" }));
      await refreshHistory();
    } catch (error) {
      setState((current) => ({
        ...current,
        status: "error",
        message: formatSafeHomeError(error, "导出失败，请确认当前账号已登录并具备导出权限。"),
      }));
    }
  }

  return (
    <section className="dashboardShell exportPage" aria-label="研究数据导出">
      <PageHeader className="dashboardHeader">
        <div>
          <h1>研究数据导出</h1>
          <p className="summary">按研究分析需要导出量表宽表、逐题长表、常规结构化数据表或脱敏文本，所有导出自动写入审计日志。</p>
        </div>
        <div className="dashboardActions">
          <a className="secondaryButton" href="/dashboard">
            返回总览
          </a>
        </div>
      </PageHeader>

      {capabilitiesLoading ? (
        <div className="status" role="status">正在核验当前账号的导出权限范围...</div>
      ) : null}

      {!capabilitiesLoading && !canExportRawTables ? (
        <section className="guidanceBox" aria-label="研究成员导出范围说明">
          <div className="sectionTitleRow">
            <div>
              <h2>当前账号权限范围：聚合摘要与只读目录</h2>
              <p className="rdScopeFootnote">
                原始数据宽表与脱敏自由文本导出仅面向项目管理员开放；研究成员可直接导出脱敏聚合分析摘要，或前往在线分析任务导出合成聚合产物。
              </p>
            </div>
            <span className="countBadge">
              当前角色：{capabilities?.formal_role === "supervisor" ? "督导" : "研究员"}
            </span>
          </div>
          <div className="dashboardActions" style={{ marginTop: "12px" }}>
            <a className="secondaryButton" href="/research/analysis">
              前往在线分析任务导出产物
            </a>
            <a className="secondaryButton" href="/research/benchmarks">
              前往离线基准与群体网络
            </a>
          </div>
        </section>
      ) : null}

      {!capabilitiesLoading && canExportRawTables ? (
        <>
      <section className="guidanceBox" aria-label="科研宽表与脱敏文本导出">
        <div className="sectionTitleRow">
          <div>
            <h2>科研宽表与脱敏文本导出</h2>
            <p className="rdScopeFootnote">适用于 SPSS、R 与 Excel 直接统计分析，支持 CSV 与 JSON 双格式及日期区间筛选。</p>
          </div>
          <span className="countBadge">{activeResearchMeta.label}</span>
        </div>

        <div className={`status compact ${researchState.status}`} style={{ marginTop: "10px" }}>
          {researchState.message}
        </div>

        <div className="dashboardGrid goalsGrid" style={{ marginTop: "16px" }}>
          <section className="listPanel" aria-label="科研宽表参数设置">
            <div className="sectionTitleRow">
              <h3>导出格式与参数</h3>
              <button
                className="secondaryButton"
                type="button"
                onClick={() => void refreshResearchCatalog()}
                disabled={researchCatalogStatus === "loading"}
              >
                {researchCatalogStatus === "loading" ? "刷新量表中..." : "刷新量表目录"}
              </button>
            </div>

            <label className="tokenField">
              科研表类型
              <select
                value={researchType}
                onChange={(event) => {
                  setResearchType(event.target.value as ResearchWideExportType);
                  setConfirmRawText(false);
                }}
              >
                {RESEARCH_WIDE_TYPES.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.label}
                  </option>
                ))}
              </select>
            </label>

            <p className="muted">{activeResearchMeta.note}</p>

            {activeResearchMeta.scaleMode === "one" || activeResearchMeta.scaleMode === "optional" ? (
              <label className="tokenField">
                {activeResearchMeta.scaleMode === "one" ? "选择量表（必选）" : "筛选量表（可选，留空为全部）"}
                <select value={selectedWorksheetId} onChange={(event) => setSelectedWorksheetId(event.target.value)}>
                  <option value="">{activeResearchMeta.scaleMode === "one" ? "请选择一份量表" : "全部量表"}</option>
                  {researchCatalog.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.title}（{item.question_count} 题）
                    </option>
                  ))}
                </select>
              </label>
            ) : null}

            {activeResearchMeta.scaleMode === "multi" ? (
              <fieldset className="participantMessageBox">
                <legend>勾选需要并排导出的量表（不勾选则默认全部）</legend>
                {researchCatalog.length > 0 ? (
                  <div style={{ display: "flex", flexWrap: "wrap", gap: "8px" }}>
                    {researchCatalog.map((item) => {
                      const checked = selectedWorksheetIds.includes(item.id);
                      return (
                        <label key={item.id} className="tokenField inlineCheck" style={{ margin: 0, width: "auto" }}>
                          <input type="checkbox" checked={checked} onChange={() => toggleMultiWorksheet(item.id)} />
                          {item.title}（{item.question_count} 题）
                        </label>
                      );
                    })}
                  </div>
                ) : (
                  <p className="muted">{researchCatalogNote || "尚未读取到开放量表，直接下载将导出全部量表。"}</p>
                )}
              </fieldset>
            ) : null}

            {researchType === "texts" ? (
              <>
                <label className="tokenField">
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

                <label className="tokenField">
                  伦理与研究用途说明（必填）
                  <input
                    type="text"
                    value={researchEthicsPurpose}
                    onChange={(event) => setResearchEthicsPurpose(event.target.value)}
                    placeholder="例如：2026 秋季试点定性编码复核，仅内部加密环境使用"
                  />
                </label>

                <label className="tokenField inlineCheck">
                  <input
                    type="checkbox"
                    checked={confirmRawText}
                    onChange={(event) => setConfirmRawText(event.target.checked)}
                  />
                  确认本次导出包含脱敏自由文本（人名与学校名需人工通读复核），仅用于已授权研究且用后清理。
                </label>
              </>
            ) : null}

            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: "12px" }}>
              <label className="tokenField">
                开始日期（可选）
                <input
                  type="date"
                  value={researchDateFrom}
                  onChange={(event) => setResearchDateFrom(event.target.value)}
                />
              </label>

              <label className="tokenField">
                结束日期（可选）
                <input
                  type="date"
                  value={researchDateTo}
                  onChange={(event) => setResearchDateTo(event.target.value)}
                />
              </label>
            </div>

            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: "12px" }}>
              <label className="tokenField">
                导出上限（{activeResearchMeta.unit}）
                <select value={researchLimit} onChange={(event) => setResearchLimit(Number(event.target.value))}>
                  {RESEARCH_EXPORT_LIMITS.map((limitValue) => (
                    <option key={limitValue} value={limitValue}>
                      最多 {limitValue} {activeResearchMeta.unit}
                    </option>
                  ))}
                </select>
              </label>

              <label className="tokenField">
                文件格式
                <select value={researchFormat} onChange={(event) => setResearchFormat(event.target.value as ResearchExportFormat)}>
                  <option value="csv">CSV（Excel 直接打开）</option>
                  <option value="json">JSON（结构化数组）</option>
                </select>
              </label>
            </div>

            <label className="tokenField">
              按指定参与者编号筛选（可选）
              <input
                type="text"
                value={researchUserId}
                onChange={(event) => setResearchUserId(event.target.value)}
                placeholder="留空则导出全部授权参与者"
              />
            </label>

            <label className="tokenField inlineCheck">
              <input
                type="checkbox"
                checked={researchHighRiskConfirmed}
                onChange={(event) => setResearchHighRiskConfirmed(event.target.checked)}
              />
              高风险记录二次确认（当导出结果命中高风险标记时需勾选）
            </label>

            <div className="dashboardActions exportActions">
              <button
                className="secondaryButton"
                type="button"
                onClick={() => void previewResearchExport()}
                disabled={researchState.status === "loading"}
              >
                {researchState.status === "loading" ? "读取中..." : "预览前几行"}
              </button>
              <button
                className="primaryButton"
                type="button"
                onClick={() => void saveResearchExport()}
                disabled={
                  researchState.status === "loading" ||
                  (researchType === "texts" && (!confirmRawText || !researchEthicsPurpose.trim()))
                }
              >
                下载 {researchFormat.toUpperCase()} 文件
              </button>
            </div>
          </section>

          <section className="detailPanel" aria-label="科研导出预览">
            <div className="sectionTitleRow">
              <h3>预览与口径</h3>
              <span className="countBadge">{researchFormat.toUpperCase()}</span>
            </div>
            <div className="detailContent">
              <DetailRow label="导出类型" value={activeResearchMeta.label} />
              <DetailRow label="认证方式" value="当前已登录的管理员账号" />
              <DetailRow
                label="日期筛选"
                value={researchDateFrom || researchDateTo ? `${researchDateFrom || "不限"} 至 ${researchDateTo || "不限"}` : "全部时间"}
              />
              <DetailRow label="隐私脱敏口径" value={researchType === "texts" ? "自动遮盖联系方式与证件号，需人工二次核查" : "默认匿名化，不含自由原文"} />
              {researchCatalogNote ? <p className="muted">{researchCatalogNote}</p> : null}
              <section className="guidanceBox" aria-label="科研预览内容">
                <h4>导出预览</h4>
                {researchState.previewText ? (
                  <pre className="csvPreview">{researchState.previewText}</pre>
                ) : (
                  <p>
                    {researchState.status === "success"
                      ? "当前筛选条件下暂无可导出的数据行，可调整日期区间或筛选条件后重新预览。"
                      : "点击「预览前几行」可先核对表头与脱敏字段结构，确认后再下载文件。"}
                  </p>
                )}
              </section>
            </div>
          </section>
        </div>
      </section>

      <section className="guidanceBox" aria-label="常规业务数据表导出" style={{ marginTop: "20px" }}>
        <div className="sectionTitleRow">
          <div>
            <h2>常规业务数据表导出</h2>
            <p className="rdScopeFootnote">按模块与可选日期区间导出目标、情绪记录、练习打卡、周报或变量词典 CSV。</p>
          </div>
          <span className="countBadge">共 {ADMIN_EXPORT_TYPES.length} 类</span>
        </div>

        <div className={`status compact ${state.status}`} style={{ marginTop: "10px" }}>
          {state.message}
        </div>

        <div className="dashboardGrid goalsGrid" style={{ marginTop: "16px" }}>
          <section className="listPanel" aria-label="常规导出设置">
            <label className="tokenField">
              数据表类型
              <select value={exportType} onChange={(event) => setExportType(event.target.value as ExportType)}>
                {ADMIN_EXPORT_TYPES.map((type) => (
                  <option key={type} value={type}>
                    {EXPORT_TYPE_LABELS[type] || type}
                  </option>
                ))}
              </select>
            </label>

            <p className="muted">{selectedNote}</p>

            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: "12px" }}>
              <label className="tokenField">
                开始日期（可选）
                <input
                  type="date"
                  value={canFilterByDate ? dateFrom : ""}
                  disabled={!canFilterByDate}
                  onChange={(event) => setDateFrom(event.target.value)}
                />
              </label>

              <label className="tokenField">
                结束日期（可选）
                <input
                  type="date"
                  value={canFilterByDate ? dateTo : ""}
                  disabled={!canFilterByDate}
                  onChange={(event) => setDateTo(event.target.value)}
                />
              </label>
            </div>

            <label className="tokenField">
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
              <label className="tokenField">
                模块类型筛选（可选）
                <input
                  type="text"
                  value={moduleType}
                  onChange={(event) => setModuleType(event.target.value)}
                  placeholder="例如 student_profile"
                />
              </label>
            ) : null}

            {needsHighRiskConfirmation ? (
              <label className="tokenField inlineCheck">
                <input
                  type="checkbox"
                  checked={highRiskConfirmed}
                  onChange={(event) => setHighRiskConfirmed(event.target.checked)}
                />
                确认本次导出可能包含高风险标记记录（不含自由文本原文）。
              </label>
            ) : null}

            <div className="dashboardActions exportActions">
              <button className="secondaryButton" type="button" onClick={() => void previewExport()} disabled={state.status === "loading"}>
                预览 CSV
              </button>
              <button className="primaryButton" type="button" onClick={() => void saveExport()} disabled={state.status === "loading"}>
                下载 CSV
              </button>
            </div>
          </section>

          <section className="detailPanel" aria-label="常规导出预览">
            <div className="sectionTitleRow">
              <h3>数据表预览</h3>
              <span className="countBadge">{EXPORT_TYPE_LABELS[exportType] || exportType}</span>
            </div>
            <div className="detailContent">
              <DetailRow label="数据表" value={EXPORT_TYPE_LABELS[exportType] || exportType} />
              <DetailRow
                label="日期筛选"
                value={canFilterByDate && (dateFrom || dateTo) ? `${dateFrom || "不限"} 至 ${dateTo || "不限"}` : "全部时间"}
              />
              <DetailRow label="说明" value={selectedNote} />
              <section className="guidanceBox" aria-label="CSV 预览">
                <h4>前 7 行脱敏预览</h4>
                {state.previewText ? (
                  <pre className="csvPreview">{state.previewText}</pre>
                ) : (
                  <p>
                    {state.status === "success"
                      ? "当前筛选条件下暂无可导出记录，可调整日期区间或更换数据表类型后重试。"
                      : "点击「预览 CSV」查看字段结构；自由文本字段在预览中自动隐藏。"}
                  </p>
                )}
              </section>
            </div>
          </section>
        </div>
      </section>
        </>
      ) : null}

      <section className="guidanceBox" aria-label="脱敏离线文本分析聚合摘要导出" style={{ marginTop: "20px" }}>
        <div className="sectionTitleRow">
          <div>
            <h2>脱敏离线文本分析聚合摘要导出</h2>
            <p className="rdScopeFootnote">面向全部授权研究成员，仅含去标识化统计汇总，不含任何个人或自由文本原文。</p>
          </div>
          <span className="countBadge">JSON 聚合摘要</span>
        </div>

        <div className={`status compact ${textSummaryStatus}`} style={{ marginTop: "10px" }}>
          {textSummaryMessage}
        </div>

        <div className="dashboardActions exportActions" style={{ marginTop: "12px" }}>
          <button
            className="secondaryButton"
            type="button"
            onClick={() => void refreshTextSummary()}
            disabled={textSummaryStatus === "loading"}
          >
            {textSummaryStatus === "loading" ? "读取中..." : "刷新聚合摘要"}
          </button>
          <button
            className="primaryButton"
            type="button"
            onClick={downloadTextSummaryJson}
            disabled={!textSummary || textSummaryStatus === "loading"}
          >
            导出聚合摘要 JSON
          </button>
        </div>

        {textSummary ? (
          <pre className="csvPreview" style={{ marginTop: "12px" }}>
            {JSON.stringify(textSummary, null, 2).slice(0, 2000)}
          </pre>
        ) : null}
      </section>

      {exportHistory ? (
        <section className="guidanceBox" aria-label="最近导出审计记录" style={{ marginTop: "20px" }}>
          <div className="sectionTitleRow">
            <h2>最近导出审计记录</h2>
            <span className="countBadge">累计 {exportHistory.total_count} 次</span>
          </div>
          {exportHistory.items.length > 0 ? (
            <table className="rdExportTable" style={{ marginTop: "10px" }}>
              <thead>
                <tr>
                  <th>导出时间</th>
                  <th>数据类型</th>
                  <th>导出条数</th>
                  <th>操作人</th>
                  <th>内容范围</th>
                </tr>
              </thead>
              <tbody>
                {exportHistory.items.map((record) => (
                  <tr key={record.id}>
                    <td>{formatTime(record.created_at)}</td>
                    <td>{EXPORT_TYPE_LABELS[record.export_type] || record.export_type}</td>
                    <td>{record.row_count} 行</td>
                    <td>{record.actor_label}</td>
                    <td>
                      {record.raw_text_included ? "脱敏原文" : "结构化数据"}
                      {record.contains_high_risk ? "（含高风险标记）" : ""}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p className="emptyState">暂无导出记录。</p>
          )}
        </section>
      ) : null}
    </section>
  );
}

function DetailRow({ label, value }: { label: string; value?: string | number | null }) {
  return (
    <div className="detailRow">
      <span className="detailLabel">{label}</span>
      <span className="detailValue">{value ?? "未填写"}</span>
    </div>
  );
}
