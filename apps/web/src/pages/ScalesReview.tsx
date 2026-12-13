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
import scalesCatalog from "../../../../content/scales_catalog.json";
import trainingCardsContent from "../../../../content/training_cards.json";
import { AppLink } from "../router";
import { getStoredAuthUser } from "../services/authState";
import type {
  ContentGovernanceActiveDescriptor,
  ContentGovernanceVersionDetail,
} from "../services/domains/contentReviewWorkbenchApi";
import { DomainApiError } from "../services/domains/httpClient";
import {
  scaleWorkbenchApi,
  type ScaleGovernanceSnapshot,
  type ScaleGovernanceStatusRecord,
} from "../services/domains/scaleWorkbenchApi";
import { displayStatus } from "../utils/displayLabels";

interface ScaleCatalogItem {
  id: string;
  display_name: string;
  audience: string;
  theme: string;
  source_folder: string;
  source_files: string[];
  source_type: string;
  review_status: string;
  enabled: boolean;
  first_batch_candidate?: boolean;
  excluded_from_user_flow?: boolean;
  item_status?: string;
  scoring_status?: string;
  not_open_reason?: string;
  exclusion_reason?: string;
  recommended_card_ids?: string[];
  notes?: string;
}

type StatusFilter = "all" | "enabled" | "first_batch" | "excluded" | "with_draft" | "runtime_diff";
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

const scales = scalesCatalog.scales as ScaleCatalogItem[];
const cardTitleById = new Map(trainingCardsContent.cards.map((card) => [card.id, card.title]));

// Preserved international academic scale abbreviations for search and metadata display
const SCALE_ABBREVIATIONS: Record<string, string> = {
  parental_burnout_pba: "PBA",
  parental_autonomy_support: "PASS",
  parent_reflective_functioning_prfq: "PRFQ",
  family_cohesion_adaptability: "FACES",
  emotion_regulation_erq_gross: "ERQ",
  self_compassion_scs_cn: "SCS-26",
  perceived_social_support_psss: "PSSS",
  acceptance_action_aaq2: "AAQ-II",
  mindful_attention_awareness_maas: "MAAS",
  sleep_isi_psqi: "ISI / PSQI",
  gad7_anxiety: "GAD-7",
  phq9_cesd10_depression: "PHQ-9",
  rsca_adolescent_resilience: "RSCA",
  academic_buoyancy_4: "ABS-4",
  afq_y8_avoidance_fusion: "AFQ-Y8",
  cfi2_cognitive_flexibility: "CFS",
  emotional_resilience_11: "ERES-11",
  study_engagement_uwes_s_17: "UWES-S",
  cd_risc10_brief_resilience: "CD-RISC-10",
  regulatory_focus_general_18: "GRFQ-18",
  fmi_12_mindfulness: "FMI-12",
  hplp_c_health_promoting_lifestyle: "HPLP-II",
  swls_life_satisfaction: "SWLS",
  big_five_bfi_60: "BFI-2",
  attribution_style_student_36: "ASQ",
  ghq12_general_health: "GHQ-12",
  epq_emotional_stability_24: "EPQ-N",
  emotional_intelligence_eis_33: "EIS-33",
  cognitive_curiosity_student: "ECS-C",
  regulatory_focus_relationship_18: "RRF-18",
  micro_ysq_relationship_18: "YSQ-18",
  relationship_initiation_intention_action: "RIIA",
  rfq8_reflective_functioning: "RFQ-8",
  who5_wellbeing: "WHO-5",
  big_five_tipi_10: "TIPI-10",
};

const WORKSHEET_ID_ALIAS: Record<string, string> = {
  emotion_regulation_erq_gross: "emotion_regulation_erq",
};

const THEME_LABELS: Record<string, string> = {
  academic_resilience: "学业复原力",
  anxiety_observation: "焦虑情绪观察",
  attribution_style: "归因方式",
  cognitive_curiosity: "认知好奇心",
  cognitive_flexibility: "认知灵活性",
  depression_observation: "抑郁情绪观察",
  emotion_regulation: "情绪调节",
  emotion_resilience: "情绪弹性",
  emotion_stability: "情绪稳定性",
  emotional_intelligence: "情绪智力与体验",
  family_functioning: "家庭功能与亲密度",
  health_lifestyle: "健康生活方式",
  mental_health_observation: "一般心理健康观察",
  mindfulness: "正念觉知",
  parent_child_communication: "亲子沟通",
  parental_autonomy_support: "父母自主支持",
  parenting_stress: "养育压力与倦怠",
  personality: "人格特质",
  personality_observation: "人格特征自我观察",
  psychological_flexibility: "心理灵活性",
  reflective_functioning: "反思功能",
  regulatory_focus: "调节聚焦",
  relationship_exploration: "关系探索与期待",
  resilience: "心理韧性",
  self_compassion: "自我关怀",
  sleep_health: "睡眠健康",
  social_support: "领悟社会支持",
  study_engagement: "学习投入",
  wellbeing: "主观幸福感",
};

const ITEM_STATUS_LABELS: Record<string, { label: string; tone: "teal" | "warn" | "danger" | "neutral" }> = {
  audited_local_source: { label: "本地来源已核验", tone: "teal" },
  audited_public_source: { label: "公开来源已核验", tone: "teal" },
  audited_source: { label: "题项来源已核验", tone: "teal" },
  draft_extracted: { label: "题项已抽取待复核", tone: "warn" },
  missing_item_text: { label: "缺失题项原文", tone: "danger" },
  verified_40_items: { label: "40 题原文已核验", tone: "teal" },
  verified_against_local_doc: { label: "已对照本地文档核验", tone: "teal" },
  verified_against_local_doc_with_open_reason: { label: "已对照本地文档核验（含开放题）", tone: "teal" },
  verified_against_local_docx: { label: "已对照本地 Word 原稿核验", tone: "teal" },
  verified_against_local_pdf: { label: "已对照本地 PDF 原稿核验", tone: "teal" },
  verified_item_level_dimensions: { label: "逐题维度归属已核验", tone: "teal" },
  pending_extraction: { label: "待抽取题项", tone: "warn" },
  source_insufficient: { label: "来源待补齐", tone: "danger" },
  missing_items: { label: "缺少题项", tone: "danger" },
};

const SCORING_STATUS_LABELS: Record<string, { label: string; tone: "teal" | "warn" | "danger" | "neutral" }> = {
  classification_script_without_items: { label: "仅有分类脚本，缺题项原文", tone: "danger" },
  draft_from_pdf_and_sps_pending_review: { label: "已从 PDF 与 SPSS 整理草稿，待核对", tone: "warn" },
  draft_from_syntax_pending_review: { label: "已从计分语法整理草稿，待核对", tone: "warn" },
  frozen_task12_formula: { label: "关系专题计分公式已冻结", tone: "teal" },
  missing_item_text: { label: "缺失题项，暂无法计分", tone: "danger" },
  partial_rule_pending_composite_review: { label: "部分规则就绪，合成分待复核", tone: "warn" },
  partial_rule_pending_dimension_review: { label: "部分规则就绪，维度计分待复核", tone: "warn" },
  partial_rule_without_item_text: { label: "仅有部分计分线索，缺题项原文", tone: "danger" },
  pending_sensitive_review: { label: "待敏感评估专项复核", tone: "warn" },
  rule_available_pending_review: { label: "计分规则已备，待复核", tone: "warn" },
  rule_available_pending_sensitive_review: { label: "计分规则已备，待敏感复核", tone: "warn" },
  six_dimensions_verified: { label: "六维度计分规则已核验", tone: "teal" },
  verified_27_item_five_dimension_rule: { label: "27 题五维度计分规则已核验", tone: "teal" },
  verified_item_level_dimensions_pending_interpretation_review: {
    label: "逐题维度已核验，解释文案待复核",
    tone: "warn",
  },
  verified_local_five_dimension_rule: { label: "本地五维度计分规则已核验", tone: "teal" },
  verified_local_four_dimension_sum: { label: "本地四维求和计分已核验", tone: "teal" },
  verified_local_rule_pending_sensitive_review: { label: "本地计分已核验，待敏感复核", tone: "warn" },
  verified_local_six_dimension_mean_rule: { label: "本地六维均分规则已核验", tone: "teal" },
  verified_local_three_dimension_rule: { label: "本地三维计分规则已核验", tone: "teal" },
  verified_local_total_score_rule: { label: "本地总分计分规则已核验", tone: "teal" },
  verified_lockwood_two_dimension_mean: { label: "双维度均分计分规则已核验", tone: "teal" },
  verified_original_two_subscale_recoding: { label: "双分量表反向编码已核验", tone: "teal" },
  verified_public_scoring_rule: { label: "公开权威计分规则已核验", tone: "teal" },
  pending_review_scoring: { label: "计分待核对", tone: "warn" },
};

const REVIEW_STATUS_LABELS: Record<string, { label: string; tone: "teal" | "warn" | "danger" | "neutral" }> = {
  production_approved: { label: "生产已批准", tone: "teal" },
  pilot_review_required: { label: "试点待复核", tone: "warn" },
  metadata_only: { label: "仅元数据留档", tone: "neutral" },
  draft: { label: "草稿", tone: "warn" },
  pending_review: { label: "待人工复核", tone: "warn" },
  pending_clinical_review: { label: "待临床复核", tone: "warn" },
  reviewed: { label: "已审核", tone: "teal" },
  trial_enabled: { label: "试点开放", tone: "teal" },
  enabled: { label: "正式开放", tone: "teal" },
  disabled: { label: "已停用", tone: "danger" },
};

const SOURCE_TYPE_LABELS: Record<string, string> = {
  WHO_CC_BY_NC_SA_3_0: "WHO 公开授权（CC BY-NC-SA 3.0）",
  author_public_use: "作者公开学术使用",
  authorized_local_research_resource: "本地授权研究资料",
  authorized_local_resource_with_public_scoring_reference: "本地授权资料（附公开计分参考）",
  authorized_resource: "项目已授权资料",
  public_research_education_resource: "公开科研与教育量表资源",
};

const AUDIENCE_LABELS: Record<string, string> = {
  parent: "家长",
  adult: "成人",
  family: "家庭",
  student: "学生",
};

function audienceText(value: string): string {
  return AUDIENCE_LABELS[value] || value;
}

function themeLabel(value?: string): string {
  if (!value) return "未分类主题";
  return THEME_LABELS[value] || "支持性评估主题";
}

function itemStatusMeta(value?: string) {
  if (!value) return { label: "未标记", tone: "neutral" as const };
  return ITEM_STATUS_LABELS[value] || { label: "已核验留档", tone: "neutral" as const };
}

function scoringStatusMeta(value?: string) {
  if (!value) return { label: "未标记", tone: "neutral" as const };
  return SCORING_STATUS_LABELS[value] || { label: "计分规则待核对", tone: "warn" as const };
}

function reviewStatusMeta(value?: string) {
  if (!value) return { label: "未标记", tone: "neutral" as const };
  return REVIEW_STATUS_LABELS[value] || { label: displayStatus(value), tone: "neutral" as const };
}

function sourceTypeLabel(value?: string): string {
  if (!value) return "未标记来源类型";
  return SOURCE_TYPE_LABELS[value] || "研究授权资料";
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
        message: "当前登录会话已过期或尚未认证，无法拉取服务端量表治理状态，请重新登录后同步。",
      };
    }
    if (error.status === 403) {
      return {
        status: 403,
        code: error.code,
        message:
          error.message ||
          "当前账号角色无权读取服务端量表治理接口，以下仅展示静态目录基线，治理状态统一标为「状态读取失败」。",
      };
    }
    return {
      status: error.status,
      code: error.code,
      message: error.message || "服务端量表受控治理状态拉取失败，请稍后重试。",
    };
  }
  return {
    status: 0,
    code: "unknown_error",
    message: error instanceof Error && error.message ? error.message : "服务端量表治理状态拉取失败。",
  };
}

function escapeCsvCell(value: string | number | boolean | undefined | null): string {
  const text = String(value ?? "");
  if (/[",\r\n]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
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

function describeActiveRuntime(
  syncStatus: SyncStatus,
  record: ScaleGovernanceStatusRecord | undefined,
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
  record: ScaleGovernanceStatusRecord | undefined,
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

export function ScalesReview() {
  const currentUser = getStoredAuthUser();
  const userRole = currentUser?.role || "";
  const canOpenWorksheets = userRole === "admin";
  const canOpenCards = userRole === "admin" || userRole === "researcher";

  const [selectedId, setSelectedId] = useState<string>(scales[0]?.id || "");
  const [audienceFilter, setAudienceFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [keyword, setKeyword] = useState("");
  const [page, setPage] = useState(1);
  const [toast, setToast] = useState<ToastState | null>(null);

  const [syncStatus, setSyncStatus] = useState<SyncStatus>("loading");
  const [syncError, setSyncError] = useState<SyncErrorState | null>(null);
  const [snapshot, setSnapshot] = useState<ScaleGovernanceSnapshot | null>(null);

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

  const loadGovernanceSnapshot = useCallback(async () => {
    const reqSeq = ++snapshotReqSeqRef.current;
    snapshotAbortRef.current?.abort();
    const controller = new AbortController();
    snapshotAbortRef.current = controller;

    setSyncStatus("loading");
    setSyncError(null);
    try {
      const next = await scaleWorkbenchApi.loadScaleGovernanceSnapshot({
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

  const enabledCount = useMemo(() => scales.filter((scale) => scale.enabled).length, []);
  const firstBatchCount = useMemo(
    () => scales.filter((scale) => Boolean(scale.first_batch_candidate)).length,
    [],
  );
  const excludedCount = useMemo(
    () => scales.filter((scale) => Boolean(scale.excluded_from_user_flow || !scale.enabled)).length,
    [],
  );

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
    for (const scale of scales) {
      const rec = snapshot.byScaleId[scale.id];
      if (!rec) continue;
      if (rec.activePublishedVersion) activePublishedCount += 1;
      if (rec.latestDraftVersion) withDraftCount += 1;
      if (rec.differsFromDiskBaseline) runtimeDiffCount += 1;
      if (rec.latestVersion || rec.inventory?.governed_version) registeredAnyCount += 1;
    }
    return {
      activePublishedCount,
      withDraftCount,
      runtimeDiffCount,
      registeredAnyCount,
    };
  }, [snapshot, syncStatus]);

  const filteredScales = useMemo(() => {
    const q = keyword.trim().toLowerCase();
    return scales.filter((scale) => {
      if (audienceFilter && scale.audience !== audienceFilter) return false;
      const rec = snapshot?.byScaleId[scale.id];
      if (statusFilter === "enabled" && !scale.enabled) return false;
      if (statusFilter === "first_batch" && !scale.first_batch_candidate) return false;
      if (statusFilter === "excluded" && !scale.excluded_from_user_flow && scale.enabled) return false;
      if (statusFilter === "with_draft" && !rec?.latestDraftVersion) return false;
      if (statusFilter === "runtime_diff" && !rec?.differsFromDiskBaseline) return false;
      if (!q) return true;
      const abbr = SCALE_ABBREVIATIONS[scale.id] || "";
      const hay = [
        scale.id,
        abbr,
        scale.display_name,
        themeLabel(scale.theme),
        scale.theme,
        scale.notes || "",
        (scale.source_files || []).join(" "),
      ]
        .join(" ")
        .toLowerCase();
      return hay.includes(q);
    });
  }, [audienceFilter, keyword, snapshot, statusFilter]);

  const totalPages = Math.max(1, Math.ceil(filteredScales.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);

  useEffect(() => {
    if (page !== safePage) {
      setPage(safePage);
    }
  }, [page, safePage]);

  const pagedScales = useMemo(() => {
    const start = (safePage - 1) * PAGE_SIZE;
    return filteredScales.slice(start, start + PAGE_SIZE);
  }, [filteredScales, safePage]);

  const selectedScale = useMemo(
    () =>
      pagedScales.find((scale) => scale.id === selectedId) ??
      filteredScales.find((scale) => scale.id === selectedId) ??
      pagedScales[0],
    [filteredScales, pagedScales, selectedId],
  );

  // Fetch live active descriptor (and published version payload if overridden) for the selected scale
  useEffect(() => {
    const scaleId = selectedScale?.id || "";
    const reqSeq = ++activeReqSeqRef.current;
    activeAbortRef.current?.abort();

    if (!scaleId || syncStatus !== "ready") {
      setActiveDescriptor(null);
      setActiveVersionDetail(null);
      setActiveCheckStatus(syncStatus === "error" ? "error" : "idle");
      setActiveCheckError(syncStatus === "error" ? "服务端治理状态同步失败，无法核对当前生效运行版本。" : "");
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
        const desc = await scaleWorkbenchApi.getScaleActiveDescriptor(scaleId, {
          signal: controller.signal,
        });
        if (reqSeq !== activeReqSeqRef.current) return;
        setActiveDescriptor(desc);

        if (desc.version_id) {
          try {
            const verDetail = await scaleWorkbenchApi.getScaleVersionDetail(desc.version_id, {
              signal: controller.signal,
            });
            if (reqSeq !== activeReqSeqRef.current) return;
            setActiveVersionDetail(verDetail);
          } catch {
            // Version detail is optional enrichment; keep active descriptor intact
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
  }, [selectedScale?.id, syncStatus]);

  const handleStepRow = useCallback(
    (step: -1 | 1) => {
      if (!pagedScales.length) return;
      const idx = pagedScales.findIndex((item) => item.id === selectedIdRef.current);
      const nextIdx =
        idx < 0 ? 0 : Math.max(0, Math.min(pagedScales.length - 1, idx + step));
      const target = pagedScales[nextIdx];
      if (target) setSelectedId(target.id);
    },
    [pagedScales],
  );

  useWorkbenchShortcuts({
    enabled: true,
    onFocusSearch: () => searchInputRef.current?.focus(),
    onNext: () => handleStepRow(1),
    onPrev: () => handleStepRow(-1),
    onEscape: () => setToast(null),
  });

  const selectedGovRecord = selectedScale ? snapshot?.byScaleId[selectedScale.id] : undefined;
  const selectedAbbr = selectedScale ? SCALE_ABBREVIATIONS[selectedScale.id] : undefined;
  const selectedWorksheetTargetId = selectedScale
    ? WORKSHEET_ID_ALIAS[selectedScale.id] || selectedScale.id
    : "";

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
      : null;
  const liveReviewStatusValue =
    livePayloadObj && typeof livePayloadObj.review_status === "string"
      ? livePayloadObj.review_status
      : null;

  const statusTabOptions = useMemo<ReadonlyArray<WbSegmentedOption<StatusFilter>>>(
    () => [
      { value: "all", label: "全部", count: scales.length },
      { value: "enabled", label: "静态已开放", count: enabledCount, tone: "ok" },
      { value: "first_batch", label: "首批候选", count: firstBatchCount },
      { value: "excluded", label: "已剔除", count: excludedCount },
      {
        value: "with_draft",
        label: "有待审草稿",
        count: syncStatus === "ready" ? governanceMetrics.withDraftCount : undefined,
        tone: "warn",
        disabled: syncStatus !== "ready",
      },
      {
        value: "runtime_diff",
        label: "受控覆盖基线",
        count: syncStatus === "ready" ? governanceMetrics.runtimeDiffCount : undefined,
        tone: "warn",
        disabled: syncStatus !== "ready",
      },
    ],
    [
      enabledCount,
      excludedCount,
      firstBatchCount,
      governanceMetrics.runtimeDiffCount,
      governanceMetrics.withDraftCount,
      syncStatus,
    ],
  );

  async function copyScaleSummary(scale: ScaleCatalogItem) {
    const abbr = SCALE_ABBREVIATIONS[scale.id];
    const rec = snapshot?.byScaleId[scale.id];
    const activeInfo = describeActiveRuntime(syncStatus, rec, scale.id === selectedScale?.id ? activeDescriptor : null);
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
      `量表名称：${scale.display_name}${abbr ? `（${abbr}）` : ""}`,
      `量表编码：${scale.id}`,
      `适用人群：${audienceText(scale.audience)}`,
      `归属主题：${themeLabel(scale.theme)}`,
      `静态目录用户端状态：${scale.enabled ? "已开放填写" : "暂不开放"}`,
      `静态目录审核状态：${reviewStatusMeta(scale.review_status).label}`,
      `实际生效运行版本：${activeInfo.label}`,
      `最新草稿或待审版本：${draftInfo.label}`,
      `与静态基线差异：${diffText}`,
      `题项进度：${itemStatusMeta(scale.item_status).label}`,
      `计分进度：${scoringStatusMeta(scale.scoring_status).label}`,
      `来源类型：${sourceTypeLabel(scale.source_type)}`,
      `原始档案：${(scale.source_files || []).join("；") || "未登记"}`,
      scale.notes ? `说明备注：${scale.notes}` : "",
    ].filter(Boolean);
    const ok = await copyText(lines.join("\n"));
    setToast(
      ok
        ? { tone: "success", text: `已复制「${scale.display_name}」量表审核摘要。` }
        : { tone: "error", text: "复制失败，请检查浏览器剪贴板权限。" },
    );
  }

  function exportScalesCsv() {
    if (syncStatus !== "ready" || !snapshot) {
      setToast({
        tone: "error",
        text: "服务端受控治理状态尚未同步成功，已禁止导出以防生成失真的「未登记」台账，请先重新同步。",
      });
      return;
    }
    const headers = [
      "量表编码",
      "国际简称",
      "量表名称",
      "适用人群",
      "归属主题",
      "静态基线开放状态",
      "首批候选",
      "是否剔除流程",
      "题项状态",
      "计分状态",
      "静态基线审核状态",
      "实际生效运行版本",
      "最新草稿或待审版本",
      "静态与运行差异状态",
      "来源类型",
      "原始档案文件",
    ];
    const rows = filteredScales.map((scale) => {
      const rec = snapshot.byScaleId[scale.id];
      const activeInfo = describeActiveRuntime("ready", rec);
      const draftInfo = describeDraftStatus("ready", rec);
      const diffText = rec?.differsFromDiskBaseline
        ? "受控运行已覆盖静态目录"
        : rec?.inventory
          ? "与静态目录基线一致"
          : "服务端运行清单未收录";
      return [
        scale.id,
        SCALE_ABBREVIATIONS[scale.id] || "",
        scale.display_name,
        audienceText(scale.audience),
        themeLabel(scale.theme),
        scale.enabled ? "静态已开放" : "静态暂不开放",
        scale.first_batch_candidate ? "是" : "否",
        scale.excluded_from_user_flow ? "是" : "否",
        itemStatusMeta(scale.item_status).label,
        scoringStatusMeta(scale.scoring_status).label,
        reviewStatusMeta(scale.review_status).label,
        activeInfo.label,
        draftInfo.label,
        diffText,
        sourceTypeLabel(scale.source_type),
        (scale.source_files || []).join("; "),
      ];
    });
    downloadCsv(`量表目录审核清单-${filteredScales.length}份.csv`, headers, rows);
    setToast({
      tone: "success",
      text: `已导出 ${filteredScales.length} 份含真实受控运行状态的量表目录 CSV。`,
    });
  }

  function toggleStatusKpi(target: StatusFilter) {
    setStatusFilter((current) => (current === target ? "all" : target));
    setPage(1);
  }

  return (
    <section className="dashboardShell recordWorkspacePage" aria-label="量表目录审核">
      <PageHeader className="dashboardHeader">
        <div>
          <h1>量表目录审核</h1>
          <p className="summary">
            对照静态目录归档（{scales.length} 份量表）与服务端实时受控治理状态，区分实际生效运行版本与最新待审草稿；发布变更统一前往内容审核总览执行。
          </p>
        </div>
        <div className="dashboardActions">
          <AppLink className="secondaryButton" to="/content/review?type=scale">
            内容审核总览
          </AppLink>
          {canOpenWorksheets ? (
            <AppLink className="secondaryButton" to="/content/worksheets">
              测评题库管理
            </AppLink>
          ) : null}
          <button
            className="secondaryButton"
            type="button"
            disabled={syncStatus !== "ready"}
            title={
              syncStatus !== "ready"
                ? "服务端治理状态同步成功后方可导出，避免生成失真的未登记清单"
                : "导出当前筛选量表目录 CSV"
            }
            onClick={exportScalesCsv}
          >
            导出量表目录 CSV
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
                ? "登录状态已失效，服务端治理状态读取失败"
                : syncError.status === 403
                  ? "权限不足，服务端治理状态读取失败"
                  : "服务端量表治理状态读取失败"}
            </strong>
            <p className="wbMutedNote">
              {syncError.message} 为避免将读取失败误判为「未登记」，治理状态列已明确标注「状态读取失败」，且已暂时禁止 CSV 导出。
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
          服务端量表治理记录超过单次拉取上限，部分历史版本摘要可能已截断，完整历史请前往「内容审核总览」分页核查。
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

      <div className="wbKpiStrip wbKpiStrip--4" role="region" aria-label="量表目录概况">
        <WbKpiCard
          label="静态目录总量"
          value={scales.length}
          meta={`静态已开放 ${enabledCount} 份，已剔除 ${excludedCount} 份`}
          badge="离线目录基线"
          tone="default"
          active={statusFilter === "all"}
          onClick={() => {
            setStatusFilter("all");
            setPage(1);
          }}
        />
        <WbKpiCard
          label="静态基线已开放"
          value={enabledCount}
          meta={`首批试点候选 ${firstBatchCount} 份`}
          badge="静态开放口径"
          tone="teal"
          active={statusFilter === "enabled"}
          onClick={() => toggleStatusKpi("enabled")}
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
              ? "未能获取运行基线状态"
              : `受控覆盖静态目录 ${governanceMetrics.runtimeDiffCount} 份`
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
          active={statusFilter === "runtime_diff"}
          onClick={syncStatus === "ready" ? () => toggleStatusKpi("runtime_diff") : undefined}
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
              ? "治理接口不可用，禁止误判为未登记"
              : `已登记受控记录 ${governanceMetrics.registeredAnyCount} 份`
          }
          badge={syncStatus === "error" ? "状态异常" : "草稿与会审"}
          tone={
            syncStatus === "error"
              ? "danger"
              : governanceMetrics.withDraftCount > 0
                ? "warn"
                : "muted"
          }
          active={statusFilter === "with_draft"}
          onClick={syncStatus === "ready" ? () => toggleStatusKpi("with_draft") : undefined}
        />
      </div>

      <div className="wbToolbar" role="region" aria-label="筛选量表">
        <WbSegmentedTabs
          ariaLabel="按目录与受控状态筛选"
          layoutId="scales-status-tabs"
          compact
          options={statusTabOptions}
          value={statusFilter}
          onChange={(next) => {
            setStatusFilter(next);
            setPage(1);
          }}
        />

        <select
          className="wbSelect"
          aria-label="按适用人群筛选"
          value={audienceFilter}
          onChange={(event) => {
            setAudienceFilter(event.target.value);
            setPage(1);
          }}
        >
          <option value="">全部人群</option>
          <option value="parent">家长</option>
          <option value="adult">成人</option>
          <option value="student">学生</option>
          <option value="family">家庭</option>
        </select>

        <div className="wbSearchBox wbRecordSearch">
          <input
            ref={searchInputRef}
            value={keyword}
            onChange={(event) => {
              setKeyword(event.target.value);
              setPage(1);
            }}
            placeholder="搜索量表名、简称（PBA / PRFQ / RFQ-8 / AAQ-II / MAAS）、编码或主题（快捷键 /）"
            aria-label="检索量表"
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
        <section className="wbPane" aria-label="量表列表">
          <div className="wbPaneHeader">
            <h2>量表目录</h2>
            <span className="countBadge wbTabular">
              本页 {pagedScales.length} / 命中 {filteredScales.length} 份
            </span>
          </div>

          {pagedScales.length === 0 ? (
            <div className="wbEmptyPane">
              <p>当前筛选条件下未找到匹配量表。</p>
              <button
                type="button"
                className="wbTonalBtn"
                onClick={() => {
                  setStatusFilter("all");
                  setAudienceFilter("");
                  setKeyword("");
                  setPage(1);
                }}
              >
                重置全部筛选
              </button>
            </div>
          ) : (
            <>
              <div className="wbListScroll" role="list" aria-label="量表目录列表">
                {pagedScales.map((scale) => {
                  const abbr = SCALE_ABBREVIATIONS[scale.id];
                  const rec = snapshot?.byScaleId[scale.id];
                  const activeMeta = describeActiveRuntime(syncStatus, rec);
                  const draftMeta = describeDraftStatus(syncStatus, rec);
                  const isActiveRow = selectedScale?.id === scale.id;
                  return (
                    <button
                      className={`wbListRow ${isActiveRow ? "isActive" : ""}`}
                      key={scale.id}
                      type="button"
                      role="listitem"
                      aria-pressed={isActiveRow}
                      onClick={() => setSelectedId(scale.id)}
                    >
                      <div className="wbListRowTop">
                        <span className="wbListRowTitle">
                          <span>{scale.display_name}</span>
                          {abbr ? <span className="wbPill wbPill--neutral wbMono">{abbr}</span> : null}
                        </span>
                        <span className={scale.enabled ? "wbPill wbPill--teal" : "wbPill wbPill--danger"}>
                          {scale.enabled ? "静态已开放" : "静态未开放"}
                        </span>
                      </div>
                      <div className="wbListRowMeta">
                        <span>
                          {audienceText(scale.audience)} / {themeLabel(scale.theme)}
                        </span>
                        <div className="wbPillGroup">
                          {syncStatus === "error" ? (
                            <span className="wbPill wbPill--danger">状态读取失败</span>
                          ) : syncStatus === "loading" ? (
                            <span className="wbPill wbPill--neutral">同步治理中</span>
                          ) : (
                            <>
                              <span className={pillClass(activeMeta.tone)}>
                                {activeMeta.isPublished
                                  ? `生效 ${rec?.activePublishedVersion?.version || "受控发布"}`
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
                total={filteredScales.length}
                summaryLabel="目录分页"
                onPageChange={(nextPage) => setPage(nextPage)}
              />
            </>
          )}
        </section>

        <section className="wbPane" aria-label="量表详情">
          <div className="wbPaneHeader">
            <div>
              <h2>{selectedScale ? selectedScale.display_name : "量表审核详情"}</h2>
              {selectedScale ? (
                <div className="wbSubheaderMeta">
                  <span className="wbMono">{selectedScale.id}</span>
                  {selectedAbbr ? <span className="wbPill wbPill--neutral wbMono">{selectedAbbr}</span> : null}
                </div>
              ) : null}
            </div>
            {selectedScale ? (
              <span className={selectedScale.enabled ? "wbPill wbPill--teal" : "wbPill wbPill--danger"}>
                {selectedScale.enabled ? "静态目录已开放" : "静态目录暂不开放"}
              </span>
            ) : null}
          </div>

          {selectedScale ? (
            <div className="detailContent">
              <div className="wbLinkActionRow">
                {canOpenWorksheets && selectedScale.enabled ? (
                  <AppLink
                    className="wbTonalBtn"
                    to={`/content/worksheets?scale=${encodeURIComponent(selectedWorksheetTargetId)}`}
                  >
                    去测评题库查看题项
                  </AppLink>
                ) : null}
                <AppLink
                  className="wbTonalBtn"
                  to={`/content/review?item=${encodeURIComponent(selectedScale.id)}&type=scale`}
                >
                  去内容审核发起或查看受控版本
                </AppLink>
                <button
                  type="button"
                  className="secondaryButton"
                  onClick={() => void copyScaleSummary(selectedScale)}
                >
                  复制量表摘要
                </button>
              </div>

              <DetailSection title="服务端受控运行与静态目录对照">
                {syncStatus === "error" || activeCheckStatus === "error" ? (
                  <div className="wbSafetySurface" role="alert">
                    <h4>治理状态读取失败</h4>
                    <p className="wbDossierBodyText">
                      {syncError?.message || activeCheckError || "未能核对服务端当前运行版本，以下不推定为未登记。"}
                    </p>
                  </div>
                ) : selectedGovRecord?.differsFromDiskBaseline ? (
                  <div className="wbInlineConfirm" role="status">
                    <span>
                      当前服务端受控运行基线已与构建时静态目录（scales_catalog.json）存在差异，请以受控发布记录为准。
                    </span>
                  </div>
                ) : null}

                <div className="wbDetailKvList">
                  <div className="wbDetailKvRow">
                    <span className="wbDetailKvLabel">实际生效运行版本</span>
                    <span className="wbDetailKvValue">
                      <span className={pillClass(selectedActiveMeta.tone)}>
                        {selectedActiveMeta.label}
                      </span>
                      {activeDescriptor?.release_id ? (
                        <span className="wbMutedInline wbMono">
                          {" "}
                          发布编号 {activeDescriptor.release_id}
                        </span>
                      ) : null}
                    </span>
                  </div>

                  <div className="wbDetailKvRow">
                    <span className="wbDetailKvLabel">最新草稿 / 待审版本</span>
                    <span className="wbDetailKvValue">
                      <span className={pillClass(selectedDraftMeta.tone)}>
                        {selectedDraftMeta.label}
                      </span>
                    </span>
                  </div>

                  <div className="wbDetailKvRow">
                    <span className="wbDetailKvLabel">与离线静态目录差异</span>
                    <span className="wbDetailKvValue">
                      {syncStatus === "error" ? (
                        <span className="wbPill wbPill--danger">状态读取失败</span>
                      ) : syncStatus === "loading" ? (
                        <span className="wbPill wbPill--neutral">同步中</span>
                      ) : selectedGovRecord?.differsFromDiskBaseline ? (
                        <span className="wbPill wbPill--warn">受控运行已覆盖静态基线</span>
                      ) : selectedGovRecord?.inventory ? (
                        <span className="wbPill wbPill--teal">与静态目录基线一致</span>
                      ) : (
                        <span className="wbPill wbPill--warn">服务端运行清单未收录</span>
                      )}
                    </span>
                  </div>

                  {liveEnabledValue !== null || liveReviewStatusValue !== null ? (
                    <div className="wbDetailKvRow">
                      <span className="wbDetailKvLabel">受控生效载荷快照</span>
                      <span className="wbDetailKvValue">
                        <div className="wbPillGroup">
                          {liveEnabledValue !== null ? (
                            <span className={liveEnabledValue ? "wbPill wbPill--teal" : "wbPill wbPill--danger"}>
                              线上开放：{liveEnabledValue ? "已开放" : "已停用"}
                            </span>
                          ) : null}
                          {liveReviewStatusValue ? (
                            <span className={pillClass(reviewStatusMeta(liveReviewStatusValue).tone)}>
                              线上审核：{reviewStatusMeta(liveReviewStatusValue).label}
                            </span>
                          ) : null}
                        </div>
                      </span>
                    </div>
                  ) : null}

                  {selectedGovRecord?.inventory ? (
                    <>
                      <DetailKv
                        label="当前运行哈希"
                        value={activeDescriptor?.payload_hash || selectedGovRecord.inventory.active_hash}
                        mono
                      />
                      <DetailKv
                        label="磁盘基线哈希"
                        value={
                          selectedGovRecord.inventory.disk_hash ||
                          "磁盘基线中无对应条目（仅存在运行制品）"
                        }
                        mono
                      />
                    </>
                  ) : null}
                </div>
              </DetailSection>

              <DetailSection title="静态目录基本信息">
                <div className="wbDetailKvList">
                  <DetailKv label="量表名称" value={selectedScale.display_name} />
                  {selectedAbbr ? <DetailKv label="国际学术简称" value={selectedAbbr} mono /> : null}
                  <DetailKv label="量表编码" value={selectedScale.id} mono />
                  <DetailKv label="适用人群" value={audienceText(selectedScale.audience)} />
                  <div className="wbDetailKvRow">
                    <span className="wbDetailKvLabel">归属主题</span>
                    <span className="wbDetailKvValue">
                      <span className="wbPill wbPill--teal">{themeLabel(selectedScale.theme)}</span>
                    </span>
                  </div>
                  <DetailKv label="首批候选" value={selectedScale.first_batch_candidate ? "是" : "否"} />
                  <div className="wbDetailKvRow">
                    <span className="wbDetailKvLabel">配套训练卡</span>
                    <div className="wbDetailKvValue">
                      {selectedScale.recommended_card_ids && selectedScale.recommended_card_ids.length > 0 ? (
                        <div className="wbPillGroup">
                          {selectedScale.recommended_card_ids.map((cardId) =>
                            canOpenCards ? (
                              <AppLink
                                key={cardId}
                                className="wbRuleLinkPill"
                                to={`/content/cards?card=${encodeURIComponent(cardId)}`}
                              >
                                {cardTitleById.get(cardId) || "配套训练卡"}
                              </AppLink>
                            ) : (
                              <span key={cardId} className="wbPill wbPill--neutral">
                                {cardTitleById.get(cardId) || "配套训练卡"}
                              </span>
                            ),
                          )}
                        </div>
                      ) : (
                        "暂无配套训练卡"
                      )}
                    </div>
                  </div>
                  <DetailKv label="说明备注" value={selectedScale.notes || "未填写"} />
                </div>
              </DetailSection>

              <DetailSection title="题项与计分核验进度（静态基线）">
                <div className="wbDetailKvList">
                  <div className="wbDetailKvRow">
                    <span className="wbDetailKvLabel">题项核验状态</span>
                    <span className="wbDetailKvValue">
                      <span className={pillClass(itemStatusMeta(selectedScale.item_status).tone)}>
                        {itemStatusMeta(selectedScale.item_status).label}
                      </span>
                    </span>
                  </div>
                  <div className="wbDetailKvRow">
                    <span className="wbDetailKvLabel">计分规则状态</span>
                    <span className="wbDetailKvValue">
                      <span className={pillClass(scoringStatusMeta(selectedScale.scoring_status).tone)}>
                        {scoringStatusMeta(selectedScale.scoring_status).label}
                      </span>
                    </span>
                  </div>
                  <div className="wbDetailKvRow">
                    <span className="wbDetailKvLabel">静态目录审核状态</span>
                    <span className="wbDetailKvValue">
                      <span className={pillClass(reviewStatusMeta(selectedScale.review_status).tone)}>
                        {reviewStatusMeta(selectedScale.review_status).label}
                      </span>
                    </span>
                  </div>
                  <DetailKv
                    label="静态目录开放状态"
                    value={selectedScale.enabled ? "已开放填写" : "暂不开放"}
                  />
                </div>
              </DetailSection>

              <DetailSection title="开放控制与来源归档">
                <div className="wbDetailKvList">
                  <DetailKv
                    label="是否剔除用户流程"
                    value={selectedScale.excluded_from_user_flow ? "是（仅作研究目录留档）" : "否"}
                  />
                  {!selectedScale.enabled ? (
                    <DetailKv
                      label="暂不开放说明"
                      value={
                        selectedScale.not_open_reason ||
                        "当前暂未满足用户端开放条件，待补齐题项与专业复核。"
                      }
                    />
                  ) : null}
                  {selectedScale.exclusion_reason ? (
                    <DetailKv label="剔除说明" value={selectedScale.exclusion_reason} />
                  ) : null}
                  <div className="wbDetailKvRow">
                    <span className="wbDetailKvLabel">来源授权类型</span>
                    <span className="wbDetailKvValue">
                      <span className="wbPill wbPill--neutral">
                        {sourceTypeLabel(selectedScale.source_type)}
                      </span>
                    </span>
                  </div>
                  <div className="wbDetailKvRow">
                    <span className="wbDetailKvLabel">原始档案文件</span>
                    <div className="wbDetailKvValue">
                      {selectedScale.source_files && selectedScale.source_files.length > 0 ? (
                        <ul className="wbMonoList">
                          {selectedScale.source_files.map((file) => (
                            <li key={file}>{file}</li>
                          ))}
                        </ul>
                      ) : (
                        "未登记原始档案"
                      )}
                    </div>
                  </div>
                </div>
              </DetailSection>
            </div>
          ) : (
            <div className="wbEmptyPane">
              <p>从左侧选择一份量表，查看静态目录基线与服务端受控发布对照详情。</p>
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
