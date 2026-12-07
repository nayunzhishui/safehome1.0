import { DetailSection, PageHeader } from "../components/WebUi";
import { useEffect, useMemo, useState } from "react";

import { getStoredAuthUser } from "../services/authState";
import { formatSafeHomeError, SafeHomeApiClient } from "../services/safehomeApi";
import { displayRisk } from "../utils/displayLabels";
import type { EmotionDiary, FeedbackEvaluation, TrainingCard } from "../../../../shared/types/api";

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

interface FeedbackCounts {
  total: number;
  high_risk: number;
  medium_risk: number;
  low_risk: number;
  uncomfortable_count: number;
  fit_count: number;
  evaluated_count: number;
}

const api = new SafeHomeApiClient();

const FEEDBACK_TAG_LABELS: Record<string, string> = {
  general_support: "通用温和承接",
  writing_general_support: "温和书写承接",
  judgmental_language: "评判性语言",
  high_demand_language: "高要求表达",
  negative_attribution: "负性归因",
  repeated_urging: "反复催促",
  catastrophic_prediction: "灾难化预测",
  parent_repair_attempt: "尝试修复",
  parent_body_alarm: "身体警报",
  student_exam_freeze: "考试卡住",
  perfectionism: "高标准紧绷",
  emotional_overload: "情绪过载",
  repair: "关系修复",
};

const EVALUATION_META: Record<
  FeedbackEvaluation,
  { label: string; pillClass: string }
> = {
  matches: { label: "觉得贴合", pillClass: "wbPill wbPill--teal" },
  partly_matches: { label: "部分贴合", pillClass: "wbPill wbPill--warn" },
  does_not_match: { label: "不太贴合", pillClass: "wbPill wbPill--warn" },
  uncomfortable: { label: "标记不舒服", pillClass: "wbPill wbPill--danger" },
};

function mapTagLabel(tag: string): string {
  const key = tag.trim();
  if (!key) return "温和承接";
  if (FEEDBACK_TAG_LABELS[key]) return FEEDBACK_TAG_LABELS[key];
  if (/^[a-z0-9_:-]+$/i.test(key)) return "常规规则主题";
  return key;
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

function formatCompactTime(value?: string | null) {
  if (!value) return "未记录";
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

function firstSentenceExcerpt(text?: string | null, maxLen = 68): string {
  if (!text) return "";
  const cleaned = text.replace(/\s+/g, " ").trim();
  if (!cleaned) return "";
  const sentenceEnd = cleaned.search(/[。！？!?]/);
  const first = sentenceEnd > 0 && sentenceEnd < maxLen ? cleaned.slice(0, sentenceEnd + 1) : cleaned;
  return first.length > maxLen ? `${first.slice(0, maxLen)}…` : first;
}

function riskDotClass(level?: string) {
  if (level === "high") return "wbDot wbDot--high";
  if (level === "medium") return "wbDot wbDot--medium";
  return "wbDot wbDot--low";
}

function riskPillClass(level?: string) {
  if (level === "high") return "wbPill wbPill--danger";
  if (level === "medium") return "wbPill wbPill--warn";
  return "wbPill wbPill--teal";
}

export function FeedbackManagement() {
  const currentUser = getStoredAuthUser();
  const canOpenSupervision = ["supervisor", "admin"].includes(currentUser?.role || "");

  const [status, setStatus] = useState<LoadStatus>("loading");
  const [errorMessage, setErrorMessage] = useState("");
  const [feedback, setFeedback] = useState<FeedbackListItem[]>([]);
  const [totalMatched, setTotalMatched] = useState(0);
  const [counts, setCounts] = useState<FeedbackCounts>({
    total: 0,
    high_risk: 0,
    medium_risk: 0,
    low_risk: 0,
    uncomfortable_count: 0,
    fit_count: 0,
    evaluated_count: 0,
  });
  const [cards, setCards] = useState<TrainingCard[]>([]);
  const [diaryMap, setDiaryMap] = useState<Record<string, EmotionDiary>>({});
  const [evaluationByFeedbackId, setEvaluationByFeedbackId] = useState<Record<string, FeedbackEvaluation>>({});
  const [selectedId, setSelectedId] = useState("");
  const [riskFilter, setRiskFilter] = useState("");
  const [sceneFilter, setSceneFilter] = useState("");
  const [ratingFilter, setRatingFilter] = useState("");
  const [keyword, setKeyword] = useState("");
  const [loadingDiaryId, setLoadingDiaryId] = useState("");

  const cardTitleMap = useMemo(() => {
    const map = new Map<string, string>();
    cards.forEach((card) => {
      if (card.id && card.title) map.set(card.id, card.title);
    });
    return map;
  }, [cards]);

  async function loadFeedback(nextRisk = riskFilter) {
    setStatus("loading");
    setErrorMessage("");
    try {
      const [feedbackRes, cardsRes, diariesRes, evalQueueRes] = await Promise.all([
        api.listFeedbackResults({ risk_level: nextRisk || undefined, limit: 150 }),
        cards.length > 0
          ? Promise.resolve({ items: cards })
          : api.listCards().catch(() => ({ items: [] as TrainingCard[] })),
        Object.keys(diaryMap).length > 0
          ? Promise.resolve(null)
          : api.listDiaries({ scope: "all", limit: 200 }).catch(() => null),
        api.getResearchQueue("feedback_review", { page: 1, page_size: 100 }).catch(() => null),
      ]);

      if (cards.length === 0 && cardsRes.items.length > 0) {
        setCards(cardsRes.items);
      }
      if (diariesRes?.items?.length) {
        const nextDiaryMap: Record<string, EmotionDiary> = {};
        diariesRes.items.forEach((d) => {
          if (d.id) nextDiaryMap[d.id] = d;
        });
        setDiaryMap((prev) => ({ ...prev, ...nextDiaryMap }));
      }
      if (evalQueueRes?.items?.length) {
        const nextEval: Record<string, FeedbackEvaluation> = {};
        evalQueueRes.items.forEach((qItem) => {
          if (qItem.source_id && qItem.evaluation) {
            nextEval[qItem.source_id] = qItem.evaluation;
          }
        });
        setEvaluationByFeedbackId(nextEval);
      }

      setFeedback(feedbackRes.items);
      setTotalMatched(feedbackRes.total ?? feedbackRes.items.length);
      if (feedbackRes.counts) {
        setCounts({
          total: Number(feedbackRes.counts.total ?? feedbackRes.total ?? feedbackRes.items.length),
          high_risk: Number(feedbackRes.counts.high_risk ?? 0),
          medium_risk: Number(feedbackRes.counts.medium_risk ?? 0),
          low_risk: Number(feedbackRes.counts.low_risk ?? 0),
          uncomfortable_count: Number(feedbackRes.counts.uncomfortable_count ?? 0),
          fit_count: Number(feedbackRes.counts.fit_count ?? 0),
          evaluated_count: Number(feedbackRes.counts.evaluated_count ?? 0),
        });
      } else {
        setCounts((prev) => ({
          ...prev,
          total: nextRisk ? prev.total || feedbackRes.total : feedbackRes.total,
        }));
      }
      setSelectedId((prev) =>
        feedbackRes.items.some((item) => item.id === prev) ? prev : feedbackRes.items[0]?.id || "",
      );
      setStatus("success");
    } catch (error) {
      setStatus("error");
      setErrorMessage(formatSafeHomeError(error, "反馈记录读取失败，请确认当前账号权限。"));
    }
  }

  useEffect(() => {
    void loadFeedback(riskFilter);
  }, [riskFilter]);

  // Sequence number when the same diary generated multiple feedback records
  const diarySequenceMap = useMemo(() => {
    const grouped = new Map<string, FeedbackListItem[]>();
    feedback.forEach((item) => {
      if (!item.diary_id) return;
      const list = grouped.get(item.diary_id) || [];
      list.push(item);
      grouped.set(item.diary_id, list);
    });
    const seq = new Map<string, { index: number; total: number }>();
    grouped.forEach((list) => {
      if (list.length <= 1) return;
      const chronological = [...list].sort((a, b) => a.created_at.localeCompare(b.created_at));
      chronological.forEach((item, idx) => {
        seq.set(item.id, { index: idx + 1, total: list.length });
      });
    });
    return seq;
  }, [feedback]);

  const availableScenes = useMemo(() => {
    const scenes = new Set<string>();
    feedback.forEach((item) => {
      if (item.diary_scene) scenes.add(item.diary_scene);
    });
    return Array.from(scenes);
  }, [feedback]);

  const filteredFeedback = useMemo(() => {
    const q = keyword.trim().toLowerCase();
    return feedback.filter((item) => {
      if (sceneFilter && item.diary_scene !== sceneFilter) return false;
      const evaluation = evaluationByFeedbackId[item.id];
      if (ratingFilter === "uncomfortable" && evaluation !== "uncomfortable") {
        return false;
      }
      if (ratingFilter === "fit" && evaluation !== "matches" && evaluation !== "partly_matches") {
        return false;
      }
      if (ratingFilter === "none" && evaluation) return false;
      if (!q) return true;
      const diaryText = diaryMap[item.diary_id]?.event_description || "";
      const mappedTags = item.tags.map(mapTagLabel).join(" ");
      const hay = [
        item.participant_nickname,
        item.anonymous_id,
        item.diary_scene,
        diaryText,
        item.pattern_summary,
        item.supportive_feedback,
        item.trigger_summary,
        mappedTags,
      ]
        .join(" ")
        .toLowerCase();
      return hay.includes(q);
    });
  }, [feedback, sceneFilter, ratingFilter, keyword, evaluationByFeedbackId, diaryMap]);

  const selectedFeedback = useMemo(
    () => filteredFeedback.find((item) => item.id === selectedId) ?? filteredFeedback[0],
    [filteredFeedback, selectedId],
  );

  // Lazy-fetch linked diary if not present in the recent-200 cache
  useEffect(() => {
    const diaryId = selectedFeedback?.diary_id;
    if (!diaryId || diaryMap[diaryId] || loadingDiaryId === diaryId) return;
    let active = true;
    setLoadingDiaryId(diaryId);
    api
      .listDiaries({ scope: "all", id: diaryId, limit: 1 })
      .then((res) => {
        if (!active) return;
        const found = res.items?.[0];
        if (found) {
          setDiaryMap((prev) => ({ ...prev, [diaryId]: found }));
        }
      })
      .catch(() => {
        // Silent fallback when diary is outside direct scope.
      })
      .finally(() => {
        if (active) setLoadingDiaryId("");
      });
    return () => {
      active = false;
    };
  }, [selectedFeedback?.diary_id, diaryMap]);

  const linkedDiaries = useMemo(
    () => new Set(feedback.map((item) => item.diary_id).filter(Boolean)).size,
    [feedback],
  );

  const globalAttentionCount = counts.high_risk + counts.medium_risk;
  const fitRateText =
    counts.evaluated_count > 0
      ? `贴合率 ${Math.round((counts.fit_count / counts.evaluated_count) * 100)}%（已核对 ${counts.evaluated_count} 条）`
      : "暂未收到参与者核对评价";

  const hasActiveFilters = Boolean(riskFilter || sceneFilter || ratingFilter || keyword.trim());

  const selectedDiary = selectedFeedback ? diaryMap[selectedFeedback.diary_id] : undefined;
  const selectedEvaluation = selectedFeedback ? evaluationByFeedbackId[selectedFeedback.id] : undefined;

  return (
    <section className="dashboardShell recordWorkspacePage" aria-label="支持性反馈记录">
      <PageHeader className="dashboardHeader">
        <div>
          <h1>支持性反馈记录</h1>
          <p className="summary">查看系统生成的支持性反馈、关联情绪日记原文与参与者核对评价，并支持直达人工复核。</p>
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

      {status === "error" && errorMessage ? (
        <div className="wbToast wbToast--error" role="alert">
          <span>{errorMessage}</span>
        </div>
      ) : null}

      <div className="metricGrid" aria-label="反馈记录概况">
        <MetricCard
          label="反馈总数"
          value={counts.total}
          sublabel={counts.total > feedback.length ? `当前列表已加载最近 ${feedback.length} 条` : "后端全局实时统计"}
        />
        <MetricCard
          label="关联情绪记录"
          value={linkedDiaries}
          sublabel="当前列表中涉及的独立情绪日记"
        />
        <MetricCard
          label="需关注 / 高风险"
          value={globalAttentionCount}
          sublabel={`高风险 ${counts.high_risk} / 需关注 ${counts.medium_risk}`}
        />
        <MetricCard
          label="参与者标记不适"
          value={counts.uncomfortable_count}
          sublabel={fitRateText}
        />
      </div>

      <div className="wbToolbar" aria-label="反馈筛选工具栏">
        <div className="wbSegmented" role="group" aria-label="按关注等级筛选">
          {[
            { value: "", label: "全部", count: counts.total },
            { value: "low", label: "常规", count: counts.low_risk },
            { value: "medium", label: "需关注", count: counts.medium_risk },
            { value: "high", label: "高风险", count: counts.high_risk },
          ].map((opt) => (
            <button
              key={opt.value || "all"}
              type="button"
              aria-pressed={riskFilter === opt.value}
              className={`wbSegmentedBtn ${riskFilter === opt.value ? "isActive" : ""}`}
              onClick={() => setRiskFilter(opt.value)}
            >
              <span>{opt.label}</span>
              <span className="wbSegmentedCount">{opt.count}</span>
            </button>
          ))}
        </div>

        <select
          className="wbSelect"
          aria-label="按场景筛选"
          value={sceneFilter}
          onChange={(event) => setSceneFilter(event.target.value)}
        >
          <option value="">全部场景</option>
          {availableScenes.map((scene) => (
            <option key={scene} value={scene}>
              {scene}
            </option>
          ))}
        </select>

        <select
          className="wbSelect"
          aria-label="按参与者评价筛选"
          value={ratingFilter}
          onChange={(event) => setRatingFilter(event.target.value)}
        >
          <option value="">全部核对评价</option>
          <option value="uncomfortable">标记不舒服 / 需人工</option>
          <option value="fit">觉得贴合</option>
          <option value="none">暂未评价</option>
        </select>

        <div className="wbSearchBox">
          <input
            value={keyword}
            onChange={(event) => setKeyword(event.target.value)}
            placeholder="按场景、原文、参与者或反馈内容搜索"
            aria-label="关键词检索"
          />
          {keyword ? (
            <button
              type="button"
              className="wbSearchClear"
              aria-label="清空搜索词"
              onClick={() => setKeyword("")}
            >
              ×
            </button>
          ) : null}
        </div>

        {hasActiveFilters ? (
          <button
            type="button"
            className="wbGhostBtn"
            onClick={() => {
              setRiskFilter("");
              setSceneFilter("");
              setRatingFilter("");
              setKeyword("");
            }}
          >
            重置筛选
          </button>
        ) : null}
      </div>

      <div className="wbSplitLayout">
        <section className="wbPane" aria-label="反馈列表">
          <div className="wbPaneHeader">
            <h2>反馈列表</h2>
            <span className="countBadge wbTabular">
              显示 {filteredFeedback.length} / 总计 {totalMatched} 条
            </span>
          </div>

          {filteredFeedback.length === 0 ? (
            <div className="emptyState">
              {status === "loading" ? "正在读取反馈记录..." : "当前筛选条件下没有支持性反馈记录。"}
            </div>
          ) : (
            <>
              <div className="wbListScroll">
                {filteredFeedback.map((item) => {
                  const linked = diaryMap[item.diary_id];
                  const excerpt =
                    firstSentenceExcerpt(linked?.event_description) ||
                    firstSentenceExcerpt(item.trigger_summary) ||
                    firstSentenceExcerpt(item.pattern_summary) ||
                    "暂无关联日记摘录";
                  const seq = diarySequenceMap.get(item.id);
                  const evalCode = evaluationByFeedbackId[item.id];
                  const evalMeta = evalCode ? EVALUATION_META[evalCode] : null;
                  return (
                    <button
                      className={`wbListRow ${selectedFeedback?.id === item.id ? "isActive" : ""}`}
                      key={item.id}
                      type="button"
                      onClick={() => setSelectedId(item.id)}
                    >
                      <div className="wbListRowTop">
                        <span className="wbListRowTitle">
                          <span className={riskDotClass(item.risk_level)} aria-hidden="true" />
                          <span>{item.diary_scene || "情绪记录"}</span>
                          {seq ? (
                            <span className="wbPill wbPill--neutral">第 {seq.index}/{seq.total} 次</span>
                          ) : null}
                        </span>
                        {evalMeta ? (
                          <span className={evalMeta.pillClass}>{evalMeta.label}</span>
                        ) : (
                          <span className={riskPillClass(item.risk_level)}>{displayRisk(item.risk_level)}</span>
                        )}
                      </div>
                      <p className="wbListRowExcerpt">{excerpt}</p>
                      <div className="wbListRowMeta">
                        <span>{item.participant_nickname || item.anonymous_id}</span>
                        <span>{formatCompactTime(item.created_at)}</span>
                      </div>
                    </button>
                  );
                })}
              </div>
              {filteredFeedback.length > 4 ? (
                <p className="wbScrollHint wbTabular">共 {filteredFeedback.length} 条记录，可在列表内向下滚动查看全部</p>
              ) : null}
            </>
          )}
        </section>

        <section className="wbPane wbPaneSticky" aria-label="反馈详情">
          <div className="wbPaneHeader">
            <h2>反馈详情</h2>
            {selectedFeedback ? (
              <div className="wbPillGroup">
                <span className={riskPillClass(selectedFeedback.risk_level)}>
                  <span className={riskDotClass(selectedFeedback.risk_level)} aria-hidden="true" />
                  {displayRisk(selectedFeedback.risk_level)}
                </span>
                {selectedEvaluation ? (
                  <span className={EVALUATION_META[selectedEvaluation].pillClass}>
                    {EVALUATION_META[selectedEvaluation].label}
                  </span>
                ) : null}
              </div>
            ) : null}
          </div>

          {selectedFeedback ? (
            <div className="detailContent">
              <DetailSection title="反馈正文与建议">
                <DetailRow label="所属场景" value={selectedFeedback.diary_scene || "未记录"} />
                <div className="detailRow">
                  <span className="detailLabel">命中主题</span>
                  <span className="detailValue">
                    {selectedFeedback.tags.length > 0 ? (
                      <span className="wbPillGroup">
                        {selectedFeedback.tags.map((tag) => (
                          <span className="wbPill wbPill--teal" key={tag}>
                            {mapTagLabel(tag)}
                          </span>
                        ))}
                      </span>
                    ) : (
                      <span className="wbPill wbPill--neutral">通用温和承接</span>
                    )}
                  </span>
                </div>
                <DetailRow label="触发点摘要" value={selectedFeedback.trigger_summary} />
                <DetailRow label="互动模式" value={selectedFeedback.pattern_summary} />
                <DetailRow label="支持性反馈" value={selectedFeedback.supportive_feedback} />
                <DetailRow label="替代回应" value={selectedFeedback.alternative_response} />
                <div className="detailRow">
                  <span className="detailLabel">推荐训练卡</span>
                  <span className="detailValue">
                    {selectedFeedback.risk_level === "high" ? (
                      <span className="wbPill wbPill--danger">高关注记录已转入人工支持流程，不推送普通训练卡</span>
                    ) : selectedFeedback.recommended_card_ids?.length ? (
                      <span className="wbPillGroup">
                        {selectedFeedback.recommended_card_ids.map((id) => (
                          <span className="wbPill wbPill--teal" key={id}>
                            {cardTitleMap.get(id) || "训练卡练习"}
                          </span>
                        ))}
                      </span>
                    ) : (
                      <span className="wbPill wbPill--neutral">未匹配训练卡</span>
                    )}
                  </span>
                </div>
              </DetailSection>

              <DetailSection title="关联来源与核对评价">
                <DetailRow label="参与者" value={selectedFeedback.participant_nickname || selectedFeedback.anonymous_id} />
                <div className="detailRow">
                  <span className="detailLabel">匿名编号</span>
                  <span className="detailValue wbMono">{selectedFeedback.anonymous_id}</span>
                </div>
                <div className="detailRow">
                  <span className="detailLabel">生成时间</span>
                  <span className="detailValue wbTabular">{formatDateTime(selectedFeedback.created_at)}</span>
                </div>
                <div className="detailRow">
                  <span className="detailLabel">参与者核对评价</span>
                  <span className="detailValue">
                    {selectedEvaluation ? (
                      <span className={EVALUATION_META[selectedEvaluation].pillClass}>
                        {EVALUATION_META[selectedEvaluation].label}
                      </span>
                    ) : (
                      <span className="wbPill wbPill--neutral">暂未收到该条目的核对评价</span>
                    )}
                  </span>
                </div>
              </DetailSection>

              {selectedFeedback.diary_id ? (
                <details className="wbSourceDetails">
                  <summary>展开关联情绪日记原文预览</summary>
                  {selectedDiary ? (
                    <div style={{ display: "grid", gap: "6px", marginTop: "10px", fontSize: "14px", lineHeight: 1.65 }}>
                      <p style={{ margin: 0 }}>{selectedDiary.event_description || "未填写事件经过"}</p>
                      <div className="wbPillGroup">
                        <span className="wbPill wbPill--neutral">
                          家长情绪：{selectedDiary.parent_emotion}（强度 {selectedDiary.parent_emotion_intensity}）
                        </span>
                        {selectedDiary.child_emotion ? (
                          <span className="wbPill wbPill--neutral">孩子情绪：{selectedDiary.child_emotion}</span>
                        ) : null}
                      </div>
                      {selectedDiary.automatic_thought ? (
                        <p className="muted" style={{ margin: 0 }}>当时脑海念头：{selectedDiary.automatic_thought}</p>
                      ) : null}
                      {selectedDiary.behavior ? (
                        <p className="muted" style={{ margin: 0 }}>当时做法：{selectedDiary.behavior}</p>
                      ) : null}
                    </div>
                  ) : (
                    <p className="muted" style={{ margin: "8px 0 0" }}>
                      {loadingDiaryId === selectedFeedback.diary_id
                        ? "正在读取关联情绪日记..."
                        : "未能直接读取该条日记原文，可点击下方按钮跳转情绪记录页查看。"}
                    </p>
                  )}
                </details>
              ) : null}

              <div className="wbSoftBand" aria-label="跨页跟进动作">
                <strong className="wbDetailBlockTitle">跟进动作</strong>
                <p style={{ margin: 0, fontSize: "13.5px", color: "#50615a" }}>
                  {selectedFeedback.risk_level === "high"
                    ? "该记录已标记为高关注，请立即前往人工复核队列或督导工作台处置。"
                    : "可核对原始情绪日记上下文，必要时转入人工复核或结合推荐训练卡追踪后续练习。"}
                </p>
                <div className="wbToolbarGroup">
                  {selectedFeedback.diary_id ? (
                    <a
                      className="wbTonalBtn"
                      href={`/diaries?id=${encodeURIComponent(selectedFeedback.diary_id)}`}
                    >
                      查看原始情绪日记
                    </a>
                  ) : null}
                  <a className="secondaryButton" href="/reviews">
                    前往人工复核
                  </a>
                  {canOpenSupervision ? (
                    <a className="secondaryButton" href="/supervision">
                      前往督导工作台
                    </a>
                  ) : null}
                </div>
              </div>
            </div>
          ) : (
            <div className="emptyState">从左侧选择一条记录查看反馈正文、原文上下文与匹配训练卡。</div>
          )}
        </section>
      </div>
    </section>
  );
}

function MetricCard({ label, value, sublabel }: { label: string; value: number; sublabel?: string }) {
  return (
    <article className="metricCard">
      <span>{label}</span>
      <strong className="wbTabular">{value}</strong>
      {sublabel ? <span className="wbMetricSub">{sublabel}</span> : null}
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
