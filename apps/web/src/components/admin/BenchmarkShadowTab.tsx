// Author: Antigravity | Date: 2026-12-14 | Tool created by Antigravity
import { useEffect, useRef, useState } from "react";

import type {
  AffectModelCandidateRegistry,
  OfflineAnnotationGovernance,
  OfflineModelMonitoringStatus,
  OfflineModelReviewQueueItem,
  OfflineModelShadowRun,
  OfflineModelVersion,
} from "../../../../../shared/types/api";
import {
  getRuntimeActionReasonMaxLen,
  MIN_BENCHMARK_REASON_LEN,
  type BenchmarkExternalEvidenceInput,
  type BenchmarkMonitorDrillResult,
  type BenchmarkReleaseGateStatus,
  type BenchmarkRuntimeAction,
  type ReleaseGateState,
} from "../../services/domains/benchmarkWorkbenchApi";
import {
  benchmarkStatusZh,
  CANDIDATE_DETAIL_ZH,
  copyToClipboard,
  GATE_ZH,
} from "./benchmarkLabels";
import { WbPaginationBar } from "./WorkbenchPrimitives";

const METRIC_NAME_ZH: Record<string, string> = {
  mean_input_length_delta: "平均输入长度偏移",
  label_distribution_jsd: "标签分布散度",
  colloquial_style_rate_delta: "口语风格比例变化",
  missing_rate: "特征缺失率",
  abstention_rate: "模型弃答率",
  maximum_subgroup_error_gap: "子群误差最大差值",
  human_overturn_rate: "人工推翻率",
  provider_exception_rate: "依赖异常率",
};

const RUNTIME_ACTION_LABELS: Record<Exclude<BenchmarkRuntimeAction, "threshold_rollback">, string> = {
  readonly_degrade: "切换为只读降级",
  full_disable: "停用离线模型运行",
  model_rollback: "回滚恢复影子模式",
};

export interface BenchmarkShadowTabProps {
  isAdmin: boolean;
  canReview: boolean;
  busy: boolean;
  governance: OfflineAnnotationGovernance | null;
  candidates: AffectModelCandidateRegistry | null;
  modelVersions: OfflineModelVersion[];
  shadowRuns: OfflineModelShadowRun[];
  shadowQueue: OfflineModelReviewQueueItem[];
  shadowQueueTotal: number;
  shadowQueuePage: number;
  shadowQueuePageSize: number;
  shadowQueueLoading: boolean;
  monitoring: OfflineModelMonitoringStatus | null;
  releaseGate: BenchmarkReleaseGateStatus | null;
  lastDrillOutcome: BenchmarkMonitorDrillResult | null;
  runtimeConflictMessage: string;
  onChangeShadowQueuePage: (nextPage: number) => void;
  onRegisterModelVersion: (codeCommit: string) => Promise<boolean>;
  onRunModelShadow: (modelVersionId: string) => Promise<boolean>;
  onReplayModelShadow: (runId: string, modelVersionId: string) => Promise<boolean>;
  onRunMonitorDrill: (
    scenario: "baseline" | "abstention_spike",
    modelVersionId: string,
  ) => Promise<BenchmarkMonitorDrillResult | null>;
  onApplyRuntimeAction: (
    action: BenchmarkRuntimeAction,
    payload: { reason: string; expected_version: number; model_version_id?: string },
  ) => Promise<boolean>;
  onRefreshMonitoring: () => Promise<void>;
  onBuildReleaseGate: () => Promise<boolean>;
  onRecordExternalEvidence: (payload: BenchmarkExternalEvidenceInput) => Promise<boolean>;
  onNotify: (message: string, tone?: "success" | "info" | "error") => void;
}

function formatDateTime(value?: string | null): string {
  if (!value) return "时间未记录";
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  return parsed.toLocaleString("zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function BenchmarkShadowTab({
  isAdmin,
  canReview,
  busy,
  governance,
  candidates,
  modelVersions,
  shadowRuns,
  shadowQueue,
  shadowQueueTotal,
  shadowQueuePage,
  shadowQueuePageSize,
  shadowQueueLoading,
  monitoring,
  releaseGate,
  lastDrillOutcome,
  runtimeConflictMessage,
  onChangeShadowQueuePage,
  onRegisterModelVersion,
  onRunModelShadow,
  onReplayModelShadow,
  onRunMonitorDrill,
  onApplyRuntimeAction,
  onRefreshMonitoring,
  onBuildReleaseGate,
  onRecordExternalEvidence,
  onNotify,
}: BenchmarkShadowTabProps) {
  const [codeCommit, setCodeCommit] = useState("");
  const [evidenceGateId, setEvidenceGateId] = useState("");
  const [evidenceType, setEvidenceType] = useState("");
  const [signerName, setSignerName] = useState("");
  const [sourceEnvironment, setSourceEnvironment] = useState("");
  const [evidenceHash, setEvidenceHash] = useState("");
  const [evidenceNotes, setEvidenceNotes] = useState("");

  // Drift drill confirmation modal state
  const [pendingDrillVersionId, setPendingDrillVersionId] = useState<string | null>(null);
  const drillDialogRef = useRef<HTMLDialogElement>(null);

  // Admin runtime control state (CAS with expected_version + MySQL 191-char budget)
  const [runtimeAction, setRuntimeAction] = useState<
    Exclude<BenchmarkRuntimeAction, "threshold_rollback">
  >("readonly_degrade");
  const [runtimeReason, setRuntimeReason] = useState("研究者工作台人工运行控制演练");
  const [rollbackModelId, setRollbackModelId] = useState("");

  useEffect(() => {
    const dialog = drillDialogRef.current;
    if (!dialog) return;
    if (pendingDrillVersionId) {
      if (!dialog.open) dialog.showModal();
    } else if (dialog.open) {
      dialog.close();
    }
  }, [pendingDrillVersionId]);

  const effectiveRollbackModelId =
    modelVersions.find((item) => item.id === rollbackModelId)?.id || modelVersions[0]?.id || "";
  const maxRuntimeReasonLen = getRuntimeActionReasonMaxLen(runtimeAction);
  const trimmedRuntimeReason = runtimeReason.trim();
  const runtimeReasonValid =
    trimmedRuntimeReason.length >= MIN_BENCHMARK_REASON_LEN &&
    trimmedRuntimeReason.length <= maxRuntimeReasonLen;

  const runtimeMode = monitoring?.runtime_control.mode || "shadow";
  const shadowAllowed = runtimeMode === "shadow";
  const latestMonitorRun = lastDrillOutcome || monitoring?.recent_runs[0] || null;

  // Structured release gate state: distinguish not_generated vs stale vs ready.
  const gateState: ReleaseGateState =
    releaseGate?.gate_state || (releaseGate?.latest ? "ready" : "not_generated");
  const staleReasonText =
    releaseGate?.stale_reason || "已有历史检查包，但当前证据或摘要已失效，请重新生成。";

  const externalGates =
    gateState === "ready" && releaseGate?.latest
      ? releaseGate.latest.checks.filter((check) => check.source === "external_evidence")
      : [];
  const selectedEvidenceGate =
    externalGates.find((check) => check.gate_id === evidenceGateId)?.gate_id ||
    externalGates[0]?.gate_id ||
    "";
  const commitValid = /^[0-9a-f]{40}$/.test(codeCommit);

  async function handleCopyHash(hash: string, label: string) {
    const ok = await copyToClipboard(hash);
    onNotify(ok ? `已复制${label}` : "复制失败，请手动选中复制。", ok ? "success" : "error");
  }

  return (
    <div className="wbBenchStack" aria-label="模型注册与影子执行">
      <section className="wbPane wbBenchPane">
        <div className="wbPaneHeader">
          <div>
            <h2>情感模型版本与影子验证</h2>
            <p className="rdScopeFootnote">
              登记代码提交版本并运行只读影子分析、历史回放与漂移演练，验证模型覆盖率与稳定性。
            </p>
          </div>
          <div className="wbPillGroup">
            <span className="wbPill wbPill--warn">
              {benchmarkStatusZh(governance?.active_data_class || "synthetic")}
            </span>
            {monitoring ? (
              <span
                className={`wbPill ${
                  runtimeMode === "off"
                    ? "wbPill--danger"
                    : runtimeMode === "readonly_degraded"
                      ? "wbPill--warn"
                      : "wbPill--teal"
                }`}
              >
                运行态：{benchmarkStatusZh(runtimeMode)}（v{monitoring.runtime_control.version}）
              </span>
            ) : null}
          </div>
        </div>

        {isAdmin ? (
          <div className="wbInlineFormRow">
            <label className="wbFormField wbInlineGrow" htmlFor="model-code-commit">
              40 位代码提交哈希
              <input
                id="model-code-commit"
                className="wbMono"
                value={codeCommit}
                maxLength={40}
                onChange={(event) => setCodeCommit(event.target.value.trim().toLowerCase())}
                placeholder="输入构建记录提供的 40 位十六进制提交号"
              />
            </label>
            <button
              className="primaryButton wbAutoBtn"
              type="button"
              disabled={busy || !commitValid}
              onClick={async () => {
                const ok = await onRegisterModelVersion(codeCommit);
                if (ok) setCodeCommit("");
              }}
            >
              登记模型版本
            </button>
          </div>
        ) : null}

        {!shadowAllowed && monitoring ? (
          <div
            className={runtimeMode === "off" ? "wbToast wbToast--error" : "wbInlineConfirm"}
            role="alert"
          >
            <div className="wbDetailBlock">
              <strong>
                {runtimeMode === "off"
                  ? "离线模型已触发红色停用，新的只读影子分析已暂停"
                  : "离线模型处于只读降级状态，仅允许查阅历史运行记录"}
              </strong>
              <p className="wbMutedNote">
                当前控制版本 v{monitoring.runtime_control.version}，触发原因：
                <code className="wbMono">{monitoring.runtime_control.reason}</code>
                。历史结果与用户端功能不受影响；如需恢复影子验证，请由管理员在下方运行控制中回滚至已登记模型版本。
              </p>
            </div>
          </div>
        ) : null}

        {modelVersions.length ? (
          <div className="wbBenchCardGrid">
            {modelVersions.map((version) => (
              <article key={version.id} className="wbBenchSubCard">
                <div className="wbBenchSubCardTop">
                  <h3>{version.model_version}</h3>
                  <span className="wbPill wbPill--teal">{benchmarkStatusZh(version.status)}</span>
                </div>
                <p className="wbMuted">
                  候选方案：
                  {candidates?.candidates.find((c) => c.id === version.candidate_id)?.name || "已登记方案"}
                  （特征版本 {version.feature_version}）
                </p>
                <div className="wbCodeCopyRow">
                  <span className="wbMono">
                    数据 {version.dataset_hash.slice(0, 10)} / 提交 {version.code_commit.slice(0, 8)}
                  </span>
                  <button
                    type="button"
                    className="wbGhostBtn wbCompactBtn"
                    onClick={() => void handleCopyHash(version.code_commit, "提交哈希")}
                  >
                    复制提交号
                  </button>
                </div>
                <div className="wbActionRow">
                  <button
                    className="wbTonalBtn wbAutoBtn"
                    disabled={busy || !shadowAllowed}
                    type="button"
                    title={shadowAllowed ? undefined : "当前运行态已停用或只读降级，请先恢复影子模式"}
                    onClick={() => void onRunModelShadow(version.id)}
                  >
                    {shadowAllowed ? "运行影子分析" : "运行态已锁定"}
                  </button>
                </div>
              </article>
            ))}
          </div>
        ) : (
          <div className="wbEmptyPane wbEmptyPane--compact">
            <p>尚未登记模型版本。管理员输入 40 位提交号登记后即可启动只读影子验证。</p>
          </div>
        )}

        {shadowRuns.length ? (
          <div className="wbDetailBlock">
            <h3 className="wbDetailBlockTitle">最近影子分析运行（近 5 条）</h3>
            <div className="wbTableScroll">
              <table className="wbMiniTable">
                <thead>
                  <tr>
                    <th>模型版本</th>
                    <th>状态</th>
                    <th className="wbNumCol">样本量</th>
                    <th className="wbNumCol">覆盖率</th>
                    <th className="wbNumCol">未归类</th>
                    <th className="wbNumCol">待复核</th>
                    <th>操作</th>
                  </tr>
                </thead>
                <tbody>
                  {shadowRuns.slice(0, 5).map((run) => (
                    <tr key={run.id}>
                      <td>
                        <strong>{run.model_version}</strong>
                        {run.limitations.length ? (
                          <div className="wbMuted">{run.limitations.join("；")}</div>
                        ) : null}
                      </td>
                      <td>
                        <span className="wbPill wbPill--neutral">{benchmarkStatusZh(run.status)}</span>
                      </td>
                      <td className="wbNumCol wbTabular">{run.sample_count}</td>
                      <td className="wbNumCol wbTabular">{Math.round(run.coverage_rate * 100)}%</td>
                      <td className="wbNumCol wbTabular">{run.unknown_count}</td>
                      <td className="wbNumCol wbTabular">{run.review_queue_count}</td>
                      <td>
                        <button
                          className="secondaryButton wbCompactBtn"
                          disabled={busy || !shadowAllowed}
                          type="button"
                          title={shadowAllowed ? undefined : "当前运行态已停用或只读降级"}
                          onClick={() => void onReplayModelShadow(run.id, run.model_version_id)}
                        >
                          复现回放
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        ) : null}

        {monitoring ? (
          <div className="wbDetailBlock">
            <div className="wbPaneSubHeader">
              <h3 className="wbDetailBlockTitle">运行时监测、漂移演练与人工控制</h3>
              {canReview && modelVersions[0] ? (
                <div className="wbActionRow">
                  <button
                    className="secondaryButton wbCompactBtn"
                    disabled={busy}
                    type="button"
                    onClick={() => void onRunMonitorDrill("baseline", modelVersions[0].id)}
                  >
                    基线监测
                  </button>
                  <button
                    className="wbDangerOutlineBtn wbCompactBtn"
                    disabled={busy}
                    type="button"
                    onClick={() => setPendingDrillVersionId(modelVersions[0].id)}
                  >
                    漂移演练（触发红色停用）
                  </button>
                </div>
              ) : null}
            </div>

            {lastDrillOutcome ? (
              <div
                className={
                  lastDrillOutcome.gate_status === "red_stopped"
                    ? "wbToast wbToast--error"
                    : lastDrillOutcome.gate_status === "yellow_review"
                      ? "wbInlineConfirm"
                      : "wbToast wbToast--success"
                }
                role={lastDrillOutcome.gate_status === "red_stopped" ? "alert" : "status"}
              >
                <div className="wbDetailBlock">
                  <strong>
                    本次演练结果：{benchmarkStatusZh(lastDrillOutcome.gate_status)}（实际运行态已切换为「
                    {benchmarkStatusZh(lastDrillOutcome.runtime_control.mode)}」，版本 v
                    {lastDrillOutcome.runtime_control.version}）
                  </strong>
                  {lastDrillOutcome.triggers.length > 0 ? (
                    <p className="wbMutedNote wbTabular">
                      触发告警指标：
                      {lastDrillOutcome.triggers
                        .map(
                          (item) =>
                            `${METRIC_NAME_ZH[item.metric] || item.metric} ${item.value}（${
                              item.level === "red" ? "红色阈值" : "黄色阈值"
                            } ${item.threshold}）`,
                        )
                        .join("；")}
                    </p>
                  ) : (
                    <p className="wbMutedNote">各项合成监测指标均处于正常阈值内，未触发降级或停用。</p>
                  )}
                </div>
              </div>
            ) : null}

            <div className="wbBenchKpiStrip">
              <div className="wbBenchKpiCell">
                <span>运行模式</span>
                <strong>{benchmarkStatusZh(monitoring.runtime_control.mode)}</strong>
              </div>
              <div className="wbBenchKpiCell">
                <span>控制版本（CAS）</span>
                <strong className="wbMono">v{monitoring.runtime_control.version}</strong>
              </div>
              <div className="wbBenchKpiCell">
                <span>最近监测状态</span>
                <strong>
                  {latestMonitorRun ? benchmarkStatusZh(latestMonitorRun.gate_status) : "尚未演练"}
                </strong>
              </div>
              <div className="wbBenchKpiCell">
                <span>真实用户数据</span>
                <strong>未接入</strong>
              </div>
            </div>

            {runtimeConflictMessage ? (
              <div className="wbToast wbToast--error" role="alert">
                <div className="wbDetailBlock">
                  <strong>运行控制版本冲突（409）</strong>
                  <p className="wbMutedNote">{runtimeConflictMessage}</p>
                  <div className="wbActionRow">
                    <button
                      type="button"
                      className="secondaryButton wbCompactBtn"
                      disabled={busy}
                      onClick={() => void onRefreshMonitoring()}
                    >
                      刷新最新运行态
                    </button>
                  </div>
                </div>
              </div>
            ) : null}

            {isAdmin ? (
              <div className="wbSoftBand" aria-label="管理员人工运行控制">
                <div className="wbPaneSubHeader">
                  <strong>管理员人工运行控制（携带预期版本 v{monitoring.runtime_control.version}）</strong>
                  <span className="wbPill wbPill--neutral wbTabular">
                    当前原因上限 {maxRuntimeReasonLen} 字
                  </span>
                </div>
                <div className="wbEditorGrid2">
                  <label className="wbFormField" htmlFor="runtime-control-action">
                    控制动作
                    <select
                      id="runtime-control-action"
                      value={runtimeAction}
                      onChange={(event) => {
                        const nextAction = event.target.value as Exclude<
                          BenchmarkRuntimeAction,
                          "threshold_rollback"
                        >;
                        setRuntimeAction(nextAction);
                        const nextMax = getRuntimeActionReasonMaxLen(nextAction);
                        setRuntimeReason((prev) => prev.slice(0, nextMax));
                      }}
                    >
                      <option value="readonly_degrade">只读降级（暂停新影子运行，保留查询）</option>
                      <option value="full_disable">全部停用（切换为 off 停用状态）</option>
                      <option value="model_rollback">回滚恢复影子模式（从停用或降级恢复）</option>
                    </select>
                  </label>
                  {runtimeAction === "model_rollback" ? (
                    <label className="wbFormField" htmlFor="runtime-rollback-model">
                      回滚目标已登记模型版本
                      <select
                        id="runtime-rollback-model"
                        value={effectiveRollbackModelId}
                        onChange={(event) => setRollbackModelId(event.target.value)}
                      >
                        {modelVersions.length ? (
                          modelVersions.map((ver) => (
                            <option key={ver.id} value={ver.id}>
                              {ver.model_version}（{ver.code_commit.slice(0, 8)}）
                            </option>
                          ))
                        ) : (
                          <option value="">请先登记模型版本</option>
                        )}
                      </select>
                    </label>
                  ) : null}
                </div>
                <label className="wbFormField" htmlFor="runtime-control-reason">
                  <span className="wbFieldHeader">
                    <span>
                      操作原因（必填，{MIN_BENCHMARK_REASON_LEN} 至 {maxRuntimeReasonLen} 字，含动作前缀不超过 191 字符）
                    </span>
                    <span className="wbCharCount wbTabular">
                      {trimmedRuntimeReason.length} / {maxRuntimeReasonLen}
                    </span>
                  </span>
                  <input
                    id="runtime-control-reason"
                    value={runtimeReason}
                    maxLength={maxRuntimeReasonLen}
                    onChange={(event) => setRuntimeReason(event.target.value)}
                    placeholder="填写本次降级、停用或回滚恢复的原因说明"
                  />
                </label>
                <div className="wbActionRow">
                  <button
                    type="button"
                    className={runtimeAction === "full_disable" ? "wbDangerBtn wbAutoBtn" : "secondaryButton wbAutoBtn"}
                    disabled={
                      busy ||
                      !runtimeReasonValid ||
                      (runtimeAction === "model_rollback" && !effectiveRollbackModelId)
                    }
                    onClick={async () => {
                      await onApplyRuntimeAction(runtimeAction, {
                        reason: trimmedRuntimeReason,
                        expected_version: monitoring.runtime_control.version,
                        model_version_id:
                          runtimeAction === "model_rollback"
                            ? effectiveRollbackModelId
                            : undefined,
                      });
                    }}
                  >
                    {RUNTIME_ACTION_LABELS[runtimeAction]}
                  </button>
                </div>
              </div>
            ) : null}
          </div>
        ) : null}
      </section>

      <section
        id="shadow-review-queue-section"
        className="wbPane wbBenchPane"
        aria-label="弃答待复核样例队列"
      >
        <div className="wbPaneHeader">
          <div>
            <h2>弃答待复核样例队列</h2>
            <p className="rdScopeFootnote">
              展示影子分析触发弃权策略的合成样例明细；服务端真实累计共 {shadowQueueTotal} 条，不含真实原文或参与者标识。
            </p>
          </div>
          <span className="wbPill wbPill--warn wbTabular">服务端累计 {shadowQueueTotal} 条</span>
        </div>

        {shadowQueueLoading && !shadowQueue.length ? (
          <div className="wbEmptyPane wbEmptyPane--compact">
            <p>正在读取弃答复核队列...</p>
          </div>
        ) : shadowQueue.length ? (
          <div className="wbTableScroll" role="region" aria-label="弃答复核队列明细" tabIndex={0}>
            <table className="wbMiniTable">
              <thead>
                <tr>
                  <th scope="col">合成样例代号</th>
                  <th scope="col">弃答触发原因</th>
                  <th scope="col">关联影子运行</th>
                  <th scope="col">状态</th>
                  <th scope="col">入队时间</th>
                </tr>
              </thead>
              <tbody>
                {shadowQueue.map((item) => (
                  <tr key={item.id}>
                    <td className="wbMono">{item.case_id}</td>
                    <td>{CANDIDATE_DETAIL_ZH[item.reason] || item.reason}</td>
                    <td className="wbMono">{item.shadow_run_id}</td>
                    <td>
                      <span className="wbPill wbPill--warn">{benchmarkStatusZh(item.status)}</span>
                    </td>
                    <td className="wbTabular">{formatDateTime(item.created_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="wbEmptyPane wbEmptyPane--compact">
            <p>当前没有待人工复核的合成弃答样例。</p>
          </div>
        )}

        <WbPaginationBar
          page={shadowQueuePage}
          pageSize={shadowQueuePageSize}
          total={shadowQueueTotal}
          busy={shadowQueueLoading || busy}
          onPageChange={onChangeShadowQueuePage}
          summaryLabel="弃答复核队列"
        />
      </section>

      <section className="wbPane wbBenchPane" aria-label="模型上线准备检查">
        <div className="wbPaneHeader">
          <div>
            <h2>
              上线准备检查（
              {gateState === "ready" && releaseGate?.latest
                ? benchmarkStatusZh(releaseGate.latest.status)
                : gateState === "stale"
                  ? "历史检查包已失效，请重新生成"
                  : "尚未生成发布门禁检查包"}
              ）
            </h2>
            <p className="rdScopeFootnote">
              待解决阻断项：
              <span className="wbTabular">
                {gateState === "ready" && releaseGate?.latest
                  ? `${releaseGate.latest.blockers.length} 项`
                  : gateState === "stale"
                    ? "历史检查包已失效，需重新生成后核对"
                    : "尚未生成检查包"}
              </span>
            </p>
          </div>
          <div className="wbActionRow">
            {gateState === "stale" ? (
              <span className="wbPill wbPill--danger">历史包已失效</span>
            ) : gateState === "not_generated" ? (
              <span className="wbPill wbPill--neutral">尚未生成</span>
            ) : (
              <span className="wbPill wbPill--teal">核验有效</span>
            )}
            {canReview ? (
              <button
                className={gateState === "stale" ? "primaryButton wbAutoBtn" : "secondaryButton wbAutoBtn"}
                disabled={busy}
                type="button"
                onClick={() => void onBuildReleaseGate()}
              >
                {gateState === "stale" ? "重新生成检查证据包" : "生成检查证据包"}
              </button>
            ) : null}
          </div>
        </div>

        {gateState === "stale" ? (
          <div className="wbToast wbToast--error" role="alert">
            <div className="wbDetailBlock">
              <strong>已有历史检查包，但当前证据或摘要已失效</strong>
              <p className="wbMutedNote">{staleReasonText}</p>
            </div>
          </div>
        ) : null}

        {gateState === "ready" && releaseGate?.latest ? (
          <div className="wbTableScroll" role="region" aria-label="上线门禁逐项检查" tabIndex={0}>
            <table className="wbMiniTable">
              <thead>
                <tr>
                  <th scope="col">门禁名称</th>
                  <th scope="col">检查来源</th>
                  <th scope="col" className="wbNumCol">
                    已登记证据
                  </th>
                  <th scope="col">状态</th>
                </tr>
              </thead>
              <tbody>
                {releaseGate.latest.checks.map((check) => (
                  <tr key={check.gate_id}>
                    <td>
                      <strong>{GATE_ZH[check.gate_id] || "其他上线前置项"}</strong>
                    </td>
                    <td>{check.source === "machine_contract" ? "自动检查" : "外部人工证据"}</td>
                    <td className="wbNumCol wbTabular">{check.evidence_count} 条</td>
                    <td>
                      <span className={`wbPill ${check.passed ? "wbPill--teal" : "wbPill--warn"}`}>
                        {check.passed ? "通过" : "待补"}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : gateState === "stale" ? (
          <div className="wbEmptyPane wbEmptyPane--compact">
            <p>
              已有历史检查包，但当前外部证据或校验摘要已发生变化。为避免误读过期门禁结论，请由督导或管理员点击右上角「重新生成检查证据包」。
            </p>
          </div>
        ) : (
          <div className="wbEmptyPane wbEmptyPane--compact">
            <p>
              尚未生成发布门禁检查包。请督导或管理员点击右上角「生成检查证据包」，再逐项核对门禁状态。
            </p>
          </div>
        )}

        {isAdmin ? (
          <details className="wbSourceDetails">
            <summary>登记外部人工证据</summary>
            <p className="wbMuted" style={{ marginTop: "8px" }}>
              请据实填写真人签署的材料及其 SHA-256 校验哈希。登记只更新证据，不代表上线批准。
            </p>
            {externalGates.length ? (
              <form
                className="wbEvidenceForm"
                onSubmit={async (event) => {
                  event.preventDefault();
                  if (busy) return;
                  const ok = await onRecordExternalEvidence({
                    gate_id: selectedEvidenceGate,
                    evidence_type: evidenceType.trim(),
                    signer_name: signerName.trim(),
                    source_environment: sourceEnvironment.trim(),
                    evidence_hash: evidenceHash.trim().toLowerCase(),
                    notes: evidenceNotes.trim() || undefined,
                    simulated_agent: false,
                  });
                  if (ok) {
                    setEvidenceHash("");
                    setEvidenceNotes("");
                  }
                }}
              >
                <div className="wbEditorGrid2">
                  <label className="wbFormField" htmlFor="external-gate">
                    外部人工门禁项
                    <select
                      id="external-gate"
                      value={selectedEvidenceGate}
                      onChange={(event) => setEvidenceGateId(event.target.value)}
                      required
                    >
                      {externalGates.map((check) => (
                        <option key={check.gate_id} value={check.gate_id}>
                          {GATE_ZH[check.gate_id] || "其他外部前置项"}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="wbFormField" htmlFor="external-evidence-type">
                    证据类型
                    <input
                      id="external-evidence-type"
                      value={evidenceType}
                      maxLength={120}
                      onChange={(event) => setEvidenceType(event.target.value)}
                      placeholder="例如：签署的权利批准报告"
                      required
                    />
                  </label>
                  <label className="wbFormField" htmlFor="external-signer">
                    签字人姓名
                    <input
                      id="external-signer"
                      value={signerName}
                      minLength={2}
                      maxLength={80}
                      onChange={(event) => setSignerName(event.target.value)}
                      required
                    />
                  </label>
                  <label className="wbFormField" htmlFor="external-environment">
                    来源环境
                    <input
                      id="external-environment"
                      value={sourceEnvironment}
                      maxLength={120}
                      onChange={(event) => setSourceEnvironment(event.target.value)}
                      placeholder="例如：独立测试云或线下签署材料"
                      required
                    />
                  </label>
                </div>
                <label className="wbFormField" htmlFor="external-hash">
                  证据 SHA-256 哈希（64 位十六进制）
                  <input
                    id="external-hash"
                    className="wbMono"
                    value={evidenceHash}
                    onChange={(event) => setEvidenceHash(event.target.value.trim())}
                    pattern="[0-9a-fA-F]{64}"
                    minLength={64}
                    maxLength={64}
                    required
                  />
                </label>
                <label className="wbFormField" htmlFor="external-notes">
                  备注（选填，最多 500 字）
                  <textarea
                    id="external-notes"
                    value={evidenceNotes}
                    maxLength={500}
                    onChange={(event) => setEvidenceNotes(event.target.value)}
                  />
                </label>
                <div className="wbActionRow">
                  <button
                    className="wbTonalBtn wbAutoBtn"
                    type="submit"
                    disabled={
                      busy ||
                      !selectedEvidenceGate ||
                      !evidenceType.trim() ||
                      signerName.trim().length < 2 ||
                      !sourceEnvironment.trim() ||
                      !/^[0-9a-fA-F]{64}$/.test(evidenceHash)
                    }
                  >
                    登记证据并刷新检查
                  </button>
                </div>
              </form>
            ) : (
              <p className="wbMuted" style={{ marginTop: "8px" }}>
                {gateState === "stale"
                  ? "历史检查包已失效，请先点击上方「重新生成检查证据包」核验最新门禁项后再登记外部证据。"
                  : "尚未生成检查包，请先点击上方「生成检查证据包」获取可登记的外部人工门禁项。"}
              </p>
            )}
          </details>
        ) : null}
      </section>

      <dialog
        ref={drillDialogRef}
        className="wbNativeConfirm"
        aria-labelledby="drill-confirm-title"
        onCancel={(event) => {
          if (busy) event.preventDefault();
          else setPendingDrillVersionId(null);
        }}
      >
        {pendingDrillVersionId ? (
          <>
            <h2 id="drill-confirm-title">确认执行合成漂移演练（将触发红色停用）？</h2>
            <p>
              本次演练将模拟「弃答率突增（57%）」，超过红色熔断阈值后会自动把离线模型运行态切换为
              <strong>「已停用（off）」</strong>
              。停用后将阻止新的只读影子分析，须由管理员通过「回滚恢复影子模式」显式恢复。历史记录查询与用户端功能不受影响。
            </p>
            <div className="wbModalActions">
              <button
                type="button"
                className="secondaryButton"
                disabled={busy}
                onClick={() => setPendingDrillVersionId(null)}
              >
                取消
              </button>
              <button
                type="button"
                className="wbDangerBtn"
                disabled={busy}
                onClick={async () => {
                  const targetVersionId = pendingDrillVersionId;
                  setPendingDrillVersionId(null);
                  await onRunMonitorDrill("abstention_spike", targetVersionId);
                }}
              >
                确认执行并触发红色停用
              </button>
            </div>
          </>
        ) : null}
      </dialog>
    </div>
  );
}
