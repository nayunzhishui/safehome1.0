"""ReadFeedback: preserve explicit observations and reject indeterminate inputs."""

import importlib

import pytest

from test_profile_flow import _fresh_app, _profile_payload


def test_optional_zero_and_omitted_features_are_distinct(tmp_path):
    app = _fresh_app(tmp_path)
    with app.app_context():
        model = importlib.import_module("services.student_profile_model_service")
        values = _profile_payload()["scores"]
        values.update(test_anxiety_worry=0, erf_expression="0", test_anxiety_emotionality=None)
        features = model.generate_student_profile({"scores": values})["scores"]["features"]
        assert features["test_anxiety_worry"] == features["erf_expression"] == 0.0
        assert features["test_anxiety_emotionality"] == values["test_anxiety"]
        assert features["iu_total"] == values["iu_score"]
        assert model.generate_student_profile(values)["scores"]["features"] == features


def test_indeterminate_aggregate_numbers_do_not_generate_results(tmp_path):
    app = _fresh_app(tmp_path)
    client = app.test_client()
    for field, value in (
        ("test_anxiety", True),
        ("self_compassion", "NaN"),
        ("iu_score", "inf"),
        ("erf_evaluation", False),
        ("erf_expression", "unknown"),
        ("erf_strategy_flex", []),
        ("self_criticism_raw", {}),
        ("test_anxiety_worry", "unscored"),
        ("test_anxiety_emotionality", "1e250"),
    ):
        payload = _profile_payload()
        payload["scores"][field] = value
        response = client.post("/api/profile", json=payload)
        assert response.status_code == 400, field
        assert response.get_json()["error"]["code"] == "missing_profile_scores"
    with app.app_context(), importlib.import_module("database").get_connection() as conn:
        assert conn.execute("SELECT COUNT(*) AS n FROM student_profiles").fetchone()["n"] == 0
        assert conn.execute("SELECT COUNT(*) AS n FROM assessment_results").fetchone()["n"] == 0


def test_scale_mapping_and_legacy_list_have_one_value_per_item(tmp_path):
    app = _fresh_app(tmp_path)
    with app.app_context():
        model = importlib.import_module("services.student_profile_model_service")
        scale = model.get_student_assessment_payload()
        answers = {item["item_code"]: "3" for group in scale["scales"] for item in group["items"]}
        sequence = [{"question_id": code, "value": value} for code, value in answers.items()]
        mapped = model.generate_student_profile({"answers": answers})
        ordered = model.generate_student_profile({"answers": sequence})
        assert mapped["scores"] == ordered["scores"]
        assert mapped["data_quality"] == "full_scale_answers"
        with pytest.raises(model.ProfileInputError):
            model.generate_student_profile({"answers": [*sequence, {**sequence[0], "value": 1}]})
        with pytest.raises(model.ProfileInputError):
            model.generate_student_profile({**_profile_payload(), "answers": "not a response set"})
