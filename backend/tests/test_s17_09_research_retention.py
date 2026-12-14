"""S17-09: Flask + disposable SQLite only. No authenticated events from guest replay."""

import importlib
import json
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path
from uuid import uuid4

import pytest


ROOT = Path(__file__).resolve().parents[2]
URL = "/api/admin/research/workshop-retention"
PRIVATE = "PRIVATE_FIXTURE_NEVER_RETURN"
TZ = timezone(timedelta(hours=8))
TODAY = datetime.now(TZ).replace(hour=0, minute=0, second=0, microsecond=0)
FIRST = TODAY - timedelta(days=10)
STAMP = FIRST.isoformat()


@pytest.fixture
def apps(tmp_path, monkeypatch):
    monkeypatch.syspath_prepend(str(ROOT / "backend"))
    for name in list(sys.modules):
        if name in {"app", "config", "database", "models"} or name.startswith(("routes.", "services.")):
            sys.modules.pop(name, None)
    for key, value in {
        "APP_ENV": "development", "DB_PROVIDER": "sqlite", "DATABASE_DATA_WATERMARK": "local_fake_only",
        "DATABASE_PATH": str(tmp_path / "retention.sqlite3"), "CONTENT_DIR": str(ROOT / "content"),
        "DEPLOYMENT_CHANNEL": "public_2c", "REDIS_ENABLED": "0", "SAFETY_SCHEDULER_ENABLED": "0",
        "COMMERCE_ENABLED": "0", "SECRET_KEY": "synthetic-workshop-retention-fixture-only",
    }.items():
        monkeypatch.setenv(key, value)
    module = importlib.import_module("app")
    public = module.create_app({"DEPLOYMENT_CHANNEL": "public_2c", "TESTING": True})
    internal = module.create_app({
        "DEPLOYMENT_CHANNEL": "internal_admin", "TESTING": True,
        "STRICT_RESEARCH_EXPORT_OPT_IN": False, "MINOR_SAFEGUARDS_ENFORCED": False,
        "RESEARCH_PARTICIPANT_SCOPE": "assigned",
    }, init_database=False)
    from database import get_connection
    from routes.auth_utils import generate_auth_token

    roles = ("admin", "researcher", "supervisor", "student", "parent")
    with internal.app_context(), get_connection() as conn:
        for role in roles:
            _user(conn, role, role=role, consent=False)
        conn.commit()
        internal.headers_for = {
            role: {"Authorization": "Bearer " + generate_auth_token({"id": role, "role": role})}
            for role in roles
        }
    return public, internal


def _grant(conn, uid, agreed=True, kind="research_authorization", source="participant_self"):
    from services.consent_service import append_consent_event
    append_consent_event(conn, actor_id=uid, subject_id=uid, consent_type=kind,
                         consent_version="synthetic-v1", agreed=agreed, source=source)


def _user(conn, uid, role="parent", *, consent=True, age=None):
    conn.execute("""INSERT INTO users(id, nickname, role, age_band, status, created_at, updated_at)
                    VALUES (?, ?, ?, ?, 'active', ?, ?)""", (uid, PRIVATE, role, age, STAMP, STAMP))
    if consent:
        _grant(conn, uid)


def _event(conn, uid, at, tier="l1", *, key="pie", anon=None, payload=None):
    data = {"workshop_key": key, "tier": tier, "text": PRIVATE} if tier else {}
    conn.execute("""INSERT INTO product_events(id, user_id, event_name, anon_id, payload_json, created_at)
                    VALUES (?, ?, ?, ?, ?, ?)""", (
        uuid4().hex, uid, "workshop_step_completed" if tier else "app_entry", anon,
        json.dumps(data) if payload is None else payload, at if isinstance(at, str) else at.isoformat(),
    ))


def _chain(conn, uid, *, key="pie", steps=3, start=FIRST):
    for i in range(steps):
        _event(conn, uid, start + timedelta(days=i), "l" + str(i + 1), key=key)


def _snapshot(conn, uid, counters):
    state = {"workshop_mastery": {"pie": counters}, "private_notes": PRIVATE}
    conn.execute("""INSERT INTO perfectionism_states(user_id, state_json, created_at, updated_at)
                    VALUES (?, ?, ?, ?)""", (uid, json.dumps(state), STAMP, STAMP))


def _get(app, role="admin", **headers):
    response = app.test_client().get(URL, headers={**app.headers_for[role], **headers})
    assert response.status_code == 200, response.get_json()
    assert "no-store" in response.headers["Cache-Control"]
    data = response.get_json()["data"]
    body = json.dumps(data)
    for text in (PRIVATE, "user_id", "anonymous_id", "anon_id", "payload", "created_at", STAMP):
        assert text not in body
    return data


def _row(data, key="pie"):
    return next(item for item in data["workshop_funnel"] if item["workshop_key"] == key)


def _current(data):
    rows = data["mastery_snapshot_summary"]["by_workshop"]
    return next(item for item in rows if item["workshop_key"] == "pie")


def _hidden(row):
    assert row["suppressed"] is True
    assert all(value is None for field, value in row.items()
               if field not in {"suppressed", "workshop_key", "definition"})


def test_physical_isolation_formal_roles_and_fixed_cohorts(apps):
    public, internal = apps
    assert URL not in {rule.rule for rule in public.url_map.iter_rules()}
    assert public.test_client().get(URL, headers=internal.headers_for["admin"]).status_code == 404
    client = internal.test_client()
    assert client.get(URL).status_code == 401
    assert client.get(URL, headers={"X-Admin-Token": "retired"}).status_code == 401
    for role in ("parent", "supervisor", "student"):
        headers = {**internal.headers_for[role], "X-SafeHome-Researcher-Workspace": "1"}
        assert client.get(URL, headers=headers).status_code == 403
    assert client.get(URL + "?user_id=other", headers=internal.headers_for["admin"]).status_code == 400
    empty = _get(internal, "researcher")
    assert empty == _get(internal)
    _hidden(empty["d7_return_within_7d"])
    assert len(empty["workshop_funnel"]) == len(empty["mastery_snapshot_summary"]["by_workshop"]) == 10
    for row in empty["workshop_funnel"]:
        _hidden(row)


def test_research_assignment_expiry_showcase_and_immediate_withdrawal(apps):
    from database import get_connection
    app = apps[1]
    with app.app_context(), get_connection() as conn:
        for i in range(10):
            uid = f"{PRIVATE}-{i}"
            _user(conn, uid)
            _chain(conn, uid)
            _snapshot(conn, uid, {"l1": 21})
            if i > 5:
                continue
            conn.execute("""INSERT INTO relationship_pilot_enrollments
                (id,user_id,assessment_result_id,worksheet_id,consent_scope,profile_json,status,created_at,updated_at)
                VALUES (?, ?, ?, 'sheet', 'test', '{}', 'active', ?, ?)""", (uid, uid, uid, STAMP, STAMP))
            conn.execute("""INSERT INTO research_scope_assignments
                (id,enrollment_id,actor_id,assignment_role,assigned_by,expires_at,created_at,updated_at)
                VALUES (?, ?, 'researcher', 'researcher', 'admin', ?, ?, ?)""",
                (uid, uid, STAMP if i == 5 else None, STAMP, STAMP))
    admin = _get(app)
    assert _row(admin)["l3_users"] == 10
    scoped = _get(app, "researcher", **{"X-SafeHome-Researcher-Workspace": "1"})
    assert _row(scoped)["l3_users"] == scoped["d7_return_within_7d"]["numerator"] == 5
    assert _current(scoped)["l1"] == {"users": 5, "suppressed": False}
    with app.app_context(), get_connection() as conn:
        _grant(conn, f"{PRIVATE}-1", False)
    after = _get(app, "researcher")
    _hidden(_row(after))
    _hidden(after["d7_return_within_7d"])
    _hidden(_current(after)["l1"])
    assert _row(_get(app))["l3_users"] == 9


def test_loose_export_switch_is_irrelevant_and_guests_never_become_history(apps):
    from database import get_connection
    from services.product_events_service import merge_anon_events
    app = apps[1]
    with app.app_context(), get_connection() as conn:
        for i in range(5):
            uid = f"eligible-{i}"
            _user(conn, uid, role="student", age="14_or_over")
            _chain(conn, uid)
            _snapshot(conn, uid, {"l1": 1})
        for uid in ("absent", "denied", "embedded", "conflict", "deactivated", "pending",
                    "completed", "self-delete", "no-age", "minor"):
            student = uid in {"minor", "no-age"}
            _user(conn, uid, role="student" if student else "parent",
                  consent=uid not in {"absent", "denied", "embedded"}, age="under_14" if uid == "minor" else None)
            _chain(conn, uid)
            _snapshot(conn, uid, {"l1": 1})
        _grant(conn, "denied", False)
        _grant(conn, "embedded", source="embedded_parent_assessment")
        _grant(conn, "conflict", False, kind="anonymous_research")
        conn.execute("UPDATE users SET status = 'deleted' WHERE id = 'deactivated'")
        for status in ("pending", "completed"):
            conn.execute("""INSERT INTO privacy_requests
                (id,user_id,request_type,status,handling_scope_json,created_at,updated_at)
                VALUES (?,?,'delete_my_data',?,'[]',?,?)""", (status, status, status, STAMP, STAMP))
        conn.execute("""INSERT INTO privacy_self_delete_requests
            (id,user_id,status,requested_at,scheduled_delete_at,created_at,updated_at)
            VALUES ('delete','self-delete','scheduled',?,?,?,?)""", (STAMP,) * 4)
        _user(conn, "merged")
        for i in range(3):
            _event(conn, None, FIRST + timedelta(days=i), anon="once-guest", payload=json.dumps(
                {"workshop_key": "pie", "tier": f"l{i + 1}", "is_logged_in": True}))
        assert merge_anon_events(conn, "once-guest", "merged") == 3
        _event(conn, None, FIRST, anon="anonymous")
    data = _get(app)
    assert _row(data)["l1_users"] == data["d7_return_within_7d"]["denominator"] == 5
    assert _current(data)["l1"]["users"] == 5


def test_valid_minor_requires_current_link_guardian_and_child_assent_even_in_dev(apps):
    from database import get_connection
    from services.participant_safeguard_service import confirm_age_for_user, record_child_assent, record_guardian_consent

    app = apps[1]
    with app.app_context(), get_connection() as conn:
        for i in range(4):
            _user(conn, str(i))
            _chain(conn, str(i))
        _user(conn, "minor", role="student")
        _chain(conn, "minor")
        confirm_age_for_user(conn, "minor", "under_14")
        conn.execute("""INSERT INTO family_links
            (id,parent_user_id,student_user_id,bind_code,status,created_at,updated_at,confirmed_at)
            VALUES ('family','parent','minor','test','consumed',?,?,?)""", (STAMP,) * 3)
        record_guardian_consent(conn, "parent", "minor", True)
    _hidden(_row(_get(app)))
    with app.app_context(), get_connection() as conn:
        record_child_assent(conn, "minor", True)
    assert _row(_get(app))["l3_users"] == 5
    with app.app_context(), get_connection() as conn:
        conn.execute("UPDATE family_links SET revoked_at = ? WHERE id = 'family'", (STAMP,))
    _hidden(_row(_get(app)))


def test_beijing_d1_through_d7_inclusive_no_partial_observation_or_snapshot_inference(apps):
    from database import get_connection
    app = apps[1]
    with app.app_context(), get_connection() as conn:
        for i in range(15):
            uid = f"window-{i}"
            _user(conn, uid)
            # Start just before Beijing midnight; even one minute later can be D1.
            anchor = TODAY - timedelta(days=7 if i < 10 else 6, minutes=1)
            _event(conn, uid, anchor)
            _event(conn, uid, anchor - timedelta(days=9), key="other")
            _event(conn, uid, anchor - timedelta(days=8), tier="invalid")
            _event(conn, uid, anchor - timedelta(days=7), tier=None)
            _event(conn, uid, anchor + timedelta(seconds=10), tier=None)
            if i < 3 or i >= 10:
                _event(conn, uid, (anchor + timedelta(minutes=1)).astimezone(timezone.utc), tier=None)
            elif i < 5:
                _event(conn, uid, anchor + timedelta(days=7), tier="l2")
            else:
                _event(conn, uid, anchor + timedelta(days=7, minutes=1), tier=None)
            _snapshot(conn, uid, {"l1": 7, "l2": 11, "l3": 30})
        for i in range(5):
            uid = f"snapshot-only-{i}"
            _user(conn, uid)
            _snapshot(conn, uid, {"l1": -1, "l2": True, "l3": 1})
    data = _get(app)
    d7 = data["d7_return_within_7d"]
    assert not d7["suppressed"]
    assert (d7["denominator"], d7["numerator"], d7["rate"]) == (10, 5, 0.5)
    _hidden(_row(data))
    assert [_current(data)[tier]["users"] for tier in ("l1", "l2", "l3")] == [15, 15, 20]


def test_strict_order_repeated_events_cross_workshop_and_bad_timestamps(apps):
    from database import get_connection
    app = apps[1]
    with app.app_context(), get_connection() as conn:
        for i in range(15):
            uid = f"order-{i}"
            _user(conn, uid)
            _event(conn, uid, FIRST, "l2")
            _event(conn, uid, FIRST - timedelta(hours=1), "l3")
            _event(conn, uid, FIRST, "l1")
            _event(conn, uid, FIRST + timedelta(days=2), "l3", key="repair")
            _event(conn, uid, TODAY + timedelta(days=3), "l3")
            _event(conn, uid, "bad-date", "l3")
            _event(conn, uid, FIRST + timedelta(days=3), payload="not-json")
            _event(conn, uid, FIRST + timedelta(days=3), payload='{"workshop_key":[],"tier":"l3"}')
            _chain(conn, uid, steps=3 if i < 5 else 2 if i < 10 else 1)
    data = _get(app)
    assert _row(data) == {
        "workshop_key": "pie", "suppressed": False,
        "l1_users": 15, "l2_users": 10, "l3_users": 5,
        "l1_to_l2_rate": 0.666667, "l2_to_l3_rate": 0.5,
    }
    _hidden(_row(data, "repair"))
    _hidden(_current(data)["l1"])


def test_suppress_both_small_cells_and_small_differences_no_revealing_totals(apps):
    from database import get_connection
    from services.workshop_retention_service import MIN_PRIVACY_CELL_N
    from scripts.commercial_metrics_summary import MIN_PRIVACY_CELL_N as offline_minimum

    assert MIN_PRIVACY_CELL_N == offline_minimum == 5
    app = apps[1]
    with app.app_context(), get_connection() as conn:
        for i in range(10):
            uid = f"small-{i}"
            _user(conn, uid)
            _chain(conn, uid, steps=3 if i < 4 else 1)
            _chain(conn, uid, key="rule", steps=3 if i < 6 else 1)
            _snapshot(conn, uid, {"l1": 100 if i < 4 else 0})
    data = _get(app)
    assert data["privacy_min_n"] == 5
    _hidden(_row(data))
    _hidden(_row(data, "rule"))
    _hidden(_current(data)["l1"])
    _hidden(data["d7_return_within_7d"])  # 6/10 would expose four non-returners.
    assert not any("total" in name for name in data)
    with app.app_context(), get_connection() as conn:
        conn.execute("DELETE FROM product_events WHERE user_id IN ('small-4','small-5') AND created_at > ?",
                     (STAMP,))
    _hidden(_get(app)["d7_return_within_7d"])  # Now only four returners.

