import { PageHeader } from "../components/WebUi";
import { useEffect, useMemo, useState } from "react";

import scalesCatalog from "../../../../content/scales_catalog.json";
import trainingCardsContent from "../../../../content/training_cards.json";
import type { ContentGovernanceInventoryItem, ContentGovernanceVersion } from "../../../../shared/types/api";
import { AppLink } from "../router";
import { governanceApi } from "../services/domainApi";
import { displayStatus } from "../utils/displayLabels";

interface ScaleCatalogItem {
  id: string;
  display_name: string;
  audience: string;
  theme: string;
  source_folder: string;
  source_files: string[];
  source_type: string;
  review_status: string;
  enabled: boolean;
  first_batch_candidate?: boolean;
  excluded_from_user_flow?: boolean;
  item_status?: string;
  scoring_status?: string;
  not_open_reason?: string;
  exclusion_reason?: string;
  recommended_card_ids?: string[];
  notes?: string;
}

type StatusFilter = "all" | "enabled" | "first_batch" | "excluded";

interface ToastState {
  tone: "success" | "error" | "info";
  text: string;
}

const scales = scalesCatalog.scales as ScaleCatalogItem[];
const cardTitleById = new Map(trainingCardsContent.cards.map((card) => [card.id, card.title]));

// Preserved international academic scale abbreviations for search and metadata display
const SCALE_ABBREVIATIONS: Record<string, string> = {
  parental_burnout_pba: "PBA",
  parental_autonomy_support: "PASS",
  parent_reflective_functioning_prfq: "PRFQ",
  family_cohesion_adaptability: "FACES",
  emotion_regulation_erq_gross: "ERQ",
  self_compassion_scs_cn: "SCS-26",
  perceived_social_support_psss: "PSSS",
  acceptance_action_aaq2: "AAQ-II",
  mindful_attention_awareness_maas: "MAAS",
  sleep_isi_psqi: "ISI / PSQI",
  gad7_anxiety: "GAD-7",
  phq9_cesd10_depression: "PHQ-9",
  rsca_adolescent_resilience: "RSCA",
  academic_buoyancy_4: "ABS-4",
  afq_y8_avoidance_fusion: "AFQ-Y8",
  cfi2_cognitive_flexibility: "CFS",
  emotional_resilience_11: "ERES-11",
  study_engagement_uwes_s_17: "UWES-S",
  cd_risc10_brief_resilience: "CD-RISC-10",
  regulatory_focus_general_18: "GRFQ-18",
  fmi_12_mindfulness: "FMI-12",
  hplp_c_health_promoting_lifestyle: "HPLP-II",
  swls_life_satisfaction: "SWLS",
  big_five_bfi_60: "BFI-2",
  attribution_style_student_36: "ASQ",
  ghq12_general_health: "GHQ-12",
  epq_emotional_stability_24: "EPQ-N",
  emotional_intelligence_eis_33: "EIS-33",
  cognitive_curiosity_student: "ECS-C",
  regulatory_focus_relationship_18: "RRF-18",
  micro_ysq_relationship_18: "YSQ-18",
  relationship_initiation_intention_action: "RIIA",
  rfq8_reflective_functioning: "RFQ-8",
  who5_wellbeing: "WHO-5",
  big_five_tipi_10: "TIPI-10",
};

const WORKSHEET_ID_ALIAS: Record<string, string> = {
  emotion_regulation_erq_gross: "emotion_regulation_erq",
};

const THEME_LABELS: Record<string, string> = {
  academic_resilience: "学业复原力",
  anxiety_observation: "焦虑情绪观察",
  attribution_style: "归因方式",
  cognitive_curiosity: "认知好奇心",
  cognitive_flexibility: "认知灵活性",
  depression_observation: "抑郁情绪观察",
  emotion_regulation: "情绪调节",
  emotion_resilience: "情绪弹性",
  emotion_stability: "情绪稳定性",
  emotional_intelligence: "情绪智力与体验",
  family_functioning: "家庭功能与亲密度",
  health_lifestyle: "健康生活方式",
  mental_health_observation: "一般心理健康观察",
  mindfulness: "正念觉知",
  parent_child_communication: "亲子沟通",
  parental_autonomy_support: "父母自主支持",
  parenting_stress: "养育压力与倦怠",
  personality: "人格特质",
  personality_observation: "人格特征自我观察",
  psychological_flexibility: "心理灵活性",
  reflective_functioning: "反思功能",
  regulatory_focus: "调节聚焦",
  relationship_exploration: "关系探索与期待",
  resilience: "心理韧性",
  self_compassion: "自我关怀",
  sleep_health: "睡眠健康",
  social_support: "领悟社会支持",
  study_engagement: "学习投入",
  wellbeing: "主观幸福感",
};

const ITEM_STATUS_LABELS: Record<string, { label: string; tone: "teal" | "warn" | "danger" | "neutral" }> = {
  audited_local_source: { label: "本地来源已核验", tone: "teal" },
  audited_public_source: { label: "公开来源已核验", tone: "teal" },
  audited_source: { label: "题项来源已核验", tone: "teal" },
  draft_extracted: { label: "题项已抽取待复核", tone: "warn" },
  missing_item_text: { label: "缺失题项原文", tone: "danger" },
  verified_40_items: { label: "40 题原文已核验", tone: "teal" },
  verified_against_local_doc: { label: "已对照本地文档核验", tone: "teal" },
  verified_against_local_doc_with_open_reason: { label: "已对照本地文档核验（含开放题）", tone: "teal" },
  verified_against_local_docx: { label: "已对照本地 Word 原稿核验", tone: "teal" },
  verified_against_local_pdf: { label: "已对照本地 PDF 原稿核验", tone: "teal" },
  verified_item_level_dimensions: { label: "逐题维度归属已核验", tone: "teal" },
  pending_extraction: { label: "待抽取题项", tone: "warn" },
  source_insufficient: { label: "来源待补齐", tone: "danger" },
  missing_items: { label: "缺少题项", tone: "danger" },
};

const SCORING_STATUS_LABELS: Record<string, { label: string; tone: "teal" | "warn" | "danger" | "neutral" }> = {
  classification_script_without_items: { label: "仅有分类脚本，缺题项原文", tone: "danger" },
  draft_from_pdf_and_sps_pending_review: { label: "已从 PDF 与 SPSS 整理草稿，待核对", tone: "warn" },
  draft_from_syntax_pending_review: { label: "已从计分语法整理草稿，待核对", tone: "warn" },
  frozen_task12_formula: { label: "关系专题计分公式已冻结", tone: "teal" },
  missing_item_text: { label: "缺失题项，暂无法计分", tone: "danger" },
  partial_rule_pending_composite_review: { label: "部分规则就绪，合成分待复核", tone: "warn" },
  partial_rule_pending_dimension_review: { label: "部分规则就绪，维度计分待复核", tone: "warn" },
  partial_rule_without_item_text: { label: "仅有部分计分线索，缺题项原文", tone: "danger" },
  pending_sensitive_review: { label: "待敏感评估专项复核", tone: "warn" },
  rule_available_pending_review: { label: "计分规则已备，待复核", tone: "warn" },
  rule_available_pending_sensitive_review: { label: "计分规则已备，待敏感复核", tone: "warn" },
  six_dimensions_verified: { label: "六维度计分规则已核验", tone: "teal" },
  verified_27_item_five_dimension_rule: { label: "27 题五维度计分规则已核验", tone: "teal" },
  verified_item_level_dimensions_pending_interpretation_review: {
    label: "逐题维度已核验，解释文案待复核",
    tone: "warn",
  },
  verified_local_five_dimension_rule: { label: "本地五维度计分规则已核验", tone: "teal" },
  verified_local_four_dimension_sum: { label: "本地四维求和计分已核验", tone: "teal" },
  verified_local_rule_pending_sensitive_review: { label: "本地计分已核验，待敏感复核", tone: "warn" },
  verified_local_six_dimension_mean_rule: { label: "本地六维均分规则已核验", tone: "teal" },
  verified_local_three_dimension_rule: { label: "本地三维计分规则已核验", tone: "teal" },
  verified_local_total_score_rule: { label: "本地总分计分规则已核验", tone: "teal" },
  verified_lockwood_two_dimension_mean: { label: "双维度均分计分规则已核验", tone: "teal" },
  verified_original_two_subscale_recoding: { label: "双分量表反向编码已核验", tone: "teal" },
  verified_public_scoring_rule: { label: "公开权威计分规则已核验", tone: "teal" },
  pending_review_scoring: { label: "计分待核对", tone: "warn" },
};

const REVIEW_STATUS_LABELS: Record<string, { label: string; tone: "teal" | "warn" | "danger" | "neutral" }> = {
  production_approved: { label: "生产已批准", tone: "teal" },
  pilot_review_required: { label: "试点待复核", tone: "warn" },
  metadata_only: { label: "仅元数据留档", tone: "neutral" },
  draft: { label: "草稿", tone: "warn" },
  pending_review: { label: "待人工复核", tone: "warn" },
  pending_clinical_review: { label: "待临床复核", tone: "warn" },
  reviewed: { label: "已审核", tone: "teal" },
  trial_enabled: { label: "试点开放", tone: "teal" },
  enabled: { label: "正式开放", tone: "teal" },
  disabled: { label: "已停用", tone: "danger" },
};

const SOURCE_TYPE_LABELS: Record<string, string> = {
  WHO_CC_BY_NC_SA_3_0: "WHO 公开授权（CC BY-NC-SA 3.0）",
  author_public_use: "作者公开学术使用",
  authorized_local_research_resource: "本地授权研究资料",
  authorized_local_resource_with_public_scoring_reference: "本地授权资料（附公开计分参考）",
  authorized_resource: "项目已授权资料",
  public_research_education_resource: "公开科研与教育量表资源",
};

const AUDIENCE_LABELS: Record<string, string> = {
  parent: "家长",
  adult: "成人",
  family: "家庭",
  student: "学生",
};

function audienceText(value: string) {
  return AUDIENCE_LABELS[value] || value;
}

function themeLabel(value?: string) {
  if (!value) return "未分类主题";
  return THEME_LABELS[value] || "支持性评估主题";
}

function itemStatusMeta(value?: string) {
  if (!value) return { label: "未标记", tone: "neutral" as const };
  return ITEM_STATUS_LABELS[value] || { label: "已核验留档", tone: "neutral" as const };
}

function scoringStatusMeta(value?: string) {
  if (!value) return { label: "未标记", tone: "neutral" as const };
  return SCORING_STATUS_LABELS[value] || { label: "计分规则待核对", tone: "warn" as const };
}

function reviewStatusMeta(value?: string) {
  if (!value) return { label: "未标记", tone: "neutral" as const };
  return REVIEW_STATUS_LABELS[value] || { label: displayStatus(value), tone: "neutral" as const };
}

function sourceTypeLabel(value?: string) {
  if (!value) return "未标记来源类型";
  return SOURCE_TYPE_LABELS[value] || "研究授权资料";
}

function pillClass(tone: "teal" | "warn" | "danger" | "neutral") {
  return `wbPill wbPill--${tone}`;
}

function escapeCsvCell(value: string | number | boolean | undefined | null): string {
  const text = String(value ?? "");
  if (/[",\r\n]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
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

export function ScalesReview() {
  const [selectedId, setSelectedId] = useState<string | undefined>(scales[0]?.id);
  const [audienceFilter, setAudienceFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [keyword, setKeyword] = useState("");
  const [toast, setToast] = useState<ToastState | null>(null);
  const [liveVersions, setLiveVersions] = useState<Record<string, ContentGovernanceVersion>>({});
  const [liveInventory, setLiveInventory] = useState<Record<string, ContentGovernanceInventoryItem>>({});

  useEffect(() => {
    let active = true;
    Promise.allSettled([
      governanceApi.listContentGovernanceVersions({ content_type: "scale" }),
      governanceApi.getContentGovernanceInventory({ content_type: "scale" }),
    ]).then(([versionsRes, inventoryRes]) => {
      if (!active) return;
      if (versionsRes.status === "fulfilled") {
        const next: Record<string, ContentGovernanceVersion> = {};
        for (const item of versionsRes.value.items || []) {
          if (!next[item.item_id]) {
            next[item.item_id] = item;
          }
        }
        setLiveVersions(next);
      }
      if (inventoryRes.status === "fulfilled") {
        const nextInv: Record<string, ContentGovernanceInventoryItem> = {};
        for (const item of inventoryRes.value.items || []) {
          nextInv[item.item_id] = item;
        }
        setLiveInventory(nextInv);
      }
    });
    return () => {
      active = false;
    };
  }, []);

  const enabledCount = useMemo(() => scales.filter((scale) => scale.enabled).length, []);
  const firstBatchCount = useMemo(() => scales.filter((scale) => scale.first_batch_candidate).length, []);
  const excludedCount = useMemo(
    () => scales.filter((scale) => Boolean(scale.excluded_from_user_flow || !scale.enabled)).length,
    [],
  );

  const filteredScales = useMemo(() => {
    const q = keyword.trim().toLowerCase();
    return scales.filter((scale) => {
      if (audienceFilter && scale.audience !== audienceFilter) return false;
      if (statusFilter === "enabled" && !scale.enabled) return false;
      if (statusFilter === "first_batch" && !scale.first_batch_candidate) return false;
      if (statusFilter === "excluded" && !scale.excluded_from_user_flow && scale.enabled) return false;
      if (!q) return true;
      const abbr = SCALE_ABBREVIATIONS[scale.id] || "";
      const hay = [
        scale.id,
        abbr,
        scale.display_name,
        themeLabel(scale.theme),
        scale.theme,
        scale.notes || "",
        (scale.source_files || []).join(" "),
      ]
        .join(" ")
        .toLowerCase();
      return hay.includes(q);
    });
  }, [audienceFilter, statusFilter, keyword]);

  const selectedScale = useMemo(
    () => filteredScales.find((scale) => scale.id === selectedId) ?? filteredScales[0],
    [filteredScales, selectedId],
  );

  const selectedGovernanceVersion = selectedScale ? liveVersions[selectedScale.id] : undefined;
  const selectedInventoryInfo = selectedScale ? liveInventory[selectedScale.id] : undefined;
  const selectedAbbr = selectedScale ? SCALE_ABBREVIATIONS[selectedScale.id] : undefined;
  const selectedWorksheetTargetId = selectedScale
    ? WORKSHEET_ID_ALIAS[selectedScale.id] || selectedScale.id
    : "";

  async function copyScaleSummary(scale: ScaleCatalogItem) {
    const abbr = SCALE_ABBREVIATIONS[scale.id];
    const gov = liveVersions[scale.id] || liveInventory[scale.id]?.governed_version;
    const lines = [
      `量表名称：${scale.display_name}${abbr ? `（${abbr}）` : ""}`,
      `量表编码：${scale.id}`,
      `适用人群：${audienceText(scale.audience)}`,
      `归属主题：${themeLabel(scale.theme)}`,
      `用户端状态：${scale.enabled ? "已开放填写" : "暂不开放"}`,
      `审核状态：${reviewStatusMeta(scale.review_status).label}`,
      `题项进度：${itemStatusMeta(scale.item_status).label}`,
      `计分进度：${scoringStatusMeta(scale.scoring_status).label}`,
      `受控治理版本：${gov ? `${gov.version}（${displayStatus(gov.status)}）` : "尚未登记受控版本"}`,
      `来源类型：${sourceTypeLabel(scale.source_type)}`,
      `原始档案：${(scale.source_files || []).join("；") || "未登记"}`,
      scale.notes ? `说明备注：${scale.notes}` : "",
    ].filter(Boolean);
    const ok = await copyText(lines.join("\n"));
    setToast(
      ok
        ? { tone: "success", text: `已复制「${scale.display_name}」量表审核摘要。` }
        : { tone: "error", text: "复制失败，请检查浏览器剪贴板权限。" },
    );
  }

  function exportScalesCsv() {
    const headers = [
      "量表编码",
      "国际简称",
      "量表名称",
      "适用人群",
      "归属主题",
      "用户端状态",
      "首批候选",
      "是否剔除流程",
      "题项状态",
      "计分状态",
      "审核状态",
      "受控治理版本",
      "来源类型",
      "原始档案文件",
    ];
    const rows = filteredScales.map((scale) => {
      const gov = liveVersions[scale.id] || liveInventory[scale.id]?.governed_version;
      return [
        scale.id,
        SCALE_ABBREVIATIONS[scale.id] || "",
        scale.display_name,
        audienceText(scale.audience),
        themeLabel(scale.theme),
        scale.enabled ? "已开放" : "暂不开放",
        scale.first_batch_candidate ? "是" : "否",
        scale.excluded_from_user_flow ? "是" : "否",
        itemStatusMeta(scale.item_status).label,
        scoringStatusMeta(scale.scoring_status).label,
        reviewStatusMeta(scale.review_status).label,
        gov ? `${gov.version} (${displayStatus(gov.status)})` : "未登记",
        sourceTypeLabel(scale.source_type),
        (scale.source_files || []).join("; "),
      ];
    });
    downloadCsv(`量表目录审核清单-${filteredScales.length}份.csv`, headers, rows);
    setToast({ tone: "success", text: `已导出 ${filteredScales.length} 份量表目录 CSV。` });
  }

  function toggleStatusKpi(target: StatusFilter) {
    setStatusFilter((current) => (current === target ? "all" : target));
  }

  return (
    <section className="dashboardShell recordWorkspacePage" aria-label="量表目录审核">
      <PageHeader className="dashboardHeader">
        <div>
          <h1>量表目录审核</h1>
          <p className="summary">查阅全部 {scales.length} 份量表的来源归档、题项核对、计分状态、受控版本与用户端开放情况。</p>
        </div>
        <div className="dashboardActions">
          <AppLink className="secondaryButton" to="/content/review">
            内容审核总览
          </AppLink>
          <AppLink className="secondaryButton" to="/content/worksheets">
            测评题库管理
          </AppLink>
          <button className="secondaryButton" type="button" onClick={exportScalesCsv}>
            导出量表目录 CSV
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

      <div className="metricGrid" aria-label="量表目录概况">
        <button
          type="button"
          className={`wbMetricButton ${statusFilter === "all" ? "isActive" : ""}`}
          onClick={() => setStatusFilter("all")}
        >
          <span>目录总量</span>
          <strong className="wbTabular">{scales.length}</strong>
          <span className="wbMetricSub">点击查看全部归档量表</span>
        </button>
        <button
          type="button"
          className={`wbMetricButton ${statusFilter === "enabled" ? "isActive" : ""}`}
          onClick={() => toggleStatusKpi("enabled")}
        >
          <span>用户端已开放</span>
          <strong className="wbTabular">{enabledCount}</strong>
          <span className="wbMetricSub">点击筛选已开放填写量表</span>
        </button>
        <button
          type="button"
          className={`wbMetricButton ${statusFilter === "first_batch" ? "isActive" : ""}`}
          onClick={() => toggleStatusKpi("first_batch")}
        >
          <span>首批候选</span>
          <strong className="wbTabular">{firstBatchCount}</strong>
          <span className="wbMetricSub">点击筛选首批试点候选量表</span>
        </button>
        <button
          type="button"
          className={`wbMetricButton ${statusFilter === "excluded" ? "isActive" : ""}`}
          onClick={() => toggleStatusKpi("excluded")}
        >
          <span>已剔除流程</span>
          <strong className="wbTabular">{excludedCount}</strong>
          <span className="wbMetricSub">缺原文或暂不纳入用户流程</span>
        </button>
      </div>

      <div className="wbToolbar" aria-label="筛选量表">
        <div className="wbSegmented" role="tablist" aria-label="按开放状态筛选">
          {(
            [
              { key: "all", label: "全部", count: scales.length },
              { key: "enabled", label: "已开放", count: enabledCount },
              { key: "first_batch", label: "候选中", count: firstBatchCount },
              { key: "excluded", label: "已剔除", count: excludedCount },
            ] as const
          ).map((tab) => (
            <button
              key={tab.key}
              type="button"
              role="tab"
              aria-selected={statusFilter === tab.key}
              className={`wbSegmentedBtn ${statusFilter === tab.key ? "isActive" : ""}`}
              onClick={() => setStatusFilter(tab.key)}
            >
              <span>{tab.label}</span>
              <span className="wbSegmentedCount">{tab.count}</span>
            </button>
          ))}
        </div>

        <select
          className="wbSelect"
          aria-label="按适用人群筛选"
          value={audienceFilter}
          onChange={(event) => setAudienceFilter(event.target.value)}
        >
          <option value="">全部人群</option>
          <option value="parent">家长</option>
          <option value="adult">成人</option>
          <option value="student">学生</option>
          <option value="family">家庭</option>
        </select>

        <div className="wbSearchBox" style={{ flex: "1 1 260px" }}>
          <input
            value={keyword}
            onChange={(event) => setKeyword(event.target.value)}
            placeholder="搜索量表名、国际简称（PBA / PRFQ / RFQ-8 / AAQ-II / MAAS）、ID 或主题"
            aria-label="检索量表"
          />
          {keyword ? (
            <button type="button" className="wbSearchClear" aria-label="清空检索词" onClick={() => setKeyword("")}>
              ×
            </button>
          ) : null}
        </div>
      </div>

      <div className="wbSplitLayout">
        <section className="wbPane" aria-label="量表列表">
          <div className="wbPaneHeader">
            <h2>量表目录</h2>
            <span className="countBadge wbTabular">{filteredScales.length} 份</span>
          </div>

          <div className="wbListScroll">
            {filteredScales.length === 0 ? (
              <div className="wbEmptyPane">
                <p>当前筛选条件下未找到匹配量表。</p>
                <button
                  type="button"
                  className="wbTonalBtn"
                  onClick={() => {
                    setStatusFilter("all");
                    setAudienceFilter("");
                    setKeyword("");
                  }}
                >
                  重置全部筛选
                </button>
              </div>
            ) : (
              filteredScales.map((scale) => {
                const abbr = SCALE_ABBREVIATIONS[scale.id];
                const reviewMeta = reviewStatusMeta(scale.review_status);
                const liveGov = liveVersions[scale.id] || liveInventory[scale.id]?.governed_version;
                return (
                  <button
                    className={`wbListRow ${selectedScale?.id === scale.id ? "isActive" : ""}`}
                    key={scale.id}
                    type="button"
                    onClick={() => setSelectedId(scale.id)}
                  >
                    <div className="wbListRowTop">
                      <span className="wbListRowTitle">
                        <span>{scale.display_name}</span>
                        {abbr ? <span className="wbPill wbPill--neutral wbMono">{abbr}</span> : null}
                      </span>
                      <span className={scale.enabled ? "wbPill wbPill--teal" : "wbPill wbPill--danger"}>
                        {scale.enabled ? "已开放" : "已剔除"}
                      </span>
                    </div>
                    <div className="wbListRowMeta">
                      <span>
                        {audienceText(scale.audience)} / {themeLabel(scale.theme)}
                      </span>
                      <div className="wbPillGroup">
                        <span className={pillClass(reviewMeta.tone)}>{reviewMeta.label}</span>
                        {liveGov ? (
                          <span className="wbPill wbPill--teal">受控 {displayStatus(liveGov.status)}</span>
                        ) : null}
                      </div>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </section>

        <section className="wbPane" aria-label="量表详情">
          <div className="wbPaneHeader">
            <div>
              <h2>
                {selectedScale ? selectedScale.display_name : "量表审核详情"}
              </h2>
              {selectedScale ? (
                <div className="wbSubheaderMeta">
                  <span className="wbMono">{selectedScale.id}</span>
                  {selectedAbbr ? <span className="wbPill wbPill--neutral wbMono">{selectedAbbr}</span> : null}
                  {selectedGovernanceVersion || selectedInventoryInfo?.governed_version ? (
                    <span className="wbPill wbPill--teal">
                      受控版本：
                      {(selectedGovernanceVersion || selectedInventoryInfo?.governed_version)?.version}（
                      {displayStatus((selectedGovernanceVersion || selectedInventoryInfo?.governed_version)?.status)}）
                    </span>
                  ) : (
                    <span className="wbPill wbPill--neutral">尚未登记受控版本</span>
                  )}
                </div>
              ) : null}
            </div>
            {selectedScale ? (
              <span className={selectedScale.enabled ? "wbPill wbPill--teal" : "wbPill wbPill--danger"}>
                {selectedScale.enabled ? "用户端已开放" : "暂不开放"}
              </span>
            ) : null}
          </div>

          {selectedScale ? (
            <div className="detailContent">
              <div className="wbLinkActionRow">
                {selectedScale.enabled ? (
                  <AppLink
                    className="wbTonalBtn"
                    to={`/content/worksheets?scale=${encodeURIComponent(selectedWorksheetTargetId)}`}
                  >
                    去测评题库查看题项
                  </AppLink>
                ) : null}
                <AppLink
                  className="wbTonalBtn"
                  to={`/content/review?item=${encodeURIComponent(selectedScale.id)}&type=scale`}
                >
                  去内容审核发起/查看受控版本
                </AppLink>
                <button
                  type="button"
                  className="secondaryButton"
                  onClick={() => void copyScaleSummary(selectedScale)}
                >
                  复制量表摘要
                </button>
              </div>

              <div className="wbDetailBlock">
                <h3 className="wbDetailBlockTitle">基本信息</h3>
                <div className="wbDetailKvList">
                  <DetailKv label="量表名称" value={selectedScale.display_name} />
                  {selectedAbbr ? <DetailKv label="国际学术简称" value={selectedAbbr} mono /> : null}
                  <DetailKv label="量表编码" value={selectedScale.id} mono />
                  <DetailKv label="适用人群" value={audienceText(selectedScale.audience)} />
                  <div className="wbDetailKvRow">
                    <span className="wbDetailKvLabel">归属主题</span>
                    <span className="wbDetailKvValue">
                      <span className="wbPill wbPill--teal">{themeLabel(selectedScale.theme)}</span>
                    </span>
                  </div>
                  <DetailKv label="首批候选" value={selectedScale.first_batch_candidate ? "是" : "否"} />
                  <div className="wbDetailKvRow">
                    <span className="wbDetailKvLabel">配套训练卡</span>
                    <div className="wbDetailKvValue">
                      {selectedScale.recommended_card_ids && selectedScale.recommended_card_ids.length > 0 ? (
                        <div className="wbPillGroup">
                          {selectedScale.recommended_card_ids.map((cardId) => (
                            <AppLink
                              key={cardId}
                              className="wbRuleLinkPill"
                              to={`/content/cards?card=${encodeURIComponent(cardId)}`}
                            >
                              {cardTitleById.get(cardId) || cardId}
                            </AppLink>
                          ))}
                        </div>
                      ) : (
                        "暂无配套训练卡"
                      )}
                    </div>
                  </div>
                  <DetailKv label="说明备注" value={selectedScale.notes || "未填写"} />
                </div>
              </div>

              <div className="wbDetailBlock">
                <h3 className="wbDetailBlockTitle">题项与计分进度</h3>
                <div className="wbDetailKvList">
                  <div className="wbDetailKvRow">
                    <span className="wbDetailKvLabel">题项核验状态</span>
                    <span className="wbDetailKvValue">
                      <span className={pillClass(itemStatusMeta(selectedScale.item_status).tone)}>
                        {itemStatusMeta(selectedScale.item_status).label}
                      </span>
                    </span>
                  </div>
                  <div className="wbDetailKvRow">
                    <span className="wbDetailKvLabel">计分规则状态</span>
                    <span className="wbDetailKvValue">
                      <span className={pillClass(scoringStatusMeta(selectedScale.scoring_status).tone)}>
                        {scoringStatusMeta(selectedScale.scoring_status).label}
                      </span>
                    </span>
                  </div>
                  <div className="wbDetailKvRow">
                    <span className="wbDetailKvLabel">目录审核状态</span>
                    <span className="wbDetailKvValue">
                      <span className={pillClass(reviewStatusMeta(selectedScale.review_status).tone)}>
                        {reviewStatusMeta(selectedScale.review_status).label}
                      </span>
                    </span>
                  </div>
                  <DetailKv label="用户端状态" value={selectedScale.enabled ? "已开放填写" : "暂不开放"} />
                </div>
              </div>

              <div className="wbDetailBlock">
                <h3 className="wbDetailBlockTitle">开放控制与来源归档</h3>
                <div className="wbDetailKvList">
                  <DetailKv
                    label="是否剔除用户流程"
                    value={selectedScale.excluded_from_user_flow ? "是（仅作研究目录留档）" : "否"}
                  />
                  {!selectedScale.enabled ? (
                    <DetailKv
                      label="暂不开放说明"
                      value={selectedScale.not_open_reason || "当前暂未满足用户端开放条件，待补齐题项与专业复核。"}
                    />
                  ) : null}
                  {selectedScale.exclusion_reason ? (
                    <DetailKv label="剔除说明" value={selectedScale.exclusion_reason} />
                  ) : null}
                  <div className="wbDetailKvRow">
                    <span className="wbDetailKvLabel">来源授权类型</span>
                    <span className="wbDetailKvValue">
                      <span className="wbPill wbPill--neutral">{sourceTypeLabel(selectedScale.source_type)}</span>
                    </span>
                  </div>
                  <div className="wbDetailKvRow">
                    <span className="wbDetailKvLabel">原始档案文件</span>
                    <div className="wbDetailKvValue">
                      {selectedScale.source_files && selectedScale.source_files.length > 0 ? (
                        <ul className="wbMonoList">
                          {selectedScale.source_files.map((file) => (
                            <li key={file}>{file}</li>
                          ))}
                        </ul>
                      ) : (
                        "未登记原始档案"
                      )}
                    </div>
                  </div>
                </div>
              </div>
            </div>
          ) : (
            <div className="wbEmptyPane">
              <p>从左侧选择一份量表查看来源归档与审核详情。</p>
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
