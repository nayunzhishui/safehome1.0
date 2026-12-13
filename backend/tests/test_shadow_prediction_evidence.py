"""Synthetic shadow runs must queue the actual abstentions, not an arbitrary prefix."""

import json

from test_task37_a02_annotation_governance import _app, _headers


BASE = "/api/research/benchmarks"


def _register(client, headers):
    response = client.post(
        BASE + "/model-versions", json={"code_commit": "a" * 40}, headers=headers["admin-a"]
    )
    assert response.status_code == 200
    return {"model_version_id": response.get_json()["data"]["id"]}


def test_review_queue_uses_actual_candidate_abstentions(tmp_path, monkeypatch):
    app = _app(tmp_path, monkeypatch)
    headers = _headers(app)
    client = app.test_client()
    version = _register(client, headers)
    expected = []

    def chosen_predictions(train, validation, test, terms, registry):
        from services.affect_model_benchmark_service import triage_text

        predictions = []
        for case in test:
            result = triage_text(case["text"], terms, registry)
            predictions.append(result["label"])
        # Force only the last otherwise covered example under the threshold.
        last = max(i for i, label in enumerate(predictions) if label != "unknown")
        expected.append(test[last]["id"])
        predictions[last] = "unknown"
        return predictions, [0.7] * len(predictions), 0.45

    with app.app_context():
        from services import affect_model_benchmark_service as model

        monkeypatch.setattr(model, "_linear_predictions", chosen_predictions)
    actor = headers["annotator-a"]
    result = client.post(BASE + "/shadow-runs", json=version, headers=actor)
    assert result.status_code == 200
    report = result.get_json()["data"]
    queue = client.get(BASE + "/shadow-review-queue", headers=actor).get_json()["data"]["items"]
    assert [row["case_id"] for row in queue if row["reason"] == "low_model_confidence"] == expected
    assert len(queue) == report["unknown_count"] == report["review_queue_count"]
    assert all(row["raw_text_included"] == 0 for row in queue)
    assert "syn-affect-" not in str(report)


def test_registered_manifest_cannot_hide_modified_synthetic_content(tmp_path, monkeypatch):
    app = _app(tmp_path, monkeypatch)
    headers = _headers(app)
    client = app.test_client()
    version = _register(client, headers)
    path = tmp_path / "content" / "synthetic_affect_benchmark_240.json"
    dataset = json.loads(path.read_text(encoding="utf-8"))
    dataset["cases"][0]["text"] = "合成资料变动后必须重新核验。"
    path.write_text(json.dumps(dataset), encoding="utf-8")
    response = client.post(BASE + "/shadow-runs", json=version, headers=headers["annotator-a"])
    assert response.status_code in (409, 503)
    assert not client.get(BASE + "/shadow-runs", headers=headers["admin-a"]).get_json()["data"]["items"]


def test_replay_uses_registered_version_and_keeps_researcher_scope(tmp_path, monkeypatch):
    app = _app(tmp_path, monkeypatch)
    headers = _headers(app)
    client = app.test_client()
    version = _register(client, headers)
    assert _register(client, headers) == version
    actor = headers["annotator-a"]
    original = client.post(BASE + "/shadow-runs", json=version, headers=actor).get_json()["data"]
    replay = BASE + "/shadow-runs/" + original["id"] + "/replay"
    other = headers["annotator-b"]
    assert client.post(replay, json=version, headers=other).status_code == 404
    assert not client.get(BASE + "/shadow-review-queue", headers=other).get_json()["data"]["items"]
    again = client.post(replay, json=version, headers=actor).get_json()["data"]
    assert again["parent_run_id"] == original["id"]
    for key in ("input_snapshot_hash", "coverage_rate", "review_reason_counts", "unknown_count"):
        assert again[key] == original[key]
    assert again["coverage_rate_consistent"] is True
    assert again["participant_effect_allowed"] == again["raw_text_included"] == 0
