// Author: Antigravity | Date: 2026-12-07 | Tool created by Antigravity
import { useState } from "react";

import type {
  AffectModelCandidateRegistry,
  OfflineAnnotationGovernance,
  OfflineModelMonitoringStatus,
  OfflineModelReleaseGateStatus,
  OfflineModelShadowRun,
  OfflineModelVersion,
} from "../../../../../shared/types/api";
import { benchmarkStatusZh, copyToClipboard, GATE_ZH } from "./benchmarkLabels";

export interface BenchmarkShadowTabProps {
  isAdmin: boolean;
  canReview: boolean;
  busy: boolean;
  governance: OfflineAnnotationGovernance | null;
  candidates: AffectModelCandidateRegistry | null;
  modelVersions: OfflineModelVersion[];
  shadowRuns: OfflineModelShadowRun[];
  monitoring: OfflineModelMonitoringStatus | null;
  releaseGate: OfflineModelReleaseGateStatus | null;
  onRegisterModelVersion: (codeCommit: string) => Promise<boolean>;
  onRunModelShadow: (modelVersionId: string) => Promise<boolean>;
  onReplayModelShadow: (runId: string, modelVersionId: string) => Promise<boolean>;
  onRunMonitorDrill: (scenario: "baseline" | "abstention_spike", modelVersionId: string) => Promise<boolean>;
  onDegradeRuntime: () => Promise<boolean>;
  onBuildReleaseGate: () => Promise<boolean>;
  onRecordExternalEvidence: (payload: {
    gate_id: string;
    evidence_type: string;
    signer_name: string;
    source_environment: string;
    evidence_hash: string;
    notes?: string;
    simulated_agent: false;
  }) => Promise<boolean>;
  onNotify: (message: string, tone?: "success" | "info" | "error") => void;
}

export function BenchmarkShadowTab({
  isAdmin,
  canReview,
  busy,
  governance,
  candidates,
  modelVersions,
  shadowRuns,
  monitoring,
  releaseGate,
  onRegisterModelVersion,
  onRunModelShadow,
  onReplayModelShadow,
  onRunMonitorDrill,
  onDegradeRuntime,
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

  const externalGates =
    releaseGate?.latest?.checks.filter((check) => check.source === "external_evidence") || [];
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
                    disabled={busy}
                    type="button"
                    onClick={() => void onRunModelShadow(version.id)}
                  >
                    运行影子分析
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
                          disabled={busy}
                          type="button"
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
              <h3 className="wbDetailBlockTitle">运行时监测与降级演练</h3>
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
                    className="secondaryButton wbCompactBtn"
                    disabled={busy}
                    type="button"
                    onClick={() => void onRunMonitorDrill("abstention_spike", modelVersions[0].id)}
                  >
                    漂移演练
                  </button>
                  {isAdmin ? (
                    <button
                      className="secondaryButton wbCompactBtn"
                      disabled={busy}
                      type="button"
                      onClick={() => void onDegradeRuntime()}
                    >
                      只读降级
                    </button>
                  ) : null}
                </div>
              ) : null}
            </div>
            <div className="wbBenchKpiStrip">
              <div className="wbBenchKpiCell">
                <span>运行模式</span>
                <strong>{benchmarkStatusZh(monitoring.runtime_control.mode)}</strong>
              </div>
              <div className="wbBenchKpiCell">
                <span>策略版本</span>
                <strong className="wbMono">{monitoring.runtime_control.version}</strong>
              </div>
              <div className="wbBenchKpiCell">
                <span>最近监测</span>
                <strong>
                  {monitoring.recent_runs[0]
                    ? benchmarkStatusZh(monitoring.recent_runs[0].gate_status)
                    : "尚未演练"}
                </strong>
              </div>
              <div className="wbBenchKpiCell">
                <span>真实用户数据</span>
                <strong>未接入</strong>
              </div>
            </div>
          </div>
        ) : null}
      </section>

      <section className="wbPane wbBenchPane" aria-label="模型上线准备检查">
        <div className="wbPaneHeader">
          <div>
            <h2>
              上线准备检查（
              {releaseGate?.latest ? benchmarkStatusZh(releaseGate.latest.status) : "尚未生成检查结果"}）
            </h2>
            <p className="rdScopeFootnote">
              待解决阻断项：
              <span className="wbTabular">
                {releaseGate?.latest ? `${releaseGate.latest.blockers.length} 项` : "尚未生成证据包"}
              </span>
            </p>
          </div>
          {canReview ? (
            <button
              className="secondaryButton wbAutoBtn"
              disabled={busy}
              type="button"
              onClick={() => void onBuildReleaseGate()}
            >
              生成检查证据包
            </button>
          ) : null}
        </div>

        {releaseGate?.latest ? (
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
        ) : (
          <div className="wbEmptyPane wbEmptyPane--compact">
            <p>请督导或管理员点击右上角「生成检查证据包」，再逐项核对门禁状态。</p>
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
                      onChange={(event) => setSignerName(event.target.value)}
                      minLength={2}
                      required
                    />
                  </label>
                  <label className="wbFormField" htmlFor="external-environment">
                    来源环境
                    <input
                      id="external-environment"
                      value={sourceEnvironment}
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
                  备注（选填）
                  <textarea
                    id="external-notes"
                    value={evidenceNotes}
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
                请先生成检查结果，获取可登记的外部人工门禁项。
              </p>
            )}
          </details>
        ) : null}
      </section>
    </div>
  );
}
