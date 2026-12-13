// Author: Antigravity | Date: 2026-12-14 | Tool created by Antigravity
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";

import { downloadTextFile } from "../components/admin/benchmarkLabels";
import {
  WbInspectorDrawer,
  WbKpiCard,
  WbPaginationBar,
  WbSegmentedTabs,
  useWorkbenchShortcuts,
  type WbSegmentedOption,
} from "../components/admin/WorkbenchPrimitives";
import { PageHeader } from "../components/WebUi";
import { AppLink } from "../router";
import { getStoredAuthUser } from "../services/authState";
import { DomainApiError } from "../services/domains/httpClient";
import {
  operationsGovernanceWorkbenchApi,
  type OperationsApprovalDomain,
  type OperationsAssetCard,
  type OperationsCapability,
  type OperationsGovernanceIncident,
  type OperationsGovernancePackage,
  type OperationsGovernanceWorkbenchData,
  type OperationsIncidentType,
  type OperationsMonitorEnvironment,
  type OperationsPackageApprovalSummary,
  type OperationsRiskLevel,
  type OperationsTargetEnvironment,
} from "../services/domains/operationsGovernanceWorkbenchApi";
import { formatRoleScope } from "../utils/displayLabels";

type OpsTabKey = "catalog" | "releases" | "monitoring" | "archive";
type CatalogSubView = "capabilities" | "assets";
type AssetTypeFilter = "all" | "dataset" | "rule" | "model";

interface ToastMessage {
  text: string;
  tone: "success" | "info" | "error";
}

interface StructuredErrorState {
  status: number;
  code: string;
  message: string;
  requestId: string;
}

interface ReviewModalState {
  pkg: OperationsGovernancePackage;
  mode: "review" | "approval";
  domain?: OperationsApprovalDomain;
}

interface StateConfirmModalState {
  pkg: OperationsGovernancePackage;
  action: "pause" | "resume" | "retire" | "rollback" | "release";
}

const ADMIN_REFRESH_EVENT = "safehome:admin-refresh";
const CAP_PAGE_SIZE = 15;
const MAX_EVIDENCE_REF_LEN = 191;

const REQUIRED_APPROVAL_DOMAINS: Record<OperationsRiskLevel, ReadonlyArray<OperationsApprovalDomain>> = {
  low: ["psychology"],
  medium: ["psychology", "security"],
  high: ["research", "psychology", "security"],
};

const CAPABILITY_TITLE_OVERRIDES: Record<string, string> = {
  "capability.commerce": "方案订阅与订单服务",
  "capability.content_map": "内容关联与结构映射",
  "capability.deep_report": "深度趋势报告",
  "capability.home": "首页入口与概览",
  "capability.insights": "群体统计洞察",
  "capability.minor_safeguards": "未成年人保护核验",
  "capability.perfectionism": "完美主义专题工坊",
  "capability.research_access": "研究范围与授权管理",
  "capability.research_analysis": "在线探索性研究分析",
  "capability.safety": "安全分诊与求助边界",
  "capability.supportive_review": "支持性复核记录",
  "capability.task37_contracts": "接口治理契约清单",
  "capability.therapeutic_assessment": "协作式评估工作台",
  "capability.thermometer_anchors": "情绪温度锚点配置",
};

const SENSITIVITY_LABELS: Record<string, { label: string; pill: string }> = {
  high: { label: "高敏感", pill: "wbPill wbPill--warn" },
  moderate_or_low: { label: "中低敏感", pill: "wbPill wbPill--neutral" },
};

const OWNER_ROLE_LABELS: Record<string, string> = {
  engineering_owner: "工程负责人",
  security_privacy_owner: "安全与隐私负责人",
  content_owner: "内容负责人",
  research_owner: "研究负责人",
  psychology_supervisor: "心理督导负责人",
};

const RECIPIENT_ROLE_LABELS: Record<string, string> = {
  security_owner: "安全负责人",
  privacy_owner: "隐私负责人",
  operations_owner: "运营负责人",
  psychology_supervisor: "心理督导",
  ethics_owner: "伦理负责人",
  ai_safety_owner: "AI 安全负责人",
  content_owner: "内容负责人",
  database_owner: "数据库负责人",
  communications_owner: "对外沟通负责人",
};

const NAMED_OWNER_STATUS_LABELS: Record<string, string> = {
  pending_human_assignment: "待具名指派",
  assigned: "已具名指派",
};

const ASSET_TYPE_LABELS: Record<string, string> = {
  dataset: "数据集",
  rule: "规则集",
  model: "模型制品",
};

const ASSET_CARD_TITLES: Record<string, string> = {
  safehome_synthetic_affect_240_v1: "心安处合成情绪评测基准集（240 句）",
  safehome_synthetic_network_v1: "心安处合成群体网络评测套件",
  google_goemotions_1_0: "GoEmotions 公开英文情绪数据集（仅元数据登记）",
  snap_public_graph_catalog: "SNAP 公开图算法数据目录（仅元数据登记）",
  networkx_zachary_karate_metadata: "Zachary 俱乐部互动图示例（仅元数据登记）",
  feedback_rules: "即时支持性反馈规则表",
  risk_keywords: "统一高危风险词与分诊规则表",
  assessment_training_map: "测评结果与训练卡映射规则",
  diary_training_map: "情绪事件与训练卡推荐规则",
  student_profile_rules: "学生支持性画像分类规则",
  parent_report_rules: "家长双量表报告解读规则",
  student_profile_rules_v1: "学生支持性画像规则模型 v1",
  student_profile_kmeans_v1: "学生画像聚类参考模型 v1",
  task12_micro_ysq_v1: "微图式（Micro-YSQ）研究参考模型 v1",
  task12_regulatory_focus_v1: "调节定向研究参考模型 v1",
  task12_intention_action_v1: "意愿到行动转化研究参考模型 v1",
};

const ASSET_STATUS_META: Record<string, { label: string; pill: string }> = {
  local_synthetic_ready: { label: "本地合成已就绪", pill: "wbPill wbPill--teal" },
  blocked_rights_review: { label: "待数据权利审查", pill: "wbPill wbPill--warn" },
  blocked_license_review: { label: "待许可审查", pill: "wbPill wbPill--warn" },
  engineering_registered_human_review_pending: { label: "工程已登记，待人工复核", pill: "wbPill wbPill--neutral" },
  engineering_validated_formal_admission_pending: { label: "工程已验证，待正式准入", pill: "wbPill wbPill--warn" },
};

const STATUS_LABELS: Record<string, string> = {
  proposed: "待回放与送审",
  under_review: "审核中",
  approved: "已核准",
  changes_requested: "需修订",
  active_local_synthetic: "本地模拟生效中",
  active_production: "线上生效中",
  paused: "已暂停",
  superseded: "已被新版本替代",
  retired: "已退役归档",
};

const REPLAY_STATUS_META: Record<string, { label: string; pill: string }> = {
  engineering_replay_passed_human_review_pending: {
    label: "工程回放通过，待人工复核",
    pill: "wbPill wbPill--teal",
  },
  blocked_high_severity_regression: {
    label: "存在高严重度回归，已阻断",
    pill: "wbPill wbPill--danger",
  },
  passed: { label: "回放通过", pill: "wbPill wbPill--teal" },
  failed: { label: "回放未通过", pill: "wbPill wbPill--danger" },
};

const DRIFT_METRIC_LABELS: Record<string, string> = {
  coverage_rate: "模块观测覆盖率",
  unknown_label_rate: "未映射或不确定标签占比",
  recommendation_concentration: "单一训练卡推荐集中度",
  non_conformity_rate: "反馈不贴合占比",
  discomfort_rate: "反馈引发不适占比",
  manual_escalation_rate: "人工升级支持占比",
};

const INCIDENT_LABELS: Record<OperationsIncidentType, string> = {
  unauthorized_access: "越权访问",
  data_leak: "数据泄漏风险",
  severe_adverse_event: "严重不良事件",
  ai_safety_failure: "AI 安全策略异常",
  psychological_content_misdelivery: "心理内容误投递",
  cross_object_disclosure: "跨对象数据暴露",
  deletion_failure: "数据删除失败",
  high_risk_feedback_error: "高危反馈处理错误",
  external_message_misdelivery: "外部消息误投递",
};

const INCIDENT_STATUS_LABELS: Record<string, { label: string; pill: string }> = {
  contained_disabled_notifications_queued: { label: "已写入停用标记，通知排队中", pill: "wbPill wbPill--danger" },
  postmortem_recorded_human_close_pending: { label: "已录复盘，待人工关闭", pill: "wbPill wbPill--warn" },
  closed: { label: "已关闭", pill: "wbPill wbPill--teal" },
};

const NOTIFICATION_STATUS_META: Record<string, { label: string; pill: string }> = {
  queued: { label: "待派发", pill: "wbPill wbPill--warn" },
  retry_queued: { label: "重试排队", pill: "wbPill wbPill--danger" },
  dispatched: { label: "已派发", pill: "wbPill wbPill--teal" },
};

const RUNTIME_STATE_META: Record<string, { label: string; pill: string }> = {
  active_local_synthetic: { label: "本地模拟标记", pill: "wbPill wbPill--teal" },
  active_production: { label: "正式环境标记", pill: "wbPill wbPill--teal" },
  paused: { label: "已标记暂停", pill: "wbPill wbPill--warn" },
  disabled_by_incident: { label: "已标记事件停用（待核实业务阻断）", pill: "wbPill wbPill--danger" },
};

const RISK_LABELS: Record<string, string> = {
  low: "低风险",
  medium: "中风险",
  high: "高风险",
};

const ENV_LABELS: Record<string, string> = {
  local_synthetic: "本地模拟环境",
  staging: "预发布环境",
  test_cloud: "测试云环境",
  production: "正式环境",
  production_candidate: "正式候选环境",
  production_observation: "正式观测环境",
};

const DOMAIN_LABELS: Record<string, string> = {
  research: "研究批准",
  psychology: "心理批准",
  security: "安全批准",
};

const CHANGE_REASON_PRESETS: Record<
  StateConfirmModalState["action"],
  ReadonlyArray<{ code: string; label: string }>
> = {
  pause: [
    { code: "human_selected_safety_pause", label: "人工排查安全边界，标记暂停" },
    { code: "drift_signal_review_pause", label: "监测出现波动信号，暂停等待人工复核" },
  ],
  resume: [
    { code: "human_selected_verified_resume", label: "已完成暂停后回放复核，恢复生效" },
    { code: "incident_postmortem_verified_resume", label: "已完成事件复盘核验，恢复运行" },
  ],
  retire: [
    { code: "superseded_version_retired", label: "已有新版本替代，归档退役" },
    { code: "paused_package_retired", label: "暂停版本不再恢复，归档退役" },
  ],
  rollback: [
    { code: "human_selected_verified_rollback", label: "人工核对异常后回滚至历史已验证版本" },
    { code: "regression_mitigation_rollback", label: "缓解内容或规则回归，切回上一稳定版本" },
  ],
  release: [
    { code: "LOCAL_SYNTHETIC_RELEASE_ONLY", label: "仅在本地模拟环境发布验证（不触达生产）" },
  ],
};

function classifyError(error: unknown, fallback: string): StructuredErrorState {
  if (error instanceof DomainApiError) {
    if (error.status === 401) {
      return {
        status: 401,
        code: error.code,
        requestId: error.requestId,
        message: "当前登录会话已失效，请重新登录后访问运营治理工作台。",
      };
    }
    if (error.status === 403) {
      return {
        status: 403,
        code: error.code,
        requestId: error.requestId,
        message: error.message || "当前账号角色无权执行该运营治理操作。",
      };
    }
    return {
      status: error.status,
      code: error.code,
      requestId: error.requestId,
      message: error.message || fallback,
    };
  }
  return {
    status: 0,
    code: "unknown_error",
    requestId: "",
    message: error instanceof Error && error.message ? error.message : fallback,
  };
}

function resolveCapabilityTitle(cap: Pick<OperationsCapability, "id" | "title">): string {
  return CAPABILITY_TITLE_OVERRIDES[cap.id] || cap.title || cap.id;
}

function formatTime(value?: string | null): string {
  if (!value) return "—";
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime())
    ? value
    : parsed.toLocaleString("zh-CN", {
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
      });
}

function shortHash(value?: unknown): string {
  const raw = String(value || "");
  if (!raw) return "—";
  return raw.length > 16 ? `${raw.slice(0, 10)}…${raw.slice(-6)}` : raw;
}

function formatRatio(value: number | null | undefined): string {
  if (typeof value !== "number" || !Number.isFinite(value)) return "—";
  return `${(value * 100).toFixed(1)}%`;
}

function latestDomainApprovals(
  approvals?: OperationsPackageApprovalSummary[],
): Record<string, OperationsPackageApprovalSummary> {
  const map: Record<string, OperationsPackageApprovalSummary> = {};
  for (const item of approvals || []) {
    if (item.domain) {
      map[item.domain] = item;
    }
  }
  return map;
}

function releaseButtonLabel(targetEnv: OperationsTargetEnvironment | string): string {
  if (targetEnv === "production_candidate") {
    return "提交正式候选环境发布";
  }
  return `发布至${ENV_LABELS[targetEnv] || targetEnv}`;
}

export function OperationsGovernanceWorkbench() {
  const actor = getStoredAuthUser();
  const isAdmin = actor?.role === "admin";
  const canPostmortemOrEvidence = isAdmin || actor?.role === "supervisor";

  const [activeTab, setActiveTab] = useState<OpsTabKey>("catalog");
  const [catalogView, setCatalogView] = useState<CatalogSubView>("capabilities");
  const [data, setData] = useState<OperationsGovernanceWorkbenchData | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [loadError, setLoadError] = useState<StructuredErrorState | null>(null);
  const [conflictBanner, setConflictBanner] = useState<StructuredErrorState | null>(null);
  const [toast, setToast] = useState<ToastMessage | null>(null);

  // Tab 1: Capability directory filters & pagination
  const [capQuery, setCapQuery] = useState("");
  const [capSensitivity, setCapSensitivity] = useState("all");
  const [capOwner, setCapOwner] = useState("all");
  const [capPage, setCapPage] = useState(1);
  const [expandedCapId, setExpandedCapId] = useState<string | null>(null);

  // Tab 1: Asset cards filters
  const [assetTypeFilter, setAssetTypeFilter] = useState<AssetTypeFilter>("all");
  const [assetQuery, setAssetQuery] = useState("");

  // Tab 2: Release packages, detail drawer & modals
  const [packageVersion, setPackageVersion] = useState(`ops-${new Date().toISOString().slice(0, 10)}-v1`);
  const [riskLevel, setRiskLevel] = useState<OperationsRiskLevel>("high");
  const [targetEnvironment, setTargetEnvironment] = useState<OperationsTargetEnvironment>("local_synthetic");
  const [reviewModal, setReviewModal] = useState<ReviewModalState | null>(null);
  const [reviewDecision, setReviewDecision] = useState<string>("recommended");
  const [reviewEvidenceRef, setReviewEvidenceRef] = useState("");
  const [reviewNote, setReviewNote] = useState("");
  const [stateConfirmModal, setStateConfirmModal] = useState<StateConfirmModalState | null>(null);
  const [stateReasonCode, setStateReasonCode] = useState("");
  const [modalError, setModalError] = useState<StructuredErrorState | null>(null);

  const [inspectPackageId, setInspectPackageId] = useState<string | null>(null);
  const [inspectedPackage, setInspectedPackage] = useState<OperationsGovernancePackage | null>(null);
  const [inspectLoading, setInspectLoading] = useState(false);
  const [inspectError, setInspectError] = useState<StructuredErrorState | null>(null);

  // Tab 3: Monitoring snapshot options + Emergency incident & Postmortem modals
  const [monitorWindowDays, setMonitorWindowDays] = useState<number>(30);
  const [monitorEnv, setMonitorEnv] = useState<OperationsMonitorEnvironment>("local_synthetic");

  const [incidentModalOpen, setIncidentModalOpen] = useState(false);
  const [incidentCapability, setIncidentCapability] = useState("");
  const [incidentType, setIncidentType] = useState<OperationsIncidentType>("ai_safety_failure");
  const [incidentSeverity, setIncidentSeverity] = useState<"high" | "critical">("high");
  const [incidentSummaryCode, setIncidentSummaryCode] = useState("");
  const [incidentEvidenceRef, setIncidentEvidenceRef] = useState("");
  const [incidentConfirmName, setIncidentConfirmName] = useState("");

  const [postmortemIncident, setPostmortemIncident] = useState<OperationsGovernanceIncident | null>(null);
  const [pmRootCauseCode, setPmRootCauseCode] = useState("");
  const [pmActionsText, setPmActionsText] = useState("");
  const [pmEvidenceText, setPmEvidenceText] = useState("");

  const reqSeqRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  const inspectSeqRef = useRef(0);
  const capSearchRef = useRef<HTMLInputElement | null>(null);
  const assetSearchRef = useRef<HTMLInputElement | null>(null);

  const notify = useCallback((text: string, tone: ToastMessage["tone"] = "info") => {
    setToast({ text, tone });
  }, []);

  useEffect(() => {
    if (!toast) return undefined;
    const timer = window.setTimeout(() => setToast(null), 6000);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const load = useCallback(
    async (silent = false): Promise<{ ok: boolean; error?: StructuredErrorState }> => {
      const seq = ++reqSeqRef.current;
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      setLoading(true);
      try {
        const next = await operationsGovernanceWorkbenchApi.getWorkbench({ signal: controller.signal });
        if (seq !== reqSeqRef.current) return { ok: true };
        setData(next);
        setLoadError(null);
        setIncidentCapability((current) => current || next.registry.capabilities[0]?.id || "");
        if (!silent) {
          notify("已刷新运营治理目录、发布包、回放记录与事件状态。", "success");
        }
        return { ok: true };
      } catch (error) {
        if (error instanceof DomainApiError && error.code === "aborted") {
          return { ok: false };
        }
        if (seq !== reqSeqRef.current) return { ok: false };
        const parsed = classifyError(error, "运营治理工作台读取失败，请稍后重试。");
        setLoadError(parsed);
        if (!silent) {
          notify(parsed.message, "error");
        }
        return { ok: false, error: parsed };
      } finally {
        if (seq === reqSeqRef.current) {
          setLoading(false);
        }
      }
    },
    [notify],
  );

  useEffect(() => {
    void load(true);
    return () => {
      abortRef.current?.abort();
    };
  }, [load]);

  useEffect(() => {
    const onGlobalRefresh = () => {
      setConflictBanner(null);
      void load(true);
    };
    window.addEventListener(ADMIN_REFRESH_EVENT, onGlobalRefresh);
    return () => window.removeEventListener(ADMIN_REFRESH_EVENT, onGlobalRefresh);
  }, [load]);

  useWorkbenchShortcuts({
    enabled: true,
    onFocusSearch: () => {
      if (activeTab === "catalog") {
        if (catalogView === "capabilities") {
          capSearchRef.current?.focus();
        } else {
          assetSearchRef.current?.focus();
        }
      }
    },
    onEscape: () => {
      if (!busy) {
        setReviewModal(null);
        setStateConfirmModal(null);
        setIncidentModalOpen(false);
        setPostmortemIncident(null);
        setModalError(null);
      }
    },
  });

  const openPackageInspector = useCallback(async (packageId: string) => {
    const seq = ++inspectSeqRef.current;
    setInspectPackageId(packageId);
    setInspectedPackage(null);
    setInspectError(null);
    setInspectLoading(true);
    try {
      const detail = await operationsGovernanceWorkbenchApi.getPackageDetail(packageId);
      if (seq !== inspectSeqRef.current) return;
      setInspectedPackage(detail);
    } catch (error) {
      if (seq !== inspectSeqRef.current) return;
      setInspectError(classifyError(error, "发布包详情读取失败。"));
    } finally {
      if (seq === inspectSeqRef.current) {
        setInspectLoading(false);
      }
    }
  }, []);

  async function act(
    successMessage: string,
    callback: () => Promise<unknown>,
    options: { inModal?: boolean; refreshInspectorId?: string } = {},
  ): Promise<boolean> {
    setBusy(true);
    setModalError(null);
    try {
      await callback();
    } catch (error) {
      const parsed = classifyError(error, "运营治理操作未能完成，请核对条件后重试。");
      if (parsed.status === 401) {
        setLoadError(parsed);
      } else if (parsed.status === 409) {
        setConflictBanner(parsed);
      }
      if (options.inModal) {
        setModalError(parsed);
      }
      notify(
        parsed.requestId ? `${parsed.message}（请求编号：${parsed.requestId}）` : parsed.message,
        "error",
      );
      setBusy(false);
      return false;
    }

    const refreshed = await load(true);
    if (options.refreshInspectorId) {
      void openPackageInspector(options.refreshInspectorId);
    }
    setBusy(false);

    if (!refreshed.ok) {
      // Refresh failed: keep loadError banner visible and NEVER overwrite with a green success toast.
      notify("操作已提交，但刷新最新工作台状态失败，请点击上方「重新加载」确认。", "error");
      return true;
    }

    setConflictBanner(null);
    notify(successMessage, "success");
    return true;
  }

  async function handleConflictReload() {
    setConflictBanner(null);
    setModalError(null);
    const refreshed = await load(false);
    if (refreshed.ok) {
      setReviewModal(null);
      setStateConfirmModal(null);
      setPostmortemIncident(null);
      if (inspectPackageId) {
        void openPackageInspector(inspectPackageId);
      }
    }
  }

  const capabilityTitleMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const cap of data?.registry.capabilities || []) {
      map.set(cap.id, resolveCapabilityTitle(cap));
    }
    return map;
  }, [data?.registry.capabilities]);

  const summary = useMemo(
    () => ({
      capabilities: data?.registry.capabilities.length ?? data?.registry.capability_count ?? 0,
      operations: data?.registry.operation_count || 0,
      cards: data?.asset_cards.cards.length || 0,
      incidents: data?.incidents.filter((item) => item.status !== "closed").length || 0,
      packages: data?.packages.length || 0,
      disabledControls: (data?.runtime_controls || []).filter(
        (ctrl) => ctrl.state === "disabled_by_incident",
      ).length,
    }),
    [data],
  );

  const crossModuleUnverified =
    data?.runtime_impact?.cross_module_enforcement_verified === false || summary.disabledControls > 0;

  const filteredCapabilities = useMemo(() => {
    const q = capQuery.trim().toLowerCase();
    return (data?.registry.capabilities || []).filter((item) => {
      if (capSensitivity !== "all" && item.data.sensitivity !== capSensitivity) return false;
      if (capOwner !== "all" && item.owner.accountable_role !== capOwner) return false;
      if (!q) return true;
      const titleZh = resolveCapabilityTitle(item);
      const ownerZh = OWNER_ROLE_LABELS[item.owner.accountable_role] || item.owner.accountable_role;
      const rolesZh = formatRoleScope(item.open_roles).join(" ");
      const haystack = `${item.id} ${item.title} ${titleZh} ${item.intended_use} ${ownerZh} ${rolesZh}`.toLowerCase();
      return haystack.includes(q);
    });
  }, [capOwner, capQuery, capSensitivity, data?.registry.capabilities]);

  const totalCapPages = Math.max(1, Math.ceil(filteredCapabilities.length / CAP_PAGE_SIZE));
  const safeCapPage = Math.min(capPage, totalCapPages);

  useEffect(() => {
    setCapPage(1);
  }, [capQuery, capSensitivity, capOwner]);

  const pagedCapabilities = useMemo(() => {
    const start = (safeCapPage - 1) * CAP_PAGE_SIZE;
    return filteredCapabilities.slice(start, start + CAP_PAGE_SIZE);
  }, [filteredCapabilities, safeCapPage]);

  const allAssetCards = useMemo<OperationsAssetCard[]>(
    () => data?.asset_cards.cards || [],
    [data?.asset_cards.cards],
  );

  const filteredAssetCards = useMemo(() => {
    const q = assetQuery.trim().toLowerCase();
    return allAssetCards.filter((card) => {
      if (assetTypeFilter !== "all" && card.card_type !== assetTypeFilter) return false;
      if (!q) return true;
      const titleZh = ASSET_CARD_TITLES[card.id] || card.id;
      const haystack = `${card.id} ${titleZh} ${card.source?.context || ""} ${card.current_status}`.toLowerCase();
      return haystack.includes(q);
    });
  }, [allAssetCards, assetQuery, assetTypeFilter]);

  const assetCounts = useMemo(
    () => ({
      dataset: allAssetCards.filter((c) => c.card_type === "dataset").length,
      rule: allAssetCards.filter((c) => c.card_type === "rule").length,
      model: allAssetCards.filter((c) => c.card_type === "model").length,
    }),
    [allAssetCards],
  );

  const allReplays = useMemo(() => {
    const rows = (data?.packages || []).flatMap((pkg) =>
      (pkg.replay_runs || []).map((run) => ({
        pkgId: pkg.id,
        pkgVersion: pkg.package_version,
        run,
      })),
    );
    return rows.sort((a, b) => String(b.run.created_at || "").localeCompare(String(a.run.created_at || "")));
  }, [data?.packages]);

  const runtimeControls = data?.runtime_controls || [];
  const evidencePackages = data?.evidence_packages || [];

  const mainTabOptions = useMemo<ReadonlyArray<WbSegmentedOption<OpsTabKey>>>(
    () => [
      { value: "catalog", label: "能力与资产目录", count: summary.capabilities },
      { value: "releases", label: "版本发布与回放", count: summary.packages },
      {
        value: "monitoring",
        label: "运行监测与应急",
        count: summary.incidents,
        tone: summary.incidents > 0 ? "danger" : "neutral",
      },
      { value: "archive", label: "归档与控制态", count: evidencePackages.length },
    ],
    [evidencePackages.length, summary.capabilities, summary.incidents, summary.packages],
  );

  const catalogSubOptions = useMemo<ReadonlyArray<WbSegmentedOption<CatalogSubView>>>(
    () => [
      { value: "capabilities", label: "能力开放目录", count: summary.capabilities },
      { value: "assets", label: "资产说明卡", count: summary.cards },
    ],
    [summary.capabilities, summary.cards],
  );

  const assetFilterOptions = useMemo<ReadonlyArray<WbSegmentedOption<AssetTypeFilter>>>(
    () => [
      { value: "all", label: "全部", count: allAssetCards.length },
      { value: "dataset", label: "数据集", count: assetCounts.dataset },
      { value: "rule", label: "规则集", count: assetCounts.rule },
      { value: "model", label: "模型制品", count: assetCounts.model },
    ],
    [allAssetCards.length, assetCounts.dataset, assetCounts.model, assetCounts.rule],
  );

  function approvalDomain(): OperationsApprovalDomain | null {
    if (actor?.role === "researcher") return "research";
    if (actor?.role === "supervisor") return "psychology";
    if (actor?.role === "admin") return "security";
    return null;
  }

  function openReviewModal(
    pkg: OperationsGovernancePackage,
    mode: "review" | "approval",
    domain?: OperationsApprovalDomain,
  ) {
    setReviewModal({ pkg, mode, domain });
    setReviewDecision(mode === "review" ? "recommended" : "approved");
    setReviewEvidenceRef("");
    setReviewNote("");
    setModalError(null);
  }

  function openStateConfirmModal(
    pkg: OperationsGovernancePackage,
    action: StateConfirmModalState["action"],
  ) {
    setStateConfirmModal({ pkg, action });
    if (action === "release") {
      setStateReasonCode(
        pkg.target_environment === "local_synthetic" ? "LOCAL_SYNTHETIC_RELEASE_ONLY" : "",
      );
    } else {
      setStateReasonCode(CHANGE_REASON_PRESETS[action][0]?.code || "");
    }
    setModalError(null);
  }

  async function submitReviewOrApproval() {
    if (!reviewModal || busy) return;
    const trimmedRef = reviewEvidenceRef.trim();
    if (!trimmedRef) {
      setModalError({
        status: 400,
        code: "validation_error",
        requestId: "",
        message: "请填写真实的核验依据或证据引用编号。",
      });
      return;
    }
    if (trimmedRef.length > MAX_EVIDENCE_REF_LEN) {
      setModalError({
        status: 400,
        code: "validation_error",
        requestId: "",
        message: `证据引用编号长度不能超过 ${MAX_EVIDENCE_REF_LEN} 个字符。`,
      });
      return;
    }
    if (reviewModal.mode === "review") {
      const ok = await act(
        "已登记独立审核意见并刷新发布包状态。",
        () =>
          operationsGovernanceWorkbenchApi.reviewPackage(reviewModal.pkg.id, {
            decision: reviewDecision as "recommended" | "changes_requested",
            evidence_ref: trimmedRef,
            note: reviewNote.trim() || undefined,
          }),
        { inModal: true, refreshInspectorId: inspectPackageId === reviewModal.pkg.id ? reviewModal.pkg.id : undefined },
      );
      if (ok) setReviewModal(null);
      return;
    }
    if (reviewModal.domain) {
      const domainLabel = DOMAIN_LABELS[reviewModal.domain];
      const ok = await act(
        `已登记${domainLabel}结论并刷新发布包状态。`,
        () =>
          operationsGovernanceWorkbenchApi.approvePackage(reviewModal.pkg.id, {
            domain: reviewModal.domain!,
            decision: reviewDecision as "approved" | "rejected",
            evidence_ref: trimmedRef,
            note: reviewNote.trim() || undefined,
          }),
        { inModal: true, refreshInspectorId: inspectPackageId === reviewModal.pkg.id ? reviewModal.pkg.id : undefined },
      );
      if (ok) setReviewModal(null);
    }
  }

  async function submitStateConfirm() {
    if (!stateConfirmModal || busy) return;
    const { pkg, action } = stateConfirmModal;
    const reason = stateReasonCode.trim();
    const isProdRelease = action === "release" && pkg.target_environment === "production_candidate";

    if (!isProdRelease && !reason) {
      setModalError({
        status: 400,
        code: "validation_error",
        requestId: "",
        message: "请先选择或填写受控变更原因代码。",
      });
      return;
    }

    const envLabel = ENV_LABELS[pkg.target_environment] || pkg.target_environment;
    let ok = false;
    if (action === "release") {
      ok = await act(
        `已执行版本 ${pkg.package_version} 面向${envLabel}的发布切换。`,
        () =>
          operationsGovernanceWorkbenchApi.releasePackage(
            pkg.id,
            pkg.target_environment === "local_synthetic"
              ? { confirmation: "LOCAL_SYNTHETIC_RELEASE_ONLY" }
              : {},
          ),
        { inModal: true, refreshInspectorId: inspectPackageId === pkg.id ? pkg.id : undefined },
      );
    } else if (action === "pause") {
      ok = await act(
        `已将版本 ${pkg.package_version} 写入暂停治理标记，请核实跨模块运行开关与生效状态。`,
        () => operationsGovernanceWorkbenchApi.changePackageState(pkg.id, "pause", reason),
        { inModal: true, refreshInspectorId: inspectPackageId === pkg.id ? pkg.id : undefined },
      );
    } else if (action === "resume") {
      ok = await act(
        `已完成暂停后回放复核并恢复版本 ${pkg.package_version}（${envLabel}）。`,
        () => operationsGovernanceWorkbenchApi.changePackageState(pkg.id, "resume", reason),
        { inModal: true, refreshInspectorId: inspectPackageId === pkg.id ? pkg.id : undefined },
      );
    } else if (action === "retire") {
      ok = await act(
        `已将版本 ${pkg.package_version} 标记为退役归档。`,
        () => operationsGovernanceWorkbenchApi.changePackageState(pkg.id, "retire", reason),
        { inModal: true, refreshInspectorId: inspectPackageId === pkg.id ? pkg.id : undefined },
      );
    } else if (action === "rollback") {
      ok = await act(
        `已将本地模拟控制态回滚至版本 ${pkg.package_version}。`,
        () => operationsGovernanceWorkbenchApi.rollbackRuntime(pkg.id, reason),
        { inModal: true, refreshInspectorId: inspectPackageId === pkg.id ? pkg.id : undefined },
      );
    }
    if (ok) setStateConfirmModal(null);
  }

  const selectedIncidentCapTitle = capabilityTitleMap.get(incidentCapability) || incidentCapability;
  const incidentConfirmMatched =
    Boolean(selectedIncidentCapTitle) &&
    (incidentConfirmName.trim() === selectedIncidentCapTitle ||
      incidentConfirmName.trim() === incidentCapability);

  async function submitEmergencyIncident() {
    if (busy || !incidentCapability) return;
    const summaryCode = incidentSummaryCode.trim();
    const evidenceRef = incidentEvidenceRef.trim();
    if (!summaryCode || !evidenceRef) {
      setModalError({
        status: 400,
        code: "validation_error",
        requestId: "",
        message: "请完整填写事件摘要代码与证据引用编号。",
      });
      return;
    }
    if (!incidentConfirmMatched) {
      setModalError({
        status: 400,
        code: "validation_error",
        requestId: "",
        message: `请输入目标能力名称「${selectedIncidentCapTitle}」以完成防误触确认。`,
      });
      return;
    }
    const ok = await act(
      `已写入治理停用标记（disabled_by_incident）并登记能力「${selectedIncidentCapTitle}」应急事件，跨模块业务执行阻断需核实运行开关与发布状态，相关通知已排队。`,
      () =>
        operationsGovernanceWorkbenchApi.reportIncident({
          capability_id: incidentCapability,
          incident_type: incidentType,
          severity: incidentSeverity,
          summary_code: summaryCode,
          evidence_refs: [evidenceRef],
        }),
      { inModal: true },
    );
    if (ok) {
      setIncidentModalOpen(false);
      setIncidentSummaryCode("");
      setIncidentEvidenceRef("");
      setIncidentConfirmName("");
    }
  }

  function openPostmortemModal(incident: OperationsGovernanceIncident) {
    const existing = (incident.postmortem || {}) as {
      root_cause_code?: string;
      corrective_actions?: string[];
      evidence_refs?: string[];
    };
    setPostmortemIncident(incident);
    setPmRootCauseCode(typeof existing.root_cause_code === "string" ? existing.root_cause_code : "");
    setPmActionsText(
      Array.isArray(existing.corrective_actions) ? existing.corrective_actions.join("\n") : "",
    );
    setPmEvidenceText(
      Array.isArray(existing.evidence_refs) ? existing.evidence_refs.join("\n") : "",
    );
    setModalError(null);
  }

  async function submitPostmortem() {
    if (!postmortemIncident || busy) return;
    const rootCause = pmRootCauseCode.trim();
    const actions = pmActionsText
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
    const refs = pmEvidenceText
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
    if (!rootCause || !actions.length) {
      setModalError({
        status: 400,
        code: "validation_error",
        requestId: "",
        message: "请填写根因代码，并至少填写一条纠正措施（每行一条）。",
      });
      return;
    }
    const ok = await act(
      "已登记事件复盘记录（自动恢复保持关闭，需人工复核关闭事件）。",
      () =>
        operationsGovernanceWorkbenchApi.recordPostmortem(postmortemIncident.id, {
          root_cause_code: rootCause,
          corrective_actions: actions,
          evidence_refs: refs,
        }),
      { inModal: true },
    );
    if (ok) {
      setPostmortemIncident(null);
    }
  }

  function handleDownloadEvidencePackage(pkg: Record<string, unknown>, index: number) {
    const id = String(pkg.id || `ops-evidence-${index + 1}`);
    downloadTextFile(
      JSON.stringify(pkg, null, 2),
      `safehome_operations_evidence_${id}.json`,
      "application/json; charset=utf-8",
    );
    notify(`已下载脱敏运营核对包 JSON（${id}）。`, "success");
  }

  function renderPackageActions(item: OperationsGovernancePackage) {
    const domain = approvalDomain();
    const requiredDomains = REQUIRED_APPROVAL_DOMAINS[item.risk_level] || REQUIRED_APPROVAL_DOMAINS.high;
    const canApproveThisDomain = Boolean(domain && requiredDomains.includes(domain));
    const canPause = item.status === "active_local_synthetic" || item.status === "active_production";
    const canRetire = item.status === "paused" || item.status === "superseded";
    const canRollback =
      item.target_environment === "local_synthetic" &&
      (item.status === "superseded" || item.status === "paused");

    return (
      <div className="wbActionRow">
        <button
          type="button"
          className="wbGhostBtn wbCompactBtn"
          onClick={() => void openPackageInspector(item.id)}
        >
          查看详情
        </button>
        {["proposed", "changes_requested", "paused"].includes(item.status) ? (
          <button
            type="button"
            className="secondaryButton wbCompactBtn"
            disabled={busy}
            onClick={() =>
              void act(
                `已完成版本 ${item.package_version} 固定基准回放校验。`,
                () => operationsGovernanceWorkbenchApi.runReplay(item.id),
                { refreshInspectorId: inspectPackageId === item.id ? item.id : undefined },
              )
            }
          >
            运行回放校验
          </button>
        ) : null}
        {["proposed", "changes_requested"].includes(item.status) ? (
          <button
            type="button"
            className="primaryButton wbCompactBtn"
            disabled={busy}
            onClick={() =>
              void act(
                `版本 ${item.package_version} 已提交独立审核。`,
                () => operationsGovernanceWorkbenchApi.submitPackage(item.id),
                { refreshInspectorId: inspectPackageId === item.id ? item.id : undefined },
              )
            }
          >
            提交审核
          </button>
        ) : null}
        {item.status === "under_review" ? (
          <button
            type="button"
            className="secondaryButton wbCompactBtn"
            disabled={busy}
            onClick={() => openReviewModal(item, "review")}
          >
            登记审核意见
          </button>
        ) : null}
        {item.status === "under_review" && canApproveThisDomain && domain ? (
          <button
            type="button"
            className="wbTonalBtn wbCompactBtn"
            disabled={busy}
            onClick={() => openReviewModal(item, "approval", domain)}
          >
            登记{DOMAIN_LABELS[domain]}结论
          </button>
        ) : null}
        {item.status === "approved" && isAdmin ? (
          <button
            type="button"
            className="primaryButton wbCompactBtn"
            disabled={busy}
            onClick={() => openStateConfirmModal(item, "release")}
          >
            {releaseButtonLabel(item.target_environment)}
          </button>
        ) : null}
        {canPause && isAdmin ? (
          <button
            type="button"
            className="wbDangerOutlineBtn wbCompactBtn"
            disabled={busy}
            onClick={() => openStateConfirmModal(item, "pause")}
          >
            标记暂停
          </button>
        ) : null}
        {item.status === "paused" && isAdmin ? (
          <button
            type="button"
            className="primaryButton wbCompactBtn"
            disabled={busy}
            onClick={() => openStateConfirmModal(item, "resume")}
          >
            复核后恢复
          </button>
        ) : null}
        {canRollback && isAdmin ? (
          <button
            type="button"
            className="secondaryButton wbCompactBtn"
            disabled={busy}
            onClick={() => openStateConfirmModal(item, "rollback")}
          >
            回滚到此版本
          </button>
        ) : null}
        {canRetire && isAdmin ? (
          <button
            type="button"
            className="wbGhostBtn wbCompactBtn"
            disabled={busy}
            onClick={() => openStateConfirmModal(item, "retire")}
          >
            退役归档
          </button>
        ) : null}
      </div>
    );
  }

  return (
    <section
      className="dashboardShell operationsGovernance governanceDesk wbBenchStack"
      aria-label="内容、数据与模型运营治理"
    >
      <PageHeader className="dashboardHeader operationsHeader">
        <div>
          <h1>内容、数据与模型运营治理</h1>
          <p className="summary">
            管理能力目录、资产说明卡、不可变发布包回放与分权审批，以及聚合监测与事件停用台账。
          </p>
        </div>
        <div className="dashboardActions">
          <AppLink className="secondaryButton" to="/dashboard">
            返回总览
          </AppLink>
          <button
            type="button"
            className="secondaryButton"
            disabled={busy || loading}
            onClick={() => {
              setConflictBanner(null);
              void load(false);
            }}
          >
            {loading ? "同步中…" : "刷新"}
          </button>
          <span className="wbPill wbPill--warn">
            {data?.production_release_approved ? "生产发布已核准" : "生产发布未核准"}
          </span>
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

      {loadError ? (
        <section className="wbPane wbBenchPane" role="alert" aria-label="工作台加载异常">
          <div className="wbDetailStack">
            <strong>
              {loadError.status === 401
                ? "登录状态已失效（401）"
                : loadError.status === 403
                  ? "权限边界提示（403）"
                  : "运营治理数据读取失败"}
            </strong>
            <p className="wbMutedNote">
              {loadError.message}
              {loadError.requestId ? `（请求编号：${loadError.requestId}）` : ""}
            </p>
            <div className="wbActionRow">
              {loadError.status === 401 ? (
                <AppLink className="primaryButton" to="/login">
                  前往重新登录
                </AppLink>
              ) : loadError.status === 403 ? (
                <AppLink className="secondaryButton" to="/dashboard">
                  返回工作台总览
                </AppLink>
              ) : (
                <button
                  type="button"
                  className="primaryButton wbAutoBtn"
                  disabled={loading}
                  onClick={() => void load(false)}
                >
                  重新加载
                </button>
              )}
            </div>
          </div>
        </section>
      ) : null}

      {conflictBanner ? (
        <section className="wbConflictBanner" role="alert" aria-label="版本状态冲突提示">
          <div>
            <strong>检测到并发状态变更或门禁冲突（409）</strong>
            <div>
              {conflictBanner.message}
              {conflictBanner.code ? `（错误码：${conflictBanner.code}）` : ""}
              {conflictBanner.requestId ? ` 请求编号：${conflictBanner.requestId}` : ""}
            </div>
          </div>
          <div className="wbActionRow">
            <button
              type="button"
              className="primaryButton wbCompactBtn"
              disabled={loading || busy}
              onClick={() => void handleConflictReload()}
            >
              重新加载最新状态
            </button>
            <button
              type="button"
              className="wbGhostBtn wbCompactBtn"
              onClick={() => setConflictBanner(null)}
            >
              关闭提示
            </button>
          </div>
        </section>
      ) : null}

      <div className="wbKpiStrip wbKpiStrip--4" aria-label="运营治理摘要">
        <WbKpiCard
          label="能力模块"
          value={summary.capabilities}
          meta="点击检索能力开放目录"
          tone="teal"
          active={activeTab === "catalog" && catalogView === "capabilities"}
          onClick={() => {
            setCatalogView("capabilities");
            setActiveTab("catalog");
          }}
        />
        <WbKpiCard
          label="受管接口操作"
          value={summary.operations}
          meta="绑定角色边界与版本回滚"
          tone="default"
          onClick={() => {
            setCatalogView("capabilities");
            setActiveTab("catalog");
          }}
        />
        <WbKpiCard
          label="资产说明卡"
          value={summary.cards}
          meta={`数据集 ${assetCounts.dataset} / 规则 ${assetCounts.rule} / 模型 ${assetCounts.model}`}
          tone="default"
          active={activeTab === "catalog" && catalogView === "assets"}
          onClick={() => {
            setCatalogView("assets");
            setActiveTab("catalog");
          }}
        />
        <WbKpiCard
          label="待处置事件"
          value={summary.incidents}
          badge={summary.disabledControls > 0 ? `停用标记 ${summary.disabledControls}` : undefined}
          meta="事件停用标记与人工复盘"
          tone={summary.incidents > 0 ? "danger" : "teal"}
          active={activeTab === "monitoring"}
          onClick={() => setActiveTab("monitoring")}
        />
      </div>

      <div className="wbToolbar wbToolbar--split">
        <WbSegmentedTabs
          options={mainTabOptions}
          value={activeTab}
          onChange={setActiveTab}
          ariaLabel="运营治理工作台页签"
          layoutId="ops-gov-main-tabs"
        />
        <span className="wbPill wbPill--neutral">
          {crossModuleUnverified
            ? "控制态作用域：仅治理控制表（跨模块阻断待核实）"
            : "生产自动放行：关闭"}
        </span>
      </div>

      {activeTab === "catalog" ? (
        <section className="wbPane wbBenchPane" aria-label="能力与资产目录">
          <div className="wbPaneHeader">
            <div>
              <h2>
                {catalogView === "capabilities"
                  ? "能力开放目录与责任归属"
                  : "数据、规则与模型资产说明卡"}
              </h2>
              <p className="rdScopeFootnote wbTabular">
                {catalogView === "capabilities"
                  ? `当前筛选 ${filteredCapabilities.length} 项（共 ${summary.capabilities} 项能力，${summary.operations} 项接口操作）`
                  : `当前筛选 ${filteredAssetCards.length} 张（共 ${summary.cards} 张治理说明卡）`}
              </p>
            </div>
            <WbSegmentedTabs
              options={catalogSubOptions}
              value={catalogView}
              onChange={setCatalogView}
              ariaLabel="目录子视图切换"
              layoutId="ops-gov-catalog-sub"
              compact
            />
          </div>

          {catalogView === "capabilities" ? (
            <>
              <div className="wbToolbar wbToolbar--split">
                <div className="wbToolbarGroup">
                  <div className="wbSearchBox">
                    <input
                      ref={capSearchRef}
                      type="search"
                      aria-label="搜索能力名称、编号或用途"
                      value={capQuery}
                      placeholder="按 / 聚焦搜索能力名称、编号或用途"
                      onChange={(event) => setCapQuery(event.target.value)}
                    />
                    {capQuery ? (
                      <button
                        type="button"
                        className="wbSearchClear"
                        aria-label="清空搜索"
                        onClick={() => setCapQuery("")}
                      >
                        ×
                      </button>
                    ) : null}
                  </div>
                  <select
                    className="wbSelect"
                    aria-label="按敏感度筛选"
                    value={capSensitivity}
                    onChange={(event) => setCapSensitivity(event.target.value)}
                  >
                    <option value="all">全部敏感度</option>
                    <option value="high">高敏感</option>
                    <option value="moderate_or_low">中低敏感</option>
                  </select>
                  <select
                    className="wbSelect"
                    aria-label="按责任域筛选"
                    value={capOwner}
                    onChange={(event) => setCapOwner(event.target.value)}
                  >
                    <option value="all">全部责任角色</option>
                    {Object.entries(OWNER_ROLE_LABELS).map(([key, label]) => (
                      <option key={key} value={key}>
                        {label}
                      </option>
                    ))}
                  </select>
                </div>
                {capQuery || capSensitivity !== "all" || capOwner !== "all" ? (
                  <button
                    type="button"
                    className="wbGhostBtn"
                    onClick={() => {
                      setCapQuery("");
                      setCapSensitivity("all");
                      setCapOwner("all");
                    }}
                  >
                    重置筛选
                  </button>
                ) : null}
              </div>

              {pagedCapabilities.length ? (
                <div className="wbTableScroll">
                  <table className="wbMiniTable wbCapabilityTable">
                    <thead>
                      <tr>
                        <th className="wbCapColTitle">能力模块</th>
                        <th className="wbCapColSens">敏感度</th>
                        <th className="wbCapColRoles">开放角色</th>
                        <th className="wbCapColOwner">责任角色与指派状态</th>
                        <th className="wbNumCol">受管操作</th>
                        <th>明细</th>
                      </tr>
                    </thead>
                    <tbody>
                      {pagedCapabilities.map((item) => {
                        const titleZh = resolveCapabilityTitle(item);
                        const sens = SENSITIVITY_LABELS[item.data.sensitivity] || {
                          label: item.data.sensitivity,
                          pill: "wbPill wbPill--neutral",
                        };
                        const rolesZh = formatRoleScope(item.open_roles);
                        const ownerZh = OWNER_ROLE_LABELS[item.owner.accountable_role] || item.owner.accountable_role;
                        const ownerStatusZh =
                          NAMED_OWNER_STATUS_LABELS[item.owner.named_owner_status] ||
                          item.owner.named_owner_status;
                        const isExpanded = expandedCapId === item.id;
                        return (
                          <Fragment key={item.id}>
                            <tr>
                              <td className="wbCapColTitle">
                                <strong className="wbCapTitleText">{titleZh}</strong>
                                <div className="wbMuted wbMono">{item.id}</div>
                              </td>
                              <td className="wbCapColSens wbNoWrap">
                                <span className={sens.pill}>{sens.label}</span>
                              </td>
                              <td className="wbCapColRoles">
                                <div className="wbPillGroup">
                                  {rolesZh.map((roleLabel) => (
                                    <span key={roleLabel} className="wbPill wbPill--neutral">
                                      {roleLabel}
                                    </span>
                                  ))}
                                </div>
                              </td>
                              <td className="wbCapColOwner">
                                <div>{ownerZh}</div>
                                <div className="wbMuted">{ownerStatusZh}</div>
                              </td>
                              <td className="wbNumCol wbNoWrap">{item.operation_ids.length} 项</td>
                              <td className="wbNoWrap">
                                <button
                                  type="button"
                                  className="wbGhostBtn wbCompactBtn"
                                  aria-expanded={isExpanded}
                                  onClick={() => setExpandedCapId(isExpanded ? null : item.id)}
                                >
                                  {isExpanded ? "收起" : "展开明细"}
                                </button>
                              </td>
                            </tr>
                            {isExpanded ? (
                              <tr className="wbExpandedRow">
                                <td colSpan={6}>
                                  <div className="wbDetailStack">
                                    <p className="rdScopeFootnote">
                                      <strong>适用边界：</strong>
                                      {item.intended_use}
                                    </p>
                                    <div className="wbSubheaderMeta">
                                      <span>回滚方式：{item.rollback || "按版本发布包原子回滚"}</span>
                                      <span>
                                        关联开关：
                                        {item.feature_flags.length ? item.feature_flags.join("、") : "默认基线"}
                                      </span>
                                    </div>
                                    {item.operation_ids.length ? (
                                      <div>
                                        <span className="wbMuted">受管操作清单（{item.operation_ids.length} 项）：</span>
                                        <ul className="wbMonoList" style={{ marginTop: 6 }}>
                                          {item.operation_ids.slice(0, 12).map((opId) => (
                                            <li key={opId}>{opId}</li>
                                          ))}
                                          {item.operation_ids.length > 12 ? (
                                            <li>其余 {item.operation_ids.length - 12} 项操作已省略显示</li>
                                          ) : null}
                                        </ul>
                                      </div>
                                    ) : null}
                                  </div>
                                </td>
                              </tr>
                            ) : null}
                          </Fragment>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="wbEmptyPane wbEmptyPane--compact">
                  <strong>未找到匹配的能力模块</strong>
                  <p>可调整敏感度、责任角色或关键词重新检索。</p>
                </div>
              )}

              <WbPaginationBar
                page={safeCapPage}
                pageSize={CAP_PAGE_SIZE}
                total={filteredCapabilities.length}
                onPageChange={(nextPage) => setCapPage(nextPage)}
                summaryLabel="能力开放目录"
              />
            </>
          ) : (
            <>
              <div className="wbToolbar wbToolbar--split">
                <WbSegmentedTabs
                  options={assetFilterOptions}
                  value={assetTypeFilter}
                  onChange={setAssetTypeFilter}
                  ariaLabel="按资产类型筛选"
                  layoutId="ops-gov-asset-filter"
                  compact
                />
                <div className="wbSearchBox">
                  <input
                    ref={assetSearchRef}
                    type="search"
                    aria-label="搜索资产卡名称或编号"
                    value={assetQuery}
                    placeholder="按 / 聚焦搜索资产说明卡名称或编号"
                    onChange={(event) => setAssetQuery(event.target.value)}
                  />
                  {assetQuery ? (
                    <button
                      type="button"
                      className="wbSearchClear"
                      aria-label="清空搜索"
                      onClick={() => setAssetQuery("")}
                    >
                      ×
                    </button>
                  ) : null}
                </div>
              </div>

              {filteredAssetCards.length ? (
                <div className="wbBenchCardGrid">
                  {filteredAssetCards.map((card) => {
                    const statusMeta = ASSET_STATUS_META[card.current_status] || {
                      label: card.current_status,
                      pill: "wbPill wbPill--neutral",
                    };
                    return (
                      <article key={card.id} className="wbBenchSubCard">
                        <div className="wbBenchSubCardTop">
                          <div>
                            <h3>{ASSET_CARD_TITLES[card.id] || card.id}</h3>
                            <span className="wbMuted wbMono">{card.id}</span>
                          </div>
                          <div className="wbPillGroup">
                            <span className="wbPill wbPill--neutral">
                              {ASSET_TYPE_LABELS[card.card_type] || card.card_type}
                            </span>
                            <span className={statusMeta.pill}>{statusMeta.label}</span>
                          </div>
                        </div>
                        {card.source?.context ? (
                          <p className="rdScopeFootnote">用途场景：{card.source.context}</p>
                        ) : null}
                        <details className="wbSourceDetails">
                          <summary>查看适用禁区、失效模式与停用条件</summary>
                          <div className="wbDetailStack">
                            {card.license?.name ? (
                              <p className="rdScopeFootnote">
                                <strong>许可与来源：</strong>
                                {card.license.name}
                              </p>
                            ) : null}
                            {card.out_of_domain?.length ? (
                              <p className="rdScopeFootnote">
                                <strong>禁用域外场景：</strong>
                                {card.out_of_domain.join("、")}
                              </p>
                            ) : null}
                            {card.failure_modes?.length ? (
                              <p className="rdScopeFootnote">
                                <strong>典型失效模式：</strong>
                                {card.failure_modes.join("、")}
                              </p>
                            ) : null}
                            {card.disable_criteria?.length ? (
                              <p className="rdScopeFootnote">
                                <strong>停用触发条件：</strong>
                                {card.disable_criteria.join("、")}
                              </p>
                            ) : null}
                          </div>
                        </details>
                      </article>
                    );
                  })}
                </div>
              ) : (
                <div className="wbEmptyPane wbEmptyPane--compact">
                  <strong>未找到匹配的资产说明卡</strong>
                  <p>可切换资产分类或清空关键词重新查看。</p>
                </div>
              )}
            </>
          )}
        </section>
      ) : null}

      {activeTab === "releases" ? (
        <div className="wbBenchTwoCol">
          <section className="wbPane wbBenchPane" aria-labelledby="package-title">
            <div className="wbPaneHeader">
              <div>
                <h2 id="package-title">版本发布包管理</h2>
                <p className="rdScopeFootnote">按序完成固定合成回放、独立审核、分领域批准与受控发布</p>
              </div>
            </div>

            <div className="wbInlineFormRow">
              <label className="wbFormField wbInlineGrow">
                <span>版本号</span>
                <input
                  value={packageVersion}
                  disabled={busy}
                  onChange={(event) => setPackageVersion(event.target.value)}
                  placeholder="例如 ops-2026-12-14-v1"
                />
              </label>
              <label className="wbFormField">
                <span>风险分级</span>
                <select
                  value={riskLevel}
                  disabled={busy}
                  onChange={(event) => setRiskLevel(event.target.value as OperationsRiskLevel)}
                >
                  <option value="low">低风险（心理批准）</option>
                  <option value="medium">中风险（心理 + 安全批准）</option>
                  <option value="high">高风险（研究 + 心理 + 安全批准）</option>
                </select>
              </label>
              <label className="wbFormField">
                <span>目标环境</span>
                <select
                  value={targetEnvironment}
                  disabled={busy}
                  onChange={(event) =>
                    setTargetEnvironment(event.target.value as OperationsTargetEnvironment)
                  }
                >
                  <option value="local_synthetic">本地模拟环境</option>
                  <option value="production_candidate">正式候选环境</option>
                </select>
              </label>
              <button
                type="button"
                className="primaryButton wbAutoBtn"
                disabled={busy || !packageVersion.trim()}
                onClick={() =>
                  void act(`已创建不可变版本发布包 ${packageVersion.trim()}。`, () =>
                    operationsGovernanceWorkbenchApi.createPackage({
                      package_version: packageVersion.trim(),
                      risk_level: riskLevel,
                      target_environment: targetEnvironment,
                    }),
                  )
                }
              >
                创建发布包
              </button>
            </div>

            {data?.packages.length ? (
              <div className="wbRunHistoryList">
                {data.packages.map((item) => {
                  const latestApprovals = latestDomainApprovals(item.approvals);
                  const requiredDomains =
                    REQUIRED_APPROVAL_DOMAINS[item.risk_level] || REQUIRED_APPROVAL_DOMAINS.high;
                  const latestReplay = item.replay_runs?.[0] || null;
                  const latestReplayMeta = latestReplay
                    ? REPLAY_STATUS_META[latestReplay.status] || {
                        label: latestReplay.status,
                        pill: latestReplay.high_severity_regressions
                          ? "wbPill wbPill--danger"
                          : "wbPill wbPill--teal",
                      }
                    : null;

                  return (
                    <article key={item.id} className="wbBenchSubCard">
                      <div className="wbBenchSubCardTop">
                        <div>
                          <h3 className="wbMono">{item.package_version}</h3>
                          <span className="wbMuted wbTabular">
                            {item.artifact_count} 个制品 | 摘要 <code className="wbMono">{shortHash(item.manifest_hash)}</code>
                          </span>
                        </div>
                        <span
                          className={
                            item.status === "active_local_synthetic" ||
                            item.status === "active_production" ||
                            item.status === "approved"
                              ? "wbPill wbPill--teal"
                              : item.status === "paused" || item.status === "changes_requested"
                                ? "wbPill wbPill--danger"
                                : item.status === "retired"
                                  ? "wbPill wbPill--neutral"
                                  : "wbPill wbPill--warn"
                          }
                        >
                          {STATUS_LABELS[item.status] || item.status}
                        </span>
                      </div>
                      <div className="wbSubheaderMeta">
                        <span>{RISK_LABELS[item.risk_level] || item.risk_level}</span>
                        <span>目标：{ENV_LABELS[item.target_environment] || item.target_environment}</span>
                        <span>回放记录：{item.replay_runs?.length || 0} 次</span>
                        {latestReplay && latestReplayMeta ? (
                          <span className={latestReplayMeta.pill}>
                            最近回放：{latestReplay.metrics?.passed ?? "—"}/{latestReplay.metrics?.total ?? "—"}
                          </span>
                        ) : (
                          <span className="wbMuted">尚未运行回放</span>
                        )}
                      </div>
                      <div className="wbPillGroup" aria-label="必需领域批准状态">
                        {requiredDomains.map((domain) => {
                          const record = latestApprovals[domain];
                          const pillClass =
                            record?.decision === "approved"
                              ? "wbPill wbPill--teal"
                              : record?.decision === "rejected"
                                ? "wbPill wbPill--danger"
                                : "wbPill wbPill--neutral";
                          const stateText =
                            record?.decision === "approved"
                              ? "已批准"
                              : record?.decision === "rejected"
                                ? "已退回"
                                : "待批准";
                          return (
                            <span key={domain} className={pillClass}>
                              {DOMAIN_LABELS[domain]}：{stateText}
                            </span>
                          );
                        })}
                      </div>
                      {renderPackageActions(item)}
                    </article>
                  );
                })}
              </div>
            ) : (
              <div className="wbEmptyPane wbEmptyPane--compact">
                <strong>暂无版本发布包</strong>
                <p>填写版本号并创建发布包后，按固定回放、独立审核与分权批准流程推进。</p>
              </div>
            )}
          </section>

          <section className="wbPane wbBenchPane" aria-labelledby="replay-title">
            <div className="wbPaneHeader">
              <div>
                <h2 id="replay-title">基线回放校验结果</h2>
                <p className="rdScopeFootnote">使用各发布包自身制品与不含真实参与者数据的合成固定用例集</p>
              </div>
              <span className="wbMuted wbTabular">累计 {allReplays.length} 次回放</span>
            </div>

            {allReplays.length ? (
              <div className="wbRunHistoryList">
                {allReplays.map(({ pkgVersion, run }) => {
                  const statusMeta = REPLAY_STATUS_META[run.status] || {
                    label: run.status,
                    pill: run.high_severity_regressions ? "wbPill wbPill--danger" : "wbPill wbPill--teal",
                  };
                  return (
                    <article key={run.id} className="wbBenchSubCard">
                      <div className="wbBenchSubCardTop">
                        <div>
                          <h3 className="wbMono">{pkgVersion}</h3>
                          <span className="wbMuted wbTabular">{formatTime(run.created_at)}</span>
                        </div>
                        <span className={statusMeta.pill}>{statusMeta.label}</span>
                      </div>
                      <div className="wbSubheaderMeta wbTabular">
                        <span>
                          通过用例：{run.metrics?.passed ?? "—"} / {run.metrics?.total ?? "—"}
                        </span>
                        <span>高严重度回归：{run.high_severity_regressions} 项</span>
                        <span>文案差异：{run.wording_diff_count} 处</span>
                      </div>
                      <details className="wbSourceDetails">
                        <summary>展开回放摘要与基线指纹</summary>
                        <div className="wbDetailStack">
                          <span className="wbMuted wbMono">回放编号：{run.id}</span>
                          <span className="wbMuted wbMono">套件版本：{run.suite_version}</span>
                          <span className="wbMuted wbMono">快照哈希：{shortHash(run.snapshot_hash)}</span>
                          <span className="rdScopeFootnote">
                            数据隐私核验：
                            {run.contains_real_data === true
                              ? "检测到真实数据标记（异常）"
                              : "合成固定回放集，不含真实参与者数据"}
                          </span>
                        </div>
                      </details>
                    </article>
                  );
                })}
              </div>
            ) : (
              <div className="wbEmptyPane wbEmptyPane--compact">
                <strong>暂无基线回放记录</strong>
                <p>在左侧对发布包点击「运行回放校验」，此处将展示通过率、高严重度回归数与文案差异。</p>
              </div>
            )}
          </section>
        </div>
      ) : null}

      {activeTab === "monitoring" ? (
        <div className="wbBenchTwoCol">
          <section className="wbPane wbBenchPane" aria-labelledby="drift-title">
            <div className="wbPaneHeader">
              <div>
                <h2 id="drift-title">聚合运行监测</h2>
                <p className="rdScopeFootnote">按时间窗口统计去标识聚合信号，仅触发人工复核</p>
              </div>
              <div className="wbActionRow">
                <select
                  className="wbSelect"
                  aria-label="监测统计窗口"
                  value={monitorWindowDays}
                  disabled={busy}
                  onChange={(event) => setMonitorWindowDays(Number(event.target.value) || 30)}
                >
                  <option value={7}>近 7 天</option>
                  <option value={30}>近 30 天</option>
                  <option value={90}>近 90 天</option>
                </select>
                <select
                  className="wbSelect"
                  aria-label="监测环境"
                  value={monitorEnv}
                  disabled={busy}
                  onChange={(event) =>
                    setMonitorEnv(event.target.value as OperationsMonitorEnvironment)
                  }
                >
                  <option value="local_synthetic">本地模拟环境</option>
                  <option value="test_cloud">测试云环境</option>
                  <option value="production_observation">正式观测环境</option>
                </select>
                <button
                  type="button"
                  className="secondaryButton wbAutoBtn"
                  disabled={busy}
                  onClick={() =>
                    void act(`已采集近 ${monitorWindowDays} 天聚合运行监测快照。`, () =>
                      operationsGovernanceWorkbenchApi.createMonitorSnapshot({
                        environment: monitorEnv,
                        window_days: monitorWindowDays,
                      }),
                    )
                  }
                >
                  采集聚合快照
                </button>
              </div>
            </div>

            {data?.monitor_snapshots.length ? (
              <div className="wbRunHistoryList">
                {data.monitor_snapshots.slice(0, 6).map((snap) => (
                  <article key={snap.id} className="wbBenchSubCard">
                    <div className="wbBenchSubCardTop">
                      <div>
                        <h3>
                          {ENV_LABELS[snap.environment] || snap.environment}（近 {snap.window_days} 天）
                        </h3>
                        <span className="wbMuted wbTabular">{formatTime(snap.created_at)}</span>
                      </div>
                      <span className={snap.review_required ? "wbPill wbPill--warn" : "wbPill wbPill--teal"}>
                        {snap.review_required ? "触发人工复核提醒" : "聚合指标平稳"}
                      </span>
                    </div>
                    {snap.drift_signals.length ? (
                      <div className="wbDetailStack">
                        {snap.drift_signals.map((sig, idx) => (
                          <div key={`${sig.metric}-${idx}`} className="wbCheckListRow">
                            <span>
                              <strong>{DRIFT_METRIC_LABELS[sig.metric] || sig.metric}</strong>
                              <span className="wbMuted">
                                （{sig.direction === "below" ? "低于阈值" : "高于阈值"}）
                              </span>
                            </span>
                            <span className="wbPill wbPill--warn wbTabular">
                              当前 {formatRatio(sig.value)} / 阈值 {formatRatio(sig.threshold)}
                            </span>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <p className="rdScopeFootnote">当前窗口内无超过预警阈值的聚合波动指标。</p>
                    )}
                  </article>
                ))}
              </div>
            ) : (
              <div className="wbEmptyPane wbEmptyPane--compact">
                <strong>尚未采集聚合运行监测快照</strong>
                <p>选择统计窗口后点击「采集聚合快照」，生成去标识聚合运营基线。</p>
              </div>
            )}
          </section>

          <section className="wbPane wbBenchPane" aria-labelledby="incident-title">
            <div className="wbPaneHeader">
              <div>
                <h2 id="incident-title">应急停用标记与事件台账</h2>
                <p className="rdScopeFootnote">登记 9 类运营事件、记录人工复盘并追踪责任角色通知队列</p>
              </div>
              <button
                type="button"
                className="wbDangerOutlineBtn wbAutoBtn"
                disabled={busy || !data?.registry.capabilities.length}
                onClick={() => {
                  setIncidentSummaryCode("");
                  setIncidentEvidenceRef("");
                  setIncidentConfirmName("");
                  setModalError(null);
                  setIncidentModalOpen(true);
                }}
              >
                登记应急事件
              </button>
            </div>

            {crossModuleUnverified ? (
              <div className="wbConflictBanner" role="status">
                <strong>治理停用边界说明</strong>
                <span>
                  事件登记仅写入治理停用标记（<code className="wbMono">disabled_by_incident</code>）并阻止发布、恢复与回滚覆盖；跨模块业务执行阻断尚未自动接通，实际停用效果请同步核实运行开关与发布状态。
                </span>
              </div>
            ) : null}

            {data?.incidents.length ? (
              <div className="wbRunHistoryList">
                {data.incidents.map((item) => {
                  const statusInfo = INCIDENT_STATUS_LABELS[item.status] || {
                    label: item.status,
                    pill: "wbPill wbPill--warn",
                  };
                  const capTitle = capabilityTitleMap.get(item.capability_id) || item.capability_id;
                  const typeLabel =
                    INCIDENT_LABELS[item.incident_type as OperationsIncidentType] || item.incident_type;
                  const postmortemData = (item.postmortem || {}) as {
                    root_cause_code?: string;
                    corrective_actions?: string[];
                  };
                  return (
                    <article key={item.id} className="wbBenchSubCard">
                      <div className="wbBenchSubCardTop">
                        <div>
                          <h3>{typeLabel}</h3>
                          <span className="wbMuted">
                            涉及能力：{capTitle}（<code className="wbMono">{item.capability_id}</code>）
                          </span>
                        </div>
                        <div className="wbPillGroup">
                          <span className="wbPill wbPill--danger">
                            {item.severity === "critical" ? "严重阻断" : "高危"}
                          </span>
                          <span className={statusInfo.pill}>{statusInfo.label}</span>
                        </div>
                      </div>
                      <div className="wbSubheaderMeta wbTabular">
                        <span>登记时间：{formatTime(item.reported_at)}</span>
                        <span>保全摘要：<code className="wbMono">{shortHash(item.evidence_hold_hash)}</code></span>
                        <span>通知队列：{item.notifications.length} 条</span>
                      </div>
                      <p className="rdScopeFootnote">事件摘要代码：{item.summary_code}</p>

                      {postmortemData.root_cause_code ? (
                        <div className="wbReadonlyNotice">
                          <strong>已登记复盘</strong>（{formatTime(item.postmortem_at)}）：根因代码{" "}
                          <code className="wbMono">{postmortemData.root_cause_code}</code>
                          {Array.isArray(postmortemData.corrective_actions) &&
                          postmortemData.corrective_actions.length ? (
                            <div className="wbMuted" style={{ marginTop: 4 }}>
                              纠正措施：{postmortemData.corrective_actions.join("；")}
                            </div>
                          ) : null}
                        </div>
                      ) : null}

                      <div className="wbActionRow">
                        {canPostmortemOrEvidence && item.status !== "closed" ? (
                          <button
                            type="button"
                            className="secondaryButton wbCompactBtn"
                            disabled={busy}
                            onClick={() => openPostmortemModal(item)}
                          >
                            {postmortemData.root_cause_code ? "补充事件复盘" : "登记事件复盘"}
                          </button>
                        ) : null}
                      </div>

                      {item.notifications.length ? (
                        <details className="wbSourceDetails">
                          <summary>展开责任角色通知队列（{item.notifications.length} 条）</summary>
                          <div className="wbDetailStack" style={{ marginTop: 8 }}>
                            {item.notifications.map((notice) => {
                              const nMeta = NOTIFICATION_STATUS_META[notice.status] || {
                                label: notice.status,
                                pill: "wbPill wbPill--neutral",
                              };
                              return (
                                <div key={notice.id} className="wbCheckListRow">
                                  <span>
                                    <strong>
                                      {RECIPIENT_ROLE_LABELS[notice.recipient_role] || notice.recipient_role}
                                    </strong>{" "}
                                    <span className={nMeta.pill}>{nMeta.label}</span>{" "}
                                    <span className="wbMuted wbTabular">
                                      尝试 {notice.attempt_count} 次
                                      {notice.last_error_code ? `（上次失败：${notice.last_error_code}）` : ""}
                                    </span>
                                  </span>
                                  {isAdmin && notice.status !== "dispatched" ? (
                                    <div className="wbActionRow">
                                      <button
                                        type="button"
                                        className="wbTonalBtn wbCompactBtn"
                                        disabled={busy}
                                        onClick={() =>
                                          void act("已标记该事件通知为已派发。", () =>
                                            operationsGovernanceWorkbenchApi.updateIncidentNotification(
                                              item.id,
                                              notice.id,
                                              "dispatch",
                                            ),
                                          )
                                        }
                                      >
                                        标记已派发
                                      </button>
                                      <button
                                        type="button"
                                        className="wbGhostBtn wbCompactBtn"
                                        disabled={busy}
                                        onClick={() =>
                                          void act("已登记通知派发失败并进入重试队列。", () =>
                                            operationsGovernanceWorkbenchApi.updateIncidentNotification(
                                              item.id,
                                              notice.id,
                                              "fail",
                                              "manual_delivery_retry_required",
                                            ),
                                          )
                                        }
                                      >
                                        登记失败重试
                                      </button>
                                    </div>
                                  ) : null}
                                </div>
                              );
                            })}
                          </div>
                        </details>
                      ) : null}
                    </article>
                  );
                })}
              </div>
            ) : (
              <div className="wbEmptyPane wbEmptyPane--compact">
                <strong>当前没有未关闭的运营事件</strong>
                <p>发现越权访问、数据暴露或内容误投递等风险时，可登记事件并写入治理停用标记。</p>
              </div>
            )}
          </section>
        </div>
      ) : null}

      {activeTab === "archive" ? (
        <div className="wbBenchTwoCol">
          <section className="wbPane wbBenchPane" aria-label="受控能力控制态表">
            <div className="wbPaneHeader">
              <div>
                <h2>治理控制态记录（{runtimeControls.length} 项）</h2>
                <p className="rdScopeFootnote">展示发布包切换与事件停用写入的治理控制标记及版本号</p>
              </div>
            </div>

            {crossModuleUnverified ? (
              <div className="wbReadonlyNotice">
                控制态作用域：<code className="wbMono">operations_runtime_controls</code>。治理标记可阻止未经解禁的发布或回滚覆盖，跨模块业务阻断需同步核实对应运行开关。
              </div>
            ) : null}

            {runtimeControls.length ? (
              <div className="wbTableScroll">
                <table className="wbMiniTable">
                  <thead>
                    <tr>
                      <th>能力模块</th>
                      <th>治理控制标记</th>
                      <th>版本与原因</th>
                      <th>更新时间</th>
                    </tr>
                  </thead>
                  <tbody>
                    {runtimeControls.map((ctrl, idx) => {
                      const capId = String(ctrl.capability_id || `ctrl-${idx}`);
                      const stateKey = String(ctrl.state || "");
                      const stateMeta = RUNTIME_STATE_META[stateKey] || {
                        label: stateKey || "受控运行",
                        pill: "wbPill wbPill--neutral",
                      };
                      return (
                        <tr key={capId}>
                          <td>
                            <strong>{capabilityTitleMap.get(capId) || capId}</strong>
                            <div className="wbMuted wbMono">{capId}</div>
                          </td>
                          <td className="wbNoWrap">
                            <span className={stateMeta.pill}>{stateMeta.label}</span>
                          </td>
                          <td>
                            <div className="wbTabular">v{String(ctrl.version ?? 1)}</div>
                            <div className="wbMuted wbMono">{String(ctrl.reason_code || "—")}</div>
                          </td>
                          <td className="wbTabular wbNoWrap">{formatTime(String(ctrl.changed_at || ""))}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="wbEmptyPane wbEmptyPane--compact">
                <strong>当前无覆盖记录，全部能力处于默认基线</strong>
                <p>执行发布包切换、暂停或应急事件登记后，对应控制态记录将在此展示。</p>
              </div>
            )}
          </section>

          <section className="wbPane wbBenchPane" aria-label="上线前核对归档包">
            <div className="wbPaneHeader">
              <div>
                <h2>上线前核对包归档</h2>
                <p className="rdScopeFootnote">汇总发布包、回放与未关闭事件计数，供外部治理签署核验</p>
              </div>
              {canPostmortemOrEvidence ? (
                <button
                  type="button"
                  className="primaryButton wbAutoBtn"
                  disabled={busy}
                  onClick={() =>
                    void act("已生成运营治理核对归档包，可下载脱敏 JSON。", () =>
                      operationsGovernanceWorkbenchApi.createEvidencePackage(),
                    )
                  }
                >
                  {busy ? "打包中…" : "生成发布核对包"}
                </button>
              ) : null}
            </div>

            {evidencePackages.length ? (
              <div className="wbRunHistoryList">
                {evidencePackages.map((pkg, idx) => {
                  const body =
                    pkg.package && typeof pkg.package === "object"
                      ? (pkg.package as Record<string, unknown>)
                      : pkg;
                  return (
                    <article key={String(pkg.id || idx)} className="wbBenchSubCard">
                      <div className="wbBenchSubCardTop">
                        <div>
                          <h3 className="wbMono">{String(pkg.id || `核对包 #${idx + 1}`)}</h3>
                          <span className="wbMuted wbTabular">{formatTime(String(pkg.created_at || ""))}</span>
                        </div>
                        <div className="wbActionRow">
                          <span className="wbPill wbPill--warn">待外部治理签署</span>
                          <button
                            type="button"
                            className="wbTonalBtn wbCompactBtn"
                            onClick={() => handleDownloadEvidencePackage(pkg, idx)}
                          >
                            下载脱敏 JSON
                          </button>
                        </div>
                      </div>
                      <div className="wbSubheaderMeta wbTabular">
                        <span>摘要：<code className="wbMono">{shortHash(pkg.artifact_hash)}</code></span>
                        <span>
                          发布包 {String(body.release_package_count ?? 0)} / 回放 {String(body.replay_run_count ?? 0)} / 未关闭事件 {String(body.open_incident_count ?? 0)}
                        </span>
                      </div>
                    </article>
                  );
                })}
              </div>
            ) : (
              <div className="wbEmptyPane wbEmptyPane--compact">
                <strong>尚未生成运营发布核对包</strong>
                <p>由督导或管理员点击「生成发布核对包」归档脱敏 JSON 证据包。</p>
              </div>
            )}
          </section>
        </div>
      ) : null}

      <WbInspectorDrawer
        open={Boolean(inspectPackageId)}
        title={inspectedPackage ? `发布包详情：${inspectedPackage.package_version}` : "发布包详情"}
        subtitle={
          inspectedPackage
            ? `${ENV_LABELS[inspectedPackage.target_environment] || inspectedPackage.target_environment} | ${RISK_LABELS[inspectedPackage.risk_level] || inspectedPackage.risk_level}`
            : undefined
        }
        onClose={() => {
          setInspectPackageId(null);
          setInspectedPackage(null);
          setInspectError(null);
        }}
        width="lg"
      >
        {inspectLoading ? (
          <p className="wbMutedNote">正在加载发布包完整审核、批准与回放明细…</p>
        ) : inspectError ? (
          <div className="wbInlineAlert" role="alert">
            <span>{inspectError.message}</span>
            {inspectPackageId ? (
              <button
                type="button"
                className="secondaryButton wbCompactBtn"
                onClick={() => void openPackageInspector(inspectPackageId)}
              >
                重试
              </button>
            ) : null}
          </div>
        ) : inspectedPackage ? (
          <div className="wbDrawerStack">
            <div className="wbSoftBand">
              <div className="wbDetailKvList">
                <div className="wbDetailKvRow">
                  <span className="wbDetailKvLabel">当前状态</span>
                  <span className="wbDetailKvValue">
                    <span className="wbPill wbPill--teal">
                      {STATUS_LABELS[inspectedPackage.status] || inspectedPackage.status}
                    </span>
                  </span>
                </div>
                <div className="wbDetailKvRow">
                  <span className="wbDetailKvLabel">目标环境</span>
                  <span className="wbDetailKvValue">
                    {ENV_LABELS[inspectedPackage.target_environment] || inspectedPackage.target_environment}
                  </span>
                </div>
                <div className="wbDetailKvRow">
                  <span className="wbDetailKvLabel">清单摘要</span>
                  <span className="wbDetailKvValue wbMono">{shortHash(inspectedPackage.manifest_hash)}</span>
                </div>
                <div className="wbDetailKvRow">
                  <span className="wbDetailKvLabel">更新时间</span>
                  <span className="wbDetailKvValue wbTabular">{formatTime(inspectedPackage.updated_at)}</span>
                </div>
              </div>
            </div>

            <div className="wbDetailStack">
              <h3 className="wbDetailSubTitle">独立审核意见（{inspectedPackage.reviews?.length || 0} 条）</h3>
              {inspectedPackage.reviews?.length ? (
                inspectedPackage.reviews.map((rev) => (
                  <div key={rev.id} className="wbEvalHistoryItem">
                    <div className="wbDossierCardHead">
                      <span className={rev.decision === "recommended" ? "wbPill wbPill--teal" : "wbPill wbPill--danger"}>
                        {rev.decision === "recommended" ? "建议通过" : "退回修订"}
                      </span>
                      <span className="wbMuted wbTabular">{formatTime(rev.created_at)}</span>
                    </div>
                    <div className="wbMuted">
                      审核角色：{rev.reviewer_role} | 依据：<code className="wbMono">{rev.evidence_ref}</code>
                    </div>
                  </div>
                ))
              ) : (
                <p className="wbMutedNote">本轮送审尚未登记独立审核意见。</p>
              )}
            </div>

            <div className="wbDetailStack">
              <h3 className="wbDetailSubTitle">分领域批准记录（{inspectedPackage.approvals?.length || 0} 条）</h3>
              {inspectedPackage.approvals?.length ? (
                inspectedPackage.approvals.map((app) => (
                  <div key={app.id} className="wbEvalHistoryItem">
                    <div className="wbDossierCardHead">
                      <span>
                        <strong>{DOMAIN_LABELS[app.domain] || app.domain}</strong>{" "}
                        <span className={app.decision === "approved" ? "wbPill wbPill--teal" : "wbPill wbPill--danger"}>
                          {app.decision === "approved" ? "批准通过" : "退回拒绝"}
                        </span>
                      </span>
                      <span className="wbMuted wbTabular">{formatTime(app.created_at)}</span>
                    </div>
                    <div className="wbMuted">
                      角色：{app.reviewer_role}
                      {app.evidence_ref ? (
                        <>
                          {" "}
                          | 依据：<code className="wbMono">{app.evidence_ref}</code>
                        </>
                      ) : null}
                    </div>
                  </div>
                ))
              ) : (
                <p className="wbMutedNote">本轮送审尚未登记分领域批准记录。</p>
              )}
            </div>

            <div className="wbDetailStack">
              <h3 className="wbDetailSubTitle">历史回放校验（{inspectedPackage.replay_runs?.length || 0} 次）</h3>
              {inspectedPackage.replay_runs?.length ? (
                inspectedPackage.replay_runs.map((run) => {
                  const meta = REPLAY_STATUS_META[run.status] || {
                    label: run.status,
                    pill: "wbPill wbPill--neutral",
                  };
                  return (
                    <div key={run.id} className="wbEvalHistoryItem">
                      <div className="wbDossierCardHead">
                        <span className={meta.pill}>{meta.label}</span>
                        <span className="wbMuted wbTabular">{formatTime(run.created_at)}</span>
                      </div>
                      <div className="wbMuted wbTabular">
                        通过 {run.metrics?.passed ?? "—"}/{run.metrics?.total ?? "—"} | 高危回归{" "}
                        {run.high_severity_regressions} | 文案差异 {run.wording_diff_count}
                      </div>
                    </div>
                  );
                })
              ) : (
                <p className="wbMutedNote">尚未针对该发布包执行固定回放校验。</p>
              )}
            </div>
          </div>
        ) : null}
      </WbInspectorDrawer>

      {reviewModal ? (
        <div
          className="wbModalBackdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="ops-review-modal-title"
          onClick={(event) => {
            if (event.target === event.currentTarget && !busy) {
              setReviewModal(null);
              setModalError(null);
            }
          }}
        >
          <div className="wbModalCard">
            <h3 id="ops-review-modal-title">
              {reviewModal.mode === "review"
                ? `登记独立审核意见（${reviewModal.pkg.package_version}）`
                : `登记${DOMAIN_LABELS[reviewModal.domain || "security"]}结论（${reviewModal.pkg.package_version}）`}
            </h3>
            <p>
              依据真实核验结果登记结论与可追溯证据编号（不超过 {MAX_EVIDENCE_REF_LEN} 字符），严禁录入参与者正文。
            </p>

            {modalError ? (
              <div className="wbInlineAlert" role="alert">
                <span>{modalError.message}</span>
                {modalError.status === 409 ? (
                  <button
                    type="button"
                    className="secondaryButton wbCompactBtn"
                    onClick={() => void handleConflictReload()}
                  >
                    重载最新状态
                  </button>
                ) : null}
              </div>
            ) : null}

            <label className="wbFormField">
              <span>{reviewModal.mode === "review" ? "审核结论" : "领域批准结论"}</span>
              <select
                value={reviewDecision}
                disabled={busy}
                onChange={(event) => setReviewDecision(event.target.value)}
              >
                {reviewModal.mode === "review" ? (
                  <>
                    <option value="recommended">建议通过（进入分领域批准）</option>
                    <option value="changes_requested">需退回修订</option>
                  </>
                ) : (
                  <>
                    <option value="approved">批准通过</option>
                    <option value="rejected">退回拒绝（要求修订）</option>
                  </>
                )}
              </select>
            </label>

            <label className="wbFormField">
              <span>证据引用编号（必填，最多 {MAX_EVIDENCE_REF_LEN} 字符）</span>
              <input
                value={reviewEvidenceRef}
                maxLength={MAX_EVIDENCE_REF_LEN}
                disabled={busy}
                placeholder="例如：review-record-2026-12-14-01"
                onChange={(event) => {
                  setReviewEvidenceRef(event.target.value);
                  setModalError(null);
                }}
              />
            </label>

            <label className="wbFormField">
              <span>核验说明（选填，不含参与者原文）</span>
              <textarea
                rows={3}
                value={reviewNote}
                disabled={busy}
                placeholder="简要说明本次核对的关键检查项与结论依据"
                onChange={(event) => setReviewNote(event.target.value)}
              />
            </label>

            <div className="wbModalActions">
              <button
                type="button"
                className="secondaryButton wbAutoBtn"
                disabled={busy}
                onClick={() => {
                  setReviewModal(null);
                  setModalError(null);
                }}
              >
                取消
              </button>
              <button
                type="button"
                className="primaryButton wbAutoBtn"
                disabled={busy || !reviewEvidenceRef.trim()}
                onClick={() => void submitReviewOrApproval()}
              >
                {busy ? "提交中…" : "确认登记"}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {stateConfirmModal ? (
        <div
          className="wbModalBackdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="ops-state-modal-title"
          onClick={(event) => {
            if (event.target === event.currentTarget && !busy) {
              setStateConfirmModal(null);
              setModalError(null);
            }
          }}
        >
          <div className="wbModalCard">
            <h3 id="ops-state-modal-title">
              二次确认：
              {stateConfirmModal.action === "pause"
                ? "标记暂停运行中发布包"
                : stateConfirmModal.action === "resume"
                  ? "复核后恢复发布包"
                  : stateConfirmModal.action === "retire"
                    ? "退役归档发布包"
                    : stateConfirmModal.action === "rollback"
                      ? "回滚本地模拟控制态至历史版本"
                      : releaseButtonLabel(stateConfirmModal.pkg.target_environment)}
            </h3>
            <p>
              目标发布包：<code className="wbMono">{stateConfirmModal.pkg.package_version}</code>（目标环境：
              <strong>
                {ENV_LABELS[stateConfirmModal.pkg.target_environment] ||
                  stateConfirmModal.pkg.target_environment}
              </strong>
              ，摘要 <code className="wbMono">{shortHash(stateConfirmModal.pkg.manifest_hash)}</code>）。
            </p>

            {stateConfirmModal.action === "release" &&
            stateConfirmModal.pkg.target_environment === "production_candidate" ? (
              <div className="wbReadonlyNotice">
                正式候选环境发布将由后端校验生产发布开关及外部人工、伦理、云、真机、生产批准证据；未获全部门禁批准时将被服务端拒绝。
              </div>
            ) : null}

            {stateConfirmModal.action === "pause" ? (
              <div className="wbReadonlyNotice">
                暂停操作将更新治理控制表状态为 <code className="wbMono">paused</code>；若需阻断跨模块线上执行，请同步核实业务运行开关与发布状态。
              </div>
            ) : null}

            {modalError ? (
              <div className="wbInlineAlert" role="alert">
                <span>{modalError.message}</span>
                {modalError.status === 409 ? (
                  <button
                    type="button"
                    className="secondaryButton wbCompactBtn"
                    onClick={() => void handleConflictReload()}
                  >
                    重载最新状态
                  </button>
                ) : null}
              </div>
            ) : null}

            {!(
              stateConfirmModal.action === "release" &&
              stateConfirmModal.pkg.target_environment === "production_candidate"
            ) ? (
              <label className="wbFormField">
                <span>
                  {stateConfirmModal.action === "release"
                    ? "本地模拟发布确认短语"
                    : "受控变更原因代码（必填，不含参与者正文）"}
                </span>
                <div className="wbTemplateBar">
                  {CHANGE_REASON_PRESETS[stateConfirmModal.action].map((preset) => (
                    <button
                      key={preset.code}
                      type="button"
                      className="wbTemplateBtn"
                      disabled={busy}
                      onClick={() => setStateReasonCode(preset.code)}
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
                <input
                  value={stateReasonCode}
                  disabled={busy || stateConfirmModal.action === "release"}
                  placeholder="输入受控原因代码"
                  onChange={(event) => {
                    setStateReasonCode(event.target.value);
                    setModalError(null);
                  }}
                />
              </label>
            ) : null}

            <div className="wbModalActions">
              <button
                type="button"
                className="secondaryButton wbAutoBtn"
                disabled={busy}
                onClick={() => {
                  setStateConfirmModal(null);
                  setModalError(null);
                }}
              >
                取消
              </button>
              <button
                type="button"
                className={
                  stateConfirmModal.action === "pause" ||
                  stateConfirmModal.action === "rollback" ||
                  stateConfirmModal.action === "retire"
                    ? "wbDangerBtn wbAutoBtn"
                    : "primaryButton wbAutoBtn"
                }
                disabled={
                  busy ||
                  (!(
                    stateConfirmModal.action === "release" &&
                    stateConfirmModal.pkg.target_environment === "production_candidate"
                  ) &&
                    !stateReasonCode.trim())
                }
                onClick={() => void submitStateConfirm()}
              >
                {busy ? "执行中…" : "确认执行"}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {incidentModalOpen ? (
        <div
          className="wbModalBackdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="ops-incident-modal-title"
          onClick={(event) => {
            if (event.target === event.currentTarget && !busy) {
              setIncidentModalOpen(false);
              setModalError(null);
            }
          }}
        >
          <div className="wbModalCard wbModalCard--wide">
            <h3 id="ops-incident-modal-title">登记应急事件并写入治理停用标记</h3>
            <div className="wbConflictBanner">
              <strong>实际作用边界提示</strong>
              <span>
                提交后将写入治理停用标记（<code className="wbMono">disabled_by_incident</code>）并排队通知，同时阻止发布、恢复或回滚覆盖该能力标记；跨模块业务执行阻断需同步核实运行开关与发布状态。
              </span>
            </div>

            {modalError ? (
              <div className="wbInlineAlert" role="alert">
                <span>{modalError.message}</span>
                {modalError.status === 409 ? (
                  <button
                    type="button"
                    className="secondaryButton wbCompactBtn"
                    onClick={() => void handleConflictReload()}
                  >
                    重载最新状态
                  </button>
                ) : null}
              </div>
            ) : null}

            <div className="wbEditorGrid2">
              <label className="wbFormField">
                <span>涉及能力模块</span>
                <select
                  value={incidentCapability}
                  disabled={busy}
                  onChange={(event) => {
                    setIncidentCapability(event.target.value);
                    setIncidentConfirmName("");
                  }}
                >
                  {(data?.registry.capabilities || []).map((item) => (
                    <option key={item.id} value={item.id}>
                      {resolveCapabilityTitle(item)}（{item.id}）
                    </option>
                  ))}
                </select>
              </label>

              <label className="wbFormField">
                <span>事件类型（9 类）</span>
                <select
                  value={incidentType}
                  disabled={busy}
                  onChange={(event) => setIncidentType(event.target.value as OperationsIncidentType)}
                >
                  {Object.entries(INCIDENT_LABELS).map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>

              <label className="wbFormField">
                <span>严重级别</span>
                <select
                  value={incidentSeverity}
                  disabled={busy}
                  onChange={(event) => setIncidentSeverity(event.target.value as "high" | "critical")}
                >
                  <option value="high">高危（high）</option>
                  <option value="critical">严重阻断（critical）</option>
                </select>
              </label>

              <label className="wbFormField">
                <span>证据引用编号（必填）</span>
                <input
                  value={incidentEvidenceRef}
                  disabled={busy}
                  placeholder="例如：incident-ticket-2026-12-14-01"
                  onChange={(event) => {
                    setIncidentEvidenceRef(event.target.value);
                    setModalError(null);
                  }}
                />
              </label>
            </div>

            <label className="wbFormField">
              <span>事件摘要代码（必填，严禁粘贴参与者正文）</span>
              <input
                value={incidentSummaryCode}
                disabled={busy}
                placeholder="例如：feedback_rule_threshold_mismatch_contain"
                onChange={(event) => {
                  setIncidentSummaryCode(event.target.value);
                  setModalError(null);
                }}
              />
            </label>

            <label className="wbFormField">
              <span>
                防误触确认：请输入目标能力名称「<strong>{selectedIncidentCapTitle}</strong>」
              </span>
              <input
                value={incidentConfirmName}
                disabled={busy}
                autoComplete="off"
                placeholder={`请输入：${selectedIncidentCapTitle}`}
                onChange={(event) => setIncidentConfirmName(event.target.value)}
              />
            </label>

            <div className="wbModalActions">
              <button
                type="button"
                className="secondaryButton wbAutoBtn"
                disabled={busy}
                onClick={() => {
                  setIncidentModalOpen(false);
                  setModalError(null);
                }}
              >
                取消
              </button>
              <button
                type="button"
                className="wbDangerBtn wbAutoBtn"
                disabled={
                  busy ||
                  !incidentCapability ||
                  !incidentSummaryCode.trim() ||
                  !incidentEvidenceRef.trim() ||
                  !incidentConfirmMatched
                }
                onClick={() => void submitEmergencyIncident()}
              >
                {busy ? "正在登记…" : "确认登记并写入停用标记"}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {postmortemIncident ? (
        <div
          className="wbModalBackdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="ops-postmortem-modal-title"
          onClick={(event) => {
            if (event.target === event.currentTarget && !busy) {
              setPostmortemIncident(null);
              setModalError(null);
            }
          }}
        >
          <div className="wbModalCard">
            <h3 id="ops-postmortem-modal-title">登记应急事件人工复盘</h3>
            <p>
              涉及能力：<strong>{capabilityTitleMap.get(postmortemIncident.capability_id) || postmortemIncident.capability_id}</strong>
              （事件编号 <code className="wbMono">{postmortemIncident.id}</code>）。登记复盘不会自动恢复停用标记。
            </p>

            {modalError ? (
              <div className="wbInlineAlert" role="alert">
                <span>{modalError.message}</span>
                {modalError.status === 409 ? (
                  <button
                    type="button"
                    className="secondaryButton wbCompactBtn"
                    onClick={() => void handleConflictReload()}
                  >
                    重载最新状态
                  </button>
                ) : null}
              </div>
            ) : null}

            <label className="wbFormField">
              <span>根因代码（必填，不含参与者原文）</span>
              <input
                value={pmRootCauseCode}
                disabled={busy}
                placeholder="例如：rule_threshold_configuration_drift"
                onChange={(event) => {
                  setPmRootCauseCode(event.target.value);
                  setModalError(null);
                }}
              />
            </label>

            <label className="wbFormField">
              <span>纠正措施清单（必填，每行一条）</span>
              <textarea
                rows={3}
                value={pmActionsText}
                disabled={busy}
                placeholder={"例如：\n补充合成回放用例覆盖边界条件\n双人复核运行开关配置后更新发布包"}
                onChange={(event) => {
                  setPmActionsText(event.target.value);
                  setModalError(null);
                }}
              />
            </label>

            <label className="wbFormField">
              <span>复盘证据引用（选填，每行一条）</span>
              <textarea
                rows={2}
                value={pmEvidenceText}
                disabled={busy}
                placeholder="例如：postmortem-doc-2026-12-14-01"
                onChange={(event) => setPmEvidenceText(event.target.value)}
              />
            </label>

            <div className="wbModalActions">
              <button
                type="button"
                className="secondaryButton wbAutoBtn"
                disabled={busy}
                onClick={() => {
                  setPostmortemIncident(null);
                  setModalError(null);
                }}
              >
                取消
              </button>
              <button
                type="button"
                className="primaryButton wbAutoBtn"
                disabled={busy || !pmRootCauseCode.trim() || !pmActionsText.trim()}
                onClick={() => void submitPostmortem()}
              >
                {busy ? "提交中…" : "确认登记复盘"}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </section>
  );
}
