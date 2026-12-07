import { PageHeader } from "../components/WebUi";
import { useEffect, useMemo, useState } from "react";

import trainingCardsContent from "../../../../content/training_cards.json";
import type {
  ContentGovernanceInventoryItem,
  ContentGovernanceVersion,
  TrainingCard,
} from "../../../../shared/types/api";
import { AppLink, useLocationState } from "../router";
import { governanceApi } from "../services/domainApi";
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

type SafetyFilter = "all" | "standard" | "controlled";
type GovernanceFilter = "" | "production_approved" | "pending_clinical_review" | "governed" | "ungoverned";
type CardDetailTab = "clinical" | "safety" | "governance";

interface ToastState {
  tone: "success" | "error" | "info";
  text: string;
}

const contentCards = trainingCardsContent.cards as ExtendedTrainingCard[];

// Complete 41/41 Chinese map covering every card.type key in content/training_cards.json
const CARD_TYPE_LABELS: Record<string, string> = {
  attribution_retraining: "归因再训练",
  behavior_activation: "行为激活",
  behavior_agreement: "行为约定",
  behavior_substitution: "行为替代",
  body_awareness: "身体觉察",
  cbt: "认知行为练习",
  co_practice: "亲子共同练习",
  cognitive_flexibility: "认知灵活性",
  curiosity: "好奇探索",
  emotion_awareness: "情绪觉察",
  emotion_expression: "情绪表达",
  emotion_regulation: "情绪调节",
  environmental_support: "环境支持",
  executive_function_support: "执行功能支持",
  expressive_task: "表达性练习",
  health_behavior: "健康行为",
  mentalizing: "心智化与换位理解",
  mindfulness: "正念觉知",
  motivation: "动机激发",
  nonjudgmental_response: "非评判回应",
  parent_child_communication: "亲子沟通",
  parent_perfectionism: "松动养育完美主义",
  parent_reflection: "家长反思",
  parent_self_care: "家长自我照顾",
  parent_support: "家长支持",
  parent_up: "家长跨诊断情绪练习",
  positive_cognition: "积极认知建构",
  psychological_flexibility: "心理灵活性",
  relationship_growth: "关系成长",
  relationship_repair: "冲突与关系修复",
  resilience: "心理韧性",
  routine_transition: "作息与过渡安排",
  self_support: "自我支持",
  social_support: "社会支持连结",
  strengths_use: "优势运用",
  stress_management: "压力管理",
  student_cbt: "学生认知行为练习",
  student_self_support: "学生自我支持",
  student_support: "学生支持",
  values_action: "价值导向行动",
  worry_management: "担忧管理",
};

const SAFETY_LEVEL_LABELS: Record<string, { label: string; tone: "teal" | "warn" | "danger" }> = {
  standard: { label: "常规安全", tone: "teal" },
  controlled: { label: "受控分级", tone: "warn" },
  caution: { label: "谨慎使用", tone: "warn" },
  high_risk_excluded: { label: "高风险不推送", tone: "danger" },
};

function typeLabel(value?: string) {
  return CARD_TYPE_LABELS[value || ""] || "通用支持练习";
}

function safetyMeta(value?: string) {
  return SAFETY_LEVEL_LABELS[value || ""] || { label: "常规安全", tone: "teal" as const };
}

function reviewPillClass(status?: string) {
  if (status === "production_approved" || status === "approved" || status === "published") {
    return "wbPill wbPill--teal";
  }
  if (status === "pending_clinical_review" || status === "pending_review" || status === "draft") {
    return "wbPill wbPill--warn";
  }
  if (status === "rejected" || status === "disabled") {
    return "wbPill wbPill--danger";
  }
  return "wbPill wbPill--neutral";
}

function escapeCsvCell(value: string | number | boolean | undefined | null): string {
  const text = String(value ?? "");
  if (/[",\r\n]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
  return text;
}

function downloadCsv(filename: string, headers: string[], rows: Array<Array<string | number | boolean | undefined | null>>) {
  const lines = [headers.map(escapeCsvCell).join(","), ...rows.map((row) => row.map(escapeCsvCell).join(","))];
  const blob = new Blob(["\uFEFF" + lines.join("\r\n")], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fallback
  }
  try {
    const area = document.createElement("textarea");
    area.value = text;
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(area);
    return ok;
  } catch {
    return false;
  }
}

export function CardsManagement() {
  const location = useLocationState();
  const [selectedId, setSelectedId] = useState<string>(contentCards[0]?.id || "");
  const [safetyFilter, setSafetyFilter] = useState<SafetyFilter>("all");
  const [categoryFilter, setCategoryFilter] = useState<string>("");
  const [governanceFilter, setGovernanceFilter] = useState<GovernanceFilter>("");
  const [keyword, setKeyword] = useState("");
  const [detailTab, setDetailTab] = useState<CardDetailTab>("clinical");
  const [toast, setToast] = useState<ToastState | null>(null);
  const [liveVersions, setLiveVersions] = useState<Record<string, ContentGovernanceVersion>>({});
  const [liveInventory, setLiveInventory] = useState<Record<string, ContentGovernanceInventoryItem>>({});

  const deepLinkCard = useMemo(() => {
    const params = new URLSearchParams(location.search);
    return (params.get("card") || "").trim();
  }, [location.search]);

  useEffect(() => {
    if (!deepLinkCard) return;
    const matched = contentCards.find((card) => card.id === deepLinkCard);
    if (matched) {
      setSafetyFilter("all");
      setCategoryFilter("");
      setGovernanceFilter("");
      setKeyword("");
      setSelectedId(matched.id);
    }
  }, [deepLinkCard]);

  useEffect(() => {
    let active = true;
    Promise.allSettled([
      governanceApi.listContentGovernanceVersions({ content_type: "training_card" }),
      governanceApi.getContentGovernanceInventory({ content_type: "training_card" }),
    ]).then(([versionsRes, inventoryRes]) => {
      if (!active) return;
      if (versionsRes.status === "fulfilled") {
        const map: Record<string, ContentGovernanceVersion> = {};
        for (const item of versionsRes.value.items || []) {
          if (!map[item.item_id]) map[item.item_id] = item;
        }
        setLiveVersions(map);
      }
      if (inventoryRes.status === "fulfilled") {
        const invMap: Record<string, ContentGovernanceInventoryItem> = {};
        for (const item of inventoryRes.value.items || []) {
          invMap[item.item_id] = item;
        }
        setLiveInventory(invMap);
      }
    });
    return () => {
      active = false;
    };
  }, []);

  const categoryEntries = useMemo(() => {
    const counts = new Map<string, number>();
    for (const card of contentCards) {
      counts.set(card.type, (counts.get(card.type) || 0) + 1);
    }
    return Array.from(counts.entries()).sort((a, b) => b[1] - a[1] || typeLabel(a[0]).localeCompare(typeLabel(b[0]), "zh-CN"));
  }, []);

  const stats = useMemo(() => {
    const standard = contentCards.filter((c) => (c.safety_level || "standard") === "standard").length;
    const controlled = contentCards.filter((c) => c.safety_level === "controlled").length;
    const approved = contentCards.filter((c) => c.review_status === "production_approved").length;
    const pendingClinical = contentCards.filter((c) => c.review_status === "pending_clinical_review").length;
    return { standard, controlled, approved, pendingClinical };
  }, []);

  const filteredCards = useMemo(() => {
    const q = keyword.trim().toLowerCase();
    return contentCards.filter((card) => {
      if (safetyFilter !== "all" && (card.safety_level || "standard") !== safetyFilter) return false;
      if (categoryFilter && card.type !== categoryFilter) return false;
      const hasGoverned = Boolean(liveVersions[card.id] || liveInventory[card.id]?.governed_version);
      if (governanceFilter === "production_approved" && card.review_status !== "production_approved") return false;
      if (governanceFilter === "pending_clinical_review" && card.review_status !== "pending_clinical_review") {
        return false;
      }
      if (governanceFilter === "governed" && !hasGoverned) return false;
      if (governanceFilter === "ungoverned" && hasGoverned) return false;
      if (!q) return true;
      const hay = [
        card.id,
        card.title,
        typeLabel(card.type),
        card.type,
        card.purpose,
        card.suitable_scene || "",
        (card.suitable_for || []).join(" "),
        card.anchor_15s || "",
        card.hot_phrase || "",
        card.calm_phrase || "",
        card.plan_b || "",
      ]
        .join(" ")
        .toLowerCase();
      return hay.includes(q);
    });
  }, [safetyFilter, categoryFilter, governanceFilter, keyword, liveVersions, liveInventory]);

  const selectedCard = useMemo(
    () => filteredCards.find((card) => card.id === selectedId) ?? filteredCards[0],
    [filteredCards, selectedId],
  );

  const selectedLiveGov = selectedCard
    ? liveVersions[selectedCard.id] || liveInventory[selectedCard.id]?.governed_version
    : null;

  const hasDistinctExample = useMemo(() => {
    if (!selectedCard?.example?.trim()) return false;
    const exampleNorm = selectedCard.example.trim();
    if (selectedCard.calm_phrase && exampleNorm === selectedCard.calm_phrase.trim()) return false;
    if (selectedCard.hot_phrase && exampleNorm === selectedCard.hot_phrase.trim()) return false;
    return true;
  }, [selectedCard]);

  async function copyCardSummary(card: ExtendedTrainingCard) {
    const gov = liveVersions[card.id] || liveInventory[card.id]?.governed_version;
    const lines = [
      `训练卡名称：${card.title}`,
      `卡片编码：${card.id}`,
      `练习类别：${typeLabel(card.type)}`,
      `安全级别：${safetyMeta(card.safety_level).label}`,
      `审核状态：${displayStatus(card.review_status)}`,
      `受控版本：${gov ? `${gov.version}（${displayStatus(gov.status)}）` : "尚未登记受控版本"}`,
      `练习目的：${card.purpose}`,
      card.anchor_15s ? `15 秒即时锚点：${card.anchor_15s}` : "",
      card.hot_phrase ? `高热止损句：${card.hot_phrase}` : "",
      card.calm_phrase ? `降温后温和句：${card.calm_phrase}` : "",
      card.plan_b ? `现实退路：${card.plan_b}` : "",
      card.stop_rules?.length ? `停止规则：${card.stop_rules.join("；")}` : "",
      card.theory_source ? `理论依据：${card.theory_source}` : "",
    ].filter(Boolean);
    const ok = await copyText(lines.join("\n"));
    setToast(
      ok
        ? { tone: "success", text: `已复制「${card.title}」临床摘要到剪贴板。` }
        : { tone: "error", text: "复制失败，请手动选中文本复制。" },
    );
  }

  function exportAllCardsCsv() {
    const headers = [
      "卡片编码",
      "卡片标题",
      "练习类别",
      "安全级别",
      "审核状态",
      "受控版本",
      "预计时长（分钟）",
      "适用学段",
      "练习目的",
      "高热止损句",
      "降温后温和句",
      "停止规则",
      "投放策略",
      "理论依据",
    ];
    const rows = contentCards.map((card) => {
      const gov = liveVersions[card.id] || liveInventory[card.id]?.governed_version;
      return [
        card.id,
        card.title,
        typeLabel(card.type),
        safetyMeta(card.safety_level).label,
        displayStatus(card.review_status),
        gov ? `${gov.version} (${displayStatus(gov.status)})` : "未登记",
        card.duration_minutes,
        (card.age_bands || []).join(" / "),
        card.purpose,
        card.hot_phrase || "",
        card.calm_phrase || "",
        (card.stop_rules || []).join("；"),
        displayReleasePolicy(card.release_policy),
        card.theory_source || "",
      ];
    });
    downloadCsv(`训练卡完整清单-${contentCards.length}张.csv`, headers, rows);
    setToast({ tone: "success", text: `已导出全部 ${contentCards.length} 张训练卡清单 CSV。` });
  }

  return (
    <section className="dashboardShell recordWorkspacePage" aria-label="训练卡管理">
      <PageHeader className="dashboardHeader">
        <div>
          <h1>训练卡管理</h1>
          <p className="summary">
            检视全部 {contentCards.length} 张训练卡的 15 秒即时锚点、温度分流话术、停止规则与实时受控审核版本。
          </p>
        </div>
        <div className="dashboardActions">
          <AppLink className="secondaryButton" to="/dashboard">
            返回总览
          </AppLink>
          <AppLink className="secondaryButton" to="/content/rules">
            查看匹配规则
          </AppLink>
          <button className="secondaryButton" type="button" onClick={exportAllCardsCsv}>
            导出 {contentCards.length} 卡清单 CSV
          </button>
        </div>
      </PageHeader>

      {toast ? (
        <div
          className={`wbToast wbToast--${toast.tone}`}
          role={toast.tone === "error" ? "alert" : "status"}
          aria-live="polite"
        >
          <span>{toast.text}</span>
          <button type="button" className="wbToastDismiss" aria-label="关闭提示" onClick={() => setToast(null)}>
            ×
          </button>
        </div>
      ) : null}

      <div className="metricGrid" aria-label="训练卡概况">
        <button
          type="button"
          className={`wbMetricButton ${safetyFilter === "all" && !governanceFilter && !categoryFilter ? "isActive" : ""}`}
          onClick={() => {
            setSafetyFilter("all");
            setGovernanceFilter("");
            setCategoryFilter("");
          }}
        >
          <span>训练卡总数</span>
          <strong className="wbTabular">{contentCards.length}</strong>
          <span className="wbMetricSub">覆盖 {categoryEntries.length} 类练习 / 全部启用</span>
        </button>

        <button
          type="button"
          className={`wbMetricButton ${governanceFilter === "production_approved" ? "isActive" : ""}`}
          onClick={() =>
            setGovernanceFilter((current) => (current === "production_approved" ? "" : "production_approved"))
          }
        >
          <span>生产已批准</span>
          <strong className="wbTabular">{stats.approved}</strong>
          <span className="wbMetricSub">已完成临床核对可正常推送</span>
        </button>

        <button
          type="button"
          className={`wbMetricButton ${governanceFilter === "pending_clinical_review" ? "isActive" : ""}`}
          onClick={() =>
            setGovernanceFilter((current) =>
              current === "pending_clinical_review" ? "" : "pending_clinical_review",
            )
          }
        >
          <span>待临床复核</span>
          <strong className="wbTabular">{stats.pendingClinical}</strong>
          <span className="wbMetricSub">专题新卡待专家终审解锁</span>
        </button>

        <button
          type="button"
          className={`wbMetricButton ${safetyFilter === "controlled" ? "isActive" : ""}`}
          onClick={() => setSafetyFilter((current) => (current === "controlled" ? "all" : "controlled"))}
        >
          <span>受控分级卡片</span>
          <strong className="wbTabular">{stats.controlled}</strong>
          <span className="wbMetricSub">常规安全 {stats.standard} 张 / 受控分级 {stats.controlled} 张</span>
        </button>
      </div>

      <div className="wbToolbar" aria-label="筛选训练卡">
        <div className="wbSegmented" role="tablist" aria-label="按安全级别筛选">
          {(
            [
              { key: "all", label: "全部安全级", count: contentCards.length },
              { key: "standard", label: "常规安全", count: stats.standard },
              { key: "controlled", label: "受控分级", count: stats.controlled },
            ] as const
          ).map((tab) => (
            <button
              key={tab.key}
              type="button"
              role="tab"
              aria-selected={safetyFilter === tab.key}
              className={`wbSegmentedBtn ${safetyFilter === tab.key ? "isActive" : ""}`}
              onClick={() => setSafetyFilter(tab.key)}
            >
              <span>{tab.label}</span>
              <span className="wbSegmentedCount">{tab.count}</span>
            </button>
          ))}
        </div>

        <select
          className="wbSelect"
          aria-label="按练习类别筛选"
          value={categoryFilter}
          onChange={(event) => setCategoryFilter(event.target.value)}
        >
          <option value="">全部 {categoryEntries.length} 类练习</option>
          {categoryEntries.map(([typeKey, count]) => (
            <option key={typeKey} value={typeKey}>
              {typeLabel(typeKey)}（{count}）
            </option>
          ))}
        </select>

        <select
          className="wbSelect"
          aria-label="按审核治理状态筛选"
          value={governanceFilter}
          onChange={(event) => setGovernanceFilter(event.target.value as GovernanceFilter)}
        >
          <option value="">全部审核状态</option>
          <option value="production_approved">生产已批准</option>
          <option value="pending_clinical_review">待临床复核</option>
          <option value="governed">已有受控版本</option>
          <option value="ungoverned">未登记受控版本</option>
        </select>

        <div className="wbSearchBox" style={{ flex: "1 1 230px" }}>
          <input
            value={keyword}
            onChange={(event) => setKeyword(event.target.value)}
            placeholder="搜索卡片编码（card.id）、标题、场景或话术"
            aria-label="检索训练卡"
          />
          {keyword ? (
            <button type="button" className="wbSearchClear" aria-label="清空检索词" onClick={() => setKeyword("")}>
              ×
            </button>
          ) : null}
        </div>
      </div>

      <div className="wbSplitLayout">
        <section className="wbPane wbPaneStickyTop80" aria-label="训练卡列表">
          <div className="wbPaneHeader">
            <h2>训练卡目录</h2>
            <span className="countBadge wbTabular">{filteredCards.length} 张</span>
          </div>

          {filteredCards.length === 0 ? (
            <div className="wbEmptyPane">
              <p>当前筛选条件下没有匹配的训练卡。</p>
              <button
                type="button"
                className="wbTonalBtn"
                onClick={() => {
                  setSafetyFilter("all");
                  setCategoryFilter("");
                  setGovernanceFilter("");
                  setKeyword("");
                }}
              >
                重置全部筛选
              </button>
            </div>
          ) : (
            <div className="wbListScroll">
              {filteredCards.map((card) => {
                const safety = safetyMeta(card.safety_level);
                const gov = liveVersions[card.id] || liveInventory[card.id]?.governed_version;
                return (
                  <button
                    className={`wbListRow ${selectedCard?.id === card.id ? "isActive" : ""}`}
                    key={card.id}
                    type="button"
                    onClick={() => setSelectedId(card.id)}
                  >
                    <div className="wbListRowTop">
                      <span className="wbListRowTitle">{card.title}</span>
                      <span className={reviewPillClass(card.review_status)}>{displayStatus(card.review_status)}</span>
                    </div>
                    <p className="wbListRowExcerpt">{card.purpose}</p>
                    <div className="wbListRowMeta">
                      <span className="wbMono">{card.id}</span>
                      <div className="wbPillGroup">
                        <span className="wbPill wbPill--neutral">{typeLabel(card.type)}</span>
                        <span className="wbPill wbPill--neutral wbTabular">{card.duration_minutes} 分钟</span>
                        {card.safety_level === "controlled" ? (
                          <span className="wbPill wbPill--warn">{safety.label}</span>
                        ) : null}
                        {gov ? <span className="wbPill wbPill--teal">受控 {displayStatus(gov.status)}</span> : null}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </section>

        <section className="wbPane" aria-label="训练卡详情">
          <div className="wbPaneHeader">
            <div>
              <h2>{selectedCard ? selectedCard.title : "训练卡详情"}</h2>
              {selectedCard ? (
                <div className="wbSubheaderMeta">
                  <span className="wbMono">{selectedCard.id}</span>
                  <span className="wbPill wbPill--neutral">{typeLabel(selectedCard.type)}</span>
                  <span className={`wbPill wbPill--${safetyMeta(selectedCard.safety_level).tone}`}>
                    {safetyMeta(selectedCard.safety_level).label}
                  </span>
                  {selectedLiveGov ? (
                    <span className="wbPill wbPill--teal">
                      受控版本：{selectedLiveGov.version}（{displayStatus(selectedLiveGov.status)}）
                    </span>
                  ) : (
                    <span className="wbPill wbPill--neutral">未登记受控版本</span>
                  )}
                </div>
              ) : null}
            </div>
            {selectedCard ? (
              <span className={reviewPillClass(selectedCard.review_status)}>
                {displayStatus(selectedCard.review_status)}
              </span>
            ) : null}
          </div>

          {selectedCard ? (
            <div className="detailContent">
              <div className="wbLinkActionRow">
                <AppLink
                  className="wbTonalBtn"
                  to={`/content/review?item=${encodeURIComponent(selectedCard.id)}&type=training_card`}
                >
                  在内容审核查看/建草稿
                </AppLink>
                <AppLink
                  className="wbTonalBtn"
                  to={`/content/rules?card=${encodeURIComponent(selectedCard.id)}`}
                >
                  查看关联匹配规则
                </AppLink>
                <button
                  type="button"
                  className="secondaryButton"
                  onClick={() => void copyCardSummary(selectedCard)}
                >
                  复制本卡临床摘要
                </button>
              </div>

              <div className="wbSegmented" role="tablist" aria-label="训练卡详情分区">
                <button
                  type="button"
                  role="tab"
                  aria-selected={detailTab === "clinical"}
                  className={`wbSegmentedBtn ${detailTab === "clinical" ? "isActive" : ""}`}
                  onClick={() => setDetailTab("clinical")}
                >
                  临床话术与步骤
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={detailTab === "safety"}
                  className={`wbSegmentedBtn ${detailTab === "safety" ? "isActive" : ""}`}
                  onClick={() => setDetailTab("safety")}
                >
                  安全与停止规则
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={detailTab === "governance"}
                  className={`wbSegmentedBtn ${detailTab === "governance" ? "isActive" : ""}`}
                  onClick={() => setDetailTab("governance")}
                >
                  剂量、理论与审核
                </button>
              </div>

              {detailTab === "clinical" ? (
                <>
                  {selectedCard.hot_phrase || selectedCard.calm_phrase ? (
                    <div className="wbPhraseCompare" aria-label="温度分流临床话术对比">
                      <article className="wbPhraseCard wbPhraseCard--hot">
                        <div className="wbPhraseCardHeader">
                          <span>高热止损句</span>
                          <span className="wbPill wbPill--warn">情绪升温先止损</span>
                        </div>
                        <p className="wbPhraseCardBody">{selectedCard.hot_phrase || "暂无高热止损句"}</p>
                      </article>
                      <article className="wbPhraseCard wbPhraseCard--calm">
                        <div className="wbPhraseCardHeader">
                          <span>降温后温和句</span>
                          <span className="wbPill wbPill--teal">平稳后再对话</span>
                        </div>
                        <p className="wbPhraseCardBody">{selectedCard.calm_phrase || "暂无降温温和句"}</p>
                      </article>
                    </div>
                  ) : null}

                  <div className="wbDetailBlock">
                    <h3 className="wbDetailBlockTitle">临床核心锚点与适用范围</h3>
                    <div className="wbDetailKvList">
                      {selectedCard.anchor_15s ? (
                        <DetailKv label="15 秒即时锚点" value={selectedCard.anchor_15s} />
                      ) : null}
                      {selectedCard.if_then ? <DetailKv label="执行意图" value={selectedCard.if_then} /> : null}
                      {selectedCard.plan_b ? <DetailKv label="现实退路" value={selectedCard.plan_b} /> : null}
                      <DetailKv label="练习目的" value={selectedCard.purpose} />
                      <DetailKv label="预计时长" value={`${selectedCard.duration_minutes} 分钟`} />
                      <div className="wbDetailKvRow">
                        <span className="wbDetailKvLabel">适用学段</span>
                        <div className="wbDetailKvValue">
                          {selectedCard.age_bands && selectedCard.age_bands.length > 0 ? (
                            <div className="wbPillGroup">
                              {selectedCard.age_bands.map((band) => (
                                <span key={band} className="wbPill wbPill--teal">
                                  {band}
                                </span>
                              ))}
                            </div>
                          ) : (
                            "全学段参考"
                          )}
                        </div>
                      </div>
                      <div className="wbDetailKvRow">
                        <span className="wbDetailKvLabel">适合场景</span>
                        <div className="wbDetailKvValue">
                          {selectedCard.suitable_for && selectedCard.suitable_for.length > 0 ? (
                            <div className="wbPillGroup">
                              {selectedCard.suitable_for.map((scene) => (
                                <span key={scene} className="wbPill wbPill--neutral">
                                  {scene}
                                </span>
                              ))}
                            </div>
                          ) : (
                            "常规日常沟通情境"
                          )}
                        </div>
                      </div>
                    </div>
                  </div>

                  <div className="wbDetailBlock">
                    <h3 className="wbDetailBlockTitle">练习步骤</h3>
                    <ol className="wbStepList">
                      {(selectedCard.steps || []).map((step, idx) => (
                        <li key={idx}>{step}</li>
                      ))}
                    </ol>
                  </div>

                  {selectedCard.reflection_questions && selectedCard.reflection_questions.length > 0 ? (
                    <div className="wbDetailBlock">
                      <h3 className="wbDetailBlockTitle">练后复盘提问</h3>
                      <ol className="wbStepList">
                        {selectedCard.reflection_questions.map((question, idx) => (
                          <li key={idx}>{question}</li>
                        ))}
                      </ol>
                    </div>
                  ) : null}

                  {hasDistinctExample ? (
                    <div className="wbDetailBlock">
                      <h3 className="wbDetailBlockTitle">补充示例话术</h3>
                      <div className="wbSoftBand">
                        <p style={{ margin: 0, fontSize: "14px", lineHeight: 1.65 }}>{selectedCard.example}</p>
                      </div>
                    </div>
                  ) : null}
                </>
              ) : null}

              {detailTab === "safety" ? (
                <>
                  <div className="wbDetailBlock">
                    <h3 className="wbDetailBlockTitle">安全级别与不适用边界</h3>
                    <div className="wbDetailKvList">
                      <div className="wbDetailKvRow">
                        <span className="wbDetailKvLabel">安全级别</span>
                        <span className="wbDetailKvValue">
                          <span className={`wbPill wbPill--${safetyMeta(selectedCard.safety_level).tone}`}>
                            {safetyMeta(selectedCard.safety_level).label}
                          </span>
                        </span>
                      </div>
                      <div className="wbDetailKvRow">
                        <span className="wbDetailKvLabel">不适用场景</span>
                        <div className="wbDetailKvValue">
                          {selectedCard.not_suitable_for && selectedCard.not_suitable_for.length > 0 ? (
                            <div className="wbPillGroup">
                              {selectedCard.not_suitable_for.map((item) => (
                                <span key={item} className="wbPill wbPill--danger">
                                  {item}
                                </span>
                              ))}
                            </div>
                          ) : (
                            "无额外限制"
                          )}
                        </div>
                      </div>
                    </div>
                  </div>

                  <section className="wbSafetySurface" aria-label="停止规则与安全红线">
                    <h4>停止规则（触及以下情形请立即停止练习并优先确保安全）</h4>
                    {selectedCard.stop_rules && selectedCard.stop_rules.length > 0 ? (
                      <ul>
                        {selectedCard.stop_rules.map((rule, idx) => (
                          <li key={idx}>{rule}</li>
                        ))}
                      </ul>
                    ) : (
                      <p style={{ margin: 0, fontSize: "13.5px" }}>
                        如出现自伤、伤人、家暴或现实安全风险，请立即停止练习并拨打 12356 / 120 / 110 / 12338。
                      </p>
                    )}
                  </section>
                </>
              ) : null}

              {detailTab === "governance" ? (
                <div className="wbDetailBlock">
                  <h3 className="wbDetailBlockTitle">剂量、理论与受控审核</h3>
                  <div className="wbDetailKvList">
                    <DetailKv label="卡片编码" value={selectedCard.id} mono />
                    <DetailKv label="练习类别" value={typeLabel(selectedCard.type)} />
                    <DetailKv label="启用状态" value={selectedCard.enabled ? "已启用" : "已停用"} />
                    <DetailKv label="投放策略" value={displayReleasePolicy(selectedCard.release_policy)} />
                    <DetailKv label="建议频率" value={selectedCard.minimum_dose?.suggested_frequency || "未填写"} />
                    <DetailKv
                      label="初始周期"
                      value={
                        selectedCard.minimum_dose ? `${selectedCard.minimum_dose.initial_cycle_days} 天` : "未填写"
                      }
                    />
                    <DetailKv label="完成标准" value={selectedCard.completion_criteria || "未填写"} />
                    <DetailKv label="理论依据" value={selectedCard.theory_source || "未填写"} />
                    <div className="wbDetailKvRow">
                      <span className="wbDetailKvLabel">本地临床审核</span>
                      <span className="wbDetailKvValue">
                        <span className={reviewPillClass(selectedCard.review_status)}>
                          {displayStatus(selectedCard.review_status)}
                        </span>
                      </span>
                    </div>
                    <DetailKv label="治理复核状态" value={displayGovernance(selectedCard.governance_review_status)} />
                    <DetailKv
                      label="实时受控版本"
                      value={
                        selectedLiveGov
                          ? `${selectedLiveGov.version}（${displayStatus(selectedLiveGov.status)}）`
                          : "尚未在内容审核总览登记受控版本"
                      }
                    />
                    <DetailKv label="审核记录" value={selectedCard.reviewer_note || "未填写"} />
                  </div>
                </div>
              ) : null}
            </div>
          ) : (
            <div className="wbEmptyPane">
              <p>从左侧选择一张训练卡查看完整临床话术与安全规则。</p>
            </div>
          )}
        </section>
      </div>
    </section>
  );
}

function DetailKv({ label, value, mono = false }: { label: string; value?: string; mono?: boolean }) {
  return (
    <div className="wbDetailKvRow">
      <span className="wbDetailKvLabel">{label}</span>
      <span className={`wbDetailKvValue ${mono ? "wbMono" : ""}`}>{value || "未填写"}</span>
    </div>
  );
}
