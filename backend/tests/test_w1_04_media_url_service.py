import hashlib
import importlib
import importlib.util
import json
import sys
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
    monkeypatch.setattr(service, "load_content_json", lambda name: json.loads(
        (Path(app.config["CONTENT_DIR"]) / name).read_text(encoding="utf-8")))
    monkeypatch.setattr(importlib.import_module("services.content_map_service"), "load_content_json", service.load_content_json)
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


def test_cdn_metadata_and_redirects_never_send_local_files(media_app, monkeypatch):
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
    assert metadata["count"] == 9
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
