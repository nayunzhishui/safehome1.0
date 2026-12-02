// Author: Antigravity | Date: 2026-12-02 | Tool created by Antigravity
// 面向家长的展示文案清洗器：去除内部量表缩写、卡片/证据/簇编码与内部文献索引号，
// 保留常见公开机构简称（如 WHO / AAP / APA / CNNIC）与年份作者引用，同时清理残留标点。

const CODE_ATOM_SRC =
  "(?:\\b(?:PBA|SCS(?:-SF)?|PRFQ|RSCA|HPLP|ERQ|DERS(?:-SF)?|AAQ-?(?:II|2)|MAAS|CD-RISC-?10|(?:M?S)?PSSS|SAPS|MPPQ|C?FMPS|CFI-?2|P-PASS|GAD-?7|PHQ-?9|PSS-?10|DASS-?21|Q9)\\b|\\b(?:SA|SC|CL|CV|DK|K|E|T)-\\d{1,3}\\b|\\bLF-[A-E]\\b|\\b[BCDFNPTL]\\d{2,3}\\b|\\bL[0-3]\\b)";
const CODE_RUN_SRC = `(?:(?:对应\\s*)?${CODE_ATOM_SRC}(?:\\s*(?:与|和|或|[、，,/·])\\s*(?:对应\\s*)?${CODE_ATOM_SRC})*)`;

const PAREN_ONLY_CODES_RE = new RegExp(`[（(]\\s*(?:对应\\s*)?${CODE_RUN_SRC}\\s*[）)]`, "gi");
const TRAILING_DUIYING_RE = new RegExp(`[，,、；;]?\\s*对应\\s*${CODE_RUN_SRC}`, "gi");
const BARE_CODE_RE = new RegExp(CODE_ATOM_SRC, "gi");

export function sanitizeParentCopy(raw?: string | null): string {
  let out = String(raw || "")
    .replace(/\*\*/g, "")
    .replace(/\*([^*\n]+)\*/g, "$1")
    .replace(/免费训练卡\s*card:[a-z0-9_-]+[（(]([^）)]+)[）)]/gi, "练习卡「$1」")
    .replace(/训练卡\s*card:[a-z0-9_-]+[（(]([^）)]+)[）)]/gi, "练习卡「$1」")
    .replace(/\bcard:[a-z0-9_-]+\s*/gi, "")
    .replace(PAREN_ONLY_CODES_RE, "")
    .replace(TRAILING_DUIYING_RE, "")
    .replace(BARE_CODE_RE, " ");

  for (let i = 0; i < 3; i += 1) {
    out = out
      .replace(/（\s*[与和或、，,;；/·\s]*）/g, "")
      .replace(/\(\s*[与和或、，,;；/·\s]*\)/g, "")
      .replace(/([（(])\s*[与和或、，,;；/·]+/g, "$1")
      .replace(/[与和或、，,;；/·]+\s*([）)])/g, "$1")
      .replace(/(核心依据|科学依据|政策标准|核心数据)[：:]\s*(?:(?:与|和|或)\s*|[、，,;；/·]\s*)+/g, "$1：")
      .replace(/([）)])\s*[、，,;；]+\s*(?:(?:与|和|或)\s*)+(?=[（(])/g, "$1；")
      .replace(/([）)])\s*、\s*(?=[（(])/g, "$1；")
      .replace(/·\s*(?:[/、，,]\s*)+·?/g, "，")
      .replace(/·\s*·+/g, "，")
      .replace(/[/、]{2,}/g, "、")
      .replace(/([，；：:])\s*[、/·]+/g, "$1")
      .replace(/[、/·]+\s*([，。；;：:）)])/g, "$1")
      .replace(/([；;])\s*[；;]+/g, "$1")
      .replace(/([，,])\s*[，,]+/g, "$1");
  }

  return out
    .replace(/([：:；;，,])\s+([（(])/g, "$1$2")
    .replace(/\s+([，。、；：！？）)])/g, "$1")
    .replace(/([（(])\s+/g, "$1")
    .replace(/\s{2,}/g, " ")
    .trim();
}
