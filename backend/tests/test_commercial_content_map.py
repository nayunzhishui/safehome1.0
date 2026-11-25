import importlib
import importlib.util
import json
import os
import sys
from pathlib import Path


PROJECT_ROOT = Path(__file__).resolve().parents[2]
BACKEND_ROOT = PROJECT_ROOT / "backend"
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))


PUBLISHED_MAP = {
    "version": "test-v1",
    "items": [
        {
            "id": "video:v001",
            "type": "video",
            "title": "视频一",
            "status": "published",
            "next": ["card:three_second_pause"],
        },
        {
            "id": "card:three_second_pause",
            "type": "card",
            "title": "开口前停三秒",
            "status": "published",
            "next": ["story:s001"],
        },
        {
            "id": "story:s001",
            "type": "story",
            "title": "故事一",
            "status": "published",
            "next": ["video:v001"],
        },
    ],
}


def _fresh_app(tmp_path):
    for name in list(sys.modules):
        if name in {"app", "config", "database", "models"} or name.startswith("routes.") or name.startswith("services."):
            sys.modules.pop(name, None)
    os.environ["APP_ENV"] = "development"
    os.environ["DATABASE_PATH"] = str(tmp_path / "safehome-content-map.sqlite3")
    os.environ["CONTENT_DIR"] = str(PROJECT_ROOT / "content")
    return importlib.import_module("app").app


def _service():
    return importlib.import_module("services.content_map_service")


def test_content_map_returns_only_published_next_steps(monkeypatch):
    service = _service()
    monkeypatch.setattr(service, "load_content_map", lambda: PUBLISHED_MAP)

    steps = service.get_next_steps("video:v001")
    assert steps == [
        {"id": "card:three_second_pause", "type": "card", "title": "开口前停三秒"}
    ]
    assert service.get_next_steps("video:v001", risk_level="high") == []
    assert service.get_item("video:v001")["title"] == "视频一"

    for bad in ("video", "unknown:v1", "card:"):
        try:
            service.parse_content_id(bad)
        except ValueError:
            continue
        raise AssertionError(f"应当拒绝：{bad}")


def test_content_map_validation_detects_missing_and_cycle(monkeypatch):
    service = _service()
    broken = {
        "version": "test-v1",
        "items": [
            {"id": "video:v001", "type": "video", "title": "V", "status": "draft", "next": ["card:a"]},
            {"id": "card:a", "type": "card", "title": "A", "status": "draft", "next": ["video:v001"]},
            {"id": "story:s1", "type": "story", "title": "S", "status": "draft", "next": ["story:missing"]},
            {"id": "story:s2", "type": "story", "title": "S2", "status": "draft", "next": []},
        ],
    }
    monkeypatch.setattr(service, "load_content_map", lambda: broken)

    problems = service.validate_references()

    assert any("绕圈" in item for item in problems)
    assert any("不存在" in item for item in problems)
    assert any("缺少下一步" in item for item in problems)


def test_content_map_route_is_public_and_handles_risk(tmp_path, monkeypatch):
    app = _fresh_app(tmp_path)
    service = importlib.import_module("services.content_map_service")
    monkeypatch.setattr(service, "load_content_map", lambda: PUBLISHED_MAP)
    client = app.test_client()

    public = client.get("/api/content-map/next-step?id=video:v001")
    assert public.status_code == 200
    assert public.get_json()["data"]["next"][0]["id"] == "card:three_second_pause"

    high = client.get("/api/content-map/next-step?id=video:v001&risk_level=high")
    assert high.status_code == 200
    assert high.get_json()["data"]["next"] == []

    assert client.get("/api/content-map/next-step?id=video:missing").status_code == 404
    assert client.get("/api/content-map/next-step?id=unknown:v1").status_code == 400
    assert client.get("/api/content-map/next-step").status_code == 400


def test_build_content_map_only_adds_new_ids():
    path = BACKEND_ROOT / "scripts" / "build_content_map.py"
    spec = importlib.util.spec_from_file_location("build_content_map_for_test", path)
    module = importlib.util.module_from_spec(spec)
    assert spec.loader is not None
    spec.loader.exec_module(module)

    existing = {
        "items": [
            {"id": "video:v001", "type": "video", "title": "旧标题", "status": "draft", "next": ["card:a"]}
        ]
    }
    rows = [
        {"id": "video:v001", "title": "新标题", "step": "1", "next": "card:a"},
        {
            "id": "story:s001",
            "title": "新故事",
            "step": "2",
            "scenes": "作业拖延",
            "source_type": "literature",
            "access": "free",
            "next": "video:v001",
        },
    ]

    payload, problems = module.merge_rows(existing, rows)

    assert problems == []
    by_id = {item["id"]: item for item in payload["items"]}
    assert by_id["video:v001"]["title"] == "旧标题"  # 已有条目不被覆盖
    assert by_id["story:s001"]["step"] == 2
    assert by_id["story:s001"]["scenes"] == ["作业拖延"]


def test_diary_scene_fallback_and_parent_report_course_id():
    feedback = importlib.import_module("routes.feedback")
    fallback = feedback._match_diary_training_rules(
        {"risk_level": "low", "tags": [], "emotion_overview": {"scene": "作业拖延"}}
    )
    assert fallback and fallback[0]["trigger_condition"]["scene"] == "作业拖延"
    assert "three_second_pause" in fallback[0]["recommended_card_ids"]
    general_fallback = feedback._match_diary_training_rules(
        {"risk_level": "low", "tags": ["general_support"], "emotion_overview": {"scene": "睡前冲突"}}
    )
    assert general_fallback and general_fallback[0]["rule_id"] == "diary_scene_fallback_bedtime"
    assert feedback._match_diary_training_rules(
        {"risk_level": "high", "tags": [], "emotion_overview": {"scene": "作业拖延"}}
    ) == []

    parent = importlib.import_module("services.parent_assessment_service")
    report = parent.build_parent_report("gentle_support", {"scales": {}}, {}, {})
    assert report["course_id"] == "understand_child_emotion"
    assert report["course_label"] == "微课 3：高质量回应"
    assert report["course"] == report["course_label"]

    course_ids = {
        course["id"] for course in json.loads((PROJECT_ROOT / "content" / "courses.json").read_text(encoding="utf-8"))["courses"]
    }
    assert report["course_id"] in course_ids


def test_real_content_map_resolves_external_cards_and_validates_cleanly(tmp_path):
    app = _fresh_app(tmp_path)
    service = importlib.import_module("services.content_map_service")

    assert service.validate_references() == []
    assert len(service.load_content_map()["items"]) == 67

    client = app.test_client()
    response = client.get("/api/content-map/next-step?id=video:intro_v1")
    assert response.status_code == 200
    assert response.get_json()["data"]["next"] == [
        {"id": "card:three_second_pause", "type": "card", "title": "开口前停三秒"}
    ]


def test_content_map_supports_external_course_and_worksheet_targets(tmp_path):
    _fresh_app(tmp_path)
    service = _service()

    payload = {
        "version": "test-ext-v1",
        "items": [
            {
                "id": "video:v_ext",
                "type": "video",
                "title": "外部测试视频",
                "status": "published",
                "next": [
                    "card:three_second_pause",
                    "course:understand_child_emotion",
                    "worksheet:emotion_regulation_erq",
                ],
            }
        ],
    }
    assert service.validate_references(payload) == []

    broken = {
        "version": "test-ext-v2",
        "items": [
            {
                "id": "video:v_bad",
                "type": "video",
                "title": "引用不存在外部目标",
                "status": "published",
                "next": ["card:not_a_real_card"],
            }
        ],
    }
    problems = service.validate_references(broken)
    assert any("下一步不存在：video:v_bad → card:not_a_real_card" in item for item in problems)


def test_build_content_map_supports_chinese_csv_columns():
    path = BACKEND_ROOT / "scripts" / "build_content_map.py"
    spec = importlib.util.spec_from_file_location("build_content_map_zh_test", path)
    module = importlib.util.module_from_spec(spec)
    assert spec.loader is not None
    spec.loader.exec_module(module)

    existing = {"items": []}
    rows = [
        {
            "id": "video:intro_v1",
            "类型": "视频",
            "标题": "心安处介绍视频",
            "台阶": "1",
            "场景": "作业拖延、亲子沟通",
            "生态层": "家庭内",
            "来源类型": "文献",
            "免费或付费": "免费",
            "状态": "已发布",
            "下一步（编号，用分号隔开）": "card:three_second_pause;card:emotion_naming",
        }
    ]
    payload, problems = module.merge_rows(existing, rows)
    assert problems == []
    item = payload["items"][0]
    assert item["type"] == "video"
    assert item["title"] == "心安处介绍视频"
    assert item["step"] == 1
    assert item["scenes"] == ["作业拖延", "亲子沟通"]
    assert item["eco_layer"] == "family"
    assert item["source_type"] == "literature"
    assert item["access"] == "free"
    assert item["status"] == "published"
    assert item["next"] == ["card:three_second_pause", "card:emotion_naming"]


def test_content_map_library_endpoint_returns_published_items_and_filters_scene(tmp_path):
    app = _fresh_app(tmp_path)
    client = app.test_client()

    response = client.get("/api/content-map/library")
    assert response.status_code == 200
    data = response.get_json()["data"]
    assert len(data["knowledge_cards"]) == 64
    assert len(data["stories"]) == 19
    assert data["boundary_notice"]

    up_filtered = client.get("/api/content-map/library?scene=跨诊断情绪")
    assert up_filtered.status_code == 200
    up_payload = up_filtered.get_json()["data"]
    assert [item["id"] for item in up_payload["knowledge_cards"]] == ["K-37", "K-38", "K-39", "K-40"]
    assert [item["id"] for item in up_payload["stories"]] == ["s11-up-opposite-action"]

    sleep_filtered = client.get("/api/content-map/library?scene=睡眠与支持")
    assert sleep_filtered.status_code == 200
    assert [item["id"] for item in sleep_filtered.get_json()["data"]["knowledge_cards"]] == ["K-49", "K-50", "K-51", "K-52"]

    pp_filtered = client.get("/api/content-map/library?scene=养育完美主义")
    assert pp_filtered.status_code == 200
    assert [item["id"] for item in pp_filtered.get_json()["data"]["knowledge_cards"]] == [f"K-{i}" for i in range(53, 65)]

    filtered = client.get("/api/content-map/library?scene=作业拖延")
    assert filtered.status_code == 200
    filtered_data = filtered.get_json()["data"]
    assert all(item["scene"] == "作业拖延" for item in filtered_data["knowledge_cards"])
    assert all(item["scene"] == "作业拖延" for item in filtered_data["stories"])
    assert all("poster_asset" in item for item in filtered_data["knowledge_cards"])


def test_phrase_library_posters_and_expanded_10_scenes(tmp_path):
    app = _fresh_app(tmp_path)
    client = app.test_client()

    # 1. 全量说法库（10 场景 186 句 / 48 换法 / 60 条原声）
    resp = client.get("/api/content-map/phrases")
    assert resp.status_code == 200
    pdata = resp.get_json()["data"]
    assert len(pdata["scenes"]) == 10
    assert len(pdata["phrases"]) == 186
    assert len(pdata["swaps"]) == 48
    assert len(pdata["parent_voices"]) == 60
    assert pdata["boundary_notice"]
    assert pdata["voice_disclosure"]

    # 按场景筛选（新扩展场景）
    sc_resp = client.get("/api/content-map/phrases?scene=作业拖延")
    assert sc_resp.status_code == 200
    sc_data = sc_resp.get_json()["data"]
    assert len(sc_data["phrases"]) == 25
    assert len(sc_data["swaps"]) == 6
    assert len(sc_data["parent_voices"]) == 10

    # 2. 64 张双版本知识卡海报清单与静态成图路由
    posters_resp = client.get("/api/content-map/posters")
    assert posters_resp.status_code == 200
    posters = posters_resp.get_json()["data"]
    assert posters["count"] == 64
    assert len(posters["posters"]) == 64
    assert posters["posters"][0]["id"] == "K-01"
    assert posters["posters"][-1]["id"] == "K-64"
    assert posters["posters"][0]["design_version"] == "v3-celadon-layered-book"
    assert client.get("/api/content-map/posters/watercolor/K-64.jpg").status_code == 200
    assert client.get("/api/content-map/posters/celadon/K-64.jpg").status_code == 200
    assert client.get("/api/content-map/posters/watercolor/K-65.jpg").status_code == 404

    # 2b. 9 支核心量表科普动画清单与按量表过滤
    exp_resp = client.get("/api/content-map/scale-explainers")
    assert exp_resp.status_code == 200
    exp_data = exp_resp.get_json()["data"]
    assert exp_data["count"] == 9
    assert len(exp_data["explainers"]) == 9
    assert exp_data["boundary_notice"]
    erq_resp = client.get("/api/content-map/scale-explainers?worksheet_id=emotion_regulation_erq")
    assert erq_resp.status_code == 200
    assert [it["id"] for it in erq_resp.get_json()["data"]["explainers"]] == ["SA-01"]
    phq_resp = client.get("/api/content-map/scale-explainers?worksheet_id=phq9_cesd10_depression")
    assert phq_resp.status_code == 200
    assert [it["id"] for it in phq_resp.get_json()["data"]["explainers"]] == ["SA-05"]

    # 3. 日记场景兜底已覆盖新增 4 大高频场景
    feedback = importlib.import_module("routes.feedback")
    for scene_name in ("妈妈耗竭", "周日返校", "伴侣温差", "专业求助"):
        matched = feedback._match_diary_training_rules(
            {"risk_level": "low", "tags": [], "emotion_overview": {"scene": scene_name}}
        )
        assert matched, f"应命中场景兜底：{scene_name}"
        assert matched[0]["trigger_condition"]["scene"] == scene_name
        assert matched[0]["recommended_card_ids"]


def test_scale_explainer_video_streaming_range_and_security(tmp_path, monkeypatch):
    # 使用独立临时媒体目录确保任何环境下均可精确验证 200 / 206 / 404 与防穿越
    manifest = json.loads((PROJECT_ROOT / "content" / "scale_explainers_manifest.json").read_text(encoding="utf-8"))
    sa01 = next(item for item in manifest["explainers"] if item["id"] == "SA-01")
    landscape_rel = sa01["videos"]["landscape_16x9"]["rel_path"]
    portrait_rel = sa01["videos"]["portrait_9x16"]["rel_path"]

    media_root = tmp_path / "media_root"
    landscape_file = media_root / landscape_rel
    portrait_file = media_root / portrait_rel
    landscape_file.parent.mkdir(parents=True, exist_ok=True)
    landscape_payload = b"FTYPMP4-LANDSCAPE-" + (b"0123456789ABCDEF" * 256)
    portrait_payload = b"FTYPMP4-PORTRAIT--" + (b"FEDCBA9876543210" * 128)
    landscape_file.write_bytes(landscape_payload)
    portrait_file.write_bytes(portrait_payload)

    # 在 media_root 外放一个敏感文件用于验证防穿越
    outside_secret = tmp_path / "outside.mp4"
    outside_secret.write_bytes(b"SECRET-OUTSIDE")

    monkeypatch.setenv("SAFEHOME_MEDIA_ROOT", str(media_root))
    app = _fresh_app(tmp_path)
    client = app.test_client()

    # 1. 清单增强字段（video_urls / has_playable_video / display_title）且兼容旧字段
    list_resp = client.get("/api/content-map/scale-explainers")
    assert list_resp.status_code == 200
    explainers = list_resp.get_json()["data"]["explainers"]
    assert len(explainers) == 9
    first = explainers[0]
    assert first["id"] == "SA-01"
    assert first["title"].startswith("SA-01：")
    assert first["display_title"] == "情绪调节问卷（ERQ）——60 秒读懂“换角度看”和“硬憋回去”"
    assert not first["display_title"].startswith("SA-01")
    assert first["video_urls"] == {
        "landscape": "/api/content-map/scale-explainers/SA-01/video?orientation=landscape",
        "portrait": "/api/content-map/scale-explainers/SA-01/video?orientation=portrait",
    }
    assert first["has_playable_video"] is True
    assert explainers[1]["has_playable_video"] is False
    assert "pre_test_guide" in first and "videos" in first

    # 2. 完整视频流 200（默认 landscape 与显式 portrait）
    full_resp = client.get("/api/content-map/scale-explainers/SA-01/video")
    assert full_resp.status_code == 200
    assert full_resp.mimetype == "video/mp4"
    assert full_resp.headers.get("Accept-Ranges") == "bytes"
    assert "max-age=" in (full_resp.headers.get("Cache-Control") or "")
    assert full_resp.data == landscape_payload

    portrait_resp = client.get("/api/content-map/scale-explainers/SA-01/video?orientation=portrait")
    assert portrait_resp.status_code == 200
    assert portrait_resp.mimetype == "video/mp4"
    assert portrait_resp.data == portrait_payload

    # 3. HTTP Range 字节拖动 206 Partial Content
    range_resp = client.get(
        "/api/content-map/scale-explainers/SA-01/video?orientation=landscape",
        headers={"Range": "bytes=0-1023"},
    )
    assert range_resp.status_code == 206
    assert range_resp.mimetype == "video/mp4"
    assert len(range_resp.data) == 1024
    assert range_resp.data == landscape_payload[:1024]
    assert range_resp.headers.get("Content-Range") == f"bytes 0-1023/{len(landscape_payload)}"

    # 4. 非法方向参数返回 400
    assert client.get("/api/content-map/scale-explainers/SA-01/video?orientation=square").status_code == 400

    # 5. 非白名单 ID 与路径穿越一律 404
    for bad_path in (
        "/api/content-map/scale-explainers/SA-99/video",
        "/api/content-map/scale-explainers/K-01/video",
        "/api/content-map/scale-explainers/../outside/video",
        "/api/content-map/scale-explainers/..%2Foutside/video",
        "/api/content-map/scale-explainers/..%5Coutside/video",
        "/api/content-map/scale-explainers/SA-02/video",  # 白名单内但磁盘缺失
    ):
        assert client.get(bad_path).status_code == 404, f"应当返回 404：{bad_path}"

    # 6. 校验自动探测真实媒体根目录（若本机存在真实 MP4，则全部 9 支可播且支持 206）
    monkeypatch.delenv("SAFEHOME_MEDIA_ROOT", raising=False)
    real_media_dir = Path(r"D:\桌面\Desktop\2026.10work") / Path(landscape_rel)
    if real_media_dir.is_file():
        real_list = client.get("/api/content-map/scale-explainers").get_json()["data"]["explainers"]
        assert all(item["has_playable_video"] is True for item in real_list)
        real_range = client.get(
            "/api/content-map/scale-explainers/SA-01/video?orientation=landscape",
            headers={"Range": "bytes=0-1023"},
        )
        assert real_range.status_code == 206
        assert len(real_range.data) == 1024


def test_writing_feedback_normal_short_and_crisis_intercept(tmp_path):
    app = _fresh_app(tmp_path)
    client = app.test_client()

    # 0. 空输入校验 400
    assert client.post("/api/content-map/writing-feedback", json={"scene": "作业拖延", "text": "   "}).status_code == 400

    # 1. 正常具体记录：三段式即时回应 + 可审计规则溯源
    normal_resp = client.post(
        "/api/content-map/writing-feedback",
        json={
            "scene": "作业拖延",
            "text": "今晚写数学作业一直催了很多次，孩子还是坐着发呆不动，我急得又提高了嗓门。",
            "mood_score": 7,
            "context": {"source": "interview_demo"},
        },
    )
    assert normal_resp.status_code == 200
    normal_data = normal_resp.get_json()["data"]
    assert normal_data["crisis_intercept"] is False
    assert normal_data["safety_guidance"] is None
    assert normal_data["quality_check"]["needs_gentle_followup"] is False
    assert normal_data["quality_check"]["status"] == "specific_enough"
    assert normal_data["response"]["mirror"]
    assert normal_data["response"]["pattern"]
    assert normal_data["response"]["micro_step"]
    assert normal_data["mirror"] == normal_data["response"]["mirror"]
    assert normal_data["matched_rule_id"] == "diary_repeated_urging_specific_request"
    assert normal_data["recommended_card_ids"]
    assert normal_data["suggested_phrase"] is not None

    # 1b. 养育完美主义关键词规则 + 禁语检查
    pp_resp = client.post(
        "/api/content-map/writing-feedback",
        json={
            "scene": "养育完美主义",
            "text": "今天晚上没忍住吼了一句，躺下后一直觉得我这个家长又搞砸了，根本不是好妈妈。",
            "mood_score": 8,
            "context": {},
        },
    )
    assert pp_resp.status_code == 200
    pp_data = pp_resp.get_json()["data"]
    assert pp_data["crisis_intercept"] is False
    assert pp_data["matched_rule_id"] == "diary_pp_catastrophic_error_layers"
    joined_pp = f"{pp_data['mirror']} {pp_data['pattern']} {pp_data['micro_step']}"
    for banned in ("降低要求", "别那么要强", "你太追求完美了", "你是完美主义型父母"):
        assert banned not in joined_pp

    # 1c. 携带测评 context 时联动 assessment_training_map.json
    assess_resp = client.post(
        "/api/content-map/writing-feedback",
        json={
            "scene": "亲子沟通",
            "text": "刚做完量表，发现自己遇到孩子顶嘴时常常先把情绪憋住，回头又很难受。",
            "mood_score": 6,
            "context": {"worksheet_id": "emotion_regulation_erq", "dimension": "ERQ_ES", "level": "high"},
        },
    )
    assert assess_resp.status_code == 200
    assess_data = assess_resp.get_json()["data"]
    assert assess_data["crisis_intercept"] is False
    assert assess_data["matched_rule_id"] == "v4_erq_es_high"
    assert assess_data["matched_rule_source"] == "assessment_training_map.json"

    # 2. 过短 (<12 字) 与仅含笼统情绪词：温柔补问 1 句，绝不打低分
    for short_text in ("很烦", "崩溃", "今天真的很烦很崩溃很不好"):
        short_resp = client.post(
            "/api/content-map/writing-feedback",
            json={"scene": "作业拖延", "text": short_text, "mood_score": 6},
        )
        assert short_resp.status_code == 200
        short_data = short_resp.get_json()["data"]
        assert short_data["crisis_intercept"] is False
        qc = short_data["quality_check"]
        assert qc["needs_gentle_followup"] is True
        assert qc["gentle_followup"]
        assert "score" not in qc
        for harsh_word in ("低分", "不及格", "不合格", "太差"):
            assert harsh_word not in qc["gentle_followup"]
        assert short_data["response"]["mirror"]
        assert short_data["response"]["pattern"]
        assert short_data["response"]["micro_step"]

    # 3. 危机硬拦截：自伤与失控伤害关键词优先切安全指引
    for crisis_text in (
        "今晚真的太累了，不想活了，脑子里一直闪过伤害自己的念头。",
        "被作业气到发抖，感觉自己控制不住想打孩子，怕失控伤害他。",
    ):
        crisis_resp = client.post(
            "/api/content-map/writing-feedback",
            json={"scene": "妈妈耗竭", "text": crisis_text, "mood_score": 10},
        )
        assert crisis_resp.status_code == 200
        crisis_data = crisis_resp.get_json()["data"]
        assert crisis_data["crisis_intercept"] is True
        assert crisis_data["safety_guidance"] is not None
        hotline_numbers = {h["number"] for h in crisis_data["safety_guidance"]["hotlines"]}
        assert {"12356", "120", "110"}.issubset(hotline_numbers)
        assert crisis_data["recommended_card_ids"] == []
        assert crisis_data["matched_rule_id"].startswith("crisis_intercept:")
        assert crisis_data["quality_check"]["needs_gentle_followup"] is False
