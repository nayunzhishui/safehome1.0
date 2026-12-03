import { PageHeader, DetailSection } from "../components/WebUi";
import { useEffect, useMemo, useState } from "react";

import { formatSafeHomeError, SafeHomeApiClient } from "../services/safehomeApi";
import type { EmotionDiary, FeedbackResult, TrainingCard } from "../../../../shared/types/api";

type LoadStatus = "idle" | "loading" | "success" | "error";
type InsightStatus = "idle" | "loading" | "success" | "error";
type ExportStatus = "idle" | "loading" | "success" | "error";

interface DiaryInsight {
  feedback: FeedbackResult;
  cards: TrainingCard[];
}

const api = new SafeHomeApiClient();
const RAW_TEXT_PREFIXES = [
  { key: "childReaction", label: "孩子反应", prefix: "孩子反应：" },
  { key: "shortTermResult", label: "短期结果", prefix: "短期结果：" },
  { key: "longTermImpact", label: "长期影响", prefix: "长期影响：" },
] as const;

function formatTime(value?: string | null) {
  if (!value) return "未记录时间";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString("zh-CN", {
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

function parseRawText(value?: string | null) {
  const result: Record<(typeof RAW_TEXT_PREFIXES)[number]["key"], string> = {
    childReaction: "",
    shortTermResult: "",
    longTermImpact: "",
  };
  const extraLines: string[] = [];
  if (!value) return { ...result, extra: "" };

  value
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .forEach((line) => {
      const match = RAW_TEXT_PREFIXES.find((item) => line.startsWith(item.prefix));
      if (match) {
        result[match.key] = line.slice(match.prefix.length).trim();
      } else {
        extraLines.push(line);
      }
    });

  return { ...result, extra: extraLines.join("\n") };
}

export function AdminDashboard() {
  const [status, setStatus] = useState<LoadStatus>("loading");
  const [message, setMessage] = useState("正在读取情绪事件记录...");
  const [diaries, setDiaries] = useState<EmotionDiary[]>([]);
  const [selectedId, setSelectedId] = useState("");
  const [keyword, setKeyword] = useState("");
  const [insights, setInsights] = useState<Record<string, DiaryInsight>>({});
  const [insightStatus, setInsightStatus] = useState<InsightStatus>("idle");
  const [insightMessage, setInsightMessage] = useState("可按需为当前记录生成支持性反馈与推荐训练卡。");
  const [exportStatus, setExportStatus] = useState<ExportStatus>("idle");
  const [exportMessage, setExportMessage] = useState("");

  const filteredDiaries = useMemo(() => {
    const q = keyword.trim().toLowerCase();
    if (!q) return diaries;
    return diaries.filter((diary) =>
      [diary.scene, diary.event_description, diary.parent_emotion, diary.child_emotion]
        .join(" ")
        .toLowerCase()
        .includes(q),
    );
  }, [diaries, keyword]);

  const selectedDiary = useMemo(
    () => filteredDiaries.find((diary) => diary.id === selectedId) ?? filteredDiaries[0],
    [filteredDiaries, selectedId],
  );
  const selectedInsight = selectedDiary ? insights[selectedDiary.id] : undefined;
  const selectedRawText = useMemo(() => parseRawText(selectedDiary?.raw_text), [selectedDiary?.raw_text]);

  async function loadDiaries() {
    setStatus("loading");
    setMessage("正在读取情绪事件记录...");
    try {
      const result = await api.listDiaries({ scope: "all", limit: 100 });
      setDiaries(result.items);
      setSelectedId((prev) =>
        result.items.some((item) => item.id === prev) ? prev : result.items[0]?.id || "",
      );
      setStatus("success");
      setMessage(result.items.length > 0 ? `已读取 ${result.items.length} 条情绪记录。` : "当前还没有情绪事件记录。");
    } catch (error) {
      setStatus("error");
      setMessage(formatSafeHomeError(error, "情绪记录读取失败，请确认当前账号权限。"));
    }
  }

  useEffect(() => {
    void loadDiaries();
  }, []);

  async function loadInsight() {
    if (!selectedDiary) return;
    if (insights[selectedDiary.id]) {
      setInsightStatus("success");
      setInsightMessage("已显示当前记录的即时反馈与训练卡建议。");
      return;
    }
    setInsightStatus("loading");
    setInsightMessage("正在生成即时反馈与推荐训练卡...");
    try {
      const feedback = await api.generateFeedback({ diary_id: selectedDiary.id });
      const cards = await api.recommendCards({ tags: feedback.tags, limit: 3 });
      setInsights((current) => ({
        ...current,
        [selectedDiary.id]: { feedback, cards: cards.items },
      }));
      setInsightStatus("success");
      setInsightMessage("已生成即时反馈与训练卡建议。");
    } catch (error) {
      setInsightStatus("error");
      setInsightMessage(formatSafeHomeError(error, "生成失败，请稍后重试。"));
    }
  }

  async function downloadCsv() {
    setExportStatus("loading");
    setExportMessage("正在导出情绪记录 CSV...");
    try {
      const blob = await api.downloadAdminExport({ type: "diaries" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = "safehome_diaries.csv";
      link.click();
      URL.revokeObjectURL(url);
      setExportStatus("success");
      setExportMessage("已开始下载情绪记录 CSV。");
    } catch (error) {
      setExportStatus("error");
      setExportMessage(formatSafeHomeError(error, "导出失败，请确认当前账号具备导出权限。"));
    }
  }

  return (
    <section className="dashboardShell recordWorkspacePage" aria-label="情绪记录管理">
      <PageHeader className="dashboardHeader">
        <div>
          <h1>情绪记录管理</h1>
          <p className="summary">查看授权范围内参与者保存的情绪事件记录，可按需生成支持性反馈、核对推荐训练卡或导出 CSV。</p>
        </div>
        <div className="dashboardActions">
          <a className="secondaryButton" href="/dashboard">
            返回总览
          </a>
          <button className="secondaryButton" type="button" onClick={() => void downloadCsv()} disabled={exportStatus === "loading"}>
            {exportStatus === "loading" ? "导出中..." : "导出 CSV"}
          </button>
          <button className="primaryButton" type="button" onClick={() => void loadDiaries()} disabled={status === "loading"}>
            {status === "loading" ? "同步中..." : "刷新记录"}
          </button>
        </div>
      </PageHeader>

      {status === "error" ? <div className="status error">{message}</div> : null}
      {exportMessage ? <div className={`status compact ${exportStatus}`}>{exportMessage}</div> : null}

      <div className="privacyReviewToolbar" aria-label="记录检索">
        <label>
          关键词检索
          <input
            value={keyword}
            onChange={(event) => setKeyword(event.target.value)}
            placeholder="按场景、情绪词或事件描述筛选"
          />
        </label>
      </div>

      <div className="dashboardGrid">
        <section className="listPanel" aria-label="情绪记录列表">
          <div className="sectionTitleRow">
            <h2>情绪记录列表</h2>
            <span className="countBadge">{filteredDiaries.length} 条</span>
          </div>

          {filteredDiaries.length === 0 ? (
            <div className="emptyState">{status === "loading" ? "正在读取记录..." : "当前条件下没有情绪事件记录。"}</div>
          ) : (
            <div className="recordList">
              {filteredDiaries.map((diary) => (
                <button
                  className={`recordItem ${selectedDiary?.id === diary.id ? "active" : ""}`}
                  key={diary.id}
                  type="button"
                  onClick={() => {
                    setSelectedId(diary.id);
                    setInsightStatus(insights[diary.id] ? "success" : "idle");
                    setInsightMessage(
                      insights[diary.id]
                        ? "已显示当前记录的即时反馈与训练卡建议。"
                        : "可按需为当前记录生成支持性反馈与推荐训练卡。",
                    );
                  }}
                >
                  <span className="recordScene">{diary.scene || "未标场景"}</span>
                  <span className="recordDescription">{diary.event_description}</span>
                  <span className="recordMeta">
                    {formatTime(diary.created_at)} / 强度 {displayText(diary.parent_emotion_intensity)}
                    {diary.goal_id ? " / 已关联目标" : ""}
                  </span>
                </button>
              ))}
            </div>
          )}
        </section>

        <section className="detailPanel" aria-label="情绪记录详情">
          <div className="sectionTitleRow">
            <h2>记录详情</h2>
            {selectedDiary ? <span className="countBadge">{formatTime(selectedDiary.created_at)}</span> : null}
          </div>

          {selectedDiary ? (
            <div className="detailContent">
              <DetailSection title="事件与感受">
                <DetailRow label="发生场景" value={selectedDiary.scene} />
                <DetailRow label="事件时间" value={formatTime(selectedDiary.event_time)} />
                <DetailRow label="发生了什么" value={selectedDiary.event_description} />
                <DetailRow label="家长情绪" value={`${selectedDiary.parent_emotion}（强度 ${selectedDiary.parent_emotion_intensity}）`} />
                <DetailRow
                  label="孩子情绪"
                  value={`${displayText(selectedDiary.child_emotion)}（强度 ${displayText(selectedDiary.child_emotion_intensity)}）`}
                />
                <DetailRow label="当时的想法" value={selectedDiary.automatic_thought} />
                <DetailRow label="说了什么 / 做了什么" value={selectedDiary.behavior} />
                <DetailRow label="身体感受" value={selectedDiary.body_sensation} />
                {selectedRawText.childReaction ? <DetailRow label="孩子反应" value={selectedRawText.childReaction} /> : null}
                {selectedRawText.shortTermResult ? <DetailRow label="短期结果" value={selectedRawText.shortTermResult} /> : null}
                {selectedRawText.longTermImpact ? <DetailRow label="长期影响" value={selectedRawText.longTermImpact} /> : null}
                {selectedRawText.extra ? <DetailRow label="补充说明" value={selectedRawText.extra} /> : null}
              </DetailSection>

              <DetailSection title="关联信息">
                <DetailRow label="参与者" value={selectedDiary.user_id ? `参与者 ${selectedDiary.user_id.slice(-6)}` : "匿名参与者"} />
                <DetailRow label="关联目标" value={selectedDiary.goal_id ? "已关联本周目标" : "未关联"} />
                <DetailRow label="记录时间" value={formatTime(selectedDiary.created_at)} />
              </DetailSection>

              <div className="insightPanel">
                <div className="sectionTitleRow">
                  <h3>支持性反馈与推荐训练卡</h3>
                  <button className="secondaryButton" type="button" onClick={() => void loadInsight()} disabled={insightStatus === "loading"}>
                    {insightStatus === "loading" ? "生成中..." : selectedInsight ? "已生成" : "生成反馈与推荐"}
                  </button>
                </div>
                <div className={`status compact ${insightStatus}`}>{insightMessage}</div>

                {selectedInsight ? (
                  <div className="insightContent">
                    <section className="feedbackBox">
                      <h4>即时反馈</h4>
                      <p>{selectedInsight.feedback.supportive_feedback}</p>
                      <p className="muted">识别主题：{selectedInsight.feedback.labels.join("、") || "无"}</p>
                      <p className="muted">替代回应：{selectedInsight.feedback.alternative_response}</p>
                    </section>

                    <section className="cardsBox">
                      <h4>推荐训练卡</h4>
                      {selectedInsight.cards.length > 0 ? (
                        <div className="cardList">
                          {selectedInsight.cards.map((card) => (
                            <article className="trainingCard" key={card.id}>
                              <span className="recordMeta">{card.type}</span>
                              <strong>{card.title}</strong>
                              <p>{card.purpose}</p>
                              <p className="muted">替代话术：{card.example}</p>
                            </article>
                          ))}
                        </div>
                      ) : (
                        <p className="muted">当前记录未匹配到特定训练卡。</p>
                      )}
                    </section>
                  </div>
                ) : null}
              </div>
            </div>
          ) : (
            <div className="emptyState">从左侧选择一条记录查看完整内容。</div>
          )}
        </section>
      </div>
    </section>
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
