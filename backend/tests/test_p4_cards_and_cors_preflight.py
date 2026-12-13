# Author: Antigravity | Date: 2026-12-03 | Tool created by Antigravity
import importlib
import json
import shutil
import sys
from pathlib import Path

import pytest


PROJECT_ROOT = Path(__file__).resolve().parents[2]
BACKEND_ROOT = PROJECT_ROOT / "backend"
ORIGIN = "http://127.0.0.1:5173"
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))


@pytest.fixture
def app(tmp_path, monkeypatch):
    for name in list(sys.modules):
        if name in {"app", "config", "database", "models"} or name.startswith("routes.") or name.startswith("services."):
            sys.modules.pop(name, None)
    monkeypatch.setenv("APP_ENV", "development")
    monkeypatch.setenv("DATABASE_PATH", str(tmp_path / "safehome-preflight.sqlite3"))
    monkeypatch.setenv("CONTENT_DIR", str(PROJECT_ROOT / "content"))
    monkeypatch.setenv("COMMERCE_ENABLED", "0")
    monkeypatch.setenv("DEPLOYMENT_CHANNEL", "public_2c")
    monkeypatch.setenv("ALLOWED_ORIGINS", ORIGIN)
    return importlib.import_module("app").app


@pytest.mark.parametrize("path", ["/api/commerce/skus", "/api/commerce/entitlements/me"])
def test_disabled_commerce_allows_cors_preflight(app, path):
    assert app.config["COMMERCE_ENABLED"] is False
    response = app.test_client().options(
        path,
        headers={
            "Origin": ORIGIN,
            "Access-Control-Request-Method": "GET",
            "Access-Control-Request-Headers": "Authorization",
        },
    )

    assert response.status_code == 204
    assert response.data == b""
    assert response.headers["Access-Control-Allow-Origin"] == ORIGIN
    assert "Authorization" in response.headers["Access-Control-Allow-Headers"]
    assert "GET" in response.headers["Access-Control-Allow-Methods"]


@pytest.mark.parametrize(
    ("method", "path"),
    [
        ("GET", "/api/commerce/skus"),
        ("GET", "/api/commerce/entitlements/me"),
        ("POST", "/api/commerce/orders"),
    ],
)
def test_disabled_commerce_keeps_business_routes_hidden(app, method, path):
    response = app.test_client().open(path, method=method, headers={"Origin": ORIGIN})

    assert response.status_code == 404
    assert response.get_json()["error"]["code"] == "not_found"


def test_commerce_lock_rejects_every_non_options_method_when_falsy(app):
    commerce = importlib.import_module("routes.commerce")
    for disabled in (False, None, 0, ""):
        app.config["COMMERCE_ENABLED"] = disabled
        for method in ("GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "TRACE"):
            with app.test_request_context("/api/commerce/skus", method=method):
                response = app.make_response(commerce._hide_when_disabled())
                assert response.status_code == 404, (disabled, method)


@pytest.mark.parametrize(("channel", "status"), [("public_2c", 404), ("contracted_2b_batch", 403)])
def test_supervision_preflight_preserves_channel_locks(app, channel, status):
    # 1) public_2c app mounts participant-only supervision blueprint: preflight passes and staff routes stay 404.
    client_2c = app.test_client()
    for path, req_method in (("/api/supervision", "POST"), ("/api/supervision/mine", "GET"), ("/api/supervision/missing/withdraw", "POST")):
        preflight = client_2c.options(
            path,
            headers={"Origin": ORIGIN, "Access-Control-Request-Method": req_method},
        )
        assert preflight.status_code == 204
        assert preflight.data == b""
        assert preflight.headers["Access-Control-Allow-Origin"] == ORIGIN
    assert client_2c.get("/api/supervision/missing").status_code == 404
    assert client_2c.post("/api/supervision", json={}).status_code == 401

    # 2) Full supervision blueprint still enforces strict channel locks on non-OPTIONS requests.
    app_module = importlib.import_module("app")
    full_app = app_module.create_app(
        config_overrides={
            "TESTING": True,
            "DEPLOYMENT_CHANNEL": "contracted_2b_batch",
            "HUMAN_REVIEW_QUEUE_ENABLED": True,
            "DUTY_SUPERVISOR_ROSTER_CONFIGURED": True,
            "SIGNED_EMERGENCY_PROTOCOL_ID": "preflight-proto",
            "ALLOWED_ORIGINS": [ORIGIN],
        },
        init_database=False,
    )
    full_app.config.update(
        DEPLOYMENT_CHANNEL=channel,
        HUMAN_REVIEW_QUEUE_ENABLED=False,
        DUTY_SUPERVISOR_ROSTER_CONFIGURED=False,
        SIGNED_EMERGENCY_PROTOCOL_ID="",
    )
    client = full_app.test_client()
    response = client.options(
        "/api/supervision",
        headers={"Origin": ORIGIN, "Access-Control-Request-Method": "POST"},
    )

    assert response.status_code == 204
    assert response.data == b""
    assert response.headers["Access-Control-Allow-Origin"] == ORIGIN
    assert client.get("/api/supervision/missing").status_code == status
    assert client.post("/api/supervision", json={}).status_code == status


@pytest.mark.parametrize("path", ["/api/cards", "/api/cards/emotion_naming"])
def test_card_endpoints_serialize_additive_clinical_fields(app, tmp_path, monkeypatch, path):
    content_dir = tmp_path / "content"
    shutil.copytree(app.config["CONTENT_DIR"], content_dir)
    cards_path = content_dir / "training_cards.json"
    payload = json.loads(cards_path.read_text(encoding="utf-8"))
    card = next(item for item in payload["cards"] if item["id"] == "emotion_naming")
    clinical_fields = {
        "today_goal": "Name one emotion before responding.",
        "anchor_15s": "Pause and notice your breathing for 15 seconds.",
        "if_then": "If tension rises, pause before speaking.",
        "hot_phrase": "I need a moment to pause.",
        "calm_phrase": "We can talk when we are ready.",
        "plan_b": "Take a short break and return later.",
        "age_bands": ["6-12", "13-18"],
        "cluster_id": "emotion_awareness",
    }
    card.update(clinical_fields)
    cards_path.write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")
    monkeypatch.setitem(app.config, "CONTENT_DIR", content_dir)
    monkeypatch.setenv("CONTENT_DIR", str(content_dir))
    monkeypatch.setattr(importlib.import_module("config").Config, "CONTENT_DIR", content_dir)

    response = app.test_client().get(path)

    assert response.status_code == 200
    data = response.get_json()["data"]
    result = next(item for item in data["items"] if item["id"] == "emotion_naming") if path == "/api/cards" else data
    assert {field: result[field] for field in clinical_fields} == clinical_fields


def _seed_user_and_token(app, username: str, role: str) -> str:
    from database import get_connection, now_iso
    from routes.auth_utils import generate_auth_token

    user_id = f"u-{username}"
    ts = now_iso()
    with app.app_context():
        with get_connection() as conn:
            conn.execute(
                """
                INSERT INTO users (id, username, role, status, auth_epoch, must_change_password, created_at, updated_at)
                VALUES (?, ?, ?, 'active', 0, 0, ?, ?)
                """,
                (user_id, username, role, ts, ts),
            )
            conn.commit()
        return generate_auth_token({"id": user_id, "role": role, "auth_epoch": 0})


@pytest.mark.parametrize("role", ["researcher", "supervisor", "admin"])
def test_named_staff_jwt_reads_profile_results_and_parent_assessments(app, role):
    token = _seed_user_and_token(app, f"staff_{role}", role)
    headers = {"Authorization": f"Bearer {token}"}
    client = app.test_client()

    res_profiles = client.get("/api/profile-results?limit=20", headers=headers)
    res_parents = client.get("/api/parent-assessments", headers=headers)

    assert res_profiles.status_code == 200
    assert isinstance(res_profiles.get_json()["data"]["items"], list)
    assert res_parents.status_code == 200
    assert isinstance(res_parents.get_json()["data"]["items"], list)


@pytest.mark.parametrize("role", ["parent", "student"])
def test_participant_jwt_blocked_from_staff_profile_and_parent_lists(app, role):
    token = _seed_user_and_token(app, f"part_{role}", role)
    headers = {"Authorization": f"Bearer {token}"}
    client = app.test_client()

    assert client.get("/api/profile-results", headers=headers).status_code == 403
    assert client.get("/api/parent-assessments", headers=headers).status_code == 403


def test_anonymous_blocked_from_profile_results_and_parent_assessments(app):
    client = app.test_client()
    assert client.get("/api/profile-results").status_code == 401
    assert client.get("/api/parent-assessments").status_code == 401


def test_profile_review_rbac_named_jwt_and_legacy_compat(app):
    client = app.test_client()
    create_res = client.post(
        "/api/profile",
        json={
            "user_id": "stu-rbac-1",
            "round": 1,
            "scores": {
                "test_anxiety": 4.2,
                "iu_score": 4.1,
                "f_score": 2.8,
                "self_compassion": 2.7,
            },
            "free_text": "考试前有些担心，愿意先做一次情绪命名。",
        },
    )
    assert create_res.status_code == 201
    profile_id = create_res.get_json()["data"]["student_profile_id"]

    parent_token = _seed_user_and_token(app, "par_rev", "parent")
    researcher_token = _seed_user_and_token(app, "res_rev", "researcher")
    supervisor_token = _seed_user_and_token(app, "sup_rev", "supervisor")
    admin_token = _seed_user_and_token(app, "adm_rev", "admin")

    # Anonymous blocked (401); parent blocked (403)
    assert client.get(f"/api/profile-results/{profile_id}/reviews").status_code == 401
    assert client.post(
        f"/api/profile-results/{profile_id}/review",
        json={"review_decision": "匿名尝试"},
    ).status_code == 401
    assert client.get(
        f"/api/profile-results/{profile_id}/reviews",
        headers={"Authorization": f"Bearer {parent_token}"},
    ).status_code == 403
    assert client.post(
        f"/api/profile-results/{profile_id}/review",
        json={"review_decision": "家长尝试"},
        headers={"Authorization": f"Bearer {parent_token}"},
    ).status_code == 403

    from database import get_connection, now_iso
    from services.research_access_service import _insert_assignment

    app.config["RESEARCH_PARTICIPANT_SCOPE"] = "assigned"
    for token in (researcher_token, supervisor_token):
        assert client.get(
            f"/api/profile-results/{profile_id}/reviews", headers={"Authorization": f"Bearer {token}"},
        ).status_code == 403
    assert client.post(
        f"/api/profile-results/{profile_id}/review", json={"note": "未分配"},
        headers={"Authorization": f"Bearer {supervisor_token}"},
    ).status_code == 403
    with app.app_context(), get_connection() as conn:
        conn.execute(
            """INSERT INTO relationship_pilot_enrollments
               (id, user_id, assessment_result_id, worksheet_id, consent_scope, status, created_at, updated_at)
               VALUES ('en-profile', 'stu-rbac-1', ?, 'student_profile_v1', 'relationship_pilot_stage2_v1',
                       'active', ?, ?)""", (create_res.get_json()["data"]["assessment_result_id"], now_iso(), now_iso()),
        )
        _insert_assignment(conn, "en-profile", "u-res_rev", "researcher", "u-adm_rev", "profile-r")
        _insert_assignment(conn, "en-profile", "u-sup_rev", "supervisor", "u-adm_rev", "profile-s")

    # Assigned researcher can read reviews, cannot post write review
    assert client.get(
        f"/api/profile-results/{profile_id}/reviews",
        headers={"Authorization": f"Bearer {researcher_token}"},
    ).status_code == 200
    assert client.post(
        f"/api/profile-results/{profile_id}/review",
        json={"review_decision": "继续观察"},
        headers={"Authorization": f"Bearer {researcher_token}"},
    ).status_code == 403

    # Supervisor and Admin JWTs can post review and record named reviewer_id
    post_sup = client.post(
        f"/api/profile-results/{profile_id}/review",
        json={"review_decision": "督导复核通过"},
        headers={"Authorization": f"Bearer {supervisor_token}"},
    )
    assert post_sup.status_code == 201
    assert post_sup.get_json()["data"]["reviewer_id"] == "u-sup_rev"

    post_admin = client.post(
        f"/api/profile-results/{profile_id}/review",
        json={"review_decision": "管理员复核通过"},
        headers={"Authorization": f"Bearer {admin_token}"},
    )
    assert post_admin.status_code == 201
    assert post_admin.get_json()["data"]["reviewer_id"] == "u-adm_rev"

    # Legacy X-Admin-Token is strictly rejected everywhere (P5-13 retired static token)
    legacy_headers = {"X-Admin-Token": app.config["ADMIN_EXPORT_TOKEN"]}
    for res in (
        client.get("/api/profile-results", headers=legacy_headers),
        client.get("/api/parent-assessments", headers=legacy_headers),
        client.post(
            f"/api/profile-results/{profile_id}/review",
            json={"review_decision": "旧令牌尝试"},
            headers=legacy_headers,
        ),
    ):
        assert res.status_code == 401
        assert res.get_json()["error"]["code"] == "legacy_admin_token_disabled"

