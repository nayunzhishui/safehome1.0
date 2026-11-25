"""B6 由内容盘点表生成内容地图初稿。

    python backend/scripts/build_content_map.py --inventory "D:/桌面/Desktop/2026.10work/内容库/00 现有内容地图.csv"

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


TYPE_ALIASES = {
    "视频": "video",
    "短课": "course",
    "陪伴案例": "story",
    "文章": "article",
    "训练卡": "card",
    "量表": "worksheet",
}
STEP_ALIASES = {
    "知道": 1,
    "理解": 2,
    "会做": 3,
    "一起做": 4,
    "个别辅导": 5,
}
ECO_LAYER_ALIASES = {
    "家庭内": "family",
    "家校之间": "family_school",
    "父母工作": "parent_work",
    "更大的环境": "wider_environment",
}
SOURCE_TYPE_ALIASES = {
    "真实": "real",
    "真实经验": "real",
    "真实故事": "real",
    "文献": "literature",
    "文献改编": "literature",
    "AI": "ai",
    "AI生成": "ai",
    "ai": "ai",
}
ACCESS_ALIASES = {
    "免费": "free",
    "付费": "paid",
}
STATUS_ALIASES = {
    "草稿": "draft",
    "已发布": "published",
    "发布": "published",
}


def _split_cell(value) -> list[str]:
    return [part.strip() for part in re.split(r"[;|,，、]", str(value or "")) if part.strip()]


def _pick_cell(row: dict, *keys: str) -> str:
    for key in keys:
        value = row.get(key)
        if value is not None and str(value).strip() != "":
            return str(value).strip()
    return ""


def _normalize_row(row: dict, problems: list[str]) -> dict | None:
    content_id = _pick_cell(row, "id", "编号")
    try:
        content_type, _item_id = parse_content_id(content_id)
    except ValueError as exc:
        problems.append(f"{content_id or '<空>'}：{exc}")
        return None
    raw_type = _pick_cell(row, "type", "类型")
    mapped_type = TYPE_ALIASES.get(raw_type, raw_type)
    if mapped_type and mapped_type != content_type:
        problems.append(f"{content_id}：类型与编号不一致")
        return None
    title = _pick_cell(row, "title", "标题")
    if not title:
        problems.append(f"{content_id}：缺少 title")
        return None
    raw_step = _pick_cell(row, "step", "台阶")
    if raw_step in STEP_ALIASES:
        step = STEP_ALIASES[raw_step]
    else:
        try:
            step = int(raw_step or 0)
        except ValueError:
            step = 0
    if step not in {1, 2, 3, 4, 5}:
        problems.append(f"{content_id}：step 必须是 1–5")
        return None
    scenes = [scene for scene in _split_cell(_pick_cell(row, "scenes", "场景")) if scene in SCENES]
    raw_eco = _pick_cell(row, "eco_layer", "生态层")
    eco_layer = ECO_LAYER_ALIASES.get(raw_eco, raw_eco)
    if eco_layer and eco_layer not in ECO_LAYERS:
        problems.append(f"{content_id}：eco_layer 不在允许范围")
        return None
    raw_source = _pick_cell(row, "source_type", "来源类型") or "literature"
    source_type = SOURCE_TYPE_ALIASES.get(raw_source, raw_source)
    if source_type not in SOURCE_TYPES:
        problems.append(f"{content_id}：source_type 不在允许范围")
        return None
    raw_access = _pick_cell(row, "access", "免费或付费") or "free"
    access = ACCESS_ALIASES.get(raw_access, raw_access)
    if access not in {"free", "paid"}:
        problems.append(f"{content_id}：access 只能是 free / paid")
        return None
    raw_status = _pick_cell(row, "status", "状态") or "draft"
    status = STATUS_ALIASES.get(raw_status, raw_status)
    if status not in {"draft", "published"}:
        problems.append(f"{content_id}：status 只能是 draft / published")
        return None
    next_ids = []
    for next_id in _split_cell(_pick_cell(row, "next", "下一步（编号，用分号隔开）", "下一步")):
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
