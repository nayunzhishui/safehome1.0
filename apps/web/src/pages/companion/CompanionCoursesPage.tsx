// Author: Antigravity | Date: 2026-11-24 | Tool created by Antigravity
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { AppLink, navigate, useLocationState } from "../../router";
import { isLoggedIn } from "../../services/authState";
import {
  createProgramEntry,
  getCourseDetail,
  getProgramDetail,
  listCourseProgress,
  listCourses,
  listProgramEntries,
  listPrograms,
  saveCourseProgress,
  type CourseDetail,
  type CourseProgressData,
  type CourseSummary,
  type ProgramDetail,
  type ProgramEntryItem,
  type ProgramParticipationStatus,
  type ProgramSummary,
  type TransferTaskStatus,
} from "../../services/domains/contentLibraryApi";
import { getDeepReportPreview } from "../../services/domains/growthCommerceApi";
import { DomainApiError } from "../../services/domains/httpClient";

type CoursesMode = "courses" | "programs";

const TRANSFER_STATUS_OPTIONS: { value: TransferTaskStatus; label: string }[] = [
  { value: "not_started", label: "暂未安排" },
  { value: "planned", label: "计划今晚试一次" },
  { value: "attempted", label: "已经试过一次" },
  { value: "skipped", label: "这周先跳过" },
];

const PARTICIPATION_OPTIONS: { value: ProgramParticipationStatus; label: string }[] = [
  { value: "completed", label: "完成本节书写" },
  { value: "paused", label: "先写到这里，暂缓" },
  { value: "skipped", label: "本节先跳过" },
];

function formatDateTime(value?: string): string {
  if (!value) return "";
  const matched = value.match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/);
  if (matched) {
    return `${matched[1]}-${matched[2]}-${matched[3]} ${matched[4]}:${matched[5]}`;
  }
  return value.slice(0, 16);
}

const SCOPED_CSS = `
.cp-crs {
  display: grid;
  gap: 20px;
  color: var(--cp-ink);
}
.cp-crs-hero {
  background: var(--cp-surface);
  border: 1px solid var(--cp-line);
  border-radius: 18px;
  padding: 24px 26px;
  display: grid;
  gap: 14px;
}
.cp-crs-hero__top {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: flex-start;
  gap: 14px;
}
.cp-crs-kicker {
  display: inline-block;
  font-size: 12.5px;
  font-weight: 500;
  color: var(--cp-primary);
  letter-spacing: 0.03em;
}
.cp-crs-hero h1 {
  margin: 6px 0 6px;
  font-family: var(--cp-font-serif, Georgia, serif);
  font-size: clamp(22px, 2.4vw, 28px);
  font-weight: 500;
  line-height: 1.28;
  color: var(--cp-ink);
}
.cp-crs-hero p {
  margin: 0;
  color: var(--cp-muted);
  line-height: 1.65;
  max-width: 780px;
}
.cp-crs-tabs {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
}
.cp-crs-tab {
  min-height: 44px;
  padding: 8px 18px;
  border-radius: 12px;
  border: 1px solid var(--cp-line);
  background: var(--cp-surface);
  color: var(--cp-ink-soft);
  font-size: 14px;
  font-weight: 500;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  gap: 8px;
}
.cp-crs-tab--active {
  background: var(--cp-soft);
  border-color: var(--cp-primary);
  color: var(--cp-primary);
  font-weight: 600;
}
.cp-crs-layout {
  display: grid;
  grid-template-columns: minmax(270px, 0.78fr) minmax(0, 1.52fr);
  gap: 20px;
  align-items: start;
}
.cp-crs-tree {
  background: var(--cp-surface);
  border: 1px solid var(--cp-line);
  border-radius: 18px;
  padding: 14px;
  display: grid;
  gap: 10px;
  position: sticky;
  top: 16px;
}
.cp-crs-node {
  border: 1px solid var(--cp-line);
  border-radius: 14px;
  overflow: hidden;
  background: var(--cp-surface-pure);
}
.cp-crs-node--active {
  border-color: var(--cp-primary);
  box-shadow: 0 4px 14px rgba(35, 102, 110, 0.08);
}
.cp-crs-node__btn {
  width: 100%;
  text-align: left;
  border: 0;
  background: transparent;
  padding: 13px 14px;
  cursor: pointer;
  display: grid;
  gap: 6px;
}
.cp-crs-node--active .cp-crs-node__btn {
  background: var(--cp-mist);
}
.cp-crs-sublist {
  border-top: 1px solid var(--cp-line);
  background: var(--cp-surface-soft);
  display: grid;
}
.cp-crs-subitem {
  width: 100%;
  text-align: left;
  border: 0;
  border-bottom: 1px solid var(--cp-line);
  background: transparent;
  padding: 10px 14px 10px 22px;
  font-size: 13px;
  line-height: 1.45;
  color: var(--cp-ink-soft);
  cursor: pointer;
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
}
.cp-crs-subitem:last-child {
  border-bottom: 0;
}
.cp-crs-subitem--active {
  background: var(--cp-soft);
  color: var(--cp-primary);
  font-weight: 700;
}
.cp-crs-reader {
  background: var(--cp-surface);
  border: 1px solid var(--cp-line);
  border-radius: 20px;
  padding: 26px 28px;
  display: grid;
  gap: 20px;
}
.cp-crs-card {
  background: var(--cp-surface-pure);
  border: 1px solid var(--cp-line);
  border-radius: 14px;
  padding: 16px 18px;
  display: grid;
  gap: 10px;
}
.cp-crs-card--accent {
  background: var(--cp-mist);
  border-color: var(--cp-teal-line);
}
.cp-crs-card--warm {
  background: var(--cp-warm-bg);
  border-color: var(--cp-warm-line);
}
.cp-crs-card--danger {
  background: var(--cp-danger-bg);
  border-color: var(--cp-danger-border);
}
.cp-crs-card h3,
.cp-crs-card h4 {
  margin: 0;
  color: var(--cp-primary);
}
.cp-crs-tag {
  display: inline-flex;
  align-items: center;
  font-size: 11.5px;
  font-weight: 700;
  padding: 3px 9px;
  border-radius: 999px;
  background: var(--cp-soft);
  color: var(--cp-primary);
}
.cp-crs-tag--warm {
  background: var(--cp-warm-soft);
  color: var(--cp-warm-ink);
}
.cp-crs-tag--muted {
  background: var(--cp-tag-muted-bg);
  color: var(--cp-muted);
}
.cp-crs-compare {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 14px;
}
.cp-crs-quiz-opt {
  width: 100%;
  text-align: left;
  padding: 12px 14px;
  border-radius: 12px;
  border: 1px solid var(--cp-border-strong);
  background: var(--cp-surface-pure);
  font-size: 14px;
  line-height: 1.55;
  cursor: pointer;
}
.cp-crs-quiz-opt--correct {
  border-color: var(--cp-success-border);
  background: var(--cp-success-bg);
  color: var(--cp-success-ink);
  font-weight: 600;
}
.cp-crs-quiz-opt--wrong {
  border-color: var(--cp-danger-border);
  background: var(--cp-danger-bg);
  color: var(--cp-danger-ink);
}
.cp-crs-scale {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.cp-crs-scale-btn {
  min-width: 38px;
  min-height: 38px;
  border-radius: 10px;
  border: 1px solid var(--cp-border-strong);
  background: var(--cp-surface-pure);
  font-weight: 700;
  font-size: 13px;
  cursor: pointer;
}
.cp-crs-scale-btn--active {
  background: var(--cp-primary);
  border-color: var(--cp-primary);
  color: var(--cp-on-primary);
}
.cp-crs-btn {
  min-height: 40px;
  padding: 8px 16px;
  border-radius: 10px;
  border: 1px solid var(--cp-primary);
  background: var(--cp-primary);
  color: var(--cp-on-primary);
  font-size: 13.5px;
  font-weight: 700;
  cursor: pointer;
  text-decoration: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
}
.cp-crs-btn:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}
.cp-crs-btn--ghost {
  background: var(--cp-surface-pure);
  color: var(--cp-primary);
  border-color: var(--cp-teal-line);
}
.cp-crs-textarea {
  width: 100%;
  min-height: 112px;
  border-radius: 12px;
  border: 1px solid var(--cp-border-strong);
  padding: 12px 14px;
  font-family: inherit;
  font-size: 14.5px;
  line-height: 1.65;
  background: var(--cp-surface-pure);
  color: var(--cp-ink);
  resize: vertical;
}
@media (max-width: 960px) {
  .cp-crs-layout,
  .cp-crs-compare {
    grid-template-columns: 1fr;
  }
  .cp-crs-tree {
    position: static;
  }
  .cp-crs-reader {
    padding: 18px;
  }
}
`;

export function CompanionCoursesPage() {
  const location = useLocationState();
  const params = useMemo(() => new URLSearchParams(location.search), [location.search]);
  const loggedIn = isLoggedIn();

  const [mode, setMode] = useState<CoursesMode>(() => (params.get("program") ? "programs" : "courses"));
  const [loading, setLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState("");
  const [showSupportFirst, setShowSupportFirst] = useState(false);

  // Courses state
  const [courses, setCourses] = useState<CourseSummary[]>([]);
  const [coursesNotice, setCoursesNotice] = useState("");
  const [selectedCourseId, setSelectedCourseId] = useState<string>(() => params.get("course") || "");
  const [courseDetail, setCourseDetail] = useState<CourseDetail | null>(null);
  const [courseDetailLoading, setCourseDetailLoading] = useState(false);
  const [activeSectionIndex, setActiveSectionIndex] = useState(0);
  const [progressByCourse, setProgressByCourse] = useState<Record<string, CourseProgressData>>({});
  const [quizAnswers, setQuizAnswers] = useState<Record<string, string>>({});
  const [transferStatus, setTransferStatus] = useState<TransferTaskStatus>("planned");
  const [savingProgress, setSavingProgress] = useState(false);
  const [progressMessage, setProgressMessage] = useState("");

  // Programs state
  const [programs, setPrograms] = useState<ProgramSummary[]>([]);
  const [programsNotice, setProgramsNotice] = useState("");
  const [programsAvailabilityMessage, setProgramsAvailabilityMessage] = useState("");
  const [selectedProgramId, setSelectedProgramId] = useState<string>(() => params.get("program") || "");
  const [programDetail, setProgramDetail] = useState<ProgramDetail | null>(null);
  const [programLoading, setProgramLoading] = useState(false);
  const [activeSessionNo, setActiveSessionNo] = useState<number>(1);
  const [programEntries, setProgramEntries] = useState<ProgramEntryItem[]>([]);

  // Writing form state
  const [questionAnswers, setQuestionAnswers] = useState<Record<string, string>>({});
  const [reflectionText, setReflectionText] = useState("");
  const [distressBefore, setDistressBefore] = useState<number | null>(null);
  const [distressAfter, setDistressAfter] = useState<number | null>(null);
  const [participationStatus, setParticipationStatus] =
    useState<ProgramParticipationStatus>("completed");
  const [adverseResponse, setAdverseResponse] = useState(false);
  const [analysisConsent, setAnalysisConsent] = useState(false);
  const [submittingEntry, setSubmittingEntry] = useState(false);
  const [entryMessage, setEntryMessage] = useState("");
  const [entryRiskAlert, setEntryRiskAlert] = useState<{
    title?: string;
    message?: string;
    support_message?: string;
  } | null>(null);

  // Sync deep link params
  useEffect(() => {
    const reqCourse = params.get("course");
    const reqProgram = params.get("program");
    if (reqProgram) {
      setMode("programs");
      setSelectedProgramId(reqProgram);
    } else if (reqCourse) {
      setMode("courses");
      setSelectedCourseId(reqCourse);
    }
  }, [params]);

  const updateUrl = useCallback(
    (next: { course?: string; program?: string }) => {
      const search = new URLSearchParams();
      if (next.course) search.set("course", next.course);
      if (next.program) search.set("program", next.program);
      const qs = search.toString();
      navigate(`${location.pathname}${qs ? `?${qs}` : ""}`, {
        replace: true,
        preserveScroll: true,
      });
    },
    [location.pathname],
  );

  // Load initial courses & programs list + optional progress + safety check
  const loadLists = useCallback(async () => {
    setLoading(true);
    setErrorMessage("");
    try {
      const [courseRes, programRes] = await Promise.all([listCourses(), listPrograms()]);
      const courseItems = Array.isArray(courseRes.items) ? courseRes.items : [];
      const programItems = Array.isArray(programRes.items) ? programRes.items : [];
      setCourses(courseItems);
      setCoursesNotice(courseRes.boundary_notice || "");
      setPrograms(programItems);
      setProgramsNotice(programRes.boundary_notice || "");
      setProgramsAvailabilityMessage(programRes.availability?.message || "");

      setSelectedCourseId((prev) => {
        if (prev && courseItems.some((c) => c.id === prev)) return prev;
        return courseItems[0]?.id || "";
      });
      setSelectedProgramId((prev) => {
        if (prev && programItems.some((p) => p.id === prev)) return prev;
        return programItems[0]?.id || "";
      });

      if (loggedIn) {
        const [progRes, safetyPreview] = await Promise.all([
          listCourseProgress().catch(() => null),
          getDeepReportPreview().catch(() => null),
        ]);
        if (progRes?.items) {
          const map: Record<string, CourseProgressData> = {};
          for (const rec of progRes.items) {
            if (rec?.source_id && rec?.progress) {
              map[rec.source_id] = rec.progress;
            }
          }
          setProgressByCourse(map);
        }
        if (safetyPreview?.preview?.show_support_first) {
          setShowSupportFirst(true);
        }
      }
    } catch (error) {
      setErrorMessage(
        error instanceof DomainApiError ? error.message : "短课与书写项目暂时无法加载。",
      );
    } finally {
      setLoading(false);
    }
  }, [loggedIn]);

  useEffect(() => {
    void loadLists();
  }, [loadLists]);

  // Load selected course detail
  useEffect(() => {
    if (!selectedCourseId) return;
    let cancelled = false;
    setCourseDetailLoading(true);
    setProgressMessage("");
    getCourseDetail(selectedCourseId)
      .then((res) => {
        if (cancelled) return;
        setCourseDetail(res.course);
        setActiveSectionIndex(0);
        setQuizAnswers({});
        const existing = progressByCourse[selectedCourseId];
        setTransferStatus(existing?.transfer_task_status || "planned");
      })
      .catch((error) => {
        if (cancelled) return;
        setErrorMessage(
          error instanceof DomainApiError ? error.message : "课程详情读取失败。",
        );
      })
      .finally(() => {
        if (!cancelled) setCourseDetailLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedCourseId, progressByCourse]);

  // Load selected program detail + entries
  const loadProgramEntries = useCallback(
    async (programId: string) => {
      if (!loggedIn || !programId) {
        setProgramEntries([]);
        return;
      }
      try {
        const res = await listProgramEntries(programId);
        setProgramEntries(Array.isArray(res.items) ? res.items : []);
      } catch {
        setProgramEntries([]);
      }
    },
    [loggedIn],
  );

  useEffect(() => {
    if (!selectedProgramId) return;
    let cancelled = false;
    setProgramLoading(true);
    setEntryMessage("");
    setEntryRiskAlert(null);
    getProgramDetail(selectedProgramId)
      .then((res) => {
        if (cancelled) return;
        setProgramDetail(res.program);
        const firstNo = res.program.sessions?.[0]?.session_no || 1;
        setActiveSessionNo(firstNo);
        setQuestionAnswers({});
        setReflectionText("");
        setDistressBefore(null);
        setDistressAfter(null);
        setAdverseResponse(false);
      })
      .catch((error) => {
        if (cancelled) return;
        setErrorMessage(
          error instanceof DomainApiError ? error.message : "引导书写项目详情读取失败。",
        );
      })
      .finally(() => {
        if (!cancelled) setProgramLoading(false);
      });

    void loadProgramEntries(selectedProgramId);
    return () => {
      cancelled = true;
    };
  }, [selectedProgramId, loadProgramEntries]);

  const currentSection = courseDetail?.sections?.[activeSectionIndex] || null;
  const isSectionLocked = Boolean(
    currentSection && currentSection.free_preview === false && !currentSection.body,
  );
  const currentCourseProgress = selectedCourseId ? progressByCourse[selectedCourseId] : undefined;

  const completedCheckIds = useMemo(() => {
    if (!courseDetail?.knowledge_checks) return [];
    const ids = new Set<string>(currentCourseProgress?.knowledge_check_completed_ids || []);
    for (const check of courseDetail.knowledge_checks) {
      if (quizAnswers[check.id]) {
        ids.add(check.id);
      }
    }
    return Array.from(ids);
  }, [courseDetail, currentCourseProgress, quizAnswers]);

  const handleSaveCourseProgress = async (markCompleted: boolean) => {
    if (!courseDetail) return;
    if (!loggedIn) {
      setProgressMessage("登录后即可同步保存阅读进度与理解小检查记录。");
      return;
    }
    setSavingProgress(true);
    setProgressMessage("");
    const totalSections = courseDetail.sections.length;
    const readCount = markCompleted
      ? totalSections
      : Math.max(
          activeSectionIndex + 1,
          currentCourseProgress?.completed_section_count || 0,
        );
    const linkedCard =
      currentSection?.practice_card_id &&
      (courseDetail.relation_to_cards_or_programs || []).includes(currentSection.practice_card_id)
        ? currentSection.practice_card_id
        : null;
    try {
      const res = await saveCourseProgress(courseDetail.id, {
        status: markCompleted ? "completed" : "in_progress",
        completed_section_count: Math.min(totalSections, readCount),
        knowledge_check_completed_ids: completedCheckIds,
        transfer_task_status: transferStatus,
        linked_card_id: linkedCard,
      });
      setProgressByCourse((prev) => ({ ...prev, [courseDetail.id]: res.progress }));
      setProgressMessage(
        markCompleted
          ? "已记录完成本门短课（不代表必须立刻做到满分，按自己的节奏慢慢练即可）。"
          : `已同步阅读进度：第 ${res.progress.completed_section_count}/${totalSections} 节。`,
      );
    } catch (error) {
      setProgressMessage(
        error instanceof DomainApiError ? error.message : "保存进度失败，请稍后重试。",
      );
    } finally {
      setSavingProgress(false);
    }
  };

  const activeSession = useMemo(
    () =>
      programDetail?.sessions?.find((s) => s.session_no === activeSessionNo) ||
      programDetail?.sessions?.[0] ||
      null,
    [programDetail, activeSessionNo],
  );

  const handleSubmitProgramEntry = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!programDetail || !activeSession) return;
    if (!loggedIn) {
      setEntryMessage("请先登录账号，再保存你的分节书写与困扰度变化记录。");
      return;
    }
    const cleanAnswers: Record<string, string> = {};
    for (const [k, v] of Object.entries(questionAnswers)) {
      if (v.trim()) cleanAnswers[k] = v.trim();
    }
    const trimmedReflection = reflectionText.trim();
    if (!Object.keys(cleanAnswers).length && !trimmedReflection) {
      setEntryMessage("请至少填写一项引导问题或主书写区内容再提交。");
      return;
    }
    setSubmittingEntry(true);
    setEntryMessage("");
    setEntryRiskAlert(null);
    const allowedSources = programDetail.recommendation_sources || [];
    const recommendationSource = allowedSources.includes("user_choice")
      ? "user_choice"
      : allowedSources[0] || "user_choice";
    try {
      const res = await createProgramEntry(programDetail.id, {
        session_no: activeSession.session_no,
        answers: cleanAnswers,
        reflection: trimmedReflection,
        analysis_consent: analysisConsent,
        distress_before: distressBefore,
        distress_after: distressAfter,
        participation_status: participationStatus,
        recommendation_source: recommendationSource,
        adverse_response: adverseResponse,
      });
      if (res.requires_review || res.risk_safe_response) {
        setShowSupportFirst(true);
        setEntryRiskAlert(
          res.risk_safe_response || {
            title: "先照顾好眼下的安全",
            message:
              "记录中出现了需要优先照顾自己的信号。请先联系身边可信赖的人或使用紧急支持资源，练习随时可以暂停。",
          },
        );
      } else {
        setEntryMessage(`第 ${activeSession.session_no} 节书写已保存，可在下方历史记录中随时回看。`);
      }
      setQuestionAnswers({});
      setReflectionText("");
      setDistressBefore(null);
      setDistressAfter(null);
      setAdverseResponse(false);
      await loadProgramEntries(programDetail.id);
    } catch (error) {
      setEntryMessage(
        error instanceof DomainApiError ? error.message : "提交书写失败，请稍后重试。",
      );
    } finally {
      setSubmittingEntry(false);
    }
  };

  return (
    <div className="cp-crs">
      <style>{SCOPED_CSS}</style>

      {showSupportFirst ? (
        <div className="cp-crs-card cp-crs-card--danger" role="alert">
          <h3>先优先照顾好你和孩子的安全</h3>
          <p style={{ margin: 0, lineHeight: 1.65 }}>
            系统检测到近期记录中有需要优先关注的支持信号。所有课程和书写练习都可以随时停下，请先联系身边可信赖的人、当地紧急服务或专业支持渠道。
          </p>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 10 }}>
            <AppLink className="cp-crs-btn" to="/emergency">
              前往永久免费紧急支持 →
            </AppLink>
            <AppLink className="cp-crs-btn cp-crs-btn--ghost" to="/companion/supervision">
              预约人工督导支持
            </AppLink>
          </div>
        </div>
      ) : null}

      <header className="cp-crs-hero">
        <div className="cp-crs-hero__top">
          <div>
            <span className="cp-crs-kicker">系统化主题学习 · 循证亲子微课与分节书写</span>
            <h1>5 门主题短课（15 节）与 3 个分节引导书写项目</h1>
            <p>
              大屏双栏沉浸阅读：每节短课聚焦一个真实家庭困境，配正反例对照、2
              题温和理解小检查与回家微练习；书写项目支持记录练习前后 0–10 困扰度与长期回看。
            </p>
          </div>
          <AppLink className="cp-crs-btn cp-crs-btn--ghost" to="/companion/library">
            返回知识卡与说法库
          </AppLink>
        </div>

        <nav className="cp-crs-tabs" aria-label="短课与书写项目切换">
          <button
            type="button"
            className={`cp-crs-tab ${mode === "courses" ? "cp-crs-tab--active" : ""}`}
            onClick={() => {
              setMode("courses");
              if (selectedCourseId) updateUrl({ course: selectedCourseId });
            }}
          >
            主题短课（{courses.length} 门）
          </button>
          <button
            type="button"
            className={`cp-crs-tab ${mode === "programs" ? "cp-crs-tab--active" : ""}`}
            onClick={() => {
              setMode("programs");
              if (selectedProgramId) updateUrl({ program: selectedProgramId });
            }}
          >
            分节引导书写项目（{programs.length} 个）
          </button>
        </nav>
      </header>

      {errorMessage ? (
        <div className="cp-crs-card cp-crs-card--warm" role="alert">
          <h4>加载提示</h4>
          <p style={{ margin: 0 }}>{errorMessage}</p>
          <div>
            <button type="button" className="cp-crs-btn" onClick={() => void loadLists()}>
              重新加载
            </button>
          </div>
        </div>
      ) : null}

      {loading ? (
        <div className="cp-crs-card">
          <p style={{ margin: 0 }}>正在加载课程目录与引导书写项目…</p>
        </div>
      ) : null}

      {/* MODE 1: 5 Theme Courses (15 sections) */}
      {!loading && mode === "courses" ? (
        <section className="cp-crs-layout" aria-label="主题短课阅读器">
          {/* Left Course & Section Tree */}
          <aside className="cp-crs-tree" aria-label="课程章节树">
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "2px 4px" }}>
              <strong style={{ fontSize: 14.5 }}>全部短课目录</strong>
              <span style={{ fontSize: 12, color: "var(--cp-muted)" }}>
                共 {courses.reduce((acc, c) => acc + (c.section_count || 0), 0)} 节
              </span>
            </div>

            {courses.map((course, idx) => {
              const isSelected = course.id === selectedCourseId;
              const prog = progressByCourse[course.id];
              const isDone = prog?.status === "completed";
              return (
                <div
                  key={course.id}
                  className={`cp-crs-node ${isSelected ? "cp-crs-node--active" : ""}`}
                >
                  <button
                    type="button"
                    className="cp-crs-node__btn"
                    onClick={() => {
                      setSelectedCourseId(course.id);
                      updateUrl({ course: course.id });
                    }}
                  >
                    <div style={{ display: "flex", flexWrap: "wrap", gap: 6, alignItems: "center" }}>
                      <span className="cp-crs-tag">第 {idx + 1} 门</span>
                      {course.theme ? (
                        <span className="cp-crs-tag cp-crs-tag--muted">{course.theme}</span>
                      ) : null}
                      {isDone ? (
                        <span className="cp-crs-tag" style={{ background: "var(--cp-success-bg)", color: "var(--cp-success-ink)" }}>
                          已读完 ✓
                        </span>
                      ) : prog ? (
                        <span className="cp-crs-tag cp-crs-tag--warm">
                          已读 {prog.completed_section_count}/{course.section_count}
                        </span>
                      ) : null}
                    </div>
                    <strong style={{ fontSize: 14.5, lineHeight: 1.4 }}>{course.title}</strong>
                    <span style={{ fontSize: 12, color: "var(--cp-muted)" }}>
                      {course.section_count} 节 · 约 {course.duration_minutes || 25} 分钟
                    </span>
                  </button>

                  {isSelected && courseDetail && courseDetail.id === course.id ? (
                    <div className="cp-crs-sublist">
                      {courseDetail.sections.map((sec, sIdx) => {
                        const locked = sec.free_preview === false && !sec.body;
                        return (
                          <button
                            key={`${course.id}-sec-${sIdx}`}
                            type="button"
                            className={`cp-crs-subitem ${
                              activeSectionIndex === sIdx ? "cp-crs-subitem--active" : ""
                            }`}
                            onClick={() => setActiveSectionIndex(sIdx)}
                          >
                            <span>{sec.title}</span>
                            {locked ? (
                              <span className="cp-crs-tag cp-crs-tag--warm">需权益</span>
                            ) : sec.free_preview ? (
                              <span className="cp-crs-tag cp-crs-tag--muted">免费试读</span>
                            ) : null}
                          </button>
                        );
                      })}
                    </div>
                  ) : null}
                </div>
              );
            })}
          </aside>

          {/* Right Immersive Lecture Reader */}
          <article className="cp-crs-reader">
            {courseDetailLoading || !courseDetail ? (
              <p style={{ margin: 0 }}>正在打开讲义内容…</p>
            ) : (
              <>
                <header style={{ display: "grid", gap: 10 }}>
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
                    {courseDetail.theme ? (
                      <span className="cp-crs-tag">{courseDetail.theme}</span>
                    ) : null}
                    <span className="cp-crs-tag cp-crs-tag--muted">
                      共 {courseDetail.sections.length} 节 · 约 {courseDetail.duration_minutes || 25} 分钟
                    </span>
                  </div>
                  <h2 style={{ margin: 0, fontSize: 23, lineHeight: 1.3 }}>{courseDetail.title}</h2>
                  {courseDetail.scene ? (
                    <p style={{ margin: 0, color: "var(--cp-muted)", lineHeight: 1.6 }}>
                      适用场景：{courseDetail.scene}
                    </p>
                  ) : null}
                </header>

                {/* Learning objectives & core concept */}
                {courseDetail.core_concept || (courseDetail.learning_objectives?.length ?? 0) > 0 ? (
                  <div className="cp-crs-card cp-crs-card--accent">
                    {courseDetail.core_concept ? (
                      <div>
                        <h4 style={{ marginBottom: 6 }}>本门核心理念</h4>
                        <p style={{ margin: 0, lineHeight: 1.68 }}>{courseDetail.core_concept}</p>
                      </div>
                    ) : null}
                    {courseDetail.learning_objectives && courseDetail.learning_objectives.length > 0 ? (
                      <div>
                        <h4 style={{ marginBottom: 6 }}>学完后你能带走什么</h4>
                        <ul style={{ margin: 0, paddingLeft: 20, display: "grid", gap: 4, lineHeight: 1.65 }}>
                          {courseDetail.learning_objectives.map((obj, idx) => (
                            <li key={idx}>{obj}</li>
                          ))}
                        </ul>
                      </div>
                    ) : null}
                  </div>
                ) : null}

                {/* Current Section Content */}
                {currentSection ? (
                  <div className="cp-crs-card">
                    <div
                      style={{
                        display: "flex",
                        flexWrap: "wrap",
                        justifyContent: "space-between",
                        alignItems: "center",
                        gap: 10,
                      }}
                    >
                      <h3 style={{ fontSize: 19 }}>{currentSection.title}</h3>
                      <div style={{ display: "flex", gap: 8 }}>
                        <button
                          type="button"
                          className="cp-crs-btn cp-crs-btn--ghost"
                          disabled={activeSectionIndex <= 0}
                          onClick={() => setActiveSectionIndex((i) => Math.max(0, i - 1))}
                        >
                          ← 上一节
                        </button>
                        <button
                          type="button"
                          className="cp-crs-btn cp-crs-btn--ghost"
                          disabled={activeSectionIndex >= courseDetail.sections.length - 1}
                          onClick={() =>
                            setActiveSectionIndex((i) =>
                              Math.min(courseDetail.sections.length - 1, i + 1),
                            )
                          }
                        >
                          下一节 →
                        </button>
                      </div>
                    </div>

                    {isSectionLocked ? (
                      <div className="cp-crs-card cp-crs-card--warm">
                        <h4>本节属于完整短课权益章节</h4>
                        <p style={{ margin: 0, lineHeight: 1.65 }}>
                          当前账号尚未开通「完整短课」权益，该权益包含在「4
                          周安心陪伴方案」中。你可以先完整阅读每门课第 1 节免费试读讲义与全部 64
                          张双版知识卡、19 篇陪伴故事及 186 句说法库。
                        </p>
                        {!showSupportFirst ? (
                          <div>
                            <AppLink className="cp-crs-btn" to="/companion/growth?tab=plan">
                              前往查看 4 周方案与权益状态 →
                            </AppLink>
                          </div>
                        ) : null}
                      </div>
                    ) : (
                      <>
                        {currentSection.body ? (
                          <div style={{ display: "grid", gap: 12, fontSize: 15.5, lineHeight: 1.8 }}>
                            {currentSection.body.split(/\n{2,}/).map((para, pIdx) => (
                              <p key={pIdx} style={{ margin: 0 }}>
                                {para}
                              </p>
                            ))}
                          </div>
                        ) : null}

                        {currentSection.key_points && currentSection.key_points.length > 0 ? (
                          <div className="cp-crs-card cp-crs-card--accent">
                            <h4>本节划重点</h4>
                            <ul style={{ margin: 0, paddingLeft: 20, display: "grid", gap: 6, lineHeight: 1.65 }}>
                              {currentSection.key_points.map((pt, idx) => (
                                <li key={idx}>{pt}</li>
                              ))}
                            </ul>
                          </div>
                        ) : null}

                        {currentSection.home_practice ? (
                          <div className="cp-crs-card cp-crs-card--warm">
                            <h4>回家微练习（先试 1 次就够）</h4>
                            <p style={{ margin: 0, lineHeight: 1.68 }}>
                              {currentSection.home_practice}
                            </p>
                            {currentSection.practice_card_id ? (
                              <div>
                                <AppLink
                                  className="cp-crs-btn"
                                  to={`/companion/training?card=${encodeURIComponent(currentSection.practice_card_id)}`}
                                >
                                  直达关联训练卡去打卡 →
                                </AppLink>
                              </div>
                            ) : null}
                          </div>
                        ) : null}

                        {currentSection.authority_references &&
                        currentSection.authority_references.length > 0 ? (
                          <details
                            style={{
                              background: "var(--cp-surface-soft)",
                              border: "1px solid var(--cp-mist-line)",
                              borderRadius: 12,
                              padding: "10px 14px",
                            }}
                          >
                            <summary
                              style={{
                                cursor: "pointer",
                                fontWeight: 700,
                                fontSize: 13.5,
                                color: "var(--cp-primary)",
                              }}
                            >
                              查看本节心理学文献与权威依据（{currentSection.authority_references.length} 条）
                            </summary>
                            <ul
                              style={{
                                margin: "10px 0 0",
                                paddingLeft: 18,
                                display: "grid",
                                gap: 6,
                                fontSize: 13,
                                lineHeight: 1.6,
                                color: "var(--cp-muted)",
                              }}
                            >
                              {currentSection.authority_references.map((ref, idx) => (
                                <li key={idx}>{ref}</li>
                              ))}
                            </ul>
                          </details>
                        ) : null}
                      </>
                    )}
                  </div>
                ) : null}

                {/* Worked Example vs Counter Example */}
                {courseDetail.worked_example || courseDetail.counter_example ? (
                  <div className="cp-crs-compare">
                    {courseDetail.counter_example ? (
                      <div className="cp-crs-card cp-crs-card--danger">
                        <h4 style={{ color: "var(--cp-danger-ink)" }}>容易把气氛推紧的常见反例</h4>
                        <p style={{ margin: 0, fontSize: 14, lineHeight: 1.7 }}>
                          {courseDetail.counter_example}
                        </p>
                      </div>
                    ) : null}
                    {courseDetail.worked_example ? (
                      <div className="cp-crs-card cp-crs-card--accent">
                        <h4>稳住场面又不失底线的温和正例</h4>
                        <p style={{ margin: 0, fontSize: 14, lineHeight: 1.7 }}>
                          {courseDetail.worked_example}
                        </p>
                      </div>
                    ) : null}
                  </div>
                ) : null}

                {/* Common Misconceptions */}
                {courseDetail.common_misconceptions &&
                courseDetail.common_misconceptions.length > 0 ? (
                  <div className="cp-crs-card">
                    <h4>两个常见误解澄清</h4>
                    <div style={{ display: "grid", gap: 10 }}>
                      {courseDetail.common_misconceptions.map((item, idx) => (
                        <div
                          key={idx}
                          style={{
                            padding: 12,
                            borderRadius: 12,
                            background: "var(--cp-surface-soft)",
                            border: "1px solid var(--cp-line)",
                            display: "grid",
                            gap: 6,
                          }}
                        >
                          <div style={{ fontSize: 13.5, fontWeight: 700, color: "var(--cp-warm-ink)" }}>
                            常见误解：{item.statement}
                          </div>
                          <div style={{ fontSize: 14, lineHeight: 1.65 }}>
                            科学澄清：{item.correction}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                ) : null}

                {/* Interactive Knowledge Checks (2 questions) */}
                {courseDetail.knowledge_checks && courseDetail.knowledge_checks.length > 0 ? (
                  <div className="cp-crs-card">
                    <h4>2 题理解小检查（随手练一下，不算考试）</h4>
                    <div style={{ display: "grid", gap: 14 }}>
                      {courseDetail.knowledge_checks.map((check, idx) => {
                        const picked = quizAnswers[check.id];
                        const isCorrect = picked === check.correct_value;
                        return (
                          <div key={check.id} style={{ display: "grid", gap: 8 }}>
                            <strong style={{ fontSize: 14.5, lineHeight: 1.55 }}>
                              {idx + 1}. {check.prompt}
                            </strong>
                            <div style={{ display: "grid", gap: 8 }}>
                              {check.options.map((opt) => {
                                const chosen = picked === opt.value;
                                const optionClass = chosen
                                  ? opt.value === check.correct_value
                                    ? "cp-crs-quiz-opt cp-crs-quiz-opt--correct"
                                    : "cp-crs-quiz-opt cp-crs-quiz-opt--wrong"
                                  : "cp-crs-quiz-opt";
                                return (
                                  <button
                                    key={opt.value}
                                    type="button"
                                    className={optionClass}
                                    onClick={() =>
                                      setQuizAnswers((prev) => ({
                                        ...prev,
                                        [check.id]: opt.value,
                                      }))
                                    }
                                  >
                                    {opt.label}
                                  </button>
                                );
                              })}
                            </div>
                            {picked ? (
                              <div
                                style={{
                                  padding: "10px 12px",
                                  borderRadius: 10,
                                  fontSize: 13.5,
                                  lineHeight: 1.6,
                                  background: isCorrect ? "var(--cp-success-bg)" : "var(--cp-warm-bg)",
                                  color: isCorrect ? "var(--cp-success-ink)" : "var(--cp-warm-ink)",
                                }}
                              >
                                {isCorrect ? `✓ ${check.feedback_correct}` : `小提示：${check.feedback_incorrect}`}
                              </div>
                            ) : null}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ) : null}

                {/* Save Progress & Related Training Cards */}
                <div className="cp-crs-card cp-crs-card--accent">
                  <h4>同步本门课程阅读进度</h4>
                  <div
                    style={{
                      display: "flex",
                      flexWrap: "wrap",
                      gap: 12,
                      alignItems: "center",
                    }}
                  >
                    <label style={{ display: "inline-flex", alignItems: "center", gap: 8, fontSize: 13.5 }}>
                      <span>回家微练习计划：</span>
                      <select
                        value={transferStatus}
                        onChange={(e) => setTransferStatus(e.target.value as TransferTaskStatus)}
                        style={{
                          minHeight: 38,
                          padding: "4px 10px",
                          borderRadius: 8,
                          border: "1px solid var(--cp-teal-line)",
                          background: "var(--cp-surface-pure)",
                        }}
                      >
                        {TRANSFER_STATUS_OPTIONS.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </label>
                    <button
                      type="button"
                      className="cp-crs-btn cp-crs-btn--ghost"
                      disabled={savingProgress}
                      onClick={() => void handleSaveCourseProgress(false)}
                    >
                      {savingProgress ? "保存中…" : `保存读到第 ${activeSectionIndex + 1} 节`}
                    </button>
                    <button
                      type="button"
                      className="cp-crs-btn"
                      disabled={savingProgress}
                      onClick={() => void handleSaveCourseProgress(true)}
                    >
                      标记本门短课已读完
                    </button>
                  </div>

                  {!loggedIn ? (
                    <p style={{ margin: 0, fontSize: 13, color: "var(--cp-muted)" }}>
                      当前为免登录浏览模式，
                      <AppLink to="/login" style={{ fontWeight: 700, color: "var(--cp-primary)" }}>
                        登录账号
                      </AppLink>
                      后可将进度跨设备同步到你的成长记录中。
                    </p>
                  ) : null}

                  {progressMessage ? (
                    <p style={{ margin: 0, fontSize: 13.5, fontWeight: 600, color: "var(--cp-success-ink)" }}>
                      {progressMessage}
                    </p>
                  ) : null}

                  {courseDetail.relation_to_cards_or_programs &&
                  courseDetail.relation_to_cards_or_programs.length > 0 ? (
                    <div
                      style={{
                        display: "flex",
                        flexWrap: "wrap",
                        gap: 8,
                        paddingTop: 8,
                        borderTop: "1px dashed var(--cp-teal-line)",
                      }}
                    >
                      <span style={{ fontSize: 13, color: "var(--cp-muted)", alignSelf: "center" }}>
                        关联训练卡：
                      </span>
                      {courseDetail.relation_to_cards_or_programs.map((cardId) => (
                        <AppLink
                          key={cardId}
                          className="cp-crs-btn cp-crs-btn--ghost"
                          to={`/companion/training?card=${encodeURIComponent(cardId)}`}
                        >
                          练 {cardId} →
                        </AppLink>
                      ))}
                    </div>
                  ) : null}
                </div>

                {courseDetail.boundary_notice || coursesNotice ? (
                  <p style={{ margin: 0, fontSize: 12.5, color: "var(--cp-muted)" }}>
                    边界提示：{courseDetail.boundary_notice || coursesNotice}
                  </p>
                ) : null}
              </>
            )}
          </article>
        </section>
      ) : null}

      {/* MODE 2: 3 Guided Writing Programs */}
      {!loading && mode === "programs" ? (
        <section className="cp-crs-layout" aria-label="分节引导书写项目">
          <aside className="cp-crs-tree" aria-label="引导书写项目列表">
            <div style={{ display: "grid", gap: 4, padding: "2px 4px" }}>
              <strong style={{ fontSize: 14.5 }}>3 个分节书写项目</strong>
              {programsAvailabilityMessage ? (
                <span style={{ fontSize: 12, color: "var(--cp-muted)", lineHeight: 1.5 }}>
                  {programsAvailabilityMessage}
                </span>
              ) : null}
            </div>

            {programs.map((prog, idx) => {
              const isSelected = prog.id === selectedProgramId;
              return (
                <div
                  key={prog.id}
                  className={`cp-crs-node ${isSelected ? "cp-crs-node--active" : ""}`}
                >
                  <button
                    type="button"
                    className="cp-crs-node__btn"
                    onClick={() => {
                      setSelectedProgramId(prog.id);
                      updateUrl({ program: prog.id });
                    }}
                  >
                    <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                      <span className="cp-crs-tag">项目 {idx + 1}</span>
                      <span className="cp-crs-tag cp-crs-tag--muted">
                        共 {prog.session_count} 节
                      </span>
                    </div>
                    <strong style={{ fontSize: 14.5, lineHeight: 1.4 }}>{prog.title}</strong>
                    {prog.summary ? (
                      <span style={{ fontSize: 12.5, color: "var(--cp-muted)", lineHeight: 1.5 }}>
                        {prog.summary}
                      </span>
                    ) : null}
                  </button>
                </div>
              );
            })}
          </aside>

          <article className="cp-crs-reader">
            {programLoading || !programDetail ? (
              <p style={{ margin: 0 }}>正在加载引导书写项目详情…</p>
            ) : (
              <>
                <header style={{ display: "grid", gap: 10 }}>
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                    {(programDetail.target_constructs || []).map((tag) => (
                      <span key={tag} className="cp-crs-tag">
                        {tag}
                      </span>
                    ))}
                    {programDetail.audience ? (
                      <span className="cp-crs-tag cp-crs-tag--muted">{programDetail.audience}</span>
                    ) : null}
                  </div>
                  <h2 style={{ margin: 0, fontSize: 22 }}>{programDetail.title}</h2>
                  {programDetail.summary ? (
                    <p style={{ margin: 0, lineHeight: 1.65, color: "var(--cp-muted)" }}>
                      {programDetail.summary}
                    </p>
                  ) : null}
                </header>

                {/* Session Tabs */}
                <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                  {programDetail.sessions.map((sess) => (
                    <button
                      key={sess.session_no}
                      type="button"
                      className={`cp-crs-tab ${
                        activeSession?.session_no === sess.session_no ? "cp-crs-tab--active" : ""
                      }`}
                      onClick={() => {
                        setActiveSessionNo(sess.session_no);
                        setEntryMessage("");
                      }}
                    >
                      第 {sess.session_no} 节 · {sess.title}
                    </button>
                  ))}
                </div>

                {activeSession ? (
                  <>
                    <div className="cp-crs-card cp-crs-card--accent">
                      <h3>
                        第 {activeSession.session_no} 节：{activeSession.title}
                      </h3>
                      {activeSession.objective ? (
                        <p style={{ margin: 0, fontWeight: 600 }}>目标：{activeSession.objective}</p>
                      ) : null}
                      {activeSession.intro ? (
                        <p style={{ margin: 0, lineHeight: 1.7 }}>{activeSession.intro}</p>
                      ) : null}
                      {activeSession.steps && activeSession.steps.length > 0 ? (
                        <ol style={{ margin: 0, paddingLeft: 20, display: "grid", gap: 5, lineHeight: 1.65 }}>
                          {activeSession.steps.map((step, i) => (
                            <li key={i}>{step}</li>
                          ))}
                        </ol>
                      ) : null}
                      {activeSession.example ? (
                        <div
                          style={{
                            padding: 12,
                            borderRadius: 10,
                            background: "var(--cp-surface-pure)",
                            border: "1px solid var(--cp-teal-line)",
                            fontSize: 13.5,
                            lineHeight: 1.65,
                          }}
                        >
                          <strong>参考写法示例：</strong>
                          {activeSession.example}
                        </div>
                      ) : null}
                      {activeSession.stop_rule ? (
                        <div style={{ fontSize: 12.5, color: "var(--cp-warm-ink)" }}>
                          停练提示：{activeSession.stop_rule}
                        </div>
                      ) : null}
                    </div>

                    {entryRiskAlert ? (
                      <div className="cp-crs-card cp-crs-card--danger" role="alert">
                        <h4>{entryRiskAlert.title || "先照顾好眼下的安全"}</h4>
                        <p style={{ margin: 0, lineHeight: 1.65 }}>
                          {entryRiskAlert.message || entryRiskAlert.support_message}
                        </p>
                        <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
                          <AppLink className="cp-crs-btn" to="/emergency">
                            前往紧急支持（永久免费）→
                          </AppLink>
                          <AppLink className="cp-crs-btn cp-crs-btn--ghost" to="/companion/supervision">
                            联系人工督导
                          </AppLink>
                        </div>
                      </div>
                    ) : null}

                    {/* Guided Writing Submission Form */}
                    <form className="cp-crs-card" onSubmit={(e) => void handleSubmitProgramEntry(e)}>
                      <h4>开始本节分节书写</h4>

                      {/* Distress before (0-10, no default) */}
                      <div style={{ display: "grid", gap: 6 }}>
                        <label style={{ fontSize: 13.5, fontWeight: 700 }}>
                          书写前此刻困扰度（0 = 平静，10 = 非常强烈，可选）：
                          {distressBefore !== null ? ` 已选 ${distressBefore} 分` : " 未选择"}
                        </label>
                        <div className="cp-crs-scale" role="group" aria-label="书写前困扰度">
                          {Array.from({ length: 11 }, (_, n) => (
                            <button
                              key={`before-${n}`}
                              type="button"
                              className={`cp-crs-scale-btn ${
                                distressBefore === n ? "cp-crs-scale-btn--active" : ""
                              }`}
                              onClick={() => setDistressBefore((prev) => (prev === n ? null : n))}
                            >
                              {n === 0 ? "0 平静" : n}
                            </button>
                          ))}
                        </div>
                      </div>

                      {/* Guided reflection questions */}
                      {activeSession.reflection_questions &&
                      activeSession.reflection_questions.length > 0 ? (
                        <div style={{ display: "grid", gap: 10 }}>
                          {activeSession.reflection_questions.map((q, idx) => {
                            const key = `q${idx + 1}`;
                            return (
                              <label key={key} style={{ display: "grid", gap: 6 }}>
                                <span style={{ fontSize: 13.5, fontWeight: 700 }}>
                                  引导问题 {idx + 1}：{q}
                                </span>
                                <textarea
                                  className="cp-crs-textarea"
                                  style={{ minHeight: 74 }}
                                  value={questionAnswers[key] || ""}
                                  onChange={(e) =>
                                    setQuestionAnswers((prev) => ({
                                      ...prev,
                                      [key]: e.target.value,
                                    }))
                                  }
                                  placeholder="写一两句真实的感受或观察就好，不需要写得很工整…"
                                />
                              </label>
                            );
                          })}
                        </div>
                      ) : null}

                      {/* Main writing prompt */}
                      <label style={{ display: "grid", gap: 6 }}>
                        <span style={{ fontSize: 13.5, fontWeight: 700 }}>
                          本节自由书写与反思（{reflectionText.length}/2000 字）
                        </span>
                        {activeSession.writing_prompt ? (
                          <span style={{ fontSize: 12.5, color: "var(--cp-muted)" }}>
                            参考句头：{activeSession.writing_prompt}
                          </span>
                        ) : null}
                        <textarea
                          className="cp-crs-textarea"
                          maxLength={2000}
                          value={reflectionText}
                          onChange={(e) => setReflectionText(e.target.value)}
                          placeholder={activeSession.writing_prompt || "把这一刻想写给自己的话记录在这里…"}
                        />
                      </label>

                      {/* Distress after (0-10, no default) */}
                      <div style={{ display: "grid", gap: 6 }}>
                        <label style={{ fontSize: 13.5, fontWeight: 700 }}>
                          写完后此刻困扰度（0 = 平静，10 = 非常强烈，可选）：
                          {distressAfter !== null ? ` 已选 ${distressAfter} 分` : " 未选择"}
                        </label>
                        <div className="cp-crs-scale" role="group" aria-label="书写后困扰度">
                          {Array.from({ length: 11 }, (_, n) => (
                            <button
                              key={`after-${n}`}
                              type="button"
                              className={`cp-crs-scale-btn ${
                                distressAfter === n ? "cp-crs-scale-btn--active" : ""
                              }`}
                              onClick={() => setDistressAfter((prev) => (prev === n ? null : n))}
                            >
                              {n === 0 ? "0 平静" : n}
                            </button>
                          ))}
                        </div>
                      </div>

                      <div
                        style={{
                          display: "flex",
                          flexWrap: "wrap",
                          gap: 14,
                          alignItems: "center",
                          paddingTop: 6,
                        }}
                      >
                        <label style={{ display: "inline-flex", alignItems: "center", gap: 8, fontSize: 13.5 }}>
                          <span>本次状态：</span>
                          <select
                            value={participationStatus}
                            onChange={(e) =>
                              setParticipationStatus(e.target.value as ProgramParticipationStatus)
                            }
                            style={{
                              minHeight: 38,
                              padding: "4px 10px",
                              borderRadius: 8,
                              border: "1px solid var(--cp-border-strong)",
                            }}
                          >
                            {PARTICIPATION_OPTIONS.map((opt) => (
                              <option key={opt.value} value={opt.value}>
                                {opt.label}
                              </option>
                            ))}
                          </select>
                        </label>

                        <label style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 13.5, cursor: "pointer" }}>
                          <input
                            type="checkbox"
                            checked={adverseResponse}
                            onChange={(e) => setAdverseResponse(e.target.checked)}
                          />
                          <span>书写中感到明显不适（记录以便自我提醒与暂停）</span>
                        </label>
                      </div>

                      {/* Optional research consent switch */}
                      <label
                        style={{
                          display: "flex",
                          alignItems: "flex-start",
                          gap: 10,
                          padding: "10px 12px",
                          borderRadius: 10,
                          background: "var(--cp-surface-soft)",
                          border: "1px solid var(--cp-mist-line)",
                          fontSize: 13,
                          lineHeight: 1.55,
                          cursor: "pointer",
                        }}
                      >
                        <input
                          type="checkbox"
                          checked={analysisConsent}
                          onChange={(e) => setAnalysisConsent(e.target.checked)}
                          style={{ marginTop: 3 }}
                        />
                        <span>
                          <strong>可选研究授权（默认关闭）：</strong>
                          同意将本条记录在完全去识别化后用于公益家庭心理支持研究聚合分析。不勾选不影响正常保存与个人回看。
                        </span>
                      </label>

                      <div style={{ display: "flex", flexWrap: "wrap", gap: 10, alignItems: "center" }}>
                        <button type="submit" className="cp-crs-btn" disabled={submittingEntry}>
                          {submittingEntry ? "正在保存…" : `保存第 ${activeSession.session_no} 节书写记录`}
                        </button>
                        {!loggedIn ? (
                          <AppLink className="cp-crs-btn cp-crs-btn--ghost" to="/login">
                            先去登录保存记录
                          </AppLink>
                        ) : null}
                      </div>

                      {entryMessage ? (
                        <p style={{ margin: 0, fontSize: 13.5, fontWeight: 600, color: "var(--cp-success-ink)" }}>
                          {entryMessage}
                        </p>
                      ) : null}
                    </form>
                  </>
                ) : null}

                {/* History Entries Review */}
                <div className="cp-crs-card">
                  <h4>我的历史书写记录回看（{programEntries.length} 条）</h4>
                  {!loggedIn ? (
                    <p style={{ margin: 0, fontSize: 13.5, color: "var(--cp-muted)" }}>
                      登录后可在这里回看你写下的每一节记录与困扰度变化。
                    </p>
                  ) : programEntries.length === 0 ? (
                    <p style={{ margin: 0, fontSize: 13.5, color: "var(--cp-muted)" }}>
                      当前项目还没有书写记录，完成上方任意一节后会自动沉淀在这里。
                    </p>
                  ) : (
                    <div style={{ display: "grid", gap: 12 }}>
                      {programEntries.map((entry) => (
                        <div
                          key={entry.id}
                          style={{
                            padding: 14,
                            borderRadius: 12,
                            background: "var(--cp-surface-soft)",
                            border: "1px solid var(--cp-line)",
                            display: "grid",
                            gap: 8,
                          }}
                        >
                          <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", gap: 8 }}>
                            <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                              <span className="cp-crs-tag">第 {entry.session_no} 节</span>
                              {entry.distress_before !== null || entry.distress_after !== null ? (
                                <span className="cp-crs-tag cp-crs-tag--warm">
                                  困扰度：{entry.distress_before ?? "—"} → {entry.distress_after ?? "—"}
                                </span>
                              ) : null}
                              {entry.adverse_response ? (
                                <span className="cp-crs-tag" style={{ background: "var(--cp-danger-bg)", color: "var(--cp-danger-ink)" }}>
                                  标记过不适
                                </span>
                              ) : null}
                            </div>
                            <span style={{ fontSize: 12, color: "var(--cp-muted)" }}>
                              {formatDateTime(entry.created_at)}
                            </span>
                          </div>

                          {entry.answers && Object.keys(entry.answers).length > 0 ? (
                            <div style={{ display: "grid", gap: 4, fontSize: 13.5, color: "var(--cp-ink-soft)" }}>
                              {Object.entries(entry.answers).map(([k, val]) => (
                                <div key={k}>
                                  <strong>{k}：</strong>
                                  {val}
                                </div>
                              ))}
                            </div>
                          ) : null}

                          {entry.reflection ? (
                            <p style={{ margin: 0, fontSize: 14, lineHeight: 1.68, whiteSpace: "pre-line" }}>
                              {entry.reflection}
                            </p>
                          ) : null}
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {programDetail.evidence_basis && programDetail.evidence_basis.length > 0 ? (
                  <details
                    style={{
                      background: "var(--cp-surface-soft)",
                      border: "1px solid var(--cp-mist-line)",
                      borderRadius: 12,
                      padding: "12px 14px",
                    }}
                  >
                    <summary
                      style={{
                        cursor: "pointer",
                        fontWeight: 700,
                        fontSize: 13.5,
                        color: "var(--cp-primary)",
                      }}
                    >
                      查看本项目循证研究依据（{programDetail.evidence_basis.length} 项）
                    </summary>
                    <div style={{ display: "grid", gap: 10, marginTop: 10 }}>
                      {programDetail.evidence_basis.map((ev, idx) => (
                        <div key={idx} style={{ fontSize: 13, lineHeight: 1.6 }}>
                          <strong>{ev.practice}</strong>：{ev.finding}
                          <div style={{ color: "var(--cp-muted)" }}>{ev.citation}</div>
                        </div>
                      ))}
                    </div>
                  </details>
                ) : null}

                {programDetail.boundary_notice || programsNotice ? (
                  <p style={{ margin: 0, fontSize: 12.5, color: "var(--cp-muted)" }}>
                    边界提示：{programDetail.boundary_notice || programsNotice}
                  </p>
                ) : null}
              </>
            )}
          </article>
        </section>
      ) : null}
    </div>
  );
}

export const CompanionCoursesView = CompanionCoursesPage;
export default CompanionCoursesPage;
