import { PageHeader, DetailSection } from "../components/WebUi";
import { useMemo, useState } from "react";

import trainingCardsContent from "../../../../content/training_cards.json";
import type { TrainingCard } from "../../../../shared/types/api";
import { displayGovernance, displayReleasePolicy, displayStatus } from "../utils/displayLabels";

type ExtendedTrainingCard = TrainingCard & {
  anchor_15s?: string;
  if_then?: string;
  hot_phrase?: string;
  calm_phrase?: string;
  plan_b?: string;
  age_bands?: string[];
  suitable_scene?: string;
};

const contentCards = trainingCardsContent.cards as ExtendedTrainingCard[];

const CARD_TYPE_LABELS: Record<string, string> = {
  emotion_awareness: "情绪觉察",
  behavior_substitution: "行为替代",
  communication: "亲子沟通",
  parent_self_care: "家长自我照顾",
  cognitive_reframing: "认知松动",
  boundary_setting: "温和设限",
  repair: "冲突修复",
  perfectionism: "松动完美",
};

const SAFETY_LEVEL_LABELS: Record<string, string> = {
  standard: "常规自助",
  caution: "谨慎使用",
  high_risk_excluded: "高风险不推送",
};

function displayText(value?: string | number | boolean | null) {
  if (value === undefined || value === null || value === "") return "未填写";
  if (typeof value === "boolean") return value ? "已启用" : "已停用";
  return String(value);
}

function typeLabel(value?: string) {
  return CARD_TYPE_LABELS[value || ""] || value || "通用练习";
}

function safetyLabel(value?: string) {
  return SAFETY_LEVEL_LABELS[value || ""] || value || "常规自助";
}

export function CardsManagement() {
  const [selectedId, setSelectedId] = useState<string>(contentCards[0]?.id || "");
  const [statusFilter, setStatusFilter] = useState<"" | "enabled" | "disabled">("");
  const [keyword, setKeyword] = useState("");

  const filteredCards = useMemo(() => {
    const q = keyword.trim().toLowerCase();
    return contentCards.filter((card) => {
      if (statusFilter === "enabled" && !card.enabled) return false;
      if (statusFilter === "disabled" && card.enabled) return false;
      if (!q) return true;
      return `${card.title} ${card.purpose} ${card.suitable_scene || ""} ${(card.suitable_for || []).join(" ")}`
        .toLowerCase()
        .includes(q);
    });
  }, [statusFilter, keyword]);

  const selectedCard = useMemo(
    () => filteredCards.find((card) => card.id === selectedId) ?? filteredCards[0],
    [filteredCards, selectedId],
  );

  const enabledCards = contentCards.filter((card) => card.enabled);
  const clinicalEnhancedCount = contentCards.filter((card) => Boolean(card.anchor_15s)).length;
  const cardTypes = new Set(contentCards.map((card) => card.type));

  return (
    <section className="dashboardShell recordWorkspacePage" aria-label="训练卡管理">
      <PageHeader className="dashboardHeader">
        <div>
          <h1>训练卡管理</h1>
          <p className="summary">检视全部 {contentCards.length} 张训练卡的 15 秒锚点、温度分流话术、现实退路、停止规则与审核状态。</p>
        </div>
        <div className="dashboardActions">
          <a className="secondaryButton" href="/dashboard">
            返回总览
          </a>
          <a className="secondaryButton" href="/content/rules">
            查看匹配规则
          </a>
        </div>
      </PageHeader>

      <div className="metricGrid" aria-label="训练卡概况">
        <MetricCard label="训练卡总数" value={contentCards.length} />
        <MetricCard label="已启用" value={enabledCards.length} />
        <MetricCard label="含新版临床结构" value={clinicalEnhancedCount} />
        <MetricCard label="练习类别" value={cardTypes.size} />
      </div>

      <div className="privacyReviewToolbar" aria-label="筛选训练卡">
        <label>
          启用状态
          <select value={statusFilter} onChange={(event) => setStatusFilter(event.target.value as "" | "enabled" | "disabled")}>
            <option value="">全部卡片</option>
            <option value="enabled">仅看已启用</option>
            <option value="disabled">仅看已停用</option>
          </select>
        </label>
        <label>
          关键词检索
          <input
            value={keyword}
            onChange={(event) => setKeyword(event.target.value)}
            placeholder="输入卡片名称、场景或关键词"
          />
        </label>
      </div>

      <div className="dashboardGrid goalsGrid">
        <section className="listPanel" aria-label="训练卡列表">
          <div className="sectionTitleRow">
            <h2>训练卡目录</h2>
            <span className="countBadge">{filteredCards.length} 张</span>
          </div>

          {filteredCards.length === 0 ? (
            <div className="emptyState">当前筛选条件下没有匹配的训练卡。</div>
          ) : (
            <div className="recordList">
              {filteredCards.map((card) => (
                <button
                  className={`recordItem ${selectedCard?.id === card.id ? "active" : ""}`}
                  key={card.id}
                  type="button"
                  onClick={() => setSelectedId(card.id)}
                >
                  <span className="recordScene">{card.title}</span>
                  <span className="recordDescription">{card.purpose}</span>
                  <span className="recordMeta">
                    {card.enabled ? "已启用" : "已停用"} / {displayStatus(card.review_status)} / {card.duration_minutes} 分钟
                  </span>
                </button>
              ))}
            </div>
          )}
        </section>

        <section className="detailPanel" aria-label="训练卡详情">
          <div className="sectionTitleRow">
            <h2>{selectedCard ? selectedCard.title : "训练卡详情"}</h2>
            {selectedCard ? <span className="countBadge">{displayStatus(selectedCard.review_status)}</span> : null}
          </div>

          {selectedCard ? (
            <div className="detailContent">
              <DetailSection title="临床核心结构与话术">
                {selectedCard.anchor_15s ? <DetailRow label="15 秒即时锚点" value={selectedCard.anchor_15s} /> : null}
                {selectedCard.if_then ? <DetailRow label="执行意图" value={selectedCard.if_then} /> : null}
                {selectedCard.hot_phrase ? <DetailRow label="高热止损句" value={selectedCard.hot_phrase} /> : null}
                {selectedCard.calm_phrase ? <DetailRow label="降温后温和句" value={selectedCard.calm_phrase} /> : null}
                {selectedCard.plan_b ? <DetailRow label="现实退路" value={selectedCard.plan_b} /> : null}
                {selectedCard.age_bands?.length ? <DetailRow label="适用学段" value={selectedCard.age_bands.join("、")} /> : null}
              </DetailSection>

              <DetailSection title="练习步骤与复盘">
                <DetailRow label="卡片类别" value={typeLabel(selectedCard.type)} />
                <DetailRow label="练习目的" value={selectedCard.purpose} />
                <DetailRow label="预计时长" value={`${selectedCard.duration_minutes} 分钟`} />
                <DetailRow label="适合场景" value={(selectedCard.suitable_for || []).join("、")} />
                <DetailRow label="练习步骤" value={selectedCard.steps.map((step, index) => `${index + 1}. ${step}`).join("\n")} />
                <DetailRow
                  label="复盘提问"
                  value={(selectedCard.reflection_questions || []).map((question, index) => `${index + 1}. ${question}`).join("\n")}
                />
                <DetailRow label="示例话术" value={selectedCard.example} />
              </DetailSection>

              <DetailSection title="停止规则与安全范围">
                <DetailRow label="安全级别" value={safetyLabel(selectedCard.safety_level)} />
                <DetailRow label="不适用场景" value={(selectedCard.not_suitable_for || []).join("、")} />
                <DetailRow label="停止规则" value={(selectedCard.stop_rules || []).join("\n")} />
              </DetailSection>

              <DetailSection title="剂量、理论与审核">
                <DetailRow label="启用状态" value={selectedCard.enabled} />
                <DetailRow label="投放策略" value={displayReleasePolicy(selectedCard.release_policy)} />
                <DetailRow label="建议频率" value={selectedCard.minimum_dose?.suggested_frequency} />
                <DetailRow
                  label="初始周期"
                  value={selectedCard.minimum_dose ? `${selectedCard.minimum_dose.initial_cycle_days} 天` : undefined}
                />
                <DetailRow label="完成标准" value={selectedCard.completion_criteria} />
                <DetailRow label="理论依据" value={selectedCard.theory_source} />
                <DetailRow label="治理审核" value={displayGovernance(selectedCard.governance_review_status)} />
                <DetailRow label="审核记录" value={selectedCard.reviewer_note} />
              </DetailSection>
            </div>
          ) : (
            <div className="emptyState">从左侧选择一张训练卡查看完整结构。</div>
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

function DetailRow({ label, value }: { label: string; value?: string | number | boolean | null }) {
  return (
    <div className="detailRow">
      <span className="detailLabel">{label}</span>
      <span className="detailValue">{displayText(value)}</span>
    </div>
  );
}
