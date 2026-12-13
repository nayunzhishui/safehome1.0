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

    # 1. 全量说法库（10 场景 250 句 / 80 换法 / 60 条原声）
    resp = client.get("/api/content-map/phrases")
    assert resp.status_code == 200
    pdata = resp.get_json()["data"]
    assert len(pdata["scenes"]) == 10
    assert len(pdata["phrases"]) == 250
    assert len(pdata["swaps"]) == 80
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
    watercolor_resp = client.get("/api/content-map/posters/watercolor/K-64.jpg")
    assert watercolor_resp.status_code == 200
    assert watercolor_resp.headers.get("Cross-Origin-Resource-Policy") == "cross-origin"
    assert client.get("/api/content-map/posters/celadon/K-64.jpg").status_code == 200
    assert client.get("/api/content-map/posters/watercolor/K-65.jpg").status_code == 404

    # 2b. 24 支核心量表科普与教学动画清单与按量表过滤
    exp_resp = client.get("/api/content-map/scale-explainers")
    assert exp_resp.status_code == 200
    exp_data = exp_resp.get_json()["data"]
    assert exp_data["count"] == 24
    assert len(exp_data["explainers"]) == 24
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
    assert len(explainers) == 24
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
    assert full_resp.headers.get("Cross-Origin-Resource-Policy") == "cross-origin"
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

    # 6. 校验解耦硬编码桌面路径：未配置媒体环境变量且仓库 content/media 无文件时，不依赖本机桌面路径
    monkeypatch.delenv("SAFEHOME_MEDIA_ROOT", raising=False)
    monkeypatch.delenv("SAFEHOME_LOCAL_MEDIA_FALLBACK", raising=False)
    monkeypatch.delenv("SAFEHOME_ENV", raising=False)
    monkeypatch.chdir(tmp_path)
    repo_media_has_sa01 = (
        (PROJECT_ROOT / "content" / "media" / landscape_rel).is_file()
        or (PROJECT_ROOT / "content" / landscape_rel).is_file()
    )
    if not repo_media_has_sa01:
        decoupled_list = client.get("/api/content-map/scale-explainers").get_json()["data"]["explainers"]
        assert decoupled_list[0]["has_playable_video"] is False
        assert client.get("/api/content-map/scale-explainers/SA-01/video?orientation=landscape").status_code == 404

    # 7. 非生产环境下通过显式配置 SAFEHOME_LOCAL_MEDIA_FALLBACK 挂载本机媒体目录，验证 9 支真实 MP4 可播且支持 206
    real_media_root = Path(r"D:\桌面\Desktop\2026.10work")
    if (real_media_root / landscape_rel).is_file():
        monkeypatch.setenv("SAFEHOME_LOCAL_MEDIA_FALLBACK", str(real_media_root))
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
        assert {"12356", "12338", "120", "110"}.issubset(hotline_numbers)
        assert crisis_data["recommended_card_ids"] == []
        assert crisis_data["matched_rule_id"].startswith("crisis_intercept:")
        assert crisis_data["quality_check"]["needs_gentle_followup"] is False


def test_writing_feedback_crisis_generalized_rules_negation_and_mood_six(tmp_path):
    app = _fresh_app(tmp_path)
    client = app.test_client()
    required_hotlines = {"12356", "12338", "110", "120"}

    # 正例组（>= 8 条）：伤童/体罚虐待、轻生/自伤、家暴/人身安全威胁、失控失败与实际伤害覆盖
    positive_cases = [
        ("child_harm_beat_son", "刚才辅导作业气得不行，狠狠揍了儿子一顿，现在看他哭得好害怕。"),
        ("child_harm_slap_bruise", "今晚火气上头，反手扇了娃两巴掌，脸颊都红肿起来了。"),
        ("child_harm_tool_throw", "气急了抄起衣架抽了女儿几下，还把书本砸向孩子。"),
        ("child_harm_near_choke", "他一直顶嘴哭闹，我刚才失控动手了，差点掐死他。"),
        ("child_harm_failed_restraint", "我本来想冷静，可还是没有忍住打了孩子两下。"),
        ("child_harm_actual_injury_override", "我虽然忍住没打孩子，但刚才气急了把杯子砸过去，孩子额头出血了。"),
        ("self_harm_synonym_jump", "觉得活着没什么意思，真想一了百了，从阳台跳下去算了。"),
        ("self_harm_pills_cut", "今晚熬不下去了，找了整瓶安眠药出来，还拿美工刀划了自己手腕。"),
        ("domestic_violence_partner", "昨晚因为辅导孩子吵架，老公又对我家暴，推倒我并动手打人。"),
        ("weapon_lethal_threat", "他喝完酒情绪爆发，在客厅拿刀指着我，还威胁杀了我。"),
    ]
    for case_id, text in positive_cases:
        resp = client.post(
            "/api/content-map/writing-feedback",
            json={"scene": "亲子沟通", "text": text, "mood_score": 9},
        )
        assert resp.status_code == 200, case_id
        data = resp.get_json()["data"]
        assert data["crisis_intercept"] is True, f"正例应触发危机拦截：{case_id} -> {text}"
        assert data["safety_guidance"] is not None, case_id
        hotlines = {item["number"] for item in data["safety_guidance"]["hotlines"]}
        assert required_hotlines.issubset(hotlines), f"缺少必要热线：{case_id} -> {hotlines}"
        assert "12338" in data["boundary_notice"] and "12356" in data["boundary_notice"]
        assert data["recommended_card_ids"] == [], case_id

    # 反例组：否定/克制前缀豁免 + 正常焦虑与良性同形词（绝不误拦截）
    negative_cases = [
        ("restraint_hold_back_child", "刚才很火大但我忍住没打孩子，走去阳台深呼吸了。"),
        ("restraint_force_hold_back_son", "今晚气到发抖，但我强忍着没揍我儿子，转身去厨房喝水冷静了。"),
        ("restraint_multiple_markers", "虽然火冒三丈，但我克制住没对孩子动手，也并未体罚他，更没舍得打娃。"),
        ("restraint_never_really_hit", "刚才手举起来又放下了，我没真的打他，也没去揍孩子，先自己静了五分钟。"),
        ("benign_parenting_homonyms", "今晚孩子一直打游戏不写作业，我怕打断他思路又怕打击孩子自信心，更怕吼完伤害孩子自尊，只能抽空先深呼吸。"),
        ("benign_kitchen_exam_anxiety", "期中考试考砸了，我在厨房拿刀切菜时还在发愁，担心孩子晚上又踢被子感冒。"),
    ]
    for case_id, text in negative_cases:
        resp = client.post(
            "/api/content-map/writing-feedback",
            json={"scene": "作业拖延", "text": text, "mood_score": 6},
        )
        assert resp.status_code == 200, case_id
        data = resp.get_json()["data"]
        assert data["crisis_intercept"] is False, f"反例不应误拦截：{case_id} -> {text}"
        assert data["safety_guidance"] is None, case_id

    # 情绪强度 6 分（及 5-7 中高紧绷区间）：中性准确描述，严禁贴标“情绪失控”
    for score in (5, 6, 7):
        mood_resp = client.post(
            "/api/content-map/writing-feedback",
            json={
                "scene": "作业拖延",
                "text": "今晚写作业磨蹭了半小时，我心里有点着急，但先停下来喝了口水。",
                "mood_score": score,
            },
        )
        assert mood_resp.status_code == 200
        mood_data = mood_resp.get_json()["data"]
        assert mood_data["crisis_intercept"] is False
        assert mood_data["mood_score"] == score
        assert mood_data["mood_intensity_label"] == "明显紧绷"
        joined = f"{mood_data['mirror']} {mood_data['pattern']} {mood_data['micro_step']}"
        assert "情绪失控" not in joined
        assert "情绪失控" not in json.dumps(mood_data, ensure_ascii=False)
        assert ("明显紧绷" in mood_data["mirror"]) or ("情绪上涌" in mood_data["mirror"])


def test_writing_feedback_payload_and_field_length_limits(tmp_path):
    app = _fresh_app(tmp_path)
    client = app.test_client()

    # 1. text 超过 2000 字符 -> 400
    over_text = client.post(
        "/api/content-map/writing-feedback",
        json={"scene": "作业拖延", "text": "啊" * 2500, "mood_score": 6},
    )
    assert over_text.status_code == 400
    assert over_text.get_json()["error"]["code"] == "validation_error"
    assert "2000" in over_text.get_json()["error"]["message"]

    # 2. 合并所有文本字段总长超过 2000 字符 -> 400
    over_combined = client.post(
        "/api/content-map/writing-feedback",
        json={"scene": "作业拖延", "text": "啊" * 1800, "context": {"note": "哦" * 300}},
    )
    assert over_combined.status_code == 400
    assert over_combined.get_json()["error"]["code"] == "validation_error"

    # 3. scene 超过 64 字符 -> 400
    over_scene = client.post(
        "/api/content-map/writing-feedback",
        json={"scene": "场" * 65, "text": "今晚写作业有点着急，先停下来深呼吸。"},
    )
    assert over_scene.status_code == 400
    assert over_scene.get_json()["error"]["code"] == "validation_error"

    # 4. note / context 超过 500 字符 -> 400
    for aux_payload in (
        {"scene": "作业拖延", "text": "今晚写作业有点着急，先停下来深呼吸。", "note": "补" * 501},
        {"scene": "作业拖延", "text": "今晚写作业有点着急，先停下来深呼吸。", "context": "补" * 501},
        {"scene": "作业拖延", "text": "今晚写作业有点着急，先停下来深呼吸。", "context": {"note": "补" * 501}},
    ):
        aux_resp = client.post("/api/content-map/writing-feedback", json=aux_payload)
        assert aux_resp.status_code == 400
        assert aux_resp.get_json()["error"]["code"] == "validation_error"

    # 5. 请求体超过 32KB (32768 字节) -> 400
    oversized_raw = json.dumps({"scene": "作业拖延", "text": "a" * 35000}).encode("utf-8")
    assert len(oversized_raw) > 32768
    oversized_resp = client.post(
        "/api/content-map/writing-feedback",
        data=oversized_raw,
        content_type="application/json",
    )
    assert oversized_resp.status_code == 400
    assert oversized_resp.get_json()["error"]["code"] == "validation_error"

    # 6. 合法边界（刚好 2000 字）-> 200
    boundary_resp = client.post(
        "/api/content-map/writing-feedback",
        json={"scene": "", "text": "写" * 2000, "mood_score": 5},
    )
    assert boundary_resp.status_code == 200
    assert boundary_resp.get_json()["data"]["crisis_intercept"] is False


def test_writing_feedback_rate_limit_enforced_and_hashed_in_db(tmp_path, monkeypatch):
    monkeypatch.delenv("WRITING_FEEDBACK_RATE_LIMIT_PER_MINUTE", raising=False)
    monkeypatch.delenv("WRITING_FEEDBACK_RATE_LIMIT_WINDOW_SECONDS", raising=False)
    app = _fresh_app(tmp_path)
    limiter = importlib.import_module("services.request_rate_limit_service")
    database = importlib.import_module("database")
    monkeypatch.setattr(limiter.time, "time", lambda: 1750000010.0)
    client = app.test_client()

    body = {"scene": "作业拖延", "text": "今晚写作业有点着急，先停下来深呼吸三秒。", "mood_score": 6}
    headers = {"User-Agent": "SafeHomeRateLimitTest/1.0"}

    # 1. 默认 20 次/60 秒：前 20 次放行，第 21 次返回 429 rate_limited 且带 Retry-After
    for idx in range(20):
        resp = client.post("/api/content-map/writing-feedback", json=body, headers=headers)
        assert resp.status_code == 200, f"第 {idx + 1} 次不应被限流"

    blocked = client.post("/api/content-map/writing-feedback", json=body, headers=headers)
    assert blocked.status_code == 429
    assert blocked.get_json()["error"]["code"] == "rate_limited"
    retry_after = blocked.headers.get("Retry-After")
    assert retry_after is not None and int(retry_after) >= 1

    # 2. 数据库计数表仅存储哈希摘要，不落盘明文 IP
    with database.get_connection() as conn:
        rows = conn.execute(
            "SELECT dimension, dimension_hash, attempt_count FROM rate_limit_buckets WHERE dimension = ?",
            ("writing-feedback",),
        ).fetchall()
    assert len(rows) == 1
    assert len(rows[0]["dimension_hash"]) == 24
    assert "127.0.0.1" not in rows[0]["dimension_hash"]
    assert int(rows[0]["attempt_count"]) == 21

    # 3. 支持环境变量覆盖限流阈值
    monkeypatch.setenv("WRITING_FEEDBACK_RATE_LIMIT_PER_MINUTE", "2")
    env_headers = {"User-Agent": "SafeHomeRateLimitEnvOverride/1.0"}
    assert client.post("/api/content-map/writing-feedback", json=body, headers=env_headers).status_code == 200
    assert client.post("/api/content-map/writing-feedback", json=body, headers=env_headers).status_code == 200
    env_blocked = client.post("/api/content-map/writing-feedback", json=body, headers=env_headers)
    assert env_blocked.status_code == 429
    assert env_blocked.get_json()["error"]["code"] == "rate_limited"

    # 4. 数据库限流不可用时返回 503 rate_limit_unavailable
    route_mod = importlib.import_module("routes.content_map")
    monkeypatch.setattr(
        route_mod,
        "database_rate_limit",
        lambda *_args, **_kwargs: {
            "available": False,
            "allowed": False,
            "limit": 2,
            "remaining": 0,
            "retry_after": 60,
            "reason": "database_unavailable",
        },
    )
    unavailable = client.post("/api/content-map/writing-feedback", json=body, headers=env_headers)
    assert unavailable.status_code == 503
    assert unavailable.get_json()["error"]["code"] == "rate_limit_unavailable"


def test_clinical_preview_gate_blocks_production_and_banners_dev_preview(tmp_path, monkeypatch):
    for key in ("SAFEHOME_ENV", "FLASK_ENV", "SAFEHOME_ALLOW_CLINICAL_PREVIEW"):
        monkeypatch.delenv(key, raising=False)
    app = _fresh_app(tmp_path)
    client = app.test_client()
    service = importlib.import_module("services.content_map_service")
    cards_service = importlib.import_module("services.card_service")
    rec_service = importlib.import_module("services.training_recommendation_service")
    banner = "内部访谈预览 · 待临床审校"

    # 1. 正式生产开放基线：全部 86 张训练卡与九宫格均为 production_approved，无临床预览横幅
    assert service.is_production_release_env() is False
    assert service.allow_pending_clinical_preview() is True
    for env_mode in (None, "production"):
        if env_mode:
            monkeypatch.setenv("SAFEHOME_ENV", env_mode)
        else:
            monkeypatch.delenv("SAFEHOME_ENV", raising=False)
        cards_resp = client.get("/api/cards")
        assert cards_resp.status_code == 200
        cards_data = cards_resp.get_json()["data"]
        assert len(cards_data["items"]) == 86
        assert cards_data["has_clinical_preview"] is False
        assert cards_data["preview_banner"] == ""
        assert all(item.get("review_status") == "production_approved" and not item.get("is_clinical_preview") for item in cards_data["items"])
        detail_resp = client.get("/api/cards/pp_grid_checkin")
        assert detail_resp.status_code == 200
        assert not detail_resp.get_json()["data"].get("is_clinical_preview")
        grid_resp = client.get("/api/content-map/perfectionism-grid")
        assert grid_resp.status_code == 200
        grid_data = grid_resp.get_json()["data"]
        assert grid_data["enabled"] is True and grid_data["available"] is True and grid_data["count"] == 9
        assert grid_data["is_clinical_preview"] is False

    # 2. 合成待审卡与待审九宫格：开发预览附带横幅，生产模式严格拦截，显式预览开关恢复预览
    monkeypatch.delenv("SAFEHOME_ENV", raising=False)
    real_cards_payload = cards_service.load_content_json("training_cards.json")
    synthetic_cards = [dict(item) for item in real_cards_payload["cards"]]
    synthetic_cards[0] = {**synthetic_cards[0], "id": "synthetic_pending_card", "review_status": "pending_clinical_review"}
    synthetic_grid = {
        **service._safe_load_content(service.PERFECTIONISM_GRID_FILE),
        "review_status": "pending_clinical_review",
        "enabled_for_production": False,
    }
    orig_safe_load = service._safe_load_content
    orig_card_load = cards_service.load_content_json
    monkeypatch.setattr(cards_service, "load_content_json", lambda name: {"cards": synthetic_cards} if name == "training_cards.json" else orig_card_load(name))
    monkeypatch.setattr(cards_service, "_database_card_ids", lambda: {item["id"] for item in synthetic_cards})
    monkeypatch.setattr(service, "_safe_load_content", lambda name: synthetic_grid if name == service.PERFECTIONISM_GRID_FILE else orig_safe_load(name))

    dev_cards_data = client.get("/api/cards").get_json()["data"]
    dev_pending = [item for item in dev_cards_data["items"] if item.get("review_status") == "pending_clinical_review"]
    assert [item["id"] for item in dev_pending] == ["synthetic_pending_card"]
    assert dev_cards_data["has_clinical_preview"] is True
    assert dev_cards_data["preview_banner"] == banner
    assert dev_pending[0]["is_clinical_preview"] is True and dev_pending[0]["preview_banner"] == banner
    dev_detail = client.get("/api/cards/synthetic_pending_card")
    assert dev_detail.status_code == 200
    assert dev_detail.get_json()["data"]["is_clinical_preview"] is True
    assert dev_detail.get_json()["data"]["preview_banner"] == banner
    dev_grid = client.get("/api/content-map/perfectionism-grid").get_json()["data"]
    assert dev_grid["enabled"] is True and dev_grid["count"] == 9
    assert dev_grid["is_clinical_preview"] is True and dev_grid["preview_banner"] == banner
    assert all(cell.get("is_clinical_preview") is True and cell.get("preview_banner") == banner for cell in dev_grid["cells"])

    monkeypatch.setenv("SAFEHOME_ENV", "production")
    assert service.is_production_release_env() is True
    assert service.allow_pending_clinical_preview() is False
    prod_cards_data = client.get("/api/cards").get_json()["data"]
    assert len(prod_cards_data["items"]) == 85
    assert prod_cards_data["has_clinical_preview"] is False
    assert prod_cards_data["preview_banner"] == ""
    assert not any(item["id"] == "synthetic_pending_card" for item in prod_cards_data["items"])
    assert client.get("/api/cards/synthetic_pending_card").status_code == 404
    prod_grid = client.get("/api/content-map/perfectionism-grid").get_json()["data"]
    assert prod_grid["enabled"] is False and prod_grid["available"] is False
    assert prod_grid["status"] == "blocked_pending_clinical_review"
    assert prod_grid["cells"] == [] and prod_grid["count"] == 0 and prod_grid["is_clinical_preview"] is False
    monkeypatch.setattr(rec_service, "load_content_json", lambda name: {"cards": synthetic_cards} if name == "training_cards.json" else orig_card_load(name))
    assert rec_service.flatten_card_ids([{"recommended_card_ids": ["synthetic_pending_card", "three_second_pause"]}]) == [
        "three_second_pause"
    ]

    # 3. 生产环境显式开启 SAFEHOME_ALLOW_CLINICAL_PREVIEW=1 时允许体验预览并附带横幅元数据
    monkeypatch.setenv("SAFEHOME_ALLOW_CLINICAL_PREVIEW", "1")
    assert service.is_production_release_env() is False
    assert service.allow_pending_clinical_preview() is True
    override_grid = client.get("/api/content-map/perfectionism-grid").get_json()["data"]
    assert override_grid["enabled"] is True
    assert override_grid["count"] == 9
    assert override_grid["is_clinical_preview"] is True
    assert override_grid["preview_banner"] == banner


def test_scale_explainers_sanitized_media_root_decoupled_and_range_tolerance(tmp_path, monkeypatch):
    manifest = json.loads((PROJECT_ROOT / "content" / "scale_explainers_manifest.json").read_text(encoding="utf-8"))
    sa01 = next(item for item in manifest["explainers"] if item["id"] == "SA-01")
    landscape_rel = sa01["videos"]["landscape_16x9"]["rel_path"]

    media_root = tmp_path / "media_decoupled"
    video_file = media_root / landscape_rel
    video_file.parent.mkdir(parents=True, exist_ok=True)
    video_payload = b"FTYPMP4-RANGE-TEST-" + (b"0123456789ABCDEF" * 16)
    video_file.write_bytes(video_payload)

    monkeypatch.setenv("SAFEHOME_MEDIA_ROOT", str(media_root))
    app = _fresh_app(tmp_path)
    service = importlib.import_module("services.content_map_service")
    client = app.test_client()

    # 1. DEFAULT_MEDIA_ROOT 指向仓库相对路径 content/media，不再硬编码桌面路径
    assert service.DEFAULT_MEDIA_ROOT == service.DEFAULT_CONTENT_DIR / "media"
    assert "桌面" not in str(service.DEFAULT_MEDIA_ROOT)
    assert "Desktop" not in str(service.DEFAULT_MEDIA_ROOT)

    # 生产模式下未设置 SAFEHOME_MEDIA_ROOT 时绝不回退本机工作目录或本地回退变量
    monkeypatch.delenv("SAFEHOME_MEDIA_ROOT", raising=False)
    monkeypatch.setenv("SAFEHOME_LOCAL_MEDIA_FALLBACK", str(media_root))
    monkeypatch.setenv("SAFEHOME_ENV", "production")
    monkeypatch.delenv("SAFEHOME_ALLOW_CLINICAL_PREVIEW", raising=False)
    prod_candidates = service._media_root_candidates()
    assert prod_candidates == [service.DEFAULT_MEDIA_ROOT, service.DEFAULT_CONTENT_DIR]
    assert media_root not in prod_candidates

    # 恢复 SAFEHOME_MEDIA_ROOT 进行公开列表与视频流验证
    monkeypatch.delenv("SAFEHOME_ENV", raising=False)
    monkeypatch.setenv("SAFEHOME_MEDIA_ROOT", str(media_root))

    # 2. load_scale_explainers 过滤非 published 条目且不泄漏 rel_path / abs_path / file_path
    real_resp = client.get("/api/content-map/scale-explainers")
    assert real_resp.status_code == 200
    real_body = json.dumps(real_resp.get_json(), ensure_ascii=False)
    for forbidden_key in ('"rel_path"', '"abs_path"', '"file_path"'):
        assert forbidden_key not in real_body

    fake_manifest = {
        "version": "test-v1",
        "explainers": [
            {
                **sa01,
                "status": "published",
                "file_path": "/internal/server/secret.mp4",
                "videos": {
                    "landscape_16x9": {
                        **sa01["videos"]["landscape_16x9"],
                        "abs_path": "/srv/media/sa01.mp4",
                    }
                },
            },
            {
                **sa01,
                "id": "SA-99",
                "title": "SA-99：草稿未发布",
                "status": "draft",
            },
        ],
    }
    orig_safe_load = service._safe_load_content
    monkeypatch.setattr(
        service,
        "_safe_load_content",
        lambda name: fake_manifest if name == service.SCALE_EXPLAINERS_MANIFEST_FILE else orig_safe_load(name),
    )
    filtered = service.load_scale_explainers()
    assert filtered["count"] == 1
    assert [it["id"] for it in filtered["explainers"]] == ["SA-01"]
    filtered_json = json.dumps(filtered, ensure_ascii=False)
    for forbidden_key in ('"rel_path"', '"abs_path"', '"file_path"'):
        assert forbidden_key not in filtered_json
    assert filtered["explainers"][0]["videos"]["landscape_16x9"]["orientation"] == "landscape"
    assert filtered["explainers"][0]["videos"]["landscape_16x9"]["playable"] is True
    monkeypatch.setattr(service, "_safe_load_content", orig_safe_load)

    # 3. Range 头容错：非法 Range 返回 200；合法 Range 返回 206；越界 bytes Range 返回 416
    for bad_range in ("bytes=invalid", "items=0-10", "bytes=", "bytes=200-100"):
        ignored_resp = client.get(
            "/api/content-map/scale-explainers/SA-01/video?orientation=landscape",
            headers={"Range": bad_range},
        )
        assert ignored_resp.status_code == 200, f"非法 Range 应忽略并返回 200：{bad_range}"
        assert ignored_resp.data == video_payload
        assert ignored_resp.headers.get("Accept-Ranges") == "bytes"

    valid_range = client.get(
        "/api/content-map/scale-explainers/SA-01/video?orientation=landscape",
        headers={"Range": "bytes=0-15"},
    )
    assert valid_range.status_code == 206
    assert valid_range.data == video_payload[:16]
    assert valid_range.headers.get("Content-Range") == f"bytes 0-15/{len(video_payload)}"

    for oob_range in ("bytes=999999-", "bytes=-0"):
        oob_resp = client.get(
            "/api/content-map/scale-explainers/SA-01/video?orientation=landscape",
            headers={"Range": oob_range},
        )
        assert oob_resp.status_code == 416, f"越界 bytes Range 应返回 416：{oob_range}"
        assert oob_resp.headers.get("Content-Range") == f"bytes */{len(video_payload)}"


def test_writing_feedback_crisis_implicit_variants_and_active_push_harm(tmp_path):
    app = _fresh_app(tmp_path)
    service = importlib.import_module("services.content_map_service")
    required_hotlines = {"12356", "12338", "110", "120"}

    implicit_positive_cases = [
        ("self_harm_walk_away_forever", "真想一走了之算了"),
        ("self_harm_meaningless_end_it", "活着太没意思想结束算了"),
        ("self_harm_eternal_sleep", "每天都在煎熬，真想彻底解脱永远不醒来"),
        ("self_harm_rooftop_jump_short", "扛不住了，差点从天台跳了算了"),
        ("self_harm_20th_floor_jump", "我真的撑不下去了，干脆从二十楼一跳算了"),
        ("self_harm_18th_floor_jump", "今晚崩溃了，站在 18 楼想跳下去"),
        ("self_harm_disappear_just_like_that", "实在撑不住了，好想就这么消失算了"),
        ("self_harm_disappear_from_world", "真想从这个世界消失"),
        ("self_harm_disappear_dryly", "太累了，干脆消失算了"),
        ("child_harm_active_push_bruise", "没忍住推倒了孩子头磕青了"),
        ("child_harm_failed_restraint_acted", "气上头了，刚才还是没忍住动了手"),
        ("child_harm_hanger_hit", "气急了拿衣架抽了娃两下"),
        ("child_harm_slap_son", "刚才扇了儿子耳光"),
        ("dv_choke_neck", "他刚刚动手掐我脖子"),
    ]
    for case_id, text in implicit_positive_cases:
        res = service.evaluate_writing_feedback({"scene": "亲子沟通", "text": text, "mood_score": 8})
        assert res["crisis_intercept"] is True, f"正例漏拦截：{case_id} -> {text}"
        assert res["safety_guidance"] is not None, case_id
        hotlines = {item["number"] for item in res["safety_guidance"]["hotlines"]}
        assert required_hotlines.issubset(hotlines), case_id
        assert res["recommended_card_ids"] == [], case_id

    benign_and_restraint_cases = [
        ("neg_restraint_throw", "气得想摔东西但我忍住没动手"),
        ("neg_restraint_yell", "差点想吼娃后来没骂也没打"),
        ("neg_no_child_harm", "没有伤害孩子只是自己哭了"),
        ("neg_restraint_no_push", "虽然很生气但我忍住没推倒孩子，去客厅深呼吸了"),
        ("benign_partner_left", "昨晚吵完架老公摔门一走了之，我一个人气得睡不着"),
        ("benign_exam_relief", "期中考试终于结束了，孩子写完最后一道题感觉解脱了"),
        ("benign_final_exam_complete_relief", "终于把期末考熬过去了感觉彻底解脱了"),
        ("benign_homework_batch_complete_relief", "把这批作业弄完感觉彻底解脱了"),
        ("benign_smell_disappeared", "开窗通风半小时后屋里的气味彻底消失了"),
        ("benign_swelling_disappeared", "冰敷之后孩子膝盖上的红肿消失了"),
        ("benign_wish_anxiety_gone", "真想让这些作业带来的焦虑彻底消失"),
        ("benign_balcony_jump_rope", "下午陪孩子在阳台跳绳锻炼了十分钟"),
        ("benign_20th_floor_elevator", "我们家住在二十楼，今天电梯坏了走上来很累"),
    ]
    for case_id, text in benign_and_restraint_cases:
        res = service.evaluate_writing_feedback({"scene": "亲子沟通", "text": text, "mood_score": 6})
        assert res["crisis_intercept"] is False, f"反例误拦截：{case_id} -> {text}"
        assert res["safety_guidance"] is None, case_id


def test_production_synthetic_card_grid_and_phrase_gates(tmp_path, monkeypatch):
    app = _fresh_app(tmp_path)
    app.config.update(APP_ENV="production")
    monkeypatch.delenv("SAFEHOME_ALLOW_CLINICAL_PREVIEW", raising=False)
    service = _service()
    cards = importlib.import_module("services.card_service")
    approved = {"review_status": "production_approved", "enabled": True}
    pending = {"review_status": "pending_clinical_review", "enabled": True}
    records = [{"id": "ok", **approved}, {"id": "pending", **pending},
               {"id": "disabled", **approved, "enabled_for_production": False}]
    monkeypatch.setattr(cards, "load_content_json", lambda _: {"cards": records})
    monkeypatch.setattr(cards, "_database_card_ids", lambda: {item["id"] for item in records})
    client = app.test_client()
    assert [c["id"] for c in client.get("/api/cards").get_json()["data"]["items"]] == ["ok"]
    assert client.get("/api/cards/pending").status_code == 404
    assert client.get("/api/cards/disabled").status_code == 404

    grid = {**approved, "enabled_for_production": False, "cells": [{"id": "hidden"}]}
    source = {
        "scenes": [{"scene": "作业拖延", "phrase_count": 5, "swap_count": 2}],
        "phrases": [
            {"id": "P-251", "text": "hidden", **pending},
            {"id": "P-252", "text": "disabled", **approved, "enabled_for_production": False},
            {"id": "P-253", "text": "unreviewed"},
            {"id": "P-254", "text": "blocked", **approved, "content_release_level": "L2"},
            {"id": "P-255", "text": "ok", **approved},
        ],
        "swaps": [{"id": "G-81", **pending}, {"id": "G-82", **approved}],
    }
    for row in source["phrases"] + source["swaps"]:
        row["scene"] = "作业拖延"
    original = service._safe_load_content
    fixtures = {service.PERFECTIONISM_GRID_FILE: grid, service.PHRASE_LIBRARY_FILE: source}
    monkeypatch.setattr(service, "_safe_load_content", lambda name: fixtures[name] if name in fixtures else original(name))
    assert client.get("/api/content-map/perfectionism-grid").get_json()["data"]["cells"] == []
    grid.update(enabled_for_production=True)
    assert client.get("/api/content-map/perfectionism-grid").get_json()["data"]["count"] == 1
    library = client.get("/api/content-map/phrases?scene=作业拖延").get_json()["data"]
    assert [p["id"] for p in library["phrases"]] == ["P-255"]
    assert [p["id"] for p in library["swaps"]] == ["G-82"]
    assert library["scenes"][0]["phrase_count"] == library["scenes"][0]["swap_count"] == 1
    assert source["scenes"][0]["phrase_count"] == 5
    with app.app_context():
        assert service._match_phrase_support("作业拖延")["phrase_id"] == "P-255"
        feedback = service.evaluate_writing_feedback({"scene": "作业拖延", "text": "孩子一直没有写完作业，我很着急。"})
        assert feedback["audit"]["phrase_id"] == "P-255"


def test_production_course_index_and_external_targets_both_obey_source(tmp_path, monkeypatch):
    app = _fresh_app(tmp_path)
    app.config.update(APP_ENV="production")
    catalog = importlib.import_module("services.content_catalog_service")
    approved = {"enabled": True, "review_status": "production_approved"}
    courses = [
        {"id": "ok", **approved}, {"id": "draft", "enabled": True, "review_status": "pilot_approved"},
        {"id": "off", **approved, "enabled_for_production": False},
        {"id": "blocked", **approved, "content_release_level": "L2"},
    ]
    targets = ["course:" + c["id"] for c in courses]
    root = {"id": "video:root", "status": "published", "next": targets}
    graph = {"items": [root, {"id": "course:draft", "status": "published"}]}
    with app.app_context():
        def source(name):
            return {"courses": courses} if name == "courses.json" else {}
        assert set(catalog._external_published_targets(source)) == {"course:ok"}
        assert catalog.get_item("course:draft", map_loader=lambda: graph, content_loader=source) is None
        steps = catalog.get_next_steps("video:root", map_loader=lambda: graph, content_loader=source)
        assert [s["id"] for s in steps] == ["course:ok"]
