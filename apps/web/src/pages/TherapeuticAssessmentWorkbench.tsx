import { PageHeader } from "../components/WebUi";
import { useEffect, useMemo, useState } from "react";

import type {
  PublicationCandidate,
  TherapeuticAssessmentAuthorizationStatus,
  TherapeuticAssessmentAdultLaunchScope,
  TherapeuticAssessmentChildPolicy,
  TherapeuticAssessmentMultiPartyPolicy,
  TherapeuticAssessmentAiAssistPolicy,
  TherapeuticAssessmentAiAssistCandidate,
  TherapeuticAssessmentAiAssistTask,
  TherapeuticAssessmentMethodCatalog,
  TherapeuticAssessmentResearchProtocol,
  TherapeuticAssessmentStopRecoveryStatus,
  TherapeuticAssessmentCase,
  TherapeuticAssessmentEvidenceItem,
  TherapeuticAssessmentEvidenceKind,
  TherapeuticAssessmentLifecycleMetrics,
  TherapeuticAssessmentLaunchScreening,
  TherapeuticAssessmentProductionContract,
  TherapeuticAssessmentQueueRuntime,
  TherapeuticAssessmentWorkQueueItem,
  TherapeuticAssessmentResearcherDraft,
  TherapeuticAssessmentResearcherWorkbench as WorkbenchPayload,
} from "../../../../shared/types/api";
import { formatSafeHomeError, safeHomeApi, SafeHomeApiError } from "../services/safehomeApi";

const workflowLabels: Record<string, string> = {
  submitted: "已提交",
  pending_human_review: "待人工复核",
  needs_more_info: "待补充资料",
  feedback_ready: "可整理反馈",
  feedback_draft: "反馈草稿",
  professional_review: "待专业复核",
  participant_check: "待参与者核对",
  revision_requested: "待修订",
  action_selected: "已选择小行动",
  followup: "随访中",
  safety_path: "人工安全支持",
  not_applicable: "本轮不适用",
  archived: "已归档",
  withdrawn: "已撤回",
};

const kindLabels: Record<TherapeuticAssessmentEvidenceKind, string> = {
  O: "观察",
  P: "模式候选",
  H: "人工假设",
  U: "未知项",
};

const FEEDBACK_STATUS_LABELS: Record<string, string> = {
  draft: "草稿",
  reviewed: "已复核",
  sent: "已发送",
  withdrawn: "已撤回",
  revised: "已修订",
};

type Filters = TherapeuticAssessmentResearcherDraft["filters"];
type AuthorizationState = Record<
  "workbench_draft" | "feedback_draft" | "feedback_review",
  TherapeuticAssessmentAuthorizationStatus
>;

const deniedAuthorizations: AuthorizationState = {
  workbench_draft: { authorized: false, task_code: "workbench_draft" },
  feedback_draft: { authorized: false, task_code: "feedback_draft" },
  feedback_review: { authorized: false, task_code: "feedback_review" },
};

function textList(items: unknown[]) {
  return items
    .map((item) => {
      if (typeof item === "string") return item;
      if (!item || typeof item !== "object") return "";
      const record = item as Record<string, unknown>;
      const reference = typeof record.ref === "string" ? record.ref : "";
      const source = typeof record.source === "string" ? record.source : "";
      return [reference, source].filter(Boolean).join(" / ") || "结构化资料";
    })
    .filter(Boolean);
}

function EvidenceCard({ item }: { item: TherapeuticAssessmentEvidenceItem }) {
  const metadata = [
    item.source_ref ? `来源：${item.source_ref}` : "",
    item.observed_at ? `时间：${item.observed_at}` : "",
    item.context ? `情境：${item.context}` : "",
    `可见范围：${item.visibility_scope.join("、")}`,
  ].filter(Boolean);
  return (
    <article className={`taEvidenceCard taEvidence-${item.kind}`}>
      <header>
        <span className="taKindBadge">
          {item.kind}（{kindLabels[item.kind]}）
        </span>
        <span>{item.review_status}</span>
      </header>
      <p className="taEvidenceContent">{item.content}</p>
      <dl className="taEvidenceMeta">
        {metadata.map((entry) => (
          <div key={entry}>
            <dt>资料</dt>
            <dd>{entry}</dd>
          </div>
        ))}
        <div>
          <dt>方法局限</dt>
          <dd>{item.method_limitations}</dd>
        </div>
        {item.question_link ? (
          <div>
            <dt>关联议题</dt>
            <dd>{item.question_link}</dd>
          </div>
        ) : null}
      </dl>
      {item.kind === "H" ? (
        <div className="taHypothesisGrid" aria-label="假设核对">
          <section>
            <strong>支持依据</strong>
            {textList(item.supporting_evidence).map((value) => (
              <p key={value}>{value}</p>
            ))}
          </section>
          <section>
            <strong>反证线索</strong>
            {item.counter_evidence.map((value) => (
              <p key={value}>{value}</p>
            ))}
          </section>
          <section>
            <strong>其他可能解释</strong>
            {item.alternative_explanations.map((value) => (
              <p key={value}>{value}</p>
            ))}
          </section>
          <section>
            <strong>参与者核对</strong>
            <p>{item.participant_recognition || "尚未核对"}</p>
          </section>
        </div>
      ) : null}
      {item.kind === "U" ? <p className="taUncertainty">待确认类型：{item.uncertainty_type}</p> : null}
    </article>
  );
}

export function TherapeuticAssessmentWorkbench() {
  const [cases, setCases] = useState<TherapeuticAssessmentCase[]>([]);
  const [selectedId, setSelectedId] = useState("");
  const [workbench, setWorkbench] = useState<WorkbenchPayload | null>(null);
  const [productionContract, setProductionContract] = useState<TherapeuticAssessmentProductionContract | null>(null);
  const [adultLaunchScope, setAdultLaunchScope] = useState<TherapeuticAssessmentAdultLaunchScope | null>(null);
  const [childPolicy, setChildPolicy] = useState<TherapeuticAssessmentChildPolicy | null>(null);
  const [multiPartyPolicy, setMultiPartyPolicy] = useState<TherapeuticAssessmentMultiPartyPolicy | null>(null);
  const [aiAssistPolicy, setAiAssistPolicy] = useState<TherapeuticAssessmentAiAssistPolicy | null>(null);
  const [methodCatalog, setMethodCatalog] = useState<TherapeuticAssessmentMethodCatalog | null>(null);
  const [researchProtocol, setResearchProtocol] = useState<TherapeuticAssessmentResearchProtocol | null>(null);
  const [stopRecoveryStatus, setStopRecoveryStatus] = useState<TherapeuticAssessmentStopRecoveryStatus | null>(null);
  const [aiCandidates, setAiCandidates] = useState<TherapeuticAssessmentAiAssistCandidate[]>([]);
  const [aiTask, setAiTask] = useState<TherapeuticAssessmentAiAssistTask>("question_candidates");
  const [aiEditedText, setAiEditedText] = useState("");
  const [launchScreening, setLaunchScreening] = useState<TherapeuticAssessmentLaunchScreening | null>(null);
  const [queueItems, setQueueItems] = useState<TherapeuticAssessmentWorkQueueItem[]>([]);
  const [queueRuntime, setQueueRuntime] = useState<TherapeuticAssessmentQueueRuntime | null>(null);
  const [publicationCandidates, setPublicationCandidates] = useState<PublicationCandidate[]>([]);
  const [lifecycleMetrics, setLifecycleMetrics] = useState<TherapeuticAssessmentLifecycleMetrics | null>(null);
  const [filters, setFilters] = useState<Filters>({});
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [loadingEvidence, setLoadingEvidence] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [internalNotes, setInternalNotes] = useState("");
  const [participantVisibleDraft, setParticipantVisibleDraft] = useState("");
  const [feedbackLayer, setFeedbackLayer] = useState<"layer_1" | "layer_2">("layer_1");
  const [letterTitle, setLetterTitle] = useState("给你的阶段性反馈");
  const [lifecycleNote, setLifecycleNote] = useState("");
  const [authorizations, setAuthorizations] = useState<AuthorizationState>(deniedAuthorizations);
  const [authorizationNotice, setAuthorizationNotice] = useState("");

  const selected = useMemo(() => cases.find((item) => item.id === selectedId) || cases[0], [cases, selectedId]);
  const latestFeedback = useMemo(() => selected?.feedback_versions?.slice(-1)[0] || null, [selected]);

  const loadCases = async () => {
    setLoading(true);
    setError("");
    try {
      const [
        result,
        contract,
        launchScope,
        childSafeguards,
        multiPartySafeguards,
        aiPolicy,
        methods,
        protocol,
        stopRecovery,
        queue,
        runtime,
        publications,
        lifecycle,
      ] = await Promise.all([
        safeHomeApi.listTherapeuticAssessmentCases(),
        safeHomeApi.getTherapeuticAssessmentProductionContract(),
        safeHomeApi.getTherapeuticAssessmentAdultLaunchScope(),
        safeHomeApi.getTherapeuticAssessmentChildPolicy(),
        safeHomeApi.getTherapeuticAssessmentMultiPartyPolicy(),
        safeHomeApi.getTherapeuticAssessmentAiAssistPolicy(),
        safeHomeApi.getTherapeuticAssessmentMethodLibrary(),
        safeHomeApi.getTherapeuticAssessmentResearchProtocol(),
        safeHomeApi.getTherapeuticAssessmentStopRecoveryStatus(),
        safeHomeApi.listTherapeuticAssessmentWorkQueue(),
        safeHomeApi.getTherapeuticAssessmentQueueRuntime(),
        safeHomeApi.listPublicationCandidates(),
        safeHomeApi.getTherapeuticAssessmentLifecycleMetrics(),
      ]);
      setCases(result.items);
      setProductionContract(contract);
      setAdultLaunchScope(launchScope);
      setChildPolicy(childSafeguards);
      setMultiPartyPolicy(multiPartySafeguards);
      setAiAssistPolicy(aiPolicy);
      setMethodCatalog(methods);
      setResearchProtocol(protocol);
      setStopRecoveryStatus(stopRecovery);
      setQueueItems(queue.items);
      setQueueRuntime(runtime);
      setPublicationCandidates(publications.items);
      setLifecycleMetrics(lifecycle);
      if (!selectedId && result.items[0]) setSelectedId(result.items[0].id);
    } catch (caught) {
      setError(formatSafeHomeError(caught, "协作记录暂时无法读取。"));
    } finally {
      setLoading(false);
    }
  };

  const loadWorkbench = async (caseId: string, nextFilters = filters, nextPage = page) => {
    setLoadingEvidence(true);
    setError("");
    try {
      const result = await safeHomeApi.getTherapeuticAssessmentResearcherWorkbench(caseId, {
        ...nextFilters,
        page: nextPage,
        page_size: 8,
      });
      setWorkbench(result);
      setInternalNotes(result.draft.internal_notes);
      setParticipantVisibleDraft(result.draft.participant_visible_draft);
    } catch (caught) {
      setWorkbench(null);
      setError(formatSafeHomeError(caught, "证据工作台暂时无法读取。"));
    } finally {
      setLoadingEvidence(false);
    }
  };

  const loadAuthorizations = async (caseId: string) => {
    setAuthorizationNotice("");
    try {
      const [workbenchDraft, feedbackDraft, feedbackReview] = await Promise.all([
        safeHomeApi.getTherapeuticAssessmentAuthorizationStatus(caseId, "workbench_draft"),
        safeHomeApi.getTherapeuticAssessmentAuthorizationStatus(caseId, "feedback_draft"),
        safeHomeApi.getTherapeuticAssessmentAuthorizationStatus(caseId, "feedback_review"),
      ]);
      setAuthorizations({
        workbench_draft: workbenchDraft,
        feedback_draft: feedbackDraft,
        feedback_review: feedbackReview,
      });
    } catch {
      setAuthorizations(deniedAuthorizations);
      setAuthorizationNotice("当前账号尚未开通此个案的写入授权，页面仅作只读浏览。");
    }
  };

  useEffect(() => {
    void loadCases();
  }, []);

  useEffect(() => {
    if (selectedId) void loadWorkbench(selectedId, filters, page);
  }, [selectedId, filters.kind, filters.review_status, filters.visibility, page]);

  useEffect(() => {
    if (selectedId) void loadAuthorizations(selectedId);
  }, [selectedId]);

  useEffect(() => {
    if (!selectedId) {
      setAiCandidates([]);
      return;
    }
    void safeHomeApi
      .listTherapeuticAssessmentAiAssistCandidates(selectedId)
      .then((result) => setAiCandidates(result.items))
      .catch(() => setAiCandidates([]));
  }, [selectedId]);

  useEffect(() => {
    if (!selectedId) {
      setLaunchScreening(null);
      return;
    }
    void safeHomeApi
      .getTherapeuticAssessmentLaunchScreening(selectedId)
      .then(setLaunchScreening)
      .catch(() => setLaunchScreening(null));
  }, [selectedId]);

  const changeFilter = (name: keyof Filters, value: string) => {
    setFilters((current) => ({ ...current, [name]: value }));
    setPage(1);
  };

  const saveDraft = async () => {
    if (!selected || !workbench) return;
    setSaving(true);
    setError("");
    try {
      const draft = await safeHomeApi.saveTherapeuticAssessmentResearcherDraft(
        selected.id,
        {
          internal_notes: internalNotes,
          participant_visible_draft: participantVisibleDraft,
          filters,
          expected_version: workbench.draft.version,
        },
        `web-ta-workbench-${selected.id}-${Date.now()}`,
      );
      setWorkbench({ ...workbench, draft });
      setNotice("工作台草稿已保存。");
    } catch (caught) {
      setError(caught instanceof SafeHomeApiError ? caught.message : "工作台草稿保存失败。");
    } finally {
      setSaving(false);
    }
  };

  const createFeedbackDraft = async () => {
    if (!selected || !participantVisibleDraft.trim()) {
      setError("请先填写参与者可见反馈草稿。");
      return;
    }
    const evidenceRefs = workbench?.evidence_items.map((item) => item.source_ref || item.id) || [];
    if (!evidenceRefs.length) {
      setError("当前个案暂无可追溯依据，请先补充观察或资料记录。");
      return;
    }
    setSaving(true);
    setError("");
    try {
      await safeHomeApi.createTherapeuticAssessmentFeedback(
        selected.id,
        {
          source: "human",
          feedback_layer: feedbackLayer,
          recipient_user_id: selected.participant_user_id,
          letter_title: letterTitle,
          observations: ["已依据当前授权资料整理"],
          evidence: evidenceRefs,
          alternatives: ["当前理解可随参与者核对与新资料继续修订"],
          uncertainty: "基于当前已汇集资料",
          next_step: "与参与者共同核对这份反馈草稿",
          human_discussion: internalNotes ? [internalNotes] : [],
          participant_content: participantVisibleDraft,
        },
        `web-ta-feedback-${selected.id}-${Date.now()}`,
      );
      setNotice("已提交为待复核反馈草稿，经另一位专业成员复核后即可发送。");
      await loadCases();
    } catch (caught) {
      setError(caught instanceof SafeHomeApiError ? caught.message : "提交反馈草稿失败。");
    } finally {
      setSaving(false);
    }
  };

  const runFeedbackAction = async (action: "review" | "send" | "revise" | "withdraw" | "resend") => {
    if (!latestFeedback) return;
    setSaving(true);
    setError("");
    try {
      const key = `web-ta-${action}-${latestFeedback.id}-${Date.now()}`;
      if (action === "review") {
        await safeHomeApi.reviewTherapeuticAssessmentFeedback(latestFeedback.id, "approved", key);
      } else if (action === "send") {
        await safeHomeApi.sendTherapeuticAssessmentFeedback(latestFeedback.id, key);
      } else if (action === "revise") {
        await safeHomeApi.reviseTherapeuticAssessmentFeedback(
          latestFeedback.id,
          {
            expected_lifecycle_version: latestFeedback.lifecycle_version,
            revision_reason: lifecycleNote || "根据参与者核对意见修订",
            feedback_layer: latestFeedback.feedback_layer === "layer_2" ? "layer_2" : "layer_1",
            participant_content: participantVisibleDraft || latestFeedback.participant_content,
            letter_title: letterTitle || latestFeedback.letter_title,
          },
          key,
        );
      } else if (action === "withdraw") {
        await safeHomeApi.withdrawTherapeuticAssessmentFeedback(
          latestFeedback.id,
          {
            expected_lifecycle_version: latestFeedback.lifecycle_version,
            reason: lifecycleNote || "需修订内容，暂时撤回",
          },
          key,
        );
      } else {
        await safeHomeApi.resendTherapeuticAssessmentFeedback(latestFeedback.id, key);
      }
      setNotice("反馈状态已更新。");
      await loadCases();
    } catch (caught) {
      setError(caught instanceof SafeHomeApiError ? caught.message : "反馈操作失败。");
    } finally {
      setSaving(false);
    }
  };

  const createAiCandidates = async () => {
    if (!selected) return;
    setSaving(true);
    setError("");
    try {
      const item = await safeHomeApi.createTherapeuticAssessmentAiAssistCandidates(
        selected.id,
        {
          task_type: aiTask,
          source_field: selected.working_question ? "working_question" : "assessment_question",
          expected_case_version: selected.version,
        },
        `web-ta-ai-${selected.id}-${Date.now()}`,
      );
      setAiCandidates((current) => [item, ...current]);
      setAiEditedText(item.candidates[0]?.text || "");
      setNotice("已生成整理候选，人工修改确认后才会保留。");
    } catch (caught) {
      setError(caught instanceof SafeHomeApiError ? caught.message : "辅助整理候选生成失败。");
    } finally {
      setSaving(false);
    }
  };

  const decideAiCandidate = async (item: TherapeuticAssessmentAiAssistCandidate, decision: "modified" | "none_fit") => {
    setSaving(true);
    setError("");
    try {
      const updated = await safeHomeApi.decideTherapeuticAssessmentAiAssistCandidate(
        item.id,
        {
          decision,
          selected_candidate_index: decision === "modified" ? 0 : undefined,
          modified_text: decision === "modified" ? aiEditedText : undefined,
          expected_version: item.version,
        },
        `web-ta-ai-decision-${item.id}-${Date.now()}`,
      );
      setAiCandidates((current) => current.map((candidate) => (candidate.id === item.id ? updated : candidate)));
      setNotice(decision === "none_fit" ? "已标记为不采纳，保留参与者原话。" : "已保存人工修订文本。");
    } catch (caught) {
      setError(caught instanceof SafeHomeApiError ? caught.message : "保存决定失败。");
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="dashboardShell therapeuticAssessmentWorkbench researchNotebook" aria-labelledby="ta-title">
      <PageHeader className="dashboardHeader taWorkbenchHeader">
        <div>
          <h1 id="ta-title">协作式评估工作台</h1>
          <p className="summary">围绕参与者提出的核心议题，按时间线梳理观察证据、反证与未知项，完成双人复核并发送书面反馈。</p>
        </div>
        <div className="dashboardActions">
          <a className="secondaryButton" href="/research/therapeutic-assessment/quality">
            质量监督队列
          </a>
          <button className="primaryButton" type="button" onClick={() => void loadCases()} disabled={loading}>
            {loading ? "同步中..." : "刷新工作台"}
          </button>
        </div>
      </PageHeader>

      {error ? (
        <div className="status error" role="alert">
          {error}
        </div>
      ) : null}
      {notice ? (
        <div className="status success" role="status">
          {notice}
        </div>
      ) : null}
      {stopRecoveryStatus && !stopRecoveryStatus.ordinary_flow_enabled ? (
        <div className="status error" role="alert">
          <strong>当前保护机制已暂停新流程：</strong>
          {stopRecoveryStatus.participant_message}
        </div>
      ) : null}

      <div className="metricGrid" aria-label="协作工作台概况">
        <article className="metricCard">
          <span>授权协作个案</span>
          <strong>{cases.length}</strong>
        </article>
        <article className="metricCard">
          <span>待处理队列任务</span>
          <strong>{queueRuntime?.pending_count ?? queueItems.length}</strong>
        </article>
        <article className="metricCard">
          <span>已发布反馈候选</span>
          <strong>{publicationCandidates.filter((item) => item.status === "published").length}</strong>
        </article>
        <article className="metricCard">
          <span>交付回执总数</span>
          <strong>{Number(lifecycleMetrics?.process_quality.delivery_receipt_count || 0)}</strong>
        </article>
      </div>

      <details className="contentReadingNote" aria-label="协作范围、方法库与运行状态">
        <summary>查看服务范围、协作协议与运行健康详情</summary>
        <div className="rdMetaLine" style={{ marginTop: "10px" }}>
          <span>服务流程：{stopRecoveryStatus?.ordinary_flow_enabled ? "正常运行" : "暂停中"}</span>
          <span>队列状态：{queueRuntime?.paused ? "已暂停" : `可用（超时 ${queueRuntime?.overdue_count || 0} 项）`}</span>
          <span>方法库登记：{methodCatalog?.count ?? 0} 项</span>
          <span>首发筛查：{launchScreening?.decision || "未选定个案"}</span>
          <span>
            发布通道：已拦截 {publicationCandidates.filter((i) => i.status === "blocked").length} / 待发{" "}
            {publicationCandidates.filter((i) => i.status === "approved").length} / 已发{" "}
            {publicationCandidates.filter((i) => i.status === "published").length}
          </span>
        </div>
        {productionContract ? (
          <p className="muted" style={{ marginTop: "8px" }}>
            协作协议 {productionContract.version}：覆盖 {productionContract.service_levels.join("、")}；证据类别{" "}
            {productionContract.evidence_kinds.join("、")}；校验关卡 {productionContract.five_gates.length} 道。
            {adultLaunchScope ? " 当前优先开放成人低风险自愿协作。" : ""}
            {childPolicy ? " 未成年人/亲子子线暂未开放。" : ""}
            {multiPartyPolicy ? " 伴侣与多人协作暂未开放。" : ""}
            {aiAssistPolicy ? " AI 仅生成可拒绝草稿候选。" : ""}
            {researchProtocol
              ? ` 研究协议已登记过程指标 ${researchProtocol.metrics.process.length} 项、实施指标 ${researchProtocol.metrics.implementation.length} 项。`
              : ""}
          </p>
        ) : null}
      </details>

      <div className="taWorkspaceGrid">
        <aside className="panel taCaseRail" aria-label="参与者议题列表">
          <div className="sectionHeader">
            <div>
              <h2>参与者议题</h2>
            </div>
            <span className="countBadge">{cases.length} 例</span>
          </div>
          {loading ? <p>正在读取...</p> : null}
          {!loading && !cases.length ? (
            <div className="emptyState">
              <strong>暂无协作记录</strong>
              <p>参与者提交问题并确认共享范围后，个案会出现在此处。</p>
            </div>
          ) : null}
          <div className="taCaseList">
            {cases.map((item) => (
              <button
                type="button"
                key={item.id}
                className={`taCaseButton ${selected?.id === item.id ? "active" : ""}`}
                onClick={() => {
                  setSelectedId(item.id);
                  setPage(1);
                }}
              >
                <strong>{item.assessment_question}</strong>
                <span>
                  {workflowLabels[item.workflow_state] || item.workflow_state} / {item.service_level.display_name}
                </span>
              </button>
            ))}
          </div>
        </aside>

        <main className="panel taEvidenceWorkspace" aria-label="证据时间线与反馈起草">
          {selected ? (
            <>
              <section className="taQuestionFocus">
                <div>
                  <span className="rdRoleTag">
                    {selected.service_level.display_name} / 第 {selected.version} 版
                  </span>
                  <h2>{selected.working_question || selected.assessment_question}</h2>
                </div>
                <span className={`statusPill status-${selected.status}`}>
                  {workflowLabels[selected.workflow_state] || selected.workflow_state}
                </span>
                <p>
                  共享范围：{selected.shared_scope.join("、")}；当前理解：{selected.hypothesis_state}；安全状态：{selected.safety_state}
                </p>
              </section>

              <section className="status" aria-label="当前任务授权">
                <strong>个案任务授权</strong>
                <p>
                  工作台整理：{authorizations.workbench_draft.authorized ? "已授权" : "未授权"}；反馈起草：
                  {authorizations.feedback_draft.authorized ? "已授权" : "未授权"}；反馈复核：
                  {authorizations.feedback_review.authorized ? "已授权" : "未授权"}
                </p>
                {authorizationNotice ? <p>{authorizationNotice}</p> : null}
              </section>

              <section className="taFeedbackLifecycle" aria-label="辅助整理候选">
                <div className="sectionHeader">
                  <div>
                    <h2>辅助整理候选</h2>
                  </div>
                </div>
                <label>
                  辅助任务类型
                  <select value={aiTask} onChange={(event) => setAiTask(event.target.value as TherapeuticAssessmentAiAssistTask)}>
                    <option value="question_candidates">议题拆解候选</option>
                    <option value="formatting">结构格式整理</option>
                    <option value="deidentification_reminder">去标识检查提示</option>
                    <option value="timeline_sort">时间线排序</option>
                    <option value="missing_field_prompt">缺项补充提示</option>
                    <option value="low_risk_review_questions">低风险核对提问</option>
                  </select>
                </label>
                <button className="secondaryButton" type="button" disabled={saving} onClick={() => void createAiCandidates()}>
                  生成参考候选
                </button>
                {aiCandidates[0] ? (
                  <article className="evidenceCard">
                    <p>
                      <strong>原始表述</strong>
                    </p>
                    <p>{aiCandidates[0].original_text}</p>
                    <p>
                      <strong>参考候选</strong>
                    </p>
                    {aiCandidates[0].candidates.map((candidate, index) => (
                      <p key={`${candidate.kind}-${index}`}>
                        {index + 1}. {candidate.text}
                      </p>
                    ))}
                    <label>
                      人工修订文本
                      <textarea rows={4} value={aiEditedText} onChange={(event) => setAiEditedText(event.target.value)} />
                    </label>
                    <div className="dashboardActions">
                      <button
                        className="secondaryButton"
                        type="button"
                        disabled={saving || !aiEditedText.trim()}
                        onClick={() => void decideAiCandidate(aiCandidates[0], "modified")}
                      >
                        保存人工修订
                      </button>
                      <button
                        className="secondaryButton"
                        type="button"
                        disabled={saving}
                        onClick={() => void decideAiCandidate(aiCandidates[0], "none_fit")}
                      >
                        均不采纳
                      </button>
                    </div>
                  </article>
                ) : (
                  <p className="muted">尚未生成整理候选。</p>
                )}
              </section>

              <section className="taFilterBar" aria-label="证据筛选">
                <label>
                  证据类型
                  <select value={filters.kind || ""} onChange={(event) => changeFilter("kind", event.target.value)}>
                    <option value="">全部类型</option>
                    {Object.entries(kindLabels).map(([value, label]) => (
                      <option key={value} value={value}>
                        {value}（{label}）
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  复核状态
                  <select value={filters.review_status || ""} onChange={(event) => changeFilter("review_status", event.target.value)}>
                    <option value="">全部状态</option>
                    <option value="draft">草稿</option>
                    <option value="human_reviewed">人工已复核</option>
                    <option value="changes_requested">待修订</option>
                    <option value="participant_checked">参与者已核对</option>
                  </select>
                </label>
                <label>
                  可见范围
                  <select value={filters.visibility || ""} onChange={(event) => changeFilter("visibility", event.target.value)}>
                    <option value="">全部范围</option>
                    <option value="participant">参与者可见</option>
                    <option value="research_team">研究团队</option>
                    <option value="supervisor">督导</option>
                  </select>
                </label>
              </section>

              {loadingEvidence ? (
                <div className="status" role="status">
                  正在读取证据记录...
                </div>
              ) : null}
              {!loadingEvidence && !workbench?.evidence_items.length ? (
                <div className="emptyState">
                  <strong>当前筛选条件下暂无证据</strong>
                  <p>可放宽筛选条件，或先记录具体观察与待确认事项。</p>
                </div>
              ) : null}
              <div className="taEvidenceTimeline">
                {workbench?.evidence_items.map((item) => (
                  <EvidenceCard key={item.id} item={item} />
                ))}
              </div>
              {workbench && workbench.evidence_total > workbench.page_size ? (
                <nav className="taPagination" aria-label="证据分页">
                  <button
                    type="button"
                    className="secondaryButton"
                    disabled={page === 1 || loadingEvidence}
                    onClick={() => setPage((value) => value - 1)}
                  >
                    上一页
                  </button>
                  <span>
                    第 {page} 页，共 {workbench.evidence_total} 条
                  </span>
                  <button
                    type="button"
                    className="secondaryButton"
                    disabled={!workbench.has_more || loadingEvidence}
                    onClick={() => setPage((value) => value + 1)}
                  >
                    下一页
                  </button>
                </nav>
              ) : null}

              <section className="taDraftSeparation" aria-label="工作备注与反馈起草">
                <label className="taInternalDraft">
                  <span>
                    <strong>内部研究备注</strong>
                    <small>仅团队内部留存，不向参与者展示</small>
                  </span>
                  <textarea value={internalNotes} onChange={(event) => setInternalNotes(event.target.value)} rows={7} />
                </label>
                <label className="taParticipantDraft">
                  <span>
                    <strong>参与者书面反馈草稿</strong>
                    <small>提交后需经另一位专业成员复核再发送</small>
                  </span>
                  <textarea
                    value={participantVisibleDraft}
                    onChange={(event) => setParticipantVisibleDraft(event.target.value)}
                    rows={7}
                  />
                </label>
              </section>
              <section className="taFeedbackComposition" aria-label="反馈层级设置">
                <label>
                  反馈层级
                  <select value={feedbackLayer} onChange={(event) => setFeedbackLayer(event.target.value as "layer_1" | "layer_2")}>
                    <option value="layer_1">第一层（与当前理解一致）</option>
                    <option value="layer_2">第二层（可共同探讨的新线索）</option>
                  </select>
                </label>
                <label>
                  书面反馈标题
                  <input value={letterTitle} maxLength={120} onChange={(event) => setLetterTitle(event.target.value)} />
                </label>
              </section>
              <div className="dashboardActions">
                <button
                  className="secondaryButton"
                  type="button"
                  disabled={saving || !workbench || !authorizations.workbench_draft.authorized}
                  onClick={() => void saveDraft()}
                >
                  保存草稿
                </button>
                <button
                  className="primaryButton"
                  type="button"
                  disabled={saving || !workbench || !authorizations.feedback_draft.authorized}
                  onClick={() => void createFeedbackDraft()}
                >
                  提交待复核反馈
                </button>
              </div>
              <section className="taFeedbackLifecycle" aria-label="反馈版本流转">
                <div className="sectionHeader">
                  <div>
                    <h2>反馈复核、发送与撤回</h2>
                  </div>
                </div>
                {!latestFeedback ? (
                  <p className="muted">当前尚未提交书面反馈版本。</p>
                ) : (
                  <>
                    <p>
                      <strong>{latestFeedback.letter_title}</strong>（
                      {latestFeedback.feedback_layer === "layer_2" ? "第二层新线索" : "第一层一致理解"} /{" "}
                      {FEEDBACK_STATUS_LABELS[latestFeedback.status] || latestFeedback.status}）
                    </p>
                    {latestFeedback.participant_responses?.length ? (
                      <p>参与者核对反馈：{latestFeedback.participant_responses.slice(-1)[0].recognition}</p>
                    ) : (
                      <p className="muted">等待参与者核对。</p>
                    )}
                    <label>
                      修订或撤回原因
                      <input value={lifecycleNote} onChange={(event) => setLifecycleNote(event.target.value)} placeholder="简述本次修订或撤回依据" />
                    </label>
                    <div className="dashboardActions">
                      <button
                        type="button"
                        className="secondaryButton"
                        disabled={saving || latestFeedback.status !== "draft" || !authorizations.feedback_review.authorized}
                        onClick={() => void runFeedbackAction("review")}
                      >
                        复核通过
                      </button>
                      <button
                        type="button"
                        className="primaryButton"
                        disabled={saving || latestFeedback.status !== "reviewed" || !authorizations.feedback_review.authorized}
                        onClick={() => void runFeedbackAction("send")}
                      >
                        发送给参与者
                      </button>
                      <button
                        type="button"
                        className="secondaryButton"
                        disabled={saving || !authorizations.feedback_draft.authorized}
                        onClick={() => void runFeedbackAction("revise")}
                      >
                        新建修订版
                      </button>
                      <button
                        type="button"
                        className="secondaryButton"
                        disabled={
                          saving ||
                          latestFeedback.status === "withdrawn" ||
                          !(latestFeedback.status === "sent" ? authorizations.feedback_review.authorized : authorizations.feedback_draft.authorized)
                        }
                        onClick={() => void runFeedbackAction("withdraw")}
                      >
                        撤回
                      </button>
                      <button
                        type="button"
                        className="secondaryButton"
                        disabled={saving || latestFeedback.status !== "sent" || !authorizations.feedback_review.authorized}
                        onClick={() => void runFeedbackAction("resend")}
                      >
                        重新发送
                      </button>
                    </div>
                  </>
                )}
              </section>
              <section className="taFeedbackLifecycle" aria-label="参与者小行动与随访">
                <div className="sectionHeader">
                  <div>
                    <h2>参与者小行动与随访</h2>
                  </div>
                </div>
                {!selected.actions.length ? (
                  <p className="muted">参与者尚未选定下一步小行动。</p>
                ) : (
                  selected.actions.map((action) => (
                    <article className="evidenceCard" key={action.id}>
                      <p>
                        <strong>{action.action_text}</strong>（{action.status}）
                      </p>
                      <p>{action.purpose_text}</p>
                      <p>停止条件：{action.stop_conditions.join("；")}</p>
                      <p>退路安排：{action.setback_plan}</p>
                      {action.followup_note ? <p>随访回看：{action.followup_note}</p> : null}
                    </article>
                  ))
                )}
              </section>
            </>
          ) : (
            <div className="emptyState">
              <strong>请从左侧选择一位参与者的协作议题</strong>
            </div>
          )}
        </main>
      </div>
    </section>
  );
}
