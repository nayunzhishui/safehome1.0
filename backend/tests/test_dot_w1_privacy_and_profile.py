"""Wave 1B. Synthetic storage only; SQL tracing checks SQLite defaults do not hide omitted columns."""

import importlib
import re
import sqlite3

import pytest

from test_p7_01_workbench_and_self_routes import app, get_data, insert
from test_parent_report_continuity import _payload
from test_profile_flow import _profile_payload


def _trace(monkeypatch):
    original = sqlite3.connect
    statements = []
    nested = []
    active = []

    class TracedConnection(sqlite3.Connection):
        def __enter__(self):
            active.append(self)
            return super().__enter__()

        def __exit__(self, *args):
            try:
                return super().__exit__(*args)
            finally:
                assert active.pop() is self

    def traced(*args, **kwargs):
        if active:
            nested.append(len(active))
        conn = original(*args, factory=TracedConnection, **kwargs)
        conn.set_trace_callback(lambda sql: statements.append(" ".join(sql.lower().split())))
        return conn

    monkeypatch.setattr(sqlite3, "connect", traced)
    return statements, nested


def _insert_columns(sql, table):
    match = next(re.match(rf"insert into {table} \(([^)]+)\)", s)
                 for s in sql if s.startswith(f"insert into {table} ("))
    return {name.strip() for name in match[1].split(",")}


def test_delete_request_explicit_scope_and_replay(app, monkeypatch):
    statements, _ = _trace(monkeypatch)
    client = app.test_client()
    responses = [client.post("/api/privacy/delete-my-data", headers=app.test_headers["p1"], json={})
                 for _ in range(2)]
    assert [r.status_code for r in responses] == [201, 200]
    first, second = [r.get_json()["data"] for r in responses]
    assert first["id"] == second["id"] and second["already_active"] is True
    assert first["handling_scope_json"] == "[]"
    assert "handling_scope_json" in _insert_columns(statements, "privacy_requests")
    from database import connection_scope

    with app.app_context(), connection_scope() as conn:
        assert conn.execute("SELECT COUNT(*) FROM audit_logs WHERE action='privacy_delete_request' "
                            "AND target_id=?", (first["id"],)).fetchone()[0] == 1


@pytest.mark.parametrize("mode", ["status", "dry_run"])
def test_deletion_read_paths_do_not_migrate_or_write(app, monkeypatch, mode):
    service = importlib.import_module("services.privacy_request_service")
    calls = []
    monkeypatch.setattr(service, "apply_pending_schema_migrations", lambda *a, **kw: calls.append("migration"))
    statements, _ = _trace(monkeypatch)
    with app.app_context():
        if mode == "status":
            assert service.get_self_deletion_status("p1")["has_request"] is False
        else:
            result = service.execute_due_self_deletions(dry_run=True)
            assert result["due_count"] == result["executed_count"] == 0
    assert calls == []
    assert any("from privacy_self_delete_requests" in s for s in statements)
    assert not [s for s in statements if not s.startswith(("select ", "pragma "))]


def test_profile_explicit_empty_json_in_legacy_assessment_insert(app, monkeypatch):
    statements, _ = _trace(monkeypatch)
    created = app.test_client().post("/api/profile", json=_profile_payload("p1"), headers=app.test_headers["p1"])
    assert created.status_code == 201, created.get_json()
    rid = created.get_json()["data"]["assessment_result_id"]
    fields = ("raw_scale_json", "raw_scores_json", "transformed_scores_json")
    assert set(fields) <= _insert_columns(statements, "assessment_results")
    from database import connection_scope

    with app.app_context(), connection_scope() as conn:
        row = conn.execute("SELECT raw_scale_json, raw_scores_json, transformed_scores_json "
                           "FROM assessment_results WHERE id=?", (rid,)).fetchone()
        assert tuple(row) == ("{}", "{}", "{}")


@pytest.mark.parametrize("kind", ["replay", "conflict"])
def test_parent_assessment_only_fresh_success_can_change_nickname(app, kind):
    from database import connection_scope

    client = app.test_client()
    body = {**_payload(client), "nickname": "fresh"}
    headers = {**app.test_headers["p1"], "Idempotency-Key": "synthetic-parent-1"}
    first = client.post("/api/parent-assessments", json=body, headers=headers)
    assert first.status_code == 201, first.get_json()
    with app.app_context(), connection_scope() as conn:
        assert conn.execute("SELECT nickname FROM users WHERE id='p1'").fetchone()[0] == "fresh"
        conn.execute("UPDATE users SET nickname='current', updated_at='stable' WHERE id='p1'")
    if kind == "conflict":
        body["participant_code"] = "changed"
    response = client.post("/api/parent-assessments", json={**body, "nickname": "stale"}, headers=headers)
    assert response.status_code == (200 if kind == "replay" else 409)
    if kind == "replay":
        assert response.get_json()["data"]["id"] == first.get_json()["data"]["id"]
    with app.app_context(), connection_scope() as conn:
        row = conn.execute("SELECT nickname, updated_at FROM users WHERE id='p1'").fetchone()
        assert tuple(row) == ("current", "stable")
        assert conn.execute("SELECT COUNT(*) FROM parent_assessment_submissions WHERE user_id='p1'").fetchone()[0] == 1


@pytest.mark.parametrize("actor", ["p1", "researcher"])
def test_profile_history_bounded_stable_and_owner_scoped(app, actor, monkeypatch):
    from database import connection_scope

    with app.app_context(), connection_scope() as conn:
        for i in (2, 1, 3):
            common = dict(profile_id="sp0", user_id="p1", created_at="2026-12-13")
            insert(conn, "student_profile_followups", id=f"f{i}", state_score=i, round_no=1, text="private",
                   keywords_json="[]", **common)
            insert(conn, "student_sandplay_entries", id=f"s{i}", task_title="task", scene_json="{}",
                   reflection_text="private", summary_json="{}", **common)
    statements, _ = _trace(monkeypatch)
    for route, ids in (("followups", ["f1", "f2", "f3"]), ("sandplay", ["s3", "s2", "s1"]),
                       ("visuals", [1, 2, 3])):
        path = f"/api/profile-results/sp0/{route}"
        pages = [get_data(app, f"{path}?page={page}&page_size=2", actor) for page in (1, 2, 3)]
        assert [data["has_more"] for data in pages] == [True, False, False]
        assert [data["page"] for data in pages] == [1, 2, 3]
        if route == "visuals":
            assert [v["state_score"] for data in pages for v in data["trends"][1:]] == ids
        else:
            assert [row["id"] for data in pages for row in data["items"]] == ids
        assert app.test_client().get(path + "?page_size=101", headers=app.test_headers[actor]).status_code == 400
        assert app.test_client().get(path + "?page=0", headers=app.test_headers[actor]).status_code == 400
        if actor == "researcher":
            assert "private" not in str(pages)
    history_reads = [s for s in statements if s.startswith("select ") and
                     (" from student_profile_followups " in s or " from student_sandplay_entries " in s)]
    assert len(history_reads) >= 9 and all(" limit " in s for s in history_reads)


@pytest.mark.parametrize("actor", ["p1", "researcher"])
def test_profile_reads_resolve_auth_before_borrowing(app, monkeypatch, actor):
    from database import connection_scope

    app.config["CONTENT_GOVERNANCE_PUBLISH_ENABLED"] = True
    with app.app_context(), connection_scope() as conn:
        insert(conn, "student_sandplay_entries", id="gov", profile_id="sp0", user_id="p1", task_title="task",
               scene_json="{}", summary_json="{}", created_at="2026-12-13")
    _, nested = _trace(monkeypatch)
    for tail in ("", "/visuals", "/followups", "/sandplay"):
        get_data(app, "/api/profile-results/sp0" + tail, actor)
    assert nested == []


@pytest.mark.parametrize("operation,body", [
    ("followups", {"text": "合成测试", "state_score": 2}),
    ("sandplay", {"scene": {"symbols": [{"type": "bridge", "x": 40, "y": 60}]}}),
])
def test_profile_writes_reuse_owner_and_safeguard_connection(app, monkeypatch, operation, body):
    route = importlib.import_module("routes.profile")
    app.config["CONTENT_GOVERNANCE_PUBLISH_ENABLED"] = True
    checked = []
    monkeypatch.setattr(route, "safeguards_enforced", lambda: True)

    def synthetic_check(uid, capability, *, conn=None):
        assert uid == "p1" and capability == "sensitive_text"
        checked.append(conn)

    monkeypatch.setattr(route, "assert_participant_capability", synthetic_check)
    _, nested = _trace(monkeypatch)
    url = f"/api/profile-results/sp0/{operation}"
    res = app.test_client().post(url, headers=app.test_headers["p1"], json=body)
    assert res.status_code == 201, res.get_json()
    assert len(checked) == 1 and checked[0] is not None
    denied = app.test_client().post(url, headers=app.test_headers["researcher"], json=body)
    assert denied.status_code in (403, 404)
    assert nested == []


def test_controlled_smoke_reports_failed_catalog_as_a_step(app, monkeypatch):
    service = importlib.import_module("services.training_reference_service")

    def unavailable():
        raise RuntimeError("synthetic catalog failure")

    monkeypatch.setattr(service, "recommendation_catalog", unavailable)
    res = app.test_client().post("/api/admin/integration-smoke/run", headers=app.test_headers["admin"])
    assert res.status_code == 200
    data = res.get_json()["data"]
    assert not data["ok"] and data["cleaned_up"]
    assert [step["status"] for step in data["steps"]] == ["passed", "failed", "skipped"]
    assert data["db_delta"] == {"emotion_diaries": 0, "feedback_results": 0}
    assert "synthetic catalog failure" not in res.get_data(as_text=True)


def test_controlled_smoke_never_nests_catalog_connection(app, monkeypatch):
    cards = importlib.import_module("services.card_service")
    monkeypatch.setattr(cards, "_is_production", lambda: True)
    app.config["CONTENT_GOVERNANCE_PUBLISH_ENABLED"] = True
    _, nested = _trace(monkeypatch)
    res = app.test_client().post("/api/admin/integration-smoke/run", headers=app.test_headers["admin"])
    assert res.status_code == 200, res.get_json()
    data = res.get_json()["data"]
    assert data["ok"] and data["cleaned_up"], data["steps"]
    assert data["db_delta"] == {"emotion_diaries": 0, "feedback_results": 0}
    assert nested == []
