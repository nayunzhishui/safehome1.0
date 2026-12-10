// Author: Antigravity | Date: 2026-12-10 | Tool created by Antigravity
// 心安处 音视频短课与分节引导书写工作台（/companion/courses · Stage 13 · W13-03）：
// 左侧分组目录（4 门科普动画短课 24 支动画 + 5 门图文语音短课 15 节讲义）+ 移动端单行折叠抽屉，
// 右侧宣纸画框 16:9 原生视频舞台（含 HTTP 206 流式播放、量表测评直达、TTS 语音朗读互斥）、
// 顶部 2px 滚动阅读进度丝带、互动小检查、分节引导书写（中文问题标题回显、不适提示区与研究授权区视觉隔离）
// 以及高危安全熔断（高风险时零粒子零装饰）。
import React, { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { AnimatePresence, motion, useScroll, useSpring } from "motion/react";
import { AppLink, navigate, useLocationState } from "../../router";
import {
  getAuthSessionRevision,
  getUser,
  subscribeAuthSession,
} from "../../services/authState";
import {
  createProgramEntry,
  getCourseDetail,
  getProgramDetail,
  listCourseProgress,
  listCourses,
  listProgramEntries,
  listPrograms,
  requestWritingFeedback,
  resolveCourseSectionVideoUrl,
  saveCourseProgress,
  type CourseDetail,
  type CourseProgressData,
  type CourseSection,
  type CourseSummary,
  type CourseVideoMeta,
  type ProgramDetail,
  type ProgramEntryItem,
  type ProgramParticipationStatus,
  type ProgramSummary,
  type TransferTaskStatus,
  type WritingFeedbackResponse,
} from "../../services/domains/contentLibraryApi";
import { getDeepReportPreview } from "../../services/domains/growthCommerceApi";
import { listTrainingCards, type TrainingCardItem } from "../../services/domains/parentCompanionApi";
import { DomainApiError } from "../../services/domains/httpClient";
import { CompanionShell } from "../../components/CompanionShell";
import {
  GentleReleaseParticles,
  InkBrushUnderline,
  spawnWatercolorRipple,
} from "../../components/CompanionMotionFx";
import { SpringNumberTicker } from "../../components/SpringNumberTicker";
import { WritingFeedbackPanel } from "../../components/topic/WritingFeedbackPanel";
import { useGentleSpeech } from "../../components/topic/voiceSpeech";
import { sanitizeParentCopy } from "../../utils/parentCopySanitizer";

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

const FALLBACK_LINKED_CARD_TITLES: Record<string, string> = {
  emotion_naming: "先命名情绪",
  nonjudgmental_response: "把批评改成确认",
  one_open_question: "把一串追问砍成一句温和问",
  three_second_pause: "开口前停三秒",
  parent_body_grounding: "快拍桌子前先让脚底落地",
  cognitive_flexibility: "换一种解释",
  erq_reappraisal_parent: "给气头上的解释换一副镜片",
  validation_before_advice: "先接住委屈，再问要不要主意",
  specific_request_replace_threat: "把空头狠话改成具体请求",
  parent_after_conflict_repair: "吵完后递一句不带「但是」的软话",
  parent_repair_question: "风波过后先听最扎心那句",
  body_scan_before_study: "翻书前三分钟从眉到肩松一松",
  exam_micro_start: "清桌面定十分钟小块启动",
  co_exam_pause_before_score: "考卷进门先留五分钟只顾人不看分",
  prfq_cm_tolerance: "留一条也许没猜透的门缝",
  breathing_space_3min: "千头万绪时走三分钟呼吸沙漏",
};

const MULTI_WORKSHEET_LABELS: Record<string, string> = {
  gad7_anxiety: "去做焦虑自评（GAD-7）",
  phq9_cesd10_depression: "去做低落自评（PHQ-9）",
  regulatory_focus_general_18: "去做一般调节聚焦问卷",
  regulatory_focus_relationship_18: "去做关系调节聚焦问卷",
  big_five_bfi_60: "去做大五完整版（BFI-60）",
  big_five_tipi_10: "去做大五简版（TIPI-10）",
};

const EXPLAINER_TOOL_BRIDGES: Record<string, { to: string; label: string }> = {
  "T-01": { to: "/companion/diary", label: "去「记一件事」试写一条" },
  "T-04": { to: "/companion/training", label: "去「练习卡库」动手练一张" },
};

const STRUCTURED_PARA_PREFIXES = ["看清什么：", "边界说明：", "怎么使用："] as const;

function formatDateTime(value?: string): string {
  if (!value) return "";
  const matched = value.match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/);
  if (matched) {
    return `${matched[1]}-${matched[2]}-${matched[3]} ${matched[4]}:${matched[5]}`;
  }
  return value.slice(0, 16);
}

function formatDurationSeconds(seconds?: number): string {
  if (!seconds || !Number.isFinite(seconds) || seconds <= 0) return "";
  const total = Math.round(seconds);
  if (total < 60) return `${total} 秒`;
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return secs > 0 ? `${mins} 分 ${secs} 秒` : `${mins} 分钟`;
}

function resolveSectionIdentifier(sec?: CourseSection | null): string {
  if (!sec) return "";
  return (sec.id || sec.video?.explainer_id || "").trim();
}

function resolveWorksheetCtaLabel(
  worksheetId: string,
  video: CourseVideoMeta | undefined,
  totalCount: number,
): string {
  if (totalCount > 1 && MULTI_WORKSHEET_LABELS[worksheetId]) {
    return MULTI_WORKSHEET_LABELS[worksheetId];
  }
  const scaleName = (video?.scale_name || "").trim();
  const scaleCode = (video?.scale_code || "").trim();
  if (scaleName) {
    return `去测「${scaleName}${scaleCode ? `（${scaleCode}）` : ""}」`;
  }
  return "去体验配套支持性测评";
}

function resolveHistoryQuestionLabel(
  program: ProgramDetail | null,
  sessionNo: number,
  answerKey: string,
): string {
  const matched = answerKey.match(/^q(\d+)$/i);
  if (!matched) {
    return answerKey.trim() || "引导回应";
  }
  const idx = Number(matched[1]) - 1;
  const session = program?.sessions?.find((s) => s.session_no === sessionNo);
  const prompt = session?.reflection_questions?.[idx];
  if (prompt && prompt.trim()) {
    return `引导问题 ${idx + 1}（${prompt.trim()}）`;
  }
  return `引导问题 ${idx + 1}`;
}

function renderStructuredParagraph(raw: string) {
  const clean = sanitizeParentCopy(raw);
  for (const prefix of STRUCTURED_PARA_PREFIXES) {
    if (clean.startsWith(prefix)) {
      return (
        <>
          <strong className="cp-crs-prose-lead">{prefix.slice(0, -1)}</strong>
          <span>{clean.slice(prefix.length)}</span>
        </>
      );
    }
  }
  return clean;
}

function splitSectionHeadline(title: string): { main: string; sub: string } {
  const clean = title.trim();
  const sepIdx = clean.indexOf("：");
  if (sepIdx > 0 && sepIdx < clean.length - 1) {
    return {
      main: clean.slice(0, sepIdx).trim(),
      sub: clean.slice(sepIdx + 1).trim(),
    };
  }
  return { main: clean, sub: "" };
}

function isInternalStagingMessage(msg?: string): boolean {
  if (!msg) return false;
  return /(临时展示模式|审核门禁|正式发布前)/.test(msg);
}

function PlayFilmIcon() {
  return (
    <svg
      className="cp-crs-inline-icon"
      width="14"
      height="14"
      viewBox="0 0 16 16"
      fill="none"
      aria-hidden="true"
      focusable="false"
    >
      <rect x="1.5" y="2.75" width="13" height="10.5" rx="2.5" stroke="currentColor" strokeWidth="1.35" />
      <path d="M6.6 5.9L10.3 8L6.6 10.1V5.9Z" fill="currentColor" />
    </svg>
  );
}

function BookGuideIcon() {
  return (
    <svg
      className="cp-crs-inline-icon"
      width="14"
      height="14"
      viewBox="0 0 16 16"
      fill="none"
      aria-hidden="true"
      focusable="false"
    >
      <path
        d="M2.5 3.6C2.5 3 3 2.5 3.6 2.5H7.2C7.6 2.5 8 2.9 8 3.3V13.2C7.4 12.6 6.6 12.3 5.7 12.3H3.6C3 12.3 2.5 11.8 2.5 11.2V3.6Z"
        stroke="currentColor"
        strokeWidth="1.35"
        strokeLinejoin="round"
      />
      <path
        d="M13.5 3.6C13.5 3 13 2.5 12.4 2.5H8.8C8.4 2.5 8 2.9 8 3.3V13.2C8.6 12.6 9.4 12.3 10.3 12.3H12.4C13 12.3 13.5 11.8 13.5 11.2V3.6Z"
        stroke="currentColor"
        strokeWidth="1.35"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function CompanionCoursesPage() {
  useSyncExternalStore(subscribeAuthSession, getAuthSessionRevision, getAuthSessionRevision);
  const location = useLocationState();
  const params = useMemo(() => new URLSearchParams(location.search), [location.search]);
  const user = getUser();
  const userId = user?.id || "";
  const loggedIn = Boolean(userId);
  const speech = useGentleSpeech();
  const { stop: stopSpeech } = speech;

  const { scrollYProgress } = useScroll();
  const readingScaleX = useSpring(scrollYProgress, {
    stiffness: 180,
    damping: 28,
    restDelta: 0.001,
  });

  const [mode, setMode] = useState<CoursesMode>(() => (params.get("program") ? "programs" : "courses"));
  const [loading, setLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState("");
  const [showSupportFirst, setShowSupportFirst] = useState(false);
  const [mobileTreeOpen, setMobileTreeOpen] = useState(false);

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
  const [trainingCardTitleById, setTrainingCardTitleById] = useState<Record<string, string>>({});
  const [courseReleaseSeq, setCourseReleaseSeq] = useState(0);
  const [videoStarted, setVideoStarted] = useState(false);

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
  const [entryFeedback, setEntryFeedback] = useState<WritingFeedbackResponse | null>(null);
  const [entryFeedbackAt, setEntryFeedbackAt] = useState("");
  const [writingReleaseSeq, setWritingReleaseSeq] = useState(0);
  const [entryRiskAlert, setEntryRiskAlert] = useState<{
    title?: string;
    message?: string;
    support_message?: string;
  } | null>(null);

  const mountedRef = useRef(true);
  const listsReqSeqRef = useRef(0);
  const courseDetailReqSeqRef = useRef(0);
  const programDetailReqSeqRef = useRef(0);
  const programEntriesReqSeqRef = useRef(0);
  const progressByCourseRef = useRef(progressByCourse);
  progressByCourseRef.current = progressByCourse;
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const readerRef = useRef<HTMLElement | null>(null);
  const pendingSectionTargetRef = useRef<string>(
    (params.get("explainer") || params.get("section") || "").trim(),
  );

  const videoCourses = useMemo(
    () => courses.filter((c) => c.course_kind === "video_collection"),
    [courses],
  );
  const textCourses = useMemo(
    () => courses.filter((c) => c.course_kind !== "video_collection"),
    [courses],
  );
  const totalVideoCount = useMemo(
    () => videoCourses.reduce((acc, c) => acc + (c.section_count || 0), 0),
    [videoCourses],
  );
  const totalTextSectionCount = useMemo(
    () => textCourses.reduce((acc, c) => acc + (c.section_count || 0), 0),
    [textCourses],
  );
  const totalSectionCount = totalVideoCount + totalTextSectionCount;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // Stop speech & pause video when switching mode/course/section
  useEffect(() => {
    stopSpeech();
    if (videoRef.current && !videoRef.current.paused) {
      videoRef.current.pause();
    }
  }, [mode, selectedCourseId, activeSectionIndex, stopSpeech]);

  // Reset per-account state on user change / logout
  useEffect(() => {
    setProgressByCourse({});
    setProgramEntries([]);
    setShowSupportFirst(false);
    setProgressMessage("");
    setEntryMessage("");
    setEntryFeedback(null);
    setEntryRiskAlert(null);
  }, [userId]);

  const updateUrl = useCallback(
    (next: { course?: string; section?: string; program?: string }) => {
      const search = new URLSearchParams();
      if (next.program) {
        search.set("program", next.program);
      } else if (next.course) {
        search.set("course", next.course);
        if (next.section) {
          search.set("section", next.section);
        }
      }
      const qs = search.toString();
      navigate(`${location.pathname}${qs ? `?${qs}` : ""}`, {
        replace: true,
        preserveScroll: true,
      });
    },
    [location.pathname],
  );

  // Sync deep link params (?program=, ?course=, ?section=, ?explainer=)
  useEffect(() => {
    const reqCourse = (params.get("course") || "").trim();
    const reqProgram = (params.get("program") || "").trim();
    const reqTarget = (params.get("explainer") || params.get("section") || "").trim();

    if (reqProgram) {
      setMode("programs");
      setSelectedProgramId(reqProgram);
      return;
    }

    if (reqTarget) {
      setMode("courses");
      const targetUpper = reqTarget.toUpperCase();
      if (courseDetail && (!reqCourse || courseDetail.id === reqCourse)) {
        const idx = courseDetail.sections.findIndex((sec) => {
          const sid = (sec.id || "").trim().toUpperCase();
          const eid = (sec.video?.explainer_id || "").trim().toUpperCase();
          return sid === targetUpper || eid === targetUpper;
        });
        if (idx >= 0) {
          setActiveSectionIndex(idx);
          pendingSectionTargetRef.current = "";
          return;
        }
      }

      pendingSectionTargetRef.current = reqTarget;
      if (reqCourse) {
        setSelectedCourseId(reqCourse);
      } else if (courses.length > 0) {
        const owner = courses.find((c) =>
          (c.section_ids || []).some((sid) => sid.trim().toUpperCase() === targetUpper),
        );
        if (owner) {
          setSelectedCourseId(owner.id);
        }
      }
      return;
    }

    if (reqCourse) {
      setMode("courses");
      setSelectedCourseId(reqCourse);
    }
  }, [params, courses, courseDetail]);

  // Load initial courses & programs list + optional progress + safety check
  const loadLists = useCallback(async () => {
    const seq = ++listsReqSeqRef.current;
    setLoading(true);
    setErrorMessage("");
    try {
      const [courseRes, programRes, cardsRes] = await Promise.all([
        listCourses(),
        listPrograms(),
        listTrainingCards().catch(() => ({ items: [] as TrainingCardItem[] })),
      ]);
      if (!mountedRef.current || seq !== listsReqSeqRef.current) return;
      const courseItems = Array.isArray(courseRes.items) ? courseRes.items : [];
      const programItems = Array.isArray(programRes.items) ? programRes.items : [];
      const cardTitleMap: Record<string, string> = {};
      for (const card of cardsRes.items || []) {
        if (card?.id) {
          cardTitleMap[card.id] = (card.user_facing_title || card.title || "").trim();
        }
      }
      setTrainingCardTitleById(cardTitleMap);
      setCourses(courseItems);
      setCoursesNotice(courseRes.boundary_notice || "");
      setPrograms(programItems);
      setProgramsNotice(programRes.boundary_notice || "");
      setProgramsAvailabilityMessage(programRes.availability?.message || "");

      const firstVideoCourse = courseItems.find((c) => c.course_kind === "video_collection");
      const defaultCourseId = firstVideoCourse?.id || courseItems[0]?.id || "";
      const targetUpper = pendingSectionTargetRef.current.toUpperCase();

      setSelectedCourseId((prev) => {
        if (targetUpper) {
          const owner = courseItems.find((c) =>
            (c.section_ids || []).some((sid) => sid.trim().toUpperCase() === targetUpper),
          );
          if (owner) return owner.id;
        }
        if (prev && courseItems.some((c) => c.id === prev)) return prev;
        return defaultCourseId;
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
        if (!mountedRef.current || seq !== listsReqSeqRef.current) return;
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
      if (!mountedRef.current || seq !== listsReqSeqRef.current) return;
      setErrorMessage(
        error instanceof DomainApiError ? error.message : "短课与书写项目暂时无法加载，请稍后重试。",
      );
    } finally {
      if (mountedRef.current && seq === listsReqSeqRef.current) setLoading(false);
    }
  }, [loggedIn]);

  useEffect(() => {
    void loadLists();
  }, [loadLists]);

  // Load selected course detail (decoupled from progressByCourse so saving progress does not reset active section)
  useEffect(() => {
    if (!selectedCourseId) return;
    const seq = ++courseDetailReqSeqRef.current;
    setCourseDetailLoading(true);
    setProgressMessage("");
    getCourseDetail(selectedCourseId)
      .then((res) => {
        if (!mountedRef.current || seq !== courseDetailReqSeqRef.current) return;
        setCourseDetail(res.course);
        const pendingTarget = pendingSectionTargetRef.current.trim().toUpperCase();
        let nextIndex = 0;
        if (pendingTarget) {
          const foundIdx = res.course.sections.findIndex((sec) => {
            const sid = (sec.id || "").trim().toUpperCase();
            const eid = (sec.video?.explainer_id || "").trim().toUpperCase();
            return sid === pendingTarget || eid === pendingTarget;
          });
          if (foundIdx >= 0) {
            nextIndex = foundIdx;
            pendingSectionTargetRef.current = "";
          }
        }
        setActiveSectionIndex(nextIndex);
        setQuizAnswers({});
        const existing = progressByCourseRef.current[selectedCourseId];
        setTransferStatus(existing?.transfer_task_status || "planned");
      })
      .catch((error) => {
        if (!mountedRef.current || seq !== courseDetailReqSeqRef.current) return;
        setErrorMessage(
          error instanceof DomainApiError ? error.message : "课程详情读取失败，请稍后重试。",
        );
      })
      .finally(() => {
        if (mountedRef.current && seq === courseDetailReqSeqRef.current) {
          setCourseDetailLoading(false);
        }
      });
  }, [selectedCourseId, userId]);

  useEffect(() => {
    const existing = selectedCourseId ? progressByCourse[selectedCourseId] : undefined;
    if (existing?.transfer_task_status) {
      setTransferStatus(existing.transfer_task_status);
    }
  }, [selectedCourseId, progressByCourse]);

  // Load selected program detail + entries
  const loadProgramEntries = useCallback(
    async (programId: string) => {
      const seq = ++programEntriesReqSeqRef.current;
      if (!loggedIn || !programId) {
        setProgramEntries([]);
        return;
      }
      try {
        const res = await listProgramEntries(programId);
        if (!mountedRef.current || seq !== programEntriesReqSeqRef.current) return;
        setProgramEntries(Array.isArray(res.items) ? res.items : []);
      } catch {
        if (!mountedRef.current || seq !== programEntriesReqSeqRef.current) return;
        setProgramEntries([]);
      }
    },
    [loggedIn],
  );

  useEffect(() => {
    if (!selectedProgramId) return;
    const seq = ++programDetailReqSeqRef.current;
    setProgramLoading(true);
    setEntryMessage("");
    setEntryFeedback(null);
    setEntryRiskAlert(null);
    getProgramDetail(selectedProgramId)
      .then((res) => {
        if (!mountedRef.current || seq !== programDetailReqSeqRef.current) return;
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
        if (!mountedRef.current || seq !== programDetailReqSeqRef.current) return;
        setErrorMessage(
          error instanceof DomainApiError ? error.message : "引导书写项目详情读取失败。",
        );
      })
      .finally(() => {
        if (mountedRef.current && seq === programDetailReqSeqRef.current) {
          setProgramLoading(false);
        }
      });

    void loadProgramEntries(selectedProgramId);
  }, [selectedProgramId, loadProgramEntries]);

  const currentSection = courseDetail?.sections?.[activeSectionIndex] || null;
  const isSectionLocked = Boolean(
    currentSection && currentSection.free_preview === false && !currentSection.body,
  );
  const currentCourseProgress = selectedCourseId ? progressByCourse[selectedCourseId] : undefined;
  const resolvedVideoUrl = useMemo(
    () => resolveCourseSectionVideoUrl(currentSection?.video),
    [currentSection],
  );
  const isVideoCollectionCourse = courseDetail?.course_kind === "video_collection";

  useEffect(() => {
    setVideoStarted(false);
  }, [resolvedVideoUrl]);

  const handleStartVideoPlayback = () => {
    stopSpeech();
    setVideoStarted(true);
    const el = videoRef.current;
    if (el) {
      try {
        el.currentTime = 0;
      } catch {
        // Ignore seek error if stream not yet ready
      }
      void el.play().catch(() => {});
    }
  };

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

  const handleSelectSection = useCallback(
    (nextIdx: number, collapseMobile = false) => {
      if (!courseDetail) return;
      const clamped = Math.max(0, Math.min(courseDetail.sections.length - 1, nextIdx));
      setActiveSectionIndex(clamped);
      const secId = resolveSectionIdentifier(courseDetail.sections[clamped]);
      updateUrl({ course: courseDetail.id, section: secId || undefined });
      if (collapseMobile) {
        setMobileTreeOpen(false);
      }
    },
    [courseDetail, updateUrl],
  );

  const handleSelectCourse = useCallback(
    (course: CourseSummary) => {
      pendingSectionTargetRef.current = "";
      if (course.id === selectedCourseId && courseDetail?.id === course.id) {
        return;
      }
      setSelectedCourseId(course.id);
      updateUrl({ course: course.id });
    },
    [selectedCourseId, courseDetail, updateUrl],
  );

  const handleSpeakSection = () => {
    if (!currentSection || isSectionLocked) return;
    if (videoRef.current && !videoRef.current.paused) {
      videoRef.current.pause();
    }
    const clipId = `course-sec-${courseDetail?.id || ""}-${activeSectionIndex}`;
    if (speech.isPlaying && speech.activeClipId === clipId) {
      speech.togglePause();
      return;
    }
    const script = [
      currentSection.title,
      currentSection.body || "",
      currentSection.home_practice ? `回家微练习：${currentSection.home_practice}` : "",
    ]
      .filter(Boolean)
      .join("。");
    speech.speak(script, { clipId, volume: 0.88, rate: 0.9, pitch: 1.0 });
  };

  const handleSaveCourseProgress = async (markCompleted: boolean) => {
    if (!courseDetail || savingProgress) return;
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
      if (!mountedRef.current) return;
      setProgressByCourse((prev) => ({ ...prev, [courseDetail.id]: res.progress }));
      setProgressMessage(
        markCompleted
          ? "已记录完成本门短课（不代表必须立刻做到满分，按自己的节奏慢慢练即可）。"
          : `已同步阅读进度：第 ${res.progress.completed_section_count}/${totalSections} 节。`,
      );
      if (!showSupportFirst && !entryRiskAlert) {
        setCourseReleaseSeq((s) => s + 1);
      }
    } catch (error) {
      if (!mountedRef.current) return;
      setProgressMessage(
        error instanceof DomainApiError ? error.message : "保存进度失败，请稍后重试。",
      );
    } finally {
      if (mountedRef.current) setSavingProgress(false);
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
    if (!programDetail || !activeSession || submittingEntry) return;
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
    setEntryFeedback(null);
    setEntryRiskAlert(null);
    const allowedSources = programDetail.recommendation_sources || [];
    const recommendationSource = allowedSources.includes("user_choice")
      ? "user_choice"
      : allowedSources[0] || "user_choice";
    const combinedText = [...Object.values(cleanAnswers), trimmedReflection].filter(Boolean).join(" ");

    try {
      const [res, wf] = await Promise.all([
        createProgramEntry(programDetail.id, {
          session_no: activeSession.session_no,
          answers: cleanAnswers,
          reflection: trimmedReflection,
          analysis_consent: analysisConsent,
          distress_before: distressBefore,
          distress_after: distressAfter,
          participation_status: participationStatus,
          recommendation_source: recommendationSource,
          adverse_response: adverseResponse,
        }),
        requestWritingFeedback({
          text: combinedText,
          scene: programDetail.title || "引导书写反思",
          mood_score: distressAfter ?? distressBefore ?? undefined,
          context: { program_id: programDetail.id, session_no: activeSession.session_no },
        }).catch(() => null),
      ]);
      if (!mountedRef.current) return;

      const isRiskTriggered = Boolean(
        res.requires_review || res.risk_safe_response || wf?.crisis_intercept,
      );
      if (isRiskTriggered) {
        setShowSupportFirst(true);
        setEntryRiskAlert(
          res.risk_safe_response || {
            title: wf?.safety_guidance?.title || "先照顾好眼下的安全",
            message:
              wf?.safety_guidance?.message ||
              "记录中出现了需要优先照顾自己的信号。请先联系身边可信赖的人或使用官方援助热线，练习随时可以暂停。",
          },
        );
      } else {
        setEntryMessage(`第 ${activeSession.session_no} 节书写已保存，可在下方历史记录中随时回看。`);
        if (wf) {
          setEntryFeedback(wf);
          setEntryFeedbackAt(
            new Date().toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" }),
          );
        }
        if (!adverseResponse && !showSupportFirst) {
          setWritingReleaseSeq((s) => s + 1);
        }
      }
      setQuestionAnswers({});
      setReflectionText("");
      setDistressBefore(null);
      setDistressAfter(null);
      setAdverseResponse(false);
      await loadProgramEntries(programDetail.id);
    } catch (error) {
      if (!mountedRef.current) return;
      setEntryMessage(
        error instanceof DomainApiError ? error.message : "提交书写失败，请稍后重试。",
      );
    } finally {
      if (mountedRef.current) setSubmittingEntry(false);
    }
  };

  const sectionClipId = `course-sec-${courseDetail?.id || ""}-${activeSectionIndex}`;
  const isReadingSection = speech.isPlaying && speech.activeClipId === sectionClipId;
  const nextQuery = `?next=${encodeURIComponent(`${location.pathname}${location.search}`)}`;
  const isSafetyLockActive = Boolean(showSupportFirst || entryRiskAlert);

  const resolveLinkedCardTitle = useCallback(
    (cardId: string) =>
      trainingCardTitleById[cardId] || FALLBACK_LINKED_CARD_TITLES[cardId] || "打开关联练习卡",
    [trainingCardTitleById],
  );

  const selectedCourseSummary = useMemo(
    () => courses.find((c) => c.id === selectedCourseId) || null,
    [courses, selectedCourseId],
  );

  const explainerBridge = useMemo(() => {
    const eid = (currentSection?.video?.explainer_id || "").trim().toUpperCase();
    return eid ? EXPLAINER_TOOL_BRIDGES[eid] || null : null;
  }, [currentSection]);

  const renderCourseNode = (course: CourseSummary) => {
    const isSelected = course.id === selectedCourseId;
    const isVideoGroup = course.course_kind === "video_collection";
    const prog = progressByCourse[course.id];
    const isDone = prog?.status === "completed";
    return (
      <div
        key={course.id}
        className={`cp-crs-node${isSelected ? " cp-crs-node--active" : ""}${
          isVideoGroup ? " cp-crs-node--video" : ""
        }`}
      >
        <button
          type="button"
          className="cp-crs-node__btn"
          aria-expanded={isSelected}
          onClick={() => handleSelectCourse(course)}
        >
          <div className="cp-row-between cp-crs-node-head">
            <strong className="cp-crs-node-title">{course.title}</strong>
            {isDone ? (
              <span className="cp-crs-tag cp-crs-tag--done">已读完</span>
            ) : prog ? (
              <span className="cp-crs-tag cp-crs-tag--warm">
                {prog.completed_section_count}/{course.section_count}
              </span>
            ) : null}
          </div>
          <span className="cp-crs-node-meta">
            {isVideoGroup ? (
              <>
                <PlayFilmIcon />
                <span>
                  {course.section_count} 支动画，约 {course.duration_minutes || 10} 分钟
                </span>
              </>
            ) : (
              <>
                <BookGuideIcon />
                <span>
                  {course.section_count} 节讲义，约 {course.duration_minutes || 16} 分钟
                </span>
              </>
            )}
          </span>
        </button>

        {isSelected && courseDetail && courseDetail.id === course.id ? (
          <div className="cp-crs-sublist">
            {courseDetail.sections.map((sec, sIdx) => {
              const locked = sec.free_preview === false && !sec.body;
              const isActiveSec = activeSectionIndex === sIdx;
              const secDur = formatDurationSeconds(sec.video?.duration_seconds);
              return (
                <button
                  key={`${course.id}-sec-${sec.id || sIdx}`}
                  type="button"
                  className={`cp-crs-subitem${isActiveSec ? " cp-crs-subitem--active" : ""}`}
                  aria-current={isActiveSec ? "step" : undefined}
                  onClick={() => handleSelectSection(sIdx, true)}
                >
                  <span className="cp-crs-subitem-title">
                    {sec.video?.playable ? <PlayFilmIcon /> : null}
                    <span>{sec.title}</span>
                  </span>
                  {locked ? (
                    <span className="cp-crs-tag cp-crs-tag--warm">完整版</span>
                  ) : isVideoGroup && secDur ? (
                    <span className="cp-crs-tag cp-crs-tag--muted">{secDur}</span>
                  ) : sec.free_preview ? (
                    <span className="cp-crs-tag cp-crs-tag--muted">试读</span>
                  ) : null}
                </button>
              );
            })}
          </div>
        ) : null}
      </div>
    );
  };

  return (
    <CompanionShell title="主题短课">
      {!isSafetyLockActive ? (
        <motion.div
          className="cp-reading-ribbon"
          style={{ scaleX: readingScaleX }}
          aria-hidden="true"
        />
      ) : null}

      <div className="cp-crs">
        {showSupportFirst ? (
          <section className="cp-banner-safety" role="alert">
            <h3>先优先照顾好你和孩子的安全</h3>
            <p>
              系统检测到近期记录中有需要优先关注的支持信号。所有课程和书写练习都可以随时停下，请先联系身边可信赖的人或官方援助热线。
            </p>
            <div className="cp-row">
              <AppLink className="cp-btn cp-btn-danger" to="/emergency">
                打开紧急求助（12356 / 120 / 110 / 12338）
              </AppLink>
            </div>
          </section>
        ) : null}

        <header className="cp-crs-topbar">
          <nav className="cp-crs-segmented" aria-label="短课与书写项目切换">
            <button
              type="button"
              className={`cp-crs-seg-btn${mode === "courses" ? " is-active" : ""}`}
              aria-pressed={mode === "courses"}
              onClick={() => {
                setMode("courses");
                setMobileTreeOpen(false);
                if (selectedCourseId) {
                  updateUrl({
                    course: selectedCourseId,
                    section: resolveSectionIdentifier(currentSection) || undefined,
                  });
                }
              }}
            >
              {mode === "courses" ? (
                <motion.span
                  layoutId="cp-crs-mode-pill"
                  className="cp-crs-seg-bg"
                  transition={{ type: "spring", stiffness: 360, damping: 30 }}
                  aria-hidden="true"
                />
              ) : null}
              <span className="cp-crs-seg-label">音视频短课（{courses.length} 门）</span>
            </button>

            <button
              type="button"
              className={`cp-crs-seg-btn${mode === "programs" ? " is-active" : ""}`}
              aria-pressed={mode === "programs"}
              onClick={() => {
                setMode("programs");
                setMobileTreeOpen(false);
                if (selectedProgramId) updateUrl({ program: selectedProgramId });
              }}
            >
              {mode === "programs" ? (
                <motion.span
                  layoutId="cp-crs-mode-pill"
                  className="cp-crs-seg-bg"
                  transition={{ type: "spring", stiffness: 360, damping: 30 }}
                  aria-hidden="true"
                />
              ) : null}
              <span className="cp-crs-seg-label">分节引导书写（{programs.length} 个）</span>
            </button>
          </nav>

          <AppLink className="cp-btn cp-btn-outline cp-btn-sm cp-crs-lib-link" to="/companion/library">
            浏览知识卡与说法库
          </AppLink>
        </header>

        {errorMessage ? (
          <div className="cp-banner cp-banner-warn" role="alert">
            <strong>加载提示</strong>
            <p className="cp-copy-flush">{errorMessage}</p>
            <div>
              <button
                type="button"
                className="cp-btn cp-btn-secondary cp-btn-sm"
                onClick={() => void loadLists()}
              >
                重新加载
              </button>
            </div>
          </div>
        ) : null}

        {loading ? (
          <div className="cp-card" aria-live="polite">
            <p className="cp-copy-flush">正在加载音视频短课目录与引导书写项目…</p>
          </div>
        ) : null}

        {/* MODE 1: 4 Video Explainer Collections (24 animations) + 5 Text/Audio Courses (15 sections) */}
        {!loading && mode === "courses" ? (
          <section className="cp-crs-layout" aria-label="音视频短课阅读与播放工作台">
            {/* Mobile single-bar collapsible directory trigger (< 960px) */}
            <div className="cp-crs-mobile-picker">
              <button
                type="button"
                className="cp-crs-mobile-trigger"
                aria-expanded={mobileTreeOpen}
                onClick={() => setMobileTreeOpen((prev) => !prev)}
              >
                <span className="cp-crs-mobile-summary">
                  <span className="cp-crs-mobile-kicker">
                    {isVideoCollectionCourse ? "科普动画" : "图文短课"}
                    {courseDetail
                      ? ` 第 ${activeSectionIndex + 1}/${courseDetail.sections.length} 节`
                      : ""}
                  </span>
                  <strong className="cp-crs-mobile-title">
                    {selectedCourseSummary?.title || courseDetail?.title || "选择课程与章节"}
                  </strong>
                </span>
                <span className="cp-crs-mobile-toggle">
                  {mobileTreeOpen ? "收起目录 ▴" : "切换课程 ▾"}
                </span>
              </button>
            </div>

            {/* Left Course & Section Tree (always visible on desktop, collapsible on mobile) */}
            <aside
              className={`cp-crs-tree${mobileTreeOpen ? " is-mobile-open" : ""}`}
              aria-label="课程章节树"
            >
              <div className="cp-crs-tree-head">
                <strong className="cp-crs-tree-title">全部短课目录</strong>
                <span className="cp-help cp-crs-tree-count">
                  共 <SpringNumberTicker value={totalSectionCount} /> 节
                </span>
              </div>

              {videoCourses.length > 0 ? (
                <div className="cp-crs-group">
                  <div className="cp-crs-group-head">
                    <span className="cp-crs-group-label">
                      <PlayFilmIcon />
                      <span>科普动画短课</span>
                    </span>
                    <span className="cp-crs-group-meta">
                      {videoCourses.length} 门，共 <SpringNumberTicker value={totalVideoCount} /> 支动画
                    </span>
                  </div>
                  <div className="cp-crs-group-list">{videoCourses.map(renderCourseNode)}</div>
                </div>
              ) : null}

              {textCourses.length > 0 ? (
                <div className="cp-crs-group">
                  <div className="cp-crs-group-head">
                    <span className="cp-crs-group-label">
                      <BookGuideIcon />
                      <span>图文语音短课</span>
                    </span>
                    <span className="cp-crs-group-meta">
                      {textCourses.length} 门，共{" "}
                      <SpringNumberTicker value={totalTextSectionCount} /> 节讲义
                    </span>
                  </div>
                  <div className="cp-crs-group-list">{textCourses.map(renderCourseNode)}</div>
                </div>
              ) : null}
            </aside>

            {/* Right Immersive Stage & Lecture Reader */}
            <article ref={readerRef} className="cp-crs-reader">
              {courseDetailLoading || !courseDetail ? (
                <p className="cp-copy-flush" aria-live="polite">
                  正在打开课程与讲义内容…
                </p>
              ) : (
                <>
                  <header
                    className={`cp-crs-reader-head${
                      isVideoCollectionCourse ? " cp-crs-reader-head--video" : ""
                    }`}
                  >
                    <div className="cp-row cp-row-tight">
                      <span
                        className={`cp-crs-tag${
                          isVideoCollectionCourse ? " cp-crs-tag--video" : ""
                        }`}
                      >
                        {isVideoCollectionCourse ? "科普动画短课" : "图文语音短课"}
                      </span>
                      <span className="cp-help">
                        第 {activeSectionIndex + 1} / {courseDetail.sections.length} 节，全课约{" "}
                        {courseDetail.duration_minutes || 16} 分钟
                      </span>
                    </div>

                    <div className="cp-crs-title-wrap">
                      <h2 className="cp-crs-reader-title">{courseDetail.title}</h2>
                      {!isSafetyLockActive ? (
                        <InkBrushUnderline
                          tone={isVideoCollectionCourse ? "celadon" : "warm"}
                          className="cp-crs-title-brush"
                        />
                      ) : null}
                    </div>

                    {!isVideoCollectionCourse && courseDetail.core_concept ? (
                      <p className="cp-copy-body cp-crs-lead">{courseDetail.core_concept}</p>
                    ) : null}
                  </header>

                  {/* Current Section Stage & Prose */}
                  {currentSection ? (
                    <AnimatePresence mode="wait">
                      <motion.div
                        key={`${courseDetail.id}-sec-${activeSectionIndex}`}
                        className={`cp-crs-section-sheet${
                          isVideoCollectionCourse ? " cp-crs-section-sheet--video" : ""
                        }`}
                        initial={{ opacity: 0, y: 6 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0, y: -4 }}
                        transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
                      >
                        <div className="cp-crs-section-bar">
                          <h3 className="cp-crs-section-title">{currentSection.title}</h3>
                          <div className="cp-row cp-row-tight cp-crs-section-actions">
                            {!isSectionLocked && currentSection.body ? (
                              <button
                                type="button"
                                className="cp-btn cp-btn-outline cp-btn-sm"
                                onClick={handleSpeakSection}
                              >
                                {isReadingSection
                                  ? speech.isPaused
                                    ? "继续朗读"
                                    : "暂停朗读"
                                  : "语音朗读本节"}
                              </button>
                            ) : null}
                            {isReadingSection ? (
                              <button
                                type="button"
                                className="cp-btn cp-btn-ghost cp-btn-sm"
                                onClick={stopSpeech}
                              >
                                停止
                              </button>
                            ) : null}
                            <button
                              type="button"
                              className="cp-btn cp-btn-outline cp-btn-sm"
                              disabled={activeSectionIndex <= 0}
                              onClick={() => handleSelectSection(activeSectionIndex - 1)}
                            >
                              上一节
                            </button>
                            <button
                              type="button"
                              className="cp-btn cp-btn-outline cp-btn-sm"
                              disabled={activeSectionIndex >= courseDetail.sections.length - 1}
                              onClick={() => handleSelectSection(activeSectionIndex + 1)}
                            >
                              下一节
                            </button>
                          </div>
                        </div>

                        {isReadingSection ? (
                          <p className="cp-help cp-speech-status" aria-live="polite">
                            {speech.mode === "speech"
                              ? "正在温和朗读本节讲义（播放视频时会自动暂停朗读）"
                              : "静音字幕陪伴中"}
                          </p>
                        ) : null}

                        {/* 16:9 Museum Rice-Paper Video Stage */}
                        {!isSectionLocked && resolvedVideoUrl ? (
                          <div className="cp-crs-video-stage">
                            <div className="cp-crs-video-frame">
                              <video
                                ref={videoRef}
                                key={resolvedVideoUrl}
                                className="cp-crs-video"
                                src={resolvedVideoUrl}
                                controls
                                playsInline
                                preload="metadata"
                                onPlay={() => {
                                  stopSpeech();
                                  setVideoStarted(true);
                                }}
                                aria-label={currentSection.video?.title || currentSection.title}
                              />
                              {!videoStarted ? (
                                <button
                                  type="button"
                                  className="cp-crs-video-cover"
                                  onClick={handleStartVideoPlayback}
                                  aria-label={`播放科普动画：${currentSection.title}`}
                                >
                                  <span className="cp-crs-video-cover-wash" aria-hidden="true" />
                                  <span className="cp-crs-video-cover-inner">
                                    <span className="cp-crs-video-cover-kicker">
                                      {currentSection.video?.scale_name
                                        ? `${currentSection.video.scale_name}${
                                            currentSection.video.scale_code
                                              ? `（${currentSection.video.scale_code}）`
                                              : ""
                                          }`
                                        : "心安处 16:9 科普动画"}
                                    </span>
                                    <strong className="cp-crs-video-cover-title">
                                      {splitSectionHeadline(currentSection.title).main}
                                    </strong>
                                    {splitSectionHeadline(currentSection.title).sub ? (
                                      <span className="cp-crs-video-cover-sub">
                                        {splitSectionHeadline(currentSection.title).sub}
                                      </span>
                                    ) : null}
                                    <span className="cp-crs-video-play-pill">
                                      <span className="cp-crs-video-play-circle" aria-hidden="true">
                                        <svg
                                          width="18"
                                          height="18"
                                          viewBox="0 0 18 18"
                                          fill="none"
                                        >
                                          <path
                                            d="M5.5 3.6L14.2 9L5.5 14.4V3.6Z"
                                            fill="currentColor"
                                          />
                                        </svg>
                                      </span>
                                      <span>
                                        播放科普动画
                                        {currentSection.video?.duration_seconds
                                          ? `（${formatDurationSeconds(
                                              currentSection.video.duration_seconds,
                                            )}）`
                                          : ""}
                                      </span>
                                    </span>
                                  </span>
                                </button>
                              ) : null}
                            </div>

                            <div className="cp-crs-video-foot">
                              <div className="cp-crs-video-meta">
                                <div className="cp-row cp-row-tight">
                                  <span className="cp-crs-tag cp-crs-tag--video">
                                    <PlayFilmIcon />
                                    <span>16:9 科普动画</span>
                                  </span>
                                  {currentSection.video?.duration_seconds ? (
                                    <span className="cp-crs-tag cp-crs-tag--muted">
                                      片长{" "}
                                      {formatDurationSeconds(currentSection.video.duration_seconds)}
                                    </span>
                                  ) : null}
                                  {currentSection.video?.scale_name ? (
                                    <span className="cp-crs-tag cp-crs-tag--muted">
                                      对应量表：{currentSection.video.scale_name}
                                    </span>
                                  ) : null}
                                </div>
                                {currentSection.video?.ai_notice ? (
                                  <p className="cp-crs-video-notice">
                                    {currentSection.video.ai_notice}
                                  </p>
                                ) : null}
                              </div>

                              {(currentSection.video?.worksheet_ids &&
                                currentSection.video.worksheet_ids.length > 0) ||
                              explainerBridge ? (
                                <div className="cp-crs-video-cta">
                                  {(currentSection.video?.worksheet_ids || []).map((wid, wIdx) => (
                                    <AppLink
                                      key={wid}
                                      className={`cp-btn ${
                                        wIdx === 0 ? "cp-btn-primary" : "cp-btn-outline"
                                      } cp-btn-sm`}
                                      to={`/assessment/play/${encodeURIComponent(wid)}`}
                                      onClick={(e) => spawnWatercolorRipple(e, "celadon")}
                                    >
                                      {resolveWorksheetCtaLabel(
                                        wid,
                                        currentSection.video,
                                        currentSection.video?.worksheet_ids?.length || 1,
                                      )}
                                    </AppLink>
                                  ))}
                                  {explainerBridge ? (
                                    <AppLink
                                      className="cp-btn cp-btn-outline cp-btn-sm"
                                      to={explainerBridge.to}
                                    >
                                      {explainerBridge.label}
                                    </AppLink>
                                  ) : null}
                                </div>
                              ) : null}
                            </div>
                          </div>
                        ) : !isSectionLocked && isVideoCollectionCourse ? (
                          <div className="cp-crs-video-fallback" role="note">
                            本节完整文字讲义与划重点已开放，配套科普动画筹备中。
                          </div>
                        ) : null}

                        {isSectionLocked ? (
                          <div className="cp-crs-card cp-crs-card--warm">
                            <h4 className="cp-crs-subheading">本节为后续微课章节</h4>
                            <p className="cp-copy-soft">
                              当前每门短课已开放第 1 节试读，其余章节将在完整微课上线后开放。你可以先使用全部 84 张练习卡、64 张双版知识卡与 19 篇陪伴故事。
                            </p>
                          </div>
                        ) : (
                          <>
                            {currentSection.body ? (
                              <div className="cp-crs-prose">
                                {currentSection.body.split(/\n{2,}/).map((para, pIdx) => (
                                  <p key={pIdx} className="cp-copy-body cp-crs-prose-para">
                                    {renderStructuredParagraph(para)}
                                  </p>
                                ))}
                              </div>
                            ) : null}

                            {currentSection.key_points && currentSection.key_points.length > 0 ? (
                              <div className="cp-crs-card cp-crs-card--accent">
                                <h4 className="cp-crs-subheading">本节划重点</h4>
                                <ul className="cp-crs-list">
                                  {currentSection.key_points.map((pt, idx) => (
                                    <li key={idx}>{sanitizeParentCopy(pt)}</li>
                                  ))}
                                </ul>
                              </div>
                            ) : null}

                            {currentSection.home_practice ? (
                              <div className="cp-crs-card cp-crs-card--warm">
                                <h4 className="cp-crs-subheading">回家微练习（先试 1 次就够）</h4>
                                <p className="cp-copy-body">
                                  {sanitizeParentCopy(currentSection.home_practice)}
                                </p>
                                {currentSection.practice_card_id ? (
                                  <div>
                                    <AppLink
                                      className="cp-btn cp-btn-primary cp-btn-sm"
                                      to={`/companion/training?card_id=${encodeURIComponent(
                                        currentSection.practice_card_id,
                                      )}`}
                                    >
                                      去练「{resolveLinkedCardTitle(currentSection.practice_card_id)}」
                                    </AppLink>
                                  </div>
                                ) : null}
                              </div>
                            ) : null}

                            {currentSection.authority_references &&
                            currentSection.authority_references.length > 0 ? (
                              <details className="cp-crs-details">
                                <summary>
                                  查看本节心理学文献与权威依据（
                                  {currentSection.authority_references.length} 条）
                                </summary>
                                <ul className="cp-crs-ref-list">
                                  {currentSection.authority_references.map((ref, idx) => (
                                    <li key={idx}>{ref}</li>
                                  ))}
                                </ul>
                              </details>
                            ) : null}
                          </>
                        )}
                      </motion.div>
                    </AnimatePresence>
                  ) : null}

                  {/* Course overview note placed below video stage for video collections */}
                  {isVideoCollectionCourse && courseDetail.core_concept ? (
                    <div className="cp-crs-card">
                      <h4 className="cp-crs-subheading">本合集观看定位</h4>
                      <p className="cp-copy-soft cp-copy-flush">{courseDetail.core_concept}</p>
                    </div>
                  ) : null}

                  {/* Worked Example vs Counter Example */}
                  {courseDetail.worked_example || courseDetail.counter_example ? (
                    <div className="cp-crs-compare">
                      {courseDetail.counter_example ? (
                        <div className="cp-crs-card cp-crs-card--danger">
                          <h4 className="cp-crs-subheading cp-copy-danger">
                            容易把气氛推紧的常见反例
                          </h4>
                          <p className="cp-copy-soft">{courseDetail.counter_example}</p>
                        </div>
                      ) : null}
                      {courseDetail.worked_example ? (
                        <div className="cp-crs-card cp-crs-card--accent">
                          <h4 className="cp-crs-subheading">稳住场面又不失底线的温和正例</h4>
                          <p className="cp-copy-soft">{courseDetail.worked_example}</p>
                        </div>
                      ) : null}
                    </div>
                  ) : null}

                  {/* Common Misconceptions */}
                  {courseDetail.common_misconceptions &&
                  courseDetail.common_misconceptions.length > 0 ? (
                    <div className="cp-crs-card">
                      <h4 className="cp-crs-subheading">常见误解澄清</h4>
                      <div className="cp-stack-sm">
                        {courseDetail.common_misconceptions.map((item, idx) => (
                          <div key={idx} className="cp-crs-misconception">
                            <div className="cp-crs-misconception-myth">
                              常见误解：{item.statement}
                            </div>
                            <div className="cp-copy-soft">科学澄清：{item.correction}</div>
                          </div>
                        ))}
                      </div>
                    </div>
                  ) : null}

                  {/* Interactive Knowledge Checks */}
                  {courseDetail.knowledge_checks && courseDetail.knowledge_checks.length > 0 ? (
                    <div className="cp-crs-card">
                      <h4 className="cp-crs-subheading">理解小检查（随手练一下，不算考试）</h4>
                      <div className="cp-stack">
                        {courseDetail.knowledge_checks.map((check, idx) => {
                          const picked = quizAnswers[check.id];
                          const isCorrect = picked === check.correct_value;
                          return (
                            <div key={check.id} className="cp-stack-sm">
                              <strong className="cp-crs-quiz-prompt">
                                {idx + 1}. {check.prompt}
                              </strong>
                              <div className="cp-stack-sm">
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
                                      aria-pressed={chosen}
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
                                  className={`cp-crs-quiz-feedback${
                                    isCorrect ? " is-correct" : " is-hint"
                                  }`}
                                  role="status"
                                >
                                  {isCorrect
                                    ? `✓ ${check.feedback_correct}`
                                    : `小提示：${check.feedback_incorrect}`}
                                </div>
                              ) : null}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  ) : null}

                  {/* Save Progress & Related Training Cards */}
                  <div className="cp-crs-card cp-crs-card--accent cp-crs-release-host">
                    {!isSafetyLockActive ? (
                      <GentleReleaseParticles triggerSeq={courseReleaseSeq} tone="celadon" />
                    ) : null}
                    <h4 className="cp-crs-subheading">同步本门课程阅读进度</h4>
                    <div className="cp-row">
                      <label className="cp-row cp-row-tight">
                        <span className="cp-label">回家微练习计划：</span>
                        <select
                          className="cp-select cp-crs-select"
                          value={transferStatus}
                          onChange={(e) => setTransferStatus(e.target.value as TransferTaskStatus)}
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
                        className="cp-btn cp-btn-outline cp-btn-sm"
                        disabled={savingProgress}
                        onClick={(e) => {
                          spawnWatercolorRipple(e, "celadon");
                          void handleSaveCourseProgress(false);
                        }}
                      >
                        {savingProgress ? "保存中…" : `保存读到第 ${activeSectionIndex + 1} 节`}
                      </button>
                      <button
                        type="button"
                        className="cp-btn cp-btn-primary cp-btn-sm"
                        disabled={savingProgress}
                        onClick={(e) => {
                          spawnWatercolorRipple(e, "warm");
                          void handleSaveCourseProgress(true);
                        }}
                      >
                        标记本门短课已读完
                      </button>
                    </div>

                    {!loggedIn ? (
                      <p className="cp-help">
                        当前为免登录浏览模式，
                        <AppLink to={`/login${nextQuery}`} className="cp-text-link">
                          登录账号
                        </AppLink>
                        后可将进度跨设备同步到你的成长记录中。
                      </p>
                    ) : null}

                    {progressMessage ? (
                      <p className="cp-help cp-copy-success" role="status">
                        {progressMessage}
                      </p>
                    ) : null}

                    {courseDetail.relation_to_cards_or_programs &&
                    courseDetail.relation_to_cards_or_programs.length > 0 ? (
                      <div className="cp-crs-related-row">
                        <span className="cp-help">关联练习卡：</span>
                        {courseDetail.relation_to_cards_or_programs.map((cardId) => (
                          <AppLink
                            key={cardId}
                            className="cp-btn cp-btn-outline cp-btn-sm cp-crs-related-link"
                            to={`/companion/training?card_id=${encodeURIComponent(cardId)}`}
                          >
                            {resolveLinkedCardTitle(cardId)}
                          </AppLink>
                        ))}
                      </div>
                    ) : null}
                  </div>

                  {courseDetail.boundary_notice || coursesNotice ? (
                    <p className="cp-boundary-note">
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
            {/* Mobile single-bar collapsible program picker (< 960px) */}
            <div className="cp-crs-mobile-picker">
              <button
                type="button"
                className="cp-crs-mobile-trigger"
                aria-expanded={mobileTreeOpen}
                onClick={() => setMobileTreeOpen((prev) => !prev)}
              >
                <span className="cp-crs-mobile-summary">
                  <span className="cp-crs-mobile-kicker">分节引导书写</span>
                  <strong className="cp-crs-mobile-title">
                    {programDetail?.title || "选择引导书写项目"}
                  </strong>
                </span>
                <span className="cp-crs-mobile-toggle">
                  {mobileTreeOpen ? "收起项目 ▴" : "切换项目 ▾"}
                </span>
              </button>
            </div>

            <aside
              className={`cp-crs-tree${mobileTreeOpen ? " is-mobile-open" : ""}`}
              aria-label="引导书写项目列表"
            >
              <div className="cp-stack-xs">
                <strong className="cp-crs-tree-title">
                  {programs.length} 个分节书写项目
                </strong>
                {programsAvailabilityMessage &&
                !isInternalStagingMessage(programsAvailabilityMessage) ? (
                  <span className="cp-help">{programsAvailabilityMessage}</span>
                ) : null}
              </div>

              {programs.map((prog, idx) => {
                const isSelected = prog.id === selectedProgramId;
                return (
                  <div
                    key={prog.id}
                    className={`cp-crs-node${isSelected ? " cp-crs-node--active" : ""}`}
                  >
                    <button
                      type="button"
                      className="cp-crs-node__btn"
                      aria-pressed={isSelected}
                      onClick={() => {
                        setSelectedProgramId(prog.id);
                        updateUrl({ program: prog.id });
                        setMobileTreeOpen(false);
                      }}
                    >
                      <div className="cp-row cp-row-tight">
                        <span className="cp-crs-tag">项目 {idx + 1}</span>
                        <span className="cp-crs-tag cp-crs-tag--muted">
                          共 {prog.session_count} 节
                        </span>
                      </div>
                      <strong className="cp-crs-node-title">{prog.title}</strong>
                      {prog.summary ? <span className="cp-help">{prog.summary}</span> : null}
                    </button>
                  </div>
                );
              })}
            </aside>

            <article className="cp-crs-reader">
              {programLoading || !programDetail ? (
                <p className="cp-copy-flush" aria-live="polite">
                  正在加载引导书写项目详情…
                </p>
              ) : (
                <>
                  <header className="cp-crs-reader-head">
                    <div className="cp-row cp-row-tight">
                      {(programDetail.target_constructs || []).map((tag) => (
                        <span key={tag} className="cp-crs-tag">
                          {tag}
                        </span>
                      ))}
                      {programDetail.audience ? (
                        <span className="cp-crs-tag cp-crs-tag--muted">
                          {programDetail.audience}
                        </span>
                      ) : null}
                    </div>
                    <div className="cp-crs-title-wrap">
                      <h2 className="cp-crs-reader-title">{programDetail.title}</h2>
                      {!isSafetyLockActive ? (
                        <InkBrushUnderline tone="warm" className="cp-crs-title-brush" />
                      ) : null}
                    </div>
                    {programDetail.summary ? (
                      <p className="cp-help">{programDetail.summary}</p>
                    ) : null}
                  </header>

                  {/* Session Tabs */}
                  <div className="cp-crs-tabs" role="group" aria-label="选择分节">
                    {programDetail.sessions.map((sess) => (
                      <button
                        key={sess.session_no}
                        type="button"
                        className={`cp-crs-tab${
                          activeSession?.session_no === sess.session_no ? " cp-crs-tab--active" : ""
                        }`}
                        aria-pressed={activeSession?.session_no === sess.session_no}
                        onClick={() => {
                          setActiveSessionNo(sess.session_no);
                          setEntryMessage("");
                          setEntryFeedback(null);
                        }}
                      >
                        第 {sess.session_no} 节：{sess.title}
                      </button>
                    ))}
                  </div>

                  {activeSession ? (
                    <>
                      <div className="cp-crs-card cp-crs-card--accent">
                        <h3 className="cp-crs-section-title">
                          第 {activeSession.session_no} 节：{activeSession.title}
                        </h3>
                        {activeSession.objective ? (
                          <p className="cp-copy-body">
                            <strong>目标：</strong>
                            {activeSession.objective}
                          </p>
                        ) : null}
                        {activeSession.intro ? (
                          <p className="cp-copy-soft">{activeSession.intro}</p>
                        ) : null}
                        {activeSession.steps && activeSession.steps.length > 0 ? (
                          <ol className="cp-crs-list">
                            {activeSession.steps.map((step, i) => (
                              <li key={i}>{step}</li>
                            ))}
                          </ol>
                        ) : null}
                        {activeSession.example ? (
                          <div className="cp-crs-example-box">
                            <strong>参考写法示例：</strong>
                            {activeSession.example}
                          </div>
                        ) : null}
                        {activeSession.stop_rule ? (
                          <p className="cp-crs-stop-note">停练提示：{activeSession.stop_rule}</p>
                        ) : null}
                      </div>

                      {entryRiskAlert ? (
                        <section className="cp-banner-safety" role="alert">
                          <h3>{entryRiskAlert.title || "先照顾好眼下的安全"}</h3>
                          <p>{entryRiskAlert.message || entryRiskAlert.support_message}</p>
                          <div className="cp-row">
                            <AppLink className="cp-btn cp-btn-danger" to="/emergency">
                              打开紧急求助（12356 / 120 / 110 / 12338）
                            </AppLink>
                          </div>
                        </section>
                      ) : null}

                      {entryFeedback && !entryRiskAlert ? (
                        <WritingFeedbackPanel result={entryFeedback} savedAt={entryFeedbackAt} />
                      ) : null}

                      {/* Guided Writing Submission Form */}
                      <form
                        className="cp-crs-card cp-crs-release-host"
                        onSubmit={(e) => void handleSubmitProgramEntry(e)}
                      >
                        {!isSafetyLockActive && !adverseResponse ? (
                          <GentleReleaseParticles triggerSeq={writingReleaseSeq} tone="warm" />
                        ) : null}

                        <h4 className="cp-crs-subheading">开始本节分节书写</h4>

                        {/* Distress before */}
                        <div className="cp-field">
                          <span className="cp-label">
                            书写前此刻困扰度（0 = 平静，10 = 非常强烈，可选）：
                            {distressBefore !== null ? ` 已选 ${distressBefore} 分` : " 未选择"}
                          </span>
                          <div className="cp-crs-scale" role="group" aria-label="书写前困扰度">
                            {Array.from({ length: 11 }, (_, n) => (
                              <button
                                key={`before-${n}`}
                                type="button"
                                className={`cp-crs-scale-btn${
                                  distressBefore === n ? " cp-crs-scale-btn--active" : ""
                                }`}
                                aria-pressed={distressBefore === n}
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
                          <div className="cp-stack-sm">
                            {activeSession.reflection_questions.map((q, idx) => {
                              const key = `q${idx + 1}`;
                              return (
                                <label key={key} className="cp-field">
                                  <span className="cp-label">
                                    引导问题 {idx + 1}：{q}
                                  </span>
                                  <textarea
                                    className="cp-textarea cp-textarea--compact"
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
                        <label className="cp-field">
                          <span className="cp-label">
                            本节自由书写与反思（{reflectionText.length}/2000 字）
                          </span>
                          {activeSession.writing_prompt ? (
                            <span className="cp-help">参考句头：{activeSession.writing_prompt}</span>
                          ) : null}
                          <textarea
                            className="cp-textarea"
                            maxLength={2000}
                            value={reflectionText}
                            onChange={(e) => setReflectionText(e.target.value)}
                            placeholder={
                              activeSession.writing_prompt || "把这一刻想写给自己的话记录在这里…"
                            }
                          />
                        </label>

                        {/* Distress after */}
                        <div className="cp-field">
                          <span className="cp-label">
                            写完后此刻困扰度（0 = 平静，10 = 非常强烈，可选）：
                            {distressAfter !== null ? ` 已选 ${distressAfter} 分` : " 未选择"}
                          </span>
                          <div className="cp-crs-scale" role="group" aria-label="书写后困扰度">
                            {Array.from({ length: 11 }, (_, n) => (
                              <button
                                key={`after-${n}`}
                                type="button"
                                className={`cp-crs-scale-btn${
                                  distressAfter === n ? " cp-crs-scale-btn--active" : ""
                                }`}
                                aria-pressed={distressAfter === n}
                                onClick={() => setDistressAfter((prev) => (prev === n ? null : n))}
                              >
                                {n === 0 ? "0 平静" : n}
                              </button>
                            ))}
                          </div>
                        </div>

                        {distressAfter !== null && distressAfter >= 8 ? (
                          <div className="cp-banner cp-banner-warn" role="status">
                            <p className="cp-copy-soft">
                              写完后困扰分仍然偏高，可以先停下来照顾身体与呼吸；如需要即时支持，可随时直达紧急求助。
                            </p>
                            <div>
                              <AppLink
                                to="/emergency"
                                className="cp-btn cp-btn-ghost is-risk cp-btn-sm"
                              >
                                紧急求助（12356 / 120 / 110 / 12338）
                              </AppLink>
                            </div>
                          </div>
                        ) : null}

                        <div className="cp-row">
                          <label className="cp-row cp-row-tight">
                            <span className="cp-label">本次状态：</span>
                            <select
                              className="cp-select cp-crs-select"
                              value={participationStatus}
                              onChange={(e) =>
                                setParticipationStatus(
                                  e.target.value as ProgramParticipationStatus,
                                )
                              }
                            >
                              {PARTICIPATION_OPTIONS.map((opt) => (
                                <option key={opt.value} value={opt.value}>
                                  {opt.label}
                                </option>
                              ))}
                            </select>
                          </label>
                        </div>

                        {/* Visually isolated safety & discomfort check (separate from research consent) */}
                        <div className="cp-crs-adverse-box">
                          <label className="cp-crs-adverse-label">
                            <input
                              type="checkbox"
                              checked={adverseResponse}
                              onChange={(e) => setAdverseResponse(e.target.checked)}
                            />
                            <span>
                              <strong>身心负荷与不适提示（仅作自我保护提醒）：</strong>
                              书写过程中若感到胸口发紧、情绪过载或明显不适，可勾选记录并随时停下练习。
                            </span>
                          </label>
                          {adverseResponse ? (
                            <p className="cp-crs-adverse-note" role="status">
                              已为你记下本次不适信号。先喝一口温水放慢节奏，如需专业支持可随时打开
                              <AppLink to="/emergency" className="cp-text-link">
                                紧急求助（12356 / 120 / 110 / 12338）
                              </AppLink>
                              。
                            </p>
                          ) : null}
                        </div>

                        {/* Separate optional research consent switch */}
                        <label className="cp-crs-consent-box">
                          <input
                            type="checkbox"
                            checked={analysisConsent}
                            onChange={(e) => setAnalysisConsent(e.target.checked)}
                          />
                          <span>
                            <strong>可选研究授权（默认关闭）：</strong>
                            同意将本条记录在完全去识别化后用于公益家庭心理支持研究聚合分析。不勾选不影响正常保存与个人回看。
                          </span>
                        </label>

                        <div className="cp-row">
                          <button
                            type="submit"
                            className="cp-btn cp-btn-primary"
                            disabled={submittingEntry}
                          >
                            {submittingEntry
                              ? "正在保存…"
                              : `保存第 ${activeSession.session_no} 节书写记录`}
                          </button>
                          {!loggedIn ? (
                            <AppLink className="cp-btn cp-btn-outline" to={`/login${nextQuery}`}>
                              先去登录保存记录
                            </AppLink>
                          ) : null}
                        </div>

                        {entryMessage ? (
                          <p className="cp-help cp-copy-success" role="status">
                            {entryMessage}
                          </p>
                        ) : null}
                      </form>
                    </>
                  ) : null}

                  {/* History Entries Review */}
                  <div className="cp-crs-card">
                    <h4 className="cp-crs-subheading">
                      我的历史书写记录回看（{programEntries.length} 条）
                    </h4>
                    {!loggedIn ? (
                      <p className="cp-help">
                        登录后可在这里回看你写下的每一节记录与困扰度变化。
                      </p>
                    ) : programEntries.length === 0 ? (
                      <p className="cp-help">
                        当前项目还没有书写记录，完成上方任意一节后会自动沉淀在这里。
                      </p>
                    ) : (
                      <div className="cp-stack-sm">
                        {programEntries.map((entry) => (
                          <div key={entry.id} className="cp-crs-entry-item">
                            <div className="cp-row-between">
                              <div className="cp-row cp-row-tight">
                                <span className="cp-crs-tag">第 {entry.session_no} 节</span>
                                {entry.distress_before !== null ||
                                entry.distress_after !== null ? (
                                  <span className="cp-crs-tag cp-crs-tag--warm">
                                    困扰度：{entry.distress_before ?? "—"} →{" "}
                                    {entry.distress_after ?? "—"}
                                  </span>
                                ) : null}
                                {entry.adverse_response ? (
                                  <span className="cp-crs-tag cp-crs-tag--risk">标记过不适</span>
                                ) : null}
                              </div>
                              <span className="cp-help">{formatDateTime(entry.created_at)}</span>
                            </div>

                            {entry.answers && Object.keys(entry.answers).length > 0 ? (
                              <div className="cp-stack-xs">
                                {Object.entries(entry.answers).map(([k, val]) => (
                                  <div key={k} className="cp-copy-soft cp-crs-entry-answer">
                                    <strong>
                                      {resolveHistoryQuestionLabel(
                                        programDetail,
                                        entry.session_no,
                                        k,
                                      )}
                                      ：
                                    </strong>
                                    <span>{val}</span>
                                  </div>
                                ))}
                              </div>
                            ) : null}

                            {entry.reflection ? (
                              <p className="cp-copy-body cp-crs-preline">{entry.reflection}</p>
                            ) : null}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {programDetail.evidence_basis && programDetail.evidence_basis.length > 0 ? (
                    <details className="cp-crs-details">
                      <summary>
                        查看本项目循证研究依据（{programDetail.evidence_basis.length} 项）
                      </summary>
                      <div className="cp-stack-sm cp-meta-offset">
                        {programDetail.evidence_basis.map((ev, idx) => (
                          <div key={idx} className="cp-copy-soft">
                            <strong>{ev.practice}</strong>：{ev.finding}
                            <div className="cp-help">{ev.citation}</div>
                          </div>
                        ))}
                      </div>
                    </details>
                  ) : null}

                  {programDetail.boundary_notice || programsNotice ? (
                    <p className="cp-boundary-note">
                      边界提示：{programDetail.boundary_notice || programsNotice}
                    </p>
                  ) : null}
                </>
              )}
            </article>
          </section>
        ) : null}
      </div>
    </CompanionShell>
  );
}

export const CompanionCoursesView = CompanionCoursesPage;
export default CompanionCoursesPage;
