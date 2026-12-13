// Author: Antigravity | Date: 2026-12-13 | Tool created by Antigravity
// 关系探索与关系成长仪表盘页（/relationship-assessment）：
// 对齐小程序 2A-5 全角色正式开放策略（parent / student / researcher / supervisor / admin 登录后均可访问本人记录），
// 集成青瓷米纸外壳（CompanionShell）、关系成长仪表盘（变化曲线、时间线、补充记录、一键建档）与 3 份关系探索量表。
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { CompanionShell } from "../components/CompanionShell";
import { InkBrushUnderline } from "../components/CompanionMotionFx";
import { AppLink, navigate, useLocationState } from "../router";
import {
  getAuthSessionRevision,
  getStoredAuthToken,
  getStoredAuthUser,
  subscribeAuthSession,
} from "../services/authState";
import {
  getAssessmentWorksheet,
  listAssessmentWorksheets,
  submitAssessmentWorksheet,
  type AssessmentResultDetail,
  type AssessmentWorksheetDetail,
} from "../services/domains/assessmentCenterApi";
import { DomainApiError } from "../services/domains/httpClient";
import {
  createRelationshipEnrollment,
  createRelationshipLongitudinalEntry,
  getAssessmentProfilePosition,
  getRelationshipGrowth,
  listRelationshipEnrollments,
  type RelationshipAssessmentProfilePosition,
  type RelationshipCurvePoint,
  type RelationshipEnrollmentItem,
  type RelationshipGrowthData,
} from "../services/domains/relationshipPilotApi";
import { useResilientDraft } from "../hooks/useResilientDraft";

const ALLOWED_ROLES = new Set(["parent", "student", "researcher", "supervisor", "admin"]);

const SCALE_IDS = new Set([
  "regulatory_focus_relationship_18",
  "micro_ysq_relationship_18",
  "relationship_initiation_intention_action",
]);

const REL_SCALE_INTRO = [
  {
    title: "关系调节定向（18 题）",
    desc: "了解在亲密关系与人际接近中，你更偏向主动探索联结，还是优先避免受伤。",
  },
  {
    title: "关系核心图式（18 题）",
    desc: "温和觉察在关系靠近或摩擦时，容易自动浮现的自我评价与期待信念。",
  },
  {
    title: "亲密开启意向与行动",
    desc: "梳理从心里想靠近到迈出第一步之间最常卡住的现实顾虑与小台阶。",
  },
] as const;

const METRIC_LABELS: Record<string, string> = {
  active_social_count: "主动社交次数",
  authentic_expression_count: "真实表达次数",
  approach_willingness: "关系靠近意愿",
  worry_intensity: "担忧强度",
  BI: "关系行动意愿",
  RAP: "近月关系行动",
  PBC: "关系行动可控感",
  SN: "重要他人支持感",
  BENEFIT: "主动关系获益信念",
  THREAT: "综合威胁线索",
};

const TIMELINE_FILTERS = [
  { key: "all", label: "全部" },
  { key: "assessment", label: "测评" },
  { key: "project_task", label: "任务" },
  { key: "record", label: "记录" },
  { key: "report", label: "报告" },
  { key: "researcher_feedback", label: "阶段反馈" },
] as const;

const TIMELINE_KIND_LABELS: Record<string, string> = {
  assessment: "测评",
  project_task: "任务",
  weekly_supplement: "每周补充",
  key_event: "关键事件",
  report: "报告",
  researcher_feedback: "阶段反馈",
  therapeutic_assessment: "共同理解",
  therapeutic_action: "小行动",
};

function formatError(error: unknown, fallback: string): string {
  if (error instanceof DomainApiError && error.message) return error.message;
  if (error instanceof Error && error.message) return error.message;
  return fallback;
}

function formatDateText(value?: string): string {
  if (!value) return "时间待记录";
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value.slice(0, 10);
  const y = parsed.getFullYear();
  const m = String(parsed.getMonth() + 1).padStart(2, "0");
  const d = String(parsed.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function summarizeCurve(points: RelationshipCurvePoint[]): { latest: string; range: string; count: number } {
  const nums = points.map((p) => Number(p.value)).filter((v) => Number.isFinite(v));
  if (!nums.length) return { latest: "--", range: "暂无记录", count: 0 };
  const round = (v: number) => String(Number(v.toFixed(1)));
  const low = Math.min(...nums);
  const high = Math.max(...nums);
  const latest = nums[nums.length - 1];
  const range = nums.length === 1 ? "已留起点" : low === high ? `稳定在 ${round(low)}` : `${round(low)} 至 ${round(high)}`;
  return { latest: round(latest), range, count: nums.length };
}

type PageTab = "growth" | "assessment";
type RecordKind = "weekly_supplement" | "key_event";

export function RelationshipAssessmentPage() {
  useSyncExternalStore(subscribeAuthSession, getAuthSessionRevision, getAuthSessionRevision);
  const location = useLocationState();
  const user = getStoredAuthToken() ? getStoredAuthUser() : null;
  const canAccess = Boolean(user && ALLOWED_ROLES.has(user.role));

  const queryTab = useMemo<PageTab>(() => {
    const raw = new URLSearchParams(location.search || "").get("tab");
    return raw === "assessment" ? "assessment" : "growth";
  }, [location.search]);

  const [activeTab, setActiveTab] = useState<PageTab>(queryTab);
  useEffect(() => {
    setActiveTab(queryTab);
  }, [queryTab]);

  // Growth dashboard state
  const [growth, setGrowth] = useState<RelationshipGrowthData | null>(null);
  const [enrollments, setEnrollments] = useState<RelationshipEnrollmentItem[]>([]);
  const [growthLoading, setGrowthLoading] = useState(false);
  const [growthError, setGrowthError] = useState("");
  const [timelineFilter, setTimelineFilter] = useState<string>("all");
  const [enrolling, setEnrolling] = useState(false);
  const [enrollConsent, setEnrollConsent] = useState(true);
  const [enrollNotice, setEnrollNotice] = useState("");

  // Longitudinal record form state
  const [recordOpen, setRecordOpen] = useState(false);
  const [recordKind, setRecordKind] = useState<RecordKind>("weekly_supplement");
  const [socialCount, setSocialCount] = useState("1");
  const [expressionCount, setExpressionCount] = useState("1");
  const [willingness, setWillingness] = useState("3");
  const [worryIntensity, setWorryIntensity] = useState("2");
  const [setbackCoping, setSetbackCoping] = useState("");
  const [weeklyNote, setWeeklyNote] = useState("");
  const [eventSummary, setEventSummary] = useState("");
  const [eventFeeling, setEventFeeling] = useState("");
  const [recordBusy, setRecordBusy] = useState(false);
  const [recordMessage, setRecordMessage] = useState("");

  // Assessment tab state
  const [worksheets, setWorksheets] = useState<AssessmentWorksheetDetail[]>([]);
  const [selectedId, setSelectedId] = useState("");
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [result, setResult] = useState<AssessmentResultDetail | null>(null);
  const [profile, setProfile] = useState<RelationshipAssessmentProfilePosition | null>(null);
  const [assessmentMessage, setAssessmentMessage] = useState("正在读取关系探索量表…");
  const [submitting, setSubmitting] = useState(false);
  const [slowSubmitting, setSlowSubmitting] = useState(false);

  const draft = useResilientDraft({
    storageKey: "safehome:draft:relationship-assessment",
    submissionPrefix: "relationship-assessment",
    value: { selectedId, answers },
    restore: (saved) => {
      setSelectedId(saved.selectedId || "");
      setAnswers(saved.answers || {});
    },
    hasContent: (saved) => Object.values(saved.answers || {}).some(Boolean),
  });

  const switchTab = (next: PageTab) => {
    setActiveTab(next);
    const suffix = next === "assessment" ? "?tab=assessment" : "?tab=growth";
    navigate(`/relationship-assessment${suffix}`, { replace: true });
  };

  const loadGrowthDashboard = useCallback(async () => {
    if (!canAccess) return;
    setGrowthLoading(true);
    setGrowthError("");
    try {
      const [growthData, enrollmentRes] = await Promise.all([
        getRelationshipGrowth(),
        listRelationshipEnrollments().catch(() => ({ items: [] })),
      ]);
      setGrowth(growthData);
      setEnrollments(enrollmentRes.items || []);
    } catch (error) {
      setGrowthError(formatError(error, "关系成长仪表盘暂时未能读取，请稍后刷新。"));
    } finally {
      setGrowthLoading(false);
    }
  }, [canAccess]);

  useEffect(() => {
    if (!canAccess) return;
    void loadGrowthDashboard();
  }, [canAccess, loadGrowthDashboard]);

  useEffect(() => {
    if (!canAccess) return;
    let active = true;
    listAssessmentWorksheets({ q: "关系" })
      .then(async (payload) => {
        const matched = (payload.items || []).filter((item) => SCALE_IDS.has(item.id));
        const details = await Promise.all(matched.map((item) => getAssessmentWorksheet(item.id)));
        if (!active) return;
        setWorksheets(details);
        setSelectedId((current) =>
          current && details.some((item) => item.id === current) ? current : details[0]?.id || "",
        );
        setAssessmentMessage(details.length ? "请选择一份量表按近期真实感受填写。" : "当前没有可用的关系探索量表。");
      })
      .catch((error) => {
        if (active) setAssessmentMessage(formatError(error, "量表读取失败，请稍后刷新重试。"));
      });
    return () => {
      active = false;
    };
  }, [canAccess]);

  const worksheet = worksheets.find((item) => item.id === selectedId) || null;
  const totalQuestions = worksheet?.questions.length || 0;
  const answeredCount = worksheet
    ? worksheet.questions.filter((q) => Boolean(answers[q.id])).length
    : 0;

  const curveEntries = useMemo(() => {
    if (!growth?.curves) return [];
    return Object.entries(growth.curves)
      .filter(([, points]) => Array.isArray(points) && points.length > 0)
      .map(([key, points]) => ({
        key,
        label: METRIC_LABELS[key] || key,
        ...summarizeCurve(points),
      }));
  }, [growth]);

  const filteredTimeline = useMemo(() => {
    const items = growth?.timeline || [];
    const reversed = [...items].reverse();
    if (timelineFilter === "all") return reversed;
    if (timelineFilter === "record") {
      return reversed.filter((item) => item.type === "weekly_supplement" || item.type === "key_event");
    }
    return reversed.filter((item) => item.type === timelineFilter);
  }, [growth, timelineFilter]);

  function selectWorksheet(id: string) {
    setSelectedId(id);
    setAnswers({});
    setResult(null);
    setProfile(null);
  }

  async function handleStartEnrollment() {
    if (enrolling) return;
    setEnrolling(true);
    setEnrollNotice("");
    try {
      await createRelationshipEnrollment({ research_consent: enrollConsent });
      setEnrollNotice("已开启本人关系探索档案，现在可以记录变化并查看成长轨迹。");
      await loadGrowthDashboard();
    } catch (error) {
      if (error instanceof DomainApiError && error.code === "assessment_required") {
        setEnrollNotice("请先在「关系探索量表」标签完成所需探索量表，再开启连续成长档案。");
      } else {
        setEnrollNotice(formatError(error, "开启档案暂时未完成，请稍后重试。"));
      }
    } finally {
      setEnrolling(false);
    }
  }

  async function handleSaveLongitudinal() {
    const enrollmentId = growth?.latest_enrollment_id;
    if (!enrollmentId || recordBusy) return;
    setRecordMessage("");
    if (recordKind === "key_event" && !eventSummary.trim()) {
      setRecordMessage("请先简要写下这件关键关系事件。");
      return;
    }
    setRecordBusy(true);
    try {
      if (recordKind === "weekly_supplement") {
        await createRelationshipLongitudinalEntry(enrollmentId, {
          entry_type: "weekly_supplement",
          measures: {
            active_social_count: Math.max(0, Number.parseInt(socialCount, 10) || 0),
            authentic_expression_count: Math.max(0, Number.parseInt(expressionCount, 10) || 0),
            setback_coping: setbackCoping.trim() || "先停下来照顾自己再决定下一步",
            approach_willingness: Math.min(5, Math.max(1, Number.parseInt(willingness, 10) || 3)),
            worry_intensity: Math.min(5, Math.max(1, Number.parseInt(worryIntensity, 10) || 2)),
          },
          narratives: weeklyNote.trim() ? { note: weeklyNote.trim() } : {},
        });
        setSetbackCoping("");
        setWeeklyNote("");
      } else {
        await createRelationshipLongitudinalEntry(enrollmentId, {
          entry_type: "key_event",
          narratives: {
            event_summary: eventSummary.trim(),
            ...(eventFeeling.trim() ? { feeling: eventFeeling.trim() } : {}),
          },
        });
        setEventSummary("");
        setEventFeeling("");
      }
      setRecordMessage("补充记录已保存，仪表盘曲线与时间线已更新。");
      setRecordOpen(false);
      await loadGrowthDashboard();
    } catch (error) {
      setRecordMessage(formatError(error, "保存补充记录失败，请检查填写内容后重试。"));
    } finally {
      setRecordBusy(false);
    }
  }

  async function submitAssessment() {
    if (!worksheet || submitting) return;
    const missing = worksheet.questions.filter((question) => question.required !== false && !answers[question.id]);
    if (missing.length) {
      setAssessmentMessage(`还有 ${missing.length} 题未填写，请完成后再提交。`);
      return;
    }
    draft.flush();
    setSubmitting(true);
    setSlowSubmitting(false);
    const slowTimer = window.setTimeout(() => setSlowSubmitting(true), 8000);
    try {
      const saved = await submitAssessmentWorksheet({
        worksheet_id: worksheet.id,
        answers: worksheet.questions.map((question) => ({
          question_id: question.id,
          value: answers[question.id],
        })),
        client_submission_id: draft.clientSubmissionId,
      });
      draft.clear();
      setResult(saved);
      const position = await getAssessmentProfilePosition(saved.id).catch(() => null);
      setProfile(position);
      setAssessmentMessage("测评已保存。以下为阶段性画像位置和支持性解释。");
      void loadGrowthDashboard();
    } catch (error) {
      setAssessmentMessage(formatError(error, "提交失败，请检查登录状态后重试。"));
    } finally {
      window.clearTimeout(slowTimer);
      setSubmitting(false);
      setSlowSubmitting(false);
    }
  }

  return (
    <CompanionShell
      title="关系探索与成长仪表盘"
      subtitle="追踪你在亲密关系与日常互动中的靠近意愿、担忧变化与阶段性观察，仅本人可见，不生成诊断或排名。"
      requireAuth
      authPromptTitle="登录后查看你的关系成长仪表盘"
      authPromptDescription="所有已登录账号均可查看本人关系成长曲线、时间线并完成关系探索量表，网页与小程序记录互通。"
    >
      <div className="cp-stack" aria-label="关系探索与成长仪表盘">
        <section className="cp-card cp-stack-sm">
          <div className="cp-row-between">
            <div className="cp-stack-xs">
              <div className="cp-thermo-title-wrap">
                <h2 className="cp-card-title">本人关系成长视图</h2>
                <InkBrushUnderline tone="celadon" className="cp-thermo-underline" />
              </div>
              <p className="cp-help cp-copy-flush">
                记录仅作为温和的自我观察与讨论线索，不做人格贴标签或能力高低评价。
              </p>
            </div>
            <div className="cp-pills" role="tablist" aria-label="关系探索视图切换">
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === "growth"}
                className={`cp-pill${activeTab === "growth" ? " is-active" : ""}`}
                onClick={() => switchTab("growth")}
              >
                关系成长仪表盘
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === "assessment"}
                className={`cp-pill${activeTab === "assessment" ? " is-active" : ""}`}
                onClick={() => switchTab("assessment")}
              >
                关系探索量表
              </button>
            </div>
          </div>
        </section>

        {activeTab === "growth" ? (
          <>
            <section className="cp-card cp-stack">
              <div className="cp-row-between">
                <div className="cp-stack-xs">
                  <h2 className="cp-card-title">阶段变化概览</h2>
                  <p className="cp-copy-soft cp-copy-flush">
                    {growthLoading
                      ? "正在整理你的关系成长轨迹…"
                      : growth?.growth_report?.change_summary || "尚未建立关系探索档案；先完成量表或补充一条观察，即可点亮变化曲线。"}
                  </p>
                </div>
                <div className="cp-row">
                  <button
                    type="button"
                    className="cp-btn cp-btn-outline cp-btn-sm"
                    disabled={growthLoading}
                    onClick={() => {
                      void loadGrowthDashboard();
                    }}
                  >
                    {growthLoading ? "刷新中…" : "刷新轨迹"}
                  </button>
                  {growth?.can_record ? (
                    <button
                      type="button"
                      className="cp-btn cp-btn-primary cp-btn-sm"
                      onClick={() => {
                        setRecordMessage("");
                        setRecordOpen((open) => !open);
                      }}
                    >
                      {recordOpen ? "收起记录" : "记一条补充观察"}
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="cp-btn cp-btn-primary cp-btn-sm"
                      onClick={() => switchTab("assessment")}
                    >
                      先做关系探索量表
                    </button>
                  )}
                </div>
              </div>

              {growthError ? (
                <p className="cp-privacy-status is-error" role="alert">
                  {growthError}
                </p>
              ) : null}

              {!growth?.can_record && !growthLoading ? (
                <div className="cp-privacy-subblock cp-stack-sm">
                  <strong className="cp-privacy-subtitle">开启本人连续成长档案</strong>
                  <p className="cp-help cp-copy-flush">
                    已完成关系探索量表后，可一键建立关系成长档案以记录每周变化与关键事件（当前已建档 {enrollments.length} 次）。
                  </p>
                  <label className="cp-row" style={{ gap: "8px", cursor: "pointer" }}>
                    <input
                      type="checkbox"
                      checked={enrollConsent}
                      onChange={(e) => setEnrollConsent(e.target.checked)}
                    />
                    <span className="cp-help">同步开启匿名成长轨迹统计（可随时在隐私中心撤回）</span>
                  </label>
                  <div className="cp-row">
                    <button
                      type="button"
                      className="cp-btn cp-btn-secondary cp-btn-sm"
                      disabled={enrolling}
                      onClick={() => {
                        void handleStartEnrollment();
                      }}
                    >
                      {enrolling ? "正在建档…" : "开启关系探索档案"}
                    </button>
                    <AppLink to="/assessment" className="cp-btn cp-btn-outline cp-btn-sm">
                      查看全部 33 份测评
                    </AppLink>
                  </div>
                  {enrollNotice ? (
                    <p className="cp-privacy-status is-info" role="status">
                      {enrollNotice}
                    </p>
                  ) : null}
                </div>
              ) : null}

              {recordOpen && growth?.can_record ? (
                <div className="cp-privacy-subblock cp-stack-sm">
                  <div className="cp-row-between">
                    <strong className="cp-privacy-subtitle">新增连续成长记录</strong>
                    <div className="cp-pills" role="tablist" aria-label="记录类型">
                      <button
                        type="button"
                        role="tab"
                        aria-selected={recordKind === "weekly_supplement"}
                        className={`cp-pill${recordKind === "weekly_supplement" ? " is-active" : ""}`}
                        onClick={() => setRecordKind("weekly_supplement")}
                      >
                        每周补充测量
                      </button>
                      <button
                        type="button"
                        role="tab"
                        aria-selected={recordKind === "key_event"}
                        className={`cp-pill${recordKind === "key_event" ? " is-active" : ""}`}
                        onClick={() => setRecordKind("key_event")}
                      >
                        关键关系事件
                      </button>
                    </div>
                  </div>

                  {recordKind === "weekly_supplement" ? (
                    <div className="cp-stack-sm">
                      <div className="cp-entry-grid-3">
                        <label className="cp-stack-xs">
                          <span className="cp-help">本周主动社交次数</span>
                          <input
                            type="number"
                            min={0}
                            max={99}
                            value={socialCount}
                            onChange={(e) => setSocialCount(e.target.value)}
                          />
                        </label>
                        <label className="cp-stack-xs">
                          <span className="cp-help">本周真实表达次数</span>
                          <input
                            type="number"
                            min={0}
                            max={99}
                            value={expressionCount}
                            onChange={(e) => setExpressionCount(e.target.value)}
                          />
                        </label>
                        <label className="cp-stack-xs">
                          <span className="cp-help">关系靠近意愿（1 到 5）</span>
                          <input
                            type="number"
                            min={1}
                            max={5}
                            value={willingness}
                            onChange={(e) => setWillingness(e.target.value)}
                          />
                        </label>
                        <label className="cp-stack-xs">
                          <span className="cp-help">担忧强度（1 到 5）</span>
                          <input
                            type="number"
                            min={1}
                            max={5}
                            value={worryIntensity}
                            onChange={(e) => setWorryIntensity(e.target.value)}
                          />
                        </label>
                      </div>
                      <label className="cp-stack-xs">
                        <span className="cp-help">遇到小挫折时你是怎么稳住自己的</span>
                        <input
                          type="text"
                          value={setbackCoping}
                          onChange={(e) => setSetbackCoping(e.target.value)}
                          placeholder="例如：先停下来喝口水，没有马上责怪自己"
                        />
                      </label>
                      <label className="cp-stack-xs">
                        <span className="cp-help">补充说明（可选）</span>
                        <textarea
                          rows={2}
                          value={weeklyNote}
                          onChange={(e) => setWeeklyNote(e.target.value)}
                          placeholder="记一句这周最想留住的小发现"
                        />
                      </label>
                    </div>
                  ) : (
                    <div className="cp-stack-sm">
                      <label className="cp-stack-xs">
                        <span className="cp-help">发生了什么关键互动</span>
                        <textarea
                          rows={3}
                          value={eventSummary}
                          onChange={(e) => setEventSummary(e.target.value)}
                          placeholder="简短写下让你印象较深的一次沟通、靠近或卡住的瞬间"
                        />
                      </label>
                      <label className="cp-stack-xs">
                        <span className="cp-help">当时的感受与身体信号（可选）</span>
                        <input
                          type="text"
                          value={eventFeeling}
                          onChange={(e) => setEventFeeling(e.target.value)}
                          placeholder="例如：有点紧张但说完后松了一口气"
                        />
                      </label>
                    </div>
                  )}

                  <div className="cp-row">
                    <button
                      type="button"
                      className="cp-btn cp-btn-primary cp-btn-sm"
                      disabled={recordBusy}
                      onClick={() => {
                        void handleSaveLongitudinal();
                      }}
                    >
                      {recordBusy ? "保存中…" : "保存这条观察"}
                    </button>
                    <button
                      type="button"
                      className="cp-btn cp-btn-outline cp-btn-sm"
                      onClick={() => setRecordOpen(false)}
                    >
                      取消
                    </button>
                  </div>
                </div>
              ) : null}

              {recordMessage ? (
                <p className="cp-privacy-status is-info" role="status">
                  {recordMessage}
                </p>
              ) : null}

              {curveEntries.length > 0 ? (
                <div className="cp-entry-grid-3" aria-label="关系成长核心指标">
                  {curveEntries.map((item) => (
                    <div key={item.key} className="cp-entry-pillar">
                      <span className="cp-help">{item.label}</span>
                      <strong className="cp-tabular-nums" style={{ fontSize: "1.4rem" }}>
                        {item.latest}
                      </strong>
                      <p className="cp-help cp-copy-flush">
                        累计 {item.count} 次记录，区间：{item.range}
                      </p>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="cp-entry-grid-3">
                  {REL_SCALE_INTRO.map((item) => (
                    <div key={item.title} className="cp-entry-pillar">
                      <strong>{item.title}</strong>
                      <p className="cp-help cp-copy-flush">{item.desc}</p>
                    </div>
                  ))}
                </div>
              )}

              {growth?.growth_report?.next_step ? (
                <p className="cp-copy-soft cp-copy-flush">
                  温和下一步：{growth.growth_report.next_step}
                </p>
              ) : null}
              <p className="cp-help cp-copy-flush">
                {growth?.growth_report?.boundary_notice || "成长报告只记录变化和探索线索，不构成诊断或关系能力评价，也不构成疗效证明。"}
              </p>
            </section>

            <section className="cp-card cp-stack" aria-labelledby="rel-timeline-title">
              <div className="cp-row-between">
                <h2 id="rel-timeline-title" className="cp-card-title">关系成长时间线</h2>
                <div className="cp-pills" role="tablist" aria-label="时间线筛选">
                  {TIMELINE_FILTERS.map((f) => {
                    const active = timelineFilter === f.key;
                    return (
                      <button
                        key={f.key}
                        type="button"
                        role="tab"
                        aria-selected={active}
                        className={`cp-pill${active ? " is-active" : ""}`}
                        onClick={() => setTimelineFilter(f.key)}
                      >
                        {f.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {filteredTimeline.length > 0 ? (
                <ul className="cp-privacy-list">
                  {filteredTimeline.map((item) => (
                    <li key={`${item.type}-${item.id}`}>
                      <div className="cp-row-between">
                        <strong>{item.title}</strong>
                        <span className="cp-grw-tag cp-tabular-nums">
                          {TIMELINE_KIND_LABELS[item.type] || "记录"} / {formatDateText(item.created_at)}
                        </span>
                      </div>
                      {item.summary ? <p className="cp-help cp-copy-flush">{item.summary}</p> : null}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="cp-help cp-copy-flush">
                  当前筛选下暂无记录。你可以先填写一份关系探索量表，或在建档后补充每周观察。
                </p>
              )}
            </section>
          </>
        ) : (
          <>
            <section className="cp-card cp-stack-sm">
              <p className="cp-privacy-status is-info" role="status" aria-live="polite">
                {assessmentMessage}
              </p>

              {worksheets.length > 0 ? (
                <div className="cp-pills" role="tablist" aria-label="选择关系探索量表">
                  {worksheets.map((item) => {
                    const active = item.id === selectedId;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        role="tab"
                        aria-selected={active}
                        className={`cp-pill${active ? " is-active" : ""}`}
                        onClick={() => selectWorksheet(item.id)}
                      >
                        {item.display_title || item.source_title}（{item.questions.length} 题）
                      </button>
                    );
                  })}
                </div>
              ) : null}
            </section>

            {worksheet && !result ? (
              <section className="cp-card cp-stack">
                <div className="cp-row-between">
                  <div className="cp-stack-xs">
                    <h2 className="cp-card-title">{worksheet.display_title || worksheet.source_title}</h2>
                    {worksheet.instructions ? <p className="cp-copy-soft cp-copy-flush">{worksheet.instructions}</p> : null}
                  </div>
                  <span className="cp-grw-tag cp-tabular-nums">
                    已答 {answeredCount} / {totalQuestions} 题
                  </span>
                </div>

                <div className="cp-stack">
                  {worksheet.questions.map((question, index) => (
                    <fieldset className="cp-rel-question" key={question.id}>
                      <legend className="cp-rel-legend">
                        <span className="cp-tabular-nums">{index + 1}.</span> {question.prompt}
                      </legend>
                      <div className="cp-rel-options">
                        {(question.options || []).map((option) => {
                          const selected = answers[question.id] === option.value;
                          return (
                            <button
                              key={option.value}
                              type="button"
                              aria-pressed={selected}
                              className={`cp-rel-option-btn${selected ? " is-active" : ""}`}
                              onClick={() =>
                                setAnswers((current) => ({ ...current, [question.id]: option.value }))
                              }
                            >
                              {option.label}
                            </button>
                          );
                        })}
                      </div>
                    </fieldset>
                  ))}
                </div>

                <div className="cp-stack-xs">
                  <p className="cp-help cp-copy-flush" aria-live="polite">
                    {draft.restored ? "已恢复本机草稿：" : ""}
                    {draft.saveStatus}
                  </p>
                  {slowSubmitting ? (
                    <p className="cp-privacy-status is-info">网络响应较慢；草稿仍在本机，请不要重复提交。</p>
                  ) : null}
                  <div className="cp-row">
                    <button
                      className="cp-btn cp-btn-primary"
                      disabled={submitting}
                      type="button"
                      onClick={() => void submitAssessment()}
                    >
                      {submitting ? "正在提交…" : "提交并查看阶段性画像"}
                    </button>
                  </div>
                  {worksheet.result_disclaimer ? (
                    <p className="cp-help cp-copy-flush">{worksheet.result_disclaimer}</p>
                  ) : null}
                </div>
              </section>
            ) : null}

            {result ? (
              <section className="cp-card cp-stack">
                <h2 className="cp-card-title">
                  {profile?.position?.can_use_interpretation
                    ? profile.position.display_name || profile.position.profile_name
                    : "本次结果已保存"}
                </h2>
                {profile?.explanation ? <p className="cp-copy-soft">{profile.explanation}</p> : null}
                {profile?.strength_note ? <p className="cp-copy-soft">{profile.strength_note}</p> : null}
                {profile?.small_step ? <p className="cp-copy-soft">{profile.small_step}</p> : null}
                {(profile?.suggested_assessment_questions || []).length > 0 ? (
                  <div className="cp-stack-xs">
                    <strong className="cp-privacy-subtitle">可顺手思考的评估问题</strong>
                    <ul className="cp-privacy-list">
                      {(profile?.suggested_assessment_questions || []).map((question) => (
                        <li key={question}>
                          <p>{question}</p>
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null}
                {profile?.boundary_notice ? <p className="cp-help">{profile.boundary_notice}</p> : null}
                <div className="cp-row">
                  <button
                    type="button"
                    className="cp-btn cp-btn-primary cp-btn-sm"
                    onClick={() => switchTab("growth")}
                  >
                    查看关系成长仪表盘
                  </button>
                  <button
                    type="button"
                    className="cp-btn cp-btn-outline cp-btn-sm"
                    onClick={() => {
                      setResult(null);
                      setProfile(null);
                      setAnswers({});
                    }}
                  >
                    填写另一份量表
                  </button>
                </div>
              </section>
            ) : null}
          </>
        )}
      </div>
    </CompanionShell>
  );
}
