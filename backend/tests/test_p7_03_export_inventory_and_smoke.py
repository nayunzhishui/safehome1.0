"""P7-03 export options, inventory discovery and isolated integration smoke."""

import csv
import importlib
import io
import json
import sqlite3
import sys
from pathlib import Path

import pytest


ROOT = Path(__file__).resolve().parents[2]


def insert(conn, table, **values):
    conn.execute(
        f"INSERT INTO {table} ({', '.join(values)}) VALUES ({', '.join('?' for _ in values)})",
        list(values.values()),
    )


@pytest.fixture
def app(tmp_path, monkeypatch):
    monkeypatch.syspath_prepend(str(ROOT / "backend"))
    for name in list(sys.modules):
        if name in {"app", "config", "database", "models"} or name.startswith(("routes.", "services.")):
            sys.modules.pop(name, None)
    for name, value in {
        "APP_ENV": "development", "DATABASE_PATH": str(tmp_path / "p7-03.sqlite3"),
        "CONTENT_DIR": str(ROOT / "content"), "COMMERCE_ENABLED": "0",
        "DEPLOYMENT_CHANNEL": "public_2c",
    }.items():
        monkeypatch.setenv(name, value)
    # An isolated internal-admin app, never the production channel/configuration.
    app = importlib.import_module("app").create_app({"DEPLOYMENT_CHANNEL": "internal_admin"})
    app.config.update(TESTING=True, LEGACY_ADMIN_TOKEN_ENABLED=False)
    with app.app_context():
        from database import get_connection, now_iso
        from routes.auth_utils import generate_auth_token

        roles = {role: role for role in ("admin", "researcher", "supervisor", "parent", "student")}
        now = now_iso()
        with get_connection() as conn:
            for uid, role in roles.items():
                insert(conn, "users", id=uid, nickname=uid, role=role, status="active", created_at=now, updated_at=now)
            for uid in ("parent", "student"):
                insert(conn, "goals", id=f"goal-{uid}", user_id=uid, scene="日常沟通", smart_goal="PRIVATE_GOAL",
                       start_date=None, created_at=now, updated_at=now)
                insert(conn, "emotion_diaries", id=f"diary-{uid}", user_id=uid, scene="日常沟通",
                       event_description="PRIVATE_DIARY", parent_emotion="", parent_emotion_intensity=2,
                       child_emotion=None, created_at=now, updated_at=now)
                insert(conn, "feedback_results", id=f"feedback-{uid}", user_id=uid, diary_id=f"diary-{uid}",
                       tags_json="[]", supportive_feedback="已有反馈", recommended_card_ids_json="[]", created_at=now)
            for batch in ("A", "B"):
                insert(conn, "parent_assessment_submissions", id=f"submission-{batch}", user_id="parent",
                       anonymous_id="anon-parent", study_batch=batch, research_consent=1, export_allowed=1,
                       answers_json='{"item_1": 2}', scores_json="{}", report_json="{}", created_at=now, updated_at=now)
            conn.commit()
        app.test_headers = {uid: {"Authorization": f"Bearer {generate_auth_token({'id': uid, 'role': role})}"}
                            for uid, role in roles.items()}
    return app


def export(app, **query):
    return app.test_client().get("/api/admin/export", query_string={"type": "diaries", **query},
                                 headers=app.test_headers["admin"])


def data_get(app, path, **query):
    response = app.test_client().get(path, query_string=query, headers=app.test_headers["admin"])
    assert response.status_code == 200, response.get_json()
    return response.get_json()["data"]


def table_counts(app):
    from database import get_connection

    with app.app_context(), get_connection() as conn:
        tables = [row["name"] for row in conn.execute("SELECT name FROM sqlite_master WHERE type='table'")]
        return {table: conn.execute(f'SELECT COUNT(*) AS count FROM "{table}"').fetchone()["count"] for table in tables}


def test_export_purpose_and_history_filters_pagination(app):
    from database import get_connection, write_audit_log

    # Neither the legacy empty-goals smoke exception nor canned fixtures
    # should mask rejection of a real diary export missing its purpose.
    for query in ({}, {"purpose": "  "}, {"purpose": "合成验收", "research_ethics_purpose": "合成验收"}):
        rejected = export(app, **query)
        assert rejected.status_code == 400
        assert rejected.get_json()["error"]["code"] == "validation_error"

    purpose = "  教学与伦理审核  "
    response = export(app, research_ethics_purpose=purpose, format="json", date_from="2020-01-01", date_to="2099-01-01")
    assert response.status_code == 200
    with app.app_context(), get_connection() as conn:
        row = conn.execute("SELECT metadata_json FROM audit_logs WHERE action = 'export_diaries'").fetchone()
        meta = json.loads(row["metadata_json"])
        assert (meta["research_ethics_purpose"], meta["format"], meta["date_from"], meta["date_to"]) == (
            purpose.strip(), "json", "2020-01-01", "2099-01-01",
        )
        for index in range(60):
            write_audit_log(conn, "export_goals", "admin", "export", "goals", {"type": "goals", "row_count": index})
        conn.commit()
    hidden = data_get(app, "/api/admin/export-history", type="diaries", q="伦理审核", limit=100)
    assert hidden["total_count"] == 0 and hidden["items"] == []
    history = data_get(app, "/api/admin/export-history", type="diaries", q="diaries", limit=100)
    assert history["total_count"] == 1 and history["has_more"] is False
    item = history["items"][0]
    assert item["export_type"] == "diaries" and item["actor_role"] == "admin"
    assert not {"research_ethics_purpose", "format", "date_from", "date_to", "metadata_json", "actor_id"} & item.keys()
    assert purpose.strip() not in json.dumps(history, ensure_ascii=False)
    history = data_get(app, "/api/admin/export-history", type="goals", limit=51, offset=1)
    assert history["total_count"] == 60 and len(history["items"]) == 51
    assert history["limit"] == 51 and history["offset"] == 1 and history["has_more"] is True
    tail = data_get(app, "/api/admin/export-history", type="goals", limit=100, offset=52)
    assert len(tail["items"]) == 8 and tail["has_more"] is False
    assert not ({item["id"] for item in history["items"]} & {item["id"] for item in tail["items"]})
    assert export(app, purpose="  " + "研" * 301 + "  ").status_code == 200
    with app.app_context(), get_connection() as conn:
        metadata = [json.loads(row["metadata_json"]) for row in conn.execute(
            "SELECT metadata_json FROM audit_logs WHERE action = 'export_diaries' ORDER BY sequence_no"
        ).fetchall()]
    assert [row["research_ethics_purpose"] for row in metadata] == [purpose.strip(), "研" * 300]


def test_export_formats_missing_values_and_privacy(app):
    purpose = "合成格式与脱敏验收"
    default = export(app, purpose=purpose)
    explicit = export(app, purpose=purpose, format="csv_bom", missing_value="blank")
    assert default.status_code == explicit.status_code == 200
    assert default.data == explicit.data and default.data.startswith(b"\xef\xbb\xbf")
    for marker in ("NA", "-99"):
        for fmt in ("csv_bom", "csv", "tsv", "json", "codebook"):
            response = export(app, purpose=purpose, format=fmt, missing_value=marker)
            assert response.status_code == 200
            assert b"PRIVATE_DIARY" not in response.data
            assert response.headers["Cache-Control"] == "no-store"
            if fmt in {"json", "codebook"}:
                payload = response.get_json()
                assert payload["export_type"] == "diaries" and payload["count"] == 2
                rows = payload["rows"]
                assert ("codebook" in payload) == (fmt == "codebook")
                if fmt == "codebook":
                    from routes.admin import _codebook_rows
                    with app.app_context():
                        assert payload["codebook"] == _codebook_rows()
                assert response.headers["Content-Disposition"].endswith(".json")
            else:
                rows = list(csv.DictReader(io.StringIO(response.data.decode("utf-8-sig")), delimiter="\t" if fmt == "tsv" else ","))
                assert response.data.startswith(b"\xef\xbb\xbf") == (fmt != "csv")
                assert response.headers["Content-Disposition"].endswith(".tsv" if fmt == "tsv" else ".csv")
            assert all(row["parent_emotion"] == marker and row["child_emotion"] == marker for row in rows)
    payload = export(app, purpose=purpose, format="json").get_json()
    assert payload["rows"][0]["child_emotion"] is None
    assert payload["rows"][0]["parent_emotion"] == ""
    cards_json = export(app, purpose=purpose, type="cards", format="json")
    assert cards_json.status_code == 200
    assert cards_json.get_json()["export_type"] == "cards"


def test_export_limit_all_and_invalid_options(app):
    from routes.admin import ALL_EXPORT_LIMIT
    from database import get_connection

    purpose = "合成额度参数验收"
    assert export(app, purpose=purpose, limit="all", format="json").get_json()["count"] == 2
    with app.app_context(), get_connection() as conn:
        meta = json.loads(conn.execute("SELECT metadata_json FROM audit_logs WHERE action='export_diaries'").fetchone()["metadata_json"])
    assert meta["limit"] == ALL_EXPORT_LIMIT == 50000
    for query, code in (({"limit": "5001"}, "invalid_export_limit"), ({"limit": "0"}, "invalid_export_limit"),
                        ({"format": "xlsx"}, "invalid_export_format"), ({"missing_value": "null"}, "invalid_missing_value"),
                        ({"audience": "unknown"}, "invalid_export_audience")):
        response = export(app, purpose=purpose, **query)
        assert response.status_code == 400 and response.get_json()["error"]["code"] == code


def test_export_audience_and_study_batch(app):
    purpose = "合成人群与批次筛选验收"
    for kind in ("goals", "diaries", "feedback"):
        for audience, expected in (("parent", 1), ("student", 1), ("adult", 1), ("all", 2)):
            payload = export(app, purpose=purpose, type=kind, audience=audience, format="json", limit=1).get_json()
            assert payload["count"] == min(expected, 1)
            expected_uid = "parent" if audience == "adult" else audience
            if audience != "all":
                assert payload["rows"][0]["id"].endswith(expected_uid)
    for kind in ("parent_assessments", "raw_wide", "long"):
        payload = export(app, purpose=purpose, type=kind, study_batch="A", audience="adult", format="json").get_json()
        assert payload["count"] > 0 if kind == "long" else payload["count"] == 1
        id_key = "submission_id" if kind == "long" else "id"
        assert {row[id_key] for row in payload["rows"]} == {"submission-A"}
        assert "submission-B" not in json.dumps(payload)
        assert export(app, purpose=purpose, type=kind, study_batch="missing", format="json").get_json()["count"] == 0


def test_inventory_titles_filters_and_unlimited_default(app):
    inventory = data_get(app, "/api/content-review/inventory")
    assert inventory["total"] == len(inventory["items"]) > 80
    assert inventory["limit"] is None and inventory["offset"] == 0
    assert sum(inventory["counts_by_type"].values()) == inventory["total"]
    assert all(item["title"] and any("\u4e00" <= char <= "\u9fff" for char in item["title"]) for item in inventory["items"])
    page = data_get(app, "/api/content-review/inventory", limit=3, offset=81)
    assert page["items"] == inventory["items"][81:84] and page["total"] == inventory["total"]
    cards = data_get(app, "/api/content-review/inventory", content_type="training_card", q="情绪", limit=2)
    assert cards["total"] > 0 and cards["limit"] == 2
    assert all(item["content_type"] == "training_card" and "情绪" in item["title"] for item in cards["items"])
    by_id = data_get(app, "/api/content-review/inventory", q="emotion_naming")
    assert any(item["item_id"] == "emotion_naming" for item in by_id["items"])
    assert not data_get(app, "/api/content-review/inventory", offset=inventory["total"])["items"]


def test_pagination_rejects_invalid_parameters(app):
    for path in ("/api/content-review/inventory", "/api/admin/export-history"):
        for query in ({"limit": "oops"}, {"limit": 0}, {"offset": -1}, {"offset": "oops"}):
            response = app.test_client().get(path, query_string=query, headers=app.test_headers["admin"])
            assert response.status_code == 400
    assert app.test_client().get("/api/admin/export-history?limit=101", headers=app.test_headers["admin"]).status_code == 400


def test_read_only_probe_has_five_steps_and_zero_database_writes(app, monkeypatch):
    before = table_counts(app)
    original_connect = sqlite3.connect
    writes = []

    def connect(*args, **kwargs):
        conn = original_connect(*args, **kwargs)

        def authorize(action, table, *unused):
            if action in {sqlite3.SQLITE_INSERT, sqlite3.SQLITE_UPDATE, sqlite3.SQLITE_DELETE}:
                writes.append(table)
                return sqlite3.SQLITE_DENY
            return sqlite3.SQLITE_OK

        conn.set_authorizer(authorize)
        return conn

    monkeypatch.setattr(sqlite3, "connect", connect)
    for role in ("admin", "researcher", "supervisor"):
        response = app.test_client().get("/api/admin/integration-smoke/probe", headers=app.test_headers[role])
        assert response.status_code == 200
        data = response.get_json()["data"]
        assert data["ok"] is True and data["mode"] == "read_only_probe" and data["db_delta"] == 0
        assert [step["id"] for step in data["steps"]] == ["auth_and_channel", "database_read", "content_catalog_health",
                                                         "card_recommendation_ready", "risk_engine_dry_run"]
        assert all(step["status"] == "passed" and step["duration_ms"] >= 0 and step["label"] and step["summary"] for step in data["steps"])
    assert writes == [] and table_counts(app) == before


@pytest.mark.parametrize("failure", [None, "feedback", "cards"])
def test_controlled_smoke_rolls_back_diary_feedback_and_risk_rows(app, monkeypatch, failure):
    from database import get_connection
    from services import feedback_service, card_service

    # A dependent risk record created by the same transaction must also disappear.
    with app.app_context(), get_connection() as conn:
        conn.execute("""CREATE TRIGGER smoke_risk AFTER INSERT ON emotion_diaries
            WHEN NEW.id LIKE 'smoke-d-%' BEGIN
            INSERT INTO risk_review_records (id, user_id, source_type, source_id, risk_level, created_at, updated_at)
            VALUES ('risk-' || NEW.id, NEW.user_id, 'diary', NEW.id, 'low', NEW.created_at, NEW.updated_at); END""")
        conn.commit()

    def broken(*args, **kwargs):
        raise RuntimeError("Injected downstream failure")

    if failure == "feedback":
        monkeypatch.setattr(feedback_service, "generate_feedback", broken)
    elif failure == "cards":
        # Feedback generation also imports recommend_cards: patch only the final step's service lookup.
        monkeypatch.setattr(card_service, "recommend_cards", broken)
    before = table_counts(app)
    response = app.test_client().post("/api/admin/integration-smoke/run", headers=app.test_headers["admin"])
    assert response.status_code == 200
    data = response.get_json()["data"]
    assert data["ok"] is (failure is None)
    assert data["mode"] == "controlled_write_rollback" and data["cleaned_up"] is True
    assert data["db_delta"] == {"emotion_diaries": 0, "feedback_results": 0}
    assert data["remaining_count"] == 0
    assert data["remaining_by_table"] == {**data["db_delta"], "risk_review_records": 0}
    assert len(data["steps"]) == 3 and data["steps"][0]["status"] == "passed"
    if failure == "cards":
        assert data["steps"][1]["status"] == "passed" and data["steps"][2]["status"] == "failed"
    after = table_counts(app)
    for table in ("emotion_diaries", "feedback_results", "risk_review_records"):
        assert after[table] == before[table]


def test_smoke_rbac_and_public_channel_stay_locked(app):
    client = app.test_client()
    for role in ("researcher", "supervisor", "parent", "student"):
        headers = {**app.test_headers[role], "X-SafeHome-Researcher-Workspace": "1"}
        assert client.post("/api/admin/integration-smoke/run", headers=headers).status_code == 403
    for role in ("parent", "student"):
        assert client.get("/api/admin/integration-smoke/probe", headers=app.test_headers[role]).status_code == 403
    for path, method in (("probe", client.get), ("run", client.post)):
        assert method(f"/api/admin/integration-smoke/{path}", headers={"X-Admin-Token": "dev-admin-token"}).status_code == 401
        assert method(f"/api/admin/integration-smoke/{path}").status_code == 401
    public_app = importlib.import_module("app").create_app({"DEPLOYMENT_CHANNEL": "public_2c"})
    public_client = public_app.test_client()
    for path, method in (("probe", public_client.get), ("run", public_client.post)):
        assert method(f"/api/admin/integration-smoke/{path}", headers=app.test_headers["admin"]).status_code == 404
    assert not public_app.config["COMMERCE_ENABLED"] and public_app.config["LEGACY_ADMIN_TOKEN_ENABLED"] is False


def test_targeted_cleanup_checks_both_risk_sources_not_other_rows(app):
    from database import get_connection, now_iso
    from routes.admin import _smoke_row_counts

    with app.app_context(), get_connection() as conn:
        try:
            now = now_iso()
            for source in ("diary-parent", "feedback-parent", "diary-student"):
                insert(conn, "risk_review_records", id="risk-" + source, user_id="parent",
                       source_type="synthetic", source_id=source, risk_level="low", created_at=now, updated_at=now)
            assert _smoke_row_counts(conn, "diary-parent", "feedback-parent") == {
                "emotion_diaries": 1, "feedback_results": 1, "risk_review_records": 2,
            }
            assert not any(_smoke_row_counts(conn, "other-diary", "other-feedback").values())
        finally:
            conn.rollback()


def test_targeted_smoke_fails_on_risk_residue_even_if_business_steps_pass(app, monkeypatch):
    admin = importlib.import_module("routes.admin")
    check = admin._smoke_row_counts

    def simulate_risk_residue(conn, diary_id, feedback_id):
        remaining = check(conn, diary_id, feedback_id)
        assert sum(remaining.values()) == 0
        return {**remaining, "risk_review_records": 1}

    monkeypatch.setattr(admin, "_smoke_row_counts", simulate_risk_residue)
    response = app.test_client().post("/api/admin/integration-smoke/run", headers=app.test_headers["admin"])
    data = response.get_json()["data"]
    assert all(step["status"] == "passed" for step in data["steps"])
    assert data["remaining_count"] == 1 and not data["ok"] and not data["cleaned_up"]
    assert data["db_delta"] == {"emotion_diaries": 0, "feedback_results": 0}
