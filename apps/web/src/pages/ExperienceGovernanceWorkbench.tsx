// Author: Antigravity | Date: 2026-12-14 | Tool created by Antigravity
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import type {
  UXAuditRun,
  UXGateStatus,
  UXPageCoverageEntry,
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
import {
  experienceGovernanceWorkbenchApi,
  type ExperienceGovernanceWorkbenchResponse,
} from "../services/domains/experienceGovernanceWorkbenchApi";
import { createIdempotencyKey, DomainApiError } from "../services/domains/httpClient";
import { formatRoleScope } from "../utils/displayLabels";

type UxTabKey = "coverage" | "gates" | "human";
type PlatformFilterKey = "all" | "miniprogram" | "web";

interface ToastMessage {
  text: string;
  tone: "success" | "info" | "error";
}

interface StructuredErrorState {
  status: number;
  code: string;
  message: string;
}

const ADMIN_REFRESH_EVENT = "safehome:admin-refresh";
const MATRIX_PAGE_SIZE = 20;
const AUDIT_PAGE_SIZE = 10;
const TAB_ORDER: readonly UxTabKey[] = ["coverage", "gates", "human"];

const GATE_LABELS: Record<string, string> = {
  touch_target: "触控目标尺寸",
  contrast: "文字与界面对比度",
  focus_visible: "键盘焦点可见性",
  accessible_name: "无障碍语义名称",
  heading_order: "标题层级结构",
  form_association: "表单标签关联",
  horizontal_overflow: "窄屏横向溢出",
  reduced_motion: "减弱动效偏好适配",
};

const HUMAN_EVIDENCE_LABELS: Record<string, string> = {
  large_text: "大字号阅读适配",
  screen_reader: "读屏软件朗读核验",
  wechat_embedded_browser: "微信内置浏览器兼容",
  android_ios: "安卓与苹果真机实测",
  formative_cognitive_interviews: "用户理解与可用性访谈",
};

const EXTERNAL_STATUS_META: Record<string, { label: string; pill: string; note: string }> = {
  pending_human_device_evidence: {
    label: "待真机证据",
    pill: "wbPill wbPill--warn",
    note: "需在安卓、苹果或微信真机完成实测并留档",
  },
  pending_human_research_evidence: {
    label: "待可用性访谈证据",
    pill: "wbPill wbPill--warn",
    note: "需完成家长与学生可用性访谈并归档摘要",
  },
  passed: {
    label: "已通过核验",
    pill: "wbPill wbPill--teal",
    note: "人工核验已通过",
  },
  approved: {
    label: "已批准",
    pill: "wbPill wbPill--teal",
    note: "已完成签署核准",
  },
  failed: {
    label: "待整改",
    pill: "wbPill wbPill--danger",
    note: "存在阻断性体验问题待修复",
  },
};

const WORKSPACE_LABELS: Record<string, string> = {
  participant: "参与者空间",
  public: "公开引导页",
};

const DATA_SOURCE_LABELS: Record<string, string> = {
  api_or_local_state: "接口或本地状态",
  local_draft_and_api: "本地草稿与接口",
  safehome_api: "服务端接口",
};

const OWNER_LABELS: Record<string, string> = {
  participant_experience: "参与者体验",
  public_experience: "公开入口体验",
  research_operations: "研究运营体验",
};

const PAGE_STATE_LABELS: Record<string, string> = {
  loading: "加载",
  empty: "空态",
  error: "报错",
  retry: "重试",
  success: "成功",
  permission_denied: "无权限",
};

const SENSITIVITY_META: Record<UXPageCoverageEntry["sensitivity"], { label: string; pill: string }> = {
  critical: { label: "极高敏感", pill: "wbPill wbPill--danger" },
  high: { label: "高敏感", pill: "wbPill wbPill--warn" },
  medium: { label: "中敏感", pill: "wbPill wbPill--neutral" },
  low: { label: "一般", pill: "wbPill wbPill--neutral" },
};

const AUDIT_ENV_LABELS: Record<string, string> = {
  local_automated: "本地自动化脚本",
  test_cloud_evidence_pending: "测试云环境（待补齐）",
};

const AUDIT_PLATFORM_LABELS: Record<string, string> = {
  web: "网页端",
  miniprogram: "小程序端",
  cross_platform: "双端综合",
};

const AUDIT_STATUS_LABELS: Record<string, string> = {
  local_automated_passed_external_manual_pending: "本地自动门禁全部通过（待人工真机核验）",
  failed: "存在未通过门禁项",
  manual_required: "含需人工核验项（未计入自动通过）",
  not_run: "含未运行项（未计入自动通过）",
  passed: "自动门禁通过",
};

function classifyApiError(error: unknown, fallback: string): StructuredErrorState {
  if (error instanceof DomainApiError) {
    if (error.status === 401) {
      return {
        status: 401,
        code: error.code,
        message: "当前登录会话已过期或尚未认证，请重新登录后继续查看体验与无障碍治理工作台。",
      };
    }
    if (error.status === 403) {
      return {
        status: 403,
        code: error.code,
        message: error.message || "当前账号暂无体验治理工作台访问或打包权限。",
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

function gateStatusMeta(status?: UXGateStatus): { label: string; pill: string; dot: string } {
  if (status === "passed") {
    return { label: "通过", pill: "wbPill wbPill--teal", dot: "wbDot wbDot--ok" };
  }
  if (status === "failed") {
    return { label: "失败", pill: "wbPill wbPill--danger", dot: "wbDot wbDot--danger" };
  }
  if (status === "manual_required") {
    return { label: "待人工", pill: "wbPill wbPill--warn", dot: "wbDot wbDot--warn" };
  }
  return { label: "未运行", pill: "wbPill wbPill--neutral", dot: "wbDot wbDot--neutral" };
}

function auditRunStatusPillClass(status: string): string {
  if (status === "local_automated_passed_external_manual_pending" || status === "passed") {
    return "wbPill wbPill--teal";
  }
  if (status === "failed") return "wbPill wbPill--danger";
  if (status === "manual_required") return "wbPill wbPill--warn";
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

function shortHash(value?: unknown): string {
  const raw = String(value || "");
  if (!raw) return "—";
  return raw.length > 16 ? `${raw.slice(0, 10)}…${raw.slice(-6)}` : raw;
}

export function ExperienceGovernanceWorkbench() {
  const actor = getStoredAuthUser();
  const canPackage = actor?.role === "admin" || actor?.role === "supervisor";

  const [activeTab, setActiveTab] = useState<UxTabKey>("coverage");
  const [data, setData] = useState<ExperienceGovernanceWorkbenchResponse | null>(null);
  const [latestAuditRun, setLatestAuditRun] = useState<UXAuditRun | null>(null);
  const [auditPage, setAuditPage] = useState(1);

  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [pageError, setPageError] = useState<StructuredErrorState | null>(null);
  const [actionError, setActionError] = useState<StructuredErrorState | null>(null);
  const [toast, setToast] = useState<ToastMessage | null>(null);

  // Tab 1: Coverage matrix filters & pagination
  const [platformFilter, setPlatformFilter] = useState<PlatformFilterKey>("all");
  const [draftOnly, setDraftOnly] = useState(false);
  const [highSensitiveOnly, setHighSensitiveOnly] = useState(false);
  const [pageQuery, setPageQuery] = useState("");
  const [matrixPage, setMatrixPage] = useState(1);

  const reqSeqRef = useRef(0);
  const abortControllerRef = useRef<AbortController | null>(null);
  const coverageSearchRef = useRef<HTMLInputElement | null>(null);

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
      targetAuditPage?: number;
    } = {}): Promise<StructuredErrorState | null> => {
      const targetPage = options.targetAuditPage ?? auditPage;
      const offset = (Math.max(1, targetPage) - 1) * AUDIT_PAGE_SIZE;

      const reqSeq = ++reqSeqRef.current;
      abortControllerRef.current?.abort();
      const controller = new AbortController();
      abortControllerRef.current = controller;

      setLoading(true);
      try {
        const next = await experienceGovernanceWorkbenchApi.getWorkbench(
          { limit: AUDIT_PAGE_SIZE, offset },
          { signal: controller.signal },
        );
        if (reqSeq !== reqSeqRef.current) return null;

        setData(next);
        setPageError(null);
        if (offset === 0) {
          setLatestAuditRun(next.audit_runs[0] || null);
        }
        if (!options.silent) {
          setActionError(null);
          notify("已刷新双端体验覆盖矩阵、自动化无障碍门禁与核对归档。", "success");
        }
        return null;
      } catch (error) {
        if (error instanceof DomainApiError && error.code === "aborted") return null;
        if (reqSeq !== reqSeqRef.current) return null;
        const classified = classifyApiError(error, "体验治理清单暂时无法读取，请稍后重试。");
        setPageError(classified);
        return classified;
      } finally {
        if (reqSeq === reqSeqRef.current) {
          setLoading(false);
        }
      }
    },
    [auditPage, notify],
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

  const allPages = useMemo(() => data?.registry.pages || [], [data?.registry.pages]);

  const counts = useMemo(
    () => ({
      total: allPages.length,
      mini: allPages.filter((item) => item.platform === "miniprogram").length,
      web: allPages.filter((item) => item.platform === "web").length,
      draft: allPages.filter((item) => item.draft_required).length,
      sensitive: allPages.filter((item) => item.sensitivity === "high" || item.sensitivity === "critical").length,
    }),
    [allPages],
  );

  const filteredPages = useMemo(() => {
    const q = pageQuery.trim().toLowerCase();
    return allPages.filter((item) => {
      if (platformFilter !== "all" && item.platform !== platformFilter) return false;
      if (draftOnly && !item.draft_required) return false;
      if (highSensitiveOnly && item.sensitivity !== "high" && item.sensitivity !== "critical") return false;
      if (!q) return true;
      const wsLabel = WORKSPACE_LABELS[item.workspace] || item.workspace;
      const ownerLabel = OWNER_LABELS[item.owner] || item.owner;
      const sourceLabel = DATA_SOURCE_LABELS[item.data_source] || item.data_source;
      const statesText = (item.states || []).map((st) => PAGE_STATE_LABELS[st] || st).join(" ");
      const haystack = `${item.title} ${item.path} ${item.workspace} ${wsLabel} ${item.goal} ${item.primary_action} ${item.data_source} ${sourceLabel} ${item.owner} ${ownerLabel} ${statesText}`.toLowerCase();
      return haystack.includes(q);
    });
  }, [allPages, draftOnly, highSensitiveOnly, pageQuery, platformFilter]);

  const totalMatrixPages = Math.max(1, Math.ceil(filteredPages.length / MATRIX_PAGE_SIZE));
  const safeMatrixPage = Math.min(matrixPage, totalMatrixPages);

  useEffect(() => {
    setMatrixPage(1);
  }, [platformFilter, draftOnly, highSensitiveOnly, pageQuery]);

  const pagedCoverage = useMemo(() => {
    const start = (safeMatrixPage - 1) * MATRIX_PAGE_SIZE;
    return filteredPages.slice(start, start + MATRIX_PAGE_SIZE);
  }, [filteredPages, safeMatrixPage]);

  async function packageEvidence() {
    if (!canPackage || busy) return;
    setBusy(true);
    setActionError(null);
    setToast(null);
    const idempotencyKey = createIdempotencyKey("ux-evidence-package");
    try {
      const created = await experienceGovernanceWorkbenchApi.createEvidencePackage({
        idempotencyKey,
      });
      const createdId = String(created?.id || "");
      const refreshErr = await loadWorkbench({ silent: true, targetAuditPage: auditPage });
      if (refreshErr) {
        setActionError({
          ...refreshErr,
          message: `服务端已生成体验核对包${createdId ? `（${createdId}）` : ""}，但刷新归档列表失败：${refreshErr.message}。最新核对包尚未同步至下方列表，请先点击「重新同步」后再下载。`,
        });
        return;
      }
      setActionError(null);
      notify("体验核对归档包已生成并同步至下方列表，可下载脱敏 JSON。", "success");
    } catch (error) {
      const classified = classifyApiError(error, "体验核对包生成失败，请稍后重试。");
      if (classified.status === 401) {
        setPageError(classified);
      } else if (classified.status === 409) {
        const refreshErr = await loadWorkbench({ silent: true });
        setActionError({
          status: 409,
          code: classified.code,
          message: refreshErr
            ? `打包状态冲突（409）：${classified.message}；且重新读取工作台失败：${refreshErr.message}`
            : `打包状态冲突（409）：${classified.message} 已自动刷新最新归档列表。`,
        });
      } else {
        setActionError(classified);
      }
    } finally {
      setBusy(false);
    }
  }

  function handleDownloadPackage(pkg: Record<string, unknown>, index: number) {
    const id = String(pkg.id || `ux-evidence-${index + 1}`);
    downloadTextFile(
      JSON.stringify(pkg, null, 2),
      `safehome_ux_evidence_${id}.json`,
      "application/json; charset=utf-8",
    );
    notify(`已下载脱敏体验核对包 JSON（${id}）。`, "success");
  }

  const auditRuns = data?.audit_runs || [];
  const auditRunsTotal =
    typeof data?.audit_runs_total === "number"
      ? data.audit_runs_total
      : typeof data?.total === "number"
        ? data.total
        : auditRuns.length;
  const evidencePackages = data?.evidence_packages || [];
  const evidencePackagesTotal =
    typeof data?.evidence_packages_total === "number"
      ? data.evidence_packages_total
      : evidencePackages.length;

  const latestAudit: UXAuditRun | undefined = latestAuditRun || (auditPage === 1 ? auditRuns[0] : undefined);
  const gateKeys = data?.registry.automated_gates || Object.keys(GATE_LABELS);
  const externalGates = data?.external_gates || [];

  const mainTabOptions = useMemo<ReadonlyArray<WbSegmentedOption<UxTabKey>>>(
    () => [
      { value: "coverage", label: "双端覆盖矩阵", count: counts.total },
      { value: "gates", label: "自动化无障碍门禁", count: gateKeys.length },
      { value: "human", label: "真机核验与归档", count: externalGates.length },
    ],
    [counts.total, externalGates.length, gateKeys.length],
  );

  const platformFilterOptions = useMemo<ReadonlyArray<WbSegmentedOption<PlatformFilterKey>>>(
    () => [
      { value: "all", label: "全部", count: counts.total },
      { value: "miniprogram", label: "小程序", count: counts.mini },
      { value: "web", label: "网页端", count: counts.web },
    ],
    [counts.mini, counts.total, counts.web],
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
      setActiveTab("coverage");
      window.requestAnimationFrame(() => coverageSearchRef.current?.focus());
    },
    onEscape: () => {
      setToast(null);
    },
  });

  const evidencePackageSummaryLabel =
    evidencePackagesTotal > evidencePackages.length
      ? `最近 ${evidencePackages.length} 份 / 共 ${evidencePackagesTotal} 份`
      : `共 ${evidencePackagesTotal} 份`;

  return (
    <section className="dashboardShell uxGovernance governanceDesk wbBenchStack" aria-label="体验与无障碍">
      <PageHeader className="dashboardHeader uxGovernanceHeader">
        <div>
          <h1>体验与无障碍</h1>
          <p className="summary">
            核查双端页面登记矩阵、草稿防丢登记要求、8 项无障碍自动门禁状态与真机人工验收归档。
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
          <span className="wbPill wbPill--warn">真机与人工验收待补齐</span>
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
                  : "体验治理数据读取失败"}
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
                  ? "状态冲突提示"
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

      <div className="wbKpiStrip wbKpiStrip--4" role="region" aria-label="体验覆盖关键指标">
        <WbKpiCard
          label="小程序页面"
          value={pageError && !data ? "—" : counts.mini}
          meta="点击筛选小程序页面覆盖清单"
          badge="端侧登记"
          tone="teal"
          active={activeTab === "coverage" && platformFilter === "miniprogram" && !draftOnly && !highSensitiveOnly}
          onClick={() => {
            setPlatformFilter("miniprogram");
            setDraftOnly(false);
            setHighSensitiveOnly(false);
            setActiveTab("coverage");
          }}
        />
        <WbKpiCard
          label="网页端路由"
          value={pageError && !data ? "—" : counts.web}
          meta="点击筛选网页端路由覆盖清单"
          badge="端侧登记"
          tone="default"
          active={activeTab === "coverage" && platformFilter === "web" && !draftOnly && !highSensitiveOnly}
          onClick={() => {
            setPlatformFilter("web");
            setDraftOnly(false);
            setHighSensitiveOnly(false);
            setActiveTab("coverage");
          }}
        />
        <WbKpiCard
          label="需草稿防丢登记"
          value={pageError && !data ? "—" : counts.draft}
          meta="清单要求具备草稿防丢的页面，不代表自动校验已通过"
          badge="登记要求"
          tone="warn"
          active={activeTab === "coverage" && draftOnly}
          onClick={() => {
            setPlatformFilter("all");
            setDraftOnly(true);
            setHighSensitiveOnly(false);
            setActiveTab("coverage");
          }}
        />
        <WbKpiCard
          label="高敏感内容页"
          value={pageError && !data ? "—" : counts.sensitive}
          meta="高敏感与极高敏感隐私或风险交互页面"
          badge={`审计累计 ${auditRunsTotal} 次`}
          tone={counts.sensitive > 0 ? "danger" : "muted"}
          active={activeTab === "coverage" && highSensitiveOnly}
          onClick={() => {
            setPlatformFilter("all");
            setDraftOnly(false);
            setHighSensitiveOnly(true);
            setActiveTab("coverage");
          }}
        />
      </div>

      <div className="wbToolbar wbToolbar--split">
        <WbSegmentedTabs
          ariaLabel="体验与无障碍工作台页签"
          layoutId="ux-governance-main-tabs"
          options={mainTabOptions}
          value={activeTab}
          onChange={setActiveTab}
        />
        <div className="wbPillGroup">
          <span className="wbPill wbPill--neutral">
            真机验收：{data?.human_device_acceptance_approved ? "已批准" : "未批准"}
          </span>
          <span className="wbPill wbPill--neutral">
            可用性访谈：{data?.formative_research_approved ? "已批准" : "未批准"}
          </span>
          <span className="wbPill wbPill--neutral">
            正式上线签署：{data?.release_approved ? "已批准" : "未批准"}
          </span>
        </div>
      </div>

      {activeTab === "coverage" ? (
        <div className="wbBenchStack">
          <div className="wbBenchTwoCol">
            <section className="wbPane wbBenchPane" aria-labelledby="participant-ia-title">
              <div className="wbPaneHeader">
                <h2 id="participant-ia-title">参与者主要入口</h2>
                <span className="wbMuted wbTabular">
                  {(data?.registry.participant_information_architecture || []).length} 个核心动线
                </span>
              </div>
              <div className="wbPillGroup">
                {(data?.registry.participant_information_architecture || ["此刻", "练习", "档案"]).map(
                  (label, index) => (
                    <span key={label} className="wbPill wbPill--teal">
                      {index + 1}. {label}
                    </span>
                  ),
                )}
              </div>
              <p className="rdScopeFootnote">保持三个主入口稳定，降低高频场景查找成本。</p>
            </section>

            <section className="wbPane wbBenchPane" aria-labelledby="researcher-ia-title">
              <div className="wbPaneHeader">
                <h2 id="researcher-ia-title">研究者工作台分组</h2>
                <span className="wbMuted wbTabular">
                  {(data?.registry.researcher_information_architecture || []).length} 个功能分组
                </span>
              </div>
              <div className="wbPillGroup">
                {(data?.registry.researcher_information_architecture || []).map((label) => (
                  <span key={label} className="wbPill wbPill--neutral">
                    {label}
                  </span>
                ))}
              </div>
              <p className="rdScopeFootnote">按待处理、参与者、内容、研究与导出、系统状态五组组织。</p>
            </section>
          </div>

          <section className="wbPane wbBenchPane" aria-label="双端页面体验覆盖清单">
            <div className="wbPaneHeader">
              <div>
                <h2>双端页面覆盖清单</h2>
                <p className="rdScopeFootnote wbTabular">
                  当前筛选 {filteredPages.length} 页（双端合计登记 {counts.total} 页：小程序 {counts.mini} / 网页端 {counts.web}）
                </p>
              </div>
              <span className="wbMuted wbMono">清单版本：{data?.registry.version || "—"}</span>
            </div>

            <div className="wbToolbar wbToolbar--split">
              <div className="wbToolbarGroup">
                <WbSegmentedTabs
                  compact
                  ariaLabel="按端别筛选"
                  layoutId="ux-platform-filter-tabs"
                  options={platformFilterOptions}
                  value={platformFilter}
                  onChange={setPlatformFilter}
                />
                <button
                  type="button"
                  className="wbToggleChip"
                  aria-pressed={draftOnly}
                  onClick={() => setDraftOnly((prev) => !prev)}
                >
                  仅看需草稿防丢（{counts.draft}）
                </button>
                <button
                  type="button"
                  className="wbToggleChip"
                  aria-pressed={highSensitiveOnly}
                  onClick={() => setHighSensitiveOnly((prev) => !prev)}
                >
                  仅看高敏感页（{counts.sensitive}）
                </button>
              </div>
              <div className="wbToolbarGroup">
                <div className="wbSearchBox">
                  <input
                    ref={coverageSearchRef}
                    type="search"
                    aria-label="搜索页面标题、路径、目标、动作或责任域"
                    value={pageQuery}
                    placeholder="搜索标题、路径、目标或责任域"
                    onChange={(event) => setPageQuery(event.target.value)}
                  />
                  {pageQuery ? (
                    <button
                      type="button"
                      className="wbSearchClear"
                      aria-label="清空搜索"
                      onClick={() => setPageQuery("")}
                    >
                      ×
                    </button>
                  ) : null}
                </div>
                {(platformFilter !== "all" || draftOnly || highSensitiveOnly || pageQuery) ? (
                  <button
                    type="button"
                    className="wbGhostBtn"
                    onClick={() => {
                      setPlatformFilter("all");
                      setDraftOnly(false);
                      setHighSensitiveOnly(false);
                      setPageQuery("");
                    }}
                  >
                    重置筛选
                  </button>
                ) : null}
              </div>
            </div>

            {pagedCoverage.length ? (
              <div className="wbMeasureTableScroll">
                <table className="wbMiniTable wbStickyTable">
                  <thead>
                    <tr>
                      <th>端别</th>
                      <th>页面、路径与目标</th>
                      <th>主要动作与数据源</th>
                      <th>覆盖状态与责任域</th>
                      <th>分组与角色</th>
                      <th>草稿防丢要求与敏感度</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pagedCoverage.map((item) => {
                      const sens = SENSITIVITY_META[item.sensitivity] || SENSITIVITY_META.low;
                      const rolesZh = formatRoleScope(item.roles);
                      const stateLabels = (item.states || []).map((st) => PAGE_STATE_LABELS[st] || st);
                      const ownerZh = OWNER_LABELS[item.owner] || item.owner;
                      const dataSourceZh = DATA_SOURCE_LABELS[item.data_source] || item.data_source;
                      return (
                        <tr key={`${item.platform}:${item.path}`}>
                          <td className="wbNoWrap">
                            <span
                              className={
                                item.platform === "miniprogram"
                                  ? "wbPill wbPill--teal"
                                  : "wbPill wbPill--neutral"
                              }
                            >
                              {item.platform === "miniprogram" ? "小程序" : "网页端"}
                            </span>
                          </td>
                          <td>
                            <strong>{item.title}</strong>
                            <div className="wbMuted wbMono">{item.path}</div>
                            {item.goal ? <div className="rdScopeFootnote">{item.goal}</div> : null}
                          </td>
                          <td>
                            <div>{item.primary_action || "—"}</div>
                            <div className="wbMuted">数据源：{dataSourceZh || "—"}</div>
                          </td>
                          <td>
                            <div className="wbPillGroup">
                              <span className="wbPill wbPill--neutral">{ownerZh || "—"}</span>
                              <span className="wbMuted wbTabular">
                                {stateLabels.length} 态：{stateLabels.join("、") || "—"}
                              </span>
                            </div>
                          </td>
                          <td>
                            <div>{WORKSPACE_LABELS[item.workspace] || item.workspace}</div>
                            <div className="wbMuted">{rolesZh.join("、") || "—"}</div>
                          </td>
                          <td className="wbNoWrap">
                            <div className="wbPillGroup">
                              {item.draft_required ? (
                                <span
                                  className="wbPill wbPill--warn"
                                  title="表示清单登记要求该页面具备草稿防丢能力，并非自动化验证结果"
                                >
                                  登记要求：需草稿防丢
                                </span>
                              ) : (
                                <span className="wbMuted">登记无需草稿</span>
                              )}
                              <span className={sens.pill}>{sens.label}</span>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="wbEmptyPane wbEmptyPane--compact">
                <strong>{loading ? "正在加载页面覆盖清单…" : "未检索到匹配的页面覆盖条目"}</strong>
                <p>请放宽端别、草稿要求或敏感度筛选条件。</p>
              </div>
            )}

            <WbPaginationBar
              page={safeMatrixPage}
              pageSize={MATRIX_PAGE_SIZE}
              total={filteredPages.length}
              summaryLabel="筛选页面"
              onPageChange={setMatrixPage}
            />
          </section>
        </div>
      ) : null}

      {activeTab === "gates" ? (
        <div className="wbBenchStack">
          <section className="wbPane wbBenchPane" aria-labelledby="gate-title">
            <div className="wbPaneHeader">
              <div>
                <h2 id="gate-title">8 项自动化无障碍门禁</h2>
                <p className="rdScopeFootnote wbTabular">
                  {latestAudit
                    ? `最近审计：${formatTime(latestAudit.created_at)} | ${AUDIT_PLATFORM_LABELS[latestAudit.platform] || latestAudit.platform} | 视口 ${latestAudit.viewport}`
                    : "尚未留档自动化门禁审计结果，以下 8 项按未运行状态展示"}
                </p>
              </div>
              <div className="wbPillGroup">
                {latestAudit ? (
                  <span className={auditRunStatusPillClass(latestAudit.status)}>
                    {AUDIT_STATUS_LABELS[latestAudit.status] || latestAudit.status}
                  </span>
                ) : null}
                <span className={auditRunsTotal > 0 ? "wbPill wbPill--teal" : "wbPill wbPill--neutral"}>
                  累计留档 {auditRunsTotal} 次
                </span>
              </div>
            </div>

            {!latestAudit ? (
              <div className="wbSoftBand" role="status">
                <strong>未运行（待执行自动门禁）</strong>
                <p className="rdScopeFootnote">
                  暂无自动化无障碍审计记录。接入脚本上报结果后，此处自动更新状态与问题数。
                </p>
              </div>
            ) : null}

            <div className="wbUxGateGrid">
              {gateKeys.map((gate) => {
                const result = latestAudit?.results?.[gate];
                const realStatus: UXGateStatus = result?.status || "not_run";
                const meta = gateStatusMeta(realStatus);
                return (
                  <article key={gate} className="wbUxGateCard">
                    <div className="wbBenchSubCardTop">
                      <span className="wbUxGateTitle">
                        <span className={meta.dot} aria-hidden="true" />
                        <strong>{GATE_LABELS[gate] || gate}</strong>
                      </span>
                      <span className={meta.pill}>{meta.label}</span>
                    </div>
                    <div className="wbSubheaderMeta wbTabular">
                      {result ? (
                        <>
                          <span>已检 {result.checked} 项</span>
                          <span>发现问题 {result.issues} 项</span>
                        </>
                      ) : (
                        <span>未运行（待执行自动门禁）</span>
                      )}
                    </div>
                    {result?.artifact ? (
                      <span className="wbMuted wbMono">产物：{result.artifact}</span>
                    ) : null}
                    <span className="wbMuted wbMono">{gate}</span>
                  </article>
                );
              })}
            </div>
          </section>

          <section className="wbPane wbBenchPane" aria-label="历史自动化审计记录">
            <div className="wbPaneHeader">
              <div>
                <h2>历史自动化审计记录</h2>
                <p className="rdScopeFootnote wbTabular">
                  服务端分页：当前第 {auditPage} 页展示 {auditRuns.length} 条，累计共 {auditRunsTotal} 条
                </p>
              </div>
              <span className="wbMuted wbTabular">
                本页 {auditRuns.length} 条 / 共 {auditRunsTotal} 条
              </span>
            </div>
            {auditRuns.length ? (
              <>
                <div className="wbRunHistoryList">
                  {auditRuns.map((run) => {
                    const gateEntries = Object.entries(run.results || {});
                    const passedCount = gateEntries.filter(([, val]) => val.status === "passed").length;
                    const failedCount = gateEntries.filter(([, val]) => val.status === "failed").length;
                    const pendingCount = gateEntries.filter(
                      ([, val]) => val.status === "not_run" || val.status === "manual_required",
                    ).length;
                    const countPillClass =
                      failedCount > 0
                        ? "wbPill wbPill--danger"
                        : pendingCount > 0 || passedCount < gateEntries.length
                          ? "wbPill wbPill--warn"
                          : "wbPill wbPill--teal";
                    return (
                      <article key={run.id} className="wbBenchSubCard">
                        <div className="wbBenchSubCardTop">
                          <div>
                            <h3>
                              {AUDIT_PLATFORM_LABELS[run.platform] || run.platform}（{run.viewport}）
                            </h3>
                            <span className="wbMuted wbTabular">
                              {formatTime(run.created_at)} | {AUDIT_ENV_LABELS[run.environment] || run.environment}
                            </span>
                          </div>
                          <div className="wbPillGroup">
                            <span className={countPillClass}>
                              通过 {passedCount} / {gateEntries.length}
                              {pendingCount > 0 ? `（待检 ${pendingCount}）` : ""}
                            </span>
                            <span className={auditRunStatusPillClass(run.status)}>
                              {AUDIT_STATUS_LABELS[run.status] || run.status}
                            </span>
                          </div>
                        </div>
                        <details className="wbSourceDetails">
                          <summary>展开 8 项门禁明细与产物（摘要 {shortHash(run.artifact_hash)}）</summary>
                          <div className="wbTableScroll" style={{ marginTop: 10 }}>
                            <table className="wbMiniTable">
                              <thead>
                                <tr>
                                  <th>检查项</th>
                                  <th>状态</th>
                                  <th className="wbNumCol">检查数</th>
                                  <th className="wbNumCol">问题数</th>
                                  <th>证据产物</th>
                                </tr>
                              </thead>
                              <tbody>
                                {gateEntries.map(([gateKey, item]) => {
                                  const m = gateStatusMeta(item.status);
                                  return (
                                    <tr key={gateKey}>
                                      <td>{GATE_LABELS[gateKey] || gateKey}</td>
                                      <td>
                                        <span className={m.pill}>{m.label}</span>
                                      </td>
                                      <td className="wbNumCol">{item.checked}</td>
                                      <td className="wbNumCol">{item.issues}</td>
                                      <td>
                                        {item.artifact ? (
                                          <code className="wbMono">{item.artifact}</code>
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
                        </details>
                      </article>
                    );
                  })}
                </div>
                <WbPaginationBar
                  page={auditPage}
                  pageSize={AUDIT_PAGE_SIZE}
                  total={auditRunsTotal}
                  busy={loading}
                  summaryLabel="历史自动化审计"
                  onPageChange={setAuditPage}
                />
              </>
            ) : (
              <div className="wbEmptyPane wbEmptyPane--compact">
                <strong>{loading ? "正在加载历史审计…" : "暂无历史自动化无障碍审计记录"}</strong>
                <p>运行自动化无障碍门禁并留档后，此处展示历次检查明细与产物摘要。</p>
              </div>
            )}
          </section>
        </div>
      ) : null}

      {activeTab === "human" ? (
        <div className="wbBenchStack">
          <section className="wbPane wbBenchPane" aria-labelledby="external-title">
            <div className="wbPaneHeader">
              <div>
                <h2 id="external-title">真机与人工可用性核验项（{externalGates.length} 项）</h2>
                <p className="rdScopeFootnote">区分真机实测与可用性访谈状态，发布前需补齐人工核验。</p>
              </div>
              {canPackage ? (
                <button
                  className="primaryButton wbAutoBtn"
                  type="button"
                  disabled={busy}
                  onClick={() => void packageEvidence()}
                >
                  {busy ? "打包中…" : "生成体验核对包"}
                </button>
              ) : null}
            </div>

            <div className="wbHumanGateGrid">
              {externalGates.map((item) => {
                const statusInfo = EXTERNAL_STATUS_META[item.status] || {
                  label: "待人工核验",
                  pill: "wbPill wbPill--neutral",
                  note: "需人工补齐验收记录",
                };
                return (
                  <article key={item.gate} className="wbHumanGateCard">
                    <div className="wbBenchSubCardTop">
                      <h3>{HUMAN_EVIDENCE_LABELS[item.gate] || item.gate}</h3>
                      <span className={statusInfo.pill}>{statusInfo.label}</span>
                    </div>
                    <p className="rdScopeFootnote">{statusInfo.note}</p>
                    <span className="wbMuted wbMono">{item.status}</span>
                  </article>
                );
              })}
            </div>

            <details className="wbSourceDetails">
              <summary>查看体验核验与归档边界说明</summary>
              <p className="rdScopeFootnote" style={{ marginTop: 8 }}>
                核对包仅含页面覆盖率、门禁状态与待核验清单，不含参与者原文或个人信息；真机与访谈项需由负责人单独签署。
              </p>
            </details>
          </section>

          <section className="wbPane wbBenchPane" aria-label="体验核对包归档列表">
            <div className="wbPaneHeader">
              <div>
                <h2>体验核对包归档列表</h2>
                <p className="rdScopeFootnote wbTabular">
                  {evidencePackagesTotal > evidencePackages.length
                    ? `仅展示最近 ${evidencePackages.length} 份窗口记录，服务端累计归档 ${evidencePackagesTotal} 份`
                    : `服务端累计归档 ${evidencePackagesTotal} 份`}
                </p>
              </div>
              <span className="wbMuted wbTabular">{evidencePackageSummaryLabel}</span>
            </div>

            {evidencePackages.length ? (
              <div className="wbRunHistoryList">
                {evidencePackages.map((pkg, idx) => {
                  const pkgBody =
                    pkg.package && typeof pkg.package === "object"
                      ? (pkg.package as Record<string, unknown>)
                      : pkg;
                  const coverage =
                    pkgBody.page_coverage && typeof pkgBody.page_coverage === "object"
                      ? (pkgBody.page_coverage as { total?: number; miniprogram?: number; web?: number })
                      : null;
                  const audits =
                    pkgBody.automated_audits && typeof pkgBody.automated_audits === "object"
                      ? (pkgBody.automated_audits as { total?: number; passed?: number })
                      : null;
                  return (
                    <article key={String(pkg.id || idx)} className="wbBenchSubCard">
                      <div className="wbBenchSubCardTop">
                        <div>
                          <h3 className="wbMono">{String(pkg.id || `体验核对包 #${idx + 1}`)}</h3>
                          <span className="wbMuted wbTabular">{formatTime(String(pkg.created_at || ""))}</span>
                        </div>
                        <div className="wbActionRow">
                          <span className="wbPill wbPill--warn">待人工体验复核</span>
                          <button
                            type="button"
                            className="wbTonalBtn wbCompactBtn"
                            onClick={() => handleDownloadPackage(pkg, idx)}
                          >
                            下载脱敏 JSON
                          </button>
                        </div>
                      </div>
                      <div className="wbSubheaderMeta wbTabular">
                        <span>
                          摘要：<code className="wbMono">{shortHash(pkg.artifact_hash)}</code>
                        </span>
                        {coverage ? (
                          <span>
                            双端覆盖 {coverage.total ?? 0} 页（小程序 {coverage.miniprogram ?? 0} / 网页{" "}
                            {coverage.web ?? 0}）
                          </span>
                        ) : null}
                        {audits ? (
                          <span>
                            自动审计留档 {audits.total ?? 0} 次（全部通过 {audits.passed ?? 0} 次）
                          </span>
                        ) : null}
                      </div>
                    </article>
                  );
                })}
              </div>
            ) : (
              <div className="wbEmptyPane wbEmptyPane--compact">
                <strong>尚未生成体验核对归档包</strong>
                <p>点击上方「生成体验核对包」归档当前覆盖与门禁状态，同步后可下载脱敏 JSON。</p>
              </div>
            )}
          </section>
        </div>
      ) : null}
    </section>
  );
}
