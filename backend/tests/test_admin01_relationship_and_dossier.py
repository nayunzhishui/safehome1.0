"""Admin-01: synthetic SQLite fixtures, no real participants or external services."""

import json
from concurrent.futures import ThreadPoolExecutor

import pytest

from test_research_workspace import _fresh_app


RESEARCHER = {"id": "research", "role": "researcher"}
SUPERVISOR = {"id": "super", "role": "supervisor"}
ADMIN = {"id": "admin", "role": "admin"}
PARENT = {"id": "p-a", "role": "parent"}


def _assign(conn, enrollment_id, actor, expires=None):
    from database import now_iso
    now = now_iso()
    conn.execute(
        """INSERT INTO research_scope_assignments
           (id, enrollment_id, actor_id, assignment_role, assigned_by, expires_at, created_at, updated_at)
           VALUES (?, ?, ?, ?, 'admin', ?, ?, ?)""",
        (actor["id"] + enrollment_id, enrollment_id, actor["id"], actor["role"], expires, now, now),
    )


@pytest.fixture
def pilot(tmp_path, monkeypatch):
    app = _fresh_app(tmp_path, monkeypatch)
    app.config["RESEARCH_PARTICIPANT_SCOPE"] = "assigned"
    from database import get_connection, now_iso
    with app.app_context():
        with get_connection() as conn:
            stamp = now_iso()
            for key in ("a", "b", "c", "d", "e", "f"):
                conn.execute(
                    "INSERT INTO users (id, nickname, created_at, updated_at) VALUES (?, ?, ?, ?)",
                    ("p-" + key, "合成_" + key, stamp, stamp),
                )
                conn.execute(
                    """INSERT INTO relationship_pilot_enrollments
                       (id, user_id, assessment_result_id, worksheet_id, consent_scope, assigned_researcher_id,
                        profile_json, status, created_at, updated_at)
                       VALUES (?, ?, ?, 'sheet', 'test', ?, ?, ?, ?, ?)""",
                    (key, "p-" + key, "result-" + key, "research" if key == "b" else None,
                     json.dumps({"profile_name": "合成线索"}), "active" if key == "a" else "enrolled", stamp, stamp),
                )
            _assign(conn, "a", RESEARCHER)
            _assign(conn, "b", RESEARCHER, "2020-01-01")
            _assign(conn, "b", SUPERVISOR, "2020-01-01")
            _assign(conn, "c", {"id": "peer", "role": "researcher"})
            _assign(conn, "c", SUPERVISOR)
            _assign(conn, "e", RESEARCHER, "2099-01-01")
            _assign(conn, "f", RESEARCHER)
            conn.execute(
                """INSERT INTO consent_records
                   (id, user_id, consent_type, consent_version, agreed, agreed_at, created_at)
                   VALUES ('withdrawn', 'p-f', 'research_authorization', 'v1', 0, ?, ?)""", (stamp, stamp),
            )
        yield app


def test_dashboard_active_scope_minimal_claimable_and_paging(pilot):
    from services.relationship_enrollment_service import RelationshipPilotError
    from services.relationship_growth_service import researcher_dashboard

    with pytest.raises(RelationshipPilotError) as denied:
        researcher_dashboard(PARENT)
    assert denied.value.status == 403
    page = researcher_dashboard(RESEARCHER, limit=2).data
    assert page["total"] == 3 and page["count"] == 2 and page["has_more"]
    assert [r["id"] for r in page["items"]] == ["e", "d"]
    claim = page["items"][1]
    assert claim["scope_status"] == "claimable"
    assert not ({"profile_json", "report_id", "user_id", "has_priority_risk", "notes_count"} & claim.keys())
    assert claim["profile"] == {} and "合成线索" not in str(claim)
    tail = researcher_dashboard(RESEARCHER, limit=2, offset=2).data
    assert tail["total"] == 3 and not tail["has_more"]
    assert tail["items"][0]["profile"]["profile_name"] == "合成线索"
    assert researcher_dashboard(RESEARCHER, status="active", q="合成_A").data["total"] == 1
    assert researcher_dashboard(RESEARCHER, q="%").data["total"] == 0
    assert researcher_dashboard(RESEARCHER, q="合成_b").data["total"] == 0
    assert researcher_dashboard(RESEARCHER, limit=999).data["limit"] == 100
    assert [row["id"] for row in researcher_dashboard(SUPERVISOR).data["items"]] == ["c"]
    assert researcher_dashboard(ADMIN).data["total"] == 5
    pilot.config["RESEARCH_PARTICIPANT_SCOPE"] = "all"
    assert researcher_dashboard(SUPERVISOR).data["total"] == 5


def test_completed_staff_detail_requires_current_scope_and_consent(pilot):
    from database import get_connection, now_iso
    from routes.auth_utils import generate_auth_token

    with get_connection() as conn:
        stamp = now_iso()
        for actor in (RESEARCHER, ADMIN):
            conn.execute(
                "INSERT INTO users (id, nickname, role, status, created_at, updated_at) VALUES (?, ?, ?, 'active', ?, ?)",
                (actor["id"], actor["id"], actor["role"], stamp, stamp),
            )
        conn.execute("UPDATE relationship_pilot_enrollments SET status = 'completed' WHERE id IN ('a', 'b', 'c', 'e', 'f')")
        conn.execute("UPDATE users SET status = 'deleted' WHERE id = 'p-e'")
        conn.commit()

    client = pilot.test_client()
    prefix = "/api/relationship-pilot"
    headers = {"Authorization": f"Bearer {generate_auth_token(RESEARCHER)}"}
    admin_headers = {"Authorization": f"Bearer {generate_auth_token(ADMIN)}"}
    for auth, scope in ((headers, "assigned"), (admin_headers, "admin_all")):
        page = client.get(f"{prefix}/researcher/dashboard?status=completed", headers=auth)
        assert page.status_code == 200
        assert "a" in {item["id"] for item in page.get_json()["data"]["items"]}
        detail = client.get(f"{prefix}/enrollments/a", headers=auth)
        assert detail.status_code == 200
        data = detail.get_json()["data"]
        assert data["id"] == "a" and data["status"] == "completed"
        assert data["scope_status"] == scope
        # Deleted participant and revoked research consent, even for an admin.
        for key in ("e", "f"):
            assert client.get(f"{prefix}/enrollments/{key}", headers=auth).status_code == 404

    for key in ("b", "c"):  # Expired assignment or assigned to another researcher.
        assert client.get(f"{prefix}/enrollments/{key}", headers=headers).status_code == 404

    with get_connection() as conn:
        conn.execute("UPDATE relationship_pilot_enrollments SET status = 'withdrawn' WHERE id = 'a'")
        conn.commit()
    for auth in (headers, admin_headers):
        assert client.get(f"{prefix}/enrollments/a", headers=auth).status_code == 404


def test_supervisor_scope_checked_for_first_report_and_replay_without_nested_connections(pilot, monkeypatch):
    from services import relationship_enrollment_service as enrollment
    from services import relationship_report_service as reports
    from services.relationship_growth_service import get_growth

    monkeypatch.setattr(enrollment, "get_connection", lambda: pytest.fail("nested access connection"))
    with pytest.raises(enrollment.RelationshipPilotError) as denied:
        reports.create_report(SUPERVISOR, "a")
    assert denied.value.status == 404
    report = reports.create_report(RESEARCHER, "a")
    assert report.status == 201
    rid = report.data["id"]
    assert reports.create_report(RESEARCHER, "a").data["id"] == rid
    assert reports.get_report(RESEARCHER, rid).data["id"] == rid
    assert reports.get_report(PARENT, rid).data["delivery_pending"]
    with pytest.raises(enrollment.RelationshipPilotError):
        reports.create_report(SUPERVISOR, "a")
    with pytest.raises(enrollment.RelationshipPilotError):
        reports.get_report(SUPERVISOR, rid)
    assert reports.create_report(SUPERVISOR, "c").status == 201
    assert get_growth(RESEARCHER, "p-a").data["latest_enrollment_id"] == "a"
    with pytest.raises(enrollment.RelationshipPilotError):
        get_growth(RESEARCHER, "p-b")


def test_note_length_private_narrative_and_confirmation(pilot, monkeypatch):
    from services import relationship_enrollment_service as enrollment
    from services import relationship_task_service as tasks
    from database import get_connection

    monkeypatch.setattr(enrollment, "get_connection", lambda: pytest.fail("nested access connection"))
    with pytest.raises(enrollment.RelationshipPilotError) as too_long:
        tasks.create_note(RESEARCHER, "a", "测" * 2001)
    assert too_long.value.code == "validation_error"
    with pytest.raises(enrollment.RelationshipPilotError):
        tasks.create_note(PARENT, "a", "不可写")
    private = "私密" * 1000
    assert tasks.create_note(RESEARCHER, "a", private).status == 201
    draft = tasks.create_narrative(RESEARCHER, "a", {}).data
    assert draft["draft"]["researcher_notes"] == [private]
    with pytest.raises(enrollment.RelationshipPilotError):
        tasks.get_narrative(PARENT, draft["id"])
    for _ in range(2):
        assert tasks.confirm_narrative(RESEARCHER, draft["id"]).data["status"] == "confirmed"
    participant = tasks.get_narrative(PARENT, draft["id"]).data
    assert "draft_json" not in participant and "私密" not in str(participant)
    assert tasks.get_narrative(RESEARCHER, draft["id"]).data["draft"]["researcher_notes"] == [private]
    with get_connection() as conn:
        assert conn.execute("SELECT COUNT(*) AS n FROM messages WHERE source_id = ?", (draft["id"],)).fetchone()["n"] == 1
        assert not conn.execute("SELECT 1 FROM audit_logs WHERE metadata_json LIKE '%私密%'").fetchone()


def test_concurrent_task_replay_keeps_one_safety_review(pilot, monkeypatch):
    from database import get_connection
    from services import relationship_task_service as tasks
    from services.relationship_enrollment_service import RelationshipPilotError

    monkeypatch.setattr(tasks, "check_text_risk", lambda *args, **kwargs: {
        "risk_level": "high", "requires_review": True, "safety_route": "urgent_human_review",
    })
    payload = {"task_type": "sentence_completion", "answers": {"靠近": "合成私密内容"}, "material_consent": True}

    def submit():
        with pilot.app_context():
            return tasks.create_task(PARENT, "a", payload, "single-key")

    with ThreadPoolExecutor(max_workers=2) as pool:
        futures = [pool.submit(submit) for _ in range(2)]
        results = [future.result(timeout=15) for future in futures]
    assert sorted(result.status for result in results) == [200, 201]
    assert results[0].data["id"] == results[1].data["id"]
    assert results[0].data["review_status"] == "priority_review"
    with pytest.raises(RelationshipPilotError) as conflict:
        tasks.create_task(PARENT, "a", {**payload, "answers": {"靠近": "不同内容"}}, "single-key")
    assert conflict.value.code == "idempotency_conflict"
    with get_connection() as conn:
        assert conn.execute(
            "SELECT COUNT(*) AS n FROM risk_review_records WHERE source_id = ?", (results[0].data["id"],),
        ).fetchone()["n"] == 1
        assert not conn.execute("SELECT 1 FROM audit_logs WHERE metadata_json LIKE '%合成私密内容%'").fetchone()
