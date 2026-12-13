# Author: Antigravity | Date: 2026-12-02 | Tool created by Antigravity
"""Dual-platform (Web 2C + MiniProgram) anti-AI-slop & copy guardrail checker.

Enforces DESIGN.md negative constraints so both clients stay free of:
1. Commercializing public hotlines ("免费紧急求助" / "永久免费" / "5 秒免费分诊").
2. Leaking internal/engineering/academic jargon to parents/students.
3. Dead-end "go to MiniProgram to take assessments" prompts on Web.
4. Mechanical middle-dot (·) concatenation in user-facing UI strings/templates.
"""

from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
WEB_SRC = ROOT / "apps" / "web" / "src"
MP_SRC = ROOT / "apps" / "miniprogram"
CONTENT_SRC = ROOT / "content"
CONTENT_TARGET_FILES = (
    "training_cards.json",
    "phrase_library.json",
    "stories_and_cards.json",
    "courses.json",
)
CONTENT_USER_VISIBLE_FIELDS = frozenset({
    "title",
    "user_facing_title",
    "summary",
    "steps",
    "voice_disclosure",
    "boundary_notice",
})
CONTENT_SKIP_FIELDS = frozenset({
    "id",
    "theory_source",
    "source_file",
    "source_files",
    "reviewer_note",
    "authority_refs",
    "authority_references",
})

# Internal-only researcher/admin pages where statistical/clinical/audit terms are legitimate.
WEB_INTERNAL_ONLY_FILES = {
    "AdminDashboard.tsx",
    "CardsManagement.tsx",
    "CheckinsManagement.tsx",
    "CommerceOrdersManagement.tsx",
    "ContentReviewOverview.tsx",
    "DeferredAdminPage.tsx",
    "ExperienceGovernanceWorkbench.tsx",
    "ExportManagement.tsx",
    "FeedbackManagement.tsx",
    "GoalsManagement.tsx",
    "IntegrationSmokeTest.tsx",
    "OfflineBenchmarkWorkbench.tsx",
    "OperationsGovernanceWorkbench.tsx",
    "PrivacyRequestsManagement.tsx",
    "ProfilesManagement.tsx",
    "ReliabilityReleaseWorkbench.tsx",
    "ReportsManagement.tsx",
    "ResearchAnalysisWorkbench.tsx",
    "ResearchDashboard.tsx",
    "ResearchMethodologyWorkbench.tsx",
    "ReviewManagement.tsx",
    "RulesManagement.tsx",
    "ScalesReview.tsx",
    "SecurityPrivacyWorkbench.tsx",
    "SupervisionManagement.tsx",
    "TherapeuticAssessmentQualityWorkbench.tsx",
    "TherapeuticAssessmentWorkbench.tsx",
    "WorksheetsManagement.tsx",
    "StaffAccessGate.tsx",
}

WEB_SKIP_SUBSTRINGS = (
    "__tests__",
    ".test.",
    ".spec.",
    "node_modules",
    "internalAdminOnly",
)

MP_SKIP_SUBSTRINGS = (
    "node_modules",
    "miniprogram_npm",
    "generatedRiskRules.js",
)

FORBIDDEN_FREE_EMERGENCY = re.compile(
    r"免费紧急(?:求助|安全)?|免费拨打|免费安全红线|永久免费的?\s*(?:官方)?(?:紧急)?求助|永久免费|5\s*秒免费分诊|24\s*小时免费热线|免费热线"
)
FORBIDDEN_INTERNAL_JARGON = re.compile(
    r"诚实进度说明|首批内测筹备中|均已?去识别化|镜映|模式命名|7\s*簇分诊|双端同步|Offline Research Lens|Operations pulse|L0\s*支持性评估|本九宫格"
)
FORBIDDEN_MP_REDIRECT = re.compile(
    r"在微信小程序.{0,20}测一测|去微信小程序|在小程序里完成自评"
)
FORBIDDEN_VISIBLE_RAW_ID = re.compile(
    r">[^<]*\{\s*(?:item|card|pair|row)\.(?:card_id|worksheet_id)\s*\}[^<]*<"
)
FORBIDDEN_ADMIN_TOKEN = re.compile(
    r"X-Admin-Token|getStoredAdminToken|setStoredAdminToken|后台令牌"
)
FORBIDDEN_ADMIN_INTERNAL_CODE = re.compile(
    r"Offline Research Lens|Operations pulse|SafeHome Admin|SafeHome MVP|Research Platform|Human Review|Privacy request desk|Content Governance|Content Review|Assessment Worksheets|Content Management|Data Export|Student Profile|Deferred Page|T2[89]\b|T3[0-4]\b|code=\"(?:AFFECT|SEMANTIC|TOPOLOGY)\""
)

# Matches quoted string literals or JSX/WXML visible text nodes containing middle-dot ·
STRING_LITERAL_RE = re.compile(r"""(?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`)""")
TAG_TEXT_RE = re.compile(r">([^<>]+)<")
BLOCK_COMMENT_RE = re.compile(r"/\*.*?\*/", re.DOTALL)
HTML_COMMENT_RE = re.compile(r"<!--.*?-->", re.DOTALL)
LINE_COMMENT_RE = re.compile(r"(^|[^:])//.*$", re.MULTILINE)


def _strip_comments(text: str, ext: str) -> str:
    if ext in {".wxml", ".html"}:
        return HTML_COMMENT_RE.sub("", text)
    cleaned = BLOCK_COMMENT_RE.sub(lambda m: "\n" * m.group(0).count("\n"), text)
    cleaned = LINE_COMMENT_RE.sub(lambda m: m.group(1), cleaned)
    return cleaned


def _iter_web_files() -> list[Path]:
    files: list[Path] = []
    if not WEB_SRC.exists():
        return files
    for path in sorted(WEB_SRC.rglob("*")):
        if not path.is_file():
            continue
        if path.suffix.lower() not in {".ts", ".tsx"}:
            continue
        rel = str(path.relative_to(WEB_SRC)).replace("\\", "/")
        if any(s in rel for s in WEB_SKIP_SUBSTRINGS):
            continue
        if path.name in WEB_INTERNAL_ONLY_FILES:
            continue
        files.append(path)
    return files


def _iter_mp_files() -> list[Path]:
    files: list[Path] = []
    if not MP_SRC.exists():
        return files
    for path in sorted(MP_SRC.rglob("*")):
        if not path.is_file():
            continue
        if path.suffix.lower() not in {".js", ".wxml"}:
            continue
        rel = str(path.relative_to(MP_SRC)).replace("\\", "/")
        if any(s in rel for s in MP_SKIP_SUBSTRINGS):
            continue
        files.append(path)
    return files


def _line_has_user_middle_dot(line: str, ext: str) -> bool:
    if "·" not in line:
        return False
    # Ignore sanitizer/regex replacement definitions that explicitly strip "·"
    if "replace(" in line or "split(" in line or "RegExp(" in line:
        return False
    if ext == ".wxml":
        return True
    for match in STRING_LITERAL_RE.finditer(line):
        if "·" in match.group(0):
            return True
    for match in TAG_TEXT_RE.finditer(line):
        if "·" in match.group(1):
            return True
    # Raw JSX text line without angle brackets (multi-line JSX text block)
    stripped = line.strip()
    if stripped and not stripped.startswith(("*", "//", "import ", "export ", "const ", "let ", "type ", "interface ")):
        if "·" in stripped and not any(tok in stripped for tok in ("=>", "===", "!==", "&&", "||")):
            return True
    return False


def _iter_admin_files() -> list[Path]:
    files: list[Path] = []
    if not WEB_SRC.exists():
        return files
    for path in sorted(WEB_SRC.rglob("*")):
        if not path.is_file() or path.suffix.lower() not in {".ts", ".tsx"}:
            continue
        if path.name in WEB_INTERNAL_ONLY_FILES:
            files.append(path)
    return files


def scan_admin_file(path: Path) -> list[dict]:
    raw = path.read_text(encoding="utf-8", errors="ignore")
    ext = path.suffix.lower()
    stripped = _strip_comments(raw, ext)
    rel = str(path.relative_to(ROOT)).replace("\\", "/")
    findings: list[dict] = []
    for lineno, line in enumerate(stripped.splitlines(), start=1):
        for match in FORBIDDEN_ADMIN_TOKEN.finditer(line):
            findings.append({
                "platform": "admin",
                "rule": "forbidden-admin-token",
                "file": rel,
                "line": lineno,
                "match": match.group(0),
                "snippet": line.strip()[:120],
            })
        for match in FORBIDDEN_ADMIN_INTERNAL_CODE.finditer(line):
            findings.append({
                "platform": "admin",
                "rule": "forbidden-admin-internal-code",
                "file": rel,
                "line": lineno,
                "match": match.group(0),
                "snippet": line.strip()[:120],
            })
        if _line_has_user_middle_dot(line, ext):
            findings.append({
                "platform": "admin",
                "rule": "forbidden-middle-dot",
                "file": rel,
                "line": lineno,
                "match": "·",
                "snippet": line.strip()[:120],
            })
    return findings


def scan_file(path: Path, platform: str) -> list[dict]:
    raw = path.read_text(encoding="utf-8", errors="ignore")
    ext = path.suffix.lower()
    stripped = _strip_comments(raw, ext)
    rel = str(path.relative_to(ROOT)).replace("\\", "/")
    findings: list[dict] = []

    for lineno, line in enumerate(stripped.splitlines(), start=1):
        # Skip sanitizer/regex definitions in parentCopySanitizer.ts
        if path.name == "parentCopySanitizer.ts":
            continue
        for match in FORBIDDEN_FREE_EMERGENCY.finditer(line):
            findings.append({
                "platform": platform,
                "rule": "forbidden-free-emergency",
                "file": rel,
                "line": lineno,
                "match": match.group(0),
                "snippet": line.strip()[:120],
            })
        for match in FORBIDDEN_INTERNAL_JARGON.finditer(line):
            findings.append({
                "platform": platform,
                "rule": "forbidden-internal-jargon",
                "file": rel,
                "line": lineno,
                "match": match.group(0),
                "snippet": line.strip()[:120],
            })
        if platform == "web":
            for match in FORBIDDEN_MP_REDIRECT.finditer(line):
                findings.append({
                    "platform": platform,
                    "rule": "forbidden-mp-redirect",
                    "file": rel,
                    "line": lineno,
                    "match": match.group(0),
                    "snippet": line.strip()[:120],
                })
            for match in FORBIDDEN_VISIBLE_RAW_ID.finditer(line):
                findings.append({
                    "platform": platform,
                    "rule": "forbidden-visible-raw-id",
                    "file": rel,
                    "line": lineno,
                    "match": match.group(0),
                    "snippet": line.strip()[:120],
                })
        if _line_has_user_middle_dot(line, ext):
            findings.append({
                "platform": platform,
                "rule": "forbidden-middle-dot",
                "file": rel,
                "line": lineno,
                "match": "·",
                "snippet": line.strip()[:120],
            })
    return findings


def _iter_content_files() -> list[Path]:
    files: list[Path] = []
    for name in CONTENT_TARGET_FILES:
        path = CONTENT_SRC / name
        if path.is_file():
            files.append(path)
    return files


def _iter_content_visible_strings(obj, path: str = "", current_key: str = ""):
    if isinstance(obj, dict):
        for key, value in obj.items():
            if key in CONTENT_SKIP_FIELDS:
                continue
            child_path = f"{path}.{key}" if path else str(key)
            yield from _iter_content_visible_strings(value, child_path, str(key))
    elif isinstance(obj, list):
        for index, item in enumerate(obj):
            yield from _iter_content_visible_strings(item, f"{path}[{index}]", current_key)
    elif isinstance(obj, str):
        if current_key in CONTENT_USER_VISIBLE_FIELDS:
            yield path, obj


def scan_content_file(path: Path) -> list[dict]:
    try:
        payload = json.loads(path.read_text(encoding="utf-8-sig"))
    except (OSError, json.JSONDecodeError):
        return []
    try:
        rel = str(path.resolve().relative_to(ROOT.resolve())).replace("\\", "/")
    except ValueError:
        rel = path.name
    findings: list[dict] = []
    for field_path, text in _iter_content_visible_strings(payload):
        for match in FORBIDDEN_FREE_EMERGENCY.finditer(text):
            findings.append({
                "platform": "content",
                "rule": "forbidden-free-emergency",
                "file": rel,
                "field": field_path,
                "match": match.group(0),
                "snippet": text.strip()[:120],
            })
        for match in FORBIDDEN_INTERNAL_JARGON.finditer(text):
            findings.append({
                "platform": "content",
                "rule": "forbidden-internal-jargon",
                "file": rel,
                "field": field_path,
                "match": match.group(0),
                "snippet": text.strip()[:120],
            })
        if "·" in text:
            findings.append({
                "platform": "content",
                "rule": "forbidden-middle-dot",
                "file": rel,
                "field": field_path,
                "match": "·",
                "snippet": text.strip()[:120],
            })
    return findings


def main() -> int:
    parser = argparse.ArgumentParser(description="Check Web 2C, MiniProgram & content JSON against DESIGN.md anti-AI-slop rules.")
    parser.add_argument("--scope", choices=("all", "web", "miniprogram", "admin", "content"), default="all")
    parser.add_argument("--include-content", action="store_true", help="Also scan user-facing whitelist fields in content JSON files.")
    parser.add_argument("--report-only", action="store_true", help="Print JSON summary without non-zero exit.")
    parser.add_argument("--json", action="store_true", help="Emit full findings as JSON.")
    args = parser.parse_args()

    findings: list[dict] = []
    scanned = {"web": 0, "miniprogram": 0, "admin": 0, "content": 0}
    if args.scope in ("all", "web"):
        for f in _iter_web_files():
            scanned["web"] += 1
            findings.extend(scan_file(f, "web"))
    if args.scope in ("all", "miniprogram"):
        for f in _iter_mp_files():
            scanned["miniprogram"] += 1
            findings.extend(scan_file(f, "miniprogram"))
    if args.scope == "admin":
        for f in _iter_admin_files():
            scanned["admin"] += 1
            findings.extend(scan_admin_file(f))
    if args.scope in ("all", "content") or args.include_content:
        for f in _iter_content_files():
            scanned["content"] += 1
            findings.extend(scan_content_file(f))

    by_rule: dict[str, int] = {}
    by_platform: dict[str, int] = {"web": 0, "miniprogram": 0, "admin": 0, "content": 0}
    by_file: dict[str, int] = {}
    for item in findings:
        by_rule[item["rule"]] = by_rule.get(item["rule"], 0) + 1
        by_platform[item["platform"]] = by_platform.get(item["platform"], 0) + 1
        by_file[item["file"]] = by_file.get(item["file"], 0) + 1

    summary = {
        "ok": len(findings) == 0,
        "scope": args.scope,
        "scanned_files": scanned,
        "total_violations": len(findings),
        "by_platform": by_platform,
        "by_rule": by_rule,
        "top_files": sorted(by_file.items(), key=lambda kv: (-kv[1], kv[0]))[:25],
    }
    if args.json:
        summary["findings"] = findings
    print(json.dumps(summary, ensure_ascii=False, indent=2))
    if not args.report_only and findings:
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
