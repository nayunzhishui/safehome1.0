import { PageHeader } from "../components/WebUi";
import { useCallback, useEffect, useMemo, useState } from "react";
import { formatSafeHomeError, safeHomeApi as api } from "../services/safehomeApi";
import { recordTime, useRecordExport, useRecordLocation, useRecordPages } from "../services/domains/participantRecords";
import type { ProfileDimension, ProfileReview, StudentProfileRecord, TrainingCard } from "../../../../shared/types/api";

function parseJson<T>(value: string | null | undefined, fallback: T): T {
  if (!value) return fallback;
  try { return JSON.parse(value) as T; } catch { return fallback; }
}
const riskLabel: Record<string, string> = { high: "高风险", medium: "需关注", low: "常规" };
const reviewLabel: Record<string, string> = { pending: "待复核", in_progress: "复核中", reviewed: "已复核", escalated: "已升级", closed: "已关闭" };
const levels: Record<string, { label: string; value?: number }> = {
  high: { label: "较高", value: 3 }, medium: { label: "中等", value: 2 }, moderate: { label: "中等", value: 2 },
  low: { label: "较低", value: 1 }, developing: { label: "发展中", value: 1 }, available: { label: "可用", value: 3 },
  mixed: { label: "混合线索" }, elevated: { label: "偏高", value: 3 }, balanced: { label: "较均衡", value: 2 },
};
function confidence(value?: number | null) { return value == null ? "未计算" : `${Math.round(value * 100)}%`; }
function isLow(item: StudentProfileRecord) { return item.confidence != null && item.confidence < 0.5; }
function needsReview(item: StudentProfileRecord) {
  return !["reviewed", "closed"].includes(item.latest_review?.review_status || "pending") && (Boolean(item.requires_review) || item.risk_level === "high" || isLow(item));
}
export function ProfilesManagement() {
  const { url, navigate } = useRecordLocation();
  const pathId = decodeURIComponent(url.pathname.match(/^\/profiles\/([^/]+)$/)?.[1] || "");
  const load = useCallback((offset: number) => api.listProfileResults({ limit: 100, offset }), []);
  const records = useRecordPages(load);
  const [selectedId, setSelectedId] = useState(pathId);
  const [detail, setDetail] = useState<StudentProfileRecord | null>(null);
  const [detailError, setDetailError] = useState("");
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailRevision, setDetailRevision] = useState(0);
  const [reviews, setReviews] = useState<ProfileReview[]>([]);
  const [reviewError, setReviewError] = useState("");
  const [cards, setCards] = useState<TrainingCard[]>([]);
  const [cardError, setCardError] = useState("");
  const [risk, setRisk] = useState("");
  const [reviewStatus, setReviewStatus] = useState("");
  const [lowOnly, setLowOnly] = useState(false);
  const [keyword, setKeyword] = useState("");
  const [visible, setVisible] = useState(50);
  const [confirmExport, setConfirmExport] = useState(false);
  const exporting = useRecordExport((params) => api.downloadAdminExport(params), "profile");
  useEffect(() => { setSelectedId(pathId); }, [pathId]);
  useEffect(() => { setVisible(50); }, [risk, reviewStatus, lowOnly, keyword]);
  useEffect(() => {
    let active = true;
    void api.listCards().then((result) => { if (active) { setCards(result.items); setCardError(""); } }).catch(() => { if (active) setCardError("训练卡名称读取失败，请刷新重试。"); });
    return () => { active = false; };
  }, [detailRevision]);
  const filtered = useMemo(() => records.items.filter((item) => (!risk || item.risk_level === risk)
    && (!reviewStatus || (reviewStatus === "needs_review" ? needsReview(item) : (item.latest_review?.review_status || "pending") === reviewStatus))
    && (!lowOnly || isLow(item)) && [item.anonymous_id, item.profile_name].join(" ").toLowerCase().includes(keyword.trim().toLowerCase())), [records.items, risk, reviewStatus, lowOnly, keyword]);
  const hasFilters = Boolean(risk || reviewStatus || lowOnly || keyword);
  const effectiveId = filtered.find((item) => item.id === selectedId)?.id || (!hasFilters && pathId ? pathId : filtered[0]?.id || "");
  useEffect(() => {
    let active = true;
    setDetail(null); setDetailError(""); setReviews([]); setReviewError("");
    if (!effectiveId) { setDetailLoading(false); return; }
    setDetailLoading(true);
    // Fetch by ID even when the linked record is beyond the loaded first page.
    void Promise.allSettled([api.getProfileResult(effectiveId), api.listProfileReviews(effectiveId)]).then(([result, history]) => {
      if (!active) return;
      if (result.status === "fulfilled") setDetail(result.value);
      else setDetailError(formatSafeHomeError(result.reason, "指定画像读取失败，请重试。"));
      if (history.status === "fulfilled") setReviews(history.value.items);
      else setReviewError("历史复核读取失败，请重试。");
      setDetailLoading(false);
    });
    return () => { active = false; };
  }, [effectiveId, detailRevision]);
  const selected = detail?.id === effectiveId ? detail : filtered.find((item) => item.id === effectiveId);
  const rows = filtered.slice(0, visible);
  if (selected && !hasFilters && !rows.some((item) => item.id === selected.id)) rows.unshift(selected);
  const dimensions = selected?.dimensions ?? parseJson<ProfileDimension[]>(selected?.dimensions_json, []);
  const cardIds = selected?.recommended_task_ids ?? parseJson<string[]>(selected?.recommended_task_ids_json, []);
  const counts = records.counts;
  const metrics = [["画像总数", counts.total ?? records.total], ["待人工关注", counts.needs_review ?? 0], ["高风险", counts.high_risk ?? 0], ["低置信 < 50%", counts.low_confidence ?? 0]];
  function refresh() { records.refresh(); setDetailRevision((value) => value + 1); }
  return <section className="dashboardShell recordWorkspacePage profileManagementPage" aria-label="学生画像管理">
    <PageHeader className="dashboardHeader"><div><h1>{pathId ? "学生画像详情" : "学生画像管理"}</h1><p className="summary">查看阶段性画像的维度观察与人工复核记录。</p></div><div className="dashboardActions"><a className="secondaryButton" href="/dashboard">返回总览</a><a className="secondaryButton" href="/reviews">进入人工复核</a>{exporting.canExport && <button className="secondaryButton" disabled={exporting.exporting} onClick={() => setConfirmExport(true)}>导出脱敏 CSV</button>}<button className="primaryButton" disabled={records.loading} onClick={refresh}>{records.loading ? "同步中…" : "刷新列表"}</button></div></PageHeader>
    {records.error && <div className="wbToast wbToast--error" role="alert">{records.error}</div>}{exporting.toast && <div className={`wbToast wbToast--${exporting.toast.error ? "error" : "success"}`} role="status">{exporting.toast.text}</div>}
    {confirmExport && <div className="wbInlineConfirm" role="group" aria-label="确认导出"><span>导出授权范围内的脱敏画像，可能包含高风险或待复核记录。确认用于已授权研究？</span><div className="wbPillGroup"><button className="wbGhostBtn" onClick={() => setConfirmExport(false)}>取消</button><button className="wbTonalBtn" disabled={exporting.exporting} onClick={() => { setConfirmExport(false); void exporting.exportCsv(true); }}>确认导出</button></div></div>}
    <div className="metricGrid">{metrics.map(([label, value]) => <article className="metricCard" key={label}><span>{label}</span><strong className="wbTabular">{value}</strong></article>)}</div>
    <div className="wbToolbar" aria-label="画像筛选"><div className="wbSegmented" role="group" aria-label="风险等级">{[["", "全部"], ["low", "常规"], ["medium", "需关注"], ["high", "高风险"]].map(([value, label]) => <button className="wbSegmentedBtn" aria-pressed={risk === value} key={value} onClick={() => setRisk(value)}>{label}</button>)}</div>
      <select className="wbSelect" aria-label="复核状态" value={reviewStatus} onChange={(event) => setReviewStatus(event.target.value)}><option value="">全部复核状态</option><option value="needs_review">待人工关注</option>{Object.entries(reviewLabel).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select>
      <button className="wbToggleChip" aria-pressed={lowOnly} onClick={() => setLowOnly(!lowOnly)}>低置信 &lt; 50%</button><div className="wbSearchBox wbRecordSearch"><input aria-label="搜索画像" placeholder="匿名编号 / 画像名称" value={keyword} onChange={(event) => setKeyword(event.target.value)} />{keyword && <button className="wbSearchClear" aria-label="清除搜索" onClick={() => setKeyword("")}>×</button>}</div><button className="wbGhostBtn" onClick={() => { setRisk(""); setReviewStatus(""); setLowOnly(false); setKeyword(""); navigate("/profiles"); }}>重置</button>
    </div>
    <div className="wbSplitLayout wbRecordSplit"><section className="wbPane" aria-label="画像记录"><div className="wbPaneHeader sectionHeader"><h2>画像记录</h2><span className="countBadge wbTabular">{filtered.length} / {records.total} 条</span></div>
      <div className="wbListScroll">{rows.map((item) => <button className={`wbListRow ${effectiveId === item.id ? "isActive" : ""}`} aria-pressed={effectiveId === item.id} key={item.id} onClick={() => { setSelectedId(item.id); navigate(`/profiles/${encodeURIComponent(item.id)}`); }}><span className="wbListRowTop"><span className="wbListRowTitle"><span className={`wbDot wbDot--${item.risk_level}`} />{item.profile_name || "阶段性画像"}</span><span className={`wbPill wbPill--${item.risk_level === "high" ? "danger" : item.risk_level === "medium" ? "warn" : "teal"}`}>{riskLabel[item.risk_level]}</span></span><span className="wbListRowMeta"><span className="wbMono">{item.anonymous_id}</span><span className={`wbPill wbPill--${isLow(item) ? "warn" : "neutral"}`}>置信度 {confidence(item.confidence)}</span></span><span className="wbListRowMeta"><span>{reviewLabel[item.latest_review?.review_status || "pending"]}</span><span className="wbTabular">{recordTime(item.created_at)}</span></span></button>)}</div>
      {!rows.length && <div className="emptyState">{records.loading ? "正在读取画像…" : "当前条件下没有画像记录。"}</div>}{filtered.length > visible && <button className="wbGhostBtn" onClick={() => setVisible(visible + 50)}>加载更多</button>}{records.loading && <p className="wbScrollHint wbTabular" role="status">正在读取 {records.items.length} / {records.total} 份</p>}
    </section><section className="wbPane" aria-label="画像详情"><div className="wbPaneHeader sectionHeader"><h2>画像详情</h2>{selected && needsReview(selected) && <a className="wbPill wbPill--warn" href="/reviews">去人工复核</a>}</div>
      {detailLoading && <p role="status">正在读取画像详情…</p>}{detailError && <div className="wbToast wbToast--error" role="alert">{detailError}<button className="wbGhostBtn" onClick={() => setDetailRevision(detailRevision + 1)}>重试</button></div>}
      {selected ? <><div className="wbSourceExcerpt"><h3>{selected.profile_name || "阶段性画像"}</h3><span className="wbMono">{selected.anonymous_id}</span><div className="wbPillGroup"><span className={`wbPill wbPill--${isLow(selected) ? "warn" : "neutral"}`}>置信度 {confidence(selected.confidence)}{isLow(selected) ? " / 低于 50%，需人工关注" : ""}</span><span className="wbPill wbPill--neutral">{reviewLabel[selected.latest_review?.review_status || "pending"]}</span></div></div>
        <div className="wbDetailBlock"><h3 className="wbDetailBlockTitle">维度观察</h3>{dimensions.length ? <><span className="muted">横条表示定性等级，不代表测评分数。</span>{dimensions.map((dimension) => {
          const level = levels[(dimension.level || "").toLowerCase()] || { label: /[\u4e00-\u9fff]/.test(dimension.level) ? dimension.level : "待核对" };
          return <div className="wbDimension" key={dimension.key}><div className="wbListRowTop"><strong>{dimension.label}</strong><span className="wbPill wbPill--neutral">{level.label}</span></div>{level.value != null && <meter className="wbDimensionBar" min={0} max={3} value={level.value} aria-label={`${dimension.label}：${level.label}`} />}<p>{dimension.summary}</p></div>;
        })}</> : <p className="muted">暂无维度摘要。</p>}</div>
        <div className="wbDetailBlock"><h3 className="wbDetailBlockTitle">推荐训练卡</h3>{cardError && <p role="status">{cardError}</p>}{selected.risk_level === "high" ? <p>高风险记录优先人工跟进，不展示常规训练建议。</p> : <div className="wbPillGroup">{cardIds.length ? cardIds.map((id) => <span className="wbPill wbPill--teal" key={id}>{cards.find((card) => card.id === id)?.title || "支持性练习卡"}</span>) : <span className="muted">{selected.requires_review ? "待人工复核后确认训练建议。" : "暂无推荐训练卡。"}</span>}</div>}</div>
        <div className="wbDetailBlock"><h3 className="wbDetailBlockTitle">历史人工复核</h3>{reviewError && <p role="alert">{reviewError}<button className="wbGhostBtn" onClick={() => setDetailRevision(detailRevision + 1)}>重试</button></p>}{reviews.length ? reviews.map((review) => <div className="wbDetailBlock" key={review.id}><div className="wbListRowTop"><span className="wbPill wbPill--neutral">{reviewLabel[review.review_status]}</span><span className="wbTabular">{recordTime(review.created_at)}</span></div>{review.review_decision && <p>结论：{review.review_decision}</p>}{review.action_summary && <p>处置：{review.action_summary}</p>}{review.note && <p>备注：{review.note}</p>}</div>) : !detailLoading && !reviewError && <p className="muted">尚未录入人工复核记录。</p>}</div>
        {selected.boundary_notice && <p className="muted">{selected.boundary_notice}</p>}<span className="wbListRowMeta wbTabular">生成于 {recordTime(selected.created_at)}</span>
      </> : !detailLoading && !detailError && <div className="emptyState">从左侧选择一条画像。</div>}
    </section></div>
  </section>;
}
