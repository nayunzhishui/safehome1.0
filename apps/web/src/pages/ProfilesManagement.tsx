import { PageHeader, DetailSection } from "../components/WebUi";
import { useEffect, useMemo, useState } from "react";

import { formatSafeHomeError, safeHomeApi as api } from "../services/safehomeApi";
import type { ProfileDimension, StudentProfileRecord, TrainingCard } from "../../../../shared/types/api";

function parseJson<T>(value: string | null | undefined, fallback: T): T {
  if (!value) return fallback;
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}

function formatConfidence(value?: number | null): string {
  if (value === undefined || value === null || Number.isNaN(Number(value))) return "未计算";
  return `${Math.round(Number(value) * 100)}%`;
}

function riskText(level?: string): string {
  if (level === "high") return "高风险";
  if (level === "medium") return "需关注";
  return "常规";
}

function reviewStatusText(status?: string | null): string {
  if (status === "in_progress") return "复核中";
  if (status === "reviewed") return "已复核";
  if (status === "escalated") return "已升级";
  if (status === "closed") return "已关闭";
  return "待复核";
}

function formatTime(value?: string | null) {
  if (!value) return "未记录";
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? value
    : date.toLocaleString("zh-CN", {
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
      });
}

export function ProfilesManagement() {
  const [items, setItems] = useState<StudentProfileRecord[]>([]);
  const [cards, setCards] = useState<TrainingCard[]>([]);
  const [selectedId, setSelectedId] = useState("");
  const [selectedDetail, setSelectedDetail] = useState<StudentProfileRecord | null>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [message, setMessage] = useState("正在读取学生画像结果...");

  const cardTitleById = useMemo(() => new Map(cards.map((card) => [card.id, card.title])), [cards]);

  const pathProfileId = useMemo(() => {
    const match = window.location.pathname.match(/^\/profiles\/([^/]+)$/);
    return match ? decodeURIComponent(match[1]) : "";
  }, []);

  const selected = useMemo(
    () => selectedDetail ?? items.find((item) => item.id === selectedId) ?? items[0] ?? null,
    [items, selectedDetail, selectedId],
  );
  const reviewCount = items.filter((item) => item.requires_review).length;
  const highRiskCount = items.filter((item) => item.risk_level === "high").length;

  async function loadProfiles() {
    setStatus("loading");
    setMessage("正在读取学生画像结果...");
    try {
      const [result, cardsRes] = await Promise.all([
        api.listProfileResults({ limit: 100 }),
        api.listCards().catch(() => ({ items: [] as TrainingCard[] })),
      ]);
      const profiles = result.items || [];
      setItems(profiles);
      setCards(cardsRes.items || []);
      const selectedProfile = profiles.find((item) => item.id === pathProfileId) ?? profiles[0];
      setSelectedId(selectedProfile?.id ?? "");
      setStatus("ready");
      setMessage(profiles.length ? `已读取 ${profiles.length} 份学生画像结果。` : "暂无学生画像结果。");
    } catch (error) {
      setStatus("error");
      setMessage(formatSafeHomeError(error, "学生画像结果读取失败，请确认当前账号权限。"));
    }
  }

  useEffect(() => {
    void loadProfiles();
  }, [pathProfileId]);

  useEffect(() => {
    async function loadDetail() {
      if (!selectedId) {
        setSelectedDetail(null);
        return;
      }
      try {
        const detail = await api.getProfileResult(selectedId);
        setSelectedDetail(detail);
      } catch {
        setSelectedDetail(null);
      }
    }
    void loadDetail();
  }, [selectedId]);

  function selectProfile(id: string) {
    setSelectedId(id);
    setSelectedDetail(null);
    window.history.pushState(null, "", `/profiles/${encodeURIComponent(id)}`);
  }

  const dimensions = parseJson<ProfileDimension[]>(selected?.dimensions_json, []);
  const recommendedCardIds = parseJson<string[]>(selected?.recommended_task_ids_json, []);

  function renderRecommendedCards(profile: StudentProfileRecord | null): string {
    if (!profile) return "暂无";
    if (profile.risk_level === "high") return "高关注记录不推送常规训练卡，请优先人工跟进。";
    if (profile.requires_review && recommendedCardIds.length === 0) return "待人工复核后确认训练建议。";
    if (recommendedCardIds.length === 0) return "暂无";
    return recommendedCardIds.map((id) => cardTitleById.get(id) || "支持性练习卡").join("、");
  }

  return (
    <div className="adminPage profileManagementPage">
      <PageHeader className="dashboardHero">
        <div>
          <h1>{pathProfileId ? "学生画像详情" : "学生画像管理"}</h1>
          <p className="summary">查看阶段性测评画像的维度观察、模型置信度、匹配训练卡与人工复核进度。</p>
        </div>
        <div className="dashboardActions">
          <a className="secondaryButton" href="/dashboard">
            返回总览
          </a>
          <a className="secondaryButton" href="/reviews">
            进入人工复核
          </a>
          <button className="primaryButton" type="button" onClick={() => void loadProfiles()} disabled={status === "loading"}>
            {status === "loading" ? "同步中..." : "刷新列表"}
          </button>
        </div>
      </PageHeader>

      {status === "error" ? <div className="status error">{message}</div> : null}

      <section className="metricGrid" aria-label="画像概况">
        <div className="metricCard">
          <span>画像总数</span>
          <strong>{items.length}</strong>
        </div>
        <div className="metricCard">
          <span>待人工关注</span>
          <strong>{reviewCount}</strong>
        </div>
        <div className="metricCard">
          <span>高风险提示</span>
          <strong>{highRiskCount}</strong>
        </div>
      </section>

      <section className="dashboardGrid twoColumn">
        <div className="panel">
          <div className="sectionHeader">
            <div>
              <h2>画像记录</h2>
              <p>列表按去标识化匿名编号展示。</p>
            </div>
            <span className="countBadge">{items.length} 条</span>
          </div>

          {items.length === 0 ? (
            <div className="emptyState">{status === "loading" ? "正在读取画像..." : "当前还没有学生画像记录。"}</div>
          ) : (
            <div className="recordList">
              {items.map((item) => (
                <button
                  className={`recordItem ${selected?.id === item.id ? "active" : ""}`}
                  key={item.id}
                  type="button"
                  onClick={() => selectProfile(item.id)}
                >
                  <strong>{item.profile_name || "未命名画像"}</strong>
                  <span>
                    {item.anonymous_id} / 置信度 {formatConfidence(item.confidence)} / {riskText(item.risk_level)}
                  </span>
                  <small>{formatTime(item.created_at)}</small>
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="panel">
          <div className="sectionHeader">
            <div>
              <h2>画像详情</h2>
              <p>核对维度观察与人工复核意见。</p>
            </div>
            {selected?.requires_review ? (
              <a className="secondaryButton" href="/reviews">
                去人工复核
              </a>
            ) : null}
          </div>

          {selected ? (
            <div className="detailStack">
              <DetailSection title="画像与支持线索">
                <div className="detailRow">
                  <span>画像名称</span>
                  <strong>{selected.profile_name || "未命名画像"}</strong>
                </div>
                <div className="detailRow">
                  <span>模型置信度</span>
                  <strong>{formatConfidence(selected.confidence)}</strong>
                </div>
                <div className="detailRow">
                  <span>推荐训练卡</span>
                  <strong>{renderRecommendedCards(selected)}</strong>
                </div>
              </DetailSection>

              <DetailSection title="风险与复核状态">
                <div className="detailRow">
                  <span>关注等级</span>
                  <strong>{riskText(selected.risk_level)}</strong>
                </div>
                <div className="detailRow">
                  <span>是否需人工复核</span>
                  <strong>{selected.requires_review ? "需要" : "暂不需要"}</strong>
                </div>
                <div className="detailRow">
                  <span>复核进度</span>
                  <strong>{reviewStatusText(selected.latest_review?.review_status)}</strong>
                </div>
                <div className="detailRow">
                  <span>匿名编号</span>
                  <strong>{selected.anonymous_id}</strong>
                </div>
                <div className="detailRow">
                  <span>生成时间</span>
                  <strong>{formatTime(selected.created_at)}</strong>
                </div>
              </DetailSection>

              <div className="detailBlock">
                <h3>维度观察</h3>
                {dimensions.length ? (
                  dimensions.map((dimension) => (
                    <p key={dimension.key || dimension.label}>
                      <strong>{dimension.label}</strong>：{dimension.summary}（{dimension.level}）
                    </p>
                  ))
                ) : (
                  <p>暂无维度摘要。</p>
                )}
              </div>

              <div className="detailBlock">
                <h3>人工复核摘要</h3>
                {selected.latest_review ? (
                  <>
                    <p>
                      <strong>结论：</strong>
                      {selected.latest_review.review_decision || "暂无"}
                    </p>
                    <p>
                      <strong>处置：</strong>
                      {selected.latest_review.action_summary || "暂无"}
                    </p>
                    <p>
                      <strong>备注：</strong>
                      {selected.latest_review.note || "暂无"}
                    </p>
                  </>
                ) : (
                  <p>尚未录入人工复核结论。</p>
                )}
              </div>
            </div>
          ) : (
            <div className="emptyState">从左侧选择一条画像查看详情。</div>
          )}
        </div>
      </section>
    </div>
  );
}
