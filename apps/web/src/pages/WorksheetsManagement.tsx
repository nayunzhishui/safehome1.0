// Author: Antigravity | Date: 2026-12-14 | Tool created by Antigravity
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { PageHeader } from "../components/WebUi";
import {
  WbKpiCard,
  WbPaginationBar,
  WbSegmentedTabs,
  useWorkbenchShortcuts,
  type WbSegmentedOption,
} from "../components/admin/WorkbenchPrimitives";
import trainingCardsContent from "../../../../content/training_cards.json";
import { AppLink, useLocationState } from "../router";
import type { ContentGovernanceInventoryItemRecord } from "../services/domains/contentReviewWorkbenchApi";
import { DomainApiError } from "../services/domains/httpClient";
import {
  computeWorksheetUpdateDiff,
  worksheetWorkbenchApi,
  type AdminWorksheetDraftInput,
  type AdminWorksheetRecord,
  type WorksheetGovernanceIndex,
  type WorksheetKpiCounts,
  type WorksheetWritableField,
} from "../services/domains/worksheetWorkbenchApi";
import { displayStatus } from "../utils/displayLabels";

type LoadStatus = "loading" | "ready" | "error";
type VisibilityFilter = "" | "1" | "0";
type DetailTab = "config" | "preview";

interface ToastState {
  tone: "success" | "error" | "info";
  text: string;
}

interface RequestErrorState {
  status: number;
  code: string;
  message: string;
}

interface ConflictBannerState {
  targetId: string;
  action: "save" | "disable";
  message: string;
  serverUpdatedAt?: string | null;
}

type PendingNavigation =
  | { kind: "select"; id: string }
  | { kind: "create" }
  | { kind: "page"; nextPage: number }
  | null;

const PAGE_SIZE = 20;
const MAX_SEARCH_LEN = 100;
const ADMIN_REFRESH_EVENT = "safehome:admin-refresh";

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

const SENSITIVE_CATEGORY_OPTIONS: ReadonlyArray<{ value: string; label: string; tone: "neutral" | "warn" | "danger" }> = [
  { value: "none", label: "常规非敏感（none）", tone: "neutral" },
  { value: "mental_health_screening", label: "心理状态筛查（mental_health_screening）", tone: "warn" },
  { value: "clinical_adjacent", label: "临床关联评估（clinical_adjacent）", tone: "warn" },
  { value: "minor_sensitive", label: "未成年人敏感（minor_sensitive）", tone: "warn" },
  { value: "crisis_related", label: "危机风险关联（crisis_related）", tone: "danger" },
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

const REVIEW_STATUS_FILTER_OPTIONS: ReadonlyArray<{ value: string; label: string }> = [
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

const FORM_EDITABLE_FIELDS: ReadonlyArray<WorksheetWritableField> = [
  "display_title",
  "source_title",
  "source_file",
  "category",
  "audience_class",
  "reflex_node",
  "profile_model_id",
  "sensitive_category",
  "review_status",
  "review_note",
  "search_keywords",
  "boundary_notice",
  "result_disclaimer",
  "recommended_card_ids",
];

const emptyForm: AdminWorksheetDraftInput = {
  id: "",
  display_title: "",
  source_title: "",
  source_file: "",
  category: "支持性测评",
  audience_class: "student_support",
  reflex_node: "",
  profile_model_id: "",
  sensitive_category: "none",
  review_status: "pilot_review_required",
  review_note: "",
  enabled_for_user: false,
  search_keywords: [],
  boundary_notice: "本测评用于自我理解与练习匹配参考。",
  result_disclaimer: "结果供日常复盘参考，如需专业支持请咨询线下专业人员。",
  instructions: "",
  scoring: "",
  scoring_notes: {},
  source_version: "manual_admin",
  source_type: "database_admin",
  pages: 1,
  sections: [],
  questions: [],
  recommended_card_ids: [],
};

function boolText(value?: boolean): string {
  return value ? "用户端可见" : "已隐藏";
}

function normalizeList(value?: string | string[] | null): string[] {
  if (Array.isArray(value)) return value.map((item) => String(item || "").trim()).filter(Boolean);
  return String(value || "")
    .split(/[,，\n]/)
    .map((item) => item.trim())
    .filter(Boolean);
}

function formFromWorksheet(item: AdminWorksheetRecord): AdminWorksheetDraftInput {
  return {
    id: item.id,
    display_title: item.display_title || "",
    source_title: item.source_title || "",
    source_file: item.source_file || "",
    category: item.category || "支持性测评",
    audience_class: item.audience_class || "student_support",
    reflex_node: item.reflex_node || "",
    profile_model_id: item.profile_model_id || "",
    sensitive_category: item.sensitive_category || "none",
    review_status: item.review_status || "pilot_review_required",
    review_note: item.review_note || "",
    enabled_for_user: Boolean(item.enabled_for_user),
    search_keywords: normalizeList(item.search_keywords),
    boundary_notice: item.boundary_notice || "",
    result_disclaimer: item.result_disclaimer || "",
    instructions: item.instructions || "",
    scoring: item.scoring || "",
    scoring_notes: item.scoring_notes || {},
    source_version: item.source_version || "manual_admin",
    source_type: item.source_type || "database_admin",
    pages: item.pages ?? 1,
    sections: item.sections || [],
    questions: item.questions || [],
    recommended_card_ids: normalizeList(item.recommended_card_ids),
  };
}

function serializeEditableForm(f: AdminWorksheetDraftInput): string {
  return JSON.stringify({
    id: (f.id || "").trim(),
    display_title: (f.display_title || "").trim(),
    source_title: (f.source_title || "").trim(),
    source_file: (f.source_file || "").trim(),
    category: (f.category || "").trim(),
    audience_class: (f.audience_class || "").trim(),
    reflex_node: (f.reflex_node || "").trim(),
    profile_model_id: (f.profile_model_id || "").trim(),
    sensitive_category: (f.sensitive_category || "none").trim(),
    review_status: (f.review_status || "").trim(),
    review_note: (f.review_note || "").trim(),
    search_keywords: normalizeList(f.search_keywords),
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

function sensitiveMeta(value?: string | null): { label: string; tone: "neutral" | "warn" | "danger" } {
  const key = (value || "none").trim() || "none";
  const found = SENSITIVE_CATEGORY_OPTIONS.find((item) => item.value === key);
  if (found) return { label: found.label, tone: found.tone };
  return { label: key, tone: key === "none" ? "neutral" : "warn" };
}

function reviewStatusPillClass(status?: string | null): string {
  if (status === "production_approved" || status === "reviewed") return "wbPill wbPill--teal";
  if (
    status === "pilot_review_required" ||
    status === "pending_review" ||
    status === "pending_clinical_review" ||
    status === "draft"
  ) {
    return "wbPill wbPill--warn";
  }
  if (status === "disabled") return "wbPill wbPill--danger";
  return "wbPill wbPill--neutral";
}

function formatCompactTime(value?: string | null): string {
  if (!value) return "未记录";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString("zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function classifyRequestError(error: unknown, fallback: string): RequestErrorState {
  if (error instanceof DomainApiError) {
    if (error.status === 401) {
      return {
        status: 401,
        code: error.code,
        message: "当前登录会话已过期或尚未认证，无法读取或修改测评题库，请重新登录后继续。",
      };
    }
    if (error.status === 403) {
      return {
        status: 403,
        code: error.code,
        message: error.message || "测评题库管理仅对正式管理员（admin）开放，当前账号无权访问。",
      };
    }
    return {
      status: error.status,
      code: error.code,
      message: error.message || fallback,
    };
  }
  return {
    status: 0,
    code: "unknown_error",
    message: error instanceof Error && error.message ? error.message : fallback,
  };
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

function extractDimensionsSummary(
  worksheet?: AdminWorksheetRecord | null,
): Array<{ key: string; label: string; extra: string }> {
  if (!worksheet?.dimensions) return [];
  if (Array.isArray(worksheet.dimensions)) {
    return worksheet.dimensions.map((entry, idx) => {
      if (typeof entry === "string") {
        return { key: entry, label: entry, extra: "" };
      }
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

function formatScoringNotesEntries(
  scoringNotes?: Record<string, unknown> | null,
): Array<{ key: string; text: string }> {
  if (!scoringNotes || typeof scoringNotes !== "object") return [];
  const labelMap: Record<string, string> = {
    method: "计分方法",
    scale_range: "量表分值区间",
    reverse_items: "反向计分题项",
    subscales: "分量表说明",
    interpretation: "结果解释原则",
    cutoff_notice: "临界值说明",
    source: "计分依据来源",
    notes: "补充备注",
  };
  return Object.entries(scoringNotes)
    .filter(([, value]) => value !== null && value !== undefined && value !== "")
    .map(([key, value]) => {
      let text = "";
      if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
        text = String(value);
      } else if (Array.isArray(value)) {
        text = value
          .map((item) => (typeof item === "object" && item !== null ? JSON.stringify(item) : String(item)))
          .join("、");
      } else {
        text = JSON.stringify(value);
      }
      return { key: labelMap[key] || key, text };
    });
}

function findScaleMatch(items: AdminWorksheetRecord[], param: string): AdminWorksheetRecord | undefined {
  if (!param) return undefined;
  const aliased = SCALE_TO_WORKSHEET_ALIAS[param] || param;
  const lower = aliased.toLowerCase();
  return (
    items.find((item) => item.id === aliased) ||
    items.find((item) => item.id.toLowerCase() === lower) ||
    items.find((item) => item.id.toLowerCase().includes(lower) || lower.includes(item.id.toLowerCase()))
  );
}

export function WorksheetsManagement() {
  const location = useLocationState();
  const deepLinkScale = useMemo(() => {
    const params = new URLSearchParams(location.search);
    return (params.get("scale") || "").trim();
  }, [location.search]);

  const initialQueryFromScale = useMemo(
    () => (deepLinkScale ? SCALE_TO_WORKSHEET_ALIAS[deepLinkScale] || deepLinkScale : ""),
    [deepLinkScale],
  );

  const [worksheets, setWorksheets] = useState<AdminWorksheetRecord[]>([]);
  const [totalCount, setTotalCount] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [page, setPage] = useState(1);

  const [kpiCounts, setKpiCounts] = useState<WorksheetKpiCounts | null>(null);
  const [kpiStatus, setKpiStatus] = useState<LoadStatus>("loading");

  const [visibilityFilter, setVisibilityFilter] = useState<VisibilityFilter>("");
  const [reviewStatusFilter, setReviewStatusFilter] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("");
  const [audienceFilter, setAudienceFilter] = useState("");
  const [keywordInput, setKeywordInput] = useState(initialQueryFromScale);
  const [debouncedKeyword, setDebouncedKeyword] = useState(initialQueryFromScale);

  const [selectedRecord, setSelectedRecord] = useState<AdminWorksheetRecord | null>(null);
  const [isCreating, setIsCreating] = useState(false);
  const [detailTab, setDetailTab] = useState<DetailTab>(deepLinkScale ? "preview" : "config");
  const [form, setForm] = useState<AdminWorksheetDraftInput>(emptyForm);
  const [baselineForm, setBaselineForm] = useState<AdminWorksheetDraftInput>(emptyForm);
  const [keywordsText, setKeywordsText] = useState("");
  const [cardSearch, setCardSearch] = useState("");

  const [listStatus, setListStatus] = useState<LoadStatus>("loading");
  const [loadError, setLoadError] = useState<RequestErrorState | null>(null);
  const [actionBusy, setActionBusy] = useState(false);
  const [conflictBanner, setConflictBanner] = useState<ConflictBannerState | null>(null);
  const [toast, setToast] = useState<ToastState | null>(null);

  const [govIndex, setGovIndex] = useState<WorksheetGovernanceIndex | null>(null);
  const [govIndexStatus, setGovIndexStatus] = useState<LoadStatus>("loading");
  const [govIndexError, setGovIndexError] = useState<RequestErrorState | null>(null);

  const [hideModalOpen, setHideModalOpen] = useState(false);
  const [pendingNav, setPendingNav] = useState<PendingNavigation>(null);

  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const listReqSeqRef = useRef(0);
  const listAbortRef = useRef<AbortController | null>(null);
  const govReqSeqRef = useRef(0);
  const govAbortRef = useRef<AbortController | null>(null);
  const selectedIdRef = useRef<string>("");
  const isDirtyRef = useRef(false);
  const appliedScaleRef = useRef<string>("");

  const selected = isCreating ? null : selectedRecord;

  useEffect(() => {
    selectedIdRef.current = selected?.id || "";
  }, [selected?.id]);

  // Debounce search input before sending server query
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedKeyword(keywordInput.trim().slice(0, MAX_SEARCH_LEN));
    }, 240);
    return () => window.clearTimeout(timer);
  }, [keywordInput]);

  // Sync deep-link ?scale= changes
  useEffect(() => {
    if (!deepLinkScale || appliedScaleRef.current === deepLinkScale) return;
    appliedScaleRef.current = deepLinkScale;
    const aliased = SCALE_TO_WORKSHEET_ALIAS[deepLinkScale] || deepLinkScale;
    setVisibilityFilter("");
    setReviewStatusFilter("");
    setCategoryFilter("");
    setAudienceFilter("");
    setKeywordInput(aliased);
    setDebouncedKeyword(aliased);
    setPage(1);
    setIsCreating(false);
    setDetailTab("preview");
  }, [deepLinkScale]);

  const isDirty = useMemo(
    () => serializeEditableForm(form) !== serializeEditableForm(baselineForm),
    [form, baselineForm],
  );

  useEffect(() => {
    isDirtyRef.current = isDirty;
  }, [isDirty]);

  const updateDiff = useMemo(() => {
    if (!selected) {
      return { changes: {}, changedFields: [], hasChanges: false, isSubstantive: false };
    }
    return computeWorksheetUpdateDiff(selected, form, FORM_EDITABLE_FIELDS);
  }, [selected, form]);

  const applyRecordToEditor = useCallback((record: AdminWorksheetRecord | null, creating = false) => {
    setConflictBanner(null);
    setHideModalOpen(false);
    if (creating || !record) {
      setIsCreating(creating);
      setSelectedRecord(null);
      const next = { ...emptyForm };
      setForm(next);
      setBaselineForm(next);
      setKeywordsText("");
      return;
    }
    setIsCreating(false);
    setSelectedRecord(record);
    const mapped = formFromWorksheet(record);
    setForm(mapped);
    setBaselineForm(mapped);
    setKeywordsText(normalizeList(record.search_keywords).join("，"));
  }, []);

  const loadGovernanceIndex = useCallback(async () => {
    const reqSeq = ++govReqSeqRef.current;
    govAbortRef.current?.abort();
    const controller = new AbortController();
    govAbortRef.current = controller;

    setGovIndexStatus("loading");
    setGovIndexError(null);
    try {
      const next = await worksheetWorkbenchApi.loadWorksheetGovernanceIndex({
        signal: controller.signal,
      });
      if (reqSeq !== govReqSeqRef.current) return;
      setGovIndex(next);
      setGovIndexStatus("ready");
      setGovIndexError(null);
    } catch (error) {
      if (error instanceof DomainApiError && error.code === "aborted") return;
      if (reqSeq !== govReqSeqRef.current) return;
      setGovIndex(null);
      setGovIndexStatus("error");
      setGovIndexError(classifyRequestError(error, "受控文件治理清单读取失败。"));
    }
  }, []);

  const loadWorksheets = useCallback(
    async (options: {
      preferredId?: string;
      keepLocalDraft?: boolean;
      refreshKpis?: boolean;
      overridePage?: number;
      showToastOnSuccess?: boolean;
    } = {}): Promise<{ ok: true; items: AdminWorksheetRecord[] } | { ok: false; error: RequestErrorState }> => {
      const reqSeq = ++listReqSeqRef.current;
      listAbortRef.current?.abort();
      const controller = new AbortController();
      listAbortRef.current = controller;

      const targetPage = options.overridePage ?? page;
      const offset = (Math.max(1, targetPage) - 1) * PAGE_SIZE;

      setListStatus("loading");
      setLoadError(null);
      if (options.refreshKpis !== false) {
        setKpiStatus("loading");
      }

      try {
        const listPromise = worksheetWorkbenchApi.listWorksheets(
          {
            q: debouncedKeyword || undefined,
            review_status: reviewStatusFilter || undefined,
            category: categoryFilter || undefined,
            audience_class: audienceFilter || undefined,
            enabled_for_user: visibilityFilter || undefined,
            limit: PAGE_SIZE,
            offset,
          },
          { signal: controller.signal },
        );

        const kpiPromise =
          options.refreshKpis !== false
            ? worksheetWorkbenchApi.loadWorksheetKpiCounts({ signal: controller.signal })
            : Promise.resolve(null);

        const [listRes, kpiRes] = await Promise.all([listPromise, kpiPromise]);
        if (reqSeq !== listReqSeqRef.current) {
          return { ok: true, items: listRes.items || [] };
        }

        const items = Array.isArray(listRes.items) ? listRes.items : [];
        setWorksheets(items);
        setTotalCount(Number(listRes.total_count ?? items.length));
        setHasMore(Boolean(listRes.has_more));
        setListStatus("ready");
        setLoadError(null);

        if (kpiRes) {
          setKpiCounts(kpiRes);
          setKpiStatus("ready");
        }

        if (!options.keepLocalDraft && !isCreating) {
          let target: AdminWorksheetRecord | undefined;
          if (options.preferredId) {
            target = items.find((item) => item.id === options.preferredId);
          } else if (deepLinkScale && appliedScaleRef.current === deepLinkScale) {
            target = findScaleMatch(items, deepLinkScale);
          }
          if (!target && selectedIdRef.current) {
            target = items.find((item) => item.id === selectedIdRef.current);
          }
          if (!target) {
            target = items[0];
          }
          if (target) {
            applyRecordToEditor(target, false);
          } else {
            applyRecordToEditor(null, false);
          }
        }

        if (options.showToastOnSuccess) {
          setToast({
            tone: "info",
            text: `已同步当前页 ${items.length} 份测评题库（筛选命中共 ${listRes.total_count ?? items.length} 份）。`,
          });
        }

        return { ok: true, items };
      } catch (error) {
        if (error instanceof DomainApiError && error.code === "aborted") {
          return { ok: false, error: { status: 0, code: "aborted", message: "请求已取消。" } };
        }
        const errState = classifyRequestError(error, "读取测评题库失败，请确认当前管理员权限。");
        if (reqSeq !== listReqSeqRef.current) {
          return { ok: false, error: errState };
        }
        setListStatus("error");
        setLoadError(errState);
        if (options.refreshKpis !== false) {
          setKpiStatus("error");
        }
        return { ok: false, error: errState };
      }
    },
    [
      applyRecordToEditor,
      audienceFilter,
      categoryFilter,
      debouncedKeyword,
      deepLinkScale,
      isCreating,
      page,
      reviewStatusFilter,
      visibilityFilter,
    ],
  );

  useEffect(() => {
    void loadWorksheets({ refreshKpis: true });
    return () => {
      listAbortRef.current?.abort();
    };
  }, [loadWorksheets]);

  useEffect(() => {
    void loadGovernanceIndex();
    return () => {
      govAbortRef.current?.abort();
    };
  }, [loadGovernanceIndex]);

  useEffect(() => {
    const onGlobalRefresh = () => {
      setToast(null);
      void loadWorksheets({
        preferredId: selectedIdRef.current || undefined,
        keepLocalDraft: isDirtyRef.current,
        refreshKpis: true,
      });
      void loadGovernanceIndex();
    };
    window.addEventListener(ADMIN_REFRESH_EVENT, onGlobalRefresh);
    return () => window.removeEventListener(ADMIN_REFRESH_EVENT, onGlobalRefresh);
  }, [loadGovernanceIndex, loadWorksheets]);

  const distinctCategories = useMemo(() => {
    const set = new Set<string>(CATEGORY_OPTIONS);
    for (const item of worksheets) {
      if (item.category) set.add(item.category);
    }
    if (form.category) set.add(form.category);
    return Array.from(set);
  }, [worksheets, form.category]);

  const profileModelOptions = useMemo(() => {
    const ids = new Set<string>(Object.keys(PROFILE_MODEL_LABELS));
    for (const item of worksheets) {
      if (item.profile_model_id) ids.add(item.profile_model_id);
    }
    if (form.profile_model_id) ids.add(form.profile_model_id);
    return Array.from(ids);
  }, [worksheets, form.profile_model_id]);

  const visibilityTabOptions = useMemo<ReadonlyArray<WbSegmentedOption<VisibilityFilter>>>(
    () => [
      { value: "", label: "全部", count: kpiStatus === "ready" ? kpiCounts?.total : undefined },
      {
        value: "1",
        label: "用户端可见",
        count: kpiStatus === "ready" ? kpiCounts?.enabled : undefined,
        tone: "ok",
      },
      {
        value: "0",
        label: "已隐藏",
        count: kpiStatus === "ready" ? kpiCounts?.hidden : undefined,
        tone: "neutral",
      },
    ],
    [kpiCounts, kpiStatus],
  );

  const detailTabOptions = useMemo<ReadonlyArray<WbSegmentedOption<DetailTab>>>(
    () => [
      { value: "config", label: "基础配置" },
      { value: "preview", label: "题项与计分预览", count: selected?.questions?.length ?? 0 },
    ],
    [selected?.questions?.length],
  );

  function updateField<K extends keyof AdminWorksheetDraftInput>(key: K, value: AdminWorksheetDraftInput[K]) {
    setForm((current) => ({ ...current, [key]: value }));
  }

  const requestSelectWorksheet = useCallback(
    (id: string) => {
      if (!isCreating && id === selectedRecord?.id) return;
      if (isDirty) {
        setPendingNav({ kind: "select", id });
        return;
      }
      const target = worksheets.find((item) => item.id === id) || null;
      applyRecordToEditor(target, false);
    },
    [applyRecordToEditor, isCreating, isDirty, selectedRecord?.id, worksheets],
  );

  function requestStartCreate() {
    if (isDirty) {
      setPendingNav({ kind: "create" });
      return;
    }
    applyRecordToEditor(null, true);
    setDetailTab("config");
  }

  function requestPageChange(nextPage: number) {
    if (nextPage === page) return;
    if (isDirty) {
      setPendingNav({ kind: "page", nextPage });
      return;
    }
    setPage(nextPage);
  }

  function confirmDiscardAndNavigate() {
    const nav = pendingNav;
    setPendingNav(null);
    if (!nav) return;
    if (nav.kind === "select") {
      const target = worksheets.find((item) => item.id === nav.id) || null;
      applyRecordToEditor(target, false);
    } else if (nav.kind === "create") {
      applyRecordToEditor(null, true);
      setDetailTab("config");
    } else if (nav.kind === "page") {
      setPage(nav.nextPage);
    }
  }

  const handleStepRow = useCallback(
    (step: -1 | 1) => {
      if (!worksheets.length) return;
      const idx = worksheets.findIndex((item) => item.id === selectedIdRef.current);
      const nextIdx = idx < 0 ? 0 : Math.max(0, Math.min(worksheets.length - 1, idx + step));
      const target = worksheets[nextIdx];
      if (target) {
        requestSelectWorksheet(target.id);
      }
    },
    [requestSelectWorksheet, worksheets],
  );

  useWorkbenchShortcuts({
    enabled: !hideModalOpen && !pendingNav,
    onFocusSearch: () => searchInputRef.current?.focus(),
    onNext: () => handleStepRow(1),
    onPrev: () => handleStepRow(-1),
    onEscape: () => setToast(null),
  });

  function toggleRecommendedCard(cardId: string) {
    const current = normalizeList(form.recommended_card_ids);
    const next = current.includes(cardId)
      ? current.filter((id) => id !== cardId)
      : [...current, cardId];
    updateField("recommended_card_ids", next);
  }

  async function syncLatestForConflict(keepDraft: boolean) {
    if (!conflictBanner) return;
    const targetId = conflictBanner.targetId;
    setActionBusy(true);
    setToast(null);
    try {
      const lookup = await worksheetWorkbenchApi.listWorksheets({ q: targetId, limit: 20, offset: 0 });
      const latest = (lookup.items || []).find((item) => item.id === targetId);
      if (!latest) {
        setConflictBanner(null);
        setToast({
          tone: "error",
          text: `未能在服务端找到测评 ${targetId}，请刷新列表确认是否已被移除。`,
        });
        return;
      }

      if (keepDraft) {
        // Update baseline and CAS expected_updated_at to latest server snapshot while preserving user draft edits.
        setSelectedRecord(latest);
        setBaselineForm(formFromWorksheet(latest));
        setWorksheets((prev) => prev.map((row) => (row.id === latest.id ? latest : row)));
        setConflictBanner(null);
        setToast({
          tone: "info",
          text: `已同步最新服务端版本（更新时间 ${formatCompactTime(latest.updated_at)}，状态：${displayStatus(latest.review_status)}），您的本地草稿已保留，核对后可再次点击保存。`,
        });
      } else {
        setConflictBanner(null);
        const refreshed = await loadWorksheets({ preferredId: latest.id, keepLocalDraft: false, refreshKpis: true });
        if (refreshed.ok) {
          applyRecordToEditor(latest, false);
          setToast({
            tone: "info",
            text: `已放弃本地草稿并重载「${latest.display_title}」最新服务端配置。`,
          });
        }
      }
    } catch (error) {
      const errState = classifyRequestError(error, "同步最新题库版本失败，请稍后重试。");
      setLoadError(errState);
    } finally {
      setActionBusy(false);
    }
  }

  async function saveWorksheet() {
    const trimmedId = (form.id || "").trim();
    const trimmedTitle = (form.display_title || "").trim();

    if (!trimmedId) {
      setToast({ tone: "error", text: "请先填写量表编码。" });
      return;
    }
    if (trimmedId.length > 128 || trimmedId.includes("/")) {
      setToast({ tone: "error", text: "量表编码长度不能超过 128 字，且不能包含斜杠路径分隔符。" });
      return;
    }
    if (!trimmedTitle) {
      setToast({ tone: "error", text: "请先填写量表显示名称。" });
      return;
    }

    if (selected && !updateDiff.hasChanges) {
      setToast({ tone: "info", text: "当前配置与服务端一致，没有需要保存的改动。" });
      return;
    }

    setActionBusy(true);
    setConflictBanner(null);
    setToast(null);

    let saved: AdminWorksheetRecord;
    const wasSubstantive = Boolean(selected && updateDiff.isSubstantive);
    const wasEnabled = Boolean(selected?.enabled_for_user);

    try {
      if (selected) {
        saved = await worksheetWorkbenchApi.updateWorksheet(
          selected.id,
          updateDiff.changes,
          selected.updated_at,
        );
      } else {
        const createDraft: AdminWorksheetDraftInput = {
          ...form,
          id: trimmedId,
          display_title: trimmedTitle,
          source_title: (form.source_title || "").trim() || trimmedTitle,
          search_keywords: normalizeList(form.search_keywords),
          recommended_card_ids: normalizeList(form.recommended_card_ids),
          profile_model_id: (form.profile_model_id || "").trim() || null,
          sensitive_category: (form.sensitive_category || "none").trim() || "none",
          pages: Number(form.pages || 1),
          enabled_for_user: false,
          review_status: "pilot_review_required",
        };
        saved = await worksheetWorkbenchApi.createWorksheet(createDraft);
      }
    } catch (error) {
      setActionBusy(false);
      if (error instanceof DomainApiError && error.status === 409) {
        if (error.code === "worksheet_conflict" && selected) {
          setConflictBanner({
            targetId: selected.id,
            action: "save",
            message:
              error.message ||
              "该测评题库已被其他管理员更新，您的提交已被并发版本校验（409）拦截，未发生静默覆盖。",
            serverUpdatedAt: selected.updated_at,
          });
          return;
        }
        setToast({
          tone: "error",
          text: error.message || "该测评编码已存在（409 冲突），请更换编码或直接编辑已有条目。",
        });
        return;
      }
      const errState = classifyRequestError(error, "保存测评配置失败。");
      if (errState.status === 401 || errState.status === 403) {
        setLoadError(errState);
      } else {
        setToast({ tone: "error", text: errState.message });
      }
      return;
    }

    // Immediately sync local record & CAS timestamp from server response before list refresh.
    applyRecordToEditor(saved, false);
    setWorksheets((prev) => {
      const exists = prev.some((item) => item.id === saved.id);
      return exists ? prev.map((item) => (item.id === saved.id ? saved : item)) : [saved, ...prev];
    });

    const refreshed = await loadWorksheets({
      preferredId: saved.id,
      keepLocalDraft: true,
      refreshKpis: true,
    });
    setActionBusy(false);

    if (!refreshed.ok) {
      // Preserve refresh failure banner explicitly; never mask it with a green saved toast.
      if (refreshed.error.code !== "aborted") {
        setLoadError({
          ...refreshed.error,
          message: `「${saved.display_title}」配置已写入服务端（更新时间 ${formatCompactTime(saved.updated_at)}），但列表同步刷新失败：${refreshed.error.message}`,
        });
        setToast(null);
      }
      return;
    }

    const resetNote =
      wasSubstantive && (wasEnabled || saved.review_status === "pilot_review_required")
        ? "（实质性修改已按审核规则自动重置为「试点待复核」并关闭用户端开放，需经内容审核重新批准）"
        : "";
    setToast({
      tone: "success",
      text: `「${saved.display_title}」测评题库配置已保存${resetNote}。`,
    });
  }

  async function confirmDisableWorksheet() {
    if (!selected || !selected.enabled_for_user) return;
    setHideModalOpen(false);
    setActionBusy(true);
    setConflictBanner(null);
    setToast(null);

    let saved: AdminWorksheetRecord;
    try {
      saved = await worksheetWorkbenchApi.disableWorksheet(selected.id, selected.updated_at);
    } catch (error) {
      setActionBusy(false);
      if (error instanceof DomainApiError && error.status === 409) {
        setConflictBanner({
          targetId: selected.id,
          action: "disable",
          message:
            error.message ||
            "该测评题库已被其他管理员更新，隐藏操作因并发版本校验（409）被拦截，请先同步最新配置。",
          serverUpdatedAt: selected.updated_at,
        });
        return;
      }
      const errState = classifyRequestError(error, "隐藏测评入口失败。");
      if (errState.status === 401 || errState.status === 403) {
        setLoadError(errState);
      } else {
        setToast({ tone: "error", text: errState.message });
      }
      return;
    }

    applyRecordToEditor(saved, false);
    setWorksheets((prev) => prev.map((item) => (item.id === saved.id ? saved : item)));

    const refreshed = await loadWorksheets({
      preferredId: saved.id,
      keepLocalDraft: true,
      refreshKpis: true,
    });
    setActionBusy(false);

    if (!refreshed.ok) {
      if (refreshed.error.code !== "aborted") {
        setLoadError({
          ...refreshed.error,
          message: `「${saved.display_title}」已从用户端隐藏，但列表同步刷新失败：${refreshed.error.message}`,
        });
        setToast(null);
      }
      return;
    }

    setToast({
      tone: "success",
      text: `已将「${saved.display_title}」从用户端隐藏，历史答卷数据继续保留。`,
    });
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
  const scoringNotesEntries = useMemo(() => formatScoringNotesEntries(selected?.scoring_notes), [selected?.scoring_notes]);

  const selectedGovItem: ContentGovernanceInventoryItemRecord | null = useMemo(() => {
    if (!selected || govIndexStatus !== "ready" || !govIndex) return null;
    return govIndex.byWorksheetId[selected.id] || null;
  }, [govIndex, govIndexStatus, selected]);

  const isSelectedDbOnly = Boolean(selected && govIndexStatus === "ready" && !selectedGovItem);

  const selectedReviewStatusIsNonEditableDirect = Boolean(
    selected &&
      selected.review_status &&
      selected.review_status !== "pilot_review_required" &&
      selected.review_status !== "disabled",
  );

  function resetAllFilters() {
    setVisibilityFilter("");
    setReviewStatusFilter("");
    setCategoryFilter("");
    setAudienceFilter("");
    setKeywordInput("");
    setDebouncedKeyword("");
    setPage(1);
  }

  return (
    <section className="dashboardShell recordWorkspacePage" aria-label="测评题库管理">
      <PageHeader className="dashboardHeader">
        <div>
          <h1>测评题库管理</h1>
          <p className="summary">
            服务端分页检索与配置测评入口、分类分组、敏感级别、审核备注、推荐训练卡及画像模型绑定，并核查题项与计分明细。
          </p>
        </div>
        <div className="dashboardActions">
          <AppLink className="secondaryButton" to="/content/scales">
            量表目录审核
          </AppLink>
          <AppLink className="secondaryButton" to="/content/review?type=worksheet">
            内容审核总览
          </AppLink>
          <button
            className="primaryButton"
            type="button"
            onClick={() => {
              setToast(null);
              void loadWorksheets({
                preferredId: selected?.id,
                keepLocalDraft: isDirty,
                refreshKpis: true,
                showToastOnSuccess: true,
              });
              void loadGovernanceIndex();
            }}
            disabled={listStatus === "loading" || actionBusy}
          >
            {listStatus === "loading" ? "同步中..." : "刷新题库"}
          </button>
        </div>
      </PageHeader>

      {loadError ? (
        <div className="wbToast wbToast--error" role="alert">
          <div className="wbDetailBlock">
            <strong>
              {loadError.status === 401
                ? "登录状态已失效，测评题库读取或操作失败"
                : loadError.status === 403
                  ? "权限不足，无法访问测评题库管理接口"
                  : "测评题库同步或操作失败"}
            </strong>
            <p className="wbMutedNote">{loadError.message}</p>
            <div className="wbPillGroup">
              {loadError.status === 401 ? (
                <AppLink className="primaryButton" to="/login">
                  前往重新登录
                </AppLink>
              ) : (
                <button
                  type="button"
                  className="secondaryButton"
                  onClick={() => void loadWorksheets({ preferredId: selected?.id, refreshKpis: true })}
                >
                  重试读取
                </button>
              )}
              <button type="button" className="wbGhostBtn" onClick={() => setLoadError(null)}>
                关闭提示
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {govIndexStatus === "error" && govIndexError ? (
        <div className="wbReadonlyNotice" role="alert">
          受控文件治理清单状态读取失败（{govIndexError.message}）。当前暂无法核对题库是否已纳入受控文件清单，请勿推定为未登记。
        </div>
      ) : null}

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

      <div className="wbKpiStrip wbKpiStrip--4" role="region" aria-label="题库概况">
        <WbKpiCard
          label="题库总量"
          value={kpiStatus === "error" ? "读取失败" : kpiStatus === "loading" ? "同步中" : (kpiCounts?.total ?? 0)}
          meta="数据库测评题库总计（点击重置筛选）"
          badge="全库统计"
          tone={kpiStatus === "error" ? "danger" : "default"}
          active={!visibilityFilter && !reviewStatusFilter && !categoryFilter && !audienceFilter && !debouncedKeyword}
          onClick={resetAllFilters}
        />
        <WbKpiCard
          label="用户端可见"
          value={kpiStatus === "error" ? "读取失败" : kpiStatus === "loading" ? "同步中" : (kpiCounts?.enabled ?? 0)}
          meta="网站与小程序已开放填写"
          badge="线上开放"
          tone={kpiStatus === "error" ? "danger" : "teal"}
          active={visibilityFilter === "1"}
          onClick={() => {
            setVisibilityFilter((cur) => (cur === "1" ? "" : "1"));
            setPage(1);
          }}
        />
        <WbKpiCard
          label="暂不开放 / 已隐藏"
          value={kpiStatus === "error" ? "读取失败" : kpiStatus === "loading" ? "同步中" : (kpiCounts?.hidden ?? 0)}
          meta="未向用户端展示或已下线"
          badge="未开放"
          tone={kpiStatus === "error" ? "danger" : "muted"}
          active={visibilityFilter === "0"}
          onClick={() => {
            setVisibilityFilter((cur) => (cur === "0" ? "" : "0"));
            setPage(1);
          }}
        />
        <WbKpiCard
          label="试点待复核"
          value={kpiStatus === "error" ? "读取失败" : kpiStatus === "loading" ? "同步中" : (kpiCounts?.pilotReview ?? 0)}
          meta="实质变更或新建后需经审核批准"
          badge="待复核"
          tone={kpiStatus === "error" ? "danger" : (kpiCounts?.pilotReview ?? 0) > 0 ? "warn" : "muted"}
          active={reviewStatusFilter === "pilot_review_required"}
          onClick={() => {
            setReviewStatusFilter((cur) => (cur === "pilot_review_required" ? "" : "pilot_review_required"));
            setPage(1);
          }}
        />
      </div>

      <div className="wbToolbar" role="region" aria-label="筛选题库">
        <WbSegmentedTabs
          ariaLabel="按开放状态筛选"
          layoutId="worksheets-visibility-tabs"
          compact
          options={visibilityTabOptions}
          value={visibilityFilter}
          onChange={(next) => {
            setVisibilityFilter(next);
            setPage(1);
          }}
        />

        <select
          className="wbSelect"
          aria-label="按审核状态筛选"
          value={reviewStatusFilter}
          onChange={(event) => {
            setReviewStatusFilter(event.target.value);
            setPage(1);
          }}
        >
          <option value="">全部审核状态</option>
          {REVIEW_STATUS_FILTER_OPTIONS.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </select>

        <select
          className="wbSelect"
          aria-label="按主题分类筛选"
          value={categoryFilter}
          onChange={(event) => {
            setCategoryFilter(event.target.value);
            setPage(1);
          }}
        >
          <option value="">全部分类</option>
          {distinctCategories.map((cat) => (
            <option key={cat} value={cat}>
              {cat}
            </option>
          ))}
        </select>

        <select
          className="wbSelect"
          aria-label="按适用分组筛选"
          value={audienceFilter}
          onChange={(event) => {
            setAudienceFilter(event.target.value);
            setPage(1);
          }}
        >
          <option value="">全部适用分组</option>
          {AUDIENCE_CLASS_OPTIONS.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </select>

        <div className="wbSearchBox wbRecordSearch">
          <input
            ref={searchInputRef}
            value={keywordInput}
            maxLength={MAX_SEARCH_LEN}
            onChange={(event) => {
              setKeywordInput(event.target.value);
              setPage(1);
            }}
            placeholder="服务端搜索量表编码、名称、来源标题或分类（快捷键 /）"
            aria-label="检索测评题库"
          />
          {keywordInput ? (
            <button
              type="button"
              className="wbSearchClear"
              aria-label="清空检索词"
              onClick={() => {
                setKeywordInput("");
                setDebouncedKeyword("");
                setPage(1);
              }}
            >
              ×
            </button>
          ) : null}
        </div>
      </div>

      <div className="wbSplitLayout">
        <section className="wbPane" aria-label="测评入口列表">
          <div className="wbPaneHeader">
            <h2>
              测评入口 <span className="countBadge wbTabular">本页 {worksheets.length} / 共 {totalCount}</span>
            </h2>
            <button className="wbTonalBtn" type="button" onClick={requestStartCreate}>
              新增入口
            </button>
          </div>

          {listStatus === "loading" && worksheets.length === 0 ? (
            <div className="wbEmptyPane">
              <p>正在从服务端加载测评题库列表...</p>
            </div>
          ) : worksheets.length === 0 ? (
            <div className="wbEmptyPane">
              <p>当前筛选条件下暂无匹配的测评入口。</p>
              <button type="button" className="wbTonalBtn" onClick={resetAllFilters}>
                清除筛选条件
              </button>
            </div>
          ) : (
            <>
              <div className="wbListScroll" role="list" aria-label="测评入口分页列表">
                {worksheets.map((item) => {
                  const duplicateSourceTitle =
                    !item.source_title || item.source_title.trim() === item.display_title.trim();
                  const qCount = item.questions?.length ?? 0;
                  const isActiveRow = !isCreating && selected?.id === item.id;
                  const inGov = govIndexStatus === "ready" && Boolean(govIndex?.byWorksheetId[item.id]);
                  const sens = sensitiveMeta(item.sensitive_category);
                  return (
                    <button
                      className={`wbListRow ${isActiveRow ? "isActive" : ""}`}
                      key={item.id}
                      type="button"
                      role="listitem"
                      aria-pressed={isActiveRow}
                      onClick={() => requestSelectWorksheet(item.id)}
                    >
                      <div className="wbListRowTop">
                        <span className="wbListRowTitle">{item.display_title}</span>
                        <span className={item.enabled_for_user ? "wbPill wbPill--teal" : "wbPill wbPill--neutral"}>
                          {boolText(item.enabled_for_user)}
                        </span>
                      </div>
                      {!duplicateSourceTitle ? <p className="wbListRowExcerpt">{item.source_title}</p> : null}
                      <div className="wbListRowMeta">
                        <span className="wbMono">{item.id}</span>
                        <div className="wbPillGroup">
                          <span className={reviewStatusPillClass(item.review_status)}>
                            {displayStatus(item.review_status)}
                          </span>
                          {sens.tone !== "neutral" ? (
                            <span className={`wbPill wbPill--${sens.tone}`}>{item.sensitive_category}</span>
                          ) : null}
                          {govIndexStatus === "ready" ? (
                            <span className={inGov ? "wbPill wbPill--teal" : "wbPill wbPill--neutral"}>
                              {inGov ? "受控清单" : "库内新建"}
                            </span>
                          ) : govIndexStatus === "error" ? (
                            <span className="wbPill wbPill--danger">清单读取失败</span>
                          ) : null}
                        </div>
                      </div>
                      <div className="wbListRowMeta">
                        <span className="wbTabular">
                          {item.category || "未分类"} / {qCount} 题
                        </span>
                        <span className="wbTabular">更新：{formatCompactTime(item.updated_at)}</span>
                      </div>
                    </button>
                  );
                })}
              </div>

              <WbPaginationBar
                page={page}
                pageSize={PAGE_SIZE}
                total={totalCount}
                hasMore={hasMore}
                busy={listStatus === "loading"}
                summaryLabel="服务端分页"
                onPageChange={requestPageChange}
              />
            </>
          )}
        </section>

        <section className="wbPane" aria-label="测评配置详情">
          <div className="wbPaneHeader">
            <div>
              <h2>{selected ? selected.display_title : isCreating ? "新增测评入口" : "测评配置详情"}</h2>
              <div className="wbSubheaderMeta">
                {selected ? (
                  <>
                    <span className="wbMono">{selected.id}</span>
                    <span className={reviewStatusPillClass(selected.review_status)}>
                      {displayStatus(selected.review_status)}
                    </span>
                    {govIndexStatus === "ready" ? (
                      <span className={selectedGovItem ? "wbPill wbPill--teal" : "wbPill wbPill--neutral"}>
                        {selectedGovItem ? "受控治理清单条目" : "数据库新建题库"}
                      </span>
                    ) : govIndexStatus === "error" ? (
                      <span className="wbPill wbPill--danger">治理清单状态读取失败</span>
                    ) : null}
                    <span className="wbTabular">最近更新：{formatCompactTime(selected.updated_at)}</span>
                  </>
                ) : isCreating ? (
                  <span>新建题库默认保存为「试点待复核」且用户端不可见</span>
                ) : (
                  <span>从左侧选择测评条目或点击「新增入口」</span>
                )}
                {isDirty ? <span className="wbPill wbPill--warn">有未保存修改</span> : null}
              </div>
            </div>
            <WbSegmentedTabs
              ariaLabel="测评详情视图"
              layoutId="worksheets-detail-tabs"
              compact
              options={detailTabOptions}
              value={detailTab}
              onChange={setDetailTab}
            />
          </div>

          {conflictBanner ? (
            <div className="wbConflictBanner" role="alert">
              <div>
                <strong>并发版本冲突（409）：提交未覆盖最新数据</strong>
                <p style={{ margin: "4px 0 0" }}>
                  {conflictBanner.message} 您可以选择同步服务端最新版本号并保留本地草稿以便核对后再提交，或放弃本地改动直接重载服务端最新配置。
                </p>
              </div>
              <div className="wbLinkActionRow">
                <button
                  type="button"
                  className="primaryButton"
                  disabled={actionBusy}
                  onClick={() => void syncLatestForConflict(true)}
                >
                  刷新同步最新配置（保留草稿）
                </button>
                <button
                  type="button"
                  className="wbDangerOutlineBtn"
                  disabled={actionBusy}
                  onClick={() => void syncLatestForConflict(false)}
                >
                  放弃本地草稿并重载
                </button>
                <button
                  type="button"
                  className="wbGhostBtn"
                  disabled={actionBusy}
                  onClick={() => setConflictBanner(null)}
                >
                  稍后处理
                </button>
              </div>
            </div>
          ) : null}

          {!selected && !isCreating ? (
            <div className="wbEmptyPane">
              <p>从左侧选择一份测评题库查看配置与题项明细，或点击「新增入口」录入新题库。</p>
            </div>
          ) : detailTab === "config" ? (
            <div className="detailContent">
              <div className="wbDetailBlock">
                <h3 className="wbDetailBlockTitle">入口与来源</h3>
                <div className="wbEditorGrid2">
                  <label className="wbFormField">
                    量表编码
                    <input
                      className="wbMono"
                      value={form.id || ""}
                      maxLength={128}
                      onChange={(event) => updateField("id", event.target.value)}
                      disabled={Boolean(selected)}
                      placeholder="例如 parental_burnout_pba（最多 128 字，不含 /）"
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
                  <label className="wbFormField" style={{ gridColumn: "1 / -1" }}>
                    检索关键词（逗号分隔）
                    <input
                      value={keywordsText}
                      onChange={(event) => {
                        const raw = event.target.value;
                        setKeywordsText(raw);
                        updateField("search_keywords", normalizeList(raw));
                      }}
                      placeholder="例如 养育压力，倦怠，情绪耗竭"
                    />
                  </label>
                </div>
              </div>

              <div className="wbDetailBlock">
                <h3 className="wbDetailBlockTitle">模型、敏感分类与审核控制</h3>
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
                    敏感分类（sensitive_category）
                    <select
                      value={form.sensitive_category || "none"}
                      onChange={(event) => updateField("sensitive_category", event.target.value)}
                    >
                      {SENSITIVE_CATEGORY_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                      {form.sensitive_category &&
                      !SENSITIVE_CATEGORY_OPTIONS.some((opt) => opt.value === form.sensitive_category) ? (
                        <option value={form.sensitive_category}>{form.sensitive_category}</option>
                      ) : null}
                    </select>
                  </label>

                  <label className="wbFormField">
                    生命周期审核状态
                    <select
                      value={form.review_status || "pilot_review_required"}
                      disabled={!selected}
                      onChange={(event) => updateField("review_status", event.target.value)}
                    >
                      {selectedReviewStatusIsNonEditableDirect && selected?.review_status ? (
                        <option value={selected.review_status}>
                          {displayStatus(selected.review_status)}（当前状态，批准须经内容审核）
                        </option>
                      ) : null}
                      <option value="pilot_review_required">试点待复核（pilot_review_required）</option>
                      <option value="disabled">已停用（disabled）</option>
                    </select>
                  </label>

                  <label className="wbFormField">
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

                  <label className="wbFormField" style={{ gridColumn: "1 / -1" }}>
                    审核备注（review_note，仅改备注不触发重新审核）
                    <textarea
                      value={form.review_note || ""}
                      onChange={(event) => updateField("review_note", event.target.value)}
                      placeholder="记录人工复核意见、适用边界补充或暂停原因"
                    />
                  </label>
                </div>

                <div className="wbSoftBand">
                  <p style={{ margin: 0, fontSize: "13px", color: "#42534c" }}>
                    <strong>审核一致性规则：</strong>
                    当前开放状态为 <strong>{boolText(selected ? selected.enabled_for_user : false)}</strong>
                    。凡实质性修改题库名称、分类、提示文案、模型绑定、敏感分类、题项、计分或推荐训练卡后，服务端将自动把该题库重置为「试点待复核」并关闭用户端开放，需经内容审核流程重新批准。仅更新「审核备注」不重置审核状态。
                  </p>
                  {selected ? (
                    <div className="wbKvInlineGrid">
                      <span>创建时间：{formatCompactTime(selected.created_at)}</span>
                      <span>最近更新时间（CAS 锁）：{formatCompactTime(selected.updated_at)}</span>
                      <span>数据来源类型：{selected.source_type || "未标记"}</span>
                    </div>
                  ) : null}
                </div>

                {selected && isSelectedDbOnly ? (
                  <div className="wbReadonlyNotice" role="status">
                    <strong>数据库新建题库说明：</strong>
                    该测评条目当前仅存在运行数据库中，尚未纳入文件型受控治理清单（content inventory），因此在「内容审核总览」中无对应文件清单条目可直达定位；如需进入文件级受控发布流程，请先同步至内容仓库并登记受控存量。
                  </div>
                ) : null}

                {selected && selectedGovItem ? (
                  <div className="wbReadonlyNotice" role="status">
                    <strong>受控治理清单对照：</strong>
                    来源文件 <span className="wbMono">{selectedGovItem.source_file}</span>，
                    {selectedGovItem.governed_version
                      ? `最新受控版本 ${selectedGovItem.governed_version.version}（${displayStatus(selectedGovItem.governed_version.status)}）`
                      : "尚未创建受控版本记录"}
                    ，运行态与磁盘基线
                    {selectedGovItem.disk_hash === selectedGovItem.active_hash ? "一致" : "存在受控覆盖差异"}。
                  </div>
                ) : null}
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
                      placeholder={`按训练卡中文名称或卡片编码检索（共 ${allTrainingCards.length} 张）`}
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

              {selected && updateDiff.isSubstantive ? (
                <div className="wbInlineConfirm" role="status">
                  <span>
                    本次改动包含实质性内容字段（共 {updateDiff.changedFields.length} 项）。保存后服务端将自动把该题库重置为「试点待复核」并关闭用户端开放，需经内容审核重新批准。
                  </span>
                </div>
              ) : null}

              <div className="wbLinkActionRow">
                <button
                  className="primaryButton"
                  type="button"
                  onClick={() => void saveWorksheet()}
                  disabled={actionBusy || listStatus === "loading"}
                >
                  {actionBusy ? "提交保存中..." : selected ? "保存配置（含版本校验）" : "创建题库（默认待复核）"}
                </button>
                {selected ? (
                  <button
                    className="wbDangerOutlineBtn"
                    type="button"
                    onClick={() => setHideModalOpen(true)}
                    disabled={actionBusy || !selected.enabled_for_user}
                    title={selected.enabled_for_user ? "将该测评从用户端下线隐藏" : "该测评当前已处于隐藏状态"}
                  >
                    {selected.enabled_for_user ? "隐藏入口" : "已从用户端隐藏"}
                  </button>
                ) : null}
                {selected && selectedGovItem ? (
                  <AppLink
                    className="wbTonalBtn"
                    to={`/content/review?item=${encodeURIComponent(selected.id)}&type=worksheet`}
                  >
                    前往内容审核定位此条目
                  </AppLink>
                ) : selected && govIndexStatus === "ready" ? (
                  <AppLink className="secondaryButton" to="/content/review?type=worksheet">
                    查看受控审核总览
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
                    <h3 className="wbDetailBlockTitle">元数据、审核备注与指导语</h3>
                    <div className="wbDetailKvList">
                      <div className="wbDetailKvRow">
                        <span className="wbDetailKvLabel">审核状态与备注</span>
                        <div className="wbDetailKvValue">
                          <div className="wbPillGroup">
                            <span className={reviewStatusPillClass(selected.review_status)}>
                              {displayStatus(selected.review_status)}
                            </span>
                            <span className={`wbPill wbPill--${sensitiveMeta(selected.sensitive_category).tone}`}>
                              敏感分类：{sensitiveMeta(selected.sensitive_category).label}
                            </span>
                          </div>
                          <p style={{ margin: "6px 0 0", fontSize: "13.5px", color: "#42534c" }}>
                            {selected.review_note || "暂无人工审核备注"}
                          </p>
                        </div>
                      </div>
                      <div className="wbDetailKvRow">
                        <span className="wbDetailKvLabel">最近更新时间</span>
                        <span className="wbDetailKvValue wbTabular">
                          {formatCompactTime(selected.updated_at)}（创建：{formatCompactTime(selected.created_at)}）
                        </span>
                      </div>
                      <div className="wbDetailKvRow">
                        <span className="wbDetailKvLabel">检索关键词</span>
                        <div className="wbDetailKvValue">
                          {selected.search_keywords && selected.search_keywords.length > 0 ? (
                            <div className="wbPillGroup">
                              {selected.search_keywords.map((kw) => (
                                <span key={kw} className="wbPill wbPill--neutral">
                                  {kw}
                                </span>
                              ))}
                            </div>
                          ) : (
                            "未配置检索关键词"
                          )}
                        </div>
                      </div>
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
                      {scoringNotesEntries.length > 0 ? (
                        <div className="wbDetailKvRow">
                          <span className="wbDetailKvLabel">计分备注（scoring_notes）</span>
                          <div className="wbDetailKvValue">
                            <div className="wbSoftBand">
                              {scoringNotesEntries.map((entry) => (
                                <div key={entry.key} style={{ fontSize: "13px", lineHeight: 1.55 }}>
                                  <strong>{entry.key}：</strong>
                                  <span>{entry.text}</span>
                                </div>
                              ))}
                            </div>
                          </div>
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
              您在 <strong>{selected?.display_title || "当前表单"}</strong> 中有尚未保存的改动。如果现在切换条目或翻页，未保存的内容将丢失。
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
