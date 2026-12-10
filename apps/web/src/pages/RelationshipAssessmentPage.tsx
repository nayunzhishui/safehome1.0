// Author: Antigravity | Date: 2026-12-10 | Tool created by Antigravity
// 大学生关系探索测评页（/relationship-assessment，Stage 13 · W13-11）：
// 青瓷米纸版式 + 响应式登录态订阅 + 三份量表分项说明与家长测评轻出口 +
// 学生端青瓷单选作答控件（>= 44px）与阶段性画像结果卡，严守非诊断与不排名边界。
import { useEffect, useState, useSyncExternalStore } from "react";
import { InkBrushUnderline } from "../components/CompanionMotionFx";
import { AppLink } from "../router";
import type { AssessmentProfilePosition, AssessmentResult, AssessmentWorksheet } from "../../../../shared/types/api";
import {
  getAuthSessionRevision,
  getStoredAuthToken,
  getStoredAuthUser,
  subscribeAuthSession,
} from "../services/authState";
import { formatSafeHomeError, SafeHomeApiClient } from "../services/safehomeApi";
import { useResilientDraft } from "../hooks/useResilientDraft";

const api = new SafeHomeApiClient();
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
    desc: "梳理从“心里想靠近”到“迈出第一步”之间最常卡住的现实顾虑与小台阶。",
  },
] as const;

export function RelationshipAssessmentPage() {
  useSyncExternalStore(subscribeAuthSession, getAuthSessionRevision, getAuthSessionRevision);
  const user = getStoredAuthToken() ? getStoredAuthUser() : null;
  const isStudent = user?.role === "student";

  const [worksheets, setWorksheets] = useState<AssessmentWorksheet[]>([]);
  const [selectedId, setSelectedId] = useState("");
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [result, setResult] = useState<AssessmentResult | null>(null);
  const [profile, setProfile] = useState<AssessmentProfilePosition | null>(null);
  const [message, setMessage] = useState("正在读取关系探索测评…");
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

  useEffect(() => {
    if (!isStudent) return;
    let active = true;
    api
      .listAssessments({ audience_class: "student", q: "关系" })
      .then(async (payload) => {
        const items = payload.items.filter((item) => SCALE_IDS.has(item.id));
        const details = await Promise.all(items.map((item) => api.getAssessment(item.id)));
        if (!active) return;
        setWorksheets(details);
        setSelectedId((current) =>
          current && details.some((item) => item.id === current) ? current : details[0]?.id || "",
        );
        setMessage(details.length ? "请选择一份量表按近期真实感受填写。" : "当前没有可用的关系探索量表。");
      })
      .catch((error) => {
        if (active) setMessage(formatSafeHomeError(error, "量表读取失败，请稍后刷新重试。"));
      });
    return () => {
      active = false;
    };
  }, [isStudent]);

  const worksheet = worksheets.find((item) => item.id === selectedId) || null;
  const totalQuestions = worksheet?.questions.length || 0;
  const answeredCount = worksheet
    ? worksheet.questions.filter((q) => Boolean(answers[q.id])).length
    : 0;

  function selectWorksheet(id: string) {
    setSelectedId(id);
    setAnswers({});
    setResult(null);
    setProfile(null);
  }

  async function submit() {
    if (!worksheet || submitting) return;
    const missing = worksheet.questions.filter((question) => question.required !== false && !answers[question.id]);
    if (missing.length) {
      setMessage(`还有 ${missing.length} 题未填写，请完成后再提交。`);
      return;
    }
    draft.flush();
    setSubmitting(true);
    setSlowSubmitting(false);
    const slowTimer = window.setTimeout(() => setSlowSubmitting(true), 8000);
    try {
      const saved = await api.createAssessmentResult({
        worksheet_id: worksheet.id,
        answers: worksheet.questions.map((question) => ({
          question_id: question.id,
          prompt: question.prompt,
          value: answers[question.id],
        })),
        client_submission_id: draft.clientSubmissionId,
      });
      draft.clear();
      setResult(saved);
      const position = await api.getAssessmentProfilePosition(saved.id);
      setProfile(position);
      setMessage("测评已保存。以下为阶段性画像位置和支持性解释。");
    } catch (error) {
      setMessage(formatSafeHomeError(error, "提交失败，请检查登录状态后重试。"));
    } finally {
      window.clearTimeout(slowTimer);
      setSubmitting(false);
      setSlowSubmitting(false);
    }
  }

  if (!isStudent) {
    return (
      <div className="cp-entry-shell" aria-label="大学生关系探索测评">
        <section className="cp-card cp-entry-hero">
          <div className="cp-stack-sm">
            <span className="cp-kicker">大学生关系探索试点</span>
            <div className="cp-thermo-title-wrap">
              <h1 className="cp-entry-title">大学生关系探索测评</h1>
              <InkBrushUnderline tone="celadon" className="cp-thermo-underline" />
            </div>
            <p className="cp-entry-lead">
              当前仅向已登录的学生试点账号开放。三份量表分别计分，用于帮助理解亲密接近中的感受与节奏，不生成诊断、人格标签或关系能力排名。
            </p>
            <div className="cp-row">
              <AppLink className="cp-btn cp-btn-primary" to="/login?next=%2Frelationship-assessment">
                使用学生账号登录
              </AppLink>
              <AppLink className="cp-btn cp-btn-secondary" to="/student">
                返回学生入口
              </AppLink>
              <AppLink className="cp-btn cp-btn-outline" to="/assessment">
                家长支持性测评中心 →
              </AppLink>
            </div>
          </div>
        </section>

        <section className="cp-card cp-stack" aria-labelledby="rel-scales-overview">
          <h2 id="rel-scales-overview" className="cp-card-title">试点包含的 3 份探索量表</h2>
          <div className="cp-entry-grid-3">
            {REL_SCALE_INTRO.map((item) => (
              <div key={item.title} className="cp-entry-pillar">
                <strong>{item.title}</strong>
                <p className="cp-help cp-copy-flush">{item.desc}</p>
              </div>
            ))}
          </div>
        </section>
      </div>
    );
  }

  return (
    <div className="cp-entry-shell" aria-label="大学生关系探索测评">
      <section className="cp-card cp-stack-sm">
        <div className="cp-row-between">
          <div className="cp-stack-xs">
            <div className="cp-thermo-title-wrap">
              <h1 className="cp-entry-title">大学生关系探索测评</h1>
              <InkBrushUnderline tone="celadon" className="cp-thermo-underline" />
            </div>
            <p className="cp-help cp-copy-flush">
              三份量表分别计分和建模，不生成诊断、人格标签或关系能力排名。
            </p>
          </div>
          <AppLink className="cp-btn cp-btn-outline cp-btn-sm" to="/student">
            ← 返回学生入口
          </AppLink>
        </div>

        <p className="cp-privacy-status is-info" role="status" aria-live="polite">
          {message}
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
                  {item.display_title}（{item.questions.length} 题）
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
              <h2 className="cp-card-title">{worksheet.display_title}</h2>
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
                onClick={() => void submit()}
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

      {result && profile ? (
        <section className="cp-card cp-stack">
          <h2 className="cp-card-title">
            {profile.position?.can_use_interpretation
              ? profile.position.display_name || profile.position.profile_name
              : "本次只保留位置参考"}
          </h2>
          {profile.explanation ? <p className="cp-copy-soft">{profile.explanation}</p> : null}
          {profile.strength_note ? <p className="cp-copy-soft">{profile.strength_note}</p> : null}
          {profile.small_step ? <p className="cp-copy-soft">{profile.small_step}</p> : null}
          {(profile.suggested_assessment_questions || []).length > 0 ? (
            <div className="cp-stack-xs">
              <strong className="cp-privacy-subtitle">可顺手思考的评估问题</strong>
              <ul className="cp-privacy-list">
                {(profile.suggested_assessment_questions || []).map((question) => (
                  <li key={question}>
                    <p>{question}</p>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          {profile.boundary_notice ? <p className="cp-help">{profile.boundary_notice}</p> : null}
          <div className="cp-row">
            <AppLink className="cp-btn cp-btn-primary cp-btn-sm" to="/student">
              返回学生入口
            </AppLink>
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
    </div>
  );
}
