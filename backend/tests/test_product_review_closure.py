"""Contract checks for the SafeHome product follow-up (local synthetic data only)."""

from datetime import timedelta

import pytest

from test_admin01_operations_and_work_items import _get
from test_admin02_feedback_workbench import DETAIL, REASON, assign, c, data, post
from test_feedback_revision_identity import _act as participant_action
from test_group_insights_population import NOW, _person, sample
from test_offline_evidence_packages import _change, _package, _status, bench
from test_task36_online_analysis_views import _catalog, _fresh_app, _seed, _snapshot
from test_work_item_source_lifecycle import _act as staff_action


@pytest.mark.parametrize("state", ["active", "main_withdrawn", "participant_withdrawn", "superseded"])
def test_feedback_review_surfaces_agree_on_current_evaluation(c, state):
    from database import get_connection

    assign(c)
    path = "queues?queue=feedback_review"
    item = _get(c.client, c.supervisor, path)["items"][0]
    assert staff_action(c.client, c.supervisor, item, "claim").status_code == 200
    if state in {"main_withdrawn", "participant_withdrawn"}:
        # Retained records may have only one of the two withdrawal markers.
        with c.app.app_context(), get_connection() as conn:
            main = "withdrawn" if state == "main_withdrawn" else "active"
            participant = "withdrawn" if state == "participant_withdrawn" else "visible"
            conn.execute("UPDATE feedback_ledger SET status=?, participant_status=? WHERE id=?",
                         (main, participant, c.entry))
            conn.commit()
    elif state == "superseded":
        replacement = data(participant_action(c))
        assert replacement["supersedes_id"] == c.entry and replacement["evaluation"] == "partly_matches"

    actionable = state == "active"
    send = staff_action(c.client, c.supervisor, item, "send_participant_message", 1,
                        title="合成处理进度", body="本地合成测试。")
    assert send.status_code == (200 if actionable else 409)
    detail = data(c.client.get(DETAIL, headers=c.supervisor))
    assert detail["can_review"] is actionable
    if state.endswith("_withdrawn"):
        assert detail["active_evaluation"] is None
        assert detail["evaluation_history"][0]["reason_redacted"]
        assert REASON not in str(detail)
    else:
        current = c.entry if actionable else replacement["id"]
        assert detail["active_evaluation"]["id"] == current
    filtered = data(c.client.get("/api/feedback?evaluation=pending_review", headers=c.supervisor))
    ops = _get(c.client, c.supervisor, "operations")["activity_summary"]
    assert filtered["pending_review_count"] == filtered["total"] == int(actionable)
    assert ops["pending_feedback_reviews"] == _get(c.client, c.supervisor, path)["total"] == int(actionable)
    if not actionable:
        history = _get(c.client, c.supervisor, path + "&status=all")["items"]
        assert history[0]["id"] == item["id"] and history[0]["resolution_code"] == "source_resolved"
    review = post(c, "workbench-closure-review", headers=c.supervisor)
    assert review.status_code == (200 if actionable else 409)
    with c.app.app_context(), get_connection() as conn:
        assert conn.execute("SELECT COUNT(*) FROM messages WHERE source_id=?", (item["id"],)).fetchone()[0] == int(actionable)
        assert conn.execute("SELECT 1 FROM feedback_ledger WHERE id=?", (c.entry,)).fetchone()


@pytest.mark.parametrize("state", ["available", "deleted", "unverified", "suspended"])
def test_job_receipt_uses_current_artifact_projection(tmp_path, monkeypatch, state):
    app = _fresh_app(tmp_path, monkeypatch)
    assert app.config["DB_PROVIDER"] == "sqlite" and str(tmp_path) in str(app.config["DATABASE_PATH"])
    client, headers = app.test_client(), _seed(app)
    from database import get_connection

    base = "/api/research/analysis"
    operator = headers["admin-f14"]
    authorized = headers["researcher-f14"]
    outsider = headers["researcher-other-f14"]
    pipeline = _catalog(client, headers)["pipelines"][0]
    payload = {
        "snapshot_id": _snapshot(client, headers),
        "analysis_type": pipeline["analysis_type"],
        "analysis_version": pipeline["analysis_version"],
        "resource_hash": pipeline["resource_hash"],
        "parameters": {"minimum_count": 5, "synthetic_sample_size": 20},
    }
    request_headers = {**authorized, "Idempotency-Key": "product-review-receipt"}
    queued = data(client.post(base + "/jobs", headers=request_headers, json=payload), 201)
    assert queued["status"] == "queued" and queued["result_artifact_id"] is None
    job_path = base + "/jobs/" + queued["id"]
    completed = data(client.post(job_path + "/execute-synthetic", headers=operator))
    artifact_id = completed["result_artifact_id"]
    artifact_path = base + "/artifacts/" + artifact_id
    original = data(client.get(artifact_path, headers=authorized))
    assert original["id"] == artifact_id and original["metrics"]["result"]["data_mode"] == "project_owned_synthetic_only"
    assert client.get(artifact_path, headers=outsider).status_code == 404
    assert client.post(base + "/jobs", headers={**outsider, "Idempotency-Key": "out-of-scope"},
                       json=payload).status_code == 404

    if state == "deleted":
        data(client.delete(artifact_path, headers=operator, json={"reason_code": "correction"}))
    elif state == "unverified":
        with app.app_context(), get_connection() as conn:
            conn.execute("UPDATE research_analysis_artifacts SET artifact_hash=? WHERE id=?",
                         ("0" * 64, artifact_id))
            conn.commit()
    elif state == "suspended":
        suspended = data(client.post(job_path + "/suspend", headers=operator))
        assert suspended["status"] == "suspended" and suspended["result_artifact_id"] is None
        assert client.post(job_path + "/recover", headers=operator,
                           json={"reason_code": "operator_retry"}).status_code == 409

    expected = artifact_id if state == "available" else None
    retry = data(client.post(base + "/jobs", headers=request_headers, json=payload))
    detail = data(client.get(job_path, headers=authorized))
    page = data(client.get(base + "/jobs", headers=authorized))
    assert retry["id"] == detail["id"] == queued["id"]
    assert retry["status"] == detail["status"]
    assert retry["result_artifact_id"] == detail["result_artifact_id"] == page["items"][0]["result_artifact_id"] == expected
    assert ("artifact" not in retry) and (detail["artifact"] is None) == (expected is None)
    assert client.get(artifact_path, headers=authorized).status_code == (200 if expected else 410)

    if state == "suspended":
        canceled = data(client.post(job_path + "/cancel", headers=operator))
        assert canceled["status"] == "canceled" and canceled["result_artifact_id"] is None
        assert data(client.get(job_path, headers=authorized))["result_artifact_id"] is None
    with app.app_context(), get_connection() as conn:
        job = conn.execute("SELECT result_artifact_id FROM research_analysis_jobs WHERE id=?",
                           (queued["id"],)).fetchone()
        assert job["result_artifact_id"] == artifact_id
        assert conn.execute("SELECT COUNT(*) FROM research_analysis_artifacts WHERE job_id=?",
                            (queued["id"],)).fetchone()[0] == 1


def test_group_windows_use_ingestion_time_and_distinct_cell_and_week_support(sample):
    _, conn, service = sample
    ages = [0] * 5 + [2] * 4 + [9, 60, 120, 240]
    for index, age in enumerate(ages):
        _person(conn, index, created=NOW - timedelta(days=age), intensity=[0, 1, 10][index % 3])
    # One record was entered this week for an older event; never infer missing
    # source or event time from its label or private contents.
    conn.execute("UPDATE emotion_diaries SET event_time=? WHERE id='synthetic-group-0-diary'",
                 ((NOW - timedelta(days=50)).isoformat(),))
    conn.execute("""UPDATE emotion_diaries SET parent_emotion='无奈'
                    WHERE id IN ('synthetic-group-0-diary', 'synthetic-group-1-diary')""")

    def window(days):
        return service.build_group_insights(conn, window_days=days, scope_clause="1 = 1",
                                            scope_params=[], scope_label="synthetic", now=NOW)

    groups = [window(days) for days in (30, 90, 180, 365)]
    assert [group["record_count"] for group in groups] == [10, 11, 12, 13]
    assert all(group["record_count"] == group["usable_record_count"] for group in groups)
    trend = groups[0]["affect"]["weekly_trend"]
    assert trend["suppressed_week_count"] == 2
    assert [(item["week_start"], item["participant_count"]) for item in trend["items"]] == [(NOW.date().isoformat(), 5)]
    assert "无力疲惫" not in {item["label"] for item in groups[0]["affect"]["emotions"]}
    conn.execute("UPDATE emotion_diaries SET parent_emotion='无奈' WHERE id='synthetic-group-2-diary'")
    categories = {item["label"]: item["participant_count"] for item in window(30)["affect"]["emotions"]}
    assert categories["无力疲惫"] == 3


def test_release_gate_distinguishes_never_built_from_stale_without_approval(bench):
    app, client, roles = bench
    original = _status(client, roles["researcher-a"])
    assert original["latest"] is None and "重新生成" not in original["boundary_notice"]
    assert original["gate_state"] == "not_generated" and original["stale_reason"] is None
    saved = _package(client, roles["supervisor-a"])
    current = _status(client, roles["researcher-a"])
    assert current["latest"]["id"] == saved["id"]
    assert current["gate_state"] == "ready" and current["stale_reason"] is None
    assert not current["runtime_activation_allowed"] and not current["production_release_approved"]
    _change(app, "UPDATE offline_model_release_gate_runs SET artifact_hash=? WHERE id=?",
            ("0" * 64, saved["id"]))
    stale = _status(client, roles["researcher-a"])
    assert stale["latest"] is None
    assert stale["gate_state"] == "stale" and "重新生成" in stale["stale_reason"]
    assert "已有历史检查包" in stale["boundary_notice"] and "重新生成" in stale["boundary_notice"]
    assert not stale["runtime_activation_allowed"] and not stale["production_release_approved"]
