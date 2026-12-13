# Author: Antigravity | Date: 2026-12-01 | Tool created by Antigravity
"""内容目录、内容地图及可发布内容查询。"""
from __future__ import annotations
import hashlib
import json
import os
from copy import deepcopy
from pathlib import Path
from threading import RLock
from typing import Callable
from flask import current_app, has_app_context
from config import DEFAULT_CONTENT_DIR
from services import media_url_service
from services.media_url_service import DEFAULT_MEDIA_ROOT, EXPLAINER_ID_RE, EXPLAINER_ORIENTATION_KEYS, EXPLAINER_TITLE_PREFIX_RE, INTERNAL_MEDIA_PATH_FIELDS, SCALE_EXPLAINERS_MANIFEST_FILE, _media_root_candidates
from services.release_gate_service import (
    CLINICAL_PREVIEW_BANNER,
    PRODUCTION_RELEASE_ENVS,
    _effective_release_env,
    PENDING_CLINICAL_REVIEW_STATUS,
    allow_pending_clinical_preview,
    content_release_gate,
    filter_and_decorate_clinical_items,
    is_pending_clinical_item,
)
CONTENT_MAP_FILE = "content_map.json"
STORIES_AND_CARDS_FILE = "stories_and_cards.json"
PHRASE_LIBRARY_FILE = "phrase_library.json"
POSTERS_MANIFEST_FILE = "knowledge_card_posters_manifest.json"
DIARY_TRAINING_MAP_FILE = "diary_training_map.json"
ASSESSMENT_TRAINING_MAP_FILE = "assessment_training_map.json"
FEEDBACK_RULES_FILE = "feedback_rules.json"
PERFECTIONISM_GRID_FILE = "parenting_perfectionism_grid.json"
CONTENT_TYPES = ("card", "course", "video", "article", "story", "worksheet")
PUBLISHED_STATUSES = {"published"}
STEPS = {1: "知道", 2: "理解", 3: "会做", 4: "一起做", 5: "个别辅导"}
SCENES = (
    "作业拖延", "睡前冲突", "手机使用", "出门准备", "亲子沟通", "妈妈耗竭",
    "考试出分", "周日返校", "伴侣温差", "专业求助", "跨诊断情绪", "情绪性养育",
    "自评与路径", "睡眠与支持", "养育完美主义", "其他",
)
ECO_LAYERS = ("family", "family_school", "parent_work", "wider_environment")
SOURCE_TYPES = ("real", "literature", "ai")
LIBRARY_DEFAULT_BOUNDARY_NOTICE = (
    "以下内容来自心理学文献整理与陪伴者经验，仅用于家庭日常情绪理解与陪伴支持，不构成心理诊断或治疗。"
)
class ContentMapError(ValueError):
    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code
def _safe_load_content(filename: str, loader: Callable[[str], dict] | None = None) -> dict:
    if loader is not None:
        try:
            payload = loader(filename)
        except (FileNotFoundError, OSError, ValueError):
            return {}
        return deepcopy(payload) if isinstance(payload, dict) else {}
    return deepcopy(_snapshot_payload(filename))
def parse_content_id(content_id: str) -> tuple[str, str]:
    value = str(content_id or "").strip()
    if ":" not in value:
        raise ValueError("内容编号需要“类型:id”格式")
    content_type, item_id = (part.strip() for part in value.split(":", 1))
    if content_type not in CONTENT_TYPES or not item_id:
        raise ValueError("内容类型或编号不正确")
    return content_type, item_id
def load_content_map(loader: Callable[[str], dict] | None = None) -> dict:
    payload = _safe_load_content(CONTENT_MAP_FILE, loader)
    if not isinstance(payload, dict):
        raise ContentMapError("content_map_invalid", "内容地图格式不正确。")
    if not isinstance(payload.get("items"), list):
        raise ContentMapError("content_map_invalid", "内容地图缺少 items。")
    return payload
def production_course_mode() -> bool:
    # 展示模式和临床预览开关均不能改变正式站点的课程权限。
    return _effective_release_env() in PRODUCTION_RELEASE_ENVS


def course_available(course: dict) -> bool:
    production = production_course_mode()
    return (
        isinstance(course, dict) and course.get("enabled", True) is True
        and (not production or course.get("review_status") == "production_approved")
        and content_release_gate(course, allow_preview=not production)["allowed"]
    )


def _published_items(payload: dict, loader=None) -> dict[str, dict]:
    published = {
        str(item.get("id")): item
        for item in payload.get("items", [])
        if isinstance(item, dict) and item.get("id") and item.get("status") in PUBLISHED_STATUSES
        and content_release_gate(item)["allowed"]
    }
    # 地图中的同名 course 节点仅是索引，不能替代 courses.json 的审批信息。
    if production_course_mode() and any(key.startswith("course:") for key in published):
        allowed_ids = {
            f"course:{course['id']}" for course in _safe_load_content("courses.json", loader).get("courses", [])
            if course_available(course) and course.get("id")
        }
        return {key: item for key, item in published.items() if not key.startswith("course:") or key in allowed_ids}
    return published


def _external_published_targets(loader: Callable[[str], dict] | None = None) -> dict[str, dict]:
    targets = {}
    for card in _safe_load_content("training_cards.json", loader).get("cards", []):
        if (
            isinstance(card, dict) and card.get("id") and card.get("enabled") is True
            and card.get("review_status") == "production_approved"
            and not is_pending_clinical_item(card) and content_release_gate(card)["allowed"]
        ):
            content_id = f"card:{card['id']}"
            targets[content_id] = {
                "id": content_id, "type": "card",
                "title": card.get("user_facing_title") or card.get("title") or content_id,
            }
    for course in _safe_load_content("courses.json", loader).get("courses", []):
        if course_available(course) and course.get("id"):
            content_id = f"course:{course['id']}"
            targets[content_id] = {"id": content_id, "type": "course", "title": course.get("title") or content_id}
    for worksheet in _safe_load_content("assessment_worksheets.json", loader).get("worksheets", []):
        if (
            isinstance(worksheet, dict) and worksheet.get("id")
            and (worksheet.get("enabled_for_user") is True or worksheet.get("enabled") is True)
        ):
            content_id = f"worksheet:{worksheet['id']}"
            targets[content_id] = {
                "id": content_id, "type": "worksheet",
                "title": worksheet.get("display_title") or worksheet.get("title")
                or worksheet.get("source_title") or content_id,
            }
    return targets
def get_item(
    content_id: str,
    *,
    map_loader: Callable[[], dict] | None = None,
    content_loader: Callable[[str], dict] | None = None,
) -> dict | None:
    parse_content_id(content_id)
    payload = map_loader() if map_loader else load_content_map(content_loader)
    return _published_items(payload, content_loader).get(str(content_id))
def load_library(scene: str | None = None, loader: Callable[[str], dict] | None = None) -> dict:
    payload = _safe_load_content(STORIES_AND_CARDS_FILE, loader)
    if not payload:
        return {"boundary_notice": LIBRARY_DEFAULT_BOUNDARY_NOTICE, "knowledge_cards": [], "stories": []}
    scene_filter = str(scene or "").strip()
    def filter_items(items) -> list[dict]:
        if not isinstance(items, list):
            return []
        selected = [
            item for item in items
            if isinstance(item, dict) and item.get("status") in PUBLISHED_STATUSES
            and (not scene_filter or str(item.get("scene") or "").strip() == scene_filter)
        ]
        return filter_and_decorate_clinical_items(selected)
    return {
        "boundary_notice": payload.get("boundary_notice") or LIBRARY_DEFAULT_BOUNDARY_NOTICE,
        "knowledge_cards": filter_items(payload.get("knowledge_cards")),
        "stories": filter_items(payload.get("stories")),
    }
def load_perfectionism_grid(loader: Callable[[str], dict] | None = None) -> dict:
    payload = _safe_load_content(PERFECTIONISM_GRID_FILE, loader)
    if not payload:
        return {
            "enabled": False, "available": False, "status": "unavailable",
            "review_status": PENDING_CLINICAL_REVIEW_STATUS, "enabled_for_production": False,
            "is_clinical_preview": False, "preview_banner": "", "cells": [], "count": 0,
            "boundary_notice": LIBRARY_DEFAULT_BOUNDARY_NOTICE,
        }
    gate = content_release_gate(payload)
    is_pending = is_pending_clinical_item(payload)
    if not gate["allowed"]:
        return {
            "enabled": False, "available": False, "status": "blocked_pending_clinical_review",
            "review_status": str(payload.get("review_status") or PENDING_CLINICAL_REVIEW_STATUS),
            "enabled_for_production": False, "is_clinical_preview": False, "preview_banner": "",
            "cells": [], "count": 0,
            "boundary_notice": "该九宫格自检内容尚在临床审校中，正式发布环境暂不开放。",
        }
    raw_cells = [cell for cell in (payload.get("cells") or []) if isinstance(cell, dict)]
    cells = [
        {**cell, "is_clinical_preview": True, "preview_banner": CLINICAL_PREVIEW_BANNER}
        if is_pending else dict(cell)
        for cell in raw_cells
    ]
    return {
        "enabled": True, "available": True, "status": "clinical_preview" if is_pending else "published",
        "schema": payload.get("schema") or "", "version": payload.get("version") or "",
        "updated_at": payload.get("updated_at") or "", "service_level": payload.get("service_level") or "L0",
        "display_name": payload.get("display_name") or "",
        "scoring_mode": payload.get("scoring_mode") or "non_scoring_self_reflection",
        "review_status": payload.get("review_status") or PENDING_CLINICAL_REVIEW_STATUS,
        "enabled_for_production": bool(payload.get("enabled_for_production", False)),
        "is_clinical_preview": bool(is_pending),
        "preview_banner": CLINICAL_PREVIEW_BANNER if is_pending else "",
        "non_scoring_invariants": payload.get("non_scoring_invariants") or {},
        "selection_rules": payload.get("selection_rules") or {},
        "de_labeling_guidance": payload.get("de_labeling_guidance") or {},
        "safety_redlines": payload.get("safety_redlines") or {},
        "boundary_notice": payload.get("boundary_notice") or LIBRARY_DEFAULT_BOUNDARY_NOTICE,
        "count": len(cells), "cells": cells,
    }
def load_phrase_library(scene: str | None = None, loader: Callable[[str], dict] | None = None) -> dict:
    payload = _safe_load_content(PHRASE_LIBRARY_FILE, loader)
    if not payload:
        return {
            "version": "", "boundary_notice": LIBRARY_DEFAULT_BOUNDARY_NOTICE, "voice_disclosure": "",
            "scenes": [], "phrases": [], "swaps": [], "parent_voices": [], "authority_refs": [],
        }
    scene_filter = str(scene or "").strip()
    def by_scene(items, legacy_ids=None) -> list[dict]:
        selected = filter_and_decorate_clinical_items(items)
        if legacy_ids is not None and not allow_pending_clinical_preview():
            # 仅历史条目未设审校字段。新编号、草稿或未知状态不能隐式发布。
            selected = [
                item for item in selected
                if item.get("review_status") == "production_approved"
                or ("review_status" not in item and item.get("id") in legacy_ids)
            ]
        return [item for item in selected if not scene_filter or str(item.get("scene") or "").strip() == scene_filter]

    phrases = by_scene(payload.get("phrases"), {f"P-{i:03d}" for i in range(1, 187)})
    swaps = by_scene(payload.get("swaps"), {f"G-{i:02d}" for i in range(1, 49)})
    scenes = by_scene(payload.get("scenes"))
    for entry in scenes:
        entry["phrase_count"] = sum(item.get("scene") == entry.get("scene") for item in phrases)
        entry["swap_count"] = sum(item.get("scene") == entry.get("scene") for item in swaps)
    return {
        "version": payload.get("version") or "", "updated_at": payload.get("updated_at") or "",
        "boundary_notice": payload.get("boundary_notice") or LIBRARY_DEFAULT_BOUNDARY_NOTICE,
        "voice_disclosure": payload.get("voice_disclosure") or "",
        "scenes": scenes, "phrases": phrases,
        "swaps": swaps, "parent_voices": by_scene(payload.get("parent_voices")),
        "authority_refs": payload.get("authority_refs") or [],
    }
def load_poster_manifest(loader: Callable[[str], dict] | None = None) -> dict:
    payload = _safe_load_content(POSTERS_MANIFEST_FILE, loader)
    if not payload:
        return {"version": "", "default_edition": "watercolor", "editions": [], "count": 0, "overview": None, "posters": []}
    return {
        "version": payload.get("version") or "", "updated_at": payload.get("updated_at") or "",
        "design_spec": payload.get("design_spec") or "", "default_edition": payload.get("default_edition") or "watercolor",
        "editions": payload.get("editions") or [],
        "count": int(payload.get("count") or len(payload.get("posters") or [])),
        "overview": payload.get("overview"), "posters": payload.get("posters") or [],
    }
def _media_loader(loader):
    return lambda filename: _safe_load_content(filename, loader)
def resolve_scale_explainer_video(
    explainer_id: str,
    orientation: str = "landscape",
    loader: Callable[[str], dict] | None = None,
) -> Path | str | None:
    return media_url_service.resolve_scale_explainer_video(
        explainer_id, orientation, loader=_media_loader(loader)
    )
def load_scale_explainers(worksheet_id: str | None = None, loader: Callable[[str], dict] | None = None) -> dict:
    return media_url_service.list_scale_explainers(worksheet_id, loader=_media_loader(loader))
list_scale_explainers = load_scale_explainers
def get_next_steps(
    content_id: str,
    risk_level: str | None = None,
    *,
    map_loader: Callable[[], dict] | None = None,
    content_loader: Callable[[str], dict] | None = None,
) -> list[dict]:
    if str(risk_level or "").strip().lower() == "high":
        return []
    parse_content_id(content_id)
    payload = map_loader() if map_loader else load_content_map(content_loader)
    published = _published_items(payload, content_loader)
    item = published.get(str(content_id))
    if item is None or not isinstance(item.get("next"), list):
        return []
    external = _external_published_targets(content_loader)
    result = []
    for next_id in item["next"]:
        key = str(next_id)
        target = published.get(key) or external.get(key)
        if target is None:
            continue
        try:
            target_type, _ = parse_content_id(key)
        except ValueError:
            continue
        result.append({"id": key, "type": target_type, "title": target.get("title") or key})
    return result
def validate_references(
    payload: dict | None = None,
    *,
    map_loader: Callable[[], dict] | None = None,
    content_loader: Callable[[str], dict] | None = None,
) -> list[str]:
    payload = payload if payload is not None else (map_loader() if map_loader else load_content_map(content_loader))
    items = [item for item in payload.get("items", []) if isinstance(item, dict)]
    problems, ids = [], set()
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
    external = _external_published_targets(content_loader)
    graph = {}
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
            if next_id in ids:
                graph[content_id].append(next_id)
            elif next_id not in external:
                problems.append(f"下一步不存在：{content_id} → {next_id}")
    visiting, visited = set(), set()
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
_SNAPSHOT_LOCK = RLock()
_SNAPSHOT = None
def _content_directory() -> Path:
    configured = current_app.config.get("CONTENT_DIR") if has_app_context() else None
    configured = configured or os.environ.get("CONTENT_DIR") or DEFAULT_CONTENT_DIR
    return Path(configured).resolve()
def _read_catalog_file(path: Path) -> dict:
    try:
        payload = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError, TypeError):
        return {}
    return payload if isinstance(payload, dict) else {}
def _build_catalog_snapshot(directory: Path) -> dict:
    files = {}
    try:
        paths = sorted(directory.glob("*.json"))
    except OSError:
        paths = []
    for path in paths:
        files[path.name] = _read_catalog_file(path)
    canonical = json.dumps({"directory": str(directory), "files": files}, ensure_ascii=False, sort_keys=True, separators=(",", ":"))
    digest = hashlib.sha1(canonical.encode("utf-8")).hexdigest()
    return {"directory": str(directory), "etag": f'"{digest}"', "files": files}
def _internal_catalog_snapshot() -> dict:
    global _SNAPSHOT
    directory = _content_directory()
    with _SNAPSHOT_LOCK:
        if _SNAPSHOT is None or _SNAPSHOT["directory"] != str(directory):
            _SNAPSHOT = _build_catalog_snapshot(directory)
        return _SNAPSHOT
def _snapshot_payload(filename: str) -> dict:
    return _internal_catalog_snapshot().get("files", {}).get(filename) or {}
def clear_catalog_snapshot() -> None:
    global _SNAPSHOT
    with _SNAPSHOT_LOCK:
        _SNAPSHOT = None
def get_catalog_snapshot() -> dict:
    return deepcopy(_internal_catalog_snapshot())
def get_catalog_etag() -> str:
    return str(_internal_catalog_snapshot()["etag"])
get_content_catalog_snapshot = get_catalog_snapshot; get_content_catalog_etag = get_catalog_etag
