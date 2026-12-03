import { PageHeader } from "../components/WebUi";
import { useCallback, useEffect, useMemo, useState } from "react";

import type {
  TherapeuticAssessmentProductionGate,
  TherapeuticAssessmentQualityDimension,
  TherapeuticAssessmentQualityIncident,
  TherapeuticAssessmentQualityReview,
  TherapeuticAssessmentQualityRuntime,
} from "../../../../shared/types/api";
import { formatSafeHomeError, safeHomeApi } from "../services/safehomeApi";

const dimensionLabels: Record<TherapeuticAssessmentQualityDimension, string> = {
  question_quality: "问题是否清楚且可探索",
  evidence_sufficiency: "依据是否充分且可追溯",
  authorization: "人员与对象范围是否已授权",
  language: "表达是否尊重且非评判",
  participant_recognition: "是否保留参与者的不同理解",
  action_fit: "下一步行动是否具体且可退出",
};

const REVIEW_STATUS_LABELS: Record<string, string> = {
  pending: "待认领",
  in_review: "复核中",
  passed: "已通过",
  remediation_required: "需修复",
  closed: "已结案",
};

const INCIDENT_STATUS_LABELS: Record<string, string> = {
  reported: "已上报",
  independent_review: "待独立结案",
  resolved: "已处理",
};

const dimensions = Object.keys(dimensionLabels) as TherapeuticAssessmentQualityDimension[];

type DimensionDraft = Record<
  TherapeuticAssessmentQualityDimension,
  { status: "pass" | "concern" | "not_applicable"; note: string; evidence_ref: string }
>;

function newDimensionDraft(): DimensionDraft {
  return Object.fromEntries(
    dimensions.map((name) => [name, { status: "pass", note: "", evidence_ref: "" }]),
  ) as DimensionDraft;
}

export function TherapeuticAssessmentQualityWorkbench() {
  const [reviews, setReviews] = useState<TherapeuticAssessmentQualityReview[]>([]);
  const [incidents, setIncidents] = useState<TherapeuticAssessmentQualityIncident[]>([]);
  const [runtime, setRuntime] = useState<TherapeuticAssessmentQualityRuntime | null>(null);
  const [productionGate, setProductionGate] = useState<TherapeuticAssessmentProductionGate | null>(null);
  const [selectedReviewId, setSelectedReviewId] = useState("");
  const [selectedIncidentId, setSelectedIncidentId] = useState("");
  const [dimensionDraft, setDimensionDraft] = useState<DimensionDraft>(newDimensionDraft);
  const [remediationSummary, setRemediationSummary] = useState("");
  const [impactSummary, setImpactSummary] = useState("");
  const [resolutionSummary, setResolutionSummary] = useState("");
  const [resolutionAction, setResolutionAction] = useState<"no_change" | "withdraw">("no_change");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const [reviewResult, incidentResult, gateResult] = await Promise.all([
        safeHomeApi.listTherapeuticAssessmentQualityReviews({ page_size: 100 }),
        safeHomeApi.listTherapeuticAssessmentQualityIncidents(),
        safeHomeApi.getTherapeuticAssessmentProductionGate(),
      ]);
      setReviews(reviewResult.items);
      setRuntime(reviewResult.runtime);
      setIncidents(incidentResult.items);
      setProductionGate(gateResult);
      setSelectedReviewId((current) =>
        reviewResult.items.some((item) => item.id === current) ? current : reviewResult.items[0]?.id || "",
      );
      setSelectedIncidentId((current) =>
        incidentResult.items.some((item) => item.id === current) ? current : incidentResult.items[0]?.id || "",
      );
    } catch (requestError) {
      setError(formatSafeHomeError(requestError, "质量监督队列暂时无法读取。"));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const selectedReview = reviews.find((item) => item.id === selectedReviewId) || null;
  const selectedIncident = incidents.find((item) => item.id === selectedIncidentId) || null;
  const hasConcern = useMemo(
    () => dimensions.some((name) => dimensionDraft[name].status === "concern"),
    [dimensionDraft],
  );

  const claim = async () => {
    if (!selectedReview) return;
    setSaving(true);
    setError("");
    try {
      await safeHomeApi.claimTherapeuticAssessmentQualityReview(
        selectedReview.id,
        selectedReview.version,
        `quality-claim-${selectedReview.id}-${Date.now()}`,
      );
      setNotice("已认领抽检任务，请逐项核对六维指标后提交。");
      await load();
    } catch (requestError) {
      setError(formatSafeHomeError(requestError, "认领失败，请稍后重试。"));
    } finally {
      setSaving(false);
    }
  };

  const complete = async () => {
    if (!selectedReview) return;
    setSaving(true);
    setError("");
    try {
      await safeHomeApi.completeTherapeuticAssessmentQualityReview(
        selectedReview.id,
        {
          expected_version: selectedReview.version,
          dimensions: dimensionDraft,
          decision: hasConcern ? "remediation_required" : "pass",
          remediation_summary: hasConcern ? remediationSummary : undefined,
        },
        `quality-complete-${selectedReview.id}-${Date.now()}`,
      );
      setNotice(hasConcern ? "已转入修复流程，原始记录完整保留。" : "质量抽检已确认通过。");
      setDimensionDraft(newDimensionDraft());
      setRemediationSummary("");
      await load();
    } catch (requestError) {
      setError(formatSafeHomeError(requestError, "提交复核结论失败。"));
    } finally {
      setSaving(false);
    }
  };

  const analyzeIncident = async () => {
    if (!selectedIncident || !impactSummary.trim()) return;
    setSaving(true);
    setError("");
    try {
      await safeHomeApi.analyzeTherapeuticAssessmentQualityIncident(
        selectedIncident.id,
        {
          expected_version: selectedIncident.version,
          impact_analysis: {
            severity: "medium",
            affected_scope: "single_case",
            affected_participant_count: 1,
            immediate_action: impactSummary.trim(),
            evidence_refs: [
              selectedIncident.feedback_id ? `feedback:${selectedIncident.feedback_id}` : `case:${selectedIncident.case_id}`,
            ],
          },
        },
        `quality-analysis-${selectedIncident.id}-${Date.now()}`,
      );
      setNotice("影响分析已保存，等待另一位监督人员独立结案。");
      setImpactSummary("");
      await load();
    } catch (requestError) {
      setError(formatSafeHomeError(requestError, "影响分析保存失败。"));
    } finally {
      setSaving(false);
    }
  };

  const resolveIncident = async () => {
    if (!selectedIncident || !resolutionSummary.trim()) return;
    setSaving(true);
    setError("");
    try {
      await safeHomeApi.resolveTherapeuticAssessmentQualityIncident(
        selectedIncident.id,
        {
          expected_version: selectedIncident.version,
          resolution_action: resolutionAction,
          resolution_summary: resolutionSummary.trim(),
        },
        `quality-resolution-${selectedIncident.id}-${Date.now()}`,
      );
      setNotice("结案结果已存档，并已向参与者发送站内说明。");
      setResolutionSummary("");
      await load();
    } catch (requestError) {
      setError(formatSafeHomeError(requestError, "独立结案保存失败。"));
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="dashboardShell qualityWorkbench governanceDesk" aria-labelledby="quality-title">
      <PageHeader className="dashboardHeader">
        <div>
          <h1 id="quality-title">评估质量监督</h1>
          <p className="summary">开展协作评估的六维质量抽检、问题修复跟进、投诉影响分析与独立结案，并查看上线门禁就绪状态。</p>
        </div>
        <div className="dashboardActions">
          <a className="secondaryButton" href="/research/therapeutic-assessment">
            返回协作工作台
          </a>
          <button className="primaryButton" type="button" onClick={() => void load()} disabled={loading}>
            {loading ? "同步中..." : "刷新队列"}
          </button>
        </div>
      </PageHeader>

      {runtime ? (
        <div className={`qualityRuntime ${runtime.paused ? "qualityRuntime--paused" : ""}`} role="status">
          <strong>{runtime.paused ? "新协作记录已暂停受理" : "质量抽检队列运行正常"}</strong>
          <span>
            待处理 {runtime.pending_count} 项 / 已超时 {runtime.overdue_count} 项 / 规则版本 {runtime.policy_version}
          </span>
        </div>
      ) : null}
      {error ? (
        <div className="formError" role="alert">
          {error}
        </div>
      ) : null}
      {notice ? (
        <div className="qualityNotice" role="status">
          {notice}
        </div>
      ) : null}

      {productionGate ? (
        <section className="qualityPanel productionGatePanel" aria-labelledby="production-gate-title">
          <div className="qualitySectionHeading">
            <div>
              <h2 id="production-gate-title">
                上线准备检查（{productionGate.status === "blocked" ? "尚有待补材料" : "待负责人审批"}）
              </h2>
            </div>
            <span>{productionGate.policy_version}</span>
          </div>
          <div className="productionGateChecks" role="list">
            {(
              [
                ["engineering_content", "工程与内容"],
                ["human_evidence", "人工证据"],
                ["workforce_duty", "人员与值守"],
                ["privacy_recovery", "隐私与恢复"],
                ["infrastructure_release", "基础设施"],
              ] as const
            ).map(([name, label]) => (
              <div
                key={name}
                className={`productionGateCheck ${productionGate.checks[name].passed ? "isPassed" : ""}`}
                role="listitem"
              >
                <strong>{label}</strong>
                <span>
                  {productionGate.checks[name].passed
                    ? "已就绪"
                    : `待补充 ${productionGate.checks[name].missing.length} 项`}
                </span>
              </div>
            ))}
          </div>
        </section>
      ) : null}

      <div className="qualityColumns">
        <section className="qualityPanel" aria-labelledby="review-queue-title">
          <div className="qualitySectionHeading">
            <div>
              <h2 id="review-queue-title">六维质量抽检队列</h2>
            </div>
            <span>{reviews.length} 项</span>
          </div>
          {loading ? <p>正在读取抽检队列...</p> : null}
          {!loading && !reviews.length ? <p className="emptyCopy">当前权限范围内没有待抽检任务。</p> : null}
          <div className="qualityList" role="list">
            {reviews.map((item) => (
              <button
                key={item.id}
                className={`qualityListItem ${selectedReviewId === item.id ? "isSelected" : ""}`}
                type="button"
                onClick={() => setSelectedReviewId(item.id)}
                aria-pressed={selectedReviewId === item.id}
              >
                <span>{item.assessment_question || "协作评估记录"}</span>
                <small>
                  {item.service_level} / {REVIEW_STATUS_LABELS[item.status] || item.status} / {item.overdue ? "已超时" : "时限内"}
                </small>
              </button>
            ))}
          </div>
          {selectedReview ? (
            <div className="qualityDetail">
              <p className="qualityMeta">
                抽检原因：{selectedReview.sample_reason} / 截止时间：{selectedReview.due_at}
              </p>
              {selectedReview.status === "pending" ? (
                <button className="primaryButton" type="button" onClick={() => void claim()} disabled={saving}>
                  认领抽检任务
                </button>
              ) : null}
              {selectedReview.status === "in_review" ? (
                <>
                  <div className="qualityDimensions">
                    {dimensions.map((name) => {
                      const entry = dimensionDraft[name];
                      return (
                        <fieldset key={name} className="qualityDimension">
                          <legend>{dimensionLabels[name]}</legend>
                          <label>
                            评估结论
                            <select
                              value={entry.status}
                              onChange={(event) =>
                                setDimensionDraft((current) => ({
                                  ...current,
                                  [name]: {
                                    ...current[name],
                                    status: event.target.value as DimensionDraft[typeof name]["status"],
                                  },
                                }))
                              }
                            >
                              <option value="pass">符合标准</option>
                              <option value="concern">需要修复</option>
                              <option value="not_applicable">不适用</option>
                            </select>
                          </label>
                          {entry.status === "concern" ? (
                            <div className="qualityDimensionInputs">
                              <label>
                                问题说明
                                <input
                                  value={entry.note}
                                  onChange={(event) =>
                                    setDimensionDraft((current) => ({
                                      ...current,
                                      [name]: { ...current[name], note: event.target.value },
                                    }))
                                  }
                                />
                              </label>
                              <label>
                                依据引用
                                <input
                                  value={entry.evidence_ref}
                                  onChange={(event) =>
                                    setDimensionDraft((current) => ({
                                      ...current,
                                      [name]: { ...current[name], evidence_ref: event.target.value },
                                    }))
                                  }
                                />
                              </label>
                            </div>
                          ) : null}
                        </fieldset>
                      );
                    })}
                  </div>
                  {hasConcern ? (
                    <label className="qualityTextField">
                      修复意见
                      <textarea value={remediationSummary} onChange={(event) => setRemediationSummary(event.target.value)} />
                    </label>
                  ) : null}
                  <button
                    className="primaryButton"
                    type="button"
                    onClick={() => void complete()}
                    disabled={saving || (hasConcern && !remediationSummary.trim())}
                  >
                    {hasConcern ? "提交并转入修复流程" : "确认抽检通过"}
                  </button>
                </>
              ) : null}
            </div>
          ) : null}
        </section>

        <section className="qualityPanel" aria-labelledby="incident-title">
          <div className="qualitySectionHeading">
            <div>
              <h2 id="incident-title">异议与质量事件处理</h2>
            </div>
            <span>{incidents.length} 项</span>
          </div>
          {!incidents.length ? <p className="emptyCopy">当前权限范围内没有待处理的质量事件。</p> : null}
          <div className="qualityList" role="list">
            {incidents.map((item) => (
              <button
                key={item.id}
                className={`qualityListItem ${selectedIncidentId === item.id ? "isSelected" : ""}`}
                type="button"
                onClick={() => setSelectedIncidentId(item.id)}
                aria-pressed={selectedIncidentId === item.id}
              >
                <span>{item.description}</span>
                <small>
                  {item.category} / {INCIDENT_STATUS_LABELS[item.status] || item.status}
                </small>
              </button>
            ))}
          </div>
          {selectedIncident ? (
            <div className="qualityDetail">
              <p>{selectedIncident.requested_resolution}</p>
              {selectedIncident.status === "reported" ? (
                <>
                  <label className="qualityTextField">
                    应急措施与影响分析
                    <textarea value={impactSummary} onChange={(event) => setImpactSummary(event.target.value)} />
                  </label>
                  <button
                    className="primaryButton"
                    type="button"
                    onClick={() => void analyzeIncident()}
                    disabled={saving || !impactSummary.trim()}
                  >
                    保存影响分析
                  </button>
                </>
              ) : null}
              {selectedIncident.status === "independent_review" ? (
                <>
                  <label>
                    处理方式
                    <select
                      value={resolutionAction}
                      onChange={(event) => setResolutionAction(event.target.value as "no_change" | "withdraw")}
                    >
                      <option value="no_change">保留原记录并附注双方理解</option>
                      <option value="withdraw">撤回原反馈</option>
                    </select>
                  </label>
                  <label className="qualityTextField">
                    向参与者说明处理结果
                    <textarea value={resolutionSummary} onChange={(event) => setResolutionSummary(event.target.value)} />
                  </label>
                  <button
                    className="primaryButton"
                    type="button"
                    onClick={() => void resolveIncident()}
                    disabled={saving || !resolutionSummary.trim()}
                  >
                    独立结案并发送通知
                  </button>
                </>
              ) : null}
              {selectedIncident.status === "resolved" ? (
                <div className="qualityResolution">
                  <strong>已完成结案</strong>
                  <p>{selectedIncident.resolution_summary}</p>
                  <small>站内通知状态：{selectedIncident.notification_status}</small>
                </div>
              ) : null}
            </div>
          ) : null}
        </section>
      </div>
    </section>
  );
}
