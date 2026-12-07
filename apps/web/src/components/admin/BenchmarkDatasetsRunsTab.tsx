// Author: Antigravity | Date: 2026-12-07 | Tool created by Antigravity
import { useState } from "react";

import type {
  OfflineBenchmarkConfig,
  OfflineBenchmarkRun,
  OfflineDatasetCard,
} from "../../../../../shared/types/api";
import {
  benchmarkStatusZh,
  benchmarkTypeName,
  copyToClipboard,
  DATASET_DETAIL_ZH,
  extractRunHighlightMetrics,
} from "./benchmarkLabels";

export interface BenchmarkDatasetsRunsTabProps {
  config: OfflineBenchmarkConfig | null;
  cards: OfflineDatasetCard[];
  runs: OfflineBenchmarkRun[];
  isAdmin: boolean;
  canReview: boolean;
  busy: boolean;
  loading: boolean;
  onSyncDatasetCards: () => Promise<boolean>;
  onRunBenchmark: (type: "affect" | "network") => Promise<boolean>;
  onReviewBenchmark: (
    runId: string,
    payload: {
      decision: "engineering_reviewed" | "changes_required" | "stop";
      evidence_path: string;
      notes?: string;
    },
  ) => Promise<boolean>;
  onNotify: (message: string, tone?: "success" | "info" | "error") => void;
}

export function BenchmarkDatasetsRunsTab({
  config,
  cards,
  runs,
  isAdmin,
  canReview,
  busy,
  loading,
  onSyncDatasetCards,
  onRunBenchmark,
  onReviewBenchmark,
  onNotify,
}: BenchmarkDatasetsRunsTabProps) {
  const [reviewRunId, setReviewRunId] = useState<string | null>(null);
  const [reviewDecision, setReviewDecision] = useState<
    "engineering_reviewed" | "changes_required" | "stop"
  >("engineering_reviewed");
  const [reviewPath, setReviewPath] = useState("");
  const [reviewNotes, setReviewNotes] = useState("");
  const [reviewReceipts, setReviewReceipts] = useState<Record<string, string>>({});

  const latest = runs[0] || null;
  const blockedCards = cards.filter((card) => card.ingest_status.startsWith("blocked_"));
  const highlightTiles = latest ? extractRunHighlightMetrics(latest) : [];

  async function handleCopyArtifactHash(hash: string) {
    const ok = await copyToClipboard(hash);
    onNotify(ok ? "已复制评测结果校验哈希。" : "复制失败，请手动选中复制。", ok ? "success" : "error");
  }

  return (
    <div className="wbBenchStack" aria-label="数据集与合成样本算法评测">
      <section className="wbPane wbBenchPane" aria-label="合成算法评测">
        <div className="wbPaneHeader">
          <div>
            <h2>合成样本算法评测</h2>
            <p className="rdScopeFootnote">
              运行情感候选规则基准或群体描述网络基准，核验离线工程指标与不可篡改校验哈希。
            </p>
          </div>
          <div className="wbActionRow">
            <button
              className="primaryButton wbAutoBtn"
              disabled={busy || !config?.enabled}
              type="button"
              onClick={() => void onRunBenchmark("affect")}
            >
              运行情感规则基准
            </button>
            <button
              className="secondaryButton wbAutoBtn"
              disabled={busy || !config?.enabled}
              type="button"
              onClick={() => void onRunBenchmark("network")}
            >
              运行网络算法基准
            </button>
          </div>
        </div>

        {loading && !latest ? (
          <div className="wbEmptyPane wbEmptyPane--compact">
            <p>正在读取评测历史...</p>
          </div>
        ) : latest ? (
          <article className="wbLatestRunCard">
            <div className="wbBenchSubCardTop">
              <div>
                <h3>{benchmarkTypeName(latest.benchmark_type)}</h3>
                <p className="wbMuted wbTabular" style={{ margin: "2px 0 0" }}>
                  最近运行时间：{new Date(latest.created_at).toLocaleString("zh-CN")}
                </p>
              </div>
              <span
                className={`wbPill ${
                  latest.status === "engineering_threshold_passed" ? "wbPill--teal" : "wbPill--warn"
                }`}
              >
                {benchmarkStatusZh(latest.status)}
              </span>
            </div>

            <div className="wbBenchMetric2x2" aria-label="核心评测指标">
              {highlightTiles.map((tile) => (
                <div key={tile.label} className="wbBenchMetricTile">
                  <span className="wbBenchMetricLabel">{tile.label}</span>
                  <strong className="wbBenchMetricVal wbTabular">{tile.value}</strong>
                  {tile.note ? <small className="wbMuted">{tile.note}</small> : null}
                </div>
              ))}
            </div>

            <div className="wbCodeCopyRow">
              <span>
                结果校验哈希：
                <code className="wbMono">{latest.artifact_hash.slice(0, 20)}...</code>
              </span>
              <button
                type="button"
                className="wbGhostBtn wbCompactBtn"
                onClick={() => void handleCopyArtifactHash(latest.artifact_hash)}
              >
                一键复制完整哈希
              </button>
            </div>
          </article>
        ) : (
          <div className="wbEmptyPane wbEmptyPane--compact">
            <p>暂无评测运行记录。点击右上角按钮运行一次情感规则或群体网络合成基准评测。</p>
          </div>
        )}

        <div className="wbDetailBlock">
          <div className="wbPaneSubHeader">
            <h3 className="wbDetailBlockTitle">最近 5 条评测历史</h3>
            <span className="wbPill wbPill--neutral wbTabular">共 {runs.length} 条</span>
          </div>
          {runs.length ? (
            <div className="wbRunHistoryList">
              {runs.slice(0, 5).map((run) => {
                const miniMetrics = extractRunHighlightMetrics(run).slice(0, 2);
                const isExpanded = reviewRunId === run.id;
                return (
                  <article className="wbBenchSubCard" key={run.id}>
                    <div className="wbBenchSubCardTop">
                      <div>
                        <strong>{benchmarkTypeName(run.benchmark_type)}</strong>
                        <div className="wbMuted wbTabular">
                          <time dateTime={run.created_at}>
                            {new Date(run.created_at).toLocaleString("zh-CN")}
                          </time>
                          {" | "}
                          <span className="wbMono">{run.artifact_hash.slice(0, 12)}</span>
                        </div>
                      </div>
                      <div className="wbActionRow">
                        {miniMetrics.map((m) => (
                          <span key={m.label} className="wbPill wbPill--neutral wbTabular">
                            {m.label}：{m.value}
                          </span>
                        ))}
                        <span
                          className={`wbPill ${
                            run.status === "engineering_threshold_passed"
                              ? "wbPill--teal"
                              : "wbPill--warn"
                          }`}
                        >
                          {benchmarkStatusZh(run.status)}
                        </span>
                        <button
                          type="button"
                          className="wbGhostBtn wbCompactBtn"
                          onClick={() => void handleCopyArtifactHash(run.artifact_hash)}
                        >
                          复制哈希
                        </button>
                        {canReview ? (
                          <button
                            className="secondaryButton wbCompactBtn"
                            type="button"
                            disabled={busy}
                            aria-expanded={isExpanded}
                            aria-controls={`benchmark-review-${run.id}`}
                            onClick={() => {
                              setReviewRunId(isExpanded ? null : run.id);
                              setReviewDecision("engineering_reviewed");
                              setReviewPath("");
                              setReviewNotes("");
                            }}
                          >
                            {isExpanded ? "收起复核" : "填写工程复核"}
                          </button>
                        ) : null}
                      </div>
                    </div>

                    {reviewReceipts[run.id] ? (
                      <p className="wbMuted" style={{ margin: 0 }}>
                        本次已登记工程复核：{benchmarkStatusZh(reviewReceipts[run.id])}
                      </p>
                    ) : null}

                    {canReview && isExpanded ? (
                      <form
                        className="wbEvidenceForm"
                        id={`benchmark-review-${run.id}`}
                        onSubmit={async (event) => {
                          event.preventDefault();
                          if (busy) return;
                          const ok = await onReviewBenchmark(run.id, {
                            decision: reviewDecision,
                            evidence_path: reviewPath.trim(),
                            notes: reviewNotes.trim() || undefined,
                          });
                          if (ok) {
                            setReviewReceipts((current) => ({
                              ...current,
                              [run.id]: reviewDecision,
                            }));
                            setReviewRunId(null);
                          }
                        }}
                      >
                        <div className="wbEditorGrid2">
                          <label className="wbFormField" htmlFor={`review-decision-${run.id}`}>
                            工程复核决定
                            <select
                              id={`review-decision-${run.id}`}
                              value={reviewDecision}
                              onChange={(event) =>
                                setReviewDecision(event.target.value as typeof reviewDecision)
                              }
                            >
                              <option value="engineering_reviewed">工程复核通过</option>
                              <option value="changes_required">需修改</option>
                              <option value="stop">暂停</option>
                            </select>
                          </label>
                          <label className="wbFormField" htmlFor={`review-path-${run.id}`}>
                            证据路径
                            <input
                              id={`review-path-${run.id}`}
                              value={reviewPath}
                              onChange={(event) => setReviewPath(event.target.value)}
                              placeholder="docs/reviews/affect-check.md"
                              maxLength={500}
                              required
                            />
                          </label>
                        </div>
                        <label className="wbFormField" htmlFor={`review-notes-${run.id}`}>
                          复核备注（选填）
                          <textarea
                            id={`review-notes-${run.id}`}
                            value={reviewNotes}
                            onChange={(event) => setReviewNotes(event.target.value)}
                            maxLength={1000}
                          />
                        </label>
                        <div className="wbActionRow">
                          <button
                            className="wbTonalBtn wbAutoBtn"
                            type="submit"
                            disabled={busy || !reviewPath.trim() || reviewPath.includes("..")}
                          >
                            保存工程复核
                          </button>
                        </div>
                      </form>
                    ) : null}
                  </article>
                );
              })}
            </div>
          ) : (
            <p className="wbMuted" style={{ margin: 0 }}>
              暂无评测历史。
            </p>
          )}
        </div>
      </section>

      <section className="wbPane wbBenchPane" aria-label="外部数据集许可登记">
        <div className="wbPaneHeader">
          <div>
            <h2>公开数据集许可卡</h2>
            <p className="rdScopeFootnote wbTabular">
              核验来源许可与权利状态（当前 {blockedCards.length} 项仅登记链接，未下载到本地）。
            </p>
          </div>
          {isAdmin ? (
            <button
              className="secondaryButton wbAutoBtn"
              disabled={busy}
              type="button"
              onClick={() => void onSyncDatasetCards()}
            >
              同步登记
            </button>
          ) : null}
        </div>

        {cards.length ? (
          <div className="wbBenchCardGrid">
            {cards.map((card) => (
              <article key={card.id} className="wbBenchSubCard">
                <div className="wbBenchSubCardTop">
                  <div>
                    <strong>{card.name}</strong>
                    <div className="wbMuted">
                      {DATASET_DETAIL_ZH[card.language] || "其他语言"} /{" "}
                      {DATASET_DETAIL_ZH[card.platform] || "其他数据来源"}
                    </div>
                  </div>
                  <span
                    className={`wbPill ${
                      card.ingest_status.includes("ready") ? "wbPill--teal" : "wbPill--warn"
                    }`}
                  >
                    {benchmarkStatusZh(card.ingest_status)}
                  </span>
                </div>
                <p style={{ margin: 0, fontSize: "13.5px", lineHeight: 1.6 }}>{card.review_note}</p>
                <small className="wbMuted">
                  许可：{DATASET_DETAIL_ZH[card.license] || "待核验来源许可"} / 权利状态：
                  {DATASET_DETAIL_ZH[card.content_rights_status] || "待核验数据权利"}
                </small>
              </article>
            ))}
          </div>
        ) : (
          <div className="wbEmptyPane wbEmptyPane--compact">
            <p>当前尚无数据集许可卡记录，管理员可点击右上角「同步登记」读取本地登记清单。</p>
          </div>
        )}
      </section>
    </div>
  );
}
