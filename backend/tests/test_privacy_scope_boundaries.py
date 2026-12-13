"""Reviewers may order dependencies, never add unselected deletion scopes."""
import importlib
from itertools import combinations

import pytest

from test_task24_privacy_lifecycle_complete import _claim, _fresh_app, _headers, _login, _set_role


def _seed_linked_rows(db, uid, prefix):
    now = db.now_iso()
    with db.get_connection() as conn:
        conn.execute(
            """INSERT INTO parent_assessment_submissions
               (id, user_id, anonymous_id, answers_json, scores_json, report_json, created_at, updated_at)
               VALUES (?, ?, ?, '[]', '{}', '{}', ?, ?)""", (prefix, uid, prefix, now, now),
        )
        conn.execute(
            "INSERT INTO parent_report_actions (id, submission_id, action_key, created_at) VALUES (?, ?, 'view', ?)",
            (prefix, prefix, now),
        )
        conn.execute(
            """INSERT INTO student_profiles
               (id, user_id, anonymous_id, scores_json, text_features_json, profile_code, profile_name,
                dimensions_json, recommended_task_ids_json, created_at, updated_at)
               VALUES (?, ?, ?, '{}', '{}', 'sample', 'sample', '[]', '[]', ?, ?)""", (prefix, uid, prefix, now, now),
        )
        conn.execute(
            "INSERT INTO profile_reviews (id, profile_id, created_at, updated_at) VALUES (?, ?, ?, ?)",
            (prefix, prefix, now, now),
        )
        conn.execute(
            """INSERT INTO relationship_pilot_enrollments
               (id, user_id, assessment_result_id, worksheet_id, consent_scope, created_at, updated_at)
               VALUES (?, ?, ?, 'sample', 'relationship_pilot_stage2_v1', ?, ?)""", (prefix, uid, prefix, now, now),
        )
        conn.execute(
            """INSERT INTO relationship_research_notes
               (id, enrollment_id, researcher_id, note, created_at, updated_at)
               VALUES (?, ?, 'staff', 'synthetic', ?, ?)""", (prefix, prefix, now, now),
        )
        conn.commit()


@pytest.mark.parametrize("scopes", [
    ["messages_and_notifications"], ["research_outputs"], ["relationship_pilot"],
    ["participant_records"], ["feedback_and_training"], ["account_identity"], ["therapeutic_assessment"],
    ["participant_records", "research_outputs", "relationship_pilot", "feedback_and_training"],
])
def test_only_previewed_rows_are_affected(tmp_path, monkeypatch, scopes):
    app = _fresh_app(tmp_path, monkeypatch)
    db = importlib.import_module("database")
    assert app.config["DB_PROVIDER"] == "sqlite" and str(tmp_path) in str(app.config["DATABASE_PATH"])
    app.config.update(PRIVACY_EXECUTION_ENABLED=True, PRIVACY_RETENTION_POLICY_APPROVED=True)
    client = app.test_client()
    owner = _login(client, "scope-owner")
    reviewer = _login(client, "scope-reviewer")
    _set_role(app, reviewer["user"]["id"], "admin")
    with app.app_context():
        _seed_linked_rows(db, owner["user"]["id"], "selected")
        _seed_linked_rows(db, reviewer["user"]["id"], "unrelated")
    rid, version = _claim(client, owner, reviewer, scopes)
    path = f"/api/privacy/admin/requests/{rid}"
    preview = client.get(path + "/preview", headers=_headers(reviewer["token"])).get_json()["data"]
    expected = {
        "users_anonymized" if entry["table"] == "users" else entry["table"]: entry["count"]
        for module in preview["modules"] for entry in module["tables"]
    }
    response = client.post(
        path + "/execute", headers=_headers(reviewer["token"], "execute-scoped"),
        json={"dry_run": False, "expected_version": version},
    )
    assert response.status_code == 200, response.get_json()
    result = response.get_json()["data"]["result"]
    with app.app_context(), db.get_connection() as conn:
        for table, scope in (
            ("parent_report_actions", "participant_records"),
            ("profile_reviews", "research_outputs"),
            ("relationship_research_notes", "relationship_pilot"),
        ):
            ids = {row["id"] for row in conn.execute(f"SELECT id FROM {table}")}
            assert ids == ({"unrelated"} if scope in scopes else {"selected", "unrelated"}), table
    assert result["deleted"] == expected
    assert result["total_deleted"] == preview["total_affected"]


def test_all_scope_combinations_are_exact_and_dependency_ordered(tmp_path, monkeypatch):
    _fresh_app(tmp_path, monkeypatch)
    service = importlib.import_module("services.privacy_request_service")
    choices = sorted(service.PRIVACY_HANDLING_SCOPES)
    for size in range(1, len(choices) + 1):
        for scopes in combinations(choices, size):
            expected = {table for name in scopes for table in service.SCOPE_TABLES[name]}
            plan = service._ordered_scope_tables(list(scopes))
            assert set(plan) == expected and len(plan) == len(expected)
            for child, parent in (
                ("parent_report_actions", "parent_assessment_submissions"),
                ("profile_reviews", "student_profiles"),
                ("relationship_research_notes", "relationship_pilot_enrollments"),
            ):
                if child in plan and parent in plan:
                    assert plan.index(child) < plan.index(parent)
