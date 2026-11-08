"""B6 内容地图。

见 docs/11_商业化开发/开发框架.md 第 8 节。
编号格式“类型:id”。card 在 training_cards.json，course 在 courses.json，worksheet 在 assessment_worksheets.json，
video、article、story 在 content_map.json 自己的条目里。
"""

from __future__ import annotations

from database import load_content_json


CONTENT_MAP_FILE = "content_map.json"
CONTENT_TYPES = ("card", "course", "video", "article", "story", "worksheet")
STEPS = {1: "知道", 2: "理解", 3: "会做", 4: "一起做", 5: "个别辅导"}
SCENES = ("作业拖延", "睡前冲突", "手机使用", "出门准备", "亲子沟通", "其他")
ECO_LAYERS = ("family", "family_school", "parent_work", "wider_environment")
SOURCE_TYPES = ("real", "literature", "ai")
PUBLISHED_STATUSES = {"published"}


class ContentMapError(ValueError):
    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code


def parse_content_id(content_id: str) -> tuple[str, str]:
    """"card:three_second_pause" → ("card", "three_second_pause")；格式不对或类型不在 CONTENT_TYPES 里抛 ValueError。"""
    value = str(content_id or "").strip()
    if ":" not in value:
        raise ValueError("内容编号需要“类型:id”格式")
    content_type, item_id = value.split(":", 1)
    content_type = content_type.strip()
    item_id = item_id.strip()
    if content_type not in CONTENT_TYPES or not item_id:
        raise ValueError("内容类型或编号不正确")
    return content_type, item_id


def load_content_map() -> dict:
    payload = load_content_json(CONTENT_MAP_FILE)
    if not isinstance(payload, dict):
        raise ContentMapError("content_map_invalid", "内容地图格式不正确。")
    items = payload.get("items")
    if not isinstance(items, list):
        raise ContentMapError("content_map_invalid", "内容地图缺少 items。")
    return payload


def _published_items(payload: dict) -> dict[str, dict]:
    return {
        str(item.get("id")): item
        for item in payload.get("items", [])
        if isinstance(item, dict)
        and item.get("id")
        and item.get("status") in PUBLISHED_STATUSES
    }


def get_item(content_id: str) -> dict | None:
    parse_content_id(content_id)
    return _published_items(load_content_map()).get(str(content_id))


def get_next_steps(content_id: str, risk_level: str | None = None) -> list[dict]:
    """只返回已发布的条目；risk_level 为 high 时返回空列表，由页面显示求助入口。"""
    if str(risk_level or "").strip().lower() == "high":
        return []
    parse_content_id(content_id)
    published = _published_items(load_content_map())
    item = published.get(str(content_id))
    if item is None:
        return []
    next_ids = item.get("next") or []
    if not isinstance(next_ids, list):
        return []
    result = []
    for next_id in next_ids:
        target = published.get(str(next_id))
        if target is None:
            continue
        try:
            target_type, _ = parse_content_id(str(next_id))
        except ValueError:
            continue
        result.append(
            {
                "id": str(next_id),
                "type": target_type,
                "title": target.get("title") or str(next_id),
            }
        )
    return result


def validate_references(payload: dict | None = None) -> list[str]:
    """返回问题列表：编号不存在、缺少下一步、出现绕圈。空列表表示通过。"""
    payload = payload if payload is not None else load_content_map()
    items = [item for item in payload.get("items", []) if isinstance(item, dict)]
    problems: list[str] = []
    ids: set[str] = set()
    for item in items:
        content_id = str(item.get("id") or "").strip()
        try:
            content_type, _ = parse_content_id(content_id)
        except ValueError as exc:
            problems.append(f"编号格式不正确：{content_id or '<空>'}（{exc}）")
            continue
        if item.get("type") != content_type:
            problems.append(f"类型与编号不一致：{content_id}")
        if content_id in ids:
            problems.append(f"编号重复：{content_id}")
        ids.add(content_id)

    graph: dict[str, list[str]] = {}
    for item in items:
        content_id = str(item.get("id") or "").strip()
        if content_id not in ids:
            continue
        next_ids = item.get("next")
        if not isinstance(next_ids, list) or not next_ids:
            problems.append(f"缺少下一步：{content_id}")
            continue
        graph[content_id] = []
        for next_id in next_ids:
            next_id = str(next_id)
            try:
                parse_content_id(next_id)
            except ValueError:
                problems.append(f"下一步编号格式不正确：{content_id} → {next_id}")
                continue
            if next_id not in ids:
                problems.append(f"下一步不存在：{content_id} → {next_id}")
                continue
            graph[content_id].append(next_id)

    visiting: set[str] = set()
    visited: set[str] = set()

    def walk(node: str) -> None:
        if node in visiting:
            problems.append(f"出现绕圈：{node}")
            return
        if node in visited:
            return
        visiting.add(node)
        for target in graph.get(node, []):
            walk(target)
        visiting.discard(node)
        visited.add(node)

    for node in graph:
        walk(node)
    return sorted(set(problems))
