"""The legacy results list is separate from anonymized enrollment summaries."""

import json

from test_p7_01_workbench_and_self_routes import app, get_data, insert


PATH = "/api/admin/assessment-results"
STAMP = "2026-12-01T00:00:00+00:00"


def _seed(conn, uid, key, worksheet="scale", model="model"):
    insert(
        conn, "assessment_results", id=key, user_id=uid, worksheet_id=worksheet,
        worksheet_title="合成量表", category="synthetic", answers_json='[{"value":3}]',
        scores_json='{"total":3}', profile_cluster_id=2, profile_model_id=model,
        content_snapshot_json='{"internal":"synthetic"}', client_submission_id=f"submit-{key}",
        created_at=STAMP,
    )


def _consent(conn, uid, kind, agreed, suffix, created=STAMP, **extra):
    insert(
        conn, "consent_records", id=f"{uid}-{suffix}", user_id=uid,
        consent_type=kind, consent_version="v1", agreed=agreed,
        agreed_at=created, created_at=created, **extra,
    )


def test_assignment_filters_and_contractual_projection(app):
    with app.app_context():
        from database import get_connection

        with get_connection() as conn:
            for uid in ("p1", "p2", "p3"):
                _seed(conn, uid, uid)
                _consent(conn, uid, "research_authorization", 1, "grant")
            _seed(conn, "p1", "other-scale", worksheet="other")
            _seed(conn, "p1", "other-model", model="other")
            conn.commit()
    url = PATH + "?worksheet_id=scale&profile_model_id=model"
    assert get_data(app, url, "admin")["count"] == 3
    assert get_data(app, url, "supervisor")["items"] == []
    assert app.test_client().get(url, headers=app.test_headers["p1"]).status_code == 403
    item, = get_data(app, url, "researcher")["items"]
    assert item["id"] == "p1"
    assert item["profile_cluster_id"] == 2
    assert item["answers"] == json.loads(item["answers_json"]) == [{"value": 3}]
    assert item["scores"] == json.loads(item["scores_json"]) == {"total": 3}
    assert not {"content_snapshot_json", "content_snapshot_hash", "worksheet_payload_hash",
                "client_submission_id"}.intersection(item)


def test_current_refusal_deletion_and_assignment_are_cumulative(app):
    with app.app_context():
        from database import get_connection

        with get_connection() as conn:
            for uid in ("p1", "p2", "p3"):
                _seed(conn, uid, uid)
                _consent(conn, uid, "research_authorization", 1, "grant")
            _consent(conn, "p1", "research_authorization", 0, "deny")
            _consent(conn, "p2", "anonymous_research", 1, "revoked", revoked_at=STAMP)
            conn.execute("UPDATE users SET status = 'deleted' WHERE id = 'p3'")
            conn.commit()
    assert get_data(app, PATH, "researcher")["items"] == []
    assert get_data(app, PATH, "admin")["count"] == 0
    app.config["RESEARCH_PARTICIPANT_SCOPE"] = "all"
    assert get_data(app, PATH, "supervisor")["count"] == 0
    with app.app_context():
        with get_connection() as conn:
            _consent(conn, "p1", "research_authorization", 1, "new", "2026-12-02T00:00:00+00:00")
            conn.commit()
    assert [row["id"] for row in get_data(app, PATH, "supervisor")["items"]] == ["p1"]


def test_limit_cannot_disable_bounding_and_ties_are_stable(app):
    with app.app_context():
        from database import get_connection

        with get_connection() as conn:
            _consent(conn, "p1", "research_authorization", 1, "grant")
            for i in range(501):
                _seed(conn, "p1", f"result-{i:03d}")
            conn.commit()
    for limit in ("0", "-1"):
        assert get_data(app, PATH + "?limit=" + limit, "researcher")["count"] == 0
    assert get_data(app, PATH, "researcher")["count"] == 100
    page = get_data(app, PATH + "?limit=501", "researcher")
    assert page["count"] == len(page["items"]) == 500
    assert [row["id"] for row in page["items"]] == [f"result-{i:03d}" for i in range(500, 0, -1)]
