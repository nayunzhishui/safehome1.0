import { PageHeader } from "../components/WebUi";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { formatSafeHomeError, safeHomeApi as api } from "../services/safehomeApi";
import { participantCode, recordTime, useRecordExport, useRecordLocation, useRecordPages } from "../services/domains/participantRecords";
import type { EmotionDiary, TrainingCard } from "../../../../shared/types/api";

type HistoricalFeedback = Awaited<ReturnType<typeof api.listFeedbackResults>>["items"][number];
type Insight = { feedback: Pick<HistoricalFeedback, "supportive_feedback" | "alternative_response" | "risk_level" | "recommended_card_ids"> | null; cards: TrainingCard[]; complete: boolean };
const CARD_TYPES: Record<string, string> = {
  emotion_awareness: "情绪觉察", behavior_substitution: "行为替代", cognitive_flexibility: "认知灵活性",
  nonjudgmental_response: "非评判回应", cbt: "认知行为练习", emotion_regulation: "情绪调节",
  self_support: "自我支持", expressive_task: "表达练习", parent_up: "家长情绪练习", parent_support: "家长支持",
};
function intensityTone(value?: number | null) { return value == null ? "neutral" : value >= 8 ? "danger" : value >= 5 ? "warn" : "teal"; }
const RAW_TEXT_PREFIXES = [
  { key: "childReaction", label: "孩子反应", prefix: "孩子反应：" },
  { key: "shortTermResult", label: "短期结果", prefix: "短期结果：" },
  { key: "longTermImpact", label: "长期影响", prefix: "长期影响：" },
] as const;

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
  const { url, navigate } = useRecordLocation();
  const targetId = url.searchParams.get("id") || "";
  const userId = url.searchParams.get("user_id") || "";
  const load = useCallback((offset: number) => api.listDiaries({ scope: "all", limit: 100, offset }), []);
  const records = useRecordPages(load);
  const [selectedId, setSelectedId] = useState(targetId);
  const [targetDiary, setTargetDiary] = useState<EmotionDiary | null>(null);
  const [targetError, setTargetError] = useState("");
  const [scene, setScene] = useState("");
  const [highOnly, setHighOnly] = useState(false);
  const [days, setDays] = useState(0);
  const [keyword, setKeyword] = useState("");
  const [visible, setVisible] = useState(50);
  const [insight, setInsight] = useState<Insight | null>(null);
  const [insightError, setInsightError] = useState("");
  const [insightLoading, setInsightLoading] = useState(false);
  const [insightRevision, setInsightRevision] = useState(0);
  const [generatingId, setGeneratingId] = useState("");
  const generating = useRef(false);
  const selection = useRef("");
  const exporting = useRecordExport((params) => api.downloadAdminExport(params), "diaries");

  useEffect(() => {
    setSelectedId(targetId); setTargetDiary(null); setTargetError("");
    if (!targetId) return;
    let active = true;
    void api.listDiaries({ scope: "all", id: targetId, user_id: userId || undefined, limit: 1 }).then((result) => {
      if (!active) return;
      setTargetDiary(result.items[0] ?? null);
      if (!result.items.length) setTargetError("未找到指定记录，或当前账号无权查看。");
    }).catch((error) => { if (active) setTargetError(formatSafeHomeError(error, "指定记录读取失败，请重试。")); });
    return () => { active = false; };
  }, [targetId, userId]);
  useEffect(() => { setScene(""); setHighOnly(false); setDays(0); setKeyword(""); }, [userId]);
  useEffect(() => { setVisible(50); }, [scene, highOnly, days, keyword, userId]);

  const filtered = useMemo(() => {
    const q = keyword.trim().toLowerCase();
    return records.items.filter((diary) => (!userId || diary.user_id === userId)
      && (!scene || diary.scene === scene) && (!highOnly || diary.parent_emotion_intensity >= 7)
      && (!days || new Date(diary.event_time || diary.created_at).getTime() >= Date.now() - days * 86400000)
      && [diary.user_id, diary.scene, diary.parent_emotion, diary.child_emotion, diary.automatic_thought,
        diary.behavior, diary.event_description, diary.raw_text].join(" ").toLowerCase().includes(q));
  }, [records.items, userId, scene, highOnly, days, keyword]);
  const selected = filtered.find((item) => item.id === selectedId)
    ?? (targetId && selectedId === targetId && !scene && !highOnly && !days && !keyword ? targetDiary : filtered[0]);
  selection.current = selected?.id || "";
  const rows = filtered.slice(0, visible);
  if (selected && !rows.some((item) => item.id === selected.id)) rows.unshift(selected);
  const raw = parseRawText(selected?.raw_text);
  const fields = selected ? [
    ["孩子情绪", [selected.child_emotion, selected.child_emotion_intensity != null ? `强度 ${selected.child_emotion_intensity}` : ""].filter(Boolean).join(" / ")],
    ["当时的想法", selected.automatic_thought], ["说了什么 / 做了什么", selected.behavior],
    ["身体感受", selected.body_sensation], ["孩子反应", raw.childReaction], ["短期结果", raw.shortTermResult],
    ["长期影响", raw.longTermImpact], ["补充说明", raw.extra],
  ] : [];
  const missing = fields.filter(([, value]) => !value?.trim()).map(([label]) => label);
  const total = records.counts.total ?? records.total;
  const intensities = records.items.map((item) => item.parent_emotion_intensity).filter((value) => typeof value === "number");
  const metrics = [
    ["总记录", total],
    ["活跃参与者", records.complete ? new Set(records.items.map((item) => item.user_id)).size : "—"],
    ["平均情绪强度", records.complete && intensities.length ? (intensities.reduce((a, b) => a + b, 0) / intensities.length).toFixed(1) : "—"],
    ["高强度 ≥ 7 占比", total ? `${Math.round((records.counts.high_intensity ?? 0) / total * 100)}%` : "0%"],
  ];

  useEffect(() => {
    let active = true;
    setInsight(null); setInsightError("");
    if (!selected?.id) { setInsightLoading(false); return; }
    const id = selected.id;
    setInsightLoading(true);
    void api.listFeedbackResults({ limit: 200 }).then(async (result) => {
      const feedback = result.items.find((item) => item.diary_id === id) ?? null;
      if (!active) return;
      const next = { feedback, cards: [] as TrainingCard[], complete: result.items.length >= result.total };
      setInsight(next);
      if (feedback && feedback.risk_level !== "high" && feedback.recommended_card_ids.length) {
        const cards = await api.listCards();
        if (active) setInsight({ ...next, cards: cards.items.filter((card) => feedback.recommended_card_ids.includes(card.id)) });
      }
    }).catch((error) => { if (active) setInsightError(formatSafeHomeError(error, "历史反馈读取失败，请重试。")); })
      .finally(() => { if (active) setInsightLoading(false); });
    return () => { active = false; };
  }, [selected?.id, insightRevision]);

  async function generate() {
    if (!selected || !insight?.complete || insight.feedback || generating.current) return;
    const diary = selected;
    generating.current = true; setGeneratingId(diary.id); setInsightError("");
    try {
      const feedback = await api.generateFeedback({ diary_id: diary.id, user_id: diary.user_id });
      const next: Insight = { feedback: { ...feedback, recommended_card_ids: feedback.recommended_card_ids ?? [] }, cards: [], complete: true };
      if (selection.current === diary.id) setInsight(next);
      if (feedback.risk_level !== "high") {
        const cards = await api.recommendCards({ tags: feedback.tags, limit: 3 });
        if (selection.current === diary.id) setInsight({ ...next, cards: cards.items });
      }
    } catch (error) {
      if (selection.current === diary.id) {
        setInsightError(formatSafeHomeError(error, "生成结果未确认，请先重新读取历史反馈。"));
        setInsight((current) => current ? { ...current, complete: false } : null);
      }
    } finally { generating.current = false; setGeneratingId(""); }
  }
  function reset() {
    setScene(""); setHighOnly(false); setDays(0); setKeyword(""); navigate("/diaries");
  }
  return <section className="dashboardShell recordWorkspacePage" aria-label="情绪记录管理">
    <PageHeader className="dashboardHeader">
      <div><h1>情绪记录管理</h1><p className="summary">查看情绪事件与历史支持性反馈，跟进参与者的练习目标。</p></div>
      <div className="dashboardActions"><a className="secondaryButton" href="/dashboard">返回总览</a>
        {exporting.canExport && <button className="secondaryButton" disabled={exporting.exporting} onClick={() => void exporting.exportCsv()}>导出脱敏 CSV</button>}
        <button className="primaryButton" disabled={records.loading} onClick={records.refresh}>{records.loading ? "同步中…" : "刷新记录"}</button>
      </div>
    </PageHeader>
    {(records.error || targetError) && <div className="wbToast wbToast--error" role="alert">{records.error || targetError}</div>}
    {exporting.toast && <div className={`wbToast wbToast--${exporting.toast.error ? "error" : "success"}`} role="status">{exporting.toast.text}</div>}
    <div className="metricGrid">{metrics.map(([label, value]) => <article className="metricCard" key={label}><span>{label}</span><strong className="wbTabular">{value}</strong></article>)}</div>
    <div className="wbToolbar" aria-label="记录筛选">
      <select className="wbSelect" aria-label="场景" value={scene} onChange={(event) => setScene(event.target.value)}><option value="">全部场景</option>{[...new Set(records.items.map((item) => item.scene).filter(Boolean))].map((value) => <option key={value}>{value}</option>)}</select>
      <button className="wbToggleChip" aria-pressed={highOnly} onClick={() => setHighOnly(!highOnly)}>高强度 ≥ 7</button>
      <select className="wbSelect" aria-label="时间范围" value={days} onChange={(event) => setDays(Number(event.target.value))}><option value={0}>全部时间</option><option value={7}>近 7 天</option><option value={30}>近 30 天</option></select>
      <div className="wbSearchBox wbRecordSearch"><input aria-label="搜索情绪记录" placeholder="参与者 / 想法 / 行为 / 事件" value={keyword} onChange={(event) => setKeyword(event.target.value)} />{keyword && <button className="wbSearchClear" aria-label="清除搜索" onClick={() => setKeyword("")}>×</button>}</div>
      <button className="wbGhostBtn" onClick={reset}>重置</button>
      {userId && <span className="wbPill wbPill--neutral wbMono">参与者 {participantCode(userId)}</span>}
    </div>
    <div className="wbSplitLayout wbRecordSplit">
      <section className="wbPane" aria-label="情绪记录列表"><div className="wbPaneHeader"><h2>情绪记录</h2><span className="wbPill wbPill--neutral wbTabular">{filtered.length} / {records.total} 条</span></div>
        <div className="wbListScroll">{rows.map((diary) => <article className={`wbListRow ${selected?.id === diary.id ? "isActive" : ""}`} key={diary.id}>
          <div className="wbListRowTop"><a className="wbMono" href={`/diaries?user_id=${encodeURIComponent(diary.user_id)}`} onClick={(event) => { event.preventDefault(); navigate(`/diaries?user_id=${encodeURIComponent(diary.user_id)}`); }}>{participantCode(diary.user_id)}</a><span className={`wbPill wbPill--${intensityTone(diary.parent_emotion_intensity)}`}>{diary.parent_emotion} {diary.parent_emotion_intensity ?? "—"}</span></div>
          <button className="wbRecordSelect" aria-pressed={selected?.id === diary.id} onClick={() => { setSelectedId(diary.id); navigate(`/diaries?id=${encodeURIComponent(diary.id)}${userId ? `&user_id=${encodeURIComponent(userId)}` : ""}`); }}><strong className="wbListRowTitle">{diary.scene || "未标场景"}</strong><span className="wbListRowExcerpt">{diary.event_description}</span><span className="wbListRowMeta wbTabular">{recordTime(diary.created_at)}</span></button>
        </article>)}</div>
        {!rows.length && <div className="emptyState">{records.loading ? "正在读取记录…" : "当前条件下没有记录。"}</div>}
        {filtered.length > visible && <button className="wbGhostBtn" onClick={() => setVisible(visible + 50)}>加载更多</button>}
        {records.loading && <p className="wbScrollHint wbTabular" role="status">正在读取 {records.items.length} / {records.total} 条</p>}
      </section>
      <section className="wbPane" aria-label="情绪记录详情"><div className="wbPaneHeader"><h2>记录详情</h2>{selected && <span className="wbTabular">{recordTime(selected.created_at)}</span>}</div>
        {selected ? <>
          <div className="wbSourceExcerpt"><span className="wbPillGroup"><span className="wbPill wbPill--neutral">{selected.scene}</span><span className={`wbPill wbPill--${intensityTone(selected.parent_emotion_intensity)}`}>家长情绪 {selected.parent_emotion} / {selected.parent_emotion_intensity ?? "—"}</span></span><p>{selected.event_description}</p>{selected.event_time && <span className="wbListRowMeta wbTabular">事件时间 {recordTime(selected.event_time)}</span>}</div>
          <div className="wbDetailBlock">{fields.filter(([, value]) => value?.trim()).map(([label, value]) => <div className="detailRow" key={label}><span className="detailLabel">{label}</span><span className="detailValue">{value}</span></div>)}{missing.length > 0 && <p className="muted">未补充字段：{missing.join("、")}</p>}</div>
          <div className="wbPillGroup"><a className="wbTonalBtn wbMono" href={`/diaries?user_id=${encodeURIComponent(selected.user_id)}`}>参与者 {participantCode(selected.user_id)} 的记录</a><a className="wbTonalBtn" href={selected.goal_id ? `/goals?id=${encodeURIComponent(selected.goal_id)}` : `/goals?user_id=${encodeURIComponent(selected.user_id)}`}>{selected.goal_id ? "查看关联目标" : "查看参与者目标"}</a></div>
          <div className="wbDetailBlock"><h3 className="wbDetailBlockTitle">支持性反馈与推荐训练卡</h3>
            {insightLoading && <p role="status">正在读取历史反馈…</p>}
            {insightError && <div className="wbToast wbToast--error" role="alert">{insightError}</div>}
            {!insightLoading && insight?.feedback && <><p>{insight.feedback.supportive_feedback}</p>{insight.feedback.alternative_response && <p>{insight.feedback.alternative_response}</p>}{insight.feedback.risk_level === "high" ? <a className="wbTonalBtn" href="/reviews">优先人工跟进</a> : <div className="wbPillGroup">{insight.cards.map((card) => <span className="wbPill wbPill--teal" key={card.id}>{CARD_TYPES[card.type] || "支持性练习"} / {card.title}</span>)}</div>}</>}
            {!insightLoading && insight?.complete && !insight.feedback && !insightError && <button className="wbTonalBtn" disabled={Boolean(generatingId)} onClick={() => void generate()}>{generatingId ? "生成中…" : "生成支持性反馈与推荐"}</button>}
            {!insightLoading && !insight?.feedback && insight && !insight.complete && <p className="muted">历史反馈列表尚未覆盖全部记录，无法确认是否已有反馈。请先前往支持性反馈页核对。</p>}
            {!insightLoading && (insightError || !insight?.complete) && <button className="wbGhostBtn" onClick={() => setInsightRevision(insightRevision + 1)}>重新读取历史反馈</button>}
          </div>
        </> : <div className="emptyState">{targetId && !targetError ? "正在定位指定记录…" : "从左侧选择一条记录。"}</div>}
      </section>
    </div>
  </section>;
}
