"""A stored cluster number is not permission to publish the interpretation."""

import importlib
import json
from copy import deepcopy

from test_task23_full_implementation import _assessment, _fresh_app, _headers, _login


def synthetic_profile():
    from services.assessment_profile_service import compute_model_artifact_hash

    model = {
        "schema_version": "2026.06-profile-model-v1", "model_id": "synthetic",
        "worksheet_id": "student_profile_v1", "admission_status": "pilot_approved",
        "interpretation_approval_status": "pilot_approved", "n_features": 2,
        "features": [{"feature_id": name, "mean": 5, "std": 1} for name in ("test_anxiety", "iu_score")],
        "clusters": [
            {"cluster_id": "1", "profile_name": "合成训练组", "center_z": {"test_anxiety": 0, "iu_score": 0},
             "recommended_card_ids": ["student_emotion_naming", "sandplay_expression_01", "not_available"]},
            {"cluster_id": "2", "profile_name": "合成参照组", "center_z": {"test_anxiety": 9, "iu_score": 9},
             "recommended_card_ids": []},
        ],
    }
    model["artifact_hash"] = compute_model_artifact_hash(model)
    return model


def test_training_plan_rechecks_the_interpretation_guard_and_never_exposes_answers(tmp_path, monkeypatch):
    app = _fresh_app(tmp_path, monkeypatch)
    client = app.test_client()
    _, token = _login(client, "synthetic-cluster-plan")
    result_id = _assessment(client, token)
    route = importlib.import_module("routes.training_plan")
    db = importlib.import_module("database")
    profile = importlib.import_module("services.assessment_profile_service")
    model = synthetic_profile()
    state = {"synthetic": model}
    monkeypatch.setattr(route, "_load_profile_models", lambda: state)
    with app.app_context(), db.get_connection() as conn:
        conn.execute(
            "UPDATE assessment_results SET profile_model_id='synthetic', profile_cluster_id='1' WHERE id=?",
            (result_id,),
        )
        conn.commit()

    def clusters():
        response = client.get("/api/training-plan", headers=_headers(token))
        assert response.status_code == 200
        plan = response.get_json()["data"]
        assert "answers_json" not in plan["latest_result"] and "answers" not in plan["latest_result"]
        return [item for item in plan["plan_items"] if item["source_type"] == "profile_cluster"]

    assert [item["card_ids"] for item in clusters()] == [["student_emotion_naming"]]
    for change in ("pending", "low_confidence", "outlier", "new_assignment", "other_scale", "hash"):
        candidate = deepcopy(model)
        if change == "pending":
            candidate["interpretation_approval_status"] = "pending_researcher_review"
        if change == "low_confidence":
            candidate["clusters"][0]["center_z"] = {"test_anxiety": 1, "iu_score": 0}
            candidate["clusters"][1]["center_z"] = {"test_anxiety": -1, "iu_score": 0}
        if change == "outlier":
            candidate["clusters"][0]["center_z"] = {"test_anxiety": 8, "iu_score": 8}
        if change == "new_assignment":
            candidate["clusters"][0]["center_z"] = {"test_anxiety": 9, "iu_score": 9}
            candidate["clusters"][1]["center_z"] = {"test_anxiety": 0, "iu_score": 0}
        if change == "other_scale":
            candidate["worksheet_id"] = "other"
        candidate["artifact_hash"] = profile.compute_model_artifact_hash(candidate)
        if change == "hash":
            candidate["artifact_hash"] = "0" * 64
        state["synthetic"] = candidate
        assert not clusters(), change


def test_profile_cards_respect_the_result_decision_and_current_catalog(tmp_path, monkeypatch):
    app = _fresh_app(tmp_path, monkeypatch)
    client = app.test_client()
    _, token = _login(client, "synthetic-position-plan")
    result_id = _assessment(client, token)
    db = importlib.import_module("database")
    profile = importlib.import_module("services.assessment_profile_service")
    monkeypatch.setattr(profile, "_load_models", lambda: [synthetic_profile()])

    def read():
        response = client.get(f"/api/assessment-results/{result_id}/profile-position", headers=_headers(token))
        assert response.status_code == 200
        data = response.get_json()["data"]
        assert data["available"] and data["position"]["can_use_interpretation"]
        return data["clusters"][0]

    assert read()["recommended_card_ids"] == ["student_emotion_naming"]
    with app.app_context(), db.get_connection() as conn:
        conn.execute("UPDATE assessment_results SET scores_json=? WHERE id=?",
                     (json.dumps({"risk": {"needs_confirmation": True}}), result_id))
        conn.commit()
    assert read()["recommended_card_ids"] == [] and not read()["card_reason"]


def test_training_model_updates_apply_without_restarting_the_process(tmp_path, monkeypatch):
    app = _fresh_app(tmp_path, monkeypatch)
    route = importlib.import_module("routes.training_plan")
    app.config["CONTENT_DIR"] = tmp_path
    directory = tmp_path / "profiles"
    directory.mkdir()
    path = directory / "synthetic.json"
    with app.app_context():
        path.write_text(json.dumps(synthetic_profile()), encoding="utf-8")
        assert "synthetic" in route._load_profile_models()
        path.write_text("{}", encoding="utf-8")
        assert "synthetic" not in route._load_profile_models()
