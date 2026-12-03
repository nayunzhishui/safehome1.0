import { PageHeader, DetailSection } from "../components/WebUi";
import { useEffect, useMemo, useState } from "react";

import { formatSafeHomeError, SafeHomeApiClient } from "../services/safehomeApi";
import { displayRisk } from "../utils/displayLabels";
import type { TrainingCard } from "../../../../shared/types/api";

type LoadStatus = "idle" | "loading" | "success" | "error";

interface FeedbackListItem {
  id: string;
  anonymous_id: string;
  participant_nickname: string;
  diary_id: string;
  diary_scene: string;
  tags: string[];
  trigger_summary: string;
  pattern_summary: string;
  supportive_feedback: string;
  alternative_response: string;
  recommended_card_ids: string[];
  risk_level: string;
  created_at: string;
}

const api = new SafeHomeApiClient();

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

export function FeedbackManagement() {
  const [status, setStatus] = useState<LoadStatus>("loading");
  const [message, setMessage] = useState("正在读取支持性反馈记录...");
  const [feedback, setFeedback] = useState<FeedbackListItem[]>([]);
  const [cards, setCards] = useState<TrainingCard[]>([]);
  const [selectedId, setSelectedId] = useState("");
  const [riskFilter, setRiskFilter] = useState("");
  const [keyword, setKeyword] = useState("");

  const cardTitleMap = useMemo(() => {
    const map = new Map<string, string>();
    cards.forEach((card) => {
      if (card.id && card.title) map.set(card.id, card.title);
    });
    return map;
  }, [cards]);

  async function loadFeedback(nextRisk = riskFilter) {
    setStatus("loading");
    setMessage("正在读取支持性反馈记录...");
    try {
      const [feedbackRes, cardsRes] = await Promise.all([
        api.listFeedbackResults({ risk_level: nextRisk || undefined, limit: 150 }),
        cards.length > 0 ? Promise.resolve({ items: cards }) : api.listCards().catch(() => ({ items: [] as TrainingCard[] })),
      ]);
      if (cards.length === 0 && cardsRes.items.length > 0) {
        setCards(cardsRes.items);
      }
      setFeedback(feedbackRes.items);
      setSelectedId((prev) =>
        feedbackRes.items.some((item) => item.id === prev) ? prev : feedbackRes.items[0]?.id || "",
      );
      setStatus("success");
      setMessage(
        feedbackRes.items.length > 0
          ? `共读取 ${feedbackRes.total} 条反馈记录。`
          : "当前筛选条件下暂无已生成的支持性反馈。",
      );
    } catch (error) {
      setStatus("error");
      setMessage(formatSafeHomeError(error, "反馈记录读取失败，请确认当前账号权限。"));
    }
  }

  useEffect(() => {
    void loadFeedback(riskFilter);
  }, [riskFilter]);

  const filteredFeedback = useMemo(() => {
    const q = keyword.trim().toLowerCase();
    if (!q) return feedback;
    return feedback.filter((item) => {
      const hay = [
        item.participant_nickname,
        item.anonymous_id,
        item.diary_scene,
        item.pattern_summary,
        item.supportive_feedback,
        item.trigger_summary,
        ...item.tags,
      ]
        .join(" ")
        .toLowerCase();
      return hay.includes(q);
    });
  }, [feedback, keyword]);

  const selectedFeedback = useMemo(
    () => filteredFeedback.find((item) => item.id === selectedId) ?? filteredFeedback[0],
    [filteredFeedback, selectedId],
  );

  const linkedDiaries = useMemo(
    () => new Set(feedback.map((item) => item.diary_id).filter(Boolean)).size,
    [feedback],
  );
  const attentionCount = useMemo(
    () => feedback.filter((item) => item.risk_level !== "low").length,
    [feedback],
  );
  const recommendedCardCount = useMemo(
    () => new Set(feedback.flatMap((item) => item.recommended_card_ids || [])).size,
    [feedback],
  );

  function renderRecommendedCards(item: FeedbackListItem): string {
    if (item.risk_level === "high") return "高关注记录已转入人工支持流程，不推送普通训练卡。";
    if (!item.recommended_card_ids?.length) return "未匹配训练卡";
    return item.recommended_card_ids.map((id) => cardTitleMap.get(id) || "训练卡练习").join("、");
  }

  return (
    <section className="dashboardShell recordWorkspacePage" aria-label="支持性反馈记录">
      <PageHeader className="dashboardHeader">
        <div>
          <h1>支持性反馈记录</h1>
          <p className="summary">查看系统已生成的规则反馈、触发点摘要与匹配的训练卡建议，支持按关注等级与关键词检索。</p>
        </div>
        <div className="dashboardActions">
          <a className="secondaryButton" href="/dashboard">
            返回总览
          </a>
          <button
            className="primaryButton"
            type="button"
            onClick={() => void loadFeedback(riskFilter)}
            disabled={status === "loading"}
          >
            {status === "loading" ? "同步中..." : "刷新记录"}
          </button>
        </div>
      </PageHeader>

      {status === "error" ? <div className="status error">{message}</div> : null}

      <div className="metricGrid" aria-label="反馈记录概况">
        <MetricCard label="反馈总数" value={feedback.length} />
        <MetricCard label="关联情绪记录" value={linkedDiaries} />
        <MetricCard label="需关注 / 高风险" value={attentionCount} />
        <MetricCard label="涉及训练卡" value={recommendedCardCount} />
      </div>

      <div className="privacyReviewToolbar" aria-label="反馈筛选">
        <label>
          关注等级
          <select value={riskFilter} onChange={(event) => setRiskFilter(event.target.value)}>
            <option value="">全部等级</option>
            <option value="low">常规</option>
            <option value="medium">需关注</option>
            <option value="high">高风险</option>
          </select>
        </label>
        <label>
          关键词检索
          <input
            value={keyword}
            onChange={(event) => setKeyword(event.target.value)}
            placeholder="按场景、参与者或反馈内容筛选"
          />
        </label>
      </div>

      <div className="dashboardGrid goalsGrid">
        <section className="listPanel" aria-label="反馈列表">
          <div className="sectionTitleRow">
            <h2>反馈列表</h2>
            <span className="countBadge">{filteredFeedback.length} 条</span>
          </div>

          {filteredFeedback.length === 0 ? (
            <div className="emptyState">{status === "loading" ? "正在读取反馈记录..." : "当前条件下没有支持性反馈记录。"}</div>
          ) : (
            <div className="recordList">
              {filteredFeedback.map((item) => (
                <button
                  className={`recordItem ${selectedFeedback?.id === item.id ? "active" : ""}`}
                  key={item.id}
                  type="button"
                  onClick={() => setSelectedId(item.id)}
                >
                  <span className="recordScene">
                    {item.diary_scene || "情绪记录"}（{displayRisk(item.risk_level)}）
                  </span>
                  <span className="recordDescription">
                    {item.pattern_summary || item.supportive_feedback || "暂无摘要"}
                  </span>
                  <span className="recordMeta">
                    {item.participant_nickname || item.anonymous_id} / {formatDateTime(item.created_at)}
                  </span>
                </button>
              ))}
            </div>
          )}
        </section>

        <section className="detailPanel" aria-label="反馈详情">
          <div className="sectionTitleRow">
            <h2>反馈详情</h2>
            {selectedFeedback ? <span className="countBadge">{displayRisk(selectedFeedback.risk_level)}</span> : null}
          </div>

          {selectedFeedback ? (
            <div className="detailContent">
              <DetailSection title="反馈正文与建议">
                <DetailRow label="所属场景" value={selectedFeedback.diary_scene || "未记录"} />
                <DetailRow label="命中主题" value={selectedFeedback.tags.length ? selectedFeedback.tags.join("、") : "未标注"} />
                <DetailRow label="触发点摘要" value={selectedFeedback.trigger_summary} />
                <DetailRow label="互动模式" value={selectedFeedback.pattern_summary} />
                <DetailRow label="支持性反馈" value={selectedFeedback.supportive_feedback} />
                <DetailRow label="替代回应" value={selectedFeedback.alternative_response} />
                <DetailRow label="推荐训练卡" value={renderRecommendedCards(selectedFeedback)} />
              </DetailSection>
              <DetailSection title="来源与时间">
                <DetailRow label="参与者" value={selectedFeedback.participant_nickname || selectedFeedback.anonymous_id} />
                <DetailRow label="匿名编号" value={selectedFeedback.anonymous_id} />
                <DetailRow label="生成时间" value={formatDateTime(selectedFeedback.created_at)} />
              </DetailSection>
              <section className="guidanceBox" aria-label="跟进建议">
                <h3>跟进动作</h3>
                <p>
                  {selectedFeedback.risk_level === "high"
                    ? "该记录已标记为高关注，请前往人工复核队列或督导工作台及时跟进。"
                    : "可结合上方推荐训练卡，持续追踪参与者后续练习打卡情况。"}
                </p>
              </section>
            </div>
          ) : (
            <div className="emptyState">从左侧选择一条记录查看反馈正文与匹配训练卡。</div>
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
