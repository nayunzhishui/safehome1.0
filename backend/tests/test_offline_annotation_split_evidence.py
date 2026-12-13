"""The split report checks actual assignments, not just the unique registry."""

from test_task37_a02_annotation_governance import _annotation, _app, _headers


BASE = "/api/research/benchmarks"
VOTES = BASE + "/cases/syn-affect-001/annotations"


def _report(client, headers):
    result = client.get(BASE + "/split-report", headers=headers["supervisor-a"])
    assert result.status_code == 200
    return result.get_json()["data"]


def test_empty_registry_is_not_evidence_and_divergent_assignments_are_detected(tmp_path, monkeypatch):
    app = _app(tmp_path, monkeypatch)
    headers = _headers(app)
    client = app.test_client()
    assert _report(client, headers)["passed"] is False
    for actor in ("annotator-a", "annotator-b"):
        response = client.post(VOTES, json=_annotation(["fear"]), headers=headers[actor])
        assert response.status_code == 200
    original = _report(client, headers)
    assert original["passed"] is True
    assert sum(original["split_group_counts"].values()) == 1
    with app.app_context():
        from database import get_connection

        with get_connection() as conn:
            conn.execute(
                """UPDATE offline_benchmark_annotations
                   SET data_split = CASE WHEN data_split = 'train' THEN 'test' ELSE 'train' END
                   WHERE annotator_id = 'annotator-b'"""
            )
            conn.commit()
    changed = _report(client, headers)
    assert changed["passed"] is False
    assert len(changed["cross_split_group_leakage"]) == 1
    assert "syn-affect-001" not in str(changed)


def test_policy_drift_is_not_silently_reused_or_rewritten(tmp_path, monkeypatch):
    app = _app(tmp_path, monkeypatch)
    headers = _headers(app)
    client = app.test_client()
    response = client.post(VOTES, json=_annotation(["fear"]), headers=headers["annotator-a"])
    assert response.status_code == 200
    with app.app_context():
        from database import get_connection

        with get_connection() as conn:
            conn.execute("UPDATE offline_annotation_group_splits SET split_policy_version = 'prior-version'")
            conn.commit()
    assert _report(client, headers)["passed"] is False
    response = client.post(VOTES, json=_annotation(["fear"]), headers=headers["annotator-b"])
    assert response.status_code == 409
    with app.app_context():
        with get_connection() as conn:
            row = conn.execute("SELECT split_policy_version FROM offline_annotation_group_splits").fetchone()
            assert row["split_policy_version"] == "prior-version"
            assert len(conn.execute("SELECT id FROM offline_benchmark_annotations").fetchall()) == 1
