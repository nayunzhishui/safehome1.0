"""Safe content JSON loading helpers for profile-related services."""

import copy
import json
import threading
from json import JSONDecodeError
from pathlib import Path

from flask import current_app, has_app_context
from config import Config


_PARSED_CACHE = {}
_PARSED_LOCK = threading.RLock()


def _readonly(*args, **kwargs):
    raise TypeError("Content snapshots are read-only")


class _FrozenDict(dict):
    __setitem__ = __delitem__ = clear = pop = popitem = setdefault = update = __ior__ = _readonly

    def __deepcopy__(self, memo):
        return {key: copy.deepcopy(value, memo) for key, value in self.items()}


class _FrozenList(list):
    __setitem__ = __delitem__ = append = clear = extend = insert = pop = remove = reverse = sort = __iadd__ = __imul__ = _readonly

    def __deepcopy__(self, memo):
        return [copy.deepcopy(value, memo) for value in self]


def _freeze(value):
    if isinstance(value, dict):
        return _FrozenDict({key: _freeze(item) for key, item in value.items()})
    if isinstance(value, list):
        return _FrozenList(_freeze(item) for item in value)
    return value


def clear_parsed_content_cache():
    with _PARSED_LOCK:
        _PARSED_CACHE.clear()


def warm_parsed_content_cache():
    directory = Path(current_app.config["CONTENT_DIR"])
    for filename in (
        "scene_cluster_triage_routing.json", "phrase_library.json", "training_cards.json",
        "stories_and_cards.json", "parenting_perfectionism_grid.json", "knowledge_card_posters_manifest.json", "quick_cards.json",
    ):
        if (directory / filename).is_file():
            load_parsed_content(filename)


def governance_publish_enabled():
    settings = current_app.config if has_app_context() else vars(Config)
    return str(settings.get("CONTENT_GOVERNANCE_PUBLISH_ENABLED", "")).lower() in {"1", "true"}


def load_parsed_content(filename: str, conn=None):
    from database import load_content_text

    directory = current_app.config["CONTENT_DIR"] if has_app_context() else Config.CONTENT_DIR
    path = (Path(directory) / filename).resolve()
    if governance_publish_enabled():
        text = load_content_text(filename, conn=conn)
        signature = text
    else:
        stat = path.stat()
        signature = (stat.st_mtime_ns, stat.st_size)
        text = None
    key = str(path)
    with _PARSED_LOCK:
        cached = _PARSED_CACHE.get(key)
        if cached is not None and cached[0] == signature:
            return cached[1]
        payload = _freeze(json.loads(text if text is not None else path.read_text(encoding="utf-8")))
        _PARSED_CACHE[key] = (signature, payload)
        return payload


class ContentLoadError(RuntimeError):
    """Raised when a required content file is missing or invalid."""

    def __init__(self, filename: str, reason: str) -> None:
        super().__init__(f"内容文件 {filename} 无法读取：{reason}")
        self.filename = filename
        self.reason = reason


def load_required_content(filename: str) -> dict:
    """Load one required content JSON file with a stable service-level error."""

    path = Config.CONTENT_DIR / filename
    try:
        return load_parsed_content(filename)
    except FileNotFoundError as exc:
        raise ContentLoadError(filename, f"文件不存在：{Path(path)}") from exc
    except JSONDecodeError as exc:
        raise ContentLoadError(filename, f"JSON 格式错误：第 {exc.lineno} 行第 {exc.colno} 列") from exc


def load_student_profile_rules() -> dict:
    return load_required_content("student_profile_rules.json")


def load_risk_keywords() -> dict:
    return load_required_content("risk_keywords.json")


def load_training_cards() -> dict:
    return load_required_content("training_cards.json")


def load_readfeedback_content(filename: str) -> dict:
    return load_required_content(f"readfeedback/{filename}")


def load_student_profile_model() -> dict:
    return load_readfeedback_content("student_profile_model.json")


def load_student_scales() -> dict:
    return load_readfeedback_content("student_scales.json")


def load_student_profile_rules_kmeans() -> dict:
    return load_readfeedback_content("student_profile_rules_kmeans.json")


def load_sandplay_tasks() -> dict:
    return load_readfeedback_content("sandplay_tasks.json")


def load_parent_scales() -> dict:
    return load_readfeedback_content("parent_scales.json")


def load_parent_report_rules() -> dict:
    return load_readfeedback_content("parent_report_rules.json")


def load_parent_questions() -> dict:
    return load_readfeedback_content("parent_questions.json")
