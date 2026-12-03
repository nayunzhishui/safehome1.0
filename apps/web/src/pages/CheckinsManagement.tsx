import { PageHeader, DetailSection } from "../components/WebUi";
import { useEffect, useMemo, useState } from "react";

import { formatSafeHomeError, SafeHomeApiClient } from "../services/safehomeApi";
import type { Checkin, TrainingCard } from "../../../../shared/types/api";

type LoadStatus = "idle" | "loading" | "success" | "error";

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

function getEmotionDelta(checkin: Checkin) {
  if (typeof checkin.emotion_before !== "number" || typeof checkin.emotion_after !== "number") {
    return null;
  }
  return checkin.emotion_after - checkin.emotion_before;
}

export function CheckinsManagement() {
  const [status, setStatus] = useState<LoadStatus>("loading");
  const [message, setMessage] = useState("正在读取练习尝试记录...");
  const [checkins, setCheckins] = useState<Checkin[]>([]);
  const [cards, setCards] = useState<TrainingCard[]>([]);
  const [selectedId, setSelectedId] = useState("");
  const [keyword, setKeyword] = useState("");

  const cardTitleById = useMemo(() => new Map(cards.map((card) => [card.id, card.title])), [cards]);

  function resolveCardTitle(cardId?: string | null): string {
    if (!cardId) return "日常练习卡";
    return cardTitleById.get(cardId) || "日常练习卡";
  }

  async function loadCheckins() {
    setStatus("loading");
    setMessage("正在读取练习尝试记录...");
    try {
      const [checkinsRes, cardsRes] = await Promise.all([api.listCheckins({ limit: 100 }), api.listCards()]);
      setCheckins(checkinsRes.items);
      setCards(cardsRes.items);
      setSelectedId((prev) =>
        checkinsRes.items.some((item) => item.id === prev) ? prev : checkinsRes.items[0]?.id || "",
      );
      setStatus("success");
      setMessage(checkinsRes.items.length > 0 ? `已读取 ${checkinsRes.items.length} 条练习记录。` : "当前还没有练习尝试记录。");
    } catch (error) {
      setStatus("error");
      setMessage(formatSafeHomeError(error, "练习尝试记录读取失败，请确认当前账号权限。"));
    }
  }

  useEffect(() => {
    void loadCheckins();
  }, []);

  const filteredCheckins = useMemo(() => {
    const q = keyword.trim().toLowerCase();
    if (!q) return checkins;
    return checkins.filter((checkin) => {
      const title = resolveCardTitle(checkin.card_id);
      return `${title} ${checkin.reflection || ""}`.toLowerCase().includes(q);
    });
  }, [checkins, cardTitleById, keyword]);

  const selectedCheckin = useMemo(
    () => filteredCheckins.find((checkin) => checkin.id === selectedId) ?? filteredCheckins[0],
    [filteredCheckins, selectedId],
  );

  const recordedAttemptCount = checkins.filter((checkin) => checkin.completed === 1).length;
  const linkedDiaryCount = checkins.filter((checkin) => checkin.diary_id).length;
  const withReflectionCount = checkins.filter((checkin) => checkin.reflection).length;

  return (
    <section className="dashboardShell recordWorkspacePage" aria-label="练习尝试记录">
      <PageHeader className="dashboardHeader">
        <div>
          <h1>练习尝试记录</h1>
          <p className="summary">查看参与者使用训练卡的打卡次数、练习前后情绪强度变化与复盘心得。</p>
        </div>
        <div className="dashboardActions">
          <a className="secondaryButton" href="/dashboard">
            返回总览
          </a>
          <button className="primaryButton" type="button" onClick={() => void loadCheckins()} disabled={status === "loading"}>
            {status === "loading" ? "同步中..." : "刷新记录"}
          </button>
        </div>
      </PageHeader>

      {status === "error" ? <div className="status error">{message}</div> : null}

      <div className="metricGrid" aria-label="练习尝试概况">
        <MetricCard label="练习记录总数" value={checkins.length} />
        <MetricCard label="已完成打卡" value={recordedAttemptCount} />
        <MetricCard label="关联情绪记录" value={linkedDiaryCount} />
        <MetricCard label="附带复盘心得" value={withReflectionCount} />
      </div>

      <div className="privacyReviewToolbar" aria-label="筛选记录">
        <label>
          检索练习卡或复盘
          <input
            value={keyword}
            onChange={(event) => setKeyword(event.target.value)}
            placeholder="输入训练卡名称或复盘关键词"
          />
        </label>
      </div>

      <div className="dashboardGrid goalsGrid">
        <section className="listPanel" aria-label="练习尝试列表">
          <div className="sectionTitleRow">
            <h2>尝试列表</h2>
            <span className="countBadge">{filteredCheckins.length} 条</span>
          </div>

          {filteredCheckins.length === 0 ? (
            <div className="emptyState">{status === "loading" ? "正在读取记录..." : "当前条件下没有练习尝试记录。"}</div>
          ) : (
            <div className="recordList">
              {filteredCheckins.map((checkin) => {
                const cardTitle = resolveCardTitle(checkin.card_id);
                const delta = getEmotionDelta(checkin);
                return (
                  <button
                    className={`recordItem ${selectedCheckin?.id === checkin.id ? "active" : ""}`}
                    key={checkin.id}
                    type="button"
                    onClick={() => setSelectedId(checkin.id)}
                  >
                    <span className="recordScene">{cardTitle}</span>
                    <span className="recordDescription">{checkin.reflection || "未填写复盘心得"}</span>
                    <span className="recordMeta">
                      {checkin.completed === 1 ? "已完成打卡" : "未完整打卡"} / {formatDateTime(checkin.created_at)}
                      {delta !== null ? ` / 强度变化 ${delta > 0 ? "+" : ""}${delta}` : ""}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </section>

        <section className="detailPanel" aria-label="练习尝试详情">
          <div className="sectionTitleRow">
            <h2>尝试详情</h2>
            {selectedCheckin ? (
              <span className="countBadge">{selectedCheckin.completed === 1 ? "已完成打卡" : "未完整打卡"}</span>
            ) : null}
          </div>

          {selectedCheckin ? (
            <div className="detailContent">
              <DetailSection title="练习过程与感受">
                <DetailRow label="所用训练卡" value={resolveCardTitle(selectedCheckin.card_id)} />
                <DetailRow label="练习前情绪强度" value={selectedCheckin.emotion_before} />
                <DetailRow label="练习后情绪强度" value={selectedCheckin.emotion_after} />
                <DetailRow
                  label="前后强度变化"
                  value={
                    getEmotionDelta(selectedCheckin) === null
                      ? "未记录"
                      : `${getEmotionDelta(selectedCheckin)! > 0 ? "+" : ""}${getEmotionDelta(selectedCheckin)}`
                  }
                />
                <DetailRow label="复盘心得" value={selectedCheckin.reflection} />
              </DetailSection>
              <DetailSection title="记录来源">
                <DetailRow label="参与者" value={selectedCheckin.user_id ? `参与者 ${selectedCheckin.user_id.slice(-6)}` : "匿名参与者"} />
                <DetailRow label="是否关联情绪记录" value={selectedCheckin.diary_id ? "已关联" : "独立练习"} />
                <DetailRow label="记录时间" value={formatDateTime(selectedCheckin.created_at)} />
              </DetailSection>
            </div>
          ) : (
            <div className="emptyState">从左侧选择一条记录查看详细过程。</div>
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
