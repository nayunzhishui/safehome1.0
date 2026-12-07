// Author: Antigravity | Date: 2026-12-07 | Tool created by Antigravity
const { createStaffApi } = require("../../services/staffApi");

const api = createStaffApi();
const PAGE = 20;

const TYPE_LABELS = {
  training_card: "训练卡",
  scale: "量表",
  worksheet: "测评表",
  course: "课程",
  program: "项目",
  feedback_rule: "反馈规则",
  diary_training_rule: "日记与练习对应规则",
  assessment_training_rule: "测评与练习对应规则",
  therapeutic_method: "评估方法",
  student_profile_rule: "学生画像规则",
  consent_text: "知情同意说明",
  privacy_text: "隐私说明",
  ai_safety_text: "安全使用说明",
};

const SAFETY_LABELS = {
  low: "安全分级：常规",
  standard: "安全分级：常规",
  medium: "安全分级：需关注",
  high: "安全分级：高风险受控",
  sensitive: "安全分级：边界提示",
};

function resolveStatusBadge(item, meta) {
  const rawStatus = String(
    meta.clinical_review_status
      || meta.review_status
      || meta.governance_status
      || item.review_status
      || "",
  ).trim();
  const isPendingClinical =
    String(item.item_id || "").startsWith("pp_")
    || rawStatus === "pending_clinical_review"
    || rawStatus === "engineering_complete_expert_review_pending"
    || rawStatus === "pending_review";
  if (rawStatus === "approved" || rawStatus === "production_approved" || rawStatus === "published") {
    return { statusLabel: "已发布", statusTone: "published" };
  }
  if (isPendingClinical) {
    return { statusLabel: "待临床审校", statusTone: "pending" };
  }
  return { statusLabel: "草案核对", statusTone: "draft" };
}

function resolveDisplayTitle(item, meta) {
  const candidates = [
    meta.title,
    meta.display_name,
    meta.name,
    item.title,
    item.display_title,
  ];
  const found = candidates.find((val) => typeof val === "string" && val.trim());
  if (found) return found.trim();
  const typeLabel = TYPE_LABELS[item.content_type] || "内容条目";
  return `${typeLabel}（${item.item_id}）`;
}

Component({
  options: { styleIsolation: "apply-shared" },

  data: {
    types: [],
    type: "all",
    keyword: "",
    items: [],
    shown: [],
    filteredTotal: 0,
    error: "",
    loading: false,
  },

  lifetimes: {
    attached() {
      this.load();
    },
  },

  methods: {
    async load() {
      this.setData({ loading: true, error: "" });
      try {
        const inventory = await api.getContentInventory();
        this.allItems = (inventory.items || []).map((item) => {
          const meta = item.source_metadata || {};
          const badge = resolveStatusBadge(item, meta);
          const displayTitle = resolveDisplayTitle(item, meta);
          const safetyRaw = String(meta.safety_level || meta.risk_level || "").toLowerCase();
          const versionParts = [];
          if (item.source_version) versionParts.push(`版本 ${item.source_version}`);
          if (item.governed_version) versionParts.push(`审校版 ${item.governed_version}`);
          return {
            key: `${item.content_type}:${item.item_id}`,
            contentType: item.content_type,
            itemId: String(item.item_id || ""),
            displayTitle,
            statusLabel: badge.statusLabel,
            statusTone: badge.statusTone,
            versionText: versionParts.join(" / "),
            safetyLabel: SAFETY_LABELS[safetyRaw] || "",
            summary: String(meta.change_summary || "").trim(),
            searchHay: `${displayTitle} ${item.item_id} ${badge.statusLabel} ${meta.change_summary || ""}`.toLowerCase(),
          };
        });
        const counts = {};
        this.allItems.forEach((item) => {
          counts[item.contentType] = (counts[item.contentType] || 0) + 1;
        });
        const sortedTypes = Object.keys(counts)
          .sort((a, b) => counts[b] - counts[a])
          .map((id) => ({ id, label: `${TYPE_LABELS[id] || id} (${counts[id]})` }));
        const types = [{ id: "all", label: `全部 (${this.allItems.length})` }, ...sortedTypes];
        const nextType = this.data.type === "all" || counts[this.data.type]
          ? this.data.type
          : (sortedTypes[0] ? sortedTypes[0].id : "all");
        this.setData({ types, loading: false });
        this.applyFilter(nextType, this.data.keyword);
      } catch (error) {
        this.setData({ loading: false, error: error.message || "内容台账暂时未能读取，请稍后刷新重试。" });
      }
    },

    applyFilter(type, keyword) {
      const q = String(keyword || "").trim().toLowerCase();
      const filtered = (this.allItems || []).filter((item) => {
        if (type && type !== "all" && item.contentType !== type) return false;
        if (!q) return true;
        return item.searchHay.includes(q);
      });
      this.setData({
        type,
        items: filtered,
        shown: filtered.slice(0, PAGE),
        filteredTotal: filtered.length,
      });
    },

    pickType(event) {
      const next = event.currentTarget.dataset.id || "all";
      this.applyFilter(next, this.data.keyword);
    },

    onKeywordInput(event) {
      const keyword = String((event.detail && event.detail.value) || "");
      this.setData({ keyword });
      this.applyFilter(this.data.type, keyword);
    },

    clearKeyword() {
      this.setData({ keyword: "" });
      this.applyFilter(this.data.type, "");
    },

    showMore() {
      this.setData({ shown: this.data.items.slice(0, this.data.shown.length + PAGE) });
    },
  },
});
