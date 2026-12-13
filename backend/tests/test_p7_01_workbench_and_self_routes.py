"""P7-01: workbench totals, authorized scopes, and participant-owned routes."""

import importlib
import sys
from pathlib import Path

import pytest


ROOT = Path(__file__).resolve().parents[2]
BACKEND = ROOT / "backend"


def insert(conn, table, **values):
    conn.execute(
        f"INSERT INTO {table} ({', '.join(values)}) VALUES ({', '.join('?' for _ in values)})",
        list(values.values()),
    )


@pytest.fixture
def app(tmp_path, monkeypatch):
    monkeypatch.syspath_prepend(str(BACKEND))
    for name in list(sys.modules):
        if name in {"app", "config", "database", "models"} or name.startswith(("routes.", "services.")):
            sys.modules.pop(name, None)
    for name, value in {
        "APP_ENV": "development",
        "DATABASE_PATH": str(tmp_path / "p7.sqlite3"),
        "CONTENT_DIR": str(ROOT / "content"),
        "COMMERCE_ENABLED": "0",
        "DEPLOYMENT_CHANNEL": "public_2c",
        "RESEARCH_PARTICIPANT_SCOPE": "assigned",
    }.items():
        monkeypatch.setenv(name, value)
    app = importlib.import_module("app").create_app({"DEPLOYMENT_CHANNEL": "internal_admin"})
    app.config.update(TESTING=True, LEGACY_ADMIN_TOKEN_ENABLED=False)
    with app.app_context():
        from database import get_connection, now_iso
        from routes.auth_utils import generate_auth_token

        now = now_iso()
        roles = {"p1": "parent", "p2": "parent", "p3": "student", "admin": "admin", "researcher": "researcher", "supervisor": "supervisor"}
        with get_connection() as conn:
            for uid, role in roles.items():
                insert(conn, "users", id=uid, role=role, nickname=uid, anonymous_id=f"anon-{uid}", status="active", created_at=now, updated_at=now)
            for uid in ("p1", "p2", "p3"):
                insert(conn, "relationship_pilot_enrollments", id=f"en-{uid}", user_id=uid,
                       assessment_result_id=f"ar-{uid}", worksheet_id="student_profile_v1",
                       consent_scope="relationship_pilot_stage2_v1", status="enrolled", created_at=now, updated_at=now)
            for uid, expires in (("p1", "2099-01-01T00:00:00+00:00"), ("p3", "2000-01-01T00:00:00+00:00")):
                insert(conn, "research_scope_assignments", id=f"assign-{uid}", enrollment_id=f"en-{uid}",
                       actor_id="researcher", assignment_role="researcher", status="active", assigned_by="admin",
                       expires_at=expires, created_at=now, updated_at=now)
            for index, (uid, status) in enumerate((("p1", "active"), ("p1", "completed"), ("p2", "paused"), ("p3", "active"))):
                insert(conn, "goals", id=f"g{index}", user_id=uid, scene="home", smart_goal=f"practice-{index}",
                       status=status, created_at=now, updated_at=now)
                insert(conn, "emotion_diaries", id=f"d{index}", user_id=uid, goal_id=f"g{index}", scene="home",
                       event_description="普通的情绪记录", parent_emotion="担心", parent_emotion_intensity=5,
                       created_at=now, updated_at=now)
                insert(conn, "checkins", id=f"c{index}", user_id=uid, card_id="emotion_naming", diary_id=f"d{index}",
                       completed=1 if index != 1 else 0, emotion_before=3, emotion_after=5 if index == 0 else 2,
                       skip_reason="pause" if index == 1 else None, reflection=f"reflection-{index}", created_at=now)
                insert(conn, "weekly_reports", id=f"w{index}", user_id=uid, week_start="2026-11-30" if index != 1 else "2026-11-23",
                       week_end="2026-12-06", frequent_scenes_json='["home"]', frequent_emotions_json="[]",
                       common_patterns_json="[]", completed_cards_json="[]", next_week_suggestion=f"practice-{index}", created_at=now)
                insert(conn, "student_profiles", id=f"sp{index}", user_id=uid, anonymous_id=f"anon-{uid}",
                       scores_json="{}", text_features_json="{}", profile_code="support", profile_name="阶段性画像",
                       confidence=0.4, dimensions_json="[]", recommended_task_ids_json="[]",
                       risk_level="high" if index == 0 else "low", requires_review=1 if index == 0 else 0,
                       created_at=now, updated_at=now)
                insert(conn, "feedback_results", id=f"f{index}", user_id=uid, diary_id=f"d{index}", tags_json="[]",
                       trigger_summary="trigger", supportive_feedback="support", recommended_card_ids_json="[]",
                       risk_level="high" if index == 0 else "low", created_at=now)
            insert(conn, "profile_reviews", id="pr1", profile_id="sp1", reviewer_id="admin", review_status="closed", created_at=now, updated_at=now)
            for index, evaluation in enumerate(("uncomfortable", "matches", "uncomfortable", "matches")):
                uid = ("p1", "p1", "p2", "p3")[index]
                insert(conn, "feedback_ledger", id=f"eval{index}", user_id=uid, source_type="instant_feedback", source_id=f"f{index}",
                       content_version="v1", evaluation=evaluation, status="active", created_at=now, updated_at=now)
            conn.commit()
        app.test_headers = {uid: {"Authorization": f"Bearer {generate_auth_token({'id': uid, 'role': role})}"} for uid, role in roles.items()}
    return app


def get_data(app, path, actor="admin"):
    response = app.test_client().get(path, headers=app.test_headers[actor])
    assert response.status_code == 200, response.get_json()
    return response.get_json()["data"]


@pytest.mark.parametrize("endpoint", ["goals", "checkins"])
def test_scope_all_and_global_counts(app, endpoint):
    url = f"/api/{endpoint}?scope=all"
    for role, expected in (("admin", 4), ("supervisor", 4), ("researcher", 2)):
        data = get_data(app, url + "&limit=1&offset=1", role)
        if endpoint in {"goals", "checkins"} and role == "supervisor":
            assert data["total"] == data["counts"]["total"] == 0 and data["items"] == []
            continue
        assert data["total"] == expected and data["counts"]["total"] == expected
        assert len(data["items"]) == 1
        if role == "researcher":
            assert data["items"][0]["user_id"] == "p1"
    for actor in ("p1", "p3"):
        assert app.test_client().get(url, headers=app.test_headers[actor]).status_code == 403
        assert app.test_client().get(url + "&user_id=p2", headers=app.test_headers[actor]).status_code == 403
    assert app.test_client().get(url).status_code == 401
    own = get_data(app, f"/api/{endpoint}", "p1")
    assert own["total"] == own["counts"]["total"] == 2
    assert {row["user_id"] for row in own["items"]} == {"p1"}
    spoofed = get_data(app, f"/api/{endpoint}?user_id=p2", "p1")
    assert spoofed["total"] == 2 and {row["user_id"] for row in spoofed["items"]} == {"p1"}
    assert get_data(app, url + "&user_id=p2", "researcher")["total"] == 0


def test_goal_filters_preserve_kpis(app):
    data = get_data(app, "/api/goals?scope=all&status=completed&scene=home&user_id=p1&q=practice-1&limit=1", "researcher")
    assert [row["id"] for row in data["items"]] == ["g1"]
    assert data["total"] == 1
    assert data["counts"] == {"total": 2, "active": 1, "completed": 1, "paused": 0}
    assert get_data(app, "/api/goals?scope=all&q=missing", "researcher")["counts"] == data["counts"]


@pytest.mark.parametrize("completed,expected", [("1", "c0"), ("true", "c0"), ("0", "c1"), ("false", "c1")])
def test_checkin_filters_and_intensity_fields(app, completed, expected):
    data = get_data(app, f"/api/checkins?scope=all&completed={completed}", "researcher")
    assert data["total"] == 1 and data["items"][0]["id"] == expected
    assert data["counts"] == {"total": 2, "completed": 1, "skipped": 1, "avg_delta": 0.5, "worsened_count": 1, "completion_rate": 0.5}
    row = data["items"][0]
    assert row["pre_intensity"] == row["emotion_before"] == 3
    assert row["post_intensity"] == row["emotion_after"]
    assert row["intensity_delta"] == row["post_intensity"] - row["pre_intensity"]
    assert row["user_id"] == "p1" and row["anonymous_id"] == "anon-p1"
    assert "skip_reason" in row
    filtered = get_data(app, "/api/checkins?scope=all&goal_id=g0&diary_id=d0&user_id=p1&worsened=true&q=reflection-0", "researcher")
    assert [item["id"] for item in filtered["items"]] == ["c0"]
    assert get_data(app, "/api/checkins?scope=all&worsened=1", "researcher")["total"] == 1


def test_weekly_reports_follow_staff_assignment_consent_and_deletion(app):
    url = "/api/weekly-reports"
    assert get_data(app, url, "supervisor")["items"] == []
    assert {item["id"] for item in get_data(app, url, "researcher")["items"]} == {"w0", "w1"}
    with app.app_context():
        from database import get_connection, now_iso

        stamp = now_iso()
        with get_connection() as conn:
            insert(conn, "research_scope_assignments", id="weekly-supervisor", enrollment_id="en-p2",
                   actor_id="supervisor", assignment_role="supervisor", status="active", assigned_by="admin",
                   created_at=stamp, updated_at=stamp)
        assert [item["id"] for item in get_data(app, url, "supervisor")["items"]] == ["w2"]
        with get_connection() as conn:
            insert(conn, "consent_records", id="weekly-refusal", user_id="p1", consent_type="research_authorization",
                   consent_version="v1", agreed=0, agreed_at=stamp, created_at=stamp)
            conn.execute("UPDATE users SET status = 'deleted' WHERE id = 'p2'")
    for role in ("supervisor", "researcher"):
        data = get_data(app, url, role)
        assert data["total"] == 0 and data["items"] == []
    admin = get_data(app, url)
    assert admin["total"] == 1 and [item["id"] for item in admin["items"]] == ["w3"]


def test_weekly_reports_channel_and_query_bounds(app):
    url = "/api/weekly-reports"
    client = app.test_client()
    assert client.get(url).status_code == 401
    for args in (
        {"week_start": "2026-02-29"}, {"week": "20261130"}, {"week_start": "2026-1-05"},
        {"week_start": "2026-11-30", "week": "2026-11-23"}, {"q": "字" * 101},
        {"offset": "-1"}, {"offset": "x"}, {"offset": "100001"}, {"limit": "0"}, {"limit": "201"},
        {"limit": "1.5"},
    ):
        response = client.get(url, query_string=args, headers=app.test_headers["admin"])
        assert response.status_code == 400, args
    assert get_data(app, url + "?week_start=2026-11-30&offset=0&limit=200")["total"] == 3
    assert get_data(app, url + "?q=" + "x" * 100 + "&limit=1&offset=100000")["items"] == []
    app.config["DEPLOYMENT_CHANNEL"] = "public_2c"
    assert client.get(url, headers=app.test_headers["admin"]).status_code == 403


def test_weekly_reports_masked_summaries_and_read_audit(app):
    url = "/api/weekly-reports"
    with app.app_context():
        from database import get_connection, json_dumps, json_loads

        with get_connection() as conn:
            conn.execute("UPDATE users SET nickname='private-label' WHERE id='p1'")
            conn.execute(
                """UPDATE weekly_reports SET assessment_summary_json=?, thermometer_summary_json=?,
                   training_effectiveness_summary_json=?, next_week_suggestion=? WHERE id='w0'""",
                (json_dumps({"count": 2, "requires_review_count": 0, "note": "private-note"}),
                 json_dumps({"count": 3, "avg_intensity": 0, "intensity_trend": "steady"}),
                 json_dumps({"checkins": {"completed_count": 2, "skip_reasons": ["private-reason"]}}),
                 "这周的记录里有一些可能需要更多支持。"),
            )
        data = get_data(app, url + "?week_start=2026-11-30&q=anon-p1", "researcher")
        assert data["total"] == 1
        item = data["items"][0]
        assert item["anonymous_id"] == "anon-p1" and "user_id" not in item
        assert not item["participant_nickname"] and "private-" not in str(item)
        assert item["support_first"] is True
        assert item["assessment_summary"] == {"count": 2, "requires_review_count": 0}
        assert item["thermometer_summary"] == {"count": 3, "avg_intensity": 0, "intensity_trend": "steady"}
        assert item["training_effectiveness_summary"] == {"checkins": {"completed_count": 2}}
        with get_connection() as conn:
            logs = conn.execute(
                """SELECT actor_id, metadata_json FROM audit_logs WHERE action='list_weekly_reports_admin'
                   AND target_type='weekly_reports'"""
            ).fetchall()
        assert len(logs) == 1 and logs[0]["actor_id"] == "researcher"
        metadata = json_loads(logs[0]["metadata_json"])
        assert metadata["row_count"] == 1 and metadata["role"] == "researcher" and metadata["has_keyword"]
        assert "anon-p1" not in str(metadata) and "private-" not in str(metadata)
    assert get_data(app, url + "?q=private-label", "researcher")["total"] == 0
    assert get_data(app, url + "?week=2026-11-23", "researcher")["items"][0]["support_first"] is False


def test_reports_profiles_and_diaries_scope(app):
    for path in ("/api/weekly-reports", "/api/profile-results"):
        for role, total in (("admin", 4), ("supervisor", 0), ("researcher", 2)):
            data = get_data(app, path + "?limit=1&offset=1", role)
            assert data["total"] == total and len(data["items"]) == (1 if total else 0)
            if role == "supervisor" and path == "/api/profile-results":
                assert data["counts"]["total"] == 0
        assert app.test_client().get(path, headers=app.test_headers["p1"]).status_code == 403
    data = get_data(app, "/api/weekly-reports?week=2026-11-30&q=practice-0", "researcher")
    assert data["total"] == 1 and data["items"][0]["id"] == "w0"
    assert get_data(app, "/api/weekly-reports?q=practice-2", "researcher")["total"] == 0
    data = get_data(app, "/api/profile-results?user_id=p2", "researcher")
    assert data["total"] == 0
    assert data["counts"] == {"total": 2, "needs_review": 1, "high_risk": 1, "low_confidence": 2}
    assert get_data(app, "/api/profile-results")["counts"]["needs_review"] == 3
    with app.app_context():
        from database import get_connection, now_iso

        now = now_iso()
        with get_connection() as conn:
            insert(conn, "research_scope_assignments", id="profile-supervisor", enrollment_id="en-p2",
                   actor_id="supervisor", assignment_role="supervisor", status="active", assigned_by="admin",
                   created_at=now, updated_at=now)
        assigned = get_data(app, "/api/profile-results", "supervisor")
        assert assigned["total"] == assigned["counts"]["total"] == 1
        assert [row["user_id"] for row in assigned["items"]] == ["p2"]
        # Restore the unassigned fixture for the independent diary checks below.
        with get_connection() as conn:
            conn.execute("DELETE FROM research_scope_assignments WHERE id = 'profile-supervisor'")
    for role, expected in (("researcher", 2), ("admin", 4), ("supervisor", 0)):
        diaries = get_data(app, "/api/diaries?scope=all", role)
        assert len(diaries["items"]) == expected and diaries["total"] == expected and diaries["counts"]["total"] == expected
    assert get_data(app, "/api/diaries?scope=all&user_id=p2", "researcher")["total"] == 0
    assert get_data(app, "/api/diaries?scope=all&user_id=p1&limit=1&offset=1", "researcher")["total"] == 2
    assert app.test_client().get("/api/diaries?scope=all&user_id=p2", headers=app.test_headers["p1"]).status_code == 403

    with app.app_context():
        from database import get_connection, now_iso

        now = now_iso()
        with get_connection() as conn:
            insert(conn, "research_scope_assignments", id="assign-supervisor", enrollment_id="en-p2",
                   actor_id="supervisor", assignment_role="supervisor", status="active", assigned_by="admin",
                   expires_at="2099-01-01T00:00:00+00:00", created_at=now, updated_at=now)
            conn.commit()
        assigned = get_data(app, "/api/diaries?scope=all", "supervisor")
        assert assigned["total"] == assigned["counts"]["total"] == 1
        assert [row["user_id"] for row in assigned["items"]] == ["p2"]
        assert get_data(app, "/api/diaries?scope=all&user_id=p1", "supervisor")["total"] == 0
        with get_connection() as conn:
            insert(conn, "consent_records", id="p2-refusal", user_id="p2", consent_type="research_authorization",
                   consent_version="v1", agreed=0, agreed_at=now, created_at=now)
            conn.commit()
        revoked = get_data(app, "/api/diaries?scope=all", "supervisor")
        assert revoked["total"] == revoked["counts"]["total"] == 0 and revoked["items"] == []
        assert get_data(app, "/api/diaries?scope=all&user_id=p2", "admin")["total"] == 0
        assert get_data(app, "/api/diaries", "p2")["total"] == 1


def test_staff_record_list_and_detail_agree_even_in_showcase(app):
    app.config["RESEARCH_PARTICIPANT_SCOPE"] = "all"
    with app.app_context():
        from database import get_connection
        from services.research_access_service import has_staff_record_access, staff_record_scope_clause

        with get_connection() as conn:
            def assert_scope(actor, expected, *, consent=True):
                scope, params = staff_record_scope_clause(actor, "f.user_id", require_research_consent=consent)
                rows = conn.execute(f"SELECT DISTINCT f.user_id FROM feedback_results f WHERE {scope}", params)
                assert {row["user_id"] for row in rows} == expected
                for uid in ("p1", "p2", "p3"):
                    assert has_staff_record_access(conn, actor, uid, require_research_consent=consent) == (uid in expected)

            admin = {"id": "admin", "role": "admin"}
            elevated = {"role": "admin", "showcase_access": True, "showcase_full_access": True}
            researcher = {**elevated, "id": "researcher", "original_role": "researcher"}
            assert_scope(researcher, {"p1"})
            assert_scope({**elevated, "id": "supervisor", "original_role": "supervisor"}, set())
            assert_scope({**elevated, "id": "p1", "original_role": "parent"}, set())
            conn.execute("UPDATE users SET status = 'deleted' WHERE id = 'p3'")
            for index, (kind, agreed) in enumerate((
                ("anonymous_research", 0), ("anonymous_research", 1), ("research_authorization", 0),
            )):
                stamp = f"2026-01-0{index + 1}T00:00:00+00:00"
                insert(conn, "consent_records", id=f"consent-{index}", user_id="p1", consent_type=kind,
                       consent_version="v1", agreed=agreed, agreed_at=stamp, created_at=stamp)
                assert_scope(researcher, {"p1"} if agreed else set())
                assert_scope(admin, {"p1", "p2"} if agreed else {"p2"})
            assert_scope(admin, {"p1", "p2"}, consent=False)


def test_low_confidence_review_resolution_and_revoked_scope(app):
    with app.app_context():
        from database import get_connection
        with get_connection() as conn:
            conn.execute("UPDATE student_profiles SET risk_level = 'low', requires_review = 0 WHERE id = 'sp0'")
            conn.commit()
    assert get_data(app, "/api/profile-results", "researcher")["counts"]["needs_review"] == 1
    response = app.test_client().post("/api/profile-results/sp0/review", headers=app.test_headers["admin"], json={"review_status": "reviewed", "note": "已复核"})
    assert response.status_code == 201
    assert get_data(app, "/api/profile-results", "researcher")["counts"]["needs_review"] == 0
    with app.app_context():
        with get_connection() as conn:
            conn.execute("UPDATE research_scope_assignments SET status = 'revoked' WHERE enrollment_id = 'en-p1'")
            conn.commit()
    for path in ("/api/goals?scope=all", "/api/checkins?scope=all", "/api/profile-results", "/api/feedback"):
        data = get_data(app, path, "researcher")
        assert data["total"] == data["counts"]["total"] == 0 and data["items"] == []
    assert get_data(app, "/api/weekly-reports", "researcher")["total"] == 0


def test_checkin_missing_intensity_is_not_zero_delta(app):
    with app.app_context():
        from database import get_connection
        with get_connection() as conn:
            conn.execute("UPDATE checkins SET emotion_after = NULL WHERE id = 'c1'")
            conn.commit()
    data = get_data(app, "/api/checkins?completed=0", "p1")
    assert data["items"][0]["intensity_delta"] is None
    assert data["counts"]["avg_delta"] == 2


def test_student_can_edit_and_delete_own_diary(app):
    client = app.test_client()
    response = client.patch("/api/diaries/d3", headers=app.test_headers["p3"], json={"parent_emotion_intensity": 4})
    assert response.status_code == 200 and response.get_json()["data"]["parent_emotion_intensity"] == 4
    assert client.delete("/api/diaries/d3", headers=app.test_headers["p3"]).status_code == 200
    assert client.get("/healthz").status_code == 200


def test_diary_owned_patch_delete_risk_encryption_and_audit(app):
    client = app.test_client()
    payload = {"scene": "作业", "event_description": "今天有点担心", "parent_emotion": "担心", "client_submission_id": "p7-diary"}
    created = client.post("/api/diaries", headers=app.test_headers["p1"], json=payload)
    assert created.status_code == 201, created.get_json()
    diary_id = created.get_json()["data"]["id"]
    path = f"/api/diaries/{diary_id}"
    for method in ("patch", "delete"):
        assert getattr(client, method)(path, headers=app.test_headers["p2"], json={"scene": "other"}).status_code == 403
        assert getattr(client, method)(path).status_code == 401
        assert getattr(client, method)(path, headers=app.test_headers["admin"], json={"scene": "other"}).status_code == 403
    assert client.patch(path, headers=app.test_headers["p1"], json={"user_id": "p2"}).status_code == 400
    assert client.patch(path, headers=app.test_headers["p1"], json={"parent_emotion_intensity": 11}).status_code == 400
    changed = client.patch(path, headers=app.test_headers["p1"], json={"event_description": "我现在想自杀，不想活了", "parent_emotion_intensity": 8})
    assert changed.status_code == 200, changed.get_json()
    assert changed.get_json()["data"]["risk_level"] == "high"
    replay = client.post("/api/diaries", headers=app.test_headers["p1"], json=payload)
    assert replay.status_code == 200 and replay.get_json()["data"]["event_description"] == "我现在想自杀，不想活了"
    with app.app_context():
        from database import get_connection
        with get_connection() as conn:
            stored = conn.execute("SELECT event_description FROM emotion_diaries WHERE id = ?", (diary_id,)).fetchone()
            assert "自杀" not in stored["event_description"]
            assert conn.execute("SELECT user_id FROM user_safety_states WHERE user_id = 'p1'").fetchone() is not None
    assert client.delete(path, headers=app.test_headers["p1"]).status_code == 200
    assert client.delete(path, headers=app.test_headers["p1"]).status_code == 404
    assert client.post("/api/diaries", headers=app.test_headers["p1"], json=payload).status_code == 409
    with app.app_context():
        with get_connection() as conn:
            assert conn.execute("SELECT id FROM emotion_diaries WHERE id = ?", (diary_id,)).fetchone() is None
            audits = conn.execute("SELECT metadata_json FROM audit_logs WHERE action IN ('update_own_diary', 'delete_own_diary') AND target_id = ?", (diary_id,)).fetchall()
            assert len(audits) == 2
            assert all("自杀" not in row["metadata_json"] and "今天有点担心" not in row["metadata_json"] for row in audits)


def test_supervision_mine_channel_gate_and_public_reply(app):
    client = app.test_client()
    app.config["DEPLOYMENT_CHANNEL"] = "public_2c"
    assert client.get("/api/supervision/mine", headers=app.test_headers["p1"]).status_code == 404
    app.config["DEPLOYMENT_CHANNEL"] = "internal_admin"
    with app.app_context():
        from database import get_connection, now_iso
        with get_connection() as conn:
            for index, (uid, status, priority) in enumerate((("p1", "replied", "high"), ("p2", "pending", "normal"), ("p2", "acknowledged", "urgent"), ("p1", "resolved", "normal"))):
                insert(conn, "supervision_requests", id=f"s{index}", user_id=uid, message="private message",
                       contact="private@example.org", risk_hint="internal risk hint", status=status, priority=priority,
                       supervisor_reply="公开回复", replied_at=now_iso(), resolution_code="support_completed", created_at=now_iso())
            conn.commit()
    data = get_data(app, "/api/supervision/mine?user_id=p2", "p1")
    assert data["total"] == 2 and {row["id"] for row in data["items"]} == {"s0", "s3"}
    assert all(
        set(row) == {"id", "message", "source_type", "source_id", "source_title", "status", "created_at", "reply_text", "replied_at", "resolution_reason"}
        for row in data["items"]
    )
    assert all("risk_hint" not in row and "contact" not in row for row in data["items"])
    assert data["items"][0]["message"] == "private message"
    assert data["items"][0]["reply_text"] == "公开回复"
    assert client.get("/api/supervision/mine").status_code == 401
    data = get_data(app, "/api/supervision?status=pending")
    assert data["total"] == 1
    assert data["counts"] == {"total": 4, "pending": 1, "claimed": 1, "replied": 1, "closed": 1, "high_priority": 2}
    app.config["DEPLOYMENT_CHANNEL"] = "public_2c"
    assert client.get("/api/supervision/mine", headers=app.test_headers["p1"]).status_code == 404

    # Real public_2c app factory mounts participant-only supervision routes with strict owner isolation.
    public_app = importlib.import_module("app").create_app(
        {
            "TESTING": True,
            "DEPLOYMENT_CHANNEL": "public_2c",
            "DATABASE_PATH": app.config["DATABASE_PATH"],
            "CONTENT_DIR": app.config["CONTENT_DIR"],
            "LEGACY_ADMIN_TOKEN_ENABLED": False,
        },
        init_database=False,
    )
    public_client = public_app.test_client()
    p1_mine = public_client.get("/api/supervision/mine?user_id=p2", headers=app.test_headers["p1"])
    assert p1_mine.status_code == 200, p1_mine.get_json()
    p1_data = p1_mine.get_json()["data"]
    assert p1_data["total"] == 2 and {row["id"] for row in p1_data["items"]} == {"s0", "s3"}
    assert all("risk_hint" not in row and "contact" not in row for row in p1_data["items"])
    p2_mine = public_client.get("/api/supervision/mine", headers=app.test_headers["p2"]).get_json()["data"]
    assert p2_mine["total"] == 2 and {row["id"] for row in p2_mine["items"]} == {"s1", "s2"}
    assert public_client.get("/api/supervision/mine").status_code == 401
    assert public_client.get("/api/supervision", headers=app.test_headers["admin"]).status_code == 405
    assert public_client.get("/api/supervision/s0", headers=app.test_headers["p1"]).status_code == 404


def test_risk_review_redacted_excerpt_and_counts(app):
    with app.app_context():
        from database import get_connection, now_iso
        from services.field_crypto_service import encrypt_field
        with get_connection() as conn:
            conn.execute("UPDATE emotion_diaries SET event_description = ? WHERE id = 'd0'", (encrypt_field("请联系13800138000 test@example.org，我现在很难受。" + "情绪记录" * 80),))
            for rid, uid, source_type, source_id, risk, status in (("r1", "p1", "diary", "d0", "high", "priority_review"), ("r2", "p1", "feedback", "f0", "medium", "reviewed"), ("r3", "p2", "diary", "d0", "low", "pending")):
                insert(conn, "risk_review_records", id=rid, user_id=uid, source_type=source_type, source_id=source_id,
                       risk_level=risk, matched_categories_json='["high_risk", "low_confidence"]', review_status=status,
                       created_at=now_iso(), updated_at=now_iso())
            conn.commit()
    data = get_data(app, "/api/risk-review?status=priority_review&limit=1", "supervisor")
    assert data["total"] == 1 and data["count"] == 1
    assert data["counts"] == {"total": 3, "pending": 2, "reviewed": 1, "high_risk": 1}
    row = data["items"][0]
    assert row["source_id"] == "d0" and row["source_type"] == "diary"
    assert 0 < len(row["source_excerpt"]) <= 180
    assert "13800138000" not in row["source_excerpt"] and "test@example.org" not in row["source_excerpt"]
    assert "很难受" in row["source_excerpt"]
    items = {row["id"]: row for row in get_data(app, "/api/risk-review")["items"]}
    assert items["r2"]["source_excerpt"] == "trigger support"
    assert items["r3"]["source_excerpt"] == ""
    for role in ("p1", "researcher"):
        assert app.test_client().get("/api/risk-review", headers=app.test_headers[role]).status_code == 403


def test_feedback_evaluation_global_counts_and_privacy_counts(app):
    data = get_data(app, "/api/feedback?risk_level=high&limit=1", "researcher")
    assert data["total"] == 1
    assert data["counts"] == {"total": 2, "high_risk": 1, "medium_risk": 0, "low_risk": 1, "uncomfortable_count": 1, "fit_count": 1, "evaluated_count": 2}
    assert get_data(app, "/api/feedback?risk_level=low", "researcher")["counts"] == data["counts"]
    assert get_data(app, "/api/feedback")["counts"]["evaluated_count"] == 4
    assert app.test_client().get("/api/feedback", headers=app.test_headers["p1"]).status_code == 403
    with app.app_context():
        from database import get_connection, now_iso
        with get_connection() as conn:
            for index, status in enumerate(("pending", "processing", "pending")):
                insert(conn, "privacy_requests", id=f"privacy{index}", user_id="p1", request_type="delete_data", status=status, created_at=now_iso(), updated_at=now_iso())
            conn.commit()
    data = get_data(app, "/api/privacy/admin/requests?status=pending&page_size=1")
    assert data["total"] == 2 and len(data["items"]) == 1
    assert data["counts"]["total"] == 3 and data["counts"]["pending"] == 2 and data["counts"]["processing"] == 1
    for role in ("p1", "researcher"):
        assert app.test_client().get("/api/privacy/admin/requests", headers=app.test_headers[role]).status_code == 403


def test_analysis_jobs_counts_before_filter_limit_and_scope(tmp_path, monkeypatch):
    from test_task36_research_analysis_jobs import _fresh_app, _seed, _snapshot, _job

    app = _fresh_app(tmp_path, monkeypatch)
    headers = _seed(app)
    client = app.test_client()
    snapshot = _snapshot(client, headers).get_json()["data"]
    for index in range(3):
        assert _job(client, headers, snapshot["id"], key=f"p7-job-{index}").status_code == 201
    with app.app_context():
        from database import get_connection
        with get_connection() as conn:
            row = conn.execute("SELECT id FROM research_analysis_jobs ORDER BY id LIMIT 1").fetchone()
            conn.execute("UPDATE research_analysis_jobs SET status = 'failed' WHERE id = ?", (row["id"],))
            conn.commit()
    data = client.get("/api/research/analysis/jobs?status=queued&limit=1&offset=1", headers=headers["researcher-f13"]).get_json()["data"]
    assert data["total"] == 2 and data["count"] == len(data["items"]) == 1
    assert data["counts"]["total"] == 3 and data["counts"]["failed"] == 1 and data["counts"]["queued"] == 2
    assert client.get("/api/research/analysis/jobs", headers=headers["parent-f13"]).status_code == 403
    with app.app_context():
        with get_connection() as conn:
            conn.execute("UPDATE research_scope_assignments SET status = 'revoked'")
            conn.commit()
    scoped = client.get("/api/research/analysis/jobs", headers=headers["researcher-f13"]).get_json()["data"]
    assert scoped["total"] == scoped["counts"]["total"] == 0
    assert client.get("/api/research/analysis/jobs", headers=headers["admin-f13"]).get_json()["data"]["total"] == 3


def test_disabled_commerce_admin_read_only_exception(app):
    client = app.test_client()
    app.config["DEPLOYMENT_CHANNEL"] = "public_2c"
    assert app.config["COMMERCE_ENABLED"] is False
    assert app.config["LEGACY_ADMIN_TOKEN_ENABLED"] is False
    data = get_data(app, "/api/commerce/admin/orders")
    assert data == {"enabled": False, "orders": [], "items": [], "count": 0, "total": 0, "counts": {}}
    assert client.get("/api/commerce/admin/orders").status_code == 401
    assert client.get("/api/commerce/admin/orders", headers={"X-Admin-Token": "safehome-local-admin-token"}).status_code == 401
    for role in ("p1", "p3", "researcher", "supervisor"):
        assert client.get("/api/commerce/admin/orders", headers=app.test_headers[role]).status_code == 403
    for path in ("orders", "orders/order-1/refund", "mock/pay", "notify/wechat-jsapi", "notify/wechat-virtual", "notify/wechat-refund"):
        assert client.post(f"/api/commerce/{path}", headers=app.test_headers["admin"], json={}).status_code == 404
    assert client.get("/api/commerce/skus", headers=app.test_headers["admin"]).status_code == 404
