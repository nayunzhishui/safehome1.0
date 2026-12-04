import { useEffect, useMemo, useState } from "react";

import { ProfileRadarChart } from "../components/ProfileRadarChart";
import { RelationshipStatusBadge } from "../components/RelationshipStatusBadge";
import { ProfileScatterChart } from "../components/ProfileScatterChart";
import {
  copySafeHomeErrorDiagnostic,
  formatSafeHomeError,
  SafeHomeApiError,
  SafeHomeApiClient,
  type AuthorizedResearchParticipant,
  type ResearchParticipantDossier,
  type ResearchParticipantModuleKey,
  type ResearchParticipantModulePage,
  type ResearchParticipantSummary,
} from "../services/safehomeApi";
import { getStoredAuthUser } from "../services/authState";
import {
  changeStaffAccountRole,
  formatResearchSyncError,
  getGroupInsights,
  getParticipantAssessmentDetail,
  GROUP_INSIGHTS_WINDOWS,
  listAssessmentCatalog,
  listParticipantAssessmentInvitations,
  listStaffAccounts,
  sendParticipantAssessmentInvitation,
  type AssessmentInvitationItem,
  type GrantableStaffRole,
  type GroupInsightsPayload,
  type GroupInsightsWindow,
  type ParticipantAssessmentDetail,
  type ResearchAssessmentCatalogItem,
  type StaffAccountItem,
  type StaffAccountRole,
} from "../services/domains/researchSyncApi";
import {
  displayActorRole,
  displayNotificationRetry,
  displayQualityStatus,
  displayStatus,
  displayWorkAction,
  displayWorkPriority,
  displayWorkQueue,
} from "../utils/displayLabels";
import type {
  AssessmentProfilePosition,
  AssessmentResult,
  Checkin,
  EmotionDiary,
  Goal,
  RiskReviewRecord,
  RelationshipPilotEnrollment,
  RelationshipScreeningReport,
  ResearchAssignmentRole,
  ResearchOperationsSnapshot,
  ResearchDeliveryType,
  ResearchDeliveryWorkflow,
  ResearchQueuePage,
  ResearchQueueType,
  ResearchScopeAssignment,
  ResearchWorkItemAction,
  ResearchWorkItemDetail,
  ResearchWorkItemMetrics,
  StudentProfileRecord,
  TrainingCard,
} from "../../../../shared/types/api";

type LoadStatus = "idle" | "loading" | "success" | "error";

interface OverviewState {
  status: LoadStatus;
  message: string;
  goals: Goal[];
  diaries: EmotionDiary[];
  checkins: Checkin[];
  cards: TrainingCard[];
  riskReviews: RiskReviewRecord[];
  profiles: StudentProfileRecord[];
  assessmentResults: AssessmentResult[];
  selectedAssessmentResultId: string;
  profilePosition: AssessmentProfilePosition | null;
  relationshipEnrollments: RelationshipPilotEnrollment[];
  selectedRelationshipEnrollment: RelationshipPilotEnrollment | null;
  relationshipReport: RelationshipScreeningReport | null;
  textAnalysis: Record<string, Record<string, unknown>>;
  operations: ResearchOperationsSnapshot | null;
}

interface StatusRowItem {
  title: string;
  value: string | number;
  note: string;
  href?: string;
  onAction?: () => void;
  actionLabel?: string;
}

const api = new SafeHomeApiClient();

const EXPORT_TYPE_LABELS: Record<string, string> = {
  goals: "练习目标",
  diaries: "情绪记录",
  feedback: "支持性反馈",
  checkins: "练习打卡",
  assessments: "测评摘要",
  assessment_items: "测评逐题明细",
  assessment_wide: "单量表宽表",
  assessment_person_wide: "多量表合并宽表",
  reports: "阶段周报",
  supervision: "人工支持记录",
  cards: "训练卡目录",
  profile: "测评画像",
  student_profiles: "测评画像",
  texts: "授权脱敏原文",
};

const CONTENT_FILE_LABELS: Record<string, string> = {
  "assessment_worksheets.json": "测评题库",
  "scales_catalog.json": "量表目录",
  "training_cards.json": "训练卡库",
};

function formatTime(value?: string | null) {
  if (!value) {
    return "未记录";
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return value;
  }
  return date.toLocaleString("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function toDate(value?: string | null) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function dateKey(date: Date) {
  return date.toLocaleDateString("zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
}

function isToday(value?: string | null) {
  const date = toDate(value);
  if (!date) return false;
  return dateKey(date) === dateKey(new Date());
}

function isThisWeek(value?: string | null) {
  const date = toDate(value);
  if (!date) return false;
  const today = new Date();
  const start = new Date(today);
  const day = today.getDay() === 0 ? 6 : today.getDay() - 1;
  start.setDate(today.getDate() - day);
  start.setHours(0, 0, 0, 0);
  const end = new Date(start);
  end.setDate(start.getDate() + 7);
  return date >= start && date < end;
}

function isOpenRiskReview(item: RiskReviewRecord) {
  return !["reviewed", "closed"].includes(item.review_status);
}

function isOpenProfileReview(item: StudentProfileRecord) {
  const latestStatus = item.latest_review?.review_status;
  return Boolean(item.requires_review) && !["reviewed", "closed"].includes(latestStatus || "");
}

const GROUP_WINDOW_LABELS: Record<GroupInsightsWindow, string> = {
  30: "近 30 天",
  90: "近 90 天",
  180: "近 180 天",
  365: "近一年",
};

const INVITATION_STATE_LABELS: Record<string, string> = {
  sent: "未读",
  read: "已读，尚未填写",
  completed: "已填写",
  withdrawn: "已撤回",
};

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

function sharePercent(value: number | null | undefined): string {
  return `${Math.round(Number(value || 0) * 100)}%`;
}

function barPercent(value: number | null | undefined, max: number): string {
  const ratio = Number(value || 0) / Math.max(max, 1e-9);
  return `${Math.max(6, Math.min(100, Math.round(ratio * 100)))}%`;
}

function fixedMetric(value: number | null | undefined): string {
  return value === null || value === undefined ? "—" : Number(value).toFixed(2);
}

function shortParticipantLabel(
  userId: string,
  participantMap: Map<string, ResearchParticipantSummary>,
): string {
  const match = participantMap.get(userId);
  if (match) {
    return match.nickname || match.anonymous_id || `参与者 ${userId.slice(-6)}`;
  }
  return userId.length > 10 ? `参与者 ${userId.slice(-6)}` : userId;
}

export function ResearchDashboard() {
  const [participantSearch, setParticipantSearch] = useState("");
  const [participantMatrix, setParticipantMatrix] = useState<ResearchParticipantSummary[]>([]);
  const [participantDossier, setParticipantDossier] = useState<ResearchParticipantDossier | null>(null);
  const [participantModule, setParticipantModule] = useState<ResearchParticipantModulePage | null>(null);
  const [participantModuleStatus, setParticipantModuleStatus] = useState<LoadStatus>("idle");
  const [operationsQueue, setOperationsQueue] = useState<ResearchQueuePage | null>(null);
  const [operationsQueueStatus, setOperationsQueueStatus] = useState<LoadStatus>("idle");
  const [selectedWorkItem, setSelectedWorkItem] = useState<ResearchWorkItemDetail | null>(null);
  const [workItemStatus, setWorkItemStatus] = useState<LoadStatus>("idle");
  const [workItemNote, setWorkItemNote] = useState("");
  const [participantMessageTitle, setParticipantMessageTitle] = useState("人工支持进度");
  const [participantMessageBody, setParticipantMessageBody] = useState("");
  const [deliveryType, setDeliveryType] = useState<ResearchDeliveryType>("stage_feedback");
  const [deliveryTitle, setDeliveryTitle] = useState("本阶段可以一起核对的变化");
  const [deliveryObservation, setDeliveryObservation] = useState("");
  const [deliveryEvidence, setDeliveryEvidence] = useState("");
  const [deliveryNextStep, setDeliveryNextStep] = useState("");
  const [deliveryOpenQuestion, setDeliveryOpenQuestion] = useState("");
  const [deliveryMessageBody, setDeliveryMessageBody] = useState("");
  const [deliveryWorkflow, setDeliveryWorkflow] = useState<ResearchDeliveryWorkflow | null>(null);
  const [deliveryBusy, setDeliveryBusy] = useState(false);
  const [resolutionCode, setResolutionCode] = useState("handled");
  const [transferAssigneeId, setTransferAssigneeId] = useState("");
  const [operationsMetrics, setOperationsMetrics] = useState<ResearchWorkItemMetrics | null>(null);
  const [lastError, setLastError] = useState<SafeHomeApiError | null>(null);
  const [exportHistoryOpen, setExportHistoryOpen] = useState(false);
  const [contentHealthOpen, setContentHealthOpen] = useState(false);
  const [profilePanelOpen, setProfilePanelOpen] = useState(false);
  const [relationshipPanelOpen, setRelationshipPanelOpen] = useState(false);
  const [state, setState] = useState<OverviewState>({
    status: "idle",
    message: "正在读取研究工作台数据...",
    goals: [],
    diaries: [],
    checkins: [],
    cards: [],
    riskReviews: [],
    profiles: [],
    assessmentResults: [],
    selectedAssessmentResultId: "",
    profilePosition: null,
    relationshipEnrollments: [],
    selectedRelationshipEnrollment: null,
    relationshipReport: null,
    textAnalysis: {},
    operations: null,
  });

  const currentAuthUser = getStoredAuthUser();
  const isAdminOwner = currentAuthUser?.role === "admin";
  const canInviteAssessments = Boolean(
    currentAuthUser && ["researcher", "supervisor", "admin"].includes(currentAuthUser.role),
  );
  const canManageSensitiveWorkItems = ["admin", "supervisor"].includes(currentAuthUser?.role || "");
  const currentRoleLabel = STAFF_ROLE_LABELS[currentAuthUser?.role || ""] || "研究成员";

  // 群体趋势洞察
  const [groupPanelOpen, setGroupPanelOpen] = useState(false);
  const [groupWindow, setGroupWindow] = useState<GroupInsightsWindow>(90);
  const [groupInsights, setGroupInsights] = useState<GroupInsightsPayload | null>(null);
  const [groupInsightsStatus, setGroupInsightsStatus] = useState<LoadStatus>("idle");
  const [groupInsightsMessage, setGroupInsightsMessage] = useState("");

  // 参与者测评逐题答卷检视与定向量表邀请
  const [assessmentCatalog, setAssessmentCatalog] = useState<ResearchAssessmentCatalogItem[]>([]);
  const [assessmentCatalogLoaded, setAssessmentCatalogLoaded] = useState(false);
  const [selectedAssessmentDetail, setSelectedAssessmentDetail] = useState<ParticipantAssessmentDetail | null>(null);
  const [assessmentDetailLoadingId, setAssessmentDetailLoadingId] = useState("");
  const [assessmentDetailError, setAssessmentDetailError] = useState("");
  const [invitePanelOpen, setInvitePanelOpen] = useState(false);
  const [selectedInviteWorksheetId, setSelectedInviteWorksheetId] = useState("");
  const [dossierInvitations, setDossierInvitations] = useState<AssessmentInvitationItem[]>([]);
  const [invitationStatus, setInvitationStatus] = useState<LoadStatus>("idle");
  const [invitationMessage, setInvitationMessage] = useState("");
  const [sendingInvitation, setSendingInvitation] = useState(false);

  // 项目组成员角色授权管理（仅管理员可见）
  const [staffPanelOpen, setStaffPanelOpen] = useState(false);
  const [staffQuery, setStaffQuery] = useState("");
  const [staffRoleFilter, setStaffRoleFilter] = useState<StaffAccountRole | "">("");
  const [staffAccounts, setStaffAccounts] = useState<StaffAccountItem[]>([]);
  const [staffTotal, setStaffTotal] = useState(0);
  const [staffStatus, setStaffStatus] = useState<LoadStatus>("idle");
  const [staffMessage, setStaffMessage] = useState("");
  const [staffBusyId, setStaffBusyId] = useState("");

  // 参与者分配管理（仅管理员可见）
  const [assignmentPanelOpen, setAssignmentPanelOpen] = useState(false);
  const [assignments, setAssignments] = useState<ResearchScopeAssignment[]>([]);
  const [authorizedParticipants, setAuthorizedParticipants] = useState<AuthorizedResearchParticipant[]>([]);
  const [assignableStaff, setAssignableStaff] = useState<StaffAccountItem[]>([]);
  const [assignmentStatus, setAssignmentStatus] = useState<LoadStatus>("idle");
  const [assignmentMessage, setAssignmentMessage] = useState("");
  const [assignmentBusyId, setAssignmentBusyId] = useState("");
  const [assignmentEnrollmentId, setAssignmentEnrollmentId] = useState("");
  const [assignmentRole, setAssignmentRole] = useState<ResearchAssignmentRole>("researcher");
  const [assignmentActorId, setAssignmentActorId] = useState("");
  const [transferTargets, setTransferTargets] = useState<Record<string, string>>({});

  const cardTitleMap = useMemo(() => {
    const map = new Map<string, string>();
    state.cards.forEach((card) => {
      if (card.id && card.title) {
        map.set(card.id, card.title);
      }
    });
    return map;
  }, [state.cards]);

  const participantMap = useMemo(() => {
    const map = new Map<string, ResearchParticipantSummary>();
    participantMatrix.forEach((item) => {
      map.set(item.user_id, item);
    });
    return map;
  }, [participantMatrix]);

  const latestDiary = state.diaries[0];
  const latestGoal = state.goals[0];
  const activeGoals = useMemo(() => state.goals.filter((goal) => goal.status === "active"), [state.goals]);
  const todayDiaries = useMemo(() => state.diaries.filter((diary) => isToday(diary.created_at)), [state.diaries]);
  const todayHighRiskReviews = useMemo(
    () => state.riskReviews.filter((item) => item.risk_level === "high" && isToday(item.created_at)),
    [state.riskReviews],
  );
  const todayHighRiskProfiles = useMemo(
    () => state.profiles.filter((item) => item.risk_level === "high" && isToday(item.created_at)),
    [state.profiles],
  );
  const pendingRiskReviews = useMemo(() => state.riskReviews.filter(isOpenRiskReview), [state.riskReviews]);
  const pendingProfileReviews = useMemo(() => state.profiles.filter(isOpenProfileReview), [state.profiles]);
  const weeklyCheckins = useMemo(() => state.checkins.filter((checkin) => isThisWeek(checkin.created_at)), [state.checkins]);

  const recentExports = state.operations?.recent_exports;
  const contentHealth = state.operations?.content_health;
  const contentIssueCount = contentHealth
    ? contentHealth.missing_count + contentHealth.invalid_model_count
    : 0;

  const statusRows: StatusRowItem[] = [
    {
      title: "今日新增记录",
      value: todayDiaries.length,
      note: todayDiaries.length > 0 ? "可进入情绪记录页查看今日新增内容与反馈。" : "今日暂未收到新的情绪记录。",
      href: "/diaries",
    },
    {
      title: "今日高风险提示",
      value: todayHighRiskReviews.length + todayHighRiskProfiles.length,
      note: canManageSensitiveWorkItems
        ? "包含风险复核与高关注测评画像，请及时进入复核队列处置。"
        : "当前展示高关注画像数量，风险复核队列由督导与管理员处理。",
      href: canManageSensitiveWorkItems ? "/reviews" : "/profiles",
    },
    {
      title: "待人工复核",
      value: pendingRiskReviews.length + pendingProfileReviews.length,
      note: canManageSensitiveWorkItems
        ? "合并待处置的风险复核记录与待复核画像。"
        : "当前展示待复核画像数量。",
      href: canManageSensitiveWorkItems ? "/reviews" : "/profiles",
    },
    {
      title: "本周练习尝试",
      value: weeklyCheckins.length,
      note: `累计读取 ${state.checkins.length} 条练习记录，进行中目标 ${activeGoals.length} 个。`,
      href: "/checkins",
    },
    {
      title: "最近导出记录",
      value: recentExports
        ? recentExports.total_count > 0
          ? `${recentExports.total_count} 次`
          : "0 次"
        : "—",
      note: recentExports?.items?.[0]
        ? `最近一次：${formatTime(recentExports.items[0].created_at)}，${EXPORT_TYPE_LABELS[recentExports.items[0].export_type] || recentExports.items[0].export_type}（${recentExports.items[0].row_count} 行）`
        : "尚未产生导出记录，前往数据导出页可按授权下载数据。",
      href: "/export",
      onAction: () => setExportHistoryOpen((prev) => !prev),
      actionLabel: exportHistoryOpen ? "收起记录" : "展开记录",
    },
    {
      title: "内容文件状态",
      value: contentHealth
        ? contentHealth.ok
          ? "正常"
          : `${contentIssueCount} 项异常`
        : "—",
      note: contentHealth
        ? contentHealth.ok
          ? `必选内容文件与画像模型均已通过启动校验（共 ${state.cards.length} 张训练卡）。`
          : `缺失文件 ${contentHealth.missing_count} 个，异常模型 ${contentHealth.invalid_model_count} 个。`
        : "等待总览加载完成后检查内容配置。",
      onAction: () => setContentHealthOpen((prev) => !prev),
      actionLabel: contentHealthOpen ? "收起版本" : "查看版本",
    },
  ];

  async function loadOverview() {
    setLastError(null);
    setState((current) => ({
      ...current,
      status: "loading",
      message: "正在同步最新运行数据...",
    }));

    try {
      const hasRiskReviewAccess = ["admin", "supervisor"].includes(currentAuthUser?.role || "");
      const [
        goals,
        diaries,
        checkins,
        cards,
        riskReviews,
        profiles,
        assessmentResults,
        relationshipPilot,
        textAnalysis,
        researchParticipants,
        operations,
      ] = await Promise.all([
        api.listGoals(),
        api.listDiaries({ scope: "all", limit: 50 }),
        api.listCheckins({ limit: 50 }),
        api.listCards(),
        hasRiskReviewAccess
          ? api.listRiskReviews({ limit: 50 }).catch((err) => {
              if (err instanceof SafeHomeApiError && err.status === 403) {
                return { items: [] };
              }
              throw err;
            })
          : Promise.resolve({ items: [] }),
        api.listProfileResults({ limit: 50 }),
        api.listAdminAssessmentResults({ limit: 50 }),
        api.getRelationshipResearchDashboard(),
        api.getTextAnalysisSummary().catch(() => ({ items: {}, raw_text_included: false, boundary_notice: "" })),
        api.listResearchParticipants({ limit: 100 }),
        api.getResearchOperations(),
      ]);
      const firstParticipant = researchParticipants.items[0];
      const firstAssessment = assessmentResults.items[0];
      const firstRelationship = relationshipPilot.items[0];
      const [firstDossier, profilePosition, selectedRelationshipEnrollment] = await Promise.all([
        firstParticipant ? api.getResearchParticipant(firstParticipant.user_id) : Promise.resolve(null),
        firstAssessment
          ? api.getAssessmentProfilePosition(firstAssessment.id, { user_id: firstAssessment.user_id })
          : Promise.resolve(null),
        firstRelationship ? api.getRelationshipEnrollment(firstRelationship.id) : Promise.resolve(null),
      ]);
      setParticipantMatrix(researchParticipants.items);
      setParticipantDossier(firstDossier);
      const firstRelationshipReportId = selectedRelationshipEnrollment?.reports?.[0]?.id;
      const relationshipReport = firstRelationshipReportId
        ? await api.getRelationshipReport(firstRelationshipReportId)
        : null;

      setState({
        status: "success",
        message: "已同步当前账号权限范围内的最新数据。",
        goals: goals.items,
        diaries: diaries.items,
        checkins: checkins.items,
        cards: cards.items,
        riskReviews: riskReviews.items,
        profiles: profiles.items,
        assessmentResults: assessmentResults.items,
        selectedAssessmentResultId: firstAssessment?.id || "",
        profilePosition,
        relationshipEnrollments: relationshipPilot.items,
        selectedRelationshipEnrollment,
        relationshipReport,
        textAnalysis: textAnalysis.items || {},
        operations,
      });
    } catch (error) {
      setLastError(error instanceof SafeHomeApiError ? error : null);
      setState((current) => ({
        ...current,
        status: "error",
        message: formatSafeHomeError(error, "读取失败，请确认服务已启动且账号权限有效。"),
      }));
    }
  }

  useEffect(() => {
    void loadOverview();
  }, []);

  async function loadOperationsQueue(queue: ResearchQueueType) {
    setOperationsQueueStatus("loading");
    try {
      const result = await api.getResearchQueue(queue, { page: 1, page_size: 20 });
      setOperationsQueue(result);
      setSelectedWorkItem(null);
      setOperationsMetrics(await api.getResearchWorkItemMetrics(7));
      setOperationsQueueStatus("success");
    } catch (error) {
      setLastError(error instanceof SafeHomeApiError ? error : null);
      setOperationsQueue(null);
      setOperationsQueueStatus("error");
      setState((current) => ({ ...current, message: formatSafeHomeError(error, "队列暂时无法读取。") }));
    }
  }

  async function openWorkItem(workItemId: string) {
    setWorkItemStatus("loading");
    try {
      setSelectedWorkItem(await api.getResearchWorkItem(workItemId));
      setWorkItemStatus("success");
    } catch (error) {
      setWorkItemStatus("error");
      setState((current) => ({ ...current, message: formatSafeHomeError(error, "工作项暂时无法读取。") }));
    }
  }

  async function runWorkItemAction(action: ResearchWorkItemAction, extra: Record<string, string> = {}) {
    if (!selectedWorkItem || !operationsQueue) return;
    setWorkItemStatus("loading");
    const idempotencyKey = `work-item:${selectedWorkItem.work_item.id}:${action}:${Date.now()}`;
    try {
      await api.actOnResearchWorkItem(selectedWorkItem.work_item.id, {
        action,
        expected_version: selectedWorkItem.work_item.version,
        idempotency_key: idempotencyKey,
        ...extra,
      });
      setSelectedWorkItem(await api.getResearchWorkItem(selectedWorkItem.work_item.id));
      const refreshedQueue = await api.getResearchQueue(operationsQueue.queue, {
        page: operationsQueue.page,
        page_size: operationsQueue.page_size,
      });
      setOperationsQueue(refreshedQueue);
      setOperationsMetrics(await api.getResearchWorkItemMetrics(7));
      setWorkItemNote("");
      if (action === "send_participant_message") setParticipantMessageBody("");
      setWorkItemStatus("success");
    } catch (error) {
      setWorkItemStatus("error");
      setState((current) => ({ ...current, message: formatSafeHomeError(error, "工作项更新失败，请刷新后重试。") }));
    }
  }

  async function selectAssessmentResult(resultId: string) {
    const selected = state.assessmentResults.find((item) => item.id === resultId);
    setState((current) => ({ ...current, selectedAssessmentResultId: resultId, profilePosition: null }));
    if (!selected) return;
    try {
      const profilePosition = await api.getAssessmentProfilePosition(selected.id, { user_id: selected.user_id });
      setState((current) => ({ ...current, profilePosition }));
    } catch (error) {
      setState((current) => ({
        ...current,
        status: "error",
        message: formatSafeHomeError(error, "读取画像落点失败。"),
      }));
    }
  }

  async function selectRelationshipEnrollment(enrollmentId: string) {
    try {
      setDeliveryWorkflow(null);
      const enrollment = await api.getRelationshipEnrollment(enrollmentId);
      const reportId = enrollment.reports?.[0]?.id;
      const relationshipReport = reportId ? await api.getRelationshipReport(reportId) : null;
      setState((current) => ({ ...current, selectedRelationshipEnrollment: enrollment, relationshipReport }));
    } catch (error) {
      setState((current) => ({ ...current, status: "error", message: formatSafeHomeError(error, "读取关系试点档案失败。") }));
    }
  }

  async function confirmRelationshipReport() {
    if (!state.relationshipReport) return;
    const report = await api.confirmRelationshipReport(state.relationshipReport.id);
    setState((current) => ({ ...current, relationshipReport: report }));
  }

  async function sendRelationshipReport() {
    if (!state.relationshipReport) return;
    await api.sendRelationshipReport(state.relationshipReport.id);
    setState((current) => ({ ...current, message: "关系初筛报告已发送到用户消息。" }));
  }

  async function addRelationshipNote() {
    if (!state.selectedRelationshipEnrollment) return;
    const note = window.prompt("请输入研究者访谈备注：")?.trim();
    if (!note) return;
    await api.createRelationshipResearchNote(state.selectedRelationshipEnrollment.id, note);
    await selectRelationshipEnrollment(state.selectedRelationshipEnrollment.id);
  }

  async function previewResearchDelivery() {
    const enrollment = state.selectedRelationshipEnrollment;
    if (!enrollment) return;
    setDeliveryBusy(true);
    setLastError(null);
    try {
      const content =
        deliveryType === "stage_feedback"
          ? {
              observation: deliveryObservation.trim(),
              evidence: deliveryEvidence.trim(),
              next_step: deliveryNextStep.trim(),
              open_question: deliveryOpenQuestion.trim(),
            }
          : { body: deliveryMessageBody.trim() };
      const nonce = Date.now();
      let workflow = deliveryWorkflow;
      if (!workflow || ["sent", "withdrawn"].includes(workflow.status) || workflow.delivery_type !== deliveryType) {
        workflow = await api.createResearchDelivery(
          { enrollment_id: enrollment.id, delivery_type: deliveryType, title: deliveryTitle.trim(), content },
          `web-delivery-create-${enrollment.id}-${nonce}`,
        );
      } else {
        workflow = await api.saveResearchDelivery(
          workflow.id,
          { expected_version: workflow.version, title: deliveryTitle.trim(), content },
          `web-delivery-save-${workflow.id}-${nonce}`,
        );
      }
      workflow = await api.runResearchDeliveryAction(
        workflow.id,
        "preview",
        workflow.version,
        `web-delivery-preview-${workflow.id}-${nonce}`,
      );
      setDeliveryWorkflow(workflow);
    } catch (error) {
      setLastError(error instanceof SafeHomeApiError ? error : null);
      setState((current) => ({ ...current, message: formatSafeHomeError(error, "交付预览生成失败。") }));
    } finally {
      setDeliveryBusy(false);
    }
  }

  async function runResearchDeliveryStep(action: "confirm" | "send" | "withdraw") {
    if (!deliveryWorkflow) return;
    setDeliveryBusy(true);
    try {
      const workflow = await api.runResearchDeliveryAction(
        deliveryWorkflow.id,
        action,
        deliveryWorkflow.version,
        `web-delivery-${action}-${deliveryWorkflow.id}-${Date.now()}`,
        action === "withdraw" ? { reason: "研究者需要重新核对内容" } : {},
      );
      setDeliveryWorkflow(workflow);
      setState((current) => ({
        ...current,
        message:
          action === "send"
            ? "已发送到参与者消息中心并记录版本回执。"
            : action === "confirm"
              ? "当前预览版本已确认，可以发送。"
              : "内容已撤回，历史版本继续保留。",
      }));
    } catch (error) {
      setLastError(error instanceof SafeHomeApiError ? error : null);
      setState((current) => ({ ...current, message: formatSafeHomeError(error, "交付操作失败。") }));
    } finally {
      setDeliveryBusy(false);
    }
  }

  function resetParticipantSyncState() {
    setSelectedAssessmentDetail(null);
    setAssessmentDetailLoadingId("");
    setAssessmentDetailError("");
    setInvitePanelOpen(false);
    setDossierInvitations([]);
    setInvitationStatus("idle");
    setInvitationMessage("");
  }

  async function searchParticipants() {
    try {
      const payload = await api.listResearchParticipants({ q: participantSearch.trim(), limit: 100 });
      setParticipantMatrix(payload.items);
      const selected = payload.items[0] ? await api.getResearchParticipant(payload.items[0].user_id) : null;
      setParticipantDossier(selected);
      setParticipantModule(null);
      resetParticipantSyncState();
    } catch (error) {
      setState((current) => ({
        ...current,
        status: "error",
        message: formatSafeHomeError(error, "参与者档案暂时无法读取。"),
      }));
    }
  }

  async function selectParticipant(userId: string) {
    try {
      setParticipantDossier(await api.getResearchParticipant(userId));
      setParticipantModule(null);
      resetParticipantSyncState();
    } catch (error) {
      setState((current) => ({
        ...current,
        status: "error",
        message: formatSafeHomeError(error, "参与者档案暂时无法读取。"),
      }));
    }
  }

  async function loadParticipantModule(moduleKey: ResearchParticipantModuleKey, page = 1) {
    if (!participantDossier) return;
    setParticipantModuleStatus("loading");
    setSelectedAssessmentDetail(null);
    setAssessmentDetailError("");
    try {
      const payload = await api.getResearchParticipantModule(participantDossier.participant.user_id, moduleKey, {
        page,
        page_size: 20,
      });
      setParticipantModule((current) =>
        page > 1 && current?.module === payload.module ? { ...payload, items: [...current.items, ...payload.items] } : payload,
      );
      setParticipantModuleStatus("success");
    } catch (error) {
      setParticipantModuleStatus("error");
      setState((current) => ({ ...current, status: "error", message: formatSafeHomeError(error, "该档案模块暂时无法读取。") }));
    }
  }

  async function loadGroupInsightsPanel(windowDays: GroupInsightsWindow = groupWindow) {
    setGroupWindow(windowDays);
    setGroupInsightsStatus("loading");
    setGroupInsightsMessage("");
    try {
      const payload = await getGroupInsights(windowDays);
      setGroupInsights(payload);
      setGroupInsightsStatus("success");
    } catch (error) {
      setGroupInsightsStatus("error");
      setGroupInsightsMessage(formatResearchSyncError(error, "群体趋势洞察暂时无法读取。"));
    }
  }

  function toggleGroupInsightsPanel() {
    const next = !groupPanelOpen;
    setGroupPanelOpen(next);
    if (next && !groupInsights && groupInsightsStatus !== "loading") {
      void loadGroupInsightsPanel(groupWindow);
    }
  }

  async function inspectParticipantAssessment(resultId: string) {
    if (!participantDossier || !resultId) return;
    if (selectedAssessmentDetail?.id === resultId) {
      setSelectedAssessmentDetail(null);
      setAssessmentDetailError("");
      return;
    }
    setAssessmentDetailLoadingId(resultId);
    setAssessmentDetailError("");
    try {
      const detail = await getParticipantAssessmentDetail(participantDossier.participant.user_id, resultId);
      setSelectedAssessmentDetail(detail);
    } catch (error) {
      setAssessmentDetailError(formatResearchSyncError(error, "该份量表逐题答卷暂时无法读取。"));
    } finally {
      setAssessmentDetailLoadingId("");
    }
  }

  async function loadDossierInvitations(userId: string) {
    setInvitationStatus("loading");
    setInvitationMessage("");
    try {
      const [catalogItems, invitations] = await Promise.all([
        assessmentCatalogLoaded ? Promise.resolve(assessmentCatalog) : listAssessmentCatalog(),
        listParticipantAssessmentInvitations(userId),
      ]);
      if (!assessmentCatalogLoaded) {
        setAssessmentCatalog(catalogItems);
        setAssessmentCatalogLoaded(true);
        setSelectedInviteWorksheetId((current) => current || catalogItems[0]?.id || "");
      }
      setDossierInvitations(invitations);
      setInvitationStatus("success");
    } catch (error) {
      setInvitationStatus("error");
      setInvitationMessage(formatResearchSyncError(error, "量表目录或邀请记录暂时无法读取。"));
    }
  }

  function toggleInvitePanel() {
    if (!participantDossier) return;
    const next = !invitePanelOpen;
    setInvitePanelOpen(next);
    if (next) {
      void loadDossierInvitations(participantDossier.participant.user_id);
    }
  }

  async function submitAssessmentInvitation() {
    if (!participantDossier || !selectedInviteWorksheetId || sendingInvitation) return;
    const targetScale = assessmentCatalog.find((item) => item.id === selectedInviteWorksheetId);
    const label = targetScale ? `《${targetScale.title}》` : selectedInviteWorksheetId;
    const confirmed = window.confirm(`${label}会发送到该参与者的消息中心，填写与否由对方自愿决定。确定发送吗？`);
    if (!confirmed) return;
    setSendingInvitation(true);
    setInvitationMessage("");
    try {
      await sendParticipantAssessmentInvitation(participantDossier.participant.user_id, selectedInviteWorksheetId);
      setInvitationMessage(`已向参与者发送 ${label} 测评邀请。`);
      await loadDossierInvitations(participantDossier.participant.user_id);
    } catch (error) {
      setInvitationStatus("error");
      setInvitationMessage(formatResearchSyncError(error, "定向量表邀请发送失败。"));
    } finally {
      setSendingInvitation(false);
    }
  }

  async function loadStaffAccountsPanel(
    reset: boolean,
    overrides?: { q?: string; role?: StaffAccountRole | "" },
  ) {
    if (!isAdminOwner) return;
    const nextQuery = overrides?.q !== undefined ? overrides.q : staffQuery;
    const nextRole = overrides?.role !== undefined ? overrides.role : staffRoleFilter;
    const offset = reset ? 0 : staffAccounts.length;
    setStaffStatus("loading");
    setStaffMessage("");
    try {
      const page = await listStaffAccounts({
        q: nextQuery.trim() || undefined,
        role: nextRole || undefined,
        limit: 20,
        offset,
      });
      setStaffAccounts((current) => (reset ? page.items : [...current, ...page.items]));
      setStaffTotal(page.total);
      setStaffStatus("success");
    } catch (error) {
      setStaffStatus("error");
      setStaffMessage(formatResearchSyncError(error, "项目组成员账号列表暂时无法读取。"));
    }
  }

  function toggleStaffPanel() {
    if (!isAdminOwner) return;
    const next = !staffPanelOpen;
    setStaffPanelOpen(next);
    if (next && staffStatus === "idle") {
      void loadStaffAccountsPanel(true);
    }
  }

  async function handleChangeStaffRole(account: StaffAccountItem, nextRole: GrantableStaffRole) {
    if (!isAdminOwner || staffBusyId || !account.grantable) return;
    const displayName = account.nickname || account.id;
    const currentLabel = STAFF_ROLE_LABELS[account.role] || account.role;
    const targetLabel = STAFF_ROLE_LABELS[nextRole] || nextRole;
    const actionDesc =
      nextRole === "parent"
        ? `收回「${displayName}」的${currentLabel}资格`
        : `将「${displayName}」设置为${targetLabel}`;
    if (!window.confirm(`${actionDesc}？对方会被强制退出登录，重新登录后生效。`)) {
      return;
    }
    setStaffBusyId(account.id);
    setStaffMessage("");
    try {
      const result = await changeStaffAccountRole(account.id, nextRole);
      setStaffAccounts((current) => current.map((item) => (item.id === account.id ? result.account : item)));
      setStaffMessage(
        result.changed
          ? `已更新「${displayName}」为${targetLabel}，对方重新登录后生效。`
          : `「${displayName}」当前已是${targetLabel}。`,
      );
    } catch (error) {
      setStaffStatus("error");
      setStaffMessage(formatResearchSyncError(error, "角色变更未能完成，请刷新后重试。"));
    } finally {
      setStaffBusyId("");
    }
  }

  function makeAssignmentIdempotencyKey(prefix: string) {
    if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
      return `${prefix}-${crypto.randomUUID()}`;
    }
    return `${prefix}-${Date.now()}-${Math.random().toString(16).slice(2, 10)}`;
  }

  async function loadAssignmentsPanel() {
    if (!isAdminOwner) return;
    setAssignmentStatus("loading");
    setAssignmentMessage("");
    try {
      const [assignmentRes, participantRes, staffPage] = await Promise.all([
        api.listResearchAssignments(),
        api.listAuthorizedResearchParticipants(100),
        listStaffAccounts({ limit: 50, offset: 0 }),
      ]);
      const eligible = staffPage.items.filter(
        (item) => item.role === "researcher" || item.role === "supervisor",
      );
      setAssignments(assignmentRes.items || []);
      setAuthorizedParticipants(participantRes.items || []);
      setAssignableStaff(eligible);
      setAssignmentEnrollmentId((current) => {
        if (current) return current;
        const firstActive = state.relationshipEnrollments.find((item) =>
          ["enrolled", "active"].includes(item.status),
        );
        return firstActive?.id || state.relationshipEnrollments[0]?.id || "";
      });
      setAssignmentActorId((current) => {
        if (current && eligible.some((item) => item.id === current && item.role === assignmentRole)) {
          return current;
        }
        return eligible.find((item) => item.role === assignmentRole)?.id || "";
      });
      setAssignmentStatus("success");
    } catch (error) {
      setAssignmentStatus("error");
      setAssignmentMessage(formatSafeHomeError(error, "参与者分配列表暂时无法读取。"));
    }
  }

  function toggleAssignmentPanel() {
    if (!isAdminOwner) return;
    const next = !assignmentPanelOpen;
    setAssignmentPanelOpen(next);
    if (next && assignmentStatus === "idle") {
      void loadAssignmentsPanel();
    }
  }

  function handleSelectAssignmentRole(nextRole: ResearchAssignmentRole) {
    setAssignmentRole(nextRole);
    const matching = assignableStaff.find((item) => item.role === nextRole);
    setAssignmentActorId(matching?.id || "");
  }

  async function handleCreateAssignment() {
    if (!isAdminOwner || assignmentBusyId) return;
    const enrollmentId = assignmentEnrollmentId.trim();
    const actorId = assignmentActorId.trim();
    if (!enrollmentId || !actorId) {
      setAssignmentStatus("error");
      setAssignmentMessage("请先选择或填写有效报名记录，并指定负责成员。");
      return;
    }
    setAssignmentBusyId("create");
    setAssignmentMessage("");
    try {
      await api.createResearchAssignment({
        enrollment_id: enrollmentId,
        actor_id: actorId,
        assignment_role: assignmentRole,
        idempotency_key: makeAssignmentIdempotencyKey("assign"),
      });
      await loadAssignmentsPanel();
      setAssignmentMessage("已完成参与者分配，变更已写入审计记录。");
    } catch (error) {
      setAssignmentStatus("error");
      setAssignmentMessage(formatSafeHomeError(error, "新增参与者分配未能完成，请核对报名状态与成员角色。"));
    } finally {
      setAssignmentBusyId("");
    }
  }

  async function handleRevokeAssignment(item: ResearchScopeAssignment) {
    if (!isAdminOwner || assignmentBusyId) return;
    if (!window.confirm("确定撤销该条参与者分配记录？撤销后对应成员将不再具有该参与者的访问范围。")) {
      return;
    }
    setAssignmentBusyId(item.id);
    setAssignmentMessage("");
    try {
      await api.updateResearchAssignment(item.id, {
        status: "revoked",
        expected_version: item.version,
        idempotency_key: makeAssignmentIdempotencyKey("revoke"),
      });
      await loadAssignmentsPanel();
      setAssignmentMessage("已撤销该条分配记录。");
    } catch (error) {
      setAssignmentStatus("error");
      setAssignmentMessage(formatSafeHomeError(error, "撤销分配失败，请刷新后重试。"));
    } finally {
      setAssignmentBusyId("");
    }
  }

  async function handleTransferAssignment(item: ResearchScopeAssignment) {
    if (!isAdminOwner || assignmentBusyId) return;
    const targetActorId = (transferTargets[item.id] || "").trim();
    if (!targetActorId) {
      setAssignmentStatus("error");
      setAssignmentMessage("请先选择要转交的目标成员。");
      return;
    }
    setAssignmentBusyId(item.id);
    setAssignmentMessage("");
    try {
      await api.updateResearchAssignment(item.id, {
        action: "transfer",
        target_actor_id: targetActorId,
        expected_version: item.version,
        idempotency_key: makeAssignmentIdempotencyKey("transfer"),
      });
      setTransferTargets((current) => ({ ...current, [item.id]: "" }));
      await loadAssignmentsPanel();
      setAssignmentMessage("已将该参与者分配转交给新负责成员。");
    } catch (error) {
      setAssignmentStatus("error");
      setAssignmentMessage(formatSafeHomeError(error, "转交分配失败，请刷新后重试。"));
    } finally {
      setAssignmentBusyId("");
    }
  }

  return (
    <section className="dashboardShell" aria-label="研究者工作台总览">
      <div className="dashboardHeader">
        <div>
          <span className="rdRoleTag">
            {currentRoleLabel}
            {currentAuthUser?.nickname ? ` / ${currentAuthUser.nickname}` : ""}
          </span>
          <h1>研究者工作台总览</h1>
          <p className="summary">查看运行概况、处理待办队列、检索参与者档案并发起定向量表邀请。</p>
        </div>
        <div className="dashboardActions">
          <a className="secondaryButton" href="/export">
            数据导出
          </a>
          <button className="primaryButton" type="button" onClick={loadOverview} disabled={state.status === "loading"}>
            {state.status === "loading" ? "同步中..." : "刷新总览"}
          </button>
        </div>
      </div>

      <nav className="webSectionNav" aria-label="总览页内导航">
        <a href="#overview-today">运行概况</a>
        <a href="#overview-queue">提醒与队列</a>
        <a href="#overview-participants">参与者档案</a>
        <a href="#overview-group-insights">群体趋势</a>
        <a href="#overview-tools">专题分析</a>
        {isAdminOwner ? <a href="#overview-assignments">参与者分配</a> : null}
        {isAdminOwner ? <a href="#overview-staff-accounts">成员权限</a> : null}
      </nav>

      {state.status === "error" ? <div className="status error">{state.message}</div> : null}
      {state.status === "loading" ? <div className="status loading">{state.message}</div> : null}
      {state.status === "error" && lastError ? (
        <section className="errorDiagnosticCard" aria-label="错误诊断信息">
          <div>
            <strong>请求编号：{lastError.requestId || "未返回"}</strong>
            <span>
              客户端 {lastError.clientVersion} / 服务 {lastError.serviceVersion || "未知"} / 构建 {lastError.buildId || "未知"}
            </span>
            <span>发生时间：{lastError.occurredAt}</span>
          </div>
          <div className="errorDiagnosticActions">
            <button type="button" onClick={() => void loadOverview()}>
              重新加载
            </button>
            <button type="button" onClick={() => void copySafeHomeErrorDiagnostic(lastError)}>
              复制诊断信息
            </button>
          </div>
        </section>
      ) : null}

      <div className="metricGrid" aria-label="核心运行指标">
        <MetricCard ready={state.status === "success"} label="授权范围内参与者" value={participantMatrix.length} />
        <MetricCard ready={state.status === "success"} label="近期情绪记录" value={state.diaries.length} />
        <MetricCard ready={state.status === "success"} label="已完成测评结果" value={state.assessmentResults.length} />
        <MetricCard ready={state.status === "success"} label="待人工复核" value={pendingRiskReviews.length + pendingProfileReviews.length} />
      </div>
      <p className="rdScopeFootnote">
        统计口径：基于当前账号权限范围内最近 50 条记录，完整记录请进入左侧对应专题页或数据导出。
      </p>

      <section className="guidanceBox" id="overview-today" aria-label="今日运行状态">
        <div className="sectionTitleRow">
          <h2>今日运行状态</h2>
          <span className="countBadge">
            {state.operations?.scope === "assigned_participants" ? "分配给我的参与者" : "全部授权范围"}
          </span>
        </div>
        <div className="rdStatusGrid">
          {statusRows.map((item) => (
            <div className="rdStatusCard" key={item.title}>
              <div className="rdStatusCardMain">
                {item.href ? (
                  <a className="rdStatusCardTitle" href={item.href}>
                    {item.title}
                  </a>
                ) : (
                  <span className="rdStatusCardTitle">{item.title}</span>
                )}
                <p className="rdStatusCardNote">
                  {state.status !== "success" && typeof item.value === "number" ? "等待总览数据同步完成后显示。" : item.note}
                </p>
              </div>
              <div className="rdStatusCardRight">
                <strong className="rdStatusCardValue">
                  {state.status !== "success" && typeof item.value === "number" ? "—" : item.value}
                </strong>
                {item.onAction && item.actionLabel ? (
                  <button type="button" className="rdStatusActionBtn" onClick={item.onAction}>
                    {item.actionLabel}
                  </button>
                ) : null}
              </div>
            </div>
          ))}
        </div>

        {exportHistoryOpen && recentExports ? (
          <div className="rdExportHistoryDrawer" aria-label="最近导出审计记录">
            <div className="sectionTitleRow">
              <h3>最近导出记录（共 {recentExports.total_count} 次）</h3>
              <a className="textLink" href="/export">
                前往数据导出页
              </a>
            </div>
            {recentExports.items.length > 0 ? (
              <table className="rdExportTable">
                <thead>
                  <tr>
                    <th>导出时间</th>
                    <th>数据类型</th>
                    <th>导出条数</th>
                    <th>操作人</th>
                    <th>内容范围</th>
                  </tr>
                </thead>
                <tbody>
                  {recentExports.items.map((record) => (
                    <tr key={record.id}>
                      <td>{formatTime(record.created_at)}</td>
                      <td>{EXPORT_TYPE_LABELS[record.export_type] || record.export_type}</td>
                      <td>{record.row_count} 行</td>
                      <td>{record.actor_label}</td>
                      <td>
                        {record.raw_text_included ? "脱敏原文" : "结构化数据"}
                        {record.contains_high_risk ? "（含高风险标记）" : ""}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <p className="emptyState">暂无导出审计记录。</p>
            )}
          </div>
        ) : null}

        {contentHealthOpen && contentHealth ? (
          <div className="rdExportHistoryDrawer" aria-label="内容配置版本状态">
            <div className="sectionTitleRow">
              <h3>内容文件与模型校验</h3>
              <span className="countBadge">{contentHealth.ok ? "全部通过" : "存在异常"}</span>
            </div>
            <div className="rdContentVersions">
              {Object.entries(contentHealth.content_versions).map(([filename, version]) => (
                <span key={filename}>
                  {CONTENT_FILE_LABELS[filename] || filename}：
                  {version === "unreadable" ? "读取异常" : "已加载正常"}
                </span>
              ))}
              <span>必选文件缺失：{contentHealth.missing_count} 个</span>
              <span>画像模型校验：{contentHealth.invalid_model_count === 0 ? "全部通过" : `${contentHealth.invalid_model_count} 项异常`}</span>
            </div>
            {contentHealth.missing_files.length > 0 ? (
              <p className="status compact error">缺失文件：{contentHealth.missing_files.join("，")}</p>
            ) : null}
            {contentHealth.invalid_models.length > 0 ? (
              <p className="status compact error">异常画像模型：{contentHealth.invalid_models.join("，")}</p>
            ) : null}
          </div>
        ) : null}
      </section>

      {state.operations ? (
        <section className="operationsPanel" id="overview-queue" aria-label="提醒与人工处理队列">
          <div className="operationsHeader">
            <div>
              <h2>提醒投递与待处理队列</h2>
              <p>查看提醒发送状态，并按队列展开待处理工作项进行领取、备注或回复。</p>
            </div>
            <span className="countBadge">
              {state.operations.scope === "assigned_participants" ? "我的参与者" : "全部参与者"}
            </span>
          </div>
          <div className="operationsGrid">
            <OperationsMetric label="已授权提醒" value={state.operations.notification_preferences.accepted} tone="stable" />
            <OperationsMetric
              label="发送失败"
              value={state.operations.notification_deliveries.failed}
              tone={state.operations.notification_deliveries.failed ? "attention" : "stable"}
            />
            <OperationsMetric
              label="待阶段反馈"
              value={state.operations.backlog.stage_feedback}
              tone={state.operations.backlog.stage_feedback ? "attention" : "stable"}
            />
            <OperationsMetric
              label="待人工支持"
              value={state.operations.backlog.supervision}
              tone={state.operations.backlog.supervision ? "attention" : "stable"}
            />
            {state.operations.privacy_management_available ? (
              <OperationsMetric
                label="待隐私处理"
                value={state.operations.backlog.privacy_requests}
                tone={state.operations.backlog.privacy_requests ? "attention" : "stable"}
              />
            ) : null}
          </div>
          <div className="operationsDetails">
            <span>已发送 {state.operations.notification_deliveries.sent}</span>
            <span>
              待发送 {state.operations.notification_deliveries.pending + state.operations.notification_deliveries.sending}
            </span>
            <span>可重试 {state.operations.notification_deliveries.retry_queue}</span>
            <span>重试已用尽 {state.operations.notification_deliveries.exhausted}</span>
            <span>已过期未发 {state.operations.notification_deliveries.overdue}</span>
            <span>待风险复核 {state.operations.backlog.risk_review}</span>
            {state.operations.privacy_management_available ? (
              <a href="/privacy-requests">处理隐私申请 {state.operations.backlog.privacy_requests}</a>
            ) : null}
          </div>
          <div className="operationsDetails" aria-label="队列切换">
            <button className="pill muted" type="button" onClick={() => void loadOperationsQueue("notification_failed")}>
              查看发送失败
            </button>
            <button className="pill muted" type="button" onClick={() => void loadOperationsQueue("stage_feedback")}>
              查看阶段反馈
            </button>
            <button className="pill muted" type="button" onClick={() => void loadOperationsQueue("supervision")}>
              查看人工支持
            </button>
            <button className="pill muted" type="button" onClick={() => void loadOperationsQueue("risk_review")}>
              查看风险复核
            </button>
            <button className="pill muted" type="button" onClick={() => void loadOperationsQueue("feedback_review")}>
              查看不适反馈
            </button>
            {state.operations.privacy_management_available ? (
              <button className="pill muted" type="button" onClick={() => void loadOperationsQueue("privacy_request")}>
                查看隐私申请
              </button>
            ) : null}
          </div>
          {operationsQueueStatus === "loading" ? <div className="status compact loading">正在读取队列...</div> : null}
          {operationsQueue ? (
            <div className="operationsWorkbench" aria-label="运营队列记录">
              <div className="operationsQueueColumn">
                <div className="operationsQueueTitle">
                  <strong>
                    {displayWorkQueue(operationsQueue.queue)}（{operationsQueue.total ?? operationsQueue.items.length} 条）
                  </strong>
                  <span>按优先级与等待时长排序</span>
                </div>
                {operationsQueue.items.length ? (
                  operationsQueue.items.map((item) => (
                    <button
                      className={`workItemRow workItemRow--${item.priority}`}
                      key={item.work_item_id}
                      type="button"
                      aria-pressed={selectedWorkItem?.work_item.id === item.work_item_id}
                      onClick={() => void openWorkItem(item.work_item_id)}
                    >
                      <span className="workItemRowMain">
                        <strong>{item.title}</strong>
                        <small>
                          {shortParticipantLabel(item.user_id, participantMap)}，已等待 {item.wait_minutes} 分钟
                        </small>
                        {item.retry_category ? (
                          <small>
                            {displayNotificationRetry(item.retry_category)}
                            {item.next_attempt_at ? `，下次重试 ${formatTime(item.next_attempt_at)}` : ""}
                          </small>
                        ) : null}
                      </span>
                      <span className="workItemRowState">{displayStatus(item.status)}</span>
                    </button>
                  ))
                ) : (
                  <div className="operationsEmpty">当前队列没有待处理事项。</div>
                )}
              </div>

              <div className="workItemDetail" aria-live="polite">
                {workItemStatus === "loading" ? <div className="status compact loading">正在同步工作项...</div> : null}
                {workItemStatus === "error" ? (
                  <div className="status compact error">
                    工作项更新失败。
                    {selectedWorkItem ? (
                      <button type="button" onClick={() => void openWorkItem(selectedWorkItem.work_item.id)}>
                        重新读取
                      </button>
                    ) : null}
                  </div>
                ) : null}
                {selectedWorkItem ? (
                  <>
                    <div className="workItemDetailHeader">
                      <div>
                        <h3>{displayWorkQueue(selectedWorkItem.work_item.queue_type)}</h3>
                      </div>
                      <span className="countBadge">{displayStatus(selectedWorkItem.work_item.status)}</span>
                    </div>
                    <dl className="workItemFacts">
                      <div>
                        <dt>参与者</dt>
                        <dd>{shortParticipantLabel(selectedWorkItem.work_item.user_id, participantMap)}</dd>
                      </div>
                      <div>
                        <dt>负责人</dt>
                        <dd>{selectedWorkItem.work_item.assignee_id || "尚未领取"}</dd>
                      </div>
                      <div>
                        <dt>优先级</dt>
                        <dd>{displayWorkPriority(selectedWorkItem.work_item.priority)}</dd>
                      </div>
                      <div>
                        <dt>版本</dt>
                        <dd>第 {selectedWorkItem.work_item.version} 版</dd>
                      </div>
                    </dl>
                    <div className="workItemActions" aria-label="工作项状态操作">
                      {selectedWorkItem.work_item.status === "open" ? (
                        <button type="button" onClick={() => void runWorkItemAction("claim")}>
                          领取
                        </button>
                      ) : null}
                      {["claimed", "processing", "waiting"].includes(selectedWorkItem.work_item.status) ? (
                        <>
                          <button type="button" onClick={() => void runWorkItemAction("renew")}>
                            续租
                          </button>
                          <button type="button" onClick={() => void runWorkItemAction("start_processing")}>
                            标记处理中
                          </button>
                          <button type="button" onClick={() => void runWorkItemAction("wait")}>
                            等待补充
                          </button>
                          <button type="button" onClick={() => void runWorkItemAction("return")}>
                            退回队列
                          </button>
                        </>
                      ) : null}
                      {canManageSensitiveWorkItems && selectedWorkItem.work_item.status === "completed" ? (
                        <button
                          type="button"
                          onClick={() => void runWorkItemAction("close", { resolution_code: resolutionCode, note: workItemNote })}
                        >
                          关闭
                        </button>
                      ) : null}
                      {canManageSensitiveWorkItems && ["completed", "closed"].includes(selectedWorkItem.work_item.status) ? (
                        <button
                          type="button"
                          onClick={() =>
                            void runWorkItemAction("reopen", { note: workItemNote || "收到新情况，重新进入处理队列。" })
                          }
                        >
                          重新打开
                        </button>
                      ) : null}
                      {selectedWorkItem.work_item.queue_type === "notification_failed" ? (
                        <>
                          <button type="button" onClick={() => void runWorkItemAction("retry_notification")}>
                            安排重试
                          </button>
                          {canManageSensitiveWorkItems && selectedWorkItem.work_item.status === "dead_letter" ? (
                            <button
                              type="button"
                              onClick={() =>
                                void runWorkItemAction("recover_notification", { note: workItemNote || "人工核对后恢复投递。" })
                              }
                            >
                              恢复投递
                            </button>
                          ) : null}
                        </>
                      ) : null}
                    </div>
                    <label className="workItemField">
                      <span>内部处理说明</span>
                      <textarea
                        value={workItemNote}
                        maxLength={2000}
                        onChange={(event) => setWorkItemNote(event.target.value)}
                        placeholder="记录本次处理结论或跟进要点。"
                      />
                    </label>
                    {canManageSensitiveWorkItems ? (
                      <div className="workItemTransfer">
                        <label className="workItemField">
                          <span>转交给</span>
                          <input
                            value={transferAssigneeId}
                            onChange={(event) => setTransferAssigneeId(event.target.value)}
                            placeholder="输入已授权的研究员或督导账号编号"
                          />
                        </label>
                        <button
                          type="button"
                          disabled={!transferAssigneeId.trim()}
                          onClick={() => void runWorkItemAction("transfer", { assignee_id: transferAssigneeId.trim() })}
                        >
                          确认转交
                        </button>
                      </div>
                    ) : null}
                    <label className="workItemField">
                      <span>处理结果</span>
                      <select value={resolutionCode} onChange={(event) => setResolutionCode(event.target.value)}>
                        <option value="handled">已完成当前处理</option>
                        <option value="participant_updated">已向参与者反馈进度</option>
                        <option value="transferred">已转交其他成员</option>
                        <option value="no_response">等待期内未收到补充</option>
                        <option value="duplicate">重复工作项已合并</option>
                      </select>
                    </label>
                    <div className="workItemFormActions">
                      <button
                        type="button"
                        disabled={!workItemNote.trim()}
                        onClick={() => void runWorkItemAction("add_note", { note: workItemNote })}
                      >
                        保存说明
                      </button>
                      {["claimed", "processing", "waiting"].includes(selectedWorkItem.work_item.status) ? (
                        <button
                          type="button"
                          disabled={!resolutionCode.trim()}
                          onClick={() => void runWorkItemAction("complete", { resolution_code: resolutionCode, note: workItemNote })}
                        >
                          标记完成
                        </button>
                      ) : null}
                    </div>
                    {["stage_feedback", "supervision", "feedback_review"].includes(selectedWorkItem.work_item.queue_type) ? (
                      <fieldset className="participantMessageBox">
                        <legend>发送参与者可见消息</legend>
                        <label>
                          <span>标题</span>
                          <input
                            value={participantMessageTitle}
                            maxLength={60}
                            onChange={(event) => setParticipantMessageTitle(event.target.value)}
                          />
                        </label>
                        <label>
                          <span>正文</span>
                          <textarea
                            value={participantMessageBody}
                            maxLength={2000}
                            onChange={(event) => setParticipantMessageBody(event.target.value)}
                          />
                        </label>
                        <button
                          type="button"
                          disabled={!participantMessageTitle.trim() || !participantMessageBody.trim()}
                          onClick={() =>
                            void runWorkItemAction("send_participant_message", {
                              title: participantMessageTitle,
                              body: participantMessageBody,
                            })
                          }
                        >
                          发送到消息中心
                        </button>
                      </fieldset>
                    ) : null}
                    <div className="workItemLedger">
                      <h4>处理轨迹</h4>
                      {selectedWorkItem.actions.length ? (
                        selectedWorkItem.actions.map((action) => (
                          <span key={action.id}>
                            {formatTime(action.created_at)} / {displayActorRole(action.actor_role)} / {displayWorkAction(action.action)} /{" "}
                            {displayStatus(action.to_status)}
                          </span>
                        ))
                      ) : (
                        <span>尚无处理记录</span>
                      )}
                      {selectedWorkItem.notes.map((note) => (
                        <span key={note.id}>
                          {formatTime(note.created_at)} / {note.note_type === "internal" ? "内部说明" : "处理说明"}：{note.content}
                        </span>
                      ))}
                    </div>
                  </>
                ) : (
                  <div className="operationsEmpty">从左侧选择一条工作项查看详情并处理。</div>
                )}
              </div>
            </div>
          ) : null}
          {operationsMetrics ? (
            <div className="operationsMetrics" aria-label="近七天处理概览">
              <span>待处理 {operationsMetrics.totals.open}</span>
              <span>
                处理中 {operationsMetrics.totals.claimed + operationsMetrics.totals.processing + operationsMetrics.totals.waiting}
              </span>
              <span>已超时 {operationsMetrics.sla.overdue}</span>
              <span>租约过期 {operationsMetrics.sla.expired_leases}</span>
              <span>近 7 天新增 {operationsMetrics.trend.reduce((sum, item) => sum + item.opened, 0)}</span>
              <span>近 7 天关闭 {operationsMetrics.trend.reduce((sum, item) => sum + item.closed, 0)}</span>
            </div>
          ) : null}
          {state.operations.failure_reasons.length ? (
            <div className="operationsFailures" aria-label="发送失败原因">
              <strong>主要失败原因</strong>
              {state.operations.failure_reasons.map((item) => (
                <span key={item.error_code}>
                  {item.error_code}（{item.count} 次）
                </span>
              ))}
            </div>
          ) : null}
        </section>
      ) : null}

      <section className="participantWorkspace" id="overview-participants" aria-label="参与者档案与量表邀请">
        <div className="participantWorkspaceHeader">
          <div>
            <h2>参与者档案与按需查阅</h2>
            <p>按昵称或匿名编号检索参与者，按需查阅测评逐题答卷、练习记录并定向发送量表邀请。</p>
          </div>
          <form
            className="participantSearch"
            onSubmit={(event) => {
              event.preventDefault();
              void searchParticipants();
            }}
          >
            <label>
              <span>昵称或编号</span>
              <input
                value={participantSearch}
                onChange={(event) => setParticipantSearch(event.target.value)}
                placeholder="输入昵称或编号"
              />
            </label>
            <button className="primaryButton" type="submit">
              查找
            </button>
          </form>
        </div>
        <div className="participantWorkspaceGrid">
          <div className="participantMatrixList">
            {participantMatrix.map((item) => (
              <button
                type="button"
                key={item.user_id}
                className={`participantMatrixRow ${participantDossier?.participant.user_id === item.user_id ? "active" : ""}`}
                onClick={() => void selectParticipant(item.user_id)}
              >
                <span className="participantIdentity">
                  <strong>{item.nickname || "未设置昵称"}</strong>
                  <small>{item.anonymous_id || `编号 ${item.user_id.slice(-6)}`}</small>
                </span>
                <span className="participantCounts">
                  测评 {item.assessment_count} / 日记 {item.diary_count} / 练习 {item.checkin_count} / 项目 {item.program_count}
                </span>
                <span className="participantAttention">
                  {item.supervision_count ? `人工支持 ${item.supervision_count}` : "暂无人工支持"}
                </span>
              </button>
            ))}
            {!participantMatrix.length ? <div className="emptyState">当前授权范围内没有匹配的参与者。</div> : null}
          </div>
          <div className="participantDossier">
            {participantDossier ? (
              <>
                <div className="participantDossierHead">
                  <div>
                    <h3>{participantDossier.participant.nickname || "参与者档案"}</h3>
                    <p>{participantDossier.participant.anonymous_id}</p>
                  </div>
                  <span className="countBadge">审计事件 {participantDossier.audit_summary.related_event_count}</span>
                </div>
                <div className="dossierMetricGrid">
                  {participantDossier.modules.map((item) => (
                    <DossierMetric key={item.key} label={item.label} value={item.count} />
                  ))}
                </div>
                <div className="dossierModuleTabs" aria-label="参与者档案模块">
                  {participantDossier.modules.map((item) => (
                    <button
                      key={item.key}
                      type="button"
                      className={participantModule?.module === item.key ? "active" : ""}
                      onClick={() => void loadParticipantModule(item.key)}
                    >
                      {item.label} {item.count}
                    </button>
                  ))}
                </div>
                {participantModuleStatus === "loading" ? <div className="emptyState">正在读取当前模块...</div> : null}
                {participantModule ? (
                  <>
                    <DossierModuleSection
                      title={participantModule.module_label}
                      items={participantModule.items}
                      primaryKeys={["title", "worksheet_title", "total_score", "scene", "card_id", "status", "created_at"]}
                      cardTitleMap={cardTitleMap}
                      isAssessmentModule={participantModule.module === "assessments"}
                      selectedAssessmentDetail={selectedAssessmentDetail}
                      loadingAssessmentId={assessmentDetailLoadingId}
                      assessmentDetailError={assessmentDetailError}
                      onInspectAssessment={(resultId) => void inspectParticipantAssessment(resultId)}
                    />
                    {participantModule.has_more ? (
                      <button
                        type="button"
                        className="secondaryButton"
                        onClick={() => void loadParticipantModule(participantModule.module, participantModule.page + 1)}
                      >
                        加载下一页
                      </button>
                    ) : null}
                  </>
                ) : (
                  <div className="emptyState">点击上方模块标签即可按需展开对应记录。</div>
                )}

                <section className="guidanceBox" aria-label="定向量表邀请与发送记录" style={{ marginTop: "12px" }}>
                  <div className="sectionTitleRow">
                    <h4>定向量表邀请</h4>
                    <button type="button" className="secondaryButton" onClick={toggleInvitePanel}>
                      {invitePanelOpen ? "收起邀请面板" : "发送量表邀请"}
                    </button>
                  </div>
                  {invitePanelOpen ? (
                    <div className="rdSubSection">
                      {invitationMessage ? (
                        <div className={`status compact ${invitationStatus === "error" ? "error" : "success"}`}>
                          {invitationMessage}
                        </div>
                      ) : null}
                      {canInviteAssessments ? (
                        <div style={{ display: "flex", flexWrap: "wrap", gap: "8px", alignItems: "flex-end" }}>
                          <label className="tokenField" style={{ flex: "1 1 220px", margin: 0 }}>
                            选择开放量表
                            <select
                              value={selectedInviteWorksheetId}
                              onChange={(event) => setSelectedInviteWorksheetId(event.target.value)}
                              disabled={invitationStatus === "loading" || assessmentCatalog.length === 0}
                            >
                              {assessmentCatalog.length === 0 ? <option value="">暂无可发放量表</option> : null}
                              {assessmentCatalog.map((item) => (
                                <option key={item.id} value={item.id}>
                                  {item.title}（{item.question_count} 题）
                                </option>
                              ))}
                            </select>
                          </label>
                          <button
                            type="button"
                            className="primaryButton"
                            disabled={!selectedInviteWorksheetId || sendingInvitation}
                            onClick={() => void submitAssessmentInvitation()}
                          >
                            {sendingInvitation ? "发送中..." : "发送邀请"}
                          </button>
                        </div>
                      ) : (
                        <p className="muted">发送量表邀请需要正式研究成员账号，当前仅可查看历史发送记录。</p>
                      )}
                      <div>
                        <div className="sectionTitleRow">
                          <strong>历史邀请记录</strong>
                          <span className="countBadge">{dossierInvitations.length} 条</span>
                        </div>
                        {invitationStatus === "loading" ? (
                          <div className="emptyState">正在读取邀请记录...</div>
                        ) : dossierInvitations.length > 0 ? (
                          <div className="dossierModuleList">
                            {dossierInvitations.map((inv) => (
                              <article className="dossierRecord" key={inv.id}>
                                <div className="dossierField">
                                  <span>量表</span>
                                  <p>{inv.worksheet_title || inv.title}</p>
                                </div>
                                <div className="dossierField">
                                  <span>状态</span>
                                  <p>{INVITATION_STATE_LABELS[inv.state] || inv.state}</p>
                                </div>
                                <div className="dossierField">
                                  <span>时间</span>
                                  <p>{formatTime(inv.state === "completed" ? inv.completed_at : inv.created_at)}</p>
                                </div>
                              </article>
                            ))}
                          </div>
                        ) : (
                          <p className="emptyState">暂未向该参与者发送过量表邀请。</p>
                        )}
                      </div>
                    </div>
                  ) : (
                    <p className="muted">从开放量表目录向该参与者推送测评邀请，并追踪未读、已读与填写状态。</p>
                  )}
                </section>
              </>
            ) : (
              <div className="emptyState">从左侧选择一位参与者查看档案。</div>
            )}
          </div>
        </div>
      </section>

      <GroupInsightsSection
        open={groupPanelOpen}
        windowDays={groupWindow}
        status={groupInsightsStatus}
        message={groupInsightsMessage}
        payload={groupInsights}
        onToggle={toggleGroupInsightsPanel}
        onSelectWindow={(days) => void loadGroupInsightsPanel(days)}
        onRefresh={() => void loadGroupInsightsPanel(groupWindow)}
      />

      <section className="researchAnalysisDeck" id="overview-tools" aria-label="群体聚合线索">
        <div className="analysisDeckHeader">
          <div>
            <h2>离线聚合线索概览</h2>
            <p className="rdScopeFootnote">汇总情绪特征、语义共现与家庭关系结构三项离线聚合产物的当前状态，可直达对应分析与导出入口。</p>
          </div>
          <div className="dashboardActions">
            <a className="primaryButton" href="/research/analysis">
              进入在线分析
            </a>
            <a className="secondaryButton" href="/research/benchmarks">
              离线算法与群体网络
            </a>
            <a className="secondaryButton" href="/export">
              导出聚合摘要
            </a>
          </div>
        </div>
        <div className="analysisTrack">
          <AnalysisCard
            title="情感特征线索"
            tag="情绪分析"
            artifact={state.textAnalysis.features || state.textAnalysis.summary}
            description="统计群体记录中的情绪类别、效价、唤醒与强度分布。"
          />
          <AnalysisCard
            title="语义共现网络"
            tag="语义网络"
            artifact={state.textAnalysis.semantic_network}
            description="观察人物、场景、情绪与行为概念在记录中的共现结构。"
          />
          <AnalysisCard
            title="家庭关系结构"
            tag="关系拓扑"
            artifact={state.textAnalysis.family_topology}
            description="基于经授权确认的家庭绑定关系进行结构化统计。"
          />
        </div>
      </section>

      <div className="dashboardGrid overviewGrid">
        <section className="listPanel" aria-label="最近情绪记录">
          <div className="sectionTitleRow">
            <h2>最近情绪记录</h2>
            <a className="textLink" href="/diaries">
              查看全部
            </a>
          </div>
          {latestDiary ? (
            <div className="overviewBlock">
              <span className="recordMeta">{formatTime(latestDiary.created_at)}</span>
              <h3>{latestDiary.scene}</h3>
              <p>{latestDiary.event_description}</p>
              <p className="muted">
                家长情绪：{latestDiary.parent_emotion}，强度 {latestDiary.parent_emotion_intensity}
              </p>
            </div>
          ) : (
            <div className="emptyState">当前还没有情绪记录。</div>
          )}
        </section>

        <section className="detailPanel" aria-label="最近练习目标">
          <div className="sectionTitleRow">
            <h2>最近练习目标</h2>
            <a className="textLink" href="/goals">
              查看全部
            </a>
          </div>
          {latestGoal ? (
            <div className="overviewBlock">
              <span className="recordMeta">
                {formatTime(latestGoal.created_at)} / {displayStatus(latestGoal.status)}
              </span>
              <h3>{latestGoal.scene}</h3>
              <p>{latestGoal.smart_goal}</p>
              <p className="muted">{latestGoal.motivation || "未填写练习动机"}</p>
            </div>
          ) : (
            <div className="emptyState">当前还没有练习目标。</div>
          )}
        </section>
      </div>

      <section className="guidanceBox" id="overview-profile" aria-label="测评画像落点">
        <div className="rdModuleToggleHeader">
          <div>
            <h2>测评画像落点</h2>
            <p className="rdScopeFootnote">对比单份测评在既往样本中的群体位置与各维度轮廓（共 {state.assessmentResults.length} 份测评）。</p>
          </div>
          <button
            type="button"
            className="secondaryButton"
            onClick={() => setProfilePanelOpen((prev) => !prev)}
          >
            {profilePanelOpen ? "收起画像视图" : "展开画像落点"}
          </button>
        </div>
        {profilePanelOpen ? (
          <div className="rdSubSection">
            {state.assessmentResults.length > 0 ? (
              <>
                <label className="tokenField">
                  选择测评结果
                  <select
                    value={state.selectedAssessmentResultId}
                    onChange={(event) => void selectAssessmentResult(event.target.value)}
                  >
                    {state.assessmentResults.map((result) => (
                      <option key={result.id} value={result.id}>
                        {result.worksheet_title}（{formatTime(result.created_at)}）
                      </option>
                    ))}
                  </select>
                </label>
                <div className="dashboardGrid overviewGrid">
                  <section className="listPanel" aria-label="画像散点图">
                    <div className="sectionTitleRow">
                      <h3>群体位置</h3>
                      <span className="recordMeta">{state.profilePosition?.position?.profile_name || "暂无位置"}</span>
                    </div>
                    <ProfileScatterChart profile={state.profilePosition} />
                  </section>
                  <section className="detailPanel" aria-label="画像雷达图">
                    <div className="sectionTitleRow">
                      <h3>维度轮廓</h3>
                      <span className="recordMeta">{state.profilePosition?.feature_summary?.data_quality || "暂无数据"}</span>
                    </div>
                    <ProfileRadarChart profile={state.profilePosition} />
                  </section>
                </div>
                {state.profilePosition ? (
                  <section className="guidanceBox" aria-label="画像解读要点">
                    <h3>{state.profilePosition.position?.display_name || state.profilePosition.position?.profile_name || "阶段性画像"}</h3>
                    <p>{state.profilePosition.explanation || state.profilePosition.interpretation?.message || "暂无可展示解读。"}</p>
                    <DetailRow label="优势线索" value={state.profilePosition.strength_note || "暂无"} />
                    <DetailRow label="建议下一步" value={state.profilePosition.small_step || "暂无"} />
                    <DetailRow label="模型置信度" value={String(state.profilePosition.position?.confidence ?? "暂无")} />
                    {state.profilePosition.suggested_assessment_questions?.length ? (
                      <div className="overviewBlock">
                        <h4>建议访谈问题</h4>
                        <ul>
                          {state.profilePosition.suggested_assessment_questions.map((question) => (
                            <li key={question}>{question}</li>
                          ))}
                        </ul>
                      </div>
                    ) : null}
                    {state.profilePosition.recommended_project_tasks?.length ? (
                      <DetailRow label="项目任务线索" value={state.profilePosition.recommended_project_tasks.join("；")} />
                    ) : null}
                    <a className="textLink" href="/content/worksheets">
                      进入测评题库管理
                    </a>
                  </section>
                ) : null}
              </>
            ) : (
              <div className="emptyState">当前授权范围内尚未读取到测评结果。</div>
            )}
          </div>
        ) : null}
      </section>

      <section className="guidanceBox" id="overview-relationship" aria-label="亲密关系项目试点档案">
        <div className="rdModuleToggleHeader">
          <div>
            <h2>亲密关系项目试点与受控交付</h2>
            <p className="rdScopeFootnote">管理第二阶段报名档案、复核初筛报告并按草稿到发送的流程交付阶段反馈（{state.relationshipEnrollments.length} 份报名）。</p>
          </div>
          <button
            type="button"
            className="secondaryButton"
            onClick={() => setRelationshipPanelOpen((prev) => !prev)}
          >
            {relationshipPanelOpen ? "收起试点工作区" : "展开试点工作区"}
          </button>
        </div>
        {relationshipPanelOpen ? (
          <div className="rdSubSection">
            {state.relationshipEnrollments.length ? (
              <>
                <label className="tokenField">
                  选择报名档案
                  <select
                    value={state.selectedRelationshipEnrollment?.id || ""}
                    onChange={(event) => void selectRelationshipEnrollment(event.target.value)}
                  >
                    {state.relationshipEnrollments.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.nickname || shortParticipantLabel(item.user_id, participantMap)}（{displayStatus(item.review_status)}）
                      </option>
                    ))}
                  </select>
                </label>
                {state.selectedRelationshipEnrollment ? (
                  <>
                    <div className="dashboardGrid overviewGrid">
                      <section className="listPanel">
                        <h3>{state.selectedRelationshipEnrollment.profile.profile_name || "阶段性画像"}</h3>
                        <p>{state.selectedRelationshipEnrollment.profile.profile_description}</p>
                        <DetailRow label="线上材料" value={`${state.selectedRelationshipEnrollment.tasks?.length || 0} 份`} />
                        <DetailRow label="访谈备注" value={`${state.selectedRelationshipEnrollment.research_notes?.length || 0} 条`} />
                        <h4>建议评估问题</h4>
                        <ul>
                          {(state.selectedRelationshipEnrollment.profile.suggested_assessment_questions || []).map((question) => (
                            <li key={question}>{question}</li>
                          ))}
                        </ul>
                        <button className="secondaryButton" type="button" onClick={() => void addRelationshipNote()}>
                          新增访谈备注
                        </button>
                      </section>
                      <section className="detailPanel">
                        <h3>{state.relationshipReport?.report.title || "尚未生成初筛报告"}</h3>
                        {state.relationshipReport ? (
                          <>
                            <p>{state.relationshipReport.report.personalized_interpretation}</p>
                            <div className="detailRow">
                              <span>报告状态</span>
                              <RelationshipStatusBadge status={state.relationshipReport.status} />
                            </div>
                            <DetailRow label="版本" value={state.relationshipReport.version} />
                            <DetailRow
                              label="基础画像"
                              value={state.relationshipReport.report.four_layer_profile?.basic.stage_name || "暂无"}
                            />
                            <DetailRow
                              label="张力线索"
                              value={state.relationshipReport.report.four_layer_profile?.tension.clues.join("；") || "暂无"}
                            />
                            <DetailRow
                              label="机制假设"
                              value={state.relationshipReport.report.four_layer_profile?.mechanism.hypotheses.join("；") || "暂无"}
                            />
                            <div className="dashboardActions">
                              {["confirmed", "updated"].includes(state.relationshipReport.status) ? (
                                <button className="primaryButton" type="button" onClick={() => void sendRelationshipReport()}>
                                  发送到用户消息
                                </button>
                              ) : state.relationshipReport.status === "sent" ? (
                                <span className="muted">当前版本已发送，如需更新请先生成新版本。</span>
                              ) : (
                                <button className="secondaryButton" type="button" onClick={() => void confirmRelationshipReport()}>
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
                    <section className="deliveryComposer" aria-label="研究者反馈与消息交付">
                      <div className="sectionTitleRow">
                        <h3>受控交付（草稿、预览、确认、发送）</h3>
                        <span className="countBadge">保留完整历史版本</span>
                      </div>
                      <div className="deliveryRail" aria-label="交付进度">
                        {[
                          ["draft", "草稿"],
                          ["previewed", "预览"],
                          ["confirmed", "确认"],
                          ["sent", "发送"],
                        ].map(([status, label], index) => {
                          const order = ["draft", "previewed", "confirmed", "sent"];
                          const activeIndex = deliveryWorkflow ? order.indexOf(deliveryWorkflow.status) : 0;
                          return (
                            <span className={index <= activeIndex ? "active" : ""} key={status}>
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
                            onChange={(event) => {
                              setDeliveryType(event.target.value as ResearchDeliveryType);
                              setDeliveryWorkflow(null);
                            }}
                          >
                            <option value="stage_feedback">阶段性反馈</option>
                            <option value="participant_message">参与者消息</option>
                          </select>
                        </label>
                        <label>
                          标题
                          <input value={deliveryTitle} maxLength={60} onChange={(event) => setDeliveryTitle(event.target.value)} />
                        </label>
                      </div>
                      {deliveryType === "stage_feedback" ? (
                        <div className="deliveryFormGrid">
                          <label>
                            近期可观察到的变化
                            <textarea
                              value={deliveryObservation}
                              maxLength={600}
                              onChange={(event) => setDeliveryObservation(event.target.value)}
                            />
                          </label>
                          <label>
                            可供共同核对的依据
                            <textarea value={deliveryEvidence} maxLength={600} onChange={(event) => setDeliveryEvidence(event.target.value)} />
                          </label>
                          <label>
                            可以先尝试的一小步
                            <textarea value={deliveryNextStep} maxLength={600} onChange={(event) => setDeliveryNextStep(event.target.value)} />
                          </label>
                          <label>
                            后续可继续讨论
                            <textarea
                              value={deliveryOpenQuestion}
                              maxLength={400}
                              onChange={(event) => setDeliveryOpenQuestion(event.target.value)}
                            />
                          </label>
                        </div>
                      ) : (
                        <label className="deliveryWideField">
                          消息正文
                          <textarea
                            value={deliveryMessageBody}
                            maxLength={2000}
                            onChange={(event) => setDeliveryMessageBody(event.target.value)}
                          />
                        </label>
                      )}
                      {deliveryWorkflow?.active_version ? (
                        <article className="deliveryPreview">
                          <div className="sectionTitleRow">
                            <strong>{deliveryWorkflow.preview.title}</strong>
                            <span>第 {deliveryWorkflow.active_version.version_no} 版</span>
                          </div>
                          <p>{deliveryWorkflow.preview.body}</p>
                        </article>
                      ) : null}
                      <div className="dashboardActions">
                        {!deliveryWorkflow || ["draft", "previewed"].includes(deliveryWorkflow.status) ? (
                          <button
                            type="button"
                            className="secondaryButton"
                            disabled={deliveryBusy}
                            onClick={() => void previewResearchDelivery()}
                          >
                            生成并核对预览
                          </button>
                        ) : null}
                        {deliveryWorkflow?.status === "previewed" ? (
                          <button
                            type="button"
                            className="secondaryButton"
                            disabled={deliveryBusy}
                            onClick={() => void runResearchDeliveryStep("confirm")}
                          >
                            确认此版本
                          </button>
                        ) : null}
                        {deliveryWorkflow?.status === "confirmed" ? (
                          <button
                            type="button"
                            className="primaryButton"
                            disabled={deliveryBusy}
                            onClick={() => void runResearchDeliveryStep("send")}
                          >
                            发送到参与者消息
                          </button>
                        ) : null}
                        {deliveryWorkflow?.status === "sent" ? (
                          <button
                            type="button"
                            className="secondaryButton"
                            disabled={deliveryBusy}
                            onClick={() => void runResearchDeliveryStep("withdraw")}
                          >
                            撤回并保留历史
                          </button>
                        ) : null}
                      </div>
                      {deliveryWorkflow?.message ? (
                        <p className="deliveryReceipt">
                          交付回执：{displayStatus(deliveryWorkflow.message.status)}，第 {deliveryWorkflow.message.delivery_version} 版（
                          {formatTime(deliveryWorkflow.sent_at)}）
                        </p>
                      ) : null}
                    </section>
                  </>
                ) : null}
              </>
            ) : (
              <div className="emptyState">当前还没有第二阶段报名记录。</div>
            )}
          </div>
        ) : null}
      </section>

      {isAdminOwner ? (
        <ResearchAssignmentsSection
          open={assignmentPanelOpen}
          assignments={assignments}
          authorizedParticipants={authorizedParticipants}
          assignableStaff={assignableStaff}
          enrollments={state.relationshipEnrollments}
          status={assignmentStatus}
          message={assignmentMessage}
          busyId={assignmentBusyId}
          enrollmentId={assignmentEnrollmentId}
          assignmentRole={assignmentRole}
          actorId={assignmentActorId}
          transferTargets={transferTargets}
          onToggle={toggleAssignmentPanel}
          onRefresh={() => void loadAssignmentsPanel()}
          onEnrollmentChange={setAssignmentEnrollmentId}
          onRoleChange={handleSelectAssignmentRole}
          onActorChange={setAssignmentActorId}
          onTransferTargetChange={(id, value) =>
            setTransferTargets((current) => ({ ...current, [id]: value }))
          }
          onCreate={() => void handleCreateAssignment()}
          onRevoke={(item) => void handleRevokeAssignment(item)}
          onTransfer={(item) => void handleTransferAssignment(item)}
        />
      ) : null}

      {isAdminOwner ? (
        <StaffAccountsSection
          open={staffPanelOpen}
          query={staffQuery}
          roleFilter={staffRoleFilter}
          items={staffAccounts}
          total={staffTotal}
          status={staffStatus}
          message={staffMessage}
          busyId={staffBusyId}
          onToggle={toggleStaffPanel}
          onQueryChange={setStaffQuery}
          onSearch={() => void loadStaffAccountsPanel(true)}
          onSelectRoleFilter={(role) => {
            setStaffRoleFilter(role);
            void loadStaffAccountsPanel(true, { role });
          }}
          onLoadMore={() => void loadStaffAccountsPanel(false)}
          onChangeRole={(account, nextRole) => void handleChangeStaffRole(account, nextRole)}
        />
      ) : null}
    </section>
  );
}

function DossierMetric({ label, value }: { label: string; value: number }) {
  return (
    <div className="dossierMetric">
      <strong>{value}</strong>
      <span>{label}</span>
    </div>
  );
}

function OperationsMetric({ label, value, tone }: { label: string; value: number; tone: "stable" | "attention" }) {
  return (
    <div className={`operationsMetric operationsMetric--${tone}`}>
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  );
}

const DOSSIER_FIELD_LABELS: Record<string, string> = {
  worksheet_title: "测评量表",
  total_score: "记录得分",
  card_id: "训练卡",
  completed: "完成状态",
  emotion_before: "练习前感受",
  emotion_after: "练习后感受",
  helpfulness_rating: "帮助程度",
  scene: "场景",
  event_description: "事件概述",
  parent_emotion: "主要情绪",
  program_title: "项目名称",
  session_no: "节次",
  reflection: "反思笔记",
  review_status: "复核进度",
  task_type: "任务类型",
  narration: "参与者补充",
  risk_level: "关注等级",
  version: "报告版本",
  confirmed_at: "确认时间",
  source_title: "关联记录",
  message: "参与者说明",
  supervisor_reply: "人工反馈",
  title: "标题",
  body: "内容",
  status: "状态",
  created_at: "时间",
};

const DOSSIER_VALUE_LABELS: Record<string, string> = {
  pending: "待处理",
  replied: "已回复",
  closed: "已关闭",
  unread: "未读",
  read: "已读",
  completed: "已完成",
  paused: "已暂停",
  active: "进行中",
  pending_review: "待人工复核",
  priority_review: "优先复核",
  recorded: "已记录",
  ready: "可确认",
  confirmed: "已确认",
  sent: "已发送",
  updated: "有新版本",
  relationship_drawing: "关系绘画",
  sentence_completion: "情境句子补全",
  low: "常规关注",
  medium: "建议关注",
  high: "优先人工处理",
  true: "已完成",
  false: "未完成",
};

function dossierValue(key: string, value: unknown, cardTitleMap: Map<string, string>) {
  if (value === null || value === undefined || value === "") return "未填写";
  const raw = String(value);
  if (key === "card_id") {
    return cardTitleMap.get(raw) || "训练卡练习";
  }
  return DOSSIER_VALUE_LABELS[raw] || raw;
}

function DossierModuleSection({
  title,
  items = [],
  primaryKeys,
  cardTitleMap,
  isAssessmentModule = false,
  selectedAssessmentDetail = null,
  loadingAssessmentId = "",
  assessmentDetailError = "",
  onInspectAssessment,
}: {
  title: string;
  items?: Array<Record<string, unknown>>;
  primaryKeys: string[];
  cardTitleMap: Map<string, string>;
  isAssessmentModule?: boolean;
  selectedAssessmentDetail?: ParticipantAssessmentDetail | null;
  loadingAssessmentId?: string;
  assessmentDetailError?: string;
  onInspectAssessment?: (resultId: string) => void;
}) {
  return (
    <section className="dossierModule">
      <div className="sectionTitleRow">
        <h4>{title}</h4>
        <span className="countBadge">{items.length} 条</span>
      </div>
      {isAssessmentModule && assessmentDetailError ? (
        <div className="status compact error">{assessmentDetailError}</div>
      ) : null}
      {items.length ? (
        <div className="dossierModuleList">
          {items.slice(0, 20).map((item, index) => {
            const itemId = typeof item.id === "string" ? item.id : "";
            const isExpanded = Boolean(isAssessmentModule && itemId && selectedAssessmentDetail?.id === itemId);
            const isLoading = Boolean(isAssessmentModule && itemId && loadingAssessmentId === itemId);
            return (
              <article className="dossierRecord" key={String(item.id || index)}>
                {primaryKeys.map((key) =>
                  item[key] !== undefined && item[key] !== null && item[key] !== "" ? (
                    <div className="dossierField" key={key}>
                      <span>{DOSSIER_FIELD_LABELS[key] || key}</span>
                      <p>
                        {key === "created_at" ? formatTime(String(item[key])) : dossierValue(key, item[key], cardTitleMap)}
                      </p>
                    </div>
                  ) : null,
                )}
                {isAssessmentModule && itemId && onInspectAssessment ? (
                  <div style={{ marginTop: "8px", width: "100%" }}>
                    <button
                      type="button"
                      className="secondaryButton"
                      disabled={isLoading}
                      onClick={() => onInspectAssessment(itemId)}
                    >
                      {isLoading ? "读取答卷中..." : isExpanded ? "收起逐题答卷" : "查看逐题答卷"}
                    </button>
                    {isExpanded && selectedAssessmentDetail ? (
                      <div
                        className="guidanceBox"
                        aria-label="参与者单次测评逐题答卷"
                        style={{ marginTop: "10px", display: "grid", gap: "8px" }}
                      >
                        <div className="sectionTitleRow">
                          <strong>{selectedAssessmentDetail.worksheet_title}</strong>
                          <span className="countBadge">
                            {selectedAssessmentDetail.total_score !== null && selectedAssessmentDetail.total_score !== undefined
                              ? `总分 ${selectedAssessmentDetail.total_score}`
                              : "逐题明细"}
                          </span>
                        </div>
                        {selectedAssessmentDetail.result_summary ? (
                          <p className="muted">{selectedAssessmentDetail.result_summary}</p>
                        ) : null}
                        {selectedAssessmentDetail.dimensions.length > 0 ? (
                          <div className="operationsDetails" aria-label="维度得分">
                            {selectedAssessmentDetail.dimensions.map((dim) => {
                              const rangeText =
                                dim.score_range &&
                                dim.score_range.minimum !== null &&
                                dim.score_range.minimum !== undefined
                                  ? `（${dim.score_range.minimum}–${dim.score_range.maximum ?? ""}）`
                                  : "";
                              return (
                                <span key={`${dim.label}-${String(dim.score)}`}>
                                  {dim.label}：{dim.score ?? "—"}
                                  {rangeText}
                                </span>
                              );
                            })}
                          </div>
                        ) : null}
                        {selectedAssessmentDetail.answers.length > 0 ? (
                          <ol style={{ margin: 0, paddingLeft: "20px", display: "grid", gap: "6px" }}>
                            {selectedAssessmentDetail.answers.map((ans, ansIndex) => (
                              <li key={`${ansIndex}-${ans.question_id}`} style={{ wordBreak: "break-word" }}>
                                <div>{ans.prompt}</div>
                                <strong style={{ fontSize: "0.95em" }}>作答：{ans.answer || "未作答"}</strong>
                              </li>
                            ))}
                          </ol>
                        ) : (
                          <p className="emptyState">该次测评未保存逐题作答记录。</p>
                        )}
                      </div>
                    ) : null}
                  </div>
                ) : null}
              </article>
            );
          })}
        </div>
      ) : (
        <p className="emptyState">暂无{title}。</p>
      )}
    </section>
  );
}

function GroupInsightsSection({
  open,
  windowDays,
  status,
  message,
  payload,
  onToggle,
  onSelectWindow,
  onRefresh,
}: {
  open: boolean;
  windowDays: GroupInsightsWindow;
  status: LoadStatus;
  message: string;
  payload: GroupInsightsPayload | null;
  onToggle: () => void;
  onSelectWindow: (days: GroupInsightsWindow) => void;
  onRefresh: () => void;
}) {
  const maxEmotionCount =
    payload && payload.availability === "available"
      ? Math.max(1, ...payload.affect.emotions.map((item) => item.participant_count))
      : 1;
  const maxSceneCount =
    payload && payload.availability === "available"
      ? Math.max(1, ...payload.affect.scenes.map((item) => item.participant_count))
      : 1;

  return (
    <section className="guidanceBox" id="overview-group-insights" aria-label="群体趋势洞察面板">
      <div className="sectionTitleRow">
        <div>
          <h2>群体趋势洞察</h2>
          <p className="rdScopeFootnote">按 30、90、180、365 天时间窗汇总授权参与者的情绪分布、高频场景与共现结构。</p>
        </div>
        <div className="dashboardActions">
          {open ? (
            <button type="button" className="secondaryButton" disabled={status === "loading"} onClick={onRefresh}>
              {status === "loading" ? "同步中..." : "刷新趋势"}
            </button>
          ) : null}
          <button type="button" className="primaryButton" onClick={onToggle}>
            {open ? "收起群体趋势" : "展开群体趋势"}
          </button>
        </div>
      </div>

      {open ? (
        <div className="rdSubSection">
          <div className="operationsDetails" aria-label="群体统计时间窗口">
            {GROUP_INSIGHTS_WINDOWS.map((days) => (
              <button
                key={days}
                type="button"
                className={windowDays === days ? "primaryButton" : "secondaryButton"}
                disabled={status === "loading"}
                onClick={() => onSelectWindow(days)}
              >
                {GROUP_WINDOW_LABELS[days]}
              </button>
            ))}
          </div>

          {status === "loading" ? (
            <div className="status compact loading">正在汇总 {GROUP_WINDOW_LABELS[windowDays]} 群体趋势...</div>
          ) : null}
          {status === "error" && message ? <div className="status compact error">{message}</div> : null}

          {payload ? (
            <>
              <div className="rdMetaLine">
                <span>范围：{payload.scope === "assigned_participants" ? "分配给我的参与者" : "全部授权参与者"}</span>
                <span>窗口：{GROUP_WINDOW_LABELS[windowDays]}</span>
                <span>生成时间：{formatTime(payload.generated_at)}</span>
                <span>
                  匿名保护门槛：总人数 ≥ {payload.thresholds.minimum_participants}，单项 ≥{" "}
                  {payload.thresholds.minimum_cell_participants}，单周 ≥ {payload.thresholds.minimum_week_participants}
                </span>
              </div>

              {payload.availability === "suppressed" ? (
                <div className="emptyState">
                  <strong>当前样本尚未达到匿名统计门槛（{payload.participant_count_band}）</strong>
                  <p>{payload.reason}</p>
                </div>
              ) : (
                <>
                  {payload.summary_text ? (
                    <p>
                      <strong>{payload.summary_text}</strong>
                    </p>
                  ) : null}
                  {payload.excluded_record_count > 0 ? (
                    <p className="muted">另有 {payload.excluded_record_count} 条记录缺少场景、情绪或有效强度，未计入汇总。</p>
                  ) : null}

                  <div className="metricGrid" aria-label="群体趋势核心指标">
                    <article className="metricCard">
                      <span>纳入参与者</span>
                      <strong>{payload.participant_count} 人</strong>
                    </article>
                    <article className="metricCard">
                      <span>可汇总记录</span>
                      <strong>{payload.usable_record_count} 条</strong>
                    </article>
                    <article className="metricCard">
                      <span>平均情绪强度</span>
                      <strong>{payload.affect.average_intensity ?? "—"} / 10</strong>
                    </article>
                    <article className="metricCard">
                      <span>中位情绪强度</span>
                      <strong>{payload.affect.median_intensity ?? "—"} / 10</strong>
                    </article>
                  </div>

                  <div className="dashboardGrid overviewGrid">
                    <section className="listPanel" aria-label="高频情绪分布">
                      <h3>高频情绪分布</h3>
                      {payload.affect.emotions.length > 0 ? (
                        <div style={{ display: "grid", gap: "8px" }}>
                          {payload.affect.emotions.map((row) => (
                            <div key={row.label}>
                              <div className="detailRow">
                                <span>{row.label}</span>
                                <span>
                                  {row.participant_count} 人 / {row.record_count} 条 / 均值 {row.average_intensity ?? "—"}
                                </span>
                              </div>
                              <div style={{ height: "8px", background: "#e6efec", borderRadius: "4px", overflow: "hidden" }}>
                                <div
                                  style={{
                                    width: barPercent(row.participant_count, maxEmotionCount),
                                    height: "100%",
                                    background: "#2e6f5e",
                                  }}
                                />
                              </div>
                            </div>
                          ))}
                        </div>
                      ) : (
                        <p className="emptyState">暂无达到人数门槛的情绪分类。</p>
                      )}
                      {payload.affect.emotion_hidden.hidden_category_count > 0 ? (
                        <p className="muted">
                          另有 {payload.affect.emotion_hidden.hidden_category_count} 种情绪因人数低于{" "}
                          {payload.thresholds.minimum_cell_participants} 人已合并隐藏。
                        </p>
                      ) : null}
                    </section>

                    <section className="detailPanel" aria-label="高频场景分布">
                      <h3>高频场景分布</h3>
                      {payload.affect.scenes.length > 0 ? (
                        <div style={{ display: "grid", gap: "8px" }}>
                          {payload.affect.scenes.map((row) => (
                            <div key={row.label}>
                              <div className="detailRow">
                                <span>{row.label}</span>
                                <span>
                                  {row.participant_count} 人 / {row.record_count} 条 / 均值 {row.average_intensity ?? "—"}
                                </span>
                              </div>
                              <div style={{ height: "8px", background: "#e6efec", borderRadius: "4px", overflow: "hidden" }}>
                                <div
                                  style={{
                                    width: barPercent(row.participant_count, maxSceneCount),
                                    height: "100%",
                                    background: "#4b8575",
                                  }}
                                />
                              </div>
                            </div>
                          ))}
                        </div>
                      ) : (
                        <p className="emptyState">暂无达到人数门槛的场景分类。</p>
                      )}
                      {payload.affect.scene_hidden.hidden_category_count > 0 ? (
                        <p className="muted">
                          另有 {payload.affect.scene_hidden.hidden_category_count} 个场景因人数低于{" "}
                          {payload.thresholds.minimum_cell_participants} 人已合并隐藏。
                        </p>
                      ) : null}
                    </section>
                  </div>

                  <div className="dashboardGrid overviewGrid">
                    <section className="listPanel" aria-label="强度分布与按周趋势">
                      <h3>情绪强度区间与按周趋势</h3>
                      <div className="operationsDetails" style={{ marginBottom: "10px" }}>
                        {payload.affect.intensity_bands.map((band) => (
                          <span key={band.key}>
                            {band.label}：{sharePercent(band.record_share)}（{band.record_count} 条）
                          </span>
                        ))}
                      </div>
                      {payload.affect.weekly_trend.items.length > 0 ? (
                        <div className="recordList">
                          {payload.affect.weekly_trend.items.map((week) => (
                            <div className="detailRow" key={week.week_start}>
                              <span>{week.week_start} 周</span>
                              <span>
                                {week.participant_count} 人 / {week.record_count} 条 / 均强 {week.average_intensity ?? "—"}
                              </span>
                            </div>
                          ))}
                        </div>
                      ) : (
                        <p className="emptyState">暂无达到单周人数门槛的周趋势数据。</p>
                      )}
                      {payload.affect.weekly_trend.suppressed_week_count > 0 ? (
                        <p className="muted">
                          {payload.affect.weekly_trend.suppressed_week_count} 周因人数少于{" "}
                          {payload.affect.weekly_trend.minimum_week_participants} 人已隐藏。
                        </p>
                      ) : null}
                    </section>

                    <section className="detailPanel" aria-label="情绪共现网络与场景关联">
                      <h3>情绪共现网络与场景关联</h3>
                      <div className="operationsDetails">
                        <span>节点 {payload.network.emotion_cooccurrence.node_count}</span>
                        <span>连边 {payload.network.emotion_cooccurrence.edge_count}</span>
                        <span>连通分量 {payload.network.emotion_cooccurrence.component_count}</span>
                        <span>密度 {fixedMetric(payload.network.emotion_cooccurrence.density)}</span>
                        <span>聚类 {fixedMetric(payload.network.emotion_cooccurrence.average_clustering)}</span>
                        <span>中心化 {fixedMetric(payload.network.emotion_cooccurrence.degree_centralization)}</span>
                        <span>
                          前后稳定{" "}
                          {payload.network.emotion_cooccurrence.persistence.persistence_rate === null
                            ? "—"
                            : sharePercent(payload.network.emotion_cooccurrence.persistence.persistence_rate)}
                        </span>
                      </div>
                      {payload.network.emotion_cooccurrence.central_emotions.length > 0 ? (
                        <p className="muted">
                          核心连接情绪：
                          {payload.network.emotion_cooccurrence.central_emotions
                            .map((item) => `${item.emotion}（连 ${item.linked_emotion_count} 种）`)
                            .join("、")}
                        </p>
                      ) : null}
                      {payload.network.scene_emotion.links.length > 0 ? (
                        <div style={{ display: "grid", gap: "4px", marginTop: "8px" }}>
                          {payload.network.scene_emotion.links.slice(0, 6).map((link) => (
                            <div className="detailRow" key={`${link.scene}:${link.emotion}`}>
                              <span>
                                {link.scene} → {link.emotion}
                              </span>
                              <span>
                                {link.participant_count} 人 / 场景内 {sharePercent(link.share_in_scene)} / 提升度 {link.lift}
                              </span>
                            </div>
                          ))}
                        </div>
                      ) : null}
                      {payload.affect.parent_child.pairs.length > 0 ? (
                        <div style={{ display: "grid", gap: "4px", marginTop: "8px" }}>
                          <strong>家长与孩子情绪共现统计</strong>
                          {payload.affect.parent_child.pairs.slice(0, 5).map((pair) => (
                            <div className="detailRow" key={`${pair.parent_emotion}:${pair.child_emotion}`}>
                              <span>
                                家长「{pair.parent_emotion}」与孩子「{pair.child_emotion}」
                              </span>
                              <span>
                                {pair.participant_count} 人 / {sharePercent(pair.share_of_parent_emotion)}
                              </span>
                            </div>
                          ))}
                        </div>
                      ) : null}
                    </section>
                  </div>
                </>
              )}
            </>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}

function ResearchAssignmentsSection({
  open,
  assignments,
  authorizedParticipants,
  assignableStaff,
  enrollments,
  status,
  message,
  busyId,
  enrollmentId,
  assignmentRole,
  actorId,
  transferTargets,
  onToggle,
  onRefresh,
  onEnrollmentChange,
  onRoleChange,
  onActorChange,
  onTransferTargetChange,
  onCreate,
  onRevoke,
  onTransfer,
}: {
  open: boolean;
  assignments: ResearchScopeAssignment[];
  authorizedParticipants: AuthorizedResearchParticipant[];
  assignableStaff: StaffAccountItem[];
  enrollments: RelationshipPilotEnrollment[];
  status: LoadStatus;
  message: string;
  busyId: string;
  enrollmentId: string;
  assignmentRole: ResearchAssignmentRole;
  actorId: string;
  transferTargets: Record<string, string>;
  onToggle: () => void;
  onRefresh: () => void;
  onEnrollmentChange: (value: string) => void;
  onRoleChange: (value: ResearchAssignmentRole) => void;
  onActorChange: (value: string) => void;
  onTransferTargetChange: (assignmentId: string, value: string) => void;
  onCreate: () => void;
  onRevoke: (item: ResearchScopeAssignment) => void;
  onTransfer: (item: ResearchScopeAssignment) => void;
}) {
  const activeCount = assignments.filter((item) => item.status === "active").length;
  const staffMap = new Map(assignableStaff.map((item) => [item.id, item]));
  const matchingAssignees = assignableStaff.filter((item) => item.role === assignmentRole);
  const activeEnrollments = enrollments.filter((item) => ["enrolled", "active"].includes(item.status));

  function formatAssigneeLabel(id: string) {
    const staff = staffMap.get(id);
    if (!staff) return `成员尾号 ${id.slice(-6)}`;
    const roleLabel = STAFF_ROLE_LABELS[staff.role] || staff.role;
    return `${staff.nickname || "未设置昵称"}（${roleLabel}，尾号 ${staff.id.slice(-6)}）`;
  }

  return (
    <section className="guidanceBox" id="overview-assignments" aria-label="参与者分配管理">
      <div className="sectionTitleRow">
        <div>
          <h2>参与者分配管理</h2>
          <p className="rdScopeFootnote">
            为已完成报名的参与者指定、转交或撤销负责研究员与督导，并查看当前具备明确研究授权且在范围内的参与者列表。
          </p>
        </div>
        <button type="button" className="secondaryButton" onClick={onToggle}>
          {open ? "收起分配管理" : "展开分配管理"}
        </button>
      </div>

      {open ? (
        <div className="rdSubSection">
          <div className="operationsDetails" aria-label="分配概览统计">
            <span className="countBadge">分配记录 {assignments.length} 条</span>
            <span className="countBadge">生效中 {activeCount} 条</span>
            <span className="countBadge">已明确授权参与者 {authorizedParticipants.length} 人</span>
            <button
              type="button"
              className="secondaryButton"
              disabled={status === "loading"}
              onClick={onRefresh}
            >
              {status === "loading" ? "刷新中..." : "刷新分配列表"}
            </button>
          </div>

          {message ? (
            <div className={`status compact ${status === "error" ? "error" : "success"}`}>{message}</div>
          ) : null}

          <form
            className="participantSearch"
            aria-label="新增参与者分配"
            onSubmit={(event) => {
              event.preventDefault();
              onCreate();
            }}
          >
            <label>
              <span>报名记录</span>
              {activeEnrollments.length > 0 ? (
                <select value={enrollmentId} onChange={(event) => onEnrollmentChange(event.target.value)}>
                  <option value="">请选择报名记录</option>
                  {activeEnrollments.map((item) => (
                    <option key={item.id} value={item.id}>
                      报名尾号 {item.id.slice(-6)}（{displayStatus(item.status)}）
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  value={enrollmentId}
                  onChange={(event) => onEnrollmentChange(event.target.value)}
                  placeholder="当前暂无有效报名，可输入报名编号"
                />
              )}
            </label>
            <label>
              <span>负责角色</span>
              <select
                value={assignmentRole}
                onChange={(event) => onRoleChange(event.target.value as ResearchAssignmentRole)}
              >
                <option value="researcher">研究员</option>
                <option value="supervisor">督导</option>
              </select>
            </label>
            <label>
              <span>分配给成员</span>
              {matchingAssignees.length > 0 ? (
                <select value={actorId} onChange={(event) => onActorChange(event.target.value)}>
                  <option value="">请选择成员</option>
                  {matchingAssignees.map((staff) => (
                    <option key={staff.id} value={staff.id}>
                      {staff.nickname || "未设置昵称"}（尾号 {staff.id.slice(-6)}）
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  value={actorId}
                  onChange={(event) => onActorChange(event.target.value)}
                  placeholder="暂无该角色成员，请先在下方授予角色"
                />
              )}
            </label>
            <button
              type="submit"
              className="primaryButton"
              disabled={busyId === "create" || !enrollmentId.trim() || !actorId.trim()}
            >
              {busyId === "create" ? "提交中..." : "确认分配"}
            </button>
          </form>

          <div>
            <h3>当前分配记录</h3>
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
                            报名尾号 {item.enrollment_id.slice(-6)} / {formatAssigneeLabel(item.actor_id)}
                          </strong>
                          <p className="muted" style={{ margin: "2px 0 0" }}>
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
                                  disabled={busyId === item.id || !(transferTargets[item.id] || "").trim()}
                                  onClick={() => onTransfer(item)}
                                >
                                  {busyId === item.id ? "处理中..." : "转交"}
                                </button>
                              </>
                            ) : null}
                            <button
                              type="button"
                              className="secondaryButton"
                              disabled={busyId === item.id}
                              onClick={() => onRevoke(item)}
                            >
                              {busyId === item.id ? "处理中..." : "撤销分配"}
                            </button>
                          </div>
                        ) : (
                          <span className="muted">已撤销</span>
                        )}
                      </div>
                    </article>
                  );
                })}
              </div>
            ) : status === "loading" ? (
              <div className="emptyState">正在读取参与者分配记录...</div>
            ) : (
              <div className="emptyState">
                当前还没有参与者分配记录。待参与者完成项目报名后，可在此指定负责研究员或督导。
              </div>
            )}
          </div>

          <div>
            <h3>已明确授权且在范围内的参与者</h3>
            {authorizedParticipants.length > 0 ? (
              <div className="dossierModuleList">
                {authorizedParticipants.map((participant) => (
                  <article className="dossierRecord" key={participant.enrollment_id}>
                    <div className="sectionTitleRow" style={{ width: "100%", flexWrap: "wrap", gap: "8px" }}>
                      <div>
                        <strong>{participant.anonymous_id}</strong>
                        <p className="muted" style={{ margin: "2px 0 0" }}>
                          报名尾号 {participant.enrollment_id.slice(-6)}，状态：
                          {displayStatus(participant.status)}，复核进度：{displayStatus(participant.review_status)}
                        </p>
                      </div>
                      <span className="muted">加入于 {formatTime(participant.created_at)}</span>
                    </div>
                  </article>
                ))}
              </div>
            ) : status === "loading" ? (
              <div className="emptyState">正在读取授权参与者列表...</div>
            ) : (
              <div className="emptyState">当前没有同时具备明确研究授权与有效报名的参与者。</div>
            )}
          </div>
        </div>
      ) : null}
    </section>
  );
}

function StaffAccountsSection({
  open,
  query,
  roleFilter,
  items,
  total,
  status,
  message,
  busyId,
  onToggle,
  onQueryChange,
  onSearch,
  onSelectRoleFilter,
  onLoadMore,
  onChangeRole,
}: {
  open: boolean;
  query: string;
  roleFilter: StaffAccountRole | "";
  items: StaffAccountItem[];
  total: number;
  status: LoadStatus;
  message: string;
  busyId: string;
  onToggle: () => void;
  onQueryChange: (value: string) => void;
  onSearch: () => void;
  onSelectRoleFilter: (role: StaffAccountRole | "") => void;
  onLoadMore: () => void;
  onChangeRole: (account: StaffAccountItem, nextRole: GrantableStaffRole) => void;
}) {
  return (
    <section className="guidanceBox" id="overview-staff-accounts" aria-label="项目组成员角色授权管理">
      <div className="sectionTitleRow">
        <div>
          <h2>项目组成员角色授权</h2>
          <p className="rdScopeFootnote">按昵称或账号编号检索成员账号，授予或收回研究员与督导角色，变更后写入审计。</p>
        </div>
        <button type="button" className="secondaryButton" onClick={onToggle}>
          {open ? "收起角色管理" : "管理成员角色"}
        </button>
      </div>

      {open ? (
        <div className="rdSubSection">
          <form
            className="participantSearch"
            onSubmit={(event) => {
              event.preventDefault();
              onSearch();
            }}
          >
            <label>
              <span>搜索账号（昵称或编号）</span>
              <input
                value={query}
                onChange={(event) => onQueryChange(event.target.value)}
                placeholder="输入昵称或账号编号"
              />
            </label>
            <button type="submit" className="primaryButton" disabled={status === "loading"}>
              {status === "loading" ? "查询中..." : "查找账号"}
            </button>
          </form>

          <div className="operationsDetails" aria-label="按角色筛选账号">
            {STAFF_ROLE_FILTERS.map((filter) => (
              <button
                key={filter.id || "all"}
                type="button"
                className={roleFilter === filter.id ? "primaryButton" : "secondaryButton"}
                disabled={status === "loading"}
                onClick={() => onSelectRoleFilter(filter.id)}
              >
                {filter.label}
              </button>
            ))}
            <span className="countBadge">共 {total} 个账号</span>
          </div>

          {message ? (
            <div className={`status compact ${status === "error" ? "error" : "success"}`}>{message}</div>
          ) : null}

          {items.length > 0 ? (
            <div className="dossierModuleList">
              {items.map((account) => {
                const actions = account.grantable ? STAFF_ROLE_ACTIONS[account.role] || [] : [];
                const lastSeen = String(account.last_login_at || account.created_at || "").slice(0, 10);
                return (
                  <article className="dossierRecord" key={account.id}>
                    <div className="sectionTitleRow" style={{ width: "100%", flexWrap: "wrap", gap: "8px" }}>
                      <div>
                        <strong>{account.nickname || "未设置昵称"}</strong>
                        <p className="muted" style={{ margin: "2px 0 0" }}>
                          {STAFF_ROLE_LABELS[account.role] || account.role}，尾号 {account.id.slice(-6)}
                          {lastSeen ? `，最近活跃 ${lastSeen}` : ""}
                        </p>
                      </div>
                      <div style={{ display: "flex", flexWrap: "wrap", gap: "8px" }}>
                        {actions.length > 0 ? (
                          actions.map((action) => (
                            <button
                              key={action.role}
                              type="button"
                              className="secondaryButton"
                              disabled={busyId === account.id}
                              onClick={() => onChangeRole(account, action.role)}
                            >
                              {busyId === account.id ? "处理中..." : action.label}
                            </button>
                          ))
                        ) : (
                          <span className="muted">
                            {account.role === "admin" ? "管理员账号" : "当前账号不支持在此调整角色"}
                          </span>
                        )}
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          ) : status === "loading" ? (
            <div className="emptyState">正在读取项目组账号目录...</div>
          ) : (
            <div className="emptyState">当前筛选条件下暂无匹配账号。</div>
          )}

          {items.length < total ? (
            <div>
              <button type="button" className="secondaryButton" disabled={status === "loading"} onClick={onLoadMore}>
                加载更多账号（已显示 {items.length} / {total}）
              </button>
            </div>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}

function MetricCard({ label, value, ready }: { label: string; value: number; ready: boolean }) {
  return (
    <article className="metricCard">
      <span>{label}</span>
      <strong>{ready ? value : "—"}</strong>
    </article>
  );
}

function AnalysisCard({
  title,
  tag,
  artifact,
  description,
}: {
  title: string;
  tag: string;
  artifact?: Record<string, unknown>;
  description: string;
}) {
  const status = String(artifact?.quality_status || artifact?.reason || "offline_output_missing");
  const count = Number(artifact?.record_count ?? artifact?.input_edge_count ?? 0);
  const privacyPassed = artifact?.privacy_gate_passed === true;
  const available = artifact?.available === true;
  return (
    <article className={`analysisCard ${available ? "isReady" : "isWaiting"}`}>
      <div className="analysisCode">
        <span>{tag}</span>
        <strong>{available ? "可查看" : "待数据"}</strong>
      </div>
      <h3>{title}</h3>
      <p>{description}</p>
      <dl>
        <div>
          <dt>质量状态</dt>
          <dd>{displayQualityStatus(status)}</dd>
        </div>
        <div>
          <dt>有效记录</dt>
          <dd>{Number.isFinite(count) ? count : 0}</dd>
        </div>
        <div>
          <dt>隐私校验</dt>
          <dd>{privacyPassed ? "通过" : "待验证"}</dd>
        </div>
      </dl>
    </article>
  );
}

function DetailRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="detailRow">
      <span className="detailLabel">{label}</span>
      <span className="detailValue">{value || "暂无"}</span>
    </div>
  );
}
