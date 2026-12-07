// Author: Antigravity | Date: 2026-12-07 | Tool created by Antigravity
const { createStaffApi } = require("../../services/staffApi");

const api = createStaffApi();

const PURPOSE_TEMPLATES = [
  "阶段性统计描述与质量核验",
  "量表信效度与计分口径核对",
  "试点定性编码复核（仅内部加密环境使用）",
];

const EXPORT_GROUPS = [
  {
    title: "量表（含题目与得分）",
    types: [
      {
        id: "assessment_person_wide",
        label: "每人一行多量表宽表",
        unit: "人",
        scales: "multi",
        hint: "每人一行，所选量表依次并排；同一量表多次作答自动展开并附北京时间。不勾选则默认导出全部量表。",
      },
      {
        id: "assessment_wide",
        label: "单量表逐题宽表",
        unit: "份答卷",
        scales: "one",
        hint: "选择一份量表，每份答卷一行：总分、各维度分及逐题得分，适合直接导入统计软件。",
      },
      {
        id: "assessment_items",
        label: "测评逐题明细长表",
        unit: "份答卷",
        scales: "optional",
        hint: "每道已作答题一行，含题干、选项、得分与所属维度；开放文字题仅保留字数。",
      },
      {
        id: "assessments",
        label: "测评总分摘要",
        unit: "行",
        hint: "每份答卷一行，仅含量表名称与总分摘要。",
      },
    ],
  },
  {
    title: "脱敏自由文本原文",
    types: [
      {
        id: "texts",
        label: "四源脱敏文本原文",
        unit: "条",
        sources: true,
        hint: "手机号、邮箱、证件号与 IP 自动遮盖；人名与校名需使用前人工复核，每次导出均需二次确认并记入审计。",
      },
    ],
  },
  {
    title: "结构化记录摘要（不含原文）",
    types: [
      { id: "diaries", label: "情绪日记" },
      { id: "checkins", label: "练习打卡" },
      { id: "goals", label: "练习目标" },
      { id: "feedback", label: "支持性反馈" },
      { id: "reports", label: "本周复盘" },
      { id: "supervision", label: "人工支持" },
      { id: "records", label: "项目记录" },
    ],
  },
];

const TYPES = EXPORT_GROUPS.reduce((all, group) => all.concat(group.types), []);

const TEXT_SOURCES = [
  { id: "diaries", label: "情绪日记" },
  { id: "checkins", label: "练习感想" },
  { id: "thermometer", label: "情绪温度计备注" },
  { id: "assessment_answers", label: "量表开放文字作答" },
];

const CONFIRMATIONS = {
  high_risk_export_confirmation_required: {
    param: "confirm_high_risk",
    title: "包含高风险复核记录",
    content: "本次导出包含高风险或待复核记录，导出行为将完整写入审计日志。确定继续吗？",
  },
  raw_text_export_confirmation_required: {
    param: "confirm_raw_text",
    title: "二次确认导出脱敏原文",
    content: "表格包含脱敏自由文本（手机号、邮箱、证件号与 IP 已遮盖，人名与校名需人工复核），仅限获批研究用途，使用后请及时清理本地副本。确定继续吗？",
  },
};

const LIMITS = [500, 1000, 5000];
const FILE_NAME_UNSAFE = new RegExp("[\\\\/:*?\\u0022<>|]", "g");

function dateStamp() {
  const now = new Date();
  const pad = (number) => String(number).padStart(2, "0");
  return `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}`;
}

function csvRowCount(text) {
  let rows = 0;
  let quoted = false;
  let content = false;
  for (const char of String(text || "").replace(/^\ufeff/, "")) {
    if (char === "\"") quoted = !quoted;
    if (char === "\n" && !quoted) {
      if (content) rows += 1;
      content = false;
    } else if (char.trim()) {
      content = true;
    }
  }
  if (content) rows += 1;
  return Math.max(rows - 1, 0);
}

function removeFile(filePath) {
  if (!filePath) return;
  try {
    wx.getFileSystemManager().unlinkSync(filePath);
  } catch (_error) {
    // ignore cleanup failure if already deleted
  }
}

function confirmExport(item) {
  return new Promise((resolve) => {
    wx.showModal({
      title: item.title,
      content: item.content,
      confirmText: "确认导出",
      cancelText: "取消",
      success: (result) => resolve(Boolean(result.confirm)),
      fail: () => resolve(false),
    });
  });
}

Component({
  options: { styleIsolation: "apply-shared" },

  data: {
    groups: EXPORT_GROUPS,
    type: TYPES[0].id,
    typeInfo: TYPES[0],
    scaleLabels: ["全部量表"],
    scaleOptions: [],
    scaleIndex: 0,
    sourceLabels: TEXT_SOURCES.map((item) => item.label),
    sourceIndex: 0,
    limits: LIMITS,
    limit: LIMITS[0],
    purposeTemplates: PURPOSE_TEMPLATES,
    ethicsPurpose: "",
    purposeError: "",
    busy: false,
    file: null,
    message: "",
  },

  lifetimes: {
    attached() {
      this.loadScales();
    },
    detached() {
      removeFile(this.data.file && this.data.file.path);
    },
  },

  methods: {
    pickType(event) {
      const id = event.currentTarget.dataset.id;
      const typeInfo = TYPES.find((item) => item.id === id);
      if (!typeInfo || id === this.data.type) return;
      this.discardFile();
      this.setData({ type: id, typeInfo, scaleIndex: 0, message: "" });
      if (typeInfo.scales && !this.scales) this.loadScales();
    },

    async loadScales() {
      try {
        this.scales = (await api.getResearchAssessmentCatalog()).items || [];
        this.setData({
          scaleLabels: ["全部量表", ...this.scales.map((item) => item.title)],
          scaleOptions: this.scales.map((item) => ({ id: item.id, title: item.title, checked: false })),
        });
      } catch (error) {
        this.scales = null;
        this.setData({ message: error.message || "量表清单暂时未能读取，请稍后重试。" });
      }
    },

    pickScale(event) {
      this.discardFile();
      this.setData({ scaleIndex: Number(event.detail.value) || 0, message: "" });
    },

    toggleScale(event) {
      const index = Number(event.currentTarget.dataset.index);
      const option = this.data.scaleOptions[index];
      if (!option) return;
      this.discardFile();
      this.setData({ [`scaleOptions[${index}].checked`]: !option.checked, message: "" });
    },

    pickSource(event) {
      this.discardFile();
      this.setData({ sourceIndex: Number(event.detail.value) || 0, message: "" });
    },

    pickLimit(event) {
      this.discardFile();
      this.setData({ limit: Number(event.currentTarget.dataset.limit), message: "" });
    },

    onPurposeInput(event) {
      const ethicsPurpose = String((event.detail && event.detail.value) || "");
      this.setData({
        ethicsPurpose,
        purposeError: ethicsPurpose.trim() ? "" : this.data.purposeError,
      });
    },

    pickPurposeTemplate(event) {
      const text = String(event.currentTarget.dataset.text || "");
      if (!text) return;
      this.setData({ ethicsPurpose: text, purposeError: "" });
    },

    discardFile() {
      removeFile(this.data.file && this.data.file.path);
      if (this.data.file) this.setData({ file: null });
    },

    exportRequest() {
      const purpose = String(this.data.ethicsPurpose || "").trim();
      if (!purpose) {
        this.setData({ purposeError: "请先填写本次导出的伦理与研究用途说明（将同步写入导出审计日志）。" });
        return { error: "请先填写必填的「伦理与研究用途说明」。" };
      }
      this.setData({ purposeError: "" });

      const info = this.data.typeInfo;
      const params = {
        type: info.id,
        limit: this.data.limit,
        research_ethics_purpose: purpose,
      };
      let detail = "";
      if (info.scales === "multi") {
        const picked = this.data.scaleOptions.filter((item) => item.checked);
        if (picked.length) params.worksheet_ids = picked.map((item) => item.id).join(",");
        detail = picked.length === 1 ? picked[0].title : picked.length ? `${picked.length}份量表` : "全部量表";
      } else if (info.scales) {
        const scale = (this.scales || [])[this.data.scaleIndex - 1];
        if (info.scales === "one" && !scale) return { error: "单量表逐题宽表请先选择一份量表。" };
        if (scale) params.worksheet_id = scale.id;
        detail = scale ? scale.title : "";
      }
      if (info.sources) {
        const source = TEXT_SOURCES[this.data.sourceIndex];
        params.source = source.id;
        detail = source.label;
      }
      return { params, detail };
    },

    async generate() {
      if (this.data.busy) return;
      const req = this.exportRequest();
      if (req.error) {
        this.setData({ message: req.error });
        return;
      }
      this.discardFile();
      this.setData({ busy: true, message: "" });
      const params = { ...req.params };
      try {
        let csv;
        for (;;) {
          try {
            csv = await api.exportResearchCsv(params);
            break;
          } catch (error) {
            const confirmation = CONFIRMATIONS[error.code];
            if (!confirmation || params[confirmation.param]) throw error;
            if (!(await confirmExport(confirmation))) {
              this.setData({ busy: false });
              return;
            }
            params[confirmation.param] = 1;
          }
        }
        const rows = csvRowCount(csv);
        if (!rows) {
          this.setData({ busy: false, message: "当前筛选条件下没有可导出的数据行。" });
          return;
        }
        const name = `心安处-${this.data.typeInfo.label}${req.detail ? `-${req.detail}` : ""}-${dateStamp()}.csv`
          .replace(FILE_NAME_UNSAFE, "-");
        const path = `${wx.env.USER_DATA_PATH}/${name}`;
        const text = String(csv);
        const withBom = text.charCodeAt(0) === 0xfeff ? text : `\ufeff${text}`;
        wx.getFileSystemManager().writeFileSync(path, withBom, "utf8");
        this.setData({
          busy: false,
          file: { path, name, rows },
          message: `已生成 ${rows} 行脱敏表格并记录审计用途，点击“转发到微信”可发往电脑端打开。`,
        });
      } catch (error) {
        this.setData({ busy: false, message: error.message || "导出未完成，请核对权限后重试。" });
      }
    },

    share() {
      const file = this.data.file;
      if (!file) return;
      wx.shareFileMessage({
        filePath: file.path,
        fileName: file.name,
        success: () => {
          removeFile(file.path);
          this.setData({ file: null, message: "文件已转发，本机临时副本已自动清理。" });
        },
        fail: (error) => {
          const cancelled = /cancel/i.test(String((error && error.errMsg) || ""));
          this.setData({
            message: cancelled
              ? "已取消转发，临时文件仍保留，可再次点击转发。"
              : "当前微信版本暂不支持文件转发，请升级微信后重试。",
          });
        },
      });
    },
  },
});
