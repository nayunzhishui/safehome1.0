"""Synthetic A03: validation selects; the historically used test split only measures."""

import json

import pytest

from test_task29_offline_benchmarks import BACKEND_ROOT, _actors, _fresh_app


RULE = "rule_lexicon_72_v1"
LINEAR = "char_tfidf_logreg_platt_v1"


@pytest.mark.parametrize(("validation", "winner"), [
    (["fear", "fear"], RULE),
    (["anger", "anger"], LINEAR),
    (["fear", "anger"], RULE),  # Exact tie favours the simpler transparent baseline.
])
def test_changing_test_answers_cannot_pick_the_candidate(monkeypatch, validation, winner):
    monkeypatch.syspath_prepend(str(BACKEND_ROOT))
    from services import affect_model_benchmark_service as model

    registry = {"version": "synthetic", "rare_cue_labels": [], "candidates": [], "random_seed": 37,
                "feature_contract": {"version": "test"}, "model_card": {"known_limitations": []}}
    monkeypatch.setattr(model, "synthetic_case_partition", lambda row: (row["id"], row["partition"]))
    monkeypatch.setattr(model, "_rule_predictions",
                        lambda rows, *_: (["fear"] * len(rows), [0.85] * len(rows)))
    monkeypatch.setattr(model, "_linear_predictions",
                        lambda train, tuning, rows, *_: (["anger"] * len(rows), [0.8] * len(rows), 0.45))

    def evaluate(test_label):
        cases = [
            {"id": f"{partition}-{index}", "partition": partition, "generator_label": label, "subgroup": "sample"}
            for partition, labels in (("train", ["fear", "anger"]), ("validation", validation),
                                      ("test", [test_label] * 3))
            for index, label in enumerate(labels)
        ]
        return model.compare_affect_candidates(cases, {}, registry)

    first = evaluate("fear")
    second = evaluate("anger")
    assert first["selected_for_engineering_review"] == second["selected_for_engineering_review"] == winner
    assert first["selection"] == second["selection"]
    assert first["selection"]["partition"] == "validation"
    assert first["selection"]["sample_count"] == 2
    assert first["macro_f1_against_generator_seed"] != second["macro_f1_against_generator_seed"]
    assert first["experiment_digest"] != second["experiment_digest"]
    for item in first["candidates"]:
        assert item["metrics"]["sample_count"] == 3


def test_registered_fixture_repeats_the_same_validation_decision_without_raw_cases(tmp_path, monkeypatch):
    app = _fresh_app(tmp_path, monkeypatch)
    client = app.test_client()
    headers = _actors(app)["researcher-a"]

    def run():
        saved = client.post("/api/research/benchmarks/runs/affect", headers=headers)
        assert saved.status_code == 200
        return saved.get_json()["data"]

    first, second = run(), run()
    assert first["artifact_hash"] == second["artifact_hash"]
    metrics = first["metrics"]
    assert metrics["selection"]["version"] == "validation-only-v2"
    assert metrics["selection"]["sample_count"] == metrics["split_counts"]["validation"] == 50
    assert metrics["selection"]["independent_validation_claimed"] is False
    assert metrics["human_gold_used"] is False
    assert metrics["production_replacement_allowed"] is False
    assert "syn-affect-" not in json.dumps(metrics)
    selected = next(item for item in metrics["candidates"]
                    if item["candidate_id"] == metrics["selected_for_engineering_review"])
    assert selected["metrics"]["sample_count"] == metrics["split_counts"]["test"] == 37
    assert metrics["macro_f1_against_generator_seed"] == selected["metrics"]["macro_f1"]
    listed = client.get("/api/research/benchmarks/runs", headers=headers).get_json()["data"]
    assert listed["count"] == 2 and listed["counts"]["integrity_withheld"] == 0
