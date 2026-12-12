// Author: Antigravity | Date: 2026-12-12 | Tool created by Antigravity
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  useWorkbenchShortcuts,
  WbInspectorDrawer,
  WbKpiCard,
} from "../components/admin/WorkbenchPrimitives";
import { ResearchGroupInsightsPanel } from "../components/admin/ResearchGroupInsightsPanel";
import { ResearchOperationsDeck } from "../components/admin/ResearchOperationsDeck";
import { ResearchParticipantDossier } from "../components/admin/ResearchParticipantDossier";
import {
  ResearchDashboardTopicTabs,
  type AuthorizedParticipantItem,
  type RelationshipReportUpdateDraft,
  type TopicTabKey,
} from "../components/admin/ResearchDashboardTopicTabs";
import {
  formatSafeHomeError,
  SafeHomeApiClient,
  type ResearchParticipantSummary,
} from "../services/safehomeApi";
import { getStoredAuthUser } from "../services/authState";
import {
  changeStaffAccountRole,
  formatResearchSyncError,
  listAssessmentCatalog,
  listStaffAccounts,
  triggerBlobDownload,
  type GrantableStaffRole,
  type ResearchAssessmentCatalogItem,
  type StaffAccountItem,
  type StaffAccountRole,
} from "../services/domains/researchSyncApi";
import { displayActorRole } from "../utils/displayLabels";
import type {
  AssessmentProfilePosition,
  AssessmentResult,
  RelationshipPilotEnrollment,
  RelationshipScreeningReport,
  ResearchAssignmentRole,
  ResearchDeliveryType,
  ResearchDeliveryWorkflow,
  ResearchOperationsSnapshot,
  ResearchQueueType,
  ResearchScopeAssignment,
  ResearchStaffDirectoryItem,
  ResearchWorkItemMetrics,
} from "../../../../shared/types/api";

type LoadStatus = "idle" | "loading" | "success" | "error";

const api = new SafeHomeApiClient();
const ADMIN_REFRESH_EVENT = "safehome:admin-refresh";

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

function makeIdempotencyKey(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

export function ResearchDashboard() {
  const authUser = getStoredAuthUser();
  const currentUserId = authUser?.id ? String(authUser.id) : "";
  const currentUserRole = authUser?.role || "researcher";
  const isAdminOwner = currentUserRole === "admin";
  const canQueryStaffDirectory = currentUserRole === "admin" || currentUserRole === "supervisor";

  const [refreshSignal, setRefreshSignal] = useState(0);
  const [overviewStatus, setOverviewStatus] = useState<LoadStatus>("idle");
  const [overviewNotice, setOverviewNotice] = useState("");
  const [operations, setOperations] = useState<ResearchOperationsSnapshot | null>(null);
  const [operationsMetrics, setOperationsMetrics] = useState<ResearchWorkItemMetrics | null>(null);
  const [staffDirectory, setStaffDirectory] = useState<ResearchStaffDirectoryItem[]>([]);
  const [assessmentCatalog, setAssessmentCatalog] = useState<ResearchAssessmentCatalogItem[]>([]);
  const [participantDirectoryCache, setParticipantDirectoryCache] = useState<ResearchParticipantSummary[]>([]);
  const [externalQueueRequest, setExternalQueueRequest] = useState<{ queue: ResearchQueueType; seq: number } | null>(null);

  // Fallback counts when legacy backend has not populated activity_summary yet.
  const [fallbackTotals, setFallbackTotals] = useState({
    goalsActive: 0,
    checkinsTotal: 0,
    assessmentsTotal: 0,
  });

  // Topic Tabs state
  const [activeTopicTab, setActiveTopicTab] = useState<TopicTabKey>("profile");

  // Tab 1: Profile position
  const [assessmentResults, setAssessmentResults] = useState<AssessmentResult[]>([]);
  const [selectedAssessmentResultId, setSelectedAssessmentResultId] = useState("");
  const [profilePosition, setProfilePosition] = useState<AssessmentProfilePosition | null>(null);

  // Tab 2: Relationship pilot & controlled delivery
  const [relationshipEnrollments, setRelationshipEnrollments] = useState<RelationshipPilotEnrollment[]>([]);
  const [relationshipTotal, setRelationshipTotal] = useState(0);
  const [relationshipQuery, setRelationshipQuery] = useState("");
  const [relationshipStatusFilter, setRelationshipStatusFilter] = useState("");
  const [relationshipLoading, setRelationshipLoading] = useState(false);
  const [relationshipActionBusy, setRelationshipActionBusy] = useState(false);
  const [relationshipMessage, setRelationshipMessage] = useState("");
  const [relationshipMessageTone, setRelationshipMessageTone] = useState<"success" | "error" | "info">("info");
  const [selectedRelationshipEnrollment, setSelectedRelationshipEnrollment] = useState<RelationshipPilotEnrollment | null>(null);
  const [relationshipReport, setRelationshipReport] = useState<RelationshipScreeningReport | null>(null);
  const [deliveryHistory, setDeliveryHistory] = useState<ResearchDeliveryWorkflow[]>([]);
  const [deliveryType, setDeliveryType] = useState<ResearchDeliveryType>("stage_feedback");
  const [deliveryTitle, setDeliveryTitle] = useState("本阶段可以一起核对的变化");
  const [deliveryObservation, setDeliveryObservation] = useState("");
  const [deliveryEvidence, setDeliveryEvidence] = useState("");
  const [deliveryNextStep, setDeliveryNextStep] = useState("");
  const [deliveryOpenQuestion, setDeliveryOpenQuestion] = useState("");
  const [deliveryMessageBody, setDeliveryMessageBody] = useState("");
  const [deliveryWorkflow, setDeliveryWorkflow] = useState<ResearchDeliveryWorkflow | null>(null);
  const [deliveryBusy, setDeliveryBusy] = useState(false);

  // Tab 3: Assignments (admin)
  const [assignments, setAssignments] = useState<ResearchScopeAssignment[]>([]);
  const [authorizedParticipants, setAuthorizedParticipants] = useState<AuthorizedParticipantItem[]>([]);
  const [assignableStaff, setAssignableStaff] = useState<StaffAccountItem[]>([]);
  const [assignmentStatus, setAssignmentStatus] = useState<LoadStatus>("idle");
  const [assignmentMessage, setAssignmentMessage] = useState("");
  const [assignmentBusyId, setAssignmentBusyId] = useState("");
  const [assignmentEnrollmentId, setAssignmentEnrollmentId] = useState("");
  const [assignmentRole, setAssignmentRole] = useState<ResearchAssignmentRole>("researcher");
  const [assignmentActorId, setAssignmentActorId] = useState("");
  const [transferTargets, setTransferTargets] = useState<Record<string, string>>({});

  // Tab 4: Staff accounts (admin)
  const [staffQuery, setStaffQuery] = useState("");
  const [staffRoleFilter, setStaffRoleFilter] = useState<StaffAccountRole | "">("");
  const [staffAccounts, setStaffAccounts] = useState<StaffAccountItem[]>([]);
  const [staffTotal, setStaffTotal] = useState(0);
  const [staffStatus, setStaffStatus] = useState<LoadStatus>("idle");
  const [staffMessage, setStaffMessage] = useState("");
  const [staffBusyId, setStaffBusyId] = useState("");

  // Inspector Drawers
  const [exportDrawerOpen, setExportDrawerOpen] = useState(false);
  const [exportHistory, setExportHistory] = useState<NonNullable<ResearchOperationsSnapshot["recent_exports"]> | null>(null);
  const [exportDrawerStatus, setExportDrawerStatus] = useState<LoadStatus>("idle");

  const [healthDrawerOpen, setHealthDrawerOpen] = useState(false);
  const [contentHealth, setContentHealth] = useState<NonNullable<ResearchOperationsSnapshot["content_health"]> | null>(null);
  const [healthDrawerStatus, setHealthDrawerStatus] = useState<LoadStatus>("idle");

  const participantSearchRef = useRef<HTMLInputElement>(null);
  const relDetailSeqRef = useRef(0);

  useWorkbenchShortcuts({
    enabled: true,
    onFocusSearch: () => {
      participantSearchRef.current?.focus();
      participantSearchRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
    },
  });

  const participantMap = useMemo(
    () => new Map(participantDirectoryCache.map((item) => [item.user_id, item])),
    [participantDirectoryCache],
  );

  const participantLabelById = useCallback(
    (userId: string) => {
      const match = participantMap.get(userId);
      if (match) return match.nickname || match.anonymous_id || `参与者 ${userId.slice(-6)}`;
      return userId.length > 10 ? `参与者 ${userId.slice(-6)}` : userId;
    },
    [participantMap],
  );

  const loadRelationshipEnrollmentDetail = useCallback(async (enrollmentId: string, fallbackItem?: RelationshipPilotEnrollment) => {
    if (!enrollmentId) {
      setSelectedRelationshipEnrollment(null);
      setRelationshipReport(null);
      setDeliveryHistory([]);
      setDeliveryWorkflow(null);
      return;
    }
    const seq = ++relDetailSeqRef.current;
    setRelationshipLoading(true);
    try {
      const [detailRes, deliveriesRes] = await Promise.allSettled([
        api.getRelationshipEnrollment(enrollmentId),
        api.listResearchDeliveries(enrollmentId),
      ]);
      if (seq !== relDetailSeqRef.current) return;

      const fullEnrollment =
        detailRes.status === "fulfilled" ? detailRes.value : fallbackItem || null;
      if (fullEnrollment && fallbackItem && !(fullEnrollment as Record<string, unknown>).scope_status) {
        (fullEnrollment as Record<string, unknown>).scope_status = (fallbackItem as Record<string, unknown>).scope_status;
      }
      setSelectedRelationshipEnrollment(fullEnrollment);

      if (deliveriesRes.status === "fulfilled") {
        const list = deliveriesRes.value.items || [];
        setDeliveryHistory(list);
        const activeDraft = list.find((item) => ["draft", "previewed", "confirmed"].includes(item.status)) || list[0] || null;
        setDeliveryWorkflow(activeDraft);
      } else {
        setDeliveryHistory([]);
        setDeliveryWorkflow(null);
      }

      const latestReportId =
        fullEnrollment?.report_id ||
        fullEnrollment?.reports?.[fullEnrollment.reports.length - 1]?.id ||
        "";
      if (latestReportId) {
        try {
          const rep = await api.getRelationshipReport(latestReportId);
          if (seq === relDetailSeqRef.current) setRelationshipReport(rep);
        } catch {
          if (seq === relDetailSeqRef.current) setRelationshipReport(null);
        }
      } else {
        setRelationshipReport(null);
      }
    } finally {
      if (seq === relDetailSeqRef.current) setRelationshipLoading(false);
    }
  }, []);

  const loadRelationshipDashboard = useCallback(
    async (q = relationshipQuery, status = relationshipStatusFilter, preferredId?: string) => {
      setRelationshipLoading(true);
      setRelationshipMessage("");
      try {
        const res = await api.getRelationshipResearchDashboard({
          limit: 50,
          offset: 0,
          q: q.trim() || undefined,
          status: status || undefined,
        });
        const items = res.items || [];
        setRelationshipEnrollments(items);
        setRelationshipTotal(Number(res.total ?? res.count ?? items.length));
        const targetId =
          preferredId && items.some((it) => it.id === preferredId)
            ? preferredId
            : selectedRelationshipEnrollment?.id && items.some((it) => it.id === selectedRelationshipEnrollment.id)
              ? selectedRelationshipEnrollment.id
              : items[0]?.id || "";
        if (targetId) {
          const targetObj = items.find((it) => it.id === targetId);
          void loadRelationshipEnrollmentDetail(targetId, targetObj);
        } else {
          setSelectedRelationshipEnrollment(null);
          setRelationshipReport(null);
          setDeliveryHistory([]);
          setDeliveryWorkflow(null);
        }
      } catch (error) {
        setRelationshipMessageTone("error");
        setRelationshipMessage(formatSafeHomeError(error, "读取亲密关系试点档案失败。"));
      } finally {
        setRelationshipLoading(false);
      }
    },
    [loadRelationshipEnrollmentDetail, relationshipQuery, relationshipStatusFilter, selectedRelationshipEnrollment?.id],
  );

  const loadProfilePosition = useCallback(async (resultId: string) => {
    setSelectedAssessmentResultId(resultId);
    if (!resultId) {
      setProfilePosition(null);
      return;
    }
    try {
      const pos = await api.getAssessmentProfilePosition(resultId);
      setProfilePosition(pos);
    } catch {
      setProfilePosition(null);
    }
  }, []);

  const loadAssignmentsPanel = useCallback(async () => {
    if (!isAdminOwner) return;
    setAssignmentStatus("loading");
    setAssignmentMessage("");
    const [assignRes, authPartRes, staffRes] = await Promise.allSettled([
      api.listResearchAssignments(),
      api.listAuthorizedResearchParticipants(100),
      listStaffAccounts({ limit: 50, offset: 0 }),
    ]);
    if (assignRes.status === "fulfilled") {
      setAssignments(assignRes.value.items || []);
    }
    if (authPartRes.status === "fulfilled") {
      setAuthorizedParticipants((authPartRes.value.items || []) as AuthorizedParticipantItem[]);
    }
    if (staffRes.status === "fulfilled") {
      setAssignableStaff(staffRes.value.items || []);
    }
    const failed = [assignRes, authPartRes, staffRes].find((r) => r.status === "rejected");
    if (failed && failed.status === "rejected") {
      setAssignmentStatus("error");
      setAssignmentMessage(formatSafeHomeError(failed.reason, "部分分配信息加载失败。"));
    } else {
      setAssignmentStatus("success");
    }
  }, [isAdminOwner]);

  const loadStaffAccountsPanel = useCallback(
    async (q: string, role: StaffAccountRole | "", offset = 0, append = false) => {
      if (!isAdminOwner) return;
      setStaffStatus("loading");
      setStaffMessage("");
      try {
        const res = await listStaffAccounts({ q: q.trim() || undefined, role, limit: 20, offset });
        setStaffAccounts((prev) => (append ? [...prev, ...res.items] : res.items));
        setStaffTotal(res.total);
        setStaffStatus("success");
      } catch (error) {
        setStaffStatus("error");
        setStaffMessage(formatResearchSyncError(error, "项目组成员目录暂时无法读取。"));
      }
    },
    [isAdminOwner],
  );

  const loadOverviewCore = useCallback(async () => {
    setOverviewStatus("loading");
    setOverviewNotice("");
    const [opsRes, metricsRes, catalogRes, staffDirRes, resultsRes, goalsRes, checkinsRes] =
      await Promise.allSettled([
        api.getResearchOperations(),
        api.getResearchWorkItemMetrics(7),
        listAssessmentCatalog(),
        canQueryStaffDirectory ? api.getResearchStaffDirectory() : Promise.resolve({ items: [], count: 0 }),
        api.listAssessmentResults({ limit: 30 }),
        api.listGoals({ scope: "all", limit: 50 }),
        api.listCheckins({ scope: "all", limit: 50 }),
      ]);

    const errors: string[] = [];
    if (opsRes.status === "fulfilled") {
      setOperations(opsRes.value);
      if (opsRes.value.recent_exports) setExportHistory(opsRes.value.recent_exports);
      if (opsRes.value.content_health) setContentHealth(opsRes.value.content_health);
    } else {
      errors.push(`运营总览：${formatSafeHomeError(opsRes.reason, "加载失败")}`);
    }

    if (metricsRes.status === "fulfilled") {
      setOperationsMetrics(metricsRes.value);
    }
    if (catalogRes.status === "fulfilled") {
      setAssessmentCatalog(catalogRes.value);
    }
    if (staffDirRes.status === "fulfilled") {
      setStaffDirectory(staffDirRes.value.items || []);
    }

    const resItems = resultsRes.status === "fulfilled" ? resultsRes.value.items || [] : [];
    setAssessmentResults(resItems);
    if (resItems.length > 0) {
      const nextId = resItems.some((r) => r.id === selectedAssessmentResultId)
        ? selectedAssessmentResultId
        : resItems[0].id;
      void loadProfilePosition(nextId);
    } else {
      setProfilePosition(null);
    }

    setFallbackTotals({
      goalsActive:
        goalsRes.status === "fulfilled"
          ? (goalsRes.value.items || []).filter((g) => g.status === "active").length
          : 0,
      checkinsTotal:
        checkinsRes.status === "fulfilled"
          ? Number(checkinsRes.value.total ?? checkinsRes.value.count ?? (checkinsRes.value.items || []).length)
          : 0,
      assessmentsTotal:
        resultsRes.status === "fulfilled"
          ? Number(resultsRes.value.total ?? resultsRes.value.count ?? resItems.length)
          : 0,
    });

    if (errors.length) {
      setOverviewNotice(errors.join("；"));
      setOverviewStatus("error");
    } else {
      setOverviewStatus("success");
    }
  }, [canQueryStaffDirectory, loadProfilePosition, selectedAssessmentResultId]);

  const handleGlobalRefresh = useCallback(() => {
    setRefreshSignal((prev) => prev + 1);
    void loadOverviewCore();
    void loadRelationshipDashboard();
    if (isAdminOwner) {
      void loadAssignmentsPanel();
      void loadStaffAccountsPanel(staffQuery, staffRoleFilter, 0, false);
    }
  }, [
    isAdminOwner,
    loadAssignmentsPanel,
    loadOverviewCore,
    loadRelationshipDashboard,
    loadStaffAccountsPanel,
    staffQuery,
    staffRoleFilter,
  ]);

  useEffect(() => {
    void loadOverviewCore();
    void loadRelationshipDashboard("", "");
    if (isAdminOwner) {
      void loadAssignmentsPanel();
      void loadStaffAccountsPanel("", "", 0, false);
    }
    // Initial mount load only; subsequent refreshes triggered via handleGlobalRefresh.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const onRefresh = () => handleGlobalRefresh();
    window.addEventListener(ADMIN_REFRESH_EVENT, onRefresh);
    return () => window.removeEventListener(ADMIN_REFRESH_EVENT, onRefresh);
  }, [handleGlobalRefresh]);

  async function openExportDrawer() {
    setExportDrawerOpen(true);
    setExportDrawerStatus("loading");
    try {
      const data = await api.getExportHistory(20);
      setExportHistory(data);
      setExportDrawerStatus("success");
    } catch {
      setExportDrawerStatus("error");
    }
  }

  async function openHealthDrawer() {
    setHealthDrawerOpen(true);
    setHealthDrawerStatus("loading");
    try {
      const data = await api.getContentHealth();
      setContentHealth(data);
      setHealthDrawerStatus("success");
    } catch {
      setHealthDrawerStatus("error");
    }
  }

  // Relationship Pilot Handlers
  async function handleClaimRelationshipEnrollment(enrollmentId: string) {
    if (relationshipActionBusy) return;
    setRelationshipActionBusy(true);
    setRelationshipMessage("");
    try {
      await api.claimResearchEnrollment(enrollmentId, makeIdempotencyKey("claim-rel"));
      setRelationshipMessageTone("success");
      setRelationshipMessage("已成功认领该亲密关系试点档案，现可撰写备注、生成/修订初筛报告与受控交付。");
      await loadRelationshipDashboard(relationshipQuery, relationshipStatusFilter, enrollmentId);
      if (isAdminOwner) void loadAssignmentsPanel();
    } catch (error) {
      setRelationshipMessageTone("error");
      setRelationshipMessage(formatSafeHomeError(error, "认领档案失败，可能已被其他成员认领。"));
    } finally {
      setRelationshipActionBusy(false);
    }
  }

  async function handleCreateRelationshipReport(enrollmentId: string) {
    if (relationshipActionBusy) return;
    setRelationshipActionBusy(true);
    setRelationshipMessage("");
    try {
      const report = await api.createRelationshipReport(enrollmentId);
      setRelationshipReport(report);
      setRelationshipMessageTone("success");
      setRelationshipMessage("已生成亲密关系初筛报告，请核对四层结构与解读后进行人工确认。");
      await loadRelationshipDashboard(relationshipQuery, relationshipStatusFilter, enrollmentId);
    } catch (error) {
      setRelationshipMessageTone("error");
      setRelationshipMessage(formatSafeHomeError(error, "生成初筛报告失败。"));
    } finally {
      setRelationshipActionBusy(false);
    }
  }

  async function handleUpdateRelationshipReport(reportId: string, draft: RelationshipReportUpdateDraft) {
    setRelationshipActionBusy(true);
    setRelationshipMessage("");
    try {
      const updated = await api.updateRelationshipReport(reportId, draft);
      setRelationshipReport(updated);
      setRelationshipMessageTone("success");
      setRelationshipMessage(`已保存初筛报告修订（当前版本 ${updated.version}）。`);
      if (selectedRelationshipEnrollment) {
        await loadRelationshipEnrollmentDetail(selectedRelationshipEnrollment.id, selectedRelationshipEnrollment);
      }
    } catch (error) {
      setRelationshipMessageTone("error");
      setRelationshipMessage(formatSafeHomeError(error, "保存初筛报告修订失败，可能存在版本冲突，请刷新后重试。"));
      throw error;
    } finally {
      setRelationshipActionBusy(false);
    }
  }

  async function handleDownloadRelationshipReport(reportId: string) {
    setRelationshipActionBusy(true);
    setRelationshipMessage("");
    try {
      const rawJson = await api.downloadRelationshipReportJson(reportId);
      const blob = new Blob([rawJson], { type: "application/json; charset=utf-8" });
      triggerBlobDownload(blob, `relationship-report-${reportId.slice(-8)}.json`);
      setRelationshipMessageTone("success");
      setRelationshipMessage("已下载初筛报告 JSON 归档文件。");
    } catch (error) {
      setRelationshipMessageTone("error");
      setRelationshipMessage(formatSafeHomeError(error, "下载初筛报告失败。"));
    } finally {
      setRelationshipActionBusy(false);
    }
  }

  async function handleConfirmRelationshipReport() {
    if (!relationshipReport || relationshipActionBusy) return;
    setRelationshipActionBusy(true);
    setRelationshipMessage("");
    try {
      const confirmed = await api.confirmRelationshipReport(relationshipReport.id);
      setRelationshipReport(confirmed);
      setRelationshipMessageTone("success");
      setRelationshipMessage("初筛报告已完成人工确认，现可发送至参与者站内消息。");
      if (selectedRelationshipEnrollment) {
        void loadRelationshipDashboard(relationshipQuery, relationshipStatusFilter, selectedRelationshipEnrollment.id);
      }
    } catch (error) {
      setRelationshipMessageTone("error");
      setRelationshipMessage(formatSafeHomeError(error, "人工确认报告失败。"));
    } finally {
      setRelationshipActionBusy(false);
    }
  }

  async function handleSendRelationshipReport() {
    if (!relationshipReport || relationshipActionBusy) return;
    setRelationshipActionBusy(true);
    setRelationshipMessage("");
    try {
      await api.sendRelationshipReport(relationshipReport.id);
      setRelationshipMessageTone("success");
      setRelationshipMessage("初筛报告已发送至参与者站内消息。");
      if (selectedRelationshipEnrollment) {
        await loadRelationshipDashboard(relationshipQuery, relationshipStatusFilter, selectedRelationshipEnrollment.id);
      }
    } catch (error) {
      setRelationshipMessageTone("error");
      setRelationshipMessage(formatSafeHomeError(error, "发送初筛报告失败。"));
    } finally {
      setRelationshipActionBusy(false);
    }
  }

  async function handleCreateRelationshipNote(noteText: string) {
    if (!selectedRelationshipEnrollment) return;
    setRelationshipMessage("");
    try {
      await api.createRelationshipResearchNote(selectedRelationshipEnrollment.id, noteText);
      setRelationshipMessageTone("success");
      setRelationshipMessage("已保存研究者访谈备注。");
      await loadRelationshipEnrollmentDetail(selectedRelationshipEnrollment.id, selectedRelationshipEnrollment);
    } catch (error) {
      setRelationshipMessageTone("error");
      setRelationshipMessage(formatSafeHomeError(error, "保存访谈备注失败。"));
      throw error;
    }
  }

  async function handlePreviewDelivery() {
    if (!selectedRelationshipEnrollment || deliveryBusy) return;
    const content =
      deliveryType === "stage_feedback"
        ? {
            observation: deliveryObservation.trim(),
            evidence: deliveryEvidence.trim(),
            next_step: deliveryNextStep.trim(),
            open_question: deliveryOpenQuestion.trim(),
          }
        : { body: deliveryMessageBody.trim() };

    setDeliveryBusy(true);
    setRelationshipMessage("");
    try {
      let workflow = deliveryWorkflow;
      if (!workflow || !["draft", "previewed"].includes(workflow.status)) {
        workflow = await api.createResearchDelivery(
          {
            enrollment_id: selectedRelationshipEnrollment.id,
            delivery_type: deliveryType,
            title: deliveryTitle.trim() || "阶段性研究反馈",
            content,
          },
          makeIdempotencyKey("deliv-create"),
        );
      } else {
        workflow = await api.saveResearchDelivery(
          workflow.id,
          {
            expected_version: workflow.version,
            title: deliveryTitle.trim() || "阶段性研究反馈",
            content,
          },
          makeIdempotencyKey("deliv-save"),
        );
      }
      const previewed = await api.runResearchDeliveryAction(
        workflow.id,
        "preview",
        workflow.version,
        makeIdempotencyKey("deliv-preview"),
      );
      setDeliveryWorkflow(previewed);
      setRelationshipMessageTone("success");
      setRelationshipMessage("已生成受控交付预览，核对无误后请点击「确认此版本」。");
      const list = await api.listResearchDeliveries(selectedRelationshipEnrollment.id);
      setDeliveryHistory(list.items || []);
    } catch (error) {
      setRelationshipMessageTone("error");
      setRelationshipMessage(formatSafeHomeError(error, "生成交付预览失败。"));
    } finally {
      setDeliveryBusy(false);
    }
  }

  async function handleRunDeliveryStep(action: "confirm" | "send" | "withdraw") {
    if (!deliveryWorkflow || !selectedRelationshipEnrollment || deliveryBusy) return;
    setDeliveryBusy(true);
    setRelationshipMessage("");
    try {
      const updated = await api.runResearchDeliveryAction(
        deliveryWorkflow.id,
        action,
        deliveryWorkflow.version,
        makeIdempotencyKey(`deliv-${action}`),
      );
      setDeliveryWorkflow(updated);
      const actionLabels = { confirm: "已确认该交付版本", send: "已发送到参与者消息", withdraw: "已撤回该次交付并保留历史版本" };
      setRelationshipMessageTone("success");
      setRelationshipMessage(actionLabels[action]);
      const list = await api.listResearchDeliveries(selectedRelationshipEnrollment.id);
      setDeliveryHistory(list.items || []);
    } catch (error) {
      setRelationshipMessageTone("error");
      setRelationshipMessage(formatSafeHomeError(error, "执行受控交付流转失败。"));
    } finally {
      setDeliveryBusy(false);
    }
  }

  // Assignments Handlers (admin)
  async function handleCreateAssignment() {
    if (!assignmentEnrollmentId.trim() || !assignmentActorId.trim() || assignmentBusyId) return;
    setAssignmentBusyId("create");
    setAssignmentMessage("");
    try {
      await api.createResearchAssignment({
        enrollment_id: assignmentEnrollmentId.trim(),
        actor_id: assignmentActorId.trim(),
        assignment_role: assignmentRole,
        idempotency_key: makeIdempotencyKey("assign-create"),
      });
      setAssignmentStatus("success");
      setAssignmentMessage("已完成参与者研究范围分配。");
      setAssignmentEnrollmentId("");
      setAssignmentActorId("");
      await loadAssignmentsPanel();
    } catch (error) {
      setAssignmentStatus("error");
      setAssignmentMessage(formatSafeHomeError(error, "创建参与者分配失败。"));
    } finally {
      setAssignmentBusyId("");
    }
  }

  async function handleRevokeAssignment(item: ResearchScopeAssignment) {
    if (assignmentBusyId) return;
    setAssignmentBusyId(item.id);
    setAssignmentMessage("");
    try {
      await api.updateResearchAssignment(item.id, {
        status: "revoked",
        expected_version: item.version,
        idempotency_key: makeIdempotencyKey("assign-revoke"),
      });
      setAssignmentStatus("success");
      setAssignmentMessage("已撤销该条分配记录。");
      await loadAssignmentsPanel();
    } catch (error) {
      setAssignmentStatus("error");
      setAssignmentMessage(formatSafeHomeError(error, "撤销分配失败。"));
    } finally {
      setAssignmentBusyId("");
    }
  }

  async function handleTransferAssignment(item: ResearchScopeAssignment) {
    const targetActorId = (transferTargets[item.id] || "").trim();
    if (!targetActorId || assignmentBusyId) return;
    setAssignmentBusyId(item.id);
    setAssignmentMessage("");
    try {
      await api.updateResearchAssignment(item.id, {
        action: "transfer",
        target_actor_id: targetActorId,
        expected_version: item.version,
        idempotency_key: makeIdempotencyKey("assign-transfer"),
      });
      setAssignmentStatus("success");
      setAssignmentMessage("已转交参与者负责成员。");
      setTransferTargets((prev) => ({ ...prev, [item.id]: "" }));
      await loadAssignmentsPanel();
    } catch (error) {
      setAssignmentStatus("error");
      setAssignmentMessage(formatSafeHomeError(error, "转交分配失败。"));
    } finally {
      setAssignmentBusyId("");
    }
  }

  async function handleChangeStaffRole(account: StaffAccountItem, nextRole: GrantableStaffRole) {
    if (staffBusyId) return;
    setStaffBusyId(account.id);
    setStaffMessage("");
    try {
      await changeStaffAccountRole(account.id, nextRole);
      setStaffStatus("success");
      setStaffMessage(`已将「${account.nickname || account.id.slice(-6)}」的角色调整为 ${displayActorRole(nextRole)}。`);
      await loadStaffAccountsPanel(staffQuery, staffRoleFilter, 0, false);
      await loadAssignmentsPanel();
    } catch (error) {
      setStaffStatus("error");
      setStaffMessage(formatResearchSyncError(error, "变更成员角色失败。"));
    } finally {
      setStaffBusyId("");
    }
  }

  function jumpToQueue(queue: ResearchQueueType) {
    setExternalQueueRequest({ queue, seq: Date.now() });
    document.getElementById("overview-operations")?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  const backlog = operations?.backlog;
  const activity = operations?.activity_summary;
  const totalBacklog =
    Number(backlog?.stage_feedback || 0) +
    Number(backlog?.supervision || 0) +
    Number(backlog?.risk_review || 0) +
    Number(backlog?.privacy_requests || 0);
  const failedNotifications =
    Number(operations?.notification_deliveries?.failed || 0) +
    Number(operations?.notification_deliveries?.retry_queue || 0);

  const todayDiaries = activity ? activity.today_diaries : 0;
  const todayHighRisk = activity ? activity.today_high_risk : 0;
  const weeklyCheckins = activity ? activity.weekly_checkins : 0;
  const activeGoals = activity ? activity.active_goals : fallbackTotals.goalsActive;
  const enrolledParticipants = activity ? activity.enrolled_participants : participantDirectoryCache.length;
  const totalAssessments = activity ? activity.total_assessments : fallbackTotals.assessmentsTotal;
  const totalCheckins = activity ? activity.total_checkins : fallbackTotals.checkinsTotal;
  const pendingRiskReviews = activity ? activity.pending_risk_reviews : Number(backlog?.risk_review || 0);
  const pendingProfileReviews = activity ? activity.pending_profile_reviews : 0;
  const pendingFeedbackReviews = activity ? activity.pending_feedback_reviews : 0;

  return (
    <section className="dashboardShell" aria-label="研究者与管理工作台总览">
      <header className="dashboardHeader">
        <div>
          <span className="rdRoleTag">
            {displayActorRole(currentUserRole)} /{" "}
            {operations?.scope === "all_participants" ? "全量授权范围" : "已分配参与者范围"}
          </span>
          <h1>研究与运营总览</h1>
          <p className="summary">
            汇聚高优先级待办队列、授权参与者脱敏档案、群体情绪趋势洞察与亲密关系试点全流程，所有敏感读取与处置自动留痕。
          </p>
        </div>
        <div className="dashboardActions">
          <button type="button" className="secondaryButton" onClick={() => void openExportDrawer()}>
            导出记录
          </button>
          <button type="button" className="secondaryButton" onClick={() => void openHealthDrawer()}>
            内容健康
          </button>
          <button
            type="button"
            className="wbTonalBtn"
            disabled={overviewStatus === "loading"}
            onClick={handleGlobalRefresh}
          >
            {overviewStatus === "loading" ? "同步中…" : "刷新总览"}
          </button>
        </div>
      </header>

      {overviewNotice ? (
        <div className="wbToast wbToast--error" role="alert">
          <span>{overviewNotice}</span>
        </div>
      ) : null}

      {/* Row 1: 4 High-Signal Primary KPIs */}
      <section className="wbKpiStrip wbKpiStrip--4" aria-label="核心运营指标">
        <WbKpiCard
          label="待处理队列积压"
          value={totalBacklog}
          meta={`反馈 ${backlog?.stage_feedback ?? 0}，督导 ${backlog?.supervision ?? 0}，风险 ${backlog?.risk_review ?? 0}`}
          badge={totalBacklog > 0 ? "待分诊" : "已清空"}
          tone={totalBacklog > 0 ? "warn" : "teal"}
          onClick={() => document.getElementById("overview-operations")?.scrollIntoView({ behavior: "smooth" })}
        />
        <WbKpiCard
          label="今日情绪记录"
          value={todayDiaries}
          meta={`累计日记 ${activity?.total_diaries ?? 0} 条，按北京时间当日统计`}
          badge={todayHighRisk > 0 ? `高风险 ${todayHighRisk}` : "无新增高风险"}
          tone={todayHighRisk > 0 ? "danger" : "teal"}
          href="/diaries"
        />
        <WbKpiCard
          label="本周练习打卡"
          value={weeklyCheckins}
          meta={`活跃目标 ${activeGoals} 个，累计打卡 ${totalCheckins} 次`}
          tone="teal"
          href="/checkins"
        />
        <WbKpiCard
          label="授权参与者与试点"
          value={enrolledParticipants}
          meta={`亲密关系试点 ${relationshipTotal} 份，累计测评 ${totalAssessments} 次`}
          badge={relationshipTotal > 0 ? `试点 ${relationshipTotal}` : undefined}
          tone="default"
          onClick={() => {
            setActiveTopicTab("relationship");
            document.getElementById("overview-topic-tabs")?.scrollIntoView({ behavior: "smooth" });
          }}
        />
      </section>

      {/* Row 2: Compact Review & System Pulse Strip */}
      <section className="wbPulseGrid" aria-label="复核与运行脉冲">
        <a className="wbPulseCard" href="/reviews">
          <span className="wbPulseLabel">
            <span className={`wbDot ${pendingRiskReviews > 0 ? "wbDot--high" : "wbDot--ok"}`} aria-hidden="true" />
            待人工风险复核
          </span>
          <strong className="wbTabular">{pendingRiskReviews}</strong>
        </a>
        <a className="wbPulseCard" href="/profiles">
          <span className="wbPulseLabel">
            <span className={`wbDot ${pendingProfileReviews > 0 ? "wbDot--medium" : "wbDot--ok"}`} aria-hidden="true" />
            待复核学生画像
          </span>
          <strong className="wbTabular">{pendingProfileReviews}</strong>
        </a>
        <a className="wbPulseCard" href="/supervision">
          <span className="wbPulseLabel">
            <span className={`wbDot ${(backlog?.supervision || 0) > 0 ? "wbDot--medium" : "wbDot--ok"}`} aria-hidden="true" />
            督导支持待响应
          </span>
          <strong className="wbTabular">{backlog?.supervision ?? 0}</strong>
        </a>
        <a className="wbPulseCard" href="/feedback">
          <span className="wbPulseLabel">
            <span className={`wbDot ${pendingFeedbackReviews > 0 ? "wbDot--medium" : "wbDot--ok"}`} aria-hidden="true" />
            反馈不适待复核
          </span>
          <strong className="wbTabular">{pendingFeedbackReviews}</strong>
        </a>
        {operations?.privacy_management_available ? (
          <a className="wbPulseCard" href="/privacy-requests">
            <span className="wbPulseLabel">
              <span className={`wbDot ${(backlog?.privacy_requests || 0) > 0 ? "wbDot--high" : "wbDot--ok"}`} aria-hidden="true" />
              待处理隐私申请
            </span>
            <strong className="wbTabular">{backlog?.privacy_requests ?? 0}</strong>
          </a>
        ) : (
          <button type="button" className="wbPulseCard" onClick={() => void openHealthDrawer()}>
            <span className="wbPulseLabel">
              <span className="wbDot wbDot--ok" aria-hidden="true" />
              内容资产健康
            </span>
            <strong className="wbTabular">
              {contentHealth ? (contentHealth.ok ? "正常" : `异常 ${contentHealth.missing_count + contentHealth.invalid_model_count}`) : "查看"}
            </strong>
          </button>
        )}
        <button
          type="button"
          className="wbPulseCard"
          onClick={() => jumpToQueue("notification_failed")}
        >
          <span className="wbPulseLabel">
            <span className={`wbDot ${failedNotifications > 0 ? "wbDot--high" : "wbDot--ok"}`} aria-hidden="true" />
            通知投递异常
          </span>
          <strong className="wbTabular">{failedNotifications}</strong>
        </button>
      </section>

      {/* Module 1: Operations & Work-Item Queue */}
      <ResearchOperationsDeck
        operations={operations}
        operationsMetrics={operationsMetrics}
        staffDirectory={staffDirectory}
        currentUserId={currentUserId}
        currentUserRole={currentUserRole}
        participantLabelById={participantLabelById}
        refreshSignal={refreshSignal}
        onAfterMutation={() => void loadOverviewCore()}
        externalQueueRequest={externalQueueRequest}
      />

      {/* Module 2: Participant Research Dossier Matrix */}
      <ResearchParticipantDossier
        assessmentCatalog={assessmentCatalog}
        refreshSignal={refreshSignal}
        searchInputRef={participantSearchRef}
        onParticipantsLoaded={setParticipantDirectoryCache}
      />

      {/* Module 3: Group Insights */}
      <ResearchGroupInsightsPanel refreshSignal={refreshSignal} />

      {/* Module 4: Topic Tabs (Profile Position / Relationship Pilot / Assignments / Staff) */}
      <ResearchDashboardTopicTabs
        isAdminOwner={isAdminOwner}
        activeTab={activeTopicTab}
        onSelectTab={setActiveTopicTab}
        assessmentResults={assessmentResults}
        selectedAssessmentResultId={selectedAssessmentResultId}
        profilePosition={profilePosition}
        onSelectAssessmentResult={(id) => void loadProfilePosition(id)}
        relationshipEnrollments={relationshipEnrollments}
        relationshipTotal={relationshipTotal}
        relationshipQuery={relationshipQuery}
        relationshipStatusFilter={relationshipStatusFilter}
        relationshipLoading={relationshipLoading}
        relationshipActionBusy={relationshipActionBusy}
        relationshipMessage={relationshipMessage}
        relationshipMessageTone={relationshipMessageTone}
        selectedRelationshipEnrollment={selectedRelationshipEnrollment}
        relationshipReport={relationshipReport}
        deliveryHistory={deliveryHistory}
        participantLabelById={participantLabelById}
        onRelationshipQueryChange={setRelationshipQuery}
        onRelationshipStatusFilterChange={(status) => {
          setRelationshipStatusFilter(status);
          void loadRelationshipDashboard(relationshipQuery, status);
        }}
        onRefreshRelationshipPilot={() => void loadRelationshipDashboard(relationshipQuery, relationshipStatusFilter)}
        onSelectRelationshipEnrollment={(id) => {
          const matched = relationshipEnrollments.find((item) => item.id === id);
          void loadRelationshipEnrollmentDetail(id, matched);
        }}
        onClaimRelationshipEnrollment={handleClaimRelationshipEnrollment}
        onCreateRelationshipReport={handleCreateRelationshipReport}
        onUpdateRelationshipReport={handleUpdateRelationshipReport}
        onDownloadRelationshipReport={handleDownloadRelationshipReport}
        onConfirmRelationshipReport={() => void handleConfirmRelationshipReport()}
        onSendRelationshipReport={() => void handleSendRelationshipReport()}
        onCreateRelationshipNote={handleCreateRelationshipNote}
        onSelectHistoricalDelivery={(wf) => setDeliveryWorkflow(wf)}
        deliveryType={deliveryType}
        deliveryTitle={deliveryTitle}
        deliveryObservation={deliveryObservation}
        deliveryEvidence={deliveryEvidence}
        deliveryNextStep={deliveryNextStep}
        deliveryOpenQuestion={deliveryOpenQuestion}
        deliveryMessageBody={deliveryMessageBody}
        deliveryWorkflow={deliveryWorkflow}
        deliveryBusy={deliveryBusy}
        onDeliveryTypeChange={setDeliveryType}
        onDeliveryTitleChange={setDeliveryTitle}
        onDeliveryObservationChange={setDeliveryObservation}
        onDeliveryEvidenceChange={setDeliveryEvidence}
        onDeliveryNextStepChange={setDeliveryNextStep}
        onDeliveryOpenQuestionChange={setDeliveryOpenQuestion}
        onDeliveryMessageBodyChange={setDeliveryMessageBody}
        onPreviewDelivery={() => void handlePreviewDelivery()}
        onRunDeliveryStep={(step) => void handleRunDeliveryStep(step)}
        assignments={assignments}
        authorizedParticipants={authorizedParticipants}
        assignableStaff={assignableStaff}
        assignmentStatus={assignmentStatus}
        assignmentMessage={assignmentMessage}
        assignmentBusyId={assignmentBusyId}
        assignmentEnrollmentId={assignmentEnrollmentId}
        assignmentRole={assignmentRole}
        assignmentActorId={assignmentActorId}
        transferTargets={transferTargets}
        onRefreshAssignments={() => void loadAssignmentsPanel()}
        onAssignmentEnrollmentChange={setAssignmentEnrollmentId}
        onAssignmentRoleChange={(role) => {
          setAssignmentRole(role);
          setAssignmentActorId("");
        }}
        onAssignmentActorChange={setAssignmentActorId}
        onTransferTargetChange={(id, value) => setTransferTargets((prev) => ({ ...prev, [id]: value }))}
        onCreateAssignment={() => void handleCreateAssignment()}
        onRevokeAssignment={(item) => void handleRevokeAssignment(item)}
        onTransferAssignment={(item) => void handleTransferAssignment(item)}
        staffQuery={staffQuery}
        staffRoleFilter={staffRoleFilter}
        staffAccounts={staffAccounts}
        staffTotal={staffTotal}
        staffStatus={staffStatus}
        staffMessage={staffMessage}
        staffBusyId={staffBusyId}
        onStaffQueryChange={setStaffQuery}
        onStaffSearch={() => void loadStaffAccountsPanel(staffQuery, staffRoleFilter, 0, false)}
        onStaffSelectRoleFilter={(role) => {
          setStaffRoleFilter(role);
          void loadStaffAccountsPanel(staffQuery, role, 0, false);
        }}
        onStaffLoadMore={() => void loadStaffAccountsPanel(staffQuery, staffRoleFilter, staffAccounts.length, true)}
        onStaffChangeRole={(acc, role) => void handleChangeStaffRole(acc, role)}
      />

      {/* Slide-Over Drawer 1: Export History */}
      <WbInspectorDrawer
        open={exportDrawerOpen}
        title="近期研究导出审计记录"
        subtitle="每次数据导出均写入不可篡改审计日志，包含导出类型、行数与时间。"
        onClose={() => setExportDrawerOpen(false)}
        footer={
          <a className="wbTonalBtn" href="/export">
            前往完整数据导出台
          </a>
        }
        width="lg"
      >
        {exportDrawerStatus === "loading" && !exportHistory ? (
          <div className="emptyState">正在读取近期导出记录…</div>
        ) : exportHistory && exportHistory.items.length > 0 ? (
          <div className="wbDrawerStack">
            <div className="wbPillGroup">
              <span className="wbPill wbPill--teal wbTabular">总计 {exportHistory.total_count} 次导出</span>
              {exportHistory.latest_at ? (
                <span className="wbPill wbPill--neutral wbTabular">最近导出 {formatTime(exportHistory.latest_at)}</span>
              ) : null}
            </div>
            <table className="rdExportTable">
              <thead>
                <tr>
                  <th>时间</th>
                  <th>导出类型</th>
                  <th>操作角色</th>
                  <th>行数</th>
                </tr>
              </thead>
              <tbody>
                {exportHistory.items.map((item) => (
                  <tr key={item.id}>
                    <td className="wbTabular">{formatTime(item.created_at)}</td>
                    <td>{EXPORT_TYPE_LABELS[item.export_type] || item.export_type}</td>
                    <td>{displayActorRole(item.actor_role)}</td>
                    <td className="wbTabular">{item.row_count}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="emptyState">当前授权范围内暂无历史导出记录。</div>
        )}
      </WbInspectorDrawer>

      {/* Slide-Over Drawer 2: Content Health */}
      <WbInspectorDrawer
        open={healthDrawerOpen}
        title="内容资产与模型完整性巡检"
        subtitle="实时核对题库、量表目录、训练卡库及评估模型配置文件版本与可用性。"
        onClose={() => setHealthDrawerOpen(false)}
        footer={
          <a className="wbTonalBtn" href="/content/review">
            前往内容审核总览
          </a>
        }
      >
        {healthDrawerStatus === "loading" && !contentHealth ? (
          <div className="emptyState">正在核验内容与模型资产…</div>
        ) : contentHealth ? (
          <div className="wbDrawerStack">
            <div className="wbPillGroup">
              <span className={`wbPill ${contentHealth.ok ? "wbPill--teal" : "wbPill--danger"}`}>
                {contentHealth.ok ? "全部校验通过" : "发现异常项"}
              </span>
              <span className="wbPill wbPill--neutral wbTabular">
                缺失文件 {contentHealth.missing_count}
              </span>
              <span className="wbPill wbPill--neutral wbTabular">
                无效模型 {contentHealth.invalid_model_count}
              </span>
            </div>
            {contentHealth.missing_files.length > 0 ? (
              <div className="wbToast wbToast--error">
                <span>缺失文件：{contentHealth.missing_files.join("、")}</span>
              </div>
            ) : null}
            {contentHealth.invalid_models.length > 0 ? (
              <div className="wbToast wbToast--error">
                <span>异常模型：{contentHealth.invalid_models.join("、")}</span>
              </div>
            ) : null}
            <div className="wbSoftBand">
              <h3 className="wbDetailSubTitle">已加载内容版本</h3>
              <table className="rdExportTable">
                <thead>
                  <tr>
                    <th>资产文件</th>
                    <th>当前版本</th>
                  </tr>
                </thead>
                <tbody>
                  {Object.entries(contentHealth.content_versions || {}).map(([file, ver]) => (
                    <tr key={file}>
                      <td>{CONTENT_FILE_LABELS[file] || file}</td>
                      <td className="wbMono">{ver}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        ) : (
          <div className="emptyState">暂时无法获取内容资产巡检结果。</div>
        )}
      </WbInspectorDrawer>
    </section>
  );
}
