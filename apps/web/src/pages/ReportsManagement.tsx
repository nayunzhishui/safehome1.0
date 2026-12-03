import { PageHeader, DetailSection } from "../components/WebUi";
import { useEffect, useMemo, useState } from "react";

import { formatSafeHomeError, SafeHomeApiClient } from "../services/safehomeApi";
import type { AssessmentResult, Checkin, RiskLevel, TrainingCard } from "../../../../shared/types/api";

type LoadStatus = "idle" | "loading" | "success" | "error";

interface WeeklyReportItem {
  id: string;
  anonymous_id: string;
  participant_nickname: string;
  week_start: string;
  week_end: string;
  frequent_scenes: unknown[];
  frequent_emotions: unknown[];
  common_patterns: unknown[];
  completed_cards: string[];
  next_week_suggestion: string;
  created_at: string;
}

interface ProfileScores {
  profile_name?: string;
  confidence?: number;
  risk_level?: RiskLevel;
  requires_review?: boolean;
}

const api = new SafeHomeApiClient();

function formatDate(value?: string | null) {
  if (!value) return "未记录";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleDateString("zh-CN", { year: "numeric", month: "2-digit", day: "2-digit" });
}

function formatDateTime(value?: string | null) {
  if (!value) return "未记录";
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

function displayText(value?: string | number | null) {
  if (value === undefined || value === null || value === "") return "未填写";
  return String(value);
}

function summarizeArray(items: unknown[], cardTitleById?: Map<string, string>) {
  if (!Array.isArray(items) || items.length === 0) return "未记录";
  return items
    .map((item) => {
      if (Array.isArray(item)) return item.join(" × ");
      const raw = String(item);
      if (cardTitleById) {
        return cardTitleById.get(raw) || "训练卡练习";
      }
      return raw;
    })
    .join("、");
}

function parseProfileScores(result: AssessmentResult): ProfileScores {
  try {
    return JSON.parse(result.scores_json || "{}") as ProfileScores;
  } catch {
    return {};
  }
}

function isStudentProfile(result: AssessmentResult): boolean {
  return result.worksheet_id === "student_profile_v1" || result.category === "学生画像";
}

function buildTrendSuggestion(profileResults: AssessmentResult[], checkins: Checkin[]) {
  const reviewCount = profileResults.filter((item) => parseProfileScores(item).requires_review).length;
  const highRiskCount = profileResults.filter((item) => parseProfileScores(item).risk_level === "high").length;
  const completedCount = checkins.filter((item) => item.completed).length;

  if (highRiskCount > 0 || reviewCount > 0) {
    return "优先跟进高关注或待人工复核个案，暂缓将其纳入常规自助练习推送。";
  }
  if (completedCount > 0) {
    return "保持低门槛日常训练卡频率，继续追踪练习前后的情绪强度变化。";
  }
  if (profileResults.length > 0) {
    return "可参考阶段画像对应的训练卡，引导参与者完成一次 3 分钟微练习。";
  }
  return "待更多情绪记录或支持性测评积累后，周度趋势线索将逐步显现。";
}

export function ReportsManagement() {
  const [status, setStatus] = useState<LoadStatus>("loading");
  const [message, setMessage] = useState("正在读取周报与关联数据...");
  const [reports, setReports] = useState<WeeklyReportItem[]>([]);
  const [profileResults, setProfileResults] = useState<AssessmentResult[]>([]);
  const [checkins, setCheckins] = useState<Checkin[]>([]);
  const [cards, setCards] = useState<TrainingCard[]>([]);
  const [selectedId, setSelectedId] = useState("");

  const cardTitleById = useMemo(() => new Map(cards.map((card) => [card.id, card.title])), [cards]);

  const selectedReport = useMemo(
    () => reports.find((item) => item.id === selectedId) ?? reports[0],
    [reports, selectedId],
  );

  const uniqueUsers = useMemo(
    () => new Set(reports.map((item) => item.anonymous_id).filter(Boolean)).size,
    [reports],
  );
  const withSuggestions = useMemo(() => reports.filter((item) => item.next_week_suggestion).length, [reports]);
  const studentProfiles = useMemo(() => profileResults.filter(isStudentProfile), [profileResults]);
  const reviewProfiles = useMemo(
    () => studentProfiles.filter((item) => parseProfileScores(item).requires_review),
    [studentProfiles],
  );
  const completedCheckins = useMemo(() => checkins.filter((item) => item.completed).length, [checkins]);
  const trendSuggestion = useMemo(
    () => buildTrendSuggestion(studentProfiles, checkins),
    [studentProfiles, checkins],
  );

  async function loadReports() {
    setStatus("loading");
    setMessage("正在读取已保存的周报记录...");
    try {
      const [reportsRes, assessmentsRes, checkinsRes, cardsRes] = await Promise.all([
        api.listWeeklyReports({ limit: 100 }),
        api.listAdminAssessmentResults({ limit: 100 }).catch(() => ({ items: [] as AssessmentResult[] })),
        api.listCheckins({ limit: 100 }),
        api.listCards().catch(() => ({ items: [] as TrainingCard[] })),
      ]);
      const items = reportsRes.items || [];
      setReports(items);
      setProfileResults(assessmentsRes.items || []);
      setCheckins(checkinsRes.items || []);
      setCards(cardsRes.items || []);
      setSelectedId((prev) => (items.some((item) => item.id === prev) ? prev : items[0]?.id || ""));
      setStatus("success");
      setMessage(items.length > 0 ? `已读取 ${reportsRes.total} 份周报记录。` : "当前还没有已生成的周报记录。");
    } catch (error) {
      setStatus("error");
      setMessage(formatSafeHomeError(error, "周报记录读取失败，请确认当前账号权限。"));
    }
  }

  useEffect(() => {
    void loadReports();
  }, []);

  return (
    <section className="dashboardShell recordWorkspacePage" aria-label="周报记录">
      <PageHeader className="dashboardHeader">
        <div>
          <h1>周报记录</h1>
          <p className="summary">查看参与者生成的周度复盘摘要、高频场景与下周建议，结合近期练习打卡与测评画像观察阶段变化。</p>
        </div>
        <div className="dashboardActions">
          <a className="secondaryButton" href="/dashboard">
            返回总览
          </a>
          <button className="primaryButton" type="button" onClick={() => void loadReports()} disabled={status === "loading"}>
            {status === "loading" ? "同步中..." : "刷新周报"}
          </button>
        </div>
      </PageHeader>

      {status === "error" ? <div className="status error">{message}</div> : null}

      <div className="metricGrid" aria-label="周报概况">
        <MetricCard label="周报总数" value={reports.length} />
        <MetricCard label="覆盖参与者" value={uniqueUsers} />
        <MetricCard label="含下周建议" value={withSuggestions} />
        <MetricCard label="近期练习打卡" value={completedCheckins} />
      </div>

      <section className="panel" aria-label="阶段趋势补充">
        <div className="sectionTitleRow">
          <h2>阶段趋势补充</h2>
          <span className="countBadge">
            画像 {studentProfiles.length} 份，待复核 {reviewProfiles.length} 份
          </span>
        </div>
        <p className="muted" style={{ marginTop: "6px" }}>
          跟进提示：{trendSuggestion}
        </p>
      </section>

      <div className="dashboardGrid goalsGrid">
        <section className="listPanel" aria-label="周报列表">
          <div className="sectionTitleRow">
            <h2>周报列表</h2>
            <span className="countBadge">{reports.length} 份</span>
          </div>

          {reports.length === 0 ? (
            <div className="emptyState">{status === "loading" ? "正在读取周报..." : "当前还没有已生成的周报记录。"}</div>
          ) : (
            <div className="recordList">
              {reports.map((report) => (
                <button
                  className={`recordItem ${selectedReport?.id === report.id ? "active" : ""}`}
                  key={report.id}
                  type="button"
                  onClick={() => setSelectedId(report.id)}
                >
                  <span className="recordScene">
                    {formatDate(report.week_start)} 至 {formatDate(report.week_end)}
                  </span>
                  <span className="recordDescription">{report.next_week_suggestion || "未填写下周建议"}</span>
                  <span className="recordMeta">
                    {report.participant_nickname || report.anonymous_id} / {formatDateTime(report.created_at)}
                  </span>
                </button>
              ))}
            </div>
          )}
        </section>

        <section className="detailPanel" aria-label="周报详情">
          <div className="sectionTitleRow">
            <h2>周报详情</h2>
            {selectedReport ? (
              <span className="countBadge">
                {formatDate(selectedReport.week_start)} 至 {formatDate(selectedReport.week_end)}
              </span>
            ) : null}
          </div>

          {selectedReport ? (
            <div className="detailContent">
              <DetailSection title="周度汇总">
                <DetailRow label="统计周期" value={`${formatDate(selectedReport.week_start)} 至 ${formatDate(selectedReport.week_end)}`} />
                <DetailRow label="高频场景" value={summarizeArray(selectedReport.frequent_scenes)} />
                <DetailRow label="高频情绪" value={summarizeArray(selectedReport.frequent_emotions)} />
                <DetailRow label="常见互动模式" value={summarizeArray(selectedReport.common_patterns)} />
                <DetailRow label="练习过的训练卡" value={summarizeArray(selectedReport.completed_cards, cardTitleById)} />
                <DetailRow label="下周建议" value={selectedReport.next_week_suggestion} />
              </DetailSection>
              <DetailSection title="记录信息">
                <DetailRow label="参与者" value={selectedReport.participant_nickname || selectedReport.anonymous_id} />
                <DetailRow label="匿名编号" value={selectedReport.anonymous_id} />
                <DetailRow label="生成时间" value={formatDateTime(selectedReport.created_at)} />
              </DetailSection>
            </div>
          ) : (
            <div className="emptyState">从左侧选择一份周报查看详细汇总。</div>
          )}
        </section>
      </div>
    </section>
  );
}

function MetricCard({ label, value }: { label: string; value: number }) {
  return (
    <article className="metricCard">
      <span>{label}</span>
      <strong>{value}</strong>
    </article>
  );
}

function DetailRow({ label, value }: { label: string; value?: string | number | null }) {
  return (
    <div className="detailRow">
      <span className="detailLabel">{label}</span>
      <span className="detailValue">{displayText(value)}</span>
    </div>
  );
}
