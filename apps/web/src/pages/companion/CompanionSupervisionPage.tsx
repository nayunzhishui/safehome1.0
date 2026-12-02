// Author: Antigravity | Date: 2026-12-02 | Tool created by Antigravity
// 心安处人工督导补充（/companion/supervision）：恢复 11.25 原版督导申请页，
// 按阶段三标准加固登录态同步、异步竞态守卫、提交防重与高危熔断，并对默认 public_2c 渠道 404/403 友好降级。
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
  type SupervisionRecord,
} from "../../services/domains/parentCompanionApi";
import { CompanionShell } from "../../components/CompanionShell";

interface ContextOption {
  type: "" | "diary" | "assessment";
  id: string;
  title: string;
  meta: string;
  sourceTitle: string;
}

interface SupervisionDraft {
  sourceType: "" | "diary" | "assessment";
  sourceId: string;
  message: string;
  contact: string;
  riskHint: string;
}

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
  title: "不关联具体记录",
  meta: "单独提交一条人工支持请求",
  sourceTitle: "",
};

const CHANNEL_UNAVAILABLE_COPY =
  "当前部署渠道暂未开启人工督导队列；若为内部研究或轻 2B 联调，请按运维配置启用对应渠道。如遇紧急风险，请直接进入免费紧急求助联系 12356 / 120 / 110 / 12338。";

function formatDayLabel(iso?: string): string {
  const matched = String(iso || "").match(/^\d{4}-(\d{2})-(\d{2})/);
  return matched ? `${Number(matched[1])}月${Number(matched[2])}日` : "最近";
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

  const preselectedDiaryId = useMemo(() => {
    const sp = new URLSearchParams(location.search);
    return sp.get("diary_id") || "";
  }, [location.search]);

  const [form, setForm] = useState<SupervisionDraft>(INITIAL_DRAFT);
  const [sourceOptions, setSourceOptions] = useState<ContextOption[]>([DEFAULT_OPTION]);
  const [loadingSources, setLoadingSources] = useState(false);
  const [sourceError, setSourceError] = useState("");

  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState("");
  const [channelUnavailable, setChannelUnavailable] = useState(false);
  const [submittedRecord, setSubmittedRecord] = useState<SupervisionRecord | null>(null);

  const mountedRef = useRef(true);
  const sourcesReqSeqRef = useRef(0);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const draft = useResilientDraft<SupervisionDraft>({
    storageKey: "safehome:resilientDraft:supervision",
    submissionPrefix: "supervision",
    value: form,
    restore: (values) => setForm({ ...INITIAL_DRAFT, ...values }),
    hasContent: (v) => Boolean(v.message.trim() || v.contact.trim() || v.riskHint.trim()),
  });

  // Reset per-account state when switching account / logging out
  useEffect(() => {
    setSubmittedRecord(null);
    setSubmitError("");
    setChannelUnavailable(false);
    setSourceError("");
    if (!userId) {
      setSourceOptions([DEFAULT_OPTION]);
      setForm(INITIAL_DRAFT);
    }
  }, [userId]);

  const loadSources = useCallback(() => {
    const seq = ++sourcesReqSeqRef.current;
    if (!userId) {
      setSourceOptions([DEFAULT_OPTION]);
      setLoadingSources(false);
      setSourceError("");
      return;
    }
    setLoadingSources(true);
    setSourceError("");

    let failedCount = 0;
    Promise.all([
      listDiaries({ limit: 8 }).catch(() => {
        failedCount += 1;
        return { items: [] };
      }),
      listAssessmentResults({ limit: 8 }).catch(() => {
        failedCount += 1;
        return { items: [] };
      }),
    ]).then(([diariesRes, assessRes]) => {
      if (!mountedRef.current || seq !== sourcesReqSeqRef.current) return;
      const diaryOpts: ContextOption[] = (diariesRes.items || []).map((d) => ({
        type: "diary",
        id: d.id,
        title: `${formatDayLabel(d.created_at)} 的情绪日记`,
        meta: `${d.scene || "亲子互动"} · ${displayStoredEmotion(d.parent_emotion)}`,
        sourceTitle: `情绪日记 · ${d.scene || d.parent_emotion || "具体事件"}`,
      }));
      const assessOpts: ContextOption[] = (assessRes.items || []).map((a) => ({
        type: "assessment",
        id: a.id,
        title: `${formatDayLabel(a.created_at)} 的测评结果`,
        meta: a.worksheet_title || "支持性测评",
        sourceTitle: `测一测 · ${a.worksheet_title || "支持性测评"}`,
      }));
      setSourceOptions([DEFAULT_OPTION, ...diaryOpts, ...assessOpts]);

      if (preselectedDiaryId && diaryOpts.some((item) => item.id === preselectedDiaryId)) {
        setForm((prev) =>
          prev.sourceId ? prev : { ...prev, sourceType: "diary", sourceId: preselectedDiaryId },
        );
      }
      if (failedCount === 2) {
        setSourceError("关联记录暂未读取，你仍可直接提交支持请求。");
      }
      setLoadingSources(false);
    });
  }, [userId, preselectedDiaryId]);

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
      setSubmitError("请先写下你想请督导老师查看和回应的内容。");
      return;
    }
    if (submitting) return;

    draft.flush(form);
    setSubmitting(true);
    setSubmitError("");
    setChannelUnavailable(false);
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
    } catch (err: unknown) {
      if (!mountedRef.current) return;
      if (isSupervisionChannelUnavailable(err)) {
        setChannelUnavailable(true);
      } else {
        setSubmitError(
          err instanceof Error ? err.message : "提交暂时没能成功，内容仍在草稿里，请稍后再试。",
        );
      }
    } finally {
      if (mountedRef.current) setSubmitting(false);
    }
  };

  const highRiskResult = Boolean(
    isHighRiskTriggered(submittedRecord) || submittedRecord?.risk_level === "high",
  );

  return (
    <CompanionShell
      title="人工督导与支持申请"
      subtitle="当你觉得卡住、需要专业团队老师温和看看这段互动时，可以在这里留言"
      requireAuth
      authPromptTitle="登录后提交人工督导请求"
      authPromptDescription="人工督导回复会安全发送到你的账号内。如遇到紧急安全情况，无需登录即可直接打开永久免费的紧急求助页面。"
    >
      {/* Non-emergency boundary banner */}
      <section className="cp-banner cp-banner-warn" aria-label="服务边界提醒">
        <div className="cp-row-between">
          <div>
            <strong>温馨提示：这里不是实时聊天，也不是紧急危机救助通道</strong>
            <p className="cp-copy-soft cp-meta-offset">
              团队工作人员会在 5 个工作日内查看并补充温和建议。如果此刻存在即时人身安全风险，请不要在这里等待。
            </p>
          </div>
          <AppLink to="/emergency" className="cp-btn cp-btn-danger cp-btn-sm">
            免费紧急求助（12356 / 120 / 110 / 12338）
          </AppLink>
        </div>
      </section>

      {/* Channel unavailable graceful fallback (public_2c 404 / contracted_2b preconditions 403) */}
      {channelUnavailable ? (
        <section className="cp-banner cp-banner-info" role="status" aria-live="polite">
          <strong>当前部署渠道暂未开启人工督导队列</strong>
          <p className="cp-copy-soft">{CHANNEL_UNAVAILABLE_COPY}</p>
          <div className="cp-row">
            <AppLink to="/emergency" className="cp-btn cp-btn-danger cp-btn-sm">
              打开免费紧急求助
            </AppLink>
            <AppLink to="/companion" className="cp-btn cp-btn-outline cp-btn-sm">
              回到今日工作台
            </AppLink>
          </div>
        </section>
      ) : null}

      {/* Post-submit High Risk Banner or Calm Receipt */}
      {submittedRecord && highRiskResult ? (
        <section className="cp-banner-safety" role="alert">
          <h3>你的留言已优先标记，同时请先联系现实中的安全支持</h3>
          <p>
            {submittedRecord.risk?.safe_response ||
              "你在留言中提到了需要优先关注安全的线索。请先联系身边可信赖的人、专业医疗机构或拨打官方援助热线，不要独自硬撑。"}
          </p>
          <div className="cp-row">
            <AppLink to="/emergency" className="cp-btn cp-btn-danger">
              打开免费紧急求助（12356 / 120 / 110 / 12338）
            </AppLink>
          </div>
        </section>
      ) : null}

      {submittedRecord && !highRiskResult ? (
        <section className="cp-card cp-card-tint cp-stack-sm" role="status">
          <span className="cp-kicker">已收到你的申请</span>
          <h2 className="cp-card-title">已提交，工作人员会在 5 个工作日内查看并回复</h2>
          <p className="cp-copy-soft">
            {submittedRecord.sla_notice ||
              "紧急情况请不要在这里等待；如存在现实危险，请优先联系可信任的人、专业机构或当地紧急服务。"}
          </p>
          <div className="cp-row">
            <AppLink to="/companion" className="cp-btn cp-btn-primary cp-btn-sm">
              回到今日工作台
            </AppLink>
          </div>
        </section>
      ) : null}

      <form className="cp-card cp-stack" onSubmit={handleSubmit}>
        <div className="cp-row-between">
          <div>
            <h2 className="cp-card-title">填写人工督导申请</h2>
            <p className="cp-card-subtitle">可选附带一条最近的日记或测评上下文，帮助老师更准确理解处境。</p>
          </div>
          <span className="cp-badge">{draft.saveStatus}</span>
        </div>

        {/* Context Attachment Selection */}
        <div className="cp-field">
          <span className="cp-label">1. 选择一条要附带的记录上下文（可选）</span>
          {loadingSources ? (
            <p className="cp-help" aria-live="polite">
              正在读取最近的日记与测评记录…
            </p>
          ) : (
            <div className="cp-grid-2">
              {sourceOptions.map((opt) => {
                const isSelected =
                  opt.type === selectedOption.type && opt.id === selectedOption.id;
                return (
                  <button
                    key={`${opt.type}-${opt.id || "none"}`}
                    type="button"
                    className={`cp-quick-card-btn${isSelected ? " is-active" : ""}`}
                    aria-pressed={isSelected}
                    onClick={() =>
                      setForm((prev) => ({ ...prev, sourceType: opt.type, sourceId: opt.id }))
                    }
                  >
                    <div className="cp-row-between">
                      <strong>{opt.title}</strong>
                      {isSelected ? <span className="cp-badge cp-badge-green">已选</span> : null}
                    </div>
                    <span>{opt.meta}</span>
                  </button>
                );
              })}
            </div>
          )}
          {sourceError ? (
            <div className="cp-row">
              <span className="cp-help">{sourceError}</span>
              <button type="button" className="cp-btn cp-btn-ghost cp-btn-sm" onClick={loadSources}>
                重新读取
              </button>
            </div>
          ) : null}
        </div>

        {/* Main Message */}
        <div className="cp-field">
          <label className="cp-label" htmlFor="sup-message">
            2. 你想请督导老师帮你看看什么？（必填）
          </label>
          <textarea
            id="sup-message"
            className="cp-textarea"
            value={form.message}
            onChange={(e) => setForm((prev) => ({ ...prev, message: e.target.value }))}
            placeholder="可以写下让你最困扰的片段、试过什么方法、或希望老师重点帮你看哪一步。"
          />
        </div>

        {/* Optional Contact */}
        <div className="cp-grid-2">
          <div className="cp-field">
            <label className="cp-label" htmlFor="sup-contact">
              3. 联系方式（可选，仅督导必要回访可见）
            </label>
            <input
              id="sup-contact"
              type="text"
              className="cp-input"
              value={form.contact}
              onChange={(e) => setForm((prev) => ({ ...prev, contact: e.target.value }))}
              placeholder="手机号、微信号或邮箱（可留空）"
            />
          </div>
          <div className="cp-field">
            <label className="cp-label" htmlFor="sup-risk-hint">
              4. 需要特别留意的线索（可选）
            </label>
            <input
              id="sup-risk-hint"
              type="text"
              className="cp-input"
              value={form.riskHint}
              onChange={(e) => setForm((prev) => ({ ...prev, riskHint: e.target.value }))}
              placeholder="例如：近期睡眠很少、情绪反复波动等"
            />
          </div>
        </div>

        {submitError ? (
          <div className="cp-banner cp-banner-warn" role="alert">
            {submitError}
          </div>
        ) : null}

        <div className="cp-row-between">
          <span className="cp-help">人工支持申请免费开放；联系方式在系统中受权限与脱敏保护。</span>
          <button type="submit" className="cp-btn cp-btn-primary" disabled={submitting}>
            {submitting ? "正在提交…" : "提交人工督导申请"}
          </button>
        </div>
      </form>
    </CompanionShell>
  );
}
