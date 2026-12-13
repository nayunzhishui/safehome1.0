// Author: Antigravity | Date: 2026-12-14 | Tool created by Antigravity
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import type {
  IdentityMergeWorkflow,
  ResearchParticipantSummary,
  SecurityAuthorizationOperation,
} from "../../../../shared/types/api";
import { downloadTextFile } from "../components/admin/benchmarkLabels";
import {
  WbKpiCard,
  WbPaginationBar,
  WbSegmentedTabs,
  useWorkbenchShortcuts,
  type WbSegmentedOption,
} from "../components/admin/WorkbenchPrimitives";
import { PageHeader } from "../components/WebUi";
import { AppLink } from "../router";
import { getStoredAuthUser } from "../services/authState";
import { createIdempotencyKey, DomainApiError } from "../services/domains/httpClient";
import {
  securityPrivacyWorkbenchApi,
  type IdentityMergeAction,
  type PrivacyDeletionVerificationItem,
  type SecurityEventItem,
  type SecurityEventStatusFilter,
  type SecurityPrivacyWorkbenchResponse,
} from "../services/domains/securityPrivacyWorkbenchApi";
import { displayActorRole, formatRoleScope } from "../utils/displayLabels";

type SecurityTabKey = "overview" | "threats" | "matrix" | "merge" | "events";
type ThreatGroupFilter = "all" | "web_mini" | "ai";

interface ToastMessage {
  text: string;
  tone: "success" | "info" | "error";
}

interface StructuredErrorState {
  status: number;
  code: string;
  message: string;
}

interface SecurityCheckRow {
  id: string;
  status: string;
  severity: string;
  count?: number;
  paths?: string[];
  packages?: string[];
  reason?: string;
}

const ADMIN_REFRESH_EVENT = "safehome:admin-refresh";
const EVENT_PAGE_SIZE = 20;
const PARTICIPANT_PAGE_SIZE = 10;
const DELETION_PAGE_SIZE = 6;
const MAX_RESOLUTION_NOTE_LEN = 500;

const TAB_ORDER: readonly SecurityTabKey[] = ["overview", "threats", "matrix", "merge", "events"];

const ACTION_LABELS: Record<string, string> = {
  all: "全部动作",
  create: "新建",
  read: "查看",
  update: "修改",
  send: "发送",
  export: "导出",
  delete: "删除",
};

const ROLE_FILTER_OPTIONS: ReadonlyArray<{ value: string; label: string }> = [
  { value: "all", label: "全部角色" },
  { value: "parent", label: "家长端" },
  { value: "student", label: "学生端" },
  { value: "public", label: "公开访问" },
  { value: "researcher", label: "研究者" },
  { value: "supervisor", label: "督导" },
  { value: "admin", label: "管理员" },
];

const MERGE_STATUS_LABELS: Record<string, string> = {
  candidate: "待人工确认",
  confirmed: "待执行合并",
  executed: "已执行合并",
  verified: "已核对完成",
  rolled_back: "已撤销恢复",
};

const SEVERITY_LABELS: Record<string, string> = {
  blocker: "阻断项",
  warning: "提醒项",
  external_gate: "外部核验项",
  critical: "高危",
  high: "较高",
  medium: "中等",
  low: "一般",
  P0: "P0 紧急阻断",
  P1: "P1 高优告警",
};

const SCAN_CHECK_LABELS: Record<string, string> = {
  tracked_secret_pattern_scan: "代码库敏感密钥模式扫描",
  tracked_secret_patterns: "代码库敏感密钥模式扫描",
  dependency_pin_inventory: "依赖版本精确锁定检查",
  dependency_pins: "依赖版本精确锁定检查",
  container_non_root_check: "容器非 Root 运行检查",
  container_non_root: "容器非 Root 运行检查",
  cors_production_config_check: "生产跨域白名单配置检查",
  cors_allowlist: "生产跨域白名单配置检查",
  default_secret_production_guard_check: "生产默认密钥禁用守卫检查",
  production_default_secret_guards: "生产默认密钥禁用守卫检查",
  sensitive_logging_source_check: "敏感原文日志泄露源码检查",
  api_security_header_check: "接口安全响应头配置检查",
  api_security_headers: "接口安全响应头配置检查",
  tracked_runtime_artifacts: "运行期临时库与私钥文件排查",
  network_dependency_advisories: "外部漏洞库依赖告警核验",
};

const THREAT_LABELS: Record<string, string> = {
  token_leakage: "登录令牌泄露风险",
  idor: "越权对象访问（IDOR）",
  replay: "状态写操作重放风险",
  bulk_export: "批量研究数据导出泄露",
  csv_injection: "导出表格公式注入（CSV 注入）",
  malicious_filename: "下载与上传异常文件名风险",
  log_leakage: "日志输出参与者敏感原文",
  weak_network_duplicate: "弱网重复提交产生脏数据",
  unauthorized_deep_link: "深链越权直达未授权页面",
  prompt_injection: "提示词注入与边界绕过",
  knowledge_poisoning: "知识库与内容条目投毒",
  cross_user_retrieval: "跨用户记录检索串号",
  provider_retention: "外部服务留存参与者数据",
  system_prompt_leakage: "系统指令与内部策略泄露",
  tool_abuse: "受控工具调用滥用",
  cost_exhaustion: "高频调用导致配额耗尽",
  unauthorized_action: "越权触发高危后台动作",
};

const OWNER_LABELS: Record<string, string> = {
  engineering_security: "工程安全负责人",
  backend_owner: "后端负责人",
  data_governance: "数据治理负责人",
  frontend_backend: "前后端负责人",
  ai_safety_owner: "安全策略负责人",
  content_owner: "内容负责人",
  privacy_owner: "隐私合规负责人",
  operations_owner: "运维运营负责人",
  product_security: "产品安全负责人",
};

const EVENT_TYPE_LABELS: Record<string, string> = {
  login_failed: "账号登录失败",
  account_locked: "连续失败触发账号锁定",
  inactive_account_login_blocked: "停用账号尝试登录被拦截",
  temporary_credential_expired: "临时登录凭证已过期",
  password_change_failed: "修改密码校验失败",
  owner_claim_failed: "站点所有者认领失败",
  owner_claimed: "站点所有者认领完成",
  account_role_changed: "账号权限角色发生变更",
  account_disabled: "管理员停用账号",
  account_reactivated: "管理员重新启用账号",
};

const OBJECT_TYPE_LABELS: Record<string, string> = {
  admin: "后台管理总览",
  app: "系统运行健康",
  assessments: "支持性测评",
  auth: "身份与会话",
  cards: "训练卡目录",
  checkins: "练习打卡",
  commerce: "方案订单",
  consent: "知情同意",
  content_map: "内容映射",
  content_review: "内容审核治理",
  courses: "课程练习",
  deep_report: "深度报告",
  diaries: "情绪日记",
  emotion_thermometer: "情绪温度计",
  family: "家庭关联",
  feedback: "即时支持反馈",
  feedback_ledger: "反馈核对账本",
  general_growth: "通用成长",
  goals: "练习目标",
  home: "首页概览",
  insights: "群体统计洞察",
  journey: "今日一小步",
  messages: "站内消息",
  minor_safeguards: "未成年人保护",
  notifications: "订阅通知",
  offline_benchmarks: "离线基准评测",
  operations_governance: "运营治理",
  parent_assessments: "家长双量表测评",
  perfectionism: "完美主义工坊",
  privacy: "隐私申请",
  product_events: "最小化产品事件",
  profile: "学生画像",
  programs: "陪伴项目",
  progress_summary: "成长时间线",
  reliability: "可靠性观测",
  reports: "周度报告",
  research_access: "研究授权范围",
  research_analysis: "在线探索分析",
  research_methodology: "研究方法登记",
  research_workspace: "研究工作台",
  risk_review: "风险人工复核",
  safety: "安全分诊",
  security_controls: "安全隐私控制",
  showcase_access: "展示例外控制",
  supervision: "人工支持",
  supportive_review: "支持性复核",
  task37_contracts: "接口治理契约",
  text_analysis: "文本线索分析",
  therapeutic_assessment: "协作式评估",
  thermometer_anchors: "温度锚点",
  training_plan: "训练计划",
  ux_governance: "体验无障碍治理",
};

const OBJECT_SCOPE_LABELS: Record<string, string> = {
  self: "仅限本人数据",
  role_scoped: "按角色边界访问",
  full_for_supervisor_admin: "督导与管理员全局范围",
  research_export_capability_admin_only: "仅管理员导出权限",
  active_unexpired_assignment_for_researcher_supervisor_full_for_admin: "研究与督导限有效指派，管理员全局",
  self_for_participant_active_assignment_for_researcher_supervisor_full_for_admin: "参与者仅本人，研究限指派，管理员全局",
  admin_consent_annotation_without_mutating_participant_event: "管理员仅标注，不篡改参与者同意记录",
  admin_managed_versioned_assignment_lifecycle: "管理员维护版本化指派周期",
  admin_only_account_state_without_credentials: "仅管理员账号状态，不含凭据",
  analysis_job_or_artifact_bound_to_authorized_snapshot_or_admin_operation: "绑定已授权快照的分析任务或管理员操作",
  anonymous_cluster_aggregates_without_user_text_or_identifiers: "匿名聚类统计，不含原文与标识",
  authenticated_actor_capability_summary: "当前登录账号能力摘要",
  authenticated_identity_match_before_pending_logout_revoke: "登出吊销前校验本人身份",
  authenticated_quality_queue_counts_and_pause_state_no_participant_text: "质控队列计数与暂停态，不含原文",
  authenticated_self_anon_event_merge: "本人匿名事件认领合并",
  authenticated_self_only_consent_event_history: "仅本人知情同意历史",
  authenticated_self_only_versioned_workshop_state: "仅本人工坊版本状态",
  authenticated_self_or_anonymous_empty_preview_with_public_aggregates: "本人或公开聚合预览",
  authenticated_self_or_anonymous_funnel_id: "本人或匿名漏斗事件",
  case_participant_owned_data_item_creation: "个案参与者归属条目创建",
  data_controller_or_provider_or_explicit_allowed_viewer_with_dynamic_consent: "动态同意下授权查看方",
  data_subject_or_involved_participant_consent_control: "数据主体与相关参与者同意控制",
  explicit_active_assignment_for_research_message_send: "研究发消息须具明示有效指派",
  internal_immutable_artifact_metadata_aggregate_metrics_and_incident_evidence_refs_no_participant_text: "内部不可变制品与聚合指标，不含原文",
  internal_offline_synthetic_or_metadata_only_runs_creator_scoped_for_researcher: "内部合成离线评测，研究者限自建",
  internal_page_inventory_and_redacted_machine_evidence_no_participant_text: "内部页面清单与脱敏机器证据",
  internal_pre_freeze_structure_and_synthetic_evidence_no_outcome_rows: "冻结前结构与合成证据，不读真实结局",
  internal_redacted_reliability_metadata_no_participant_payload: "脱敏可靠性元数据，不含正文",
  internal_redacted_security_evidence_no_secret_values: "脱敏安全证据，不含密钥值",
  module_resource_role_or_owner_scope_without_therapeutic_case_claim: "模块归属范围，不含个案认领",
  named_admin_blank_content_definitions_only_no_participant_records: "具名管理员空白内容定义，不含记录",
  non_sensitive_gate_status_only: "仅非敏感门禁状态",
  non_sensitive_operations_gate_status_only: "仅非敏感运营门禁状态",
  non_sensitive_reliability_gate_status_only: "仅非敏感可靠性门禁状态",
  non_sensitive_security_gate_status_only: "仅非敏感安全门禁状态",
  non_sensitive_ux_gate_status_only: "仅非敏感体验门禁状态",
  not_applicable_or_development_legacy: "不适用或历史开发接口",
  optional_bearer_revoke_all_account_tokens_idempotent: "幂等吊销当前账号全部令牌",
  participant_blank_self_review_guide_content_only: "仅空白自检引导内容",
  participant_owned_assigned_or_task_authorized_quality_incident_history: "归属方或任务授权质量记录",
  participant_owned_or_authorized_case_quality_incident_append_only: "仅追加登记个案质量事件",
  participant_owned_self_review_records_only_no_staff_access: "仅参与者本人自评记录，工作台不可读",
  participant_owner_or_assigned_researcher_or_claimed_queue_or_supervision_chain_or_admin: "本人、指派研究者、督导链或管理员",
  relationship_delivery_bound_to_active_unexpired_enrollment_assignment: "绑定有效入组指派的关系交付",
  researcher_explicit_enrollment_claim_without_implicit_write_claim: "明示入组认领，禁止隐式写权",
  self_only_for_message_read_state_writes: "仅本人可标记消息已读",
  self_only_or_dedicated_domain_command: "仅本人或专用领域指令",
  self_or_active_participant_assignment_or_admin_capability: "本人、有效指派或管理员能力",
  self_or_research_feedback_write_capability_and_active_assignment: "本人或具备有效指派的研究反馈写权",
  task_authorized_case_scoped_quality_review_with_version_and_independence_gates: "版本化独立质控复核权限",
};

const ASSET_LABELS: Record<string, string> = {
  identity_and_tokens: "身份凭证与访问令牌",
  assessment_raw_answers: "测评原始作答记录",
  emotion_diaries: "情绪日记与事件正文",
  feedback_and_training: "支持性反馈与练习记录",
  supervision_and_messages: "人工支持与站内消息",
  research_exports: "研究脱敏导出产物",
  analytics_and_benchmarks: "统计分析与离线基准",
  consent_and_privacy: "知情同意与隐私申请",
  audit_and_security_logs: "审计日志与安全事件",
  backups_and_snapshots: "数据库备份与快照",
  commerce_orders: "方案订单与退款记录",
};

const PRODUCTION_DEFAULT_LABELS: Record<string, string> = {
  research_analysis_execution: "在线研究分析执行",
  ai_qa_external_provider: "外部模型通道调用",
  therapeutic_assessment_delivery: "协作式评估对外交付",
  public_tunnel: "公网调试隧道",
  automatic_release_approval: "自动上线审批放行",
};

const ALERT_RULE_LABELS: Record<string, string> = {
  anomalous_auth_failures: "异常登录鉴权连续失败",
  bulk_read: "单账号短时批量读取异常",
  cross_object_denials: "跨对象越权访问拒绝告警",
  tracked_secret_or_sensitive_artifact: "敏感密钥或受限产物检出阻断",
};

const ALERT_RESPONSE_LABELS: Record<string, string> = {
  review_session_and_disable_if_confirmed: "复核会话并在确认异常后停用账号",
  freeze_export_and_review_scope: "暂停数据导出并复核账号授权范围",
  disable_session_and_review_audit: "立即吊销会话并核查审计日志",
  block_package_and_rotate_outside_automation: "阻断打包发布并在离线渠道轮换密钥",
};

const EVENT_NOTE_TEMPLATES: readonly string[] = [
  "已核对登录与请求来源，确认为正常误触",
  "已通知相关账号重置密码并轮换登录凭证",
  "已复核角色权限与策略边界，异常已闭环",
];

function classifyApiError(error: unknown, fallback: string): StructuredErrorState {
  if (error instanceof DomainApiError) {
    if (error.status === 401) {
      return {
        status: 401,
        code: error.code,
        message: "当前登录会话已过期或尚未认证，请重新登录后继续查看安全与隐私工作台。",
      };
    }
    if (error.status === 403) {
      return {
        status: 403,
        code: error.code,
        message: error.message || "当前账号暂无安全与隐私工作台访问或操作权限。",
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

function statusLabel(status: string): string {
  return (
    {
      passed: "通过",
      verified: "已核验通过",
      failed: "未通过",
      evidence_pending: "待外部核验",
      open: "待处理",
      resolved: "已处理",
      待运行: "待运行",
    } as Record<string, string>
  )[status] || status;
}

function statusPillClass(status: string): string {
  if (status === "passed" || status === "resolved" || status === "verified") return "wbPill wbPill--teal";
  if (status === "failed") return "wbPill wbPill--danger";
  if (status === "evidence_pending" || status === "open") return "wbPill wbPill--warn";
  return "wbPill wbPill--neutral";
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

function maskNickname(nickname?: string | null): string {
  const clean = String(nickname || "").trim();
  if (!clean) return "匿名参与者";
  if (clean.length === 1) return `${clean}*`;
  return `${clean.slice(0, 1)}${"*".repeat(Math.min(3, clean.length - 1))}`;
}

function maskAccountTail(accountId?: string | null): string {
  const raw = String(accountId || "").trim();
  if (!raw) return "—";
  if (raw.length <= 6) return `尾号 ${raw}`;
  return `尾号 …${raw.slice(-6)}`;
}

function shortHash(value?: unknown): string {
  const raw = String(value || "");
  if (!raw) return "—";
  return raw.length > 16 ? `${raw.slice(0, 10)}…${raw.slice(-6)}` : raw;
}

function csvSafeCell(value: string): string {
  const normalized = String(value ?? "");
  const formulaSafe = /^[=+\-@\t\r]/.test(normalized.trimStart()) ? `'${normalized}` : normalized;
  return /[",\r\n]/.test(formulaSafe) ? `"${formulaSafe.replace(/"/g, '""')}"` : formulaSafe;
}

export function SecurityPrivacyWorkbench() {
  const actor = getStoredAuthUser();
  const isAdmin = actor?.role === "admin";

  const [activeTab, setActiveTab] = useState<SecurityTabKey>("overview");
  const [data, setData] = useState<SecurityPrivacyWorkbenchResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [pageError, setPageError] = useState<StructuredErrorState | null>(null);
  const [actionError, setActionError] = useState<StructuredErrorState | null>(null);
  const [toast, setToast] = useState<ToastMessage | null>(null);

  // Server-side event totals & pagination
  const [eventFilter, setEventFilter] = useState<SecurityEventStatusFilter>("all");
  const [eventPage, setEventPage] = useState(1);
  const [eventsTotal, setEventsTotal] = useState(0);
  const [openEventsTotal, setOpenEventsTotal] = useState<number | null>(null);
  const [allEventsTotal, setAllEventsTotal] = useState<number | null>(null);

  // Overview tab: deletion verifications pagination (no 8-row truncation)
  const [deletionPage, setDeletionPage] = useState(1);

  // Tab 2: Threat filter
  const [threatGroup, setThreatGroup] = useState<ThreatGroupFilter>("all");

  // Tab 3: Matrix filters & pagination
  const [query, setQuery] = useState("");
  const [action, setAction] = useState("all");
  const [roleFilter, setRoleFilter] = useState("all");
  const [showcaseOnly, setShowcaseOnly] = useState(false);
  const [pageSize, setPageSize] = useState<25 | 50>(25);
  const [page, setPage] = useState(1);
  const [jumpInput, setJumpInput] = useState("");

  // Tab 4: Identity merge + paginated participant lookup + workflow query + stable idempotency
  const [mergeSource, setMergeSource] = useState("");
  const [mergeTarget, setMergeTarget] = useState("");
  const [mergeReason, setMergeReason] = useState("identity_conflict");
  const [mergeWorkflow, setMergeWorkflow] = useState<IdentityMergeWorkflow | null>(null);
  const [mergeWorkflowLookupId, setMergeWorkflowLookupId] = useState("");
  const [mergeMessage, setMergeMessage] = useState("");
  const [mergeConflictNotice, setMergeConflictNotice] = useState("");
  const [participantSearch, setParticipantSearch] = useState("");
  const [participantResults, setParticipantResults] = useState<ResearchParticipantSummary[]>([]);
  const [participantPage, setParticipantPage] = useState(1);
  const [participantTotal, setParticipantTotal] = useState(0);
  const [participantHasMore, setParticipantHasMore] = useState(false);
  const [participantSearched, setParticipantSearched] = useState(false);
  const [searchingParticipants, setSearchingParticipants] = useState(false);
  const [sourceProfile, setSourceProfile] = useState<ResearchParticipantSummary | null>(null);
  const [targetProfile, setTargetProfile] = useState<ResearchParticipantSummary | null>(null);
  const [mergeConfirmAction, setMergeConfirmAction] = useState<"execute" | "rollback" | null>(null);
  const [mergeConfirmSuffix, setMergeConfirmSuffix] = useState("");

  // Tab 5: Security events resolution modal
  const [resolvingEvent, setResolvingEvent] = useState<SecurityEventItem | null>(null);
  const [resolutionNote, setResolutionNote] = useState("");
  const [sessionSubmittedNotes, setSessionSubmittedNotes] = useState<Record<string, string>>({});

  // Refs for stale-response protection, shortcuts, and stable idempotency keys
  const reqSeqRef = useRef(0);
  const abortControllerRef = useRef<AbortController | null>(null);
  const participantReqSeqRef = useRef(0);
  const participantAbortRef = useRef<AbortController | null>(null);
  const mergeIdemKeysRef = useRef<Record<string, string>>({});
  const matrixSearchRef = useRef<HTMLInputElement | null>(null);
  const participantSearchRef = useRef<HTMLInputElement | null>(null);

  const notify = useCallback((text: string, tone: ToastMessage["tone"] = "info") => {
    setToast({ text, tone });
  }, []);

  useEffect(() => {
    if (!toast) return undefined;
    const timer = window.setTimeout(() => setToast(null), 5000);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const loadWorkbench = useCallback(
    async (options: {
      silent?: boolean;
      status?: SecurityEventStatusFilter;
      targetEventPage?: number;
    } = {}): Promise<StructuredErrorState | null> => {
      const status = options.status ?? eventFilter;
      const targetPage = options.targetEventPage ?? eventPage;
      const offset = (Math.max(1, targetPage) - 1) * EVENT_PAGE_SIZE;

      const reqSeq = ++reqSeqRef.current;
      abortControllerRef.current?.abort();
      const controller = new AbortController();
      abortControllerRef.current = controller;

      setLoading(true);

      try {
        const mainPromise = securityPrivacyWorkbenchApi.getWorkbench(
          { status, limit: EVENT_PAGE_SIZE, offset },
          { signal: controller.signal },
        );
        const openCountPromise =
          status === "open"
            ? Promise.resolve<SecurityPrivacyWorkbenchResponse | null>(null)
            : securityPrivacyWorkbenchApi
                .getWorkbench({ status: "open", limit: 1, offset: 0 }, { signal: controller.signal })
                .catch(() => null);
        const allCountPromise =
          status === "all"
            ? Promise.resolve<SecurityPrivacyWorkbenchResponse | null>(null)
            : securityPrivacyWorkbenchApi
                .getWorkbench({ status: "all", limit: 1, offset: 0 }, { signal: controller.signal })
                .catch(() => null);

        const [next, openSnap, allSnap] = await Promise.all([
          mainPromise,
          openCountPromise,
          allCountPromise,
        ]);

        if (reqSeq !== reqSeqRef.current) return null;

        setData(next);
        setPageError(null);
        const filteredTotal = typeof next.total === "number" ? next.total : next.events.length;
        setEventsTotal(filteredTotal);

        if (status === "open") {
          setOpenEventsTotal(filteredTotal);
        } else if (openSnap && typeof openSnap.total === "number") {
          setOpenEventsTotal(openSnap.total);
        }

        if (status === "all") {
          setAllEventsTotal(filteredTotal);
        } else if (allSnap && typeof allSnap.total === "number") {
          setAllEventsTotal(allSnap.total);
        }

        if (!options.silent) {
          setActionError(null);
          notify("已同步最新的安全配置扫描、接口权限矩阵与服务端安全事件记录。", "success");
        }
        return null;
      } catch (error) {
        if (error instanceof DomainApiError && error.code === "aborted") return null;
        if (reqSeq !== reqSeqRef.current) return null;
        const classified = classifyApiError(error, "安全与隐私核查数据暂时无法读取，请稍后重试。");
        setPageError(classified);
        return classified;
      } finally {
        if (reqSeq === reqSeqRef.current) {
          setLoading(false);
        }
      }
    },
    [eventFilter, eventPage, notify],
  );

  useEffect(() => {
    void loadWorkbench({ silent: true });
    return () => {
      abortControllerRef.current?.abort();
    };
  }, [loadWorkbench]);

  useEffect(() => {
    const onGlobalRefresh = () => {
      setActionError(null);
      setToast(null);
      void loadWorkbench({ silent: false });
    };
    window.addEventListener(ADMIN_REFRESH_EVENT, onGlobalRefresh);
    return () => window.removeEventListener(ADMIN_REFRESH_EVENT, onGlobalRefresh);
  }, [loadWorkbench]);

  useEffect(() => {
    return () => {
      participantAbortRef.current?.abort();
    };
  }, []);

  const registry = data?.registry;
  const task36 = data?.task36_integration;
  const totalOperations =
    registry?.authorization_summary.operation_count ?? registry?.authorization_matrix.length ?? 0;
  const bypassCount = registry?.authorization_summary.showcase_bypass_operation_count ?? 0;
  const webThreats = registry?.web_miniprogram_threats || [];
  const aiThreats = registry?.ai_threats || [];
  const totalThreats = webThreats.length + aiThreats.length;

  const deletionVerifications = useMemo<PrivacyDeletionVerificationItem[]>(
    () => data?.deletion_verifications || [],
    [data?.deletion_verifications],
  );
  const deletionTotalPages = Math.max(1, Math.ceil(deletionVerifications.length / DELETION_PAGE_SIZE));
  const safeDeletionPage = Math.min(deletionPage, deletionTotalPages);
  const pagedDeletionVerifications = useMemo(() => {
    const start = (safeDeletionPage - 1) * DELETION_PAGE_SIZE;
    return deletionVerifications.slice(start, start + DELETION_PAGE_SIZE);
  }, [deletionVerifications, safeDeletionPage]);

  const resolvedEventsTotal = useMemo(() => {
    if (eventFilter === "resolved") return eventsTotal;
    if (allEventsTotal !== null && openEventsTotal !== null) {
      return Math.max(0, allEventsTotal - openEventsTotal);
    }
    return null;
  }, [allEventsTotal, eventFilter, eventsTotal, openEventsTotal]);

  const filteredThreats = useMemo(() => {
    const mapThreat = (item: Record<string, string>, group: string) => ({
      id: item.id || "",
      owner: item.owner || "",
      mitigation: item.mitigation || "",
      residual_risk: item.residual_risk || "",
      _group: group,
    });
    if (threatGroup === "web_mini") return webThreats.map((item) => mapThreat(item, "网页与小程序"));
    if (threatGroup === "ai") return aiThreats.map((item) => mapThreat(item, "智能辅助能力"));
    return [
      ...webThreats.map((item) => mapThreat(item, "网页与小程序")),
      ...aiThreats.map((item) => mapThreat(item, "智能辅助能力")),
    ];
  }, [aiThreats, threatGroup, webThreats]);

  const filteredOperations = useMemo(() => {
    const normalized = query.trim().toLowerCase();
    return (registry?.authorization_matrix || []).filter((item) => {
      if (action !== "all" && item.action !== action) return false;
      if (roleFilter !== "all" && !item.allowed_roles.includes(roleFilter)) return false;
      if (showcaseOnly && !item.showcase_read_bypass) return false;
      if (!normalized) return true;
      const objLabel = OBJECT_TYPE_LABELS[item.object_type] || "";
      const scopeLabel = OBJECT_SCOPE_LABELS[item.object_scope] || "";
      const roleLabels = formatRoleScope(item.allowed_roles).join(" ");
      const haystack = `${item.method} ${item.path} ${item.object_type} ${objLabel} ${item.object_scope} ${scopeLabel} ${item.allowed_roles.join(" ")} ${roleLabels}`.toLowerCase();
      return haystack.includes(normalized);
    });
  }, [action, query, registry?.authorization_matrix, roleFilter, showcaseOnly]);

  const totalMatrixPages = Math.max(1, Math.ceil(filteredOperations.length / pageSize));
  const safeMatrixPage = Math.min(page, totalMatrixPages);

  useEffect(() => {
    setPage(1);
  }, [query, action, roleFilter, showcaseOnly, pageSize]);

  const pagedOperations = useMemo(() => {
    const start = (safeMatrixPage - 1) * pageSize;
    return filteredOperations.slice(start, start + pageSize);
  }, [filteredOperations, pageSize, safeMatrixPage]);

  const latestRun = data?.runs?.[0];

  const scanChecks: SecurityCheckRow[] = useMemo(() => {
    if (latestRun?.summary?.checks?.length) {
      return latestRun.summary.checks;
    }
    return (registry?.automated_scans || []).map((id) => ({
      id,
      status: "待运行",
      severity: "常规检查",
    }));
  }, [latestRun, registry?.automated_scans]);

  const mainTabOptions = useMemo<ReadonlyArray<WbSegmentedOption<SecurityTabKey>>>(
    () => [
      { value: "overview", label: "核查概览" },
      { value: "threats", label: "配置与威胁", count: totalThreats },
      { value: "matrix", label: "接口权限表", count: totalOperations },
      { value: "merge", label: "账号冲突合并" },
      {
        value: "events",
        label: "安全事件",
        count: openEventsTotal ?? undefined,
        tone: (openEventsTotal ?? 0) > 0 ? "danger" : "neutral",
      },
    ],
    [openEventsTotal, totalOperations, totalThreats],
  );

  const threatGroupOptions = useMemo<ReadonlyArray<WbSegmentedOption<ThreatGroupFilter>>>(
    () => [
      { value: "all", label: "全部", count: totalThreats },
      { value: "web_mini", label: "端侧", count: webThreats.length },
      { value: "ai", label: "智能", count: aiThreats.length },
    ],
    [aiThreats.length, totalThreats, webThreats.length],
  );

  const eventFilterOptions = useMemo<ReadonlyArray<WbSegmentedOption<SecurityEventStatusFilter>>>(
    () => [
      { value: "all", label: "全部", count: allEventsTotal ?? undefined },
      {
        value: "open",
        label: "待处理",
        count: openEventsTotal ?? undefined,
        tone: (openEventsTotal ?? 0) > 0 ? "danger" : "neutral",
      },
      { value: "resolved", label: "已处理", count: resolvedEventsTotal ?? undefined },
    ],
    [allEventsTotal, openEventsTotal, resolvedEventsTotal],
  );

  const stepMainTab = useCallback(
    (delta: -1 | 1) => {
      const idx = TAB_ORDER.indexOf(activeTab);
      const nextIdx = (idx + delta + TAB_ORDER.length) % TAB_ORDER.length;
      setActiveTab(TAB_ORDER[nextIdx]);
    },
    [activeTab],
  );

  useWorkbenchShortcuts({
    enabled: true,
    onNext: () => stepMainTab(1),
    onPrev: () => stepMainTab(-1),
    onFocusSearch: () => {
      if (activeTab === "merge" && participantSearchRef.current) {
        participantSearchRef.current.focus();
      } else {
        setActiveTab("matrix");
        window.requestAnimationFrame(() => matrixSearchRef.current?.focus());
      }
    },
    onEscape: () => {
      if (!busy) {
        setMergeConfirmAction(null);
        setMergeConfirmSuffix("");
        setResolvingEvent(null);
        setResolutionNote("");
      }
    },
  });

  function getStableMergeKey(fingerprint: string, prefix: string): string {
    const existing = mergeIdemKeysRef.current[fingerprint];
    if (existing) return existing;
    const created = createIdempotencyKey(prefix);
    mergeIdemKeysRef.current[fingerprint] = created;
    return created;
  }

  function clearStableMergeKey(fingerprint: string): void {
    delete mergeIdemKeysRef.current[fingerprint];
  }

  async function reloadMergeWorkflowById(workflowId: string, conflictReason?: string): Promise<void> {
    const cleanId = workflowId.trim();
    if (!cleanId) return;
    try {
      const latest = await securityPrivacyWorkbenchApi.getIdentityMergeWorkflow(cleanId);
      setMergeWorkflow(latest);
      setMergeWorkflowLookupId(latest.id);
      if (conflictReason) {
        const notice = `${conflictReason} 已自动重新读取最新状态：${MERGE_STATUS_LABELS[latest.status] || latest.status}（版本 v${latest.version}）。`;
        setMergeConflictNotice(notice);
        setMergeMessage(notice);
        setActionError({ status: 409, code: "merge_conflict_reloaded", message: notice });
      } else {
        setMergeConflictNotice("");
        setActionError(null);
        const info = `已同步工作流 ${latest.id} 的最新状态：${MERGE_STATUS_LABELS[latest.status] || latest.status}（版本 v${latest.version}）。`;
        setMergeMessage(info);
        notify(info, "success");
      }
    } catch (reloadErr) {
      const classified = classifyApiError(reloadErr, "重新读取合并工作流最新状态失败，请稍后重试。");
      if (classified.status === 401) {
        setPageError(classified);
      } else {
        const combinedMessage = conflictReason
          ? `${conflictReason} 但自动重新读取工作流失败：${classified.message}`
          : classified.message;
        setActionError({ ...classified, message: combinedMessage });
        setMergeMessage(combinedMessage);
      }
    }
  }

  async function runScan() {
    if (!isAdmin || busy) return;
    setBusy(true);
    setActionError(null);
    setToast(null);
    try {
      const result = await securityPrivacyWorkbenchApi.runSecurityScan();
      const refreshErr = await loadWorkbench({ silent: true });
      if (refreshErr) {
        setActionError({
          ...refreshErr,
          message: `本地安全扫描已执行完成，但刷新工作台数据失败：${refreshErr.message}。请点击「刷新」同步最新扫描明细。`,
        });
        return;
      }
      notify(
        result.hard_checks_passed
          ? "本地安全硬检项已通过，外部环境与人工复核仍按上线流程单独留档。"
          : `本次本地扫描发现 ${result.blockers.length} 项待处理阻断项，请展开明细查看。`,
        result.hard_checks_passed ? "success" : "error",
      );
    } catch (error) {
      const classified = classifyApiError(error, "本地安全扫描未能执行，请检查服务端配置。");
      if (classified.status === 401) {
        setPageError(classified);
      } else {
        setActionError(classified);
      }
    } finally {
      setBusy(false);
    }
  }

  function handleExportMatrixCsv() {
    if (!filteredOperations.length) {
      notify("当前筛选条件下无接口记录可导出。", "info");
      return;
    }
    const headers = [
      "请求方法",
      "接口路径",
      "业务对象（中文）",
      "业务对象代码",
      "操作类型",
      "允许角色",
      "数据范围（中文）",
      "数据范围代码",
      "展示例外",
      "防重复提交",
    ];
    const rows = filteredOperations.map((item) => [
      item.method,
      item.path,
      OBJECT_TYPE_LABELS[item.object_type] || item.object_type,
      item.object_type,
      ACTION_LABELS[item.action] || item.action,
      formatRoleScope(item.allowed_roles).join(" / "),
      OBJECT_SCOPE_LABELS[item.object_scope] || item.object_scope,
      item.object_scope,
      item.showcase_read_bypass ? "是（上线前须清零）" : "否",
      item.idempotency.required ? "必须" : item.idempotency.supported ? "支持" : "不要求",
    ]);
    const csv = `\uFEFF${[headers, ...rows].map((line) => line.map(csvSafeCell).join(",")).join("\n")}`;
    const stamp = new Date().toISOString().slice(0, 10);
    downloadTextFile(csv, `safehome_authorization_matrix_${stamp}.csv`, "text/csv; charset=utf-8");
    notify(`已导出 ${filteredOperations.length} 条接口权限矩阵记录（CSV）。`, "success");
  }

  const fetchParticipantsPage = useCallback(
    async (targetPage: number, keywordOverride?: string) => {
      if (!isAdmin) return;
      const reqSeq = ++participantReqSeqRef.current;
      participantAbortRef.current?.abort();
      const controller = new AbortController();
      participantAbortRef.current = controller;

      const keyword = (keywordOverride ?? participantSearch).trim();
      setSearchingParticipants(true);
      setActionError(null);
      try {
        const res = await securityPrivacyWorkbenchApi.listParticipants(
          {
            q: keyword || undefined,
            page: targetPage,
            page_size: PARTICIPANT_PAGE_SIZE,
          },
          { signal: controller.signal },
        );
        if (reqSeq !== participantReqSeqRef.current) return;
        const items = Array.isArray(res.items) ? res.items : [];
        setParticipantResults(items);
        setParticipantPage(res.page || targetPage);
        setParticipantTotal(typeof res.total === "number" ? res.total : items.length);
        setParticipantHasMore(Boolean(res.has_more));
        setParticipantSearched(true);
        if (!items.length && targetPage === 1) {
          notify("未检索到匹配的参与者记录，可尝试更换匿名编号或昵称关键词。", "info");
        }
      } catch (error) {
        if (error instanceof DomainApiError && error.code === "aborted") return;
        if (reqSeq !== participantReqSeqRef.current) return;
        const classified = classifyApiError(error, "参与者列表检索失败，请稍后重试。");
        if (classified.status === 401) {
          setPageError(classified);
        } else {
          setActionError(classified);
        }
      } finally {
        if (reqSeq === participantReqSeqRef.current) {
          setSearchingParticipants(false);
        }
      }
    },
    [isAdmin, notify, participantSearch],
  );

  async function createMergeCandidate() {
    const src = mergeSource.trim();
    const tgt = mergeTarget.trim();
    if (!src || !tgt) {
      setMergeMessage("请先选择或填写来源账号与保留账号。");
      return;
    }
    if (src === tgt) {
      setMergeMessage("来源账号与保留账号不能为同一个账号。");
      return;
    }
    const fingerprint = `create:${src}:${tgt}:${mergeReason}`;
    const idempotencyKey = getStableMergeKey(fingerprint, "identity-merge-create");

    setBusy(true);
    setActionError(null);
    setMergeConflictNotice("");
    setMergeMessage("正在生成只读迁移预览…");
    try {
      const workflow = await securityPrivacyWorkbenchApi.createIdentityMergeCandidate({
        source_user_id: src,
        target_user_id: tgt,
        reason_code: mergeReason,
        idempotency_key: idempotencyKey,
      });
      clearStableMergeKey(fingerprint);
      setMergeWorkflow(workflow);
      setMergeWorkflowLookupId(workflow.id);
      setMergeMessage("合并候选已建立，请仔细核对下方迁移条数后再依次人工确认与执行。");
      notify("已生成参与者账号合并预览。", "success");
    } catch (error) {
      const classified = classifyApiError(error, "生成合并预览失败，请检查账号状态。");
      if (classified.status === 401) {
        setPageError(classified);
      } else if (classified.status === 409) {
        clearStableMergeKey(fingerprint);
        setActionError(classified);
        setMergeMessage(classified.message);
        if (mergeWorkflow?.id) {
          await reloadMergeWorkflowById(mergeWorkflow.id, classified.message);
        }
      } else {
        setActionError(classified);
        setMergeMessage(`${classified.message}（同参数重试将自动复用稳定幂等键，避免重复建单）`);
      }
    } finally {
      setBusy(false);
    }
  }

  async function executeMergeAction(nextAction: IdentityMergeAction) {
    if (!mergeWorkflow || busy) return;
    const actionLabel = (
      {
        confirm: "人工确认",
        execute: "执行合并",
        verify: "核对结果",
        rollback: "撤销合并",
      } as const
    )[nextAction];

    const fingerprint = `${nextAction}:${mergeWorkflow.id}:v${mergeWorkflow.version}`;
    const idempotencyKey = getStableMergeKey(fingerprint, `identity-merge-${nextAction}`);

    setBusy(true);
    setActionError(null);
    setMergeConflictNotice("");
    setMergeMessage(`正在${actionLabel}…`);
    try {
      const workflow = await securityPrivacyWorkbenchApi.actOnIdentityMerge(
        mergeWorkflow.id,
        nextAction,
        mergeWorkflow.version,
        idempotencyKey,
      );
      clearStableMergeKey(fingerprint);
      setMergeWorkflow(workflow);
      setMergeConfirmAction(null);
      setMergeConfirmSuffix("");
      const doneMsg = `${actionLabel}已完成，当前状态：${MERGE_STATUS_LABELS[workflow.status] || workflow.status}（版本 v${workflow.version}）。`;
      setMergeMessage(doneMsg);
      notify(doneMsg, "success");
    } catch (error) {
      const classified = classifyApiError(error, `${actionLabel}未能完成，请刷新后核对状态。`);
      if (classified.status === 401) {
        setMergeConfirmAction(null);
        setMergeConfirmSuffix("");
        setPageError(classified);
      } else if (classified.status === 409) {
        clearStableMergeKey(fingerprint);
        setMergeConfirmAction(null);
        setMergeConfirmSuffix("");
        await reloadMergeWorkflowById(
          mergeWorkflow.id,
          `${actionLabel}遇到状态冲突（409）：${classified.message}`,
        );
      } else {
        setActionError(classified);
        setMergeMessage(`${classified.message}（当前步骤重试将复用稳定幂等键，防止重复执行）`);
      }
    } finally {
      setBusy(false);
    }
  }

  const targetAccountIdForConfirm = (mergeWorkflow?.target_user_id || mergeTarget).trim();
  const expectedMergeSuffix = targetAccountIdForConfirm.slice(-6);
  const mergeSuffixMatched =
    expectedMergeSuffix.length > 0 &&
    mergeConfirmSuffix.trim().toLowerCase() === expectedMergeSuffix.toLowerCase();

  async function confirmResolveEvent() {
    if (!resolvingEvent || !isAdmin || busy) return;
    const trimmedNote = resolutionNote.trim();
    if (!trimmedNote) {
      notify("请填写简短的处置核对备注后再标记已处理。", "error");
      return;
    }
    if (trimmedNote.length > MAX_RESOLUTION_NOTE_LEN) {
      notify(`处置备注需控制在 ${MAX_RESOLUTION_NOTE_LEN} 字以内。`, "error");
      return;
    }

    const eventId = resolvingEvent.id;
    const fingerprint = `resolve-event:${eventId}`;
    const idempotencyKey = getStableMergeKey(fingerprint, "security-event-resolve");

    setBusy(true);
    setActionError(null);
    setToast(null);
    try {
      await securityPrivacyWorkbenchApi.resolveSecurityEvent(eventId, trimmedNote, {
        idempotencyKey,
      });
      clearStableMergeKey(fingerprint);
      setSessionSubmittedNotes((prev) => ({ ...prev, [eventId]: trimmedNote }));
      setResolvingEvent(null);
      setResolutionNote("");

      const refreshErr = await loadWorkbench({ silent: true });
      if (refreshErr) {
        setActionError({
          ...refreshErr,
          message: `安全事件已提交标记为已处理（处置备注已写入服务端审计日志），但刷新事件列表失败：${refreshErr.message}。请点击「刷新」核对最新列表。`,
        });
        return;
      }
      notify("安全事件已标记为已处理，处置备注已写入服务端审计日志。", "success");
    } catch (error) {
      const classified = classifyApiError(error, "标记安全事件失败，请稍后重试。");
      if (classified.status === 401) {
        setResolvingEvent(null);
        setPageError(classified);
      } else if (classified.status === 409) {
        clearStableMergeKey(fingerprint);
        setResolvingEvent(null);
        setResolutionNote("");
        const refreshErr = await loadWorkbench({ silent: true });
        setActionError({
          status: 409,
          code: classified.code,
          message: refreshErr
            ? `安全事件状态冲突（409）：${classified.message}，且自动刷新失败：${refreshErr.message}`
            : `安全事件状态冲突（409）：${classified.message} 已自动重新读取最新事件列表。`,
        });
      } else {
        setActionError(classified);
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="dashboardShell securityWorkbench governanceDesk wbBenchStack" aria-label="安全与隐私防护">
      <PageHeader className="dashboardHeader">
        <div>
          <h1>安全与隐私防护</h1>
          <p className="summary">
            核查全站接口对象权限矩阵、安全联防基线、配置扫描、参与者账号冲突合并及服务端分页安全事件处置留痕。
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
              setActionError(null);
              void loadWorkbench({ silent: false });
            }}
          >
            {loading ? "同步中…" : "刷新"}
          </button>
          <span className={bypassCount > 0 ? "wbPill wbPill--warn" : "wbPill wbPill--teal"}>
            {bypassCount > 0 ? "正式上线前待闭环权限复核" : "权限核查正常"}
          </span>
        </div>
      </PageHeader>

      {pageError ? (
        <div className="wbToast wbToast--error" role="alert">
          <div className="wbDetailBlock">
            <strong>
              {pageError.status === 401
                ? "登录状态已失效"
                : pageError.status === 403
                  ? "权限边界提示"
                  : "安全与隐私工作台读取失败"}
            </strong>
            <p className="wbMutedNote">{pageError.message}</p>
            <div className="wbPillGroup">
              {pageError.status === 401 ? (
                <AppLink className="primaryButton" to="/login">
                  前往重新登录
                </AppLink>
              ) : pageError.status === 403 ? (
                <AppLink className="secondaryButton" to="/dashboard">
                  返回工作台总览
                </AppLink>
              ) : (
                <button
                  type="button"
                  className="secondaryButton"
                  disabled={loading}
                  onClick={() => void loadWorkbench({ silent: false })}
                >
                  重新读取
                </button>
              )}
            </div>
          </div>
        </div>
      ) : null}

      {actionError ? (
        <div className="wbToast wbToast--error" role="alert">
          <div className="wbDetailBlock">
            <strong>
              {actionError.status === 403
                ? "权限边界提示"
                : actionError.status === 409
                  ? "并发冲突与状态同步提示"
                  : "操作或同步未能完成"}
            </strong>
            <p className="wbMutedNote">{actionError.message}</p>
            <div className="wbActionRow">
              <button
                type="button"
                className="secondaryButton wbCompactBtn"
                disabled={loading || busy}
                onClick={() => void loadWorkbench({ silent: false })}
              >
                重新同步
              </button>
              <button
                type="button"
                className="wbGhostBtn wbCompactBtn"
                onClick={() => setActionError(null)}
              >
                关闭提示
              </button>
            </div>
          </div>
        </div>
      ) : null}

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

      <div className="wbKpiStrip wbKpiStrip--4" role="region" aria-label="安全与隐私关键指标">
        <WbKpiCard
          label="受管接口总数"
          value={pageError && !data ? "—" : totalOperations || "—"}
          meta={`展示例外 ${bypassCount} 项，点击查看分页权限矩阵`}
          badge={bypassCount > 0 ? "待清零例外" : "权限平稳"}
          tone={bypassCount > 0 ? "warn" : "teal"}
          active={activeTab === "matrix"}
          onClick={() => setActiveTab("matrix")}
        />
        <WbKpiCard
          label="已登记风险点"
          value={pageError && !data ? "—" : totalThreats}
          meta={`网页与小程序 ${webThreats.length} 项，智能辅助 ${aiThreats.length} 项`}
          badge={latestRun ? statusLabel(latestRun.status) : "待扫描"}
          tone={latestRun?.status === "failed" ? "danger" : "default"}
          active={activeTab === "threats"}
          onClick={() => setActiveTab("threats")}
        />
        <WbKpiCard
          label="删除核验留痕"
          value={pageError && !data ? "—" : deletionVerifications.length}
          meta={`最近窗口上限 20 条，覆盖 ${registry?.asset_inventory.length ?? 0} 类敏感资产`}
          badge="去识别核验"
          tone="teal"
          active={activeTab === "overview"}
          onClick={() => setActiveTab("overview")}
        />
        <WbKpiCard
          label="待处理安全事件"
          value={pageError && !data ? "—" : openEventsTotal ?? "—"}
          meta={
            allEventsTotal !== null
              ? `全库累计留档 ${allEventsTotal} 条，已处理 ${resolvedEventsTotal ?? 0} 条`
              : "服务端按状态分页统计"
          }
          badge={(openEventsTotal ?? 0) > 0 ? "需核查" : "已清零"}
          tone={(openEventsTotal ?? 0) > 0 ? "danger" : "teal"}
          active={activeTab === "events"}
          onClick={() => setActiveTab("events")}
        />
      </div>

      <div className="wbToolbar wbToolbar--split">
        <WbSegmentedTabs
          ariaLabel="安全与隐私工作台页签"
          layoutId="security-privacy-main-tabs"
          options={mainTabOptions}
          value={activeTab}
          onChange={setActiveTab}
        />
        {data?.registry_hash ? (
          <span className="wbMuted wbMono">清单摘要：{shortHash(data.registry_hash)}</span>
        ) : null}
      </div>

      {activeTab === "overview" ? (
        <div className="wbBenchStack">
          <section className="wbPane wbBenchPane" aria-label="接口与权限核查摘要">
            <div className="wbPaneHeader">
              <div>
                <h2>接口与权限核查摘要</h2>
                <p className="rdScopeFootnote">
                  {registry?.temporary_showcase_exception.stop_condition ||
                    "正式上线前须停用所有临时展示放行，并重跑全量允许与拒绝权限矩阵。"}
                </p>
              </div>
              <button
                type="button"
                className="wbTonalBtn wbCompactBtn"
                onClick={() => {
                  setShowcaseOnly(true);
                  setActiveTab("matrix");
                }}
              >
                排查 {bypassCount} 项展示例外
              </button>
            </div>
            <div className="wbBenchKpiStrip">
              <div className="wbBenchKpiCell">
                <span>受管接口数</span>
                <strong className="wbTabular">{totalOperations || "—"}</strong>
              </div>
              <div className="wbBenchKpiCell">
                <span>展示例外项</span>
                <strong className="wbTabular">{bypassCount}</strong>
              </div>
              <div className="wbBenchKpiCell">
                <span>外部模型调用</span>
                <strong>关闭</strong>
              </div>
              <div className="wbBenchKpiCell">
                <span>自动权限放行</span>
                <strong>关闭</strong>
              </div>
            </div>
          </section>

          {task36 ? (
            <section className="wbPane wbBenchPane" aria-label="安全与可靠性联防基线">
              <div className="wbPaneHeader">
                <div>
                  <h2>安全与可靠性联防基线</h2>
                  <p className="rdScopeFootnote wbTabular">
                    默认锁定 {Object.keys(task36.production_defaults || {}).length} 项高风险生产开关，配置{" "}
                    {task36.alert_rules?.length ?? 0} 条异常拦截规则与{" "}
                    {task36.forbidden_evidence_fields?.length ?? 0} 项禁入证据字段
                  </p>
                </div>
                <div className="wbPillGroup">
                  <span className="wbPill wbPill--warn">
                    外部验收门禁 {task36.external_gates?.length ?? 0} 项待签署
                  </span>
                  <span className="wbMuted wbMono">{task36.version}</span>
                </div>
              </div>

              <div className="wbBenchTwoCol">
                <div className="wbDetailBlock">
                  <h3 className="wbDetailBlockTitle">生产默认安全锁</h3>
                  <div className="wbDetailKvList">
                    {Object.entries(task36.production_defaults || {}).map(([key, enabled]) => (
                      <div key={key} className="wbDetailKvRow">
                        <span className="wbDetailKvLabel">{PRODUCTION_DEFAULT_LABELS[key] || key}</span>
                        <span className="wbDetailKvValue">
                          <span className={enabled ? "wbPill wbPill--warn" : "wbPill wbPill--teal"}>
                            {enabled ? "已开启" : "默认关闭锁定"}
                          </span>
                        </span>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="wbDetailBlock">
                  <h3 className="wbDetailBlockTitle">异常拦截与告警规则</h3>
                  <div className="wbRunHistoryList">
                    {(task36.alert_rules || []).map((rule) => {
                      const sev = rule.severity || "P1";
                      return (
                        <article key={rule.id} className="wbBenchSubCard">
                          <div className="wbBenchSubCardTop">
                            <strong>{ALERT_RULE_LABELS[rule.id] || rule.id}</strong>
                            <span className={sev === "P0" ? "wbPill wbPill--danger" : "wbPill wbPill--warn"}>
                              {SEVERITY_LABELS[sev] || sev}
                            </span>
                          </div>
                          <div className="wbSubheaderMeta">
                            <span>条件：<code className="wbMono">{rule.condition}</code></span>
                            <span>响应：{ALERT_RESPONSE_LABELS[rule.response] || rule.response}</span>
                          </div>
                        </article>
                      );
                    })}
                  </div>
                </div>
              </div>
            </section>
          ) : null}

          <div className="wbBenchTwoCol">
            <section className="wbPane wbBenchPane" aria-label="数据资产类别清单">
              <div className="wbPaneHeader">
                <h2>数据资产与删除规则（{registry?.asset_inventory.length ?? 0} 类）</h2>
              </div>
              {registry?.asset_inventory.length ? (
                <div className="wbTableScroll">
                  <table className="wbMiniTable">
                    <thead>
                      <tr>
                        <th>资产类别</th>
                        <th>敏感度</th>
                        <th>删除与撤回规则</th>
                      </tr>
                    </thead>
                    <tbody>
                      {registry.asset_inventory.map((asset) => (
                        <tr key={asset.asset_id}>
                          <td>
                            <strong>{ASSET_LABELS[asset.asset_id] || asset.asset_id}</strong>
                            <div className="wbMuted wbMono">{asset.location || asset.asset_id}</div>
                          </td>
                          <td className="wbNoWrap">
                            <span
                              className={
                                asset.sensitivity === "high" || asset.sensitivity === "critical"
                                  ? "wbPill wbPill--warn"
                                  : "wbPill wbPill--neutral"
                              }
                            >
                              {SEVERITY_LABELS[asset.sensitivity] || asset.sensitivity}
                            </span>
                          </td>
                          <td>{asset.deletion_or_withdrawal || "按隐私生命周期执行清理"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="wbEmptyPane wbEmptyPane--compact">
                  <p>{loading ? "正在加载数据资产目录…" : "暂无数据资产目录记录。"}</p>
                </div>
              )}
            </section>

            <section className="wbPane wbBenchPane" aria-label="删除核验记录">
              <div className="wbPaneHeader">
                <div>
                  <h2>删除核验留痕</h2>
                  <p className="rdScopeFootnote wbTabular">
                    展示最近 {deletionVerifications.length} 条记录（服务端窗口上限 20 条，不截断显示）
                  </p>
                </div>
                <span className="wbMuted wbTabular">{deletionVerifications.length} 条</span>
              </div>
              {pagedDeletionVerifications.length ? (
                <>
                  <div className="wbRunHistoryList">
                    {pagedDeletionVerifications.map((item, idx) => {
                      const allZero = item.verification?.all_queries_zero_or_anonymized === true;
                      return (
                        <article key={String(item.id || idx)} className="wbBenchSubCard">
                          <div className="wbBenchSubCardTop">
                            <div>
                              <strong className="wbMono">
                                申请单：{item.request_id || item.id || "核验记录"}
                              </strong>
                              {item.execution_id ? (
                                <div className="wbMuted wbMono">执行号：{shortHash(item.execution_id)}</div>
                              ) : null}
                            </div>
                            <div className="wbPillGroup">
                              {allZero ? (
                                <span className="wbPill wbPill--teal">全表归零或去识别化</span>
                              ) : null}
                              <span className={statusPillClass(String(item.status || "verified"))}>
                                {statusLabel(String(item.status || "verified"))}
                              </span>
                            </div>
                          </div>
                          <div className="wbSubheaderMeta wbTabular">
                            <span>核验时间：{formatTime(item.verified_at || item.created_at)}</span>
                            {item.scope_hash ? (
                              <span>范围摘要：<code className="wbMono">{shortHash(item.scope_hash)}</code></span>
                            ) : null}
                          </div>
                        </article>
                      );
                    })}
                  </div>
                  {deletionVerifications.length > DELETION_PAGE_SIZE ? (
                    <WbPaginationBar
                      page={safeDeletionPage}
                      pageSize={DELETION_PAGE_SIZE}
                      total={deletionVerifications.length}
                      summaryLabel="最近窗口核验留痕"
                      onPageChange={setDeletionPage}
                    />
                  ) : null}
                </>
              ) : (
                <div className="wbEmptyPane wbEmptyPane--compact">
                  <strong>暂无删除核验记录</strong>
                  <p>执行参与者数据删除申请后，系统会自动核验关联表归零或去识别化并留档。</p>
                </div>
              )}
              <details className="wbSourceDetails">
                <summary>查看安全核查边界说明</summary>
                <p className="rdScopeFootnote" style={{ marginTop: 8 }}>
                  本页仅展示脱敏配置扫描结果与必要审计元数据，不返回密钥明文、登录凭证或参与者正文；内部角色账号不参与参与者账号合并流程。
                </p>
              </details>
            </section>
          </div>
        </div>
      ) : null}

      {activeTab === "threats" ? (
        <div className="wbBenchTwoCol">
          <section className="wbPane wbBenchPane" aria-label="配置与供应链扫描">
            <div className="wbPaneHeader">
              <div>
                <h2>配置与供应链扫描</h2>
                <p className="rdScopeFootnote wbTabular">
                  {latestRun
                    ? `最近扫描：${formatTime(latestRun.created_at)} | 摘要 ${shortHash(latestRun.artifact_hash)}`
                    : "尚未在当前环境留档本地扫描记录"}
                </p>
              </div>
              {isAdmin ? (
                <button
                  className="primaryButton wbAutoBtn"
                  type="button"
                  disabled={busy || !data?.scan_execution_enabled}
                  onClick={() => void runScan()}
                >
                  {busy ? "扫描中…" : "运行本地扫描"}
                </button>
              ) : null}
            </div>

            {latestRun ? (
              <div className="wbSubheaderMeta">
                <span className={statusPillClass(String(latestRun.status || ""))}>
                  {statusLabel(String(latestRun.status || ""))}
                </span>
                <span className="wbTabular">阻断项：{latestRun.summary?.blockers?.length ?? 0}</span>
                <span className="wbTabular">提醒与外部待核验：{latestRun.summary?.warnings?.length ?? 0}</span>
              </div>
            ) : null}

            <div className="wbRunHistoryList">
              {scanChecks.map((item) => {
                const hasDetails =
                  Boolean(item.reason) ||
                  Boolean(item.paths?.length) ||
                  Boolean(item.packages?.length) ||
                  typeof item.count === "number";
                return (
                  <article key={item.id} className="wbBenchSubCard">
                    <div className="wbBenchSubCardTop">
                      <div>
                        <h3>{SCAN_CHECK_LABELS[item.id] || item.id}</h3>
                        <span className="wbMuted wbMono">{item.id}</span>
                      </div>
                      <div className="wbPillGroup">
                        <span className="wbPill wbPill--neutral">
                          {SEVERITY_LABELS[item.severity] || item.severity}
                        </span>
                        <span className={statusPillClass(item.status)}>
                          {statusLabel(item.status)}
                        </span>
                      </div>
                    </div>
                    {hasDetails ? (
                      <details className="wbSourceDetails">
                        <summary>展开检查与阻断明细</summary>
                        <div className="wbDetailStack">
                          {typeof item.count === "number" ? (
                            <span className="rdScopeFootnote wbTabular">命中条目数：{item.count}</span>
                          ) : null}
                          {item.reason ? <p className="rdScopeFootnote">{item.reason}</p> : null}
                          {item.paths?.length ? (
                            <ul className="wbMonoList">
                              {item.paths.map((filePath) => (
                                <li key={filePath}>{filePath}</li>
                              ))}
                            </ul>
                          ) : null}
                          {item.packages?.length ? (
                            <ul className="wbMonoList">
                              {item.packages.map((pkg) => (
                                <li key={pkg}>{pkg}</li>
                              ))}
                            </ul>
                          ) : null}
                          {!item.reason && !item.paths?.length && !item.packages?.length ? (
                            <p className="rdScopeFootnote">未检测到违规路径或阻断项。</p>
                          ) : null}
                        </div>
                      </details>
                    ) : null}
                  </article>
                );
              })}
            </div>
          </section>

          <section className="wbPane wbBenchPane" aria-label="关键风险与防护清单">
            <div className="wbPaneHeader">
              <div>
                <h2>关键风险与防护清单（{totalThreats} 项）</h2>
                <p className="rdScopeFootnote">逐项明确防护措施、责任角色与待闭环残余风险</p>
              </div>
              <WbSegmentedTabs
                compact
                ariaLabel="按风险域筛选"
                layoutId="security-threat-group-tabs"
                options={threatGroupOptions}
                value={threatGroup}
                onChange={setThreatGroup}
              />
            </div>

            <div className="wbThreatListCompact">
              {filteredThreats.map((item) => (
                <article key={item.id} className="wbBenchSubCard">
                  <div className="wbBenchSubCardTop">
                    <div>
                      <h3>{THREAT_LABELS[item.id] || item.id}</h3>
                      <span className="wbMuted wbMono">{item.id}</span>
                    </div>
                    <div className="wbPillGroup">
                      <span className="wbPill wbPill--neutral">{item._group}</span>
                      <span className="wbPill wbPill--teal">
                        {OWNER_LABELS[item.owner] || item.owner}
                      </span>
                    </div>
                  </div>
                  <details className="wbSourceDetails">
                    <summary>查看防护措施与待关注残余风险</summary>
                    <div className="wbDetailStack">
                      <p className="rdScopeFootnote">
                        <strong>现有防护：</strong>
                        {item.mitigation}
                      </p>
                      <p className="rdScopeFootnote">
                        <strong>待关注残余风险：</strong>
                        {item.residual_risk}
                      </p>
                    </div>
                  </details>
                </article>
              ))}
            </div>
          </section>
        </div>
      ) : null}

      {activeTab === "matrix" ? (
        <section className="wbPane wbBenchPane" aria-label="全接口对象权限表">
          <div className="wbPaneHeader">
            <div>
              <h2>全接口对象权限表</h2>
              <p className="rdScopeFootnote wbTabular">
                当前筛选 {filteredOperations.length} 项（全站共 {totalOperations} 项，按快捷键 / 聚焦搜索）
              </p>
            </div>
            <button
              type="button"
              className="wbTonalBtn wbAutoBtn"
              disabled={!filteredOperations.length}
              onClick={handleExportMatrixCsv}
            >
              导出权限矩阵 CSV
            </button>
          </div>

          <div className="wbToolbar wbToolbar--split">
            <div className="wbToolbarGroup">
              <div className="wbSearchBox">
                <input
                  ref={matrixSearchRef}
                  type="search"
                  aria-label="搜索接口路径、业务对象或角色"
                  value={query}
                  placeholder="搜索路径、对象、范围或角色"
                  onChange={(event) => setQuery(event.target.value)}
                />
                {query ? (
                  <button
                    type="button"
                    className="wbSearchClear"
                    aria-label="清空搜索"
                    onClick={() => setQuery("")}
                  >
                    ×
                  </button>
                ) : null}
              </div>
              <select
                className="wbSelect"
                aria-label="按允许角色筛选"
                value={roleFilter}
                onChange={(event) => setRoleFilter(event.target.value)}
              >
                {ROLE_FILTER_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
              <select
                className="wbSelect"
                aria-label="按操作类型筛选"
                value={action}
                onChange={(event) => setAction(event.target.value)}
              >
                {Object.entries(ACTION_LABELS).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
              <button
                type="button"
                className="wbToggleChip"
                aria-pressed={showcaseOnly}
                onClick={() => setShowcaseOnly((prev) => !prev)}
              >
                仅看展示例外（{bypassCount}）
              </button>
            </div>
            <div className="wbToolbarGroup">
              {(query || action !== "all" || roleFilter !== "all" || showcaseOnly) ? (
                <button
                  type="button"
                  className="wbGhostBtn"
                  onClick={() => {
                    setQuery("");
                    setAction("all");
                    setRoleFilter("all");
                    setShowcaseOnly(false);
                  }}
                >
                  重置筛选
                </button>
              ) : null}
              <select
                className="wbSelect"
                aria-label="每页显示条数"
                value={pageSize}
                onChange={(event) => setPageSize(Number(event.target.value) === 50 ? 50 : 25)}
              >
                <option value={25}>25 条 / 页</option>
                <option value={50}>50 条 / 页</option>
              </select>
            </div>
          </div>

          {pagedOperations.length ? (
            <div className="wbTableScroll">
              <table className="wbMiniTable wbSecurityMatrixTable">
                <thead>
                  <tr>
                    <th className="wbColPath">请求方法与接口路径</th>
                    <th className="wbColObject">业务对象与操作</th>
                    <th className="wbColRoles">允许角色</th>
                    <th className="wbColScope">数据范围</th>
                    <th className="wbColIdem">防重复提交</th>
                  </tr>
                </thead>
                <tbody>
                  {pagedOperations.map((item: SecurityAuthorizationOperation) => {
                    const objectZh = OBJECT_TYPE_LABELS[item.object_type] || item.object_type;
                    const scopeZh = OBJECT_SCOPE_LABELS[item.object_scope] || "按受控范围校验";
                    const rolesZh = formatRoleScope(item.allowed_roles);
                    return (
                      <tr key={item.operation_id}>
                        <td className="wbColPath">
                          <div className="wbMethodPathRow">
                            <span className={`wbMethodBadge wbMethodBadge--${item.method.toLowerCase()}`}>
                              {item.method}
                            </span>
                            <code className="wbMono wbPathCode" title={item.path}>
                              {item.path}
                            </code>
                            {item.showcase_read_bypass ? (
                              <span className="wbPill wbPill--danger">展示例外</span>
                            ) : null}
                          </div>
                        </td>
                        <td className="wbColObject" title={item.object_type}>
                          <strong>
                            {objectZh}（{ACTION_LABELS[item.action] || item.action}）
                          </strong>
                          <div className="wbMuted wbMono">{item.object_type}</div>
                        </td>
                        <td className="wbColRoles">
                          <div className="wbPillGroup">
                            {rolesZh.map((roleLabel) => (
                              <span key={roleLabel} className="wbPill wbPill--neutral">
                                {roleLabel}
                              </span>
                            ))}
                          </div>
                        </td>
                        <td className="wbColScope" title={item.object_scope}>
                          <div>{scopeZh}</div>
                          <div className="wbMuted wbMono wbTruncateMono">{item.object_scope}</div>
                        </td>
                        <td className="wbColIdem wbNoWrap">
                          {item.idempotency.required ? (
                            <span className="wbPill wbPill--teal">必须</span>
                          ) : item.idempotency.supported ? (
                            <span className="wbPill wbPill--neutral">支持</span>
                          ) : (
                            <span className="wbMuted">—</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="wbEmptyPane wbEmptyPane--compact">
              <strong>未找到匹配的接口权限记录</strong>
              <p>可放宽角色、操作类型或展示例外筛选条件后重试。</p>
            </div>
          )}

          <div className="wbToolbar wbToolbar--split">
            <WbPaginationBar
              page={safeMatrixPage}
              pageSize={pageSize}
              total={filteredOperations.length}
              summaryLabel="筛选接口"
              onPageChange={setPage}
            />
            <form
              className="wbInlineSearchForm"
              onSubmit={(event) => {
                event.preventDefault();
                const parsed = Number(jumpInput);
                if (Number.isInteger(parsed) && parsed >= 1 && parsed <= totalMatrixPages) {
                  setPage(parsed);
                  setJumpInput("");
                }
              }}
            >
              <input
                type="number"
                min={1}
                max={totalMatrixPages}
                aria-label="跳转页码"
                className="wbPageJumpInput"
                placeholder={`1-${totalMatrixPages}`}
                value={jumpInput}
                onChange={(event) => setJumpInput(event.target.value)}
              />
              <button type="submit" className="wbGhostBtn wbCompactBtn">
                跳转
              </button>
            </form>
          </div>
        </section>
      ) : null}

      {activeTab === "merge" ? (
        <section className="wbPane wbBenchPane" aria-label="参与者账号冲突合并">
          <div className="wbPaneHeader">
            <div>
              <h2>参与者账号冲突合并</h2>
              <p className="rdScopeFootnote">
                处理同一位家长或学生因重复登录产生的两个参与者账号；同一步骤失败重试自动复用稳定幂等键，遇并发冲突自动重读工作流最新状态。
              </p>
            </div>
            <span className="wbPill wbPill--warn">仅管理员可操作</span>
          </div>

          {isAdmin ? (
            <div className="wbBenchStack">
              <div className="wbSoftBand">
                <div className="wbPaneSubHeader">
                  <strong>第一步：检索并选择参与者账号（支持服务端翻页）</strong>
                  <form
                    className="wbInlineSearchForm"
                    onSubmit={(event) => {
                      event.preventDefault();
                      void fetchParticipantsPage(1);
                    }}
                  >
                    <div className="wbSearchBox">
                      <input
                        ref={participantSearchRef}
                        type="search"
                        aria-label="搜索参与者匿名编号或昵称"
                        value={participantSearch}
                        placeholder="输入昵称、匿名编号或检索词"
                        onChange={(event) => setParticipantSearch(event.target.value)}
                      />
                    </div>
                    <button
                      type="submit"
                      className="secondaryButton wbCompactBtn"
                      disabled={searchingParticipants}
                    >
                      {searchingParticipants ? "检索中…" : "检索参与者"}
                    </button>
                  </form>
                </div>

                {participantResults.length ? (
                  <>
                    <div className="wbTableScroll">
                      <table className="wbMiniTable">
                        <thead>
                          <tr>
                            <th>脱敏昵称与匿名编号</th>
                            <th>角色</th>
                            <th>账号尾号核对</th>
                            <th className="wbNumCol">记录数（日记 / 测评 / 打卡）</th>
                            <th>最近活跃</th>
                            <th>快速填入</th>
                          </tr>
                        </thead>
                        <tbody>
                          {participantResults.map((p) => (
                            <tr key={p.user_id}>
                              <td>
                                <strong>{maskNickname(p.nickname)}</strong>
                                <div className="wbMuted wbMono">{p.anonymous_id}</div>
                              </td>
                              <td className="wbNoWrap">
                                <span className="wbPill wbPill--neutral">{displayActorRole(p.role)}</span>
                              </td>
                              <td className="wbMono wbNoWrap">{maskAccountTail(p.user_id)}</td>
                              <td className="wbNumCol">
                                {p.diary_count} / {p.assessment_count} / {p.checkin_count}
                              </td>
                              <td className="wbTabular wbNoWrap">{formatTime(p.last_activity_at)}</td>
                              <td className="wbNoWrap">
                                <div className="wbActionRow">
                                  <button
                                    type="button"
                                    className="wbGhostBtn wbCompactBtn"
                                    onClick={() => {
                                      setMergeSource(p.user_id);
                                      setSourceProfile(p);
                                    }}
                                  >
                                    设为来源
                                  </button>
                                  <button
                                    type="button"
                                    className="wbTonalBtn wbCompactBtn"
                                    onClick={() => {
                                      setMergeTarget(p.user_id);
                                      setTargetProfile(p);
                                    }}
                                  >
                                    设为保留
                                  </button>
                                </div>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                    <WbPaginationBar
                      page={participantPage}
                      pageSize={PARTICIPANT_PAGE_SIZE}
                      total={participantTotal}
                      hasMore={participantHasMore}
                      busy={searchingParticipants}
                      summaryLabel="参与者检索结果"
                      onPageChange={(nextPage) => void fetchParticipantsPage(nextPage)}
                    />
                  </>
                ) : participantSearched ? (
                  <p className="rdScopeFootnote">当前关键词下暂无匹配参与者。</p>
                ) : null}
              </div>

              {(sourceProfile || targetProfile) ? (
                <div className="wbBenchTwoCol">
                  <article className="wbBenchSubCard">
                    <div className="wbBenchSubCardTop">
                      <h3>来源账号（合并后停用）</h3>
                      <span className="wbPill wbPill--warn">待迁出</span>
                    </div>
                    {sourceProfile ? (
                      <div className="wbDetailKvList">
                        <div className="wbDetailKvRow">
                          <span className="wbDetailKvLabel">脱敏昵称</span>
                          <span className="wbDetailKvValue">{maskNickname(sourceProfile.nickname)}</span>
                        </div>
                        <div className="wbDetailKvRow">
                          <span className="wbDetailKvLabel">匿名编号与尾号</span>
                          <span className="wbDetailKvValue wbMono">
                            {sourceProfile.anonymous_id}（{maskAccountTail(sourceProfile.user_id)}）
                          </span>
                        </div>
                        <div className="wbDetailKvRow">
                          <span className="wbDetailKvLabel">角色 / 最近活跃</span>
                          <span className="wbDetailKvValue wbTabular">
                            {displayActorRole(sourceProfile.role)} / {formatTime(sourceProfile.last_activity_at)}
                          </span>
                        </div>
                      </div>
                    ) : (
                      <p className="rdScopeFootnote">尚未从检索结果选择来源账号。</p>
                    )}
                  </article>

                  <article className="wbBenchSubCard">
                    <div className="wbBenchSubCardTop">
                      <h3>保留账号（继续使用）</h3>
                      <span className="wbPill wbPill--teal">主账号</span>
                    </div>
                    {targetProfile ? (
                      <div className="wbDetailKvList">
                        <div className="wbDetailKvRow">
                          <span className="wbDetailKvLabel">脱敏昵称</span>
                          <span className="wbDetailKvValue">{maskNickname(targetProfile.nickname)}</span>
                        </div>
                        <div className="wbDetailKvRow">
                          <span className="wbDetailKvLabel">匿名编号与尾号</span>
                          <span className="wbDetailKvValue wbMono">
                            {targetProfile.anonymous_id}（{maskAccountTail(targetProfile.user_id)}）
                          </span>
                        </div>
                        <div className="wbDetailKvRow">
                          <span className="wbDetailKvLabel">角色 / 最近活跃</span>
                          <span className="wbDetailKvValue wbTabular">
                            {displayActorRole(targetProfile.role)} / {formatTime(targetProfile.last_activity_at)}
                          </span>
                        </div>
                      </div>
                    ) : (
                      <p className="rdScopeFootnote">尚未从检索结果选择保留账号。</p>
                    )}
                  </article>
                </div>
              ) : null}

              <div className="wbEditorGrid2">
                <label className="wbFormField">
                  <span>来源账号标识（将被停用）</span>
                  <input
                    value={mergeSource}
                    placeholder="从上方检索点击「设为来源」或粘贴工单编号"
                    onChange={(event) => {
                      setMergeSource(event.target.value);
                      if (sourceProfile && sourceProfile.user_id !== event.target.value) setSourceProfile(null);
                    }}
                  />
                </label>
                <label className="wbFormField">
                  <span>保留账号标识（继续使用）</span>
                  <input
                    value={mergeTarget}
                    placeholder="从上方检索点击「设为保留」或粘贴工单编号"
                    onChange={(event) => {
                      setMergeTarget(event.target.value);
                      if (targetProfile && targetProfile.user_id !== event.target.value) setTargetProfile(null);
                    }}
                  />
                </label>
                <label className="wbFormField">
                  <span>合并原因</span>
                  <select value={mergeReason} onChange={(event) => setMergeReason(event.target.value)}>
                    <option value="identity_conflict">快捷登录身份冲突</option>
                    <option value="duplicate_participant_account">重复参与者账号</option>
                    <option value="manual_recovery">人工核对恢复</option>
                  </select>
                </label>
                <div className="wbFormField" style={{ alignSelf: "end" }}>
                  <button
                    className="primaryButton wbAutoBtn"
                    type="button"
                    disabled={busy || !mergeSource.trim() || !mergeTarget.trim()}
                    onClick={() => void createMergeCandidate()}
                  >
                    生成只读合并预览
                  </button>
                </div>
              </div>

              <div className="wbToolbar wbToolbar--split">
                <form
                  className="wbInlineSearchForm"
                  onSubmit={(event) => {
                    event.preventDefault();
                    if (mergeWorkflowLookupId.trim()) {
                      void reloadMergeWorkflowById(mergeWorkflowLookupId.trim());
                    }
                  }}
                >
                  <input
                    type="text"
                    aria-label="按合并工作流编号查询状态"
                    value={mergeWorkflowLookupId}
                    placeholder="输入已有合并工作流编号查询最新状态"
                    onChange={(event) => setMergeWorkflowLookupId(event.target.value)}
                  />
                  <button
                    type="submit"
                    className="wbGhostBtn wbCompactBtn"
                    disabled={busy || !mergeWorkflowLookupId.trim()}
                  >
                    查询工作流
                  </button>
                </form>
                {mergeWorkflow ? (
                  <button
                    type="button"
                    className="wbGhostBtn wbCompactBtn"
                    disabled={busy}
                    onClick={() => void reloadMergeWorkflowById(mergeWorkflow.id)}
                  >
                    重新读取当前工作流
                  </button>
                ) : null}
              </div>

              {mergeConflictNotice ? (
                <div className="wbToast wbToast--error" role="alert">
                  <span>{mergeConflictNotice}</span>
                  <button
                    type="button"
                    className="wbToastDismiss"
                    aria-label="关闭冲突提示"
                    onClick={() => setMergeConflictNotice("")}
                  >
                    ×
                  </button>
                </div>
              ) : null}

              {mergeMessage ? (
                <div className="wbSoftBand" role="status" aria-live="polite">
                  <span>{mergeMessage}</span>
                </div>
              ) : null}

              {mergeWorkflow ? (
                <article className="wbLatestRunCard" aria-label="账号合并候选预览">
                  <div className="wbBenchSubCardTop">
                    <div>
                      <div className="wbPillGroup">
                        <span className="wbPill wbPill--teal">
                          {MERGE_STATUS_LABELS[mergeWorkflow.status] || mergeWorkflow.status}
                        </span>
                        <span className="wbPill wbPill--neutral wbTabular">
                          版本 v{mergeWorkflow.version}
                        </span>
                      </div>
                      <h3 style={{ marginTop: 6 }} className="wbTabular">
                        共 {mergeWorkflow.total_records} 条业务记录待迁移
                      </h3>
                    </div>
                    <span className="wbMuted wbMono">工作流：{mergeWorkflow.id}</span>
                  </div>
                  <div className="wbSubheaderMeta">
                    <span>来源账号：{maskAccountTail(mergeWorkflow.source_user_id)}</span>
                    <span>保留账号：{maskAccountTail(mergeWorkflow.target_user_id)}</span>
                    <span>更新时间：{formatTime(mergeWorkflow.updated_at)}</span>
                  </div>
                  <p className="rdScopeFootnote">
                    {mergeWorkflow.modules.map((item) => `${item.label} ${item.count} 条`).join(" / ") ||
                      "当前无业务记录需要迁移"}
                  </p>
                  {mergeWorkflow.rollback_until ? (
                    <span className="wbMuted wbTabular">
                      撤销窗口截止：{formatTime(mergeWorkflow.rollback_until)}
                    </span>
                  ) : null}
                  <div className="wbActionRow">
                    {mergeWorkflow.status === "candidate" ? (
                      <button
                        className="secondaryButton wbAutoBtn"
                        type="button"
                        disabled={busy}
                        onClick={() => void executeMergeAction("confirm")}
                      >
                        人工确认预览无误
                      </button>
                    ) : null}
                    {mergeWorkflow.status === "confirmed" ? (
                      <button
                        className="wbDangerBtn wbAutoBtn"
                        type="button"
                        disabled={busy}
                        onClick={() => {
                          setMergeConfirmAction("execute");
                          setMergeConfirmSuffix("");
                        }}
                      >
                        执行合并（需二次确认）
                      </button>
                    ) : null}
                    {mergeWorkflow.status === "executed" ? (
                      <button
                        className="primaryButton wbAutoBtn"
                        type="button"
                        disabled={busy}
                        onClick={() => void executeMergeAction("verify")}
                      >
                        核对迁移结果
                      </button>
                    ) : null}
                    {["executed", "verified"].includes(mergeWorkflow.status) ? (
                      <button
                        className="wbDangerOutlineBtn wbAutoBtn"
                        type="button"
                        disabled={busy}
                        onClick={() => {
                          setMergeConfirmAction("rollback");
                          setMergeConfirmSuffix("");
                        }}
                      >
                        撤销合并（需二次确认）
                      </button>
                    ) : null}
                  </div>
                </article>
              ) : null}
            </div>
          ) : (
            <div className="wbEmptyPane wbEmptyPane--compact">
              <p>参与者账号冲突合并操作仅对具名管理员开放。</p>
            </div>
          )}
        </section>
      ) : null}

      {activeTab === "events" ? (
        <section className="wbPane wbBenchPane" aria-label="安全事件记录">
          <div className="wbPaneHeader">
            <div>
              <h2>安全事件记录</h2>
              <p className="rdScopeFootnote wbTabular">
                服务端分页查询：当前筛选共 {eventsTotal} 条（本页展示 {data?.events.length ?? 0} 条）
              </p>
            </div>
            <WbSegmentedTabs
              compact
              ariaLabel="按处置状态筛选安全事件"
              layoutId="security-events-status-tabs"
              options={eventFilterOptions}
              value={eventFilter}
              onChange={(nextStatus) => {
                setEventFilter(nextStatus);
                setEventPage(1);
              }}
            />
          </div>

          {data?.events.length ? (
            <>
              <div className="wbRunHistoryList">
                {data.events.map((item) => {
                  const eventId = item.id;
                  const eventType = item.event_type || "";
                  const eventStatus = item.status || "open";
                  const severity = item.severity || "medium";
                  const sessionNote = sessionSubmittedNotes[eventId];
                  return (
                    <article key={eventId} className="wbBenchSubCard">
                      <div className="wbBenchSubCardTop">
                        <div>
                          <h3>{EVENT_TYPE_LABELS[eventType] || eventType}</h3>
                          <span className="wbMuted wbMono">{eventType}</span>
                        </div>
                        <div className="wbPillGroup">
                          <span
                            className={
                              severity === "high" || severity === "critical"
                                ? "wbPill wbPill--danger"
                                : "wbPill wbPill--warn"
                            }
                          >
                            级别：{SEVERITY_LABELS[severity] || severity}
                          </span>
                          <span className={statusPillClass(eventStatus)}>{statusLabel(eventStatus)}</span>
                        </div>
                      </div>
                      <div className="wbSubheaderMeta wbTabular">
                        <span>记录时间：{formatTime(item.created_at)}</span>
                        {item.request_id ? (
                          <span>
                            请求编号：<code className="wbMono">{item.request_id}</code>
                          </span>
                        ) : null}
                        {item.resolved_at ? <span>处理时间：{formatTime(item.resolved_at)}</span> : null}
                      </div>
                      {sessionNote ? (
                        <p className="rdScopeFootnote">
                          本次会话已写入审计日志的处置备注：{sessionNote}（共享列表默认脱敏不回显）
                        </p>
                      ) : eventStatus === "resolved" ? (
                        <p className="rdScopeFootnote">
                          已完成处置并写入后端审计日志（为保护隐私，共享列表不回显备注原文）。
                        </p>
                      ) : null}
                      {isAdmin && eventStatus === "open" ? (
                        <div className="wbActionRow">
                          <button
                            className="secondaryButton wbCompactBtn"
                            type="button"
                            disabled={busy}
                            onClick={() => {
                              setResolvingEvent(item);
                              setResolutionNote("");
                            }}
                          >
                            标记已处理（填写备注）
                          </button>
                        </div>
                      ) : null}
                    </article>
                  );
                })}
              </div>
              <WbPaginationBar
                page={eventPage}
                pageSize={EVENT_PAGE_SIZE}
                total={eventsTotal}
                busy={loading}
                summaryLabel={
                  eventFilter === "open"
                    ? "待处理安全事件"
                    : eventFilter === "resolved"
                      ? "已处理安全事件"
                      : "全部安全事件"
                }
                onPageChange={setEventPage}
              />
            </>
          ) : (
            <div className="wbEmptyPane wbEmptyPane--compact">
              <strong>{loading ? "正在读取安全事件…" : "当前筛选条件下没有安全事件"}</strong>
              <p>异常登录锁定、停用账号拦截或角色变更事件发生时将自动记录于此。</p>
            </div>
          )}
        </section>
      ) : null}

      {mergeConfirmAction && mergeWorkflow ? (
        <div
          className="wbModalBackdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="merge-confirm-title"
          onClick={(event) => {
            if (event.target === event.currentTarget && !busy) {
              setMergeConfirmAction(null);
              setMergeConfirmSuffix("");
            }
          }}
        >
          <div className="wbModalCard">
            <h3 id="merge-confirm-title">
              {mergeConfirmAction === "execute" ? "二次确认：执行参与者账号合并" : "二次确认：撤销本次账号合并"}
            </h3>
            <p>
              {mergeConfirmAction === "execute"
                ? `即将把来源账号（${maskAccountTail(mergeWorkflow.source_user_id)}）下的 ${mergeWorkflow.total_records} 条业务记录迁移至保留账号（${maskAccountTail(targetAccountIdForConfirm)}），并停用来源账号。操作日志与来源映射将完整保留。`
                : `即将撤销本次合并（工作流 ${mergeWorkflow.id}，当前版本 v${mergeWorkflow.version}），恢复来源账号与迁移记录。当前步骤重试会复用稳定幂等键。`}
            </p>
            <div className="wbFormField">
              <label htmlFor="merge-confirm-suffix">
                请输入保留账号尾号 6 位（<code className="wbMono">{expectedMergeSuffix}</code>）以确认：
              </label>
              <input
                id="merge-confirm-suffix"
                type="text"
                autoComplete="off"
                value={mergeConfirmSuffix}
                disabled={busy}
                placeholder={`输入 ${expectedMergeSuffix}`}
                onChange={(event) => setMergeConfirmSuffix(event.target.value)}
              />
            </div>
            <div className="wbModalActions">
              <button
                type="button"
                className="secondaryButton wbAutoBtn"
                disabled={busy}
                onClick={() => {
                  setMergeConfirmAction(null);
                  setMergeConfirmSuffix("");
                }}
              >
                取消
              </button>
              <button
                type="button"
                className="wbDangerBtn wbAutoBtn"
                disabled={busy || !mergeSuffixMatched}
                onClick={() => void executeMergeAction(mergeConfirmAction)}
              >
                {busy
                  ? "处理中…"
                  : mergeConfirmAction === "execute"
                    ? "确认执行合并"
                    : "确认撤销合并"}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {resolvingEvent ? (
        <div
          className="wbModalBackdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="resolve-event-title"
          onClick={(event) => {
            if (event.target === event.currentTarget && !busy) {
              setResolvingEvent(null);
              setResolutionNote("");
            }
          }}
        >
          <div className="wbModalCard">
            <h3 id="resolve-event-title">标记安全事件为已处理</h3>
            <p>
              事件类型：
              <strong>
                {EVENT_TYPE_LABELS[resolvingEvent.event_type] || resolvingEvent.event_type}
              </strong>
              （记录时间：{formatTime(resolvingEvent.created_at)}）
            </p>
            <div className="wbFormField">
              <label htmlFor="resolve-event-note">
                处置核对备注（必填，将随请求写入后端审计日志，限 {MAX_RESOLUTION_NOTE_LEN} 字）
              </label>
              <div className="wbTemplateBar">
                {EVENT_NOTE_TEMPLATES.map((tpl) => (
                  <button
                    key={tpl}
                    type="button"
                    className="wbTemplateBtn"
                    disabled={busy}
                    onClick={() => setResolutionNote(tpl)}
                  >
                    {tpl}
                  </button>
                ))}
              </div>
              <textarea
                id="resolve-event-note"
                rows={3}
                maxLength={MAX_RESOLUTION_NOTE_LEN}
                value={resolutionNote}
                disabled={busy}
                placeholder="简要写明排查核对结论，例如已确认非异常攻击或已完成凭证轮换"
                onChange={(event) => setResolutionNote(event.target.value)}
              />
              <span className="wbMuted wbTabular">
                {resolutionNote.trim().length} / {MAX_RESOLUTION_NOTE_LEN}
              </span>
            </div>
            <div className="wbModalActions">
              <button
                type="button"
                className="secondaryButton wbAutoBtn"
                disabled={busy}
                onClick={() => {
                  setResolvingEvent(null);
                  setResolutionNote("");
                }}
              >
                取消
              </button>
              <button
                type="button"
                className="primaryButton wbAutoBtn"
                disabled={busy || !resolutionNote.trim()}
                onClick={() => void confirmResolveEvent()}
              >
                {busy ? "提交中…" : "确认标记已处理"}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </section>
  );
}
