import importlib
import sys
from pathlib import Path
from conftest import admin_bearer_headers


PROJECT_ROOT = Path(__file__).resolve().parents[2]
BACKEND_ROOT = PROJECT_ROOT / "backend"
MINIPROGRAM_ROOT = PROJECT_ROOT / "apps" / "miniprogram"


def _fresh_app(tmp_path, monkeypatch):
    sys.path.insert(0, str(BACKEND_ROOT))
    for name in list(sys.modules):
        if name in {"app", "config", "database", "models"} or name.startswith("routes.") or name.startswith("services."):
            sys.modules.pop(name, None)
    monkeypatch.setenv("APP_ENV", "development")
    monkeypatch.delenv("WECHAT_APPID", raising=False)
    monkeypatch.delenv("WECHAT_SECRET", raising=False)
    monkeypatch.setenv("DATABASE_PATH", str(tmp_path / "safehome-test.sqlite3"))
    monkeypatch.setenv("CONTENT_DIR", str(PROJECT_ROOT / "content"))
    module = importlib.import_module("app")
    return module.create_app(config_overrides={"DEPLOYMENT_CHANNEL": "internal_admin"})


def test_wechat_login_dev_fallback_creates_parent_user(tmp_path, monkeypatch):
    app = _fresh_app(tmp_path, monkeypatch)
    client = app.test_client()

    response = client.post("/api/auth/wechat-login", json={"code": "dev-code-1", "nickname": "微信家长"})

    assert response.status_code == 200
    data = response.get_json()["data"]
    assert data["token"]
    assert data["dev_fallback"] is True
    assert data["user"]["role"] == "parent"
    assert data["user"]["nickname"] == "微信家长"


def test_production_checkin_rejects_closed_card_without_claim_and_replays_saved_receipt(tmp_path, monkeypatch):
    app = _fresh_app(tmp_path, monkeypatch)
    client = app.test_client()
    login = client.post("/api/auth/wechat-login", json={"code": "synthetic-card-owner"}).get_json()["data"]
    app.config.update(APP_ENV="production", MINOR_SAFEGUARDS_ENFORCED=False, SHOWCASE_TRAINING_CARDS_OPEN=False)
    import services.card_service as cards
    from database import get_connection

    card = {"id": "synthetic-card", "enabled": False, "review_status": "production_approved"}
    monkeypatch.setattr(cards, "load_content_json", lambda filename: {"cards": [card]})
    # Production only shows cards the content sync has copied into the database; treat this one as synced.
    monkeypatch.setattr(cards, "_database_card_ids", lambda: {card["id"]})
    headers = {"Authorization": "Bearer " + login["token"], "Idempotency-Key": "synthetic-card-checkin"}
    response = client.post("/api/checkins", json={"card_id": card["id"]}, headers=headers)
    assert response.status_code == 409
    assert response.get_json()["error"]["code"] == "card_not_available"
    with get_connection() as conn:
        assert conn.execute("SELECT COUNT(*) FROM checkins WHERE user_id = ?", (login["user"]["id"],)).fetchone()[0] == 0
    card["enabled"] = True
    saved = client.post("/api/checkins", json={"card_id": card["id"]}, headers=headers)
    assert saved.status_code == 201
    card["enabled"] = False
    replay = client.post("/api/checkins", json={"card_id": card["id"]}, headers=headers)
    assert replay.status_code == 200
    assert replay.get_json()["data"]["id"] == saved.get_json()["data"]["id"]
    assert replay.get_json()["data"]["idempotency_replayed"] is True


def test_profile_stats_and_messages_flow(tmp_path, monkeypatch):
    app = _fresh_app(tmp_path, monkeypatch)
    client = app.test_client()

    from database import get_connection
    from services.message_service import create_message

    with get_connection() as conn:
        message = create_message(conn, "demo-parent", title="老师补充反馈已更新", body="请查看补充说明。")
        conn.commit()

    stats_response = client.get("/api/profile/stats?user_id=demo-parent")
    assert stats_response.status_code == 200
    stats = stats_response.get_json()["data"]
    assert stats["unread_message_count"] == 1
    assert "诊断" in stats["boundary_notice"]

    anonymous_response = client.get("/api/messages?user_id=demo-parent")
    assert anonymous_response.status_code == 401

    login_response = client.post("/api/auth/wechat-login", json={"code": "message-owner-code", "nickname": "消息用户"})
    token = login_response.get_json()["data"]["token"]
    user_id = login_response.get_json()["data"]["user"]["id"]
    with get_connection() as conn:
        owner_message = create_message(conn, user_id, title="给登录用户的消息", body="只允许本人查看。")
        conn.commit()

    list_response = client.get(f"/api/messages?user_id={user_id}", headers={"Authorization": f"Bearer {token}"})
    assert list_response.status_code == 200
    listed = list_response.get_json()["data"]
    assert listed["unread_count"] == 1
    assert listed["items"][0]["id"] == owner_message["id"]

    forbidden_response = client.get("/api/messages?user_id=demo-parent", headers={"Authorization": f"Bearer {token}"})
    assert forbidden_response.status_code == 200
    assert [item["id"] for item in forbidden_response.get_json()["data"]["items"]] == [owner_message["id"]]  # Authenticated identity overrides a forged query owner.

    detail_response = client.get(f"/api/messages/{owner_message['id']}?user_id={user_id}", headers={"Authorization": f"Bearer {token}"})
    assert detail_response.status_code == 200
    assert detail_response.get_json()["data"]["status"] == "read"


def test_miniprogram_message_list_uses_cloudbase_safe_page_size_parameter():
    page = (MINIPROGRAM_ROOT / "subpackages/tools/pages/messages/index.js").read_text(encoding="utf-8")

    assert "page_size: 50" in page
    assert "limit: 50" not in page


def test_admin_worksheet_crud_and_assessment_results_endpoint(tmp_path, monkeypatch):
    app = _fresh_app(tmp_path, monkeypatch)
    client = app.test_client()
    headers = admin_bearer_headers(app)

    blocked_create = client.post(
        "/api/admin/worksheets",
        headers=headers,
        json={
            "id": "blocked_open_scale",
            "display_title": "不应直接开放的量表",
            "enabled_for_user": True,
        },
    )
    assert blocked_create.status_code == 400
    assert blocked_create.get_json()["error"]["code"] == "review_required"

    create_response = client.post(
        "/api/admin/worksheets",
        headers=headers,
        json={
            "id": "admin_test_scale",
            "display_title": "后台测试量表",
            "source_title": "后台测试量表",
            "category": "支持性测评",
            "enabled_for_user": False,
            "review_status": "pilot_review_required",
            "profile_model_id": "test_profile_model",
            "questions": [],
            "sections": [],
            "recommended_card_ids": ["emotion_naming_parent"],
            "boundary_notice": "只用于支持性自我理解，不用于诊断。",
            "result_disclaimer": "不替代专业咨询。",
        },
    )
    assert create_response.status_code == 201
    created = create_response.get_json()["data"]
    assert created["profile_model_id"] == "test_profile_model"
    assert created["enabled_for_user"] is False

    direct_enable_response = client.put(
        "/api/admin/worksheets/admin_test_scale",
        headers=headers,
        json={"enabled_for_user": True},
    )
    assert direct_enable_response.status_code == 400
    assert direct_enable_response.get_json()["error"]["code"] == "review_required"

    update_response = client.put(
        "/api/admin/worksheets/admin_test_scale",
        headers=headers,
        json={"display_title": "后台测试量表已更新", "enabled_for_user": False},
    )
    assert update_response.status_code == 200
    updated = update_response.get_json()["data"]
    assert updated["display_title"] == "后台测试量表已更新"
    assert updated["enabled_for_user"] is False

    delete_response = client.delete("/api/admin/worksheets/admin_test_scale", headers=headers)
    assert delete_response.status_code == 200
    disabled = delete_response.get_json()["data"]
    assert disabled["enabled_for_user"] is False
    assert disabled["review_status"] == "disabled"

    results_response = client.get("/api/admin/assessment-results", headers=headers)
    assert results_response.status_code == 200
    body = results_response.get_json()["data"]
    assert "items" in body
    assert "count" in body


def test_hidden_admin_worksheet_is_not_visible_or_submittable_to_users(tmp_path, monkeypatch):
    app = _fresh_app(tmp_path, monkeypatch)
    client = app.test_client()
    headers = admin_bearer_headers(app)

    response = client.post(
        "/api/admin/worksheets",
        headers=headers,
        json={
            "id": "hidden_test_scale",
            "display_title": "隐藏测试量表",
            "source_title": "隐藏测试量表",
            "category": "支持性测评",
            "questions": [{"id": "q1", "prompt": "测试题", "options": [{"value": "1", "score": 1}]}],
            "sections": [],
            "boundary_notice": "只用于测试。",
            "result_disclaimer": "不替代专业咨询。",
        },
    )
    assert response.status_code == 201
    assert response.get_json()["data"]["enabled_for_user"] is False

    list_response = client.get("/api/assessments")
    ids = [item["id"] for item in list_response.get_json()["data"]["items"]]
    assert "hidden_test_scale" not in ids

    detail_response = client.get("/api/assessments/hidden_test_scale")
    assert detail_response.status_code == 404

    login_response = client.post("/api/auth/wechat-login", json={"code": "hidden-submit-user"})
    token = login_response.get_json()["data"]["token"]

    submit_response = client.post(
        "/api/assessment-results",
        headers={"Authorization": f"Bearer {token}"},
        json={
            "user_id": "hidden-submit-user",
            "worksheet_id": "hidden_test_scale",
            "answers": [{"question_id": "q1", "prompt": "测试题", "value": "1", "score": 1}],
        },
    )
    assert submit_response.status_code == 400
    assert submit_response.get_json()["error"]["code"] == "assessment_not_enabled"


def test_admin_worksheet_review_reset_and_conditional_writes(tmp_path, monkeypatch):
    app = _fresh_app(tmp_path, monkeypatch)
    client = app.test_client()
    headers = admin_bearer_headers(app)
    from database import get_connection

    route = "/api/admin/worksheets"
    for index, change in enumerate((
        {"questions": [{"id": "q", "prompt": "合成题项"}]}, {"scoring": "new rule"},
        {"dimensions": [{"id": "synthetic"}]}, {"recommended_card_ids": ["synthetic"]},
        {"dimension_score_method": "mean"}, {"scoring_notes": {"reverse": [1]}},
    )):
        key = f"synthetic-review-{index}"
        endpoint = f"{route}/{key}"
        created = client.post(route, headers=headers, json={"id": key, "review_status": "approved"})
        assert created.status_code == 201
        data = created.get_json()["data"]
        assert data["review_status"] == "pilot_review_required" and not data["enabled_for_user"]
        version = data["updated_at"]
        with get_connection() as conn:
            conn.execute(
                "UPDATE assessment_worksheets SET review_status = 'approved', enabled_for_user = ? WHERE id = ?",
                (index % 2, key),
            )
            conn.commit()
        assert client.post(route, headers=headers, json={"id": key}).status_code == 409
        updated = client.put(endpoint, headers=headers, json={
            **change, "review_status": "approved", "expected_updated_at": version,
        })
        assert updated.status_code == 200, updated.get_json()
        saved = updated.get_json()["data"]
        assert saved["review_status"] == "pilot_review_required" and not saved["enabled_for_user"]
        assert saved["updated_at"] != version
        stale = {"expected_updated_at": version}
        assert client.put(endpoint, headers=headers, json={**stale, "review_note": "旧版"}).status_code == 409
        assert client.delete(endpoint, headers=headers, json=stale).status_code == 409
        disabled = client.delete(endpoint, headers=headers, query_string={"expected_updated_at": saved["updated_at"]})
        assert disabled.status_code == 200 and disabled.get_json()["data"]["review_status"] == "disabled"
        with get_connection() as conn:
            assert conn.execute(
                "SELECT COUNT(*) FROM audit_logs WHERE target_type = 'assessment_worksheet' AND target_id = ?", (key,)
            ).fetchone()[0] == 3


def test_admin_worksheet_validation_paging_and_access(tmp_path, monkeypatch):
    app = _fresh_app(tmp_path, monkeypatch)
    client = app.test_client()
    headers = admin_bearer_headers(app)
    route = "/api/admin/worksheets"
    for bad in ([], {"id": "a" * 129}, {"id": 1}, {"id": "x", "questions": "bad"},
                {"id": "x", "sections": [[]]}, {"id": "x", "enabled_for_user": "false"}):
        assert client.post(route, json=bad, headers=headers).status_code == 400
    for key in ("a" * 128, "test-b"):
        assert client.post(route, headers=headers, json={
            "id": key, "display_title": "SYNTHETIC_TITLE", "category": "synthetic",
        }).status_code == 201
    assert client.put(route + "/test-b", json={"review_status": "approved"}, headers=headers).status_code == 400
    assert client.delete(route + "/test-b", json=[], headers=headers).status_code == 400
    for query in ({"limit": 101}, {"offset": -1}, {"q": "x" * 101}, {"enabled_for_user": "bad"}):
        assert client.get(route, headers=headers, query_string=query).status_code == 400
    page = client.get(route, headers=headers, query_string={
        "q": "SYNTHETIC_", "category": "synthetic", "limit": 1, "offset": 1, "enabled_for_user": "0",
    }).get_json()["data"]
    assert page["count"] == 1 and page["total_count"] == 2 and not page["has_more"]
    login = client.post("/api/auth/wechat-login", json={"code": "synthetic-parent"}).get_json()["data"]
    parent = {"Authorization": "Bearer " + login["token"], "X-SafeHome-Researcher-Workspace": "1"}
    assert client.get(route, headers=parent).status_code == 403
