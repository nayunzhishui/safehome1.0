import { PageHeader } from "../components/WebUi";
import { useCallback, useEffect, useMemo, useState } from "react";
import { safeHomeApi as api } from "../services/safehomeApi";
import { participantCode, recordTime, useRecordExport, useRecordLocation, useRecordPages } from "../services/domains/participantRecords";

const STATUS_LABELS: Record<string, string> = { active: "进行中", done: "已完成", completed: "已完成", paused: "已暂停" };
const statusTone = (value: string) => value === "paused" ? "neutral" : "teal";
export function GoalsManagement() {
  const { url, navigate } = useRecordLocation();
  const userId = url.searchParams.get("user_id") || "";
  const targetId = url.searchParams.get("id") || "";
  const load = useCallback((offset: number) => api.listGoals({ scope: "all", limit: 100, offset }), []);
  const records = useRecordPages(load);
  const [selectedId, setSelectedId] = useState(targetId);
  const [status, setStatus] = useState("");
  const [scene, setScene] = useState("");
  const [keyword, setKeyword] = useState("");
  const [visible, setVisible] = useState(50);
  const [progress, setProgress] = useState<{ total: number; done: number } | null>(null);
  const [progressError, setProgressError] = useState("");
  const exporting = useRecordExport((params) => api.downloadAdminExport(params), "goals");
  useEffect(() => { setSelectedId(targetId); }, [targetId]);
  useEffect(() => { setStatus(""); setScene(""); setKeyword(""); }, [userId]);
  useEffect(() => { setVisible(50); }, [status, scene, keyword, userId]);
  const filtered = useMemo(() => records.items.filter((goal) => (!userId || goal.user_id === userId)
    && (!status || (status === "done" ? ["done", "completed"].includes(goal.status) : goal.status === status))
    && (!scene || goal.scene === scene)
    && [goal.user_id, goal.scene, goal.smart_goal, goal.motivation].join(" ").toLowerCase().includes(keyword.trim().toLowerCase())), [records.items, userId, status, scene, keyword]);
  const selected = filtered.find((goal) => goal.id === selectedId) ?? (targetId && selectedId === targetId && !status && !scene && !keyword ? undefined : filtered[0]);
  const rows = filtered.slice(0, visible);
  if (selected && !rows.some((item) => item.id === selected.id)) rows.unshift(selected);
  const counts = records.counts;
  const total = counts.total ?? records.total;
  // Existing writes use done, while the summary names that bucket completed.
  const completed = Math.max(0, total - (counts.active ?? 0) - (counts.paused ?? 0));
  const metrics = [["全部目标", total], ["进行中", counts.active ?? 0], ["已完成", completed], ["已暂停", counts.paused ?? 0]];
  useEffect(() => {
    let active = true;
    setProgress(null); setProgressError("");
    if (!selected) return;
    const goalId = selected.id;
    void Promise.all([
      api.listCheckins({ scope: "all", goal_id: goalId, limit: 1 }),
      api.listCheckins({ scope: "all", goal_id: goalId, completed: true, limit: 1 }),
    ]).then(([all, done]) => { if (active) setProgress({ total: all.total ?? all.items.length, done: done.total ?? done.items.length }); })
      .catch(() => { if (active) setProgressError("关联打卡读取失败，可进入练习记录重试。"); });
    return () => { active = false; };
  }, [selected?.id, records.items]);
  return <section className="dashboardShell recordWorkspacePage" aria-label="练习目标管理">
    <PageHeader className="dashboardHeader"><div><h1>练习目标管理</h1><p className="summary">查看参与者的练习目标与关联打卡进展。</p></div><div className="dashboardActions">
      <a className="secondaryButton" href="/dashboard">返回总览</a>{exporting.canExport && <button className="secondaryButton" disabled={exporting.exporting} onClick={() => void exporting.exportCsv()}>导出脱敏 CSV</button>}
      <button className="primaryButton" disabled={records.loading} onClick={records.refresh}>{records.loading ? "同步中…" : "刷新目标"}</button></div></PageHeader>
    {records.error && <div className="wbToast wbToast--error" role="alert">{records.error}</div>}
    {exporting.toast && <div className={`wbToast wbToast--${exporting.toast.error ? "error" : "success"}`} role="status">{exporting.toast.text}</div>}
    <div className="metricGrid">{metrics.map(([label, value]) => <article className="metricCard" key={label}><span>{label}</span><strong className="wbTabular">{value}</strong>{label === "已完成" && <span className="wbMetricSub wbTabular">完成率 {total ? Math.round(completed / total * 100) : 0}%</span>}</article>)}</div>
    <div className="wbToolbar" aria-label="目标筛选"><div className="wbSegmented" role="group" aria-label="目标状态">{[["", "全部"], ["active", "进行中"], ["done", "已完成"], ["paused", "已暂停"]].map(([value, label]) => <button className="wbSegmentedBtn" aria-pressed={status === value} key={value} onClick={() => setStatus(value)}>{label}</button>)}</div>
      <select className="wbSelect" aria-label="场景" value={scene} onChange={(event) => setScene(event.target.value)}><option value="">全部场景</option>{[...new Set(records.items.map((item) => item.scene).filter(Boolean))].map((value) => <option key={value}>{value}</option>)}</select>
      <div className="wbSearchBox wbRecordSearch"><input aria-label="搜索目标或参与者" placeholder="目标 / 参与者编号" value={keyword} onChange={(event) => setKeyword(event.target.value)} />{keyword && <button className="wbSearchClear" aria-label="清除搜索" onClick={() => setKeyword("")}>×</button>}</div>
      <button className="wbGhostBtn" onClick={() => { setStatus(""); setScene(""); setKeyword(""); navigate("/goals"); }}>重置</button>{userId && <span className="wbPill wbPill--neutral wbMono">参与者 {participantCode(userId)}</span>}
    </div>
    <div className="wbSplitLayout wbRecordSplit"><section className="wbPane" aria-label="目标列表"><div className="wbPaneHeader"><h2>目标列表</h2><span className="wbPill wbPill--neutral wbTabular">{filtered.length} / {records.total} 条</span></div>
      <div className="wbListScroll">{rows.map((goal) => <button className={`wbListRow ${selected?.id === goal.id ? "isActive" : ""}`} aria-pressed={selected?.id === goal.id} key={goal.id} onClick={() => { setSelectedId(goal.id); navigate(`/goals?id=${encodeURIComponent(goal.id)}${userId ? `&user_id=${encodeURIComponent(userId)}` : ""}`); }}>
        <span className="wbListRowTop"><span className="wbListRowTitle"><span className={`wbDot wbDot--${goal.status === "paused" ? "neutral" : "ok"}`} /><span className="wbMono">{participantCode(goal.user_id)}</span></span><span className={`wbPill wbPill--${statusTone(goal.status)}`}>{STATUS_LABELS[goal.status] || "待核对"}</span></span>
        <span className="wbListRowExcerpt">{goal.smart_goal}</span><span className="wbListRowMeta"><span>{goal.scene}</span><span className="wbTabular">{recordTime(goal.created_at)}</span></span>
      </button>)}</div>
      {!rows.length && <div className="emptyState">{records.loading ? "正在读取目标…" : "当前条件下没有目标记录。"}</div>}
      {filtered.length > visible && <button className="wbGhostBtn" onClick={() => setVisible(visible + 50)}>加载更多</button>}{records.loading && <p className="wbScrollHint wbTabular" role="status">正在读取 {records.items.length} / {records.total} 条</p>}
    </section><section className="wbPane" aria-label="目标详情"><div className="wbPaneHeader"><h2>目标详情</h2>{selected && <span className={`wbPill wbPill--${statusTone(selected.status)}`}>{STATUS_LABELS[selected.status]}</span>}</div>
      {selected ? <><div className="wbSourceExcerpt"><div className="wbPillGroup"><span className="wbPill wbPill--neutral">{selected.scene}</span><span className="wbMono">{participantCode(selected.user_id)}</span></div><h3>{selected.smart_goal}</h3>{selected.motivation && <p>{selected.motivation}</p>}</div>
        <div className="wbDetailBlock"><h3 className="wbDetailBlockTitle">实施进展</h3>{progress ? <p className="wbTabular">关联打卡 {progress.total} 次 / 已完成 {progress.done} 次 / 完成率 {progress.total ? Math.round(progress.done / progress.total * 100) : 0}%</p> : <p role="status">{progressError || "正在读取关联打卡…"}</p>}
          <div className="wbPillGroup"><a className="wbTonalBtn" href={`/checkins?goal_id=${encodeURIComponent(selected.id)}`}>查看关联打卡</a><a className="wbTonalBtn" href={`/diaries?user_id=${encodeURIComponent(selected.user_id)}`}>查看参与者情绪记录</a></div></div>
        <div className="wbDetailBlock">{selected.start_date && <div className="detailRow"><span>开始日期</span><span className="wbTabular">{selected.start_date}</span></div>}<div className="detailRow"><span>创建时间</span><span className="wbTabular">{recordTime(selected.created_at)}</span></div><div className="detailRow"><span>更新时间</span><span className="wbTabular">{recordTime(selected.updated_at)}</span></div></div>
      </> : <div className="emptyState">{targetId ? records.loading ? "正在定位指定目标…" : "未找到指定目标，或当前账号无权查看。" : "从左侧选择一条目标。"}</div>}
    </section></div>
  </section>;
}
