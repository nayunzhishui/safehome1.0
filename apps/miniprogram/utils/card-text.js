// 训练卡文字的展示整理：训练卡、个性化方案、练习页共用。

// 多条停止规则合成一段：去掉每条末尾标点再用分号连接，避免出现“。；”。
function joinRules(rules) {
  const items = (rules || []).map((rule) => String(rule || "").trim().replace(/[。；;，,]+$/, "")).filter(Boolean);
  return items.length ? `${items.join("；")}。` : "";
}

// 列表行只放一句话场景（Figma CourseRow 第二行）。
function firstSentence(text) {
  const value = String(text || "").trim();
  const end = value.indexOf("。");
  return end >= 0 ? value.slice(0, end + 1) : value;
}

// 清洗面向家长的理论依据：去除 (E-001、E-076) 等内部索引码，不使用后行断言确保 iOS 低版本兼容。
function sanitizeTheorySource(raw) {
  return String(raw || "")
    .replace(/[（(]\s*(?:E|K|SA|SC|CL|CV|DK|T)-\d{1,3}(?:[、，,/·\s]+(?:E|K|SA|SC|CL|CV|DK|T)-\d{1,3})*\s*[）)]/gi, "")
    .replace(/\b(?:E|K|SA|SC|CL|CV|DK|T)-\d{1,3}\b/gi, "")
    .replace(/\bcard:[a-z0-9_-]+/gi, "")
    .replace(/\s{2,}/g, " ")
    .trim();
}

module.exports = {
  joinRules,
  firstSentence,
  sanitizeTheorySource,
};
