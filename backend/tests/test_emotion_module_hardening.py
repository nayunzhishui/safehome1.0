"""情感计算模块硬化回归：聚合出口值约束、独立隐私门和否定附加信号。"""

import json
import sys
from pathlib import Path

import pytest


ROOT = Path(__file__).resolve().parents[2]
BACKEND = ROOT / "backend"
if str(BACKEND) not in sys.path:
    sys.path.insert(0, str(BACKEND))


def test_assert_safe_shape_rejects_long_string_and_deep_nesting():
    from services.research_analysis_service import ResearchAnalysisError, _assert_safe_shape

    _assert_safe_shape({"coverage_rate": 0.9, "result": {"nodes": [{"display_name": "情绪", "degree": 3}]}})

    with pytest.raises(ResearchAnalysisError):
        _assert_safe_shape({"result": {"note": "原" * 300}})

    deep = current = {}
    for _ in range(12):
        current["child"] = {}
        current = current["child"]
    with pytest.raises(ResearchAnalysisError):
        _assert_safe_shape({"result": deep})


def test_independent_privacy_gate_blocks_forbidden_keys_and_long_text():
    from services.text_analysis_service import _independent_privacy_gate

    assert _independent_privacy_gate({"coverage_rate": 0.9, "emotion_categories": [["anxiety", 3]]})
    assert not _independent_privacy_gate({"raw_text": "孩子今天……"})
    assert not _independent_privacy_gate({"records": [{"text": "x"}]})
    assert not _independent_privacy_gate({"summary": "字" * 2500})


def test_retired_analysis_outputs_fail_closed_when_unavailable(tmp_path, monkeypatch):
    from services import text_analysis_service as service

    assert not (ROOT / "analysis").exists()
    monkeypatch.setattr(service, "OUTPUT_DIR", tmp_path)
    outputs = service.load_text_analysis_summary()
    assert outputs
    assert all(not item["available"] and item["reason"] == "offline_output_missing" for item in outputs.values())
    assert all(item["raw_text_included"] is False for item in outputs.values())


def test_offline_declared_privacy_pass_cannot_override_runtime_gate(tmp_path, monkeypatch):
    from services import text_analysis_service as service

    monkeypatch.setattr(service, "OUTPUT_DIR", tmp_path)
    (tmp_path / service.ALLOWED_FILES["summary"]).write_text(json.dumps({
        "quality_status": "valid", "privacy_gate_passed": True,
        "record_count": 10, "raw_text": "不应公开的参与者文本",
    }), encoding="utf-8")
    summary = service.load_text_analysis_summary()["summary"]
    assert summary["available"] is False
    assert summary["privacy_gate_passed"] is False
    assert summary["privacy_gate_structural"] is False
