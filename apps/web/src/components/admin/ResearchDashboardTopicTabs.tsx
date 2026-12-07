// Author: Antigravity | Date: 2026-12-07 | Tool created by Antigravity
import { useState } from "react";
import { ProfileRadarChart } from "../ProfileRadarChart";
import { ProfileScatterChart } from "../ProfileScatterChart";
import { RelationshipStatusBadge } from "../RelationshipStatusBadge";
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
  selectedRelationshipEnrollment: RelationshipPilotEnrollment | null;
  relationshipReport: RelationshipScreeningReport | null;
  participantLabelById: (userId: string) => string;
  onSelectRelationshipEnrollment: (enrollmentId: string) => void;
  onConfirmRelationshipReport: () => void;
  onSendRelationshipReport: () => void;
  onCreateRelationshipNote: (noteText: string) => Promise<void>;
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
    selectedRelationshipEnrollment,
    relationshipReport,
    participantLabelById,
    onSelectRelationshipEnrollment,
    onConfirmRelationshipReport,
    onSendRelationshipReport,
    onCreateRelationshipNote,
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
  const [confirmRevokeId, setConfirmRevokeId] = useState("");
  const [confirmRoleKey, setConfirmRoleKey] = useState("");

  const activeAssignmentsCount = assignments.filter((item) => item.status === "active").length;
  const staffMap = new Map(assignableStaff.map((item) => [item.id, item]));
  const matchingAssignees = assignableStaff.filter((item) => item.role === assignmentRole);
  const activeEnrollments = relationshipEnrollments.filter((item) => ["enrolled", "active"].includes(item.status));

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

  const tabs: Array<{ key: TopicTabKey; label: string; count?: number }> = [
    { key: "profile", label: "测评画像落点", count: assessmentResults.length },
    { key: "relationship", label: "亲密关系试点", count: relationshipEnrollments.length },
    ...(isAdminOwner
      ? [
          { key: "assignments" as const, label: "参与者分配", count: activeAssignmentsCount },
          { key: "staff" as const, label: "成员角色授权", count: staffTotal || undefined },
        ]
      : []),
  ];

  return (
    <section className="panel" id="overview-topic-tabs" aria-label="专题与成员管理">
      <div className="sectionHeader">
        <div>
          <h2>专题与成员管理</h2>
          <p>按标签切换查看测评画像落点、亲密关系试点交付、参与者授权分配与项目组成员角色。</p>
        </div>
      </div>

      <div className="wbToolbar" style={{ marginBottom: "16px" }}>
        <div className="wbSegmented" role="tablist" aria-label="专题与成员标签">
          {tabs.map((tab) => (
            <button
              key={tab.key}
              type="button"
              role="tab"
              aria-selected={activeTab === tab.key}
              className={`wbSegmentedBtn ${activeTab === tab.key ? "isActive" : ""}`}
              onClick={() => onSelectTab(tab.key)}
            >
              <span>{tab.label}</span>
              {typeof tab.count === "number" ? (
                <span className="wbSegmentedCount">{tab.count}</span>
              ) : null}
            </button>
          ))}
        </div>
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
          {relationshipEnrollments.length > 0 ? (
            <>
              <label className="tokenField">
                选择报名档案
                <select
                  value={selectedRelationshipEnrollment?.id || ""}
                  onChange={(event) => onSelectRelationshipEnrollment(event.target.value)}
                >
                  {relationshipEnrollments.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.nickname || participantLabelById(item.user_id)}（{displayStatus(item.review_status)}）
                    </option>
                  ))}
                </select>
              </label>
              {selectedRelationshipEnrollment ? (
                <>
                  <div className="dashboardGrid overviewGrid">
                    <section className="wbSoftBand">
                      <h3 className="wbDetailBlockTitle">
                        {selectedRelationshipEnrollment.profile.profile_name || "阶段性画像"}
                      </h3>
                      <p style={{ margin: 0 }}>{selectedRelationshipEnrollment.profile.profile_description}</p>
                      <TopicDetailRow label="线上材料" value={`${selectedRelationshipEnrollment.tasks?.length || 0} 份`} tabular />
                      <TopicDetailRow label="访谈备注" value={`${selectedRelationshipEnrollment.research_notes?.length || 0} 条`} tabular />
                      {(selectedRelationshipEnrollment.profile.suggested_assessment_questions || []).length > 0 ? (
                        <div>
                          <h4 style={{ margin: "6px 0" }}>建议评估问题</h4>
                          <ul style={{ margin: 0, paddingLeft: "18px" }}>
                            {(selectedRelationshipEnrollment.profile.suggested_assessment_questions || []).map((question) => (
                              <li key={question}>{question}</li>
                            ))}
                          </ul>
                        </div>
                      ) : null}
                      {noteComposerOpen ? (
                        <div style={{ display: "grid", gap: "8px", marginTop: "6px" }}>
                          <textarea
                            rows={3}
                            maxLength={1000}
                            value={noteDraft}
                            onChange={(event) => setNoteDraft(event.target.value)}
                            placeholder="输入研究者访谈备注..."
                          />
                          <div className="dashboardActions">
                            <button
                              type="button"
                              className="wbTonalBtn"
                              disabled={noteSaving || !noteDraft.trim()}
                              onClick={() => void handleSaveRelationshipNote()}
                            >
                              {noteSaving ? "保存中..." : "保存访谈备注"}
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
                      ) : (
                        <div>
                          <button
                            className="secondaryButton"
                            type="button"
                            onClick={() => setNoteComposerOpen(true)}
                          >
                            新增访谈备注
                          </button>
                        </div>
                      )}
                    </section>
                    <section className="wbSoftBand">
                      <h3 className="wbDetailBlockTitle">
                        {relationshipReport?.report.title || "尚未生成初筛报告"}
                      </h3>
                      {relationshipReport ? (
                        <>
                          <p style={{ margin: 0 }}>{relationshipReport.report.personalized_interpretation}</p>
                          <div className="detailRow">
                            <span className="detailLabel">报告状态</span>
                            <RelationshipStatusBadge status={relationshipReport.status} />
                          </div>
                          <TopicDetailRow label="版本" value={String(relationshipReport.version)} tabular />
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
                          <div className="dashboardActions">
                            {["confirmed", "updated"].includes(relationshipReport.status) ? (
                              <button className="wbTonalBtn" type="button" onClick={onSendRelationshipReport}>
                                发送到用户消息
                              </button>
                            ) : relationshipReport.status === "sent" ? (
                              <span className="muted">当前版本已发送，如需更新请先生成新版本。</span>
                            ) : (
                              <button className="secondaryButton" type="button" onClick={onConfirmRelationshipReport}>
                                人工确认
                              </button>
                            )}
                          </div>
                        </>
                      ) : (
                        <div className="emptyState">生成初筛报告后可在此核对并发送。</div>
                      )}
                    </section>
                  </div>

                  <div className="wbDetailBlock" aria-label="研究者反馈与消息交付">
                    <div className="sectionTitleRow">
                      <h3 className="wbDetailBlockTitle">受控交付（草稿、预览、确认、发送）</h3>
                      <span className="wbPill wbPill--neutral">保留完整历史版本</span>
                    </div>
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
                        <p style={{ margin: 0 }}>{deliveryWorkflow.preview.body}</p>
                      </article>
                    ) : null}
                    <div className="dashboardActions">
                      {!deliveryWorkflow || ["draft", "previewed"].includes(deliveryWorkflow.status) ? (
                        <button
                          type="button"
                          className="secondaryButton"
                          disabled={deliveryBusy}
                          onClick={onPreviewDelivery}
                        >
                          生成并核对预览
                        </button>
                      ) : null}
                      {deliveryWorkflow?.status === "previewed" ? (
                        <button
                          type="button"
                          className="secondaryButton"
                          disabled={deliveryBusy}
                          onClick={() => onRunDeliveryStep("confirm")}
                        >
                          确认此版本
                        </button>
                      ) : null}
                      {deliveryWorkflow?.status === "confirmed" ? (
                        <button
                          type="button"
                          className="wbTonalBtn"
                          disabled={deliveryBusy}
                          onClick={() => onRunDeliveryStep("send")}
                        >
                          发送到参与者消息
                        </button>
                      ) : null}
                      {deliveryWorkflow?.status === "sent" ? (
                        <button
                          type="button"
                          className="secondaryButton"
                          disabled={deliveryBusy}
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
                </>
              ) : null}
            </>
          ) : (
            <div className="emptyState">当前还没有第二阶段报名记录。</div>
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
              {assignmentStatus === "loading" ? "刷新中..." : "刷新分配列表"}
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
              {activeEnrollments.length > 0 ? (
                <select value={assignmentEnrollmentId} onChange={(event) => onAssignmentEnrollmentChange(event.target.value)}>
                  <option value="">请选择报名记录</option>
                  {activeEnrollments.map((item) => (
                    <option key={item.id} value={item.id}>
                      报名尾号 {item.id.slice(-6)}（{displayStatus(item.status)}）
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
              {assignmentBusyId === "create" ? "提交中..." : "确认分配"}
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
                                  {assignmentBusyId === item.id ? "处理中..." : "转交"}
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
                                {assignmentBusyId === item.id ? "处理中..." : "撤销分配"}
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
              <div className="emptyState">正在读取参与者分配记录...</div>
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
              <div className="emptyState">正在读取授权参与者列表...</div>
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
                {staffStatus === "loading" ? "查询中..." : "查找账号"}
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
                                {staffBusyId === account.id ? "处理中..." : action.label}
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
            <div className="emptyState">正在读取项目组账号目录...</div>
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
