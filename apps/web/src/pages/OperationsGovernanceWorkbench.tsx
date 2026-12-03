import { PageHeader, SectionNavigation } from "../components/WebUi";
import { useCallback, useEffect, useMemo, useState } from "react";

import type { OperationsGovernanceWorkbench, OperationsIncident, OperationsReleasePackage } from "../../../../shared/types/api";
import { getStoredAuthUser } from "../services/authState";
import { safeHomeApi } from "../services/safehomeApi";
import { displayActorRole } from "../utils/displayLabels";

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

const INCIDENT_LABELS: Record<OperationsIncident["incident_type"], string> = {
  unauthorized_access: "越权访问",
  data_leak: "数据泄漏风险",
  severe_adverse_event: "严重不良事件",
  ai_safety_failure: "安全策略异常",
};

const RISK_LABELS: Record<string, string> = {
  low: "低风险",
  medium: "中风险",
  high: "高风险",
};

const ENV_LABELS: Record<string, string> = {
  local_synthetic: "本地模拟环境",
  staging: "预发布环境",
  production: "正式环境",
};

const DOMAIN_LABELS: Record<string, string> = {
  research: "研究审核",
  psychology: "心理审核",
  security: "安全审核",
};

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : "运营治理记录暂时无法读取，请稍后重试。";
}

function shortHash(value?: string): string {
  return value ? `${value.slice(0, 10)}…${value.slice(-6)}` : "—";
}

export function OperationsGovernanceWorkbench() {
  const actor = getStoredAuthUser();
  const isAdmin = actor?.role === "admin";
  const canEvidence = isAdmin || actor?.role === "supervisor";
  const [data, setData] = useState<OperationsGovernanceWorkbench | null>(null);
  const [packageVersion, setPackageVersion] = useState(`ops-${new Date().toISOString().slice(0, 10)}-v1`);
  const [riskLevel, setRiskLevel] = useState<"low" | "medium" | "high">("high");
  const [incidentType, setIncidentType] = useState<OperationsIncident["incident_type"]>("ai_safety_failure");
  const [incidentCapability, setIncidentCapability] = useState("");
  const [status, setStatus] = useState("正在读取能力清单、版本发布包、回放与事件记录…");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const next = await safeHomeApi.getOperationsGovernanceWorkbench();
    setData(next);
    setIncidentCapability((current) => current || next.registry.capabilities[0]?.id || "");
    setStatus("已刷新能力目录、版本发布包、聚合监测与应急处置状态。");
  }, []);

  useEffect(() => {
    load().catch((error) => setStatus(messageOf(error)));
  }, [load]);

  const summary = useMemo(() => ({
    capabilities: data?.registry.capability_count || 0,
    operations: data?.registry.operation_count || 0,
    cards: data?.asset_cards.cards.length || 0,
    incidents: data?.incidents.filter((item) => item.status !== "closed").length || 0,
  }), [data]);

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

  function approvalDomain(): "research" | "psychology" | "security" | null {
    if (actor?.role === "researcher") return "research";
    if (actor?.role === "supervisor") return "psychology";
    if (actor?.role === "admin") return "security";
    return null;
  }

  function packageActions(item: OperationsReleasePackage) {
    const domain = approvalDomain();
    return (
      <div className="opsActionRow">
        {["proposed", "changes_requested", "paused"].includes(item.status) ? (
          <button
            type="button"
            className="secondaryButton"
            disabled={busy}
            onClick={() => void act("正在执行固定基准回放…", () => safeHomeApi.runOperationsReplay(item.id))}
          >
            运行回放校验
          </button>
        ) : null}
        {["proposed", "changes_requested"].includes(item.status) ? (
          <button
            type="button"
            className="primaryButton"
            disabled={busy}
            onClick={() => void act("正在提交独立审核…", () => safeHomeApi.submitOperationsPackage(item.id))}
          >
            提交审核
          </button>
        ) : null}
        {item.status === "under_review" ? (
          <button
            type="button"
            className="secondaryButton"
            disabled={busy}
            onClick={() =>
              void act("正在登记独立审核意见…", () =>
                safeHomeApi.reviewOperationsPackage(item.id, {
                  decision: "recommended",
                  evidence_ref: "evidence://web/operations/independent-review",
                }),
              )
            }
          >
            登记审核建议
          </button>
        ) : null}
        {item.status === "under_review" && domain ? (
          <button
            type="button"
            className="secondaryButton"
            disabled={busy}
            onClick={() =>
              void act(`正在登记${DOMAIN_LABELS[domain]}批准…`, () =>
                safeHomeApi.approveOperationsPackage(item.id, {
                  domain,
                  decision: "approved",
                  evidence_ref: `evidence://web/operations/${domain}`,
                }),
              )
            }
          >
            登记{DOMAIN_LABELS[domain]}批准
          </button>
        ) : null}
        {item.status === "approved" && isAdmin ? (
          <button
            type="button"
            className="primaryButton"
            disabled={busy}
            onClick={() => void act("正在发布至本地模拟环境…", () => safeHomeApi.releaseOperationsPackage(item.id))}
          >
            发布到本地模拟环境
          </button>
        ) : null}
        {item.status === "active_local_synthetic" && isAdmin ? (
          <button
            type="button"
            className="dangerButton"
            disabled={busy}
            onClick={() => void act("正在暂停发布包…", () => safeHomeApi.changeOperationsPackageState(item.id, "pause", "human_selected_safety_pause"))}
          >
            立即暂停
          </button>
        ) : null}
        {item.status === "paused" && isAdmin ? (
          <button
            type="button"
            className="primaryButton"
            disabled={busy}
            onClick={() => void act("正在复核回放并恢复发布包…", () => safeHomeApi.changeOperationsPackageState(item.id, "resume", "human_selected_verified_resume"))}
          >
            复核后恢复
          </button>
        ) : null}
        {item.status === "superseded" && isAdmin ? (
          <button
            type="button"
            className="secondaryButton"
            disabled={busy}
            onClick={() => void act("正在回滚至历史版本…", () => safeHomeApi.rollbackOperationsRuntime(item.id))}
          >
            回滚到此版本
          </button>
        ) : null}
      </div>
    );
  }

  return (
    <section className="dashboardShell operationsGovernance governanceDesk" aria-label="内容与模型运营治理">
      <PageHeader className="dashboardHeader operationsHeader">
        <div>
          <h1>内容、数据与模型运营治理</h1>
          <p className="summary">统一管理能力目录、内容版本发布包、基线回放、运行漂移监测与应急暂停回滚。</p>
        </div>
        <span className="gateBadge gateBlocked">正式上线审批未开启</span>
      </PageHeader>
      <SectionNavigation
        items={[
          { id: "web-operationsgovernanceworkbench-1", label: "能力目录" },
          { id: "web-operationsgovernanceworkbench-2", label: "版本与回放" },
          { id: "web-operationsgovernanceworkbench-3", label: "监测与应急" },
          { id: "web-operationsgovernanceworkbench-4", label: "发布归档" },
        ]}
      />

      <div className="status" role="status" aria-live="polite">{status}</div>

      <div className="opsMetricStrip" aria-label="运营治理摘要">
        <article><strong>{summary.capabilities}</strong><span>能力模块</span></article>
        <article><strong>{summary.operations}</strong><span>受管接口操作</span></article>
        <article><strong>{summary.cards}</strong><span>资产说明卡</span></article>
        <article><strong>{summary.incidents}</strong><span>待处置事件</span></article>
      </div>

      <section className="panel" aria-labelledby="capability-title" id="web-operationsgovernanceworkbench-1" tabIndex={-1}>
        <div className="panelHeading">
          <h2 id="capability-title">能力开放目录与责任归属</h2>
          <span>覆盖 {data?.registry.operation_count || 0} 项操作</span>
        </div>
        <div className="opsCapabilityGrid">
          {(data?.registry.capabilities || []).map((item) => (
            <article key={item.id}>
              <div>
                <strong>{item.title}</strong>
                <span>敏感度：{item.data.sensitivity}</span>
              </div>
              <p>{item.intended_use}</p>
              <small>开放角色：{item.open_roles.map(displayActorRole).join("、")}（{item.operation_ids.length} 项操作）</small>
              <small>责任角色：{item.owner.accountable_role}（{item.owner.named_owner_status}）</small>
            </article>
          ))}
        </div>
      </section>

      <div className="opsColumns" id="web-operationsgovernanceworkbench-2" tabIndex={-1}>
        <section className="panel" aria-labelledby="package-title">
          <div className="panelHeading">
            <h2 id="package-title">版本发布包管理</h2>
          </div>
          <div className="opsCreateRow">
            <label>
              <span>版本号</span>
              <input value={packageVersion} onChange={(event) => setPackageVersion(event.target.value)} />
            </label>
            <label>
              <span>风险分级</span>
              <select value={riskLevel} onChange={(event) => setRiskLevel(event.target.value as typeof riskLevel)}>
                <option value="low">低风险</option>
                <option value="medium">中风险</option>
                <option value="high">高风险</option>
              </select>
            </label>
            <button
              type="button"
              className="primaryButton"
              disabled={busy || !packageVersion.trim()}
              onClick={() =>
                void act("正在生成不可变版本发布包…", () =>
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
          <div className="opsPackageList">
            {(data?.packages || []).map((item) => (
              <article key={item.id}>
                <div className="opsPackageHeading">
                  <div>
                    <strong>{item.package_version}</strong>
                    <span>{STATUS_LABELS[item.status] || item.status}</span>
                  </div>
                  <small>{item.artifact_count} 个制品，摘要 {shortHash(item.manifest_hash)}</small>
                </div>
                <p>
                  {RISK_LABELS[item.risk_level] || item.risk_level}，目标：{ENV_LABELS[item.target_environment] || item.target_environment}，发起人：{item.proposed_by}
                </p>
                <div className="opsApprovalDots" aria-label="各领域审核状态">
                  {(["research", "psychology", "security"] as const).map((domain) => (
                    <span
                      key={domain}
                      className={item.approvals?.some((approval) => approval.domain === domain && approval.decision === "approved") ? "isReady" : "isPending"}
                    >
                      {DOMAIN_LABELS[domain]}
                    </span>
                  ))}
                </div>
                {packageActions(item)}
              </article>
            ))}
            {!data?.packages.length ? <p className="emptyState">暂无版本发布包，创建后需经回放校验与多角色批准方可生效。</p> : null}
          </div>
        </section>

        <section className="panel" aria-labelledby="replay-title">
          <div className="panelHeading">
            <h2 id="replay-title">基线回放校验结果</h2>
          </div>
          <div className="opsReplayList">
            {(data?.packages || []).flatMap((item) =>
              (item.replay_runs || []).slice(0, 1).map((run) => (
                <article key={run.id}>
                  <div>
                    <strong>{item.package_version}</strong>
                    <span className={run.high_severity_regressions ? "isBlocked" : "isReady"}>{run.status}</span>
                  </div>
                  <p>
                    通过 {run.metrics.passed}/{run.metrics.total}，高严重度回归 {run.high_severity_regressions} 项，文案差异 {run.wording_diff_count} 处
                  </p>
                </article>
              )),
            )}
            {!(data?.packages || []).some((item) => item.replay_runs?.length) ? (
              <p className="emptyState">运行发布包回放校验后，此处将显示通过率与文案变更摘要。</p>
            ) : null}
          </div>
        </section>
      </div>

      <div className="opsColumns" id="web-operationsgovernanceworkbench-3" tabIndex={-1}>
        <section className="panel" aria-labelledby="drift-title">
          <div className="panelHeading">
            <h2 id="drift-title">聚合运行监测</h2>
            <button
              type="button"
              className="secondaryButton"
              disabled={busy}
              onClick={() => void act("正在采集脱敏聚合运行指标…", () => safeHomeApi.createOperationsMonitorSnapshot())}
            >
              采集聚合快照
            </button>
          </div>
          <div className="opsDriftList">
            {(data?.monitor_snapshots || []).slice(0, 5).map((item) => (
              <article key={item.id}>
                <div>
                  <strong>{ENV_LABELS[item.environment] || item.environment}（近 {item.window_days} 天）</strong>
                  <span className={item.review_required ? "isPending" : "isReady"}>
                    {item.review_required ? "需人工复核" : "指标平稳"}
                  </span>
                </div>
                <p>{item.drift_signals.map((signal) => signal.metric).join("、") || "当前无超过阈值的波动指标"}</p>
              </article>
            ))}
          </div>
        </section>

        <section className="panel" aria-labelledby="incident-title">
          <div className="panelHeading">
            <h2 id="incident-title">应急暂停与事件记录</h2>
          </div>
          <div className="opsIncidentForm">
            <label>
              <span>涉及能力</span>
              <select value={incidentCapability} onChange={(event) => setIncidentCapability(event.target.value)}>
                {(data?.registry.capabilities || []).map((item) => (
                  <option key={item.id} value={item.id}>{item.title}</option>
                ))}
              </select>
            </label>
            <label>
              <span>事件类型</span>
              <select value={incidentType} onChange={(event) => setIncidentType(event.target.value as OperationsIncident["incident_type"])}>
                {Object.entries(INCIDENT_LABELS).map(([value, label]) => (
                  <option key={value} value={value}>{label}</option>
                ))}
              </select>
            </label>
            <button
              type="button"
              className="dangerButton"
              disabled={busy || !incidentCapability}
              onClick={() =>
                void act("正在暂停目标能力并保全证据…", () =>
                  safeHomeApi.reportOperationsIncident({
                    capability_id: incidentCapability,
                    incident_type: incidentType,
                    severity: "critical",
                    summary_code: "human_reported_governance_incident",
                    evidence_refs: ["evidence://web/operations/human-investigation-required"],
                  }),
                )
              }
            >
              登记并暂停能力
            </button>
          </div>
          <div className="opsIncidentList">
            {(data?.incidents || []).map((item) => (
              <article key={item.id}>
                <div>
                  <strong>{INCIDENT_LABELS[item.incident_type]}</strong>
                  <span>{item.status}</span>
                </div>
                <p>能力模块：{item.capability_id}，保全摘要：{shortHash(item.evidence_hold_hash)}</p>
                <small>已排队 {item.notifications.length} 条通知，目标能力保持暂停状态</small>
              </article>
            ))}
          </div>
        </section>
      </div>

      <section className="panel opsExternalGate" aria-label="发布核对包" id="web-operationsgovernanceworkbench-4" tabIndex={-1}>
        <div>
          <h2>上线前人工核对归档</h2>
          <p className="rdScopeFootnote">汇总当前版本清单、回放结果与事件台账，供研究、心理与运维负责人签署前核验。</p>
          <details className="rdExportHistoryDrawer">
            <summary>查看运营治理边界说明</summary>
            <p className="rdScopeFootnote" style={{ marginTop: 8 }}>
              本地回放与聚合监测用于核验工程基线与触发人工排查，不包含参与者文本原文；正式上线仍须完成外部伦理、安全与双人复核审批。
            </p>
          </details>
        </div>
        {canEvidence ? (
          <button
            type="button"
            className="secondaryButton"
            disabled={busy}
            onClick={() => void act("正在生成发布核对归档包…", () => safeHomeApi.createOperationsEvidencePackage())}
          >
            生成发布核对包
          </button>
        ) : null}
      </section>
    </section>
  );
}
