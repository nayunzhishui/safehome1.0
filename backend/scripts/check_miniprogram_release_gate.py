# Author: Antigravity | Date: 2026-12-01 | Tool created by Antigravity
"""Fail closed on mini-program package, style, LF, card-nesting, workshop, icon and static-route regressions."""

from __future__ import annotations

import argparse
from html.parser import HTMLParser
import json
from pathlib import Path
import re
import subprocess


ROOT = Path(__file__).resolve().parents[2]
DEFAULT_MAX_MAIN_BYTES = 1450000
EXPECTED_WORKSHOP_KEYS = (
    "referee",
    "pie",
    "experiment",
    "up",
    "phrases",
    "rule",
    "bedtime",
    "compare",
    "handoff",
    "repair",
)
_JOURNAL_SLIP_CLASS_RE = re.compile(r"(?:^|\s)journal-slip(?:\s|$)")
_WORKSHOP_KEY_RE = re.compile(r"""\bkey\s*:\s*(["'])([a-z0-9_-]+)\1""")


def byte_sizes(total):
    return {"bytes": total, "KB": total / 1024, "MB": total / 1048576}


class _JournalSlipNestParser(HTMLParser):
    """Detect nested elements carrying the standalone `journal-slip` class in WXML."""

    def __init__(self):
        super().__init__(convert_charrefs=False)
        self.stack: list[tuple[str, bool]] = []
        self.nested: list[tuple[int, str]] = []

    def _is_journal_slip(self, attrs) -> bool:
        for name, value in attrs:
            if name == "class" and value and _JOURNAL_SLIP_CLASS_RE.search(value):
                return True
        return False

    def handle_starttag(self, tag, attrs):
        is_slip = self._is_journal_slip(attrs)
        if is_slip and any(flag for _, flag in self.stack):
            self.nested.append((self.getpos()[0], tag))
        self.stack.append((tag, is_slip))

    def handle_startendtag(self, tag, attrs):
        is_slip = self._is_journal_slip(attrs)
        if is_slip and any(flag for _, flag in self.stack):
            self.nested.append((self.getpos()[0], tag))

    def handle_endtag(self, tag):
        for index in range(len(self.stack) - 1, -1, -1):
            if self.stack[index][0] == tag:
                self.stack = self.stack[:index]
                break


def _clean_autocrlf_lf_paths(root: Path) -> set[str]:
    """On Windows with core.autocrlf=true, identify clean git-tracked files whose index blob is pure LF."""
    try:
        resolved_root = root.resolve()
        toplevel = subprocess.run(
            ["git", "rev-parse", "--show-toplevel"],
            cwd=resolved_root,
            capture_output=True,
            text=True,
            encoding="utf-8",
            check=False,
        )
        if toplevel.returncode != 0:
            return set()
        repo_root = Path(toplevel.stdout.strip()).resolve()
        rel_root = resolved_root.relative_to(repo_root).as_posix()
        autocrlf = subprocess.run(
            ["git", "config", "--bool", "core.autocrlf"],
            cwd=repo_root,
            capture_output=True,
            text=True,
            encoding="utf-8",
            check=False,
        )
        if autocrlf.returncode != 0 or autocrlf.stdout.strip().lower() != "true":
            return set()

        eol_proc = subprocess.run(
            ["git", "ls-files", "--eol", "--", rel_root],
            cwd=repo_root,
            capture_output=True,
            text=True,
            encoding="utf-8",
            check=False,
        )
        if eol_proc.returncode != 0:
            return set()
        prefix = f"{rel_root}/" if rel_root and rel_root != "." else ""
        index_lf_paths: set[str] = set()
        for line in eol_proc.stdout.splitlines():
            if "\t" not in line:
                continue
            meta, repo_rel = line.split("\t", 1)
            if "i/lf" not in meta.split():
                continue
            if prefix and repo_rel.startswith(prefix):
                index_lf_paths.add(repo_rel[len(prefix):])
            elif not prefix:
                index_lf_paths.add(repo_rel)

        status_proc = subprocess.run(
            ["git", "status", "--porcelain", "-z", "--", rel_root],
            cwd=repo_root,
            capture_output=True,
            check=False,
        )
        dirty_paths: set[str] = set()
        if status_proc.returncode == 0:
            entries = status_proc.stdout.split(b"\0")
            idx = 0
            while idx < len(entries):
                raw_entry = entries[idx]
                idx += 1
                if len(raw_entry) < 4:
                    continue
                status_xy = raw_entry[:2].decode("utf-8", errors="ignore")
                repo_rel = raw_entry[3:].decode("utf-8", errors="ignore")
                if prefix and repo_rel.startswith(prefix):
                    dirty_paths.add(repo_rel[len(prefix):])
                elif not prefix:
                    dirty_paths.add(repo_rel)
                if "R" in status_xy or "C" in status_xy:
                    idx += 1
        return index_lf_paths - dirty_paths
    except (OSError, ValueError):
        return set()


def _extract_workshop_keys(source: str, const_name: str) -> set[str]:
    match = re.search(rf"const\s+{re.escape(const_name)}\s*=\s*\[(.*?)\];", source, re.S)
    block = match.group(1) if match else source
    return {m.group(2) for m in _WORKSHOP_KEY_RE.finditer(block)}


def _check_workshops(root: Path, package_roots: list[str], reject) -> None:
    should_check = (
        root.resolve() == (ROOT / "apps/miniprogram").resolve()
        or "subpackages/workshops" in package_roots
        or (root / "subpackages/workshops").exists()
    )
    if not should_check:
        return
    if "subpackages/workshops" not in package_roots:
        reject("workshops_subpackage_required", "app.json")
        return

    required_files = (
        "subpackages/workshops/pages/workshop-hub/index.js",
        "subpackages/workshops/pages/workshop-hub/index.wxml",
        "subpackages/workshops/utils/workshopSeriesEngine.js",
        "subpackages/workshops/utils/workshopExtensionEngine.js",
    )
    missing_files = [rel for rel in required_files if not (root / rel).is_file()]
    if missing_files:
        reject("workshops_incomplete", "subpackages/workshops", missing_files=missing_files)
        return

    series_src = (root / "subpackages/workshops/utils/workshopSeriesEngine.js").read_text(encoding="utf-8-sig")
    ext_src = (root / "subpackages/workshops/utils/workshopExtensionEngine.js").read_text(encoding="utf-8-sig")
    declared = _extract_workshop_keys(series_src, "WORKSHOP_CATALOG") | _extract_workshop_keys(
        ext_src, "EXTENSION_WORKSHOPS"
    )
    missing_keys = [key for key in EXPECTED_WORKSHOP_KEYS if key not in declared]
    if missing_keys:
        reject(
            "workshops_incomplete",
            "subpackages/workshops",
            missing=missing_keys,
            expected=list(EXPECTED_WORKSHOP_KEYS),
        )


def check(root, max_main_bytes=DEFAULT_MAX_MAIN_BYTES, max_main_pages=16):
    violations = []
    sizes = {}

    def reject(rule, path, **details):
        violations.append({"rule": rule, "path": path, **details})

    try:
        root = Path(root)
        manifest = json.loads((root / "app.json").read_text(encoding="utf-8"))
        packages = manifest.get("subpackages", [])
        package_roots = [package["root"].strip("/") for package in packages]
        main_pages = manifest["pages"]
        routes = main_pages + [
            f"{package['root'].strip('/')}/{page}"
            for package in packages for page in package["pages"]
        ]
        if "subpackages/tools" not in package_roots:
            reject("tools_subpackage_required", "app.json")
        if len(manifest.get("tabBar", {}).get("list", [])) != 3:
            reject("three_tabs_required", "app.json")
        if len(main_pages) != max_main_pages:
            reject("main_page_count", "app.json", actual=len(main_pages), expected=max_main_pages)
        if len(routes) != len(set(routes)):
            reject("duplicate_route", "app.json", actual=len(routes), unique=len(set(routes)))
        if len(routes) < 30:
            reject("minimum_page_whitelist", "app.json", actual=len(routes), minimum=30)
        for route in routes:
            if re.search(r"(?:^|/)(?:debug|integration-test)(?:/|$)", route):
                reject("forbidden_dev_route", route)
            if not (root / f"{route}.js").is_file() or not (root / f"{route}.wxml").is_file():
                reject("registered_page_missing", route)
        for tab in manifest.get("tabBar", {}).get("list", []):
            if tab.get("pagePath") not in main_pages:
                reject("tab_route_not_main_page", "app.json", route=tab.get("pagePath"))

        _check_workshops(root, package_roots, reject)

        files = sorted(path for path in root.rglob("*") if path.is_file())
        totals = {"main": 0, **{name: 0 for name in package_roots}}
        whitelist = {"/" + route for route in routes}
        clean_autocrlf_lf: set[str] | None = None
        for path in files:
            relative = path.relative_to(root).as_posix()
            package = next((name for name in package_roots if relative.startswith(name + "/")), "main")
            totals[package] += path.stat().st_size
            if path.suffix not in {".js", ".wxs", ".json", ".wxml", ".wxss"}:
                continue
            raw_bytes = path.read_bytes()
            if b"\r\n" in raw_bytes and relative != "project.private.config.json":
                if clean_autocrlf_lf is None:
                    clean_autocrlf_lf = _clean_autocrlf_lf_paths(root)
                if relative not in clean_autocrlf_lf:
                    reject("crlf_line_ending", relative)
            source = raw_bytes.decode("utf-8-sig")
            for rule, pattern in (
                ("legacy_canvas_context", r"\bcreateCanvasContext\b"),
                ("legacy_canvas_id", r"\bcanvas-id\s*="),
            ):
                for match in re.finditer(pattern, source):
                    reject(rule, relative, line=source.count("\n", 0, match.start()) + 1)
            if path.suffix == ".wxss" and relative != "app.wxss":
                styles = re.sub(r"/\*.*?\*/", "", source, flags=re.S)
                for match in re.finditer(r"font-size\s*:\s*(-?[\d.]+)rpx\b", styles, re.I):
                    if float(match[1]) < 26:
                        reject("small_font", relative, value=match[0])
                for match in re.finditer(r"font-weight\s*:\s*(bold(?:er)?|[\d.]+)\b", styles, re.I):
                    if match[1].lower().startswith("bold") or float(match[1]) >= 700:
                        reject("heavy_font", relative, value=match[0])
                for rule, pattern in (
                    ("raw_hex_color", r"#[0-9a-f]{3,8}\b"),
                    ("gradient", r"(?:linear|radial)-gradient\s*\("),
                ):
                    for match in re.finditer(pattern, styles, re.I):
                        reject(rule, relative, value=match[0])
            if path.suffix == ".wxml":
                template = re.sub(r"<!--.*?-->", "", source, flags=re.S)
                parser = _JournalSlipNestParser()
                parser.feed(template)
                for line_no, tag in parser.nested:
                    reject("nested_journal_slip", relative, line=line_no, tag=tag)
                for tag in re.findall(r"<p3-icon\b[^>]*>", template, re.S):
                    attributes = dict((match[1], match[3]) for match in re.finditer(
                        r'''\b(name|size|tone)\s*=\s*(["'])(.*?)\2''', tag, re.S
                    ))
                    values = {"name": "", "size": "24", "tone": "ink", **attributes}
                    if any("{{" in value for value in values.values()):
                        continue
                    icon = "assets/icons/p3/{name}-{size}-{tone}.svg".format(**values)
                    if not (root / icon).is_file():
                        reject("missing_static_icon", relative, icon=icon)
            for match in re.finditer(r'''(["'\x60])(/(?:pages|subpackages)/[^"'\x60\s<>]+)\1''', source):
                if re.search(r"\.startsWith\(\s*$", source[max(0, match.start() - 30):match.start()]):
                    continue
                route = re.split(r"[?#]|\$\{", match[2], maxsplit=1)[0]
                dynamic_prefix = "$" + "{" in match[2] and route.endswith("/")
                if "{{" not in route and not dynamic_prefix and route not in whitelist:
                    reject("static_route_dead_link", relative, route=route)
        sizes = {name: byte_sizes(total) for name, total in totals.items()}
        if totals["main"] >= max_main_bytes:
            reject("main_package_size", ".", actual_bytes=totals["main"], exclusive_limit=max_main_bytes)
        if (root / "services/api-contract.generated.js").exists():
            reject("full_api_contract_forbidden", "services/api-contract.generated.js")
    except (OSError, ValueError, KeyError, TypeError, AttributeError) as exc:
        reject("invalid_miniprogram", ".", message=str(exc))
    return {"ok": not violations, "packages": sizes, "violations": violations}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--miniprogram-dir", type=Path, default=ROOT / "apps/miniprogram")
    parser.add_argument("--max-main-bytes", type=int, default=DEFAULT_MAX_MAIN_BYTES)
    parser.add_argument("--max-main-pages", type=int, default=16)
    args = parser.parse_args()
    result = check(args.miniprogram_dir, args.max_main_bytes, args.max_main_pages)
    print(json.dumps(result, ensure_ascii=False, indent=2))
    return 0 if result["ok"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
