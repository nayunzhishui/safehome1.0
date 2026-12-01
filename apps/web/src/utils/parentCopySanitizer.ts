// Author: Antigravity | Date: 2026-12-01 | Tool created by Antigravity
// 面向家长的展示文案清洗器：去除内部量表缩写、卡片/证据/簇编码与内部文献索引号，
// 保留常见公开机构简称（如 WHO / AAP / APA / CNNIC）。

const SCALE_AND_INTERNAL_CODE_RE =
  /(?:[（(]\s*)?(?:\b(?:PBA|SCS(?:-SF)?|PRFQ|RSCA|HPLP|ERQ|DERS|GAD-?7|PHQ-?9|PSS-?10|DASS-?21|FMPS|Q9)\b|\b(?:SA|SC|CL|CV|K|E|T)-\d{1,3}\b|\bLF-[A-E]\b|\b[BDFPTL]\d{2,3}(?:\/[BDFPTL]\d{2,3})*\b|\bL[0-3]\b)(?:\s*[）)])?/gi;

export function sanitizeParentCopy(raw?: string | null): string {
  return String(raw || "")
    .replace(SCALE_AND_INTERNAL_CODE_RE, " ")
    .replace(/\*\*/g, "")
    .replace(/（\s*[与、，,\s]*）/g, "")
    .replace(/\(\s*[与、，,\s]*\)/g, "")
    .replace(/核心依据[：:]\s*[与、，,\s]*(?=[（(])/g, "核心依据：")
    .replace(/\s+([，。、；：！？）)])/g, "$1")
    .replace(/([（(])\s+/g, "$1")
    .replace(/\s{2,}/g, " ")
    .trim();
}
