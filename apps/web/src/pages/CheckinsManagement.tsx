import { PageHeader } from "../components/WebUi";
import { useCallback, useEffect, useMemo, useState } from "react";
import { safeHomeApi as api } from "../services/safehomeApi";
import { participantCode, recordTime, useRecordExport, useRecordLocation, useRecordPages } from "../services/domains/participantRecords";
import type { Checkin } from "../../../../shared/types/api";

function delta(item: Checkin) { return typeof item.emotion_before === "number" && typeof item.emotion_after === "number" ? item.emotion_after - item.emotion_before : null; }
function deltaLabel(value: number | null) { return value == null ? "未记录变化" : value > 0 ? `升温 +${value}` : value < 0 ? `降温 ${value}` : "持平 0"; }
function deltaTone(value: number | null) { return value == null || value === 0 ? "neutral" : value > 0 ? "warn" : "teal"; }
export function CheckinsManagement() {
  const { url, navigate } = useRecordLocation();
  const userId = url.searchParams.get("user_id") || "";
  const goalId = url.searchParams.get("goal_id") || "";
  const load = useCallback((offset: number) => api.listCheckins({ scope: "all", limit: 100, offset, user_id: userId || undefined, goal_id: goalId || undefined }), [userId, goalId]);
  const records = useRecordPages(load);
  const [selectedId, setSelectedId] = useState("");
  const [completed, setCompleted] = useState("");
  const [worsened, setWorsened] = useState(false);
  const [keyword, setKeyword] = useState("");
  const [visible, setVisible] = useState(50);
  const exporting = useRecordExport((params) => api.downloadAdminExport(params), "checkins");
  useEffect(() => { setSelectedId(""); setCompleted(""); setWorsened(false); setKeyword(""); }, [userId, goalId]);
  useEffect(() => { setVisible(50); }, [completed, worsened, keyword, userId, goalId]);
  const filtered = useMemo(() => records.items.filter((item) => (!completed || item.completed === Number(completed))
    && (!worsened || (delta(item) ?? 0) > 0)
    && [item.user_id, item.card_title, item.card_id, item.reflection, item.skip_reason].join(" ").toLowerCase().includes(keyword.trim().toLowerCase())), [records.items, completed, worsened, keyword]);
  const selected = filtered.find((item) => item.id === selectedId) ?? filtered[0];
  const counts = records.counts;
  const total = counts.total ?? records.total;
  const metrics = [["总打卡数", total], ["完成率", `${Math.round((counts.completion_rate ?? 0) * 100)}%`], ["平均练后情绪变化", counts.avg_delta == null ? "—" : `${counts.avg_delta > 0 ? "+" : ""}${counts.avg_delta.toFixed(1)}`], ["练后升温数", counts.worsened_count ?? 0]];
  return <section className="dashboardShell recordWorkspacePage" aria-label="练习尝试记录">
    <PageHeader className="dashboardHeader"><div><h1>练习尝试记录</h1><p className="summary">查看练习前后的情绪变化、完成情况与复盘心得。</p></div><div className="dashboardActions"><a className="secondaryButton" href="/dashboard">返回总览</a>
      {exporting.canExport && <button className="secondaryButton" disabled={exporting.exporting} onClick={() => void exporting.exportCsv()}>导出脱敏 CSV</button>}<button className="primaryButton" disabled={records.loading} onClick={records.refresh}>{records.loading ? "同步中…" : "刷新记录"}</button></div></PageHeader>
    {records.error && <div className="wbToast wbToast--error" role="alert">{records.error}</div>}{exporting.toast && <div className={`wbToast wbToast--${exporting.toast.error ? "error" : "success"}`} role="status">{exporting.toast.text}</div>}
    <div className="metricGrid">{metrics.map(([label, value]) => <article className="metricCard" key={label}><span>{label}</span><strong className="wbTabular">{value}</strong></article>)}</div>
    <div className="wbToolbar" aria-label="练习筛选"><div className="wbSegmented" role="group" aria-label="完成状态">{[["", "全部"], ["1", "已完成"], ["0", "未完成"]].map(([value, label]) => <button className="wbSegmentedBtn" aria-pressed={completed === value} key={value} onClick={() => setCompleted(value)}>{label}</button>)}</div>
      <button className="wbToggleChip" aria-pressed={worsened} onClick={() => setWorsened(!worsened)}>仅看练后升温 &gt; 0</button>
      <div className="wbSearchBox wbRecordSearch"><input aria-label="搜索练习记录" placeholder="参与者 / 训练卡 / 复盘" value={keyword} onChange={(event) => setKeyword(event.target.value)} />{keyword && <button className="wbSearchClear" aria-label="清除搜索" onClick={() => setKeyword("")}>×</button>}</div>
      <button className="wbGhostBtn" onClick={() => { setCompleted(""); setWorsened(false); setKeyword(""); navigate("/checkins"); }}>重置</button>
      {userId && <span className="wbPill wbPill--neutral wbMono">参与者 {participantCode(userId)}</span>}{goalId && <a className="wbPill wbPill--neutral" href={`/goals?id=${encodeURIComponent(goalId)}`}>已按关联目标筛选</a>}
    </div>
    <div className="wbSplitLayout wbRecordSplit"><section className="wbPane" aria-label="尝试列表"><div className="wbPaneHeader"><h2>尝试列表</h2><span className="wbPill wbPill--neutral wbTabular">{filtered.length} / {records.total} 条</span></div>
      <div className="wbListScroll">{filtered.slice(0, visible).map((item) => <button className={`wbListRow ${selected?.id === item.id ? "isActive" : ""}`} aria-pressed={selected?.id === item.id} key={item.id} onClick={() => setSelectedId(item.id)}>
        <span className="wbListRowTop"><span className="wbListRowTitle wbMono">{participantCode(item.user_id)}</span><span className={`wbPill wbPill--${deltaTone(delta(item))}`}>{deltaLabel(delta(item))}</span></span><span className="wbListRowExcerpt">{item.card_title || "日常练习卡"}</span><span className="wbListRowMeta"><span>{item.completed ? "已完成" : "未完成"}</span><span className="wbTabular">{recordTime(item.created_at)}</span></span>
      </button>)}</div>
      {!filtered.length && <div className="emptyState">{records.loading ? "正在读取练习…" : "当前条件下没有练习记录。"}</div>}{filtered.length > visible && <button className="wbGhostBtn" onClick={() => setVisible(visible + 50)}>加载更多</button>}{records.loading && <p className="wbScrollHint wbTabular" role="status">正在读取 {records.items.length} / {records.total} 条</p>}
    </section><section className="wbPane" aria-label="尝试详情"><div className="wbPaneHeader"><h2>尝试详情</h2>{selected && <span className="wbPill wbPill--neutral">{selected.completed ? "已完成" : "未完成"}</span>}</div>
      {selected ? <><div className="wbSoftBand"><h3 className="wbDetailBlockTitle">{selected.card_title || "日常练习卡"}</h3><div className="wbPillGroup"><strong className="wbEmotionDelta wbTabular">练前 {selected.emotion_before ?? "—"} → 练后 {selected.emotion_after ?? "—"}</strong><span className={`wbPill wbPill--${deltaTone(delta(selected))}`}>{deltaLabel(delta(selected))}</span></div></div>
        {!selected.completed && <div className="wbDetailBlock"><h3 className="wbDetailBlockTitle">未完成原因</h3><p>{selected.skip_reason || "本次未补充原因。"}</p></div>}
        {selected.reflection && <div className="wbDetailBlock"><h3 className="wbDetailBlockTitle">复盘心得</h3><p>{selected.reflection}</p></div>}
        {selected.helpfulness_rating != null && <div className="detailRow"><span>帮助程度</span><span className="wbTabular">{selected.helpfulness_rating}</span></div>}
        <div className="wbDetailBlock"><div className="detailRow"><span>参与者</span><span className="wbMono">{participantCode(selected.user_id)}</span></div><div className="detailRow"><span>记录时间</span><span className="wbTabular">{recordTime(selected.created_at)}</span></div>
          <div className="wbPillGroup">{selected.diary_id && <a className="wbTonalBtn" href={`/diaries?id=${encodeURIComponent(selected.diary_id)}`}>查看关联情绪记录</a>}<a className="wbTonalBtn" href={`/diaries?user_id=${encodeURIComponent(selected.user_id)}`}>查看参与者情绪记录</a></div></div>
      </> : <div className="emptyState">从左侧选择一条练习记录。</div>}
    </section></div>
  </section>;
}
