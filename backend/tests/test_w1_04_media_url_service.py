import hashlib
import importlib
import importlib.util
import json
import sys
from copy import deepcopy
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

import pytest
from flask import Flask


PROJECT_ROOT = Path(__file__).resolve().parents[2]
if str(PROJECT_ROOT / "backend") not in sys.path:
    sys.path.insert(0, str(PROJECT_ROOT / "backend"))


@pytest.fixture
def media_app(monkeypatch):
    for module_name in list(sys.modules):
        if module_name in {"app", "config", "database", "models"} or module_name.startswith(("routes.", "services.")):
            sys.modules.pop(module_name, None)
    service = importlib.import_module("services.media_url_service")
    app = Flask(__name__)
    app.config.from_object(importlib.import_module("config").Config)
    app.config.update(
        TESTING=True, APP_ENV="testing", CONTENT_DIR=PROJECT_ROOT / "content",
        MEDIA_CDN_BASE_URL="", MEDIA_SIGNING_SECRET="", MEDIA_SIGNED_URL_TTL_SECONDS=900,
        MEDIA_LOCAL_VIDEO_FALLBACK_ENABLED=True,
    )
    monkeypatch.delenv("SAFEHOME_ENV", raising=False)
    app.register_blueprint(importlib.import_module("routes.content_map").bp)
    app.register_blueprint(importlib.import_module("routes.cards").bp)
    app.register_blueprint(importlib.import_module("routes.courses").bp)
    monkeypatch.setattr(service, "load_content_json", lambda name: json.loads(
        (Path(app.config["CONTENT_DIR"]) / name).read_text(encoding="utf-8")))
    monkeypatch.setattr(importlib.import_module("services.content_map_service"), "load_content_json", service.load_content_json)
    monkeypatch.setattr(importlib.import_module("routes.courses"), "load_content_json", service.load_content_json)
    with app.app_context():
        yield app, service


def test_type_a_signature_lasts_fifteen_minutes_and_supports_public_urls(media_app, monkeypatch):
    app, service = media_app
    app.config.update(MEDIA_CDN_BASE_URL="https://cdn.example.com/assets", MEDIA_SIGNING_SECRET="test-secret")
    monkeypatch.setattr(service.time, "time", lambda: 1800000000)
    monkeypatch.setattr(service.secrets, "token_hex", lambda size: "abc123")
    parsed = urlsplit(service.build_signed_media_url("videos/演示 01.mp4"))
    timestamp, nonce, user_id, digest = parse_qs(parsed.query)["sign"][0].split("-")
    assert int(timestamp) + app.config["MEDIA_SIGNED_URL_TTL_SECONDS"] == 1800000900
    assert (nonce, user_id) == ("abc123", "0")
    assert digest == hashlib.md5(f"{parsed.path}-{timestamp}-{nonce}-0-test-secret".encode()).hexdigest()
    assert "%E6%BC%94" in parsed.path and "%20" in parsed.path
    shorter = service.build_signed_media_url("videos/demo.mp4", ttl_seconds=60)
    assert int(parse_qs(urlsplit(shorter).query)["sign"][0].split("-")[0]) + 900 == 1800000060
    assert service.build_signed_media_url("posters/K-01.jpg", private=False) == "https://cdn.example.com/assets/posters/K-01.jpg"
    app.config["MEDIA_SIGNING_SECRET"] = ""
    assert service.build_signed_media_url("videos/demo.mp4") == "https://cdn.example.com/assets/videos/demo.mp4"


@pytest.mark.parametrize("object_key", ["../etc/passwd", "videos/../demo.mp4", "videos\\demo.mp4", "\\", "videos/\x00demo.mp4", "videos/\ndemo.mp4", "%2e%2e/etc/passwd", "/etc/passwd", "https://other.example/demo.mp4"])
def test_object_key_rejects_path_traversal(media_app, object_key):
    _, service = media_app
    with pytest.raises(ValueError):
        service.build_signed_media_url(object_key)


@pytest.fixture
def released_media(media_app, monkeypatch):
    # CDN 正例使用内存副本；生产源文件仍按真实审校状态验证。
    app, service = media_app
    facade = importlib.import_module("services.content_map_service")
    original = facade._safe_load_content
    manifest = deepcopy(original(service.SCALE_EXPLAINERS_MANIFEST_FILE))
    for item in manifest["explainers"]:
        item["review_status"] = "production_approved"
    monkeypatch.setattr(facade, "_safe_load_content", lambda name: (
        manifest if name == service.SCALE_EXPLAINERS_MANIFEST_FILE else original(name)
    ))
    return manifest


def test_cdn_metadata_and_redirects_never_send_local_files(media_app, monkeypatch, released_media):
    app, service = media_app
    app.config.update(APP_ENV="production", MEDIA_CDN_BASE_URL="https://cdn.example.com", MEDIA_SIGNING_SECRET="test-secret")
    routes = importlib.import_module("routes.content_map")

    def reject_local(*args, **kwargs):
        pytest.fail("CDN mode must not read or send local media")

    monkeypatch.setattr(routes, "send_file", reject_local)
    monkeypatch.setattr(routes, "send_from_directory", reject_local)
    monkeypatch.setattr(service, "_media_root_candidates", reject_local)
    client = app.test_client()
    metadata = client.get("/api/content-map/scale-explainers").get_json()["data"]
    assert metadata["count"] == 24
    for item in metadata["explainers"]:
        assert item["has_playable_video"] is True
        for video in item["videos"].values():
            assert video["playable"] is True
            assert video["url"].startswith("https://cdn.example.com/")
            assert "?sign=" in video["url"]
        assert all("?sign=" in url for url in item["video_urls"].values())
    response = client.get("/api/content-map/scale-explainers/SA-01/video", headers={"Range": "bytes=0-15"})
    assert response.status_code == 302
    assert response.location.startswith("https://cdn.example.com/") and "?sign=" in response.location
    assert response.headers["Cache-Control"] == "private, no-store"
    assert response.headers["Cross-Origin-Resource-Policy"] == "cross-origin"
    poster = client.get("/api/content-map/posters/watercolor/K-01.jpg")
    assert poster.status_code == 302
    assert poster.location == "https://cdn.example.com/posters/watercolor/K-01.jpg"
    assert poster.headers["Cache-Control"] == "public, max-age=2592000"
    assert poster.headers["Cross-Origin-Resource-Policy"] == "cross-origin"
    assert client.get("/api/content-map/scale-explainers/SA-99/video").status_code == 404
    assert client.get("/api/content-map/scale-explainers/SA-01/video?orientation=invalid").status_code == 400
    assert client.get("/api/content-map/posters/invalid/K-01.jpg").status_code == 404


@pytest.mark.parametrize("environment", ["production", "release", "staging"])
def test_non_dev_without_cdn_never_streams_even_with_local_overrides(media_app, monkeypatch, tmp_path, environment):
    app, service = media_app
    manifest = service.load_content_json("scale_explainers_manifest.json")
    rel_path = manifest["explainers"][0]["videos"]["landscape_16x9"]["rel_path"]
    video = tmp_path / rel_path
    video.parent.mkdir(parents=True)
    video.write_bytes(b"local-video")
    app.config.update(APP_ENV=environment, MEDIA_LOCAL_VIDEO_FALLBACK_ENABLED=True)
    monkeypatch.setenv("SAFEHOME_MEDIA_ROOT", str(tmp_path))
    monkeypatch.setenv("SAFEHOME_LOCAL_MEDIA_FALLBACK", str(tmp_path))
    monkeypatch.setenv("SAFEHOME_ALLOW_CLINICAL_PREVIEW", "1")

    def reject_local(*args, **kwargs):
        pytest.fail("Non-development environments must not try local media")

    monkeypatch.setattr(importlib.import_module("routes.content_map"), "send_file", reject_local)
    monkeypatch.setattr(service, "_media_root_candidates", reject_local)
    assert service.resolve_scale_explainer_video("SA-01") is None
    assert all(not item["has_playable_video"] for item in service.list_scale_explainers()["explainers"])
    client = app.test_client()
    metadata = client.get("/api/content-map/scale-explainers").get_json()["data"]
    assert all(not video["playable"] for item in metadata["explainers"] for video in item["videos"].values())
    assert client.get("/api/content-map/scale-explainers/SA-01/video").status_code == 404


def test_local_video_fallback_can_be_disabled_in_development(media_app, monkeypatch):
    app, service = media_app
    app.config["MEDIA_LOCAL_VIDEO_FALLBACK_ENABLED"] = False
    monkeypatch.setenv("SAFEHOME_MEDIA_ROOT", str(PROJECT_ROOT))
    assert service.resolve_scale_explainer_video("SA-01") is None
    assert app.test_client().get("/api/content-map/scale-explainers/SA-01/video").status_code == 404


def test_poster_uses_current_content_dir(media_app, tmp_path):
    app, _ = media_app
    poster = tmp_path / "posters" / "celadon" / "K-01.jpg"
    poster.parent.mkdir(parents=True)
    poster.write_bytes(b"custom-jpeg")
    app.config["CONTENT_DIR"] = str(tmp_path)
    response = app.test_client().get("/api/content-map/posters/celadon/K-01.jpg")
    try:
        assert response.status_code == 200 and response.data == b"custom-jpeg"
        assert response.headers["Cross-Origin-Resource-Policy"] == "cross-origin"
    finally:
        response.close()


def test_quick_audio_slots_and_public_endpoint(media_app, monkeypatch):
    app, service = media_app
    app.config.update(MEDIA_CDN_BASE_URL="https://cdn.example.com", MEDIA_SIGNING_SECRET="test-secret")
    assert service.resolve_quick_card_audio({"file_id": "", "audio_url": ""}) == {
        "audio_file_id": "", "audio_ready": False, "audio_url": "",
    }
    configured = service.resolve_quick_card_audio({"object_key": "audio/pause.mp3"})
    assert configured["audio_ready"] is True
    assert configured["audio_url"].startswith("https://cdn.example.com/audio/pause.mp3?sign=")
    cloud = service.resolve_quick_card_audio({"file_id": "cloud://env.bucket/audio/pause.mp3"})
    assert cloud["audio_ready"] is True
    assert cloud["audio_url"].startswith("https://cdn.example.com/audio/pause.mp3?sign=")
    assert not service.resolve_quick_card_audio({"file_id": "invalid"})["audio_ready"]
    assert not service.resolve_quick_card_audio({"audio_url": "javascript:alert(1)"})["audio_ready"]
    quick_service = importlib.import_module("services.quick_card_service")
    quick = service.load_content_json("quick_cards.json")
    training = service.load_content_json("training_cards.json")
    monkeypatch.setattr(quick_service, "load_content_json", lambda name: quick)
    monkeypatch.setattr(quick_service, "list_cards", lambda **kwargs: training["cards"])
    client = app.test_client()
    response = client.get("/api/cards/quick")
    assert response.status_code == 200
    cards = [card for group in response.get_json()["data"]["groups"] for card in group["cards"]]
    assert len(cards) == 6 and all(card["audio_ready"] is False for card in cards)
    quick["audio"][cards[0]["id"]]["object_key"] = "audio/pause.mp3"
    updated = client.get("/api/cards/quick").get_json()["data"]["groups"][0]["cards"][0]
    assert updated["audio_ready"] is True
    assert updated["audio_url"].startswith("https://cdn.example.com/audio/pause.mp3?sign=")


def test_four_expert_demo_slots_remain_unready_until_configured(media_app, monkeypatch):
    app, service = media_app
    app.config.update(MEDIA_CDN_BASE_URL="https://cdn.example.com", MEDIA_SIGNING_SECRET="test-secret")
    for number in range(1, 5):
        assert service.resolve_expert_demo_video(f"expert_demo_{number:02}")["video_ready"] is False
    monkeypatch.setattr(service, "load_content_json", lambda name: {
        "expert_demos": {"expert_demo_01": {"object_key": "experts/demo01.mp4"}},
    })
    video = service.resolve_expert_demo_video("expert_demo_01")
    assert video["video_ready"] is True
    assert video["video_url"].startswith("https://cdn.example.com/experts/demo01.mp4?sign=")


@pytest.mark.parametrize("environment,flag,enabled", [
    ("development", "1", True), ("testing", "0", False),
    ("production", "1", False), ("staging", "1", False),
])
def test_media_environment_configuration(monkeypatch, environment, flag, enabled):
    monkeypatch.setenv("APP_ENV", environment)
    monkeypatch.setenv("MEDIA_CDN_BASE_URL", "https://cdn.example.com")
    monkeypatch.setenv("MEDIA_SIGNING_SECRET", "test-secret")
    monkeypatch.setenv("MEDIA_SIGNED_URL_TTL_SECONDS", "600")
    monkeypatch.setenv("MEDIA_LOCAL_VIDEO_FALLBACK_ENABLED", flag)
    spec = importlib.util.spec_from_file_location("w1_media_config", PROJECT_ROOT / "backend" / "config.py")
    config = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(config)
    assert config.Config.MEDIA_CDN_BASE_URL == "https://cdn.example.com"
    assert config.Config.MEDIA_SIGNING_SECRET == "test-secret"
    assert config.Config.MEDIA_SIGNED_URL_TTL_SECONDS == 600
    assert config.Config.MEDIA_LOCAL_VIDEO_FALLBACK_ENABLED is enabled


def test_expanded_explainers_cdn_local_range_and_production_block(media_app, monkeypatch, tmp_path, released_media):
    app, service = media_app
    client = app.test_client()
    target_ids = ("G-01", "T-01", "SA-10", "SA-20")

    # 1. CDN 模式返回 302 签名链接且不读本地文件
    app.config.update(APP_ENV="production", MEDIA_CDN_BASE_URL="https://cdn.example.com", MEDIA_SIGNING_SECRET="test-secret")
    for eid in target_ids:
        resp = client.get(f"/api/content-map/scale-explainers/{eid}/video")
        assert resp.status_code == 302, eid
        assert resp.location.startswith("https://cdn.example.com/") and "?sign=" in resp.location
        assert resp.headers["Cache-Control"] == "private, no-store"
        assert resp.headers["Cross-Origin-Resource-Policy"] == "cross-origin"

    # 2. 非生产本地回退模式返回真实 206 Partial Content 视频流
    app.config.update(APP_ENV="testing", MEDIA_CDN_BASE_URL="", MEDIA_SIGNING_SECRET="", MEDIA_LOCAL_VIDEO_FALLBACK_ENABLED=True)
    real_media_root = Path(r"D:\桌面\Desktop\2026.10work")
    manifest = service.load_content_json("scale_explainers_manifest.json")
    by_id = {item["id"]: item for item in manifest["explainers"]}
    if all((real_media_root / by_id[eid]["videos"]["landscape_16x9"]["rel_path"]).is_file() for eid in target_ids):
        monkeypatch.setenv("SAFEHOME_LOCAL_MEDIA_FALLBACK", str(real_media_root))
        monkeypatch.delenv("SAFEHOME_MEDIA_ROOT", raising=False)
    else:
        for eid in target_ids:
            rel_path = by_id[eid]["videos"]["landscape_16x9"]["rel_path"]
            fpath = tmp_path / rel_path
            fpath.parent.mkdir(parents=True, exist_ok=True)
            fpath.write_bytes(b"FTYPMP4-" + eid.encode("ascii") + (b"0123456789ABCDEF" * 64))
        monkeypatch.setenv("SAFEHOME_LOCAL_MEDIA_FALLBACK", str(tmp_path))
        monkeypatch.delenv("SAFEHOME_MEDIA_ROOT", raising=False)

    for eid in target_ids:
        resp = client.get(
            f"/api/content-map/scale-explainers/{eid}/video?orientation=landscape",
            headers={"Range": "bytes=0-255"},
        )
        try:
            assert resp.status_code == 206, eid
            assert resp.mimetype == "video/mp4"
            assert len(resp.data) == 256
            assert resp.headers.get("Content-Range", "").startswith("bytes 0-255/")
        finally:
            resp.close()

    # 3. production 无 CDN 时严格返回 404，拒绝本地回退
    app.config.update(APP_ENV="production", MEDIA_CDN_BASE_URL="", MEDIA_LOCAL_VIDEO_FALLBACK_ENABLED=True)
    for eid in target_ids:
        assert client.get(f"/api/content-map/scale-explainers/{eid}/video").status_code == 404, eid

    # 4. 非白名单前缀或格式严格拒绝
    for bad_id in ("X-01", "SA-1", "G-99", "T-99", "K-01"):
        assert client.get(f"/api/content-map/scale-explainers/{bad_id}/video").status_code == 404


def test_course_scale_metadata_is_clean_and_does_not_mutate_cached_content(media_app):
    app, service = media_app
    app.config.update(MEDIA_CDN_BASE_URL="https://cdn.example.com", MEDIA_SIGNING_SECRET="")
    internal_paths = {field: "private/local/video.mp4" for field in service.INTERNAL_MEDIA_PATH_FIELDS}
    manifest = {"explainers": [
        {"id": "SA-01", "status": "draft", "worksheet_ids": ["unpublished"]},
        {
            "id": "SA-01", "status": "published",
            "worksheet_ids": [" anxiety_v1 ", "", "  ", None, 42, "stress_v1"],
            "scale_name": " Anxiety scale ", "scale_code": " ANX ",
            "videos": {"landscape_16x9": {"object_key": "videos/SA-01.mp4", **internal_paths}},
            **internal_paths,
        },
        {"id": "SA-02", "status": "draft", "worksheet_ids": ["unpublished"],
         "scale_name": "Draft", "scale_code": "DRAFT"},
    ]}
    course = {"sections": [
        {"video": {"explainer_id": "SA-01", **internal_paths}},
        {"video": {"explainer_id": "SA-01", "feed_id": "external-feed",
                   "video_url": "https://external.example/video", "playable": True}},
        {"video": {"explainer_id": "SA-02"}},
    ]}
    original_course, original_manifest = deepcopy(course), deepcopy(manifest)
    loads = []

    def loader(filename):
        loads.append(filename)
        return manifest

    enriched = service.enrich_course_sections_media(course, loader=loader)
    for section in enriched["sections"][:2]:
        video = section["video"]
        assert video["worksheet_ids"] == ["anxiety_v1", "stress_v1"]
        assert video["scale_name"] == "Anxiety scale"
        assert video["scale_code"] == "ANX"
        assert service.INTERNAL_MEDIA_PATH_FIELDS.isdisjoint(video)
        assert "videos" not in video
        assert video["playable"] is True
    assert enriched["sections"][0]["video"]["video_url"] == "https://cdn.example.com/videos/SA-01.mp4"
    assert enriched["sections"][1]["video"]["video_url"] == "https://external.example/video"
    assert enriched["sections"][2]["video"] == {
        "explainer_id": "SA-02", "video_url": "", "playable": False,
    }
    assert loads == [service.SCALE_EXPLAINERS_MANIFEST_FILE]
    assert course == original_course and manifest == original_manifest
    enriched["sections"][0]["video"]["worksheet_ids"].append("new_id")
    assert manifest == original_manifest


def test_course_guide_without_worksheet_ids_keeps_existing_video_behavior(media_app, monkeypatch):
    app, service = media_app
    app.config.update(APP_ENV="production", MEDIA_CDN_BASE_URL="")
    manifest = {"explainers": [{
        "id": "G-01", "status": "published", "review_status": "production_approved", "scale_name": " ", "scale_code": "",
    }]}
    monkeypatch.setattr(service, "_load_content", lambda filename: manifest)
    course = {"sections": [{"video": {"explainer_id": "G-01"}}]}
    assert service.enrich_course_sections_media(course)["sections"][0]["video"] == {
        "explainer_id": "G-01", "video_url": "", "playable": False,
    }
    assert course == {"sections": [{"video": {"explainer_id": "G-01"}}]}


def test_video_collection_courses_dual_mode_media_resolution(media_app, monkeypatch, tmp_path):
    app, service = media_app
    courses_route = importlib.import_module("routes.courses")
    client = app.test_client()

    # 列表包含 9 门课，含 course_kind 与 section_ids
    listing = client.get("/api/courses").get_json()["data"]["items"]
    assert len(listing) == 9
    summary_by_id = {item["id"]: item for item in listing}
    assert summary_by_id["understand_child_emotion"]["course_kind"] == "text_guide"
    assert summary_by_id["guide_miniprogram_walkthrough"]["course_kind"] == "video_collection"
    assert summary_by_id["guide_miniprogram_walkthrough"]["section_ids"] == ["G-01", "T-01", "T-02", "T-03", "T-04"]
    assert summary_by_id["scale_emotion_stress_explainers"]["section_ids"] == ["SA-01", "SA-02", "SA-03", "SA-05", "SA-10", "SA-20"]

    # 准备本地视频回退目录（优先使用真实成品目录，否则在 tmp_path 生成测试 MP4）
    manifest = service.load_content_json("scale_explainers_manifest.json")
    by_id = {item["id"]: item for item in manifest["explainers"]}
    expected_courses = {
        "guide_miniprogram_walkthrough": ["G-01", "T-01", "T-02", "T-03", "T-04"],
        "scale_emotion_stress_explainers": ["SA-01", "SA-02", "SA-03", "SA-05", "SA-10", "SA-20"],
    }
    real_media_root = Path(r"D:\桌面\Desktop\2026.10work")
    all_eids = [eid for ids in expected_courses.values() for eid in ids]
    if all((real_media_root / by_id[eid]["videos"]["landscape_16x9"]["rel_path"]).is_file() for eid in all_eids):
        monkeypatch.setenv("SAFEHOME_LOCAL_MEDIA_FALLBACK", str(real_media_root))
    else:
        for eid in all_eids:
            fpath = tmp_path / by_id[eid]["videos"]["landscape_16x9"]["rel_path"]
            fpath.parent.mkdir(parents=True, exist_ok=True)
            fpath.write_bytes(b"FTYPMP4-" + eid.encode("ascii"))
        monkeypatch.setenv("SAFEHOME_LOCAL_MEDIA_FALLBACK", str(tmp_path))
    monkeypatch.delenv("SAFEHOME_MEDIA_ROOT", raising=False)

    # 1. 非生产本地回退模式
    app.config.update(APP_ENV="testing", MEDIA_CDN_BASE_URL="", MEDIA_SIGNING_SECRET="", MEDIA_LOCAL_VIDEO_FALLBACK_ENABLED=True)
    for course_id, expected_ids in expected_courses.items():
        resp = client.get(f"/api/courses/{course_id}")
        assert resp.status_code == 200
        course = resp.get_json()["data"]["course"]
        assert [sec["id"] for sec in course["sections"]] == expected_ids
        raw_text = json.dumps(course, ensure_ascii=False)
        assert '"rel_path"' not in raw_text and '"abs_path"' not in raw_text
        for sec, eid in zip(course["sections"], expected_ids):
            video = sec["video"]
            assert video["playable"] is True
            assert video["video_url"] == f"/api/content-map/scale-explainers/{eid}/video?orientation=landscape"

    # 2. CDN 模式返回签名链接并附带 private, no-store
    app.config.update(APP_ENV="testing", MEDIA_CDN_BASE_URL="https://cdn.example.com", MEDIA_SIGNING_SECRET="test-secret")
    for course_id, expected_ids in expected_courses.items():
        resp = client.get(f"/api/courses/{course_id}")
        assert resp.status_code == 200
        assert resp.headers.get("Cache-Control") == "private, no-store"
        course = resp.get_json()["data"]["course"]
        assert [sec["id"] for sec in course["sections"]] == expected_ids
        for sec in course["sections"]:
            video = sec["video"]
            assert video["playable"] is True
            assert video["video_url"].startswith("https://cdn.example.com/")
            assert "?sign=" in video["video_url"]

    # 3. 生产无 CDN 时 9 门课均正式开放，但严格返回 playable=False 且 video_url=""（禁止生产回退本地视频）
    app.config.update(APP_ENV="production", MEDIA_CDN_BASE_URL="", MEDIA_SIGNING_SECRET="", MEDIA_LOCAL_VIDEO_FALLBACK_ENABLED=True)
    assert len(client.get("/api/courses").get_json()["data"]["items"]) == 9
    for course_id, expected_ids in expected_courses.items():
        resp = client.get(f"/api/courses/{course_id}")
        assert resp.status_code == 200
        course = resp.get_json()["data"]["course"]
        assert [sec["id"] for sec in course["sections"]] == expected_ids
        for sec in course["sections"]:
            video = sec["video"]
            assert video["playable"] is False
            assert video["video_url"] == ""


def test_production_pending_explainers_never_sign_or_use_preloaded_slots(media_app, monkeypatch):
    app, service = media_app
    app.config.update(APP_ENV="production", MEDIA_CDN_BASE_URL="https://cdn.example.com", MEDIA_SIGNING_SECRET="test")
    monkeypatch.delenv("SAFEHOME_ALLOW_CLINICAL_PREVIEW", raising=False)
    client = app.test_client()
    assert client.get("/api/content-map/scale-explainers").get_json()["data"]["count"] == 24
    live_redirect = client.get("/api/content-map/scale-explainers/SA-01/video")
    assert live_redirect.status_code == 302 and "?sign=" in live_redirect.location
    base = {"status": "published", "review_status": "production_approved",
            "videos": {"landscape_16x9": {"object_key": "protected.mp4"}}}
    manifest = {"explainers": [
        {**base, "id": "SA-90", "review_status": "pending_clinical_review"},
        {**base, "id": "SA-91", "enabled_for_production": False},
        {**base, "id": "SA-92", "content_release_level": "L3"},
        {**base, "id": "SA-93", "review_status": "draft_requires_psychology_review"},
    ]}
    monkeypatch.setattr(service, "build_signed_media_url", lambda *a, **kw: pytest.fail("blocked video was signed"))
    facade = importlib.import_module("services.content_map_service")
    monkeypatch.setattr(facade, "_safe_load_content", lambda name: manifest)
    assert client.get("/api/content-map/scale-explainers").get_json()["data"]["explainers"] == []
    for item in manifest["explainers"]:
        assert service._resolve_explainer_video_from_item(item) is None
        assert client.get(f"/api/content-map/scale-explainers/{item['id']}/video").status_code == 404
        video = {"explainer_id": item["id"], "file_id": "external", "feed_id": "slot",
                 "playable": True, "video_url": "https://blocked.example/video"}
        course = {"sections": [{"video": video}]}
        result = service.enrich_course_sections_media(course, loader=lambda name: manifest)
        assert result["sections"][0]["video"] == {"playable": False, "video_url": ""}
        assert video["playable"] is True
