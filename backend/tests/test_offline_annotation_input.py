"""Exercise the blind annotation API using only the temporary synthetic fixture."""

import hashlib
import json

from test_task37_a02_annotation_governance import _annotation, _app, _headers


BASE = "/api/research/benchmarks"


def test_invalid_annotation_values_do_not_change_blind_progress(tmp_path, monkeypatch):
    app = _app(tmp_path, monkeypatch)
    client = app.test_client()
    headers = _headers(app)["annotator-a"]
    valid = _annotation(["anxiety"])
    path = BASE + "/cases/syn-affect-001/annotations"
    invalid = [
        [valid],
        {**valid, "intensity": True},
        {**valid, "intensity": 2.25},
        {**valid, "valence": False},
        {**valid, "arousal": True},
        {**valid, "uncertain": "false"},
        {**valid, "needs_human_understanding": "false"},
        {**valid, "rationale": ["not text"]},
    ]
    statuses = [client.post(path, json=payload, headers=headers).status_code for payload in invalid]
    assert statuses == [400] * len(invalid)
    items = client.get(BASE + "/cases?limit=1", headers=headers).get_json()["data"]["items"]
    assert items[0]["already_annotated"] is False
    assert client.post(path, json={**valid, "intensity": 0}, headers=headers).status_code == 200


def test_malformed_page_is_rejected_and_valid_limits_stay_bounded(tmp_path, monkeypatch):
    app = _app(tmp_path, monkeypatch)
    client = app.test_client()
    headers = _headers(app)["annotator-a"]
    for query in ("offset=first", "limit=0.5"):
        assert client.get(BASE + "/cases?" + query, headers=headers).status_code == 400
    data = client.get(BASE + "/cases?offset=-2&limit=51", headers=headers).get_json()["data"]
    assert (data["offset"], data["limit"], len(data["items"])) == (0, 50, 50)


def test_synthetic_manifest_must_match_the_actual_blind_cases(tmp_path, monkeypatch):
    app = _app(tmp_path, monkeypatch)
    client = app.test_client()
    headers = _headers(app)["annotator-a"]
    path = tmp_path / "content" / "synthetic_affect_benchmark_240.json"
    fixture = json.loads(path.read_text(encoding="utf-8"))
    cases = fixture["cases"]
    for items in (
        cases[:-1],
        [cases[1], *cases[1:]],
        [{**cases[0], "synthetic": False}, *cases[1:]],
        [{**cases[0], "text": ""}, *cases[1:]],
    ):
        rendered = json.dumps(items, ensure_ascii=False, sort_keys=True, separators=(",", ":"))
        updated = {**fixture, "cases": items, "case_hash": hashlib.sha256(rendered.encode()).hexdigest()}
        path.write_text(json.dumps(updated), encoding="utf-8")
        assert client.get(BASE + "/cases", headers=headers).status_code == 503
    path.write_text("[]", encoding="utf-8")
    assert client.get(BASE + "/cases", headers=headers).status_code == 503


def test_runtime_status_uses_one_control_snapshot(tmp_path, monkeypatch):
    app = _app(tmp_path, monkeypatch)
    with app.app_context():
        from services import offline_benchmark_service as service

        snapshots = iter([{"disabled": 0, "changed_at": None}, {"disabled": 1, "changed_at": "later"}])
        monkeypatch.setattr(service, "_control", lambda: next(snapshots))
        config = service.get_config()
        assert config["enabled"] is True
        assert config["runtime_control"] == {"disabled": 0, "changed_at": None}
