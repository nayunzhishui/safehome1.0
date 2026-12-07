import { PageHeader } from "../components/WebUi";
import { useEffect, useMemo, useState } from "react";

import trainingCardsContent from "../../../../content/training_cards.json";
import type { AdminWorksheet, AdminWorksheetInput } from "../../../../shared/types/api";
import { AppLink, useLocationState } from "../router";
import { governanceApi } from "../services/domainApi";
import { formatSafeHomeError } from "../services/safehomeApi";

type LoadStatus = "idle" | "loading" | "success" | "error";
type VisibilityFilter = "all" | "enabled" | "hidden";
type DetailTab = "config" | "preview";

interface ToastState {
  tone: "success" | "error" | "info";
  text: string;
}

type PendingNavigation =
  | { kind: "select"; id: string }
  | { kind: "create" }
  | null;

const allTrainingCards = trainingCardsContent.cards.map((card) => ({
  id: card.id,
  title: card.title,
  purpose: card.purpose || "",
}));

const cardTitleById = new Map(allTrainingCards.map((card) => [card.id, card.title]));

const SCALE_TO_WORKSHEET_ALIAS: Record<string, string> = {
  emotion_regulation_erq_gross: "emotion_regulation_erq",
};

const CATEGORY_OPTIONS: ReadonlyArray<string> = [
  "学生画像",
  "学生自助",
  "家长自助",
  "成人自助",
  "支持性测评",
];

const AUDIENCE_CLASS_OPTIONS: ReadonlyArray<{ value: string; label: string }> = [
  { value: "parent", label: "家长端（parent）" },
  { value: "student", label: "学生端（student）" },
  { value: "adult", label: "成人自助（adult）" },
  { value: "student_support", label: "学生支持（student_support）" },
  { value: "family", label: "家庭共建（family）" },
];

const REFLEX_NODE_OPTIONS: ReadonlyArray<{ value: string; label: string }> = [
  { value: "", label: "未绑定节点" },
  { value: "integrated_profile", label: "综合画像节点（integrated_profile）" },
  { value: "awareness", label: "情绪觉察（awareness）" },
  { value: "appraisal", label: "认知评估（appraisal）" },
  { value: "reaction", label: "情绪反应（reaction）" },
  { value: "emotion_skill", label: "情绪调节技能（emotion_skill）" },
  { value: "acceptance", label: "接纳与松动（acceptance）" },
  { value: "fusion", label: "认知解离（fusion）" },
  { value: "reflection", label: "反思功能（reflection）" },
  { value: "behavior", label: "行为习惯（behavior）" },
  { value: "motivation", label: "动机与投入（motivation）" },
  { value: "relationship_support", label: "关系支持（relationship_support）" },
  { value: "resource", label: "保护性资源（resource）" },
  { value: "state_observation", label: "状态观察（state_observation）" },
  { value: "trait_observation", label: "特质观察（trait_observation）" },
  { value: "transformation", label: "转化与修复（transformation）" },
  { value: "outcome", label: "结果与幸福感（outcome）" },
];

const REVIEW_STATUS_OPTIONS: ReadonlyArray<{ value: string; label: string }> = [
  { value: "production_approved", label: "生产已批准" },
  { value: "pilot_review_required", label: "试点待复核" },
  { value: "pending_review", label: "待人工复核" },
  { value: "pending_clinical_review", label: "待临床复核" },
  { value: "reviewed", label: "已审核" },
  { value: "draft", label: "草稿" },
  { value: "metadata_only", label: "仅元数据" },
  { value: "disabled", label: "已停用" },
];

const PROFILE_MODEL_LABELS: Record<string, string> = {
  task12_micro_ysq_relationship_18_profile_v1: "关系常见担心与期待画像模型（v1）",
  task12_regulatory_focus_relationship_18_profile_v1: "关系情境行动关注画像模型（v1）",
  task12_relationship_initiation_intention_action_profile_v1: "关系主动性意愿与行动画像模型（v1）",
  "2_李霞庆_父母反思功能对初中生情绪智力的影响_论文数据__2_李霞庆_父母反思功能对初中生情绪智力的影响_论文数据_研究一数据合集_父母调查数据_问卷星_sav__rfq8_reflective_functioning":
    "父母反思功能 RFQ-8 研究常模模型",
  "5_牛至旭_中年女性自我关怀现状及其对主观幸福感的影响__5_牛至旭_中年女性自我关怀现状及其对主观幸福感的影响_数据和问卷_数据_209份最终数据_sav__hplp_c_health_promoting_lifestyle":
    "健康促进生活方式 HPLP 研究常模模型",
};

const emptyForm: AdminWorksheetInput = {
  id: "",
  display_title: "",
  source_title: "",
  source_file: "",
  category: "支持性测评",
  audience_class: "student_support",
  reflex_node: "",
  profile_model_id: "",
  review_status: "pilot_review_required",
  enabled_for_user: false,
  boundary_notice: "本测评用于自我理解与练习匹配参考。",
  result_disclaimer: "结果供日常复盘参考，如需专业支持请咨询线下专业人员。",
  instructions: "",
  scoring: "",
  source_version: "manual_admin",
  source_type: "database_admin",
  pages: 1,
  sections: [],
  questions: [],
  recommended_card_ids: [],
};

function boolText(value?: boolean) {
  return value ? "用户端可见" : "已隐藏";
}

function normalizeList(value?: string | string[]) {
  if (Array.isArray(value)) return value.filter(Boolean);
  return String(value || "")
    .split(/[,，\n]/)
    .map((item) => item.trim())
    .filter(Boolean);
}

function formFromWorksheet(item: AdminWorksheet): AdminWorksheetInput {
  return {
    ...item,
    profile_model_id: item.profile_model_id || "",
    reflex_node: item.reflex_node || "",
    audience_class: item.audience_class || "student_support",
    review_status: item.review_status || "pilot_review_required",
    recommended_card_ids: normalizeList(item.recommended_card_ids),
    search_keywords: item.search_keywords || [],
  };
}

function serializeEditableForm(f: AdminWorksheetInput): string {
  return JSON.stringify({
    id: (f.id || "").trim(),
    display_title: (f.display_title || "").trim(),
    source_title: (f.source_title || "").trim(),
    source_file: (f.source_file || "").trim(),
    category: (f.category || "").trim(),
    audience_class: (f.audience_class || "").trim(),
    reflex_node: (f.reflex_node || "").trim(),
    profile_model_id: (f.profile_model_id || "").trim(),
    review_status: (f.review_status || "").trim(),
    boundary_notice: (f.boundary_notice || "").trim(),
    result_disclaimer: (f.result_disclaimer || "").trim(),
    recommended_card_ids: normalizeList(f.recommended_card_ids),
  });
}

function profileModelDisplay(modelId: string): string {
  if (!modelId) return "不绑定画像模型";
  if (PROFILE_MODEL_LABELS[modelId]) return PROFILE_MODEL_LABELS[modelId];
  return modelId.length > 44 ? `${modelId.slice(0, 22)}...${modelId.slice(-18)}` : modelId;
}

function escapeCsvCell(value: string | number | boolean | undefined | null): string {
  const text = String(value ?? "");
  if (/[",\r\n]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
  return text;
}

function downloadBlob(filename: string, content: string, mime: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

function extractDimensionsSummary(worksheet?: AdminWorksheet): Array<{ key: string; label: string; extra: string }> {
  if (!worksheet?.dimensions) return [];
  if (Array.isArray(worksheet.dimensions)) {
    return worksheet.dimensions.map((entry, idx) => {
      const obj = (entry || {}) as Record<string, unknown>;
      const key = String(obj.code || obj.id || obj.key || `D${idx + 1}`);
      const label = String(obj.label || obj.name || obj.title || key);
      const itemCount = Array.isArray(obj.item_ids) ? `含 ${obj.item_ids.length} 题` : "";
      return { key, label, extra: itemCount };
    });
  }
  if (typeof worksheet.dimensions === "object") {
    return Object.entries(worksheet.dimensions).map(([key, val]) => {
      if (val && typeof val === "object") {
        const obj = val as Record<string, unknown>;
        return {
          key,
          label: String(obj.label || obj.name || key),
          extra: Array.isArray(obj.items) ? `含 ${obj.items.length} 题` : "",
        };
      }
      return { key, label: String(val || key), extra: "" };
    });
  }
  return [];
}

export function WorksheetsManagement() {
  const location = useLocationState();
  const [worksheets, setWorksheets] = useState<AdminWorksheet[]>([]);
  const [selectedId, setSelectedId] = useState<string>("");
  const [visibilityFilter, setVisibilityFilter] = useState<VisibilityFilter>("all");
  const [categoryFilter, setCategoryFilter] = useState("");
  const [modelOnly, setModelOnly] = useState(false);
  const [keyword, setKeyword] = useState("");
  const [detailTab, setDetailTab] = useState<DetailTab>("config");
  const [form, setForm] = useState<AdminWorksheetInput>(emptyForm);
  const [baselineForm, setBaselineForm] = useState<AdminWorksheetInput>(emptyForm);
  const [cardSearch, setCardSearch] = useState("");
  const [status, setStatus] = useState<LoadStatus>("idle");
  const [toast, setToast] = useState<ToastState | null>(null);
  const [hideModalOpen, setHideModalOpen] = useState(false);
  const [pendingNav, setPendingNav] = useState<PendingNavigation>(null);

  const deepLinkScale = useMemo(() => {
    const params = new URLSearchParams(location.search);
    return (params.get("scale") || "").trim();
  }, [location.search]);

  const isDirty = useMemo(
    () => serializeEditableForm(form) !== serializeEditableForm(baselineForm),
    [form, baselineForm],
  );

  const distinctCategories = useMemo(() => {
    const set = new Set<string>(CATEGORY_OPTIONS);
    for (const item of worksheets) {
      if (item.category) set.add(item.category);
    }
    return Array.from(set);
  }, [worksheets]);

  const profileModelOptions = useMemo(() => {
    const ids = new Set<string>(Object.keys(PROFILE_MODEL_LABELS));
    for (const item of worksheets) {
      if (item.profile_model_id) ids.add(item.profile_model_id);
    }
    if (form.profile_model_id) ids.add(form.profile_model_id);
    return Array.from(ids);
  }, [worksheets, form.profile_model_id]);

  const enabledCount = useMemo(() => worksheets.filter((item) => item.enabled_for_user).length, [worksheets]);
  const hiddenCount = worksheets.length - enabledCount;
  const profileBoundCount = useMemo(() => worksheets.filter((item) => Boolean(item.profile_model_id)).length, [worksheets]);

  const filteredWorksheets = useMemo(() => {
    const q = keyword.trim().toLowerCase();
    return worksheets.filter((item) => {
      if (visibilityFilter === "enabled" && !item.enabled_for_user) return false;
      if (visibilityFilter === "hidden" && item.enabled_for_user) return false;
      if (categoryFilter && item.category !== categoryFilter) return false;
      if (modelOnly && !item.profile_model_id) return false;
      if (!q) return true;
      const hay = [
        item.id,
        item.display_title,
        item.source_title || "",
        item.category || "",
        item.profile_model_id || "",
        (item.search_keywords || []).join(" "),
      ]
        .join(" ")
        .toLowerCase();
      return hay.includes(q);
    });
  }, [worksheets, visibilityFilter, categoryFilter, modelOnly, keyword]);

  const selected = useMemo(() => worksheets.find((item) => item.id === selectedId), [selectedId, worksheets]);

  function findByScaleParam(items: AdminWorksheet[], param: string): AdminWorksheet | undefined {
    if (!param) return undefined;
    const aliased = SCALE_TO_WORKSHEET_ALIAS[param] || param;
    const lower = aliased.toLowerCase();
    return (
      items.find((item) => item.id === aliased) ||
      items.find((item) => item.id.toLowerCase() === lower) ||
      items.find((item) => item.id.toLowerCase().includes(lower) || lower.includes(item.id.toLowerCase()))
    );
  }

  async function loadWorksheets(preferredId?: string, showToastOnSuccess = false) {
    setStatus("loading");
    try {
      const response = await governanceApi.listAdminWorksheets();
      const items = response.items || [];
      setWorksheets(items);

      let targetItem: AdminWorksheet | undefined;
      if (preferredId) {
        targetItem = items.find((item) => item.id === preferredId);
      } else if (deepLinkScale) {
        targetItem = findByScaleParam(items, deepLinkScale);
      }
      if (!targetItem && selectedId) {
        targetItem = items.find((item) => item.id === selectedId);
      }
      if (!targetItem) {
        targetItem = items[0];
      }

      if (targetItem) {
        setSelectedId(targetItem.id);
        const mapped = formFromWorksheet(targetItem);
        setForm(mapped);
        setBaselineForm(mapped);
      } else {
        setSelectedId("");
        setForm({ ...emptyForm });
        setBaselineForm({ ...emptyForm });
      }
      setStatus("success");
      if (showToastOnSuccess) {
        setToast({ tone: "info", text: `已同步 ${items.length} 份测评题库最新配置。` });
      }
    } catch (error) {
      setStatus("error");
      setToast({
        tone: "error",
        text: formatSafeHomeError(error, "读取测评题库失败，请确认当前账号权限。"),
      });
    }
  }

  useEffect(() => {
    void loadWorksheets();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Handle ?scale= deep-link changes when worksheets are already loaded
  useEffect(() => {
    if (!deepLinkScale || worksheets.length === 0) return;
    const matched = findByScaleParam(worksheets, deepLinkScale);
    if (matched) {
      setVisibilityFilter("all");
      setCategoryFilter("");
      setModelOnly(false);
      setKeyword("");
      setSelectedId(matched.id);
      const mapped = formFromWorksheet(matched);
      setForm(mapped);
      setBaselineForm(mapped);
      setDetailTab("preview");
    }
  }, [deepLinkScale, worksheets]);

  function updateField<K extends keyof AdminWorksheetInput>(key: K, value: AdminWorksheetInput[K]) {
    setForm((current) => ({ ...current, [key]: value }));
  }

  function applySelection(id: string) {
    const item = worksheets.find((worksheet) => worksheet.id === id);
    setSelectedId(id);
    const next = item ? formFromWorksheet(item) : { ...emptyForm };
    setForm(next);
    setBaselineForm(next);
    setHideModalOpen(false);
  }

  function applyCreate() {
    setSelectedId("");
    const next = { ...emptyForm };
    setForm(next);
    setBaselineForm(next);
    setDetailTab("config");
    setHideModalOpen(false);
  }

  function requestSelectWorksheet(id: string) {
    if (id === selectedId) return;
    if (isDirty) {
      setPendingNav({ kind: "select", id });
      return;
    }
    applySelection(id);
  }

  function requestStartCreate() {
    if (isDirty) {
      setPendingNav({ kind: "create" });
      return;
    }
    applyCreate();
  }

  function confirmDiscardAndNavigate() {
    const nav = pendingNav;
    setPendingNav(null);
    if (!nav) return;
    if (nav.kind === "select") applySelection(nav.id);
    else applyCreate();
  }

  function toggleRecommendedCard(cardId: string) {
    const current = normalizeList(form.recommended_card_ids);
    const next = current.includes(cardId)
      ? current.filter((id) => id !== cardId)
      : [...current, cardId];
    updateField("recommended_card_ids", next);
  }

  async function saveWorksheet() {
    if (!form.id?.trim()) {
      setToast({ tone: "error", text: "请先填写量表编码。" });
      return;
    }
    if (!form.display_title?.trim()) {
      setToast({ tone: "error", text: "请先填写量表显示名称。" });
      return;
    }

    setStatus("loading");
    const payload: AdminWorksheetInput = {
      ...form,
      id: form.id.trim(),
      display_title: form.display_title.trim(),
      source_title: form.source_title || form.display_title,
      search_keywords: normalizeList(form.search_keywords),
      recommended_card_ids: normalizeList(form.recommended_card_ids),
      profile_model_id: form.profile_model_id || null,
      pages: Number(form.pages || 1),
    };
    if (!selected) {
      payload.enabled_for_user = false;
    } else if (payload.enabled_for_user) {
      delete payload.enabled_for_user;
    }

    try {
      const saved = selected
        ? await governanceApi.updateAdminWorksheet(selected.id, payload)
        : await governanceApi.createAdminWorksheet(payload);
      await loadWorksheets(saved.id, false);
      setToast({ tone: "success", text: `「${saved.display_title}」测评题库配置已保存。` });
    } catch (error) {
      setStatus("error");
      setToast({ tone: "error", text: formatSafeHomeError(error, "保存测评配置失败。") });
    }
  }

  async function confirmDisableWorksheet() {
    if (!selected || !selected.enabled_for_user) return;
    setHideModalOpen(false);
    setStatus("loading");
    try {
      const saved = await governanceApi.disableAdminWorksheet(selected.id);
      await loadWorksheets(saved.id, false);
      setToast({
        tone: "success",
        text: `已将「${saved.display_title}」从用户端隐藏，历史答卷数据继续保留。`,
      });
    } catch (error) {
      setStatus("error");
      setToast({ tone: "error", text: formatSafeHomeError(error, "隐藏测评入口失败。") });
    }
  }

  function exportWorksheetJson() {
    if (!selected) return;
    downloadBlob(
      `${selected.id}-题库配置.json`,
      JSON.stringify(selected, null, 2),
      "application/json;charset=utf-8",
    );
    setToast({ tone: "success", text: `已导出「${selected.display_title}」JSON 题库文件。` });
  }

  function exportWorksheetCsv() {
    if (!selected) return;
    const headers = ["题号", "题项编码", "题目文本", "题型", "归属维度", "反向计分", "选项与分值"];
    const rows = (selected.questions || []).map((q, idx) => [
      idx + 1,
      q.id,
      q.prompt,
      q.type === "text" ? "开放文本" : "量表题",
      q.dimension || "",
      q.reverse_scored ? "是" : "否",
      (q.options || []).map((opt) => `${opt.label}(${opt.score ?? opt.value})`).join(" / "),
    ]);
    const lines = [
      headers.map(escapeCsvCell).join(","),
      ...rows.map((row) => row.map(escapeCsvCell).join(",")),
    ];
    downloadBlob(`${selected.id}-题项明细.csv`, "\uFEFF" + lines.join("\r\n"), "text/csv;charset=utf-8");
    setToast({ tone: "success", text: `已导出「${selected.display_title}」${rows.length} 道题项 CSV。` });
  }

  const selectedCardIds = useMemo(() => normalizeList(form.recommended_card_ids), [form.recommended_card_ids]);

  const filteredPickerCards = useMemo(() => {
    const q = cardSearch.trim().toLowerCase();
    if (!q) return allTrainingCards;
    return allTrainingCards.filter(
      (card) =>
        card.title.toLowerCase().includes(q) ||
        card.id.toLowerCase().includes(q) ||
        card.purpose.toLowerCase().includes(q),
    );
  }, [cardSearch]);

  const dimensionsSummary = useMemo(() => extractDimensionsSummary(selected), [selected]);

  return (
    <section className="dashboardShell recordWorkspacePage" aria-label="测评题库管理">
      <PageHeader className="dashboardHeader">
        <div>
          <h1>测评题库管理</h1>
          <p className="summary">配置网站与小程序端开放的测评入口、分类分组、推荐训练卡、画像模型绑定并核查题项与计分明细。</p>
        </div>
        <div className="dashboardActions">
          <AppLink className="secondaryButton" to="/content/scales">
            量表目录审核
          </AppLink>
          <button
            className="secondaryButton"
            type="button"
            onClick={() => void loadWorksheets(selectedId || undefined, true)}
            disabled={status === "loading"}
          >
            {status === "loading" ? "同步中..." : "刷新题库"}
          </button>
        </div>
      </PageHeader>

      {toast ? (
        <div
          className={`wbToast wbToast--${toast.tone}`}
          role={toast.tone === "error" ? "alert" : "status"}
          aria-live="polite"
        >
          <span>{toast.text}</span>
          <button type="button" className="wbToastDismiss" aria-label="关闭提示" onClick={() => setToast(null)}>
            ×
          </button>
        </div>
      ) : null}

      <div className="metricGrid" aria-label="题库概况">
        <button
          type="button"
          className={`wbMetricButton ${visibilityFilter === "all" && !modelOnly ? "isActive" : ""}`}
          onClick={() => {
            setVisibilityFilter("all");
            setModelOnly(false);
          }}
        >
          <span>题库总量</span>
          <strong className="wbTabular">{worksheets.length}</strong>
          <span className="wbMetricSub">点击展示全部测评题库</span>
        </button>
        <button
          type="button"
          className={`wbMetricButton ${visibilityFilter === "enabled" && !modelOnly ? "isActive" : ""}`}
          onClick={() => {
            setModelOnly(false);
            setVisibilityFilter((current) => (current === "enabled" ? "all" : "enabled"));
          }}
        >
          <span>用户端可见</span>
          <strong className="wbTabular">{enabledCount}</strong>
          <span className="wbMetricSub">网站与小程序已开放填写</span>
        </button>
        <button
          type="button"
          className={`wbMetricButton ${visibilityFilter === "hidden" && !modelOnly ? "isActive" : ""}`}
          onClick={() => {
            setModelOnly(false);
            setVisibilityFilter((current) => (current === "hidden" ? "all" : "hidden"));
          }}
        >
          <span>暂不开放</span>
          <strong className="wbTabular">{hiddenCount}</strong>
          <span className="wbMetricSub">已从用户端隐藏的入口</span>
        </button>
        <button
          type="button"
          className={`wbMetricButton ${modelOnly ? "isActive" : ""}`}
          onClick={() => setModelOnly((current) => !current)}
        >
          <span>已绑画像模型</span>
          <strong className="wbTabular">{profileBoundCount}</strong>
          <span className="wbMetricSub">点击筛选已绑定常模/画像模型</span>
        </button>
      </div>

      <div className="wbToolbar" aria-label="筛选题库">
        <div className="wbSegmented" role="tablist" aria-label="按开放状态筛选">
          {(
            [
              { key: "all", label: "全部", count: worksheets.length },
              { key: "enabled", label: "已开放", count: enabledCount },
              { key: "hidden", label: "已隐藏", count: hiddenCount },
            ] as const
          ).map((tab) => (
            <button
              key={tab.key}
              type="button"
              role="tab"
              aria-selected={visibilityFilter === tab.key}
              className={`wbSegmentedBtn ${visibilityFilter === tab.key ? "isActive" : ""}`}
              onClick={() => setVisibilityFilter(tab.key)}
            >
              <span>{tab.label}</span>
              <span className="wbSegmentedCount">{tab.count}</span>
            </button>
          ))}
        </div>

        <select
          className="wbSelect"
          aria-label="按主题分类筛选"
          value={categoryFilter}
          onChange={(event) => setCategoryFilter(event.target.value)}
        >
          <option value="">全部分类</option>
          {distinctCategories.map((cat) => (
            <option key={cat} value={cat}>
              {cat}
            </option>
          ))}
        </select>

        <div className="wbSearchBox" style={{ flex: "1 1 260px" }}>
          <input
            value={keyword}
            onChange={(event) => setKeyword(event.target.value)}
            placeholder="搜索量表名称、编码（如 student_profile_v1）、分类或画像模型"
            aria-label="检索测评题库"
          />
          {keyword ? (
            <button type="button" className="wbSearchClear" aria-label="清空检索词" onClick={() => setKeyword("")}>
              ×
            </button>
          ) : null}
        </div>
      </div>

      <div className="wbSplitLayout">
        <section className="wbPane" aria-label="测评入口列表">
          <div className="wbPaneHeader">
            <h2>
              测评入口 <span className="countBadge wbTabular">{filteredWorksheets.length}</span>
            </h2>
            <button className="wbTonalBtn" type="button" onClick={requestStartCreate}>
              新增入口
            </button>
          </div>
          <div className="wbListScroll">
            {filteredWorksheets.length === 0 ? (
              <div className="wbEmptyPane">
                <p>当前筛选条件下暂无匹配的测评入口。</p>
                <button
                  type="button"
                  className="wbTonalBtn"
                  onClick={() => {
                    setVisibilityFilter("all");
                    setCategoryFilter("");
                    setModelOnly(false);
                    setKeyword("");
                  }}
                >
                  清除筛选条件
                </button>
              </div>
            ) : (
              filteredWorksheets.map((item) => {
                const duplicateSourceTitle =
                  !item.source_title || item.source_title.trim() === item.display_title.trim();
                const qCount = item.questions?.length ?? 0;
                return (
                  <button
                    className={`wbListRow ${selectedId === item.id ? "isActive" : ""}`}
                    key={item.id}
                    type="button"
                    onClick={() => requestSelectWorksheet(item.id)}
                  >
                    <div className="wbListRowTop">
                      <span className="wbListRowTitle">{item.display_title}</span>
                      <span className={item.enabled_for_user ? "wbPill wbPill--teal" : "wbPill wbPill--neutral"}>
                        {boolText(item.enabled_for_user)}
                      </span>
                    </div>
                    {!duplicateSourceTitle ? (
                      <p className="wbListRowExcerpt">{item.source_title}</p>
                    ) : null}
                    <div className="wbListRowMeta">
                      <span className="wbMono">{item.id}</span>
                      <span className="wbTabular">
                        {item.category || "未分类"} / {qCount} 题
                      </span>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </section>

        <section className="wbPane" aria-label="测评配置详情">
          <div className="wbPaneHeader">
            <div>
              <h2>{selected ? selected.display_title : "新增测评入口"}</h2>
              <div className="wbSubheaderMeta">
                {selected ? <span className="wbMono">{selected.id}</span> : <span>填写下方编码与元数据创建新入口</span>}
                {isDirty ? <span className="wbPill wbPill--warn">有未保存修改</span> : null}
              </div>
            </div>
            <div className="wbSegmented" role="tablist" aria-label="测评详情视图">
              <button
                type="button"
                role="tab"
                aria-selected={detailTab === "config"}
                className={`wbSegmentedBtn ${detailTab === "config" ? "isActive" : ""}`}
                onClick={() => setDetailTab("config")}
              >
                基础配置
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={detailTab === "preview"}
                className={`wbSegmentedBtn ${detailTab === "preview" ? "isActive" : ""}`}
                onClick={() => setDetailTab("preview")}
              >
                <span>题项与计分预览</span>
                <span className="wbSegmentedCount">{selected?.questions?.length ?? 0}</span>
              </button>
            </div>
          </div>

          {detailTab === "config" ? (
            <div className="detailContent">
              <div className="wbDetailBlock">
                <h3 className="wbDetailBlockTitle">入口与来源</h3>
                <div className="wbEditorGrid2">
                  <label className="wbFormField">
                    量表编码
                    <input
                      className="wbMono"
                      value={form.id || ""}
                      onChange={(event) => updateField("id", event.target.value)}
                      disabled={Boolean(selected)}
                      placeholder="例如 parental_burnout_pba"
                    />
                  </label>
                  <label className="wbFormField">
                    量表显示名称
                    <input
                      value={form.display_title || ""}
                      onChange={(event) => updateField("display_title", event.target.value)}
                    />
                  </label>
                  <label className="wbFormField">
                    来源标题
                    <input
                      value={form.source_title || ""}
                      onChange={(event) => updateField("source_title", event.target.value)}
                    />
                  </label>
                  <label className="wbFormField">
                    来源文件
                    <input
                      value={form.source_file || ""}
                      onChange={(event) => updateField("source_file", event.target.value)}
                    />
                  </label>
                  <label className="wbFormField">
                    主题分类
                    <select
                      value={form.category || ""}
                      onChange={(event) => updateField("category", event.target.value)}
                    >
                      {distinctCategories.map((cat) => (
                        <option key={cat} value={cat}>
                          {cat}
                        </option>
                      ))}
                      {form.category && !distinctCategories.includes(form.category) ? (
                        <option value={form.category}>{form.category}</option>
                      ) : null}
                    </select>
                  </label>
                  <label className="wbFormField">
                    适用分组
                    <select
                      value={form.audience_class || ""}
                      onChange={(event) => updateField("audience_class", event.target.value)}
                    >
                      {AUDIENCE_CLASS_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                      {form.audience_class &&
                      !AUDIENCE_CLASS_OPTIONS.some((opt) => opt.value === form.audience_class) ? (
                        <option value={form.audience_class}>{form.audience_class}</option>
                      ) : null}
                    </select>
                  </label>
                </div>
              </div>

              <div className="wbDetailBlock">
                <h3 className="wbDetailBlockTitle">模型与审核</h3>
                <div className="wbEditorGrid2">
                  <label className="wbFormField">
                    关联节点
                    <select
                      value={form.reflex_node || ""}
                      onChange={(event) => updateField("reflex_node", event.target.value)}
                    >
                      {REFLEX_NODE_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                      {form.reflex_node &&
                      !REFLEX_NODE_OPTIONS.some((opt) => opt.value === form.reflex_node) ? (
                        <option value={form.reflex_node}>{form.reflex_node}</option>
                      ) : null}
                    </select>
                  </label>
                  <label className="wbFormField">
                    审核状态
                    <select
                      value={form.review_status || ""}
                      onChange={(event) => updateField("review_status", event.target.value)}
                    >
                      {REVIEW_STATUS_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                      {form.review_status &&
                      !REVIEW_STATUS_OPTIONS.some((opt) => opt.value === form.review_status) ? (
                        <option value={form.review_status}>{form.review_status}</option>
                      ) : null}
                    </select>
                  </label>
                  <label className="wbFormField" style={{ gridColumn: "1 / -1" }}>
                    画像模型编码
                    <select
                      value={form.profile_model_id || ""}
                      onChange={(event) => updateField("profile_model_id", event.target.value)}
                    >
                      <option value="">不绑定画像模型</option>
                      {profileModelOptions.map((modelId) => (
                        <option key={modelId} value={modelId}>
                          {profileModelDisplay(modelId)}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>

                <div className="wbSoftBand">
                  <p style={{ margin: 0, fontSize: "13px", color: "#4d5e57" }}>
                    当前开放状态：<strong>{boolText(form.enabled_for_user)}</strong>
                    。新开放需经「内容审核总览」走受控发布流程；如需下线已开放入口，请点击下方「隐藏入口」。
                  </p>
                </div>
              </div>

              <div className="wbDetailBlock">
                <h3 className="wbDetailBlockTitle">提示文案与配套训练卡</h3>
                <label className="wbFormField">
                  引导说明
                  <textarea
                    value={form.boundary_notice || ""}
                    onChange={(event) => updateField("boundary_notice", event.target.value)}
                  />
                </label>
                <label className="wbFormField">
                  结果说明
                  <textarea
                    value={form.result_disclaimer || ""}
                    onChange={(event) => updateField("result_disclaimer", event.target.value)}
                  />
                </label>

                <div className="wbChipPicker" aria-label="配套训练卡多选器">
                  <div className="wbFieldHeader">
                    <span>配套训练卡（点击标签勾选或移除）</span>
                    <span className="wbCharCount wbTabular">已选 {selectedCardIds.length} 张</span>
                  </div>

                  {selectedCardIds.length > 0 ? (
                    <div className="wbChipSelectedList">
                      {selectedCardIds.map((cardId) => (
                        <span key={cardId} className="wbChipTag" title={cardId}>
                          <span>{cardTitleById.get(cardId) || cardId}</span>
                          <button
                            type="button"
                            className="wbChipTagRemove"
                            aria-label={`移除训练卡 ${cardTitleById.get(cardId) || cardId}`}
                            onClick={() => toggleRecommendedCard(cardId)}
                          >
                            ×
                          </button>
                        </span>
                      ))}
                    </div>
                  ) : (
                    <p style={{ margin: 0, fontSize: "12.5px", color: "#677770" }}>尚未选择配套训练卡，可在下方搜索添加。</p>
                  )}

                  <div className="wbSearchBox" style={{ width: "100%" }}>
                    <input
                      value={cardSearch}
                      onChange={(event) => setCardSearch(event.target.value)}
                      placeholder="按训练卡中文名称或卡片编码检索（共 84 张）"
                      aria-label="搜索配套训练卡"
                    />
                    {cardSearch ? (
                      <button
                        type="button"
                        className="wbSearchClear"
                        aria-label="清空训练卡搜索"
                        onClick={() => setCardSearch("")}
                      >
                        ×
                      </button>
                    ) : null}
                  </div>

                  <div className="wbChipOptions">
                    {filteredPickerCards.map((card) => {
                      const picked = selectedCardIds.includes(card.id);
                      return (
                        <button
                          key={card.id}
                          type="button"
                          className="wbChipOption"
                          aria-pressed={picked}
                          onClick={() => toggleRecommendedCard(card.id)}
                        >
                          <span>
                            {card.title}
                            <span className="wbMono" style={{ marginLeft: "8px", fontSize: "11.5px", color: "#687871" }}>
                              {card.id}
                            </span>
                          </span>
                          <span className={picked ? "wbPill wbPill--teal" : "wbPill wbPill--neutral"}>
                            {picked ? "已选" : "选择"}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>

              <div className="wbLinkActionRow">
                <button
                  className="primaryButton"
                  type="button"
                  onClick={() => void saveWorksheet()}
                  disabled={status === "loading"}
                >
                  保存配置
                </button>
                {selected ? (
                  <button
                    className="wbDangerOutlineBtn"
                    type="button"
                    onClick={() => setHideModalOpen(true)}
                    disabled={status === "loading" || !selected.enabled_for_user}
                    title={selected.enabled_for_user ? "将该测评从用户端下线隐藏" : "该测评当前已处于隐藏状态"}
                  >
                    {selected.enabled_for_user ? "隐藏入口" : "已从用户端隐藏"}
                  </button>
                ) : null}
                {selected ? (
                  <AppLink
                    className="wbTonalBtn"
                    to={`/content/review?item=${encodeURIComponent(selected.id)}&type=worksheet`}
                  >
                    前往内容审核
                  </AppLink>
                ) : null}
              </div>
            </div>
          ) : (
            <div className="detailContent">
              {selected ? (
                <>
                  <div className="wbLinkActionRow">
                    <button type="button" className="wbTonalBtn" onClick={exportWorksheetJson}>
                      导出完整配置 JSON
                    </button>
                    <button type="button" className="secondaryButton" onClick={exportWorksheetCsv}>
                      导出题项明细 CSV
                    </button>
                    <span className="wbPill wbPill--neutral wbTabular">
                      共 {selected.questions?.length ?? 0} 道题 / {selected.pages || 1} 页
                    </span>
                  </div>

                  <div className="wbDetailBlock">
                    <h3 className="wbDetailBlockTitle">指导语与计分说明</h3>
                    <div className="wbDetailKvList">
                      <div className="wbDetailKvRow">
                        <span className="wbDetailKvLabel">作答指导语</span>
                        <span className="wbDetailKvValue">{selected.instructions || "未配置指导语"}</span>
                      </div>
                      <div className="wbDetailKvRow">
                        <span className="wbDetailKvLabel">计分规则说明</span>
                        <span className="wbDetailKvValue">{selected.scoring || "未填写计分规则说明"}</span>
                      </div>
                      {selected.dimension_score_method || selected.total_score_method ? (
                        <div className="wbDetailKvRow">
                          <span className="wbDetailKvLabel">计分方式</span>
                          <span className="wbDetailKvValue wbMono">
                            {[
                              selected.total_score_method ? `总分：${selected.total_score_method}` : "",
                              selected.dimension_score_method ? `维度：${selected.dimension_score_method}` : "",
                            ]
                              .filter(Boolean)
                              .join(" / ")}
                          </span>
                        </div>
                      ) : null}
                      {dimensionsSummary.length > 0 ? (
                        <div className="wbDetailKvRow">
                          <span className="wbDetailKvLabel">维度结构</span>
                          <div className="wbDetailKvValue">
                            <div className="wbPillGroup">
                              {dimensionsSummary.map((dim) => (
                                <span key={dim.key} className="wbPill wbPill--teal">
                                  {dim.label}
                                  {dim.extra ? `（${dim.extra}）` : ""}
                                </span>
                              ))}
                            </div>
                          </div>
                        </div>
                      ) : null}
                    </div>
                  </div>

                  {selected.sections && selected.sections.length > 0 ? (
                    <div className="wbDetailBlock">
                      <h3 className="wbDetailBlockTitle">分区说明（{selected.sections.length}）</h3>
                      <div className="wbSoftBand">
                        {selected.sections.map((sec, idx) => (
                          <div key={idx}>
                            <strong>{sec.title}</strong>
                            <p style={{ margin: "4px 0 0", fontSize: "13.5px", color: "#42534c" }}>{sec.content}</p>
                          </div>
                        ))}
                      </div>
                    </div>
                  ) : null}

                  <div className="wbDetailBlock">
                    <h3 className="wbDetailBlockTitle">
                      完整题项预览（<span className="wbTabular">{selected.questions?.length ?? 0}</span> 题）
                    </h3>
                    {selected.questions && selected.questions.length > 0 ? (
                      <div className="wbQuestionList">
                        {selected.questions.map((question, index) => (
                          <article key={question.id || index} className="wbQuestionCard">
                            <div className="wbQuestionCardTop">
                              <span className="wbMono">
                                #{index + 1} {question.id}
                              </span>
                              <div className="wbPillGroup">
                                <span className="wbPill wbPill--neutral">
                                  {question.type === "text" ? "开放文本" : "量表题"}
                                </span>
                                {question.dimension ? (
                                  <span className="wbPill wbPill--teal">{question.dimension}</span>
                                ) : null}
                                {question.reverse_scored ? (
                                  <span className="wbPill wbPill--warn">反向计分</span>
                                ) : null}
                              </div>
                            </div>
                            <p className="wbQuestionPrompt">{question.prompt}</p>
                            {question.options && question.options.length > 0 ? (
                              <div className="wbPillGroup">
                                {question.options.map((opt, optIdx) => (
                                  <span key={`${question.id}-${optIdx}`} className="wbPill wbPill--neutral wbTabular">
                                    {opt.label}
                                    {opt.score !== undefined ? ` = ${opt.score}` : ""}
                                  </span>
                                ))}
                              </div>
                            ) : null}
                          </article>
                        ))}
                      </div>
                    ) : (
                      <div className="wbEmptyPane">
                        <p>当前测评尚未配置题项数组。</p>
                      </div>
                    )}
                  </div>
                </>
              ) : (
                <div className="wbEmptyPane">
                  <p>新建入口尚未保存，保存后可在此查看题项与计分预览。</p>
                </div>
              )}
            </div>
          )}
        </section>
      </div>

      {hideModalOpen && selected ? (
        <div className="wbModalBackdrop" role="dialog" aria-modal="true" aria-labelledby="hide-ws-modal-title">
          <div className="wbModalCard">
            <h3 id="hide-ws-modal-title">确认隐藏此测评入口？</h3>
            <p>
              即将把 <strong>{selected.display_title}</strong>（<span className="wbMono">{selected.id}</span>
              ）从网站与小程序用户端下线隐藏。历史答卷记录与研究统计数据将完整保留，重新开放需经内容审核流程。
            </p>
            <div className="wbModalActions">
              <button type="button" className="secondaryButton" onClick={() => setHideModalOpen(false)}>
                取消
              </button>
              <button type="button" className="wbDangerBtn" onClick={() => void confirmDisableWorksheet()}>
                确认隐藏入口
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {pendingNav ? (
        <div className="wbModalBackdrop" role="dialog" aria-modal="true" aria-labelledby="dirty-ws-modal-title">
          <div className="wbModalCard">
            <h3 id="dirty-ws-modal-title">当前有未保存的配置修改</h3>
            <p>
              您在 <strong>{selected?.display_title || "当前表单"}</strong> 中有尚未保存的改动。如果现在切换条目，未保存的内容将丢失。
            </p>
            <div className="wbModalActions">
              <button type="button" className="secondaryButton" onClick={() => setPendingNav(null)}>
                继续编辑
              </button>
              <button type="button" className="wbDangerBtn" onClick={confirmDiscardAndNavigate}>
                放弃修改并切换
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </section>
  );
}
