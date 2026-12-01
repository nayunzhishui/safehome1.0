# Author: Antigravity | Date: 2026-12-02 | Tool created by Antigravity
"""Regression tests for A-01: deep_report_service single-source routing from
content/scene_cluster_triage_routing.json, 5 plain-language latent factors,
zero dead training card links, 4 blind-spot classifications, and 3/7 unlock flow.
"""

from __future__ import annotations

import importlib
import json
import re
import shutil
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path
from zoneinfo import ZoneInfo

import pytest


PROJECT_ROOT = Path(__file__).resolve().parents[2]
BACKEND_ROOT = PROJECT_ROOT / "backend"
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

BEIJING = ZoneInfo("Asia/Shanghai")

EXPECTED_PLAIN_FACTOR_LABELS = {
    "LF-A": "高标准苛责与评价压力",
    "LF-B": "催促控制与节律拉扯",
    "LF-C": "情绪压抑与冲动爆发",
    "LF-D": "精力透支与分工负荷",
    "LF-E": "冲突冷战与修复空间",
}

REMOVED_DEAD_CARD_IDS = {
    "boundary_choice_card",
    "body_grounding_30s",
    "self_compassion_pause",
    "energy_mini_reset",
    "after_conflict_repair",
}

INTERNAL_CODE_RE = re.compile(
    r"\b(?:LF-[A-E]|CL-0[1-7]|PBA|SCS|PRFQ|ERQ|AAQ|RSCA|HPLP|SC-\d{2}|K-\d{2,3}|E-\d{2,3})\b"
)


def _fresh_app(tmp_path: Path, monkeypatch, *, content_dir: Path | None = None):
    for name in list(sys.modules):
        if name in {"app", "config", "database", "models"} or name.startswith(("routes.", "services.")):
            sys.modules.pop(name, None)
    monkeypatch.setenv("APP_ENV", "development")
    monkeypatch.setenv("DB_PROVIDER", "sqlite")
    monkeypatch.setenv("DATABASE_DATA_WATERMARK", "local_fake_only")
    monkeypatch.setenv("DATABASE_PATH", str(tmp_path / "single_source_routing.sqlite3"))
    monkeypatch.setenv("CONTENT_DIR", str(content_dir or (PROJECT_ROOT / "content")))
    monkeypatch.setenv("COMMERCE_ENABLED", "0")
    monkeypatch.setenv("SECRET_KEY", "a01-single-source-routing-secret-key-32")
    monkeypatch.setenv("ADMIN_EXPORT_TOKEN", "a01-single-source-admin-token")
    app = importlib.import_module("app").app
    app.config["TESTING"] = True
    return app


def _register_parent(client, username: str):
    resp = client.post(
        "/api/auth/register",
        json={"username": username, "password": "A01-StrongPassword!", "role": "parent"},
    )
    assert resp.status_code == 201, resp.get_json()
    data = resp.get_json()["data"]
    return data["user"]["id"], {"Authorization": f"Bearer {data['token']}"}


def _insert_diary(
    conn,
    database,
    user_id: str,
    *,
    scene: str,
    raw_text: str,
    intensity: int,
    day_iso: str,
    hour: int = 20,
    emotion: str = "紧绷",
) -> str:
    diary_id = database.new_id("diary")
    moment_bj = datetime.fromisoformat(f"{day_iso}T{hour:02d}:10:00+08:00")
    created_utc = moment_bj.astimezone(timezone.utc).isoformat()
    conn.execute(
        """
        INSERT INTO emotion_diaries (
            id, user_id, scene, event_description, parent_emotion,
            parent_emotion_intensity, event_time, raw_text, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            diary_id,
            user_id,
            scene,
            raw_text,
            emotion,
            intensity,
            moment_bj.isoformat(),
            raw_text,
            created_utc,
            created_utc,
        ),
    )
    return diary_id


def test_deep_report_weights_and_labels_match_single_source_routing_json(tmp_path, monkeypatch):
    app = _fresh_app(tmp_path / "weights", monkeypatch)
    service = importlib.import_module("services.deep_report_service")
    routing_json = json.loads((PROJECT_ROOT / "content/scene_cluster_triage_routing.json").read_text(encoding="utf-8"))

    with app.app_context():
        model = service.get_routing_model()

    expected_clusters = routing_json["scene_clusters"]
    expected_ids = [entry["cluster_id"] for entry in expected_clusters]
    assert list(model["scene_clusters"].keys()) == expected_ids == [f"CL-0{i}" for i in range(1, 8)]
    assert list(service.CLUSTER_TO_FACTOR_WEIGHTS.keys()) == expected_ids

    for entry in expected_clusters:
        cid = entry["cluster_id"]
        expected_weights = {k: float(v) for k, v in entry["factor_weights_for_7_14d_map"].items()}
        assert model["scene_clusters"][cid]["label"] == entry["button_label"]
        assert model["scene_clusters"][cid]["button_label"] == entry["button_label"]
        assert model["cluster_to_factor_weights"][cid] == expected_weights
        assert service.CLUSTER_TO_FACTOR_WEIGHTS[cid] == expected_weights
        assert model["scene_clusters"][cid]["routes_by_temperature"] == entry["routes_by_temperature"]


def test_latent_factor_plain_labels_and_zero_internal_codes(tmp_path, monkeypatch):
    app = _fresh_app(tmp_path / "labels", monkeypatch)
    service = importlib.import_module("services.deep_report_service")

    with app.app_context():
        model = service.get_routing_model()

    assert list(model["latent_factors"].keys()) == list(EXPECTED_PLAIN_FACTOR_LABELS.keys())
    for code, expected_label in EXPECTED_PLAIN_FACTOR_LABELS.items():
        spec = model["latent_factors"][code]
        assert spec["label"] == expected_label
        assert service.LATENT_FACTORS[code]["label"] == expected_label
        assert not INTERNAL_CODE_RE.search(spec["label"]), f"Internal code leaked in label: {spec['label']}"
        assert not INTERNAL_CODE_RE.search(spec["week1_step"]), f"Internal code leaked in week1_step: {spec['week1_step']}"

    for cid, cspec in model["scene_clusters"].items():
        assert not INTERNAL_CODE_RE.search(cspec["label"]), f"Internal code leaked in cluster {cid}: {cspec['label']}"


def test_all_recommended_card_ids_exist_and_enabled_in_training_cards(tmp_path, monkeypatch):
    app = _fresh_app(tmp_path / "cards", monkeypatch)
    service = importlib.import_module("services.deep_report_service")
    cards_json = json.loads((PROJECT_ROOT / "content/training_cards.json").read_text(encoding="utf-8"))
    cards_by_id = {card["id"]: card for card in cards_json["cards"] if card.get("id")}

    with app.app_context():
        model = service.get_routing_model()

    referenced_cards: set[str] = set()
    for code, spec in model["latent_factors"].items():
        assert spec["card_ids"], f"Missing card_ids for {code}"
        for cid in spec["card_ids"]:
            assert cid not in REMOVED_DEAD_CARD_IDS, f"Dead card ID remained: {cid}"
            assert cid in cards_by_id, f"Factor {code} references missing card: {cid}"
            assert cards_by_id[cid].get("enabled", True) is True, f"Factor {code} references disabled card: {cid}"
            referenced_cards.add(cid)

    for cluster_id, cspec in model["scene_clusters"].items():
        for band, route in cspec["routes_by_temperature"].items():
            for field in ("primary_card_id", "backup_card_id", "post_cool_card_id"):
                cid = route.get(field)
                if not cid:
                    continue
                assert cid in cards_by_id, f"{cluster_id}/{band}/{field} references missing card: {cid}"
                assert cards_by_id[cid].get("enabled", True) is True, f"{cluster_id}/{band}/{field} disabled: {cid}"
                referenced_cards.add(cid)

    assert len(referenced_cards) >= 10


def test_single_source_routing_refreshes_on_content_dir_change_and_cache_clear(tmp_path, monkeypatch):
    app = _fresh_app(tmp_path / "cache_refresh", monkeypatch)
    service = importlib.import_module("services.deep_report_service")

    alt_content_dir = tmp_path / "alt_content"
    alt_content_dir.mkdir(parents=True, exist_ok=True)
    for fname in ("scene_cluster_triage_routing.json", "training_cards.json"):
        shutil.copy2(PROJECT_ROOT / "content" / fname, alt_content_dir / fname)

    alt_routing_path = alt_content_dir / "scene_cluster_triage_routing.json"
    alt_data = json.loads(alt_routing_path.read_text(encoding="utf-8"))
    for cluster in alt_data["scene_clusters"]:
        if cluster["cluster_id"] == "CL-06":
            cluster["button_label"] = "多孩分工压顶测试"
            cluster["factor_weights_for_7_14d_map"] = {
                "LF-A": 0.1,
                "LF-B": 0.05,
                "LF-C": 0.1,
                "LF-D": 0.7,
                "LF-E": 0.05,
            }
    alt_routing_path.write_text(json.dumps(alt_data, ensure_ascii=False, indent=2), encoding="utf-8")

    with app.app_context():
        original_model = service.get_routing_model()
        assert original_model["cluster_to_factor_weights"]["CL-06"]["LF-D"] == 0.45

        app.config["CONTENT_DIR"] = alt_content_dir
        service.clear_preview_cache()
        switched_model = service.get_routing_model()
        assert switched_model["scene_clusters"]["CL-06"]["label"] == "多孩分工压顶测试"
        assert switched_model["cluster_to_factor_weights"]["CL-06"]["LF-D"] == 0.7

        app.config["CONTENT_DIR"] = PROJECT_ROOT / "content"
        service.clear_preview_cache()
        restored_model = service.get_routing_model()
        assert restored_model["scene_clusters"]["CL-06"]["label"] == "分工带娃两头压"
        assert restored_model["cluster_to_factor_weights"]["CL-06"]["LF-D"] == 0.45


@pytest.mark.parametrize(
    "scene,emotion,raw_text,expected_cluster",
    [
        # 4 blind spots required by A-01
        ("日常养育", "崩溃", "二胎手足又吵起来了，大宝推哭二宝", "CL-06"),
        ("日常养育", "焦虑", "班群里老师点名还发私信说忘交材料", "CL-05"),
        ("日常养育", "难过", "孩子在学校遭遇同伴排斥和孤立，疑似被欺凌", "CL-04"),
        ("日常养育", "疲惫", "半夜突发发烧 39 度，早上临时请假赶去医院", "CL-06"),
        # Core 7 clusters coverage
        ("作业拖延", "着急", "数学错题讲了三遍还不写", "CL-01"),
        ("早晨出门", "急躁", "起床磨蹭刷牙太慢眼看上学要迟到", "CL-02"),
        ("睡前拉扯", "烦躁", "到点熄灯还在刷手机打游戏不肯睡", "CL-03"),
        ("顶嘴关门聊不拢", "委屈", "青春期孩子一说就摔门反锁不说话", "CL-04"),
        ("班群通知心里慌", "羞耻", "看到家长群别人家孩子打卡心里发慌", "CL-05"),
        ("分工带娃两头压", "耗竭", "加班回家伴侣不搭手还要面对隔代带娃分歧", "CL-06"),
        ("忍不住火又自责", "内疚", "刚才失控吼了孩子，深夜反复自责后悔", "CL-07"),
    ],
)
def test_classify_cluster_covers_all_7_clusters_and_4_blind_spots(
    tmp_path, monkeypatch, scene, emotion, raw_text, expected_cluster
):
    app = _fresh_app(tmp_path / "classify", monkeypatch)
    service = importlib.import_module("services.deep_report_service")
    with app.app_context():
        assert service._classify_cluster(scene, emotion, raw_text) == expected_cluster


def test_end_to_end_3_initial_7_deepened_with_4_blind_spots_and_factor_mapping(tmp_path, monkeypatch):
    app = _fresh_app(tmp_path / "e2e_blindspots", monkeypatch)
    database = importlib.import_module("database")
    service = importlib.import_module("services.deep_report_service")
    cards_by_id = {
        c["id"]: c
        for c in json.loads((PROJECT_ROOT / "content/training_cards.json").read_text(encoding="utf-8"))["cards"]
        if c.get("id")
    }
    routing_json = json.loads((PROJECT_ROOT / "content/scene_cluster_triage_routing.json").read_text(encoding="utf-8"))
    weights_by_cluster = {
        entry["cluster_id"]: entry["factor_weights_for_7_14d_map"]
        for entry in routing_json["scene_clusters"]
    }

    client = app.test_client()
    user_id, headers = _register_parent(client, "a01-e2e-parent")
    today = datetime.now(BEIJING).date()

    # Stage 1: 3 records (covering blind spots: 二胎手足 -> CL-06, 突发发烧请假 -> CL-06, 班群私信点名 -> CL-05)
    with database.get_connection() as conn:
        _insert_diary(
            conn,
            database,
            user_id,
            scene="带娃琐事",
            raw_text="二胎大宝和二宝抢玩具，手足天天打架快扛不住",
            intensity=8,
            day_iso=today.isoformat(),
            hour=19,
            emotion="疲惫",
        )
        _insert_diary(
            conn,
            database,
            user_id,
            scene="临时状况",
            raw_text="孩子半夜突发发烧，一早临时请假没人替班",
            intensity=8,
            day_iso=(today - timedelta(days=1)).isoformat(),
            hour=8,
            emotion="无力",
        )
        _insert_diary(
            conn,
            database,
            user_id,
            scene="家校消息",
            raw_text="班群里老师点名并私信提醒，心里一紧怕丢脸",
            intensity=6,
            day_iso=(today - timedelta(days=2)).isoformat(),
            hour=20,
            emotion="紧张",
        )
        conn.commit()

    preview3 = client.get("/api/deep-report/preview", headers=headers).get_json()["data"]
    assert preview3["eligible"] is True
    assert preview3["record_count"] == 3
    assert preview3["unlock_stage"] == "initial_preview"

    resp3 = client.post("/api/deep-report", headers=headers, json={})
    assert resp3.status_code == 200, resp3.get_json()
    report3 = resp3.get_json()["data"]
    assert report3["eligibility"]["unlock_stage"] == "initial_preview"
    pm3 = report3["pattern_map"]
    assert pm3["mapping_transparency"]["cluster_counts"] == {"CL-06": 2, "CL-05": 1}

    # Dominant factor for 2x CL-06 (intensity 8 -> load 1.6) + 1x CL-05 (intensity 6 -> load 0.6):
    # LF-D = 1.6*0.45 + 0.6*0.20 = 0.84 (highest!)
    profile3 = {item["code"]: item for item in pm3["five_factor_profile"]}
    assert profile3["LF-D"]["load_index"] == round(1.6 * 0.45 + 0.6 * 0.20, 2)
    assert profile3["LF-A"]["load_index"] == round(1.6 * 0.20 + 0.6 * 0.45, 2)
    assert pm3["two_week_micro_route"]["week_1"]["focus_factor_code"] == "LF-D"
    assert pm3["two_week_micro_route"]["week_1"]["focus_factor_label"] == "精力透支与分工负荷"
    assert "CL-05" not in profile3["LF-E"]["contributing_clusters"]  # CL-05 has 0.0 weight for LF-E

    # Stage 2: Add 4 more records (total 7), including blind spot 4 (同伴排斥/孤立/欺凌 -> CL-04)
    with database.get_connection() as conn:
        _insert_diary(
            conn,
            database,
            user_id,
            scene="校园社交",
            raw_text="孩子哭着说被同伴排斥和孤立，担心遭遇欺凌",
            intensity=9,
            day_iso=(today - timedelta(days=3)).isoformat(),
            hour=21,
            emotion="心疼",
        )
        _insert_diary(
            conn,
            database,
            user_id,
            scene="作业考分",
            raw_text="语文听写和数学错题磨蹭到十点",
            intensity=7,
            day_iso=(today - timedelta(days=4)).isoformat(),
            hour=20,
            emotion="着急",
        )
        _insert_diary(
            conn,
            database,
            user_id,
            scene="早间上学",
            raw_text="早晨出门穿衣刷牙磨叽差点迟到",
            intensity=6,
            day_iso=(today - timedelta(days=5)).isoformat(),
            hour=7,
            emotion="烦躁",
        )
        _insert_diary(
            conn,
            database,
            user_id,
            scene="熄灯用屏",
            raw_text="睡前抢手机打游戏拉扯半小时",
            intensity=7,
            day_iso=(today - timedelta(days=6)).isoformat(),
            hour=22,
            emotion="恼火",
        )
        conn.commit()

    preview7 = client.get("/api/deep-report/preview", headers=headers).get_json()["data"]
    assert preview7["eligible"] is True
    assert preview7["record_count"] == 7
    assert preview7["unlock_stage"] == "deepened"

    with app.app_context():
        report7 = service.build_deep_report(user_id, end_date=today.isoformat())

    assert report7["eligibility"]["records"] == 7
    assert report7["eligibility"]["unlock_stage"] == "deepened"
    pm7 = report7["pattern_map"]
    assert pm7["unlock_stage"] == "deepened"
    assert pm7["mapping_transparency"]["cluster_counts"] == {
        "CL-01": 1,
        "CL-02": 1,
        "CL-03": 1,
        "CL-04": 1,
        "CL-05": 1,
        "CL-06": 2,
    }

    # Verify exact factor load math against content/scene_cluster_triage_routing.json
    cluster_loads = {
        "CL-01": 0.7,
        "CL-02": 0.6,
        "CL-03": 0.7,
        "CL-04": 0.9,
        "CL-05": 0.6,
        "CL-06": 1.6,
    }
    profile7 = {item["code"]: item for item in pm7["five_factor_profile"]}
    for fcode, expected_label in EXPECTED_PLAIN_FACTOR_LABELS.items():
        expected_load = round(
            sum(load * weights_by_cluster[cid][fcode] for cid, load in cluster_loads.items()),
            2,
        )
        assert profile7[fcode]["label"] == expected_label
        assert profile7[fcode]["load_index"] == expected_load
        assert not INTERNAL_CODE_RE.search(profile7[fcode]["label"])
        for cid in profile7[fcode]["contributing_clusters"]:
            assert weights_by_cluster[cid][fcode] > 0

    # Verify zero dead links & zero internal codes in user-facing copy
    route7 = pm7["two_week_micro_route"]
    for week_key in ("week_1", "week_2"):
        week = route7[week_key]
        assert not INTERNAL_CODE_RE.search(week["focus_factor_label"])
        assert not INTERNAL_CODE_RE.search(week["micro_action"])
        assert week["suggested_card_ids"]
        for cid in week["suggested_card_ids"]:
            assert cid not in REMOVED_DEAD_CARD_IDS
            assert cid in cards_by_id and cards_by_id[cid].get("enabled", True) is True

    for win in pm7["top_drain_windows"]:
        assert not INTERNAL_CODE_RE.search(win["cluster_label"])
