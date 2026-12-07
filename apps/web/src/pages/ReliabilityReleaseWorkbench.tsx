// Author: Antigravity | Date: 2026-12-07 | Tool created by Antigravity
import { useCallback, useEffect, useMemo, useState } from "react";

import type { ReliabilityJob, ReliabilityWorkbench } from "../../../../shared/types/api";
import { downloadTextFile } from "../components/admin/benchmarkLabels";
import { PageHeader } from "../components/WebUi";
import { getStoredAuthUser } from "../services/authState";
import { formatSafeHomeError, safeHomeApi } from "../services/safehomeApi";
import { formatRoleScope } from "../utils/displayLabels";

type ReliabilityTabKey = "observability" | "resilience" | "drills";
type JobFilterKey = "all" | "dead_letter" | "active" | "completed";

interface ToastMessage {
  text: string;
  tone: "success" | "info" | "error";
}

const DRILL_LABELS: Record<string, string> = {
  content_missing: "内容文件缺失",
  database_timeout: "数据库响应超时",
  provider_failure: "外部依赖异常",
  token_invalidated: "登录凭证失效",
  duplicate_message: "重复消息拦截",
  artifact_corrupted: "规则或模型文件损坏",
};

const DRILL_EXPECTED_LABELS: Record<string, string> = {
  readiness_blocked_and_recoverable_message: "就绪检查阻断并返回可恢复提示，不暴露内部堆栈",
  transaction_rollback_and_retryable_error: "自动回滚数据库事务并返回可安全重试错误码",
  backoff_or_safe_degradation: "触发退避重试或安全降级，保障核心静态支持可用",
  "401_and_relogin_path": "返回 401 鉴权提示并引导安全重新登录",
  idempotent_single_delivery: "幂等键拦截重复投递，保证单次送达不重发",
  hash_rejection_and_runtime_block: "校验哈希失败后立即阻断加载并触发告警",
};

const JOB_STATUS_LABELS: Record<string, string> = {
  pending: "排队中",
  leased: "执行中",
  retrying: "重试等待",
  running: "执行中",
  completed: "已完成",
  failed: "执行失败",
  dead_letter: "待人工恢复",
};

const JOB_TYPE_LABELS: Record<string, string> = {
  notification_delivery: "站内与订阅通知投递",
  research_analysis_job: "在线探索性研究分析",
  ai_qa_generation: "研究沙盒问答任务",
  report_generation: "阶段报告生成",
};

const T36_JOURNEY_LABELS: Record<string, string> = {
  messages: "站内消息与订阅通知",
  checkins: "练习打卡提交",
  login: "登录与身份会话",
  research_analysis: "在线探索性研究分析",
  ai_qa: "内部研究问答沙盒",
  therapeutic_assessment: "协作式评估人工复核",
};

const ENGINE_LABELS: Record<string, string> = {
  "notification_deliveries+reliable_jobs": "通知投递表 + 可靠任务队列",
  transactional_business_write: "事务型业务写库",
  identity_lifecycle: "身份生命周期状态机",
  research_analysis_jobs: "研究分析异步任务引擎",
  "ai_qa_sessions+reliable_jobs": "问答会话表 + 可靠任务队列",
  versioned_human_review: "版本化人工复核队列",
};

const CONCURRENCY_LABELS: Record<string, string> = {
  lease: "租约锁控制",
  unique_business_key: "业务唯一键防重",
  identity_unique_key: "身份唯一键约束",
  lease_holder_and_state_machine: "租约持有人与状态机乐观锁",
  session_version: "会话版本号乐观锁",
  expected_version: "期望版本号乐观锁",
};

const RETRY_LABELS: Record<string, string> = {
  exponential_backoff: "指数退避重试",
  client_safe_retry: "客户端幂等安全重试",
  bounded_provider_retry: "有限次数通道重试",
  bounded_backoff: "有界退避重试",
  provider_adapter_bounded_retry: "适配器有界重试",
  review_queue_safe_retry: "复核队列安全重试",
};

const DELETION_SCOPE_LABELS: Record<string, string> = {
  messages_and_notifications: "消息与通知记录范围",
  feedback_and_training: "反馈与练习打卡范围",
  account_identity: "账号身份与令牌范围",
  derived_artifact_tombstone: "派生研究制品墓碑清理",
  therapeutic_assessment: "协作式评估记录范围",
};

const FEATURE_FLAG_LABELS: Record<string, string> = {
  participant_journey: "参与者核心成长动线",
  training_feedback_adaptive_ranking: "训练卡与反馈自适应排序",
  research_operations_write: "研究工作台运营写入能力",
  content_governance_publish: "内容版本治理发布入口",
  ai_qa_sandbox: "内部研究问答沙盒",
  offline_benchmark: "离线情感与网络评测基准",
  affective_computing: "离线情绪计算实验模块",
  social_network_analysis: "群体社会网络描述分析",
  participant_ai_qa: "参与者端智能问答（长期关闭）",
};

const ENV_LABELS: Record<string, string> = {
  local_synthetic: "本地模拟观测",
  test_cloud_evidence_pending: "测试云观测（待补齐）",
};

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

function percent(value: number | undefined): string {
  return typeof value === "number" ? `${Math.round(value * 1000) / 10}%` : "—";
}

function shortHash(value?: unknown): string {
  const raw = String(value || "");
  if (!raw) return "—";
  return raw.length > 16 ? `${raw.slice(0, 10)}…${raw.slice(-6)}` : raw;
}

function jobStatusPillClass(status: string): string {
  if (status === "completed") return "wbPill wbPill--teal";
  if (status === "dead_letter" || status === "failed") return "wbPill wbPill--danger";
  if (status === "retrying" || status === "leased") return "wbPill wbPill--warn";
  return "wbPill wbPill--neutral";
}

export function ReliabilityReleaseWorkbench() {
  const actor = getStoredAuthUser();
  const isAdmin = actor?.role === "admin";
  const canPackage = actor?.role === "admin" || actor?.role === "supervisor";

  const [activeTab, setActiveTab] = useState<ReliabilityTabKey>("observability");
  const [data, setData] = useState<ReliabilityWorkbench | null>(null);
  const [selectedSnapshotId, setSelectedSnapshotId] = useState<string>("");
  const [jobFilter, setJobFilter] = useState<JobFilterKey>("all");
  const [scenario, setScenario] = useState("provider_failure");
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<ToastMessage | null>(null);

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
        const next = await safeHomeApi.getReliabilityWorkbench();
        setData(next);
        setSelectedSnapshotId((current) => {
          if (current && next.slo_snapshots.some((snap) => snap.id === current)) return current;
          return next.slo_snapshots[0]?.id || "";
        });
        if (!silent) {
          notify("已刷新核心链路观测指标、后台任务队列与演练归档。", "success");
        }
      } catch (error) {
        notify(formatSafeHomeError(error, "可靠性运行数据暂时无法读取，请稍后重试。"), "error");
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
    } catch (error) {
      notify(formatSafeHomeError(error, "操作未能完成，请稍后重试。"), "error");
    } finally {
      setBusy(false);
    }
  }

  const activeSnapshot = useMemo(() => {
    const snapshots = data?.slo_snapshots || [];
    if (!snapshots.length) return null;
    return snapshots.find((item) => item.id === selectedSnapshotId) || snapshots[0];
  }, [data?.slo_snapshots, selectedSnapshotId]);

  const activeMetrics = activeSnapshot?.metrics || {};

  const deadLetters = useMemo(
    () => (data?.jobs || []).filter((item) => item.status === "dead_letter"),
    [data?.jobs],
  );

  const filteredJobs = useMemo(() => {
    const jobs = data?.jobs || [];
    if (jobFilter === "dead_letter") return jobs.filter((item) => item.status === "dead_letter");
    if (jobFilter === "completed") return jobs.filter((item) => item.status === "completed");
    if (jobFilter === "active") {
      return jobs.filter((item) => ["pending", "leased", "retrying"].includes(item.status));
    }
    return jobs;
  }, [data?.jobs, jobFilter]);

  const selectedScenarioMeta = useMemo(
    () => (data?.registry.fault_scenarios || []).find((item) => item.scenario === scenario),
    [data?.registry.fault_scenarios, scenario],
  );

  function handleDownloadEvidencePackage(pkg: Record<string, unknown>, index: number) {
    const id = String(pkg.id || `package-${index + 1}`);
    downloadTextFile(
      JSON.stringify(pkg, null, 2),
      `safehome_reliability_evidence_${id}.json`,
      "application/json; charset=utf-8",
    );
    notify(`已下载脱敏工程核对包 JSON（${id}）。`, "success");
  }

  const drillRuns = data?.drill_runs || [];
  const evidencePackages = data?.evidence_packages || [];
  const enabledFlagsCount = (data?.feature_flags || []).filter((flag) => flag.enabled).length;

  return (
    <section className="dashboardShell reliabilityWorkbench governanceDesk wbBenchStack" aria-label="可靠性与发布证据">
      <PageHeader className="dashboardHeader">
        <div>
          <h1>可靠性与发布证据</h1>
          <p className="summary">
            只读核对核心业务链路响应观测、后台任务重试队列、功能开关状态，并运行本地故障恢复演练与工程核对包归档。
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
          <span className="wbPill wbPill--warn">云端环境指标待采集</span>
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

      <ol className="releaseSignalRail" aria-label="发布检查阶段">
        <li className="isReady">
          <span>1</span>
          <div>
            <strong>本地工程验证</strong>
            <small>请求追踪、幂等防重、任务重试、死信恢复与回滚机制已接通</small>
          </div>
        </li>
        <li className="isPending">
          <span>2</span>
          <div>
            <strong>测试云持续观测</strong>
            <small>待补齐云端网关、数据库恢复与多终端实测窗口记录</small>
          </div>
        </li>
        <li className="isBlocked">
          <span>3</span>
          <div>
            <strong>正式上线签署</strong>
            <small>生产 SLO 冻结与灰度放行保持锁定，待运维、安全与项目负责人签署核准</small>
          </div>
        </li>
      </ol>

      <div className="wbToolbar wbToolbar--split">
        <div className="wbSegmented" role="tablist" aria-label="可靠性工作台页签">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "observability"}
            className="wbSegmentedBtn"
            onClick={() => setActiveTab("observability")}
          >
            链路观测与队列
            <span className="wbSegmentedCount wbTabular">{data?.registry.journeys.length ?? 9}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "resilience"}
            className="wbSegmentedBtn"
            onClick={() => setActiveTab("resilience")}
          >
            容错与功能开关
            <span className="wbSegmentedCount wbTabular">
              {enabledFlagsCount}/{data?.feature_flags.length ?? 9}
            </span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "drills"}
            className="wbSegmentedBtn"
            onClick={() => setActiveTab("drills")}
          >
            恢复演练与归档
            <span className="wbSegmentedCount wbTabular">
              {drillRuns.length + evidencePackages.length}
            </span>
          </button>
        </div>
        <div className="wbPillGroup">
          <span className="wbPill wbPill--neutral">生产 SLO 冻结：关闭</span>
          <span className="wbPill wbPill--neutral">生产灰度放行：关闭</span>
        </div>
      </div>

      {activeTab === "observability" ? (
        <div className="wbReliabilitySplit">
          <section className="wbPane wbBenchPane" aria-label="核心链路 SLO 观测表">
            <div className="wbPaneHeader">
              <div>
                <h2>核心链路 SLO 观测表</h2>
                <p className="rdScopeFootnote wbTabular">
                  {activeSnapshot
                    ? `${ENV_LABELS[activeSnapshot.environment] || activeSnapshot.environment} | 近 ${activeSnapshot.window_minutes} 分钟窗口 | 采集于 ${formatTime(activeSnapshot.created_at)}`
                    : "尚未采集本地观测快照，所有链路显示待采集状态"}
                </p>
              </div>
              <div className="wbActionRow">
                {(data?.slo_snapshots.length || 0) > 1 ? (
                  <select
                    className="wbSelect"
                    aria-label="切换历史观测快照"
                    value={activeSnapshot?.id || ""}
                    onChange={(event) => setSelectedSnapshotId(event.target.value)}
                  >
                    {(data?.slo_snapshots || []).map((snap, idx) => (
                      <option key={snap.id} value={snap.id}>
                        {idx === 0 ? "最新快照" : `历史 #${idx + 1}`}（{formatTime(snap.created_at)}）
                      </option>
                    ))}
                  </select>
                ) : null}
                {isAdmin ? (
                  <button
                    className="primaryButton wbAutoBtn"
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      void act("已采集最新本地核心链路 SLO 观测快照。", () =>
                        safeHomeApi.createReliabilitySloSnapshot(),
                      )
                    }
                  >
                    采集最新快照
                  </button>
                ) : null}
              </div>
            </div>

            <div className="wbTableScroll">
              <table className="wbMiniTable wbSloTable">
                <thead>
                  <tr>
                    <th>核心业务链路</th>
                    <th className="wbNumCol">请求数</th>
                    <th className="wbNumCol">成功率</th>
                    <th className="wbNumCol">P50 / P95 耗时</th>
                    <th className="wbNumCol">恢复率</th>
                    <th>观测状态</th>
                  </tr>
                </thead>
                <tbody>
                  {(data?.registry.journeys || []).map((journey) => {
                    const metric = activeMetrics[journey.journey_id];
                    const requests = metric?.requests ?? 0;
                    const hasTraffic = requests > 0;
                    return (
                      <tr key={journey.journey_id}>
                        <td>
                          <strong>{journey.label}</strong>
                          <div className="wbMuted wbMono">{journey.journey_id}</div>
                        </td>
                        <td className="wbNumCol">{requests}</td>
                        <td className="wbNumCol">{hasTraffic ? percent(metric?.success_rate) : "—"}</td>
                        <td className="wbNumCol wbNoWrap">
                          {hasTraffic && metric
                            ? `${metric.latency_p50_ms} / ${metric.latency_p95_ms} ms`
                            : "—"}
                        </td>
                        <td className="wbNumCol">{hasTraffic ? percent(metric?.recovery_rate) : "—"}</td>
                        <td className="wbNoWrap">
                          {hasTraffic ? (
                            <span
                              className={
                                (metric?.error_rate ?? 0) > 0.05
                                  ? "wbPill wbPill--danger"
                                  : "wbPill wbPill--teal"
                              }
                            >
                              {(metric?.error_rate ?? 0) > 0.05 ? "存在异常" : "运行平稳"}
                            </span>
                          ) : (
                            <span className="wbPill wbPill--neutral">暂无样本</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>

          <section className="wbPane wbBenchPane wbPaneSticky" aria-label="后台任务恢复队列">
            <div className="wbPaneHeader">
              <div>
                <h2>后台任务恢复队列</h2>
                <p className="rdScopeFootnote wbTabular">
                  {deadLetters.length} 项待人工恢复，共 {data?.jobs.length ?? 0} 项队列记录
                </p>
              </div>
              <select
                className="wbSelect"
                aria-label="按任务状态筛选"
                value={jobFilter}
                onChange={(event) => setJobFilter(event.target.value as JobFilterKey)}
              >
                <option value="all">全部状态</option>
                <option value="dead_letter">待人工恢复（死信）</option>
                <option value="active">排队与重试中</option>
                <option value="completed">已完成</option>
              </select>
            </div>

            {filteredJobs.length ? (
              <div className="wbRunHistoryList">
                {filteredJobs.slice(0, 12).map((job: ReliabilityJob) => (
                  <article key={job.id} className="wbBenchSubCard">
                    <div className="wbBenchSubCardTop">
                      <div>
                        <h3>{JOB_TYPE_LABELS[job.job_type] || job.job_type}</h3>
                        <span className="wbMuted wbMono">{job.job_type}</span>
                      </div>
                      <span className={jobStatusPillClass(job.status)}>
                        {JOB_STATUS_LABELS[job.status] || job.status}
                      </span>
                    </div>
                    <div className="wbSubheaderMeta wbTabular">
                      <span>来源模块：{job.source_type}</span>
                      <span>
                        已尝试 {job.attempt_count}/{job.max_attempts} 次
                      </span>
                      <span>更新：{formatTime(job.updated_at)}</span>
                    </div>
                    {job.last_error_code ? (
                      <span className="wbMuted wbMono">最近错误码：{job.last_error_code}</span>
                    ) : null}
                    {isAdmin && job.status === "dead_letter" ? (
                      <div className="wbActionRow">
                        <button
                          className="secondaryButton wbCompactBtn"
                          type="button"
                          disabled={busy}
                          onClick={() =>
                            void act("已重新投递死信任务至排队队列。", () =>
                              safeHomeApi.recoverReliabilityJob(job.id),
                            )
                          }
                        >
                          确认依赖恢复后重试
                        </button>
                      </div>
                    ) : null}
                  </article>
                ))}
              </div>
            ) : (
              <div className="wbEmptyPane wbEmptyPane--compact">
                <strong>当前筛选条件下没有异常排队的后台任务</strong>
                <p>所有异步通知与分析任务均运行正常，无死信积压。</p>
              </div>
            )}
          </section>
        </div>
      ) : null}

      {activeTab === "resilience" ? (
        <div className="wbBenchTwoCol">
          <section className="wbPane wbBenchPane" aria-label="关键链路容错配置">
            <div className="wbPaneHeader">
              <div>
                <h2>关键链路容错配置</h2>
                <p className="rdScopeFootnote">幂等、并发锁、失败重试与数据清理范围核对</p>
              </div>
              <span className="wbMuted wbMono">{data?.task36_integration.version || "读取中"}</span>
            </div>

            <div className="wbRunHistoryList">
              {(data?.task36_integration.journeys || []).map((journey) => (
                <article key={journey.id} className="wbBenchSubCard">
                  <div className="wbBenchSubCardTop">
                    <div>
                      <h3>{T36_JOURNEY_LABELS[journey.id] || journey.id}</h3>
                      <span className="wbMuted wbMono">{journey.id}</span>
                    </div>
                    <span className={journey.dead_letter ? "wbPill wbPill--teal" : "wbPill wbPill--neutral"}>
                      {journey.dead_letter ? "支持失败重试与死信恢复" : "事务原子保护"}
                    </span>
                  </div>
                  <div className="wbDetailKvList">
                    <div className="wbDetailKvRow">
                      <span className="wbDetailKvLabel">执行引擎</span>
                      <span className="wbDetailKvValue">
                        {ENGINE_LABELS[journey.engine] || journey.engine}
                        <div className="wbMuted wbMono">{journey.engine}</div>
                      </span>
                    </div>
                    <div className="wbDetailKvRow">
                      <span className="wbDetailKvLabel">并发与重试策略</span>
                      <span className="wbDetailKvValue">
                        {CONCURRENCY_LABELS[journey.concurrency] || journey.concurrency} /{" "}
                        {RETRY_LABELS[journey.retry] || journey.retry}
                        <div className="wbMuted wbMono">
                          {journey.concurrency} / {journey.retry}
                        </div>
                      </span>
                    </div>
                    <div className="wbDetailKvRow">
                      <span className="wbDetailKvLabel">数据清理范围</span>
                      <span className="wbDetailKvValue">
                        {DELETION_SCOPE_LABELS[journey.deletion_scope] || journey.deletion_scope}
                        <div className="wbMuted wbMono">{journey.deletion_scope}</div>
                      </span>
                    </div>
                  </div>
                </article>
              ))}
            </div>
          </section>

          <section className="wbPane wbBenchPane" aria-label="功能开关状态">
            <div className="wbPaneHeader">
              <div>
                <h2>功能开关列表</h2>
                <p className="rdScopeFootnote wbTabular">
                  已开启 {enabledFlagsCount} 项，关闭保护 {(data?.feature_flags.length ?? 0) - enabledFlagsCount} 项
                </p>
              </div>
              <span className="wbPill wbPill--neutral">只读核对视图</span>
            </div>

            <div className="wbRunHistoryList">
              {(data?.feature_flags || []).map((flag) => {
                const rolesZh = formatRoleScope(flag.role_scope);
                return (
                  <article key={flag.flag_name} className="wbBenchSubCard">
                    <div className="wbBenchSubCardTop">
                      <div>
                        <h3>{FEATURE_FLAG_LABELS[flag.flag_name] || flag.flag_name}</h3>
                        <span className="wbMuted wbMono">{flag.flag_name}</span>
                      </div>
                      <span className={flag.enabled ? "wbPill wbPill--teal" : "wbPill wbPill--neutral"}>
                        {flag.enabled ? "已开启" : "已关闭"}
                      </span>
                    </div>
                    <div className="wbSubheaderMeta wbTabular">
                      <span>版本 v{flag.version}</span>
                      <span>灰度比例 {flag.rollout_percent}%</span>
                      <span>适用角色：{rolesZh.join("、") || "—"}</span>
                    </div>
                  </article>
                );
              })}
            </div>
          </section>
        </div>
      ) : null}

      {activeTab === "drills" ? (
        <div className="wbBenchTwoCol">
          <section className="wbPane wbBenchPane" aria-label="演练触发与核对包生成">
            <div className="wbPaneHeader">
              <div>
                <h2>故障恢复演练与核对包生成</h2>
                <p className="rdScopeFootnote">在本地安全沙盒中运行受控场景核验，并导出脱敏工程核对包</p>
              </div>
            </div>

            <div className="wbFormField">
              <label htmlFor="reliability-drill-scenario">选择演练场景</label>
              <select
                id="reliability-drill-scenario"
                value={scenario}
                onChange={(event) => setScenario(event.target.value)}
                disabled={!isAdmin || busy}
              >
                {(data?.registry.fault_scenarios || []).map((item) => (
                  <option key={item.scenario} value={item.scenario}>
                    {DRILL_LABELS[item.scenario] || item.scenario}
                  </option>
                ))}
              </select>
            </div>

            {selectedScenarioMeta ? (
              <div className="wbSoftBand">
                <strong>预期恢复与降级行为</strong>
                <p className="rdScopeFootnote">
                  {DRILL_EXPECTED_LABELS[selectedScenarioMeta.expected] || selectedScenarioMeta.expected}
                </p>
                <span className="wbMuted wbMono">{selectedScenarioMeta.expected}</span>
              </div>
            ) : null}

            <div className="wbActionRow">
              {isAdmin ? (
                <button
                  className="primaryButton wbAutoBtn"
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    void act(
                      `已完成「${DRILL_LABELS[scenario] || scenario}」本地恢复演练并写入归档历史。`,
                      () => safeHomeApi.runReliabilityDrill(scenario),
                    )
                  }
                >
                  {busy ? "执行中…" : "运行恢复演练"}
                </button>
              ) : null}
              {canPackage ? (
                <button
                  className="secondaryButton wbAutoBtn"
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    void act("已生成脱敏工程核对包，可在右侧归档列表下载 JSON。", () =>
                      safeHomeApi.createReliabilityEvidencePackage(),
                    )
                  }
                >
                  生成工程核对包
                </button>
              ) : null}
            </div>

            <details className="wbSourceDetails">
              <summary>查看观测与演练边界说明</summary>
              <p className="rdScopeFootnote" style={{ marginTop: 8 }}>
                本页指标均来自本地工程与固定合成演练统计，不包含参与者记录原文或请求正文；本地演练核验结果不替代测试云实测、安全复核及正式上线人工签署。
              </p>
            </details>
          </section>

          <div className="wbBenchStack">
            <section className="wbPane wbBenchPane" aria-label="故障恢复演练历史">
              <div className="wbPaneHeader">
                <h2>恢复演练历史</h2>
                <span className="wbMuted wbTabular">共 {drillRuns.length} 次</span>
              </div>

              {drillRuns.length ? (
                <div className="wbRunHistoryList">
                  {drillRuns.map((run, idx) => {
                    const scenarioKey = String(run.scenario || "");
                    const runStatus = String(run.status || "passed");
                    const resultObj =
                      run.result && typeof run.result === "object"
                        ? (run.result as Record<string, unknown>)
                        : null;
                    const expectedKey = String(resultObj?.expected || run.expected || "");
                    const measured = resultObj?.observed_is_measured === true;
                    return (
                      <article key={String(run.id || idx)} className="wbBenchSubCard">
                        <div className="wbBenchSubCardTop">
                          <div>
                            <h3>{DRILL_LABELS[scenarioKey] || scenarioKey || "恢复演练"}</h3>
                            <span className="wbMuted wbTabular">{formatTime(String(run.created_at || ""))}</span>
                          </div>
                          <div className="wbPillGroup">
                            <span className="wbPill wbPill--neutral">
                              {measured ? "实测注入" : "合成期望校验"}
                            </span>
                            <span className={runStatus === "passed" ? "wbPill wbPill--teal" : "wbPill wbPill--danger"}>
                              {runStatus === "passed" ? "通过" : "未通过"}
                            </span>
                          </div>
                        </div>
                        <div className="wbSubheaderMeta">
                          <span>摘要：<code className="wbMono">{shortHash(run.artifact_hash)}</code></span>
                          {expectedKey ? (
                            <span>期望行为：{DRILL_EXPECTED_LABELS[expectedKey] || expectedKey}</span>
                          ) : null}
                        </div>
                      </article>
                    );
                  })}
                </div>
              ) : (
                <div className="wbEmptyPane wbEmptyPane--compact">
                  <p>尚未运行故障恢复演练。可在左侧选择场景后点击「运行恢复演练」留档。</p>
                </div>
              )}
            </section>

            <section className="wbPane wbBenchPane" aria-label="工程核对包归档">
              <div className="wbPaneHeader">
                <h2>工程核对包归档</h2>
                <span className="wbMuted wbTabular">共 {evidencePackages.length} 份</span>
              </div>

              {evidencePackages.length ? (
                <div className="wbRunHistoryList">
                  {evidencePackages.map((pkg, idx) => {
                    const pkgData =
                      pkg.package && typeof pkg.package === "object"
                        ? (pkg.package as Record<string, unknown>)
                        : pkg;
                    const counts =
                      pkgData.evidence_counts && typeof pkgData.evidence_counts === "object"
                        ? (pkgData.evidence_counts as Record<string, number>)
                        : null;
                    return (
                      <article key={String(pkg.id || idx)} className="wbBenchSubCard">
                        <div className="wbBenchSubCardTop">
                          <div>
                            <h3 className="wbMono">{String(pkg.id || `核对包 #${idx + 1}`)}</h3>
                            <span className="wbMuted wbTabular">{formatTime(String(pkg.created_at || ""))}</span>
                          </div>
                          <div className="wbActionRow">
                            <span className="wbPill wbPill--warn">待人工上线复核</span>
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
                          {counts ? (
                            <span>
                              快照 {counts.slo_snapshots ?? 0} / 演练 {counts.fault_drills ?? 0} / 观测事件{" "}
                              {counts.observability_events ?? 0}
                            </span>
                          ) : null}
                        </div>
                      </article>
                    );
                  })}
                </div>
              ) : (
                <div className="wbEmptyPane wbEmptyPane--compact">
                  <p>尚未生成工程核对包，点击左侧「生成工程核对包」即可归档并下载脱敏 JSON。</p>
                </div>
              )}
            </section>
          </div>
        </div>
      ) : null}
    </section>
  );
}
