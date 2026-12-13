"""Bounded consent/lineage reads across 201 synthetic result references."""

from test_analysis_workbench_pagination import workbench
from test_task36_online_analysis_views import _snapshot


def test_rate_paging_rechecks_proof_per_batch_and_never_mixes_invalid_pairs(workbench, monkeypatch):
    _, client, headers, connect, service = workbench
    original = _snapshot(client, headers)
    with connect() as conn:
        for index in range(201):
            sid = f"fixture-{index:03}"
            conn.execute(
                """INSERT INTO research_analysis_snapshots
                   (id, participant_user_id, enrollment_id, purpose_code, consent_type, consent_version,
                    source_count, snapshot_hash, expires_at, created_by, created_at)
                   SELECT ?, participant_user_id, enrollment_id, purpose_code, consent_type, consent_version,
                          source_count, snapshot_hash, expires_at, created_by, created_at
                   FROM research_analysis_snapshots WHERE id=?""",
                (sid, original),
            )
            conn.execute(
                """INSERT INTO research_analysis_snapshot_links
                   (id, snapshot_id, source_type, source_id, source_version, source_hash, created_at)
                   SELECT ?, ?, source_type, source_id, source_version, source_hash, created_at
                   FROM research_analysis_snapshot_links WHERE snapshot_id=?""",
                (sid, sid, original),
            )
            conn.execute(
                """INSERT INTO research_analysis_jobs
                   (id, snapshot_id, analysis_type, analysis_version, resource_hash, idempotency_key,
                    status, available_at, result_artifact_id, created_by, created_at, updated_at)
                   SELECT ?, id, 'affect_aggregate', 'test', snapshot_hash, ?, 'succeeded',
                          created_at, ?, created_by, created_at, created_at
                   FROM research_analysis_snapshots WHERE id=?""",
                (sid, sid, sid, sid),
            )
        conn.commit()

        pages = []
        selects = []

        def projected(_connection, ids):
            # Only the projection is a test double. The normal authorization,
            # scope, snapshot, digest and SQL cursor code still runs here.
            if not ids:
                return {}
            pages.append(list(ids))
            values = {
                "fixture-000": (True, 0),
                "fixture-001": (0.5, float("nan")),
                "fixture-002": (1.1, 0.5),
                "fixture-003": (0.5, -0.1),
                "fixture-200": (1.0, 0.0),
            }
            items = {}
            for key in ids:
                coverage, unknown = values.get(key, (0.0, 1.0))
                items[key] = {
                    "snapshot_id": key,
                    "metrics": {"coverage_rate": coverage, "unknown_rate": unknown},
                }
            return items

        monkeypatch.setattr(service, "_visible_artifacts", projected)
        conn.set_trace_callback(lambda query: selects.append(1) if "consent_records" in query else None)
        actor = {"role": "researcher", "id": "researcher-f14"}
        assert service.visible_analysis_rates(conn, actor) == (round(1 / 197, 4), round(196 / 197, 4))
        assert [len(page) for page in pages] == [100, 100, 1]
        assert [item for page in pages for item in page] == [f"fixture-{i:03}" for i in range(201)]
        assert len(selects) == 3
        pages.clear()
        actor["id"] = "researcher-other-f14"
        assert service.visible_analysis_rates(conn, actor) == (0, 0)
        assert pages == []
        assert len(selects) == 3
