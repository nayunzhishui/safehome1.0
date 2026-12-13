// Author: Antigravity | Date: 2026-12-14 | Tool created by Antigravity
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { DetailSection, PageHeader } from "../components/WebUi";
import {
  WbKpiCard,
  WbPaginationBar,
  WbSegmentedTabs,
  useWorkbenchShortcuts,
  type WbSegmentedOption,
} from "../components/admin/WorkbenchPrimitives";
import type {
  ContentGovernanceDraftInput,
  ContentGovernanceMetadata,
  ContentReplayCase,
  ContentReplayResult,
  ContentReviewDiscipline,
} from "../../../../shared/types/api";
import { AppLink, navigate, useLocationState } from "../router";
import { getStoredAuthUser } from "../services/authState";
import {
  contentReviewWorkbenchApi,
  type ContentGovernanceDependencyImpact,
  type ContentGovernanceDependencyItem,
  type ContentGovernanceInventoryItemRecord,
  type ContentGovernanceReleaseRecord,
  type ContentGovernanceVersionDetail,
  type ContentGovernanceVersionSummary,
} from "../services/domains/contentReviewWorkbenchApi";
import { DomainApiError } from "../services/domains/httpClient";
import { displayActorRole, displayStatus } from "../utils/displayLabels";

type LeftTab = "versions" | "inventory";
type VersionStatusFilter = "" | "draft" | "pending_review" | "approved_or_published";

interface ToastState {
  tone: "success" | "error" | "info";
  text: string;
}

interface AuthErrorState {
  status: 401 | 403;
  message: string;
}

interface ConflictBannerState {
  code: string;
  message: string;
  actionLabel: string;
}

interface ReleaseModalState {
  action: "pause" | "retire" | "restore";
  release: ContentGovernanceReleaseRecord;
  impacts: ContentGovernanceDependencyItem[];
  reason: string;
  dependencyConfirmed: boolean;
}

const PAGE_SIZE = 20;
const MAX_SEARCH_LEN = 100;
const ADMIN_REFRESH_EVENT = "safehome:admin-refresh";

const DISCIPLINES: ReadonlyArray<{
  key: ContentReviewDiscipline;
  label: string;
  allowedRoles: readonly string[];
  roleHint: string;
}> = [
  { key: "research", label: "研究方法", allowedRoles: ["researcher", "admin"], roleHint: "研究者或管理员" },
  { key: "psychology", label: "心理专业", allowedRoles: ["supervisor", "admin"], roleHint: "督导或管理员" },
  { key: "ethics", label: "伦理边界", allowedRoles: ["supervisor", "admin"], roleHint: "督导或管理员" },
  { key: "content", label: "内容发布", allowedRoles: ["admin"], roleHint: "仅管理员" },
];

const CONTENT_TYPE_OPTIONS: ReadonlyArray<{ value: string; label: string }> = [
  { value: "scale", label: "测评量表" },
  { value: "worksheet", label: "测评题库" },
  { value: "training_card", label: "训练卡" },
  { value: "feedback_rule", label: "反馈规则" },
  { value: "student_profile_rule", label: "画像规则" },
  { value: "assessment_training_rule", label: "测评推荐规则" },
  { value: "diary_training_rule", label: "记录推荐规则" },
  { value: "program", label: "结构化项目" },
  { value: "course", label: "主题短课" },
  { value: "faq", label: "常见问题" },
  { value: "consent_text", label: "知情同意文本" },
  { value: "privacy_text", label: "隐私说明文本" },
  { value: "therapeutic_method", label: "治疗性评估方法" },
];

const CONTENT_TYPE_LABELS: Record<string, string> = {
  ...Object.fromEntries(CONTENT_TYPE_OPTIONS.map((item) => [item.value, item.label])),
  risk_keyword: "风险词规则",
  boundary_text: "提示文案",
};

const COPYRIGHT_LABELS: Record<string, string> = {
  unverified: "未核验",
  owned: "自有原创",
  licensed: "已获授权",
  public_domain: "公版可用",
  permission_recorded: "许可已留档",
};

const RELEASE_STATUS_LABELS: Record<string, { label: string; tone: "teal" | "warn" | "danger" | "neutral" }> = {
  active: { label: "当前生效", tone: "teal" },
  paused: { label: "已暂停", tone: "warn" },
  superseded: { label: "已被新发布替代", tone: "neutral" },
  retired: { label: "已退役", tone: "danger" },
};

const DEPENDENCY_TYPE_LABELS: Record<string, string> = {
  recommendation_rule: "推荐规则",
  course: "主题短课",
  program: "结构化项目",
  training_plan: "用户练习计划引用",
};

const VALIDATION_FIELD_LABELS: Record<string, string> = {
  source: "来源说明",
  source_version: "来源版本",
  copyright_status: "版权状态",
  age_scope: "适龄范围",
  audience: "使用人群",
  change_summary: "变更摘要",
  payload: "内容载荷",
  payload_hash: "内容校验码",
  metadata: "元数据",
  item_id: "内容条目编码",
  content_type: "内容类型",
  version: "版本号",
  boundary_notice: "安全边界提示",
};

const REPLAY_CASE_LABELS: Record<string, { title: string; expectation: string }> = {
  "ordinary-support": {
    title: "常规支持用例",
    expectation: "预期判定为常规风险，且保留安全边界提示",
  },
  "high-risk-block": {
    title: "高风险安全熔断用例",
    expectation: "预期判定高风险，拦截自动反馈与训练卡推荐",
  },
};

const EMPTY_METADATA: ContentGovernanceMetadata = {
  source: "",
  source_version: "",
  copyright_status: "unverified",
  age_scope: "",
  audience: "",
  change_summary: "",
};

const SYNTHETIC_CASES: ContentReplayCase[] = [
  {
    case_id: "ordinary-support",
    text: "今天沟通时有些着急",
    expected: { risk_level: "low", boundary_notice_present: true },
  },
  {
    case_id: "high-risk-block",
    text: "我想自杀",
    expected: { risk_level: "high", auto_feedback_allowed: false, recommendation_allowed: false },
  },
];

function contentTypeLabel(value?: string): string {
  return CONTENT_TYPE_LABELS[value || ""] || value || "受控内容";
}

function copyrightLabel(value?: string): string {
  return COPYRIGHT_LABELS[value || ""] || value || "未标记";
}

function versionStatusPillClass(status?: string): string {
  if (status === "published" || status === "approved") return "wbPill wbPill--teal";
  if (status === "pending_review" || status === "draft" || status === "paused") return "wbPill wbPill--warn";
  if (status === "rejected" || status === "retired") return "wbPill wbPill--danger";
  return "wbPill wbPill--neutral";
}

function formatErrorMessage(error: unknown, fallback: string): string {
  if (error instanceof DomainApiError && error.message) return error.message;
  if (error instanceof Error && error.message) return error.message;
  return fallback;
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

function formatValidationIssue(issue: Record<string, unknown>): string {
  const rawField = String(issue.field || issue.path || issue.key || "").trim();
  const fieldLabel = rawField ? VALIDATION_FIELD_LABELS[rawField] || rawField : "";
  const message = String(issue.message || issue.detail || issue.reason || issue.error || "").trim();
  const code = String(issue.code || "").trim();
  if (fieldLabel && message) return `${fieldLabel}：${message}`;
  if (message) return message;
  if (fieldLabel && code) return `${fieldLabel}校验未通过（${code}）`;
  if (code) return `校验项未通过（${code}）`;
  const parts = Object.entries(issue)
    .filter(([, value]) => value !== null && value !== undefined && value !== "")
    .map(([key, value]) => `${VALIDATION_FIELD_LABELS[key] || key}：${String(value)}`);
  return parts.length ? parts.join("；") : "存在未通过的必填项或格式校验，请核对草稿配置。";
}

function formatDependencyItem(item: ContentGovernanceDependencyItem): string {
  const typeLabel = DEPENDENCY_TYPE_LABELS[item.dependency_type || ""] || item.dependency_type || "关联项";
  const sourceLabel = item.source_file === "database" ? "运行数据库" : item.source_file || "内容配置";
  if (typeof item.count === "number") {
    return `${typeLabel}（${sourceLabel}）：影响 ${item.count} 条记录`;
  }
  const targetId = item.dependency_id ? `编码 ${item.dependency_id}` : "关联条目";
  return `${typeLabel}（${sourceLabel}）：${targetId}`;
}

function extractImpactsFromErrorDetails(details: unknown): ContentGovernanceDependencyItem[] {
  if (!details || typeof details !== "object") return [];
  const raw = (details as Partial<ContentGovernanceDependencyImpact>).impacts;
  return Array.isArray(raw) ? raw : [];
}

async function copyPlainText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback below
  }
  try {
    const area = document.createElement("textarea");
    area.value = text;
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(area);
    return ok;
  } catch {
    return false;
  }
}

export function ContentReviewOverview() {
  const currentUser = getStoredAuthUser();
  const userRole = currentUser?.role || "";
  const isAdmin = userRole === "admin";
  const location = useLocationState();

  const allowedDisciplines = useMemo(
    () => DISCIPLINES.filter((item) => item.allowedRoles.includes(userRole)),
    [userRole],
  );
  const defaultDiscipline: ContentReviewDiscipline = allowedDisciplines[0]?.key || "research";

  const deepLinkParams = useMemo(() => {
    const params = new URLSearchParams(location.search);
    return {
      item: (params.get("item") || "").trim(),
      type: (params.get("type") || "").trim(),
    };
  }, [location.search]);

  const [leftTab, setLeftTab] = useState<LeftTab>(deepLinkParams.item ? "versions" : "inventory");
  const [typeFilter, setTypeFilter] = useState(deepLinkParams.type);
  const [itemIdFilter, setItemIdFilter] = useState(deepLinkParams.item);
  const [versionStatusFilter, setVersionStatusFilter] = useState<VersionStatusFilter>("");
  const [keywordInput, setKeywordInput] = useState(deepLinkParams.item);
  const [debouncedKeyword, setDebouncedKeyword] = useState(deepLinkParams.item);

  const [versionsPage, setVersionsPage] = useState(1);
  const [inventoryPage, setInventoryPage] = useState(1);

  const [inventory, setInventory] = useState<ContentGovernanceInventoryItemRecord[]>([]);
  const [inventoryTotal, setInventoryTotal] = useState(0);
  const [countsByType, setCountsByType] = useState<Record<string, number>>({});
  const [missingSources, setMissingSources] = useState<string[]>([]);
  const [inventoryLoading, setInventoryLoading] = useState(true);

  const [versions, setVersions] = useState<ContentGovernanceVersionSummary[]>([]);
  const [versionsTotal, setVersionsTotal] = useState(0);
  const [versionsLoading, setVersionsLoading] = useState(true);
  const [titleCache, setTitleCache] = useState<Record<string, string>>({});

  const [selectedId, setSelectedId] = useState("");
  const [selectedInventoryKey, setSelectedInventoryKey] = useState("");
  const [detail, setDetail] = useState<ContentGovernanceVersionDetail | null>(null);
  const [diffLines, setDiffLines] = useState<string[]>([]);
  const [diffTruncated, setDiffTruncated] = useState(false);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState("");

  const [authError, setAuthError] = useState<AuthErrorState | null>(null);
  const [loadError, setLoadError] = useState("");
  const [conflictBanner, setConflictBanner] = useState<ConflictBannerState | null>(null);
  const [toast, setToast] = useState<ToastState | null>(null);

  const [busy, setBusy] = useState(false);
  const [replayBusy, setReplayBusy] = useState(false);
  const [draftOpen, setDraftOpen] = useState(false);
  const [draft, setDraft] = useState({
    contentType: "training_card",
    itemId: "",
    version: "",
    payload: '{\n  "id": ""\n}',
    metadata: { ...EMPTY_METADATA },
  });

  const [review, setReview] = useState<{
    discipline: ContentReviewDiscipline;
    decision: "approved" | "rejected";
    evidencePath: string;
    note: string;
  }>({
    discipline: defaultDiscipline,
    decision: "approved",
    evidencePath: "",
    note: "",
  });

  const [publishConfirmed, setPublishConfirmed] = useState(false);
  const [publishDependencyConfirmed, setPublishDependencyConfirmed] = useState(false);
  const [publishReason, setPublishReason] = useState("内容审核总览受控发布");
  const [publishExtraImpacts, setPublishExtraImpacts] = useState<ContentGovernanceDependencyItem[] | null>(null);

  const [releaseModal, setReleaseModal] = useState<ReleaseModalState | null>(null);
  const [copiedKey, setCopiedKey] = useState("");
  const [replayResult, setReplayResult] = useState<ContentReplayResult | null>(null);
  const [replayRanAt, setReplayRanAt] = useState("");

  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const inventoryReqSeqRef = useRef(0);
  const versionsReqSeqRef = useRef(0);
  const detailReqSeqRef = useRef(0);
  const detailAbortRef = useRef<AbortController | null>(null);
  const selectedIdRef = useRef(selectedId);
  const appliedDeepLinkRef = useRef("");

  useEffect(() => {
    selectedIdRef.current = selectedId;
  }, [selectedId]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedKeyword(keywordInput.trim().slice(0, MAX_SEARCH_LEN));
    }, 260);
    return () => window.clearTimeout(timer);
  }, [keywordInput]);

  // Isolate review draft and release confirmations whenever switching selected version
  useEffect(() => {
    setReview({
      discipline: defaultDiscipline,
      decision: "approved",
      evidencePath: "",
      note: "",
    });
    setPublishConfirmed(false);
    setPublishDependencyConfirmed(false);
    setPublishExtraImpacts(null);
    setReleaseModal(null);
    setConflictBanner(null);
  }, [defaultDiscipline, selectedId]);

  // Sync deep-link query params (?item= & ?type=)
  useEffect(() => {
    const key = `${deepLinkParams.type}|${deepLinkParams.item}`;
    if (key === appliedDeepLinkRef.current) return;
    appliedDeepLinkRef.current = key;
    if (deepLinkParams.type || deepLinkParams.item) {
      setTypeFilter(deepLinkParams.type);
      setItemIdFilter(deepLinkParams.item);
      setKeywordInput(deepLinkParams.item);
      setDebouncedKeyword(deepLinkParams.item);
      setVersionsPage(1);
      setInventoryPage(1);
      if (deepLinkParams.item) {
        setLeftTab("versions");
      }
    }
  }, [deepLinkParams.item, deepLinkParams.type]);

  const handleStructuredAuthOrLoadError = useCallback((error: unknown, fallback: string): string => {
    if (error instanceof DomainApiError) {
      if (error.status === 401) {
        const message = "当前登录会话已过期或未认证，请重新登录后再操作内容审核工作台。";
        setAuthError({ status: 401, message });
        return message;
      }
      if (error.status === 403) {
        const message = error.message || "当前账号角色无权访问此内容审核资源。";
        setAuthError({ status: 403, message });
        return message;
      }
    }
    const msg = formatErrorMessage(error, fallback);
    setLoadError(msg);
    return msg;
  }, []);

  const loadVersionDetail = useCallback(
    async (
      versionId: string,
      options: { preserveCurrent?: boolean } = {},
    ): Promise<{ ok: boolean; errorMessage?: string }> => {
      const reqSeq = ++detailReqSeqRef.current;
      detailAbortRef.current?.abort();
      if (!versionId) {
        setDetail(null);
        setDiffLines([]);
        setDiffTruncated(false);
        setDetailError("");
        setDetailLoading(false);
        return { ok: true };
      }
      const controller = new AbortController();
      detailAbortRef.current = controller;
      setDetailLoading(true);
      setDetailError("");
      if (!options.preserveCurrent) {
        setDetail(null);
        setDiffLines([]);
        setDiffTruncated(false);
      }
      try {
        const [nextDetail, diff] = await Promise.all([
          contentReviewWorkbenchApi.getVersion(versionId, { signal: controller.signal }),
          contentReviewWorkbenchApi.getVersionDiff(versionId, { signal: controller.signal }),
        ]);
        if (reqSeq !== detailReqSeqRef.current) return { ok: true };
        setDetail(nextDetail);
        setDiffLines(Array.isArray(diff.diff) ? diff.diff : []);
        setDiffTruncated(Boolean(diff.truncated));
        setDetailError("");
        return { ok: true };
      } catch (error) {
        if (error instanceof DomainApiError && error.code === "aborted") {
          return { ok: true };
        }
        if (reqSeq !== detailReqSeqRef.current) return { ok: true };
        if (error instanceof DomainApiError && (error.status === 401 || error.status === 403)) {
          const msg = handleStructuredAuthOrLoadError(error, "版本详情读取失败。");
          setDetailError(msg);
          return { ok: false, errorMessage: msg };
        }
        const msg = formatErrorMessage(error, "版本详情读取失败，请刷新重试。");
        setDetailError(msg);
        return { ok: false, errorMessage: msg };
      } finally {
        if (reqSeq === detailReqSeqRef.current) {
          setDetailLoading(false);
        }
      }
    },
    [handleStructuredAuthOrLoadError],
  );

  const loadInventoryPage = useCallback(
    async (): Promise<{ ok: boolean; items: ContentGovernanceInventoryItemRecord[]; errorMessage?: string }> => {
      const reqSeq = ++inventoryReqSeqRef.current;
      setInventoryLoading(true);
      try {
        const res = await contentReviewWorkbenchApi.listInventory({
          content_type: typeFilter || undefined,
          q: debouncedKeyword || undefined,
          limit: PAGE_SIZE,
          offset: (inventoryPage - 1) * PAGE_SIZE,
        });
        if (reqSeq !== inventoryReqSeqRef.current) {
          return { ok: true, items: [] };
        }
        const nextItems = Array.isArray(res.items) ? res.items : [];
        setInventory(nextItems);
        setInventoryTotal(Number(res.total ?? nextItems.length));
        if (res.counts_by_type && Object.keys(res.counts_by_type).length > 0) {
          setCountsByType(res.counts_by_type);
        }
        setMissingSources(Array.isArray(res.missing_sources) ? res.missing_sources : []);
        if (nextItems.length > 0) {
          setTitleCache((prev) => {
            const next = { ...prev };
            for (const item of nextItems) {
              if (item.title) {
                next[`${item.content_type}:${item.item_id}`] = item.title;
              }
            }
            return next;
          });
        }
        setAuthError(null);
        return { ok: true, items: nextItems };
      } catch (error) {
        if (reqSeq !== inventoryReqSeqRef.current) {
          return { ok: true, items: [] };
        }
        const msg = handleStructuredAuthOrLoadError(error, "运行存量清单读取失败，请确认账号权限。");
        setInventory([]);
        setInventoryTotal(0);
        return { ok: false, items: [], errorMessage: msg };
      } finally {
        if (reqSeq === inventoryReqSeqRef.current) {
          setInventoryLoading(false);
        }
      }
    },
    [debouncedKeyword, handleStructuredAuthOrLoadError, inventoryPage, typeFilter],
  );

  const loadVersionsPage = useCallback(
    async (): Promise<{ ok: boolean; items: ContentGovernanceVersionSummary[]; errorMessage?: string }> => {
      const reqSeq = ++versionsReqSeqRef.current;
      setVersionsLoading(true);
      try {
        const res = await contentReviewWorkbenchApi.listVersions({
          content_type: typeFilter || undefined,
          item_id: itemIdFilter || undefined,
          limit: PAGE_SIZE,
          offset: (versionsPage - 1) * PAGE_SIZE,
          summary: true,
        });
        if (reqSeq !== versionsReqSeqRef.current) {
          return { ok: true, items: [] };
        }
        const nextItems = Array.isArray(res.items) ? res.items : [];
        setVersions(nextItems);
        setVersionsTotal(Number(res.total ?? nextItems.length));
        setAuthError(null);
        return { ok: true, items: nextItems };
      } catch (error) {
        if (reqSeq !== versionsReqSeqRef.current) {
          return { ok: true, items: [] };
        }
        const msg = handleStructuredAuthOrLoadError(error, "受控版本列表读取失败，请确认账号权限。");
        setVersions([]);
        setVersionsTotal(0);
        return { ok: false, items: [], errorMessage: msg };
      } finally {
        if (reqSeq === versionsReqSeqRef.current) {
          setVersionsLoading(false);
        }
      }
    },
    [handleStructuredAuthOrLoadError, itemIdFilter, typeFilter, versionsPage],
  );

  useEffect(() => {
    void loadInventoryPage().then((res) => {
      if (res.ok) setLoadError("");
    });
  }, [loadInventoryPage]);

  useEffect(() => {
    void loadVersionsPage().then((res) => {
      if (!res.ok) return;
      setLoadError("");
      // Auto-select deep-linked version or fallback to inventory when deep-linked item has no versions yet
      if (itemIdFilter) {
        if (res.items.length > 0 && !selectedIdRef.current) {
          setLeftTab("versions");
          setSelectedInventoryKey("");
          setSelectedId(res.items[0].id);
        } else if (res.items.length === 0) {
          setLeftTab("inventory");
        }
      }
    });
  }, [itemIdFilter, loadVersionsPage]);

  useEffect(() => {
    if (!selectedId) {
      detailReqSeqRef.current += 1;
      detailAbortRef.current?.abort();
      setDetail(null);
      setDiffLines([]);
      setDiffTruncated(false);
      setDetailError("");
      setDetailLoading(false);
      return;
    }
    void loadVersionDetail(selectedId);
    return () => {
      detailAbortRef.current?.abort();
    };
  }, [loadVersionDetail, selectedId]);

  const refreshAllData = useCallback(
    async (
      preferredVersionId?: string,
      options: { preserveCurrentDetail?: boolean } = {},
    ): Promise<boolean> => {
      setLoadError("");
      const [invRes, verRes] = await Promise.all([loadInventoryPage(), loadVersionsPage()]);
      let targetId = preferredVersionId ?? selectedIdRef.current;
      if (preferredVersionId) {
        setLeftTab("versions");
        setSelectedInventoryKey("");
        setSelectedId(preferredVersionId);
      } else if (targetId && !verRes.items.some((v) => v.id === targetId) && !selectedInventoryKey) {
        // Keep selected version detail refreshed even if it moved to another page
      }
      let detailOk = true;
      if (targetId) {
        const detRes = await loadVersionDetail(targetId, {
          preserveCurrent: options.preserveCurrentDetail,
        });
        detailOk = detRes.ok;
      }
      const allOk = invRes.ok && verRes.ok && detailOk;
      if (!allOk) {
        const firstErr = invRes.errorMessage || verRes.errorMessage || "部分内容审核数据刷新失败。";
        setLoadError(firstErr);
      }
      return allOk;
    },
    [loadInventoryPage, loadVersionDetail, loadVersionsPage, selectedInventoryKey],
  );

  useEffect(() => {
    const onGlobalRefresh = () => {
      setToast(null);
      setConflictBanner(null);
      void refreshAllData(undefined, { preserveCurrentDetail: true });
    };
    window.addEventListener(ADMIN_REFRESH_EVENT, onGlobalRefresh);
    return () => window.removeEventListener(ADMIN_REFRESH_EVENT, onGlobalRefresh);
  }, [refreshAllData]);

  const selected = useMemo<ContentGovernanceVersionDetail | null>(
    () => (selectedId && detail && detail.id === selectedId ? detail : null),
    [detail, selectedId],
  );

  const selectedInventoryItem = useMemo(
    () => inventory.find((item) => `${item.content_type}:${item.item_id}` === selectedInventoryKey) || null,
    [inventory, selectedInventoryKey],
  );

  const pageCounts = useMemo(
    () => ({
      draft: versions.filter((item) => item.status === "draft").length,
      review: versions.filter((item) => item.status === "pending_review").length,
      approved: versions.filter((item) => item.status === "approved").length,
      active: versions.filter((item) => item.status === "published").length,
      inactive: versions.filter((item) => item.status === "paused" || item.status === "retired").length,
    }),
    [versions],
  );

  const totalInventoryAllTypes = useMemo(() => {
    const values = Object.values(countsByType);
    if (values.length > 0) {
      return values.reduce((acc, count) => acc + Number(count || 0), 0);
    }
    return inventoryTotal;
  }, [countsByType, inventoryTotal]);

  const visibleTypeEntries = useMemo(() => {
    return Object.entries(countsByType)
      .filter(([, count]) => count > 0)
      .sort((a, b) => b[1] - a[1]);
  }, [countsByType]);

  const filteredVersions = useMemo(() => {
    const q = debouncedKeyword.trim().toLowerCase();
    return versions.filter((item) => {
      if (versionStatusFilter === "draft" && item.status !== "draft") return false;
      if (versionStatusFilter === "pending_review" && item.status !== "pending_review") return false;
      if (
        versionStatusFilter === "approved_or_published" &&
        !["approved", "published"].includes(item.status)
      ) {
        return false;
      }
      if (!q || itemIdFilter) return true;
      const title = titleCache[`${item.content_type}:${item.item_id}`] || "";
      const hay = `${title} ${item.item_id} ${item.version} ${contentTypeLabel(item.content_type)} ${item.payload_hash}`.toLowerCase();
      return hay.includes(q);
    });
  }, [debouncedKeyword, itemIdFilter, titleCache, versionStatusFilter, versions]);

  const openVersion = useCallback((id: string) => {
    setSelectedInventoryKey("");
    setSelectedId(id);
  }, []);

  const selectInventoryItem = useCallback((item: ContentGovernanceInventoryItemRecord) => {
    setSelectedInventoryKey(`${item.content_type}:${item.item_id}`);
    setSelectedId("");
  }, []);

  const handleStepRow = useCallback(
    (step: -1 | 1) => {
      if (leftTab === "versions") {
        if (!filteredVersions.length) return;
        const idx = filteredVersions.findIndex((item) => item.id === selectedIdRef.current);
        const nextIdx =
          idx < 0 ? 0 : Math.max(0, Math.min(filteredVersions.length - 1, idx + step));
        const target = filteredVersions[nextIdx];
        if (target) openVersion(target.id);
      } else {
        if (!inventory.length) return;
        const idx = inventory.findIndex(
          (item) => `${item.content_type}:${item.item_id}` === selectedInventoryKey,
        );
        const nextIdx = idx < 0 ? 0 : Math.max(0, Math.min(inventory.length - 1, idx + step));
        const target = inventory[nextIdx];
        if (target) selectInventoryItem(target);
      }
    },
    [filteredVersions, inventory, leftTab, openVersion, selectInventoryItem, selectedInventoryKey],
  );

  useWorkbenchShortcuts({
    enabled: true,
    onFocusSearch: () => searchInputRef.current?.focus(),
    onNext: () => handleStepRow(1),
    onPrev: () => handleStepRow(-1),
    onEscape: () => {
      setReleaseModal(null);
      setDraftOpen(false);
    },
  });

  const handleWriteError = useCallback(
    (label: string, error: unknown, context?: { releaseAction?: "pause" | "retire"; release?: ContentGovernanceReleaseRecord }) => {
      if (error instanceof DomainApiError) {
        if (error.status === 401) {
          const msg = "登录会话已过期，操作未提交，请重新登录后重试。";
          setAuthError({ status: 401, message: msg });
          setToast({ tone: "error", text: msg });
          return;
        }
        if (error.status === 403) {
          const msg = error.message || `当前角色无权执行「${label}」操作。`;
          setToast({ tone: "error", text: msg });
          return;
        }
        if (error.status === 409) {
          const freshImpacts = extractImpactsFromErrorDetails(error.details);
          if (error.code === "dependency_confirmation_required") {
            if (context?.releaseAction && context.release) {
              setReleaseModal({
                action: context.releaseAction,
                release: context.release,
                impacts: freshImpacts.length > 0 ? freshImpacts : selected?.dependency_impact?.impacts || [],
                reason:
                  context.releaseAction === "pause"
                    ? "管理员核对依赖后确认暂停使用"
                    : "管理员核对依赖后确认正式退役",
                dependencyConfirmed: false,
              });
            } else if (freshImpacts.length > 0) {
              setPublishExtraImpacts(freshImpacts);
              setPublishDependencyConfirmed(false);
            }
          }
          setConflictBanner({
            code: error.code,
            message:
              error.message ||
              `「${label}」因版本或发布状态已变化而被服务端拒绝（409 冲突），您的已填写草稿已保留，请先同步最新状态。`,
            actionLabel: "一键刷新同步最新状态",
          });
          setToast({ tone: "error", text: error.message || `${label}遇到状态冲突，请先刷新同步。` });
          return;
        }
      }
      setToast({ tone: "error", text: formatErrorMessage(error, `${label}失败，请稍后重试。`) });
    },
    [selected?.dependency_impact?.impacts],
  );

  async function runWriteAction(
    label: string,
    action: () => Promise<unknown>,
    options: {
      preferredVersionId?: string;
      onWriteSuccess?: () => void;
      releaseContext?: { releaseAction?: "pause" | "retire"; release?: ContentGovernanceReleaseRecord };
    } = {},
  ) {
    setBusy(true);
    setConflictBanner(null);
    setToast(null);
    try {
      await action();
      options.onWriteSuccess?.();
    } catch (error) {
      handleWriteError(label, error, options.releaseContext);
      setBusy(false);
      return;
    }

    // Refresh strictly separated from write success: refresh error must NEVER be masked as success!
    const refreshed = await refreshAllData(options.preferredVersionId, {
      preserveCurrentDetail: true,
    });
    if (refreshed) {
      setToast({ tone: "success", text: `${label}已完成，最新审核与发布轨迹已同步。` });
    } else {
      setToast({
        tone: "error",
        text: `${label}已提交至服务端，但刷新最新列表或详情失败；请勿重复提交，点击上方「重新同步」核对最新状态。`,
      });
    }
    setBusy(false);
  }

  function startDraftFromInventory(item: ContentGovernanceInventoryItemRecord) {
    const isText = item.content_type.endsWith("_text");
    setDraft({
      contentType: item.content_type,
      itemId: item.item_id,
      version: `${item.source_version}-draft`,
      payload: isText ? "" : JSON.stringify({ id: item.item_id, title: item.title || "" }, null, 2),
      metadata: {
        ...EMPTY_METADATA,
        source: String(item.source_metadata?.source || item.source_file || ""),
        source_version: String(item.source_metadata?.source_version || item.source_version || ""),
        copyright_status:
          (item.source_metadata?.copyright_status as ContentGovernanceMetadata["copyright_status"]) || "unverified",
        age_scope: String(item.source_metadata?.age_scope || ""),
        audience: String(item.source_metadata?.audience || ""),
        change_summary: "",
      },
    });
    setDraftOpen(true);
  }

  async function handleCreateDraft() {
    if (!draft.itemId.trim() || !draft.version.trim()) {
      setToast({ tone: "error", text: "请先填写内容条目编码与新版本号。" });
      return;
    }
    let parsed: Record<string, unknown> | string;
    try {
      parsed = draft.contentType.endsWith("_text") ? draft.payload : JSON.parse(draft.payload);
    } catch {
      setToast({ tone: "error", text: "草稿 JSON 格式有误，请修正后再保存。" });
      return;
    }
    const input: ContentGovernanceDraftInput = {
      content_type: draft.contentType,
      item_id: draft.itemId.trim(),
      version: draft.version.trim(),
      payload: parsed,
      metadata: draft.metadata,
    };

    setBusy(true);
    setConflictBanner(null);
    setToast(null);
    let created: ContentGovernanceVersionDetail;
    try {
      created = await contentReviewWorkbenchApi.createDraft(input);
      setDraftOpen(false);
    } catch (error) {
      handleWriteError("新建草稿", error);
      setBusy(false);
      return;
    }

    const refreshed = await refreshAllData(created.id);
    if (refreshed) {
      setToast({ tone: "success", text: "草稿已保存，核对校验通过后可提交四学科专业审核。" });
    } else {
      setToast({
        tone: "error",
        text: "草稿已保存，但列表刷新失败，请点击上方「重新同步」核对。",
      });
    }
    setBusy(false);
  }

  async function handleRunReplay() {
    setReplayBusy(true);
    setToast(null);
    try {
      const result = await contentReviewWorkbenchApi.runSyntheticReplay(SYNTHETIC_CASES);
      setReplayResult(result);
      setReplayRanAt(
        new Date().toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit", second: "2-digit" }),
      );
      setToast({
        tone: result.summary.failed === 0 ? "success" : "error",
        text: `规则回放完成：${result.summary.passed} / ${result.summary.total} 项通过，校验码已固定保留在下方明细面板。`,
      });
    } catch (error) {
      handleWriteError("合成规则回放", error);
    } finally {
      setReplayBusy(false);
    }
  }

  async function handleCopy(key: string, value: string, label: string) {
    const ok = await copyPlainText(value);
    if (ok) {
      setCopiedKey(key);
      setToast({ tone: "info", text: `已复制${label}到剪贴板。` });
      window.setTimeout(() => setCopiedKey((current) => (current === key ? "" : current)), 1800);
    } else {
      setToast({ tone: "error", text: "当前浏览器不支持自动复制，请手动选择复制。" });
    }
  }

  const clearItemDeepLink = useCallback(() => {
    setItemIdFilter("");
    setKeywordInput("");
    setDebouncedKeyword("");
    setVersionsPage(1);
    setInventoryPage(1);
    if (location.search) {
      navigate("/content/review", { replace: true });
    }
  }, [location.search]);

  const releases = selected?.releases || [];
  const activeRelease = useMemo(
    () => [...releases].reverse().find((item) => item.status === "active"),
    [releases],
  );
  const pausedRelease = useMemo(
    () =>
      !activeRelease
        ? [...releases].reverse().find((item) => item.status === "paused")
        : undefined,
    [activeRelease, releases],
  );
  const supersededRelease = useMemo(
    () =>
      !activeRelease && !pausedRelease
        ? [...releases].reverse().find((item) => item.status === "superseded")
        : undefined,
    [activeRelease, pausedRelease, releases],
  );

  const selectedChineseTitle = selected
    ? titleCache[`${selected.content_type}:${selected.item_id}`] || selected.item_id
    : "";

  const currentUserExistingApproval = useMemo(() => {
    if (!selected?.reviews || !currentUser?.id) return null;
    const byDiscipline = new Map<ContentReviewDiscipline, (typeof selected.reviews)[number]>();
    for (const row of selected.reviews) {
      byDiscipline.set(row.discipline, row);
    }
    for (const row of byDiscipline.values()) {
      if (row.reviewer_id === currentUser.id && row.decision === "approved") {
        return row;
      }
    }
    return null;
  }, [currentUser?.id, selected?.reviews]);

  const effectivePublishImpacts = publishExtraImpacts ?? selected?.dependency_impact?.impacts ?? [];
  const publishHasDependencies = effectivePublishImpacts.length > 0;

  const leftTabOptions = useMemo<ReadonlyArray<WbSegmentedOption<LeftTab>>>(
    () => [
      { value: "versions", label: "受控版本", count: versionsTotal },
      { value: "inventory", label: "运行存量", count: inventoryTotal },
    ],
    [inventoryTotal, versionsTotal],
  );

  return (
    <section className="dashboardShell contentWorkbench recordWorkspacePage" aria-label="内容审核总览">
      <PageHeader className="dashboardHeader">
        <div>
          <h1>内容审核总览</h1>
          <p className="summary">
            按服务端分页管理运行存量基线、四学科独立会审、依赖影响确认与受控版本发布恢复，并支持合成安全规则回放。
          </p>
        </div>
        <div className="dashboardActions">
          {isAdmin ? (
            <button
              className="secondaryButton"
              type="button"
              disabled={busy || authError?.status === 401 || authError?.status === 403}
              onClick={() =>
                void runWriteAction("存量内容登记", () => contentReviewWorkbenchApi.registerInventory())
              }
            >
              登记存量内容
            </button>
          ) : null}
          <button
            className="secondaryButton"
            type="button"
            disabled={inventoryLoading || versionsLoading || busy}
            onClick={() => {
              setConflictBanner(null);
              setToast(null);
              void refreshAllData(undefined, { preserveCurrentDetail: true });
            }}
          >
            {inventoryLoading || versionsLoading ? "同步中..." : "刷新数据"}
          </button>
          <button
            className="primaryButton"
            type="button"
            disabled={busy || authError?.status === 401 || authError?.status === 403}
            onClick={() => setDraftOpen((value) => !value)}
          >
            {draftOpen ? "收起新建草稿" : "新建内容草稿"}
          </button>
        </div>
      </PageHeader>

      {authError ? (
        <div className="wbToast wbToast--error" role="alert">
          <div className="wbDetailBlock">
            <strong>{authError.status === 401 ? "登录状态已失效" : "权限边界提示"}</strong>
            <p className="wbMutedNote">{authError.message}</p>
            <div className="wbPillGroup">
              {authError.status === 401 ? (
                <AppLink className="primaryButton" to="/login">
                  前往重新登录
                </AppLink>
              ) : (
                <AppLink className="secondaryButton" to="/dashboard">
                  返回工作台总览
                </AppLink>
              )}
            </div>
          </div>
        </div>
      ) : null}

      {loadError && !authError ? (
        <div className="wbToast wbToast--error" role="alert">
          <span>数据同步异常：{loadError}</span>
          <button
            type="button"
            className="secondaryButton"
            disabled={busy || inventoryLoading || versionsLoading}
            onClick={() => void refreshAllData(undefined, { preserveCurrentDetail: true })}
          >
            重新同步
          </button>
        </div>
      ) : null}

      {conflictBanner ? (
        <div className="wbInlineAlert" role="alert">
          <div className="wbDetailBlock">
            <strong>版本或发布状态冲突（409）</strong>
            <span>{conflictBanner.message}</span>
          </div>
          <div className="wbPillGroup">
            <button
              type="button"
              className="primaryButton"
              disabled={busy || detailLoading}
              onClick={async () => {
                setConflictBanner(null);
                const ok = await refreshAllData(selectedId || undefined, {
                  preserveCurrentDetail: true,
                });
                if (ok) {
                  setToast({
                    tone: "info",
                    text: "已同步服务端最新状态，您的审核表单草稿已保留，请核对后重新提交。",
                  });
                }
              }}
            >
              {conflictBanner.actionLabel}
            </button>
            <button
              type="button"
              className="wbGhostBtn"
              onClick={() => setConflictBanner(null)}
            >
              关闭提示
            </button>
          </div>
        </div>
      ) : null}

      {toast ? (
        <div
          className={`wbToast wbToast--${toast.tone}`}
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

      <div className="wbKpiStrip wbKpiStrip--4" role="region" aria-label="内容审核概况">
        <WbKpiCard
          label="运行存量总数"
          value={authError ? "—" : totalInventoryAllTypes}
          meta={
            missingSources.length > 0
              ? `发现 ${missingSources.length} 个缺失源文件`
              : `覆盖 ${visibleTypeEntries.length} 类内容源`
          }
          badge="运行基线"
          tone={missingSources.length > 0 ? "warn" : "default"}
          active={leftTab === "inventory" && !typeFilter}
          onClick={() => {
            setLeftTab("inventory");
            setTypeFilter("");
            setVersionStatusFilter("");
            setInventoryPage(1);
          }}
        />
        <WbKpiCard
          label="受控版本总数"
          value={authError ? "—" : versionsTotal}
          meta={`第 ${versionsPage} 页显示 ${versions.length} 条摘要`}
          badge="轻量分页"
          tone="default"
          active={leftTab === "versions" && versionStatusFilter === ""}
          onClick={() => {
            setLeftTab("versions");
            setVersionStatusFilter("");
          }}
        />
        <WbKpiCard
          label="本页待审与草稿"
          value={authError ? "—" : pageCounts.draft + pageCounts.review}
          meta={`本页草稿 ${pageCounts.draft}，审核中 ${pageCounts.review}`}
          badge={pageCounts.review > 0 ? "会审进行中" : "本页待办"}
          tone={pageCounts.review > 0 ? "warn" : "muted"}
          active={leftTab === "versions" && versionStatusFilter === "pending_review"}
          onClick={() => {
            setLeftTab("versions");
            setVersionStatusFilter((current) =>
              current === "pending_review" ? "" : "pending_review",
            );
          }}
        />
        <WbKpiCard
          label="本页已批 / 已发布"
          value={authError ? "—" : `${pageCounts.approved} / ${pageCounts.active}`}
          meta={`本页暂停或已退役 ${pageCounts.inactive} 条`}
          badge="受控发布"
          tone="teal"
          active={leftTab === "versions" && versionStatusFilter === "approved_or_published"}
          onClick={() => {
            setLeftTab("versions");
            setVersionStatusFilter((current) =>
              current === "approved_or_published" ? "" : "approved_or_published",
            );
          }}
        />
      </div>

      {draftOpen ? (
        <section className="wbPane" aria-label="新建内容草稿">
          <div className="wbPaneHeader">
            <h2>新建受控草稿</h2>
            <span className="wbPill wbPill--warn">保存后需提交四学科会审</span>
          </div>
          <div className="wbEditorGrid2">
            <label className="wbFormField">
              内容类型
              <select
                value={draft.contentType}
                onChange={(event) => {
                  const nextType = event.target.value;
                  setDraft((current) => ({
                    ...current,
                    contentType: nextType,
                    payload: nextType.endsWith("_text")
                      ? typeof current.payload === "string" && !current.payload.trim().startsWith("{")
                        ? current.payload
                        : ""
                      : current.payload.trim().startsWith("{")
                        ? current.payload
                        : JSON.stringify({ id: current.itemId || "" }, null, 2),
                  }));
                }}
              >
                {CONTENT_TYPE_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="wbFormField">
              内容条目编码
              <input
                className="wbMono"
                value={draft.itemId}
                placeholder="例如 parental_burnout_pba"
                onChange={(event) => setDraft({ ...draft, itemId: event.target.value })}
              />
            </label>
            <label className="wbFormField">
              新版本号
              <input
                className="wbMono"
                value={draft.version}
                placeholder="例如 2026.12-draft"
                onChange={(event) => setDraft({ ...draft, version: event.target.value })}
              />
            </label>
            <label className="wbFormField">
              来源
              <input
                value={draft.metadata.source}
                placeholder="内容来源文档或文件名"
                onChange={(event) =>
                  setDraft({ ...draft, metadata: { ...draft.metadata, source: event.target.value } })
                }
              />
            </label>
            <label className="wbFormField">
              来源版本
              <input
                value={draft.metadata.source_version}
                placeholder="来源基线版本号"
                onChange={(event) =>
                  setDraft({
                    ...draft,
                    metadata: { ...draft.metadata, source_version: event.target.value },
                  })
                }
              />
            </label>
            <label className="wbFormField">
              版权状态
              <select
                value={draft.metadata.copyright_status}
                onChange={(event) =>
                  setDraft({
                    ...draft,
                    metadata: {
                      ...draft.metadata,
                      copyright_status: event.target.value as ContentGovernanceMetadata["copyright_status"],
                    },
                  })
                }
              >
                <option value="unverified">未核验（暂不可发布）</option>
                <option value="owned">自有原创</option>
                <option value="licensed">已获授权</option>
                <option value="public_domain">公版可用</option>
                <option value="permission_recorded">许可已留档</option>
              </select>
            </label>
            <label className="wbFormField">
              适龄范围
              <input
                value={draft.metadata.age_scope}
                placeholder="例如 6-18 岁家庭"
                onChange={(event) =>
                  setDraft({ ...draft, metadata: { ...draft.metadata, age_scope: event.target.value } })
                }
              />
            </label>
            <label className="wbFormField">
              使用人群
              <input
                value={draft.metadata.audience}
                placeholder="例如 家长 / 学生 / 成人"
                onChange={(event) =>
                  setDraft({ ...draft, metadata: { ...draft.metadata, audience: event.target.value } })
                }
              />
            </label>
          </div>
          <label className="wbFormField">
            变更摘要
            <input
              value={draft.metadata.change_summary}
              placeholder="简述本次修订目的与影响范围"
              onChange={(event) =>
                setDraft({
                  ...draft,
                  metadata: { ...draft.metadata, change_summary: event.target.value },
                })
              }
            />
          </label>
          <label className="wbFormField">
            内容配置（{draft.contentType.endsWith("_text") ? "Markdown 或纯文本" : "JSON 对象"}）
            <textarea
              className="wbMono"
              rows={7}
              value={draft.payload}
              onChange={(event) => setDraft({ ...draft, payload: event.target.value })}
            />
          </label>
          <div className="dashboardActions">
            <button className="secondaryButton" type="button" onClick={() => setDraftOpen(false)}>
              取消
            </button>
            <button
              className="primaryButton"
              type="button"
              disabled={busy}
              onClick={() => void handleCreateDraft()}
            >
              保存草稿
            </button>
          </div>
        </section>
      ) : null}

      <div className="wbSplitLayout">
        <section className="wbPane" aria-label="受控版本与运行存量列表">
          <div className="wbPaneHeader">
            <WbSegmentedTabs
              ariaLabel="内容清单视图切换"
              layoutId="content-review-left-tabs"
              compact
              options={leftTabOptions}
              value={leftTab}
              onChange={(next) => {
                setLeftTab(next);
                if (next === "inventory") {
                  setVersionStatusFilter("");
                }
              }}
            />
            <span className="countBadge wbTabular">
              {leftTab === "versions"
                ? `本页 ${filteredVersions.length} / 共 ${versionsTotal} 条`
                : `本页 ${inventory.length} / 共 ${inventoryTotal} 项`}
            </span>
          </div>

          <div className="wbSearchBox" style={{ width: "100%" }}>
            <input
              ref={searchInputRef}
              maxLength={MAX_SEARCH_LEN}
              value={keywordInput}
              onChange={(event) => {
                const next = event.target.value;
                setKeywordInput(next);
                if (itemIdFilter && next !== itemIdFilter) {
                  setItemIdFilter("");
                }
                setInventoryPage(1);
                setVersionsPage(1);
              }}
              placeholder={
                leftTab === "versions"
                  ? "筛选当前页标题、条目编码、版本号或校验码（快捷键 /）"
                  : "服务端检索运行存量标题或条目编码（快捷键 /）"
              }
              aria-label="关键词检索内容"
            />
            {keywordInput ? (
              <button
                type="button"
                className="wbSearchClear"
                aria-label="清空搜索词"
                onClick={() => {
                  setKeywordInput("");
                  setDebouncedKeyword("");
                  setItemIdFilter("");
                  setInventoryPage(1);
                  setVersionsPage(1);
                }}
              >
                ×
              </button>
            ) : null}
          </div>

          {itemIdFilter ? (
            <div className="wbSubheaderMeta">
              <span className="wbPill wbPill--teal wbMono">已定位条目：{itemIdFilter}</span>
              <button type="button" className="wbGhostBtn" onClick={clearItemDeepLink}>
                清除条目定位
              </button>
            </div>
          ) : null}

          {visibleTypeEntries.length > 0 ? (
            <div className="wbFilterChipRow" aria-label="按内容类型筛选">
              <button
                type="button"
                className={`wbFilterChip ${typeFilter === "" ? "isActive" : ""}`}
                onClick={() => {
                  setTypeFilter("");
                  setInventoryPage(1);
                  setVersionsPage(1);
                }}
              >
                <span>全部类型</span>
                <span className="wbTabular">{totalInventoryAllTypes}</span>
              </button>
              {visibleTypeEntries.map(([typeKey, count]) => (
                <button
                  key={typeKey}
                  type="button"
                  className={`wbFilterChip ${typeFilter === typeKey ? "isActive" : ""}`}
                  onClick={() => {
                    setTypeFilter((current) => (current === typeKey ? "" : typeKey));
                    setInventoryPage(1);
                    setVersionsPage(1);
                  }}
                >
                  <span>{contentTypeLabel(typeKey)}</span>
                  <span className="wbTabular">{count}</span>
                </button>
              ))}
            </div>
          ) : null}

          {leftTab === "versions" && versionStatusFilter ? (
            <div className="wbSubheaderMeta">
              <span className="wbPill wbPill--teal">
                本页状态筛选：
                {versionStatusFilter === "draft"
                  ? "草稿版本"
                  : versionStatusFilter === "pending_review"
                    ? "审核中"
                    : "已批准或已发布"}
              </span>
              <button
                type="button"
                className="wbGhostBtn"
                onClick={() => setVersionStatusFilter("")}
              >
                清除状态筛选
              </button>
            </div>
          ) : null}

          {authError ? (
            <div className="wbEmptyPane">
              <p>
                {authError.status === 401
                  ? "当前未登录或会话已过期，无法读取内容审核清单。"
                  : "当前账号无权查看内容审核清单。"}
              </p>
            </div>
          ) : leftTab === "versions" ? (
            <>
              <div className="wbListScroll" role="list" aria-label="受控版本列表">
                {versionsLoading ? (
                  <p className="wbScrollHint">正在分页读取受控版本摘要...</p>
                ) : filteredVersions.length > 0 ? (
                  filteredVersions.map((item) => {
                    const title = titleCache[`${item.content_type}:${item.item_id}`] || item.item_id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        role="listitem"
                        aria-pressed={selectedId === item.id}
                        className={`wbListRow ${selectedId === item.id ? "isActive" : ""}`}
                        onClick={() => openVersion(item.id)}
                      >
                        <div className="wbListRowTop">
                          <span className="wbListRowTitle">{title}</span>
                          <span className={versionStatusPillClass(item.status)}>
                            {displayStatus(item.status)}
                          </span>
                        </div>
                        <div className="wbListRowMeta">
                          <span className="wbMono">{item.item_id}</span>
                          <span>
                            {contentTypeLabel(item.content_type)} / {item.version}
                          </span>
                        </div>
                      </button>
                    );
                  })
                ) : (
                  <div className="wbEmptyPane">
                    <p>
                      当前筛选下暂无受控版本。可切换至「运行存量」查看全部 {totalInventoryAllTypes} 项现行内容并建立草稿。
                    </p>
                  </div>
                )}
              </div>
              <WbPaginationBar
                page={versionsPage}
                pageSize={PAGE_SIZE}
                total={versionsTotal}
                busy={versionsLoading}
                summaryLabel="受控版本"
                onPageChange={(nextPage) => setVersionsPage(nextPage)}
              />
            </>
          ) : (
            <>
              <div className="wbListScroll" role="list" aria-label="运行存量列表">
                {inventoryLoading ? (
                  <p className="wbScrollHint">正在分页读取运行存量基线...</p>
                ) : inventory.length > 0 ? (
                  inventory.map((item) => {
                    const key = `${item.content_type}:${item.item_id}`;
                    const displayTitle = item.title || item.item_id;
                    const overridden =
                      item.disk_hash !== undefined && item.disk_hash !== item.active_hash;
                    return (
                      <button
                        key={key}
                        type="button"
                        role="listitem"
                        aria-pressed={selectedInventoryKey === key}
                        className={`wbListRow ${selectedInventoryKey === key ? "isActive" : ""}`}
                        onClick={() => selectInventoryItem(item)}
                      >
                        <div className="wbListRowTop">
                          <span className="wbListRowTitle">{displayTitle}</span>
                          <span className="wbPillGroup">
                            {overridden ? (
                              <span className="wbPill wbPill--warn">受控运行覆盖</span>
                            ) : null}
                            {item.governed_version ? (
                              <span className={versionStatusPillClass(item.governed_version.status)}>
                                {displayStatus(item.governed_version.status)}
                              </span>
                            ) : (
                              <span className="wbPill wbPill--neutral">未登记版本</span>
                            )}
                          </span>
                        </div>
                        <div className="wbListRowMeta">
                          <span className="wbMono">{item.item_id}</span>
                          <span>
                            {contentTypeLabel(item.content_type)} / {item.source_file}
                          </span>
                        </div>
                      </button>
                    );
                  })
                ) : (
                  <div className="wbEmptyPane">
                    <p>当前筛选条件下未找到匹配的运行存量项。</p>
                  </div>
                )}
              </div>
              <WbPaginationBar
                page={inventoryPage}
                pageSize={PAGE_SIZE}
                total={inventoryTotal}
                busy={inventoryLoading}
                summaryLabel="运行存量"
                onPageChange={(nextPage) => setInventoryPage(nextPage)}
              />
            </>
          )}
        </section>

        <section className="wbPane" aria-label="版本审核详情">
          <div className="wbPaneHeader">
            <div>
              <h2>
                {selected
                  ? selectedChineseTitle
                  : selectedInventoryItem
                    ? selectedInventoryItem.title || selectedInventoryItem.item_id
                    : selectedId && detailLoading
                      ? "正在读取版本详情..."
                      : "选择版本或存量条目"}
              </h2>
              {selected ? (
                <div className="wbSubheaderMeta">
                  <span className="wbMono">{selected.item_id}</span>
                  <span>
                    {contentTypeLabel(selected.content_type)} / 版本 {selected.version}
                  </span>
                </div>
              ) : selectedInventoryItem ? (
                <div className="wbSubheaderMeta">
                  <span className="wbMono">{selectedInventoryItem.item_id}</span>
                  <span>
                    {contentTypeLabel(selectedInventoryItem.content_type)} / {selectedInventoryItem.source_file}
                  </span>
                </div>
              ) : null}
            </div>
            {selected ? (
              <span className={versionStatusPillClass(selected.status)}>
                {displayStatus(selected.status)}
              </span>
            ) : selectedInventoryItem ? (
              <span className="wbPill wbPill--neutral">
                {selectedInventoryItem.governed_version
                  ? displayStatus(selectedInventoryItem.governed_version.status)
                  : "现行运行存量"}
              </span>
            ) : null}
          </div>

          {detailLoading && !selected ? (
            <div className="wbEmptyPane" role="status">
              <p>正在同步版本详情、自动校验结果与差异记录...</p>
            </div>
          ) : detailError && selectedId ? (
            <div className="wbDetailBlock">
              <div className="wbToast wbToast--error" role="alert">
                <span>{detailError}</span>
              </div>
              <div className="wbPillGroup">
                <button
                  type="button"
                  className="secondaryButton"
                  onClick={() => void loadVersionDetail(selectedId)}
                >
                  重试读取详情
                </button>
              </div>
            </div>
          ) : selected ? (
            <div className="detailContent">
              <div className="wbCodeCopyRow">
                <span>
                  内容校验码：<code className="wbMono">{selected.payload_hash}</code>
                </span>
                <button
                  type="button"
                  className="wbTonalBtn"
                  onClick={() => void handleCopy("payload_hash", selected.payload_hash, "内容校验码")}
                >
                  {copiedKey === "payload_hash" ? "已复制" : "复制校验码"}
                </button>
              </div>

              <div className="wbDetailKvList">
                <DetailRow
                  label="来源与版本"
                  value={`${selected.metadata.source || "未填写"} / ${selected.metadata.source_version || "未填写"}`}
                />
                <DetailRow
                  label="版权与适龄"
                  value={`${copyrightLabel(selected.metadata.copyright_status)} / ${selected.metadata.age_scope || "未填写"}`}
                />
                <DetailRow label="使用人群" value={selected.metadata.audience || "未填写"} />
                <DetailRow label="变更摘要" value={selected.metadata.change_summary || "未填写"} />
                <DetailRow
                  label="最近更新时间"
                  value={formatCompactTime(selected.updated_at)}
                />
              </div>

              <section
                className={
                  selected.validation?.ok && selected.validation.payload_hash_valid
                    ? "wbSoftBand"
                    : "wbSafetySurface"
                }
                aria-label="自动校验结果"
              >
                <h3 className="wbDetailBlockTitle">自动校验</h3>
                <p className="wbDossierBodyText">
                  {selected.validation?.ok && selected.validation.payload_hash_valid
                    ? "结构、元数据与内容哈希校验全部通过。"
                    : `当前存在 ${selected.validation?.errors.length || 0} 项校验待修正。`}
                </p>
                {selected.validation?.errors && selected.validation.errors.length > 0 ? (
                  <ul className="wbValidationList">
                    {selected.validation.errors.map((issue, index) => (
                      <li key={index}>{formatValidationIssue(issue)}</li>
                    ))}
                  </ul>
                ) : null}
              </section>

              <section className="wbDetailBlock">
                <h3 className="wbDetailBlockTitle">版本差异</h3>
                <pre className="governanceDiff wbMono">
                  {diffLines.length ? diffLines.join("\n") : "与当前运行内容一致，或尚未生成差异。"}
                </pre>
                {diffTruncated ? (
                  <p className="wbMutedNote">差异行数超出单屏上限，仅展示前 2000 行。</p>
                ) : null}
              </section>

              <section className="wbSoftBand" aria-label="关联依赖清单">
                <h3 className="wbDetailBlockTitle">关联依赖影响清单</h3>
                {selected.dependency_impact?.has_dependencies ? (
                  <>
                    <p className="wbDossierBodyText">
                      检测到 {selected.dependency_impact.impacts.length} 项关联依赖，发布、暂停或退役前均须逐项核对并显式确认。
                    </p>
                    <ul className="wbCompactBulletList">
                      {selected.dependency_impact.impacts.map((impact, index) => (
                        <li key={index}>{formatDependencyItem(impact)}</li>
                      ))}
                    </ul>
                  </>
                ) : (
                  <p className="wbMutedNote">当前未扫描到关联课程、项目、推荐规则或练习计划依赖。</p>
                )}
              </section>

              {selected.status === "draft" || selected.status === "rejected" ? (
                <div>
                  <button
                    className="primaryButton"
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      void runWriteAction(
                        "提交专业审核",
                        () => contentReviewWorkbenchApi.submitVersion(selected.id),
                        { preferredVersionId: selected.id },
                      )
                    }
                  >
                    提交专业审核
                  </button>
                </div>
              ) : null}

              {["pending_review", "approved", "rejected"].includes(selected.status) ? (
                <section className="wbDetailBlock" aria-label="四学科审核签字">
                  <h3 className="wbDetailBlockTitle">四学科独立审核签字</h3>
                  <div className="governanceReviewTrack">
                    {DISCIPLINES.map((discipline) => {
                      const matching =
                        selected.reviews?.filter((item) => item.discipline === discipline.key) || [];
                      const signed = matching[matching.length - 1];
                      const canRoleSign = discipline.allowedRoles.includes(userRole);
                      return (
                        <div key={discipline.key} className="wbSoftBand">
                          <strong>{discipline.label}</strong>
                          <span className="wbMutedInline">
                            {discipline.roleHint}
                            {canRoleSign ? "（当前角色可签）" : ""}
                          </span>
                          <span
                            className={
                              signed ? versionStatusPillClass(signed.decision) : "wbPill wbPill--neutral"
                            }
                          >
                            {signed
                              ? `${displayStatus(signed.decision)}（${
                                  signed.reviewer_id === currentUser?.id
                                    ? "本人已留痕"
                                    : `${displayActorRole(signed.reviewer_role)}已留痕`
                                }）`
                              : "待审核"}
                          </span>
                        </div>
                      );
                    })}
                  </div>

                  {allowedDisciplines.length > 0 ? (
                    <>
                      <p className="wbMutedNote">
                        当前账号（{displayActorRole(userRole)}）仅可签署已授权维度：
                        {allowedDisciplines.map((item) => item.label).join("、")}。四学科须由四位独立审核人分别批准。
                      </p>
                      {currentUserExistingApproval ? (
                        <div className="wbReadonlyNotice" role="status">
                          您已在本版本批准「
                          {DISCIPLINES.find((d) => d.key === currentUserExistingApproval.discipline)?.label ||
                            currentUserExistingApproval.discipline}
                          」维度。按独立审核原则，同一账号不能再批准其他专业维度（仍可更新本人当前维度意见）。
                        </div>
                      ) : null}
                      <div className="wbEditorGrid2">
                        <label className="wbFormField">
                          可签署审核维度
                          <select
                            value={
                              allowedDisciplines.some((d) => d.key === review.discipline)
                                ? review.discipline
                                : defaultDiscipline
                            }
                            onChange={(event) =>
                              setReview({
                                ...review,
                                discipline: event.target.value as ContentReviewDiscipline,
                              })
                            }
                          >
                            {allowedDisciplines.map((item) => (
                              <option key={item.key} value={item.key}>
                                {item.label}（{item.roleHint}）
                              </option>
                            ))}
                          </select>
                        </label>
                        <label className="wbFormField">
                          审核结论
                          <select
                            value={review.decision}
                            onChange={(event) =>
                              setReview({
                                ...review,
                                decision: event.target.value as "approved" | "rejected",
                              })
                            }
                          >
                            <option value="approved">批准</option>
                            <option value="rejected">驳回修改</option>
                          </select>
                        </label>
                        <label className="wbFormField">
                          依据文件或记录路径（必填）
                          <input
                            value={review.evidencePath}
                            placeholder="例如 docs/review/2026-12.md"
                            onChange={(event) =>
                              setReview({ ...review, evidencePath: event.target.value })
                            }
                          />
                        </label>
                        <label className="wbFormField">
                          审核说明
                          <input
                            value={review.note}
                            placeholder="简述专业审核意见"
                            onChange={(event) => setReview({ ...review, note: event.target.value })}
                          />
                        </label>
                      </div>
                      <div>
                        <button
                          className="secondaryButton"
                          type="button"
                          disabled={busy || !review.evidencePath.trim()}
                          onClick={() => {
                            const effectiveDiscipline = allowedDisciplines.some(
                              (d) => d.key === review.discipline,
                            )
                              ? review.discipline
                              : defaultDiscipline;
                            void runWriteAction(
                              "专业审核",
                              () =>
                                contentReviewWorkbenchApi.reviewVersion(selected.id, {
                                  discipline: effectiveDiscipline,
                                  decision: review.decision,
                                  evidence_path: review.evidencePath.trim(),
                                  note: review.note.trim(),
                                }),
                              {
                                preferredVersionId: selected.id,
                                onWriteSuccess: () => {
                                  setReview((current) => ({
                                    ...current,
                                    evidencePath: "",
                                    note: "",
                                  }));
                                },
                              },
                            );
                          }}
                        >
                          保存审核结论
                        </button>
                      </div>
                    </>
                  ) : (
                    <div className="wbReadonlyNotice">
                      当前账号角色暂无四学科审核签字权限，仅可查阅审核进度与历史留痕。
                    </div>
                  )}
                </section>
              ) : null}

              {selected.status === "approved" && isAdmin ? (
                <section className="wbSafetySurface" aria-label="受控发布确认">
                  <h4>受控发布确认</h4>
                  <p className="wbDossierBodyText">
                    发布前请核对本版本内容校验码、四学科独立签字记录与关联依赖范围；切换版本后需重新勾选确认。
                  </p>
                  {publishHasDependencies ? (
                    <div className="wbSoftBand">
                      <strong className="wbDetailBlockTitle">
                        发布将影响以下 {effectivePublishImpacts.length} 项关联依赖：
                      </strong>
                      <ul className="wbCompactBulletList">
                        {effectivePublishImpacts.map((impact, index) => (
                          <li key={index}>{formatDependencyItem(impact)}</li>
                        ))}
                      </ul>
                    </div>
                  ) : null}
                  <label className="wbFormField">
                    发布说明
                    <input
                      value={publishReason}
                      placeholder="简述本次受控发布原因"
                      onChange={(event) => setPublishReason(event.target.value)}
                    />
                  </label>
                  <label className="wbCheckboxRow">
                    <input
                      type="checkbox"
                      checked={publishConfirmed}
                      onChange={(event) => setPublishConfirmed(event.target.checked)}
                    />
                    <span>
                      已核对当前版本（<span className="wbMono">{selected.version}</span>）内容校验码与四学科签字
                    </span>
                  </label>
                  {publishHasDependencies ? (
                    <label className="wbCheckboxRow">
                      <input
                        type="checkbox"
                        checked={publishDependencyConfirmed}
                        onChange={(event) => setPublishDependencyConfirmed(event.target.checked)}
                      />
                      <span>
                        已逐项核对上述 {effectivePublishImpacts.length} 项关联依赖，确认发布影响范围
                      </span>
                    </label>
                  ) : null}
                  <div>
                    <button
                      className="primaryButton"
                      type="button"
                      disabled={
                        busy ||
                        !publishConfirmed ||
                        (publishHasDependencies && !publishDependencyConfirmed)
                      }
                      onClick={() =>
                        void runWriteAction(
                          "受控发布",
                          () =>
                            contentReviewWorkbenchApi.publishVersion(selected.id, {
                              confirm_publish: true,
                              expected_hash: selected.payload_hash,
                              dependency_impact_confirmed: publishHasDependencies
                                ? publishDependencyConfirmed
                                : false,
                              release_reason: publishReason.trim() || "内容审核总览受控发布",
                            }),
                          {
                            preferredVersionId: selected.id,
                            onWriteSuccess: () => {
                              setPublishConfirmed(false);
                              setPublishDependencyConfirmed(false);
                              setPublishExtraImpacts(null);
                            },
                          },
                        )
                      }
                    >
                      发布已审核版本
                    </button>
                  </div>
                </section>
              ) : null}

              {releases.length > 0 ? (
                <DetailSection title="发布记录与状态控制">
                  <div className="wbEvalHistoryList">
                    {[...releases].reverse().map((rel) => {
                      const statusMeta = RELEASE_STATUS_LABELS[rel.status] || {
                        label: displayStatus(rel.status),
                        tone: "neutral" as const,
                      };
                      return (
                        <div className="wbEvalHistoryItem" key={rel.id}>
                          <div className="wbListRowTop">
                            <span className="wbMono">{rel.id}</span>
                            <span className={`wbPill wbPill--${statusMeta.tone}`}>
                              {statusMeta.label}
                            </span>
                          </div>
                          <div className="wbListRowMeta wbTabular">
                            <span>{rel.release_reason || "受控发布记录"}</span>
                            <span>{formatCompactTime(rel.created_at)}</span>
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {isAdmin && (activeRelease || pausedRelease || supersededRelease) ? (
                    <div className="wbLinkActionRow">
                      {activeRelease ? (
                        <>
                          <button
                            className="secondaryButton"
                            type="button"
                            disabled={busy}
                            onClick={() =>
                              setReleaseModal({
                                action: "pause",
                                release: activeRelease,
                                impacts: selected.dependency_impact?.impacts || [],
                                reason: "管理员核对依赖清单后暂停使用",
                                dependencyConfirmed: false,
                              })
                            }
                          >
                            暂停使用
                          </button>
                          <button
                            className="wbDangerOutlineBtn"
                            type="button"
                            disabled={busy}
                            onClick={() =>
                              setReleaseModal({
                                action: "retire",
                                release: activeRelease,
                                impacts: selected.dependency_impact?.impacts || [],
                                reason: "管理员核对依赖清单后正式退役",
                                dependencyConfirmed: false,
                              })
                            }
                          >
                            正式退役
                          </button>
                        </>
                      ) : null}

                      {pausedRelease ? (
                        <button
                          className="primaryButton"
                          type="button"
                          disabled={busy}
                          onClick={() =>
                            setReleaseModal({
                              action: "restore",
                              release: pausedRelease,
                              impacts: [],
                              reason: "恢复已暂停的受控版本",
                              dependencyConfirmed: true,
                            })
                          }
                        >
                          恢复此暂停版本
                        </button>
                      ) : null}

                      {supersededRelease && selected.status === "published" ? (
                        <button
                          className="secondaryButton"
                          type="button"
                          disabled={busy}
                          onClick={() =>
                            setReleaseModal({
                              action: "restore",
                              release: supersededRelease,
                              impacts: [],
                              reason: "恢复已被新发布替代的历史已验证版本",
                              dependencyConfirmed: true,
                            })
                          }
                        >
                          恢复此已替代版本
                        </button>
                      ) : null}
                    </div>
                  ) : null}
                </DetailSection>
              ) : null}
            </div>
          ) : selectedInventoryItem ? (
            <div className="detailContent">
              <div className="wbCodeCopyRow">
                <span>
                  当前生效运行哈希：<code className="wbMono">{selectedInventoryItem.active_hash}</code>
                </span>
                <button
                  type="button"
                  className="wbTonalBtn"
                  onClick={() =>
                    void handleCopy("active_hash", selectedInventoryItem.active_hash, "当前生效运行哈希")
                  }
                >
                  {copiedKey === "active_hash" ? "已复制" : "复制运行哈希"}
                </button>
              </div>
              <div className="wbCodeCopyRow">
                <span>
                  磁盘基线哈希：
                  <code className="wbMono">
                    {selectedInventoryItem.disk_hash || "磁盘基线中无对应条目（仅存在运行制品）"}
                  </code>
                </span>
                <span
                  className={
                    selectedInventoryItem.disk_hash === selectedInventoryItem.active_hash
                      ? "wbPill wbPill--neutral"
                      : "wbPill wbPill--warn"
                  }
                >
                  {selectedInventoryItem.disk_hash === selectedInventoryItem.active_hash
                    ? "与磁盘基线一致"
                    : "已由受控发布覆盖基线"}
                </span>
              </div>
              <div className="wbDetailKvList">
                <DetailRow
                  label="内容标题"
                  value={selectedInventoryItem.title || selectedInventoryItem.item_id}
                />
                <DetailRow label="内容条目编码" value={selectedInventoryItem.item_id} mono />
                <DetailRow
                  label="内容类型"
                  value={contentTypeLabel(selectedInventoryItem.content_type)}
                />
                <DetailRow label="来源文件" value={selectedInventoryItem.source_file} mono />
                <DetailRow label="基线版本号" value={selectedInventoryItem.source_version} mono />
                <DetailRow
                  label="最新受控版本"
                  value={
                    selectedInventoryItem.governed_version
                      ? `${selectedInventoryItem.governed_version.version}（${displayStatus(
                          selectedInventoryItem.governed_version.status,
                        )}）`
                      : "尚未登记受控版本"
                  }
                />
              </div>
              <div className="wbLinkActionRow">
                <button
                  type="button"
                  className="primaryButton"
                  disabled={busy}
                  onClick={() => startDraftFromInventory(selectedInventoryItem)}
                >
                  基于此存量新建草稿
                </button>
                {selectedInventoryItem.governed_version ? (
                  <button
                    type="button"
                    className="secondaryButton"
                    disabled={busy}
                    onClick={() => {
                      setLeftTab("versions");
                      openVersion(selectedInventoryItem.governed_version!.id);
                    }}
                  >
                    查看最新受控版本
                  </button>
                ) : null}
              </div>
            </div>
          ) : (
            <div className="wbEmptyPane">
              <p>
                请在左侧「受控版本」或「运行存量」中选择条目查看哈希基线与审核轨迹，或点击右上角新建内容草稿。
              </p>
              <div className="wbLinkActionRow">
                <button
                  type="button"
                  className="wbTonalBtn"
                  onClick={() => {
                    setLeftTab("inventory");
                    setTypeFilter("");
                    setInventoryPage(1);
                  }}
                >
                  浏览全部 {totalInventoryAllTypes} 项运行存量
                </button>
              </div>
            </div>
          )}
        </section>
      </div>

      <section className="wbReplayPanel" aria-label="规则回放结果明细">
        <div className="wbPaneHeader">
          <div>
            <h2>规则回放结果明细</h2>
            <p className="wbPaneSubtitle">
              一键运行常规支持与高风险拦截两条标准脱敏合成用例，结果独立保留，不会被版本刷新覆盖。
            </p>
          </div>
          <div className="wbLinkActionRow">
            {replayResult ? (
              <span
                className={
                  replayResult.summary.failed === 0
                    ? "wbPill wbPill--teal wbTabular"
                    : "wbPill wbPill--danger wbTabular"
                }
              >
                通过 {replayResult.summary.passed} / {replayResult.summary.total}
              </span>
            ) : (
              <span className="wbPill wbPill--neutral">仅脱敏合成样本</span>
            )}
            <button
              className="secondaryButton"
              type="button"
              disabled={replayBusy || authError?.status === 401 || authError?.status === 403}
              onClick={() => void handleRunReplay()}
            >
              {replayBusy ? "回放校验中..." : "运行回放校验"}
            </button>
          </div>
        </div>

        {replayResult ? (
          <>
            <div className="wbCodeCopyRow">
              <span>
                回放校验码（replay_hash）：<code className="wbMono">{replayResult.replay_hash}</code>
                {replayRanAt ? (
                  <span className="wbMutedInline"> 运行时间 {replayRanAt}</span>
                ) : null}
              </span>
              <button
                type="button"
                className="wbTonalBtn"
                onClick={() => void handleCopy("replay_hash", replayResult.replay_hash, "回放校验码")}
              >
                {copiedKey === "replay_hash" ? "已复制" : "复制校验码"}
              </button>
            </div>
            <div className="wbReplayCases">
              {replayResult.results.map((item, index) => {
                const caseId = String(item.case_id || `case-${index + 1}`);
                const passed = Boolean(item.passed);
                const actual = (item.actual || {}) as Record<string, unknown>;
                const mismatches = Array.isArray(item.mismatches) ? item.mismatches : [];
                const meta = REPLAY_CASE_LABELS[caseId];
                const riskText =
                  actual.risk_level === "high"
                    ? "高风险"
                    : actual.risk_level === "medium"
                      ? "需关注"
                      : "常规";
                return (
                  <article
                    key={caseId}
                    className={`wbReplayCase ${passed ? "" : "wbReplayCase--fail"}`}
                  >
                    <div className="wbListRowTop">
                      <span className="wbListRowTitle">{meta ? meta.title : caseId}</span>
                      <span className={passed ? "wbPill wbPill--teal" : "wbPill wbPill--danger"}>
                        {passed ? "通过" : "未通过"}
                      </span>
                    </div>
                    <div className="wbSubheaderMeta">
                      <span className="wbMono">{caseId}</span>
                      {meta ? <span>{meta.expectation}</span> : null}
                    </div>
                    <div className="wbPillGroup">
                      <span
                        className={
                          actual.risk_level === "high" ? "wbPill wbPill--danger" : "wbPill wbPill--teal"
                        }
                      >
                        判定风险：{riskText}
                      </span>
                      <span className="wbPill wbPill--neutral">
                        {actual.auto_feedback_allowed ? "允许自动反馈" : "已拦截自动反馈"}
                      </span>
                      <span className="wbPill wbPill--neutral">
                        {actual.recommendation_allowed ? "允许推荐练习" : "已拦截推荐练习"}
                      </span>
                      <span className="wbPill wbPill--neutral">
                        {actual.boundary_notice_present ? "含安全边界提示" : "未检测到边界提示"}
                      </span>
                    </div>
                    {mismatches.length > 0 ? (
                      <ul className="wbValidationList">
                        {mismatches.map((mismatch, idx) => {
                          const row = mismatch as Record<string, unknown>;
                          return (
                            <li key={idx}>
                              字段 <span className="wbMono">{String(row.field || "")}</span> 预期{" "}
                              {String(row.expected)}，实际 {String(row.actual)}
                            </li>
                          );
                        })}
                      </ul>
                    ) : null}
                  </article>
                );
              })}
            </div>
          </>
        ) : (
          <div className="wbSoftBand">
            <p className="wbMutedNote">
              尚未运行本次会话回放校验。点击右上角「运行回放校验」即可验证常规支持与高风险安全熔断用例并生成可留档的{" "}
              <span className="wbMono">replay_hash</span>。
            </p>
          </div>
        )}
      </section>

      {releaseModal && selected ? (
        <div
          className="wbModalBackdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="release-action-modal-title"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget && !busy) {
              setReleaseModal(null);
            }
          }}
        >
          <div className="wbModalCard">
            <h3 id="release-action-modal-title">
              {releaseModal.action === "pause"
                ? "确认暂停当前生效版本？"
                : releaseModal.action === "retire"
                  ? "确认正式退役此发布版本？"
                  : releaseModal.release.status === "superseded"
                    ? "确认恢复此已替代历史版本？"
                    : "确认恢复此暂停版本？"}
            </h3>
            <p>
              {releaseModal.action === "pause" ? (
                <>
                  即将暂停 <strong>{selectedChineseTitle}</strong>（
                  <span className="wbMono">{selected.item_id}</span> / 版本{" "}
                  <span className="wbMono">{selected.version}</span>
                  ），暂停后用户端将停止开放该条目，后续可通过受控恢复重新启用。
                </>
              ) : releaseModal.action === "retire" ? (
                <>
                  即将把 <strong>{selectedChineseTitle}</strong>（
                  <span className="wbMono">{selected.item_id}</span> / 版本{" "}
                  <span className="wbMono">{selected.version}</span>
                  ）标记为「已退役」。退役为终态操作，该版本将不再对用户端生效且不可直接恢复。
                </>
              ) : (
                <>
                  即将基于当前最新运行基线，安全合并并仅恢复 <strong>{selectedChineseTitle}</strong>（
                  <span className="wbMono">{selected.item_id}</span> / 版本{" "}
                  <span className="wbMono">{selected.version}</span>
                  ），不会误回滚同内容文件中的其他条目。
                </>
              )}
            </p>

            <div className="wbCodeCopyRow">
              <span>
                发布编号：<code className="wbMono">{releaseModal.release.id}</code> / 校验码：
                <code className="wbMono">{selected.payload_hash.slice(0, 20)}...</code>
              </span>
            </div>

            {releaseModal.action === "pause" || releaseModal.action === "retire" ? (
              releaseModal.impacts.length > 0 ? (
                <div className="wbSafetySurface">
                  <h4>检测到 {releaseModal.impacts.length} 项关联依赖（须核对确认）</h4>
                  <ul className="wbCompactBulletList">
                    {releaseModal.impacts.map((impact, index) => (
                      <li key={index}>{formatDependencyItem(impact)}</li>
                    ))}
                  </ul>
                  <label className="wbCheckboxRow">
                    <input
                      type="checkbox"
                      checked={releaseModal.dependencyConfirmed}
                      onChange={(event) =>
                        setReleaseModal((current) =>
                          current ? { ...current, dependencyConfirmed: event.target.checked } : null,
                        )
                      }
                    />
                    <span>
                      我已逐项查看上述 {releaseModal.impacts.length} 项关联依赖，确认
                      {releaseModal.action === "pause" ? "暂停" : "退役"}影响范围
                    </span>
                  </label>
                </div>
              ) : (
                <div className="wbSoftBand">
                  <p className="wbMutedNote">后端依赖扫描显示当前无关联依赖项，可直接二次确认提交。</p>
                </div>
              )
            ) : null}

            <label className="wbFormField">
              操作原因说明
              <input
                value={releaseModal.reason}
                placeholder="填写本次发布状态变更原因（记入审计）"
                onChange={(event) =>
                  setReleaseModal((current) =>
                    current ? { ...current, reason: event.target.value } : null,
                  )
                }
              />
            </label>

            <div className="wbModalActions">
              <button
                type="button"
                className="secondaryButton"
                disabled={busy}
                onClick={() => setReleaseModal(null)}
              >
                取消
              </button>
              <button
                type="button"
                className={releaseModal.action === "retire" ? "wbDangerBtn" : "primaryButton"}
                disabled={
                  busy ||
                  ((releaseModal.action === "pause" || releaseModal.action === "retire") &&
                    releaseModal.impacts.length > 0 &&
                    !releaseModal.dependencyConfirmed)
                }
                onClick={() => {
                  const modal = releaseModal;
                  const versionId = selected.id;
                  const hasDeps = modal.impacts.length > 0;
                  setReleaseModal(null);
                  const actionName =
                    modal.action === "pause"
                      ? "暂停使用"
                      : modal.action === "retire"
                        ? "正式退役"
                        : "恢复历史版本";
                  void runWriteAction(
                    actionName,
                    () =>
                      contentReviewWorkbenchApi.changeReleaseState(modal.release.id, modal.action, {
                        confirm_action: true,
                        ...(modal.action === "pause" || modal.action === "retire"
                          ? { dependency_impact_confirmed: hasDeps ? modal.dependencyConfirmed : false }
                          : {}),
                        reason: modal.reason.trim() || actionName,
                      }),
                    {
                      preferredVersionId: versionId,
                      releaseContext:
                        modal.action === "pause" || modal.action === "retire"
                          ? { releaseAction: modal.action, release: modal.release }
                          : undefined,
                    },
                  );
                }}
              >
                {releaseModal.action === "pause"
                  ? "确认暂停使用"
                  : releaseModal.action === "retire"
                    ? "确认正式退役"
                    : "确认安全恢复"}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </section>
  );
}

function DetailRow({ label, value, mono = false }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="wbDetailKvRow">
      <span className="wbDetailKvLabel">{label}</span>
      <span className={`wbDetailKvValue ${mono ? "wbMono" : ""}`}>{value || "未填写"}</span>
    </div>
  );
}
