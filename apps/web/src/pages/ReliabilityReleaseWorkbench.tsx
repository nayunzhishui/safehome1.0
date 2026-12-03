import { PageHeader, SectionNavigation } from "../components/WebUi";
import { useCallback, useEffect, useMemo, useState } from "react";

import type { ReliabilityWorkbench } from "../../../../shared/types/api";
import { getStoredAuthUser } from "../services/authState";
import { safeHomeApi } from "../services/safehomeApi";
import { displayActorRole } from "../utils/displayLabels";

const DRILL_LABELS: Record<string, string> = {
  content_missing: "内容文件缺失",
  database_timeout: "数据库响应超时",
  provider_failure: "外部依赖异常",
  token_invalidated: "登录凭证失效",
  duplicate_message: "重复消息拦截",
  artifact_corrupted: "规则或模型文件损坏",
};

const JOB_STATUS_LABELS: Record<string, string> = {
  pending: "排队中",
  running: "执行中",
  completed: "已完成",
  failed: "执行失败",
  dead_letter: "待人工恢复",
};

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : "可靠性运行数据暂时无法读取，请稍后重试。";
}

function percent(value: number | undefined): string {
  return typeof value === "number" ? `${Math.round(value * 1000) / 10}%` : "—";
}

export function ReliabilityReleaseWorkbench() {
  const actor = getStoredAuthUser();
  const isAdmin = actor?.role === "admin";
  const canPackage = actor?.role === "admin" || actor?.role === "supervisor";
  const [data, setData] = useState<ReliabilityWorkbench | null>(null);
  const [scenario, setScenario] = useState("provider_failure");
  const [status, setStatus] = useState("正在读取链路观测、任务队列与功能开关状态…");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const next = await safeHomeApi.getReliabilityWorkbench();
    setData(next);
    setStatus("已刷新本地核心链路观测指标、任务队列与演练记录。");
  }, []);

  useEffect(() => {
    load().catch((error) => setStatus(messageOf(error)));
  }, [load]);

  const latestMetrics = useMemo(() => data?.slo_snapshots[0]?.metrics || {}, [data]);
  const deadLetters = (data?.jobs || []).filter((item) => item.status === "dead_letter");

  async function act(label: string, callback: () => Promise<unknown>) {
    setBusy(true);
    setStatus(label);
    try {
      await callback();
      await load();
    } catch (error) {
      setStatus(messageOf(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="dashboardShell reliabilityWorkbench governanceDesk" aria-label="可靠性与发布证据">
      <PageHeader className="dashboardHeader">
        <div>
          <h1>可靠性与发布证据</h1>
          <p className="summary">查看核心业务链路响应情况、后台任务重试队列、功能开关状态，并执行故障恢复演练与归档打包。</p>
        </div>
        <span className="gateBadge gateBlocked">云端环境指标待采集</span>
      </PageHeader>
      <SectionNavigation
        items={[
          { id: "web-reliabilityreleaseworkbench-1", label: "链路观测与任务" },
          { id: "web-reliabilityreleaseworkbench-2", label: "韧性链路与演练" },
        ]}
      />

      <div className="status" role="status" aria-live="polite">{status}</div>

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
            <small>待值班运维、安全隐私与项目负责人完成上线前核准</small>
          </div>
        </li>
      </ol>

      <div className="reliabilityColumns" id="web-reliabilityreleaseworkbench-1" tabIndex={-1}>
        <section className="panel" aria-label="核心链路观测">
          <div className="panelHeading">
            <h2>核心链路最近观测</h2>
            {isAdmin ? (
              <button
                className="primaryButton"
                type="button"
                disabled={busy}
                onClick={() => void act("正在生成本地响应指标快照…", () => safeHomeApi.createReliabilitySloSnapshot())}
              >
                采集最新快照
              </button>
            ) : null}
          </div>
          <div className="journeyMetricList">
            {(data?.registry.journeys || []).map((journey) => {
              const metric = latestMetrics[journey.journey_id];
              return (
                <article key={journey.journey_id}>
                  <div>
                    <strong>{journey.label}</strong>
                    <small>{metric?.requests ?? 0} 次请求</small>
                  </div>
                  <dl>
                    <div><dt>成功率</dt><dd>{percent(metric?.success_rate)}</dd></div>
                    <div><dt>P95 耗时</dt><dd>{metric ? `${metric.latency_p95_ms} ms` : "—"}</dd></div>
                    <div><dt>恢复率</dt><dd>{percent(metric?.recovery_rate)}</dd></div>
                  </dl>
                </article>
              );
            })}
          </div>
        </section>

        <section className="panel" aria-label="任务恢复队列">
          <div className="panelHeading">
            <h2>后台任务恢复队列</h2>
            <span>{deadLetters.length} 项待人工重试</span>
          </div>
          <div className="reliableJobList">
            {(data?.jobs || []).slice(0, 8).map((job) => (
              <article key={job.id}>
                <div>
                  <strong>{job.job_type}</strong>
                  <span className={`jobState jobState-${job.status}`}>{JOB_STATUS_LABELS[job.status] || job.status}</span>
                </div>
                <p>来源模块：{job.source_type}，已尝试 {job.attempt_count}/{job.max_attempts} 次</p>
                {isAdmin && job.status === "dead_letter" ? (
                  <button
                    className="secondaryButton"
                    type="button"
                    disabled={busy}
                    onClick={() => void act("正在重新投递死信任务…", () => safeHomeApi.recoverReliabilityJob(job.id))}
                  >
                    确认依赖恢复后重试
                  </button>
                ) : null}
              </article>
            ))}
            {!data?.jobs.length ? <p className="emptyState">当前没有异常排队的后台任务。</p> : null}
          </div>
        </section>
      </div>

      <div className="reliabilityColumns" id="web-reliabilityreleaseworkbench-2" tabIndex={-1}>
        <section className="panel" aria-label="关键链路韧性配置">
          <div className="panelHeading">
            <h2>关键链路容错配置</h2>
            <span>{data?.task36_integration.version || "读取中"}</span>
          </div>
          <div className="reliableJobList">
            {(data?.task36_integration.journeys || []).map((journey) => (
              <article key={journey.id}>
                <div>
                  <strong>{journey.id}</strong>
                  <span className="jobState jobState-completed">{journey.dead_letter ? "支持失败重试" : "事务保护"}</span>
                </div>
                <p>执行引擎：{journey.engine}，并发策略：{journey.concurrency}</p>
                <small>数据清理范围：{journey.deletion_scope}</small>
              </article>
            ))}
          </div>
        </section>

        <section className="panel" aria-label="功能开关状态">
          <div className="panelHeading">
            <h2>功能开关列表</h2>
          </div>
          <div className="featureFlagList">
            {(data?.feature_flags || []).map((flag) => (
              <article key={flag.flag_name}>
                <div>
                  <strong>{flag.flag_name}</strong>
                  <span>{flag.enabled ? "已开启" : "已关闭"}</span>
                </div>
                <p>版本 v{flag.version}，灰度比例 {flag.rollout_percent}%，适用角色：{flag.role_scope.map(displayActorRole).join("、")}</p>
              </article>
            ))}
          </div>
        </section>

        <section className="panel" aria-label="故障恢复演练">
          <div className="panelHeading">
            <h2>故障恢复演练与归档</h2>
          </div>
          <label className="reliabilitySelect">
            <span>选择演练场景</span>
            <select value={scenario} onChange={(event) => setScenario(event.target.value)} disabled={!isAdmin || busy}>
              {(data?.registry.fault_scenarios || []).map((item) => (
                <option key={item.scenario} value={item.scenario}>
                  {DRILL_LABELS[item.scenario] || item.scenario}
                </option>
              ))}
            </select>
          </label>
          <div className="dashboardActions">
            {isAdmin ? (
              <button
                className="primaryButton"
                type="button"
                disabled={busy}
                onClick={() => void act("正在运行本地故障恢复演练…", () => safeHomeApi.runReliabilityDrill(scenario))}
              >
                运行恢复演练
              </button>
            ) : null}
            {canPackage ? (
              <button
                className="secondaryButton"
                type="button"
                disabled={busy}
                onClick={() => void act("正在打包脱敏工程运行报告…", () => safeHomeApi.createReliabilityEvidencePackage())}
              >
                生成工程核对包
              </button>
            ) : null}
          </div>
          <details className="rdExportHistoryDrawer">
            <summary>查看观测与演练说明</summary>
            <p className="rdScopeFootnote" style={{ marginTop: 8 }}>
              本页指标均来自本地工程与模拟演练统计，不包含参与者记录原文或请求正文，仅供上线前运维核对参考。
            </p>
          </details>
        </section>
      </div>
    </section>
  );
}
