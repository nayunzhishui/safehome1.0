import { PageHeader, DetailSection } from "../components/WebUi";
import { useEffect, useMemo, useState } from "react";

import trainingCardsContent from "../../../../content/training_cards.json";
import { formatSafeHomeError, SafeHomeApiClient } from "../services/safehomeApi";
import type { AdminWorksheet, AdminWorksheetInput } from "../../../../shared/types/api";

type LoadStatus = "idle" | "loading" | "success" | "error";

const api = new SafeHomeApiClient();
const cardTitleById = new Map(trainingCardsContent.cards.map((card) => [card.id, card.title]));

const emptyForm: AdminWorksheetInput = {
  id: "",
  display_title: "",
  source_title: "",
  source_file: "",
  category: "支持性测评",
  audience_class: "student_support",
  reflex_node: "",
  profile_model_id: "",
  review_status: "pilot_review_required",
  enabled_for_user: false,
  boundary_notice: "本测评用于自我理解与练习匹配参考。",
  result_disclaimer: "结果供日常复盘参考，如需专业支持请咨询线下专业人员。",
  instructions: "",
  scoring: "",
  source_version: "manual_admin",
  source_type: "database_admin",
  pages: 1,
  sections: [],
  questions: [],
  recommended_card_ids: [],
};

function boolText(value?: boolean) {
  return value ? "用户端可见" : "用户端隐藏";
}

function normalizeList(value?: string | string[]) {
  if (Array.isArray(value)) return value;
  return String(value || "")
    .split(/[,，\n]/)
    .map((item) => item.trim())
    .filter(Boolean);
}

function formFromWorksheet(item: AdminWorksheet): AdminWorksheetInput {
  return {
    ...item,
    profile_model_id: item.profile_model_id || "",
    recommended_card_ids: item.recommended_card_ids || [],
    search_keywords: item.search_keywords || [],
  };
}

export function WorksheetsManagement() {
  const [worksheets, setWorksheets] = useState<AdminWorksheet[]>([]);
  const [selectedId, setSelectedId] = useState<string>("");
  const [keyword, setKeyword] = useState("");
  const [form, setForm] = useState<AdminWorksheetInput>(emptyForm);
  const [status, setStatus] = useState<LoadStatus>("idle");
  const [message, setMessage] = useState("正在读取测评题库...");

  const filteredWorksheets = useMemo(() => {
    const q = keyword.trim().toLowerCase();
    if (!q) return worksheets;
    return worksheets.filter((item) =>
      `${item.display_title} ${item.category || ""} ${item.source_title || ""}`.toLowerCase().includes(q),
    );
  }, [worksheets, keyword]);

  const selected = useMemo(() => worksheets.find((item) => item.id === selectedId), [selectedId, worksheets]);
  const enabledCount = worksheets.filter((item) => item.enabled_for_user).length;

  async function loadWorksheets() {
    setStatus("loading");
    setMessage("正在读取测评题库...");
    try {
      const response = await api.listAdminWorksheets();
      setWorksheets(response.items);
      const nextSelected = selectedId || response.items[0]?.id || "";
      setSelectedId(nextSelected);
      if (nextSelected) {
        const item = response.items.find((worksheet) => worksheet.id === nextSelected);
        if (item) setForm(formFromWorksheet(item));
      }
      setStatus("success");
      setMessage(`已读取 ${response.items.length} 份测评题库配置。`);
    } catch (error) {
      setStatus("error");
      setMessage(formatSafeHomeError(error, "读取测评题库失败，请确认当前账号权限。"));
    }
  }

  useEffect(() => {
    void loadWorksheets();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function updateField<K extends keyof AdminWorksheetInput>(key: K, value: AdminWorksheetInput[K]) {
    setForm((current) => ({ ...current, [key]: value }));
  }

  function selectWorksheet(id: string) {
    const item = worksheets.find((worksheet) => worksheet.id === id);
    setSelectedId(id);
    setForm(item ? formFromWorksheet(item) : emptyForm);
  }

  function startCreate() {
    setSelectedId("");
    setForm({ ...emptyForm });
  }

  async function saveWorksheet() {
    if (!form.id?.trim()) {
      setStatus("error");
      setMessage("请先填写量表编码。");
      return;
    }
    if (!form.display_title?.trim()) {
      setStatus("error");
      setMessage("请先填写量表名称。");
      return;
    }

    setStatus("loading");
    setMessage("正在保存测评配置...");
    const payload: AdminWorksheetInput = {
      ...form,
      id: form.id.trim(),
      display_title: form.display_title.trim(),
      source_title: form.source_title || form.display_title,
      search_keywords: normalizeList(form.search_keywords),
      recommended_card_ids: normalizeList(form.recommended_card_ids),
      profile_model_id: form.profile_model_id || null,
      pages: Number(form.pages || 1),
    };
    if (!selected) {
      payload.enabled_for_user = false;
    } else if (payload.enabled_for_user) {
      delete payload.enabled_for_user;
    }

    try {
      const saved = selected ? await api.updateAdminWorksheet(selected.id, payload) : await api.createAdminWorksheet(payload);
      setSelectedId(saved.id);
      setForm(formFromWorksheet(saved));
      await loadWorksheets();
      setStatus("success");
      setMessage("测评题库配置已保存。");
    } catch (error) {
      setStatus("error");
      setMessage(formatSafeHomeError(error, "保存测评配置失败。"));
    }
  }

  async function disableWorksheet() {
    if (!selected) return;
    setStatus("loading");
    setMessage("正在从用户端隐藏该测评...");
    try {
      const saved = await api.disableAdminWorksheet(selected.id);
      setForm(formFromWorksheet(saved));
      await loadWorksheets();
      setStatus("success");
      setMessage("已将该测评从用户端隐藏，历史答卷数据继续保留。");
    } catch (error) {
      setStatus("error");
      setMessage(formatSafeHomeError(error, "隐藏测评失败。"));
    }
  }

  const matchedCardTitles = normalizeList(form.recommended_card_ids)
    .map((id) => cardTitleById.get(id))
    .filter(Boolean);

  return (
    <section className="dashboardShell recordWorkspacePage" aria-label="测评题库管理">
      <PageHeader className="dashboardHeader">
        <div>
          <h1>测评题库管理</h1>
          <p className="summary">配置网站与小程序端开放的测评入口、分类分组、推荐训练卡与画像模型绑定。</p>
        </div>
        <div className="dashboardActions">
          <a className="secondaryButton" href="/content/scales">
            量表目录审核
          </a>
          <button className="primaryButton" type="button" onClick={() => void loadWorksheets()} disabled={status === "loading"}>
            {status === "loading" ? "同步中..." : "刷新题库"}
          </button>
        </div>
      </PageHeader>

      {status === "error" || status === "success" ? <div className={`status ${status}`}>{message}</div> : null}

      <div className="metricGrid" aria-label="题库概况">
        <MetricCard label="题库总量" value={worksheets.length} />
        <MetricCard label="用户端可见" value={enabledCount} />
        <MetricCard label="暂不开放" value={worksheets.length - enabledCount} />
        <MetricCard label="已绑画像模型" value={worksheets.filter((item) => item.profile_model_id).length} />
      </div>

      <div className="privacyReviewToolbar" aria-label="筛选题库">
        <label>
          检索测评
          <input value={keyword} onChange={(event) => setKeyword(event.target.value)} placeholder="输入量表名称或分类" />
        </label>
      </div>

      <div className="dashboardGrid goalsGrid">
        <section className="listPanel" aria-label="测评入口列表">
          <div className="sectionTitleRow">
            <h2>测评入口（{filteredWorksheets.length}）</h2>
            <button className="secondaryButton" type="button" onClick={startCreate}>
              新增入口
            </button>
          </div>
          <div className="recordList">
            {filteredWorksheets.map((item) => (
              <button
                className={`recordItem ${selectedId === item.id ? "active" : ""}`}
                key={item.id}
                type="button"
                onClick={() => selectWorksheet(item.id)}
              >
                <span className="recordScene">{item.display_title}</span>
                <span className="recordDescription">{item.source_title || item.boundary_notice || "支持性自评量表"}</span>
                <span className="recordMeta">
                  {item.category || "未分类"} / {boolText(item.enabled_for_user)}
                </span>
              </button>
            ))}
          </div>
        </section>

        <section className="detailPanel" aria-label="测评配置详情">
          <div className="sectionTitleRow">
            <h2>{selected ? "编辑测评入口" : "新增测评入口"}</h2>
            <span className="countBadge">{selected ? boolText(selected.enabled_for_user) : "新建"}</span>
          </div>

          <div className="detailContent contentEditorFields">
            <DetailSection title="入口与来源">
              <label className="tokenField">
                量表编码
                <input value={form.id || ""} onChange={(event) => updateField("id", event.target.value)} disabled={Boolean(selected)} />
              </label>
              <label className="tokenField">
                量表显示名称
                <input value={form.display_title || ""} onChange={(event) => updateField("display_title", event.target.value)} />
              </label>
              <label className="tokenField">
                来源标题
                <input value={form.source_title || ""} onChange={(event) => updateField("source_title", event.target.value)} />
              </label>
              <label className="tokenField">
                来源文件
                <input value={form.source_file || ""} onChange={(event) => updateField("source_file", event.target.value)} />
              </label>
              <label className="tokenField">
                主题分类
                <input value={form.category || ""} onChange={(event) => updateField("category", event.target.value)} />
              </label>
              <label className="tokenField">
                适用分组
                <input value={form.audience_class || ""} onChange={(event) => updateField("audience_class", event.target.value)} />
              </label>
            </DetailSection>

            <DetailSection title="模型与审核">
              <label className="tokenField">
                关联节点
                <input value={form.reflex_node || ""} onChange={(event) => updateField("reflex_node", event.target.value)} />
              </label>
              <label className="tokenField">
                画像模型编码
                <input value={form.profile_model_id || ""} onChange={(event) => updateField("profile_model_id", event.target.value)} />
              </label>
              <label className="tokenField">
                审核状态
                <input value={form.review_status || ""} onChange={(event) => updateField("review_status", event.target.value)} />
              </label>
            </DetailSection>

            <div className="status idle">
              开放状态：{form.enabled_for_user ? "用户端可见" : "用户端隐藏"}。新开放需通过内容审核流程，如需下线请点击下方「隐藏入口」。
            </div>

            <DetailSection title="提示文案与配套训练卡">
              <label className="tokenField">
                引导说明
                <textarea value={form.boundary_notice || ""} onChange={(event) => updateField("boundary_notice", event.target.value)} />
              </label>
              <label className="tokenField">
                结果说明
                <textarea value={form.result_disclaimer || ""} onChange={(event) => updateField("result_disclaimer", event.target.value)} />
              </label>
              <label className="tokenField">
                配套训练卡编码（逗号分隔）
                <input
                  value={normalizeList(form.recommended_card_ids).join("，")}
                  onChange={(event) => updateField("recommended_card_ids", normalizeList(event.target.value))}
                />
              </label>
              {matchedCardTitles.length > 0 ? (
                <p className="muted" style={{ margin: 0 }}>
                  对应中文卡名：{matchedCardTitles.join("、")}
                </p>
              ) : null}
            </DetailSection>

            <div className="dashboardActions">
              <button className="primaryButton" type="button" onClick={() => void saveWorksheet()} disabled={status === "loading"}>
                保存配置
              </button>
              {selected ? (
                <button className="secondaryButton" type="button" onClick={() => void disableWorksheet()} disabled={status === "loading"}>
                  隐藏入口
                </button>
              ) : null}
            </div>
          </div>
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
