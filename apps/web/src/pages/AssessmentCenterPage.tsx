// Author: Antigravity | Date: 2026-12-02 | Tool created by Antigravity
// Web 统一「支持性测评中心」（P4-06）：
// 与小程序全量 33 份分类量表齐平（全部 / 家长育儿 / 成人自我照顾 / 学生自助），
// 支持主题分组检索、专注作答、草稿续答、未满 14 周岁监护知情确认、维度可视化报告与推荐练习卡闭环。
import React, { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { motion } from "motion/react";
import { CompanionShell } from "../components/CompanionShell";
import { AppLink, navigate, useLocationState } from "../router";
import {
  getAuthSessionRevision,
  getUser,
  subscribeAuthSession,
} from "../services/authState";
import {
  getAssessmentWorksheet,
  getMyAssessmentResult,
  listAssessmentWorksheets,
  listMyAssessmentResults,
  submitAssessmentWorksheet,
  type AssessmentDimensionGuide,
  type AssessmentDimensionScore,
  type AssessmentResultDetail,
  type AssessmentSummaryItem,
  type AssessmentWorksheetDetail,
} from "../services/domains/assessmentCenterApi";
import { listTrainingCards, type TrainingCardItem } from "../services/domains/parentCompanionApi";

type AudienceFilter = "all" | "parent" | "adult" | "student";

const AUDIENCE_TABS: ReadonlyArray<{ key: AudienceFilter; label: string }> = [
  { key: "all", label: "全部量表" },
  { key: "parent", label: "家长育儿" },
  { key: "adult", label: "成人自我照顾" },
  { key: "student", label: "学生自助" },
];

const AUDIENCE_LABELS: Record<string, string> = {
  parent: "家长育儿",
  adult: "成人自我照顾",
  student: "学生自助",
};

interface ThemeGroup {
  key: string;
  label: string;
  description: string;
}

const THEME_GROUPS: readonly ThemeGroup[] = [
  { key: "parenting", label: "养育压力与亲子反思", description: "梳理带娃消耗、反思习惯与沟通余地" },
  { key: "compassion", label: "自我关怀与正念减压", description: "观察对自己的苛责倾向、觉察与接纳空间" },
  { key: "emotion", label: "情绪调节与状态自查", description: "了解近期情绪波动、压力与身心负荷" },
  { key: "resilience", label: "心理韧性与社会支持", description: "盘点抗压弹性、生活满意度与身边资源" },
  { key: "student_growth", label: "学业投入与青春期成长", description: "帮助学生看清学习动力、弹性与归因习惯" },
  { key: "relationship", label: "人际沟通与关系探索", description: "理解关系里的期待、担心与主动表达" },
  { key: "lifestyle", label: "性格特征与生活方式", description: "认识个人风格与日常身心照料节奏" },
];

function resolveThemeKey(item: AssessmentSummaryItem): string {
  const id = item.id || "";
  const node = item.reflex_node || "";
  const aud = item.audience_class || "";

  if (aud === "parent") return "parenting";
  if (id.includes("compassion") || id.includes("mindful") || id.includes("fmi_") || node === "awareness" || node === "acceptance") {
    return "compassion";
  }
  if (node === "relationship_support" || id.includes("relationship")) {
    return "relationship";
  }
  if (aud === "student") {
    return "student_growth";
  }
  if (id.includes("gad7") || id.includes("phq9") || id.includes("ghq12") || id.includes("erq") || id.includes("epq")) {
    return "emotion";
  }
  if (id.includes("resilience") || id.includes("psss") || id.includes("swls") || node === "resource" || node === "outcome") {
    return "resilience";
  }
  return "lifestyle";
}

function estimateMinutes(questionCount: number): string {
  const mins = Math.max(1, Math.round(questionCount / 5));
  return `约 ${mins} 分钟`;
}

function cleanWorksheetTitle(item: AssessmentSummaryItem): string {
  return (item.display_title || item.source_title || item.id).trim();
}

function formatDate(iso?: string | null): string {
  if (!iso) return "";
  return String(iso).slice(0, 16).replace("T", " ");
}

function draftKey(userId: string, worksheetId: string): string {
  return `safehome:assessmentDraft:${userId || "guest"}:${worksheetId}`;
}

function readDraft(key: string): Record<string, string> {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function writeDraft(key: string, values: Record<string, string>): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(values));
  } catch {
    // Ignore storage quota errors in restricted browsers
  }
}

function clearDraft(key: string): void {
  try {
    window.localStorage.removeItem(key);
  } catch {
    // Ignore storage errors
  }
}

function normalizeDimensionGuides(
  raw?:
    | AssessmentDimensionGuide[]
    | { items?: AssessmentDimensionGuide[]; boundary?: string }
    | Record<string, AssessmentDimensionGuide>,
): AssessmentDimensionGuide[] {
  if (!raw) return [];
  if (Array.isArray(raw)) return raw;
  if ("items" in raw && Array.isArray(raw.items)) {
    return raw.items;
  }
  return Object.entries(raw).map(([key, item]) => ({
    key,
    ...(typeof item === "object" && item ? item : {}),
  }));
}

function computeBarPercent(dim: AssessmentDimensionScore): { pct: number; displayVal: string; rangeText: string } {
  const val = typeof dim.mean === "number"
    ? dim.mean
    : typeof dim.average === "number"
      ? dim.average
      : typeof dim.score === "number"
        ? dim.score
        : typeof dim.sum === "number"
          ? dim.sum
          : 0;
  const min = typeof dim.min === "number" ? dim.min : 0;
  const max = typeof dim.max === "number" && dim.max > min ? dim.max : Math.max(5, val || 5);
  const pct = Math.max(4, Math.min(100, Math.round(((val - min) / (max - min)) * 100)));
  const displayVal = Number.isInteger(val) ? String(val) : val.toFixed(2);
  const rangeText = `量尺 ${min} 至 ${max}`;
  return { pct, displayVal, rangeText };
}

export function AssessmentCenterPage() {
  useSyncExternalStore(subscribeAuthSession, getAuthSessionRevision, getAuthSessionRevision);
  const location = useLocationState();
  const user = getUser();
  const userId = user?.id || "";

  const cleanPath = location.pathname.replace(/\/+$/, "") || "/assessment";
  const playMatch = cleanPath.match(/^\/assessment\/play\/([^/]+)$/);
  const resultMatch = cleanPath.match(/^\/assessment\/results\/([^/]+)$/);
  const activeWorksheetId = playMatch ? decodeURIComponent(playMatch[1]) : "";
  const activeResultId = resultMatch ? decodeURIComponent(resultMatch[1]) : "";

  if (activeWorksheetId) {
    return <AssessmentPlayView worksheetId={activeWorksheetId} userId={userId} />;
  }
  if (activeResultId) {
    return <AssessmentResultView resultId={activeResultId} userId={userId} />;
  }
  return <AssessmentCatalogView userId={userId} />;
}

function AssessmentCatalogView({ userId }: { userId: string }) {
  const [items, setItems] = useState<AssessmentSummaryItem[]>([]);
  const [boundaryNotice, setBoundaryNotice] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [audience, setAudience] = useState<AudienceFilter>("all");
  const [keyword, setKeyword] = useState("");
  const [recentResults, setRecentResults] = useState<AssessmentResultDetail[]>([]);
  const [resultsLoading, setResultsLoading] = useState(false);

  const loadCatalog = useCallback(() => {
    setLoading(true);
    setError("");
    listAssessmentWorksheets()
      .then((res) => {
        setItems(res.items || []);
        setBoundaryNotice(res.boundary_notice || "");
        setLoading(false);
      })
      .catch((err) => {
        setError(err instanceof Error ? err.message : "加载量表目录失败，请稍后重试。");
        setLoading(false);
      });
  }, []);

  useEffect(() => {
    loadCatalog();
  }, [loadCatalog]);

  useEffect(() => {
    if (!userId) {
      setRecentResults([]);
      return;
    }
    let cancelled = false;
    setResultsLoading(true);
    listMyAssessmentResults(6)
      .then((res) => {
        if (!cancelled) {
          setRecentResults(res.items || []);
          setResultsLoading(false);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setRecentResults([]);
          setResultsLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [userId]);

  const audienceCounts = useMemo(() => {
    const counts: Record<AudienceFilter, number> = {
      all: items.length,
      parent: 0,
      adult: 0,
      student: 0,
    };
    items.forEach((item) => {
      const k = item.audience_class;
      if (k === "parent" || k === "adult" || k === "student") {
        counts[k] += 1;
      }
    });
    return counts;
  }, [items]);

  const filteredItems = useMemo(() => {
    const q = keyword.trim().toLowerCase();
    return items.filter((item) => {
      if (audience !== "all" && item.audience_class !== audience) return false;
      if (!q) return true;
      const haystack = [
        cleanWorksheetTitle(item),
        item.category || "",
        AUDIENCE_LABELS[item.audience_class || ""] || "",
        (item.search_keywords || []).join(" "),
      ]
        .join(" ")
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [items, audience, keyword]);

  const groupedSections = useMemo(() => {
    const bucket = new Map<string, AssessmentSummaryItem[]>();
    filteredItems.forEach((item) => {
      const k = resolveThemeKey(item);
      const list = bucket.get(k) || [];
      list.push(item);
      bucket.set(k, list);
    });
    return THEME_GROUPS.filter((g) => (bucket.get(g.key) || []).length > 0).map((g) => ({
      ...g,
      items: bucket.get(g.key) || [],
    }));
  }, [filteredItems]);

  const titleMap = useMemo(() => {
    const map: Record<string, string> = {};
    items.forEach((it) => {
      map[it.id] = cleanWorksheetTitle(it);
    });
    return map;
  }, [items]);

  return (
    <CompanionShell
      title="支持性测评中心"
      subtitle="涵盖家长育儿、成人自我照顾与学生自助，共 33 份分类自评，在线作答即时查看维度解读与练习建议。"
    >
      <div className="ac-page">
        {/* 顶部筛选与检索区 */}
        <section className="ac-toolbar" aria-label="测评分类筛选">
          <div className="ac-aud-tabs" role="tablist" aria-label="按适用人群切换">
            {AUDIENCE_TABS.map((tab) => {
              const active = audience === tab.key;
              return (
                <button
                  key={tab.key}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  className={`ac-aud-tab${active ? " is-active" : ""}`}
                  onClick={() => setAudience(tab.key)}
                >
                  {active ? (
                    <motion.span
                      layoutId="ac-aud-pill"
                      className="ac-aud-pill"
                      transition={{ type: "spring", stiffness: 320, damping: 30 }}
                    />
                  ) : null}
                  <span className="ac-aud-tab-text">
                    {tab.label}
                    <span className="ac-aud-count">{audienceCounts[tab.key]}</span>
                  </span>
                </button>
              );
            })}
          </div>

          <div className="ac-search-row">
            <label className="ac-search-box">
              <span className="cp-sr-only">搜索量表名称或主题</span>
              <input
                type="search"
                value={keyword}
                onChange={(e) => setKeyword(e.target.value)}
                placeholder="搜量表名或关注主题，例如：倦怠、自我关怀、反思、焦虑、学习投入…"
              />
            </label>
            <div className="ac-special-links">
              <AppLink className="cp-btn cp-btn-outline cp-btn-sm" to="/assessment/comprehensive">
                综合家长问卷
              </AppLink>
              <AppLink className="cp-btn cp-btn-outline cp-btn-sm" to="/relationship-assessment">
                亲子关系评估
              </AppLink>
            </div>
          </div>
        </section>

        {/* 最近测评记录（已登录且有记录时展示） */}
        {userId && (resultsLoading || recentResults.length > 0) ? (
          <section className="ac-recent" aria-label="我的近期自评记录">
            <div className="ac-section-head">
              <h2>近期自评记录</h2>
              <span className="cp-help">共 {recentResults.length} 条</span>
            </div>
            {resultsLoading ? (
              <p className="cp-help">正在读取你的近期记录…</p>
            ) : (
              <div className="ac-recent-list">
                {recentResults.map((rec) => (
                  <AppLink
                    key={rec.id}
                    to={`/assessment/results/${encodeURIComponent(rec.id)}`}
                    className="ac-recent-row"
                  >
                    <div className="ac-recent-main">
                      <strong>{rec.worksheet_title || titleMap[rec.worksheet_id] || rec.worksheet_id}</strong>
                      <span>{formatDate(rec.created_at)}</span>
                    </div>
                    <span className="ac-row-action">查看报告</span>
                  </AppLink>
                ))}
              </div>
            )}
          </section>
        ) : null}

        {/* 主体量表目录 */}
        {loading ? (
          <section className="ac-state-box" aria-live="polite">
            <p>正在加载全部支持性测评量表…</p>
          </section>
        ) : error ? (
          <section className="ac-state-box" aria-live="polite">
            <p>{error}</p>
            <button type="button" className="cp-btn cp-btn-secondary cp-btn-sm" onClick={loadCatalog}>
              重新加载
            </button>
          </section>
        ) : groupedSections.length === 0 ? (
          <section className="ac-state-box" aria-live="polite">
            <p>没有找到匹配的量表，换个关键词或切换到「全部量表」试试。</p>
            <button
              type="button"
              className="cp-btn cp-btn-secondary cp-btn-sm"
              onClick={() => {
                setKeyword("");
                setAudience("all");
              }}
            >
              清空筛选
            </button>
          </section>
        ) : (
          <div className="ac-groups">
            {groupedSections.map((group) => (
              <section key={group.key} className="ac-group" aria-labelledby={`ac-group-${group.key}`}>
                <div className="ac-group-head">
                  <div>
                    <h2 id={`ac-group-${group.key}`}>{group.label}</h2>
                    <p className="cp-help">{group.description}</p>
                  </div>
                  <span className="ac-group-count">{group.items.length} 份</span>
                </div>

                <div className="ac-list">
                  {group.items.map((item) => {
                    const isSensitive = Boolean(item.sensitive_category && item.sensitive_category !== "none");
                    return (
                      <AppLink
                        key={item.id}
                        to={`/assessment/play/${encodeURIComponent(item.id)}`}
                        className="ac-item-row"
                      >
                        <div className="ac-item-info">
                          <div className="ac-item-title-line">
                            <strong className="ac-item-title">{cleanWorksheetTitle(item)}</strong>
                            {isSensitive ? (
                              <span className="ac-tag-soft">含情绪状态核查</span>
                            ) : null}
                          </div>
                          <div className="ac-item-meta">
                            <span>{AUDIENCE_LABELS[item.audience_class || ""] || item.category || "自助自评"}</span>
                            <span>{item.question_count} 题</span>
                            <span>{estimateMinutes(item.question_count)}</span>
                          </div>
                        </div>
                        <span className="ac-item-cta">开始自评</span>
                      </AppLink>
                    );
                  })}
                </div>
              </section>
            ))}
          </div>
        )}

        <footer className="ac-disclaimer">
          <p>
            {boundaryNotice ||
              "全部自评量表仅用于日常自我观察、情绪梳理与练习参考，不替代医院精神心理科临床诊断或治疗。"}
          </p>
        </footer>
      </div>
    </CompanionShell>
  );
}

function AssessmentPlayView({
  worksheetId,
  userId,
}: {
  worksheetId: string;
  userId: string;
}) {
  const [worksheet, setWorksheet] = useState<AssessmentWorksheetDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [viewMode, setViewMode] = useState<"focus" | "all">("focus");
  const [currentIdx, setCurrentIdx] = useState(0);
  const [minorGuardianChecked, setMinorGuardianChecked] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState("");

  const key = useMemo(() => draftKey(userId, worksheetId), [userId, worksheetId]);
  const submissionIdRef = useRef<string>("");

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError("");
    setSubmitError("");
    setCurrentIdx(0);
    setMinorGuardianChecked(false);
    submissionIdRef.current = "";

    getAssessmentWorksheet(worksheetId)
      .then((detail) => {
        if (cancelled) return;
        setWorksheet(detail);
        const restored = readDraft(key);
        setAnswers(restored);
        // Jump to first unanswered question if draft exists
        const firstEmpty = (detail.questions || []).findIndex(
          (q) => !String(restored[q.id] || "").trim(),
        );
        if (firstEmpty >= 0) setCurrentIdx(firstEmpty);
        setLoading(false);
      })
      .catch((err) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : "未能加载这份量表，请稍后重试。");
        setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [worksheetId, key]);

  const questions = worksheet?.questions || [];
  const totalCount = questions.length;
  const requiredQuestions = useMemo(
    () => questions.filter((q) => q.required !== false),
    [questions],
  );
  const answeredCount = useMemo(
    () => questions.filter((q) => String(answers[q.id] || "").trim() !== "").length,
    [questions, answers],
  );
  const missingRequired = useMemo(
    () => requiredQuestions.filter((q) => String(answers[q.id] || "").trim() === ""),
    [requiredQuestions, answers],
  );
  const isStudentWorksheet = worksheet?.audience_class === "student";
  const progressPct = totalCount > 0 ? Math.round((answeredCount / totalCount) * 100) : 0;

  function updateAnswer(questionId: string, value: string, autoNext = false) {
    setAnswers((prev) => {
      const next = { ...prev, [questionId]: value };
      writeDraft(key, next);
      return next;
    });
    setSubmitError("");
    if (autoNext && viewMode === "focus" && currentIdx < totalCount - 1) {
      window.setTimeout(() => {
        setCurrentIdx((idx) => Math.min(totalCount - 1, idx + 1));
      }, 140);
    }
  }

  async function handleSubmit() {
    if (!worksheet || submitting) return;
    if (missingRequired.length > 0) {
      const firstMissingIdx = questions.findIndex((q) => q.id === missingRequired[0].id);
      if (firstMissingIdx >= 0) setCurrentIdx(firstMissingIdx);
      setSubmitError(`还有 ${missingRequired.length} 道必答题未填写，已定位到下一道待答题。`);
      return;
    }
    if (isStudentWorksheet && !minorGuardianChecked) {
      setSubmitError("填写学生自助量表前，请先确认下方年龄与监护人知情说明。");
      return;
    }
    if (!userId) {
      writeDraft(key, answers);
      const nextUrl = `/assessment/play/${encodeURIComponent(worksheetId)}`;
      navigate(`/login?next=${encodeURIComponent(nextUrl)}`);
      return;
    }

    setSubmitting(true);
    setSubmitError("");
    if (!submissionIdRef.current) {
      submissionIdRef.current = `web-assess-${worksheetId}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    }
    const payloadAnswers = questions
      .filter((q) => String(answers[q.id] || "").trim() !== "")
      .map((q) => ({
        question_id: q.id,
        value: String(answers[q.id]).trim(),
      }));

    try {
      const result = await submitAssessmentWorksheet({
        worksheet_id: worksheet.id,
        answers: payloadAnswers,
        client_submission_id: submissionIdRef.current,
      });
      clearDraft(key);
      navigate(`/assessment/results/${encodeURIComponent(result.id)}`);
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : "提交失败，草稿已保留在本机，请稍后重试。");
      setSubmitting(false);
    }
  }

  const currentQuestion = questions[currentIdx];

  return (
    <CompanionShell
      title={worksheet ? cleanWorksheetTitle(worksheet) : "支持性测评"}
      subtitle={
        worksheet
          ? `${AUDIENCE_LABELS[worksheet.audience_class || ""] || "自助自评"}，共 ${totalCount} 题，${estimateMinutes(totalCount)}`
          : undefined
      }
      headerActions={
        <AppLink to="/assessment" className="cp-btn cp-btn-outline cp-btn-sm">
          返回量表目录
        </AppLink>
      }
    >
      <div className="ac-play-shell">
        {loading ? (
          <section className="ac-state-box">
            <p>正在加载题目…</p>
          </section>
        ) : error || !worksheet ? (
          <section className="ac-state-box">
            <p>{error || "未找到该量表。"}</p>
            <AppLink to="/assessment" className="cp-btn cp-btn-secondary cp-btn-sm">
              回到量表目录
            </AppLink>
          </section>
        ) : (
          <>
            {/* 顶部指导语与进度控制 */}
            <section className="ac-play-header">
              {worksheet.instructions ? (
                <p className="ac-play-instructions">{worksheet.instructions}</p>
              ) : null}

              <div className="ac-progress-row">
                <div className="ac-progress-track" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progressPct}>
                  <div className="ac-progress-fill" style={{ width: `${progressPct}%` }} />
                </div>
                <span className="ac-progress-meta">
                  已答 {answeredCount} / {totalCount} 题
                </span>
                <div className="ac-mode-switch" role="group" aria-label="切换作答模式">
                  <button
                    type="button"
                    className={`ac-mode-btn${viewMode === "focus" ? " is-active" : ""}`}
                    onClick={() => setViewMode("focus")}
                  >
                    逐题专注
                  </button>
                  <button
                    type="button"
                    className={`ac-mode-btn${viewMode === "all" ? " is-active" : ""}`}
                    onClick={() => setViewMode("all")}
                  >
                    全部题目
                  </button>
                </div>
              </div>
            </section>

            {/* 学生自助未满 14 周岁监护同意守卫 */}
            {isStudentWorksheet ? (
              <section className="ac-minor-guard" aria-label="未成年人参与与监护知情确认">
                <label className="ac-minor-check">
                  <input
                    type="checkbox"
                    checked={minorGuardianChecked}
                    onChange={(e) => {
                      setMinorGuardianChecked(e.target.checked);
                      setSubmitError("");
                    }}
                  />
                  <span>
                    我已了解本自评仅作学习与情绪自我观察参考；如填写者未满 14 周岁，须由监护人知情同意并在监护人知晓下使用。
                  </span>
                </label>
              </section>
            ) : null}

            {/* 题目主体 */}
            {viewMode === "focus" && currentQuestion ? (
              <section className="ac-focus-card" aria-label={`第 ${currentIdx + 1} 题`}>
                <div className="ac-q-meta">
                  <span>第 {currentIdx + 1} 题 / 共 {totalCount} 题</span>
                  {currentQuestion.required === false ? <span>选填</span> : null}
                </div>
                <h2 className="ac-q-prompt">{currentQuestion.prompt}</h2>
                <QuestionInput
                  question={currentQuestion}
                  value={answers[currentQuestion.id] || ""}
                  onChange={(val, autoNext) => updateAnswer(currentQuestion.id, val, autoNext)}
                />
                <div className="ac-focus-nav">
                  <button
                    type="button"
                    className="cp-btn cp-btn-outline cp-btn-sm"
                    disabled={currentIdx === 0}
                    onClick={() => setCurrentIdx((i) => Math.max(0, i - 1))}
                  >
                    上一题
                  </button>
                  {currentIdx < totalCount - 1 ? (
                    <button
                      type="button"
                      className="cp-btn cp-btn-secondary cp-btn-sm"
                      onClick={() => setCurrentIdx((i) => Math.min(totalCount - 1, i + 1))}
                    >
                      下一题
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="cp-btn cp-btn-primary"
                      disabled={submitting}
                      onClick={() => {
                        void handleSubmit();
                      }}
                    >
                      {submitting
                        ? "正在生成解读报告…"
                        : userId
                          ? "提交并查看解读报告"
                          : "登录后提交并查看报告"}
                    </button>
                  )}
                </div>
              </section>
            ) : (
              <div className="ac-all-list">
                {questions.map((q, idx) => (
                  <section key={q.id} className="ac-q-block">
                    <div className="ac-q-meta">
                      <span>第 {idx + 1} 题</span>
                      {q.required === false ? <span>选填</span> : null}
                    </div>
                    <h3 className="ac-q-prompt-sm">{q.prompt}</h3>
                    <QuestionInput
                      question={q}
                      value={answers[q.id] || ""}
                      onChange={(val) => updateAnswer(q.id, val, false)}
                    />
                  </section>
                ))}
              </div>
            )}

            {submitError ? (
              <p className="ac-error-banner" role="alert">
                {submitError}
              </p>
            ) : null}

            {/* 底部提交与边界说明 */}
            <section className="ac-submit-bar">
              <div className="ac-submit-note">
                <p>草稿自动保存在本机。结果仅用于自我观察与练习参考，不替代医学诊断。</p>
                {!userId ? (
                  <p className="cp-help">未登录可先完整作答，点击提交时登录即可保存并生成专属维度解读报告。</p>
                ) : null}
              </div>
              <button
                type="button"
                className="cp-btn cp-btn-primary"
                disabled={submitting}
                onClick={() => {
                  void handleSubmit();
                }}
              >
                {submitting
                  ? "正在生成解读报告…"
                  : userId
                    ? "提交并查看解读报告"
                    : "登录后提交并查看报告"}
              </button>
            </section>
          </>
        )}
      </div>
    </CompanionShell>
  );
}

function QuestionInput({
  question,
  value,
  onChange,
}: {
  question: AssessmentWorksheetDetail["questions"][number];
  value: string;
  onChange: (value: string, autoNext: boolean) => void;
}) {
  const options = question.options || [];
  if (options.length > 0) {
    return (
      <div className="ac-option-list" role="radiogroup" aria-label={question.prompt}>
        {options.map((opt) => {
          const active = String(value) === String(opt.value);
          return (
            <button
              key={opt.value}
              type="button"
              role="radio"
              aria-checked={active}
              className={`ac-option-btn${active ? " is-active" : ""}`}
              onClick={() => onChange(String(opt.value), true)}
            >
              <span className="ac-option-dot" aria-hidden="true" />
              <span className="ac-option-label">{opt.label}</span>
            </button>
          );
        })}
      </div>
    );
  }

  if (question.type === "textarea") {
    return (
      <textarea
        className="ac-text-input"
        rows={3}
        maxLength={question.max_length || 300}
        value={value}
        onChange={(e) => onChange(e.target.value, false)}
        placeholder="用简短一两句写下你的真实想法即可…"
      />
    );
  }

  return (
    <input
      type="text"
      className="ac-text-input"
      maxLength={question.max_length || 160}
      value={value}
      onChange={(e) => onChange(e.target.value, false)}
      placeholder="输入简短回答…"
    />
  );
}

function AssessmentResultView({
  resultId,
  userId,
}: {
  resultId: string;
  userId: string;
}) {
  const [result, setResult] = useState<AssessmentResultDetail | null>(null);
  const [cardsMap, setCardsMap] = useState<Record<string, TrainingCardItem>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!userId) {
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError("");
    Promise.all([
      getMyAssessmentResult(resultId),
      listTrainingCards().catch(() => ({ items: [] as TrainingCardItem[] })),
    ])
      .then(([res, cardsRes]) => {
        if (cancelled) return;
        setResult(res);
        const map: Record<string, TrainingCardItem> = {};
        (cardsRes.items || []).forEach((c) => {
          map[c.id] = c;
        });
        setCardsMap(map);
        setLoading(false);
      })
      .catch((err) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : "读取测评报告失败，请稍后重试。");
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [resultId, userId]);

  const dimensions = result?.scores?.dimensions || [];
  const guides = normalizeDimensionGuides(result?.dimension_guides);
  const risk = result?.risk || result?.scores?.risk || null;
  const isHighRisk = Boolean(
    risk && (risk.risk_level === "high" || risk.requires_review || risk.safety_route === "crisis"),
  );
  const recommendedCardIds =
    risk?.allow_recommended_training_cards === false ? [] : result?.recommended_card_ids || [];

  return (
    <CompanionShell
      title={result?.worksheet_title || "支持性自评解读"}
      subtitle={result?.created_at ? `完成于 ${formatDate(result.created_at)}` : undefined}
      requireAuth
      authPromptTitle="登录后查看你的专属自评报告"
      headerActions={
        <AppLink to="/assessment" className="cp-btn cp-btn-outline cp-btn-sm">
          返回量表目录
        </AppLink>
      }
    >
      <div className="ac-result-shell">
        {loading ? (
          <section className="ac-state-box">
            <p>正在生成维度解读…</p>
          </section>
        ) : error || !result ? (
          <section className="ac-state-box">
            <p>{error || "未找到这条自评记录。"}</p>
            <AppLink to="/assessment" className="cp-btn cp-btn-secondary cp-btn-sm">
              回到量表目录
            </AppLink>
          </section>
        ) : (
          <>
            {isHighRisk ? (
              <section className="ac-risk-banner" role="alert">
                <h2>此刻安全与情绪稳住最重要</h2>
                <p>
                  {risk?.participant_message ||
                    "你的作答显示近期承受了较高的情绪压力。不必勉强继续做练习，请先照顾好身体与呼吸，必要时联系可信赖的家人或拨打官方求助热线。"}
                </p>
                <div className="cp-row">
                  <AppLink to="/emergency" className="cp-btn cp-btn-primary">
                    打开紧急求助（12356 / 120 / 110 / 12338）
                  </AppLink>
                </div>
              </section>
            ) : null}

            <section className="ac-result-summary">
              <h2>整体观察摘要</h2>
              <p className="ac-summary-text">
                {result.result_summary || "本次自评已保存。下方维度结果仅用于了解近期状态分布，不构成医学诊断。"}
              </p>
              {result.score_reporting_notice ? (
                <p className="cp-help">{result.score_reporting_notice}</p>
              ) : null}
            </section>

            {dimensions.length > 0 ? (
              <section className="ac-result-section" aria-label="各维度分值分布">
                <h2>各维度分布</h2>
                <div className="ac-dim-list">
                  {dimensions.map((dim, idx) => {
                    const label = dim.label || dim.name || dim.dimension || dim.key || `维度 ${idx + 1}`;
                    const { pct, displayVal, rangeText } = computeBarPercent(dim);
                    const matchedGuide = guides.find(
                      (g) =>
                        (g.key && (g.key === dim.key || g.key === dim.dimension)) ||
                        (g.dimension && g.dimension === dim.dimension) ||
                        (g.label && g.label === label),
                    );
                    return (
                      <article key={`${label}-${idx}`} className="ac-dim-row">
                        <div className="ac-dim-head">
                          <strong>{label}</strong>
                          <span className="ac-dim-score">
                            {displayVal}
                            {dim.band_label ? `（${dim.band_label}）` : ""}
                          </span>
                        </div>
                        <div className="ac-dim-bar-track" aria-hidden="true">
                          <div className="ac-dim-bar-mid" />
                          <div className="ac-dim-bar-fill" style={{ width: `${pct}%` }} />
                        </div>
                        <span className="ac-dim-range">{rangeText}</span>
                        {matchedGuide?.meaning || matchedGuide?.explanation || dim.summary ? (
                          <p className="ac-dim-guide">
                            {matchedGuide?.meaning || matchedGuide?.explanation || dim.summary}
                          </p>
                        ) : null}
                        {matchedGuide?.suggestion || matchedGuide?.next_step ? (
                          <p className="ac-dim-tip">
                            可试的一小步：{matchedGuide.suggestion || matchedGuide.next_step}
                          </p>
                        ) : null}
                      </article>
                    );
                  })}
                </div>
              </section>
            ) : null}

            {recommendedCardIds.length > 0 ? (
              <section className="ac-result-section" aria-label="为你匹配的练习卡">
                <h2>可以顺手试的一张练习卡</h2>
                <div className="ac-rec-grid">
                  {recommendedCardIds.slice(0, 4).map((cardId) => {
                    const card = cardsMap[cardId];
                    return (
                      <AppLink
                        key={cardId}
                        to={`/companion/training?card_id=${encodeURIComponent(cardId)}`}
                        className="ac-rec-card"
                      >
                        <strong>{card?.user_facing_title || card?.title || cardId}</strong>
                        {card?.purpose ? <p>{card.purpose}</p> : null}
                        <span className="ac-item-cta">去练这张卡</span>
                      </AppLink>
                    );
                  })}
                </div>
              </section>
            ) : null}

            <div className="ac-result-actions">
              <AppLink
                to={`/assessment/play/${encodeURIComponent(result.worksheet_id)}`}
                className="cp-btn cp-btn-secondary"
              >
                再次自评
              </AppLink>
              <AppLink to="/assessment" className="cp-btn cp-btn-outline">
                浏览其他量表
              </AppLink>
            </div>

            <footer className="ac-disclaimer">
              <p>
                {result.result_disclaimer ||
                  result.boundary_notice ||
                  "本结果仅用于日常自我观察与练习参考，不替代医院精神心理科诊断、治疗或危机干预。"}
              </p>
            </footer>
          </>
        )}
      </div>
    </CompanionShell>
  );
}
