import importlib
import json
import re
from pathlib import Path


ROOT = Path(__file__).resolve().parents[2]


def _public_model_info(monkeypatch):
    monkeypatch.syspath_prepend(str(ROOT / "backend"))
    config = importlib.import_module("config")
    monkeypatch.setattr(config.Config, "CONTENT_DIR", ROOT / "content")
    return importlib.import_module("services.student_profile_model_service").get_model_info_payload()


def test_retained_public_model_metadata_is_deterministic(monkeypatch):
    assert not (ROOT / "analysis").exists()
    first = _public_model_info(monkeypatch)
    assert first == _public_model_info(monkeypatch)
    assert first["model_version"]
    assert first["features"]
    assert first["available_profiles"]
    assert first["boundary_notice"]


def test_retained_public_model_metadata_contains_no_private_paths_or_row_data(monkeypatch):
    payload = _public_model_info(monkeypatch)
    text = json.dumps(payload, ensure_ascii=False, sort_keys=True)

    assert not re.search(r"[A-Za-z]:[\\/]", text)
    assert "training_points" not in text
    assert "research_dir" not in text
    assert "source_dataset" not in text
    assert '"participant_id":' not in text
    assert '"user_id":' not in text
    assert set(payload) == {"model_version", "model_type", "rules_version", "n_cases", "features", "available_profiles", "boundary_notice"}
