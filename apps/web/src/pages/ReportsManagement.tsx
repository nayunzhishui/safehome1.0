import { PageHeader } from "../components/WebUi";
import { useCallback, useEffect, useMemo, useState } from "react";
import { safeHomeApi as api } from "../services/safehomeApi";
import { recordTime, useRecordExport, useRecordPages } from "../services/domains/participantRecords";
import type { ResearchParticipantSummary, TrainingCard } from "../../../../shared/types/api";

function countedLabel(item: unknown): string {
  if (Array.isArray(item)) return `${item[0]} ×${item[1] ?? 0}`;
  if (item && typeof item === "object") {
    const value = item as Record<string, unknown>;
    return `${value.label ?? value.name ?? value.scene ?? "观察线索"}${value.count != null ? ` ×${value.count}` : ""}`;
  }
  return String(item);
}
function CountedPills({ title, items }: { title: string; items: unknown[] }) {
  return <div className="wbDetailBlock"><h3 className="wbDetailBlockTitle">{title}</h3><div className="wbPillGroup">{items.length ? items.map((item, index) => <span className="wbPill wbPill--neutral" key={index}>{countedLabel(item)}</span>) : <span className="muted">本周未记录</span>}</div></div>;
}
export function ReportsManagement() {
  const load = useCallback((offset: number) => api.listWeeklyReports({ limit: 100, offset }), []);
  const records = useRecordPages(load);
  const [selectedId, setSelectedId] = useState("");
  const [week, setWeek] = useState("");
  const [keyword, setKeyword] = useState("");
  const [visible, setVisible] = useState(50);
  const [cards, setCards] = useState<TrainingCard[]>([]);
  const [summary, setSummary] = useState<{ checkins: number | null; profiles: number | null; review: number | null; high: number | null }>({ checkins: null, profiles: null, review: null, high: null });
  const [summaryError, setSummaryError] = useState("");
  const [linkedUserId, setLinkedUserId] = useState("");
  const [linkError, setLinkError] = useState("");
  const exporting = useRecordExport((params) => api.downloadAdminExport(params), "reports");
  const filtered = useMemo(() => records.items.filter((item) => (!week || item.week_start === week)
    && [item.anonymous_id, item.participant_nickname, ...item.frequent_scenes.map(countedLabel)].join(" ").toLowerCase().includes(keyword.trim().toLowerCase())), [records.items, week, keyword]);
  const selected = filtered.find((item) => item.id === selectedId) ?? filtered[0];
  useEffect(() => { setVisible(50); }, [week, keyword]);
  useEffect(() => {
    if (records.loading) return;
    let active = true;
    setSummaryError("");
    void Promise.allSettled([api.listCheckins({ scope: "all", limit: 1 }), api.listProfileResults({ limit: 1 }), api.listCards()]).then(([checkins, profiles, cardResult]) => {
      if (!active) return;
      setSummary({ checkins: checkins.status === "fulfilled" ? checkins.value.counts?.completed ?? 0 : null,
        profiles: profiles.status === "fulfilled" ? profiles.value.counts?.total ?? profiles.value.total ?? 0 : null,
        review: profiles.status === "fulfilled" ? profiles.value.counts?.needs_review ?? 0 : null,
        high: profiles.status === "fulfilled" ? profiles.value.counts?.high_risk ?? 0 : null });
      if (cardResult.status === "fulfilled") setCards(cardResult.value.items);
      if (checkins.status === "rejected" || profiles.status === "rejected" || cardResult.status === "rejected") setSummaryError("部分关联数据读取失败，请刷新重试。");
    });
    return () => { active = false; };
  }, [records.loading]);
  useEffect(() => {
    let active = true;
    setLinkedUserId(""); setLinkError("");
    if (!selected) return;
    const anonymousId = selected.anonymous_id;
    void (async () => {
      try {
        let page = 1;
        const matches: ResearchParticipantSummary[] = [];
        let more: boolean;
        do {
          const result = await api.listResearchParticipants({ page, page_size: 100 });
          if (!active) return;
          // The report route uses ten digest characters; the participant route
          // uses twelve from the same server digest. Never infer from nicknames.
          matches.push(...result.items.filter((person) => person.anonymous_id.slice(0, 15) === anonymousId));
          more = result.has_more;
          if (more && !result.items.length) throw new Error("参与者列表未读取完整。");
          page += 1;
        } while (more && active);
        if (active) {
          if (matches.length === 1) setLinkedUserId(matches[0].user_id);
          else setLinkError("未能唯一关联参与者，可前往情绪记录页检索。");
        }
      } catch { if (active) setLinkError("参与者关联读取失败，可前往情绪记录页检索。"); }
    })();
    return () => { active = false; };
  }, [selected?.anonymous_id]);
  const trend = summary.review == null || summary.checkins == null ? "关联统计暂不可用。"
    : summary.review > 0 || (summary.high ?? 0) > 0 ? "优先跟进高关注或待复核记录。"
    : summary.checkins > 0 ? "继续追踪练习前后的情绪强度变化。"
    : (summary.profiles ?? 0) > 0 ? "可参考阶段画像，引导参与者完成一次微练习。" : "待更多记录积累后观察阶段变化。";
  const metrics = [["周报总数", records.total], ["覆盖参与者", records.complete ? new Set(records.items.map((item) => item.anonymous_id)).size : "—"], ["含下周建议", records.complete ? records.items.filter((item) => item.next_week_suggestion).length : "—"], ["已完成练习打卡", summary.checkins ?? "—"]];
  return <section className="dashboardShell recordWorkspacePage" aria-label="周报记录">
    <PageHeader className="dashboardHeader"><div><h1>周报记录</h1><p className="summary">查看周度复盘摘要与下周建议，结合练习和画像跟进。</p></div><div className="dashboardActions"><a className="secondaryButton" href="/dashboard">返回总览</a>{exporting.canExport && <button className="secondaryButton" disabled={exporting.exporting} onClick={() => void exporting.exportCsv()}>导出脱敏 CSV</button>}<button className="primaryButton" disabled={records.loading} onClick={records.refresh}>{records.loading ? "同步中…" : "刷新周报"}</button></div></PageHeader>
    {(records.error || summaryError) && <div className="wbToast wbToast--error" role="alert">{records.error || summaryError}</div>}{exporting.toast && <div className={`wbToast wbToast--${exporting.toast.error ? "error" : "success"}`} role="status">{exporting.toast.text}</div>}
    <div className="metricGrid">{metrics.map(([label, value]) => <article className="metricCard" key={label}><span>{label}</span><strong className="wbTabular">{value}</strong></article>)}</div>
    <div className="wbCompactLinkBar"><span>{trend}</span><div className="wbPillGroup"><span className="wbTabular">画像 {summary.profiles ?? "—"} 份</span><a className="wbPill wbPill--warn wbTabular" href="/reviews">待复核 {summary.review ?? "—"} 份</a></div></div>
    <div className="wbToolbar" aria-label="周报筛选"><select className="wbSelect wbTabular" aria-label="周次" value={week} onChange={(event) => setWeek(event.target.value)}><option value="">全部周次</option>{[...new Set(records.items.map((item) => item.week_start))].map((value) => <option key={value} value={value}>{value.slice(0, 10)} 起</option>)}</select>
      <div className="wbSearchBox wbRecordSearch"><input aria-label="搜索周报" placeholder="匿名编号 / 参与者 / 场景" value={keyword} onChange={(event) => setKeyword(event.target.value)} />{keyword && <button className="wbSearchClear" aria-label="清除搜索" onClick={() => setKeyword("")}>×</button>}</div><button className="wbGhostBtn" onClick={() => { setWeek(""); setKeyword(""); }}>重置</button></div>
    <div className="wbSplitLayout wbRecordSplit"><section className="wbPane" aria-label="周报列表"><div className="wbPaneHeader"><h2>周报列表</h2><span className="wbPill wbPill--neutral wbTabular">{filtered.length} / {records.total} 份</span></div>
      <div className="wbListScroll">{filtered.slice(0, visible).map((report) => <button className={`wbListRow ${selected?.id === report.id ? "isActive" : ""}`} aria-pressed={selected?.id === report.id} key={report.id} onClick={() => setSelectedId(report.id)}><span className="wbListRowTitle wbMono">{report.anonymous_id}</span><span className="wbListRowMeta wbTabular">{report.week_start.slice(0, 10)} 至 {report.week_end.slice(0, 10)}</span><span className="wbListRowExcerpt">{report.next_week_suggestion || "本周未补充建议"}</span><span className="wbListRowMeta wbTabular">{recordTime(report.created_at)}</span></button>)}</div>
      {!filtered.length && <div className="emptyState">{records.loading ? "正在读取周报…" : "当前条件下没有周报。"}</div>}{filtered.length > visible && <button className="wbGhostBtn" onClick={() => setVisible(visible + 50)}>加载更多</button>}{records.loading && <p className="wbScrollHint wbTabular" role="status">正在读取 {records.items.length} / {records.total} 份</p>}
    </section><section className="wbPane" aria-label="周报详情"><div className="wbPaneHeader"><h2>周报详情</h2>{selected && <span className="wbMono">{selected.anonymous_id}</span>}</div>
      {selected ? <><span className="wbTabular">{selected.week_start.slice(0, 10)} 至 {selected.week_end.slice(0, 10)}</span>
        <CountedPills title="高频场景" items={selected.frequent_scenes} /><CountedPills title="高频情绪" items={selected.frequent_emotions} /><CountedPills title="常见互动模式" items={selected.common_patterns} />
        <div className="wbDetailBlock"><h3 className="wbDetailBlockTitle">练习过的训练卡</h3><div className="wbPillGroup">{selected.completed_cards.length ? selected.completed_cards.map((id) => <span className="wbPill wbPill--teal" key={id}>{cards.find((card) => card.id === id)?.title || "支持性练习卡"}</span>) : <span className="muted">本周未记录训练卡</span>}</div></div>
        <div className="wbSoftBand"><h3 className="wbDetailBlockTitle">下周建议</h3><p>{selected.next_week_suggestion || "本周未补充下周建议。"}</p></div>
        <div className="wbPillGroup">{linkedUserId ? <a className="wbTonalBtn" href={`/diaries?user_id=${encodeURIComponent(linkedUserId)}`}>查看参与者情绪记录</a> : <a className="wbTonalBtn" href="/diaries">查看情绪记录</a>}<a className="wbTonalBtn" href="/profiles">查看学生画像</a></div>{linkError && <p className="muted">{linkError}</p>}<span className="wbListRowMeta wbTabular">生成于 {recordTime(selected.created_at)}</span>
      </> : <div className="emptyState">从左侧选择一份周报。</div>}
    </section></div>
  </section>;
}
