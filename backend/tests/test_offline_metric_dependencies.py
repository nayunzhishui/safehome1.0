"""All offline metrics imports share the existing unavailable-dependency contract."""

import sys

import pytest

from test_task29_offline_benchmarks import BACKEND_ROOT, _actors, _fresh_app


@pytest.mark.parametrize("stage", ["validation", "report"])
def test_optional_metric_import_failure_is_structured(monkeypatch, stage):
    monkeypatch.syspath_prepend(str(BACKEND_ROOT))
    from services import affect_model_benchmark_service as model

    monkeypatch.setitem(sys.modules, "sklearn.metrics", None)
    with pytest.raises(model.AffectModelDependencyError):
        if stage == "validation":
            model._validation_choice(["fear"], ["fear"], ["fear"], ["fear"])
        else:
            model._metric_bundle(["fear"], ["fear"], [0.9], ["fear"], [], ["synthetic"])


def test_dependency_unavailable_after_candidate_inference_has_no_side_effect(tmp_path, monkeypatch):
    app = _fresh_app(tmp_path, monkeypatch)
    client = app.test_client()
    roles = _actors(app)
    from services import affect_model_benchmark_service as model

    def predictions(_train, _validation, rows, *_):
        return ["unknown"] * len(rows), [0.0] * len(rows), 0.5

    monkeypatch.setattr(model, "_linear_predictions", predictions)
    monkeypatch.setitem(sys.modules, "sklearn.metrics", None)
    path = "/api/research/benchmarks/runs"
    response = client.post(path + "/affect", headers=roles["researcher-a"])
    assert response.status_code == 503
    assert response.get_json()["error"]["code"] == "benchmark_model_unavailable"
    assert "sklearn" not in response.get_data(as_text=True)
    assert not client.get(path, headers=roles["researcher-a"]).get_json()["data"]["items"]


def test_metric_computation_error_is_not_misreported_as_dependency_failure(monkeypatch):
    monkeypatch.syspath_prepend(str(BACKEND_ROOT))
    from services import affect_model_benchmark_service as model

    def invalid_metric(*args, **kwargs):
        raise ValueError("synthetic invalid score")

    monkeypatch.setattr(model, "_metric_functions", lambda: (invalid_metric, invalid_metric))
    with pytest.raises(ValueError, match="synthetic invalid score"):
        model._validation_choice(["fear"], ["fear"], ["fear"], ["fear"])
