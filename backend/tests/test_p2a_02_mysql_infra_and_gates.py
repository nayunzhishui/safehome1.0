# Author: Antigravity | Date: 2026-12-13 | Tool created by Antigravity
"""Batch 2A-2 TDD regression suite: MySQL 8 infra & pool safety, free pattern map, poison cache,
weekly report Beijing timezone & stale-write protection, bounded queries, and audit/security gates.
"""

from __future__ import annotations

import hashlib
import importlib
import json
import sqlite3
import subprocess
import sys
import threading
from datetime import datetime, timedelta, timezone
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock
from zoneinfo import ZoneInfo

import pymysql
import pytest


ROOT = Path(__file__).resolve().parents[2]
BACKEND = ROOT / "backend"
BEIJING = ZoneInfo("Asia/Shanghai")


def _fresh_app(tmp_path: Path, monkeypatch, *, name: str = "p2a02.sqlite3", extra_env: dict[str, str] | None = None):
    monkeypatch.syspath_prepend(str(BACKEND))
    for mod in list(sys.modules):
        if mod in {"app", "config", "database", "models"} or mod.startswith(("routes.", "services.")):
            sys.modules.pop(mod, None)
    db_path = tmp_path / name
    env = {
        "APP_ENV": "development",
        "DB_PROVIDER": "sqlite",
        "DATABASE_PATH": str(db_path),
        "DATABASE_DATA_WATERMARK": "local_fake_only",
        "CONTENT_DIR": str(ROOT / "content"),
        "DEPLOYMENT_CHANNEL": "public_2c",
        "COMMERCE_ENABLED": "0",
        "MINOR_SAFEGUARDS_ENFORCED": "0",
        "SECRET_KEY": "p2a02-test-secret-key-at-least-32-chars",
        "ADMIN_EXPORT_TOKEN": "p2a02-test-admin-export-token",
    }
    if extra_env:
        env.update(extra_env)
    for k, v in env.items():
        monkeypatch.setenv(k, v)
    app_mod = importlib.import_module("app")
    app = app_mod.create_app({
        "TESTING": True,
        "DEPLOYMENT_CHANNEL": env["DEPLOYMENT_CHANNEL"],
        "DATABASE_PATH": db_path,
        "CONTENT_DIR": ROOT / "content",
        "COMMERCE_ENABLED": env["COMMERCE_ENABLED"] in {"1", "true", "True"},
        "MINOR_SAFEGUARDS_ENFORCED": False,
        "LEGACY_ADMIN_TOKEN_ENABLED": False,
    })
    return app


def _register(client, username: str, role: str = "parent") -> tuple[str, dict[str, str]]:
    resp = client.post(
        "/api/auth/register",
        json={"username": username, "password": "P2a02-StrongPassword!", "role": role},
    )
    assert resp.status_code == 201, resp.get_json()
    data = resp.get_json()["data"]
    return data["user"]["id"], {"Authorization": f"Bearer {data['token']}"}


# ---------------------------------------------------------------------------
# 1. MySQL pool nested deadlock protection & idempotent replay nickname guard
# ---------------------------------------------------------------------------

def test_nested_read_helpers_reuse_active_mysql_connection_without_second_checkout(tmp_path, monkeypatch):
    app = _fresh_app(tmp_path, monkeypatch, name="pool_reuse.sqlite3")
    database = importlib.import_module("database")
    card_service = importlib.import_module("services.card_service")
    assessments = importlib.import_module("routes.assessments")
    safeguard = importlib.import_module("services.participant_safeguard_service")

    # Back a fake MySQLConnection with an in-memory SQLite connection (real SQL + no 2nd pool checkout).
    sqlite_backing = sqlite3.connect(app.config["DATABASE_PATH"])
    sqlite_backing.row_factory = sqlite3.Row

    class FakeMySQLCursor:
        def __init__(self, backing_conn):
            self._backing = backing_conn
            self._cur = None

        def execute(self, sql, params=()):
            # Convert MySQL %s placeholders back to SQLite ? for local execution.
            sqlite_sql = sql.replace("%s", "?").replace("%%", "%")
            self._cur = self._backing.execute(sqlite_sql, params)
            return self._cur

        def fetchone(self):
            return self._cur.fetchone() if self._cur else None

        def fetchall(self):
            return self._cur.fetchall() if self._cur else []

    class FakePhysicalConn:
        def __init__(self, backing_conn):
            self._backing = backing_conn
            self.commits = 0
            self.closes = 0

        def begin(self):
            pass

        def ping(self, **kwargs):
            pass

        def cursor(self):
            return FakeMySQLCursor(self._backing)

        def commit(self):
            self.commits += 1
            self._backing.commit()

        def rollback(self):
            self._backing.rollback()

        def close(self):
            self.closes += 1

    physical = FakePhysicalConn(sqlite_backing)
    outer = database.MySQLConnection.__new__(database.MySQLConnection)
    outer._pooled = True
    outer._transaction_started = False
    outer._connection = physical

    def forbid_nested_checkout(*args, **kwargs):
        raise AssertionError("same thread borrowed a second pool connection!")

    real_get_conn = database.get_connection
    monkeypatch.setattr(database, "MySQLConnection", forbid_nested_checkout)
    monkeypatch.setattr(card_service, "get_connection", forbid_nested_checkout)
    monkeypatch.setattr(assessments, "get_connection", forbid_nested_checkout)
    monkeypatch.setattr(safeguard, "get_connection", forbid_nested_checkout)

    user_id, _ = _register(app.test_client(), "pool-parent-1")
    with app.app_context():
        app.config["APP_ENV"] = "production"
        with outer as active_conn:
            assert database.get_active_connection() is active_conn

            # reuse_active=True returns active connection and does NOT commit/close on exit
            with real_get_conn(reuse_active=True) as reused:
                assert reused is active_conn
            assert physical.commits == 0
            assert physical.closes == 0

            # card_service._database_card_ids reuses active connection
            card_ids = card_service._database_card_ids()
            assert isinstance(card_ids, set) and len(card_ids) > 0

            # assessments._find_worksheet reuses active connection
            ws = assessments._find_worksheet("student_profile_v1", include_disabled=True, include_unapproved=True)
            assert ws is not None and ws["id"] == "student_profile_v1"

            # participant_safeguard_service.assert_participant_capability reuses active connection
            status = safeguard.assert_participant_capability(user_id, "assessment")
            assert status["user_id"] == user_id
            assert physical.commits == 0
            assert physical.closes == 0

        assert database.get_active_connection() is None
        assert physical.commits == 1
        assert physical.closes == 1

    sqlite_backing.close()


def test_idempotent_replay_and_conflict_never_mutate_user_nickname(tmp_path, monkeypatch):
    app = _fresh_app(tmp_path, monkeypatch, name="idem_nickname.sqlite3")
    client = app.test_client()
    user_id, headers = _register(client, "nick-guard-parent")
    database = importlib.import_module("database")

    def current_nickname() -> str | None:
        with database.get_connection() as conn:
            row = conn.execute("SELECT nickname FROM users WHERE id = ?", (user_id,)).fetchone()
            return row["nickname"] if row else None

    # 1. Fresh thermometer submission updates nickname
    base_payload = {
        "intensity_level": 5,
        "emotion_label": "平静",
        "brief_text": "记录一次情绪",
        "created_at": "2026-12-10T10:00:00+08:00",
    }
    first = client.post(
        "/api/emotion-thermometer",
        headers={**headers, "Idempotency-Key": "thermo-nick-k1"},
        json={**base_payload, "nickname": "初始家长昵称"},
    )
    assert first.status_code == 201
    assert current_nickname() == "初始家长昵称"

    # 2. Idempotent replay with a different nickname MUST NOT mutate user profile
    replay = client.post(
        "/api/emotion-thermometer",
        headers={**headers, "Idempotency-Key": "thermo-nick-k1"},
        json={**base_payload, "nickname": "重放篡改昵称"},
    )
    assert replay.status_code == 200
    assert replay.get_json()["data"]["id"] == first.get_json()["data"]["id"]
    assert current_nickname() == "初始家长昵称"

    # 3. Idempotency conflict (409) with a different nickname MUST NOT mutate user profile
    conflict = client.post(
        "/api/emotion-thermometer",
        headers={**headers, "Idempotency-Key": "thermo-nick-k1"},
        json={**base_payload, "intensity_level": 8, "nickname": "冲突篡改昵称"},
    )
    assert conflict.status_code == 409
    assert conflict.get_json()["error"]["code"] == "idempotency_conflict"
    assert current_nickname() == "初始家长昵称"

    # 4. Assessment execution replay MUST NOT mutate nickname either
    execution = importlib.import_module("services.assessment_execution_service")
    worksheets = database.load_content_json("assessment_worksheets.json")["worksheets"]
    ws = next(item for item in worksheets if item.get("questions") and item["questions"][0].get("options"))
    answers = [
        {"question_id": q["id"], "value": str(q["options"][0]["value"])}
        for q in ws["questions"]
        if q.get("options")
    ]
    with app.app_context():
        r1 = execution.submit_assessment(
            ws, answers, user_id=user_id, nickname="测评后昵称", client_submission_id="assess-nick-k1"
        )
        assert current_nickname() == "测评后昵称"
        r2 = execution.submit_assessment(
            ws, answers, user_id=user_id, nickname="测评重放篡改", client_submission_id="assess-nick-k1"
        )
        assert r2["id"] == r1["id"]
        assert r2.get("idempotency_replayed") is True
        assert current_nickname() == "测评后昵称"


# ---------------------------------------------------------------------------
# 2. Card poison cache fix (503 + Cache-Control: no-store vs real empty 200)
# ---------------------------------------------------------------------------

def test_cards_db_failure_returns_503_no_store_while_real_empty_returns_200(tmp_path, monkeypatch):
    app = _fresh_app(tmp_path, monkeypatch, name="cards_cache.sqlite3")
    client = app.test_client()
    database = importlib.import_module("database")
    card_service = importlib.import_module("services.card_service")

    app.config["APP_ENV"] = "production"

    # 1. Healthy DB with cards -> 200 + public cache
    ok_resp = client.get("/api/cards")
    assert ok_resp.status_code == 200
    assert len(ok_resp.get_json()["data"]["items"]) > 0
    assert "public" in ok_resp.headers.get("Cache-Control", "")

    # 2. DB dependency failure -> MUST return 503 + Cache-Control: no-store (never 200 + public cache!)
    def broken_conn():
        raise RuntimeError("mysql connection lost")

    monkeypatch.setattr(card_service, "get_connection", broken_conn)
    for path in ("/api/cards", "/api/cards/recommend", "/api/cards/three_second_pause"):
        resp = client.get(path)
        assert resp.status_code == 503, (path, resp.status_code, resp.get_json())
        assert resp.get_json()["error"]["code"] == "card_catalog_unavailable"
        assert "no-store" in resp.headers.get("Cache-Control", "")
        assert "public" not in resp.headers.get("Cache-Control", "")

    # 3. Restore DB and disable all cards -> genuine empty set returns 200 with []
    monkeypatch.undo()
    with database.get_connection() as conn:
        conn.execute("UPDATE training_cards SET enabled = 0")
        conn.commit()
    empty_resp = client.get("/api/cards")
    assert empty_resp.status_code == 200
    assert empty_resp.get_json()["data"]["items"] == []


# ---------------------------------------------------------------------------
# 3. Runtime architecture gate passes cleanly
# ---------------------------------------------------------------------------

def test_runtime_architecture_audit_and_methodology_import_direction():
    if str(BACKEND) not in sys.path:
        sys.path.insert(0, str(BACKEND))
    audit_mod = importlib.import_module("scripts.audit_runtime_architecture")
    res = audit_mod.audit()
    assert res["ok"] is True, res
    assert res["violations"] == []

    svc = importlib.import_module("services.research_methodology_service")
    gen = importlib.import_module("scripts.generate_task30_methodology_registry")
    assert gen._measure_entry is svc._measure_entry


# ---------------------------------------------------------------------------
# 4. MySQL 8 strict mode INSERTs + PyMySQL IntegrityError + FOR SHARE current read
# ---------------------------------------------------------------------------

def _create_strict_mysql_like_table(conn: sqlite3.Connection, table_name: str, database) -> None:
    """Apply mysqlize_schema_statement (which strips DEFAULT '{}'/'[]' from LONGTEXT *_json cols)
    so SQLite enforces strict NOT NULL without defaults just like MySQL 8 STRICT_TRANS_TABLES.
    """
    models = importlib.import_module("models")
    all_sql = models.CORE_2C_SCHEMA_STATEMENTS + models.INTERNAL_SCHEMA_STATEMENTS
    stmt = next(s for s in all_sql if f"CREATE TABLE IF NOT EXISTS {table_name} " in s)
    mysql_ddl = database.mysqlize_schema_statement(stmt)
    # Verify mysqlize really removed DEFAULT from JSON columns so test is meaningful
    assert "LONGTEXT NOT NULL DEFAULT" not in mysql_ddl
    conn.execute(mysql_ddl)


def test_mysql_strict_mode_inserts_provide_all_not_null_json_columns(tmp_path, monkeypatch):
    app = _fresh_app(tmp_path, monkeypatch, name="strict_mysql.sqlite3")
    database = importlib.import_module("database")
    manifest_svc = importlib.import_module("services.research_execution_manifest_service")
    ta_svc = importlib.import_module("services.therapeutic_assessment_service")
    ta_quality = importlib.import_module("services.therapeutic_assessment_quality_service")

    strict_conn = sqlite3.connect(":memory:")
    strict_conn.row_factory = sqlite3.Row
    for tbl in (
        "research_source_objects",
        "research_execution_manifests",
        "therapeutic_assessment_cases",
        "therapeutic_assessment_events",
        "therapeutic_assessment_quality_reviews",
        "therapeutic_assessment_quality_incidents",
        "therapeutic_assessment_quality_events",
        "audit_logs",
        "audit_chain_state",
        "risk_review_records",
    ):
        _create_strict_mysql_like_table(strict_conn, tbl, database)

    with app.app_context():
        # 4a. research_execution_manifest_service.prepare_execution_manifest writes log_summary_json
        src_path = ROOT / "content" / manifest_svc.FIXTURE_NAME
        src_bytes = src_path.read_bytes()
        src_hash = hashlib.sha256(src_bytes).hexdigest()
        manifest = manifest_svc.prepare_execution_manifest(
            strict_conn,
            actor_id="res-1",
            job={"id": "job-1", "analysis_version": "v1", "parameters_json": "{}"},
            source_id=manifest_svc.FIXTURE_ID,
            source_type="synthetic_fixture",
            source_path=src_path,
            declared_hash=src_hash,
            snapshot_hash="snap-hash",
            model_version="m1",
            dictionary_hash="d1",
            thresholds_hash="t1",
            random_seed=42,
            source_bytes=src_bytes,
        )
        assert manifest["log_summary_json"] == "{}"

        # 4b. therapeutic_assessment_quality_service.enqueue_quality_review writes dimensions_json
        review = ta_quality.enqueue_quality_review(
            strict_conn,
            {"id": "fb-1"},
            {"id": "case-1", "readiness_level": "L2"},
        )
        assert review is not None
        row = strict_conn.execute(
            "SELECT dimensions_json FROM therapeutic_assessment_quality_reviews WHERE id = ?",
            (review["id"],),
        ).fetchone()
        assert row["dimensions_json"] == "{}"

        # 4c. therapeutic_assessment_service.create_case INSERT includes question_candidates_json & question_quality_json
        strict_conn.execute(
            """
            INSERT INTO therapeutic_assessment_cases (
                id, participant_user_id, enrollment_id, assessment_question,
                working_question, question_candidates_json, question_quality_json,
                shared_scope_json, consent_status, status, risk_level,
                workflow_state, hypothesis_state, safety_state,
                complexity_scope, readiness_level, assigned_researcher_id,
                version, created_by, created_at, updated_at
            ) VALUES ('c1', 'u1', NULL, 'q', 'q', '[]', '{}', '[]', 'active', 'open', 'low',
                      'submitted', 'observations_only', 'low_risk', 'individual_adult_low_risk',
                      'L0', NULL, 1, 'u1', '2026-12-13T00:00:00Z', '2026-12-13T00:00:00Z')
            """
        )
        # Verify the actual source INSERT statement in create_case explicitly lists both JSON columns
        ta_source = (BACKEND / "services" / "therapeutic_assessment_service.py").read_text(encoding="utf-8")
        assert "question_candidates_json, question_quality_json" in ta_source

        # Verify both incident INSERTs in therapeutic_assessment_quality_service explicitly list impact_analysis_json
        ta_q_source = (BACKEND / "services" / "therapeutic_assessment_quality_service.py").read_text(encoding="utf-8")
        assert ta_q_source.count("impact_analysis_json") >= 2
        # Execute an insert with the exact column set against strict table
        strict_conn.execute(
            """
            INSERT INTO therapeutic_assessment_quality_incidents (
                id, case_id, feedback_id, quality_review_id, reporter_user_id,
                source_type, category, description, requested_resolution,
                status, impact_analysis_json, idempotency_key, version, created_at, updated_at
            ) VALUES ('inc-1', 'c1', 'fb-1', ?, 'sup-1', 'quality_sample', 'quality_review',
                      'desc', 'res', 'reported', '{}', 'k1', 1, '2026-12-13T00:00:00Z', '2026-12-13T00:00:00Z')
            """,
            (review["id"],),
        )

    strict_conn.close()


def test_pymysql_integrity_error_and_mysql_for_share_current_read(tmp_path, monkeypatch):
    _fresh_app(tmp_path, monkeypatch, name="pymysql_err.sqlite3")
    ta_svc = importlib.import_module("services.therapeutic_assessment_service")
    idem_svc = importlib.import_module("services.idempotency_service")

    # 1. therapeutic_assessment_service._event translates pymysql.err.IntegrityError(1062) -> 409 (not 500)
    class FakeMySQLTaConn:
        provider = "mysql"

        def __init__(self):
            self.queries = []

        def execute(self, sql, params=()):
            self.queries.append(sql)
            if "INSERT INTO therapeutic_assessment_events" in sql:
                raise pymysql.err.IntegrityError(1062, "Duplicate entry 'k1'")
            return SimpleNamespace(fetchone=lambda: {"case_id": "case-1", "action": "case_created"})

    fake_ta = FakeMySQLTaConn()
    with pytest.raises(ta_svc.TherapeuticAssessmentError) as exc_info:
        ta_svc._event(fake_ta, "case-1", {"id": "u1"}, "case_created", "k1", None, 1, {})
    assert exc_info.value.code == "already_processed"
    assert exc_info.value.status == 409
    assert any("FOR SHARE" in q for q in fake_ta.queries)

    # 2. idempotency_service.reserve_idempotency uses FOR SHARE current read without calling rollback()
    class FakeMySQLIdemConn:
        provider = "mysql"

        def __init__(self):
            self.queries = []
            self.rollbacks = 0

        def rollback(self):
            self.rollbacks += 1

        def execute(self, sql, params=()):
            self.queries.append(sql)
            if "INSERT INTO core_idempotency_records" in sql:
                raise pymysql.err.IntegrityError(1062, "Duplicate entry 'idem-k1'")
            if "FROM core_idempotency_records" in sql:
                return SimpleNamespace(
                    fetchone=lambda: {
                        "id": "idem_1",
                        "actor_id": "u1",
                        "endpoint": "POST /api/emotion-thermometer",
                        "idempotency_key": "idem-k1",
                        "request_hash": "hash-abc",
                        "resource_type": "emotion_thermometer",
                        "resource_id": "thermo_1",
                        "response_status": 201,
                        "response_json": json.dumps({"id": "thermo_1", "user_id": "u1"}),
                    }
                )
            if "FROM emotion_thermometer" in sql:
                return SimpleNamespace(fetchone=lambda: {"1": 1})
            return SimpleNamespace(fetchone=lambda: None)

    fake_idem = FakeMySQLIdemConn()
    reservation = idem_svc.reserve_idempotency(
        fake_idem,
        actor_id="u1",
        endpoint="POST /api/emotion-thermometer",
        idempotency_key="idem-k1",
        request_hash="hash-abc",
        resource_type="emotion_thermometer",
        resource_id="thermo_2",
    )
    assert reservation.created is False
    assert reservation.resource_id == "thermo_1"
    assert reservation.response == {"id": "thermo_1", "user_id": "u1"}
    assert fake_idem.rollbacks == 0
    assert sum("FOR SHARE" in q for q in fake_idem.queries) == 2


# ---------------------------------------------------------------------------
# 5. Free pattern map (1a), preview cache hit/LRU/assessment fingerprint,
#    get_latest window isolation, and workshop effective records
# ---------------------------------------------------------------------------

def test_deep_report_free_mode_cache_lru_window_isolation_and_workshop_records(tmp_path, monkeypatch):
    app = _fresh_app(tmp_path, monkeypatch, name="deep_report_2a2.sqlite3")
    client = app.test_client()
    database = importlib.import_module("database")
    deep_svc = importlib.import_module("services.deep_report_service")
    deep_svc.clear_preview_cache()

    user_id, headers = _register(client, "workshop-only-parent")
    today = datetime.now(BEIJING).date()

    # 5a. Workshop-only parent (0 diaries, 0 thermometers, 0 triage) with 3 real workshop practices -> unlocks initial_preview!
    # Also verify duplicate entry on same day does NOT inflate count, and custom_scenes alone does NOT count.
    pf_resp = client.post(
        "/api/perfectionism/state",
        headers=headers,
        json={
            "expected_version": 0,
            "state": {
                "value_weights": {},
                "judge_scales": {},
                "imperfection_list": [],
                "self_check_grid": {},
                "custom_scenes": [{"label": "钢琴陪练", "cluster_id": "CL-01"}],
                "prevention_notes": [
                    {"id": "p1", "kind": "comparison", "before": 7, "after": 3, "note": "折叠班群接龙", "saved_at": (today - timedelta(days=2)).isoformat()},
                    {"id": "p1", "kind": "comparison", "before": 7, "after": 3, "note": "折叠班群接龙", "saved_at": (today - timedelta(days=2)).isoformat()},
                ],
                "repair_records": [
                    {"id": "r1", "sentence": "刚才妈妈太急了，先抱抱你", "warmth": True, "saved_at": (today - timedelta(days=1)).isoformat()},
                    {"sentence": "刚才妈妈太急了，先抱抱你", "saved_at": (today - timedelta(days=1)).isoformat()},
                ],
                "bedtime_closures": [
                    {"id": "b1", "steady_thing": "一起读了两页绘本", "drawer_put": True, "saved_at": today.isoformat()},
                ],
            },
        },
    )
    assert pf_resp.status_code == 200, pf_resp.get_json()

    # Production + COMMERCE_ENABLED=False -> 200 (Decision 1a free pattern map!)
    app.config["APP_ENV"] = "production"
    app.config["COMMERCE_ENABLED"] = False

    prev_resp = client.get("/api/deep-report/preview?window_days=30", headers=headers)
    assert prev_resp.status_code == 200
    prev_data = prev_resp.get_json()["data"]
    assert prev_data["commerce_enabled"] is False
    assert prev_data["record_count"] == 3
    assert prev_data["eligible"] is True
    assert prev_data["unlock_stage"] == "initial_preview"

    gen_resp = client.post("/api/deep-report", headers=headers, json={"window_days": 30})
    assert gen_resp.status_code == 200
    gen_data = gen_resp.get_json()["data"]
    assert gen_data["eligibility"]["records"] == 3
    assert gen_data["pattern_map"]["five_factor_available"] is True

    latest_resp = client.get("/api/deep-report/latest?window_days=30", headers=headers)
    assert latest_resp.status_code == 200
    assert latest_resp.get_json()["data"]["eligibility"]["records"] == 3

    # Production + COMMERCE_ENABLED=True -> 403 entitlement_required when unentitled
    app.config["COMMERCE_ENABLED"] = True
    assert client.post("/api/deep-report", headers=headers, json={"window_days": 30}).status_code == 403
    app.config["COMMERCE_ENABLED"] = False

    # 5b. Preview cache hit + assessment_results invalidation + LRU 512 bound
    deep_svc.clear_preview_cache()
    orig_loader = deep_svc._load_window_bundle
    calls = {"n": 0}

    def counted_loader(*args, **kwargs):
        calls["n"] += 1
        return orig_loader(*args, **kwargs)

    monkeypatch.setattr(deep_svc, "_load_window_bundle", counted_loader)
    with app.app_context():
        p1 = deep_svc.build_preview(user_id, window_days=30)
        p2 = deep_svc.build_preview(user_id, window_days=30)
        assert p1 == p2
        assert calls["n"] == 1, "preview cache must hit on second call (checkins.updated_at bug fixed)"

        # Insert assessment_results -> fingerprint MUST change and bust preview cache
        with database.get_connection() as conn:
            conn.execute(
                """
                INSERT INTO assessment_results (
                    id, user_id, worksheet_id, worksheet_title, answers_json,
                    scores_json, total_score, created_at
                ) VALUES (?, ?, 'ws_fp', '量表', '[]', '{}', 12, ?)
                """,
                (database.new_id("assess"), user_id, database.now_iso()),
            )
            conn.commit()
        deep_svc.build_preview(user_id, window_days=30)
        assert calls["n"] == 2, "assessment_results change must invalidate preview cache"

        # LRU cap <= 512
        deep_svc.clear_preview_cache()
        now_mono = deep_svc.monotonic_time.monotonic()
        with deep_svc._PREVIEW_CACHE_LOCK:
            for idx in range(520):
                deep_svc._PREVIEW_CACHE[f"u-{idx}:30"] = (now_mono, ("fp", idx), {"eligible": False})
        deep_svc.build_preview(user_id, window_days=30)
        assert len(deep_svc._PREVIEW_CACHE) <= 512
        assert "u-0:30" not in deep_svc._PREVIEW_CACHE

    # 5c. get_latest window isolation: 35 w7 snapshots must NOT truncate an older w30 or w90 snapshot
    with database.get_connection() as conn:
        base_ts = datetime(2026, 11, 1, 12, 0, tzinfo=timezone.utc)
        conn.execute(
            "INSERT INTO records (id, user_id, module_type, source_id, data_json, created_at, updated_at, export_allowed) "
            "VALUES (?, ?, 'deep_report', '2026-11-01', ?, ?, ?, 0)",
            ("old-w30", user_id, json.dumps({"window_days": 30, "tag": "kept-30"}), base_ts.isoformat(), base_ts.isoformat()),
        )
        conn.execute(
            "INSERT INTO records (id, user_id, module_type, source_id, data_json, created_at, updated_at, export_allowed) "
            "VALUES (?, ?, 'deep_report', '2026-11-01:w90', ?, ?, ?, 0)",
            ("old-w90", user_id, json.dumps({"window_days": 90, "tag": "kept-90"}), base_ts.isoformat(), base_ts.isoformat()),
        )
        for i in range(1, 36):
            ts = (base_ts + timedelta(days=i)).isoformat()
            day_str = (base_ts + timedelta(days=i)).date().isoformat()
            conn.execute(
                "INSERT INTO records (id, user_id, module_type, source_id, data_json, created_at, updated_at, export_allowed) "
                "VALUES (?, ?, 'deep_report', ?, ?, ?, ?, 0)",
                (f"many-w7-{i}", user_id, f"{day_str}:w7", json.dumps({"window_days": 7, "seq": i}), ts, ts),
            )
        conn.commit()
    with app.app_context():
        assert deep_svc.get_latest(user_id, window_days=90)["tag"] == "kept-90"
        latest30 = deep_svc.get_latest(user_id, window_days=30)
        assert latest30 is not None and latest30["window_days"] == 30


# ---------------------------------------------------------------------------
# 6. Weekly report Beijing timezone boundary, historical anchor, stale-write guard
# ---------------------------------------------------------------------------

def test_weekly_report_beijing_midnight_historical_anchor_and_stale_write_guard(tmp_path, monkeypatch):
    app = _fresh_app(tmp_path, monkeypatch, name="weekly_tz.sqlite3")
    client = app.test_client()
    database = importlib.import_module("database")
    reports_route = importlib.import_module("routes.reports")
    user_id, headers = _register(client, "weekly-bj-parent")

    # Target week: 2026-11-02 (Mon) .. 2026-11-08 (Sun) Beijing time.
    # 2026-11-01T16:30:00+00:00 == 2026-11-02 00:30 Beijing -> MUST BE INCLUDED!
    # 2026-11-08T16:30:00+00:00 == 2026-11-09 00:30 Beijing -> MUST BE EXCLUDED!
    in_week_utc = "2026-11-01T16:30:00+00:00"
    next_week_utc = "2026-11-08T16:30:00+00:00"
    future_checkin_utc = "2026-12-10T04:00:00+00:00"

    with database.get_connection() as conn:
        conn.execute(
            """
            INSERT INTO emotion_diaries (
                id, user_id, scene, event_description, parent_emotion,
                parent_emotion_intensity, event_time, created_at, updated_at
            ) VALUES (?, ?, '凌晨作业焦虑', '测试跨午夜纳入', '着急', 7, ?, ?, ?)
            """,
            ("d-in", user_id, in_week_utc, in_week_utc, in_week_utc),
        )
        conn.execute(
            """
            INSERT INTO emotion_diaries (
                id, user_id, scene, event_description, parent_emotion,
                parent_emotion_intensity, event_time, created_at, updated_at
            ) VALUES (?, ?, '下周凌晨场景', '测试跨午夜排除', '烦躁', 8, ?, ?, ?)
            """,
            ("d-out", user_id, next_week_utc, next_week_utc, next_week_utc),
        )
        conn.execute(
            "INSERT INTO checkins (id, user_id, card_id, completed, emotion_before, emotion_after, created_at) "
            "VALUES ('ck-in', ?, 'three_second_pause', 1, 7, 4, ?)",
            (user_id, in_week_utc),
        )
        conn.execute(
            "INSERT INTO checkins (id, user_id, card_id, completed, emotion_before, emotion_after, created_at) "
            "VALUES ('ck-future', ?, 'breathing_space_3min', 1, 8, 2, ?)",
            (user_id, future_checkin_utc),
        )
        conn.commit()

    resp = client.get("/api/weekly-report?week_start=2026-11-02", headers=headers)
    assert resp.status_code == 200
    data = resp.get_json()["data"]
    scenes = [scene for scene, _count in data["frequent_scenes"]]
    assert "凌晨作业焦虑" in scenes
    assert "下周凌晨场景" not in scenes
    assert data["completed_cards"] == ["three_second_pause"]
    # Historical week effectiveness anchored to 2026-11-08 (excludes Dec checkin!)
    eff_cards = [item["card_id"] for item in data["training_effectiveness_summary"]["per_card_effectiveness"]]
    assert eff_cards == ["three_second_pause"]

    # Stale-write protection: newer write at t2 cannot be overwritten by older write at t1 < t2
    newer_report = {**data, "next_week_suggestion": "较新快照建议"}
    stale_report = {**data, "next_week_suggestion": "过时旧快照建议"}
    with app.app_context():
        saved_new, replayed1 = reports_route._persist_weekly_report(
            user_id, newer_report, computed_at="2026-11-08T12:05:00+00:00"
        )
        assert replayed1 is False
        saved_stale, replayed2 = reports_route._persist_weekly_report(
            user_id, stale_report, computed_at="2026-11-08T12:00:00+00:00"
        )
        assert replayed2 is True
        assert saved_stale["next_week_suggestion"] == "较新快照建议"
        with database.get_connection() as conn:
            row = conn.execute(
                "SELECT next_week_suggestion FROM weekly_reports WHERE id = ?",
                (saved_new["id"],),
            ).fetchone()
            assert row["next_week_suggestion"] == "较新快照建议"


# ---------------------------------------------------------------------------
# 7. Bounded queries (courses, programs, family) & training plan artifact prefetch
# ---------------------------------------------------------------------------

def test_bounded_queries_and_training_plan_single_request_artifact_prefetch(tmp_path, monkeypatch):
    app = _fresh_app(
        tmp_path,
        monkeypatch,
        name="bounded_prefetch.sqlite3",
        extra_env={"CONTENT_GOVERNANCE_PUBLISH_ENABLED": "1"},
    )
    client = app.test_client()
    database = importlib.import_module("database")
    family_route = importlib.import_module("routes.family")
    user_id, headers = _register(client, "bounded-parent")

    # 7a. courses/progress returns only latest per course with SQL ROW_NUMBER + LIMIT
    with database.get_connection() as conn:
        for i in range(5):
            ts = f"2026-12-0{i + 1}T10:00:00+00:00"
            conn.execute(
                "INSERT INTO records (id, user_id, module_type, source_id, data_json, created_at, updated_at, export_allowed) "
                "VALUES (?, ?, 'course_progress', 'course_a', ?, ?, ?, 0)",
                (f"cp-a-{i}", user_id, json.dumps({"step": i}), ts, ts),
            )
        conn.execute(
            "INSERT INTO records (id, user_id, module_type, source_id, data_json, created_at, updated_at, export_allowed) "
            "VALUES ('cp-b-1', ?, 'course_progress', 'course_b', '{\"step\": 9}', '2026-12-06T10:00:00+00:00', '2026-12-06T10:00:00+00:00', 0)",
            (user_id,),
        )
        conn.commit()

    cp_resp = client.get("/api/courses/progress?limit=1", headers=headers)
    assert cp_resp.status_code == 200
    assert len(cp_resp.get_json()["data"]["items"]) == 1
    cp_all = client.get("/api/courses/progress", headers=headers).get_json()["data"]["items"]
    by_course = {item["source_id"]: item["progress"]["step"] for item in cp_all}
    assert by_course == {"course_a": 4, "course_b": 9}

    # 7b. programs/<id>/entries supports bounded limit & offset
    with database.get_connection() as conn:
        for i in range(4):
            ts = f"2026-12-0{i + 1}T10:00:00+00:00"
            conn.execute(
                "INSERT INTO records (id, user_id, module_type, source_id, data_json, created_at, updated_at, export_allowed) "
                "VALUES (?, ?, 'program_entry', 'prog_1', ?, ?, ?, 0)",
                (f"pe-{i}", user_id, json.dumps({"program_id": "prog_1", "session_no": i + 1}), ts, ts),
            )
        conn.commit()
    pe_page = client.get("/api/programs/prog_1/entries?limit=2&offset=0", headers=headers).get_json()["data"]
    assert pe_page["count"] == 2
    assert pe_page["total"] == 4
    assert pe_page["has_more"] is True

    # 7c. family._allocate_unique_bind_code uses batched IN queries (no full-table scan!)
    colliding_code = "1111111111"
    fresh_code = "2222222222"
    colliding_hash = family_route.hash_bind_code(colliding_code)
    sql_seen: list[str] = []
    with database.get_connection() as conn:
        conn.execute(
            """
            INSERT INTO family_links (
                id, parent_user_id, bind_code, bind_code_hash, bind_code_tail,
                status, expires_at, attempt_count, version, created_at, updated_at
            ) VALUES ('fl-1', ?, '******1111', ?, '1111', 'pending', '2026-12-30T00:00:00+00:00', 0, 1, '2026-12-10T00:00:00+00:00', '2026-12-10T00:00:00+00:00')
            """,
            (user_id, colliding_hash),
        )
        conn.commit()
        codes = iter([colliding_code] * 8 + [fresh_code] * 8)
        monkeypatch.setattr(family_route, "_new_bind_code", lambda: next(codes))
        conn.set_trace_callback(sql_seen.append)
        try:
            code, _h = family_route._allocate_unique_bind_code(conn)
        finally:
            conn.set_trace_callback(None)
    assert code == fresh_code
    assert not any("IS NOT NULL" in s.upper() for s in sql_seen), f"Full-table scan detected: {sql_seen}"
    assert any("IN (" in s.upper() for s in sql_seen)

    # 7d. GET /api/training-plan prefetches governed artifacts in a single SQL query even with multiple results
    app.config["CONTENT_GOVERNANCE_PUBLISH_ENABLED"] = True
    database.clear_content_artifact_cache()
    with database.get_connection() as conn:
        for i in range(4):
            conn.execute(
                """
                INSERT INTO assessment_results (
                    id, user_id, worksheet_id, worksheet_title, answers_json,
                    scores_json, total_score, created_at
                ) VALUES (?, ?, 'phq9_cesd10_depression', '测评', '[]', ?, 12, ?)
                """,
                (
                    f"ar-pref-{i}",
                    user_id,
                    json.dumps({"dimensions": [{"key": "TOTAL", "score": 12}]}),
                    f"2026-12-0{i + 1}T10:00:00+00:00",
                ),
            )
        conn.commit()

    artifact_queries: list[str] = []
    real_get_conn = database.get_connection

    def traced_conn(*args, **kwargs):
        conn = real_get_conn(*args, **kwargs)
        conn.set_trace_callback(lambda s: artifact_queries.append(s) if "content_active_artifacts" in s else None)
        return conn

    tp_route = importlib.import_module("routes.training_plan")
    monkeypatch.setattr(database, "get_connection", traced_conn)
    monkeypatch.setattr(tp_route, "get_connection", traced_conn)
    tp_resp = client.get("/api/training-plan", headers=headers)
    assert tp_resp.status_code == 200
    assert len(artifact_queries) == 1, f"Expected single prefetch query, got {len(artifact_queries)}: {artifact_queries}"


# ---------------------------------------------------------------------------
# 8. Read-only audit_referential_integrity & recursive scan_task31_security
# ---------------------------------------------------------------------------

def test_audit_referential_integrity_readonly_uri_and_prod_init_guard(tmp_path):
    db_file = tmp_path / "ro_audit.sqlite3"
    # First initialize once with --init-dev-db in development
    env = {
        "APP_ENV": "development",
        "DB_PROVIDER": "sqlite",
        "DATABASE_PATH": str(db_file),
        "CONTENT_DIR": str(ROOT / "content"),
        "PYTHONDONTWRITEBYTECODE": "1",
    }
    init_run = subprocess.run(
        [sys.executable, "-B", "backend/scripts/audit_referential_integrity.py", "--init-dev-db"],
        cwd=ROOT,
        env={**dict(subprocess.os.environ), **env},
        capture_output=True,
        text=True,
        encoding="utf-8",
    )
    assert init_run.returncode == 0, init_run.stderr
    assert json.loads(init_run.stdout)["ok"] is True

    # Run against read-only SQLite URI (default mode MUST NOT call init_db or write!)
    ro_uri = f"{db_file.as_uri()}?mode=ro"
    ro_run = subprocess.run(
        [sys.executable, "-B", "backend/scripts/audit_referential_integrity.py"],
        cwd=ROOT,
        env={**dict(subprocess.os.environ), **env, "DATABASE_PATH": ro_uri},
        capture_output=True,
        text=True,
        encoding="utf-8",
    )
    assert ro_run.returncode == 0, ro_run.stderr
    assert json.loads(ro_run.stdout)["ok"] is True

    # --init-dev-db MUST be refused in production
    prod_run = subprocess.run(
        [sys.executable, "-B", "backend/scripts/audit_referential_integrity.py", "--init-dev-db"],
        cwd=ROOT,
        env={**dict(subprocess.os.environ), **env, "APP_ENV": "production"},
        capture_output=True,
        text=True,
        encoding="utf-8",
    )
    assert prod_run.returncode != 0


def test_scan_task31_security_recursive_requirement_includes(tmp_path):
    if str(BACKEND) not in sys.path:
        sys.path.insert(0, str(BACKEND))
    scanner = importlib.import_module("scripts.scan_task31_security")

    # 1. Real repository passes dependency_pins with 0 unpinned packages
    repo_result = scanner.run_scan(ROOT)
    assert repo_result["blockers"] == []
    dep_check = next(item for item in repo_result["checks"] if item["id"] == "dependency_pins")
    assert dep_check["status"] == "passed"
    assert dep_check["packages"] == []

    # 2. Nested -r include with an unpinned package is strictly caught
    req_dir = tmp_path / "reqs"
    req_dir.mkdir()
    (req_dir / "requirements.txt").write_text("-r requirements-dev.txt\n", encoding="utf-8")
    (req_dir / "requirements-dev.txt").write_text("-r requirements-prod.txt\npytest==9.1.1\n", encoding="utf-8")
    (req_dir / "requirements-prod.txt").write_text("Flask==3.1.3\nrequests>=2.31.0\n", encoding="utf-8")
    deps, unpinned = scanner._collect_requirement_pins(req_dir / "requirements.txt")
    assert "Flask==3.1.3" in deps
    assert "pytest==9.1.1" in deps
    assert unpinned == ["requests>=2.31.0"]
