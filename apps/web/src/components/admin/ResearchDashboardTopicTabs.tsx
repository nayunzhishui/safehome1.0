// Author: Antigravity | Date: 2026-12-12 | Tool created by Antigravity
import { useEffect, useMemo, useState } from "react";
import { ProfileRadarChart } from "../ProfileRadarChart";
import { ProfileScatterChart } from "../ProfileScatterChart";
import { RelationshipStatusBadge } from "../RelationshipStatusBadge";
import {
  WbAuditTimeline,
  WbSegmentedTabs,
  type WbAuditTimelineItem,
  type WbSegmentedOption,
} from "./WorkbenchPrimitives";
import type {
  GrantableStaffRole,
  StaffAccountItem,
  StaffAccountRole,
} from "../../services/domains/researchSyncApi";
import { displayStatus } from "../../utils/displayLabels";
import type {
  AssessmentProfilePosition,
  AssessmentResult,
  RelationshipPilotEnrollment,
  RelationshipScreeningReport,
  ResearchAssignmentRole,
  ResearchDeliveryType,
  ResearchDeliveryWorkflow,
  ResearchScopeAssignment,
} from "../../../../../shared/types/api";

export type TopicTabKey = "profile" | "relationship" | "assignments" | "staff";
type LoadStatus = "idle" | "loading" | "success" | "error";

export interface AuthorizedParticipantItem {
  enrollment_id: string;
  anonymous_id: string;
  status?: string | null;
  review_status?: string | null;
  created_at?: string | null;
}

export interface RelationshipReportUpdateDraft {
  version: string;
  profile_description?: string;
  personalized_interpretation?: string;
  suggested_assessment_questions?: string[];
  recommended_project_tasks?: string[];
  boundary_notice?: string;
}

const STAFF_ROLE_LABELS: Record<string, string> = {
  parent: "普通账号",
  researcher: "研究员",
  supervisor: "督导",
  admin: "管理员",
};

const STAFF_ROLE_FILTERS: ReadonlyArray<{ id: StaffAccountRole | ""; label: string }> = [
  { id: "", label: "全部" },
  { id: "researcher", label: "研究员" },
  { id: "supervisor", label: "督导" },
  { id: "parent", label: "普通账号" },
];

const STAFF_ROLE_ACTIONS: Record<string, ReadonlyArray<{ role: GrantableStaffRole; label: string }>> = {
  parent: [
    { role: "researcher", label: "授予研究员" },
    { role: "supervisor", label: "授予督导" },
  ],
  researcher: [
    { role: "supervisor", label: "改为督导" },
    { role: "parent", label: "收回资格" },
  ],
  supervisor: [
    { role: "researcher", label: "改为研究员" },
    { role: "parent", label: "收回资格" },
  ],
};

const HYPOTHESIS_RESPONSE_LABELS: Record<string, string> = {
  matches: "贴近我的体验",
  does_not_match: "不太符合",
  uncertain: "暂时不确定",
};

function formatTime(value?: string | null) {
  if (!value) return "未记录";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

const PILOT_STATUS_LABELS: Record<string, string> = {
  enrolled: "已报名",
  active: "进行中",
  completed: "已完结",
  withdrawn: "已退出",
  usable: "可参考",
  low_confidence: "低置信度",
  outlier: "离群样本",
};

function displayPilotStatus(value?: string | null): string {
  if (!value) return "待确认";
  return PILOT_STATUS_LABELS[value] || displayStatus(value);
}

function scopeStatusMeta(scopeStatus?: unknown): { label: string; tone: "teal" | "warn" | "neutral" } {
  const s = String(scopeStatus || "");
  if (s === "claimable") return { label: "待认领", tone: "warn" };
  if (s === "assigned") return { label: "已负责", tone: "teal" };
  if (s === "admin_all") return { label: "全量可见", tone: "teal" };
  return { label: "已授权", tone: "neutral" };
}

export interface ResearchDashboardTopicTabsProps {
  isAdminOwner: boolean;
  activeTab: TopicTabKey;
  onSelectTab: (tab: TopicTabKey) => void;
  // Tab 1: Profile position
  assessmentResults: AssessmentResult[];
  selectedAssessmentResultId: string;
  profilePosition: AssessmentProfilePosition | null;
  onSelectAssessmentResult: (resultId: string) => void;
  // Tab 2: Relationship pilot & controlled delivery
  relationshipEnrollments: RelationshipPilotEnrollment[];
  relationshipTotal?: number;
  relationshipQuery: string;
  relationshipStatusFilter: string;
  relationshipLoading?: boolean;
  relationshipActionBusy?: boolean;
  relationshipMessage?: string;
  relationshipMessageTone?: "success" | "error" | "info";
  selectedRelationshipEnrollment: RelationshipPilotEnrollment | null;
  relationshipReport: RelationshipScreeningReport | null;
  deliveryHistory: ResearchDeliveryWorkflow[];
  participantLabelById: (userId: string) => string;
  onRelationshipQueryChange: (value: string) => void;
  onRelationshipStatusFilterChange: (value: string) => void;
  onRefreshRelationshipPilot: () => void;
  onSelectRelationshipEnrollment: (enrollmentId: string) => void;
  onClaimRelationshipEnrollment: (enrollmentId: string) => Promise<void>;
  onCreateRelationshipReport: (enrollmentId: string) => Promise<void>;
  onUpdateRelationshipReport: (reportId: string, draft: RelationshipReportUpdateDraft) => Promise<void>;
  onDownloadRelationshipReport: (reportId: string) => Promise<void>;
  onConfirmRelationshipReport: () => void;
  onSendRelationshipReport: () => void;
  onCreateRelationshipNote: (noteText: string) => Promise<void>;
  onSelectHistoricalDelivery: (workflow: ResearchDeliveryWorkflow) => void;
  deliveryType: ResearchDeliveryType;
  deliveryTitle: string;
  deliveryObservation: string;
  deliveryEvidence: string;
  deliveryNextStep: string;
  deliveryOpenQuestion: string;
  deliveryMessageBody: string;
  deliveryWorkflow: ResearchDeliveryWorkflow | null;
  deliveryBusy: boolean;
  onDeliveryTypeChange: (value: ResearchDeliveryType) => void;
  onDeliveryTitleChange: (value: string) => void;
  onDeliveryObservationChange: (value: string) => void;
  onDeliveryEvidenceChange: (value: string) => void;
  onDeliveryNextStepChange: (value: string) => void;
  onDeliveryOpenQuestionChange: (value: string) => void;
  onDeliveryMessageBodyChange: (value: string) => void;
  onPreviewDelivery: () => void;
  onRunDeliveryStep: (action: "confirm" | "send" | "withdraw") => void;
  // Tab 3: Assignments (admin only)
  assignments: ResearchScopeAssignment[];
  authorizedParticipants: AuthorizedParticipantItem[];
  assignableStaff: StaffAccountItem[];
  assignmentStatus: LoadStatus;
  assignmentMessage: string;
  assignmentBusyId: string;
  assignmentEnrollmentId: string;
  assignmentRole: ResearchAssignmentRole;
  assignmentActorId: string;
  transferTargets: Record<string, string>;
  onRefreshAssignments: () => void;
  onAssignmentEnrollmentChange: (value: string) => void;
  onAssignmentRoleChange: (value: ResearchAssignmentRole) => void;
  onAssignmentActorChange: (value: string) => void;
  onTransferTargetChange: (assignmentId: string, value: string) => void;
  onCreateAssignment: () => void;
  onRevokeAssignment: (item: ResearchScopeAssignment) => void;
  onTransferAssignment: (item: ResearchScopeAssignment) => void;
  // Tab 4: Staff role authorization (admin only)
  staffQuery: string;
  staffRoleFilter: StaffAccountRole | "";
  staffAccounts: StaffAccountItem[];
  staffTotal: number;
  staffStatus: LoadStatus;
  staffMessage: string;
  staffBusyId: string;
  onStaffQueryChange: (value: string) => void;
  onStaffSearch: () => void;
  onStaffSelectRoleFilter: (role: StaffAccountRole | "") => void;
  onStaffLoadMore: () => void;
  onStaffChangeRole: (account: StaffAccountItem, nextRole: GrantableStaffRole) => void;
}

export function ResearchDashboardTopicTabs(props: ResearchDashboardTopicTabsProps) {
  const {
    isAdminOwner,
    activeTab,
    onSelectTab,
    assessmentResults,
    selectedAssessmentResultId,
    profilePosition,
    onSelectAssessmentResult,
    relationshipEnrollments,
    relationshipTotal,
    relationshipQuery,
    relationshipStatusFilter,
    relationshipLoading = false,
    relationshipActionBusy = false,
    relationshipMessage = "",
    relationshipMessageTone = "info",
    selectedRelationshipEnrollment,
    relationshipReport,
    deliveryHistory,
    participantLabelById,
    onRelationshipQueryChange,
    onRelationshipStatusFilterChange,
    onRefreshRelationshipPilot,
    onSelectRelationshipEnrollment,
    onClaimRelationshipEnrollment,
    onCreateRelationshipReport,
    onUpdateRelationshipReport,
    onDownloadRelationshipReport,
    onConfirmRelationshipReport,
    onSendRelationshipReport,
    onCreateRelationshipNote,
    onSelectHistoricalDelivery,
    deliveryType,
    deliveryTitle,
    deliveryObservation,
    deliveryEvidence,
    deliveryNextStep,
    deliveryOpenQuestion,
    deliveryMessageBody,
    deliveryWorkflow,
    deliveryBusy,
    onDeliveryTypeChange,
    onDeliveryTitleChange,
    onDeliveryObservationChange,
    onDeliveryEvidenceChange,
    onDeliveryNextStepChange,
    onDeliveryOpenQuestionChange,
    onDeliveryMessageBodyChange,
    onPreviewDelivery,
    onRunDeliveryStep,
    assignments,
    authorizedParticipants,
    assignableStaff,
    assignmentStatus,
    assignmentMessage,
    assignmentBusyId,
    assignmentEnrollmentId,
    assignmentRole,
    assignmentActorId,
    transferTargets,
    onRefreshAssignments,
    onAssignmentEnrollmentChange,
    onAssignmentRoleChange,
    onAssignmentActorChange,
    onTransferTargetChange,
    onCreateAssignment,
    onRevokeAssignment,
    onTransferAssignment,
    staffQuery,
    staffRoleFilter,
    staffAccounts,
    staffTotal,
    staffStatus,
    staffMessage,
    staffBusyId,
    onStaffQueryChange,
    onStaffSearch,
    onStaffSelectRoleFilter,
    onStaffLoadMore,
    onStaffChangeRole,
  } = props;

  const [noteComposerOpen, setNoteComposerOpen] = useState(false);
  const [noteDraft, setNoteDraft] = useState("");
  const [noteSaving, setNoteSaving] = useState(false);

  const [reportEditing, setReportEditing] = useState(false);
  const [reportVersionDraft, setReportVersionDraft] = useState("");
  const [reportDescDraft, setReportDescDraft] = useState("");
  const [reportInterpDraft, setReportInterpDraft] = useState("");
  const [reportQuestionsDraft, setReportQuestionsDraft] = useState("");
  const [reportTasksDraft, setReportTasksDraft] = useState("");
  const [reportSaving, setReportSaving] = useState(false);

  const [confirmRevokeId, setConfirmRevokeId] = useState("");
  const [confirmRoleKey, setConfirmRoleKey] = useState("");

  useEffect(() => {
    setReportEditing(false);
    setNoteComposerOpen(false);
    setNoteDraft("");
  }, [selectedRelationshipEnrollment?.id, relationshipReport?.id]);

  const activeAssignmentsCount = assignments.filter((item) => item.status === "active").length;
  const staffMap = useMemo(() => new Map(assignableStaff.map((item) => [item.id, item])), [assignableStaff]);
  const matchingAssignees = assignableStaff.filter((item) => item.role === assignmentRole);

  // Merge active relationshipEnrollments AND authorizedParticipants so admin assignment dropdown is never empty when records exist.
  const assignableEnrollments = useMemo(() => {
    const merged = new Map<string, { id: string; label: string }>();
    for (const item of relationshipEnrollments) {
      if (!["enrolled", "active"].includes(item.status)) continue;
      merged.set(item.id, {
        id: item.id,
        label: `${item.nickname || participantLabelById(item.user_id)}（尾号 ${item.id.slice(-6)}，${displayPilotStatus(item.status)}）`,
      });
    }
    for (const authItem of authorizedParticipants) {
      if (merged.has(authItem.enrollment_id)) continue;
      merged.set(authItem.enrollment_id, {
        id: authItem.enrollment_id,
        label: `${authItem.anonymous_id}（尾号 ${authItem.enrollment_id.slice(-6)}，${displayPilotStatus(authItem.status || "enrolled")}）`,
      });
    }
    return Array.from(merged.values());
  }, [authorizedParticipants, participantLabelById, relationshipEnrollments]);

  function formatAssigneeLabel(id: string) {
    const staff = staffMap.get(id);
    if (!staff) return `成员尾号 ${id.slice(-6)}`;
    const roleLabel = STAFF_ROLE_LABELS[staff.role] || staff.role;
    return `${staff.nickname || "未设置昵称"}（${roleLabel}，尾号 ${staff.id.slice(-6)}）`;
  }

  async function handleSaveRelationshipNote() {
    const cleaned = noteDraft.trim();
    if (!cleaned || noteSaving) return;
    setNoteSaving(true);
    try {
      await onCreateRelationshipNote(cleaned);
      setNoteDraft("");
      setNoteComposerOpen(false);
    } finally {
      setNoteSaving(false);
    }
  }

  function suggestNextReportVersion(currentVersion: string): string {
    const clean = currentVersion.trim() || "v1.0";
    const revMatch = clean.match(/^(.*)-rev(\d+)$/i);
    if (revMatch) {
      return `${revMatch[1]}-rev${Number(revMatch[2]) + 1}`;
    }
    const verMatch = clean.match(/^(v?\d+)\.(\d+)$/i);
    if (verMatch) {
      return `${verMatch[1]}.${Number(verMatch[2]) + 1}`;
    }
    return `${clean}-rev2`;
  }

  function startEditReport() {
    if (!relationshipReport) return;
    setReportVersionDraft(suggestNextReportVersion(relationshipReport.version));
    setReportDescDraft(relationshipReport.report.profile_description || "");
    setReportInterpDraft(relationshipReport.report.personalized_interpretation || "");
    setReportQuestionsDraft((relationshipReport.report.suggested_assessment_questions || []).join("\n"));
    setReportTasksDraft((relationshipReport.report.recommended_project_tasks || []).join("\n"));
    setReportEditing(true);
  }

  async function handleSaveReportEdits() {
    if (!relationshipReport || reportSaving) return;
    const nextVersion = reportVersionDraft.trim();
    if (!nextVersion || nextVersion === relationshipReport.version) return;
    setReportSaving(true);
    try {
      await onUpdateRelationshipReport(relationshipReport.id, {
        version: nextVersion,
        profile_description: reportDescDraft.trim(),
        personalized_interpretation: reportInterpDraft.trim(),
        suggested_assessment_questions: reportQuestionsDraft
          .split(/\r?\n/)
          .map((line) => line.trim())
          .filter(Boolean),
        recommended_project_tasks: reportTasksDraft
          .split(/\r?\n/)
          .map((line) => line.trim())
          .filter(Boolean),
      });
      setReportEditing(false);
    } finally {
      setReportSaving(false);
    }
  }

  const noteTimelineItems = useMemo<WbAuditTimelineItem[]>(() => {
    const notes = selectedRelationshipEnrollment?.research_notes || [];
    return notes.map((note) => ({
      id: note.id,
      title: "研究者访谈备注",
      actor: `成员尾号 ${String(note.researcher_id || "").slice(-6)}`,
      timestamp: formatTime(note.created_at),
      detail: note.note,
      tone: "ok",
    }));
  }, [selectedRelationshipEnrollment?.research_notes]);

  const tabOptions: WbSegmentedOption<TopicTabKey>[] = [
    { value: "profile", label: "测评画像落点", count: assessmentResults.length },
    { value: "relationship", label: "亲密关系试点", count: relationshipTotal ?? relationshipEnrollments.length },
    ...(isAdminOwner
      ? [
          { value: "assignments" as const, label: "参与者分配", count: activeAssignmentsCount },
          { value: "staff" as const, label: "成员角色授权", count: staffTotal || undefined },
        ]
      : []),
  ];

  const selectedScopeStatus = selectedRelationshipEnrollment
    ? String((selectedRelationshipEnrollment as Record<string, unknown>).scope_status || "")
    : "";

  return (
    <section className="panel" id="overview-topic-tabs" aria-label="专题与成员管理">
      <div className="sectionHeader">
        <div>
          <h2>专题与成员管理</h2>
          <p>集中处理测评画像落点、亲密关系试点档案与初筛报告、受控反馈交付、参与者授权范围及成员角色。</p>
        </div>
      </div>

      <div className="wbToolbar" style={{ marginBottom: "16px" }}>
        <WbSegmentedTabs
          options={tabOptions}
          value={activeTab}
          onChange={onSelectTab}
          ariaLabel="专题与成员标签"
          layoutId="admin01-topic-tabs"
        />
      </div>

      {activeTab === "profile" ? (
        <div className="rdSubSection" id="overview-profile" role="tabpanel" aria-label="测评画像落点">
          {assessmentResults.length > 0 ? (
            <>
              <label className="tokenField">
                选择测评结果
                <select
                  value={selectedAssessmentResultId}
                  onChange={(event) => onSelectAssessmentResult(event.target.value)}
                >
                  {assessmentResults.map((result) => (
                    <option key={result.id} value={result.id}>
                      {result.worksheet_title}（{formatTime(result.created_at)}）
                    </option>
                  ))}
                </select>
              </label>
              <div className="dashboardGrid overviewGrid">
                <section className="wbSoftBand" aria-label="画像散点图">
                  <div className="sectionTitleRow">
                    <h3>群体位置</h3>
                    <span className="recordMeta">{profilePosition?.position?.profile_name || "暂无位置"}</span>
                  </div>
                  <ProfileScatterChart profile={profilePosition} />
                </section>
                <section className="wbSoftBand" aria-label="画像雷达图">
                  <div className="sectionTitleRow">
                    <h3>维度轮廓</h3>
                    <span className="recordMeta">{profilePosition?.feature_summary?.data_quality || "暂无数据"}</span>
                  </div>
                  <ProfileRadarChart profile={profilePosition} />
                </section>
              </div>
              {profilePosition ? (
                <div className="wbDetailBlock" aria-label="画像解读要点">
                  <h3 className="wbDetailBlockTitle">
                    {profilePosition.position?.display_name || profilePosition.position?.profile_name || "阶段性画像"}
                  </h3>
                  <p style={{ margin: 0 }}>{profilePosition.explanation || profilePosition.interpretation?.message || "暂无可展示解读。"}</p>
                  <TopicDetailRow label="优势线索" value={profilePosition.strength_note || "暂无"} />
                  <TopicDetailRow label="建议下一步" value={profilePosition.small_step || "暂无"} />
                  <TopicDetailRow label="模型置信度" value={String(profilePosition.position?.confidence ?? "暂无")} tabular />
                  {profilePosition.suggested_assessment_questions?.length ? (
                    <div className="overviewBlock">
                      <h4>建议访谈问题</h4>
                      <ul>
                        {profilePosition.suggested_assessment_questions.map((question) => (
                          <li key={question}>{question}</li>
                        ))}
                      </ul>
                    </div>
                  ) : null}
                  {profilePosition.recommended_project_tasks?.length ? (
                    <TopicDetailRow label="项目任务线索" value={profilePosition.recommended_project_tasks.join("；")} />
                  ) : null}
                  <div>
                    <a className="wbTonalBtn" href="/content/worksheets">
                      进入测评题库管理
                    </a>
                  </div>
                </div>
              ) : null}
            </>
          ) : (
            <div className="emptyState">当前授权范围内尚未读取到测评结果。</div>
          )}
        </div>
      ) : null}

      {activeTab === "relationship" ? (
        <div className="rdSubSection" id="overview-relationship" role="tabpanel" aria-label="亲密关系项目试点档案">
          <form
            className="wbToolbar wbToolbar--split"
            onSubmit={(event) => {
              event.preventDefault();
              onRefreshRelationshipPilot();
            }}
          >
            <div className="wbToolbarGroup">
              <div className="wbSearchBox">
                <input
                  value={relationshipQuery}
                  onChange={(event) => onRelationshipQueryChange(event.target.value)}
                  placeholder="按参与者昵称、编号或报名尾号搜索"
                  aria-label="搜索亲密关系试点档案"
                />
                {relationshipQuery ? (
                  <button
                    type="button"
                    className="wbSearchClear"
                    aria-label="清空搜索"
                    onClick={() => onRelationshipQueryChange("")}
                  >
                    ×
                  </button>
                ) : null}
              </div>
              <select
                className="wbSelect"
                aria-label="按报名状态筛选"
                value={relationshipStatusFilter}
                onChange={(event) => onRelationshipStatusFilterChange(event.target.value)}
              >
                <option value="">全部状态</option>
                <option value="enrolled">已报名（enrolled）</option>
                <option value="active">进行中（active）</option>
                <option value="completed">已完成（completed）</option>
                <option value="withdrawn">已退出（withdrawn）</option>
              </select>
              <button type="submit" className="wbTonalBtn" disabled={relationshipLoading}>
                {relationshipLoading ? "刷新中…" : "查询档案"}
              </button>
            </div>
            <div className="wbPillGroup">
              <span className="wbPill wbPill--teal wbTabular">
                共 {relationshipTotal ?? relationshipEnrollments.length} 份试点档案
              </span>
            </div>
          </form>

          {relationshipMessage ? (
            <div
              className={`wbToast wbToast--${relationshipMessageTone}`}
              role={relationshipMessageTone === "error" ? "alert" : "status"}
            >
              <span>{relationshipMessage}</span>
            </div>
          ) : null}

          {relationshipEnrollments.length > 0 ? (
            <div className="wbSplitLayout">
              <div className="wbPane">
                <div className="wbPaneHeader">
                  <h3>试点报名目录</h3>
                  <span className="wbPill wbPill--neutral wbTabular">{relationshipEnrollments.length} 条</span>
                </div>
                <div className="wbListScroll" role="list" aria-label="亲密关系试点报名列表">
                  {relationshipEnrollments.map((item) => {
                    const isSelected = selectedRelationshipEnrollment?.id === item.id;
                    const scopeMeta = scopeStatusMeta((item as Record<string, unknown>).scope_status);
                    return (
                      <button
                        key={item.id}
                        type="button"
                        className="workItemRow wbQueueRow"
                        aria-pressed={isSelected}
                        onClick={() => onSelectRelationshipEnrollment(item.id)}
                      >
                        <div className="wbQueueRowTop">
                          <span className="wbQueueRowTitle">
                            <strong>{item.nickname || participantLabelById(item.user_id)}</strong>
                            <span className="wbMono wbMutedInline">#{item.id.slice(-6)}</span>
                          </span>
                          <span className={`wbPill wbPill--${scopeMeta.tone}`}>{scopeMeta.label}</span>
                        </div>
                        <div className="wbQueueRowMeta wbTabular">
                          <span>{item.profile?.profile_name || "待归类画像"}</span>
                          <span>材料 {item.tasks_count ?? item.tasks?.length ?? 0}</span>
                          <span>备注 {item.notes_count ?? item.research_notes?.length ?? 0}</span>
                          {item.report_status ? <RelationshipStatusBadge status={item.report_status} /> : <span>未出报告</span>}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="wbPane">
                {selectedRelationshipEnrollment ? (
                  <div className="wbRelDetailStack">
                    <div className="wbPaneHeader">
                      <div>
                        <h3>
                          {selectedRelationshipEnrollment.nickname ||
                            participantLabelById(selectedRelationshipEnrollment.user_id)}
                        </h3>
                        <p className="wbMutedNote wbTabular">
                          报名尾号 <span className="wbMono">{selectedRelationshipEnrollment.id.slice(-8)}</span>，状态{" "}
                          {displayPilotStatus(selectedRelationshipEnrollment.status)}，复核{" "}
                          {displayPilotStatus(selectedRelationshipEnrollment.review_status)}，加入于{" "}
                          {formatTime(selectedRelationshipEnrollment.created_at)}
                        </p>
                      </div>
                      <div className="wbPillGroup">
                        {selectedScopeStatus === "claimable" ? (
                          <button
                            type="button"
                            className="wbTonalBtn"
                            disabled={relationshipActionBusy}
                            onClick={() => void onClaimRelationshipEnrollment(selectedRelationshipEnrollment.id)}
                          >
                            {relationshipActionBusy ? "认领中…" : "认领该报名档案"}
                          </button>
                        ) : (
                          <span className="wbPill wbPill--teal">
                            {scopeStatusMeta(selectedScopeStatus).label}
                          </span>
                        )}
                      </div>
                    </div>

                    {selectedScopeStatus === "claimable" ? (
                      <div className="wbToast wbToast--info">
                        <span>该档案当前尚未分配负责研究员；点击右上角「认领该报名档案」后即可撰写备注、编辑报告与受控交付。</span>
                      </div>
                    ) : null}

                    {/* Section A: Profile & Dimensions */}
                    <section className="wbSoftBand">
                      <div className="sectionTitleRow">
                        <h4 className="wbDetailBlockTitle">
                          阶段性画像：{selectedRelationshipEnrollment.profile?.profile_name || "暂未归类"}
                        </h4>
                        <div className="wbPillGroup">
                          {selectedRelationshipEnrollment.profile?.confidence !== undefined ? (
                            <span className="wbPill wbPill--neutral wbTabular">
                              置信度 {Number(selectedRelationshipEnrollment.profile.confidence).toFixed(2)}
                            </span>
                          ) : null}
                          {selectedRelationshipEnrollment.profile?.interpretation_status ? (
                            <span className="wbPill wbPill--teal">
                              {displayPilotStatus(selectedRelationshipEnrollment.profile.interpretation_status)}
                            </span>
                          ) : null}
                        </div>
                      </div>
                      {selectedRelationshipEnrollment.profile?.profile_description ? (
                        <p style={{ margin: "6px 0 0" }}>{selectedRelationshipEnrollment.profile.profile_description}</p>
                      ) : null}
                      {selectedRelationshipEnrollment.dimensions && selectedRelationshipEnrollment.dimensions.length > 0 ? (
                        <div className="wbBarList" style={{ marginTop: "10px" }}>
                          {selectedRelationshipEnrollment.dimensions.map((dim, idx) => {
                            const score = Number(dim.score ?? 0);
                            const pct = Math.max(8, Math.min(100, Math.round((score / 5) * 100)));
                            return (
                              <div className="wbBarRow" key={String(dim.code || dim.key || idx)}>
                                <div className="wbBarRowHead">
                                  <span>{String(dim.label || dim.code || dim.key || `维度 ${idx + 1}`)}</span>
                                  <span className="wbTabular">{Number.isFinite(score) ? score.toFixed(2) : "—"}</span>
                                </div>
                                <div className="wbBarTrack" aria-hidden="true">
                                  <div className="wbBarFill" style={{ width: `${pct}%` }} />
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      ) : null}
                      {(selectedRelationshipEnrollment.profile?.suggested_assessment_questions || []).length > 0 ? (
                        <div style={{ marginTop: "10px" }}>
                          <h5 className="wbDetailSubTitle">建议访谈评估问题</h5>
                          <ul className="wbCompactBulletList">
                            {(selectedRelationshipEnrollment.profile.suggested_assessment_questions || []).map((q) => (
                              <li key={q}>{q}</li>
                            ))}
                          </ul>
                        </div>
                      ) : null}
                    </section>

                    {/* Section B: Screening Report Lifecycle */}
                    <section className="wbSoftBand">
                      <div className="sectionTitleRow">
                        <h4 className="wbDetailBlockTitle">
                          {relationshipReport?.report.title || "初筛报告"}
                        </h4>
                        <div className="wbPillGroup">
                          {relationshipReport ? (
                            <>
                              <RelationshipStatusBadge status={relationshipReport.status} />
                              <span className="wbPill wbPill--neutral wbTabular">v{relationshipReport.version}</span>
                            </>
                          ) : (
                            <button
                              type="button"
                              className="wbTonalBtn"
                              disabled={relationshipActionBusy || selectedScopeStatus === "claimable"}
                              onClick={() => void onCreateRelationshipReport(selectedRelationshipEnrollment.id)}
                            >
                              {relationshipActionBusy ? "生成中…" : "生成初筛报告"}
                            </button>
                          )}
                        </div>
                      </div>

                      {relationshipReport ? (
                        reportEditing ? (
                          <div className="wbComposerBox" style={{ marginTop: "10px" }}>
                            <label>
                              新版本号（需区别于当前版本 {relationshipReport.version}）
                              <input
                                value={reportVersionDraft}
                                maxLength={120}
                                onChange={(event) => setReportVersionDraft(event.target.value)}
                              />
                            </label>
                            <label>
                              画像描述
                              <textarea
                                rows={3}
                                maxLength={2000}
                                value={reportDescDraft}
                                onChange={(event) => setReportDescDraft(event.target.value)}
                              />
                            </label>
                            <label>
                              个性化解读
                              <textarea
                                rows={4}
                                maxLength={2000}
                                value={reportInterpDraft}
                                onChange={(event) => setReportInterpDraft(event.target.value)}
                              />
                            </label>
                            <label>
                              建议访谈问题（每行一条）
                              <textarea
                                rows={3}
                                value={reportQuestionsDraft}
                                onChange={(event) => setReportQuestionsDraft(event.target.value)}
                              />
                            </label>
                            <label>
                              推荐项目任务（每行一条）
                              <textarea
                                rows={3}
                                value={reportTasksDraft}
                                onChange={(event) => setReportTasksDraft(event.target.value)}
                              />
                            </label>
                            <div className="dashboardActions">
                              <button
                                type="button"
                                className="wbTonalBtn"
                                disabled={
                                  reportSaving ||
                                  !reportVersionDraft.trim() ||
                                  reportVersionDraft.trim() === relationshipReport.version
                                }
                                onClick={() => void handleSaveReportEdits()}
                              >
                                {reportSaving ? "保存中…" : "保存为新版本"}
                              </button>
                              <button
                                type="button"
                                className="wbGhostBtn"
                                disabled={reportSaving}
                                onClick={() => setReportEditing(false)}
                              >
                                取消
                              </button>
                            </div>
                          </div>
                        ) : (
                          <>
                            <p style={{ margin: "6px 0" }}>{relationshipReport.report.personalized_interpretation}</p>
                            <TopicDetailRow
                              label="基础画像"
                              value={relationshipReport.report.four_layer_profile?.basic.stage_name || "暂无"}
                            />
                            <TopicDetailRow
                              label="张力线索"
                              value={relationshipReport.report.four_layer_profile?.tension.clues.join("；") || "暂无"}
                            />
                            <TopicDetailRow
                              label="机制假设"
                              value={relationshipReport.report.four_layer_profile?.mechanism.hypotheses.join("；") || "暂无"}
                            />
                            <TopicDetailRow
                              label="动态轮次"
                              value={
                                relationshipReport.report.four_layer_profile?.dynamic
                                  ? `第 ${relationshipReport.report.four_layer_profile.dynamic.rounds_count} 轮，${
                                      relationshipReport.report.four_layer_profile.dynamic.description || "持续观察中"
                                    }`
                                  : "暂无"
                              }
                            />
                            {relationshipReport.hypothesis_feedback && relationshipReport.hypothesis_feedback.length > 0 ? (
                              <div style={{ marginTop: "8px" }}>
                                <h5 className="wbDetailSubTitle">参与者假设反馈</h5>
                                <div className="wbPillGroup">
                                  {relationshipReport.hypothesis_feedback.map((fb) => (
                                    <span key={fb.hypothesis_index} className="wbPill wbPill--teal">
                                      假设 #{fb.hypothesis_index + 1}：{HYPOTHESIS_RESPONSE_LABELS[fb.response] || fb.response}
                                    </span>
                                  ))}
                                </div>
                              </div>
                            ) : null}
                            <div className="wbActionBar" style={{ marginTop: "10px" }}>
                              {["confirmed", "sent", "updated"].includes(relationshipReport.status) ? (
                                <button
                                  type="button"
                                  className="secondaryButton"
                                  disabled={relationshipActionBusy || selectedScopeStatus === "claimable"}
                                  onClick={startEditReport}
                                >
                                  修订并生成新版本
                                </button>
                              ) : null}
                              {["confirmed", "updated"].includes(relationshipReport.status) ? (
                                <button
                                  className="wbTonalBtn"
                                  type="button"
                                  disabled={relationshipActionBusy || selectedScopeStatus === "claimable"}
                                  onClick={onSendRelationshipReport}
                                >
                                  发送到用户消息
                                </button>
                              ) : relationshipReport.status === "sent" ? (
                                <span className="wbPill wbPill--teal">已发送（{formatTime(relationshipReport.sent_at)}）</span>
                              ) : (
                                <button
                                  className="wbTonalBtn"
                                  type="button"
                                  disabled={relationshipActionBusy || selectedScopeStatus === "claimable"}
                                  onClick={onConfirmRelationshipReport}
                                >
                                  人工确认
                                </button>
                              )}
                              <button
                                type="button"
                                className="wbGhostBtn"
                                disabled={relationshipActionBusy}
                                onClick={() => void onDownloadRelationshipReport(relationshipReport.id)}
                              >
                                下载报告 JSON
                              </button>
                            </div>
                          </>
                        )
                      ) : (
                        <p className="wbMutedNote" style={{ marginTop: "8px" }}>
                          尚未生成初筛报告。点击上方「生成初筛报告」即可汇总当前测评维度、线上材料与四层假设结构。
                        </p>
                      )}
                    </section>

                    {/* Section C: Online Materials (Tasks) */}
                    <section className="wbSoftBand">
                      <div className="sectionTitleRow">
                        <h4 className="wbDetailBlockTitle">
                          线上投射与补充材料（{selectedRelationshipEnrollment.tasks?.length || 0} 份）
                        </h4>
                      </div>
                      {selectedRelationshipEnrollment.tasks && selectedRelationshipEnrollment.tasks.length > 0 ? (
                        <div className="dossierModuleList" style={{ marginTop: "8px" }}>
                          {selectedRelationshipEnrollment.tasks.map((task) => {
                            const answersEntries = Object.entries(task.answers || {}).filter(([, v]) => Boolean(v));
                            return (
                              <article className="dossierRecord wbDossierCard" key={task.id}>
                                <div className="wbDossierCardHead">
                                  <strong>
                                    {task.task_type === "relationship_drawing" ? "关系绘画材料" : "句子补全材料"}
                                  </strong>
                                  <div className="wbPillGroup">
                                    <span className={`wbPill ${task.material_consent ? "wbPill--teal" : "wbPill--warn"}`}>
                                      {task.material_consent ? "已同意用于研究" : "未授权材料"}
                                    </span>
                                    <span className="wbPill wbPill--neutral">{displayStatus(task.review_status)}</span>
                                    <span className="wbMutedInline wbTabular">{formatTime(task.created_at)}</span>
                                  </div>
                                </div>
                                {task.narration ? <p className="wbDossierBodyText">{task.narration}</p> : null}
                                {answersEntries.length > 0 ? (
                                  <ul className="wbCompactBulletList">
                                    {answersEntries.map(([qKey, ansVal]) => (
                                      <li key={qKey}>
                                        <strong>{qKey}：</strong>
                                        {ansVal}
                                      </li>
                                    ))}
                                  </ul>
                                ) : null}
                              </article>
                            );
                          })}
                        </div>
                      ) : (
                        <p className="wbMutedNote" style={{ marginTop: "6px" }}>该参与者暂未提交线上关系绘画或句子补全材料。</p>
                      )}
                    </section>

                    {/* Section D: Researcher Notes Timeline */}
                    <section className="wbSoftBand">
                      <div className="sectionTitleRow">
                        <h4 className="wbDetailBlockTitle">
                          研究者访谈备注（{selectedRelationshipEnrollment.research_notes?.length || 0} 条）
                        </h4>
                        {!noteComposerOpen ? (
                          <button
                            className="secondaryButton"
                            type="button"
                            disabled={selectedScopeStatus === "claimable"}
                            onClick={() => setNoteComposerOpen(true)}
                          >
                            新增访谈备注
                          </button>
                        ) : null}
                      </div>
                      {noteComposerOpen ? (
                        <div className="wbComposerBox" style={{ marginTop: "8px", marginBottom: "10px" }}>
                          <textarea
                            rows={3}
                            maxLength={2000}
                            value={noteDraft}
                            onChange={(event) => setNoteDraft(event.target.value)}
                            placeholder="记录访谈观察、关键张力假设核对与后续跟进要点（最多 2000 字）…"
                          />
                          <div className="wbToolbar wbToolbar--split" style={{ padding: "6px 10px" }}>
                            <span className="wbMutedInline wbTabular">{noteDraft.length} / 2000 字</span>
                            <div className="wbToolbarGroup">
                              <button
                                type="button"
                                className="wbTonalBtn"
                                disabled={noteSaving || !noteDraft.trim()}
                                onClick={() => void handleSaveRelationshipNote()}
                              >
                                {noteSaving ? "保存中…" : "保存访谈备注"}
                              </button>
                              <button
                                type="button"
                                className="wbGhostBtn"
                                disabled={noteSaving}
                                onClick={() => {
                                  setNoteComposerOpen(false);
                                  setNoteDraft("");
                                }}
                              >
                                取消
                              </button>
                            </div>
                          </div>
                        </div>
                      ) : null}
                      <div style={{ marginTop: "8px" }}>
                        <WbAuditTimeline items={noteTimelineItems} emptyText="暂无访谈备注，点击右上角可记录首条访谈观察。" />
                      </div>
                    </section>

                    {/* Section E: Controlled Delivery + History */}
                    <div className="wbDetailBlock" aria-label="研究者反馈与消息交付">
                      <div className="sectionTitleRow">
                        <h4 className="wbDetailBlockTitle">受控交付（草稿、预览、确认、发送）</h4>
                        <span className="wbPill wbPill--neutral wbTabular">
                          历史交付 {deliveryHistory.length} 份
                        </span>
                      </div>

                      {deliveryHistory.length > 0 ? (
                        <div className="wbDeliveryHistoryStrip">
                          {deliveryHistory.slice(0, 6).map((item) => {
                            const isActive = deliveryWorkflow?.id === item.id;
                            return (
                              <button
                                key={item.id}
                                type="button"
                                className={`wbDeliveryChip${isActive ? " isActive" : ""}`}
                                onClick={() => onSelectHistoricalDelivery(item)}
                              >
                                <span>{item.preview?.title || item.delivery_type}</span>
                                <span className={`wbPill wbPill--${item.status === "sent" ? "teal" : "neutral"}`}>
                                  {displayStatus(item.status)} v{item.active_version?.version_no ?? 1}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      ) : null}

                      <div className="deliveryRail" aria-label="交付进度">
                        {[
                          ["draft", "草稿"],
                          ["previewed", "预览"],
                          ["confirmed", "确认"],
                          ["sent", "发送"],
                        ].map(([stepStatus, label], index) => {
                          const order = ["draft", "previewed", "confirmed", "sent"];
                          const activeIndex = deliveryWorkflow ? order.indexOf(deliveryWorkflow.status) : 0;
                          return (
                            <span className={index <= activeIndex ? "active" : ""} key={stepStatus}>
                              <b>{index + 1}</b>
                              {label}
                            </span>
                          );
                        })}
                      </div>
                      <div className="deliveryFormGrid">
                        <label>
                          交付类型
                          <select
                            value={deliveryType}
                            onChange={(event) => onDeliveryTypeChange(event.target.value as ResearchDeliveryType)}
                          >
                            <option value="stage_feedback">阶段性反馈</option>
                            <option value="participant_message">参与者消息</option>
                          </select>
                        </label>
                        <label>
                          标题
                          <input
                            value={deliveryTitle}
                            maxLength={60}
                            onChange={(event) => onDeliveryTitleChange(event.target.value)}
                          />
                        </label>
                      </div>
                      {deliveryType === "stage_feedback" ? (
                        <div className="deliveryFormGrid">
                          <label>
                            近期可观察到的变化
                            <textarea
                              value={deliveryObservation}
                              maxLength={600}
                              onChange={(event) => onDeliveryObservationChange(event.target.value)}
                            />
                          </label>
                          <label>
                            可供共同核对的依据
                            <textarea
                              value={deliveryEvidence}
                              maxLength={600}
                              onChange={(event) => onDeliveryEvidenceChange(event.target.value)}
                            />
                          </label>
                          <label>
                            可以先尝试的一小步
                            <textarea
                              value={deliveryNextStep}
                              maxLength={600}
                              onChange={(event) => onDeliveryNextStepChange(event.target.value)}
                            />
                          </label>
                          <label>
                            后续可继续讨论
                            <textarea
                              value={deliveryOpenQuestion}
                              maxLength={400}
                              onChange={(event) => onDeliveryOpenQuestionChange(event.target.value)}
                            />
                          </label>
                        </div>
                      ) : (
                        <label className="deliveryWideField">
                          消息正文
                          <textarea
                            value={deliveryMessageBody}
                            maxLength={2000}
                            onChange={(event) => onDeliveryMessageBodyChange(event.target.value)}
                          />
                        </label>
                      )}
                      {deliveryWorkflow?.active_version ? (
                        <article className="wbSoftBand">
                          <div className="sectionTitleRow">
                            <strong>{deliveryWorkflow.preview.title}</strong>
                            <span className="wbPill wbPill--teal">第 {deliveryWorkflow.active_version.version_no} 版</span>
                          </div>
                          <p style={{ margin: 0, whiteSpace: "pre-wrap" }}>{deliveryWorkflow.preview.body}</p>
                        </article>
                      ) : null}
                      <div className="dashboardActions">
                        {!deliveryWorkflow || ["draft", "previewed"].includes(deliveryWorkflow.status) ? (
                          <button
                            type="button"
                            className="secondaryButton"
                            disabled={deliveryBusy || selectedScopeStatus === "claimable"}
                            onClick={onPreviewDelivery}
                          >
                            生成并核对预览
                          </button>
                        ) : null}
                        {deliveryWorkflow?.status === "previewed" ? (
                          <button
                            type="button"
                            className="secondaryButton"
                            disabled={deliveryBusy || selectedScopeStatus === "claimable"}
                            onClick={() => onRunDeliveryStep("confirm")}
                          >
                            确认此版本
                          </button>
                        ) : null}
                        {deliveryWorkflow?.status === "confirmed" ? (
                          <button
                            type="button"
                            className="wbTonalBtn"
                            disabled={deliveryBusy || selectedScopeStatus === "claimable"}
                            onClick={() => onRunDeliveryStep("send")}
                          >
                            发送到参与者消息
                          </button>
                        ) : null}
                        {deliveryWorkflow?.status === "sent" ? (
                          <button
                            type="button"
                            className="secondaryButton"
                            disabled={deliveryBusy || selectedScopeStatus === "claimable"}
                            onClick={() => onRunDeliveryStep("withdraw")}
                          >
                            撤回并保留历史
                          </button>
                        ) : null}
                      </div>
                      {deliveryWorkflow?.message ? (
                        <p className="deliveryReceipt wbTabular">
                          交付回执：{displayStatus(deliveryWorkflow.message.status)}，第 {deliveryWorkflow.message.delivery_version} 版（
                          {formatTime(deliveryWorkflow.sent_at)}）
                        </p>
                      ) : null}
                    </div>
                  </div>
                ) : (
                  <div className="emptyState">请从左侧选择一份亲密关系试点档案以查看画像、材料、初筛报告与交付流。</div>
                )}
              </div>
            </div>
          ) : (
            <div className="emptyState">当前筛选条件下暂无亲密关系试点报名记录。</div>
          )}
        </div>
      ) : null}

      {isAdminOwner && activeTab === "assignments" ? (
        <div className="rdSubSection" id="overview-assignments" role="tabpanel" aria-label="参与者分配管理">
          <div className="wbToolbar wbToolbar--split" aria-label="分配概览统计">
            <div className="wbPillGroup">
              <span className="wbPill wbPill--neutral">分配记录 {assignments.length} 条</span>
              <span className="wbPill wbPill--teal">生效中 {activeAssignmentsCount} 条</span>
              <span className="wbPill wbPill--teal">已明确授权参与者 {authorizedParticipants.length} 人</span>
            </div>
            <button
              type="button"
              className="secondaryButton"
              disabled={assignmentStatus === "loading"}
              onClick={onRefreshAssignments}
            >
              {assignmentStatus === "loading" ? "刷新中…" : "刷新分配列表"}
            </button>
          </div>

          {assignmentMessage ? (
            <div className={`wbToast ${assignmentStatus === "error" ? "wbToast--error" : "wbToast--success"}`}>
              <span>{assignmentMessage}</span>
            </div>
          ) : null}

          <form
            className="participantSearch"
            aria-label="新增参与者分配"
            onSubmit={(event) => {
              event.preventDefault();
              onCreateAssignment();
            }}
          >
            <label>
              <span>报名记录</span>
              {assignableEnrollments.length > 0 ? (
                <select value={assignmentEnrollmentId} onChange={(event) => onAssignmentEnrollmentChange(event.target.value)}>
                  <option value="">请选择报名记录</option>
                  {assignableEnrollments.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.label}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  value={assignmentEnrollmentId}
                  onChange={(event) => onAssignmentEnrollmentChange(event.target.value)}
                  placeholder="当前暂无有效报名"
                />
              )}
            </label>
            <label>
              <span>负责角色</span>
              <select
                value={assignmentRole}
                onChange={(event) => onAssignmentRoleChange(event.target.value as ResearchAssignmentRole)}
              >
                <option value="researcher">研究员</option>
                <option value="supervisor">督导</option>
              </select>
            </label>
            <label>
              <span>分配给成员</span>
              {matchingAssignees.length > 0 ? (
                <select value={assignmentActorId} onChange={(event) => onAssignmentActorChange(event.target.value)}>
                  <option value="">请选择成员</option>
                  {matchingAssignees.map((staff) => (
                    <option key={staff.id} value={staff.id}>
                      {staff.nickname || "未设置昵称"}（尾号 {staff.id.slice(-6)}）
                    </option>
                  ))}
                </select>
              ) : (
                <select disabled value="">
                  <option value="">暂无该角色成员，请先在「成员角色授权」授予</option>
                </select>
              )}
            </label>
            <button
              type="submit"
              className="wbTonalBtn"
              disabled={assignmentBusyId === "create" || !assignmentEnrollmentId.trim() || !assignmentActorId.trim()}
            >
              {assignmentBusyId === "create" ? "提交中…" : "确认分配"}
            </button>
          </form>

          <div className="wbDetailBlock">
            <h3 className="wbDetailBlockTitle">当前分配记录</h3>
            {assignments.length > 0 ? (
              <div className="dossierModuleList">
                {assignments.map((item) => {
                  const isActive = item.status === "active";
                  const transferCandidates = assignableStaff.filter(
                    (staff) => staff.role === item.assignment_role && staff.id !== item.actor_id,
                  );
                  return (
                    <article className="dossierRecord" key={item.id}>
                      <div className="sectionTitleRow" style={{ width: "100%", flexWrap: "wrap", gap: "8px" }}>
                        <div>
                          <strong>
                            报名尾号 <span className="wbMono">{item.enrollment_id.slice(-6)}</span> / {formatAssigneeLabel(item.actor_id)}
                          </strong>
                          <p className="muted wbTabular" style={{ margin: "2px 0 0" }}>
                            角色：{STAFF_ROLE_LABELS[item.assignment_role] || item.assignment_role}，状态：
                            {item.status === "active" ? "生效中" : "已撤销"}，第 {item.version} 版，更新于{" "}
                            {formatTime(item.updated_at)}
                          </p>
                        </div>
                        {isActive ? (
                          <div style={{ display: "flex", flexWrap: "wrap", gap: "8px", alignItems: "center" }}>
                            {transferCandidates.length > 0 ? (
                              <>
                                <select
                                  className="wbSelect"
                                  aria-label={`选择转交目标（${item.enrollment_id.slice(-6)}）`}
                                  value={transferTargets[item.id] || ""}
                                  onChange={(event) => onTransferTargetChange(item.id, event.target.value)}
                                >
                                  <option value="">选择转交成员</option>
                                  {transferCandidates.map((staff) => (
                                    <option key={staff.id} value={staff.id}>
                                      {staff.nickname || "未设置昵称"}（尾号 {staff.id.slice(-6)}）
                                    </option>
                                  ))}
                                </select>
                                <button
                                  type="button"
                                  className="secondaryButton"
                                  disabled={assignmentBusyId === item.id || !(transferTargets[item.id] || "").trim()}
                                  onClick={() => onTransferAssignment(item)}
                                >
                                  {assignmentBusyId === item.id ? "处理中…" : "转交"}
                                </button>
                              </>
                            ) : null}
                            {confirmRevokeId === item.id ? (
                              <div className="wbInlineConfirm">
                                <span>确认撤销访问范围？</span>
                                <button
                                  type="button"
                                  className="dangerButton"
                                  disabled={assignmentBusyId === item.id}
                                  onClick={() => {
                                    setConfirmRevokeId("");
                                    onRevokeAssignment(item);
                                  }}
                                >
                                  确认撤销
                                </button>
                                <button
                                  type="button"
                                  className="wbGhostBtn"
                                  onClick={() => setConfirmRevokeId("")}
                                >
                                  取消
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                className="secondaryButton"
                                disabled={assignmentBusyId === item.id}
                                onClick={() => setConfirmRevokeId(item.id)}
                              >
                                {assignmentBusyId === item.id ? "处理中…" : "撤销分配"}
                              </button>
                            )}
                          </div>
                        ) : (
                          <span className="wbPill wbPill--neutral">已撤销</span>
                        )}
                      </div>
                    </article>
                  );
                })}
              </div>
            ) : assignmentStatus === "loading" ? (
              <div className="emptyState">正在读取参与者分配记录…</div>
            ) : (
              <div className="emptyState">
                当前还没有参与者分配记录。待参与者完成项目报名后，可在此指定负责研究员或督导。
              </div>
            )}
          </div>

          <div className="wbDetailBlock">
            <h3 className="wbDetailBlockTitle">已明确授权且在范围内的参与者</h3>
            {authorizedParticipants.length > 0 ? (
              <div className="dossierModuleList">
                {authorizedParticipants.map((participant) => (
                  <article className="dossierRecord" key={participant.enrollment_id}>
                    <div className="sectionTitleRow" style={{ width: "100%", flexWrap: "wrap", gap: "8px" }}>
                      <div>
                        <strong className="wbMono">{participant.anonymous_id}</strong>
                        <p className="muted wbTabular" style={{ margin: "2px 0 0" }}>
                          报名尾号 <span className="wbMono">{participant.enrollment_id.slice(-6)}</span>，状态：
                          {displayStatus(participant.status)}，复核进度：{displayStatus(participant.review_status)}
                        </p>
                      </div>
                      <span className="muted wbTabular">加入于 {formatTime(participant.created_at)}</span>
                    </div>
                  </article>
                ))}
              </div>
            ) : assignmentStatus === "loading" ? (
              <div className="emptyState">正在读取授权参与者列表…</div>
            ) : (
              <div className="emptyState">当前没有同时具备明确研究授权与有效报名的参与者。</div>
            )}
          </div>
        </div>
      ) : null}

      {isAdminOwner && activeTab === "staff" ? (
        <div className="rdSubSection" id="overview-staff-accounts" role="tabpanel" aria-label="项目组成员角色授权管理">
          <div className="wbToolbar wbToolbar--split">
            <div className="wbSegmented" aria-label="按角色筛选账号">
              {STAFF_ROLE_FILTERS.map((filter) => (
                <button
                  key={filter.id || "all"}
                  type="button"
                  aria-pressed={staffRoleFilter === filter.id}
                  className={`wbSegmentedBtn ${staffRoleFilter === filter.id ? "isActive" : ""}`}
                  disabled={staffStatus === "loading"}
                  onClick={() => onStaffSelectRoleFilter(filter.id)}
                >
                  {filter.label}
                </button>
              ))}
            </div>
            <form
              className="wbToolbarGroup"
              onSubmit={(event) => {
                event.preventDefault();
                onStaffSearch();
              }}
            >
              <div className="wbSearchBox">
                <input
                  value={staffQuery}
                  onChange={(event) => onStaffQueryChange(event.target.value)}
                  placeholder="输入昵称或账号编号"
                  aria-label="搜索成员账号"
                />
                {staffQuery ? (
                  <button
                    type="button"
                    className="wbSearchClear"
                    aria-label="清空搜索"
                    onClick={() => onStaffQueryChange("")}
                  >
                    ×
                  </button>
                ) : null}
              </div>
              <button type="submit" className="wbTonalBtn" disabled={staffStatus === "loading"}>
                {staffStatus === "loading" ? "查询中…" : "查找账号"}
              </button>
              <span className="wbPill wbPill--neutral">共 {staffTotal} 个账号</span>
            </form>
          </div>

          {staffMessage ? (
            <div className={`wbToast ${staffStatus === "error" ? "wbToast--error" : "wbToast--success"}`}>
              <span>{staffMessage}</span>
            </div>
          ) : null}

          {staffAccounts.length > 0 ? (
            <div className="dossierModuleList">
              {staffAccounts.map((account) => {
                const actions = account.grantable ? STAFF_ROLE_ACTIONS[account.role] || [] : [];
                const lastSeen = String(account.last_login_at || account.created_at || "").slice(0, 10);
                return (
                  <article className="dossierRecord" key={account.id}>
                    <div className="sectionTitleRow" style={{ width: "100%", flexWrap: "wrap", gap: "8px" }}>
                      <div>
                        <strong>{account.nickname || "未设置昵称"}</strong>
                        <p className="muted wbTabular" style={{ margin: "2px 0 0" }}>
                          {STAFF_ROLE_LABELS[account.role] || account.role}，尾号{" "}
                          <span className="wbMono">{account.id.slice(-6)}</span>
                          {lastSeen ? `，最近活跃 ${lastSeen}` : ""}
                        </p>
                      </div>
                      <div style={{ display: "flex", flexWrap: "wrap", gap: "8px", alignItems: "center" }}>
                        {actions.length > 0 ? (
                          actions.map((action) => {
                            const key = `${account.id}:${action.role}`;
                            if (confirmRoleKey === key) {
                              return (
                                <div className="wbInlineConfirm" key={key}>
                                  <span>{action.label}（对方需重新登录）？</span>
                                  <button
                                    type="button"
                                    className="wbTonalBtn"
                                    disabled={staffBusyId === account.id}
                                    onClick={() => {
                                      setConfirmRoleKey("");
                                      onStaffChangeRole(account, action.role);
                                    }}
                                  >
                                    确认变更
                                  </button>
                                  <button
                                    type="button"
                                    className="wbGhostBtn"
                                    onClick={() => setConfirmRoleKey("")}
                                  >
                                    取消
                                  </button>
                                </div>
                              );
                            }
                            return (
                              <button
                                key={action.role}
                                type="button"
                                className="secondaryButton"
                                disabled={staffBusyId === account.id}
                                onClick={() => setConfirmRoleKey(key)}
                              >
                                {staffBusyId === account.id ? "处理中…" : action.label}
                              </button>
                            );
                          })
                        ) : (
                          <span className="wbPill wbPill--neutral">
                            {account.role === "admin" ? "管理员账号" : "不支持在此调整"}
                          </span>
                        )}
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          ) : staffStatus === "loading" ? (
            <div className="emptyState">正在读取项目组账号目录…</div>
          ) : (
            <div className="emptyState">当前筛选条件下暂无匹配账号。</div>
          )}

          {staffAccounts.length < staffTotal ? (
            <div>
              <button
                type="button"
                className="secondaryButton"
                disabled={staffStatus === "loading"}
                onClick={onStaffLoadMore}
              >
                加载更多账号（已显示 {staffAccounts.length} / {staffTotal}）
              </button>
            </div>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}

function TopicDetailRow({ label, value, tabular = false }: { label: string; value: string; tabular?: boolean }) {
  return (
    <div className="detailRow">
      <span className="detailLabel">{label}</span>
      <span className={`detailValue ${tabular ? "wbTabular" : ""}`}>{value || "暂无"}</span>
    </div>
  );
}
