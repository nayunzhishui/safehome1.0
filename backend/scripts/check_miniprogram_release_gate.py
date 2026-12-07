# Author: Antigravity | Date: 2026-12-01 | Tool created by Antigravity
"""Fail closed on mini-program package, style, icon and static-route regressions."""

from __future__ import annotations

import argparse
import json
from pathlib import Path
import re


ROOT = Path(__file__).resolve().parents[2]


def byte_sizes(total):
    return {"bytes": total, "KB": total / 1024, "MB": total / 1048576}


def check(root, max_main_bytes=1468006, max_main_pages=16):
    violations = []
    sizes = {}

    def reject(rule, path, **details):
        violations.append({"rule": rule, "path": path, **details})

    try:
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

        files = sorted(path for path in root.rglob("*") if path.is_file())
        totals = {"main": 0, **{name: 0 for name in package_roots}}
        whitelist = {"/" + route for route in routes}
        for path in files:
            relative = path.relative_to(root).as_posix()
            package = next((name for name in package_roots if relative.startswith(name + "/")), "main")
            totals[package] += path.stat().st_size
            if path.suffix not in {".js", ".wxs", ".json", ".wxml", ".wxss"}:
                continue
            source = path.read_text(encoding="utf-8-sig")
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
    parser.add_argument("--max-main-bytes", type=int, default=1468006)
    parser.add_argument("--max-main-pages", type=int, default=16)
    args = parser.parse_args()
    result = check(args.miniprogram_dir, args.max_main_bytes, args.max_main_pages)
    print(json.dumps(result, ensure_ascii=False, indent=2))
    return 0 if result["ok"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
