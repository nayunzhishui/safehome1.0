"""B6 内容地图兼容门面。实际职责位于内容目录、发布门禁和写后反馈服务。"""

from __future__ import annotations

from pathlib import Path

from config import DEFAULT_CONTENT_DIR
from database import load_content_json
from services import content_catalog_service as _catalog
from services import release_gate_service as _release
from services import writing_feedback_service as _writing
from services.media_url_service import (
    DEFAULT_MEDIA_ROOT,
    EXPLAINER_ID_RE,
    EXPLAINER_ORIENTATION_KEYS,
    EXPLAINER_TITLE_PREFIX_RE,
    INTERNAL_MEDIA_PATH_FIELDS,
    SCALE_EXPLAINERS_MANIFEST_FILE,
    _media_root_candidates,
)


CONTENT_MAP_FILE = _catalog.CONTENT_MAP_FILE
STORIES_AND_CARDS_FILE = _catalog.STORIES_AND_CARDS_FILE
PHRASE_LIBRARY_FILE = _catalog.PHRASE_LIBRARY_FILE
POSTERS_MANIFEST_FILE = _catalog.POSTERS_MANIFEST_FILE
DIARY_TRAINING_MAP_FILE = _catalog.DIARY_TRAINING_MAP_FILE
ASSESSMENT_TRAINING_MAP_FILE = _catalog.ASSESSMENT_TRAINING_MAP_FILE
FEEDBACK_RULES_FILE = _catalog.FEEDBACK_RULES_FILE
PERFECTIONISM_GRID_FILE = _catalog.PERFECTIONISM_GRID_FILE
CONTENT_TYPES = _catalog.CONTENT_TYPES
PUBLISHED_STATUSES = _catalog.PUBLISHED_STATUSES
STEPS = _catalog.STEPS
SCENES = _catalog.SCENES
ECO_LAYERS = _catalog.ECO_LAYERS
SOURCE_TYPES = _catalog.SOURCE_TYPES
LIBRARY_DEFAULT_BOUNDARY_NOTICE = _catalog.LIBRARY_DEFAULT_BOUNDARY_NOTICE

WRITING_FEEDBACK_MAX_TEXT_CHARS = _writing.WRITING_FEEDBACK_MAX_TEXT_CHARS
WRITING_FEEDBACK_MAX_SCENE_CHARS = _writing.WRITING_FEEDBACK_MAX_SCENE_CHARS
WRITING_FEEDBACK_MAX_CONTEXT_CHARS = _writing.WRITING_FEEDBACK_MAX_CONTEXT_CHARS
WRITING_FEEDBACK_MAX_CONTEXT_KEYS = _writing.WRITING_FEEDBACK_MAX_CONTEXT_KEYS
WRITING_FEEDBACK_BOUNDARY_NOTICE = _writing.WRITING_FEEDBACK_BOUNDARY_NOTICE
WRITING_CRISIS_BOUNDARY_NOTICE = _writing.WRITING_CRISIS_BOUNDARY_NOTICE
VAGUE_EMOTION_TOKENS = _writing.VAGUE_EMOTION_TOKENS
VAGUE_FILLER_TOKENS = _writing.VAGUE_FILLER_TOKENS
SCENE_INFERENCE_KEYWORDS = _writing.SCENE_INFERENCE_KEYWORDS
PERFECTIONISM_KEYWORD_RULES = _writing.PERFECTIONISM_KEYWORD_RULES
GENTLE_FOLLOWUP_BY_SCENE = _writing.GENTLE_FOLLOWUP_BY_SCENE
DEFAULT_GENTLE_FOLLOWUP = _writing.DEFAULT_GENTLE_FOLLOWUP

CLINICAL_PREVIEW_BANNER = _release.CLINICAL_PREVIEW_BANNER
PRODUCTION_RELEASE_ENVS = _release.PRODUCTION_RELEASE_ENVS
PENDING_CLINICAL_REVIEW_STATUS = _release.PENDING_CLINICAL_REVIEW_STATUS
_effective_release_env = _release._effective_release_env
is_production_release_env = _release.is_production_release_env
allow_pending_clinical_preview = _release.allow_pending_clinical_preview
is_pending_clinical_item = _release.is_pending_clinical_item
content_release_level = _release.content_release_level
content_release_gate = _release.content_release_gate
decorate_clinical_preview_item = _release.decorate_clinical_preview_item
filter_and_decorate_clinical_items = _release.filter_and_decorate_clinical_items

ContentMapError = _catalog.ContentMapError


def _safe_load_content(filename: str) -> dict:
    return _catalog._safe_load_content(filename)


def parse_content_id(content_id: str) -> tuple[str, str]:
    return _catalog.parse_content_id(content_id)


def load_content_map() -> dict:
    return _catalog.load_content_map(_safe_load_content)


def _published_items(payload: dict) -> dict[str, dict]:
    return _catalog._published_items(payload)


def _external_published_targets() -> dict[str, dict]:
    return _catalog._external_published_targets(_safe_load_content)


def get_item(content_id: str) -> dict | None:
    return _catalog.get_item(content_id, map_loader=load_content_map, content_loader=_safe_load_content)


def get_next_steps(content_id: str, risk_level: str | None = None) -> list[dict]:
    return _catalog.get_next_steps(
        content_id,
        risk_level,
        map_loader=load_content_map,
        content_loader=_safe_load_content,
    )


def load_library(scene: str | None = None) -> dict:
    return _catalog.load_library(scene, loader=_safe_load_content)


def load_perfectionism_grid() -> dict:
    return _catalog.load_perfectionism_grid(loader=_safe_load_content)


def load_phrase_library(scene: str | None = None) -> dict:
    return _catalog.load_phrase_library(scene, loader=_safe_load_content)


def load_poster_manifest() -> dict:
    return _catalog.load_poster_manifest(loader=_safe_load_content)


def resolve_scale_explainer_video(explainer_id: str, orientation: str = "landscape") -> Path | str | None:
    return _catalog.resolve_scale_explainer_video(explainer_id, orientation, loader=_safe_load_content)


def load_scale_explainers(worksheet_id: str | None = None) -> dict:
    return _catalog.load_scale_explainers(worksheet_id, loader=_safe_load_content)


list_scale_explainers = load_scale_explainers


def _feedback_loader(filename: str, loader=None) -> dict:
    source = loader or _safe_load_content
    if filename == PHRASE_LIBRARY_FILE:
        return _catalog.load_phrase_library(loader=source)
    return source(filename)


def evaluate_writing_feedback(payload: dict, *, user_id=None) -> dict:
    return _writing.evaluate_writing_feedback(payload, user_id=user_id, loader=_feedback_loader)


def validate_references(payload: dict | None = None) -> list[str]:
    return _catalog.validate_references(
        payload,
        map_loader=load_content_map,
        content_loader=_safe_load_content,
    )


_strip_punctuation_and_space = _writing._strip_punctuation_and_space
_extract_writing_excerpt = _writing._extract_writing_excerpt
_parse_mood_score = _writing._parse_mood_score
_describe_mood_intensity = _writing._describe_mood_intensity
_infer_writing_scene = _writing._infer_writing_scene
_evaluate_writing_quality = _writing._evaluate_writing_quality
_match_assessment_rule = _writing._match_assessment_rule


def _match_phrase_support(scene: str, loader=None) -> dict | None:
    return _writing._match_phrase_support(scene, loader=lambda name: _feedback_loader(name, loader))


_collect_context_text_parts = _writing._collect_context_text_parts
_validate_writing_feedback_inputs = _writing._validate_writing_feedback_inputs

get_catalog_snapshot = _catalog.get_catalog_snapshot
get_catalog_etag = _catalog.get_catalog_etag
get_content_catalog_snapshot = _catalog.get_content_catalog_snapshot
get_content_catalog_etag = _catalog.get_content_catalog_etag
clear_catalog_snapshot = _catalog.clear_catalog_snapshot
