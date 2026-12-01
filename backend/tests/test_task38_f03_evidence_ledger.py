import importlib
import sys
from pathlib import Path


ROOT = Path(__file__).resolve().parents[2]
BACKEND = ROOT / "backend"


def _fresh_app(tmp_path, monkeypatch):
    sys.path.insert(0, str(BACKEND))
    for name in list(sys.modules):
        if name in {"app", "config", "database", "models"} or name.startswith(("routes.", "services.")):
            sys.modules.pop(name, None)
    monkeypatch.setenv("APP_ENV", "testing")
    monkeypatch.setenv("DATABASE_PATH", str(tmp_path / "task38-f03.sqlite3"))
    monkeypatch.setenv("CONTENT_DIR", str(ROOT / "content"))
    return importlib.import_module("app").create_app({"DEPLOYMENT_CHANNEL": "internal_admin"})


def _seed(app):
    with app.app_context():
        from database import get_connection, now_iso
        from routes.auth_utils import generate_auth_token

        now = now_iso()
        users = {"parent-f03": "parent", "researcher-f03": "researcher", "supervisor-f03": "supervisor"}
        with get_connection() as conn:
            for actor_id, role in users.items():
                conn.execute(
                    "INSERT INTO users (id, nickname, role, status, created_at, updated_at) VALUES (?, ?, ?, 'active', ?, ?)",
                    (actor_id, actor_id, role, now, now),
                )
            for authorization_id, task_code in (
                ("auth-f03-pattern", "evidence_pattern"),
                ("auth-f03-formal", "formal_assessment"),
            ):
                conn.execute(
                    """
                    INSERT INTO therapeutic_assessment_authorizations (
                        id, user_id, competency_level, task_code, scope_json,
                        supervisor_user_id, evidence_ref, starts_at, expires_at,
                        status, version, granted_by, created_at, updated_at
                    ) VALUES (?, 'supervisor-f03', 'T3', ?, ?,
                        'supervisor-f03', ?, ?, '2099-01-01T00:00:00+00:00',
                        'active', 1, 'supervisor-f03', ?, ?)
                    """,
                    (
                        authorization_id,
                        task_code,
                        '{"complexity_scopes":["individual_adult_low_risk"]}',
                        f"test-evidence:{authorization_id}",
                        now,
                        now,
                        now,
                    ),
                )
            conn.execute(
                """INSERT INTO therapeutic_assessment_authorizations (
                    id, user_id, competency_level, task_code, scope_json,
                    supervisor_user_id, evidence_ref, starts_at, expires_at,
                    status, version, granted_by, created_at, updated_at
                ) VALUES ('auth-f03-supervision', 'researcher-f03', 'T3',
                    'supervision', '{"complexity_scopes":["individual_adult_low_risk"]}',
                    'supervisor-f03', 'test-evidence:supervision', ?,
                    '2099-01-01T00:00:00+00:00', 'active', 1,
                    'supervisor-f03', ?, ?)""",
                (now, now, now),
            )
            conn.commit()
        return {
            role: {"Authorization": f"Bearer {generate_auth_token({'id': actor_id, 'role': role})}"}
            for actor_id, role in users.items()
        }


def _case(client, headers):
    response = client.post(
        "/api/therapeutic-assessment/cases",
        headers={**headers["parent"], "Idempotency-Key": "f03-case"},
        json={"assessment_question": "我想理解一次沟通", "shared_scope": ["question"], "consent": True},
    )
    case = response.get_json()["data"]
    with client.application.app_context():
        from database import get_connection

        with get_connection() as conn:
            conn.execute(
                "UPDATE therapeutic_assessment_cases SET assigned_researcher_id = 'researcher-f03' WHERE id = ?",
                (case["id"],),
            )
            conn.commit()
    return case


def _post(client, headers, case_id, payload, key):
    return client.post(
        f"/api/therapeutic-assessment/cases/{case_id}/evidence",
        headers={**headers, "Idempotency-Key": key},
        json=payload,
    )


def test_schema_032_adds_evidence_ledger(tmp_path, monkeypatch):
    app = _fresh_app(tmp_path, monkeypatch)
    with app.app_context():
        from database import CURRENT_SCHEMA_NAME, CURRENT_SCHEMA_VERSION, get_connection

        with get_connection() as conn:
            tables = {row["name"] for row in conn.execute("SELECT name FROM sqlite_master WHERE type='table'")}
        assert "therapeutic_assessment_evidence_items" in tables
        assert CURRENT_SCHEMA_VERSION >= "2026_07_27_038"
        assert CURRENT_SCHEMA_NAME


def test_observation_requires_source_context_and_visibility(tmp_path, monkeypatch):
    app = _fresh_app(tmp_path, monkeypatch)
    headers = _seed(app)
    client = app.test_client()
    case = _case(client, headers)
    invalid = _post(client, headers["parent"], case["id"], {"kind": "O", "content": "我停了一下"}, "f03-o-invalid")
    valid = _post(
        client,
        headers["parent"],
        case["id"],
        {
            "kind": "O",
            "content": "对话中我停顿了几秒",
            "source_ref": "diary:1",
            "provider_id": "parent-f03",
            "observed_at": "2026-07-27T10:00:00+08:00",
            "context": "一次具体对话",
            "visibility_scope": ["participant", "research_team"],
        },
        "f03-o-valid",
    )
    assert invalid.status_code == 400
    assert valid.status_code == 201
    assert valid.get_json()["data"]["kind"] == "O"


def test_pattern_requires_two_distinct_evidence_sources(tmp_path, monkeypatch):
    app = _fresh_app(tmp_path, monkeypatch)
    headers = _seed(app)
    client = app.test_client()
    case = _case(client, headers)
    payload = {
        "kind": "P",
        "content": "在两次类似场景中都出现停顿",
        "source_origin": "human",
        "applicability_scope": "相似对话",
        "exceptions": ["其它场景尚不清楚"],
        "time_window": "最近两周",
        "supporting_evidence": [
            {"ref": "diary:1", "source": "diary"},
            {"ref": "diary:2", "source": "diary"}
        ],
        "visibility_scope": ["research_team"],
    }
    response = _post(client, headers["supervisor"], case["id"], payload, "f03-p")
    assert response.status_code == 201


def test_ai_cannot_create_h_and_h_requires_counterevidence(tmp_path, monkeypatch):
    app = _fresh_app(tmp_path, monkeypatch)
    headers = _seed(app)
    client = app.test_client()
    case = _case(client, headers)
    base = {
        "kind": "H",
        "content": "这是一个待共同核对的人工假设",
        "question_link": case["id"],
        "supporting_evidence": [{"ref": "diary:1", "source": "diary"}],
        "counter_evidence": ["也有能够继续表达的时刻"],
        "alternative_explanations": ["当时可能只是疲劳"],
        "falsification_criteria": ["若其它相似对话并未出现则需修订"],
        "protective_function": "暂时降低冲突强度",
        "cost": "可能减少表达机会",
        "participant_recognition": "unconfirmed",
        "visibility_scope": ["research_team"],
    }
    ai = _post(client, headers["supervisor"], case["id"], {**base, "source_origin": "ai"}, "f03-h-ai")
    missing = _post(
        client,
        headers["supervisor"],
        case["id"],
        {**base, "source_origin": "human", "counter_evidence": []},
        "f03-h-missing",
    )
    valid = _post(client, headers["supervisor"], case["id"], {**base, "source_origin": "human"}, "f03-h-human")
    assert ai.status_code == 409
    assert missing.status_code == 400
    assert valid.status_code == 201
    assert valid.get_json()["data"]["review_status"] == "draft"
    evidence = valid.get_json()["data"]
    reviewed = client.post(
        f"/api/therapeutic-assessment/evidence/{evidence['id']}/review",
        headers={**headers["supervisor"], "Idempotency-Key": "f03-h-review"},
        json={"decision": "approved", "expected_version": evidence["version"]},
    )
    assert reviewed.status_code == 200
    assert reviewed.get_json()["data"]["review_status"] == "human_reviewed"


def test_participant_cannot_see_unreviewed_h(tmp_path, monkeypatch):
    app = _fresh_app(tmp_path, monkeypatch)
    headers = _seed(app)
    client = app.test_client()
    case = _case(client, headers)
    created = _post(
        client,
        headers["supervisor"],
        case["id"],
        {
            "kind": "H",
            "content": "内部人工假设草稿",
            "question_link": case["id"],
            "supporting_evidence": [{"ref": "diary:1", "source": "diary"}],
            "counter_evidence": ["存在不同表现"],
            "alternative_explanations": ["情境压力"],
            "falsification_criteria": ["新资料不支持时修订"],
            "protective_function": "减少压力",
            "cost": "降低表达",
            "participant_recognition": "unconfirmed",
            "source_origin": "human",
            "visibility_scope": ["participant", "research_team"],
        },
        "f03-hidden-h",
    )
    assert created.status_code == 201
    listed = client.get(f"/api/therapeutic-assessment/cases/{case['id']}/evidence", headers=headers["parent"])
    assert listed.status_code == 200
    assert listed.get_json()["data"]["items"] == []
    assert listed.get_json()["data"]["summary"]["item_count"] == 0
    assert listed.get_json()["data"]["summary"]["kind_counts"]["H"] == 0


def test_participant_evidence_summary_only_counts_visible_items(tmp_path, monkeypatch):
    app = _fresh_app(tmp_path, monkeypatch)
    headers = _seed(app)
    client = app.test_client()
    case = _case(client, headers)
    assert _post(
        client,
        headers["parent"],
        case["id"],
        {
            "kind": "O",
            "content": "一次对话中我停顿了几秒",
            "source_ref": "diary:visible-1",
            "provider_id": "parent-f03",
            "observed_at": "2026-07-27T10:00:00+08:00",
            "context": "一次具体对话",
            "visibility_scope": ["participant", "research_team"],
        },
        "f03-summary-o",
    ).status_code == 201
    assert _post(
        client,
        headers["parent"],
        case["id"],
        {
            "kind": "U",
            "content": "还不清楚停顿前发生了什么",
            "uncertainty_type": "missing",
            "visibility_scope": ["participant", "research_team"],
        },
        "f03-summary-u",
    ).status_code == 201
    assert _post(
        client,
        headers["supervisor"],
        case["id"],
        {
            "kind": "H",
            "content": "尚未复核的内部假设",
            "question_link": case["id"],
            "supporting_evidence": [{"ref": "diary:hidden", "source": "diary"}],
            "counter_evidence": ["存在不同表现"],
            "alternative_explanations": ["当时可能疲劳"],
            "falsification_criteria": ["新资料不支持时修订"],
            "protective_function": "暂时降低压力",
            "cost": "可能减少表达",
            "participant_recognition": "unconfirmed",
            "source_origin": "human",
            "visibility_scope": ["participant", "research_team"],
        },
        "f03-summary-hidden-h",
    ).status_code == 201

    listed = client.get(f"/api/therapeutic-assessment/cases/{case['id']}/evidence", headers=headers["parent"])
    summary = listed.get_json()["data"]["summary"]
    assert summary["item_count"] == 2
    assert summary["kind_counts"] == {"O": 1, "P": 0, "H": 0, "U": 1}
    assert summary["source_count"] == 1
    assert summary["sourced_item_count"] == 1
    assert summary["source_coverage_rate"] == 0.5
    assert summary["unreviewed_hypothesis_count"] == 0
    assert summary["unknown_types"] == {"missing": 1, "conflict": 0, "permission_denied": 0, "unconfirmed": 0}
    assert "尚未复核的内部假设" not in str(summary)
