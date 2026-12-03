import { PageHeader, DetailSection } from "../components/WebUi";
import { useMemo, useState } from "react";

import assessmentTrainingMap from "../../../../content/assessment_training_map.json";
import diaryTrainingMap from "../../../../content/diary_training_map.json";
import feedbackRules from "../../../../content/feedback_rules.json";
import studentProfileRules from "../../../../content/student_profile_rules.json";
import trainingCardsContent from "../../../../content/training_cards.json";
import { displayRisk, displaySourceType, displayStatus } from "../utils/displayLabels";

type RiskLevel = "low" | "medium" | "high";
type RuleTab = "feedback" | "profile" | "assessmentTraining" | "diaryTraining";

interface FeedbackRule {
  id: string;
  label: string;
  explanation: string;
  supportive_feedback: string;
  recommended_card_ids: string[];
  risk_level: RiskLevel;
  version?: string;
  theory_source?: string;
  review_status?: string;
  enabled?: boolean;
  boundary_notice?: string;
}

interface FeedbackRulesContent {
  version: string;
  rules: FeedbackRule[];
  safety_notes: string[];
}

interface ProfileDimensionRule {
  key: string;
  label: string;
  level: string;
  summary: string;
}

interface StudentProfileRule {
  id: string;
  profile_code: string;
  profile_name: string;
  trigger?: {
    score_conditions?: Record<string, string>;
    confidence_min?: number;
    excluded_risk_levels?: string[];
  };
  dimensions: ProfileDimensionRule[];
  content?: {
    title?: string;
    explanation?: string;
    strength_note?: string;
    small_step?: string;
    boundary_notice?: string;
  };
  recommended_card_ids: string[];
  risk_level: RiskLevel;
  requires_review: boolean;
  enabled: boolean;
}

interface StudentProfileRulesContent {
  version: string;
  module: string;
  review_status: string;
  rules: StudentProfileRule[];
  safety_notes: string[];
}

interface TrainingMapRule {
  rule_id: string;
  source_type: "assessment" | "diary";
  trigger_condition: Record<string, unknown>;
  theme: string[];
  recommended_card_ids: string[];
  reason: string;
  today_suggestion: string;
  long_term_suggestion?: string;
  not_suitable_when: string;
  boundary_notice: string;
  review_status: string;
}

interface TrainingMapContent {
  version: string;
  boundary_notice: string;
  rules: TrainingMapRule[];
}

const rulesContent = feedbackRules as FeedbackRulesContent;
const profileRulesContent = studentProfileRules as StudentProfileRulesContent;
const assessmentTrainingContent = assessmentTrainingMap as TrainingMapContent;
const diaryTrainingContent = diaryTrainingMap as TrainingMapContent;
const trainingCardTitles = new Map(trainingCardsContent.cards.map((card) => [card.id, card.title]));

const CONDITION_KEY_LABELS: Record<string, string> = {
  feedback_rule_id: "反馈规则主题",
  risk_level: "关注等级",
  scene: "触发场景",
  worksheet_id: "对应量表",
  dimension: "维度",
  band: "得分区间",
};

function trainingCardNames(ids: string[]) {
  if (!ids.length) return "未配置";
  return ids.map((id) => trainingCardTitles.get(id) || "待核对训练卡").join("、");
}

function displayText(value?: string | number | null) {
  if (value === undefined || value === null || value === "") return "未填写";
  return String(value);
}

function riskLabel(value: RiskLevel) {
  const labels: Record<RiskLevel, string> = { low: "常规", medium: "需关注", high: "高风险" };
  return labels[value] ?? value;
}

function formatTriggerCondition(condition: Record<string, unknown>): string {
  const entries = Object.entries(condition || {}).filter(([, v]) => v !== null && v !== undefined && v !== "");
  if (!entries.length) return "通用匹配";
  return entries
    .map(([k, v]) => `${CONDITION_KEY_LABELS[k] || k}：${Array.isArray(v) ? v.join("、") : String(v)}`)
    .join("；");
}

function triggerSummary(rule: StudentProfileRule) {
  const conditions = Object.entries(rule.trigger?.score_conditions ?? {})
    .map(([key, value]) => `${key} ${value}`)
    .join("、");
  const confidence = rule.trigger?.confidence_min ? `置信度下限 ${rule.trigger.confidence_min}` : "";
  return [conditions, confidence].filter(Boolean).join("；") || "常规条件匹配";
}

export function RulesManagement() {
  const [activeTab, setActiveTab] = useState<RuleTab>("feedback");
  const [selectedId, setSelectedId] = useState<string | undefined>(rulesContent.rules[0]?.id);
  const [selectedProfileId, setSelectedProfileId] = useState<string | undefined>(profileRulesContent.rules[0]?.id);
  const [selectedAssessmentTrainingId, setSelectedAssessmentTrainingId] = useState<string | undefined>(
    assessmentTrainingContent.rules[0]?.rule_id,
  );
  const [selectedDiaryTrainingId, setSelectedDiaryTrainingId] = useState<string | undefined>(
    diaryTrainingContent.rules[0]?.rule_id,
  );

  const selectedRule = useMemo(
    () => rulesContent.rules.find((rule) => rule.id === selectedId) ?? rulesContent.rules[0],
    [selectedId],
  );
  const selectedProfileRule = useMemo(
    () => profileRulesContent.rules.find((rule) => rule.id === selectedProfileId) ?? profileRulesContent.rules[0],
    [selectedProfileId],
  );
  const selectedAssessmentTrainingRule = useMemo(
    () =>
      assessmentTrainingContent.rules.find((rule) => rule.rule_id === selectedAssessmentTrainingId) ??
      assessmentTrainingContent.rules[0],
    [selectedAssessmentTrainingId],
  );
  const selectedDiaryTrainingRule = useMemo(
    () =>
      diaryTrainingContent.rules.find((rule) => rule.rule_id === selectedDiaryTrainingId) ??
      diaryTrainingContent.rules[0],
    [selectedDiaryTrainingId],
  );

  const mediumOrHighRules = rulesContent.rules.filter((rule) => rule.risk_level !== "low");
  const recommendedCardIds = new Set(rulesContent.rules.flatMap((rule) => rule.recommended_card_ids));
  const enabledProfileRules = profileRulesContent.rules.filter((rule) => rule.enabled);
  const profileRecommendedCardIds = new Set(profileRulesContent.rules.flatMap((rule) => rule.recommended_card_ids));

  return (
    <section className="dashboardShell recordWorkspacePage" aria-label="规则配置查看">
      <PageHeader className="dashboardHeader">
        <div>
          <h1>反馈与推荐规则</h1>
          <p className="summary">查阅反馈触发规则、画像匹配规则以及测评与情绪记录对应的训练卡推荐逻辑。</p>
        </div>
        <div className="dashboardActions">
          <a className="secondaryButton" href="/dashboard">
            返回总览
          </a>
          <a className="primaryButton" href="/content/cards">
            查看训练卡
          </a>
        </div>
      </PageHeader>

      <div className="buttonRow" role="tablist" aria-label="规则分类">
        <button
          className={activeTab === "feedback" ? "primaryButton" : "secondaryButton"}
          type="button"
          onClick={() => setActiveTab("feedback")}
        >
          反馈规则（{rulesContent.rules.length}）
        </button>
        <button
          className={activeTab === "profile" ? "primaryButton" : "secondaryButton"}
          type="button"
          onClick={() => setActiveTab("profile")}
        >
          画像规则（{profileRulesContent.rules.length}）
        </button>
        <button
          className={activeTab === "assessmentTraining" ? "primaryButton" : "secondaryButton"}
          type="button"
          onClick={() => setActiveTab("assessmentTraining")}
        >
          测评推荐（{assessmentTrainingContent.rules.length}）
        </button>
        <button
          className={activeTab === "diaryTraining" ? "primaryButton" : "secondaryButton"}
          type="button"
          onClick={() => setActiveTab("diaryTraining")}
        >
          记录推荐（{diaryTrainingContent.rules.length}）
        </button>
      </div>

      <div className="metricGrid" aria-label="规则概况">
        {activeTab === "feedback" ? (
          <>
            <MetricCard label="反馈规则数" value={rulesContent.rules.length} />
            <MetricCard label="中高关注规则" value={mediumOrHighRules.length} />
            <MetricCard label="关联训练卡" value={recommendedCardIds.size} />
            <MetricCard label="安全说明条数" value={rulesContent.safety_notes.length} />
          </>
        ) : null}
        {activeTab === "profile" ? (
          <>
            <MetricCard label="画像规则数" value={profileRulesContent.rules.length} />
            <MetricCard label="已启用规则" value={enabledProfileRules.length} />
            <MetricCard label="关联训练卡" value={profileRecommendedCardIds.size} />
            <MetricCard label="规则状态" value={displayStatus(profileRulesContent.review_status)} />
          </>
        ) : null}
        {activeTab === "assessmentTraining" ? (
          <>
            <MetricCard label="测评推荐规则" value={assessmentTrainingContent.rules.length} />
            <MetricCard
              label="草稿规则"
              value={assessmentTrainingContent.rules.filter((rule) => rule.review_status === "draft").length}
            />
            <MetricCard
              label="关联训练卡"
              value={new Set(assessmentTrainingContent.rules.flatMap((rule) => rule.recommended_card_ids)).size}
            />
            <MetricCard label="规则版本" value={assessmentTrainingContent.version} />
          </>
        ) : null}
        {activeTab === "diaryTraining" ? (
          <>
            <MetricCard label="记录推荐规则" value={diaryTrainingContent.rules.length} />
            <MetricCard
              label="草稿规则"
              value={diaryTrainingContent.rules.filter((rule) => rule.review_status === "draft").length}
            />
            <MetricCard
              label="关联训练卡"
              value={new Set(diaryTrainingContent.rules.flatMap((rule) => rule.recommended_card_ids)).size}
            />
            <MetricCard label="规则版本" value={diaryTrainingContent.version} />
          </>
        ) : null}
      </div>

      {activeTab === "feedback" ? <FeedbackRulesView selectedRule={selectedRule} setSelectedId={setSelectedId} /> : null}
      {activeTab === "profile" ? (
        <ProfileRulesView
          selectedProfileRule={selectedProfileRule}
          selectedProfileId={selectedProfileId}
          setSelectedProfileId={setSelectedProfileId}
        />
      ) : null}
      {activeTab === "assessmentTraining" ? (
        <TrainingMapRulesView
          content={assessmentTrainingContent}
          selectedRule={selectedAssessmentTrainingRule}
          selectedRuleId={selectedAssessmentTrainingId}
          setSelectedRuleId={setSelectedAssessmentTrainingId}
          title="测评推荐规则"
        />
      ) : null}
      {activeTab === "diaryTraining" ? (
        <TrainingMapRulesView
          content={diaryTrainingContent}
          selectedRule={selectedDiaryTrainingRule}
          selectedRuleId={selectedDiaryTrainingId}
          setSelectedRuleId={setSelectedDiaryTrainingId}
          title="记录推荐规则"
        />
      ) : null}
    </section>
  );
}

function FeedbackRulesView({
  selectedRule,
  setSelectedId,
}: {
  selectedRule?: FeedbackRule;
  setSelectedId: (id: string) => void;
}) {
  return (
    <div className="dashboardGrid goalsGrid">
      <section className="listPanel" aria-label="反馈规则列表">
        <div className="sectionTitleRow">
          <h2>反馈规则列表</h2>
          <span className="countBadge">{rulesContent.rules.length} 条</span>
        </div>

        <div className="recordList">
          {rulesContent.rules.map((rule) => (
            <button
              className={`recordItem ${selectedRule?.id === rule.id ? "active" : ""}`}
              key={rule.id}
              type="button"
              onClick={() => setSelectedId(rule.id)}
            >
              <span className="recordScene">{rule.label}</span>
              <span className="recordDescription">{rule.explanation}</span>
              <span className="recordMeta">
                {displayRisk(rule.risk_level)} / {displayStatus(rule.review_status)} / 推荐 {rule.recommended_card_ids.length} 张卡
              </span>
            </button>
          ))}
        </div>
      </section>

      <section className="detailPanel" aria-label="反馈规则详情">
        <div className="sectionTitleRow">
          <h2>{selectedRule ? selectedRule.label : "反馈规则详情"}</h2>
          {selectedRule ? <span className="countBadge">{displayRisk(selectedRule.risk_level)}</span> : null}
        </div>

        {selectedRule ? (
          <div className="detailContent">
            <DetailSection title="规则正文与匹配">
              <DetailRow label="规则主题" value={selectedRule.label} />
              <DetailRow label="规则解释" value={selectedRule.explanation} />
              <DetailRow label="支持性反馈" value={selectedRule.supportive_feedback} />
              <DetailRow label="推荐训练卡" value={trainingCardNames(selectedRule.recommended_card_ids)} />
            </DetailSection>
            <DetailSection title="状态与依据">
              <DetailRow label="关注等级" value={riskLabel(selectedRule.risk_level)} />
              <DetailRow label="启用状态" value={selectedRule.enabled === false ? "停用" : "启用"} />
              <DetailRow label="审核状态" value={displayStatus(selectedRule.review_status)} />
              <DetailRow label="理论依据" value={selectedRule.theory_source} />
            </DetailSection>
            {rulesContent.safety_notes.length > 0 ? (
              <section className="guidanceBox" aria-label="安全要点">
                <h3>规则安全要点</h3>
                {rulesContent.safety_notes.map((note) => (
                  <p key={note}>{note}</p>
                ))}
              </section>
            ) : null}
          </div>
        ) : (
          <div className="emptyState">从左侧选择一条反馈规则查看详情。</div>
        )}
      </section>
    </div>
  );
}

function TrainingMapRulesView({
  content,
  selectedRule,
  selectedRuleId,
  setSelectedRuleId,
  title,
}: {
  content: TrainingMapContent;
  selectedRule?: TrainingMapRule;
  selectedRuleId?: string;
  setSelectedRuleId: (id: string) => void;
  title: string;
}) {
  return (
    <div className="dashboardGrid goalsGrid">
      <section className="listPanel" aria-label={`${title}列表`}>
        <div className="sectionTitleRow">
          <h2>{title}</h2>
          <span className="countBadge">{content.rules.length} 条</span>
        </div>

        <div className="recordList">
          {content.rules.map((rule) => (
            <button
              className={`recordItem ${selectedRuleId === rule.rule_id ? "active" : ""}`}
              key={rule.rule_id}
              type="button"
              onClick={() => setSelectedRuleId(rule.rule_id)}
            >
              <span className="recordScene">{rule.theme.join(" / ") || "推荐规则"}</span>
              <span className="recordDescription">{rule.reason}</span>
              <span className="recordMeta">
                {displaySourceType(rule.source_type)} / {displayStatus(rule.review_status)} / 推荐 {rule.recommended_card_ids.length} 张卡
              </span>
            </button>
          ))}
        </div>
      </section>

      <section className="detailPanel" aria-label={`${title}详情`}>
        <div className="sectionTitleRow">
          <h2>{selectedRule ? selectedRule.theme.join(" / ") : "推荐规则详情"}</h2>
          {selectedRule ? <span className="countBadge">{displayStatus(selectedRule.review_status)}</span> : null}
        </div>

        {selectedRule ? (
          <div className="detailContent">
            <DetailSection title="匹配条件与推荐">
              <DetailRow label="匹配条件" value={formatTriggerCondition(selectedRule.trigger_condition)} />
              <DetailRow label="主题标签" value={selectedRule.theme.join("、")} />
              <DetailRow label="推荐训练卡" value={trainingCardNames(selectedRule.recommended_card_ids)} />
              <DetailRow label="推荐理由" value={selectedRule.reason} />
              <DetailRow label="今日建议" value={selectedRule.today_suggestion} />
              <DetailRow label="长期建议" value={selectedRule.long_term_suggestion || "按单次情绪场景推送"} />
            </DetailSection>
            <DetailSection title="适用范围与来源">
              <DetailRow label="不适用情形" value={selectedRule.not_suitable_when} />
              <DetailRow label="规则来源" value={displaySourceType(selectedRule.source_type)} />
              <DetailRow label="审核状态" value={displayStatus(selectedRule.review_status)} />
            </DetailSection>
          </div>
        ) : (
          <div className="emptyState">从左侧选择一条推荐规则查看详情。</div>
        )}
      </section>
    </div>
  );
}

function ProfileRulesView({
  selectedProfileRule,
  selectedProfileId,
  setSelectedProfileId,
}: {
  selectedProfileRule?: StudentProfileRule;
  selectedProfileId?: string;
  setSelectedProfileId: (id: string) => void;
}) {
  return (
    <div className="dashboardGrid goalsGrid">
      <section className="listPanel" aria-label="画像规则列表">
        <div className="sectionTitleRow">
          <h2>画像规则列表</h2>
          <span className="countBadge">{profileRulesContent.rules.length} 条</span>
        </div>

        <div className="recordList">
          {profileRulesContent.rules.map((rule) => (
            <button
              className={`recordItem ${selectedProfileId === rule.id ? "active" : ""}`}
              key={rule.id}
              type="button"
              onClick={() => setSelectedProfileId(rule.id)}
            >
              <span className="recordScene">{rule.profile_name}</span>
              <span className="recordDescription">{rule.content?.explanation || "暂无说明"}</span>
              <span className="recordMeta">
                {rule.enabled ? "已启用" : "已停用"} / 推荐 {rule.recommended_card_ids.length} 张卡
              </span>
            </button>
          ))}
        </div>
      </section>

      <section className="detailPanel" aria-label="画像规则详情">
        <div className="sectionTitleRow">
          <h2>{selectedProfileRule ? selectedProfileRule.profile_name : "画像规则详情"}</h2>
          {selectedProfileRule ? <span className="countBadge">{selectedProfileRule.enabled ? "已启用" : "已停用"}</span> : null}
        </div>

        {selectedProfileRule ? (
          <div className="detailContent">
            <DetailSection title="规则与配套">
              <DetailRow label="画像名称" value={selectedProfileRule.profile_name} />
              <DetailRow label="触发摘要" value={triggerSummary(selectedProfileRule)} />
              <DetailRow label="推荐训练卡" value={trainingCardNames(selectedProfileRule.recommended_card_ids)} />
              <DetailRow label="关注等级" value={riskLabel(selectedProfileRule.risk_level)} />
              <DetailRow label="需人工复核" value={selectedProfileRule.requires_review ? "是" : "否"} />
            </DetailSection>

            <section className="guidanceBox" aria-label="画像维度">
              <h3>维度摘要</h3>
              {selectedProfileRule.dimensions.map((dimension) => (
                <p key={dimension.key}>
                  <strong>{dimension.label}</strong>：{dimension.summary}（{dimension.level}）
                </p>
              ))}
            </section>
          </div>
        ) : (
          <div className="emptyState">从左侧选择一条画像规则查看详情。</div>
        )}
      </section>
    </div>
  );
}

function MetricCard({ label, value }: { label: string; value: number | string }) {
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
