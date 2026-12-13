"""One decision, immutable blind evidence, and no results after a runtime stop."""

from concurrent.futures import ThreadPoolExecutor
from threading import Barrier

from test_task37_a02_annotation_governance import _annotation, _app, _headers


BASE = "/api/research/benchmarks"
VOTES = BASE + "/cases/syn-affect-001/annotations"
DECISIONS = BASE + "/cases/syn-affect-001/adjudications"
DECISION = {**_annotation(["fear"]), "manual_clause": "情绪标签边界"}


def _conflict(tmp_path, monkeypatch):
    app = _app(tmp_path, monkeypatch)
    headers = _headers(app)
    client = app.test_client()
    for actor, label in (("annotator-a", "anxiety"), ("annotator-b", "fear")):
        result = client.post(VOTES, headers=headers[actor], json=_annotation([label]))
        assert result.status_code == 200
    return app, headers


def test_second_round_author_is_not_an_independent_adjudicator(tmp_path, monkeypatch):
    app, headers = _conflict(tmp_path, monkeypatch)
    client = app.test_client()
    supervisor = headers["supervisor-a"]
    vote = {**_annotation(["anxiety"]), "blind_round": "round_2"}
    assert client.post(VOTES, headers=supervisor, json=vote).status_code == 200
    assert client.post(DECISIONS, headers=supervisor, json=DECISION).status_code == 403
    assert client.post(DECISIONS, headers=headers["admin-a"], json=DECISION).status_code == 200


def test_concurrent_reviewers_keep_one_decision_and_preserve_both_votes(tmp_path, monkeypatch):
    app, headers = _conflict(tmp_path, monkeypatch)
    start = Barrier(2)

    def decide(actor):
        with app.test_client() as client:
            start.wait(timeout=10)
            return client.post(DECISIONS, headers=headers[actor], json=DECISION).status_code

    with ThreadPoolExecutor(max_workers=2) as executor:
        statuses = list(executor.map(decide, ("admin-a", "supervisor-a")))
    assert sorted(statuses) == [200, 409]
    client = app.test_client()
    for actor in ("annotator-a", "admin-a"):
        response = client.post(VOTES, headers=headers[actor], json=_annotation(["calm"]))
        assert response.status_code == 409
    with app.app_context():
        from database import get_connection

        with get_connection() as conn:
            votes = conn.execute("SELECT emotion_label FROM offline_benchmark_annotations").fetchall()
            assert sorted(row["emotion_label"] for row in votes) == ["anxiety", "fear"]
            decisions = conn.execute("SELECT id FROM offline_annotation_adjudications").fetchall()
            assert len(decisions) == 1


def test_runtime_stop_blocks_decisions_and_discards_in_flight_computation(tmp_path, monkeypatch):
    app, headers = _conflict(tmp_path, monkeypatch)
    client = app.test_client()
    with app.app_context():
        from services import offline_benchmark_service as service

        compare = service.analyze_group_network

        def stop_during_computation(*args):
            report = compare(*args)
            service.disable_runtime({"id": "admin-a"}, {"reason": "合成测试中的停用演练"})
            return report

        monkeypatch.setattr(service, "analyze_group_network", stop_during_computation)
    network = client.post(BASE + "/runs/network", headers=headers["annotator-a"])
    decision = client.post(DECISIONS, headers=headers["supervisor-a"], json=DECISION)
    assert (network.status_code, decision.status_code) == (503, 503)
    assert not client.get(BASE + "/runs", headers=headers["admin-a"]).get_json()["data"]["items"]


def test_missing_model_dependency_returns_service_unavailable_without_a_run(tmp_path, monkeypatch):
    app = _app(tmp_path, monkeypatch)
    headers = _headers(app)
    client = app.test_client()
    with app.app_context():
        from services import offline_benchmark_service as service
        from services.affect_model_benchmark_service import AffectModelDependencyError

        def unavailable(*args):
            raise AffectModelDependencyError("internal dependency details")

        monkeypatch.setattr(service, "compare_affect_candidates", unavailable)
    response = client.post(BASE + "/runs/affect", headers=headers["annotator-a"])
    assert response.status_code == 503
    assert b"internal dependency details" not in response.data
    assert not client.get(BASE + "/runs", headers=headers["admin-a"]).get_json()["data"]["items"]
