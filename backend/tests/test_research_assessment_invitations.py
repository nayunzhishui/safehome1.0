"""Researchers see participants' scales and send scale invitations; synthetic accounts only."""

import importlib
import sys
from pathlib import Path

import pytest


PROJECT_ROOT = Path(__file__).resolve().parents[2]
BACKEND_ROOT = PROJECT_ROOT / "backend"
OWNER_CODE = "synthetic-owner-claim-0002"
WORKSPACE = {"X-SafeHome-Researcher-Workspace": "1"}


def _fresh_app(tmp_path, monkeypatch):
    sys.path.insert(0, str(BACKEND_ROOT))
    for name in list(sys.modules):
        if name in {"app", "config", "database", "models"} or name.startswith("routes.") or name.startswith("services."):
            sys.modules.pop(name, None)
    monkeypatch.setenv("APP_ENV", "development")
    monkeypatch.setenv("DB_PROVIDER", "sqlite")
    monkeypatch.delenv("WECHAT_APPID", raising=False)
    monkeypatch.delenv("WECHAT_SECRET", raising=False)
    monkeypatch.setenv("OWNER_CLAIM_CODE", OWNER_CODE)
    monkeypatch.setenv("RESEARCH_PARTICIPANT_SCOPE", "all")
    monkeypatch.setenv("DATABASE_PATH", str(tmp_path / "research-invitations.sqlite3"))
    monkeypatch.setenv("CONTENT_DIR", str(PROJECT_ROOT / "content"))
    return importlib.import_module("app").create_app(config_overrides={"DEPLOYMENT_CHANNEL": "internal_admin"})


def _wechat_login(client, code):
    response = client.post("/api/auth/wechat-login", json={"code": code, "nickname": f"合成-{code}"})
    assert response.status_code == 200, response.get_json()
    data = response.get_json()["data"]
    return data["user"], {"Authorization": f"Bearer {data['token']}"}


def test_researcher_sends_a_catalog_scale_and_reads_the_answers(tmp_path, monkeypatch):
    client = _fresh_app(tmp_path, monkeypatch).test_client()
    _, owner_headers = _wechat_login(client, "invite-owner")
    claim = client.post("/api/auth/owner-claim", headers=owner_headers, json={"code": OWNER_CODE})
    owner = {"Authorization": f"Bearer {claim.get_json()['data']['token']}", **WORKSPACE}
    participant, participant_headers = _wechat_login(client, "invite-participant")
    _, bystander_headers = _wechat_login(client, "invite-bystander")

    # The sendable list is the same list 测一测 shows participants.
    catalog = client.get("/api/research/assessment-catalog", headers=owner).get_json()["data"]["items"]
    offered = client.get("/api/assessments", headers=participant_headers).get_json()["data"]["items"]
    assert [item["id"] for item in catalog] == [item["id"] for item in offered]
    worksheet_id = min(catalog, key=lambda item: item["question_count"])["id"]

    # A brand-new account has no records but is still found by search.
    found = client.get("/api/research/participants?q=invite-participant", headers=owner).get_json()["data"]["items"]
    assert [item["user_id"] for item in found] == [participant["id"]]

    invitations = f"/api/research/participants/{participant['id']}/assessment-invitations"
    showcase_only = client.post(invitations, headers={**bystander_headers, **WORKSPACE}, json={"worksheet_id": worksheet_id})
    assert showcase_only.status_code == 403
    assert showcase_only.get_json()["error"]["code"] == "formal_role_required"
    assert client.post(invitations, headers=owner, json={"worksheet_id": "not-in-catalog"}).status_code == 400

    sent = client.post(invitations, headers=owner, json={"worksheet_id": worksheet_id})
    assert sent.status_code == 201, sent.get_json()
    message = sent.get_json()["data"]
    assert (message["message_type"], message["source_type"], message["source_id"]) == ("assessment_invitation", "assessment_worksheet", worksheet_id)
    again = client.post(invitations, headers=owner, json={"worksheet_id": worksheet_id})
    assert again.status_code == 409
    assert again.get_json()["error"]["code"] == "assessment_invitation_pending"
    assert client.get(f"/api/messages/{message['id']}", headers=participant_headers).get_json()["data"]["source_id"] == worksheet_id

    worksheet = client.get(f"/api/assessments/{worksheet_id}", headers=participant_headers).get_json()["data"]
    answers = [
        {"question_id": question["id"], "value": question["options"][0]["value"] if question.get("options") else "合成回答"}
        for question in worksheet["questions"]
    ]
    submitted = client.post("/api/assessment-results", headers=participant_headers, json={"worksheet_id": worksheet_id, "answers": answers})
    assert submitted.status_code == 201, submitted.get_json()

    state = client.get(invitations, headers=owner).get_json()["data"]["items"][0]
    assert state["state"] == "completed" and state["result_id"]
    withdrawal = f"{invitations}/{message['id']}/withdraw"
    denied = client.post(withdrawal, headers={**bystander_headers, **WORKSPACE}, json={})
    assert denied.status_code == 403 and denied.get_json()["error"]["code"] == "formal_role_required"
    rejected = client.post(withdrawal, headers={"Authorization": owner["Authorization"]}, json={})
    assert rejected.status_code == 409
    assert rejected.get_json()["error"]["code"] == "assessment_invitation_completed"
    detail = client.get(f"/api/research/participants/{participant['id']}/assessments/{state['result_id']}", headers=owner).get_json()["data"]
    assert len(detail["answers"]) == len(worksheet["questions"])
    assert all(item["prompt"] and item["answer"] for item in detail["answers"])

    filtered = client.get(f"/api/research/participants?worksheet_id={worksheet_id}", headers=owner).get_json()["data"]["items"]
    assert [item["user_id"] for item in filtered] == [participant["id"]]
    other = next(item["id"] for item in catalog if item["id"] != worksheet_id)
    assert client.get(f"/api/research/participants?worksheet_id={other}", headers=owner).get_json()["data"]["items"] == []

    # Exports carry every question with its answer and score; typed answers stay out.
    open_sheet = next(item for item in offered if item["id"] == "attribution_style_student_36")
    open_questions = client.get(f"/api/assessments/{open_sheet['id']}", headers=participant_headers).get_json()["data"]["questions"]
    typed_cause = "合成的原因描述"
    open_answers = [
        {"question_id": question["id"], "value": question["options"][0]["value"] if question.get("options") else typed_cause}
        for question in open_questions
    ]
    assert client.post("/api/assessment-results", headers=participant_headers, json={"worksheet_id": open_sheet["id"], "answers": open_answers}).status_code == 201

    items_csv = client.get("/api/admin/export?type=assessment_items", headers=owner).get_data(as_text=True)
    lines = items_csv.lstrip("﻿").splitlines()
    assert lines[0].startswith("result_id,anonymous_id,worksheet_id,worksheet_title,question_no,question_id,question_text")
    assert len(lines) - 1 == len(worksheet["questions"]) + len(open_questions)
    assert worksheet["questions"][0]["prompt"] in items_csv
    assert typed_cause not in items_csv and participant["id"] not in items_csv

    wide_csv = client.get(f"/api/admin/export?type=assessment_wide&worksheet_id={worksheet_id}", headers=owner).get_data(as_text=True)
    wide_lines = wide_csv.lstrip("﻿").splitlines()
    assert wide_lines[0].startswith("result_id,anonymous_id,created_at,total_score") and "Q1 " in wide_lines[0]
    assert len(wide_lines) == 2
    assert client.get("/api/admin/export?type=assessment_wide", headers=owner).status_code == 400

    # One row per person; a scale filled twice keeps both, labelled 第1次/第2次.
    assert client.post("/api/assessment-results", headers=participant_headers, json={"worksheet_id": worksheet_id, "answers": answers}).status_code == 201
    person_csv = client.get(
        f"/api/admin/export?type=assessment_person_wide&worksheet_ids={worksheet_id},{open_sheet['id']}", headers=owner
    ).get_data(as_text=True)
    person_lines = person_csv.lstrip("﻿").splitlines()
    assert len(person_lines) == 2 and person_lines[0].startswith("anonymous_id,")
    assert "·第1次·总分" in person_lines[0] and "·第2次·填写时间(北京)" in person_lines[0]
    assert person_lines[0].index(worksheet["display_title"]) < person_lines[0].index(open_sheet["display_title"])

    # Participants' own text needs a confirmation every time and comes out with identifiers masked.
    diary = client.post(
        "/api/diaries",
        headers=participant_headers,
        json={"scene": "家里", "event_description": "合成日记，联系我 13800000000", "parent_emotion": "着急"},
    )
    assert diary.status_code == 201, diary.get_json()
    unconfirmed = client.get("/api/admin/export?type=texts&source=diaries", headers=owner)
    assert unconfirmed.status_code == 409
    assert unconfirmed.get_json()["error"]["code"] == "raw_text_export_confirmation_required"
    diary_csv = client.get("/api/admin/export?type=texts&source=diaries&confirm_raw_text=1", headers=owner).get_data(as_text=True)
    assert "合成日记" in diary_csv and "[手机号已去标识]" in diary_csv
    assert "13800000000" not in diary_csv and participant["id"] not in diary_csv
    typed_csv = client.get("/api/admin/export?type=texts&source=assessment_answers&confirm_raw_text=1", headers=owner).get_data(as_text=True)
    assert typed_cause in typed_csv


def _submit(conn, user_id, worksheet_id):
    from database import now_iso
    conn.execute(
        """INSERT INTO assessment_results
           (id, user_id, worksheet_id, worksheet_title, answers_json, scores_json, created_at)
           VALUES (?, ?, ?, '合成量表', '[]', '{}', ?)""",
        (f"result-{worksheet_id}", user_id, worksheet_id, now_iso()),
    )


def test_withdrawal_binding_authority_and_audit(tmp_path, monkeypatch):
    app = _fresh_app(tmp_path, monkeypatch)
    from database import get_connection
    from services.message_service import create_message
    from services import research_assessment_service as invitations

    sender = {"id": "staff", "role": "researcher"}
    supervisor = {"id": "reviewer", "role": "supervisor"}
    withdraw = invitations.withdraw_assessment_invitation
    with app.app_context(), get_connection() as conn:
        mid = invitations.send_assessment_invitation(conn, sender, "person", {"id": "sheet"})["id"]
        other = create_message(conn, "person", "其它消息", sender_id=sender["id"])["id"]
        for actor, uid, message, reason, status, code in [
            (sender, "other", mid, "", 404, "not_found"),
            (sender, "person", other, "", 404, "not_found"),
            ({"id": "peer", "role": "researcher"}, "person", mid, "", 403, "forbidden"),
            ({**sender, "original_role": "parent"}, "person", mid, "", 403, "forbidden"),
            (sender, "person", mid, "测" * 501, 400, "validation_error"),
        ]:
            with pytest.raises(invitations.ResearchAssessmentError) as error:
                withdraw(conn, actor, uid, message, reason=reason)
            assert (error.value.status, error.value.code) == (status, code)
        first = withdraw(conn, supervisor, "person", mid, reason="合成私密原因")
        assert first["state"] == "withdrawn" and first["already_withdrawn"] is False
        _submit(conn, "person", "sheet")
        # A concurrent older message reader might overwrite status after withdrawal.
        conn.execute("UPDATE messages SET status = 'read' WHERE id = ?", (mid,))
        second = withdraw(conn, sender, "person", mid)
        assert second["already_withdrawn"] is True
        item, = invitations.list_assessment_invitations(conn, "person")
        for record in (first, second, item):
            assert record["state"] == "withdrawn"
            assert record["result_id"] is None and record["completed_at"] is None
        audit, = conn.execute(
            "SELECT metadata_json FROM audit_logs WHERE action = 'research_assessment_invitation_withdrawn'"
        ).fetchall()
        assert "合成私密原因" not in audit["metadata_json"]
        assert conn.execute("SELECT withdrawn_at FROM messages WHERE id = ?", (mid,)).fetchone()["withdrawn_at"]


def test_completion_between_lookup_and_conditional_update_wins(tmp_path, monkeypatch):
    app = _fresh_app(tmp_path, monkeypatch)
    from database import get_connection
    from services import research_assessment_service as invitations

    actor = {"id": "admin", "role": "admin"}
    with app.app_context(), get_connection() as conn:
        mid = invitations.send_assessment_invitation(conn, actor, "person", {"id": "sheet"})["id"]
        conn.commit()

        class SubmitBeforeUpdate:
            def execute(self, sql, params):
                if sql.strip().startswith("UPDATE messages"):
                    with get_connection() as participant:
                        _submit(participant, "person", "sheet")
                return conn.execute(sql, params)

        with pytest.raises(invitations.ResearchAssessmentError) as error:
            invitations.withdraw_assessment_invitation(SubmitBeforeUpdate(), actor, "person", mid)
        assert (error.value.status, error.value.code) == (409, "assessment_invitation_completed")
        item, = invitations.list_assessment_invitations(conn, "person")
        assert item["state"] == "completed" and item["result_id"] == "result-sheet"
        assert not conn.execute("SELECT 1 FROM audit_logs WHERE action = 'research_assessment_invitation_withdrawn'").fetchone()


def test_concurrent_withdrawals_commit_only_one_audit(tmp_path, monkeypatch):
    from concurrent.futures import ThreadPoolExecutor
    from threading import Barrier

    app = _fresh_app(tmp_path, monkeypatch)
    from database import get_connection
    from services import research_assessment_service as invitations

    actor = {"id": "staff", "role": "researcher"}
    with app.app_context(), get_connection() as conn:
        mid = invitations.send_assessment_invitation(conn, actor, "person", {"id": "sheet"})["id"]
    barrier = Barrier(2)

    def request():
        with app.app_context(), get_connection() as db:
            barrier.wait(timeout=5)
            return invitations.withdraw_assessment_invitation(db, actor, "person", mid)["already_withdrawn"]

    with ThreadPoolExecutor(max_workers=2) as pool:
        futures = [pool.submit(request) for _ in range(2)]
        assert sorted(f.result(timeout=10) for f in futures) == [False, True]
    with app.app_context(), get_connection() as conn:
        assert conn.execute(
            "SELECT COUNT(*) AS n FROM audit_logs WHERE action = 'research_assessment_invitation_withdrawn'"
        ).fetchone()["n"] == 1
