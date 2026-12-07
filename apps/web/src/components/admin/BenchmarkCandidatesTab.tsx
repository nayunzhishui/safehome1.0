// Author: Antigravity | Date: 2026-12-07 | Tool created by Antigravity
import type { AffectModelCandidateRegistry } from "../../../../../shared/types/api";
import {
  benchmarkStatusZh,
  CANDIDATE_DETAIL_ZH,
  CANDIDATE_KIND_ZH,
} from "./benchmarkLabels";

export interface BenchmarkCandidatesTabProps {
  candidates: AffectModelCandidateRegistry | null;
  loading: boolean;
}

export function BenchmarkCandidatesTab({
  candidates,
  loading,
}: BenchmarkCandidatesTabProps) {
  return (
    <section className="wbPane wbBenchPane" aria-label="情感计算候选方案与弃权策略对比">
      <div className="wbPaneHeader">
        <div>
          <h2>情感计算候选方案与弃权策略对比</h2>
          <p className="rdScopeFootnote">
            对比规则词表、校准线性模型与预训练候选的准入状态、分组防泄漏切分与人工复核弃权门槛。
          </p>
        </div>
        {candidates ? (
          <span className="wbPill wbPill--neutral wbMono">版本 {candidates.version}</span>
        ) : null}
      </div>

      {loading && !candidates ? (
        <div className="wbEmptyPane wbEmptyPane--compact">
          <p>正在读取候选方案与弃权策略...</p>
        </div>
      ) : candidates ? (
        <>
          <div className="wbBenchCardGrid wbBenchCardGrid--3">
            {candidates.candidates.map((candidate) => (
              <article key={candidate.id} className="wbBenchSubCard">
                <div className="wbBenchSubCardTop">
                  <h3>{candidate.name}</h3>
                  <span
                    className={`wbPill ${
                      candidate.execution_status === "runnable_synthetic_engineering_only"
                        ? "wbPill--teal"
                        : "wbPill--warn"
                    }`}
                  >
                    {benchmarkStatusZh(candidate.execution_status)}
                  </span>
                </div>
                <div className="wbDetailKvList">
                  <div className="wbDetailKvRow">
                    <span className="wbDetailKvLabel">方案类别</span>
                    <span className="wbDetailKvValue">
                      {CANDIDATE_KIND_ZH[candidate.kind] || "其他候选方案"}
                    </span>
                  </div>
                  <div className="wbDetailKvRow">
                    <span className="wbDetailKvLabel">当前版本</span>
                    <span className="wbDetailKvValue wbMono">
                      {candidate.version === "unselected" ? "尚未选定" : candidate.version}
                    </span>
                  </div>
                  <div className="wbDetailKvRow">
                    <span className="wbDetailKvLabel">概率校准</span>
                    <span className="wbDetailKvValue">
                      {CANDIDATE_DETAIL_ZH[candidate.calibration] || "待补校准说明"}
                    </span>
                  </div>
                  <div className="wbDetailKvRow">
                    <span className="wbDetailKvLabel">准入说明</span>
                    <span className="wbDetailKvValue">
                      {candidate.block_reasons?.length
                        ? candidate.block_reasons
                            .map((reason) => CANDIDATE_DETAIL_ZH[reason] || "待补准入材料")
                            .join("；")
                        : "仅有合成工程证据，人工金标准与上线审批尚未完成"}
                    </span>
                  </div>
                </div>
              </article>
            ))}
          </div>

          <div className="wbBenchTwoCol">
            <div className="wbSoftBand">
              <h3 className="wbDetailBlockTitle">数据划分与防泄漏</h3>
              <p className="wbTabular" style={{ margin: 0 }}>
                训练 {candidates.split_policy.train_percent}% / 验证{" "}
                {candidates.split_policy.validation_percent}% / 测试{" "}
                {candidates.split_policy.test_percent}%
              </p>
              <p className="wbMuted" style={{ margin: 0 }}>
                {candidates.split_policy.same_group_cross_split_allowed
                  ? "允许同组跨集划分。"
                  : "严格执行同组不跨集，防止训练集与测试集数据泄漏。"}
              </p>
            </div>

            <div className="wbSoftBand">
              <h3 className="wbDetailBlockTitle">弃权交人工复核门槛</h3>
              <p className="wbTabular" style={{ margin: 0 }}>
                线性模型置信度门槛：{candidates.abstention_policy.linear_probability_threshold}；文本少于{" "}
                {candidates.abstention_policy.minimum_text_length} 字时直接弃权。
              </p>
              <p className="wbMuted wbTabular" style={{ margin: 0 }}>
                候选校准门槛：{candidates.abstention_policy.linear_threshold_candidates.join(" / ")}
              </p>
              <div className="wbPillGroup">
                {candidates.abstention_policy.reasons.map((reason) => (
                  <span key={reason} className="wbPill wbPill--neutral">
                    {CANDIDATE_DETAIL_ZH[reason] || "其他人工复核条件"}
                  </span>
                ))}
              </div>
              <p className="wbMuted" style={{ margin: 0 }}>
                触发后标记为「难以判断」并转交人工复核；模型分数不是临床置信度，不用于诊断。
              </p>
            </div>
          </div>
        </>
      ) : (
        <div className="wbEmptyPane wbEmptyPane--compact">
          <p>尚未读取到候选方案配置，可点击右上角「刷新」重试。</p>
        </div>
      )}
    </section>
  );
}
