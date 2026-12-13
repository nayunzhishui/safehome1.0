"""CDN 签名、媒体槽位和仅开发环境可用的本地视频解析。"""

from __future__ import annotations

import hashlib
import os
from pathlib import Path
import re
import secrets
import time
from urllib.parse import quote, unquote, urlsplit

from flask import current_app, has_app_context

from config import Config, DEFAULT_CONTENT_DIR, is_non_dev_env
from database import load_content_json
from services.release_gate_service import content_release_gate, is_production_release_env


SCALE_EXPLAINERS_MANIFEST_FILE = "scale_explainers_manifest.json"
DEFAULT_MEDIA_ROOT = DEFAULT_CONTENT_DIR / "media"
EXPLAINER_ID_RE = re.compile(r"^(?:SA|T|G)-\d{2}$")
EXPLAINER_TITLE_PREFIX_RE = re.compile(r"^[A-Za-z]{1,4}-\d{1,3}\s*[：:]\s*")
EXPLAINER_ORIENTATION_KEYS = {"landscape": "landscape_16x9", "portrait": "portrait_9x16"}
INTERNAL_MEDIA_PATH_FIELDS = frozenset({"rel_path", "abs_path", "file_path", "disk_path", "local_path", "path"})
LIBRARY_DEFAULT_BOUNDARY_NOTICE = "以下内容来自心理学文献整理与陪伴者经验，仅用于家庭日常情绪理解与陪伴支持，不构成心理诊断或治疗。"


def _config(name):
    default = getattr(Config, name, None)
    return current_app.config.get(name, default) if has_app_context() else default


def _validate_object_key(object_key: str) -> str:
    if not isinstance(object_key, str) or not object_key:
        raise ValueError("媒体 object_key 不能为空。")
    decoded = unquote(object_key)
    if any(".." in value or "\\" in value or value.startswith("/") or ":" in value
           or any(ord(char) < 32 or 127 <= ord(char) <= 159 for char in value)
           for value in (object_key, decoded)):
        raise ValueError("媒体 object_key 必须是不含路径穿越的相对对象路径。")
    return object_key


def build_signed_media_url(object_key: str, *, ttl_seconds=None, private=True) -> str:
    """TypeA：CDN 控制台有效时长须等于配置 TTL，过期时间为 timestamp + 配置 TTL。"""
    key = _validate_object_key(object_key)
    base = str(_config("MEDIA_CDN_BASE_URL") or "").strip().rstrip("/")
    if not base:
        return ""
    url = f"{base}/{quote(key, safe='/')}"
    secret = str(_config("MEDIA_SIGNING_SECRET") or "")
    if not private or not secret:
        return url
    configured_ttl = int(_config("MEDIA_SIGNED_URL_TTL_SECONDS"))
    ttl = configured_ttl if ttl_seconds is None else int(ttl_seconds)
    if configured_ttl <= 0 or ttl <= 0 or ttl > configured_ttl:
        raise ValueError("媒体签名有效期必须为正数，且不超过配置 TTL。")
    timestamp = int(time.time()) + ttl - configured_ttl
    nonce = secrets.token_hex(8)
    token = f"{timestamp}-{nonce}-0"
    digest = hashlib.md5(f"{urlsplit(url).path}-{token}-{secret}".encode("utf-8")).hexdigest()
    return f"{url}?sign={token}-{digest}"


def _load_content(filename: str) -> dict:
    try:
        payload = load_content_json(filename)
    except (OSError, ValueError):
        return {}
    return payload if isinstance(payload, dict) else {}


def _local_video_enabled() -> bool:
    return (not is_non_dev_env(_config("APP_ENV"))
            and not is_non_dev_env(os.environ.get("SAFEHOME_ENV") or _config("APP_ENV"))
            and str(_config("MEDIA_LOCAL_VIDEO_FALLBACK_ENABLED")).lower() in {"1", "true", "yes", "on"})


def _media_root_candidates() -> list[Path]:
    env_root = os.environ.get("SAFEHOME_MEDIA_ROOT", "").strip()
    if env_root:
        return [Path(env_root)]
    content_dir = Path(_config("CONTENT_DIR") or DEFAULT_CONTENT_DIR)
    candidates = [content_dir / "media", content_dir]
    if _local_video_enabled():
        fallback = os.environ.get("SAFEHOME_LOCAL_MEDIA_FALLBACK", "").strip()
        if fallback:
            candidates.append(Path(fallback))
        try:
            candidates.append(Path.cwd())
        except OSError:
            pass
    return list(dict.fromkeys(candidates))


def _safe_resolve_under_root(root: Path, rel_part: str) -> Path | None:
    if not rel_part:
        return None
    try:
        _validate_object_key(rel_part)
        resolved_root = root.resolve()
        candidate = (resolved_root / rel_part).resolve()
        if candidate.is_relative_to(resolved_root) and candidate.suffix.lower() == ".mp4" and candidate.is_file():
            return candidate
    except (OSError, ValueError):
        pass
    return None


def _explainer_available(item: dict) -> bool:
    return (
        isinstance(item, dict) and item.get("status") == "published"
        and (not is_production_release_env() or item.get("review_status") == "production_approved")
        and content_release_gate(item)["allowed"]
    )


def _resolve_explainer_video_from_item(item: dict, orientation: str = "landscape") -> Path | str | None:
    if orientation not in EXPLAINER_ORIENTATION_KEYS:
        raise ValueError("不支持的视频方向参数，请使用 landscape 或 portrait。")
    if not _explainer_available(item):
        return None
    videos = item.get("videos") or {}
    meta = videos.get(EXPLAINER_ORIENTATION_KEYS[orientation]) if isinstance(videos, dict) else None
    if not isinstance(meta, dict):
        return None
    if _config("MEDIA_CDN_BASE_URL"):
        key = meta.get("object_key") or meta.get("rel_path") or meta.get("filename")
        return build_signed_media_url(key) if key else None
    if not _local_video_enabled():
        return None
    for root in _media_root_candidates():
        for key in (meta.get("rel_path"), meta.get("filename")):
            hit = _safe_resolve_under_root(root, str(key or "").strip())
            if hit is not None:
                return hit
    return None


def resolve_scale_explainer_video(explainer_id: str, orientation: str = "landscape", *, loader=None) -> Path | str | None:
    orientation = str(orientation or "landscape").strip().lower()
    if orientation not in EXPLAINER_ORIENTATION_KEYS:
        raise ValueError("不支持的视频方向参数，请使用 landscape 或 portrait。")
    eid = str(explainer_id or "").strip().upper()
    if not EXPLAINER_ID_RE.fullmatch(eid):
        return None
    for item in (loader or _load_content)(SCALE_EXPLAINERS_MANIFEST_FILE).get("explainers") or []:
        if _explainer_available(item) and str(item.get("id") or "").strip().upper() == eid:
            return _resolve_explainer_video_from_item(item, orientation)
    return None


def list_scale_explainers(worksheet_id: str | None = None, *, loader=None) -> dict:
    payload = (loader or _load_content)(SCALE_EXPLAINERS_MANIFEST_FILE)
    wid = str(worksheet_id or "").strip()
    enriched_items = []
    for item in payload.get("explainers") or []:
        if not _explainer_available(item):
            continue
        if wid and wid not in (item.get("worksheet_ids") or []):
            continue
        eid = str(item.get("id") or "").strip().upper()
        enriched = {key: value for key, value in item.items() if key not in INTERNAL_MEDIA_PATH_FIELDS and key != "videos"}
        title = str(item.get("title") or item.get("scale_name") or eid).strip()
        enriched["display_title"] = EXPLAINER_TITLE_PREFIX_RE.sub("", title).strip() or title
        enriched["video_urls"], enriched["videos"] = {}, {}
        for orientation, key in EXPLAINER_ORIENTATION_KEYS.items():
            resolved = _resolve_explainer_video_from_item(item, orientation)
            url = resolved if isinstance(resolved, str) else f"/api/content-map/scale-explainers/{eid}/video?orientation={orientation}"
            enriched["video_urls"][orientation] = url
            raw_videos = item.get("videos")
            meta = raw_videos.get(key) if isinstance(raw_videos, dict) else None
            if isinstance(meta, dict):
                enriched["videos"][key] = {
                    "orientation": orientation, "url": url, "playable": resolved is not None,
                    **{field: meta[field] for field in ("bytes", "duration_sec") if meta.get(field) is not None},
                }
        enriched["has_playable_video"] = any(video["playable"] for video in enriched["videos"].values())
        enriched_items.append(enriched)
    return {
        "version": payload.get("version") or "", "updated_at": payload.get("updated_at") or "",
        "visual_style": payload.get("visual_style") or "",
        "boundary_notice": payload.get("boundary_notice") or LIBRARY_DEFAULT_BOUNDARY_NOTICE,
        "clinical_review_notice": payload.get("clinical_review_notice") or "",
        "count": len(enriched_items), "explainers": enriched_items,
    }


def load_scale_explainers(worksheet_id: str | None = None) -> dict:
    return list_scale_explainers(worksheet_id)


def enrich_course_sections_media(course: dict, *, loader=None) -> dict:
    """在不修改缓存原对象的前提下，为课程章节补齐双模式视频播放地址。"""
    if not isinstance(course, dict):
        return {}
    sections = course.get("sections")
    if not isinstance(sections, list):
        return dict(course)
    enriched_sections = []
    explainers = None
    for section in sections:
        if not isinstance(section, dict):
            enriched_sections.append(section)
            continue
        section_copy = dict(section)
        raw_video = section.get("video")
        if isinstance(raw_video, dict):
            video = {key: value for key, value in raw_video.items() if key not in INTERNAL_MEDIA_PATH_FIELDS}
            raw_eid = str(video.get("explainer_id") or "").strip().upper()
            explainer = None
            if EXPLAINER_ID_RE.fullmatch(raw_eid):
                if explainers is None:
                    explainers = (loader or _load_content)(SCALE_EXPLAINERS_MANIFEST_FILE).get("explainers") or []
                explainer = next((item for item in explainers
                                  if _explainer_available(item)
                                  and str(item.get("id") or "").strip().upper() == raw_eid), None)
                if explainer is not None:
                    worksheet_ids = explainer.get("worksheet_ids")
                    if isinstance(worksheet_ids, list):
                        cleaned_ids = [wid.strip() for wid in worksheet_ids if isinstance(wid, str) and wid.strip()]
                        if cleaned_ids:
                            video["worksheet_ids"] = cleaned_ids
                    for field in ("scale_name", "scale_code"):
                        value = explainer.get(field)
                        if isinstance(value, str) and value.strip():
                            video[field] = value.strip()
            if (raw_eid and explainer is None) or not content_release_gate(raw_video)["allowed"]:
                # 不保留既有 URL、外部播放槽或量表元数据，否则会绕过清单门禁。
                video = {"video_url": "", "playable": False}
                if raw_eid and not is_production_release_env():
                    video["explainer_id"] = raw_eid
                section_copy["video"] = video
                enriched_sections.append(section_copy)
                continue
            has_external_slot = bool(
                str(video.get("feed_id") or "").strip() or str(video.get("file_id") or "").strip()
            )
            if raw_eid and not has_external_slot:
                orientation = str(video.get("orientation") or "landscape").strip().lower()
                if orientation not in EXPLAINER_ORIENTATION_KEYS:
                    orientation = "landscape"
                resolved = (
                    _resolve_explainer_video_from_item(explainer, orientation)
                    if explainer is not None
                    else None
                )
                if isinstance(resolved, str) and resolved:
                    video["video_url"] = resolved
                    video["playable"] = True
                elif isinstance(resolved, Path) and _local_video_enabled():
                    video["video_url"] = (
                        f"/api/content-map/scale-explainers/{raw_eid}/video?orientation={orientation}"
                    )
                    video["playable"] = True
                else:
                    video["video_url"] = ""
                    video["playable"] = False
            section_copy["video"] = video
        enriched_sections.append(section_copy)
    return {**course, "sections": enriched_sections}


def resolve_poster_image(edition: str, filename: str) -> Path | str:
    key = _validate_object_key(f"posters/{edition}/{filename}")
    return build_signed_media_url(key, private=False) or Path(_config("CONTENT_DIR") or DEFAULT_CONTENT_DIR) / key


def _resolve_slot_media(item, kind: str) -> dict:
    entry = item if isinstance(item, dict) else {}
    file_id = str(entry.get("file_id") or "").strip()
    if not file_id.startswith("cloud://") or not urlsplit(file_id).netloc:
        file_id = ""
    url = str(entry.get(f"{kind}_url") or "").strip()
    if urlsplit(url).scheme not in {"https", "http"} or not urlsplit(url).netloc:
        url = ""
    key = entry.get("object_key") or (urlsplit(file_id).path.lstrip("/") if file_id else "")
    if key and _config("MEDIA_CDN_BASE_URL"):
        url = build_signed_media_url(key)
    return {f"{kind}_file_id": file_id, f"{kind}_url": url, f"{kind}_ready": bool(file_id or url)}


def resolve_quick_card_audio(item) -> dict:
    return _resolve_slot_media(item, "audio")


def resolve_expert_demo_video(slot_id) -> dict:
    """复用 content_map.json 的 expert_demos 映射预留 expert_demo_01..04。"""
    slots = _load_content("content_map.json").get("expert_demos") or {}
    return _resolve_slot_media(slots.get(str(slot_id)), "video")
