"""Each ordinary guardian decision belongs to one live family relationship."""
from types import SimpleNamespace

import pytest

from test_minor_consent_cycle_20260807 import _fresh_app, _headers, _register
from test_minor_sensitive_write_gate_20260807 import _diary_payload


BASE = "/api/minor-safeguards/"


def _post(c, path, **body):
    headers = c.parent if path == "guardian-consent" else c.student
    return c.client.post(BASE + path, headers=headers, json=body)


def _allow(c):
    result = _post(c, "guardian-consent", child_user_id=c.uid, agreed=True)
    assert result.status_code == 200
    return result.get_json()["data"]


def _status(c):
    result = c.client.get(BASE + "status", headers=c.student)
    assert result.status_code == 200
    return result.get_json()["data"]


def _assent(c):
    result = _post(c, "child-assent", assented=True)
    assert result.status_code == 200 and result.get_json()["data"]["status"] == "active"


def _link(c, key):
    from database import now_iso
    from services.participant_safeguard_service import attach_guardian_from_family_link

    with c.connect() as conn:
        now = now_iso()
        conn.execute(
            """INSERT INTO family_links (id, parent_user_id, student_user_id, bind_code, status,
                                         confirmed_at, created_at, updated_at)
               VALUES (?, ?, ?, ?, 'consumed', ?, ?, ?)""",
            (key, c.pid, c.uid, "synthetic-" + key, now, now, now),
        )
        attach_guardian_from_family_link(conn, c.uid, c.pid)
        conn.commit()


def _unlink(c):
    result = c.client.delete("/api/family/unbind", headers=c.student, json={"link_id": "original"})
    assert result.status_code == 200


@pytest.fixture
def household(tmp_path, monkeypatch):
    app = _fresh_app(tmp_path, monkeypatch)
    app.config.update(MINOR_SAFEGUARDS_ENFORCED=True)
    client = app.test_client()
    p = _register(client, "guardian-continuity", "parent")
    s = _register(client, "child-continuity", "student")
    with app.app_context():
        from database import get_connection
        c = SimpleNamespace(client=client, connect=get_connection, pid=p["user"]["id"], uid=s["user"]["id"],
                            student=_headers(s["token"]), parent=_headers(p["token"]))
        assert _post(c, "age-confirmation", age_band="under_14").status_code == 200
        _link(c, "original")
        assert _allow(c)["status"] == "child_assent_required"
        _assent(c)
        yield c


def test_reconnect_requires_new_guardian_event_and_child_confirmation(household):
    c = household
    assert _allow(c)["status"] == "active"
    _unlink(c)
    assert _status(c)["child_assent_status"] == "pending"
    _link(c, "renewed")
    assert not _status(c)["status"] == "active"
    assert _allow(c)["status"] == "child_assent_required"
    with c.connect() as conn:
        events = conn.execute(
            "SELECT id FROM consent_records WHERE subject_id=? AND event_type='guardian_agreed'", (c.uid,),
        ).fetchall()
        assert len(events) == 2
    _assent(c)
    _unlink(c)  # A delayed duplicate for the first cycle must not revoke the new one.
    assert _status(c)["status"] == "active"


@pytest.mark.parametrize("decision", [{"assented": False}, {"withdraw": True}])
def test_new_link_does_not_clear_refusal_or_withdrawal(household, decision):
    c = household
    assert _post(c, "child-assent", **decision).status_code == 200
    _unlink(c)
    _link(c, "renewed")
    assert _allow(c)["status"] == "blocked_withdrawn_or_refused"


@pytest.mark.parametrize("state", ["missing-link", "revoked-at", "parent-deleted", "unconfirmed-consent", "no-event"])
def test_ordinary_processing_rechecks_evidence_but_help_remains_available(household, state):
    c = household
    with c.connect() as conn:
        if state == "missing-link":
            conn.execute("DELETE FROM family_links")
        elif state == "revoked-at":
            conn.execute("UPDATE family_links SET revoked_at=updated_at")
        elif state == "parent-deleted":
            conn.execute("UPDATE users SET status='deleted' WHERE id=?", (c.pid,))
        elif state == "unconfirmed-consent":
            conn.execute("UPDATE consent_records SET source='provenance_unknown' WHERE event_type='guardian_agreed'")
        else:
            conn.execute("DELETE FROM consent_records WHERE event_type='guardian_agreed'")
        conn.commit()
    assert _status(c)["status"] != "active"
    assert _post(c, "child-assent", assented=True).status_code == 403
    assert c.client.post("/api/diaries", headers=c.student, json=_diary_payload()).status_code == 403
    assert c.client.post("/api/risk/check", headers=c.student, json={"text": "想找个人聊聊"}).status_code == 200
    assert _post(c, "child-assent", withdraw=True).status_code == 200


def test_legacy_verified_event_is_readable_only_for_the_original_link(household):
    c = household
    with c.connect() as conn:
        conn.execute("UPDATE consent_records SET evidence_ref=NULL WHERE event_type='guardian_agreed'")
        conn.commit()
    assert _status(c)["status"] == "active"
    with c.connect() as conn:
        conn.execute("UPDATE family_links SET confirmed_at='2099-01-01T00:00:00+00:00'")
        conn.commit()
    assert _status(c)["status"] != "active"


def test_other_guardian_cannot_replace_an_active_relationship(household):
    c = household
    from services.participant_safeguard_service import ParticipantSafeguardError

    other = _register(c.client, "other-guardian", "parent")
    c.pid = other["user"]["id"]
    with pytest.raises(ParticipantSafeguardError) as error:
        _link(c, "second")
    assert error.value.code == "guardian_conflict"
    assert _status(c)["status"] == "active"


def test_unbind_without_a_link_preserves_the_not_found_contract(household):
    c = household
    for payload in ({}, ["missing"]):
        response = c.client.delete("/api/family/unbind", headers=c.student, json=payload)
        assert response.status_code == 404
        assert response.get_json()["error"]["code"] == "not_found"
    assert _status(c)["status"] == "active"
