# Author: Antigravity | Date: 2026-12-01 | Tool created by Antigravity
"""Verify the built public entry exists and contains no internal/admin bundles."""

from __future__ import annotations

import argparse
from html.parser import HTMLParser
import json
from pathlib import Path
from urllib.parse import unquote, urlsplit


ROOT = Path(__file__).resolve().parents[2]
FORBIDDEN_SYMBOLS = (
    "echarts", "zrender", "/dashboard", "/ai-sandbox", "/research/analysis",
    "TherapeuticAssessment", "SupervisionManagement", "CompanionSupervisionPage",
    "CompanionHomePage", "CompanionGrowthPage", "mock演示解锁",
)
CORE_2C_CHUNKS = ("LandingPage", "H5TriagePage", "H5CheckoutPage")


class EntryParser(HTMLParser):
    def __init__(self):
        super().__init__()
        self.modules = []
        self.stylesheets = []
        self.has_root = False

    def handle_starttag(self, tag, attributes):
        attributes = dict(attributes)
        self.has_root |= attributes.get("id") == "root"
        if tag == "script" and attributes.get("type") == "module" and attributes.get("src"):
            self.modules.append(attributes["src"])
        if tag == "link" and attributes.get("rel") == "stylesheet" and attributes.get("href"):
            self.stylesheets.append(attributes["href"])


def check(dist):
    violations = []
    scanned = 0
    try:
        entry = dist / "index.html"
        parser = EntryParser()
        parser.feed(entry.read_text(encoding="utf-8"))
        if not parser.has_root or not parser.modules or not parser.stylesheets:
            violations.append({"rule": "public_entry_incomplete", "path": "index.html"})
        for reference in parser.modules + parser.stylesheets:
            url = urlsplit(reference)
            relative = unquote(url.path).lstrip("/")
            asset = (dist / relative).resolve()
            if url.scheme or url.netloc or not asset.is_relative_to(dist.resolve()) or not asset.is_file():
                violations.append({"rule": "public_entry_asset_missing", "path": reference})
        for chunk in CORE_2C_CHUNKS:
            if not any(path.is_file() for path in (dist / "assets").glob(f"{chunk}-*.js")):
                violations.append({"rule": "core_2c_chunk_missing", "chunk": chunk})
        for path in sorted(dist.rglob("*")):
            if not path.is_file() or path.suffix.lower() not in {".js", ".css", ".html"}:
                continue
            scanned += 1
            source = path.read_text(encoding="utf-8").casefold()
            relative = path.relative_to(dist).as_posix()
            for symbol in FORBIDDEN_SYMBOLS:
                if symbol.casefold() in source or symbol.casefold() in relative.casefold():
                    violations.append({"rule": "internal_symbol_in_public_build", "path": relative, "symbol": symbol})
    except (OSError, ValueError) as exc:
        violations.append({"rule": "public_build_unreadable", "message": str(exc)})
    return {"ok": not violations, "scanned_files": scanned, "violations": violations}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--dist-dir", type=Path, default=ROOT / "apps/web/dist")
    args = parser.parse_args()
    result = check(args.dist_dir)
    print(json.dumps(result, ensure_ascii=False, indent=2))
    return 0 if result["ok"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
