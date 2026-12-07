// Author: Antigravity | Date: 2026-12-07 | Tool created by Antigravity
import { Fragment, useCallback, useEffect, useMemo, useState } from "react";

import type {
  OperationsCapability,
  OperationsGovernanceWorkbench,
  OperationsIncident,
  OperationsReleasePackage,
} from "../../../../shared/types/api";
import { downloadTextFile } from "../components/admin/benchmarkLabels";
import { PageHeader } from "../components/WebUi";
import { getStoredAuthUser } from "../services/authState";
import { formatSafeHomeError, safeHomeApi } from "../services/safehomeApi";
import { formatRoleScope } from "../utils/displayLabels";

type OpsTabKey = "catalog" | "releases" | "monitoring" | "archive";
type CatalogSubView = "capabilities" | "assets";
type AssetTypeFilter = "all" | "dataset" | "rule" | "model";

interface ToastMessage {
  text: string;
  tone: "success" | "info" | "error";
}

interface ReviewModalState {
  pkg: OperationsReleasePackage;
  mode: "review" | "approval";
  domain?: "research" | "psychology" | "security";
}

interface StateConfirmModalState {
  pkg: OperationsReleasePackage;
  action: "pause" | "resume" | "rollback" | "release";
}

interface AssetCardRecord {
  id: string;
  card_type: "dataset" | "rule" | "model";
  current_status: string;
  source?: { url?: string; version?: string; population?: string; context?: string };
  license?: { name?: string; rights_status?: string };
  bias?: string[];
  failure_modes?: string[];
  out_of_domain?: string[];
  admission_criteria?: string[];
  disable_criteria?: string[];
}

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
  retired: "已下线",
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

const INCIDENT_LABELS: Record<OperationsIncident["incident_type"], string> = {
  unauthorized_access: "越权访问",
  data_leak: "数据泄漏风险",
  severe_adverse_event: "严重不良事件",
  ai_safety_failure: "安全策略异常",
};

const INCIDENT_STATUS_LABELS: Record<string, { label: string; pill: string }> = {
  contained_disabled_notifications_queued: { label: "已熔断停用，通知排队中", pill: "wbPill wbPill--danger" },
  postmortem_recorded_human_close_pending: { label: "已录复盘，待人工关闭", pill: "wbPill wbPill--warn" },
  closed: { label: "已关闭", pill: "wbPill wbPill--teal" },
};

const RUNTIME_STATE_META: Record<string, { label: string; pill: string }> = {
  active_local_synthetic: { label: "本地模拟生效", pill: "wbPill wbPill--teal" },
  active_production: { label: "线上生效", pill: "wbPill wbPill--teal" },
  paused: { label: "已暂停", pill: "wbPill wbPill--warn" },
  disabled_by_incident: { label: "因应急事件已停用", pill: "wbPill wbPill--danger" },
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
  research: "研究审核",
  psychology: "心理审核",
  security: "安全审核",
};

const CHANGE_REASON_PRESETS: Record<StateConfirmModalState["action"], ReadonlyArray<{ code: string; label: string }>> = {
  pause: [
    { code: "human_selected_safety_pause", label: "人工排查安全边界，临时暂停生效" },
    { code: "drift_signal_review_pause", label: "监测出现波动信号，暂停等待人工复核" },
  ],
  resume: [
    { code: "human_selected_verified_resume", label: "已完成暂停后回放复核，恢复本地模拟生效" },
    { code: "incident_postmortem_verified_resume", label: "已完成事件复盘核验，恢复运行" },
  ],
  rollback: [
    { code: "human_selected_verified_rollback", label: "人工核对异常后回滚至历史已验证版本" },
    { code: "regression_mitigation_rollback", label: "缓解内容或规则回归，切回上一稳定版本" },
  ],
  release: [
    { code: "LOCAL_SYNTHETIC_RELEASE_ONLY", label: "仅在本地模拟环境发布验证（不触达生产）" },
  ],
};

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

export function OperationsGovernanceWorkbench() {
  const actor = getStoredAuthUser();
  const isAdmin = actor?.role === "admin";
  const canEvidence = isAdmin || actor?.role === "supervisor";

  const [activeTab, setActiveTab] = useState<OpsTabKey>("catalog");
  const [catalogView, setCatalogView] = useState<CatalogSubView>("capabilities");
  const [data, setData] = useState<OperationsGovernanceWorkbench | null>(null);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<ToastMessage | null>(null);

  // Tab 1: Capability directory filters & pagination
  const [capQuery, setCapQuery] = useState("");
  const [capSensitivity, setCapSensitivity] = useState("all");
  const [capOwner, setCapOwner] = useState("all");
  const [capPage, setCapPage] = useState(1);
  const [expandedCapId, setExpandedCapId] = useState<string | null>(null);
  const capPageSize = 15;

  // Tab 1: Asset cards filters
  const [assetTypeFilter, setAssetTypeFilter] = useState<AssetTypeFilter>("all");
  const [assetQuery, setAssetQuery] = useState("");

  // Tab 2: Release packages & modals
  const [packageVersion, setPackageVersion] = useState(`ops-${new Date().toISOString().slice(0, 10)}-v1`);
  const [riskLevel, setRiskLevel] = useState<"low" | "medium" | "high">("high");
  const [reviewModal, setReviewModal] = useState<ReviewModalState | null>(null);
  const [reviewDecision, setReviewDecision] = useState<string>("recommended");
  const [reviewEvidenceRef, setReviewEvidenceRef] = useState("");
  const [reviewNote, setReviewNote] = useState("");
  const [stateConfirmModal, setStateConfirmModal] = useState<StateConfirmModalState | null>(null);
  const [stateReasonCode, setStateReasonCode] = useState("");

  // Tab 3: Emergency capability disable modal (anti-misclick)
  const [incidentModalOpen, setIncidentModalOpen] = useState(false);
  const [incidentCapability, setIncidentCapability] = useState("");
  const [incidentType, setIncidentType] = useState<OperationsIncident["incident_type"]>("ai_safety_failure");
  const [incidentSeverity, setIncidentSeverity] = useState<"high" | "critical">("high");
  const [incidentSummaryCode, setIncidentSummaryCode] = useState("");
  const [incidentEvidenceRef, setIncidentEvidenceRef] = useState("");
  const [incidentConfirmName, setIncidentConfirmName] = useState("");

  const notify = useCallback((text: string, tone: ToastMessage["tone"] = "info") => {
    setToast({ text, tone });
  }, []);

  useEffect(() => {
    if (!toast) return undefined;
    const timer = window.setTimeout(() => setToast(null), 5000);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const load = useCallback(
    async (silent = false) => {
      try {
        const next = await safeHomeApi.getOperationsGovernanceWorkbench();
        setData(next);
        setIncidentCapability((current) => current || next.registry.capabilities[0]?.id || "");
        if (!silent) {
          notify("已刷新能力目录、资产说明卡、版本发布包与监测归档。", "success");
        }
      } catch (error) {
        notify(formatSafeHomeError(error, "运营治理记录暂时无法读取，请稍后重试。"), "error");
      }
    },
    [notify],
  );

  useEffect(() => {
    void load(true);
  }, [load]);

  async function act(successMessage: string, callback: () => Promise<unknown>) {
    setBusy(true);
    try {
      await callback();
      await load(true);
      notify(successMessage, "success");
      return true;
    } catch (error) {
      notify(formatSafeHomeError(error, "运营治理操作未能完成，请核对条件后重试。"), "error");
      return false;
    } finally {
      setBusy(false);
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
      capabilities: data?.registry.capability_count || 0,
      operations: data?.registry.operation_count || 0,
      cards: data?.asset_cards.cards.length || 0,
      incidents: data?.incidents.filter((item) => item.status !== "closed").length || 0,
    }),
    [data],
  );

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

  const totalCapPages = Math.max(1, Math.ceil(filteredCapabilities.length / capPageSize));
  const safeCapPage = Math.min(capPage, totalCapPages);

  useEffect(() => {
    setCapPage(1);
  }, [capQuery, capSensitivity, capOwner]);

  const pagedCapabilities = useMemo(() => {
    const start = (safeCapPage - 1) * capPageSize;
    return filteredCapabilities.slice(start, start + capPageSize);
  }, [filteredCapabilities, safeCapPage]);

  const allAssetCards = (data?.asset_cards.cards || []) as AssetCardRecord[];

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

  function approvalDomain(): "research" | "psychology" | "security" | null {
    if (actor?.role === "researcher") return "research";
    if (actor?.role === "supervisor") return "psychology";
    if (actor?.role === "admin") return "security";
    return null;
  }

  function openReviewModal(pkg: OperationsReleasePackage, mode: "review" | "approval", domain?: "research" | "psychology" | "security") {
    setReviewModal({ pkg, mode, domain });
    setReviewDecision(mode === "review" ? "recommended" : "approved");
    setReviewEvidenceRef("");
    setReviewNote("");
  }

  function openStateConfirmModal(pkg: OperationsReleasePackage, action: StateConfirmModalState["action"]) {
    setStateConfirmModal({ pkg, action });
    setStateReasonCode(CHANGE_REASON_PRESETS[action][0]?.code || "");
  }

  async function submitReviewOrApproval() {
    if (!reviewModal || busy) return;
    const trimmedRef = reviewEvidenceRef.trim();
    if (!trimmedRef) {
      notify("请填写真实的核验依据或证据引用编号（如复核单号、测试记录编号）。", "error");
      return;
    }
    if (reviewModal.mode === "review") {
      const ok = await act("已登记独立审核意见并更新发布包状态。", () =>
        safeHomeApi.reviewOperationsPackage(reviewModal.pkg.id, {
          decision: reviewDecision as "recommended" | "changes_requested",
          evidence_ref: trimmedRef,
          note: reviewNote.trim() || undefined,
        }),
      );
      if (ok) setReviewModal(null);
      return;
    }
    if (reviewModal.domain) {
      const domainLabel = DOMAIN_LABELS[reviewModal.domain];
      const ok = await act(`已登记${domainLabel}结论并更新发布包状态。`, () =>
        safeHomeApi.approveOperationsPackage(reviewModal.pkg.id, {
          domain: reviewModal.domain!,
          decision: reviewDecision as "approved" | "rejected",
          evidence_ref: trimmedRef,
          note: reviewNote.trim() || undefined,
        }),
      );
      if (ok) setReviewModal(null);
    }
  }

  async function submitStateConfirm() {
    if (!stateConfirmModal || busy) return;
    const reason = stateReasonCode.trim();
    if (!reason) {
      notify("请先填写或选择变更原因代码。", "error");
      return;
    }
    const { pkg, action } = stateConfirmModal;
    let ok = false;
    if (action === "release") {
      ok = await act(`已将版本 ${pkg.package_version} 发布至本地模拟环境。`, () =>
        safeHomeApi.releaseOperationsPackage(pkg.id),
      );
    } else if (action === "pause") {
      ok = await act(`已立即暂停版本 ${pkg.package_version}。`, () =>
        safeHomeApi.changeOperationsPackageState(pkg.id, "pause", reason),
      );
    } else if (action === "resume") {
      ok = await act(`已复核回放并恢复版本 ${pkg.package_version}。`, () =>
        safeHomeApi.changeOperationsPackageState(pkg.id, "resume", reason),
      );
    } else if (action === "rollback") {
      ok = await act(`已回滚运行态至历史版本 ${pkg.package_version}。`, () =>
        safeHomeApi.rollbackOperationsRuntime(pkg.id, reason),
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
      notify("请完整填写事件简要说明与证据引用编号。", "error");
      return;
    }
    if (!incidentConfirmMatched) {
      notify(`请输入目标能力名称「${selectedIncidentCapTitle}」以完成防误触确认。`, "error");
      return;
    }
    const ok = await act(
      `已登记应急事件并立即暂停能力「${selectedIncidentCapTitle}」，相关通知已排队。`,
      () =>
        safeHomeApi.reportOperationsIncident({
          capability_id: incidentCapability,
          incident_type: incidentType,
          severity: incidentSeverity,
          summary_code: summaryCode,
          evidence_refs: [evidenceRef],
        }),
    );
    if (ok) {
      setIncidentModalOpen(false);
      setIncidentSummaryCode("");
      setIncidentEvidenceRef("");
      setIncidentConfirmName("");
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

  function renderPackageActions(item: OperationsReleasePackage) {
    const domain = approvalDomain();
    return (
      <div className="wbActionRow">
        {["proposed", "changes_requested", "paused"].includes(item.status) ? (
          <button
            type="button"
            className="secondaryButton wbCompactBtn"
            disabled={busy}
            onClick={() =>
              void act(`已完成版本 ${item.package_version} 固定基准回放校验。`, () =>
                safeHomeApi.runOperationsReplay(item.id),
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
              void act(`版本 ${item.package_version} 已提交独立审核。`, () =>
                safeHomeApi.submitOperationsPackage(item.id),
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
        {item.status === "under_review" && domain ? (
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
            发布到本地模拟环境
          </button>
        ) : null}
        {item.status === "active_local_synthetic" && isAdmin ? (
          <button
            type="button"
            className="wbDangerOutlineBtn wbCompactBtn"
            disabled={busy}
            onClick={() => openStateConfirmModal(item, "pause")}
          >
            立即暂停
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
        {item.status === "superseded" && isAdmin ? (
          <button
            type="button"
            className="secondaryButton wbCompactBtn"
            disabled={busy}
            onClick={() => openStateConfirmModal(item, "rollback")}
          >
            回滚到此版本
          </button>
        ) : null}
      </div>
    );
  }

  const allReplays = useMemo(
    () =>
      (data?.packages || []).flatMap((pkg) =>
        (pkg.replay_runs || []).map((run) => ({
          pkgVersion: pkg.package_version,
          run,
        })),
      ),
    [data?.packages],
  );

  const runtimeControls = data?.runtime_controls || [];
  const evidencePackages = data?.evidence_packages || [];

  return (
    <section
      className="dashboardShell operationsGovernance governanceDesk wbBenchStack"
      aria-label="内容、数据与模型运营治理"
    >
      <PageHeader className="dashboardHeader operationsHeader">
        <div>
          <h1>内容、数据与模型运营治理</h1>
          <p className="summary">
            统一管理能力开放目录、数据与模型资产说明卡、不可变版本发布包、基线回放、运行漂移监测与受控应急停用。
          </p>
        </div>
        <div className="dashboardActions">
          <a className="secondaryButton" href="/dashboard">
            返回总览
          </a>
          <button
            type="button"
            className="secondaryButton"
            disabled={busy}
            onClick={() => void load(false)}
          >
            刷新
          </button>
          <span className="wbPill wbPill--warn">正式上线审批未开启</span>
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

      <div className="metricGrid wbBenchMetrics" aria-label="运营治理摘要">
        <button
          type="button"
          className="metricCard wbKpiClickable"
          onClick={() => {
            setCatalogView("capabilities");
            setActiveTab("catalog");
          }}
        >
          <span>能力模块</span>
          <strong className="wbTabular">{summary.capabilities}</strong>
          <small className="wbMetricSub">点击检索 52 项能力开放目录</small>
        </button>
        <button
          type="button"
          className="metricCard wbKpiClickable"
          onClick={() => {
            setCatalogView("capabilities");
            setActiveTab("catalog");
          }}
        >
          <span>受管接口操作</span>
          <strong className="wbTabular">{summary.operations}</strong>
          <small className="wbMetricSub">均绑定角色边界与回滚方案</small>
        </button>
        <button
          type="button"
          className="metricCard wbKpiClickable"
          onClick={() => {
            setCatalogView("assets");
            setActiveTab("catalog");
          }}
        >
          <span>资产说明卡</span>
          <strong className="wbTabular">{summary.cards}</strong>
          <small className="wbMetricSub">
            数据集 {assetCounts.dataset} / 规则 {assetCounts.rule} / 模型 {assetCounts.model}
          </small>
        </button>
        <button
          type="button"
          className="metricCard wbKpiClickable"
          onClick={() => setActiveTab("monitoring")}
        >
          <span>待处置事件</span>
          <strong className="wbTabular">{summary.incidents}</strong>
          <small className="wbMetricSub">应急熔断停用与人工复盘台账</small>
        </button>
      </div>

      <div className="wbToolbar wbToolbar--split">
        <div className="wbSegmented" role="tablist" aria-label="运营治理工作台页签">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "catalog"}
            className="wbSegmentedBtn"
            onClick={() => setActiveTab("catalog")}
          >
            能力与资产目录
            <span className="wbSegmentedCount wbTabular">
              {summary.capabilities}/{summary.cards}
            </span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "releases"}
            className="wbSegmentedBtn"
            onClick={() => setActiveTab("releases")}
          >
            版本发布与回放
            <span className="wbSegmentedCount wbTabular">{data?.packages.length || 0}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "monitoring"}
            className="wbSegmentedBtn"
            onClick={() => setActiveTab("monitoring")}
          >
            运行监测与应急
            <span className="wbSegmentedCount wbTabular">{summary.incidents}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "archive"}
            className="wbSegmentedBtn"
            onClick={() => setActiveTab("archive")}
          >
            归档与控制态
            <span className="wbSegmentedCount wbTabular">{evidencePackages.length}</span>
          </button>
        </div>
        <span className="wbPill wbPill--neutral">生产自动放行：永久关闭</span>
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
                  ? `当前筛选 ${filteredCapabilities.length} 项（共登记 ${summary.capabilities} 项能力，覆盖 ${summary.operations} 项接口操作）`
                  : `当前筛选 ${filteredAssetCards.length} 张（共登记 ${summary.cards} 张数据、规则与模型治理卡）`}
              </p>
            </div>
            <div className="wbSegmented" role="group" aria-label="目录子视图切换">
              <button
                type="button"
                className="wbSegmentedBtn"
                aria-pressed={catalogView === "capabilities"}
                onClick={() => setCatalogView("capabilities")}
              >
                能力开放目录 ({summary.capabilities})
              </button>
              <button
                type="button"
                className="wbSegmentedBtn"
                aria-pressed={catalogView === "assets"}
                onClick={() => setCatalogView("assets")}
              >
                资产说明卡 ({summary.cards})
              </button>
            </div>
          </div>

          {catalogView === "capabilities" ? (
            <>
              <div className="wbToolbar wbToolbar--split">
                <div className="wbToolbarGroup">
                  <div className="wbSearchBox">
                    <input
                      type="search"
                      aria-label="搜索能力名称、编号或用途"
                      value={capQuery}
                      placeholder="搜索能力名称、编号、开放角色或用途"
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
                {(capQuery || capSensitivity !== "all" || capOwner !== "all") ? (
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
                        <th className="wbCapColRoles">开放角色（已去重）</th>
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

              <div className="wbPagerBar">
                <span className="wbMuted wbTabular">
                  第 {(safeCapPage - 1) * capPageSize + (pagedCapabilities.length ? 1 : 0)} 至{" "}
                  {(safeCapPage - 1) * capPageSize + pagedCapabilities.length} 项，共 {filteredCapabilities.length} 项（第{" "}
                  {safeCapPage} / {totalCapPages} 页）
                </span>
                <div className="wbActionRow">
                  <button
                    type="button"
                    className="secondaryButton wbCompactBtn"
                    disabled={safeCapPage <= 1}
                    onClick={() => setCapPage((prev) => Math.max(1, prev - 1))}
                  >
                    上一页
                  </button>
                  <button
                    type="button"
                    className="secondaryButton wbCompactBtn"
                    disabled={safeCapPage >= totalCapPages}
                    onClick={() => setCapPage((prev) => Math.min(totalCapPages, prev + 1))}
                  >
                    下一页
                  </button>
                </div>
              </div>
            </>
          ) : (
            <>
              <div className="wbToolbar wbToolbar--split">
                <div className="wbSegmented" role="group" aria-label="按资产类型筛选">
                  <button
                    type="button"
                    className="wbSegmentedBtn"
                    aria-pressed={assetTypeFilter === "all"}
                    onClick={() => setAssetTypeFilter("all")}
                  >
                    全部 ({allAssetCards.length})
                  </button>
                  <button
                    type="button"
                    className="wbSegmentedBtn"
                    aria-pressed={assetTypeFilter === "dataset"}
                    onClick={() => setAssetTypeFilter("dataset")}
                  >
                    数据集 ({assetCounts.dataset})
                  </button>
                  <button
                    type="button"
                    className="wbSegmentedBtn"
                    aria-pressed={assetTypeFilter === "rule"}
                    onClick={() => setAssetTypeFilter("rule")}
                  >
                    规则集 ({assetCounts.rule})
                  </button>
                  <button
                    type="button"
                    className="wbSegmentedBtn"
                    aria-pressed={assetTypeFilter === "model"}
                    onClick={() => setAssetTypeFilter("model")}
                  >
                    模型制品 ({assetCounts.model})
                  </button>
                </div>
                <div className="wbSearchBox">
                  <input
                    type="search"
                    aria-label="搜索资产卡名称或编号"
                    value={assetQuery}
                    placeholder="搜索资产说明卡名称或编号"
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
                <p className="rdScopeFootnote">创建不可变发布包后，须依次完成固定回放、独立审核与分领域批准</p>
              </div>
            </div>

            <div className="wbInlineFormRow">
              <label className="wbFormField wbInlineGrow">
                <span>版本号</span>
                <input
                  value={packageVersion}
                  onChange={(event) => setPackageVersion(event.target.value)}
                  placeholder="例如 ops-2026-12-07-v1"
                />
              </label>
              <label className="wbFormField">
                <span>风险分级</span>
                <select
                  value={riskLevel}
                  onChange={(event) => setRiskLevel(event.target.value as typeof riskLevel)}
                >
                  <option value="low">低风险（仅需心理批准）</option>
                  <option value="medium">中风险（需心理 + 安全批准）</option>
                  <option value="high">高风险（需研究 + 心理 + 安全批准）</option>
                </select>
              </label>
              <button
                type="button"
                className="primaryButton wbAutoBtn"
                disabled={busy || !packageVersion.trim()}
                onClick={() =>
                  void act(`已创建不可变版本发布包 ${packageVersion.trim()}。`, () =>
                    safeHomeApi.createOperationsPackage({
                      package_version: packageVersion.trim(),
                      risk_level: riskLevel,
                      target_environment: "local_synthetic",
                    }),
                  )
                }
              >
                创建发布包
              </button>
            </div>

            {data?.packages.length ? (
              <div className="wbRunHistoryList">
                {data.packages.map((item) => (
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
                          item.status === "active_local_synthetic" || item.status === "approved"
                            ? "wbPill wbPill--teal"
                            : item.status === "paused" || item.status === "changes_requested"
                              ? "wbPill wbPill--danger"
                              : "wbPill wbPill--warn"
                        }
                      >
                        {STATUS_LABELS[item.status] || item.status}
                      </span>
                    </div>
                    <div className="wbSubheaderMeta">
                      <span>{RISK_LABELS[item.risk_level] || item.risk_level}</span>
                      <span>目标：{ENV_LABELS[item.target_environment] || item.target_environment}</span>
                      <span>发起人：<code className="wbMono">{item.proposed_by}</code></span>
                    </div>
                    <div className="wbPillGroup" aria-label="各领域审核状态">
                      {(["research", "psychology", "security"] as const).map((domain) => {
                        const isApproved = item.approvals?.some(
                          (approval) => approval.domain === domain && approval.decision === "approved",
                        );
                        return (
                          <span
                            key={domain}
                            className={isApproved ? "wbPill wbPill--teal" : "wbPill wbPill--neutral"}
                          >
                            {DOMAIN_LABELS[domain]}：{isApproved ? "已批准" : "待批准"}
                          </span>
                        );
                      })}
                    </div>
                    {renderPackageActions(item)}
                  </article>
                ))}
              </div>
            ) : (
              <div className="wbEmptyPane wbEmptyPane--compact">
                <strong>暂无版本发布包</strong>
                <p>填写版本号并点击「创建发布包」后，需通过固定基准回放与独立分权审核方可进入本地模拟生效。</p>
              </div>
            )}
          </section>

          <section className="wbPane wbBenchPane" aria-labelledby="replay-title">
            <div className="wbPaneHeader">
              <div>
                <h2 id="replay-title">基线回放校验结果</h2>
                <p className="rdScopeFootnote">全部回放均基于不含真实参与者数据的合成固定用例集</p>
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
                          通过用例：{run.metrics.passed} / {run.metrics.total}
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
                            数据隐私核验：{run.contains_real_data ? "含真实数据（异常）" : "不含任何真实参与者数据"}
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
                <p>在左侧对发布包点击「运行回放校验」后，此处将展示通过率、高严重度回归数与文案差异详情。</p>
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
                <p className="rdScopeFootnote">仅采集去标识化聚合运营信号，只触发人工复核，不推断个体状态</p>
              </div>
              <button
                type="button"
                className="secondaryButton wbAutoBtn"
                disabled={busy}
                onClick={() =>
                  void act("已采集最新脱敏聚合运行监测快照。", () =>
                    safeHomeApi.createOperationsMonitorSnapshot(),
                  )
                }
              >
                采集聚合快照
              </button>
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
                      <p className="rdScopeFootnote">当前无超过预警阈值的聚合波动指标。</p>
                    )}
                  </article>
                ))}
              </div>
            ) : (
              <div className="wbEmptyPane wbEmptyPane--compact">
                <strong>尚未采集聚合运行监测快照</strong>
                <p>点击右上角「采集聚合快照」，系统将基于脱敏聚合指标（覆盖率、推荐集中度、不适反馈占比等）生成运营基线。</p>
              </div>
            )}
          </section>

          <section className="wbPane wbBenchPane" aria-labelledby="incident-title">
            <div className="wbPaneHeader">
              <div>
                <h2 id="incident-title">应急暂停与事件记录</h2>
                <p className="rdScopeFootnote">高危熔断动作需填写证据引用并输入目标能力名称进行防误触确认</p>
              </div>
              <button
                type="button"
                className="wbDangerOutlineBtn wbAutoBtn"
                disabled={busy || !data?.registry.capabilities.length}
                onClick={() => {
                  setIncidentSummaryCode("");
                  setIncidentEvidenceRef("");
                  setIncidentConfirmName("");
                  setIncidentModalOpen(true);
                }}
              >
                发起应急暂停登记
              </button>
            </div>

            {data?.incidents.length ? (
              <div className="wbRunHistoryList">
                {data.incidents.map((item) => {
                  const statusInfo = INCIDENT_STATUS_LABELS[item.status] || {
                    label: item.status,
                    pill: "wbPill wbPill--warn",
                  };
                  const capTitle = capabilityTitleMap.get(item.capability_id) || item.capability_id;
                  return (
                    <article key={item.id} className="wbBenchSubCard">
                      <div className="wbBenchSubCardTop">
                        <div>
                          <h3>{INCIDENT_LABELS[item.incident_type] || item.incident_type}</h3>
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
                        <span>已排队通知 {item.notifications.length} 条</span>
                      </div>
                      <p className="rdScopeFootnote">事件摘要代码：{item.summary_code}</p>
                    </article>
                  );
                })}
              </div>
            ) : (
              <div className="wbEmptyPane wbEmptyPane--compact">
                <strong>当前没有应急停用或未关闭的运营事件</strong>
                <p>若监测到越权访问、数据泄漏或安全策略异常，可通过右上角「发起应急暂停登记」立即熔断目标能力并保全证据。</p>
              </div>
            )}
          </section>
        </div>
      ) : null}

      {activeTab === "archive" ? (
        <div className="wbBenchTwoCol">
          <section className="wbPane wbBenchPane" aria-label="受控能力运行态表">
            <div className="wbPaneHeader">
              <div>
                <h2>受控能力运行态（{runtimeControls.length} 项）</h2>
                <p className="rdScopeFootnote">实时展示已通过发布包变更或应急熔断覆盖运行态的能力模块</p>
              </div>
            </div>

            {runtimeControls.length ? (
              <div className="wbTableScroll">
                <table className="wbMiniTable">
                  <thead>
                    <tr>
                      <th>能力模块</th>
                      <th>当前控制态</th>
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
                <strong>当前全部 52 项能力均运行于默认基线控制态</strong>
                <p>当版本发布包在本地模拟环境生效、暂停或发生应急熔断时，对应的能力控制记录会在此实时展示。</p>
              </div>
            )}
          </section>

          <section className="wbPane wbBenchPane" aria-label="上线前核对归档包">
            <div className="wbPaneHeader">
              <div>
                <h2>上线前核对包归档</h2>
                <p className="rdScopeFootnote">汇总版本清单、回放校验与事件台账，供研究、心理与运维负责人签署前核验</p>
              </div>
              {canEvidence ? (
                <button
                  type="button"
                  className="primaryButton wbAutoBtn"
                  disabled={busy}
                  onClick={() =>
                    void act("已生成运营治理核对归档包，可在下方列表下载脱敏 JSON。", () =>
                      safeHomeApi.createOperationsEvidencePackage(),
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
                <p>由督导或管理员点击右上角「生成发布核对包」即可归档并下载脱敏 JSON 证据包。</p>
              </div>
            )}

            <details className="wbSourceDetails">
              <summary>查看运营治理边界说明</summary>
              <p className="rdScopeFootnote" style={{ marginTop: 8 }}>
                本地回放与聚合监测仅用于核验工程基线与触发人工排查，不包含任何参与者文本原文；正式上线审批与生产自动放行保持硬锁关闭状态，须完成外部伦理、安全与双人复核签署。
              </p>
            </details>
          </section>
        </div>
      ) : null}

      {reviewModal ? (
        <div
          className="wbModalBackdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="ops-review-modal-title"
          onClick={(event) => {
            if (event.target === event.currentTarget && !busy) setReviewModal(null);
          }}
        >
          <div className="wbModalCard">
            <h3 id="ops-review-modal-title">
              {reviewModal.mode === "review"
                ? `登记独立审核意见（${reviewModal.pkg.package_version}）`
                : `登记${DOMAIN_LABELS[reviewModal.domain || "security"]}结论（${reviewModal.pkg.package_version}）`}
            </h3>
            <p>
              请根据真实复核结果选择结论并填写可追溯的核验依据编号，系统将记入不可篡改审计日志。
            </p>

            <label className="wbFormField">
              <span>{reviewModal.mode === "review" ? "审核结论" : "领域批准结论"}</span>
              <select value={reviewDecision} onChange={(event) => setReviewDecision(event.target.value)}>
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
              <span>证据引用编号（必填，如复核单号、测试报告或签字记录编号）</span>
              <input
                value={reviewEvidenceRef}
                disabled={busy}
                placeholder="例如：review-record-2026-12-07-01"
                onChange={(event) => setReviewEvidenceRef(event.target.value)}
              />
            </label>

            <label className="wbFormField">
              <span>核验说明（选填，严禁包含参与者原文）</span>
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
                onClick={() => setReviewModal(null)}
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
            if (event.target === event.currentTarget && !busy) setStateConfirmModal(null);
          }}
        >
          <div className="wbModalCard">
            <h3 id="ops-state-modal-title">
              二次确认：
              {stateConfirmModal.action === "pause"
                ? "立即暂停运行中发布包"
                : stateConfirmModal.action === "resume"
                  ? "复核后恢复发布包"
                  : stateConfirmModal.action === "rollback"
                    ? "回滚运行态至历史版本"
                    : "发布至本地模拟环境"}
            </h3>
            <p>
              目标发布包：<code className="wbMono">{stateConfirmModal.pkg.package_version}</code>（制品摘要{" "}
              <code className="wbMono">{shortHash(stateConfirmModal.pkg.manifest_hash)}</code>）。请确认变更原因后提交，本操作不会解锁任何正式生产发布门禁。
            </p>

            <label className="wbFormField">
              <span>变更原因（必填，不含参与者正文）</span>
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
                placeholder="输入受控原因代码或简短非原文说明"
                onChange={(event) => setStateReasonCode(event.target.value)}
              />
            </label>

            <div className="wbModalActions">
              <button
                type="button"
                className="secondaryButton wbAutoBtn"
                disabled={busy}
                onClick={() => setStateConfirmModal(null)}
              >
                取消
              </button>
              <button
                type="button"
                className={
                  stateConfirmModal.action === "pause" || stateConfirmModal.action === "rollback"
                    ? "wbDangerBtn wbAutoBtn"
                    : "primaryButton wbAutoBtn"
                }
                disabled={busy || !stateReasonCode.trim()}
                onClick={() => void submitStateConfirm()}
              >
                {busy ? "执行中…" : "确认执行变更"}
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
            if (event.target === event.currentTarget && !busy) setIncidentModalOpen(false);
          }}
        >
          <div className="wbModalCard wbModalCard--wide">
            <h3 id="ops-incident-modal-title">登记应急事件并立即暂停目标能力</h3>
            <p>
              高危防呆确认：提交后将立即把目标能力的运行态置为「因事件已熔断停用」并向责任角色排队告警通知。请填写真实排查说明与证据引用，并手动输入目标能力名称解锁提交。
            </p>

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
                <span>事件类型</span>
                <select
                  value={incidentType}
                  disabled={busy}
                  onChange={(event) =>
                    setIncidentType(event.target.value as OperationsIncident["incident_type"])
                  }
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
                <span>证据引用编号（必填，严禁填写假路径）</span>
                <input
                  value={incidentEvidenceRef}
                  disabled={busy}
                  placeholder="例如：incident-ticket-2026-12-07-01"
                  onChange={(event) => setIncidentEvidenceRef(event.target.value)}
                />
              </label>
            </div>

            <label className="wbFormField">
              <span>事件简要说明 / 摘要代码（必填，严禁粘贴参与者正文）</span>
              <input
                value={incidentSummaryCode}
                disabled={busy}
                placeholder="例如：feedback_rule_threshold_mismatch_pause"
                onChange={(event) => setIncidentSummaryCode(event.target.value)}
              />
            </label>

            <label className="wbFormField">
              <span>
                防误触二次确认：请输入目标能力名称「<strong>{selectedIncidentCapTitle}</strong>」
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
                onClick={() => setIncidentModalOpen(false)}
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
                {busy ? "正在暂停能力…" : "确认登记并立即暂停该能力"}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </section>
  );
}
