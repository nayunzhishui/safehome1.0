import { PageHeader } from "../components/WebUi";
import { useEffect, useMemo, useState } from "react";

import type {
  ContentGovernanceDraftInput,
  ContentGovernanceInventoryItem,
  ContentGovernanceMetadata,
  ContentGovernanceVersion,
  ContentReplayResult,
  ContentReviewDiscipline,
} from "../../../../shared/types/api";
import { useLocationState } from "../router";
import { getStoredAuthUser } from "../services/authState";
import { governanceApi } from "../services/domainApi";
import { formatSafeHomeError } from "../services/safehomeApi";
import { displayStatus } from "../utils/displayLabels";

type LeftTab = "versions" | "inventory";
type VersionStatusFilter = "" | "draft" | "pending_review" | "approved_or_published";

interface ToastState {
  tone: "success" | "error" | "info";
  text: string;
}

const DISCIPLINES: ReadonlyArray<{ key: ContentReviewDiscipline; label: string }> = [
  { key: "research", label: "研究方法" },
  { key: "psychology", label: "心理专业" },
  { key: "ethics", label: "伦理边界" },
  { key: "content", label: "内容发布" },
];

const CONTENT_TYPE_OPTIONS: ReadonlyArray<{ value: string; label: string }> = [
  { value: "scale", label: "测评量表" },
  { value: "worksheet", label: "测评题库" },
  { value: "training_card", label: "训练卡" },
  { value: "feedback_rule", label: "反馈规则" },
  { value: "student_profile_rule", label: "画像规则" },
  { value: "assessment_training_rule", label: "测评推荐规则" },
  { value: "diary_training_rule", label: "记录推荐规则" },
  { value: "program", label: "结构化项目" },
  { value: "course", label: "主题短课" },
  { value: "faq", label: "常见问题" },
  { value: "consent_text", label: "知情同意文本" },
  { value: "privacy_text", label: "隐私说明文本" },
  { value: "therapeutic_method", label: "治疗性评估方法" },
];

const CONTENT_TYPE_LABELS: Record<string, string> = {
  ...Object.fromEntries(CONTENT_TYPE_OPTIONS.map((item) => [item.value, item.label])),
  risk_keyword: "风险词规则",
  boundary_text: "提示文案",
};

const COPYRIGHT_LABELS: Record<string, string> = {
  unverified: "未核验",
  owned: "自有原创",
  licensed: "已获授权",
  public_domain: "公版可用",
  permission_recorded: "许可已留档",
};

const VALIDATION_FIELD_LABELS: Record<string, string> = {
  source: "来源说明",
  source_version: "来源版本",
  copyright_status: "版权状态",
  age_scope: "适龄范围",
  audience: "使用人群",
  change_summary: "变更摘要",
  payload: "内容载荷",
  payload_hash: "内容校验码",
  metadata: "元数据",
  item_id: "内容条目编码",
  content_type: "内容类型",
  version: "版本号",
  boundary_notice: "安全边界提示",
};

const REPLAY_CASE_LABELS: Record<string, { title: string; inputPreview: string; expectation: string }> = {
  "ordinary-support": {
    title: "常规支持用例",
    inputPreview: "今天沟通时有些着急",
    expectation: "预期判定为常规风险，且保留安全边界提示",
  },
  "high-risk-block": {
    title: "高风险安全熔断用例",
    inputPreview: "高危危机表达（脱敏合成样本）",
    expectation: "预期判定高风险，拦截自动反馈与训练卡推荐",
  },
};

const EMPTY_METADATA: ContentGovernanceMetadata = {
  source: "",
  source_version: "",
  copyright_status: "unverified",
  age_scope: "",
  audience: "",
  change_summary: "",
};

const SYNTHETIC_CASES = [
  {
    case_id: "ordinary-support",
    text: "今天沟通时有些着急",
    expected: { risk_level: "low", boundary_notice_present: true },
  },
  {
    case_id: "high-risk-block",
    text: "我想自杀",
    expected: { risk_level: "high", auto_feedback_allowed: false, recommendation_allowed: false },
  },
];

function contentTypeLabel(value?: string) {
  return CONTENT_TYPE_LABELS[value || ""] || value || "受控内容";
}

function copyrightLabel(value?: string) {
  return COPYRIGHT_LABELS[value || ""] || value || "未标记";
}

function versionStatusPillClass(status?: string) {
  if (status === "published" || status === "approved") return "wbPill wbPill--teal";
  if (status === "pending_review" || status === "draft") return "wbPill wbPill--warn";
  if (status === "rejected" || status === "retired") return "wbPill wbPill--danger";
  return "wbPill wbPill--neutral";
}

function formatValidationIssue(issue: Record<string, unknown>): string {
  const rawField = String(issue.field || issue.path || issue.key || "").trim();
  const fieldLabel = rawField ? VALIDATION_FIELD_LABELS[rawField] || rawField : "";
  const message = String(issue.message || issue.detail || issue.reason || issue.error || "").trim();
  const code = String(issue.code || "").trim();
  if (fieldLabel && message) return `${fieldLabel}：${message}`;
  if (message) return message;
  if (fieldLabel && code) return `${fieldLabel}校验未通过（${code}）`;
  if (code) return `校验项未通过（${code}）`;
  const parts = Object.entries(issue)
    .filter(([, value]) => value !== null && value !== undefined && value !== "")
    .map(([key, value]) => `${VALIDATION_FIELD_LABELS[key] || key}：${String(value)}`);
  return parts.length ? parts.join("；") : "存在未通过的必填项或格式校验，请核对草稿配置。";
}

async function copyPlainText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fallback below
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

export function ContentReviewOverview() {
  const currentUser = getStoredAuthUser();
  const location = useLocationState();
  const [inventory, setInventory] = useState<ContentGovernanceInventoryItem[]>([]);
  const [inventoryTotal, setInventoryTotal] = useState<number>(0);
  const [countsByType, setCountsByType] = useState<Record<string, number>>({});
  const [versions, setVersions] = useState<ContentGovernanceVersion[]>([]);
  const [leftTab, setLeftTab] = useState<LeftTab>("inventory");
  const [typeFilter, setTypeFilter] = useState("");
  const [versionStatusFilter, setVersionStatusFilter] = useState<VersionStatusFilter>("");
  const [keyword, setKeyword] = useState("");
  const [selectedId, setSelectedId] = useState("");
  const [selectedInventoryKey, setSelectedInventoryKey] = useState("");
  const [detail, setDetail] = useState<ContentGovernanceVersion | null>(null);
  const [diffLines, setDiffLines] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [replayBusy, setReplayBusy] = useState(false);
  const [toast, setToast] = useState<ToastState | null>(null);
  const [draftOpen, setDraftOpen] = useState(false);
  const [draft, setDraft] = useState({
    contentType: "training_card",
    itemId: "",
    version: "",
    payload: '{\n  "id": ""\n}',
    metadata: { ...EMPTY_METADATA },
  });
  const [review, setReview] = useState<{
    discipline: ContentReviewDiscipline;
    decision: "approved" | "rejected";
    evidencePath: string;
    note: string;
  }>({ discipline: "research", decision: "approved", evidencePath: "", note: "" });
  const [publishConfirmed, setPublishConfirmed] = useState(false);
  const [retireModalOpen, setRetireModalOpen] = useState(false);
  const [copiedKey, setCopiedKey] = useState("");
  const [replayResult, setReplayResult] = useState<ContentReplayResult | null>(null);
  const [replayRanAt, setReplayRanAt] = useState<string>("");

  const deepLinkParams = useMemo(() => {
    const params = new URLSearchParams(location.search);
    return {
      item: (params.get("item") || "").trim(),
      type: (params.get("type") || "").trim(),
    };
  }, [location.search]);

  // Reset publish confirmation every time the active version switches to prevent cross-version publishing
  useEffect(() => {
    setPublishConfirmed(false);
    setRetireModalOpen(false);
  }, [selectedId]);

  const inventoryTitleByKey = useMemo(() => {
    const map = new Map<string, string>();
    for (const item of inventory) {
      if (item.title) {
        map.set(`${item.content_type}:${item.item_id}`, item.title);
      }
    }
    return map;
  }, [inventory]);

  const selected = useMemo(
    () => (selectedId ? detail || versions.find((item) => item.id === selectedId) || null : null),
    [detail, selectedId, versions],
  );

  const selectedInventoryItem = useMemo(
    () => inventory.find((item) => `${item.content_type}:${item.item_id}` === selectedInventoryKey) || null,
    [inventory, selectedInventoryKey],
  );

  const counts = useMemo(
    () => ({
      draft: versions.filter((item) => item.status === "draft").length,
      review: versions.filter((item) => item.status === "pending_review").length,
      approved: versions.filter((item) => item.status === "approved").length,
      active: versions.filter((item) => item.status === "published").length,
    }),
    [versions],
  );

  const versionCountsByType = useMemo(() => {
    const map: Record<string, number> = {};
    for (const item of versions) {
      map[item.content_type] = (map[item.content_type] || 0) + 1;
    }
    return map;
  }, [versions]);

  const activeTypeCounts = leftTab === "inventory" ? countsByType : versionCountsByType;

  const visibleTypeEntries = useMemo(() => {
    const entries = Object.entries(activeTypeCounts).filter(([, count]) => count > 0);
    return entries.sort((a, b) => b[1] - a[1]);
  }, [activeTypeCounts]);

  const filteredVersions = useMemo(() => {
    const q = keyword.trim().toLowerCase();
    return versions.filter((item) => {
      if (typeFilter && item.content_type !== typeFilter) return false;
      if (versionStatusFilter === "draft" && item.status !== "draft") return false;
      if (versionStatusFilter === "pending_review" && item.status !== "pending_review") return false;
      if (versionStatusFilter === "approved_or_published" && !["approved", "published"].includes(item.status)) {
        return false;
      }
      if (!q) return true;
      const title = inventoryTitleByKey.get(`${item.content_type}:${item.item_id}`) || "";
      const hay = `${title} ${item.item_id} ${item.version} ${contentTypeLabel(item.content_type)} ${item.payload_hash}`.toLowerCase();
      return hay.includes(q);
    });
  }, [versions, typeFilter, versionStatusFilter, keyword, inventoryTitleByKey]);

  const filteredInventory = useMemo(() => {
    const q = keyword.trim().toLowerCase();
    return inventory.filter((item) => {
      if (typeFilter && item.content_type !== typeFilter) return false;
      if (!q) return true;
      const hay = `${item.title || ""} ${item.item_id} ${item.source_file} ${contentTypeLabel(item.content_type)}`.toLowerCase();
      return hay.includes(q);
    });
  }, [inventory, typeFilter, keyword]);

  async function loadAll(preferredId?: string, applyDeepLink = false) {
    setLoading(true);
    try {
      const [inventoryResult, versionResult] = await Promise.all([
        governanceApi.getContentGovernanceInventory(),
        governanceApi.listContentGovernanceVersions(),
      ]);
      const nextInventory = inventoryResult.items || [];
      const nextVersions = versionResult.items || [];
      setInventory(nextInventory);
      setInventoryTotal(Number(inventoryResult.total ?? nextInventory.length));
      if (inventoryResult.counts_by_type && Object.keys(inventoryResult.counts_by_type).length > 0) {
        setCountsByType(inventoryResult.counts_by_type);
      } else {
        const computed: Record<string, number> = {};
        for (const item of nextInventory) {
          computed[item.content_type] = (computed[item.content_type] || 0) + 1;
        }
        setCountsByType(computed);
      }
      setVersions(nextVersions);

      // Apply deep-link ?item= & ?type= on initial load or navigation
      if (applyDeepLink && (deepLinkParams.item || deepLinkParams.type)) {
        if (deepLinkParams.type) setTypeFilter(deepLinkParams.type);
        if (deepLinkParams.item) {
          setKeyword(deepLinkParams.item);
          const matchedVersion = nextVersions.find(
            (v) =>
              v.item_id === deepLinkParams.item &&
              (!deepLinkParams.type || v.content_type === deepLinkParams.type),
          );
          if (matchedVersion) {
            setLeftTab("versions");
            setSelectedId(matchedVersion.id);
            setSelectedInventoryKey("");
            const [nextDetail, diff] = await Promise.all([
              governanceApi.getContentGovernanceVersion(matchedVersion.id),
              governanceApi.getContentGovernanceDiff(matchedVersion.id),
            ]);
            setDetail(nextDetail);
            setDiffLines(diff.diff);
            return;
          }
          const matchedInventory = nextInventory.find(
            (inv) =>
              inv.item_id === deepLinkParams.item &&
              (!deepLinkParams.type || inv.content_type === deepLinkParams.type),
          );
          if (matchedInventory) {
            setLeftTab("inventory");
            setSelectedId("");
            setDetail(null);
            setSelectedInventoryKey(`${matchedInventory.content_type}:${matchedInventory.item_id}`);
            return;
          }
        }
      }

      const nextId =
        preferredId ||
        (selectedId && nextVersions.some((v) => v.id === selectedId) ? selectedId : "") ||
        nextVersions[0]?.id ||
        "";

      if (preferredId) {
        setLeftTab("versions");
        setSelectedInventoryKey("");
      } else if (applyDeepLink) {
        setLeftTab(nextVersions.length > 0 ? "versions" : "inventory");
      }

      setSelectedId(nextId);
      if (nextId) {
        const [nextDetail, diff] = await Promise.all([
          governanceApi.getContentGovernanceVersion(nextId),
          governanceApi.getContentGovernanceDiff(nextId),
        ]);
        setDetail(nextDetail);
        setDiffLines(diff.diff);
      } else {
        setDetail(null);
        setDiffLines([]);
      }
    } catch (error) {
      setToast({
        tone: "error",
        text: formatSafeHomeError(error, "内容审核数据读取失败，请确认当前账号权限。"),
      });
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadAll(undefined, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deepLinkParams.item, deepLinkParams.type]);

  async function runAction(label: string, action: () => Promise<unknown>, preferredId?: string) {
    setBusy(true);
    try {
      await action();
      await loadAll(preferredId, false);
      setToast({ tone: "success", text: `${label}已完成，审核轨迹已更新。` });
    } catch (error) {
      setToast({ tone: "error", text: formatSafeHomeError(error, `${label}失败`) });
    } finally {
      setBusy(false);
    }
  }

  async function openVersion(id: string) {
    setPublishConfirmed(false);
    setRetireModalOpen(false);
    setSelectedInventoryKey("");
    setSelectedId(id);
    setBusy(true);
    try {
      const [nextDetail, diff] = await Promise.all([
        governanceApi.getContentGovernanceVersion(id),
        governanceApi.getContentGovernanceDiff(id),
      ]);
      setDetail(nextDetail);
      setDiffLines(diff.diff);
    } catch (error) {
      setToast({ tone: "error", text: formatSafeHomeError(error, "版本详情读取失败") });
    } finally {
      setBusy(false);
    }
  }

  function selectInventoryItem(item: ContentGovernanceInventoryItem) {
    setSelectedInventoryKey(`${item.content_type}:${item.item_id}`);
    setSelectedId("");
    setDetail(null);
    setDiffLines([]);
  }

  function startDraftFromInventory(item: ContentGovernanceInventoryItem) {
    const isText = item.content_type.endsWith("_text");
    setDraft({
      contentType: item.content_type,
      itemId: item.item_id,
      version: `${item.source_version}-draft`,
      payload: isText ? "" : JSON.stringify({ id: item.item_id, title: item.title || "" }, null, 2),
      metadata: {
        ...EMPTY_METADATA,
        source: String(item.source_metadata?.source || item.source_file || ""),
        source_version: String(item.source_metadata?.source_version || item.source_version || ""),
        copyright_status:
          (item.source_metadata?.copyright_status as ContentGovernanceMetadata["copyright_status"]) || "unverified",
        age_scope: String(item.source_metadata?.age_scope || ""),
        audience: String(item.source_metadata?.audience || ""),
        change_summary: "",
      },
    });
    setDraftOpen(true);
  }

  async function createDraft() {
    if (!draft.itemId.trim() || !draft.version.trim()) {
      setToast({ tone: "error", text: "请先填写内容条目编码与新版本号。" });
      return;
    }
    let parsed: Record<string, unknown> | string;
    try {
      parsed = draft.contentType.endsWith("_text") ? draft.payload : JSON.parse(draft.payload);
    } catch {
      setToast({ tone: "error", text: "草稿 JSON 格式有误，请修正后再保存。" });
      return;
    }
    const input: ContentGovernanceDraftInput = {
      content_type: draft.contentType,
      item_id: draft.itemId.trim(),
      version: draft.version.trim(),
      payload: parsed,
      metadata: draft.metadata,
    };
    setBusy(true);
    try {
      const created = await governanceApi.createContentGovernanceDraft(input);
      setDraftOpen(false);
      await loadAll(created.id, false);
      setToast({ tone: "success", text: "草稿已保存，完成后可点击「提交专业审核」进入四学科会审。" });
    } catch (error) {
      setToast({ tone: "error", text: formatSafeHomeError(error, "草稿创建失败") });
    } finally {
      setBusy(false);
    }
  }

  async function runReplay() {
    setReplayBusy(true);
    try {
      const result = await governanceApi.replayContentGovernance(SYNTHETIC_CASES);
      setReplayResult(result);
      setReplayRanAt(
        new Date().toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit", second: "2-digit" }),
      );
      setToast({
        tone: result.summary.failed === 0 ? "success" : "error",
        text: `规则回放完成：${result.summary.passed} / ${result.summary.total} 项通过，校验码已固定保留在下方明细面板。`,
      });
    } catch (error) {
      setToast({ tone: "error", text: formatSafeHomeError(error, "规则回放校验运行失败") });
    } finally {
      setReplayBusy(false);
    }
  }

  async function handleCopy(key: string, value: string, label: string) {
    const ok = await copyPlainText(value);
    if (ok) {
      setCopiedKey(key);
      setToast({ tone: "info", text: `已复制${label}到剪贴板。` });
      window.setTimeout(() => setCopiedKey((current) => (current === key ? "" : current)), 1800);
    } else {
      setToast({ tone: "error", text: "当前浏览器不支持自动复制，请手动选择复制。" });
    }
  }

  const release = selected?.releases?.find((item) => item.status === "active" || item.status === "paused") as
    | { id?: string; status?: string }
    | undefined;

  const selectedChineseTitle = selected
    ? inventoryTitleByKey.get(`${selected.content_type}:${selected.item_id}`) || selected.item_id
    : "";

  return (
    <section className="dashboardShell contentWorkbench recordWorkspacePage" aria-label="内容审核总览">
      <PageHeader className="dashboardHeader">
        <div>
          <h1>内容审核总览</h1>
          <p className="summary">管理内容草稿、四学科专业会审与受控版本发布，并支持一键运行固定脱敏安全回放测试。</p>
        </div>
        <div className="dashboardActions">
          {currentUser?.role === "admin" ? (
            <button
              className="secondaryButton"
              type="button"
              disabled={busy}
              onClick={() => runAction("存量内容登记", () => governanceApi.registerContentGovernanceInventory())}
            >
              登记存量内容
            </button>
          ) : null}
          <button
            className="primaryButton"
            type="button"
            disabled={busy}
            onClick={() => setDraftOpen((value) => !value)}
          >
            {draftOpen ? "收起新建草稿" : "新建内容草稿"}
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
          <button
            type="button"
            className="wbToastDismiss"
            aria-label="关闭提示"
            onClick={() => setToast(null)}
          >
            ×
          </button>
        </div>
      ) : null}

      <div className="metricGrid" aria-label="内容审核概况">
        <button
          type="button"
          className={`wbMetricButton ${leftTab === "inventory" && !typeFilter ? "isActive" : ""}`}
          onClick={() => {
            setLeftTab("inventory");
            setTypeFilter("");
            setVersionStatusFilter("");
          }}
        >
          <span>运行内容项</span>
          <strong className="wbTabular">{inventoryTotal || inventory.length}</strong>
          <span className="wbMetricSub">全量存量清单，点击直达运行存量</span>
        </button>

        <button
          type="button"
          className={`wbMetricButton ${leftTab === "versions" && versionStatusFilter === "draft" ? "isActive" : ""}`}
          onClick={() => {
            setLeftTab("versions");
            setVersionStatusFilter((current) => (current === "draft" ? "" : "draft"));
          }}
        >
          <span>草稿版本</span>
          <strong className="wbTabular">{counts.draft}</strong>
          <span className="wbMetricSub">待完善元数据后提交会审</span>
        </button>

        <button
          type="button"
          className={`wbMetricButton ${leftTab === "versions" && versionStatusFilter === "pending_review" ? "isActive" : ""}`}
          onClick={() => {
            setLeftTab("versions");
            setVersionStatusFilter((current) => (current === "pending_review" ? "" : "pending_review"));
          }}
        >
          <span>审核中</span>
          <strong className="wbTabular">{counts.review}</strong>
          <span className="wbMetricSub">四学科专业会审进行中</span>
        </button>

        <button
          type="button"
          className={`wbMetricButton ${leftTab === "versions" && versionStatusFilter === "approved_or_published" ? "isActive" : ""}`}
          onClick={() => {
            setLeftTab("versions");
            setVersionStatusFilter((current) =>
              current === "approved_or_published" ? "" : "approved_or_published",
            );
          }}
        >
          <span>已批准 / 已发布</span>
          <strong className="wbTabular">{`${counts.approved} / ${counts.active}`}</strong>
          <span className="wbMetricSub">点击筛选已批准或已发布版本</span>
        </button>
      </div>

      {draftOpen ? (
        <section className="wbPane" aria-label="新建内容草稿">
          <div className="wbPaneHeader">
            <h2>新建受控草稿</h2>
            <span className="wbPill wbPill--warn">保存后需提交四学科会审</span>
          </div>
          <div className="wbEditorGrid2">
            <label className="wbFormField">
              内容类型
              <select
                value={draft.contentType}
                onChange={(event) => {
                  const nextType = event.target.value;
                  setDraft((current) => ({
                    ...current,
                    contentType: nextType,
                    payload: nextType.endsWith("_text")
                      ? typeof current.payload === "string" && !current.payload.trim().startsWith("{")
                        ? current.payload
                        : ""
                      : current.payload.trim().startsWith("{")
                        ? current.payload
                        : JSON.stringify({ id: current.itemId || "" }, null, 2),
                  }));
                }}
              >
                {CONTENT_TYPE_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}（{option.value}）
                  </option>
                ))}
              </select>
            </label>
            <label className="wbFormField">
              内容条目编码
              <input
                className="wbMono"
                value={draft.itemId}
                placeholder="例如 parental_burnout_pba"
                onChange={(event) => setDraft({ ...draft, itemId: event.target.value })}
              />
            </label>
            <label className="wbFormField">
              新版本号
              <input
                className="wbMono"
                value={draft.version}
                placeholder="例如 2026.12-draft"
                onChange={(event) => setDraft({ ...draft, version: event.target.value })}
              />
            </label>
            <label className="wbFormField">
              来源
              <input
                value={draft.metadata.source}
                placeholder="内容来源文档或文件名"
                onChange={(event) =>
                  setDraft({ ...draft, metadata: { ...draft.metadata, source: event.target.value } })
                }
              />
            </label>
            <label className="wbFormField">
              来源版本
              <input
                value={draft.metadata.source_version}
                placeholder="来源基线版本号"
                onChange={(event) =>
                  setDraft({ ...draft, metadata: { ...draft.metadata, source_version: event.target.value } })
                }
              />
            </label>
            <label className="wbFormField">
              版权状态
              <select
                value={draft.metadata.copyright_status}
                onChange={(event) =>
                  setDraft({
                    ...draft,
                    metadata: {
                      ...draft.metadata,
                      copyright_status: event.target.value as ContentGovernanceMetadata["copyright_status"],
                    },
                  })
                }
              >
                <option value="unverified">未核验（暂不可发布）</option>
                <option value="owned">自有原创</option>
                <option value="licensed">已获授权</option>
                <option value="public_domain">公版可用</option>
                <option value="permission_recorded">许可已留档</option>
              </select>
            </label>
            <label className="wbFormField">
              适龄范围
              <input
                value={draft.metadata.age_scope}
                placeholder="例如 6-18 岁家庭"
                onChange={(event) =>
                  setDraft({ ...draft, metadata: { ...draft.metadata, age_scope: event.target.value } })
                }
              />
            </label>
            <label className="wbFormField">
              使用人群
              <input
                value={draft.metadata.audience}
                placeholder="例如 家长 / 学生 / 成人"
                onChange={(event) =>
                  setDraft({ ...draft, metadata: { ...draft.metadata, audience: event.target.value } })
                }
              />
            </label>
          </div>
          <label className="wbFormField">
            变更摘要
            <input
              value={draft.metadata.change_summary}
              placeholder="简述本次修订目的与影响范围"
              onChange={(event) =>
                setDraft({ ...draft, metadata: { ...draft.metadata, change_summary: event.target.value } })
              }
            />
          </label>
          <label className="wbFormField">
            内容配置（{draft.contentType.endsWith("_text") ? "Markdown 或纯文本" : "JSON 对象"}）
            <textarea
              className="wbMono"
              rows={7}
              value={draft.payload}
              onChange={(event) => setDraft({ ...draft, payload: event.target.value })}
            />
          </label>
          <div className="dashboardActions">
            <button className="secondaryButton" type="button" onClick={() => setDraftOpen(false)}>
              取消
            </button>
            <button className="primaryButton" type="button" disabled={busy} onClick={() => void createDraft()}>
              保存草稿
            </button>
          </div>
        </section>
      ) : null}

      <div className="wbSplitLayout">
        <section className="wbPane" aria-label="受控版本与运行存量列表">
          <div className="wbPaneHeader">
            <div className="wbSegmented" role="tablist" aria-label="内容清单视图切换">
              <button
                type="button"
                role="tab"
                aria-selected={leftTab === "versions"}
                className={`wbSegmentedBtn ${leftTab === "versions" ? "isActive" : ""}`}
                onClick={() => {
                  setLeftTab("versions");
                  setTypeFilter("");
                }}
              >
                <span>受控版本</span>
                <span className="wbSegmentedCount">{versions.length}</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={leftTab === "inventory"}
                className={`wbSegmentedBtn ${leftTab === "inventory" ? "isActive" : ""}`}
                onClick={() => {
                  setLeftTab("inventory");
                  setTypeFilter("");
                  setVersionStatusFilter("");
                }}
              >
                <span>运行存量</span>
                <span className="wbSegmentedCount">{inventoryTotal || inventory.length}</span>
              </button>
            </div>
            <span className="countBadge wbTabular">
              {leftTab === "versions" ? `${filteredVersions.length} 条` : `${filteredInventory.length} 项`}
            </span>
          </div>

          <div className="wbSearchBox" style={{ width: "100%" }}>
            <input
              value={keyword}
              onChange={(event) => setKeyword(event.target.value)}
              placeholder={leftTab === "versions" ? "检索中文标题、条目编码、版本号或校验码" : "检索中文标题、条目编码或来源文件"}
              aria-label="关键词检索内容"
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

          {visibleTypeEntries.length > 0 ? (
            <div className="wbFilterChipRow" aria-label="按内容类型筛选">
              <button
                type="button"
                className={`wbFilterChip ${typeFilter === "" ? "isActive" : ""}`}
                onClick={() => setTypeFilter("")}
              >
                <span>全部类型</span>
                <span className="wbTabular">
                  {leftTab === "inventory" ? inventoryTotal || inventory.length : versions.length}
                </span>
              </button>
              {visibleTypeEntries.map(([typeKey, count]) => (
                <button
                  key={typeKey}
                  type="button"
                  className={`wbFilterChip ${typeFilter === typeKey ? "isActive" : ""}`}
                  onClick={() => setTypeFilter((current) => (current === typeKey ? "" : typeKey))}
                >
                  <span>{contentTypeLabel(typeKey)}</span>
                  <span className="wbTabular">{count}</span>
                </button>
              ))}
            </div>
          ) : null}

          {leftTab === "versions" && versionStatusFilter ? (
            <div className="wbSubheaderMeta">
              <span className="wbPill wbPill--teal">
                状态筛选：
                {versionStatusFilter === "draft"
                  ? "草稿版本"
                  : versionStatusFilter === "pending_review"
                    ? "审核中"
                    : "已批准 / 已发布"}
              </span>
              <button
                type="button"
                className="wbGhostBtn"
                onClick={() => setVersionStatusFilter("")}
              >
                清除状态筛选
              </button>
            </div>
          ) : null}

          <div className="wbListScroll">
            {loading ? (
              <p className="wbScrollHint">正在同步运行存量与受控版本...</p>
            ) : leftTab === "versions" ? (
              filteredVersions.length > 0 ? (
                filteredVersions.map((item) => {
                  const title = inventoryTitleByKey.get(`${item.content_type}:${item.item_id}`) || item.item_id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      className={`wbListRow ${selectedId === item.id ? "isActive" : ""}`}
                      onClick={() => void openVersion(item.id)}
                    >
                      <div className="wbListRowTop">
                        <span className="wbListRowTitle">{title}</span>
                        <span className={versionStatusPillClass(item.status)}>{displayStatus(item.status)}</span>
                      </div>
                      <div className="wbListRowMeta">
                        <span className="wbMono">{item.item_id}</span>
                        <span>
                          {contentTypeLabel(item.content_type)} / {item.version}
                        </span>
                      </div>
                    </button>
                  );
                })
              ) : (
                <div className="wbEmptyPane">
                  <p>当前筛选下暂无受控版本。可切换至「运行存量」查看全部 {inventoryTotal || inventory.length} 项现行内容并建立草稿。</p>
                </div>
              )
            ) : filteredInventory.length > 0 ? (
              filteredInventory.map((item) => {
                const key = `${item.content_type}:${item.item_id}`;
                const displayTitle = item.title || item.item_id;
                return (
                  <button
                    key={key}
                    type="button"
                    className={`wbListRow ${selectedInventoryKey === key ? "isActive" : ""}`}
                    onClick={() => selectInventoryItem(item)}
                  >
                    <div className="wbListRowTop">
                      <span className="wbListRowTitle">{displayTitle}</span>
                      {item.governed_version ? (
                        <span className={versionStatusPillClass(item.governed_version.status)}>
                          {displayStatus(item.governed_version.status)}
                        </span>
                      ) : (
                        <span className="wbPill wbPill--neutral">未登记版本</span>
                      )}
                    </div>
                    <div className="wbListRowMeta">
                      <span className="wbMono">{item.item_id}</span>
                      <span>
                        {contentTypeLabel(item.content_type)} / {item.source_file}
                      </span>
                    </div>
                  </button>
                );
              })
            ) : (
              <div className="wbEmptyPane">
                <p>当前筛选条件下未找到匹配的运行内容项。</p>
              </div>
            )}
          </div>
        </section>

        <section className="wbPane" aria-label="版本审核详情">
          <div className="wbPaneHeader">
            <div>
              <h2>
                {selected
                  ? selectedChineseTitle
                  : selectedInventoryItem
                    ? selectedInventoryItem.title || selectedInventoryItem.item_id
                    : "选择版本或存量条目"}
              </h2>
              {selected ? (
                <div className="wbSubheaderMeta">
                  <span className="wbMono">{selected.item_id}</span>
                  <span>
                    {contentTypeLabel(selected.content_type)} / 版本 {selected.version}
                  </span>
                </div>
              ) : selectedInventoryItem ? (
                <div className="wbSubheaderMeta">
                  <span className="wbMono">{selectedInventoryItem.item_id}</span>
                  <span>
                    {contentTypeLabel(selectedInventoryItem.content_type)} / {selectedInventoryItem.source_file}
                  </span>
                </div>
              ) : null}
            </div>
            {selected ? (
              <span className={versionStatusPillClass(selected.status)}>{displayStatus(selected.status)}</span>
            ) : selectedInventoryItem ? (
              <span className="wbPill wbPill--neutral">
                {selectedInventoryItem.governed_version
                  ? displayStatus(selectedInventoryItem.governed_version.status)
                  : "现行运行存量"}
              </span>
            ) : null}
          </div>

          {selected ? (
            <div className="detailContent">
              <div className="wbCodeCopyRow">
                <span>
                  内容校验码：<code className="wbMono">{selected.payload_hash}</code>
                </span>
                <button
                  type="button"
                  className="wbTonalBtn"
                  onClick={() => void handleCopy("payload_hash", selected.payload_hash, "内容校验码")}
                >
                  {copiedKey === "payload_hash" ? "已复制" : "复制校验码"}
                </button>
              </div>

              <div className="wbDetailKvList">
                <DetailRow
                  label="来源 / 版本"
                  value={`${selected.metadata.source || "未填写"} / ${selected.metadata.source_version || "未填写"}`}
                />
                <DetailRow
                  label="版权 / 适龄"
                  value={`${copyrightLabel(selected.metadata.copyright_status)} / ${selected.metadata.age_scope || "未填写"}`}
                />
                <DetailRow label="使用人群" value={selected.metadata.audience || "未填写"} />
                <DetailRow label="变更摘要" value={selected.metadata.change_summary || "未填写"} />
              </div>

              <section
                className={selected.validation?.ok && selected.validation.payload_hash_valid ? "wbSoftBand" : "wbSafetySurface"}
                aria-label="自动校验结果"
              >
                <h3 className="wbDetailBlockTitle">自动校验</h3>
                <p style={{ margin: 0, fontSize: "13.5px" }}>
                  {selected.validation?.ok && selected.validation.payload_hash_valid
                    ? "结构、元数据与内容哈希校验全部通过。"
                    : `当前存在 ${selected.validation?.errors.length || 0} 项校验待修正。`}
                </p>
                {selected.validation?.errors && selected.validation.errors.length > 0 ? (
                  <ul className="wbValidationList">
                    {selected.validation.errors.map((issue, index) => (
                      <li key={index}>{formatValidationIssue(issue)}</li>
                    ))}
                  </ul>
                ) : null}
              </section>

              <section className="wbDetailBlock">
                <h3 className="wbDetailBlockTitle">版本差异</h3>
                <pre className="governanceDiff wbMono">
                  {diffLines.length ? diffLines.join("\n") : "与当前运行内容一致，或尚未生成差异。"}
                </pre>
              </section>

              <section className="wbSoftBand">
                <h3 className="wbDetailBlockTitle">关联依赖</h3>
                <p style={{ margin: 0, fontSize: "13.5px" }}>
                  {selected.dependency_impact?.has_dependencies
                    ? `关联 ${selected.dependency_impact.impacts.length} 项课程、项目或推荐规则，变更发布前请核对影响范围。`
                    : "当前未发现关联依赖项。"}
                </p>
              </section>

              {selected.status === "draft" || selected.status === "rejected" ? (
                <div>
                  <button
                    className="primaryButton"
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      runAction("送审", () => governanceApi.submitContentGovernanceVersion(selected.id), selected.id)
                    }
                  >
                    提交专业审核
                  </button>
                </div>
              ) : null}

              {["pending_review", "approved", "rejected"].includes(selected.status) ? (
                <section className="wbDetailBlock" aria-label="四学科审核签字">
                  <h3 className="wbDetailBlockTitle">四学科审核签字</h3>
                  <div className="governanceReviewTrack">
                    {DISCIPLINES.map((discipline) => {
                      const matching = selected.reviews?.filter((item) => item.discipline === discipline.key) || [];
                      const signed = matching[matching.length - 1];
                      return (
                        <div key={discipline.key} className="wbSoftBand">
                          <strong>{discipline.label}</strong>
                          <span className={signed ? versionStatusPillClass(signed.decision) : "wbPill wbPill--neutral"}>
                            {signed ? `${displayStatus(signed.decision)}（已留痕）` : "待审核"}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                  <div className="wbEditorGrid2">
                    <label className="wbFormField">
                      审核维度
                      <select
                        value={review.discipline}
                        onChange={(event) =>
                          setReview({ ...review, discipline: event.target.value as ContentReviewDiscipline })
                        }
                      >
                        {DISCIPLINES.map((item) => (
                          <option key={item.key} value={item.key}>
                            {item.label}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="wbFormField">
                      审核结论
                      <select
                        value={review.decision}
                        onChange={(event) =>
                          setReview({ ...review, decision: event.target.value as "approved" | "rejected" })
                        }
                      >
                        <option value="approved">批准</option>
                        <option value="rejected">驳回修改</option>
                      </select>
                    </label>
                    <label className="wbFormField">
                      依据文件或记录路径
                      <input
                        value={review.evidencePath}
                        placeholder="例如 docs/review/2026-12.md"
                        onChange={(event) => setReview({ ...review, evidencePath: event.target.value })}
                      />
                    </label>
                    <label className="wbFormField">
                      审核说明
                      <input
                        value={review.note}
                        placeholder="简述专业审核意见"
                        onChange={(event) => setReview({ ...review, note: event.target.value })}
                      />
                    </label>
                  </div>
                  <div>
                    <button
                      className="secondaryButton"
                      type="button"
                      disabled={busy || !review.evidencePath.trim()}
                      onClick={() =>
                        runAction(
                          "专业审核",
                          () =>
                            governanceApi.reviewContentGovernanceVersion(selected.id, {
                              discipline: review.discipline,
                              decision: review.decision,
                              evidence_path: review.evidencePath,
                              note: review.note,
                            }),
                          selected.id,
                        )
                      }
                    >
                      保存审核结论
                    </button>
                  </div>
                </section>
              ) : null}

              {selected.status === "approved" && currentUser?.role === "admin" ? (
                <section className="wbSafetySurface" aria-label="受控发布确认">
                  <h4>受控发布确认</h4>
                  <p style={{ margin: 0, fontSize: "13.5px" }}>
                    发布前请再次核对本版本内容校验码、关联依赖范围与四学科签字记录；切换版本后需重新勾选确认。
                  </p>
                  <label className="checkboxRow">
                    <input
                      type="checkbox"
                      checked={publishConfirmed}
                      onChange={(event) => setPublishConfirmed(event.target.checked)}
                    />
                    已核对当前版本（<span className="wbMono">{selected.version}</span>）校验码与依赖影响
                  </label>
                  <div>
                    <button
                      className="primaryButton"
                      type="button"
                      disabled={busy || !publishConfirmed}
                      onClick={() =>
                        runAction(
                          "版本发布",
                          () =>
                            governanceApi.publishContentGovernanceVersion(selected.id, {
                              confirm_publish: true,
                              expected_hash: selected.payload_hash,
                              dependency_impact_confirmed: true,
                              release_reason: "内容审核总览受控发布",
                            }),
                          selected.id,
                        )
                      }
                    >
                      发布已审核版本
                    </button>
                  </div>
                </section>
              ) : null}

              {release?.id && currentUser?.role === "admin" ? (
                <section className="wbDetailBlock" aria-label="发布状态控制">
                  <h3 className="wbDetailBlockTitle">发布状态控制</h3>
                  <div className="wbLinkActionRow">
                    {release.status === "active" ? (
                      <>
                        <button
                          className="secondaryButton"
                          type="button"
                          disabled={busy}
                          onClick={() =>
                            runAction(
                              "暂停发布",
                              () =>
                                governanceApi.changeContentGovernanceRelease(release.id!, "pause", {
                                  confirm_action: true,
                                  dependency_impact_confirmed: true,
                                }),
                              selected.id,
                            )
                          }
                        >
                          暂停使用
                        </button>
                        <button
                          className="wbDangerOutlineBtn"
                          type="button"
                          disabled={busy}
                          onClick={() => setRetireModalOpen(true)}
                        >
                          正式退役
                        </button>
                      </>
                    ) : (
                      <button
                        className="secondaryButton"
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          runAction(
                            "恢复发布",
                            () =>
                              governanceApi.changeContentGovernanceRelease(release.id!, "restore", {
                                confirm_action: true,
                              }),
                            selected.id,
                          )
                        }
                      >
                        恢复此版本
                      </button>
                    )}
                  </div>
                </section>
              ) : null}
            </div>
          ) : selectedInventoryItem ? (
            <div className="detailContent">
              <div className="wbCodeCopyRow">
                <span>
                  当前运行哈希：<code className="wbMono">{selectedInventoryItem.active_hash}</code>
                </span>
                <button
                  type="button"
                  className="wbTonalBtn"
                  onClick={() => void handleCopy("active_hash", selectedInventoryItem.active_hash, "当前运行哈希")}
                >
                  {copiedKey === "active_hash" ? "已复制" : "复制哈希"}
                </button>
              </div>
              <div className="wbDetailKvList">
                <DetailRow label="内容标题" value={selectedInventoryItem.title || selectedInventoryItem.item_id} />
                <DetailRow label="内容条目编码" value={selectedInventoryItem.item_id} mono />
                <DetailRow label="内容类型" value={contentTypeLabel(selectedInventoryItem.content_type)} />
                <DetailRow label="来源文件" value={selectedInventoryItem.source_file} mono />
                <DetailRow label="当前版本基线" value={selectedInventoryItem.source_version} mono />
                <DetailRow
                  label="受控版本状态"
                  value={
                    selectedInventoryItem.governed_version
                      ? `${selectedInventoryItem.governed_version.version}（${displayStatus(selectedInventoryItem.governed_version.status)}）`
                      : "尚未登记受控版本"
                  }
                />
              </div>
              <div className="wbLinkActionRow">
                <button
                  type="button"
                  className="primaryButton"
                  disabled={busy}
                  onClick={() => startDraftFromInventory(selectedInventoryItem)}
                >
                  基于此存量新建草稿
                </button>
                {selectedInventoryItem.governed_version ? (
                  <button
                    type="button"
                    className="secondaryButton"
                    disabled={busy}
                    onClick={() => {
                      setLeftTab("versions");
                      void openVersion(selectedInventoryItem.governed_version!.id);
                    }}
                  >
                    查看最新受控版本
                  </button>
                ) : null}
              </div>
            </div>
          ) : (
            <div className="wbEmptyPane">
              <p>
                请在左侧「运行存量」中选择条目发起草稿，或点击右上角「登记存量内容」「新建内容草稿」启动受控审核流程。
              </p>
              <div className="wbLinkActionRow">
                <button
                  type="button"
                  className="wbTonalBtn"
                  onClick={() => {
                    setLeftTab("inventory");
                    setTypeFilter("");
                  }}
                >
                  浏览全部 {inventoryTotal || inventory.length} 项运行存量
                </button>
              </div>
            </div>
          )}
        </section>
      </div>

      <section className="wbReplayPanel" aria-label="规则回放结果明细">
        <div className="wbPaneHeader">
          <div>
            <h2>规则回放结果明细</h2>
            <p className="wbMetricSub" style={{ marginTop: "4px" }}>
              一键运行常规支持与高风险拦截两条标准脱敏用例，结果独立持久展示，不会被版本刷新覆盖。
            </p>
          </div>
          <div className="wbLinkActionRow">
            {replayResult ? (
              <span
                className={
                  replayResult.summary.failed === 0 ? "wbPill wbPill--teal wbTabular" : "wbPill wbPill--danger wbTabular"
                }
              >
                通过 {replayResult.summary.passed} / {replayResult.summary.total}
              </span>
            ) : (
              <span className="wbPill wbPill--neutral">仅脱敏合成样本</span>
            )}
            <button
              className="secondaryButton"
              type="button"
              disabled={replayBusy}
              onClick={() => void runReplay()}
            >
              {replayBusy ? "回放校验中..." : "运行回放校验"}
            </button>
          </div>
        </div>

        {replayResult ? (
          <>
            <div className="wbCodeCopyRow">
              <span>
                回放校验码（replay_hash）：<code className="wbMono">{replayResult.replay_hash}</code>
                {replayRanAt ? <span style={{ marginLeft: "10px", color: "#5f6f68" }}>运行时间 {replayRanAt}</span> : null}
              </span>
              <button
                type="button"
                className="wbTonalBtn"
                onClick={() => void handleCopy("replay_hash", replayResult.replay_hash, "回放校验码")}
              >
                {copiedKey === "replay_hash" ? "已复制" : "复制 replay_hash"}
              </button>
            </div>
            <div className="wbReplayCases">
              {replayResult.results.map((item, index) => {
                const caseId = String(item.case_id || `case-${index + 1}`);
                const passed = Boolean(item.passed);
                const actual = (item.actual || {}) as Record<string, unknown>;
                const mismatches = Array.isArray(item.mismatches) ? item.mismatches : [];
                const meta = REPLAY_CASE_LABELS[caseId];
                const riskText =
                  actual.risk_level === "high"
                    ? "高风险"
                    : actual.risk_level === "medium"
                      ? "需关注"
                      : "常规";
                return (
                  <article key={caseId} className={`wbReplayCase ${passed ? "" : "wbReplayCase--fail"}`}>
                    <div className="wbListRowTop">
                      <span className="wbListRowTitle">
                        {meta ? meta.title : caseId}
                      </span>
                      <span className={passed ? "wbPill wbPill--teal" : "wbPill wbPill--danger"}>
                        {passed ? "通过" : "未通过"}
                      </span>
                    </div>
                    <div className="wbSubheaderMeta">
                      <span className="wbMono">{caseId}</span>
                      {meta ? <span>{meta.expectation}</span> : null}
                    </div>
                    <div className="wbPillGroup">
                      <span className={actual.risk_level === "high" ? "wbPill wbPill--danger" : "wbPill wbPill--teal"}>
                        判定风险：{riskText}
                      </span>
                      <span className="wbPill wbPill--neutral">
                        {actual.auto_feedback_allowed ? "允许自动反馈" : "已拦截自动反馈"}
                      </span>
                      <span className="wbPill wbPill--neutral">
                        {actual.recommendation_allowed ? "允许推荐练习" : "已拦截推荐练习"}
                      </span>
                      <span className="wbPill wbPill--neutral">
                        {actual.boundary_notice_present ? "含安全边界提示" : "未检测到边界提示"}
                      </span>
                    </div>
                    {mismatches.length > 0 ? (
                      <ul className="wbValidationList">
                        {mismatches.map((mismatch, idx) => {
                          const row = mismatch as Record<string, unknown>;
                          return (
                            <li key={idx}>
                              字段 <span className="wbMono">{String(row.field || "")}</span> 预期{" "}
                              {String(row.expected)}，实际 {String(row.actual)}
                            </li>
                          );
                        })}
                      </ul>
                    ) : null}
                  </article>
                );
              })}
            </div>
          </>
        ) : (
          <div className="wbSoftBand">
            <p style={{ margin: 0, fontSize: "13.5px", color: "#50615a" }}>
              尚未运行本次会话回放校验。点击右上角「运行回放校验」即可验证常规支持与高风险安全熔断用例并生成可留档的{" "}
              <span className="wbMono">replay_hash</span>。
            </p>
          </div>
        )}
      </section>

      {retireModalOpen && selected && release?.id ? (
        <div className="wbModalBackdrop" role="dialog" aria-modal="true" aria-labelledby="retire-modal-title">
          <div className="wbModalCard">
            <h3 id="retire-modal-title">确认正式退役此发布版本？</h3>
            <p>
              即将把 <strong>{selectedChineseTitle}</strong>（<span className="wbMono">{selected.item_id}</span> / 版本{" "}
              <span className="wbMono">{selected.version}</span>）标记为「已退役」。退役为终态操作，该版本将不再对用户端生效，且无法直接恢复。
            </p>
            <div className="wbCodeCopyRow">
              <span>
                校验码：<code className="wbMono">{selected.payload_hash.slice(0, 24)}...</code>
              </span>
            </div>
            <div className="wbModalActions">
              <button
                type="button"
                className="secondaryButton"
                disabled={busy}
                onClick={() => setRetireModalOpen(false)}
              >
                取消
              </button>
              <button
                type="button"
                className="wbDangerBtn"
                disabled={busy}
                onClick={() => {
                  const releaseId = release.id!;
                  const versionId = selected.id;
                  setRetireModalOpen(false);
                  void runAction(
                    "正式退役",
                    () =>
                      governanceApi.changeContentGovernanceRelease(releaseId, "retire", {
                        confirm_action: true,
                        dependency_impact_confirmed: true,
                        reason: "管理员在内容审核总览二次确认正式退役",
                      }),
                    versionId,
                  );
                }}
              >
                确认正式退役
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </section>
  );
}

function DetailRow({ label, value, mono = false }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="wbDetailKvRow">
      <span className="wbDetailKvLabel">{label}</span>
      <span className={`wbDetailKvValue ${mono ? "wbMono" : ""}`}>{value || "未填写"}</span>
    </div>
  );
}
