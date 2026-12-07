import { PageHeader } from "../components/WebUi";
import { useEffect, useMemo, useState } from "react";

import { getStoredAuthUser } from "../services/authState";
import { formatSafeHomeError, safeHomeApi as api } from "../services/safehomeApi";
import type {
  ProfileReviewInput,
  ProfileReviewStatus,
  RiskReviewRecord,
  RiskReviewStatus,
  StudentProfileRecord,
} from "../../../../shared/types/api";

type ReviewTab = "risk" | "profile";

interface ProfileReviewDraft {
  review_status: ProfileReviewStatus;
  review_decision: string;
  note: string;
  action_summary: string;
}

interface RiskReviewDraft {
  review_status: RiskReviewStatus;
  review_note: string;
  action_taken: string;
  closed_reason: string;
}

interface RiskCounts {
  total: number;
  pending: number;
  reviewed: number;
  high_risk: number;
}

interface ProfileCounts {
  total: number;
  high_risk: number;
  low_confidence: number;
  needs_review: number;
}

interface ToastState {
  tone: "success" | "error" | "info";
  text: string;
}

const SOURCE_TYPE_LABELS: Record<string, string> = {
  diary: "情绪记录",
  feedback: "支持性反馈",
  supervision: "人工支持请求",
  student_profile: "测评画像",
  assessment: "测评记录",
  goal: "练习目标",
  checkin: "练习打卡",
};

const RISK_STATUS_LABELS: Record<string, string> = {
  pending: "待复核",
  priority_review: "优先复核",
  reviewed: "已复核",
  follow_up_needed: "需持续跟进",
  transferred: "已转交",
  closed: "已关闭",
};

const CATEGORY_LABELS: Record<string, string> = {
  self_harm: "自伤或自杀安全信号",
  harm_to_others: "伤害他人安全信号",
  abuse_or_safety_threat: "被侵害或现实安全威胁",
  extreme_distress: "明显痛苦或功能受影响",
  H1_self_harm_parent: "家长自伤危机信号",
  H2_child_crisis_reported: "孩子危机信号",
  H3_child_harm_or_dv: "儿童受伤害或家暴信号",
  H4_external_safety_threat: "外部现实安全威胁",
  suicide_ideation: "自杀意念安全信号",
  child_safety: "儿童安全风险",
  domestic_violence: "家庭暴力或侵害风险",
  general_support: "常规安全复核",
};

function isReviewRelevantProfile(result: StudentProfileRecord): boolean {
  return !!result.requires_review || result.risk_level === "high" || Number(result.confidence ?? 1) < 0.5;
}

function effectiveProfileReviewStatus(result: StudentProfileRecord): ProfileReviewStatus {
  return (result.latest_review?.review_status as ProfileReviewStatus | undefined) || "pending";
}

function isPendingProfile(result: StudentProfileRecord): boolean {
  if (!isReviewRelevantProfile(result)) return false;
  return !["reviewed", "closed"].includes(effectiveProfileReviewStatus(result));
}

function riskText(level?: string): string {
  if (level === "high") return "高风险";
  if (level === "medium") return "需关注";
  return "常规";
}

function riskDotClass(level?: string): string {
  if (level === "high") return "wbDot wbDot--high";
  if (level === "medium") return "wbDot wbDot--medium";
  return "wbDot wbDot--low";
}

function riskPillClass(level?: string): string {
  if (level === "high") return "wbPill wbPill--danger";
  if (level === "medium") return "wbPill wbPill--warn";
  return "wbPill wbPill--teal";
}

function confidenceText(value?: number | null): string {
  if (value === undefined || value === null || Number.isNaN(Number(value))) return "未计算";
  return `${Math.round(Number(value) * 100)}%`;
}

function profileReviewStatusText(status?: string | null): string {
  if (status === "in_progress") return "复核中";
  if (status === "reviewed") return "已复核";
  if (status === "escalated") return "已升级";
  if (status === "closed") return "已关闭";
  return "待复核";
}

function formatTime(value?: string | null) {
  if (!value) return "未记录";
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? value
    : date.toLocaleString("zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
}

function mapCategoryCode(entry: unknown): string {
  if (entry && typeof entry === "object") {
    const obj = entry as { id?: unknown; label?: unknown; name?: unknown; category?: unknown };
    if (typeof obj.label === "string" && obj.label.trim()) return obj.label.trim();
    if (typeof obj.name === "string" && obj.name.trim()) return obj.name.trim();
    const rawId = String(obj.id || obj.category || "").trim();
    if (rawId) return mapCategoryCode(rawId);
    return "安全复核提示";
  }
  const key = String(entry || "").trim();
  if (!key) return "常规安全复核";
  if (CATEGORY_LABELS[key]) return CATEGORY_LABELS[key];
  if (key.startsWith("assessment_item:")) return "量表高危预警题项";
  if (/^[a-z0-9_:-]+$/i.test(key)) return "安全风险触发项";
  return key;
}

function parseMatchedCategoryPills(raw?: string): string[] {
  if (!raw) return ["常规安全复核"];
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed) && parsed.length > 0) {
      return Array.from(new Set(parsed.map(mapCategoryCode)));
    }
  } catch {
    // ignore malformed json
  }
  return ["常规安全复核"];
}

function resolveRiskSourceLink(item: RiskReviewRecord): { href: string; label: string } | null {
  if (item.source_type === "diary" && item.source_id) {
    return { href: `/diaries?id=${encodeURIComponent(item.source_id)}`, label: "查看原始情绪日记" };
  }
  if (item.source_type === "feedback") {
    return { href: "/feedback", label: "查看支持性反馈" };
  }
  if (item.source_type === "supervision") {
    return { href: "/supervision", label: "前往督导工作台" };
  }
  if (item.source_type === "student_profile" && item.source_id) {
    return { href: `/profiles/${encodeURIComponent(item.source_id)}`, label: "查看测评画像" };
  }
  return null;
}

function defaultProfileDraft(item?: StudentProfileRecord): ProfileReviewDraft {
  return {
    review_status:
      item?.latest_review?.review_status && item.latest_review.review_status !== "pending"
        ? (item.latest_review.review_status as ProfileReviewStatus)
        : "reviewed",
    review_decision: item?.latest_review?.review_decision || "维持支持性反馈，建议继续观察",
    note: item?.latest_review?.note || "",
    action_summary: item?.latest_review?.action_summary || "已完成后台人工复核，保持学生端报告原貌。",
  };
}

function defaultRiskDraft(item: RiskReviewRecord): RiskReviewDraft {
  return {
    review_status: item.review_status === "closed" ? "closed" : "reviewed",
    review_note: item.review_note || "",
    action_taken: "已核对安全提示并确认后续跟进方案",
    closed_reason: "",
  };
}

export function ReviewManagement() {
  const currentUser = getStoredAuthUser();
  const canReviewRiskQueue = ["supervisor", "admin"].includes(currentUser?.role || "");

  const [activeTab, setActiveTab] = useState<ReviewTab>(canReviewRiskQueue ? "risk" : "profile");
  const [riskStatusFilter, setRiskStatusFilter] = useState("");
  const [profileStatusFilter, setProfileStatusFilter] = useState("");
  const [keyword, setKeyword] = useState("");

  const [riskItems, setRiskItems] = useState<RiskReviewRecord[]>([]);
  const [riskCounts, setRiskCounts] = useState<RiskCounts>({
    total: 0,
    pending: 0,
    reviewed: 0,
    high_risk: 0,
  });
  const [selectedRiskId, setSelectedRiskId] = useState("");
  const [riskDrafts, setRiskDrafts] = useState<Record<string, RiskReviewDraft>>({});

  const [profileItems, setProfileItems] = useState<StudentProfileRecord[]>([]);
  const [profileCounts, setProfileCounts] = useState<ProfileCounts>({
    total: 0,
    high_risk: 0,
    low_confidence: 0,
    needs_review: 0,
  });
  const [selectedProfileId, setSelectedProfileId] = useState("");
  const [profileDrafts, setProfileDrafts] = useState<Record<string, ProfileReviewDraft>>({});

  const [savingId, setSavingId] = useState("");
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [toast, setToast] = useState<ToastState | null>(null);

  async function loadAllQueues(nextRiskStatus = riskStatusFilter, preserveToast = false) {
    setStatus("loading");
    if (!preserveToast) {
      setToast(null);
    }
    try {
      const [riskRes, profileRes] = await Promise.all([
        canReviewRiskQueue
          ? api.listRiskReviews({ status: nextRiskStatus || undefined, limit: 100 })
          : Promise.resolve({ items: [] as RiskReviewRecord[], total: 0, counts: undefined }),
        api.listProfileResults({ limit: 100 }),
      ]);

      const nextRisk = riskRes.items || [];
      setRiskItems(nextRisk);
      if (riskRes.counts) {
        setRiskCounts({
          total: Number(riskRes.counts.total ?? riskRes.total ?? nextRisk.length),
          pending: Number(riskRes.counts.pending ?? 0),
          reviewed: Number(riskRes.counts.reviewed ?? 0),
          high_risk: Number(riskRes.counts.high_risk ?? 0),
        });
      } else if (!nextRiskStatus) {
        setRiskCounts({
          total: riskRes.total ?? nextRisk.length,
          pending: nextRisk.filter((i) => !["reviewed", "transferred", "closed"].includes(i.review_status)).length,
          reviewed: nextRisk.filter((i) => ["reviewed", "transferred", "closed"].includes(i.review_status)).length,
          high_risk: nextRisk.filter((i) => i.risk_level === "high").length,
        });
      }
      setSelectedRiskId((prev) =>
        nextRisk.some((item) => item.id === prev) ? prev : nextRisk[0]?.id || "",
      );
      setRiskDrafts((current) => {
        const next = { ...current };
        nextRisk.forEach((item) => {
          if (!next[item.id]) next[item.id] = defaultRiskDraft(item);
        });
        return next;
      });

      const relevantProfiles = (profileRes.items || []).filter(isReviewRelevantProfile);
      setProfileItems(relevantProfiles);
      if (profileRes.counts) {
        setProfileCounts({
          total: Number(profileRes.counts.total ?? profileRes.total ?? relevantProfiles.length),
          high_risk: Number(profileRes.counts.high_risk ?? 0),
          low_confidence: Number(profileRes.counts.low_confidence ?? 0),
          needs_review: Number(profileRes.counts.needs_review ?? relevantProfiles.filter(isPendingProfile).length),
        });
      } else {
        setProfileCounts({
          total: profileRes.total ?? relevantProfiles.length,
          high_risk: relevantProfiles.filter((i) => i.risk_level === "high").length,
          low_confidence: relevantProfiles.filter((i) => Number(i.confidence ?? 1) < 0.5).length,
          needs_review: relevantProfiles.filter(isPendingProfile).length,
        });
      }
      setSelectedProfileId((prev) =>
        relevantProfiles.some((item) => item.id === prev) ? prev : relevantProfiles[0]?.id || "",
      );
      setProfileDrafts((current) => {
        const next = { ...current };
        relevantProfiles.forEach((item) => {
          if (!next[item.id]) next[item.id] = defaultProfileDraft(item);
        });
        return next;
      });

      setStatus("ready");
    } catch (error) {
      setStatus("error");
      setToast({
        tone: "error",
        text: formatSafeHomeError(error, "人工复核队列读取失败，请确认账号权限。"),
      });
    }
  }

  useEffect(() => {
    void loadAllQueues(riskStatusFilter);
  }, [riskStatusFilter, canReviewRiskQueue]);

  // Deduplicated union of high-risk OR low-confidence (<50%) profiles (never double-counted!)
  const deduplicatedHighOrLowConfCount = useMemo(
    () => profileItems.filter((item) => item.risk_level === "high" || Number(item.confidence ?? 1) < 0.5).length,
    [profileItems],
  );

  const filteredRiskItems = useMemo(() => {
    const q = keyword.trim().toLowerCase();
    if (!q) return riskItems;
    return riskItems.filter((item) => {
      const cats = parseMatchedCategoryPills(item.matched_categories_json).join(" ");
      const hay = [
        SOURCE_TYPE_LABELS[item.source_type] || item.source_type,
        item.user_id,
        item.source_excerpt || "",
        item.review_note || "",
        cats,
      ]
        .join(" ")
        .toLowerCase();
      return hay.includes(q);
    });
  }, [riskItems, keyword]);

  const filteredProfileItems = useMemo(() => {
    const q = keyword.trim().toLowerCase();
    return profileItems.filter((item) => {
      const reviewState = effectiveProfileReviewStatus(item);
      if (profileStatusFilter && reviewState !== profileStatusFilter) return false;
      if (!q) return true;
      const hay = [
        item.profile_name || "",
        item.anonymous_id || "",
        item.latest_review?.review_decision || "",
      ]
        .join(" ")
        .toLowerCase();
      return hay.includes(q);
    });
  }, [profileItems, profileStatusFilter, keyword]);

  const selectedRisk = useMemo(
    () => filteredRiskItems.find((item) => item.id === selectedRiskId) ?? filteredRiskItems[0],
    [filteredRiskItems, selectedRiskId],
  );

  const selectedProfile = useMemo(
    () => filteredProfileItems.find((item) => item.id === selectedProfileId) ?? filteredProfileItems[0],
    [filteredProfileItems, selectedProfileId],
  );

  function updateRiskDraft(id: string, patch: Partial<RiskReviewDraft>) {
    setRiskDrafts((current) => {
      const existing = current[id] ?? {
        review_status: "reviewed" as RiskReviewStatus,
        review_note: "",
        action_taken: "",
        closed_reason: "",
      };
      return { ...current, [id]: { ...existing, ...patch } };
    });
  }

  function updateProfileDraft(id: string, patch: Partial<ProfileReviewDraft>) {
    setProfileDrafts((current) => ({
      ...current,
      [id]: { ...(current[id] ?? defaultProfileDraft()), ...patch },
    }));
  }

  async function submitRiskReview(item: RiskReviewRecord) {
    const draft = riskDrafts[item.id] ?? defaultRiskDraft(item);
    setSavingId(item.id);
    try {
      await api.updateRiskReview(item.id, {
        review_status: draft.review_status,
        review_note: draft.review_note.trim(),
        action_taken: draft.action_taken.trim() || undefined,
        closed_reason: draft.review_status === "closed" ? draft.closed_reason.trim() || "已完成人工核查并结案" : undefined,
      });
      setToast({
        tone: "success",
        text: `风险复核结论已保存为「${RISK_STATUS_LABELS[draft.review_status] || draft.review_status}」并写入审计记录。`,
      });
      await loadAllQueues(riskStatusFilter, true);
    } catch (error) {
      setToast({
        tone: "error",
        text: formatSafeHomeError(error, "风险复核保存失败，请稍后重试。"),
      });
    } finally {
      setSavingId("");
    }
  }

  async function submitProfileReview(item: StudentProfileRecord) {
    const draft = profileDrafts[item.id] ?? defaultProfileDraft(item);
    const input: ProfileReviewInput = {
      reviewer_id: currentUser?.id || "staff-reviewer",
      review_status: draft.review_status,
      review_decision: draft.review_decision,
      note: draft.note,
      action_summary: draft.action_summary,
      visible_to_student: false,
    };
    setSavingId(item.id);
    try {
      await api.createProfileReview(item.id, input);
      setToast({
        tone: "success",
        text: `画像复核已保存为「${profileReviewStatusText(draft.review_status)}」，学生端原始报告保持不变。`,
      });
      await loadAllQueues(riskStatusFilter, true);
    } catch (error) {
      setToast({
        tone: "error",
        text: formatSafeHomeError(error, "画像复核保存失败。"),
      });
    } finally {
      setSavingId("");
    }
  }

  const selectedRiskDraft = selectedRisk ? riskDrafts[selectedRisk.id] ?? defaultRiskDraft(selectedRisk) : null;
  const selectedRiskSourceLink = selectedRisk ? resolveRiskSourceLink(selectedRisk) : null;
  const selectedProfileDraft = selectedProfile
    ? profileDrafts[selectedProfile.id] ?? defaultProfileDraft(selectedProfile)
    : null;

  return (
    <div className="adminPage reviewManagementPage">
      <PageHeader className="dashboardHero">
        <div>
          <h1>人工复核队列</h1>
          <p className="summary">集中处置高危安全复核队列与需人工关注的测评画像，提供脱敏原文摘录与留痕审计。</p>
        </div>
        <div className="dashboardActions">
          <a className="secondaryButton" href="/dashboard">
            返回总览
          </a>
          <button
            className="primaryButton"
            type="button"
            onClick={() => void loadAllQueues(riskStatusFilter)}
            disabled={status === "loading"}
          >
            {status === "loading" ? "同步中..." : "刷新队列"}
          </button>
        </div>
      </PageHeader>

      {toast ? (
        <div
          className={`wbToast wbToast--${toast.tone}`}
          role={toast.tone === "error" ? "alert" : "status"}
          aria-live="polite"
        >
          <span>{toast.text}</span>
          <button
            type="button"
            className="wbToastDismiss"
            aria-label="关闭提示"
            onClick={() => setToast(null)}
          >
            ×
          </button>
        </div>
      ) : null}

      <section className="metricGrid" aria-label="复核指标概况">
        <div className="metricCard">
          <span>待处置风险复核</span>
          <strong className="wbTabular">{canReviewRiskQueue ? riskCounts.pending : "—"}</strong>
          <span className="wbMetricSub">全局待复核/优先复核/持续跟进</span>
        </div>
        <div className="metricCard">
          <span>风险复核总数</span>
          <strong className="wbTabular">{canReviewRiskQueue ? riskCounts.total : "—"}</strong>
          <span className="wbMetricSub">
            {canReviewRiskQueue
              ? `高风险 ${riskCounts.high_risk} / 已完成 ${riskCounts.reviewed}`
              : "风险复核队列仅督导与管理员可见"}
          </span>
        </div>
        <div className="metricCard">
          <span>待复核画像</span>
          <strong className="wbTabular">{profileCounts.needs_review}</strong>
          <span className="wbMetricSub">已自动剔除已复核与已关闭画像</span>
        </div>
        <div className="metricCard">
          <span>高关注 / 低置信画像</span>
          <strong className="wbTabular">{deduplicatedHighOrLowConfCount}</strong>
          <span className="wbMetricSub">高风险或置信度低于 50%（去重计数）</span>
        </div>
      </section>

      <div className="wbToolbar wbToolbar--split" aria-label="复核队列切换与筛选">
        <div className="wbSegmented" role="tablist" aria-label="复核队列标签">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "risk"}
            className={`wbSegmentedBtn ${activeTab === "risk" ? "isActive" : ""}`}
            onClick={() => setActiveTab("risk")}
          >
            <span>高危风险复核队列</span>
            <span className="wbSegmentedCount">{canReviewRiskQueue ? riskCounts.total : "督导"}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "profile"}
            className={`wbSegmentedBtn ${activeTab === "profile" ? "isActive" : ""}`}
            onClick={() => setActiveTab("profile")}
          >
            <span>测评画像复核队列</span>
            <span className="wbSegmentedCount">{profileCounts.needs_review}</span>
          </button>
        </div>

        <div className="wbToolbarGroup">
          {activeTab === "risk" && canReviewRiskQueue ? (
            <select
              className="wbSelect"
              aria-label="按风险复核状态筛选"
              value={riskStatusFilter}
              onChange={(event) => setRiskStatusFilter(event.target.value)}
            >
              <option value="">全部状态</option>
              <option value="priority_review">优先复核</option>
              <option value="pending">待复核</option>
              <option value="follow_up_needed">需持续跟进</option>
              <option value="reviewed">已复核</option>
              <option value="transferred">已转交</option>
              <option value="closed">已关闭</option>
            </select>
          ) : null}

          {activeTab === "profile" ? (
            <select
              className="wbSelect"
              aria-label="按画像复核状态筛选"
              value={profileStatusFilter}
              onChange={(event) => setProfileStatusFilter(event.target.value)}
            >
              <option value="">全部状态</option>
              <option value="pending">待复核</option>
              <option value="in_progress">复核中</option>
              <option value="reviewed">已复核</option>
              <option value="escalated">已升级</option>
              <option value="closed">已关闭</option>
            </select>
          ) : null}

          <div className="wbSearchBox">
            <input
              value={keyword}
              onChange={(event) => setKeyword(event.target.value)}
              placeholder={activeTab === "risk" ? "搜索触发类别、原文摘录或编号" : "搜索画像名称或匿名编号"}
              aria-label="搜索复核条目"
            />
            {keyword ? (
              <button
                type="button"
                className="wbSearchClear"
                aria-label="清空搜索"
                onClick={() => setKeyword("")}
              >
                ×
              </button>
            ) : null}
          </div>
        </div>
      </div>

      {activeTab === "risk" ? (
        !canReviewRiskQueue ? (
          <section className="panel" aria-label="高危风险复核队列">
            <div className="sectionHeader">
              <div>
                <h2>风险复核队列</h2>
                <p>展示由情绪记录、反馈或支持请求触发的安全复核条目，支持核查结论登记与状态流转。</p>
              </div>
              <span className="countBadge">督导可见</span>
            </div>
            <div className="emptyState">
              风险复核队列仅对督导与管理员开放。当前账号可切换至「测评画像复核队列」查看待复核画像。
            </div>
          </section>
        ) : (
          <div className="wbSplitLayout" role="tabpanel" aria-label="高危风险复核队列">
            <section className="wbPane" aria-label="风险复核列表">
              <div className="wbPaneHeader">
                <h2>风险复核队列</h2>
                <span className="countBadge wbTabular">{filteredRiskItems.length} 条</span>
              </div>

              {filteredRiskItems.length === 0 ? (
                <div className="emptyState">
                  {status === "loading" ? "正在读取风险复核记录..." : "当前筛选条件下没有待处置的风险复核记录。"}
                </div>
              ) : (
                <div className="wbListScroll">
                  {filteredRiskItems.map((item) => {
                    const categories = parseMatchedCategoryPills(item.matched_categories_json);
                    return (
                      <button
                        type="button"
                        key={item.id}
                        className={`wbListRow ${selectedRisk?.id === item.id ? "isActive" : ""}`}
                        onClick={() => setSelectedRiskId(item.id)}
                      >
                        <div className="wbListRowTop">
                          <span className="wbListRowTitle">
                            <span className={riskDotClass(item.risk_level)} aria-hidden="true" />
                            <span>{SOURCE_TYPE_LABELS[item.source_type] || "安全复核条目"}</span>
                          </span>
                          <span className="wbPill wbPill--neutral">
                            {RISK_STATUS_LABELS[item.review_status] || item.review_status}
                          </span>
                        </div>
                        <p className="wbListRowExcerpt">
                          {item.source_excerpt || categories.join("、")}
                        </p>
                        <div className="wbListRowMeta">
                          <span className="wbMono">尾号 {item.user_id.slice(-6)}</span>
                          <span>{formatTime(item.created_at)}</span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </section>

            <section className="wbPane wbPaneSticky" aria-label="风险复核处置面板">
              <div className="wbPaneHeader">
                <h2>风险核查与处置</h2>
                {selectedRisk ? (
                  <div className="wbPillGroup">
                    <span className={riskPillClass(selectedRisk.risk_level)}>
                      <span className={riskDotClass(selectedRisk.risk_level)} aria-hidden="true" />
                      {riskText(selectedRisk.risk_level)}
                    </span>
                    <span className="countBadge">
                      {RISK_STATUS_LABELS[selectedRisk.review_status] || selectedRisk.review_status}
                    </span>
                  </div>
                ) : null}
              </div>

              {selectedRisk && selectedRiskDraft ? (
                <div className="detailContent" style={{ display: "grid", gap: "14px" }}>
                  <div className="wbSourceExcerpt" aria-label="触发记录脱敏摘录">
                    <div className="wbListRowTop">
                      <strong className="wbDetailBlockTitle">触发记录脱敏摘录</strong>
                      {selectedRiskSourceLink ? (
                        <a className="textLink" href={selectedRiskSourceLink.href}>
                          {selectedRiskSourceLink.label}
                        </a>
                      ) : null}
                    </div>
                    <p>
                      {selectedRisk.source_excerpt || "该条目暂未生成脱敏摘录，请点击右上角直达源记录核对完整上下文。"}
                    </p>
                  </div>

                  <div className="wbDetailBlock">
                    <div className="detailRow">
                      <span className="detailLabel">触发来源</span>
                      <span className="detailValue">
                        {SOURCE_TYPE_LABELS[selectedRisk.source_type] || "安全复核条目"}
                        <span className="wbMono muted" style={{ marginLeft: "8px", fontSize: "12px" }}>
                          #{selectedRisk.source_id.slice(-8)}
                        </span>
                      </span>
                    </div>
                    <div className="detailRow">
                      <span className="detailLabel">触发风险类别</span>
                      <span className="detailValue">
                        <span className="wbPillGroup">
                          {parseMatchedCategoryPills(selectedRisk.matched_categories_json).map((cat) => (
                            <span className={riskPillClass(selectedRisk.risk_level)} key={cat}>
                              {cat}
                            </span>
                          ))}
                        </span>
                      </span>
                    </div>
                    <div className="detailRow">
                      <span className="detailLabel">参与者标识</span>
                      <span className="detailValue wbMono">参与者 {selectedRisk.user_id.slice(-6)}</span>
                    </div>
                    <div className="detailRow">
                      <span className="detailLabel">触发 / 最近复核</span>
                      <span className="detailValue wbTabular">
                        {formatTime(selectedRisk.created_at)} /{" "}
                        {selectedRisk.reviewed_at ? formatTime(selectedRisk.reviewed_at) : "尚未复核"}
                      </span>
                    </div>
                  </div>

                  <div className="wbSoftBand">
                    <strong className="wbDetailBlockTitle">登记复核结论</strong>
                    <div style={{ display: "grid", gap: "10px" }}>
                      <label className="tokenField" style={{ margin: 0 }}>
                        更新状态
                        <select
                          value={selectedRiskDraft.review_status}
                          onChange={(event) =>
                            updateRiskDraft(selectedRisk.id, { review_status: event.target.value as RiskReviewStatus })
                          }
                        >
                          <option value="reviewed">已复核</option>
                          <option value="follow_up_needed">需持续跟进</option>
                          <option value="transferred">已转交线下或督导</option>
                          <option value="closed">已关闭</option>
                        </select>
                      </label>
                      <label className="tokenField" style={{ margin: 0 }}>
                        已采取措施
                        <input
                          value={selectedRiskDraft.action_taken}
                          onChange={(event) => updateRiskDraft(selectedRisk.id, { action_taken: event.target.value })}
                          placeholder="例如：已核对安全提示并安排人工跟进"
                        />
                      </label>
                      <label className="tokenField" style={{ margin: 0 }}>
                        复核说明
                        <textarea
                          rows={3}
                          value={selectedRiskDraft.review_note}
                          onChange={(event) => updateRiskDraft(selectedRisk.id, { review_note: event.target.value })}
                          placeholder="记录核查依据与下一步跟进安排"
                        />
                      </label>
                      {selectedRiskDraft.review_status === "closed" ? (
                        <label className="tokenField" style={{ margin: 0 }}>
                          结案原因
                          <input
                            value={selectedRiskDraft.closed_reason}
                            onChange={(event) => updateRiskDraft(selectedRisk.id, { closed_reason: event.target.value })}
                            placeholder="填写结案原因"
                          />
                        </label>
                      ) : null}
                      <div className="dashboardActions">
                        <button
                          className="wbTonalBtn"
                          type="button"
                          onClick={() => void submitRiskReview(selectedRisk)}
                          disabled={savingId === selectedRisk.id}
                        >
                          {savingId === selectedRisk.id ? "保存中..." : "提交复核结论"}
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="emptyState">从左侧选择一条风险复核条目查看脱敏原文摘录并进行处置。</div>
              )}
            </section>
          </div>
        )
      ) : (
        <div className="wbSplitLayout" role="tabpanel" aria-label="测评画像复核队列">
          <section className="wbPane" aria-label="画像复核列表">
            <div className="wbPaneHeader">
              <h2>测评画像复核队列</h2>
              <span className="countBadge wbTabular">{filteredProfileItems.length} 条</span>
            </div>

            {filteredProfileItems.length === 0 ? (
              <div className="emptyState">
                {status === "loading" ? "正在读取测评画像..." : "当前筛选条件下暂无需要人工复核的测评画像记录。"}
              </div>
            ) : (
              <div className="wbListScroll">
                {filteredProfileItems.map((item) => {
                  const reviewState = effectiveProfileReviewStatus(item);
                  return (
                    <button
                      type="button"
                      key={item.id}
                      className={`wbListRow ${selectedProfile?.id === item.id ? "isActive" : ""}`}
                      onClick={() => setSelectedProfileId(item.id)}
                    >
                      <div className="wbListRowTop">
                        <span className="wbListRowTitle">
                          <span className={riskDotClass(item.risk_level)} aria-hidden="true" />
                          <span>{item.profile_name || "未命名画像"}</span>
                        </span>
                        <span className="wbPill wbPill--neutral">{profileReviewStatusText(reviewState)}</span>
                      </div>
                      <p className="wbListRowExcerpt">
                        {item.requires_review ? "系统标记需人工确认" : "低置信度画像需核对"} / 置信度{" "}
                        {confidenceText(item.confidence)}
                      </p>
                      <div className="wbListRowMeta">
                        <span className="wbMono">{item.anonymous_id}</span>
                        <span>{formatTime(item.created_at)}</span>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </section>

          <section className="wbPane wbPaneSticky" aria-label="测评画像复核面板">
            <div className="wbPaneHeader">
              <h2>画像核查与处置</h2>
              {selectedProfile ? (
                <div className="wbPillGroup">
                  <span className={riskPillClass(selectedProfile.risk_level)}>
                    <span className={riskDotClass(selectedProfile.risk_level)} aria-hidden="true" />
                    {riskText(selectedProfile.risk_level)}
                  </span>
                  <span className="wbPill wbPill--neutral">置信度 {confidenceText(selectedProfile.confidence)}</span>
                  <span className="countBadge">
                    {profileReviewStatusText(selectedProfile.latest_review?.review_status)}
                  </span>
                </div>
              ) : null}
            </div>

            {selectedProfile && selectedProfileDraft ? (
              <div className="detailContent" style={{ display: "grid", gap: "14px" }}>
                <div className="wbDetailBlock">
                  <div className="detailRow">
                    <span className="detailLabel">画像名称</span>
                    <span className="detailValue">
                      <strong>{selectedProfile.profile_name || "未命名画像"}</strong>
                    </span>
                  </div>
                  <div className="detailRow">
                    <span className="detailLabel">匿名编号</span>
                    <span className="detailValue wbMono">{selectedProfile.anonymous_id}</span>
                  </div>
                  <div className="detailRow">
                    <span className="detailLabel">纳入原因</span>
                    <span className="detailValue">
                      <span className="wbPillGroup">
                        {selectedProfile.requires_review ? (
                          <span className="wbPill wbPill--warn">系统标记需人工复核</span>
                        ) : null}
                        {selectedProfile.risk_level === "high" ? (
                          <span className="wbPill wbPill--danger">高风险提示</span>
                        ) : null}
                        {Number(selectedProfile.confidence ?? 1) < 0.5 ? (
                          <span className="wbPill wbPill--warn">低置信度（{confidenceText(selectedProfile.confidence)}）</span>
                        ) : null}
                      </span>
                    </span>
                  </div>
                  <div className="detailRow">
                    <span className="detailLabel">最新复核结论</span>
                    <span className="detailValue">
                      {selectedProfile.latest_review?.review_decision || "尚未保存人工复核结论"}
                    </span>
                  </div>
                </div>

                <div className="wbSoftBand">
                  <div className="wbListRowTop">
                    <strong className="wbDetailBlockTitle">登记画像复核结论</strong>
                    <a className="textLink" href={`/profiles/${encodeURIComponent(selectedProfile.id)}`}>
                      查看完整画像详情
                    </a>
                  </div>
                  <div style={{ display: "grid", gap: "10px" }}>
                    <label className="tokenField" style={{ margin: 0 }}>
                      复核状态
                      <select
                        value={selectedProfileDraft.review_status}
                        onChange={(event) =>
                          updateProfileDraft(selectedProfile.id, {
                            review_status: event.target.value as ProfileReviewStatus,
                          })
                        }
                      >
                        <option value="reviewed">已复核</option>
                        <option value="in_progress">复核中</option>
                        <option value="escalated">已升级</option>
                        <option value="closed">已关闭</option>
                      </select>
                    </label>
                    <label className="tokenField" style={{ margin: 0 }}>
                      复核结论
                      <input
                        value={selectedProfileDraft.review_decision}
                        onChange={(event) =>
                          updateProfileDraft(selectedProfile.id, { review_decision: event.target.value })
                        }
                        placeholder="例如：维持支持性反馈，建议继续观察"
                      />
                    </label>
                    <label className="tokenField" style={{ margin: 0 }}>
                      处置摘要
                      <input
                        value={selectedProfileDraft.action_summary}
                        onChange={(event) =>
                          updateProfileDraft(selectedProfile.id, { action_summary: event.target.value })
                        }
                        placeholder="例如：已通知督导进一步跟进"
                      />
                    </label>
                    <label className="tokenField" style={{ margin: 0 }}>
                      复核备注
                      <textarea
                        rows={3}
                        value={selectedProfileDraft.note}
                        onChange={(event) => updateProfileDraft(selectedProfile.id, { note: event.target.value })}
                        placeholder="内部复核备注（仅工作人员可见）"
                      />
                    </label>
                    <div className="dashboardActions">
                      <button
                        className="wbTonalBtn"
                        type="button"
                        onClick={() => void submitProfileReview(selectedProfile)}
                        disabled={savingId === selectedProfile.id}
                      >
                        {savingId === selectedProfile.id ? "保存中..." : "保存画像复核"}
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            ) : (
              <div className="emptyState">从左侧选择一条测评画像查看详情并登记复核结论。</div>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
