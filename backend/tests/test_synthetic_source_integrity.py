"""Keep validation identical before catalog display, enqueueing, and immutable storage."""

import hashlib
import json

import pytest

from test_task36_online_analysis_views import ROOT, _fresh_app, _quick, _seed


FIXTURE = ROOT / "content" / "synthetic_affect_benchmark_240.json"


def test_manifest_does_not_register_unqualified_bytes_under_a_matching_hash(tmp_path, monkeypatch):
    app = _fresh_app(tmp_path, monkeypatch)
    _seed(app)
    with app.app_context():
        from database import get_connection
        from services import research_execution_manifest_service as manifests
        from services.research_online_analysis_service import FIXTURE_ID

        fixture = json.loads(FIXTURE.read_text(encoding="utf-8"))
        cases = fixture["cases"]
        # All bytes are generated fixtures. A correct SHA is not a rights or provenance check.
        for data in (
            {**fixture, "contains_real_data": True},
            {**fixture, "generator_label_is_human_gold": True},
            {**fixture, "cases": cases[:-1]},
            {**fixture, "cases": [{**cases[0], "synthetic": False}, *cases[1:]]},
            {**fixture, "cases": [{**cases[0], "text": "合成样本已更新"}, *cases[1:]]},
        ):
            blob = json.dumps(data).encode()
            with get_connection() as conn:
                with pytest.raises(manifests.ResearchManifestError):
                    manifests.register_server_source(
                        conn, actor_id="admin-f14", source_id=FIXTURE_ID, source_type="synthetic_fixture",
                        source_path=FIXTURE, source_bytes=blob, declared_hash=hashlib.sha256(blob).hexdigest(),
                    )
                assert not conn.execute("SELECT id FROM research_source_objects").fetchall()


def test_bad_fixture_is_not_advertised_or_enqueued(tmp_path, monkeypatch):
    app = _fresh_app(tmp_path, monkeypatch)
    headers = _seed(app)
    client = app.test_client()
    with app.app_context():
        from database import get_connection
        from services import research_online_analysis_service as online

        fixture = json.loads(FIXTURE.read_text(encoding="utf-8"))
        fixture["cases"] = fixture["cases"][:-1]
        monkeypatch.setattr(online, "_fixture_bytes", lambda: json.dumps(fixture).encode())
        catalog = client.get("/api/research/analysis/catalog", headers=headers["researcher-f14"])
        assert catalog.status_code == 503
        assert _quick(client, headers).status_code == 503
        with get_connection() as conn:
            assert not conn.execute("SELECT id FROM research_analysis_snapshots").fetchall()
            assert not conn.execute("SELECT id FROM research_analysis_jobs").fetchall()
