"""Every prediction contributes to one and only one equal-width ECE bin."""

import importlib

import pytest

from test_task37_a02_annotation_governance import BACKEND


@pytest.mark.parametrize("confidence", [0, 0.1, 0.3, 0.6, 0.7, 0.9, 1.0])
def test_confidence_on_a_decile_boundary_is_not_double_counted(monkeypatch, confidence):
    monkeypatch.syspath_prepend(str(BACKEND))
    model = importlib.import_module("services.affect_model_benchmark_service")
    metrics = model._metric_bundle(
        ["fear", "fear"], ["fear", "anger"], [confidence, confidence],
        ["fear", "anger"], [], ["synthetic", "synthetic"],
    )
    assert metrics["expected_calibration_error"] == pytest.approx(abs(0.5 - confidence))
