# Author: Antigravity | Date: 2026-12-12 | Tool created by Antigravity
"""P16-07: thermometer scenes, safety routing, reply guides and assessment titles."""

import json
import re
import sys
from pathlib import Path

import pytest

BACKEND = Path(__file__).resolve().parents[1]
CONTENT = BACKEND.parent / "content"
if str(BACKEND) not in sys.path:
    sys.path.insert(0, str(BACKEND))

THERMO = "/api/emotion-thermometer"


@pytest.fixture
def app(tmp_path, monkeypatch):
    db = tmp_path / "p16_07.sqlite3"
    monkeypatch.setenv("DATABASE_PATH", str(db))
    monkeypatch.setenv("DATABASE_DATA_WATERMARK", "local_fake_only")
    monkeypatch.setenv("DB_PROVIDER", "sqlite")
    monkeypatch.setenv("APP_ENV", "development")
    from app import create_app
    from database import get_connection, now_iso
    from routes.auth_utils import generate_auth_token

    app = create_app({
        "TESTING": True, "APP_ENV": "development", "DB_PROVIDER": "sqlite",
        "DATABASE_PATH": db, "CONTENT_DIR": CONTENT, "DEPLOYMENT_CHANNEL": "public_2c",
        "COMMERCE_ENABLED": False, "MINOR_SAFEGUARDS_ENFORCED": False,
        "SECRET_KEY": "p16-07-fake-thermometer-test-secret",
    })
    app.test_headers = {}
    with app.app_context(), get_connection() as conn:
        for uid in ("owner", "other"):
            conn.execute(
                "INSERT INTO users (id, role, nickname, status, created_at, updated_at) "
                "VALUES (?, 'parent', ?, 'active', ?, ?)", (uid, uid, now_iso(), now_iso()),
            )
            token = generate_auth_token({"id": uid, "role": "parent"})
            app.test_headers[uid] = {"Authorization": f"Bearer {token}"}
        conn.commit()
    return app


def _data(response, status=200):
    assert response.status_code == status, response.get_json()
    return response.get_json()["data"]


def _post(app, **fields):
    return app.test_client().post(
        THERMO, headers=app.test_headers["owner"],
        json={"intensity_level": 0, "emotion_label": "平静", **fields},
    )


def test_zero_intensity_standard_and_custom_scenes_reach_report_and_owner_can_delete(app):
    from services.deep_report_service import build_deep_report

    client = app.test_client()
    owner = app.test_headers["owner"]
    state = _data(client.get("/api/perfectionism/state", headers=owner))
    state["state"]["custom_scenes"] = [{"label": "钢琴陪练", "cluster_id": "CL-01"}]
    _data(client.post("/api/perfectionism/state", headers=owner, json={
        "state": state["state"], "expected_version": state["version"],
    }))
    for day, label, cluster, note in (
        ("2026-12-10", "班群通知心里慌", "CL-05", "再等一会"),
        ("2026-12-11", "钢琴陪练", "CL-01", ""),
        ("2026-12-12", "钢琴陪练", "CL-01", "今晚钢琴陪练很顺利"),
    ):
        record = _data(_post(
            app, scene_label=f"  {label} ", scene_cluster=cluster,
            brief_text=note, created_at=f"{day}T19:00:00+08:00",
        ), 201)
        assert record["receipt"]["today_intensity_avg"] == 0
        items = _data(client.get(f"{THERMO}/day?date={day}", headers=owner))["items"]
        assert len(items) == 1 and items[0]["id"] == record["id"]
        assert items[0]["intensity_level"] == 0
        expected = note if label in note else (f"【{label}】{note}" if note else label)
        assert items[0]["brief_text"] == record["brief_text"] == expected
    with app.app_context():
        report = build_deep_report("owner", end_date=day, window_days=30)
    cells = report["sections"]["scene_time"]["cells"]
    assert {cell["scene"] for cell in cells} == {"班群通知心里慌", "钢琴陪练"}
    assert all(cell["median_intensity"] == 0 for cell in cells)

    url = f"{THERMO}/{record['id']}"
    assert client.delete(url, headers=app.test_headers["other"]).status_code == 403
    assert _data(client.delete(url, headers=owner)) == {"id": record["id"], "deleted": True}
    assert not _data(client.get(f"{THERMO}/day?date={day}", headers=owner))["items"]


@pytest.mark.parametrize("label", ["长" * 41, ["钢琴陪练"], "CL-01", "场景 K-12"])
def test_invalid_labels_do_not_create_records(app, label):
    from database import get_connection

    response = _post(app, scene_label=label)
    assert response.status_code == 400
    assert response.get_json()["error"]["code"] == "validation_error"
    with app.app_context(), get_connection() as conn:
        assert conn.execute("SELECT COUNT(*) FROM emotion_thermometer").fetchone()[0] == 0


@pytest.mark.parametrize("in_label, contracted", [(True, True), (True, False), (False, True)])
def test_screen_before_clipping_and_respect_review_channel(app, in_label, contracted):
    from database import get_connection

    if contracted:
        app.config.update(
            DEPLOYMENT_CHANNEL="contracted_2b_batch", HUMAN_REVIEW_QUEUE_ENABLED=True,
            DUTY_SUPERVISOR_ROSTER_CONFIGURED=True, SIGNED_EMERGENCY_PROTOCOL_ID="p16-07-test",
        )
    danger = "我现在要自杀"
    label = danger if in_label else "练" * 40
    note = "静" * 200 if in_label else ("静" * (200 - len(danger) - 1) + "。" + danger)
    payload = dict(scene_label=label, brief_text=note, client_submission_id="p1607-risk")
    record = _data(_post(app, **payload), 201)
    assert record["brief_text"] == f"【{label}】{note}"[:200]
    assert record["risk_level"] == "high" and record["safe_response"]
    assert record["receipt"]["practice_available"] is False
    assert all("练习" not in message for message in record["receipt"]["messages"])
    assert _data(_post(app, **payload)) == record
    with app.app_context(), get_connection() as conn:
        reviews = conn.execute(
            "SELECT risk_level, review_status FROM risk_review_records "
            "WHERE user_id = ? AND source_type = 'emotion_thermometer' AND source_id = ?",
            ("owner", record["id"]),
        ).fetchall()
    assert record["risk_assessment"]["requires_human_review"] is contracted
    if contracted:
        assert len(reviews) == 1 and reviews[0]["risk_level"] == "high"
        assert reviews[0]["review_status"] in {"pending", "priority_review"}
    else:
        assert not reviews


def test_legacy_request_hash_and_normalized_scene_idempotency(app):
    from database import get_connection
    from services.idempotency_service import canonical_request_hash

    legacy = dict(scene_cluster="CL-01", brief_text="今天", client_submission_id="p1607-old")
    record = _data(_post(app, **legacy), 201)
    assert record["brief_text"] == "今天"
    expected = canonical_request_hash(
        actor_id="owner", endpoint=f"POST {THERMO}", version="v1",
        payload={
            "intensity_level": 0, "valence_level": None, "arousal_level": None,
            "control_level": None, "emotion_label": "平静", "brief_text": "今天",
            "scene_cluster": "CL-01", "created_at": None,
        },
    )
    with app.app_context(), get_connection() as conn:
        row = conn.execute(
            "SELECT request_hash FROM core_idempotency_records WHERE resource_id = ?", (record["id"],),
        ).fetchone()
    assert row["request_hash"] == expected
    assert _data(_post(app, **legacy, scene_label="  ")) == record
    labeled = {**legacy, "client_submission_id": "p1607-new"}
    first = _data(_post(app, **labeled, scene_label="  钢琴陪练 "), 201)
    assert _data(_post(app, **labeled, scene_label="钢琴陪练")) == first
    conflict = _post(app, **labeled, scene_label="打球")
    assert conflict.status_code == 409
    assert conflict.get_json()["error"]["code"] == "idempotency_conflict"


def test_public_phrase_library_reply_guides(app):
    scenes = _data(app.test_client().get("/api/content-map/phrases"))["scenes"]
    counts = {
        "作业拖延": 2, "睡前冲突": 2, "手机使用": 2, "出门准备": 2, "亲子沟通": 2,
        "妈妈耗竭": 2, "考试出分": 1, "周日返校": 0, "伴侣温差": 0, "专业求助": 2,
    }
    assert len(scenes) == 10
    assert {s["scene"]: len(s["reply_guides"]) for s in scenes} == counts
    guides = [guide for scene in scenes for guide in scene["reply_guides"]]
    assert len(guides) == 15
    assert all(g["trigger"].strip() and g["reply"].strip() for g in guides)
    copy = json.dumps(scenes, ensure_ascii=False)
    for forbidden in ("·", "降低标准", "别那么要强", "知足就好", "灾难分", "诊断"):
        assert forbidden not in copy


def _assert_title(title):
    assert re.search(r"[\u4e00-\u9fff]", title) and not re.search(r"K-\d+", title, re.I), title


@pytest.mark.parametrize("production", [False, True], ids=["catalog", "production"])
def test_recommendation_titles_and_clinical_release_gate(app, monkeypatch, production):
    if production:
        monkeypatch.delenv("SAFEHOME_ALLOW_CLINICAL_PREVIEW", raising=False)
        app.config.update(APP_ENV="production", CONTENT_GOVERNANCE_ENFORCED=True)
    client = app.test_client()
    worksheets = _data(client.get("/api/assessments"))["items"]
    assert worksheets
    rules = []
    for worksheet in worksheets:
        _assert_title(worksheet["display_title"])
        detail = _data(client.get(f"/api/assessments/{worksheet['id']}"))
        rules.extend(detail["training_recommendation_rules"])
    assert rules
    if not production:
        mapping = json.loads((CONTENT / "assessment_training_map.json").read_text(encoding="utf-8"))
        assert sorted(r["rule_id"] for r in rules) == sorted(r["rule_id"] for r in mapping["rules"])

    recommended = {cid for rule in rules for cid in rule["recommended_card_ids"]}
    assert recommended
    source = json.loads((CONTENT / "training_cards.json").read_text(encoding="utf-8"))
    catalog = {card["id"]: card for card in source["cards"]}
    assert len(catalog) == len(source["cards"]) == 86
    released = {cid for cid, card in catalog.items() if card["review_status"] == "production_approved"}
    pending = {cid for cid, card in catalog.items() if card["review_status"] == "pending_clinical_review"}
    assert len(released) == 86 and len(pending) == 0
    extra = {"pp_comparison_cooldown", "pp_low_risk_handoff"}
    assert extra.issubset(released)
    assert all(catalog[cid].get("enabled_for_production") is True for cid in extra)
    for cid in recommended:
        _assert_title(catalog[cid]["title"])

    items = _data(client.get("/api/cards"))["items"]
    visible = {card["id"]: card for card in items}
    assert len(items) == 86 and visible.keys() == released
    assert recommended <= visible.keys()
    for cid in recommended:
        _assert_title(visible[cid]["title"])
        assert visible[cid]["title"] == catalog[cid]["title"]


def test_production_phrase_library_only_exposes_released_entries(app, monkeypatch):
    app.config.update(APP_ENV="production")
    monkeypatch.delenv("SAFEHOME_ALLOW_CLINICAL_PREVIEW", raising=False)
    library = _data(app.test_client().get("/api/content-map/phrases"))
    assert [p["id"] for p in library["phrases"]] == [f"P-{i:03d}" for i in range(1, 251)]
    assert [s["id"] for s in library["swaps"]] == [f"G-{i:02d}" for i in range(1, 81)]
    assert sum(s["phrase_count"] for s in library["scenes"]) == 250
    assert sum(s["swap_count"] for s in library["scenes"]) == 80
    from services import content_catalog_service as catalog

    synthetic = {
        "scenes": [{"scene": "作业拖延", "phrase_count": 3, "swap_count": 2}],
        "phrases": [
            {"id": "P-250", "scene": "作业拖延", "text": "released", "review_status": "production_approved"},
            {"id": "P-251", "scene": "作业拖延", "text": "future_pending", "review_status": "pending_clinical_review"},
            {"id": "P-252", "scene": "作业拖延", "text": "future_unreviewed"},
        ],
        "swaps": [
            {"id": "G-80", "scene": "作业拖延", "better_phrase": "released", "review_status": "production_approved"},
            {"id": "G-81", "scene": "作业拖延", "better_phrase": "future_pending", "review_status": "pending_clinical_review"},
        ],
    }
    with app.app_context():
        filtered = catalog.load_phrase_library(loader=lambda _name: synthetic)
    assert [p["id"] for p in filtered["phrases"]] == ["P-250"]
    assert [s["id"] for s in filtered["swaps"]] == ["G-80"]
    assert filtered["scenes"][0]["phrase_count"] == 1 and filtered["scenes"][0]["swap_count"] == 1
