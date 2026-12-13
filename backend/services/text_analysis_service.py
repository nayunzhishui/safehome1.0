"""Read-only access to offline aggregate text-analysis outputs."""

from __future__ import annotations

import json
import math

from config import PROJECT_ROOT


OUTPUT_DIR = PROJECT_ROOT / "outputs" / "text_analysis"
ALLOWED_FILES = {
    "features": "text_features_summary.json",
    "semantic_network": "semantic_network_summary.json",
    "family_topology": "family_topology_audit_summary.json",
    "summary": "text_analysis_summary.json",
}

# Only fixed output slots and aggregate fields are public. A negative result
# never inherits the rejected document, even when the caller downloads all slots.
_MINIMUM_SUPPORT = 5
_MAX_FILE_BYTES = 4 * 1024 * 1024
_SOURCE_TYPES = {"user_text", "system_text", "supervisor_text"}
_SENTIMENT_METRICS = (
    "record_count", "valence", "arousal", "intensity_hint", "intensity_signal_score",
    "intensity_per_record", "intensity_per_1000_chars", "matched_emotion_count",
    "negated_match_count", "negated_polarity_signal", "coverage_rate", "effective_coverage_rate",
)
_FORBIDDEN_KEYS = {
    "text", "raw_text", "content", "body", "prompt", "answer", "diagnosis", "records", "record",
    "event_description", "message", "reflection", "supervisor_reply", "automatic_thought",
    "body_sensation", "brief_text", "user_id", "participant_id", "subject_id", "anonymous_id",
}
_NEGATIVE_FLAGS = {
    "raw_text_included", "stable_pseudonyms_exported", "stable_identity_exported",
    "user_scope_applied", "individual_results_included",
}
_MAX_LEAF_STR = 2000


def _independent_privacy_gate(payload: object, _depth: int = 0) -> bool:
    """Check the input separately from the producer's own privacy declaration."""
    if _depth > 12:
        return False
    if isinstance(payload, dict):
        for key, child in payload.items():
            key = str(key).strip().lower()
            if key in _FORBIDDEN_KEYS or (key in _NEGATIVE_FLAGS and child is not False):
                return False
            if key == "privacy_gate_passed" and child is not True:
                return False
            if not _independent_privacy_gate(child, _depth + 1):
                return False
        return True
    if isinstance(payload, list):
        return all(_independent_privacy_gate(item, _depth + 1) for item in payload)
    if isinstance(payload, str):
        return len(payload) <= _MAX_LEAF_STR
    if isinstance(payload, float):
        return math.isfinite(payload)
    return True


def _count(value: object) -> int:
    if type(value) is not int or value < 0:
        raise ValueError("invalid_count")
    return value


def _minimum_support(payload: dict) -> int:
    support = _MINIMUM_SUPPORT
    manifest = payload.get("manifest", {})
    if not isinstance(manifest, dict):
        raise ValueError("invalid_manifest")
    for part in (payload, payload.get("filters", {}), payload.get("suppression", {}),
                 manifest.get("privacy_rules", {}), manifest.get("parameters", {})):
        if not isinstance(part, dict):
            raise ValueError("invalid_parameters")
        for key in ("minimum_group_size", "minimum_support"):
            if key in part:
                support = max(support, _count(part[key]))
    return support


def _sentiment_metrics(group: dict) -> dict:
    if not isinstance(group, dict):
        raise ValueError("invalid_metrics")
    result = {}
    for name in _SENTIMENT_METRICS:
        value = group.get(name)
        if value is None:
            continue
        if type(value) not in (int, float) or (isinstance(value, float) and not math.isfinite(value)):
            raise ValueError("invalid_metric")
        if name.endswith("_count"):
            _count(value)
        result[name] = value
    return result


def _published_metrics(filename: str, payload: dict, minimum: int) -> dict:
    """Project numeric summaries only; do not echo arbitrary labels, text, paths or hashes."""
    if filename == ALLOWED_FILES["family_topology"]:
        metrics = {name: _count(payload.get(name)) for name in ("input_edge_count", "node_count", "edge_count")}
        if (metrics["node_count"] < minimum or not 0 < metrics["edge_count"] <= metrics["input_edge_count"]
                or payload.get("stable_pseudonyms_exported") is not False):
            raise ValueError("insufficient_topology")
        return {**metrics, "minimum_group_size": minimum, "stable_pseudonyms_exported": False}

    total = _count(payload.get("record_count"))
    if total < minimum:
        raise ValueError("insufficient_support")
    if filename == ALLOWED_FILES["semantic_network"]:
        metrics = payload.get("metrics")
        nodes, edges = payload.get("nodes"), payload.get("edges")
        if (not isinstance(metrics, dict) or metrics.get("metrics_status") != "valid"
                or not isinstance(nodes, list) or len(nodes) < 3
                or not isinstance(edges, list) or len(edges) < 2):
            raise ValueError("insufficient_network")
        return {"record_count": total, "node_count": len(nodes), "edge_count": len(edges),
                "metrics": {"metrics_status": "valid"}}

    result = _sentiment_metrics(payload)
    if "sentiment_summary" in payload:
        summary = _sentiment_metrics(payload["sentiment_summary"])
        if minimum <= summary.get("record_count", 0) <= total:
            result["sentiment_summary"] = summary
    groups = payload.get("sentiment_by_source_type", {})
    if not isinstance(groups, dict):
        raise ValueError("invalid_groups")
    if groups and groups.keys() <= _SOURCE_TYPES:
        sections = {source: _sentiment_metrics(values) for source, values in groups.items()}
        counts = [section.get("record_count", 0) for section in sections.values()]
        # Withhold the entire partition when one small stratum can be reconstructed.
        if min(counts) >= minimum and sum(counts) == total:
            result["sentiment_by_source_type"] = sections
    return result


def _reject_nonfinite(_token: str):
    raise ValueError("non_finite_number")


def _read_output(filename: str) -> dict:
    unavailable = {
        "available": False, "filename": filename, "raw_text_included": False,
        "quality_status": "validation_failed", "privacy_gate_passed": False,
        "reason": "offline_output_invalid",
    }
    path = OUTPUT_DIR / filename
    try:
        with path.open("rb") as stream:
            raw = stream.read(_MAX_FILE_BYTES + 1)
        if len(raw) > _MAX_FILE_BYTES:
            return unavailable
        payload = json.loads(raw.decode("utf-8-sig"), parse_constant=_reject_nonfinite)
        if not isinstance(payload, dict):
            return unavailable
    except FileNotFoundError:
        return {**unavailable, "reason": "offline_output_missing"}
    except (OSError, ValueError, RecursionError):
        return unavailable

    declared = payload.get("privacy_gate_passed") is True and payload.get("raw_text_included") is False
    structural = _independent_privacy_gate(payload)
    unavailable.update(privacy_gate_declared=declared, privacy_gate_structural=structural)
    if not structural or not declared:
        unavailable["reason"] = "privacy_gate_structural_failed" if not structural else "privacy_gate_failed"
        return unavailable
    quality = payload.get("quality_status")
    if quality in ("empty", "insufficient_data", "validation_failed"):
        return {**unavailable, "quality_status": quality, "reason": f"offline_output_{quality}"}
    if quality != "valid" or payload.get("available", True) is not True:
        return unavailable
    try:
        metrics = _published_metrics(filename, payload, _minimum_support(payload))
    except ValueError:
        return unavailable
    return {
        **metrics, "filename": filename, "quality_status": "valid", "available": True,
        "privacy_gate_passed": True, "privacy_gate_declared": True,
        "privacy_gate_structural": True, "raw_text_included": False,
    }


def load_text_analysis_summary() -> dict:
    return {
        key: _read_output(filename)
        for key, filename in ALLOWED_FILES.items()
    }
