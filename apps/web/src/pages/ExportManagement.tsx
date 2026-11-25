import { PageHeader } from "../components/WebUi";
import { useEffect, useMemo, useState } from "react";

import { ADMIN_EXPORT_TYPES } from "../../../../shared/constants/api";
import { formatSafeHomeError, SafeHomeApiClient } from "../services/safehomeApi";
import { getStoredAdminToken, setStoredAdminToken } from "../services/adminToken";
import {
  buildResearchExportUrl,
  downloadResearchExport,
  fetchResearchExport,
  formatResearchSyncError,
  listAssessmentCatalog,
  RESEARCH_TEXT_SOURCES,
  type ResearchAssessmentCatalogItem,
  type ResearchExportFormat,
  type ResearchTextSourceKey,
  type ResearchWideExportType,
} from "../services/domains/researchSyncApi";
import { DomainApiError } from "../services/domains/httpClient";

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
    note: "每人一行，所选量表依次并排；同一量表多次填写自动展开为“第1次、第2次…”并附北京时间。不勾选量表则默认导出全部。",
  },
  {
    id: "assessment_wide",
    label: "单量表按题宽表（问卷星式）",
    unit: "份答卷",
    scaleMode: "one",
    note: "必选一份量表，每份答卷一行：总分、各维度分，随后每道题一列（列名为题干，格内为该题得分）。",
  },
  {
    id: "assessment_items",
    label: "测评逐题作答长表",
    unit: "份答卷",
    scaleMode: "optional",
    note: "每道已作答题一行：题号、题干、选项、原始分与计分维度。自由文字题仅导出字数，原文需在脱敏原文导出中获取。",
  },
  {
    id: "texts",
    label: "4 源脱敏自由文本原文导出",
    unit: "条",
    scaleMode: "none",
    note: "导出用户自由填写原文（情绪日记 / 练习感想 / 温度计备注 / 量表文字题）。手机号、邮箱、证件号与 IP 自动遮盖，人名与学校名无法自动识别，每次导出均需伦理二次确认并记入审计。",
  },
];

const RESEARCH_EXPORT_LIMITS: readonly number[] = [1000, 5000];

const api = new SafeHomeApiClient();

const EXPORT_TYPE_LABELS: Record<ExportType, string> = {
  goals: "目标数据",
  diaries: "情绪记录",
  feedback: "反馈结果",
  checkins: "练习尝试记录",
  assessments: "测一测结果",
  profile: "学生画像",
  student_profiles: "学生画像 KMeans",
  records: "研究摘要",
  student_followups: "学生追踪记录",
  sandplay: "沙盘表达记录",
  parent_assessments: "家长双量表",
  raw_wide: "家长原始宽表",
  long: "家长长表",
  codebook: "量表 Codebook",
  reports: "周报记录",
  supervision: "督导请求",
  cards: "训练卡内容",
};

const EXPORT_TYPE_NOTES: Record<ExportType, string> = {
  goals: "用于查看试点目标设定情况。",
  diaries: "用于查看家长提交的情绪事件记录。",
  feedback: "用于查看规则反馈结果和推荐卡片线索。",
  checkins: "用于查看训练卡练习后的尝试和复盘情况。",
  assessments: "用于查看测一测填写结果。",
  profile: "用于导出学生画像摘要，默认匿名化且不含自由文本原文。",
  student_profiles: "用于导出学生 KMeans/PCA 画像摘要，默认匿名化且不含自由文本原文。",
  records: "用于导出统一研究摘要，可按 module_type 筛选。",
  student_followups: "用于导出学生画像后的追踪反馈、任务完成和状态评分。",
  sandplay: "用于导出学生沙盘式表达任务摘要，不默认导出完整自由文本原文。",
  parent_assessments: "用于导出家长双量表报告摘要、量表均分和质量标记。",
  raw_wide: "用于研究清洗的家长双量表原始宽表，仅导出同意研究使用的数据。",
  long: "用于统计分析的家长双量表长表，仅导出同意研究使用的数据。",
  codebook: "用于说明学生画像量表和家长双量表的题目、维度和反向计分。",
  reports: "用于查看已经生成的周度复盘记录。",
  supervision: "用于查看家长提交的人工补充支持请求。",
  cards: "用于查看后端训练卡表中的内容快照。",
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
      if (char === "\r" && next === "\n") {
        index += 1;
      }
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
  if (/[",\r\n]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

function buildSafeCsvPreview(text: string) {
  const normalized = text.replace(/^\uFEFF/, "").trim();
  if (!normalized) {
    return "";
  }

  const rows = parseCsvRows(normalized);
  const [headers = [], ...dataRows] = rows;
  const previewRows = [headers, ...dataRows.slice(0, 7)].map((row, rowIndex) => {
    if (rowIndex === 0) {
      return row;
    }
    return row.map((value, index) => {
      const fieldName = headers[index] || "";
      return SENSITIVE_PREVIEW_FIELDS.has(fieldName) && value ? "[已隐藏]" : value;
    });
  });

  return previewRows.map((row) => row.map(csvCell).join(",")).join("\n");
}

export function ExportManagement() {
  const [exportType, setExportType] = useState<ExportType>("diaries");
  const [userId, setUserId] = useState("");
  const [moduleType, setModuleType] = useState("");
  const [highRiskConfirmed, setHighRiskConfirmed] = useState(false);
  const [adminToken, setAdminToken] = useState(getStoredAdminToken);
  const [state, setState] = useState<ExportState>({
    status: "idle",
    message: "请选择导出类型，可先预览 CSV 前几行，再按需保存文件。",
    previewText: "",
  });

  // 双端同步：问卷星式科研宽表与 4 源脱敏文本导出状态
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
  const [researchEthicsPurpose, setResearchEthicsPurpose] = useState("");
  const [confirmRawText, setConfirmRawText] = useState(false);
  const [researchHighRiskConfirmed, setResearchHighRiskConfirmed] = useState(false);
  const [researchState, setResearchState] = useState<ExportState>({
    status: "idle",
    message: "支持与小程序研究者工作台一致的 4 种科研宽表与脱敏原文格式，下载时自动携带身份令牌并记录审计。",
    previewText: "",
  });

  const activeResearchMeta = useMemo(
    () => RESEARCH_WIDE_TYPES.find((item) => item.id === researchType) || RESEARCH_WIDE_TYPES[0],
    [researchType],
  );

  async function refreshResearchCatalog(tokenOverride?: string) {
    setResearchCatalogStatus("loading");
    setResearchCatalogNote("");
    try {
      const items = await listAssessmentCatalog(tokenOverride ?? adminToken.trim());
      setResearchCatalog(items);
      setResearchCatalogStatus("success");
      setSelectedWorksheetId((current) => current || items[0]?.id || "");
    } catch (error) {
      setResearchCatalogStatus("error");
      setResearchCatalogNote(formatResearchSyncError(error, "量表目录暂未加载，登录后可点击“刷新量表目录”重试。"));
    }
  }

  useEffect(() => {
    void refreshResearchCatalog(getStoredAdminToken().trim());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const researchExportParams = useMemo(
    () => ({
      type: researchType,
      limit: researchLimit,
      format: researchFormat,
      user_id: researchUserId.trim() || undefined,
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
      adminToken: adminToken.trim(),
    }),
    [
      activeResearchMeta.scaleMode,
      adminToken,
      confirmRawText,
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

  const researchExportUrl = useMemo(
    () => buildResearchExportUrl(researchExportParams),
    [researchExportParams],
  );

  function toggleMultiWorksheet(worksheetId: string) {
    setSelectedWorksheetIds((current) =>
      current.includes(worksheetId)
        ? current.filter((item) => item !== worksheetId)
        : [...current, worksheetId],
    );
  }

  function validateResearchExport(): string | null {
    if (researchType === "assessment_wide" && !selectedWorksheetId.trim()) {
      return "单量表按题宽表导出前，请先选择一份量表。";
    }
    if (researchType === "texts") {
      if (!researchEthicsPurpose.trim()) {
        return "导出脱敏自由文本前，请先填写本次伦理研究用途说明。";
      }
      if (!confirmRawText) {
        return "请先勾选脱敏原文二次确认框，确认仅用于授权研究且使用后及时清理。";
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
        result.format === "json"
          ? result.text.slice(0, 2600)
          : researchType === "texts"
            ? result.text.split(/\r?\n/).slice(0, 8).join("\n")
            : buildSafeCsvPreview(result.text);
      setResearchState({
        status: "success",
        message:
          result.rowCount > 0
            ? `已读取预览（共 ${result.rowCount} 行数据，格式：${result.format.toUpperCase()}）。`
            : "当前筛选条件下暂无可导出的数据记录。",
        previewText: preview || "empty",
      });
    } catch (error) {
      if (error instanceof DomainApiError && error.code === "high_risk_export_confirmation_required") {
        setResearchState({
          status: "error",
          message: `${error.message} 请勾选下方“高风险记录二次确认”后重试。`,
          previewText: "",
        });
        return;
      }
      setResearchState({
        status: "error",
        message: formatResearchSyncError(error, "科研导出预览失败，请确认权限与后端状态。"),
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
    setResearchState((current) => ({
      ...current,
      status: "loading",
      message: "正在生成并下载科研数据文件...",
    }));
    try {
      const result = await downloadResearchExport(researchExportParams);
      setResearchState((current) => ({
        ...current,
        status: "success",
        message:
          result.rowCount > 0
            ? `已触发下载：${result.filename}（共 ${result.rowCount} 行数据，已写入后台审计日志）。`
            : `已下载 ${result.filename}，但当前筛选条件下无可导出数据行。`,
      }));
    } catch (error) {
      setResearchState((current) => ({
        ...current,
        status: "error",
        message: formatResearchSyncError(error, "科研导出下载失败，请确认账号权限与参数后重试。"),
      }));
    }
  }

  const exportUrl = useMemo(() => {
    return api.buildAdminExportUrl({
      type: exportType,
      user_id: userId.trim() || undefined,
      module_type: exportType === "records" ? moduleType.trim() || undefined : undefined,
      confirm_high_risk: highRiskConfirmed || undefined,
    });
  }, [exportType, highRiskConfirmed, moduleType, userId]);

  const canFilterByUser = !["cards", "codebook", "raw_wide", "long"].includes(exportType);
  const canFilterByModule = exportType === "records";
  const needsHighRiskConfirmation = ["profile", "student_profiles", "records"].includes(exportType);
  const selectedNote = EXPORT_TYPE_NOTES[exportType];

  async function readCsvBlob() {
    return api.downloadAdminExport({
      type: exportType,
      user_id: canFilterByUser ? userId.trim() || undefined : undefined,
      module_type: canFilterByModule ? moduleType.trim() || undefined : undefined,
      confirm_high_risk: highRiskConfirmed,
      adminToken: adminToken.trim(),
    });
  }

  async function previewExport() {
    setState({
      status: "loading",
      message: "正在读取导出内容...",
      previewText: "",
    });

    try {
      const blob = await readCsvBlob();
      const text = (await blob.text()).replace(/^\uFEFF/, "");
      const preview = buildSafeCsvPreview(text);

      setState({
        status: "success",
        message: preview ? "已读取 CSV 预览。" : "接口返回为空内容。",
        previewText: preview || "empty",
      });
    } catch (error) {
      setState({
        status: "error",
        message: formatSafeHomeError(error, "读取失败，请确认 backend 是否已启动，令牌是否正确。"),
        previewText: "",
      });
    }
  }

  async function saveExport() {
    setState((current) => ({
      ...current,
      status: "loading",
      message: "正在准备 CSV 文件...",
    }));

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

      setState((current) => ({
        ...current,
        status: "success",
        message: "CSV 文件已准备完成。",
      }));
    } catch (error) {
      setState((current) => ({
        ...current,
        status: "error",
        message: formatSafeHomeError(error, "导出失败，请确认 backend 是否已启动，令牌是否正确。"),
      }));
    }
  }

  return (
    <section className="dashboardShell exportPage" aria-label="数据导出后台">
      <PageHeader className="dashboardHeader">
        <div>
          <p className="eyebrow">Data Export</p>
          <h1>数据导出</h1>
          <p className="summary">复用现有后台 CSV 导出接口，用于试点数据核对和研究资料整理。导出前请确认授权和脱敏要求。</p>
        </div>
        <div className="dashboardActions">
          <a className="secondaryButton" href="/dashboard">
            返回总览
          </a>
          <button className="primaryButton" type="button" onClick={previewExport} disabled={state.status === "loading"}>
            {state.status === "loading" ? "读取中..." : "预览 CSV"}
          </button>
        </div>
      </PageHeader>

      <div className={`status ${state.status}`}>{state.message}</div>

      <section className="guidanceBox" aria-label="导出前确认">
        <h2>导出前确认</h2>
        <p>
          导出前请确认用户授权、研究授权和脱敏要求。后端已按字段白名单输出 CSV，页面预览仍会再次隐藏可能敏感字段。保存后请按 docs/数据字典.md 核对字段用途。
        </p>
      </section>

      <div className="metricGrid" aria-label="导出概况">
        <MetricCard label="导出类型" value={ADMIN_EXPORT_TYPES.length} />
        <MetricCard label="当前类型" value={EXPORT_TYPE_LABELS[exportType]} />
        <MetricCard label="用户筛选" value={canFilterByUser ? "可用" : "不适用"} />
        <MetricCard label="高风险确认" value={needsHighRiskConfirmation ? "需要关注" : "不适用"} />
      </div>

      <div className="dashboardGrid goalsGrid">
        <section className="listPanel" aria-label="导出设置">
          <div className="sectionTitleRow">
            <h2>导出设置</h2>
            <span className="countBadge">只读</span>
          </div>

          <label className="tokenField">
            导出类型
            <select value={exportType} onChange={(event) => setExportType(event.target.value as ExportType)}>
              {ADMIN_EXPORT_TYPES.map((type) => (
                <option key={type} value={type}>
                  {EXPORT_TYPE_LABELS[type]}
                </option>
              ))}
            </select>
          </label>

          <label className="tokenField">
            用户 ID（可选）
            <input
              type="text"
              value={canFilterByUser ? userId : ""}
              disabled={!canFilterByUser}
              onChange={(event) => setUserId(event.target.value)}
              placeholder={canFilterByUser ? "例如 web_user_..." : "训练卡内容不按用户筛选"}
            />
          </label>

          <label className="tokenField">
            模块类型（records 可选）
            <input
              type="text"
              value={canFilterByModule ? moduleType : ""}
              disabled={!canFilterByModule}
              onChange={(event) => setModuleType(event.target.value)}
              placeholder={canFilterByModule ? "例如 student_profile" : "仅 records 导出可用"}
            />
          </label>

          <label className="tokenField">
            后台导出令牌
            <input
              type="password"
              value={adminToken}
              onChange={(event) => {
                setAdminToken(event.target.value);
                setStoredAdminToken(event.target.value);
              }}
              placeholder="请输入 X-Admin-Token"
            />
          </label>

          {needsHighRiskConfirmation ? (
            <label className="tokenField inlineCheck">
              <input type="checkbox" checked={highRiskConfirmed} onChange={(event) => setHighRiskConfirmed(event.target.checked)} />
              我确认本次导出可能包含高风险或需复核记录，且不会导出自由文本原文。
            </label>
          ) : null}

          <div className="dashboardActions exportActions">
            <button className="secondaryButton" type="button" onClick={previewExport} disabled={state.status === "loading"}>
              预览 CSV
            </button>
            <button className="primaryButton" type="button" onClick={saveExport} disabled={state.status === "loading"}>
              保存 CSV
            </button>
          </div>
        </section>

        <section className="detailPanel" aria-label="导出详情">
          <div className="sectionTitleRow">
            <h2>导出详情</h2>
            <span className="countBadge">{exportType}</span>
          </div>

          <div className="detailContent">
            <DetailRow label="当前类型" value={EXPORT_TYPE_LABELS[exportType]} />
            <DetailRow label="用途说明" value={selectedNote} />
            <DetailRow label="导出接口" value="GET /api/admin/export" />
            <DetailRow label="请求头" value="X-Admin-Token" />
            <DetailRow label="请求地址" value={exportUrl} />

            <section className="guidanceBox" aria-label="数据保护提示">
              <h3>数据保护提示</h3>
              <p>
                导出文件可能包含试点记录、联系方式或复盘文本。对外讨论、汇报或归档前，请先确认授权范围，并去除可识别个人身份的信息。
              </p>
            </section>

            <section className="guidanceBox" aria-label="数据字典">
              <h3>数据字典</h3>
              <p>字段名、中文含义、数据类型、脱敏状态、敏感性、研究用途和缺失说明已整理在本地文档：docs/数据字典.md。</p>
            </section>

            {needsHighRiskConfirmation ? (
              <section className="guidanceBox" aria-label="高风险导出确认">
                <h3>高风险确认</h3>
                <p>如果导出结果中包含高风险或需复核记录，后端会要求勾选确认后才能继续。导出仍默认不包含自由文本原文。</p>
              </section>
            ) : null}

            <section className="guidanceBox" aria-label="CSV 预览">
              <h3>CSV 预览</h3>
              {state.previewText ? <pre className="csvPreview">{state.previewText}</pre> : <p>点击“预览 CSV”后，这里会显示前几行内容；自由文本和敏感 JSON 字段会在预览中隐藏。</p>}
            </section>
          </div>
        </section>
      </div>

      <section
        className="guidanceBox"
        aria-label="问卷星式科研宽表与脱敏文本导出"
        style={{ marginTop: "24px" }}
      >
        <div className="sectionTitleRow">
          <div>
            <p className="eyebrow">双端同步 · 科研导出</p>
            <h2>问卷星式科研宽表与脱敏文本导出（双端同步）</h2>
          </div>
          <span className="countBadge">{researchType}</span>
        </div>
        <p>
          与小程序研究者工作台保持同一套后端字段与脱敏口径，支持 SPSS / R / Excel 直接分析的宽表、逐题长表以及 4 源脱敏自由文本原文导出。
        </p>

        <div className={`status compact ${researchState.status}`}>{researchState.message}</div>

        <div className="dashboardGrid goalsGrid" style={{ marginTop: "16px" }}>
          <section className="listPanel" aria-label="科研宽表与脱敏文本参数设置">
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
              科研导出类型
              <select
                value={researchType}
                onChange={(event) => {
                  setResearchType(event.target.value as ResearchWideExportType);
                  setConfirmRawText(false);
                }}
              >
                {RESEARCH_WIDE_TYPES.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.label}（{item.id}）
                  </option>
                ))}
              </select>
            </label>

            <p className="muted">{activeResearchMeta.note}</p>

            {activeResearchMeta.scaleMode === "one" || activeResearchMeta.scaleMode === "optional" ? (
              <label className="tokenField">
                {activeResearchMeta.scaleMode === "one" ? "选择量表（必选）" : "筛选量表（可选，留空为全部量表）"}
                <select
                  value={selectedWorksheetId}
                  onChange={(event) => setSelectedWorksheetId(event.target.value)}
                >
                  <option value="">
                    {activeResearchMeta.scaleMode === "one" ? "请选择一份量表" : "全部量表"}
                  </option>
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
                <legend>选择并排量表（不勾选则导出全部量表）</legend>
                {researchCatalog.length > 0 ? (
                  <div style={{ display: "flex", flexWrap: "wrap", gap: "8px" }}>
                    {researchCatalog.map((item) => {
                      const checked = selectedWorksheetIds.includes(item.id);
                      return (
                        <label
                          key={item.id}
                          className="tokenField inlineCheck"
                          style={{ margin: 0, width: "auto" }}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleMultiWorksheet(item.id)}
                          />
                          {item.title}（{item.question_count} 题）
                        </label>
                      );
                    })}
                  </div>
                ) : (
                  <p className="muted">
                    {researchCatalogNote || "尚未读取到开放量表；直接下载仍会按全部量表导出。"}
                  </p>
                )}
              </fieldset>
            ) : null}

            {researchType === "texts" ? (
              <>
                <label className="tokenField">
                  脱敏文本来源（4 源）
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
                    placeholder="例如：2026 秋季试点定性编码复核，仅团队内部加密环境使用"
                  />
                </label>

                <label className="tokenField inlineCheck">
                  <input
                    type="checkbox"
                    checked={confirmRawText}
                    onChange={(event) => setConfirmRawText(event.target.checked)}
                  />
                  我已确认本次导出包含用户自由填写原文（手机号、邮箱、证件号与 IP 自动遮盖，人名与学校名需人工通读复核），仅用于已授权研究用途，用完及时删除本地文件并接受审计记录。
                </label>
              </>
            ) : null}

            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: "12px" }}>
              <label className="tokenField">
                导出上限（{activeResearchMeta.unit}）
                <select
                  value={researchLimit}
                  onChange={(event) => setResearchLimit(Number(event.target.value))}
                >
                  {RESEARCH_EXPORT_LIMITS.map((limitValue) => (
                    <option key={limitValue} value={limitValue}>
                      最多 {limitValue} {activeResearchMeta.unit}
                    </option>
                  ))}
                </select>
              </label>

              <label className="tokenField">
                文件格式
                <select
                  value={researchFormat}
                  onChange={(event) => setResearchFormat(event.target.value as ResearchExportFormat)}
                >
                  <option value="csv">CSV（Excel UTF-8 BOM）</option>
                  <option value="json">JSON（结构化研究数组）</option>
                </select>
              </label>
            </div>

            <label className="tokenField">
              指定用户 ID（可选）
              <input
                type="text"
                value={researchUserId}
                onChange={(event) => setResearchUserId(event.target.value)}
                placeholder="留空则导出全部研究授权参与者"
              />
            </label>

            <label className="tokenField inlineCheck">
              <input
                type="checkbox"
                checked={researchHighRiskConfirmed}
                onChange={(event) => setResearchHighRiskConfirmed(event.target.checked)}
              />
              高风险记录二次确认（若后端返回高风险确认提示，勾选后继续）
            </label>

            <div className="dashboardActions exportActions">
              <button
                className="secondaryButton"
                type="button"
                onClick={() => void previewResearchExport()}
                disabled={researchState.status === "loading"}
              >
                {researchState.status === "loading" ? "读取中..." : "预览科研导出"}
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

          <section className="detailPanel" aria-label="科研宽表与脱敏文本导出详情">
            <div className="sectionTitleRow">
              <h3>同步导出详情与预览</h3>
              <span className="countBadge">{researchFormat.toUpperCase()}</span>
            </div>
            <div className="detailContent">
              <DetailRow label="导出类型" value={activeResearchMeta.label} />
              <DetailRow label="认证方式" value="Authorization: Bearer + 可选 X-Admin-Token" />
              <DetailRow label="确认参数" value={researchType === "texts" ? "confirm_raw_text=1" : "默认脱敏无原文"} />
              <DetailRow label="请求地址" value={researchExportUrl} />
              {researchCatalogNote ? <p className="muted">{researchCatalogNote}</p> : null}
              <section className="guidanceBox" aria-label="科研导出预览">
                <h4>导出内容预览</h4>
                {researchState.previewText ? (
                  <pre className="csvPreview">{researchState.previewText}</pre>
                ) : (
                  <p>点击“预览科研导出”可先核对表头与前几行脱敏结构，确认无误后再下载文件。</p>
                )}
              </section>
            </div>
          </section>
        </div>
      </section>
    </section>
  );
}

function MetricCard({ label, value }: { label: string; value: string | number }) {
  return (
    <article className="metricCard">
      <span>{label}</span>
      <strong>{value}</strong>
    </article>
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
