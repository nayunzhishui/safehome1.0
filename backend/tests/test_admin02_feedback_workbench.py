"""Admin-02: synthetic feedback list, review and privacy integration contracts."""

from concurrent.futures import ThreadPoolExecutor
from types import SimpleNamespace

import pytest

from test_task23_feedback_ledger import _fresh_app, _headers, _insert_feedback, _login, _payload


BASE = "/api/feedback-ledger"
DETAIL = BASE + "/feedback/source-a"
SUMMARY = BASE + "/summary?feedback_id=source-a"
NOTE = "SYNTHETIC-STAFF-NOTE"
REASON = "SYNTHETIC-REASON"


def data(response, status=200):
    assert response.status_code == status, response.get_data(as_text=True)
    return response.get_json()["data"]


@pytest.fixture
def c(tmp_path, monkeypatch):
    monkeypatch.setenv("DB_PROVIDER", "sqlite")
    app = _fresh_app(tmp_path, monkeypatch)
    app.config.update(TESTING=True, RESEARCH_OPERATIONS_WRITE_ENABLED=True, RESEARCH_PARTICIPANT_SCOPE="assigned")
    client = app.test_client()
    uid, token = _login(client, "admin02-owner")
    users = {role: _login(client, f"admin02-{role}") for role in ("researcher", "supervisor", "admin")}
    _insert_feedback(app, uid, "source-a")
    owner = _headers(token)
    entry = data(client.post(BASE, headers=owner, json=_payload(
        "source-a", evaluation="uncomfortable", reason_text=REASON, reason_code="tone",
    )), 201)
    from database import get_connection, now_iso
    from services.research_access_service import _insert_assignment

    with app.app_context(), get_connection() as conn:
        for role, (staff_id, _) in users.items():
            conn.execute("UPDATE users SET role = ? WHERE id = ?", (role, staff_id))
        conn.execute(
            """INSERT INTO relationship_pilot_enrollments (
               id, user_id, assessment_result_id, worksheet_id, dimensions_json, radar_features_json, profile_json,
               consent_scope, status, review_status, created_at, updated_at)
               VALUES ('enroll', ?, 'test-assessment', 'test-sheet', '[]', '[]', '{}',
                       'feedback_review', 'active', 'pending_review', ?, ?)""", (uid, now_iso(), now_iso()),
        )
        _insert_assignment(conn, "enroll", users["researcher"][0], "researcher", users["admin"][0], "scope-1")
        conn.commit()
    return SimpleNamespace(
        app=app, client=client, uid=uid, owner=owner, entry=entry["id"], path=f"{BASE}/{entry['id']}/review",
        users=users, **{role: _headers(value[1]) for role, value in users.items()},
    )


def post(c, key="review", action="mark_reviewed", *, headers=None, path=None, client=None, **kwargs):
    return (client or c.client).post(
        path or c.path, headers={**(headers or c.researcher), "Idempotency-Key": key},
        json={"review_action": action, "note": NOTE, **kwargs},
    )


def assign(c):
    from database import get_connection
    from services.research_access_service import _insert_assignment

    with c.app.app_context(), get_connection() as conn:
        _insert_assignment(conn, "enroll", c.users["supervisor"][0], "supervisor", c.users["admin"][0], "scope-2")
        conn.commit()


def test_list_filters_latest_active_global_counts_and_diary(c):
    from database import get_connection, now_iso
    from services.field_crypto_service import encrypt_field

    personal = "演示 13812345678 user@example.org " + "日记" * 90
    _insert_feedback(c.app, c.uid, "source-b")
    _insert_feedback(c.app, c.uid, "source-c")
    data(c.client.post(BASE, headers=c.owner, json=_payload("source-b")), 201)
    with c.app.app_context(), get_connection() as conn:
        conn.execute(
            """INSERT INTO emotion_diaries
               (id,user_id,scene,event_description,parent_emotion,parent_emotion_intensity,created_at,updated_at)
               VALUES ('diary-a',?,'家中',?,'喜悦',2,?,?)""", (c.uid, encrypt_field(personal), now_iso(), now_iso()),
        )
        conn.execute(
            """UPDATE feedback_results SET diary_id='diary-a', trigger_summary='trigger_word',
               pattern_summary='pattern_word', supportive_feedback='support_word', alternative_response='alternative_word',
               tags_json='["tag_word"]', risk_level='high', created_at='2026-02-01T09:00:00Z' WHERE id='source-a'"""
        )
        conn.execute(
            """INSERT INTO feedback_ledger
               (id,user_id,source_type,source_id,content_version,evaluation,review_status,created_at,updated_at)
               VALUES ('a-old',?,'instant_feedback','source-a','v0','matches','recorded','2001-01-01',?)""",
            (c.uid, now_iso()),
        )
        conn.commit()

    def listing(**query):
        return data(c.client.get("/api/feedback", headers=c.researcher, query_string=query))

    first = listing(page_size=1)
    assert first["total"] == 3 and first["has_more"] and first["page"] == 1
    assert first["items"][0]["id"] != listing(page_size=1, page=2)["items"][0]["id"]
    assert not listing(page=3, page_size=1)["has_more"]
    assert listing(limit=205)["page_size"] == 200 and listing(limit=150, page_size=101)["page_size"] == 100
    assert listing()["page_size"] == 20 and listing(page_size=0)["page_size"] == 1
    result = listing(evaluation="pending_review", risk_level="high", scene="家中",
                     date_from="2026-02-01", date_to="2026-02-01")
    assert result["total"] == result["pending_review_count"] == 1
    assert result["counts"] == {"total": 3, "high_risk": 1, "medium_risk": 0, "low_risk": 2,
                                "uncomfortable_count": 1, "fit_count": 1, "evaluated_count": 2}
    assert result["available_scenes"] == ["家中"] and REASON not in str(result)
    item = result["items"][0]
    assert item["evaluation_entry_id"] == c.entry and item["evaluation_reason_code"] == "tone"
    assert item["evaluation_review_status"] == "pending_review" and item["evaluation_created_at"]
    assert "reason_text" not in item and "event_description" not in item
    assert len(item["diary_excerpt"]) == 120
    assert "13812345678" not in item["diary_excerpt"] and "user@example.org" not in item["diary_excerpt"]
    detail = data(c.client.get(DETAIL, headers=c.researcher))
    assert detail["diary"]["event_description"] == personal
    assert detail["feedback"]["tags"] == ["tag_word"] and detail["feedback"]["diary_scene"] == "家中"
    assert item["anonymous_id"] == detail["feedback"]["anonymous_id"] and detail["active_evaluation"]["id"] == c.entry
    for term in ("trigger_word", "pattern_word", "support_word", "alternative_word", "tag_word", "家中"):
        assert listing(q=term)["total"] == 1
    for term in (item["anonymous_id"], item["participant_nickname"]):
        assert listing(q=term)["total"] == 3
    for value, count in {"none": 1, "fit": 1, "matches": 1, "uncomfortable": 1,
                         "does_not_match": 0, "partly_matches": 0}.items():
        filtered = listing(evaluation=value)
        assert filtered["total"] == count and filtered["counts"] == first["counts"]
    assert listing(evaluation="none")["items"][0]["diary_excerpt"] == ""
    for bad in ({"date_from": "2026-02-29"}, {"date_to": "20261231"},
                {"date_from": "2026-01-02", "date_to": "2026-01-01"},
                {"q": "x" * 61}, {"risk_level": "other"}, {"evaluation": "unknown"}):
        assert c.client.get("/api/feedback", headers=c.admin, query_string=bad).status_code == 400
    with c.app.app_context(), get_connection() as conn:
        logs = [dict(row) for row in conn.execute("SELECT * FROM audit_logs WHERE action='feedback_results_viewed'")]
        assert logs and not any(word in str(logs) for word in ("trigger_word", "tag_word", personal, REASON))


def test_fit_includes_partial_matches_without_changing_exact_fit_count(c):
    for source, evaluation in (("source-b", "matches"), ("source-c", "partly_matches")):
        _insert_feedback(c.app, c.uid, source)
        data(c.client.post(BASE, headers=c.owner, json=_payload(source, evaluation=evaluation)), 201)

    for value, expected in (("fit", {"source-b", "source-c"}), ("matches", {"source-b"})):
        result = data(c.client.get("/api/feedback", headers=c.researcher, query_string={"evaluation": value}))
        assert result["total"] == len(expected)
        assert {row["id"] for row in result["items"]} == expected
        assert result["counts"]["fit_count"] == 1


def test_unassigned_supervisor_all_scope_respects_research_withdrawal(c):
    from database import get_connection, now_iso

    def assert_inaccessible(key):
        listing = data(c.client.get("/api/feedback", headers=c.supervisor))
        assert listing["items"] == []
        assert listing["total"] == listing["counts"]["total"] == listing["pending_review_count"] == 0
        for path in (DETAIL, SUMMARY):
            assert c.client.get(path, headers=c.supervisor).status_code == 403
        assert post(c, key, headers=c.supervisor).status_code == 403

    assert c.app.config["RESEARCH_PARTICIPANT_SCOPE"] == "assigned"
    assert_inaccessible("unassigned")
    c.app.config["RESEARCH_PARTICIPANT_SCOPE"] = "all"
    listing = data(c.client.get("/api/feedback", headers=c.supervisor))
    assert listing["total"] == listing["pending_review_count"] == 1
    assert listing["items"][0]["id"] == "source-a"
    assert data(c.client.get(DETAIL, headers=c.supervisor))["can_review"]
    assert data(c.client.get(SUMMARY, headers=c.supervisor))["pending_review_count"] == 1
    reviewed = data(post(c, "all-review", headers=c.supervisor))
    assert reviewed["review_status"] == "reviewed" and reviewed["work_item"]["status"] == "completed"
    assert reviewed["work_item"]["assignee_id"] == c.users["supervisor"][0]

    with c.app.app_context(), get_connection() as conn:
        conn.execute(
            """INSERT INTO consent_records (id,user_id,consent_type,consent_version,agreed,agreed_at,created_at)
               VALUES ('all-withdrawn',?,'research_authorization','v1',0,?,?)""",
            (c.uid, now_iso(), now_iso()),
        )
        conn.commit()
    assert_inaccessible("after-withdrawal")


def test_formal_staff_ownership_consent_and_deleted(c):
    from database import get_connection, now_iso

    for path in (DETAIL, SUMMARY):
        assert c.client.get(path).status_code == 401
        assert c.client.get(path, headers={"X-Admin-Token": "retired"}).status_code == 401
        assert c.client.get(path, headers=c.owner).status_code == 403
        assert c.client.get(path, headers=c.supervisor).status_code == 403
        assert c.client.get(path, headers=c.admin).status_code == 200
    assert post(c, headers=c.owner).status_code == post(c, headers=c.supervisor).status_code == 403
    assert data(c.client.get("/api/feedback", headers=c.supervisor))["total"] == 0
    assert c.client.get(BASE + "/feedback/missing", headers=c.admin).status_code == 404
    assert post(c, path=BASE + "/missing/review").status_code == 404
    assign(c)
    assert c.client.get(DETAIL, headers=c.supervisor).status_code == 200
    anon = data(c.client.get(SUMMARY, headers=c.researcher))["anonymous_id"]
    for change in ("anonymous_research", "research_authorization", "deleted"):
        with c.app.app_context(), get_connection() as conn:
            if change == "deleted":
                conn.execute("UPDATE users SET status='deleted' WHERE id=?", (c.uid,))
            else:
                conn.execute(
                    """INSERT INTO consent_records (id,user_id,consent_type,consent_version,agreed,agreed_at,created_at)
                       VALUES (?,?,?,'v1',0,?,?)""", (change, c.uid, change, now_iso(), now_iso()),
                )
            conn.commit()
        for headers in (c.researcher, c.admin, c.supervisor):
            assert c.client.get(SUMMARY, headers=headers).status_code == 403
            assert c.client.get(DETAIL, headers=headers).status_code == 403
            assert post(c, headers=headers).status_code == 403
            result = data(c.client.get("/api/feedback", headers=headers, query_string={"q": anon}))
            assert result["total"] == result["counts"]["total"] == result["pending_review_count"] == 0
        if change != "deleted":
            with c.app.app_context(), get_connection() as conn:
                conn.execute("DELETE FROM consent_records WHERE id=?", (change,))
                conn.commit()


def test_withdrawal_history_redaction_and_cross_owner_diary(c):
    from database import get_connection, now_iso

    before = data(c.client.get(DETAIL, headers=c.researcher))
    assert before["active_evaluation"]["reason_text"] == REASON and before["can_review"]
    assert before["review_record"] is None and before["diary"] is None
    with c.app.app_context(), get_connection() as conn:
        conn.execute(
            """INSERT INTO emotion_diaries
               (id,user_id,scene,event_description,parent_emotion,parent_emotion_intensity,created_at,updated_at)
               VALUES ('foreign',?,'other-scene','NOT-OWNED','a',2,?,?)""",
            (c.users["admin"][0], now_iso(), now_iso()),
        )
        conn.execute("UPDATE feedback_results SET diary_id='foreign' WHERE id='source-a'")
        conn.commit()
    for status, participant in (("active", "withdrawn"), ("withdrawn", "visible")):
        with c.app.app_context(), get_connection() as conn:
            conn.execute("UPDATE feedback_ledger SET status=?, participant_status=? WHERE id=?", (status, participant, c.entry))
            conn.commit()
        detail = data(c.client.get(DETAIL, headers=c.admin))
        assert detail["active_evaluation"] is None and not detail["can_review"] and detail["diary"] is None
        assert REASON not in str(detail) and "NOT-OWNED" not in str(detail) and "other-scene" not in str(detail)
        assert detail["evaluation_history"][0]["reason_redacted"] is True
        assert detail["evaluation_history"][0]["reason_text"] is None
        assert post(c).status_code == 409


def test_write_switch_validation_no_elevation(c, monkeypatch):
    c.app.config["RESEARCH_OPERATIONS_WRITE_ENABLED"] = False
    response = post(c)
    assert response.status_code == 503 and response.get_json()["error"]["code"] == "operations_write_disabled"
    detail = data(c.client.get(DETAIL, headers=c.admin))
    assert not detail["operations_write_enabled"] and not detail["can_review"]
    c.app.config["RESEARCH_OPERATIONS_WRITE_ENABLED"] = True
    for kwargs in ({"key": ""}, {"key": "x" * 121}, {"note": "   "}, {"note": "n" * 1001},
                   {"note": []}, {"action": "dismiss_false_positive"}, {"action": "other"},
                   {"action": "escalate_supervision", "assignee_id": c.users["researcher"][0]}):
        assert post(c, **kwargs).status_code == 400
    assert post(c, action="escalate_supervision", assignee_id=c.users["supervisor"][0]).status_code == 403
    assert data(c.client.get(DETAIL, headers=c.researcher))["review_record"] is None
    import routes.feedback_ledger as route

    for flags in ({"showcase_access": True}, {"showcase_full_access": True}, {"original_role": "parent"}):
        actor = {"role": "admin", "id": c.users["admin"][0], **flags}
        monkeypatch.setattr(route, "require_role", lambda *args, **kwargs: actor)
        assert post(c, headers=c.admin).status_code == 403
        assert c.client.get(DETAIL, headers=c.admin).status_code == 403


def test_escalate_then_confirm_with_audit_and_no_participant_side_effect(c):
    from database import get_connection

    waiting = data(post(c, "wait", "escalate_supervision"))
    item = waiting["work_item"]
    assert item["priority"] == "urgent" and item["status"] == "waiting" and item["version"] == 1
    assert item["resolution_code"] == "escalated_to_supervision"
    assert item["assignee_id"] is None and item["lease_expires_at"] is None
    assert waiting["review_status"] == "pending_review"
    assert data(post(c, "wait", "escalate_supervision"))["already_processed"]
    conflict = post(c, "wait", "mark_reviewed")
    assert conflict.status_code == 409 and conflict.get_json()["error"]["code"] == "idempotency_conflict"
    assign(c)
    assigned = data(post(c, "assign", "escalate_supervision", assignee_id=c.users["supervisor"][0]))
    assert assigned["review_status"] == "pending_review"
    assert assigned["work_item"]["assignee_id"] == c.users["supervisor"][0]
    assert assigned["work_item"]["status"] == "claimed" and assigned["work_item"]["lease_expires_at"]
    assert data(c.client.get("/api/feedback", headers=c.supervisor))["pending_review_count"] == 1
    final = data(c.client.post(c.path, headers=c.supervisor, json={
        "review_action": "mark_reviewed", "note": NOTE, "idempotency_key": "terminal",
    }))
    assert not final["already_processed"] and final["review_status"] == "reviewed"
    work = final["work_item"]
    assert work["status"] == "completed" and work["resolution_code"] == "feedback_reviewed"
    assert work["lease_expires_at"] is None and work["assignee_id"] == c.users["supervisor"][0]
    assert work["version"] == 3
    assert data(post(c, "terminal", headers=c.supervisor))["already_processed"]
    assert post(c, "new-key").status_code == 409
    detail = data(c.client.get(DETAIL, headers=c.researcher))
    assert not detail["can_review"] and detail["active_evaluation"]["review_status"] == "reviewed"
    record = detail["review_record"]
    assert record["id"] == work["id"] and record["version"] == 3
    assert [row["content"] for row in record["notes"]] == [NOTE] * 3
    assert [row["action"] for row in record["actions"]] == ["escalate_supervision", "escalate_supervision", "complete"]
    assert data(c.client.get("/api/feedback", headers=c.admin))["pending_review_count"] == 0
    assert data(c.client.get(SUMMARY, headers=c.admin))["pending_review_count"] == 0
    with c.app.app_context(), get_connection() as conn:
        assert conn.execute("SELECT COUNT(*) FROM supervision_requests WHERE user_id=?", (c.uid,)).fetchone()[0] == 0
        logs = [dict(row) for row in conn.execute("SELECT * FROM audit_logs")]
        assert {"feedback_review_processed", "feedback_ledger_summary_viewed", "feedback_detail_viewed"} <= {
            row["action"] for row in logs
        }
        assert "note_length" in str(logs) and NOTE not in str(logs) and REASON not in str(logs)
        assert NOTE not in str([dict(row) for row in conn.execute("SELECT * FROM research_work_item_actions")])


def test_concurrent_retries_single_effect_and_cross_entry_conflict(c):
    def review(_):
        with c.app.test_client() as client:
            return data(post(c, client=client))

    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(review, range(2)))
    assert sorted(r["already_processed"] for r in results) == [False, True]
    assert all(r["work_item"]["version"] == 1 for r in results)
    detail = data(c.client.get(DETAIL, headers=c.admin))
    assert len(detail["review_record"]["actions"]) == len(detail["review_record"]["notes"]) == 1
    _insert_feedback(c.app, c.uid, "source-b")
    other = data(c.client.post(BASE, headers=c.owner, json=_payload("source-b", evaluation="uncomfortable")), 201)
    response = post(c, path=f"{BASE}/{other['id']}/review")
    assert response.status_code == 409 and response.get_json()["error"]["code"] == "idempotency_conflict"


def test_stale_version_rolls_back_ledger_and_work_item(c, monkeypatch):
    from services import feedback_ledger_service as service

    original = service.ensure_work_item

    def stale(*args):
        item = original(*args)
        return {**item, "version": item["version"] + 1}

    monkeypatch.setattr(service, "ensure_work_item", stale)
    response = post(c)
    assert response.status_code == 409 and response.get_json()["error"]["code"] == "state_conflict"
    detail = data(c.client.get(DETAIL, headers=c.admin))
    assert detail["active_evaluation"]["review_status"] == "pending_review" and detail["review_record"] is None
    monkeypatch.setattr(service, "ensure_work_item", original)
    assert not data(post(c))["already_processed"]


@pytest.mark.parametrize("scopes", [["participant_records"], ["feedback_and_training"],
                                    ["participant_records", "feedback_and_training"]])
def test_privacy_erases_only_subject_feedback_review_notes_once(c, scopes):
    from database import get_connection, now_iso
    from services.research_work_item_service import ensure_work_item

    data(post(c))
    with c.app.app_context(), get_connection() as conn:
        for name, queue, uid in (("unrelated", "supervision", c.uid),
                                 ("another", "feedback_review", c.users["supervisor"][0])):
            work = ensure_work_item(conn, queue, "feedback_ledger", {"id": name, "user_id": uid})
            conn.execute(
                """INSERT INTO research_work_item_notes (id,work_item_id,actor_id,actor_role,note_type,content,created_at)
                   VALUES (?, ?, 'tester', 'admin', 'handling', ?, ?)""", (name, work["id"], name, now_iso()),
            )
        conn.commit()
    c.app.config.update(PRIVACY_EXECUTION_ENABLED=True, PRIVACY_RETENTION_POLICY_APPROVED=True)
    req = data(c.client.post("/api/privacy/delete-my-data", headers=c.owner, json={"reason": "合成删除"}), 201)
    path = "/api/privacy/admin/requests/" + req["id"]
    request = data(c.client.post(
        path + "/transition", headers={**c.admin, "Idempotency-Key": "start"},
        json={"action": "start_processing", "scope": scopes, "note": "确认范围"},
    ))["request"]
    preview = data(c.client.get(path + "/preview", headers=c.admin))
    assert [t["count"] for m in preview["modules"] for t in m["tables"] if t["table"] == "research_work_item_notes"] == [1]
    result = data(c.client.post(
        path + "/execute", headers={**c.admin, "Idempotency-Key": "test-delete"},
        json={"dry_run": False, "expected_version": request["version"]},
    ))["result"]
    assert result["deleted"]["research_work_item_notes"] == 1
    with c.app.app_context(), get_connection() as conn:
        assert {r["content"] for r in conn.execute("SELECT content FROM research_work_item_notes")} == {"unrelated", "another"}


def test_internal_endpoints_not_mounted_on_public_2c(tmp_path, monkeypatch):
    _fresh_app(tmp_path, monkeypatch)
    from app import create_app
    public = create_app(config_overrides={"DEPLOYMENT_CHANNEL": "public_2c", "TESTING": True})
    client = public.test_client()
    assert client.get(DETAIL).status_code == client.get(SUMMARY).status_code == 404
    assert client.post(BASE + "/entry/review", json={}).status_code == 404


def test_privacy_note_cleanup_tolerates_core_only_schema(tmp_path, monkeypatch):
    monkeypatch.setenv("DB_PROVIDER", "sqlite")
    _fresh_app(tmp_path, monkeypatch)
    from database import get_connection
    from services.privacy_request_service import _delete_table_rows, _table_count

    # A 2C database may not provision internal work-item tables at all.
    with get_connection(tmp_path / "core-only.sqlite3") as conn:
        assert _table_count(conn, "research_work_item_notes", "synthetic-user") == 0
        assert _delete_table_rows(conn, "research_work_item_notes", "synthetic-user") == 0
