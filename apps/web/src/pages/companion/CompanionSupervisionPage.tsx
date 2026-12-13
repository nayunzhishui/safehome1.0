// Author: Antigravity | Date: 2026-12-10 | Tool created by Antigravity
// 心安处督导补充支持（/companion/supervision，Stage 13 · W13-09）：
// 提前探测通道状态 + 左右双栏支持台 + 温和起笔短句芯片 + 本地时区关联记录选择器 +
// 我的督导留言与老师回复流（支持待查看 2 步撤回、老师回复一键复制与轻声听、高危零装饰安全锁）。
import React, { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { AppLink, useLocationState } from "../../router";
import { useResilientDraft } from "../../hooks/useResilientDraft";
import {
  getAuthSessionRevision,
  getUser,
  subscribeAuthSession,
} from "../../services/authState";
import { DomainApiError } from "../../services/domains/httpClient";
import {
  createSupervisionRequest,
  displayStoredEmotion,
  isHighRiskTriggered,
  listAssessmentResults,
  listDiaries,
  listMySupervisionRequests,
  withdrawSupervisionRequest,
  type MySupervisionRequestItem,
  type SupervisionRecord,
} from "../../services/domains/parentCompanionApi";
import { CompanionShell } from "../../components/CompanionShell";
import { GentleReleaseParticles, InkBrushUnderline } from "../../components/CompanionMotionFx";
import { copyTextSafely } from "../../components/topic/WritingFeedbackPanel";
import { useGentleSpeech } from "../../components/topic/voiceSpeech";

interface ContextOption {
  type: "" | "diary" | "assessment";
  id: string;
  dateTime: string;
  categoryLabel: string;
  sceneOrTitle: string;
  excerpt: string;
  sourceTitle: string;
}

interface SupervisionDraft {
  sourceType: "" | "diary" | "assessment";
  sourceId: string;
  message: string;
  contact: string;
  riskHint: string;
}

type ChannelProbeStatus = "probing" | "open" | "closed";

const MAX_MESSAGE_CHARS = 5000;

const STARTER_PROMPTS: readonly { id: string; label: string; text: string }[] = [
  {
    id: "stuck-dialogue",
    label: "卡住的亲子对话",
    text: "想请老师帮我看看这段反复卡住的亲子对话：",
  },
  {
    id: "exhaustion-first-step",
    label: "耗竭时先减负",
    text: "最近觉得有些耗竭，想梳理最先能减负的一件事：",
  },
  {
    id: "assessment-question",
    label: "测评结果疑惑",
    text: "对刚做的支持性测评维度有点疑惑，想请老师帮我理一理：",
  },
];

const INITIAL_DRAFT: SupervisionDraft = {
  sourceType: "",
  sourceId: "",
  message: "",
  contact: "",
  riskHint: "",
};

const DEFAULT_OPTION: ContextOption = {
  type: "",
  id: "",
  dateTime: "",
  categoryLabel: "不关联记录",
  sceneOrTitle: "不关联具体记录",
  excerpt: "直接写下想请老师帮忙看的片段",
  sourceTitle: "",
};

function formatDateTime(iso?: string | null): string {
  const raw = String(iso || "").trim();
  if (!raw) return "近期";
  const dayOnlyExact = raw.match(/^\d{4}-(\d{2})-(\d{2})$/);
  if (dayOnlyExact) {
    return `${dayOnlyExact[1]}-${dayOnlyExact[2]}`;
  }
  const normalized = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/.test(raw)
    ? `${raw.replace(" ", "T")}Z`
    : raw;
  const parsed = new Date(normalized);
  if (Number.isFinite(parsed.getTime())) {
    const m = String(parsed.getMonth() + 1).padStart(2, "0");
    const d = String(parsed.getDate()).padStart(2, "0");
    const hh = String(parsed.getHours()).padStart(2, "0");
    const mm = String(parsed.getMinutes()).padStart(2, "0");
    return `${m}-${d} ${hh}:${mm}`;
  }
  const full = raw.match(/^\d{4}-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/);
  if (full) {
    return `${full[1]}-${full[2]} ${full[3]}:${full[4]}`;
  }
  const dayOnly = raw.match(/^\d{4}-(\d{2})-(\d{2})/);
  if (dayOnly) {
    return `${dayOnly[1]}-${dayOnly[2]}`;
  }
  return "近期";
}

function buildSummaryExcerpt(raw?: string | null, limit = 15): string {
  const clean = String(raw || "").replace(/\s+/g, " ").trim();
  if (!clean) return "";
  const chars = Array.from(clean);
  if (chars.length <= limit) return clean;
  return `${chars.slice(0, limit).join("")}…`;
}

function sanitizeSourceTitle(raw?: string | null): string {
  return String(raw || "")
    .replace(/\s*\u00b7\s*/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function getStatusMeta(
  status?: string | null,
  resolutionReason?: string | null,
): {
  label: string;
  tone: "pending" | "progress" | "replied" | "closed";
} {
  const reason = String(resolutionReason || "").trim().toLowerCase();
  if (reason === "user_withdrawn") {
    return { label: "已撤回", tone: "closed" };
  }
  const key = String(status || "").trim().toLowerCase();
  if (key === "replied") return { label: "老师已回复", tone: "replied" };
  if (key === "acknowledged" || key === "in_review") return { label: "已受理", tone: "progress" };
  if (key === "resolved" || key === "closed" || key === "transferred") {
    return { label: "已结案", tone: "closed" };
  }
  return { label: "待查看", tone: "pending" };
}

function formatResolutionReason(code?: string | null): string {
  const clean = String(code || "").trim().toLowerCase();
  if (!clean) return "本次留言已结案";
  if (clean === "support_completed") return "本次人工支持已完成";
  if (clean === "referred_offline") return "已建议结合线下专业资源跟进";
  if (clean === "user_withdrawn") return "你已主动撤回这条留言";
  return "本次留言已结案";
}

function isSupervisionChannelUnavailable(err: unknown): boolean {
  if (err instanceof DomainApiError) {
    if (err.code === "supervision_preconditions_unmet") return true;
    if (err.status === 403 && err.code !== "forbidden") return true;
    if (err.status === 404 && err.code !== "source_not_found") return true;
    if (err.code === "not_found" || err.code === "http_404") return true;
  }
  if (err && typeof err === "object") {
    const status = (err as { status?: number }).status;
    const code = String((err as { code?: string }).code || "");
    if (code === "supervision_preconditions_unmet") return true;
    if (status === 404 && code !== "source_not_found") return true;
    if (code === "not_found" || code === "http_404") return true;
  }
  return false;
}

export function CompanionSupervisionPage() {
  useSyncExternalStore(subscribeAuthSession, getAuthSessionRevision, getAuthSessionRevision);
  const location = useLocationState();
  const user = getUser();
  const userId = user?.id || "";
  const userRole = String(user?.role || "").toLowerCase();
  const isParticipantRole = userRole === "parent" || userRole === "student";

  const preselectedDiaryId = useMemo(() => {
    const sp = new URLSearchParams(location.search);
    return sp.get("diary_id") || "";
  }, [location.search]);

  const [form, setForm] = useState<SupervisionDraft>(INITIAL_DRAFT);
  const [sourceOptions, setSourceOptions] = useState<ContextOption[]>([DEFAULT_OPTION]);
  const [loadingSources, setLoadingSources] = useState(false);
  const [sourceError, setSourceError] = useState("");
  const [pickerOpen, setPickerOpen] = useState(false);

  const [channelStatus, setChannelStatus] = useState<ChannelProbeStatus>("probing");
  const [staffPreview, setStaffPreview] = useState(false);
  const [myRequests, setMyRequests] = useState<MySupervisionRequestItem[]>([]);
  const [myRequestsLoading, setMyRequestsLoading] = useState(false);
  const [myRequestsError, setMyRequestsError] = useState("");

  const [submitting, setSubmitting] = useState(false);
  const [messageError, setMessageError] = useState("");
  const [submitError, setSubmitError] = useState("");
  const [submittedRecord, setSubmittedRecord] = useState<SupervisionRecord | null>(null);
  const [submitReleaseSeq, setSubmitReleaseSeq] = useState(0);

  const [confirmWithdrawId, setConfirmWithdrawId] = useState<string | null>(null);
  const [withdrawingId, setWithdrawingId] = useState<string | null>(null);
  const [withdrawNotice, setWithdrawNotice] = useState("");
  const [withdrawError, setWithdrawError] = useState("");
  const [copiedReplyId, setCopiedReplyId] = useState<string | null>(null);

  const speech = useGentleSpeech();
  const { stop: stopSpeech } = speech;

  const mountedRef = useRef(true);
  const sourcesReqSeqRef = useRef(0);
  const mineReqSeqRef = useRef(0);
  const messageTextareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      stopSpeech();
    };
  }, [stopSpeech]);

  const draft = useResilientDraft<SupervisionDraft>({
    storageKey: "safehome:resilientDraft:supervision",
    submissionPrefix: "supervision",
    value: form,
    restore: (values) => setForm({ ...INITIAL_DRAFT, ...values }),
    hasContent: (v) => Boolean(v.message.trim() || v.contact.trim() || v.riskHint.trim()),
  });

  // Reset per-account state when switching account / logging out
  useEffect(() => {
    stopSpeech();
    setSubmittedRecord(null);
    setSubmitError("");
    setMessageError("");
    setSourceError("");
    setMyRequestsError("");
    setConfirmWithdrawId(null);
    setWithdrawingId(null);
    setWithdrawNotice("");
    setWithdrawError("");
    setCopiedReplyId(null);
    setStaffPreview(false);
    setPickerOpen(false);
    if (!userId) {
      setChannelStatus("probing");
      setMyRequests([]);
      setSourceOptions([DEFAULT_OPTION]);
      setForm(INITIAL_DRAFT);
    }
  }, [userId, isParticipantRole, stopSpeech]);

  // Proactive channel availability probe + user supervision request history (GET /api/supervision/mine)
  const loadMyRequests = useCallback((isInitialProbe = false) => {
    const seq = ++mineReqSeqRef.current;
    if (!userId) {
      setMyRequests([]);
      setMyRequestsLoading(false);
      setMyRequestsError("");
      setChannelStatus("probing");
      return;
    }
    if (!isParticipantRole) {
      setMyRequests([]);
      setMyRequestsLoading(false);
      setMyRequestsError("");
      setStaffPreview(true);
      setChannelStatus("open");
      return;
    }
    if (isInitialProbe) {
      setChannelStatus("probing");
    }
    setMyRequestsLoading(true);
    setMyRequestsError("");

    listMySupervisionRequests({ limit: 50, offset: 0 })
      .then((res) => {
        if (!mountedRef.current || seq !== mineReqSeqRef.current) return;
        if (!res.channelOpen) {
          setChannelStatus("closed");
          setStaffPreview(false);
          setMyRequests([]);
        } else {
          setChannelStatus("open");
          setStaffPreview(Boolean(res.staffPreview));
          setMyRequests(res.items || []);
        }
        setMyRequestsLoading(false);
      })
      .catch((err: unknown) => {
        if (!mountedRef.current || seq !== mineReqSeqRef.current) return;
        // Network or transient error keeps the workspace open with a retry prompt on the right stream.
        setChannelStatus("open");
        setMyRequestsLoading(false);
        setMyRequestsError(err instanceof Error ? err.message : "督导留言列表暂时没读取到，请稍后重试。");
      });
  }, [userId, isParticipantRole]);

  useEffect(() => {
    loadMyRequests(true);
  }, [loadMyRequests]);

  const loadSources = useCallback(() => {
    const seq = ++sourcesReqSeqRef.current;
    if (!userId || channelStatus !== "open") {
      setSourceOptions([DEFAULT_OPTION]);
      setLoadingSources(false);
      setSourceError("");
      return;
    }
    setLoadingSources(true);
    setSourceError("");

    let failedCount = 0;
    Promise.all([
      listDiaries({ limit: 12 }).catch(() => {
        failedCount += 1;
        return { items: [] };
      }),
      listAssessmentResults({ limit: 8 }).catch(() => {
        failedCount += 1;
        return { items: [] };
      }),
    ]).then(([diariesRes, assessRes]) => {
      if (!mountedRef.current || seq !== sourcesReqSeqRef.current) return;
      const diaryOpts: ContextOption[] = (diariesRes.items || []).map((d) => {
        const dt = formatDateTime(d.created_at);
        const scene = d.scene || "亲子互动";
        const emotion = displayStoredEmotion(d.parent_emotion);
        const summary = buildSummaryExcerpt(d.event_description, 15);
        return {
          type: "diary",
          id: d.id,
          dateTime: dt,
          categoryLabel: "日记",
          sceneOrTitle: emotion ? `${scene}（${emotion}）` : scene,
          excerpt: summary || "已记录这次亲子互动经过",
          sourceTitle: `情绪日记 ${dt} ${scene}`,
        };
      });
      const assessOpts: ContextOption[] = (assessRes.items || []).map((a) => {
        const dt = formatDateTime(a.created_at);
        const title = a.worksheet_title || "支持性测评";
        return {
          type: "assessment",
          id: a.id,
          dateTime: dt,
          categoryLabel: "测评",
          sceneOrTitle: title,
          excerpt: buildSummaryExcerpt(`${title} 支持性测评记录`, 15),
          sourceTitle: `支持性测评 ${dt} ${title}`,
        };
      });
      setSourceOptions([DEFAULT_OPTION, ...diaryOpts, ...assessOpts]);

      if (preselectedDiaryId && diaryOpts.some((item) => item.id === preselectedDiaryId)) {
        setForm((prev) =>
          prev.sourceId ? prev : { ...prev, sourceType: "diary", sourceId: preselectedDiaryId },
        );
      }
      if (failedCount === 2) {
        setSourceError("关联记录暂未读取，你仍可直接提交督导留言。");
      }
      setLoadingSources(false);
    });
  }, [userId, channelStatus, preselectedDiaryId]);

  useEffect(() => {
    loadSources();
  }, [loadSources]);

  const selectedOption = useMemo(
    () =>
      sourceOptions.find((opt) => opt.type === form.sourceType && opt.id === form.sourceId) ||
      sourceOptions[0],
    [sourceOptions, form.sourceType, form.sourceId],
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const message = form.message.trim();
    if (!message) {
      setMessageError("请先写下想请督导老师帮忙看的一小段经历，再提交留言。");
      messageTextareaRef.current?.focus();
      return;
    }
    if (submitting) return;

    draft.flush(form);
    setSubmitting(true);
    setMessageError("");
    setSubmitError("");
    setSubmittedRecord(null);

    try {
      const res = await createSupervisionRequest({
        source_type: selectedOption.type || undefined,
        source_id: selectedOption.id || undefined,
        source_title: selectedOption.sourceTitle || undefined,
        message,
        contact: form.contact.trim() || undefined,
        risk_hint: form.riskHint.trim() || undefined,
        risk_level: "low",
        client_submission_id: draft.clientSubmissionId,
      });
      if (!mountedRef.current) return;
      draft.clear();
      setSubmittedRecord(res);
      setForm(INITIAL_DRAFT);
      setPickerOpen(false);
      setWithdrawNotice("");
      setWithdrawError("");
      if (!isHighRiskTriggered(res) && res.risk_level !== "high") {
        setSubmitReleaseSeq((s) => s + 1);
      }
      // Auto-refresh right-hand "我的督导留言与老师回复" stream immediately on submit
      loadMyRequests(false);
    } catch (err: unknown) {
      if (!mountedRef.current) return;
      if (isSupervisionChannelUnavailable(err)) {
        setChannelStatus("closed");
      } else {
        setSubmitError(
          err instanceof Error ? err.message : "提交暂时没能成功，内容仍在草稿里，请稍后再试。",
        );
      }
    } finally {
      if (mountedRef.current) setSubmitting(false);
    }
  };

  const handleApplyStarterPrompt = (promptText: string) => {
    setForm((prev) => {
      const current = prev.message.trim();
      const isExistingStarter = STARTER_PROMPTS.some((p) => p.text === current);
      if (!current || isExistingStarter) {
        return { ...prev, message: promptText };
      }
      if (current.includes(promptText)) {
        return prev;
      }
      return { ...prev, message: `${current}\n${promptText}` };
    });
    if (messageError) setMessageError("");
    window.requestAnimationFrame(() => {
      const el = messageTextareaRef.current;
      if (el) {
        el.focus();
        el.setSelectionRange(el.value.length, el.value.length);
      }
    });
  };

  const handleCopyReply = async (itemId: string, replyText: string) => {
    const clean = replyText.trim();
    if (!clean) return;
    const ok = await copyTextSafely(clean);
    if (!ok || !mountedRef.current) return;
    setCopiedReplyId(itemId);
    window.setTimeout(() => {
      if (mountedRef.current) {
        setCopiedReplyId((prev) => (prev === itemId ? null : prev));
      }
    }, 2200);
  };

  const handleSpeakReply = (itemId: string, replyText: string) => {
    const clean = replyText.trim();
    if (!clean) return;
    const clipId = `sup-reply-${itemId}`;
    if (speech.isPlaying && speech.activeClipId === clipId) {
      speech.togglePause();
      return;
    }
    speech.speak(clean.replace(/\n+/g, "。"), {
      clipId,
      rate: 0.88,
      volume: 0.9,
      pitch: 1.0,
    });
  };

  const handleWithdrawRequest = async (requestId: string) => {
    if (withdrawingId) return;
    setWithdrawingId(requestId);
    setWithdrawError("");
    setWithdrawNotice("");
    try {
      await withdrawSupervisionRequest(requestId);
      if (!mountedRef.current) return;
      setConfirmWithdrawId(null);
      setSubmittedRecord((prev) => (prev?.id === requestId ? null : prev));
      setWithdrawNotice("已撤回这条待查看留言。");
      loadMyRequests(false);
    } catch (err: unknown) {
      if (!mountedRef.current) return;
      setWithdrawError(
        err instanceof Error ? err.message : "这条留言暂时无法撤回，可能已被老师受理或已结案。",
      );
    } finally {
      if (mountedRef.current) setWithdrawingId(null);
    }
  };

  const highRiskResult = Boolean(
    isHighRiskTriggered(submittedRecord) || submittedRecord?.risk_level === "high",
  );

  // Prevent dual-red overlap: hide top turnaround strip when channel is closed OR high-risk receipt triggers
  const showTopTurnaroundStrip = channelStatus === "open" && !highRiskResult;
  const showSavedDraftHint =
    draft.saveStatus.startsWith("草稿已") || draft.saveStatus.startsWith("本机空间不足");

  return (
    <CompanionShell
      title="督导补充支持"
      subtitle="当你觉得卡住、需要专业团队老师温和看看这段互动时，可以在这里留言"
      disableEffects={highRiskResult}
      requireAuth
      authPromptTitle="登录后提交督导补充留言"
      authPromptDescription="督导回复会安全发送到你的账号内。如遇到紧急安全情况，无需登录即可直接打开紧急求助页面。"
    >
      {/* Gentle single-line turnaround notice strip (hidden on channel-closed or high-risk receipt to prevent dual-red overlap) */}
      {showTopTurnaroundStrip ? (
        <div className="cp-sup-notice-strip" role="note" aria-label="服务周期提示">
          <span className="cp-sup-notice-copy">
            这里不是实时聊天，团队老师受理后会按排期查看并温和回复（非实时值班）；如遇紧急人身安全风险，请直接
          </span>
          <AppLink to="/emergency" className="cp-sup-notice-link">
            打开紧急求助（12356 / 120 / 110 / 12338）
          </AppLink>
        </div>
      ) : null}

      {/* Proactive probing indicator */}
      {channelStatus === "probing" ? (
        <section className="cp-card cp-stack-sm" aria-live="polite">
          <p className="cp-help cp-copy-flush">正在确认人工督导通道状态与你的留言记录…</p>
        </section>
      ) : null}

      {/* Proactive channel-closed notice up front (zero dead form, zero dual-red stacking) */}
      {channelStatus === "closed" ? (
        <section className="cp-card cp-sup-closed-card cp-stack" role="status" aria-live="polite">
          <div className="cp-stack-sm">
            <h2 className="cp-card-title">当前公开站点暂未开放人工督导留言通道</h2>
            <p className="cp-copy-soft cp-copy-flush">
              为了确保每一条求助都能由值班老师按时跟进，公开体验环境暂未接入人工值班队列，无需在这里重复填写长留言。你依然可以随时使用以下自助陪伴工具，遇到现实安全风险请直接联系官方热线。
            </p>
          </div>
          <div className="cp-sup-alt-links">
            <AppLink to="/companion/diary" className="cp-btn cp-btn-primary cp-btn-sm">
              去记一件事
            </AppLink>
            <AppLink to="/companion/training" className="cp-btn cp-btn-outline cp-btn-sm">
              练习与短课
            </AppLink>
            <AppLink to="/companion/topic" className="cp-btn cp-btn-outline cp-btn-sm">
              松动完美工坊
            </AppLink>
            <AppLink to="/companion" className="cp-btn cp-btn-ghost cp-btn-sm">
              回到今日工作台
            </AppLink>
          </div>
          <div className="cp-sup-closed-safety">
            <span className="cp-help">如遇紧急人身安全风险，请立即联系现实中的可靠支持：</span>
            <AppLink to="/emergency" className="cp-btn cp-btn-danger cp-btn-sm">
              打开紧急求助（12356 / 120 / 110 / 12338）
            </AppLink>
          </div>
        </section>
      ) : null}

      {/* Post-submit High Risk Safety Receipt (single red alarm — top notice strip is hidden above) */}
      {channelStatus === "open" && submittedRecord && highRiskResult ? (
        <section className="cp-banner-safety" role="alert" aria-live="assertive">
          <h3>你的留言已优先标记，同时请先联系现实中的安全支持</h3>
          <p>
            {submittedRecord.risk?.safe_response ||
              "你在留言中提到了需要优先关注安全的线索。请先联系身边可信赖的人、专业医疗机构或拨打官方援助热线，不要独自硬撑。"}
          </p>
          <div className="cp-row">
            <AppLink to="/emergency" className="cp-btn cp-btn-danger cp-diary-crisis-btn">
              立即打开紧急求助（12356 / 120 / 110 / 12338）
            </AppLink>
          </div>
        </section>
      ) : null}

      {/* Post-submit Calm Receipt (zero kicker eyebrow) */}
      {channelStatus === "open" && submittedRecord && !highRiskResult ? (
        <section className="cp-card cp-card-tint cp-stack-sm" role="status" aria-live="polite">
          <div className="cp-row-between">
            <h2 className="cp-card-title">留言已收到，团队老师受理后会按排期温和回复</h2>
            <button
              type="button"
              className="cp-btn cp-btn-ghost cp-btn-sm"
              onClick={() => setSubmittedRecord(null)}
            >
              收起提示
            </button>
          </div>
          <p className="cp-copy-soft cp-copy-flush">
            {submittedRecord.sla_notice ||
              "团队老师受理后会按排期查看并温和回复（非实时值班）。你可以在右侧「我的督导留言与老师回复」里随时查看处理进度；如存在现实危险，请不要等待，优先联系现实中的可靠支持。"}
          </p>
          <div className="cp-row">
            <AppLink to="/companion" className="cp-btn cp-btn-outline cp-btn-sm">
              回到今日工作台
            </AppLink>
          </div>
        </section>
      ) : null}

      {/* Balanced Split Support Desk (~59% Composer + ~41% My Requests & Teacher Replies) */}
      {channelStatus === "open" ? (
        <div className="cp-sup-desk">
          {/* Left: Calm Message Composer */}
          <form className="cp-card cp-stack cp-sup-composer-card" onSubmit={handleSubmit} noValidate>
            {!highRiskResult ? (
              <GentleReleaseParticles triggerSeq={submitReleaseSeq} tone="celadon" />
            ) : null}

            <div className="cp-row-between">
              <div className="cp-stack-xs">
                <div className="cp-thermo-title-wrap">
                  <h2 className="cp-card-title">写给督导老师的留言</h2>
                  {!highRiskResult ? (
                    <InkBrushUnderline tone="celadon" className="cp-thermo-underline" />
                  ) : null}
                </div>
                <p className="cp-card-subtitle">
                  把让你卡住的那一小段互动写出来，可选附带一条日记或测评作为上下文。
                </p>
              </div>
              {showSavedDraftHint ? (
                <span className="cp-help cp-tabular-nums">{draft.saveStatus}</span>
              ) : null}
            </div>

            {draft.restored ? (
              <div className="cp-banner cp-banner-info" role="status">
                已为你恢复上次未提交的本机草稿，可以接着写。
              </div>
            ) : null}

            {/* Compact Collapsible Context Record Picker */}
            <div className="cp-field">
              <span className="cp-label">附带一条参考记录（可选）</span>
              <div className="cp-sup-picker-shell">
                <div className="cp-sup-picker-summary">
                  <div className="cp-sup-picker-selected">
                    {selectedOption.id ? (
                      <>
                        <div className="cp-sup-picker-selected-top">
                          <span className="cp-sup-kind-tag">{selectedOption.categoryLabel}</span>
                          <span className="cp-help cp-tabular-nums">{selectedOption.dateTime}</span>
                          <strong>{selectedOption.sceneOrTitle}</strong>
                        </div>
                        <span className="cp-sup-picker-excerpt">{selectedOption.excerpt}</span>
                      </>
                    ) : (
                      <span className="cp-help">
                        {loadingSources
                          ? "正在读取最近的日记与测评…"
                          : "暂未附带记录（可从最近日记或测评中选一条）"}
                      </span>
                    )}
                  </div>

                  <div className="cp-sup-picker-controls">
                    {selectedOption.id ? (
                      <button
                        type="button"
                        className="cp-btn cp-btn-ghost cp-btn-sm"
                        onClick={() =>
                          setForm((prev) => ({ ...prev, sourceType: "", sourceId: "" }))
                        }
                      >
                        清除
                      </button>
                    ) : null}
                    <button
                      type="button"
                      className="cp-btn cp-btn-outline cp-btn-sm"
                      aria-expanded={pickerOpen}
                      disabled={loadingSources}
                      onClick={() => setPickerOpen((prev) => !prev)}
                    >
                      {pickerOpen ? "收起列表" : selectedOption.id ? "更换记录" : "选择记录"}
                    </button>
                  </div>
                </div>

                {pickerOpen ? (
                  <div className="cp-sup-picker-list" role="listbox" aria-label="选择附带的参考记录">
                    {sourceOptions.map((opt) => {
                      const isSelected =
                        opt.type === selectedOption.type && opt.id === selectedOption.id;
                      return (
                        <button
                          key={`${opt.type}-${opt.id || "none"}`}
                          type="button"
                          role="option"
                          aria-selected={isSelected}
                          className={`cp-sup-picker-option${isSelected ? " is-selected" : ""}`}
                          onClick={() => {
                            setForm((prev) => ({
                              ...prev,
                              sourceType: opt.type,
                              sourceId: opt.id,
                            }));
                            setPickerOpen(false);
                          }}
                        >
                          <div className="cp-sup-picker-opt-head">
                            <span className="cp-sup-picker-opt-main">
                              {opt.dateTime ? (
                                <span className="cp-sup-picker-time cp-tabular-nums">
                                  {opt.dateTime}
                                </span>
                              ) : null}
                              <span className="cp-sup-kind-tag">{opt.categoryLabel}</span>
                              <strong>{opt.sceneOrTitle}</strong>
                            </span>
                            {isSelected ? <span className="cp-grw-tag">已选</span> : null}
                          </div>
                          <span className="cp-sup-picker-excerpt">{opt.excerpt}</span>
                        </button>
                      );
                    })}
                  </div>
                ) : null}
              </div>

              {sourceError ? (
                <div className="cp-row">
                  <span className="cp-help">{sourceError}</span>
                  <button
                    type="button"
                    className="cp-btn cp-btn-ghost cp-btn-sm"
                    onClick={loadSources}
                  >
                    重新读取
                  </button>
                </div>
              ) : null}
            </div>

            {/* Main Message with Starter Prompt Chips, Inline Validation & Privacy Notice */}
            <div className="cp-field">
              <label className="cp-label" htmlFor="sup-message">
                想请督导老师帮你看看什么
              </label>
              <div className="cp-sup-starter-chips" role="group" aria-label="低压力起笔参考">
                {STARTER_PROMPTS.map((starter) => (
                  <button
                    key={starter.id}
                    type="button"
                    className="cp-chip cp-sup-starter-chip"
                    onClick={() => handleApplyStarterPrompt(starter.text)}
                  >
                    + {starter.label}
                  </button>
                ))}
              </div>
              <textarea
                ref={messageTextareaRef}
                id="sup-message"
                className={`cp-textarea cp-sup-textarea${messageError ? " is-invalid" : ""}`}
                maxLength={MAX_MESSAGE_CHARS}
                aria-invalid={Boolean(messageError)}
                aria-describedby={messageError ? "sup-message-error" : "sup-message-count"}
                value={form.message}
                onChange={(e) => {
                  const val = e.target.value;
                  setForm((prev) => ({ ...prev, message: val }));
                  if (messageError && val.trim()) setMessageError("");
                }}
                placeholder="可以写下让你最困扰的片段、试过什么方法、或希望老师重点帮你看哪一步。"
              />
              <div className="cp-sup-textarea-meta">
                {messageError ? (
                  <span id="sup-message-error" className="cp-sup-inline-error" role="alert">
                    {messageError}
                  </span>
                ) : (
                  <span className="cp-help">
                    不需要写得很完整，几句真实的片段就足够；请勿填写孩子全名、学校或证件号等可直接识别身份的信息。
                  </span>
                )}
                <span id="sup-message-count" className="cp-help cp-tabular-nums cp-meta-nowrap">
                  {form.message.length} / {MAX_MESSAGE_CHARS} 字
                </span>
              </div>
            </div>

            {/* Optional Contact & Warm Everyday Context Prompt */}
            <div className="cp-grid-2">
              <div className="cp-field">
                <label className="cp-label" htmlFor="sup-contact">
                  联系方式（可选，仅必要回访可见）
                </label>
                <input
                  id="sup-contact"
                  type="text"
                  maxLength={256}
                  className="cp-input"
                  value={form.contact}
                  onChange={(e) => setForm((prev) => ({ ...prev, contact: e.target.value }))}
                  placeholder="手机号、微信号或邮箱（可留空）"
                />
              </div>
              <div className="cp-field">
                <label className="cp-label" htmlFor="sup-risk-hint">
                  最近还有哪些消耗精力的事（可选）
                </label>
                <input
                  id="sup-risk-hint"
                  type="text"
                  maxLength={1000}
                  className="cp-input"
                  value={form.riskHint}
                  onChange={(e) => setForm((prev) => ({ ...prev, riskHint: e.target.value }))}
                  placeholder="例如：近期睡眠很少、工作与带娃压力叠加等"
                />
              </div>
            </div>

            {submitError ? (
              <div className="cp-banner cp-banner-warn" role="alert">
                {submitError}
              </div>
            ) : null}

            <div className="cp-row-between">
              <span className="cp-help">联系方式仅用于必要回访，并受严格隐私保护。</span>
              <button type="submit" className="cp-btn cp-btn-primary" disabled={submitting}>
                {submitting ? "正在提交…" : "提交给督导老师"}
              </button>
            </div>
          </form>

          {/* Right: My Supervision Requests & Teacher Replies Stream */}
          <aside className="cp-card cp-stack-sm" aria-labelledby="sup-mine-heading">
            <div className="cp-row-between">
              <div className="cp-row cp-row-tight">
                <h2 id="sup-mine-heading" className="cp-card-title">
                  我的督导留言与老师回复
                </h2>
                {!staffPreview && myRequests.length > 0 ? (
                  <span className="cp-help cp-tabular-nums">{myRequests.length} 条</span>
                ) : null}
              </div>
              {!staffPreview ? (
                <button
                  type="button"
                  className="cp-btn cp-btn-ghost cp-btn-sm"
                  disabled={myRequestsLoading}
                  onClick={() => loadMyRequests(false)}
                >
                  {myRequestsLoading ? "刷新中…" : "刷新"}
                </button>
              ) : null}
            </div>

            {withdrawNotice ? (
              <p className="cp-help cp-copy-success cp-copy-flush" role="status">
                {withdrawNotice}
              </p>
            ) : null}

            {withdrawError ? (
              <div className="cp-banner cp-banner-warn" role="alert">
                {withdrawError}
              </div>
            ) : null}

            {staffPreview ? (
              <p className="cp-help">
                当前为团队成员预览视图。使用家长或学生本人账号登录后，可在这里查看自己提交过的督导留言进度与老师回复。
              </p>
            ) : myRequestsLoading && myRequests.length === 0 ? (
              <p className="cp-help" aria-live="polite">
                正在读取你的督导留言与回复…
              </p>
            ) : myRequestsError ? (
              <div className="cp-banner cp-banner-warn" role="alert">
                <p className="cp-copy-flush">{myRequestsError}</p>
                <div>
                  <button
                    type="button"
                    className="cp-btn cp-btn-secondary cp-btn-sm"
                    onClick={() => loadMyRequests(false)}
                  >
                    重试读取
                  </button>
                </div>
              </div>
            ) : myRequests.length === 0 ? (
              <div className="cp-sup-empty-stream cp-stack-sm">
                <p className="cp-help cp-copy-flush">
                  你还没有提交过督导留言。提交后，处理进度和老师的温和建议都会直接呈现在这里：
                </p>
                <ol className="cp-sup-empty-steps">
                  <li className="cp-sup-empty-step">
                    <span className="cp-sup-empty-step-num cp-tabular-nums">01</span>
                    <div>
                      <strong>提交留言，待查看</strong>
                      <p className="cp-help cp-copy-flush">老师受理前，你可以随时在这里撤回留言。</p>
                    </div>
                  </li>
                  <li className="cp-sup-empty-step">
                    <span className="cp-sup-empty-step-num cp-tabular-nums">02</span>
                    <div>
                      <strong>团队老师已受理</strong>
                      <p className="cp-help cp-copy-flush">结合你附带的日记或测评线索理解事情脉络。</p>
                    </div>
                  </li>
                  <li className="cp-sup-empty-step">
                    <span className="cp-sup-empty-step-num cp-tabular-nums">03</span>
                    <div>
                      <strong>按排期温和回复（非实时值班）</strong>
                      <p className="cp-help cp-copy-flush">回复会以信笺形式留在下方，支持复制或轻声听。</p>
                    </div>
                  </li>
                </ol>
              </div>
            ) : (
              <div className="cp-sup-stream">
                {myRequests.map((item) => {
                  const statusMeta = getStatusMeta(item.status, item.resolution_reason);
                  const linkedTitle = sanitizeSourceTitle(item.source_title);
                  const replyText = String(item.reply_text || "").trim();
                  const hasReply = Boolean(replyText);
                  const isPending = String(item.status || "").trim().toLowerCase() === "pending";
                  const confirmingWithdraw = confirmWithdrawId === item.id;
                  const isWithdrawing = withdrawingId === item.id;
                  const replyClipId = `sup-reply-${item.id}`;
                  const isSpeakingThis = speech.isPlaying && speech.activeClipId === replyClipId;

                  return (
                    <article key={item.id} className="cp-sup-stream-item">
                      <div className="cp-row-between">
                        <span className={`cp-sup-status cp-sup-status--${statusMeta.tone}`}>
                          {statusMeta.label}
                        </span>
                        <span className="cp-help cp-tabular-nums">
                          {formatDateTime(item.created_at)}
                        </span>
                      </div>

                      {linkedTitle ? (
                        <span className="cp-sup-linked-note">关联记录：{linkedTitle}</span>
                      ) : null}

                      <p className="cp-sup-stream-msg">{item.message}</p>

                      {hasReply ? (
                        <div className="cp-sup-reply-letter">
                          <div className="cp-row-between">
                            <span className="cp-sup-reply-label">老师的回复</span>
                            {item.replied_at ? (
                              <span className="cp-help cp-tabular-nums">
                                {formatDateTime(item.replied_at)}
                              </span>
                            ) : null}
                          </div>
                          <p className="cp-sup-reply-text">{replyText}</p>
                          <div className="cp-sup-reply-actions">
                            <button
                              type="button"
                              className="cp-btn cp-btn-outline cp-btn-sm"
                              onClick={() => handleSpeakReply(item.id, replyText)}
                            >
                              {isSpeakingThis
                                ? speech.isPaused
                                  ? "继续播报"
                                  : "暂停播报"
                                : "轻声听回复"}
                            </button>
                            <button
                              type="button"
                              className="cp-btn cp-btn-outline cp-btn-sm"
                              onClick={() => void handleCopyReply(item.id, replyText)}
                            >
                              {copiedReplyId === item.id ? "已复制回复" : "复制回复"}
                            </button>
                          </div>
                        </div>
                      ) : statusMeta.tone === "closed" ? (
                        <p className="cp-help cp-copy-flush">
                          {formatResolutionReason(item.resolution_reason)}
                        </p>
                      ) : (
                        <div className="cp-stack-xs">
                          <div className="cp-sup-item-ops">
                            <span className="cp-help">
                              老师查看后会把温和建议直接回复在这里。
                            </span>
                            {isPending && !confirmingWithdraw ? (
                              <button
                                type="button"
                                className="cp-diary-item-link is-danger cp-sup-withdraw-btn"
                                onClick={() => {
                                  setConfirmWithdrawId(item.id);
                                  setWithdrawError("");
                                }}
                              >
                                撤回留言
                              </button>
                            ) : null}
                          </div>
                          {isPending && confirmingWithdraw ? (
                            <div className="cp-thermo-del-confirm" role="alert">
                              <span className="cp-help">
                                撤回后将不再进入老师回复队列，确认撤回这条待查看留言吗？
                              </span>
                              <div className="cp-row cp-row-tight">
                                <button
                                  type="button"
                                  className="cp-btn cp-btn-danger cp-btn-sm cp-sup-withdraw-confirm-btn"
                                  disabled={isWithdrawing}
                                  onClick={() => void handleWithdrawRequest(item.id)}
                                >
                                  {isWithdrawing ? "撤回中…" : "确认撤回"}
                                </button>
                                <button
                                  type="button"
                                  className="cp-btn cp-btn-outline cp-btn-sm"
                                  disabled={isWithdrawing}
                                  onClick={() => setConfirmWithdrawId(null)}
                                >
                                  取消
                                </button>
                              </div>
                            </div>
                          ) : null}
                        </div>
                      )}
                    </article>
                  );
                })}
              </div>
            )}
          </aside>
        </div>
      ) : null}
    </CompanionShell>
  );
}
