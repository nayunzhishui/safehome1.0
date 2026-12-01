# Author: Antigravity | Date: 2026-12-01 | Tool created by Antigravity
"""发布环境与临床预览门禁。"""

from __future__ import annotations

import os

from flask import current_app, has_app_context


CLINICAL_PREVIEW_BANNER = "内部访谈预览 · 待临床审校"
PRODUCTION_RELEASE_ENVS = frozenset({"production", "release"})
PENDING_CLINICAL_REVIEW_STATUS = "pending_clinical_review"
CONTENT_RELEASE_LEVEL_KEYS = (
    "content_release_level",
    "release_level",
    "clinical_release_level",
)
CONTENT_RELEASE_LEVELS = frozenset({"L0", "L1", "L2", "L3"})
BLOCKED_CONTENT_RELEASE_LEVELS = frozenset({"L2", "L3"})


def _effective_release_env() -> str:
    """按环境变量和 Flask 配置判定当前发布环境。"""
    for env_key in ("SAFEHOME_ENV", "APP_ENV", "FLASK_ENV"):
        value = str(os.environ.get(env_key) or "").strip().lower()
        if value in PRODUCTION_RELEASE_ENVS:
            return value
    try:
        if has_app_context():
            for config_key in ("SAFEHOME_ENV", "APP_ENV", "FLASK_ENV"):
                value = str(current_app.config.get(config_key) or "").strip().lower()
                if value in PRODUCTION_RELEASE_ENVS:
                    return value
            for config_key in ("SAFEHOME_ENV", "APP_ENV", "FLASK_ENV"):
                value = str(current_app.config.get(config_key) or "").strip().lower()
                if value:
                    return value
    except Exception:
        pass
    for env_key in ("SAFEHOME_ENV", "APP_ENV", "FLASK_ENV"):
        value = str(os.environ.get(env_key) or "").strip().lower()
        if value:
            return value
    return "development"


def is_production_release_env() -> bool:
    """判定正式发布环境，显式预览开关优先。"""
    allow_override = str(os.environ.get("SAFEHOME_ALLOW_CLINICAL_PREVIEW") or "").strip().lower()
    if allow_override in {"1", "true", "yes"}:
        return False
    return _effective_release_env() in PRODUCTION_RELEASE_ENVS


def allow_pending_clinical_preview() -> bool:
    """开发或显式体验预览环境允许展示待临床审校内容。"""
    return not is_production_release_env()


def is_pending_clinical_item(item: dict | None) -> bool:
    """判断内容是否待临床审校或明确禁止生产发布。"""
    if not isinstance(item, dict):
        return False
    review_status = str(item.get("review_status") or "").strip().lower()
    return review_status == PENDING_CLINICAL_REVIEW_STATUS or item.get("enabled_for_production") is False


def content_release_level(item: dict | None) -> str:
    """读取内容专用级别字段；未声明级别保持既有 L0 默认。"""
    if not isinstance(item, dict):
        return "invalid"
    for field in CONTENT_RELEASE_LEVEL_KEYS:
        value = str(item.get(field) or "").strip().upper()
        if value:
            return value if value in CONTENT_RELEASE_LEVELS else "unknown"
    return "L0"


def content_release_gate(item: dict | None, *, allow_preview: bool | None = None) -> dict:
    """聚合内容既有审校字段，不读取治疗评估服务级别。"""
    if not isinstance(item, dict):
        return {"allowed": False, "level": "invalid", "reason": "invalid_item", "fields_used": []}
    level = content_release_level(item)
    fields_used = ["review_status", "enabled_for_production"]
    fields_used.extend(field for field in CONTENT_RELEASE_LEVEL_KEYS if field in item)
    if level == "unknown":
        return {"allowed": False, "level": level, "reason": "unknown_content_release_level", "fields_used": fields_used}
    if level in BLOCKED_CONTENT_RELEASE_LEVELS:
        return {"allowed": False, "level": level, "reason": "content_release_level_not_open", "fields_used": fields_used}
    preview_allowed = allow_pending_clinical_preview() if allow_preview is None else bool(allow_preview)
    if is_pending_clinical_item(item) and not preview_allowed:
        return {"allowed": False, "level": level, "reason": "pending_clinical_review", "fields_used": fields_used}
    return {
        "allowed": True,
        "level": level,
        "reason": "clinical_preview" if is_pending_clinical_item(item) else "published",
        "fields_used": fields_used,
    }


def decorate_clinical_preview_item(item: dict) -> dict:
    """复制条目并附加内部预览元数据。"""
    cloned = dict(item)
    if is_pending_clinical_item(cloned):
        cloned["is_clinical_preview"] = True
        cloned["preview_banner"] = CLINICAL_PREVIEW_BANNER
    return cloned


def filter_and_decorate_clinical_items(
    items: list[dict] | None,
    *,
    allow_preview: bool | None = None,
) -> list[dict]:
    """按发布环境过滤并标记待审校条目。"""
    if not isinstance(items, list):
        return []
    preview_allowed = allow_pending_clinical_preview() if allow_preview is None else bool(allow_preview)
    result = []
    for item in items:
        if not isinstance(item, dict):
            continue
        decision = content_release_gate(item, allow_preview=preview_allowed)
        if not decision["allowed"]:
            continue
        if is_pending_clinical_item(item):
            result.append(decorate_clinical_preview_item(item))
        else:
            result.append(dict(item))
    return result
