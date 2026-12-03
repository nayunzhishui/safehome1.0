import { PageHeader, DetailSection } from "../components/WebUi";
import { useMemo, useState } from "react";

import scalesCatalog from "../../../../content/scales_catalog.json";
import trainingCardsContent from "../../../../content/training_cards.json";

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

const scales = scalesCatalog.scales as ScaleCatalogItem[];
const cardTitleById = new Map(trainingCardsContent.cards.map((card) => [card.id, card.title]));

function statusText(value?: string) {
  const labels: Record<string, string> = {
    metadata_only: "仅元数据",
    draft: "草稿",
    pending_review: "待审核",
    reviewed: "已审核",
    trial_enabled: "试用开放",
    enabled: "正式开放",
    disabled: "已停用",
    pending_extraction: "待抽取",
    draft_extracted: "题项已抽取",
    source_insufficient: "来源待补齐",
    missing_items: "缺少题项",
    pending_review_scoring: "计分待核对",
    draft_from_syntax_pending_review: "计分语法待核对",
    draft_from_pdf_and_sps_pending_review: "计分材料待核对",
  };
  return labels[value || ""] || value || "未标记";
}

function audienceText(value: string) {
  const labels: Record<string, string> = {
    parent: "家长",
    adult: "成人",
    family: "家庭",
    student: "学生",
  };
  return labels[value] || value;
}

function cardNames(ids?: string[]) {
  if (!ids || ids.length === 0) return "暂无";
  return ids.map((id) => cardTitleById.get(id) || "支持性训练卡").join("、");
}

export function ScalesReview() {
  const [selectedId, setSelectedId] = useState<string | undefined>(scales[0]?.id);
  const [audienceFilter, setAudienceFilter] = useState("");
  const [keyword, setKeyword] = useState("");

  const filteredScales = useMemo(() => {
    const q = keyword.trim().toLowerCase();
    return scales.filter((scale) => {
      if (audienceFilter && scale.audience !== audienceFilter) return false;
      if (!q) return true;
      return `${scale.display_name} ${scale.theme} ${scale.notes || ""}`.toLowerCase().includes(q);
    });
  }, [audienceFilter, keyword]);

  const selectedScale = useMemo(
    () => filteredScales.find((scale) => scale.id === selectedId) ?? filteredScales[0],
    [filteredScales, selectedId],
  );

  const enabledScales = scales.filter((scale) => scale.enabled);
  const firstBatch = scales.filter((scale) => scale.first_batch_candidate);
  const excluded = scales.filter((scale) => scale.excluded_from_user_flow);

  return (
    <section className="dashboardShell recordWorkspacePage" aria-label="量表目录审核">
      <PageHeader className="dashboardHeader">
        <div>
          <h1>量表目录审核</h1>
          <p className="summary">查阅全部 {scales.length} 份量表的来源归档、题项核对、计分状态与用户端开放情况。</p>
        </div>
        <div className="dashboardActions">
          <a className="secondaryButton" href="/content/review">
            内容审核总览
          </a>
          <a className="secondaryButton" href="/content/worksheets">
            测评题库管理
          </a>
          <a className="secondaryButton" href="/content/rules">
            规则查看
          </a>
        </div>
      </PageHeader>

      <div className="metricGrid" aria-label="量表目录概况">
        <MetricCard label="目录总量" value={scales.length} />
        <MetricCard label="用户端已开放" value={enabledScales.length} />
        <MetricCard label="首批候选" value={firstBatch.length} />
        <MetricCard label="已剔除流程" value={excluded.length} />
      </div>

      <div className="privacyReviewToolbar" aria-label="筛选量表">
        <label>
          适用人群
          <select value={audienceFilter} onChange={(event) => setAudienceFilter(event.target.value)}>
            <option value="">全部人群</option>
            <option value="parent">家长</option>
            <option value="adult">成人</option>
            <option value="student">学生</option>
            <option value="family">家庭</option>
          </select>
        </label>
        <label>
          关键词检索
          <input
            value={keyword}
            onChange={(event) => setKeyword(event.target.value)}
            placeholder="输入量表名称或主题关键词"
          />
        </label>
      </div>

      <div className="dashboardGrid goalsGrid">
        <section className="listPanel" aria-label="量表列表">
          <div className="sectionTitleRow">
            <h2>量表目录</h2>
            <span className="countBadge">{filteredScales.length} 份</span>
          </div>

          <div className="recordList">
            {filteredScales.map((scale) => (
              <button
                className={`recordItem ${selectedScale?.id === scale.id ? "active" : ""}`}
                key={scale.id}
                type="button"
                onClick={() => setSelectedId(scale.id)}
              >
                <span className="recordScene">{scale.display_name}</span>
                <span className="recordDescription">{scale.notes || scale.not_open_reason || scale.theme || "待补充说明"}</span>
                <span className="recordMeta">
                  {audienceText(scale.audience)} / {statusText(scale.review_status)} / {scale.enabled ? "已开放" : "暂不开放"}
                </span>
              </button>
            ))}
          </div>
        </section>

        <section className="detailPanel" aria-label="量表详情">
          <div className="sectionTitleRow">
            <h2>量表审核详情</h2>
            {selectedScale ? <span className="countBadge">{selectedScale.enabled ? "已开放" : "暂不开放"}</span> : null}
          </div>

          {selectedScale ? (
            <div className="detailContent">
              <DetailSection title="基本信息">
                <DetailRow label="量表名称" value={selectedScale.display_name} />
                <DetailRow label="适用人群" value={audienceText(selectedScale.audience)} />
                <DetailRow label="归属主题" value={selectedScale.theme} />
                <DetailRow label="首批候选" value={selectedScale.first_batch_candidate ? "是" : "否"} />
                <DetailRow label="配套训练卡" value={cardNames(selectedScale.recommended_card_ids)} />
                <DetailRow label="说明备注" value={selectedScale.notes} />
              </DetailSection>
              <DetailSection title="题项与计分进度">
                <DetailRow label="题项状态" value={statusText(selectedScale.item_status)} />
                <DetailRow label="计分状态" value={statusText(selectedScale.scoring_status)} />
                <DetailRow label="审核状态" value={statusText(selectedScale.review_status)} />
                <DetailRow label="用户端状态" value={selectedScale.enabled ? "已开放填写" : "暂不开放"} />
              </DetailSection>
              <DetailSection title="开放控制与来源">
                <DetailRow label="是否剔除用户流程" value={selectedScale.excluded_from_user_flow ? "是" : "否"} />
                <DetailRow label="暂不开放说明" value={selectedScale.not_open_reason || "已完成复核的量表由测评题库统一控制开放。"} />
                {selectedScale.exclusion_reason ? <DetailRow label="剔除说明" value={selectedScale.exclusion_reason} /> : null}
                <DetailRow label="来源类型" value={selectedScale.source_type} />
                <DetailRow label="原始档案文件" value={(selectedScale.source_files || []).join("\n")} />
              </DetailSection>
            </div>
          ) : (
            <div className="emptyState">从左侧选择一份量表查看审核详情。</div>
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

function DetailRow({ label, value }: { label: string; value?: string }) {
  return (
    <div className="detailRow">
      <span className="detailLabel">{label}</span>
      <span className="detailValue">{value || "未填写"}</span>
    </div>
  );
}
