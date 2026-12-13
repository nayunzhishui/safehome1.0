"""Admin-04: synthetic profile workbench, release projection and append-only reviews."""

import importlib
import json
from concurrent.futures import ThreadPoolExecutor
from threading import Barrier

import pytest

from test_p7_01_workbench_and_self_routes import app, insert


BASE = "/api/profile-results"
DETAIL = BASE + "/sp0"
HISTORY = DETAIL + "/reviews"
WRITE = DETAIL + "/review"
PRIVATE = "内部复核记录-仅测试"


def data(response, status=200):
    assert response.status_code == status, response.get_json()
    return response.get_json()["data"]


def error(response, status, code):
    assert response.status_code == status, response.get_json()
    assert response.get_json()["error"]["code"] == code


def get(app, path=BASE, actor="admin", **query):
    return data(app.test_client().get(path, headers=app.test_headers[actor], query_string=query))


def post(app, actor="admin", key=None, path=WRITE, **fields):
    headers = dict(app.test_headers[actor])
    if key is not None:
        headers["Idempotency-Key"] = key
    return app.test_client().post(path, headers=headers, json=fields)


def db():
    from database import connection_scope

    return connection_scope()


def test_latest_status_search_order_union_and_unfiltered_totals(app):
    with app.app_context(), db() as conn:
        conn.execute("UPDATE student_profiles SET confidence=0.5, round=2 WHERE id='sp3'")
        conn.execute("UPDATE student_profiles SET confidence=0.9, requires_review=1 WHERE id='sp2'")
        for suffix, status in (("a", "reviewed"), ("b", "escalated")):
            insert(conn, "profile_reviews", id="tie-" + suffix, profile_id="sp0", reviewer_id="supervisor",
                   review_status=status, review_decision="仅结论-" + suffix, note=PRIVATE,
                   created_at="2026-01-02", updated_at="2026-01-02")
    first = get(app, page_size=1, status_group="pending")
    assert first["counts"] == {"total": 4, "needs_review": 2, "low_confidence": 2, "high_risk": 1}
    assert first["high_risk_or_low_confidence_count"] == 2
    assert first["page"] == first["page_size"] == 1 and first["has_more"]
    assert first["total"] == 2 and first["items"][0]["id"] == "sp2"
    last = get(app, page_size=1, page=2, status_group="pending")
    assert not last["has_more"] and last["items"][0]["latest_review"]["id"] == "tie-b"
    assert get(app, status_group="processed")["items"][0]["id"] == "sp1"
    for option in ("1", "on", "yes", "true"):
        assert get(app, review_only=option)["total"] == 3
    assert get(app, review_status="escalated")["total"] == 1
    assert get(app, review_status="reviewed")["total"] == 0
    assert get(app, review_status="pending", review_only="1")["total"] == 1
    assert get(app, user_id="p3", round=2)["total"] == 1
    legacy = get(app, limit=1, offset=1)
    assert legacy["page"] == 2 and legacy["items"][0]["id"] == "sp2"
    assert get(app, limit=200)["page_size"] == 200
    assert get(app)["page_size"] == 50
    for keyword, count in (("阶段性", 4), ("anon-p1", 2), ("sp2", 1), ("仅结论-b", 1),
                           ("仅结论-a", 0), (PRIVATE, 0), ("%", 0)):
        result = get(app, q=keyword)
        assert result["total"] == count and result["counts"] == first["counts"]
    with app.app_context(), db() as conn:
        rows = conn.execute("SELECT metadata_json FROM audit_logs WHERE action='profile_results_viewed'").fetchall()
        assert rows and any(json.loads(row[0])["has_keyword"] for row in rows)
        assert all("仅结论" not in row[0] and PRIVATE not in row[0] and "anon-p1" not in row[0] for row in rows)


def test_list_and_history_limits_are_bounded(app):
    for path in (BASE, HISTORY):
        for query in ({"page_size": 0}, {"page_size": 101}, {"page": 0}, {"page": 2**62, "page_size": 100}):
            assert app.test_client().get(path, headers=app.test_headers["admin"], query_string=query).status_code == 400
    for query in ({"status_group": "not-valid"}, {"review_status": "other"}, {"q": "字" * 61},
                  {"offset": 2**63}, {"limit": 201}):
        assert app.test_client().get(BASE, headers=app.test_headers["admin"], query_string=query).status_code == 400


def test_staff_access_is_consistent_across_read_write_and_replay(app):
    client = app.test_client()
    for path in (DETAIL, HISTORY):
        assert client.get(path, headers=app.test_headers["supervisor"]).status_code == 403
        assert client.get(path, headers=app.test_headers["researcher"]).status_code == 200
        assert client.get(path.replace("sp0", "sp2"), headers=app.test_headers["researcher"]).status_code == 403
        assert client.get(path.replace("sp0", "absent"), headers=app.test_headers["admin"]).status_code == 404
    assert post(app, "researcher", note=PRIVATE).status_code == 403
    assert post(app, "supervisor", note=PRIVATE).status_code == 403
    assert post(app, path=WRITE.replace("sp0", "absent"), note=PRIVATE).status_code == 404
    assert get(app, actor="supervisor")["total"] == 0
    assert get(app, actor="researcher", user_id="p3")["total"] == 0  # expired assignment
    app.config["RESEARCH_PARTICIPANT_SCOPE"] = "all"
    assert get(app, actor="supervisor")["total"] == 4
    data(post(app, "supervisor", "scope-key", note=PRIVATE), 201)
    with app.app_context(), db() as conn:
        insert(conn, "consent_records", id="refusal", user_id="p1", consent_type="research_authorization",
               consent_version="v1", agreed=0, agreed_at="2026-01-01", created_at="2026-01-01")
        conn.execute("UPDATE users SET status='deleted' WHERE id='p2'")
    for role in ("admin", "researcher", "supervisor"):
        result = get(app, actor=role)
        assert result["total"] == result["counts"]["total"] == 1
        assert result["items"][0]["user_id"] == "p3"
        for profile_id in ("sp0", "sp2"):
            for path in (DETAIL, HISTORY):
                assert client.get(path.replace("sp0", profile_id), headers=app.test_headers[role]).status_code == 403
            assert post(app, role, path=WRITE.replace("sp0", profile_id), note=PRIVATE).status_code == 403
    assert post(app, "supervisor", "scope-key", note=PRIVATE).status_code == 403
    assert get(app, DETAIL, "p1")["latest_review"] is None


def test_only_formal_staff_can_use_review_routes(app, monkeypatch):
    route = importlib.import_module("routes.profile")
    client = app.test_client()
    for flag in ({"showcase_access": True}, {"showcase_full_access": True},
                 {"original_role": "parent"}, {"legacy_auth": True}):
        actor = {"id": "admin", "role": "admin", **flag}
        monkeypatch.setattr(route, "require_role", lambda *a, **kw: actor)
        for path in (BASE, DETAIL, HISTORY):
            error(client.get(path, headers=app.test_headers["admin"]), 403, "forbidden")
        error(post(app, note=PRIVATE), 403, "forbidden")


def test_owner_only_sees_released_fields_of_latest_review(app):
    for role, target in (("p1", DETAIL), ("p3", BASE + "/sp3")):
        first = data(post(app, path=target + "/review", reviewer_id="other", review_decision="可见结论",
                          note=PRIVATE, action_summary="内部摘要", visible_to_student=True), 201)
        assert first["reviewer_id"] == "admin"
        safe = {name: first[name] for name in (
            "id", "review_status", "review_decision", "created_at", "updated_at", "visible_to_student",
        )}
        assert get(app, target, role)["latest_review"] == safe
        assert data(app.test_client().get(target, query_string={"user_id": role}))["latest_review"] == safe
        assert app.test_client().get(target + "/reviews", headers=app.test_headers[role]).status_code == 403
        second = data(post(app, path=target + "/review", note=PRIVATE, expected_latest_review_id=first["id"]), 201)
        assert second["visible_to_student"] == 0
        assert get(app, target, role)["latest_review"] is None
        assert get(app, target)["latest_review"] == second


def test_history_role_labels_stable_ties_and_paging(app):
    with app.app_context(), db() as conn:
        for role in ("admin", "supervisor", "researcher"):
            insert(conn, "profile_reviews", id=role, profile_id="sp0", reviewer_id=role,
                   review_status="in_progress", created_at="2026-01-01", updated_at="2026-01-01")
    assert get(app, HISTORY)["page_size"] == 20
    first = get(app, HISTORY, "researcher", page_size=2)
    assert first["total"] == 3 and first["page"] == 1 and first["has_more"]
    assert [(r["reviewer_id"], r["reviewer_label"]) for r in first["items"]] == [
        ("supervisor", "督导"), ("researcher", "工作人员"),
    ]
    last = get(app, HISTORY, page=2, page_size=2)
    assert not last["has_more"] and last["items"][0]["reviewer_label"] == "管理员"
    assert get(app, DETAIL)["latest_review"]["id"] == "supervisor"


def test_invalid_input_cannot_create_a_review(app):
    client = app.test_client()
    for payload in ([], ["x"], 1, "text", {}, {"note": "  "}, {"note": 1}, {"review_decision": {}},
                    {"action_summary": None}, {"note": "a" * 2001}, {"review_decision": "a" * 501},
                    {"action_summary": "a" * 501}, {"note": PRIVATE, "expected_latest_review_id": None},
                    {"note": PRIVATE, "review_status": "ok"}, {"note": PRIVATE, "review_status": ["reviewed"]},
                    {"note": PRIVATE, "visible_to_student": "true"}):
        assert client.post(WRITE, headers=app.test_headers["admin"], json=payload).status_code == 400
    assert post(app, key="k" * 121, note=PRIVATE).status_code == 400
    assert get(app, HISTORY)["total"] == 0
    data(post(app, key="k" * 120, note="a" * 2000, review_decision="b" * 500, action_summary="c" * 500), 201)


def test_receipt_is_minimal_replay_live_and_conflicts_atomic(app):
    original = get(app, DETAIL)
    fields = dict(note=PRIVATE, review_decision="仅内部结论", review_status="in_progress", expected_latest_review_id="")
    first = data(post(app, key="retry", **fields), 201)
    error(post(app, key="retry", note="changed"), 409, "idempotency_conflict")
    error(post(app, key="retry", path=BASE + "/sp1/review", **fields), 409, "idempotency_conflict")
    error(post(app, key="stale", **fields), 409, "state_conflict")
    with app.app_context(), db() as conn:
        receipts = conn.execute("SELECT response_json FROM core_idempotency_records WHERE actor_id='admin'").fetchall()
        assert [json.loads(row[0]) for row in receipts] == [{"review_id": first["id"]}]
        conn.execute("UPDATE profile_reviews SET note=NULL WHERE id=?", (first["id"],))
    assert data(post(app, key="retry", **fields))["note"] is None
    with app.app_context(), db() as conn:
        logs = conn.execute("SELECT metadata_json FROM audit_logs WHERE action='review_profile'").fetchall()
        assert [json.loads(row[0]) for row in logs] == [{
            "review_id": first["id"], "review_status": "in_progress", "actor_role": "admin", "visible_to_student": False,
        }]
        conn.execute("DELETE FROM profile_reviews WHERE id=?", (first["id"],))
    error(post(app, key="retry", **fields), 409, "idempotency_state_conflict")
    assert get(app, DETAIL) == original


def test_concurrent_append_checks_even_the_empty_history(app):
    def simultaneous(keys):
        barrier = Barrier(2)

        def append(key):
            barrier.wait(timeout=10)
            return post(app, key=key, note=PRIVATE, expected_latest_review_id="")

        with ThreadPoolExecutor(max_workers=2) as pool:
            return list(pool.map(append, keys))

    responses = simultaneous(("same-key", "same-key"))
    assert sorted(r.status_code for r in responses) == [200, 201]
    assert len({r.get_json()["data"]["id"] for r in responses}) == 1
    assert get(app, HISTORY)["total"] == 1
    with app.app_context(), db() as conn:
        conn.execute("DELETE FROM profile_reviews WHERE profile_id='sp0'")
    results = simultaneous(("first", "second"))
    assert sorted(r.status_code for r in results) == [201, 409]
    assert get(app, HISTORY)["total"] == 1


def test_audit_failure_rolls_back_review_and_reservation(app, monkeypatch):
    route = importlib.import_module("routes.profile")

    def fail_audit(*args, **kwargs):
        raise RuntimeError("synthetic audit failure")

    monkeypatch.setattr(route, "write_audit_log", fail_audit)
    assert post(app, key="rollback", note=PRIVATE).status_code == 500
    with app.app_context(), db() as conn:
        assert conn.execute("SELECT COUNT(*) FROM core_idempotency_records WHERE idempotency_key='rollback'").fetchone()[0] == 0
        assert conn.execute("SELECT COUNT(*) FROM profile_reviews WHERE profile_id='sp0'").fetchone()[0] == 0
