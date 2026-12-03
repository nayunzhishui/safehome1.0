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

const SOURCE_TYPE_LABELS: Record<string, string> = {
  diary: "情绪记录",
  feedback: "支持性反馈",
  supervision: "人工支持请求",
  student_profile: "测评画像",
  assessment: "测评记录",
};

const RISK_STATUS_LABELS: Record<string, string> = {
  pending: "待复核",
  priority_review: "优先复核",
  reviewed: "已复核",
  follow_up_needed: "需持续跟进",
  transferred: "已转交",
  closed: "已关闭",
};

function needsProfileReview(result: StudentProfileRecord): boolean {
  return !!result.requires_review || result.risk_level === "high" || Number(result.confidence ?? 1) < 0.5;
}

function riskText(level?: string): string {
  if (level === "high") return "高风险";
  if (level === "medium") return "需关注";
  return "常规";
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

function parseMatchedCategories(raw?: string): string {
  if (!raw) return "常规安全复核";
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed) && parsed.length > 0) {
      return parsed.map(String).join("、");
    }
  } catch {
    // ignore malformed json
  }
  return "常规安全复核";
}

function defaultProfileDraft(): ProfileReviewDraft {
  return {
    review_status: "reviewed",
    review_decision: "维持支持性反馈，建议继续观察",
    note: "",
    action_summary: "已完成后台人工复核，保持学生端报告原貌。",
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
  const [riskItems, setRiskItems] = useState<RiskReviewRecord[]>([]);
  const [riskDrafts, setRiskDrafts] = useState<Record<string, RiskReviewDraft>>({});
  const [profileItems, setProfileItems] = useState<StudentProfileRecord[]>([]);
  const [profileDrafts, setProfileDrafts] = useState<Record<string, ProfileReviewDraft>>({});
  const [savingId, setSavingId] = useState("");
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [message, setMessage] = useState("正在读取待复核队列...");

  const openRiskCount = useMemo(
    () => riskItems.filter((item) => !["reviewed", "closed"].includes(item.review_status)).length,
    [riskItems],
  );
  const highRiskProfileCount = useMemo(
    () => profileItems.filter((item) => item.risk_level === "high").length,
    [profileItems],
  );
  const lowConfidenceCount = useMemo(
    () => profileItems.filter((item) => Number(item.confidence ?? 1) < 0.5).length,
    [profileItems],
  );

  async function loadAllQueues(nextRiskStatus = riskStatusFilter) {
    setStatus("loading");
    setMessage("正在读取人工复核队列...");
    try {
      const [riskRes, profileRes] = await Promise.all([
        canReviewRiskQueue
          ? api.listRiskReviews({ status: nextRiskStatus || undefined, limit: 100 })
          : Promise.resolve({ items: [] as RiskReviewRecord[] }),
        api.listProfileResults({ limit: 100 }),
      ]);

      const nextRisk = riskRes.items || [];
      setRiskItems(nextRisk);
      setRiskDrafts((current) => {
        const next = { ...current };
        nextRisk.forEach((item) => {
          if (!next[item.id]) next[item.id] = defaultRiskDraft(item);
        });
        return next;
      });

      const nextProfiles = (profileRes.items || []).filter(needsProfileReview);
      setProfileItems(nextProfiles);
      setProfileDrafts((current) => {
        const next = { ...current };
        nextProfiles.forEach((item) => {
          if (!next[item.id]) next[item.id] = defaultProfileDraft();
        });
        return next;
      });

      setStatus("ready");
      setMessage(
        `已读取风险复核 ${nextRisk.length} 条，测评画像复核 ${nextProfiles.length} 条。`,
      );
    } catch (error) {
      setStatus("error");
      setMessage(formatSafeHomeError(error, "人工复核队列读取失败，请确认账号权限。"));
    }
  }

  useEffect(() => {
    void loadAllQueues(riskStatusFilter);
  }, [riskStatusFilter, canReviewRiskQueue]);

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
    setMessage("正在保存风险复核结论...");
    try {
      await api.updateRiskReview(item.id, {
        review_status: draft.review_status,
        review_note: draft.review_note.trim(),
        action_taken: draft.action_taken.trim() || undefined,
        closed_reason: draft.review_status === "closed" ? draft.closed_reason.trim() || "已完成人工核查并结案" : undefined,
      });
      setMessage("风险复核结论已保存并写入审计记录。");
      await loadAllQueues(riskStatusFilter);
    } catch (error) {
      setStatus("error");
      setMessage(formatSafeHomeError(error, "风险复核保存失败，请稍后重试。"));
    } finally {
      setSavingId("");
    }
  }

  async function submitProfileReview(id: string) {
    const draft = profileDrafts[id] ?? defaultProfileDraft();
    const input: ProfileReviewInput = {
      reviewer_id: currentUser?.id || "staff-reviewer",
      review_status: draft.review_status,
      review_decision: draft.review_decision,
      note: draft.note,
      action_summary: draft.action_summary,
      visible_to_student: false,
    };
    setSavingId(id);
    setMessage("正在保存画像复核记录...");
    try {
      await api.createProfileReview(id, input);
      setMessage("画像复核记录已保存，参与者原始报告保持不变。");
      await loadAllQueues(riskStatusFilter);
    } catch (error) {
      setStatus("error");
      setMessage(formatSafeHomeError(error, "画像复核保存失败。"));
    } finally {
      setSavingId("");
    }
  }

  return (
    <div className="adminPage reviewManagementPage">
      <PageHeader className="dashboardHero">
        <div>
          <h1>人工复核队列</h1>
          <p className="summary">集中处置高危安全复核队列与需人工关注的测评画像，复核记录单独存档并留痕审计。</p>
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

      {status === "error" ? <div className="status error">{message}</div> : null}

      <section className="metricGrid" aria-label="复核指标概况">
        <div className="metricCard">
          <span>待处置风险复核</span>
          <strong>{canReviewRiskQueue ? openRiskCount : "—"}</strong>
        </div>
        <div className="metricCard">
          <span>风险复核总数</span>
          <strong>{canReviewRiskQueue ? riskItems.length : "—"}</strong>
        </div>
        <div className="metricCard">
          <span>待复核画像</span>
          <strong>{profileItems.length}</strong>
        </div>
        <div className="metricCard">
          <span>高关注 / 低置信画像</span>
          <strong>{highRiskProfileCount + lowConfidenceCount}</strong>
        </div>
      </section>

      <div className="privacyReviewToolbar" role="tablist" aria-label="复核队列切换">
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "risk"}
          className={activeTab === "risk" ? "primaryButton" : "secondaryButton"}
          onClick={() => setActiveTab("risk")}
        >
          高危风险复核队列（{canReviewRiskQueue ? riskItems.length : "督导可见"}）
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "profile"}
          className={activeTab === "profile" ? "primaryButton" : "secondaryButton"}
          onClick={() => setActiveTab("profile")}
        >
          测评画像复核队列（{profileItems.length}）
        </button>
        {activeTab === "risk" && canReviewRiskQueue ? (
          <label>
            复核状态
            <select value={riskStatusFilter} onChange={(event) => setRiskStatusFilter(event.target.value)}>
              <option value="">全部状态</option>
              <option value="priority_review">优先复核</option>
              <option value="pending">待复核</option>
              <option value="reviewed">已复核</option>
              <option value="follow_up_needed">需持续跟进</option>
              <option value="transferred">已转交</option>
              <option value="closed">已关闭</option>
            </select>
          </label>
        ) : null}
      </div>

      {activeTab === "risk" ? (
        <section className="panel" aria-label="高危风险复核队列">
          <div className="sectionHeader">
            <div>
              <h2>风险复核队列</h2>
              <p>展示由情绪记录、反馈或支持请求触发的安全复核条目，支持核查结论登记与状态流转。</p>
            </div>
            <span className="countBadge">{riskItems.length} 条</span>
          </div>

          {!canReviewRiskQueue ? (
            <div className="emptyState">风险复核队列仅对督导与管理员开放。当前账号可在「测评画像复核队列」查看待复核画像。</div>
          ) : riskItems.length === 0 ? (
            <div className="emptyState">当前筛选条件下没有待处置的风险复核记录。</div>
          ) : (
            <div className="tableList reviewQueue">
              {riskItems.map((item) => {
                const draft = riskDrafts[item.id] ?? defaultRiskDraft(item);
                return (
                  <article className="tableCard reviewCase" key={item.id}>
                    <div className="reviewCaseSummary">
                      <div>
                        <strong>{SOURCE_TYPE_LABELS[item.source_type] || "安全复核条目"}</strong>
                        <p>触发类别：{parseMatchedCategories(item.matched_categories_json)}</p>
                      </div>
                      <div className="tagCluster">
                        <span className="countBadge">{riskText(item.risk_level)}</span>
                        <span className="countBadge">{RISK_STATUS_LABELS[item.review_status] || item.review_status}</span>
                      </div>
                      <div className="detailRow">
                        <span>参与者编号</span>
                        <strong>参与者 {item.user_id.slice(-6)}</strong>
                      </div>
                      <div className="detailRow">
                        <span>触发时间</span>
                        <strong>{formatTime(item.created_at)}</strong>
                      </div>
                      <div className="detailRow">
                        <span>最近复核</span>
                        <strong>{item.reviewed_at ? formatTime(item.reviewed_at) : "尚未复核"}</strong>
                      </div>
                    </div>
                    <div className="reviewForm">
                      <label>
                        更新状态
                        <select
                          value={draft.review_status}
                          onChange={(event) =>
                            updateRiskDraft(item.id, { review_status: event.target.value as RiskReviewStatus })
                          }
                        >
                          <option value="reviewed">已复核</option>
                          <option value="follow_up_needed">需持续跟进</option>
                          <option value="transferred">已转交线下或督导</option>
                          <option value="closed">已关闭</option>
                        </select>
                      </label>
                      <label>
                        已采取措施
                        <input
                          value={draft.action_taken}
                          onChange={(event) => updateRiskDraft(item.id, { action_taken: event.target.value })}
                          placeholder="例如：已核对安全提示并安排人工跟进"
                        />
                      </label>
                      <label>
                        复核说明
                        <textarea
                          value={draft.review_note}
                          onChange={(event) => updateRiskDraft(item.id, { review_note: event.target.value })}
                          placeholder="记录核查依据与下一步跟进安排"
                        />
                      </label>
                      {draft.review_status === "closed" ? (
                        <label>
                          结案原因
                          <input
                            value={draft.closed_reason}
                            onChange={(event) => updateRiskDraft(item.id, { closed_reason: event.target.value })}
                            placeholder="填写结案原因"
                          />
                        </label>
                      ) : null}
                      <div className="buttonRow">
                        <button
                          className="primaryButton"
                          type="button"
                          onClick={() => void submitRiskReview(item)}
                          disabled={savingId === item.id}
                        >
                          {savingId === item.id ? "保存中..." : "提交复核结论"}
                        </button>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>
      ) : (
        <section className="panel" aria-label="测评画像复核队列">
          <div className="sectionHeader">
            <div>
              <h2>测评画像复核队列</h2>
              <p>筛选高关注、待人工确认或模型置信度低于 50% 的测评画像记录。</p>
            </div>
            <span className="countBadge">{profileItems.length} 条</span>
          </div>

          {profileItems.length === 0 ? (
            <div className="emptyState">暂无需要人工复核的测评画像记录。</div>
          ) : (
            <div className="tableList reviewQueue">
              {profileItems.map((item) => {
                const draft = profileDrafts[item.id] ?? defaultProfileDraft();
                return (
                  <article className="tableCard reviewCase" key={item.id}>
                    <div className="reviewCaseSummary">
                      <div>
                        <strong>{item.profile_name || "未命名画像"}</strong>
                        <p>匹配条件：{item.requires_review ? "系统标记需复核" : "低置信度画像"}</p>
                      </div>
                      <div className="tagCluster">
                        <span className="countBadge">{riskText(item.risk_level)}</span>
                        <span className="countBadge">置信度 {confidenceText(item.confidence)}</span>
                        <span className="countBadge">{profileReviewStatusText(item.latest_review?.review_status)}</span>
                      </div>
                      <div className="detailRow">
                        <span>匿名编号</span>
                        <strong>{item.anonymous_id}</strong>
                      </div>
                      <div className="detailRow">
                        <span>最新复核结论</span>
                        <strong>{item.latest_review?.review_decision || "暂无"}</strong>
                      </div>
                    </div>
                    <div className="reviewForm">
                      <label>
                        复核状态
                        <select
                          value={draft.review_status}
                          onChange={(event) =>
                            updateProfileDraft(item.id, { review_status: event.target.value as ProfileReviewStatus })
                          }
                        >
                          <option value="reviewed">已复核</option>
                          <option value="in_progress">复核中</option>
                          <option value="escalated">已升级</option>
                          <option value="closed">已关闭</option>
                        </select>
                      </label>
                      <label>
                        复核结论
                        <input
                          value={draft.review_decision}
                          onChange={(event) => updateProfileDraft(item.id, { review_decision: event.target.value })}
                          placeholder="例如：维持支持性反馈，建议继续观察"
                        />
                      </label>
                      <label>
                        处置摘要
                        <input
                          value={draft.action_summary}
                          onChange={(event) => updateProfileDraft(item.id, { action_summary: event.target.value })}
                          placeholder="例如：已通知督导进一步跟进"
                        />
                      </label>
                      <label>
                        复核备注
                        <textarea
                          value={draft.note}
                          onChange={(event) => updateProfileDraft(item.id, { note: event.target.value })}
                          placeholder="内部复核备注（仅工作人员可见）"
                        />
                      </label>
                      <div className="buttonRow">
                        <a className="textLink" href={`/profiles/${encodeURIComponent(item.id)}`}>
                          查看画像详情
                        </a>
                        <button
                          className="primaryButton"
                          type="button"
                          onClick={() => void submitProfileReview(item.id)}
                          disabled={savingId === item.id}
                        >
                          {savingId === item.id ? "保存中..." : "保存复核"}
                        </button>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>
      )}
    </div>
  );
}
