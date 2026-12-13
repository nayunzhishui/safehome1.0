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
import trainingCardsContent from "../../../../content/training_cards.json";
import type { TrainingCard } from "../../../../shared/types/api";
import { AppLink, useLocationState } from "../router";
import {
  cardWorkbenchApi,
  type CardGovernanceSnapshot,
  type CardGovernanceStatusRecord,
} from "../services/domains/cardWorkbenchApi";
import type {
  ContentGovernanceActiveDescriptor,
  ContentGovernanceVersionDetail,
} from "../services/domains/contentReviewWorkbenchApi";
import { DomainApiError } from "../services/domains/httpClient";
import { displayGovernance, displayReleasePolicy, displayStatus } from "../utils/displayLabels";

type ExtendedTrainingCard = TrainingCard & {
  enabled_for_user?: boolean;
  status?: string;
  anchor_15s?: string;
  if_then?: string;
  hot_phrase?: string;
  calm_phrase?: string;
  plan_b?: string;
  age_bands?: string[];
  suitable_scene?: string;
};

type SafetyFilter = "all" | "standard" | "controlled";
type GovernanceFilter =
  | ""
  | "production_approved"
  | "pending_clinical_review"
  | "published_active"
  | "with_draft"
  | "runtime_diff"
  | "governed"
  | "ungoverned";
type CardDetailTab = "clinical" | "safety" | "governance";
type SyncStatus = "loading" | "ready" | "error";

interface ToastState {
  tone: "success" | "error" | "info";
  text: string;
}

interface SyncErrorState {
  status: number;
  code: string;
  message: string;
}

const PAGE_SIZE = 15;
const ADMIN_REFRESH_EVENT = "safehome:admin-refresh";

const contentCards = trainingCardsContent.cards as ExtendedTrainingCard[];

// Complete 41/41 Chinese map covering every card.type key in content/training_cards.json
const CARD_TYPE_LABELS: Record<string, string> = {
  attribution_retraining: "归因再训练",
  behavior_activation: "行为激活",
  behavior_agreement: "行为约定",
  behavior_substitution: "行为替代",
  body_awareness: "身体觉察",
  cbt: "认知行为练习",
  co_practice: "亲子共同练习",
  cognitive_flexibility: "认知灵活性",
  curiosity: "好奇探索",
  emotion_awareness: "情绪觉察",
  emotion_expression: "情绪表达",
  emotion_regulation: "情绪调节",
  environmental_support: "环境支持",
  executive_function_support: "执行功能支持",
  expressive_task: "表达性练习",
  health_behavior: "健康行为",
  mentalizing: "心智化与换位理解",
  mindfulness: "正念觉知",
  motivation: "动机激发",
  nonjudgmental_response: "非评判回应",
  parent_child_communication: "亲子沟通",
  parent_perfectionism: "松动养育完美主义",
  parent_reflection: "家长反思",
  parent_self_care: "家长自我照顾",
  parent_support: "家长支持",
  parent_up: "家长跨诊断情绪练习",
  positive_cognition: "积极认知建构",
  psychological_flexibility: "心理灵活性",
  relationship_growth: "关系成长",
  relationship_repair: "冲突与关系修复",
  resilience: "心理韧性",
  routine_transition: "作息与过渡安排",
  self_support: "自我支持",
  social_support: "社会支持连结",
  strengths_use: "优势运用",
  stress_management: "压力管理",
  student_cbt: "学生认知行为练习",
  student_self_support: "学生自我支持",
  student_support: "学生支持",
  values_action: "价值导向行动",
  worry_management: "担忧管理",
};

const SAFETY_LEVEL_LABELS: Record<string, { label: string; tone: "teal" | "warn" | "danger" }> = {
  standard: { label: "常规安全", tone: "teal" },
  controlled: { label: "受控分级", tone: "warn" },
  caution: { label: "谨慎使用", tone: "warn" },
  high_risk_excluded: { label: "高风险不推送", tone: "danger" },
};

function isCardEnabled(card: ExtendedTrainingCard): boolean {
  return card.enabled !== false && card.enabled_for_user !== false && card.status !== "disabled";
}

function typeLabel(value?: string): string {
  return CARD_TYPE_LABELS[value || ""] || "通用支持练习";
}

function safetyMeta(value?: string) {
  return SAFETY_LEVEL_LABELS[value || ""] || { label: "常规安全", tone: "teal" as const };
}

function reviewPillClass(status?: string): string {
  if (status === "production_approved" || status === "approved" || status === "published") {
    return "wbPill wbPill--teal";
  }
  if (status === "pending_clinical_review" || status === "pending_review" || status === "draft") {
    return "wbPill wbPill--warn";
  }
  if (status === "rejected" || status === "disabled") {
    return "wbPill wbPill--danger";
  }
  return "wbPill wbPill--neutral";
}

function pillClass(tone: "teal" | "warn" | "danger" | "neutral"): string {
  return `wbPill wbPill--${tone}`;
}

function classifySyncError(error: unknown): SyncErrorState {
  if (error instanceof DomainApiError) {
    if (error.status === 401) {
      return {
        status: 401,
        code: error.code,
        message: "当前登录会话已过期或尚未认证，无法读取服务端训练卡受控治理状态，请重新登录后同步。",
      };
    }
    if (error.status === 403) {
      return {
        status: 403,
        code: error.code,
        message:
          error.message ||
          "当前账号角色无权读取服务端训练卡治理接口，以下仅展示构建时静态卡片目录，治理状态统一标为「状态读取失败」。",
      };
    }
    return {
      status: error.status,
      code: error.code,
      message: error.message || "服务端训练卡治理状态读取失败，请稍后重试。",
    };
  }
  return {
    status: 0,
    code: "unknown_error",
    message: error instanceof Error && error.message ? error.message : "服务端训练卡治理状态读取失败。",
  };
}

function describeActiveRuntime(
  syncStatus: SyncStatus,
  record: CardGovernanceStatusRecord | undefined,
  descriptor?: ContentGovernanceActiveDescriptor | null,
): { label: string; tone: "teal" | "warn" | "danger" | "neutral"; isPublished: boolean } {
  if (syncStatus === "error") {
    return { label: "状态读取失败", tone: "danger", isPublished: false };
  }
  if (syncStatus === "loading") {
    return { label: "同步中", tone: "neutral", isPublished: false };
  }
  if (descriptor && descriptor.governance_status === "published") {
    const verLabel = record?.activePublishedVersion?.version;
    return {
      label: verLabel ? `受控已发布生效（${verLabel}）` : "受控已发布生效",
      tone: "teal",
      isPublished: true,
    };
  }
  if (record?.activePublishedVersion && record.differsFromDiskBaseline) {
    return {
      label: `受控已发布生效（${record.activePublishedVersion.version}）`,
      tone: "teal",
      isPublished: true,
    };
  }
  if (record?.activePublishedVersion) {
    return {
      label: `已发布版本（${record.activePublishedVersion.version}）`,
      tone: "teal",
      isPublished: true,
    };
  }
  if (record?.inventory) {
    return {
      label: record.differsFromDiskBaseline ? "运行已变更（覆盖静态基线）" : "沿用静态磁盘基线",
      tone: record.differsFromDiskBaseline ? "warn" : "neutral",
      isPublished: false,
    };
  }
  return { label: "服务端清单未收录", tone: "warn", isPublished: false };
}

function describeDraftStatus(
  syncStatus: SyncStatus,
  record: CardGovernanceStatusRecord | undefined,
): { label: string; tone: "teal" | "warn" | "danger" | "neutral" } {
  if (syncStatus === "error") {
    return { label: "状态读取失败", tone: "danger" };
  }
  if (syncStatus === "loading") {
    return { label: "同步中", tone: "neutral" };
  }
  if (record?.latestDraftVersion) {
    const st = record.latestDraftVersion.status;
    return {
      label: `${record.latestDraftVersion.version}（${displayStatus(st)}）`,
      tone: st === "approved" ? "teal" : st === "rejected" ? "danger" : "warn",
    };
  }
  if (record?.latestVersion) {
    return {
      label: `无待审草稿（最近记录：${record.latestVersion.version} / ${displayStatus(record.latestVersion.status)}）`,
      tone: "neutral",
    };
  }
  return { label: "无受控草稿或待审版本", tone: "neutral" };
}

function escapeCsvCell(value: string | number | boolean | undefined | null): string {
  const text = String(value ?? "");
  if (/[",\r\n]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
  return text;
}

function downloadCsv(
  filename: string,
  headers: string[],
  rows: Array<Array<string | number | boolean | undefined | null>>,
) {
  const lines = [headers.map(escapeCsvCell).join(","), ...rows.map((row) => row.map(escapeCsvCell).join(","))];
  const blob = new Blob(["\uFEFF" + lines.join("\r\n")], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fallback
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

export function CardsManagement() {
  const location = useLocationState();
  const [selectedId, setSelectedId] = useState<string>(contentCards[0]?.id || "");
  const [safetyFilter, setSafetyFilter] = useState<SafetyFilter>("all");
  const [categoryFilter, setCategoryFilter] = useState<string>("");
  const [governanceFilter, setGovernanceFilter] = useState<GovernanceFilter>("");
  const [keyword, setKeyword] = useState("");
  const [page, setPage] = useState(1);
  const [detailTab, setDetailTab] = useState<CardDetailTab>("clinical");
  const [toast, setToast] = useState<ToastState | null>(null);

  const [syncStatus, setSyncStatus] = useState<SyncStatus>("loading");
  const [syncError, setSyncError] = useState<SyncErrorState | null>(null);
  const [snapshot, setSnapshot] = useState<CardGovernanceSnapshot | null>(null);

  const [activeDescriptor, setActiveDescriptor] = useState<ContentGovernanceActiveDescriptor | null>(null);
  const [activeVersionDetail, setActiveVersionDetail] = useState<ContentGovernanceVersionDetail | null>(null);
  const [activeCheckStatus, setActiveCheckStatus] = useState<"idle" | "loading" | "ready" | "error">("idle");
  const [activeCheckError, setActiveCheckError] = useState("");

  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const snapshotReqSeqRef = useRef(0);
  const snapshotAbortRef = useRef<AbortController | null>(null);
  const activeReqSeqRef = useRef(0);
  const activeAbortRef = useRef<AbortController | null>(null);
  const selectedIdRef = useRef(selectedId);

  useEffect(() => {
    selectedIdRef.current = selectedId;
  }, [selectedId]);

  const deepLinkCard = useMemo(() => {
    const params = new URLSearchParams(location.search);
    return (params.get("card") || "").trim();
  }, [location.search]);

  useEffect(() => {
    if (!deepLinkCard) return;
    const matchIndex = contentCards.findIndex((card) => card.id === deepLinkCard);
    if (matchIndex >= 0) {
      setSafetyFilter("all");
      setCategoryFilter("");
      setGovernanceFilter("");
      setKeyword("");
      setSelectedId(contentCards[matchIndex].id);
      setPage(Math.floor(matchIndex / PAGE_SIZE) + 1);
    }
  }, [deepLinkCard]);

  const loadGovernanceSnapshot = useCallback(async () => {
    const reqSeq = ++snapshotReqSeqRef.current;
    snapshotAbortRef.current?.abort();
    const controller = new AbortController();
    snapshotAbortRef.current = controller;

    setSyncStatus("loading");
    setSyncError(null);
    try {
      const next = await cardWorkbenchApi.loadCardGovernanceSnapshot({
        signal: controller.signal,
      });
      if (reqSeq !== snapshotReqSeqRef.current) return;
      setSnapshot(next);
      setSyncStatus("ready");
      setSyncError(null);
    } catch (error) {
      if (error instanceof DomainApiError && error.code === "aborted") return;
      if (reqSeq !== snapshotReqSeqRef.current) return;
      setSnapshot(null);
      setSyncStatus("error");
      setSyncError(classifySyncError(error));
    }
  }, []);

  useEffect(() => {
    void loadGovernanceSnapshot();
    return () => {
      snapshotAbortRef.current?.abort();
    };
  }, [loadGovernanceSnapshot]);

  useEffect(() => {
    const onGlobalRefresh = () => {
      setToast(null);
      void loadGovernanceSnapshot();
    };
    window.addEventListener(ADMIN_REFRESH_EVENT, onGlobalRefresh);
    return () => window.removeEventListener(ADMIN_REFRESH_EVENT, onGlobalRefresh);
  }, [loadGovernanceSnapshot]);

  const categoryEntries = useMemo(() => {
    const counts = new Map<string, number>();
    for (const card of contentCards) {
      counts.set(card.type, (counts.get(card.type) || 0) + 1);
    }
    return Array.from(counts.entries()).sort(
      (a, b) => b[1] - a[1] || typeLabel(a[0]).localeCompare(typeLabel(b[0]), "zh-CN"),
    );
  }, []);

  const stats = useMemo(() => {
    const enabled = contentCards.filter(isCardEnabled).length;
    const disabled = contentCards.length - enabled;
    const standard = contentCards.filter((c) => (c.safety_level || "standard") === "standard").length;
    const controlled = contentCards.filter((c) => c.safety_level === "controlled").length;
    const approved = contentCards.filter((c) => c.review_status === "production_approved").length;
    const pendingClinical = contentCards.filter((c) => c.review_status === "pending_clinical_review").length;
    return { enabled, disabled, standard, controlled, approved, pendingClinical };
  }, []);

  const governanceMetrics = useMemo(() => {
    if (syncStatus !== "ready" || !snapshot) {
      return {
        activePublishedCount: 0,
        withDraftCount: 0,
        runtimeDiffCount: 0,
        registeredAnyCount: 0,
      };
    }
    let activePublishedCount = 0;
    let withDraftCount = 0;
    let runtimeDiffCount = 0;
    let registeredAnyCount = 0;
    for (const card of contentCards) {
      const rec = snapshot.byCardId[card.id];
      if (!rec) continue;
      if (rec.activePublishedVersion) activePublishedCount += 1;
      if (rec.latestDraftVersion) withDraftCount += 1;
      if (rec.differsFromDiskBaseline) runtimeDiffCount += 1;
      if (rec.latestVersion || rec.inventory?.governed_version) registeredAnyCount += 1;
    }
    return { activePublishedCount, withDraftCount, runtimeDiffCount, registeredAnyCount };
  }, [snapshot, syncStatus]);

  const filteredCards = useMemo(() => {
    const q = keyword.trim().toLowerCase();
    return contentCards.filter((card) => {
      if (safetyFilter !== "all" && (card.safety_level || "standard") !== safetyFilter) return false;
      if (categoryFilter && card.type !== categoryFilter) return false;
      const rec = snapshot?.byCardId[card.id];
      const hasGoverned = Boolean(rec?.latestVersion || rec?.inventory?.governed_version);
      if (governanceFilter === "production_approved" && card.review_status !== "production_approved") return false;
      if (governanceFilter === "pending_clinical_review" && card.review_status !== "pending_clinical_review") {
        return false;
      }
      if (governanceFilter === "published_active" && !rec?.activePublishedVersion) return false;
      if (governanceFilter === "with_draft" && !rec?.latestDraftVersion) return false;
      if (governanceFilter === "runtime_diff" && !rec?.differsFromDiskBaseline) return false;
      if (governanceFilter === "governed" && !hasGoverned) return false;
      if (governanceFilter === "ungoverned" && hasGoverned) return false;
      if (!q) return true;
      const hay = [
        card.id,
        card.title,
        typeLabel(card.type),
        card.type,
        card.purpose,
        card.suitable_scene || "",
        (card.suitable_for || []).join(" "),
        card.anchor_15s || "",
        card.hot_phrase || "",
        card.calm_phrase || "",
        card.plan_b || "",
      ]
        .join(" ")
        .toLowerCase();
      return hay.includes(q);
    });
  }, [safetyFilter, categoryFilter, governanceFilter, keyword, snapshot]);

  const totalPages = Math.max(1, Math.ceil(filteredCards.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);

  useEffect(() => {
    if (page !== safePage) setPage(safePage);
  }, [page, safePage]);

  const pagedCards = useMemo(() => {
    const start = (safePage - 1) * PAGE_SIZE;
    return filteredCards.slice(start, start + PAGE_SIZE);
  }, [filteredCards, safePage]);

  const selectedCard = useMemo(
    () =>
      pagedCards.find((card) => card.id === selectedId) ??
      filteredCards.find((card) => card.id === selectedId) ??
      pagedCards[0],
    [filteredCards, pagedCards, selectedId],
  );

  // Fetch live active descriptor (and published payload snapshot if overridden) for selected card
  useEffect(() => {
    const cardId = selectedCard?.id || "";
    const reqSeq = ++activeReqSeqRef.current;
    activeAbortRef.current?.abort();

    if (!cardId || syncStatus !== "ready") {
      setActiveDescriptor(null);
      setActiveVersionDetail(null);
      setActiveCheckStatus(syncStatus === "error" ? "error" : "idle");
      setActiveCheckError(syncStatus === "error" ? "服务端治理状态读取失败，无法核对当前生效运行版本。" : "");
      return;
    }

    const controller = new AbortController();
    activeAbortRef.current = controller;
    setActiveCheckStatus("loading");
    setActiveCheckError("");
    setActiveDescriptor(null);
    setActiveVersionDetail(null);

    void (async () => {
      try {
        const desc = await cardWorkbenchApi.getCardActiveDescriptor(cardId, {
          signal: controller.signal,
        });
        if (reqSeq !== activeReqSeqRef.current) return;
        setActiveDescriptor(desc);

        if (desc.version_id) {
          try {
            const verDetail = await cardWorkbenchApi.getCardVersionDetail(desc.version_id, {
              signal: controller.signal,
            });
            if (reqSeq !== activeReqSeqRef.current) return;
            setActiveVersionDetail(verDetail);
          } catch {
            // Optional enrichment only; active descriptor remains authoritative
          }
        }
        setActiveCheckStatus("ready");
      } catch (error) {
        if (error instanceof DomainApiError && error.code === "aborted") return;
        if (reqSeq !== activeReqSeqRef.current) return;
        setActiveCheckStatus("error");
        setActiveCheckError(
          error instanceof DomainApiError && error.message
            ? error.message
            : "当前生效运行基线核对失败，请刷新重试。",
        );
      }
    })();

    return () => {
      controller.abort();
    };
  }, [selectedCard?.id, syncStatus]);

  const handleStepRow = useCallback(
    (step: -1 | 1) => {
      if (!pagedCards.length) return;
      const idx = pagedCards.findIndex((item) => item.id === selectedIdRef.current);
      const nextIdx = idx < 0 ? 0 : Math.max(0, Math.min(pagedCards.length - 1, idx + step));
      const target = pagedCards[nextIdx];
      if (target) setSelectedId(target.id);
    },
    [pagedCards],
  );

  useWorkbenchShortcuts({
    enabled: true,
    onFocusSearch: () => searchInputRef.current?.focus(),
    onNext: () => handleStepRow(1),
    onPrev: () => handleStepRow(-1),
    onEscape: () => setToast(null),
  });

  const selectedGovRecord = selectedCard ? snapshot?.byCardId[selectedCard.id] : undefined;
  const selectedActiveMeta = describeActiveRuntime(
    activeCheckStatus === "error" ? "error" : syncStatus,
    selectedGovRecord,
    activeDescriptor,
  );
  const selectedDraftMeta = describeDraftStatus(syncStatus, selectedGovRecord);

  const livePayloadObj =
    activeVersionDetail &&
    activeVersionDetail.payload &&
    typeof activeVersionDetail.payload === "object"
      ? (activeVersionDetail.payload as Record<string, unknown>)
      : null;

  const liveEnabledValue =
    livePayloadObj && typeof livePayloadObj.enabled === "boolean"
      ? livePayloadObj.enabled
      : livePayloadObj && typeof livePayloadObj.enabled_for_user === "boolean"
        ? livePayloadObj.enabled_for_user
        : null;
  const liveReviewStatusValue =
    livePayloadObj && typeof livePayloadObj.review_status === "string"
      ? livePayloadObj.review_status
      : null;
  const liveSafetyLevelValue =
    livePayloadObj && typeof livePayloadObj.safety_level === "string"
      ? livePayloadObj.safety_level
      : null;

  const hasDistinctExample = useMemo(() => {
    if (!selectedCard?.example?.trim()) return false;
    const exampleNorm = selectedCard.example.trim();
    if (selectedCard.calm_phrase && exampleNorm === selectedCard.calm_phrase.trim()) return false;
    if (selectedCard.hot_phrase && exampleNorm === selectedCard.hot_phrase.trim()) return false;
    return true;
  }, [selectedCard]);

  const safetyTabOptions = useMemo<ReadonlyArray<WbSegmentedOption<SafetyFilter>>>(
    () => [
      { value: "all", label: "全部安全级", count: contentCards.length },
      { value: "standard", label: "常规安全", count: stats.standard, tone: "ok" },
      { value: "controlled", label: "受控分级", count: stats.controlled, tone: "warn" },
    ],
    [stats.controlled, stats.standard],
  );

  const detailTabOptions = useMemo<ReadonlyArray<WbSegmentedOption<CardDetailTab>>>(
    () => [
      { value: "clinical", label: "临床话术与步骤" },
      { value: "safety", label: "安全与停止规则" },
      { value: "governance", label: "剂量、理论与受控版本" },
    ],
    [],
  );

  async function copyCardSummary(card: ExtendedTrainingCard) {
    const rec = snapshot?.byCardId[card.id];
    const activeInfo = describeActiveRuntime(
      syncStatus,
      rec,
      card.id === selectedCard?.id ? activeDescriptor : null,
    );
    const draftInfo = describeDraftStatus(syncStatus, rec);
    const diffText =
      syncStatus === "error"
        ? "状态读取失败"
        : syncStatus === "loading"
          ? "同步中"
          : rec?.differsFromDiskBaseline
            ? "受控运行已覆盖静态目录"
            : rec?.inventory
              ? "与静态目录基线一致"
              : "服务端运行清单未收录";
    const lines = [
      `训练卡名称：${card.title}`,
      `卡片编码：${card.id}`,
      `练习类别：${typeLabel(card.type)}`,
      `启用状态：${isCardEnabled(card) ? "已启用" : "已停用"}`,
      `安全级别：${safetyMeta(card.safety_level).label}`,
      `静态目录审核状态：${displayStatus(card.review_status)}`,
      `实际生效运行版本：${activeInfo.label}`,
      `最新草稿或待审版本：${draftInfo.label}`,
      `与静态基线差异：${diffText}`,
      `练习目的：${card.purpose}`,
      card.anchor_15s ? `15 秒即时锚点：${card.anchor_15s}` : "",
      card.hot_phrase ? `高热止损句：${card.hot_phrase}` : "",
      card.calm_phrase ? `降温后温和句：${card.calm_phrase}` : "",
      card.plan_b ? `现实退路：${card.plan_b}` : "",
      card.stop_rules?.length ? `停止规则：${card.stop_rules.join("；")}` : "",
      card.theory_source ? `理论依据：${card.theory_source}` : "",
    ].filter(Boolean);
    const ok = await copyText(lines.join("\n"));
    setToast(
      ok
        ? { tone: "success", text: `已复制「${card.title}」临床摘要到剪贴板。` }
        : { tone: "error", text: "复制失败，请手动选中文本复制。" },
    );
  }

  function exportAllCardsCsv() {
    if (syncStatus !== "ready" || !snapshot) {
      setToast({
        tone: "error",
        text: "服务端受控治理状态尚未同步成功，已禁止导出 CSV 以防生成失真的「未登记」台账，请先重新同步。",
      });
      return;
    }
    const headers = [
      "卡片编码",
      "卡片标题",
      "练习类别",
      "静态启用状态",
      "安全级别",
      "静态审核状态",
      "实际生效运行版本",
      "最新草稿或待审版本",
      "静态与运行哈希一致性",
      "预计时长（分钟）",
      "适用学段",
      "练习目的",
      "高热止损句",
      "降温后温和句",
      "停止规则",
      "投放策略",
      "理论依据",
    ];
    const rows = contentCards.map((card) => {
      const rec = snapshot.byCardId[card.id];
      const activeInfo = describeActiveRuntime("ready", rec);
      const draftInfo = describeDraftStatus("ready", rec);
      const diffText = rec?.differsFromDiskBaseline
        ? "受控运行已覆盖静态目录"
        : rec?.inventory
          ? "与静态目录基线一致"
          : "服务端运行清单未收录";
      return [
        card.id,
        card.title,
        typeLabel(card.type),
        isCardEnabled(card) ? "已启用" : "已停用",
        safetyMeta(card.safety_level).label,
        displayStatus(card.review_status),
        activeInfo.label,
        draftInfo.label,
        diffText,
        card.duration_minutes,
        (card.age_bands || []).join(" / "),
        card.purpose,
        card.hot_phrase || "",
        card.calm_phrase || "",
        (card.stop_rules || []).join("；"),
        displayReleasePolicy(card.release_policy),
        card.theory_source || "",
      ];
    });
    downloadCsv(`训练卡完整清单-${contentCards.length}张.csv`, headers, rows);
    setToast({
      tone: "success",
      text: `已导出全部 ${contentCards.length} 张含真实受控运行状态的训练卡清单 CSV。`,
    });
  }

  function toggleGovernanceKpi(target: GovernanceFilter) {
    setGovernanceFilter((current) => (current === target ? "" : target));
    setPage(1);
  }

  return (
    <section className="dashboardShell recordWorkspacePage" aria-label="训练卡管理">
      <PageHeader className="dashboardHeader">
        <div>
          <h1>训练卡管理</h1>
          <p className="summary">
            对照构建时静态卡片目录（共 {contentCards.length} 张）与服务端实时受控治理状态，检视 15 秒即时锚点、温度分流话术、停止规则与运行基线一致性。
          </p>
        </div>
        <div className="dashboardActions">
          <AppLink className="secondaryButton" to="/content/review?type=training_card">
            内容审核总览
          </AppLink>
          <AppLink className="secondaryButton" to="/content/rules">
            查看匹配规则
          </AppLink>
          <button
            className="secondaryButton"
            type="button"
            disabled={syncStatus !== "ready"}
            title={
              syncStatus !== "ready"
                ? "服务端治理状态同步成功后方可导出，避免生成失真的未登记清单"
                : `导出全部 ${contentCards.length} 张训练卡清单 CSV`
            }
            onClick={exportAllCardsCsv}
          >
            导出 {contentCards.length} 卡清单 CSV
          </button>
          <button
            className="primaryButton"
            type="button"
            disabled={syncStatus === "loading"}
            onClick={() => {
              setToast(null);
              void loadGovernanceSnapshot();
            }}
          >
            {syncStatus === "loading" ? "同步治理中..." : "刷新治理状态"}
          </button>
        </div>
      </PageHeader>

      {syncStatus === "error" && syncError ? (
        <div className="wbToast wbToast--error" role="alert">
          <div className="wbDetailBlock">
            <strong>
              {syncError.status === 401
                ? "登录状态已失效，服务端训练卡治理状态读取失败"
                : syncError.status === 403
                  ? "权限不足，服务端训练卡治理状态读取失败"
                  : "服务端训练卡治理状态读取失败"}
            </strong>
            <p className="wbMutedNote">
              {syncError.message} 为避免将读取失败误判为「未登记受控版本」，所有卡片的治理状态列已统一标为「状态读取失败」，且已禁用 CSV 导出。
            </p>
            <div className="wbPillGroup">
              {syncError.status === 401 ? (
                <AppLink className="primaryButton" to="/login">
                  前往重新登录
                </AppLink>
              ) : (
                <button
                  type="button"
                  className="secondaryButton"
                  onClick={() => void loadGovernanceSnapshot()}
                >
                  重新同步治理状态
                </button>
              )}
            </div>
          </div>
        </div>
      ) : null}

      {snapshot?.truncated ? (
        <div className="wbReadonlyNotice" role="status">
          服务端训练卡治理版本记录超过单次拉取上限，部分历史版本摘要可能已截断，完整历史请前往「内容审核总览」分页核查。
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

      <div className="wbKpiStrip wbKpiStrip--4" role="region" aria-label="训练卡概况">
        <WbKpiCard
          label="训练卡总数"
          value={contentCards.length}
          meta={`覆盖 ${categoryEntries.length} 类练习，实际启用 ${stats.enabled} 张，已停用 ${stats.disabled} 张`}
          badge="静态目录基线"
          tone="default"
          active={safetyFilter === "all" && !governanceFilter && !categoryFilter}
          onClick={() => {
            setSafetyFilter("all");
            setGovernanceFilter("");
            setCategoryFilter("");
            setPage(1);
          }}
        />

        <WbKpiCard
          label="生产已批准（静态）"
          value={stats.approved}
          meta={`待临床复核 ${stats.pendingClinical} 张，受控分级 ${stats.controlled} 张`}
          badge="临床审核口径"
          tone="teal"
          active={governanceFilter === "production_approved"}
          onClick={() => toggleGovernanceKpi("production_approved")}
        />

        <WbKpiCard
          label="服务端受控已发布"
          value={
            syncStatus === "error"
              ? "读取失败"
              : syncStatus === "loading"
                ? "同步中"
                : governanceMetrics.activePublishedCount
          }
          meta={
            syncStatus === "error"
              ? "治理接口不可用，禁止误判为未登记"
              : `与静态基线存在哈希差异 ${governanceMetrics.runtimeDiffCount} 张`
          }
          badge={
            syncStatus === "error"
              ? "状态异常"
              : governanceMetrics.runtimeDiffCount > 0
                ? "存在受控覆盖"
                : "运行基线"
          }
          tone={
            syncStatus === "error"
              ? "danger"
              : governanceMetrics.runtimeDiffCount > 0
                ? "warn"
                : "teal"
          }
          active={governanceFilter === "runtime_diff"}
          onClick={syncStatus === "ready" ? () => toggleGovernanceKpi("runtime_diff") : undefined}
        />

        <WbKpiCard
          label="存在待审或草稿版本"
          value={
            syncStatus === "error"
              ? "读取失败"
              : syncStatus === "loading"
                ? "同步中"
                : governanceMetrics.withDraftCount
          }
          meta={
            syncStatus === "error"
              ? "请重新同步受控治理状态"
              : `已登记受控记录 ${governanceMetrics.registeredAnyCount} 张`
          }
          badge={syncStatus === "error" ? "状态异常" : "草稿与会审"}
          tone={
            syncStatus === "error"
              ? "danger"
              : governanceMetrics.withDraftCount > 0
                ? "warn"
                : "muted"
          }
          active={governanceFilter === "with_draft"}
          onClick={syncStatus === "ready" ? () => toggleGovernanceKpi("with_draft") : undefined}
        />
      </div>

      <div className="wbToolbar" role="region" aria-label="筛选训练卡">
        <WbSegmentedTabs
          ariaLabel="按安全级别筛选"
          layoutId="cards-safety-tabs"
          compact
          options={safetyTabOptions}
          value={safetyFilter}
          onChange={(next) => {
            setSafetyFilter(next);
            setPage(1);
          }}
        />

        <select
          className="wbSelect"
          aria-label="按练习类别筛选"
          value={categoryFilter}
          onChange={(event) => {
            setCategoryFilter(event.target.value);
            setPage(1);
          }}
        >
          <option value="">全部 {categoryEntries.length} 类练习</option>
          {categoryEntries.map(([typeKey, count]) => (
            <option key={typeKey} value={typeKey}>
              {typeLabel(typeKey)}（{count}）
            </option>
          ))}
        </select>

        <select
          className="wbSelect"
          aria-label="按审核与治理状态筛选"
          value={governanceFilter}
          onChange={(event) => {
            setGovernanceFilter(event.target.value as GovernanceFilter);
            setPage(1);
          }}
        >
          <option value="">全部审核与治理状态</option>
          <option value="production_approved">静态：生产已批准</option>
          <option value="pending_clinical_review">静态：待临床复核</option>
          <option value="published_active" disabled={syncStatus !== "ready"}>
            运行：受控已发布生效
          </option>
          <option value="with_draft" disabled={syncStatus !== "ready"}>
            运行：存在待审或草稿
          </option>
          <option value="runtime_diff" disabled={syncStatus !== "ready"}>
            运行：与静态目录哈希不一致
          </option>
          <option value="governed" disabled={syncStatus !== "ready"}>
            运行：已登记受控记录
          </option>
          <option value="ungoverned" disabled={syncStatus !== "ready"}>
            运行：未登记受控记录
          </option>
        </select>

        <div className="wbSearchBox wbRecordSearch">
          <input
            ref={searchInputRef}
            value={keyword}
            onChange={(event) => {
              setKeyword(event.target.value);
              setPage(1);
            }}
            placeholder="搜索卡片编码、标题、场景或话术（快捷键 /）"
            aria-label="检索训练卡"
          />
          {keyword ? (
            <button
              type="button"
              className="wbSearchClear"
              aria-label="清空检索词"
              onClick={() => {
                setKeyword("");
                setPage(1);
              }}
            >
              ×
            </button>
          ) : null}
        </div>
      </div>

      <div className="wbSplitLayout">
        <section className="wbPane wbPaneStickyTop80" aria-label="训练卡列表">
          <div className="wbPaneHeader">
            <h2>训练卡目录</h2>
            <span className="countBadge wbTabular">
              本页 {pagedCards.length} / 命中 {filteredCards.length} 张
            </span>
          </div>

          {pagedCards.length === 0 ? (
            <div className="wbEmptyPane">
              <p>当前筛选条件下没有匹配的训练卡。</p>
              <button
                type="button"
                className="wbTonalBtn"
                onClick={() => {
                  setSafetyFilter("all");
                  setCategoryFilter("");
                  setGovernanceFilter("");
                  setKeyword("");
                  setPage(1);
                }}
              >
                重置全部筛选
              </button>
            </div>
          ) : (
            <>
              <div className="wbListScroll" role="list" aria-label="训练卡目录列表">
                {pagedCards.map((card) => {
                  const safety = safetyMeta(card.safety_level);
                  const rec = snapshot?.byCardId[card.id];
                  const activeMeta = describeActiveRuntime(syncStatus, rec);
                  const draftMeta = describeDraftStatus(syncStatus, rec);
                  const isActiveRow = selectedCard?.id === card.id;
                  const cardActive = isCardEnabled(card);
                  return (
                    <button
                      className={`wbListRow ${isActiveRow ? "isActive" : ""}`}
                      key={card.id}
                      type="button"
                      role="listitem"
                      aria-pressed={isActiveRow}
                      onClick={() => setSelectedId(card.id)}
                    >
                      <div className="wbListRowTop">
                        <span className="wbListRowTitle">{card.title}</span>
                        <div className="wbPillGroup">
                          {!cardActive ? <span className="wbPill wbPill--danger">已停用</span> : null}
                          <span className={reviewPillClass(card.review_status)}>
                            {displayStatus(card.review_status)}
                          </span>
                        </div>
                      </div>
                      <p className="wbListRowExcerpt">{card.purpose}</p>
                      <div className="wbListRowMeta">
                        <span className="wbMono">{card.id}</span>
                        <div className="wbPillGroup">
                          <span className="wbPill wbPill--neutral">{typeLabel(card.type)}</span>
                          <span className="wbPill wbPill--neutral wbTabular">{card.duration_minutes} 分钟</span>
                          {card.safety_level === "controlled" ? (
                            <span className="wbPill wbPill--warn">{safety.label}</span>
                          ) : null}
                          {syncStatus === "error" ? (
                            <span className="wbPill wbPill--danger">状态读取失败</span>
                          ) : syncStatus === "loading" ? (
                            <span className="wbPill wbPill--neutral">同步治理中</span>
                          ) : (
                            <>
                              <span className={pillClass(activeMeta.tone)}>
                                {activeMeta.isPublished
                                  ? `生效 ${rec?.activePublishedVersion?.version || "已发布"}`
                                  : rec?.differsFromDiskBaseline
                                    ? "运行覆盖静态"
                                    : "沿用静态基线"}
                              </span>
                              {rec?.latestDraftVersion ? (
                                <span className={pillClass(draftMeta.tone)}>
                                  草稿 {displayStatus(rec.latestDraftVersion.status)}
                                </span>
                              ) : null}
                            </>
                          )}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>

              <WbPaginationBar
                page={safePage}
                pageSize={PAGE_SIZE}
                total={filteredCards.length}
                summaryLabel="卡片分页"
                onPageChange={(nextPage) => setPage(nextPage)}
              />
            </>
          )}
        </section>

        <section className="wbPane" aria-label="训练卡详情">
          <div className="wbPaneHeader">
            <div>
              <h2>{selectedCard ? selectedCard.title : "训练卡详情"}</h2>
              {selectedCard ? (
                <div className="wbSubheaderMeta">
                  <span className="wbMono">{selectedCard.id}</span>
                  <span className="wbPill wbPill--neutral">{typeLabel(selectedCard.type)}</span>
                  <span className={`wbPill wbPill--${safetyMeta(selectedCard.safety_level).tone}`}>
                    {safetyMeta(selectedCard.safety_level).label}
                  </span>
                  <span className={pillClass(selectedActiveMeta.tone)}>
                    生效状态：{selectedActiveMeta.label}
                  </span>
                  {selectedGovRecord?.latestDraftVersion && syncStatus === "ready" ? (
                    <span className={pillClass(selectedDraftMeta.tone)}>
                      最新草稿：{selectedDraftMeta.label}
                    </span>
                  ) : null}
                </div>
              ) : null}
            </div>
            {selectedCard ? (
              <span className={reviewPillClass(selectedCard.review_status)}>
                {displayStatus(selectedCard.review_status)}
              </span>
            ) : null}
          </div>

          {selectedCard ? (
            <div className="detailContent">
              <div className="wbLinkActionRow">
                <AppLink
                  className="wbTonalBtn"
                  to={`/content/review?item=${encodeURIComponent(selectedCard.id)}&type=training_card`}
                >
                  在内容审核查看/建草稿
                </AppLink>
                <AppLink
                  className="wbTonalBtn"
                  to={`/content/rules?card=${encodeURIComponent(selectedCard.id)}`}
                >
                  查看关联匹配规则
                </AppLink>
                <button
                  type="button"
                  className="secondaryButton"
                  onClick={() => void copyCardSummary(selectedCard)}
                >
                  复制本卡临床摘要
                </button>
              </div>

              {syncStatus === "error" || activeCheckStatus === "error" ? (
                <div className="wbSafetySurface" role="alert">
                  <h4>服务端受控治理状态读取失败</h4>
                  <p className="wbDossierBodyText">
                    {syncError?.message || activeCheckError || "未能核对服务端当前生效版本，以下静态卡片内容不代表线上受控版本状态。"}
                  </p>
                </div>
              ) : selectedGovRecord?.differsFromDiskBaseline ? (
                <div className="wbInlineConfirm" role="status">
                  <span>
                    当前服务端运行态哈希（active_hash）与构建时静态卡片目录（disk_hash）存在差异，说明线上已通过受控发布覆盖静态内容，请以「剂量、理论与受控版本」中的运行态快照为准。
                  </span>
                </div>
              ) : null}

              <WbSegmentedTabs
                ariaLabel="训练卡详情分区"
                layoutId="cards-detail-tabs"
                compact
                options={detailTabOptions}
                value={detailTab}
                onChange={setDetailTab}
              />

              {detailTab === "clinical" ? (
                <>
                  {selectedCard.hot_phrase || selectedCard.calm_phrase ? (
                    <div className="wbPhraseCompare" aria-label="温度分流临床话术对比">
                      <article className="wbPhraseCard wbPhraseCard--hot">
                        <div className="wbPhraseCardHeader">
                          <span>高热止损句</span>
                          <span className="wbPill wbPill--warn">情绪升温先止损</span>
                        </div>
                        <p className="wbPhraseCardBody">{selectedCard.hot_phrase || "暂无高热止损句"}</p>
                      </article>
                      <article className="wbPhraseCard wbPhraseCard--calm">
                        <div className="wbPhraseCardHeader">
                          <span>降温后温和句</span>
                          <span className="wbPill wbPill--teal">平稳后再对话</span>
                        </div>
                        <p className="wbPhraseCardBody">{selectedCard.calm_phrase || "暂无降温温和句"}</p>
                      </article>
                    </div>
                  ) : null}

                  <div className="wbDetailBlock">
                    <h3 className="wbDetailBlockTitle">临床核心锚点与适用范围</h3>
                    <div className="wbDetailKvList">
                      {selectedCard.anchor_15s ? (
                        <DetailKv label="15 秒即时锚点" value={selectedCard.anchor_15s} />
                      ) : null}
                      {selectedCard.if_then ? <DetailKv label="执行意图" value={selectedCard.if_then} /> : null}
                      {selectedCard.plan_b ? <DetailKv label="现实退路" value={selectedCard.plan_b} /> : null}
                      <DetailKv label="练习目的" value={selectedCard.purpose} />
                      <DetailKv label="预计时长" value={`${selectedCard.duration_minutes} 分钟`} />
                      <div className="wbDetailKvRow">
                        <span className="wbDetailKvLabel">适用学段</span>
                        <div className="wbDetailKvValue">
                          {selectedCard.age_bands && selectedCard.age_bands.length > 0 ? (
                            <div className="wbPillGroup">
                              {selectedCard.age_bands.map((band) => (
                                <span key={band} className="wbPill wbPill--teal">
                                  {band}
                                </span>
                              ))}
                            </div>
                          ) : (
                            "全学段参考"
                          )}
                        </div>
                      </div>
                      <div className="wbDetailKvRow">
                        <span className="wbDetailKvLabel">适合场景</span>
                        <div className="wbDetailKvValue">
                          {selectedCard.suitable_for && selectedCard.suitable_for.length > 0 ? (
                            <div className="wbPillGroup">
                              {selectedCard.suitable_for.map((scene) => (
                                <span key={scene} className="wbPill wbPill--neutral">
                                  {scene}
                                </span>
                              ))}
                            </div>
                          ) : (
                            "常规日常沟通情境"
                          )}
                        </div>
                      </div>
                    </div>
                  </div>

                  <div className="wbDetailBlock">
                    <h3 className="wbDetailBlockTitle">练习步骤</h3>
                    <ol className="wbStepList">
                      {(selectedCard.steps || []).map((step, idx) => (
                        <li key={idx}>{step}</li>
                      ))}
                    </ol>
                  </div>

                  {selectedCard.reflection_questions && selectedCard.reflection_questions.length > 0 ? (
                    <div className="wbDetailBlock">
                      <h3 className="wbDetailBlockTitle">练后复盘提问</h3>
                      <ol className="wbStepList">
                        {selectedCard.reflection_questions.map((question, idx) => (
                          <li key={idx}>{question}</li>
                        ))}
                      </ol>
                    </div>
                  ) : null}

                  {hasDistinctExample ? (
                    <div className="wbDetailBlock">
                      <h3 className="wbDetailBlockTitle">补充示例话术</h3>
                      <div className="wbSoftBand">
                        <p style={{ margin: 0, fontSize: "14px", lineHeight: 1.65 }}>{selectedCard.example}</p>
                      </div>
                    </div>
                  ) : null}
                </>
              ) : null}

              {detailTab === "safety" ? (
                <>
                  <div className="wbDetailBlock">
                    <h3 className="wbDetailBlockTitle">安全级别与不适用边界</h3>
                    <div className="wbDetailKvList">
                      <div className="wbDetailKvRow">
                        <span className="wbDetailKvLabel">安全级别</span>
                        <span className="wbDetailKvValue">
                          <span className={`wbPill wbPill--${safetyMeta(selectedCard.safety_level).tone}`}>
                            {safetyMeta(selectedCard.safety_level).label}
                          </span>
                        </span>
                      </div>
                      <div className="wbDetailKvRow">
                        <span className="wbDetailKvLabel">不适用场景</span>
                        <div className="wbDetailKvValue">
                          {selectedCard.not_suitable_for && selectedCard.not_suitable_for.length > 0 ? (
                            <div className="wbPillGroup">
                              {selectedCard.not_suitable_for.map((item) => (
                                <span key={item} className="wbPill wbPill--danger">
                                  {item}
                                </span>
                              ))}
                            </div>
                          ) : (
                            "无额外限制"
                          )}
                        </div>
                      </div>
                    </div>
                  </div>

                  <section className="wbSafetySurface" aria-label="停止规则与安全红线">
                    <h4>停止规则（触及以下情形请立即停止练习并优先确保安全）</h4>
                    {selectedCard.stop_rules && selectedCard.stop_rules.length > 0 ? (
                      <ul>
                        {selectedCard.stop_rules.map((rule, idx) => (
                          <li key={idx}>{rule}</li>
                        ))}
                      </ul>
                    ) : (
                      <p style={{ margin: 0, fontSize: "13.5px" }}>
                        如出现自伤、伤人、家暴或现实安全风险，请立即停止练习并拨打 12356 / 120 / 110 / 12338。
                      </p>
                    )}
                  </section>
                </>
              ) : null}

              {detailTab === "governance" ? (
                <>
                  <DetailSection title="服务端受控运行与静态目录对照">
                    <div className="wbDetailKvList">
                      <div className="wbDetailKvRow">
                        <span className="wbDetailKvLabel">实际生效运行版本</span>
                        <span className="wbDetailKvValue">
                          <span className={pillClass(selectedActiveMeta.tone)}>{selectedActiveMeta.label}</span>
                          {activeDescriptor?.release_id ? (
                            <span className="wbMutedInline wbMono"> 发布编号 {activeDescriptor.release_id}</span>
                          ) : null}
                        </span>
                      </div>

                      <div className="wbDetailKvRow">
                        <span className="wbDetailKvLabel">最新草稿 / 待审版本</span>
                        <span className="wbDetailKvValue">
                          <span className={pillClass(selectedDraftMeta.tone)}>{selectedDraftMeta.label}</span>
                        </span>
                      </div>

                      <div className="wbDetailKvRow">
                        <span className="wbDetailKvLabel">静态与运行哈希一致性</span>
                        <span className="wbDetailKvValue">
                          {syncStatus === "error" ? (
                            <span className="wbPill wbPill--danger">状态读取失败</span>
                          ) : syncStatus === "loading" ? (
                            <span className="wbPill wbPill--neutral">同步中</span>
                          ) : selectedGovRecord?.differsFromDiskBaseline ? (
                            <span className="wbPill wbPill--warn">受控运行已覆盖静态目录</span>
                          ) : selectedGovRecord?.inventory ? (
                            <span className="wbPill wbPill--teal">与静态目录基线一致</span>
                          ) : (
                            <span className="wbPill wbPill--warn">服务端运行清单未收录</span>
                          )}
                        </span>
                      </div>

                      {liveEnabledValue !== null || liveReviewStatusValue !== null || liveSafetyLevelValue !== null ? (
                        <div className="wbDetailKvRow">
                          <span className="wbDetailKvLabel">受控生效载荷快照</span>
                          <div className="wbDetailKvValue">
                            <div className="wbPillGroup">
                              {liveEnabledValue !== null ? (
                                <span className={liveEnabledValue ? "wbPill wbPill--teal" : "wbPill wbPill--danger"}>
                                  线上启用：{liveEnabledValue ? "已启用" : "已停用"}
                                </span>
                              ) : null}
                              {liveReviewStatusValue ? (
                                <span className={reviewPillClass(liveReviewStatusValue)}>
                                  线上审核：{displayStatus(liveReviewStatusValue)}
                                </span>
                              ) : null}
                              {liveSafetyLevelValue ? (
                                <span className={`wbPill wbPill--${safetyMeta(liveSafetyLevelValue).tone}`}>
                                  线上安全级：{safetyMeta(liveSafetyLevelValue).label}
                                </span>
                              ) : null}
                            </div>
                          </div>
                        </div>
                      ) : null}

                      {selectedGovRecord?.inventory ? (
                        <>
                          <DetailKv
                            label="当前运行哈希（active_hash）"
                            value={activeDescriptor?.payload_hash || selectedGovRecord.inventory.active_hash}
                            mono
                          />
                          <DetailKv
                            label="静态基线哈希（disk_hash）"
                            value={
                              selectedGovRecord.inventory.disk_hash ||
                              "磁盘静态目录中无对应条目（仅存在运行制品）"
                            }
                            mono
                          />
                        </>
                      ) : null}
                    </div>
                  </DetailSection>

                  <DetailSection title="剂量、理论与静态目录审核">
                    <div className="wbDetailKvList">
                      <DetailKv label="卡片编码" value={selectedCard.id} mono />
                      <DetailKv label="练习类别" value={typeLabel(selectedCard.type)} />
                      <DetailKv label="静态启用状态" value={isCardEnabled(selectedCard) ? "已启用" : "已停用"} />
                      <DetailKv label="投放策略" value={displayReleasePolicy(selectedCard.release_policy)} />
                      <DetailKv label="建议频率" value={selectedCard.minimum_dose?.suggested_frequency || "未填写"} />
                      <DetailKv
                        label="初始周期"
                        value={
                          selectedCard.minimum_dose ? `${selectedCard.minimum_dose.initial_cycle_days} 天` : "未填写"
                        }
                      />
                      <DetailKv label="完成标准" value={selectedCard.completion_criteria || "未填写"} />
                      <DetailKv label="理论依据" value={selectedCard.theory_source || "未填写"} />
                      <div className="wbDetailKvRow">
                        <span className="wbDetailKvLabel">静态临床审核</span>
                        <span className="wbDetailKvValue">
                          <span className={reviewPillClass(selectedCard.review_status)}>
                            {displayStatus(selectedCard.review_status)}
                          </span>
                        </span>
                      </div>
                      <DetailKv label="治理复核状态" value={displayGovernance(selectedCard.governance_review_status)} />
                      <DetailKv label="审核记录" value={selectedCard.reviewer_note || "未填写"} />
                    </div>
                  </DetailSection>
                </>
              ) : null}
            </div>
          ) : (
            <div className="wbEmptyPane">
              <p>从左侧选择一张训练卡查看完整临床话术、停止规则与服务端受控运行状态。</p>
            </div>
          )}
        </section>
      </div>
    </section>
  );
}

function DetailKv({ label, value, mono = false }: { label: string; value?: string; mono?: boolean }) {
  return (
    <div className="wbDetailKvRow">
      <span className="wbDetailKvLabel">{label}</span>
      <span className={`wbDetailKvValue ${mono ? "wbMono" : ""}`}>{value || "未填写"}</span>
    </div>
  );
}
