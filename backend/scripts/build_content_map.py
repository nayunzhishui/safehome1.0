"""B6 由内容盘点表生成内容地图初稿。

    python backend/scripts/build_content_map.py --inventory "D:/桌面/Desktop/2026.10work/内容库/00_现有内容盘点_内容地图初稿.csv"

盘点表在 Excel 里改，改完另存为 CSV（UTF-8）再运行，后端不为此加 openpyxl 依赖。
输出 content/content_map.json：已有条目保留人工补的标签，只补新增条目。
见 docs/11_商业化开发/开发框架.md 第 8 节。
"""

from __future__ import annotations

import argparse
import csv
import json
import re
import sys
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parents[2]
CONTENT_PATH = PROJECT_ROOT / "content" / "content_map.json"

if str(PROJECT_ROOT / "backend") not in sys.path:
    sys.path.insert(0, str(PROJECT_ROOT / "backend"))

from services.content_map_service import (  # noqa: E402
    ECO_LAYERS,
    SCENES,
    SOURCE_TYPES,
    parse_content_id,
    validate_references,
)


def _split_cell(value) -> list[str]:
    return [part.strip() for part in re.split(r"[;|,，]", str(value or "")) if part.strip()]


def _normalize_row(row: dict, problems: list[str]) -> dict | None:
    content_id = str(row.get("id") or "").strip()
    try:
        content_type, _item_id = parse_content_id(content_id)
    except ValueError as exc:
        problems.append(f"{content_id or '<空>'}：{exc}")
        return None
    if row.get("type") and str(row["type"]).strip() != content_type:
        problems.append(f"{content_id}：类型与编号不一致")
        return None
    title = str(row.get("title") or "").strip()
    if not title:
        problems.append(f"{content_id}：缺少 title")
        return None
    try:
        step = int(str(row.get("step") or "").strip() or 0)
    except ValueError:
        step = 0
    if step not in {1, 2, 3, 4, 5}:
        problems.append(f"{content_id}：step 必须是 1–5")
        return None
    scenes = [scene for scene in _split_cell(row.get("scenes")) if scene in SCENES]
    eco_layer = str(row.get("eco_layer") or "").strip()
    if eco_layer and eco_layer not in ECO_LAYERS:
        problems.append(f"{content_id}：eco_layer 不在允许范围")
        return None
    source_type = str(row.get("source_type") or "literature").strip()
    if source_type not in SOURCE_TYPES:
        problems.append(f"{content_id}：source_type 不在允许范围")
        return None
    access = str(row.get("access") or "free").strip()
    if access not in {"free", "paid"}:
        problems.append(f"{content_id}：access 只能是 free / paid")
        return None
    status = str(row.get("status") or "draft").strip()
    if status not in {"draft", "published"}:
        problems.append(f"{content_id}：status 只能是 draft / published")
        return None
    next_ids = []
    for next_id in _split_cell(row.get("next")):
        try:
            parse_content_id(next_id)
        except ValueError as exc:
            problems.append(f"{content_id}：next {next_id}（{exc}）")
            continue
        next_ids.append(next_id)
    return {
        "id": content_id,
        "type": content_type,
        "title": title,
        "step": step,
        "scenes": scenes,
        "eco_layer": eco_layer or None,
        "source_type": source_type,
        "access": access,
        "status": status,
        "next": next_ids,
    }


def merge_rows(existing: dict, rows: list[dict]) -> tuple[dict, list[str]]:
    """已有条目保留人工补的标签；只追加新编号。返回 (payload, problems)。"""
    payload = json.loads(json.dumps(existing, ensure_ascii=False))
    items = payload.setdefault("items", [])
    known = {str(item.get("id")) for item in items if isinstance(item, dict)}
    problems: list[str] = []
    for row in rows:
        normalized = _normalize_row(row, problems)
        if normalized is None or normalized["id"] in known:
            continue
        items.append(normalized)
        known.add(normalized["id"])
    return payload, problems


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="由盘点表生成内容地图初稿")
    parser.add_argument("--inventory", required=True, help="盘点表导出的 CSV（UTF-8）")
    parser.add_argument("--dry-run", action="store_true", help="只打印差异，不写文件")
    args = parser.parse_args(argv)

    existing = json.loads(CONTENT_PATH.read_text(encoding="utf-8"))
    with open(args.inventory, encoding="utf-8-sig", newline="") as handle:
        rows = list(csv.DictReader(handle))
    payload, problems = merge_rows(existing, rows)
    problems = problems + validate_references(payload)
    if problems:
        print(json.dumps({"ok": False, "problems": problems}, ensure_ascii=False, indent=2))
        return 1

    old_count = len(existing.get("items", []))
    new_count = len(payload.get("items", []))
    if not args.dry_run:
        CONTENT_PATH.write_text(
            json.dumps(payload, ensure_ascii=False, indent=2) + "\n",
            encoding="utf-8",
        )
    print(
        json.dumps(
            {
                "ok": True,
                "dry_run": args.dry_run,
                "added": new_count - old_count,
                "total": new_count,
                "written": str(CONTENT_PATH),
            },
            ensure_ascii=False,
            indent=2,
        )
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
