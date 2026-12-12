// Author: Antigravity | Date: 2026-12-12 | Tool created by Antigravity
import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import {
  WbInspectorDrawer,
  WbPaginationBar,
  WbSegmentedTabs,
  type WbSegmentedOption,
} from "./WorkbenchPrimitives";
import {
  formatSafeHomeError,
  SafeHomeApiClient,
  type ResearchParticipantDossier as ParticipantDossierData,
  type ResearchParticipantModuleKey,
  type ResearchParticipantModulePage,
  type ResearchParticipantSummary,
} from "../../services/safehomeApi";
import {
  formatResearchSyncError,
  getParticipantAssessmentDetail,
  listParticipantAssessmentInvitations,
  sendParticipantAssessmentInvitation,
  withdrawParticipantAssessmentInvitation,
  type AssessmentInvitationItem,
  type ParticipantAssessmentDetail,
  type ResearchAssessmentCatalogItem,
} from "../../services/domains/researchSyncApi";
import { displayActorRole, displayStatus } from "../../utils/displayLabels";

type LoadStatus = "idle" | "loading" | "success" | "error";

const api = new SafeHomeApiClient();
const DIRECTORY_PAGE_SIZE = 15;
const MODULE_PAGE_SIZE = 20;

const INVITATION_STATE_LABELS: Record<string, string> = {
  sent: "未读",
  read: "已读，尚未填写",
  completed: "已填写",
  withdrawn: "已撤回",
};

const MODULE_STATUS_HINTS: Partial<Record<ResearchParticipantModuleKey, ReadonlyArray<{ value: string; label: string }>>> = {
  diaries: [
    { value: "", label: "全部风险" },
    { value: "high", label: "高风险" },
    { value: "medium", label: "中风险" },
    { value: "low", label: "低风险" },
  ],
  human_support: [
    { value: "", label: "全部状态" },
    { value: "pending", label: "待响应" },
    { value: "replied", label: "已回复" },
    { value: "closed", label: "已结案" },
  ],
  messages: [
    { value: "", label: "全部消息" },
    { value: "unread", label: "未读" },
    { value: "read", label: "已读" },
  ],
};

function formatTime(value?: unknown): string {
  if (typeof value !== "string" || !value.trim()) return "未记录";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString("zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function asText(value: unknown, fallback = "—"): string {
  if (value === null || value === undefined) return fallback;
  if (typeof value === "string") return value.trim() || fallback;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (Array.isArray(value)) {
    const parts = value
      .map((item) => {
        if (typeof item === "string" || typeof item === "number") return String(item);
        if (item && typeof item === "object") {
          const obj = item as Record<string, unknown>;
          return String(obj.label || obj.name || obj.scene || obj.emotion || obj.title || "").trim();
        }
        return "";
      })
      .filter(Boolean);
    return parts.length ? parts.join("、") : fallback;
  }
  return fallback;
}

function riskTone(risk?: unknown): "danger" | "warn" | "teal" | "neutral" {
  const val = String(risk || "").toLowerCase();
  if (val === "high") return "danger";
  if (val === "medium") return "warn";
  if (val === "low") return "teal";
  return "neutral";
}

function invitationTone(state: string): "teal" | "warn" | "neutral" {
  if (state === "completed") return "teal";
  if (state === "read" || state === "sent") return "warn";
  return "neutral";
}

export interface ResearchParticipantDossierProps {
  assessmentCatalog: ResearchAssessmentCatalogItem[];
  refreshSignal: number;
  searchInputRef?: RefObject<HTMLInputElement | null>;
  onParticipantsLoaded?: (items: ResearchParticipantSummary[]) => void;
}

export function ResearchParticipantDossier({
  assessmentCatalog,
  refreshSignal,
  searchInputRef,
  onParticipantsLoaded,
}: ResearchParticipantDossierProps) {
  const [searchDraft, setSearchDraft] = useState("");
  const [appliedQuery, setAppliedQuery] = useState("");
  const [worksheetFilter, setWorksheetFilter] = useState("");
  const [directoryPage, setDirectoryPage] = useState(1);
  const [directoryTotal, setDirectoryTotal] = useState(0);
  const [directoryHasMore, setDirectoryHasMore] = useState(false);
  const [directoryScope, setDirectoryScope] = useState<"assigned_participants" | "all_participants">("assigned_participants");
  const [participants, setParticipants] = useState<ResearchParticipantSummary[]>([]);
  const [directoryStatus, setDirectoryStatus] = useState<LoadStatus>("idle");
  const [directoryError, setDirectoryError] = useState("");

  const [selectedUserId, setSelectedUserId] = useState("");
  const [dossier, setDossier] = useState<ParticipantDossierData | null>(null);
  const [dossierStatus, setDossierStatus] = useState<LoadStatus>("idle");
  const [dossierError, setDossierError] = useState("");

  const [activeModule, setActiveModule] = useState<ResearchParticipantModuleKey>("assessments");
  const [modulePage, setModulePage] = useState(1);
  const [moduleDateFrom, setModuleDateFrom] = useState("");
  const [moduleDateTo, setModuleDateTo] = useState("");
  const [moduleStatusFilter, setModuleStatusFilter] = useState("");
  const [moduleData, setModuleData] = useState<ResearchParticipantModulePage | null>(null);
  const [moduleStatus, setModuleStatus] = useState<LoadStatus>("idle");
  const [moduleError, setModuleError] = useState("");

  const [invitations, setInvitations] = useState<AssessmentInvitationItem[]>([]);
  const [invitationsStatus, setInvitationsStatus] = useState<LoadStatus>("idle");
  const [selectedInviteWorksheetId, setSelectedInviteWorksheetId] = useState("");
  const [inviteBusy, setInviteBusy] = useState(false);
  const [inviteBanner, setInviteBanner] = useState<{ tone: "success" | "error"; text: string } | null>(null);
  const [confirmWithdrawId, setConfirmWithdrawId] = useState("");
  const [withdrawReason, setWithdrawReason] = useState("");
  const [withdrawBusyId, setWithdrawBusyId] = useState("");

  const [assessmentDrawerOpen, setAssessmentDrawerOpen] = useState(false);
  const [assessmentDetail, setAssessmentDetail] = useState<ParticipantAssessmentDetail | null>(null);
  const [assessmentDetailStatus, setAssessmentDetailStatus] = useState<LoadStatus>("idle");
  const [assessmentDetailError, setAssessmentDetailError] = useState("");

  const selectedUserIdRef = useRef("");
  const directorySeqRef = useRef(0);
  const dossierSeqRef = useRef(0);
  const moduleSeqRef = useRef(0);
  const invSeqRef = useRef(0);
  const detailSeqRef = useRef(0);

  useEffect(() => {
    if (!selectedInviteWorksheetId && assessmentCatalog.length > 0) {
      setSelectedInviteWorksheetId(assessmentCatalog[0].id);
    }
  }, [assessmentCatalog, selectedInviteWorksheetId]);

  const loadDirectory = useCallback(
    async (q: string, worksheetId: string, page: number) => {
      const seq = ++directorySeqRef.current;
      setDirectoryStatus("loading");
      setDirectoryError("");
      try {
        const res = await api.listResearchParticipants({
          q: q.trim() || undefined,
          worksheet_id: worksheetId || undefined,
          page,
          page_size: DIRECTORY_PAGE_SIZE,
        });
        if (seq !== directorySeqRef.current) return;
        setParticipants(res.items || []);
        setDirectoryTotal(Number(res.total ?? res.count ?? 0));
        setDirectoryHasMore(Boolean(res.has_more));
        setDirectoryScope(res.scope || "assigned_participants");
        setDirectoryStatus("success");
        onParticipantsLoaded?.(res.items || []);
      } catch (error) {
        if (seq !== directorySeqRef.current) return;
        setDirectoryStatus("error");
        setDirectoryError(formatSafeHomeError(error, "读取参与者目录失败，请稍后重试。"));
      }
    },
    [onParticipantsLoaded],
  );

  useEffect(() => {
    void loadDirectory(appliedQuery, worksheetFilter, directoryPage);
  }, [appliedQuery, worksheetFilter, directoryPage, refreshSignal, loadDirectory]);

  const loadModuleRecords = useCallback(
    async (
      userId: string,
      moduleKey: ResearchParticipantModuleKey,
      page: number,
      dateFrom: string,
      dateTo: string,
      statusVal: string,
    ) => {
      if (!userId) return;
      const seq = ++moduleSeqRef.current;
      setModuleStatus("loading");
      setModuleError("");
      try {
        const res = await api.getResearchParticipantModule(userId, moduleKey, {
          page,
          page_size: MODULE_PAGE_SIZE,
          date_from: dateFrom || undefined,
          date_to: dateTo || undefined,
          status: statusVal || undefined,
        });
        if (seq !== moduleSeqRef.current || selectedUserIdRef.current !== userId) return;
        setModuleData(res);
        setModuleStatus("success");
      } catch (error) {
        if (seq !== moduleSeqRef.current || selectedUserIdRef.current !== userId) return;
        setModuleData(null);
        setModuleStatus("error");
        setModuleError(formatSafeHomeError(error, "读取该模块记录失败。"));
      }
    },
    [],
  );

  const loadInvitations = useCallback(async (userId: string) => {
    if (!userId) return;
    const seq = ++invSeqRef.current;
    setInvitationsStatus("loading");
    try {
      const list = await listParticipantAssessmentInvitations(userId);
      if (seq !== invSeqRef.current || selectedUserIdRef.current !== userId) return;
      setInvitations(list);
      setInvitationsStatus("success");
    } catch {
      if (seq !== invSeqRef.current || selectedUserIdRef.current !== userId) return;
      setInvitations([]);
      setInvitationsStatus("error");
    }
  }, []);

  const selectParticipant = useCallback(
    async (userId: string) => {
      const seq = ++dossierSeqRef.current;
      selectedUserIdRef.current = userId;
      setSelectedUserId(userId);
      // Immediately clear previous participant sensitive state to prevent cross-participant flicker/leakage.
      setDossier(null);
      setDossierError("");
      setModuleData(null);
      setModuleError("");
      setInvitations([]);
      setInviteBanner(null);
      setConfirmWithdrawId("");
      setWithdrawReason("");
      setAssessmentDetail(null);
      setAssessmentDrawerOpen(false);
      setModulePage(1);
      setModuleDateFrom("");
      setModuleDateTo("");
      setModuleStatusFilter("");

      if (!userId) {
        setDossierStatus("idle");
        return;
      }

      setDossierStatus("loading");
      void loadInvitations(userId);

      try {
        const nextDossier = await api.getResearchParticipant(userId);
        if (seq !== dossierSeqRef.current || selectedUserIdRef.current !== userId) return;
        setDossier(nextDossier);
        setDossierStatus("success");

        const firstWithData =
          nextDossier.modules.find((m) => m.count > 0)?.key ||
          nextDossier.modules[0]?.key ||
          "assessments";
        setActiveModule(firstWithData);
        void loadModuleRecords(userId, firstWithData, 1, "", "", "");
      } catch (error) {
        if (seq !== dossierSeqRef.current || selectedUserIdRef.current !== userId) return;
        setDossierStatus("error");
        setDossierError(formatSafeHomeError(error, "读取参与者脱敏档案失败。"));
      }
    },
    [loadInvitations, loadModuleRecords],
  );

  const openAssessmentDetail = useCallback(async (userId: string, resultId: string) => {
    if (!userId || !resultId) return;
    const seq = ++detailSeqRef.current;
    setAssessmentDrawerOpen(true);
    setAssessmentDetail(null);
    setAssessmentDetailError("");
    setAssessmentDetailStatus("loading");
    try {
      const res = await getParticipantAssessmentDetail(userId, resultId);
      if (seq !== detailSeqRef.current || selectedUserIdRef.current !== userId) return;
      setAssessmentDetail(res);
      setAssessmentDetailStatus("success");
    } catch (error) {
      if (seq !== detailSeqRef.current || selectedUserIdRef.current !== userId) return;
      setAssessmentDetailStatus("error");
      setAssessmentDetailError(formatResearchSyncError(error, "无法读取该次测评逐题明细。"));
    }
  }, []);

  async function handleSendInvitation() {
    if (!selectedUserId || !selectedInviteWorksheetId || inviteBusy) return;
    setInviteBusy(true);
    setInviteBanner(null);
    try {
      await sendParticipantAssessmentInvitation(selectedUserId, selectedInviteWorksheetId);
      setInviteBanner({ tone: "success", text: "已向该参与者发送定向量表邀请，并同步写入站内消息。" });
      await loadInvitations(selectedUserId);
    } catch (error) {
      setInviteBanner({ tone: "error", text: formatResearchSyncError(error, "发送定向量表邀请失败。") });
    } finally {
      setInviteBusy(false);
    }
  }

  async function handleConfirmWithdraw(invitationId: string) {
    if (!selectedUserId || !invitationId || withdrawBusyId) return;
    setWithdrawBusyId(invitationId);
    setInviteBanner(null);
    try {
      await withdrawParticipantAssessmentInvitation(selectedUserId, invitationId, withdrawReason);
      setConfirmWithdrawId("");
      setWithdrawReason("");
      setInviteBanner({ tone: "success", text: "已撤回该定向量表邀请并记录审计日志。" });
      await loadInvitations(selectedUserId);
    } catch (error) {
      setInviteBanner({ tone: "error", text: formatResearchSyncError(error, "撤回邀请失败，请刷新状态后重试。") });
    } finally {
      setWithdrawBusyId("");
    }
  }

  const moduleTabOptions = useMemo<WbSegmentedOption<ResearchParticipantModuleKey>[]>(() => {
    if (!dossier) return [];
    return dossier.modules.map((mod) => ({
      value: mod.key,
      label: mod.label,
      count: mod.count,
    }));
  }, [dossier]);

  const statusFilterHints = MODULE_STATUS_HINTS[activeModule];

  function renderModuleCard(record: Record<string, unknown>, idx: number) {
    const recordId = String(record.id || record.result_id || record.diary_id || `${activeModule}-${idx}`);
    const createdAt = formatTime(record.created_at || record.recorded_at || record.updated_at || record.week_start);

    if (activeModule === "assessments") {
      const resultId = String(record.id || record.result_id || "");
      return (
        <article className="dossierRecord wbDossierCard" key={recordId}>
          <div className="wbDossierCardHead">
            <div>
              <strong>{asText(record.worksheet_title || record.worksheet_id, "测评记录")}</strong>
              <span className="wbMutedInline wbTabular"> / {createdAt}</span>
            </div>
            <div className="wbPillGroup">
              {record.total_score !== null && record.total_score !== undefined ? (
                <span className="wbPill wbPill--teal wbTabular">总分 {String(record.total_score)}</span>
              ) : null}
              {record.risk_level ? (
                <span className={`wbPill wbPill--${riskTone(record.risk_level)}`}>{displayStatus(String(record.risk_level))}</span>
              ) : null}
              {resultId ? (
                <button
                  type="button"
                  className="wbTonalBtn"
                  onClick={() => void openAssessmentDetail(selectedUserId, resultId)}
                >
                  查看逐题明细
                </button>
              ) : null}
            </div>
          </div>
          {record.result_summary ? <p className="wbDossierBodyText">{asText(record.result_summary)}</p> : null}
        </article>
      );
    }

    if (activeModule === "measurements") {
      return (
        <article className="dossierRecord wbDossierCard" key={recordId}>
          <div className="wbDossierCardHead">
            <strong>情绪温度计记录</strong>
            <div className="wbPillGroup">
              {record.intensity_level !== undefined && record.intensity_level !== null ? (
                <span className="wbPill wbPill--warn wbTabular">强度 {String(record.intensity_level)} / 10</span>
              ) : null}
              <span className="wbMutedInline wbTabular">{createdAt}</span>
            </div>
          </div>
          <div className="wbKvInlineGrid">
            <span>情绪标签：{asText(record.emotion_labels || record.primary_emotion || record.emotion)}</span>
            <span>触发场景：{asText(record.scene)}</span>
          </div>
          {record.brief_text || record.note ? (
            <p className="wbDossierBodyText">{asText(record.brief_text || record.note)}</p>
          ) : null}
        </article>
      );
    }

    if (activeModule === "diaries") {
      return (
        <article className="dossierRecord wbDossierCard" key={recordId}>
          <div className="wbDossierCardHead">
            <div>
              <strong>{asText(record.scene, "情绪日记")}</strong>
              <span className="wbMutedInline wbTabular"> / {createdAt}</span>
            </div>
            <div className="wbPillGroup">
              {record.intensity !== undefined && record.intensity !== null ? (
                <span className="wbPill wbPill--neutral wbTabular">强度 {String(record.intensity)}</span>
              ) : null}
              {record.risk_level ? (
                <span className={`wbPill wbPill--${riskTone(record.risk_level)}`}>{displayStatus(String(record.risk_level))}</span>
              ) : null}
            </div>
          </div>
          <div className="wbKvInlineGrid">
            <span>情绪：{asText(record.emotion_tags || record.emotions || record.emotion)}</span>
            {record.child_emotion ? <span>孩子情绪：{asText(record.child_emotion)}</span> : null}
          </div>
          {record.event ? <p className="wbDossierBodyText"><strong>事件：</strong>{asText(record.event)}</p> : null}
          {record.automatic_thought ? (
            <p className="wbDossierBodyText"><strong>想法：</strong>{asText(record.automatic_thought)}</p>
          ) : null}
          {record.action_taken || record.body_feeling ? (
            <p className="wbDossierMetaText">
              {record.body_feeling ? `身体感受：${asText(record.body_feeling)}　` : ""}
              {record.action_taken ? `当时行动：${asText(record.action_taken)}` : ""}
            </p>
          ) : null}
        </article>
      );
    }

    if (activeModule === "training") {
      const before = typeof record.emotion_before === "number" ? record.emotion_before : null;
      const after = typeof record.emotion_after === "number" ? record.emotion_after : null;
      const delta = before !== null && after !== null ? after - before : null;
      return (
        <article className="dossierRecord wbDossierCard" key={recordId}>
          <div className="wbDossierCardHead">
            <div>
              <strong>{asText(record.card_title || record.card_id, "训练卡练习")}</strong>
              {record.card_id ? <span className="wbMono wbMutedInline"> ({String(record.card_id)})</span> : null}
            </div>
            <div className="wbPillGroup">
              <span className={`wbPill ${record.completed ? "wbPill--teal" : "wbPill--neutral"}`}>
                {record.completed ? "已完成" : "未完成"}
              </span>
              {delta !== null ? (
                <span className={`wbPill wbTabular ${delta <= 0 ? "wbPill--teal" : "wbPill--warn"}`}>
                  情绪 {before} → {after}（{delta > 0 ? `+${delta}` : delta}）
                </span>
              ) : null}
              <span className="wbMutedInline wbTabular">{createdAt}</span>
            </div>
          </div>
          {record.note || record.reflection ? (
            <p className="wbDossierBodyText">{asText(record.note || record.reflection)}</p>
          ) : null}
        </article>
      );
    }

    if (activeModule === "stage_reports") {
      return (
        <article className="dossierRecord wbDossierCard" key={recordId}>
          <div className="wbDossierCardHead">
            <strong>
              周报 {asText(record.week_start, "")} ~ {asText(record.week_end, "")}
            </strong>
            <span className="wbMutedInline wbTabular">{createdAt}</span>
          </div>
          <div className="wbKvInlineGrid">
            <span>高频场景：{asText(record.frequent_scenes)}</span>
            <span>高频情绪：{asText(record.frequent_emotions)}</span>
            <span>完成练习卡：{Array.isArray(record.completed_cards) ? `${record.completed_cards.length} 张` : asText(record.completed_cards)}</span>
          </div>
          {record.next_week_suggestion ? (
            <p className="wbDossierBodyText"><strong>下周建议：</strong>{asText(record.next_week_suggestion)}</p>
          ) : null}
        </article>
      );
    }

    if (activeModule === "relationship_pilot") {
      return (
        <article className="dossierRecord wbDossierCard" key={recordId}>
          <div className="wbDossierCardHead">
            <strong>{asText(record.profile_name || record.worksheet_id, "亲密关系试点档案")}</strong>
            <div className="wbPillGroup">
              {record.status ? <span className="wbPill wbPill--teal">{displayStatus(String(record.status))}</span> : null}
              {record.review_status ? <span className="wbPill wbPill--neutral">{displayStatus(String(record.review_status))}</span> : null}
              <span className="wbMutedInline wbTabular">{createdAt}</span>
            </div>
          </div>
          <div className="wbKvInlineGrid">
            <span>报名编号：<span className="wbMono">{String(record.id || "").slice(-8)}</span></span>
            {record.report_status ? <span>报告状态：{displayStatus(String(record.report_status))}</span> : null}
          </div>
          {record.profile_description ? <p className="wbDossierBodyText">{asText(record.profile_description)}</p> : null}
        </article>
      );
    }

    if (activeModule === "project_tests") {
      const taskLabel = record.task_type === "relationship_drawing" ? "关系绘画" : record.task_type === "sentence_completion" ? "句子补全" : asText(record.task_type, "线上任务");
      return (
        <article className="dossierRecord wbDossierCard" key={recordId}>
          <div className="wbDossierCardHead">
            <strong>{taskLabel}</strong>
            <div className="wbPillGroup">
              {record.review_status ? <span className="wbPill wbPill--neutral">{displayStatus(String(record.review_status))}</span> : null}
              {record.risk_level ? <span className={`wbPill wbPill--${riskTone(record.risk_level)}`}>{displayStatus(String(record.risk_level))}</span> : null}
              <span className="wbMutedInline wbTabular">{createdAt}</span>
            </div>
          </div>
          {record.narration ? <p className="wbDossierBodyText">{asText(record.narration)}</p> : null}
        </article>
      );
    }

    if (activeModule === "messages") {
      return (
        <article className="dossierRecord wbDossierCard" key={recordId}>
          <div className="wbDossierCardHead">
            <strong>{asText(record.title, "站内消息")}</strong>
            <div className="wbPillGroup">
              {record.message_type ? <span className="wbPill wbPill--neutral">{displayStatus(String(record.message_type))}</span> : null}
              {record.status ? <span className={`wbPill ${record.status === "read" ? "wbPill--teal" : "wbPill--warn"}`}>{displayStatus(String(record.status))}</span> : null}
              <span className="wbMutedInline wbTabular">{createdAt}</span>
            </div>
          </div>
          {record.body ? <p className="wbDossierBodyText">{asText(record.body)}</p> : null}
        </article>
      );
    }

    if (activeModule === "human_support") {
      return (
        <article className="dossierRecord wbDossierCard" key={recordId}>
          <div className="wbDossierCardHead">
            <strong>人工督导申请</strong>
            <div className="wbPillGroup">
              {record.status ? <span className="wbPill wbPill--teal">{displayStatus(String(record.status))}</span> : null}
              {record.risk_level ? <span className={`wbPill wbPill--${riskTone(record.risk_level)}`}>{displayStatus(String(record.risk_level))}</span> : null}
              <span className="wbMutedInline wbTabular">{createdAt}</span>
            </div>
          </div>
          {record.reason || record.summary ? <p className="wbDossierBodyText">{asText(record.reason || record.summary)}</p> : null}
          {record.supervisor_reply ? (
            <p className="wbDossierMetaText"><strong>督导回复：</strong>{asText(record.supervisor_reply)}</p>
          ) : null}
        </article>
      );
    }

    if (activeModule === "exploratory_analysis") {
      const affect = (record.affect || {}) as Record<string, unknown>;
      const network = (record.interaction_network || {}) as Record<string, unknown>;
      const netSummary = (network.summary || {}) as Record<string, unknown>;
      return (
        <article className="dossierRecord wbDossierCard" key={recordId}>
          <div className="wbDossierCardHead">
            <strong>个体探索性分析（基于自填情绪记录）</strong>
            <span className={`wbPill ${record.availability === "available" ? "wbPill--teal" : "wbPill--warn"}`}>
              {record.availability === "available" ? "可用" : asText(record.availability, "受限")}
            </span>
          </div>
          <div className="wbKvInlineGrid wbTabular">
            <span>样本数：{asText(record.usable_record_count ?? record.record_count)} 条</span>
            <span>平均强度：{affect.overall_average_intensity !== undefined && affect.overall_average_intensity !== null ? Number(affect.overall_average_intensity).toFixed(2) : "—"}</span>
            <span>共现边数：{asText(netSummary.edge_count)}</span>
          </div>
          {affect.summary_text ? <p className="wbDossierBodyText">{asText(affect.summary_text)}</p> : null}
          {record.reason ? <p className="wbDossierMetaText">{asText(record.reason)}</p> : null}
          {record.boundary_notice ? <p className="rdScopeFootnote">{asText(record.boundary_notice)}</p> : null}
        </article>
      );
    }

    // Default / timeline
    return (
      <article className="dossierRecord wbDossierCard" key={recordId}>
        <div className="wbDossierCardHead">
          <div>
            {record.module_label || record.type ? (
              <span className="wbPill wbPill--neutral" style={{ marginRight: "8px" }}>
                {asText(record.module_label || record.type)}
              </span>
            ) : null}
            <strong>{asText(record.title || record.label || record.event_type, "档案记录")}</strong>
          </div>
          <span className="wbMutedInline wbTabular">{createdAt}</span>
        </div>
        {record.summary ? <p className="wbDossierBodyText">{asText(record.summary)}</p> : null}
      </article>
    );
  }

  return (
    <section className="panel" id="overview-participants" aria-label="参与者研究档案矩阵">
      <div className="sectionHeader">
        <div>
          <h2>参与者研究档案矩阵</h2>
          <p>
            支持按昵称、账号编号或匿名编码（如 <code className="wbMono">anon_</code>）与开放量表筛查；仅在点击具体参与者后按需拉取脱敏档案并记入审计。
          </p>
        </div>
        <div className="wbPillGroup">
          <span className="wbPill wbPill--neutral">
            {directoryScope === "all_participants" ? "全部授权参与者" : "已分配参与者范围"}
          </span>
          <span className="wbPill wbPill--teal wbTabular">共 {directoryTotal} 人</span>
        </div>
      </div>

      <form
        className="wbToolbar wbToolbar--split"
        style={{ marginBottom: "14px" }}
        onSubmit={(event) => {
          event.preventDefault();
          setDirectoryPage(1);
          setAppliedQuery(searchDraft);
        }}
      >
        <div className="wbToolbarGroup">
          <div className="wbSearchBox">
            <input
              ref={searchInputRef}
              value={searchDraft}
              onChange={(event) => setSearchDraft(event.target.value)}
              placeholder="按昵称、编号或 anon_ 匿名码检索（按 / 聚焦）"
              aria-label="检索参与者"
            />
            {searchDraft ? (
              <button
                type="button"
                className="wbSearchClear"
                aria-label="清空检索"
                onClick={() => {
                  setSearchDraft("");
                  setAppliedQuery("");
                  setDirectoryPage(1);
                }}
              >
                ×
              </button>
            ) : null}
          </div>
          <select
            className="wbSelect"
            aria-label="按已完成量表筛选"
            value={worksheetFilter}
            onChange={(event) => {
              setWorksheetFilter(event.target.value);
              setDirectoryPage(1);
            }}
          >
            <option value="">全部量表（不限）</option>
            {assessmentCatalog.map((item) => (
              <option key={item.id} value={item.id}>
                已填：{item.title}
              </option>
            ))}
          </select>
          <button type="submit" className="wbTonalBtn" disabled={directoryStatus === "loading"}>
            {directoryStatus === "loading" ? "查询中…" : "筛选"}
          </button>
        </div>
        <div className="wbToolbarGroup">
          {selectedUserId ? (
            <button
              type="button"
              className="wbGhostBtn"
              onClick={() => void selectParticipant("")}
            >
              收起当前档案
            </button>
          ) : null}
        </div>
      </form>

      {directoryError ? (
        <div className="wbToast wbToast--error" role="alert" style={{ marginBottom: "12px" }}>
          <span>{directoryError}</span>
        </div>
      ) : null}

      <div className="wbSplitLayout">
        <div className="wbPane">
          <div className="wbPaneHeader">
            <h3>授权参与者列表</h3>
            <span className="wbPill wbPill--neutral wbTabular">{participants.length} / {directoryTotal}</span>
          </div>

          {directoryStatus === "loading" && !participants.length ? (
            <div className="emptyState">正在读取授权参与者列表…</div>
          ) : participants.length > 0 ? (
            <div className="wbListScroll" role="list" aria-label="参与者列表">
              {participants.map((item) => {
                const isSelected = item.user_id === selectedUserId;
                return (
                  <button
                    key={item.user_id}
                    type="button"
                    className="workItemRow wbQueueRow"
                    aria-pressed={isSelected}
                    onClick={() => void selectParticipant(item.user_id)}
                  >
                    <div className="wbQueueRowTop">
                      <span className="wbQueueRowTitle">
                        <strong>{item.nickname || item.anonymous_id}</strong>
                        <span className="wbMono wbMutedInline">{item.anonymous_id}</span>
                      </span>
                      <span className="wbPill wbPill--neutral">{displayActorRole(item.role)}</span>
                    </div>
                    <div className="wbQueueRowMeta wbTabular">
                      <span>测评 {item.assessment_count}</span>
                      <span>日记 {item.diary_count}</span>
                      <span>练习 {item.checkin_count}</span>
                      {item.relationship_count > 0 ? <span>试点 {item.relationship_count}</span> : null}
                      {item.unread_message_count > 0 ? (
                        <span className="wbPill wbPill--warn">未读消息 {item.unread_message_count}</span>
                      ) : null}
                    </div>
                  </button>
                );
              })}
            </div>
          ) : (
            <div className="emptyState">当前筛选条件下暂无授权参与者。</div>
          )}

          {directoryTotal > DIRECTORY_PAGE_SIZE || directoryPage > 1 ? (
            <WbPaginationBar
              page={directoryPage}
              pageSize={DIRECTORY_PAGE_SIZE}
              total={directoryTotal}
              hasMore={directoryHasMore}
              busy={directoryStatus === "loading"}
              onPageChange={(nextPage) => setDirectoryPage(nextPage)}
            />
          ) : null}
        </div>

        <div className="wbPane">
          <div className="wbPaneHeader">
            <h3>
              {dossier
                ? `${dossier.participant.nickname || dossier.participant.anonymous_id} 的研究档案`
                : "参与者脱敏档案"}
            </h3>
            {dossier ? (
              <div className="wbPillGroup">
                <span className="wbPill wbPill--teal wbMono">{dossier.participant.anonymous_id}</span>
                <span className="wbPill wbPill--neutral wbTabular">
                  审计记录 {dossier.audit_summary.related_event_count}
                </span>
              </div>
            ) : null}
          </div>

          {!selectedUserId ? (
            <div className="emptyState wbEmptyDossierHint">
              <strong>请从左侧选择一位参与者</strong>
              <p style={{ margin: "6px 0 0" }}>
                为遵守最小必要访问原则，系统不会自动打开参与者敏感档案；点击后将按模块分页载入并记录访问审计。
              </p>
            </div>
          ) : dossierStatus === "loading" ? (
            <div className="emptyState">正在安全拉取参与者脱敏档案…</div>
          ) : dossierError ? (
            <div className="wbToast wbToast--error" role="alert">
              <span>{dossierError}</span>
            </div>
          ) : dossier ? (
            <div className="wbDossierBody">
              <div className="wbSoftBand wbInviteBox" aria-label="定向量表邀请">
                <div className="sectionTitleRow">
                  <strong>定向量表邀请</strong>
                  <span className="recordMeta wbTabular">已发 {invitations.length} 条</span>
                </div>
                {inviteBanner ? (
                  <div className={`wbToast wbToast--${inviteBanner.tone}`} role={inviteBanner.tone === "error" ? "alert" : "status"}>
                    <span>{inviteBanner.text}</span>
                    <button type="button" className="wbToastDismiss" onClick={() => setInviteBanner(null)} aria-label="关闭">
                      ×
                    </button>
                  </div>
                ) : null}
                <div className="wbToolbarGroup">
                  <select
                    className="wbSelect"
                    aria-label="选择定向量表"
                    value={selectedInviteWorksheetId}
                    onChange={(event) => setSelectedInviteWorksheetId(event.target.value)}
                  >
                    {assessmentCatalog.length ? (
                      assessmentCatalog.map((scale) => (
                        <option key={scale.id} value={scale.id}>
                          {scale.title}（{scale.question_count} 题）
                        </option>
                      ))
                    ) : (
                      <option value="">暂无可发放开放量表</option>
                    )}
                  </select>
                  <button
                    type="button"
                    className="wbTonalBtn"
                    disabled={inviteBusy || !selectedInviteWorksheetId}
                    onClick={() => void handleSendInvitation()}
                  >
                    {inviteBusy ? "发送中…" : "发送量表邀请"}
                  </button>
                </div>

                {invitationsStatus === "loading" ? (
                  <p className="wbMutedNote">正在读取邀请记录…</p>
                ) : invitations.length > 0 ? (
                  <div className="wbInviteList">
                    {invitations.map((inv) => {
                      const canWithdraw = ["sent", "read"].includes(inv.state);
                      const isConfirming = confirmWithdrawId === inv.id;
                      return (
                        <div className="wbInviteRow" key={inv.id}>
                          <div className="wbInviteRowMain">
                            <strong>{inv.worksheet_title || inv.title}</strong>
                            <span className={`wbPill wbPill--${invitationTone(inv.state)}`}>
                              {INVITATION_STATE_LABELS[inv.state] || displayStatus(inv.state)}
                            </span>
                            <span className="wbMutedInline wbTabular">发送于 {formatTime(inv.created_at)}</span>
                            {inv.completed_at ? (
                              <span className="wbMutedInline wbTabular">完成于 {formatTime(inv.completed_at)}</span>
                            ) : null}
                          </div>
                          <div className="wbToolbarGroup">
                            {inv.state === "completed" && inv.result_id ? (
                              <button
                                type="button"
                                className="wbTonalBtn"
                                onClick={() => void openAssessmentDetail(selectedUserId, inv.result_id!)}
                              >
                                查看作答明细
                              </button>
                            ) : null}
                            {canWithdraw && !isConfirming ? (
                              <button
                                type="button"
                                className="wbGhostBtn"
                                disabled={withdrawBusyId === inv.id}
                                onClick={() => {
                                  setConfirmWithdrawId(inv.id);
                                  setWithdrawReason("");
                                }}
                              >
                                撤回邀请
                              </button>
                            ) : null}
                            {canWithdraw && isConfirming ? (
                              <div className="wbInlineConfirm">
                                <input
                                  className="wbCompactInput"
                                  value={withdrawReason}
                                  maxLength={120}
                                  placeholder="撤回原因（选填）"
                                  onChange={(event) => setWithdrawReason(event.target.value)}
                                />
                                <button
                                  type="button"
                                  className="dangerButton"
                                  disabled={withdrawBusyId === inv.id}
                                  onClick={() => void handleConfirmWithdraw(inv.id)}
                                >
                                  {withdrawBusyId === inv.id ? "撤回中…" : "确认撤回"}
                                </button>
                                <button
                                  type="button"
                                  className="wbGhostBtn"
                                  onClick={() => setConfirmWithdrawId("")}
                                >
                                  取消
                                </button>
                              </div>
                            ) : null}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <p className="wbMutedNote">暂未向该参与者发送过定向量表邀请。</p>
                )}
              </div>

              <WbSegmentedTabs
                options={moduleTabOptions}
                value={activeModule}
                onChange={(nextMod) => {
                  setActiveModule(nextMod);
                  setModulePage(1);
                  setModuleStatusFilter("");
                  void loadModuleRecords(selectedUserId, nextMod, 1, moduleDateFrom, moduleDateTo, "");
                }}
                ariaLabel="参与者档案模块"
                layoutId="admin01-dossier-module"
                compact
              />

              <div className="wbToolbar wbToolbar--split">
                <div className="wbToolbarGroup">
                  <label className="wbInlineSelectLabel">
                    <span>起始</span>
                    <input
                      type="date"
                      className="wbDateInput"
                      value={moduleDateFrom}
                      onChange={(event) => {
                        const nextFrom = event.target.value;
                        setModuleDateFrom(nextFrom);
                        setModulePage(1);
                        void loadModuleRecords(selectedUserId, activeModule, 1, nextFrom, moduleDateTo, moduleStatusFilter);
                      }}
                    />
                  </label>
                  <label className="wbInlineSelectLabel">
                    <span>截止</span>
                    <input
                      type="date"
                      className="wbDateInput"
                      value={moduleDateTo}
                      onChange={(event) => {
                        const nextTo = event.target.value;
                        setModuleDateTo(nextTo);
                        setModulePage(1);
                        void loadModuleRecords(selectedUserId, activeModule, 1, moduleDateFrom, nextTo, moduleStatusFilter);
                      }}
                    />
                  </label>
                  {statusFilterHints ? (
                    <select
                      className="wbSelect"
                      aria-label="模块记录筛选"
                      value={moduleStatusFilter}
                      onChange={(event) => {
                        const nextStatus = event.target.value;
                        setModuleStatusFilter(nextStatus);
                        setModulePage(1);
                        void loadModuleRecords(selectedUserId, activeModule, 1, moduleDateFrom, moduleDateTo, nextStatus);
                      }}
                    >
                      {statusFilterHints.map((opt) => (
                        <option key={opt.value || "all"} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  ) : null}
                  {moduleDateFrom || moduleDateTo || moduleStatusFilter ? (
                    <button
                      type="button"
                      className="wbGhostBtn"
                      onClick={() => {
                        setModuleDateFrom("");
                        setModuleDateTo("");
                        setModuleStatusFilter("");
                        setModulePage(1);
                        void loadModuleRecords(selectedUserId, activeModule, 1, "", "", "");
                      }}
                    >
                      重置筛选
                    </button>
                  ) : null}
                </div>
                {moduleData ? (
                  <span className="wbPill wbPill--neutral wbTabular">共 {moduleData.total} 条</span>
                ) : null}
              </div>

              {moduleError ? (
                <div className="wbToast wbToast--error" role="alert">
                  <span>{moduleError}</span>
                </div>
              ) : null}

              {moduleStatus === "loading" ? (
                <div className="emptyState">正在加载模块记录…</div>
              ) : moduleData && moduleData.items.length > 0 ? (
                <div className="dossierModuleList">
                  {moduleData.items.map((record, idx) => renderModuleCard(record, idx))}
                </div>
              ) : (
                <div className="emptyState">当前模块在所选时间范围内暂无记录。</div>
              )}

              {moduleData && (moduleData.total > MODULE_PAGE_SIZE || modulePage > 1) ? (
                <WbPaginationBar
                  page={modulePage}
                  pageSize={MODULE_PAGE_SIZE}
                  total={moduleData.total}
                  hasMore={moduleData.has_more}
                  busy={moduleStatus === "loading"}
                  onPageChange={(nextPage) => {
                    setModulePage(nextPage);
                    void loadModuleRecords(selectedUserId, activeModule, nextPage, moduleDateFrom, moduleDateTo, moduleStatusFilter);
                  }}
                />
              ) : null}

              <p className="rdScopeFootnote">{dossier.boundary_notice}</p>
            </div>
          ) : null}
        </div>
      </div>

      <WbInspectorDrawer
        open={assessmentDrawerOpen}
        title={assessmentDetail?.worksheet_title || "测评逐题明细"}
        subtitle={
          assessmentDetail
            ? `作答时间 ${formatTime(assessmentDetail.created_at)}${
                assessmentDetail.total_score !== null ? `，总分 ${assessmentDetail.total_score}` : ""
              }`
            : undefined
        }
        onClose={() => setAssessmentDrawerOpen(false)}
        width="lg"
      >
        {assessmentDetailStatus === "loading" ? (
          <div className="emptyState">正在读取逐题明细…</div>
        ) : assessmentDetailError ? (
          <div className="wbToast wbToast--error" role="alert">
            <span>{assessmentDetailError}</span>
          </div>
        ) : assessmentDetail ? (
          <div className="wbDrawerStack">
            {assessmentDetail.result_summary ? (
              <div className="wbSoftBand">
                <h3 className="wbDetailSubTitle">阶段摘要</h3>
                <p style={{ margin: 0 }}>{assessmentDetail.result_summary}</p>
              </div>
            ) : null}
            {assessmentDetail.dimensions.length > 0 ? (
              <div className="wbSoftBand">
                <h3 className="wbDetailSubTitle">维度得分</h3>
                <table className="rdExportTable">
                  <thead>
                    <tr>
                      <th>维度</th>
                      <th>得分</th>
                      <th>量程</th>
                    </tr>
                  </thead>
                  <tbody>
                    {assessmentDetail.dimensions.map((dim) => (
                      <tr key={dim.label}>
                        <td>{dim.label}</td>
                        <td className="wbTabular">{dim.score ?? "—"}</td>
                        <td className="wbTabular">
                          {dim.score_range
                            ? `${dim.score_range.minimum ?? "—"} ~ ${dim.score_range.maximum ?? "—"}`
                            : "—"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : null}
            <div className="wbSoftBand">
              <h3 className="wbDetailSubTitle">逐题作答（{assessmentDetail.answers.length} 题）</h3>
              {assessmentDetail.answers.length > 0 ? (
                <ol className="wbAnswerList">
                  {assessmentDetail.answers.map((ans) => (
                    <li key={ans.question_id} className="wbAnswerItem">
                      <p className="wbAnswerPrompt">{ans.prompt}</p>
                      <p className="wbAnswerValue">{ans.answer || "未作答"}</p>
                    </li>
                  ))}
                </ol>
              ) : (
                <p className="wbMutedNote">该次测评未记录逐题文本。</p>
              )}
            </div>
          </div>
        ) : null}
      </WbInspectorDrawer>
    </section>
  );
}
