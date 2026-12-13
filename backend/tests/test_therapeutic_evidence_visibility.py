"""F03/F08: evidence audience is narrower than the case, even in totals and drafts."""
import pytest

import test_task38_f03_evidence_ledger as ledger
from test_task38_f08_researcher_workbench import _app, _case, _seed


@pytest.fixture
def flow(tmp_path, monkeypatch):
    app = _app(tmp_path, monkeypatch)
    headers = _seed(app)
    client = app.test_client()
    case = _case(client, headers)
    return client, headers, f"/api/therapeutic-assessment/cases/{case['id']}"


def _add(flow, name, scopes):
    client, headers, path = flow
    return client.post(
        path + "/evidence", headers={**headers["p-f08"], "Idempotency-Key": name},
        json={"kind": "U", "source_ref": name, "content": "合成线索：" + name,
              "visibility_scope": scopes, "uncertainty_type": "unconfirmed"},
    )


def _save(flow, key, **changes):
    client, headers, path = flow
    return client.put(
        path + "/researcher-workbench/draft",
        headers={**headers["r-f08"], "Idempotency-Key": key},
        json={"expected_version": 0, "internal_notes": "内部核对", **changes},
    )


def test_page_summary_and_ledger_agree_on_exact_audiences(flow):
    client, headers, path = flow
    for name, scopes in (("one", ["participant"]), ("two", ["supervisor"]),
                         ("three", ["research_team"]), ("four", ["participant", "research_team"])):
        assert _add(flow, name, scopes).status_code == 201
    for role, names in (("p-f08", {"one", "four"}), ("r-f08", {"three", "four"}),
                        ("s-f08", {"two", "three", "four"})):
        data = client.get(path + "/evidence", headers=headers[role]).get_json()["data"]
        assert {item["source_ref"] for item in data["items"]} == names
        assert data["count"] == data["summary"]["source_count"] == len(names)
        if role == "p-f08":
            continue
        pages = [
            client.get(path + f"/researcher-workbench?page_size=1&page={n}", headers=headers[role]).get_json()["data"]
            for n in range(1, len(names) + 1)
        ]
        assert {page["evidence_items"][0]["source_ref"] for page in pages} == names
        assert all(p["evidence_total"] == p["evidence_summary"]["item_count"] == len(names) for p in pages)
        assert not pages[-1]["has_more"]
    filtered = client.get(
        path + "/researcher-workbench?visibility=participant", headers=headers["r-f08"]
    ).get_json()["data"]
    assert [item["source_ref"] for item in filtered["evidence_items"]] == ["four"]
    assert filtered["evidence_total"] == 1 and filtered["evidence_summary"]["source_count"] == 2


def test_selected_reference_must_still_be_visible_when_restoring_draft(flow):
    client, headers, path = flow
    private = _add(flow, "private", ["participant"]).get_json()["data"]["id"]
    shared = _add(flow, "shared", ["research_team"]).get_json()["data"]["id"]
    assert _save(flow, "bad", selected_evidence_id=private).status_code == 400
    assert _save(flow, "ok", selected_evidence_id=shared).status_code == 200
    with client.application.app_context():
        from database import get_connection
        with get_connection() as conn:
            conn.execute(
                "UPDATE therapeutic_assessment_evidence_items SET visibility_scope_json = ? WHERE id = ?",
                ('["supervisor"]', shared),
            )
            conn.commit()
    data = client.get(path + "/researcher-workbench", headers=headers["r-f08"]).get_json()["data"]
    assert data["draft"]["selected_evidence_id"] is None
    assert data["evidence_total"] == 0


def test_unknown_or_damaged_scope_never_counts_as_permission(flow):
    client, headers, path = flow
    assert _add(flow, "bad", [{"scope": "participant"}]).status_code == 400
    for n, scope in enumerate(('["research_team", "unknown"]', '"participant"', '[', '["researchXteam"]')):
        item = _add(flow, f"legacy-{n}", ["research_team"]).get_json()["data"]["id"]
        with client.application.app_context():
            from database import get_connection
            with get_connection() as conn:
                conn.execute(
                    "UPDATE therapeutic_assessment_evidence_items SET visibility_scope_json = ? WHERE id = ?",
                    (scope, item),
                )
                conn.commit()
    for role in ("r-f08", "p-f08", "s-f08"):
        assert client.get(path + "/evidence", headers=headers[role]).get_json()["data"]["count"] == 0
    wb = client.get(path + "/researcher-workbench?visibility=research_team", headers=headers["r-f08"])
    assert wb.get_json()["data"]["evidence_summary"]["item_count"] == 0


def test_draft_receipt_matches_payload_and_exact_saved_version(flow):
    first = _save(flow, "save-1")
    assert first.status_code == _save(flow, "save-1").status_code == 200
    assert _save(flow, "save-1", internal_notes="改动").status_code == 409
    assert _save(flow, "save-2", expected_version=True).status_code == 400
    assert _save(flow, "save-3", expected_version=1, internal_notes="新版").status_code == 200
    assert _save(flow, "save-1").status_code == 409


def test_receipt_cannot_silently_ignore_changed_visibility_or_origin(flow):
    assert _add(flow, "original", ["participant"]).status_code == 201
    assert _add(flow, "original", ["participant"]).status_code == 200
    assert _add(flow, "original", ["participant", "research_team"]).status_code == 409


@pytest.mark.parametrize("closed", ["withdrawn", "deleted"])
def test_closed_case_preserves_history_not_professional_work(flow, closed):
    client, headers, path = flow
    assert _add(flow, "retained", ["participant", "research_team"]).status_code == 201
    if closed == "withdrawn":
        assert client.post(path + "/withdraw", headers={**headers["p-f08"], "Idempotency-Key": "exit"},
                           json={}).status_code == 200
        assert client.get(path + "/evidence", headers=headers["p-f08"]).get_json()["data"]["count"] == 1
        assert _add(flow, "after", ["participant"]).status_code == 409
    else:
        with client.application.app_context():
            from database import get_connection
            with get_connection() as conn:
                conn.execute("UPDATE users SET status = 'deleted' WHERE id = 'p-f08'")
                conn.commit()
    for suffix in ("/evidence", "/researcher-workbench"):
        assert client.get(path + suffix, headers=headers["r-f08"]).status_code == 404
    assert _save(flow, "late").status_code == (409 if closed == "withdrawn" else 404)


def test_staff_review_never_opens_participant_only_hypothesis(tmp_path, monkeypatch):
    app = ledger._fresh_app(tmp_path, monkeypatch)
    headers = ledger._seed(app)
    client = app.test_client()
    case = ledger._case(client, headers)
    payload = {
        "kind": "H", "content": "待核对的合成假设", "question_link": case["id"],
        "supporting_evidence": [{"ref": "diary:1"}], "counter_evidence": ["例外"],
        "alternative_explanations": ["疲劳"], "falsification_criteria": ["其他情境不一致"],
        "protective_function": "降低冲突", "cost": "减少表达", "participant_recognition": "unconfirmed",
        "visibility_scope": ["supervisor", "participant"],
    }
    item = ledger._post(client, headers["supervisor"], case["id"], payload, "hyp").get_json()["data"]
    with app.app_context():
        from database import get_connection
        with get_connection() as conn:
            conn.execute(
                "UPDATE therapeutic_assessment_evidence_items SET visibility_scope_json = ? WHERE id = ?",
                ('["participant"]', item["id"]),
            )
            conn.commit()
    review = client.post(
        f"/api/therapeutic-assessment/evidence/{item['id']}/review",
        headers={**headers["supervisor"], "Idempotency-Key": "review"},
        json={"decision": "approved", "expected_version": 1},
    )
    assert review.status_code == 404
