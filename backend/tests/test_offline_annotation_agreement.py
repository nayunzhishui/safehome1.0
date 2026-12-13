"""Synthetic agreement accounting under changing order, coverage and label prevalence."""

from test_task37_a02_annotation_governance import _annotation, _app, _headers


BASE = "/api/research/benchmarks"


def _summary(client, headers):
    response = client.get(BASE + "/agreement", headers=headers["supervisor-a"])
    assert response.status_code == 200
    return response.get_json()["data"]


def _record(client, headers, number, actor, labels, **fields):
    path = f"{BASE}/cases/syn-affect-{number:03d}/annotations"
    response = client.post(path, json={**_annotation(labels), **fields}, headers=headers[actor])
    assert response.status_code == 200


def test_more_votes_on_one_case_cannot_fill_other_slots_or_conceal_conflicts(tmp_path, monkeypatch):
    app = _app(tmp_path, monkeypatch)
    headers = _headers(app)
    client = app.test_client()
    for actor in ("annotator-a", "annotator-b", "supervisor-a"):
        _record(client, headers, 1, actor, ["anxiety"] if actor != "supervisor-a" else ["fear"])
    _record(client, headers, 2, "annotator-a", ["fear", "anxiety"])
    _record(client, headers, 2, "annotator-b", ["anxiety", "fear"])
    _record(client, headers, 3, "annotator-a", ["fear"], needs_human_understanding=True)
    _record(client, headers, 3, "annotator-b", ["fear"])
    report = _summary(client, headers)
    assert report["missing_annotation_slots"] == 474
    assert report["pending_adjudication_cases"] == 3
    assert report["human_gold_release_eligible"] is False
    queue = client.get(BASE + "/adjudication-queue", headers=headers["admin-a"]).get_json()["data"]
    assert {item["case_id"] for item in queue["items"]} == {
        "syn-affect-001", "syn-affect-002", "syn-affect-003",
    }
    assert all("annotator_id" not in vote for item in queue["items"] for vote in item["annotations"])


def test_pair_orientation_is_independent_of_submission_order(tmp_path, monkeypatch):
    app = _app(tmp_path, monkeypatch)
    headers = _headers(app)
    client = app.test_client()
    pairs = [("anxiety", "fear"), ("anxiety", "fear"), ("anxiety", "anxiety"), ("fear", "fear")]
    for number, (left, right) in enumerate(pairs, 1):
        _record(client, headers, number, "annotator-a", [left])
        _record(client, headers, number, "annotator-b", [right])
    with app.app_context():
        from database import get_connection

        with get_connection() as conn:
            conn.execute(
                """UPDATE offline_benchmark_annotations SET created_at = CASE
                   WHEN (case_id = 'syn-affect-002') = (annotator_id = 'annotator-a')
                   THEN '2026-01-02' ELSE '2026-01-01' END"""
            )
            conn.commit()
    report = _summary(client, headers)
    assert report["emotion_cohen_kappa"] == 0.2
    assert report["disagreement_matrix"] == {"anxiety": {"fear": 2}}


def test_constant_labels_and_hidden_rounding_cannot_pass_quality_gate(tmp_path, monkeypatch):
    app = _app(tmp_path, monkeypatch)
    headers = _headers(app)
    client = app.test_client()
    with app.app_context():
        from database import get_connection, now_iso
        from services.offline_benchmark_service import ANNOTATION_DATASET_ID, ANNOTATION_MANUAL_VERSION

        timestamp = now_iso()
        with get_connection() as conn:
            conn.executemany(
                """INSERT INTO offline_benchmark_annotations (
                     id, dataset_card_id, case_id, annotator_id, emotion_label, valence, arousal,
                     context_label, reflex_node, manual_version, created_at, updated_at
                   ) VALUES (?, ?, ?, ?, 'calm', 0, 0.5, 'synthetic', 'emotion', ?, ?, ?)""",
                [
                    (f"label-{number}-{actor}", ANNOTATION_DATASET_ID, f"syn-affect-{number:03d}",
                     actor, ANNOTATION_MANUAL_VERSION, timestamp, timestamp)
                    for number in range(1, 201) for actor in ("annotator-a", "annotator-b")
                ],
            )
            conn.commit()
            report = _summary(client, headers)
            assert report["complete_double_annotated_cases"] == 200
            assert report["emotion_cohen_kappa"] is None
            assert report["human_gold_release_eligible"] is False
            conn.execute("UPDATE offline_benchmark_annotations SET emotion_label = 'fear' WHERE case_id > 'syn-affect-100'")
            conn.execute("UPDATE offline_benchmark_annotations SET valence = 0.25001 WHERE annotator_id = 'annotator-b'")
            conn.commit()
            report = _summary(client, headers)
            assert report["emotion_cohen_kappa"] == 1.0
            assert report["mean_valence_gap"] == 0.25
            assert report["human_gold_release_eligible"] is False
            conn.execute("UPDATE offline_benchmark_annotations SET valence = 0.25 WHERE annotator_id = 'annotator-b'")
            conn.commit()
            report = _summary(client, headers)
            assert report["human_gold_release_eligible"] is True
            assert report["human_gold_released"] is False
