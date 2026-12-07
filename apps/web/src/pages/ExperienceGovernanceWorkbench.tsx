// Author: Antigravity | Date: 2026-12-07 | Tool created by Antigravity
import { useCallback, useEffect, useMemo, useState } from "react";

import type {
  UXAuditRun,
  UXGateStatus,
  UXGovernanceWorkbench,
  UXPageCoverageEntry,
} from "../../../../shared/types/api";
import { downloadTextFile } from "../components/admin/benchmarkLabels";
import { PageHeader } from "../components/WebUi";
import { getStoredAuthUser } from "../services/authState";
import { formatSafeHomeError, safeHomeApi } from "../services/safehomeApi";
import { formatRoleScope } from "../utils/displayLabels";

type UxTabKey = "coverage" | "gates" | "human";
type PlatformFilterKey = "all" | "miniprogram" | "web";

interface ToastMessage {
  text: string;
  tone: "success" | "info" | "error";
}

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
    note: "需在安卓、苹果或微信真机完成实测并上传留痕",
  },
  pending_human_research_evidence: {
    label: "待认知访谈研究证据",
    pill: "wbPill wbPill--warn",
    note: "需完成家长与学生可用性认知访谈并归档研究摘要",
  },
  passed: {
    label: "已通过核验",
    pill: "wbPill wbPill--teal",
    note: "人工核验结论已通过",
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
  local_automated_passed_external_manual_pending: "本地自动门禁通过（待人工真机核验）",
  failed: "存在未通过门禁项",
  passed: "自动门禁通过",
};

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
  const [data, setData] = useState<UXGovernanceWorkbench | null>(null);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<ToastMessage | null>(null);

  // Tab 1: 65-page matrix filters & pagination
  const [platformFilter, setPlatformFilter] = useState<PlatformFilterKey>("all");
  const [draftOnly, setDraftOnly] = useState(false);
  const [highSensitiveOnly, setHighSensitiveOnly] = useState(false);
  const [pageQuery, setPageQuery] = useState("");
  const [matrixPage, setMatrixPage] = useState(1);
  const matrixPageSize = 20;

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
        const next = await safeHomeApi.getUXGovernanceWorkbench();
        setData(next);
        if (!silent) {
          notify("已刷新双端体验覆盖矩阵、自动化无障碍门禁与核对归档。", "success");
        }
      } catch (error) {
        notify(formatSafeHomeError(error, "体验检查清单暂时无法读取，请稍后重试。"), "error");
      }
    },
    [notify],
  );

  useEffect(() => {
    void load(true);
  }, [load]);

  const allPages = data?.registry.pages || [];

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
      const haystack = `${item.title} ${item.path} ${item.workspace} ${wsLabel} ${item.goal}`.toLowerCase();
      return haystack.includes(q);
    });
  }, [allPages, draftOnly, highSensitiveOnly, pageQuery, platformFilter]);

  const totalMatrixPages = Math.max(1, Math.ceil(filteredPages.length / matrixPageSize));
  const safeMatrixPage = Math.min(matrixPage, totalMatrixPages);

  useEffect(() => {
    setMatrixPage(1);
  }, [platformFilter, draftOnly, highSensitiveOnly, pageQuery]);

  const pagedCoverage = useMemo(() => {
    const start = (safeMatrixPage - 1) * matrixPageSize;
    return filteredPages.slice(start, start + matrixPageSize);
  }, [filteredPages, safeMatrixPage]);

  async function packageEvidence() {
    if (!canPackage || busy) return;
    setBusy(true);
    try {
      await safeHomeApi.createUXEvidencePackage();
      await load(true);
      notify("已生成体验核对归档包，可在下方归档列表下载脱敏 JSON。", "success");
    } catch (error) {
      notify(formatSafeHomeError(error, "体验核对包生成失败，请稍后重试。"), "error");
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
  const latestAudit: UXAuditRun | undefined = auditRuns[0];
  const gateKeys = data?.registry.automated_gates || Object.keys(GATE_LABELS);
  const externalGates = data?.external_gates || [];
  const evidencePackages = data?.evidence_packages || [];

  return (
    <section className="dashboardShell uxGovernance governanceDesk wbBenchStack" aria-label="体验与无障碍">
      <PageHeader className="dashboardHeader uxGovernanceHeader">
        <div>
          <h1>体验与无障碍</h1>
          <p className="summary">
            核查小程序与网页端双端页面覆盖、草稿防丢策略、8 项无障碍自动化门禁真实状态与真机人工验收进度。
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
          <span className="wbPill wbPill--warn">真机与人工验收待补齐</span>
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

      <div className="metricGrid wbBenchMetrics" aria-label="体验覆盖关键指标">
        <button
          type="button"
          className="metricCard wbKpiClickable"
          onClick={() => {
            setPlatformFilter("miniprogram");
            setDraftOnly(false);
            setHighSensitiveOnly(false);
            setActiveTab("coverage");
          }}
        >
          <span>小程序页面</span>
          <strong className="wbTabular">{counts.mini}</strong>
          <small className="wbMetricSub">点击筛选小程序页面清单</small>
        </button>
        <button
          type="button"
          className="metricCard wbKpiClickable"
          onClick={() => {
            setPlatformFilter("web");
            setDraftOnly(false);
            setHighSensitiveOnly(false);
            setActiveTab("coverage");
          }}
        >
          <span>网页端路由</span>
          <strong className="wbTabular">{counts.web}</strong>
          <small className="wbMetricSub">点击筛选网页端路由清单</small>
        </button>
        <button
          type="button"
          className="metricCard wbKpiClickable"
          onClick={() => {
            setPlatformFilter("all");
            setDraftOnly(true);
            setHighSensitiveOnly(false);
            setActiveTab("coverage");
          }}
        >
          <span>开启草稿保护</span>
          <strong className="wbTabular">{counts.draft}</strong>
          <small className="wbMetricSub">点击查看高价值输入防丢页</small>
        </button>
        <button
          type="button"
          className="metricCard wbKpiClickable"
          onClick={() => {
            setPlatformFilter("all");
            setDraftOnly(false);
            setHighSensitiveOnly(true);
            setActiveTab("coverage");
          }}
        >
          <span>高敏感内容页</span>
          <strong className="wbTabular">{counts.sensitive}</strong>
          <small className="wbMetricSub">点击排查高敏感隐私与风险页</small>
        </button>
      </div>

      <div className="wbToolbar wbToolbar--split">
        <div className="wbSegmented" role="tablist" aria-label="体验与无障碍工作台页签">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "coverage"}
            className="wbSegmentedBtn"
            onClick={() => setActiveTab("coverage")}
          >
            双端覆盖矩阵
            <span className="wbSegmentedCount wbTabular">{counts.total}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "gates"}
            className="wbSegmentedBtn"
            onClick={() => setActiveTab("gates")}
          >
            自动化无障碍门禁
            <span className="wbSegmentedCount wbTabular">{gateKeys.length}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "human"}
            className="wbSegmentedBtn"
            onClick={() => setActiveTab("human")}
          >
            真机核验与归档
            <span className="wbSegmentedCount wbTabular">{externalGates.length}</span>
          </button>
        </div>
        <div className="wbPillGroup">
          <span className="wbPill wbPill--neutral">
            真机验收：{data?.human_device_acceptance_approved ? "已批准" : "未批准"}
          </span>
          <span className="wbPill wbPill--neutral">
            认知访谈研究：{data?.formative_research_approved ? "已批准" : "未批准"}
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
              <p className="rdScopeFootnote">
                保持核心动线稳定清晰，降低高频育儿场景下的查找与认知负担。
              </p>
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
              <p className="rdScopeFootnote">
                按待处理、参与者、内容、研究与导出、系统状态五组组织，保留全部深链直达。
              </p>
            </section>
          </div>

          <section className="wbPane wbBenchPane" aria-label="双端 65 页体验覆盖清单">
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
                <div className="wbSegmented" role="group" aria-label="按端别筛选">
                  <button
                    type="button"
                    className="wbSegmentedBtn"
                    aria-pressed={platformFilter === "all"}
                    onClick={() => setPlatformFilter("all")}
                  >
                    全部 {counts.total}
                  </button>
                  <button
                    type="button"
                    className="wbSegmentedBtn"
                    aria-pressed={platformFilter === "miniprogram"}
                    onClick={() => setPlatformFilter("miniprogram")}
                  >
                    小程序 {counts.mini}
                  </button>
                  <button
                    type="button"
                    className="wbSegmentedBtn"
                    aria-pressed={platformFilter === "web"}
                    onClick={() => setPlatformFilter("web")}
                  >
                    网页端 {counts.web}
                  </button>
                </div>
                <button
                  type="button"
                  className="wbToggleChip"
                  aria-pressed={draftOnly}
                  onClick={() => setDraftOnly((prev) => !prev)}
                >
                  仅看草稿保护（{counts.draft}）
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
                    type="search"
                    aria-label="搜索页面标题、路径或分组"
                    value={pageQuery}
                    placeholder="搜索标题、路由路径或分组"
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
                      <th>页面标题与路由路径</th>
                      <th>所属分组</th>
                      <th>适用角色</th>
                      <th>草稿保护</th>
                      <th>敏感度</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pagedCoverage.map((item) => {
                      const sens = SENSITIVITY_META[item.sensitivity] || SENSITIVITY_META.low;
                      const rolesZh = formatRoleScope(item.roles);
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
                          </td>
                          <td className="wbNoWrap">{WORKSPACE_LABELS[item.workspace] || item.workspace}</td>
                          <td>{rolesZh.join("、") || "—"}</td>
                          <td className="wbNoWrap">
                            {item.draft_required ? (
                              <span className="wbPill wbPill--teal">已开启防丢</span>
                            ) : (
                              <span className="wbMuted">无需草稿</span>
                            )}
                          </td>
                          <td className="wbNoWrap">
                            <span className={sens.pill}>{sens.label}</span>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="wbEmptyPane wbEmptyPane--compact">
                <strong>未检索到匹配的页面覆盖条目</strong>
                <p>请放宽端别、草稿保护或敏感度筛选条件。</p>
              </div>
            )}

            <div className="wbPagerBar">
              <span className="wbMuted wbTabular">
                第 {(safeMatrixPage - 1) * matrixPageSize + (pagedCoverage.length ? 1 : 0)} 至{" "}
                {(safeMatrixPage - 1) * matrixPageSize + pagedCoverage.length} 页，共 {filteredPages.length} 页（第{" "}
                {safeMatrixPage} / {totalMatrixPages} 屏）
              </span>
              <div className="wbActionRow">
                <button
                  type="button"
                  className="secondaryButton wbCompactBtn"
                  disabled={safeMatrixPage <= 1}
                  onClick={() => setMatrixPage((prev) => Math.max(1, prev - 1))}
                >
                  上一页
                </button>
                <button
                  type="button"
                  className="secondaryButton wbCompactBtn"
                  disabled={safeMatrixPage >= totalMatrixPages}
                  onClick={() => setMatrixPage((prev) => Math.min(totalMatrixPages, prev + 1))}
                >
                  下一页
                </button>
              </div>
            </div>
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
                    : "尚未留档自动化门禁审计结果，以下 8 项按真实未运行状态展示"}
                </p>
              </div>
              <span className={auditRuns.length ? "wbPill wbPill--teal" : "wbPill wbPill--neutral"}>
                累计留档 {auditRuns.length} 次
              </span>
            </div>

            {!latestAudit ? (
              <div className="wbSoftBand" role="status">
                <strong>未运行（待执行自动门禁）</strong>
                <p className="rdScopeFootnote">
                  当前环境累计留档 0 次自动化无障碍审计运行记录。系统严禁在未运行状态下预设通过标记，待自动化脚本上报真实审计结果后自动更新各项状态与问题数。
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
                    <span className="wbMuted wbMono">{gate}</span>
                  </article>
                );
              })}
            </div>
          </section>

          <section className="wbPane wbBenchPane" aria-label="历史自动化审计记录">
            <div className="wbPaneHeader">
              <h2>历史自动化审计记录</h2>
              <span className="wbMuted wbTabular">共 {auditRuns.length} 条</span>
            </div>
            {auditRuns.length ? (
              <div className="wbRunHistoryList">
                {auditRuns.map((run) => {
                  const gateEntries = Object.entries(run.results || {});
                  const passedCount = gateEntries.filter(([, val]) => val.status === "passed").length;
                  const failedCount = gateEntries.filter(([, val]) => val.status === "failed").length;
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
                          <span className={failedCount > 0 ? "wbPill wbPill--danger" : "wbPill wbPill--teal"}>
                            通过 {passedCount} / {gateEntries.length}
                          </span>
                          <span className="wbPill wbPill--neutral">
                            {AUDIT_STATUS_LABELS[run.status] || run.status}
                          </span>
                        </div>
                      </div>
                      <details className="wbSourceDetails">
                        <summary>展开 8 项门禁明细（摘要 {shortHash(run.artifact_hash)}）</summary>
                        <div className="wbTableScroll" style={{ marginTop: 10 }}>
                          <table className="wbMiniTable">
                            <thead>
                              <tr>
                                <th>检查项</th>
                                <th>状态</th>
                                <th className="wbNumCol">检查数</th>
                                <th className="wbNumCol">问题数</th>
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
            ) : (
              <div className="wbEmptyPane wbEmptyPane--compact">
                <strong>暂无历史自动化无障碍审计记录</strong>
                <p>在本地或测试云运行自动化无障碍门禁并留档后，此处将展示历次检查明细与哈希摘要。</p>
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
                <p className="rdScopeFootnote">
                  严格按后端真实状态区分真机实测证据与认知访谈研究证据，禁止绕过人工核验硬锁。
                </p>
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
                体验核对包仅汇总双端页面覆盖率、自动化门禁运行状态与待补齐人工项清单，绝不包含访谈原话或参与者个人信息；大字号、读屏、真机兼容与认知访谈研究必须在正式发布前由具名人员补齐核验签署。
              </p>
            </details>
          </section>

          <section className="wbPane wbBenchPane" aria-label="体验核对包归档列表">
            <div className="wbPaneHeader">
              <h2>体验核对包归档列表</h2>
              <span className="wbMuted wbTabular">共 {evidencePackages.length} 份</span>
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
                        <span>摘要：<code className="wbMono">{shortHash(pkg.artifact_hash)}</code></span>
                        {coverage ? (
                          <span>
                            双端覆盖 {coverage.total ?? 0} 页（小程序 {coverage.miniprogram ?? 0} / 网页{" "}
                            {coverage.web ?? 0}）
                          </span>
                        ) : null}
                        {audits ? (
                          <span>
                            自动审计留档 {audits.total ?? 0} 次（通过 {audits.passed ?? 0} 次）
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
                <p>点击上方「生成体验核对包」即可归档当前覆盖与门禁状态，并支持一键下载脱敏 JSON。</p>
              </div>
            )}
          </section>
        </div>
      ) : null}
    </section>
  );
}
