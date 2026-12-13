"""Flask application entrypoint for the SafeHome MVP backend."""

import json
from pathlib import Path
import hashlib
import logging
from logging.config import dictConfig
import os
import time
import uuid
from importlib import import_module

from flask import Flask, g, jsonify, request
from flask.json.provider import DefaultJSONProvider
from werkzeug.exceptions import HTTPException

from config import Config, effective_deployment_channel, is_non_dev_env
from database import check_database_health, get_connection, init_db
from routes.assessments import bp as assessments_bp
from routes.auth import bp as auth_bp
from routes.cards import bp as cards_bp
from routes.checkins import bp as checkins_bp
from routes.consent import bp as consent_bp
from routes.courses import bp as courses_bp
from routes.diaries import bp as diaries_bp
from routes.emotion_thermometer import bp as emotion_thermometer_bp
from routes.safety import bp as safety_bp
from services.unified_risk_engine import load_compiled_rules
from services.content_loader import warm_parsed_content_cache
from services.input_validation_service import InputValidationError
from routes.feedback import bp as feedback_bp
from routes.family import bp as family_bp
from routes.general_growth import bp as general_growth_bp
from routes.goals import bp as goals_bp
from routes.journey import bp as journey_bp
from routes.home import bp as home_bp
from routes.perfectionism import bp as perfectionism_bp
from routes.messages import bp as messages_bp
from routes.minor_safeguards import bp as minor_safeguards_bp
from routes.notifications import bp as notifications_bp
from routes.parent_assessments import bp as parent_assessments_bp
from routes.privacy import bp as privacy_bp
from routes.product_events import bp as product_events_bp
from routes.profile import bp as profile_bp
from routes.progress_summary import bp as progress_summary_bp
from routes.programs import bp as programs_bp
from routes.reports import bp as reports_bp
from routes.training_plan import bp as training_plan_bp
# 商业化功能骨架（docs/11_商业化开发/开发框架.md）
from routes.insights import bp as insights_bp
from routes.thermometer_anchors import bp as thermometer_anchors_bp
from routes.deep_report import bp as deep_report_bp
from routes.commerce import bp as commerce_bp
from routes.content_map import bp as content_map_bp
from services.runtime_metrics import record_response, snapshot as runtime_metrics_snapshot
from services.operations_reliability_service import (
    RequestLogFilter,
    log_request_completion,
    remember_request_exception,
    safe_request_id,
    protected_health_allowed,
    protected_runtime_components,
)
from services.assessment_profile_service import model_artifact_hash_is_valid
from services.build_fingerprint_service import (
    deployment_consistency,
    load_build_identity,
    public_build_identity,
)
from services.schema_migration_service import apply_pending_schema_migrations
from services.content_sync_service import sync_content_on_startup


SERVICE_VERSION = os.environ.get("SERVICE_VERSION", "safehome-2026-08-07-safety-convergence").strip() or "safehome-2026-08-07-safety-convergence"
CORE_2C_CONTENT_FILES = [
    "training_cards.json",
    "feedback_rules.json",
    "risk_keywords.json",
    "programs.json",
    "courses.json",
    "participant_minor_policy.json",
    "privacy_retention_policy.json",
    "assessment_worksheets.json",
    "student_profile_rules.json",
    "quick_cards.json",
    "commerce_skus.json",
    "unified_risk_triage.json",
    "scene_cluster_triage_routing.json",
    "phrase_library.json",
    "stories_and_cards.json",
    "parenting_perfectionism_grid.json",
    "knowledge_card_posters_manifest.json",
    "thermometer_anchors.json",
    "assessment_dimension_guides.json",
    "supportive_review_guide.json",
    "therapeutic_assessment_service_levels.json",
    "therapeutic_assessment_production_contract.json",
    "therapeutic_assessment_state_machine.json",
    "therapeutic_assessment_adult_launch_policy.json",
    "therapeutic_assessment_child_policy.json",
    "therapeutic_assessment_multi_party_policy.json",
    "therapeutic_assessment_method_library.json",
    "therapeutic_assessment_stop_recovery_policy.json",
    "therapeutic_assessment_competency_policy.json",
    "therapeutic_assessment_quality_policy.json",
    "therapeutic_assessment_feedback_policy.json",
    "therapeutic_assessment_action_policy.json",
]
INTERNAL_ADMIN_CONTENT_FILES = [
    "showcase_access.json",
    "content_governance_manifest.json",
    "ai_capability_policy.json",
    "ai_participant_use_case_policy.json",
    "offline_benchmark_registry.json",
    "offline_benchmark_label_mapping.json",
    "offline_benchmark_annotation_manual.json",
    "synthetic_affect_benchmark_240.json",
    "affect_model_candidate_registry.json",
    "affect_shadow_execution_policy.json",
    "affect_monitoring_policy.json",
    "affect_release_gate_policy.json",
    "research_methodology_registry.json",
    "task37_data_use_governance.json",
    "task37_computation_contract.json",
    "task37_execution_harness.json",
    "therapeutic_assessment_queue_policy.json",
    "publication_gate_policy.json",
    "therapeutic_assessment_release_gate_policy.json",
    "therapeutic_assessment_ai_assist_policy.json",
    "therapeutic_assessment_research_protocol.json",
    "therapeutic_assessment_pilot_evidence_registry.json",
    "researcher_capability_registry.json",
    "security_privacy_abuse_registry.json",
    "reliability_release_registry.json",
    "ux_experience_registry.json",
    "operations_capability_registry.json",
    "operations_asset_cards.json",
    "operations_knowledge_index.json",
    "operations_release_manifest.json",
    "readfeedback/student_profile_model.json",
]
REQUIRED_CONTENT_FILES = CORE_2C_CONTENT_FILES + INTERNAL_ADMIN_CONTENT_FILES
CORE_2C_BLUEPRINTS = (
    auth_bp,
    goals_bp,
    journey_bp,
    home_bp,
    perfectionism_bp,
    diaries_bp,
    emotion_thermometer_bp,
    safety_bp,
    feedback_bp,
    family_bp,
    minor_safeguards_bp,
    general_growth_bp,
    messages_bp,
    notifications_bp,
    profile_bp,
    progress_summary_bp,
    parent_assessments_bp,
    assessments_bp,
    cards_bp,
    checkins_bp,
    consent_bp,
    courses_bp,
    privacy_bp,
    product_events_bp,
    programs_bp,
    reports_bp,
    training_plan_bp,
    insights_bp,
    thermometer_anchors_bp,
    deep_report_bp,
    commerce_bp,
    content_map_bp,
)
INTERNAL_ADMIN_BLUEPRINT_MODULES = [
    "admin",
    "content_review",
    "risk_review",
    "research_workspace",
    "research_access",
    "research_analysis",
    "research_methodology",
    "offline_benchmarks",
    "reliability",
    "ux_governance",
    "operations_governance",
    "security_controls",
    "supervision",
    "therapeutic_assessment",
    "supportive_review",
    "feedback_ledger",
    "showcase_access",
    "text_analysis",
    "task37_contracts",
    "relationship_pilot",
]
LOG_FORMAT = "%(asctime)s %(levelname)s %(name)s %(message)s"
LEGACY_LIMIT_PATHS = {"/api/assessment-results", "/api/checkins", "/api/messages"}


class SafeHomeJSONProvider(DefaultJSONProvider):
    ensure_ascii = False

    def dumps(self, obj, **kwargs) -> str:
        kwargs.setdefault("default", self.default)
        kwargs.setdefault("ensure_ascii", self.ensure_ascii)
        kwargs.setdefault("sort_keys", self.sort_keys)
        return json.dumps(obj, **kwargs)


def check_content_health(content_dir, deployment_channel="public_2c") -> dict:
    required_files = CORE_2C_CONTENT_FILES
    if deployment_channel == "internal_admin":
        required_files = REQUIRED_CONTENT_FILES
    missing_files = [filename for filename in required_files if not (content_dir / filename).exists()]
    versions = {}
    for filename in ["assessment_worksheets.json", "scales_catalog.json", "training_cards.json"]:
        path = content_dir / filename
        if not path.exists():
            continue
        try:
            payload = json.loads(path.read_text(encoding="utf-8"))
            versions[filename] = payload.get("version") or payload.get("updated_at") or "unknown"
        except (OSError, json.JSONDecodeError):
            versions[filename] = "unreadable"
    model_versions = {}
    invalid_profile_artifacts = []
    ungoverned_profile_models = []
    profiles_dir = content_dir / "profiles"
    if deployment_channel == "internal_admin" and profiles_dir.exists():
        for path in profiles_dir.glob("*.json"):
            try:
                payload = json.loads(path.read_text(encoding="utf-8"))
                if path.name.startswith("task12_"):
                    model_versions[path.stem] = payload.get("model_version") or payload.get("version") or payload.get("model_id") or "unknown"
                if payload.get("admission_status") not in {"internal_only", "pilot_approved", "production_approved", "deprecated"}:
                    ungoverned_profile_models.append(path.name)
                if not model_artifact_hash_is_valid(payload):
                    invalid_profile_artifacts.append(path.name)
            except (OSError, json.JSONDecodeError):
                if path.name.startswith("task12_"):
                    model_versions[path.stem] = "unreadable"
                invalid_profile_artifacts.append(path.name)
    models_ok = not invalid_profile_artifacts and not ungoverned_profile_models
    return {
        "ok": not missing_files and models_ok,
        "required_files_ok": not missing_files,
        "missing_files": missing_files,
        "content_versions": versions,
        "relationship_profile_model_versions": model_versions,
        "profile_models_ok": models_ok,
        "invalid_profile_artifacts": sorted(set(invalid_profile_artifacts)),
        "ungoverned_profile_models": sorted(set(ungoverned_profile_models)),
    }


def operational_backlog() -> dict:
    try:
        with get_connection() as conn:
            pending = conn.execute("SELECT COUNT(*) AS count FROM risk_review_records WHERE review_status IN ('pending', 'priority_review')").fetchone()
            high_priority = conn.execute("SELECT COUNT(*) AS count FROM risk_review_records WHERE review_status IN ('pending', 'priority_review') AND risk_level = 'high'").fetchone()
        return {"ok": True, "risk_review_pending": int(pending["count"]), "risk_review_high_priority": int(high_priority["count"])}
    except Exception:
        return {"ok": False, "risk_review_pending": None, "risk_review_high_priority": None}


class PatchOverrideMiddleware:
    """Route POST + `X-HTTP-Method-Override: PATCH` as PATCH.

    wx.request and wx.cloud.callContainer do not accept PATCH, so the mini program sends
    PATCH calls this way. Only POST can become PATCH; the routes still do all auth checks.
    """

    def __init__(self, wsgi_app):
        self.wsgi_app = wsgi_app

    def __call__(self, environ, start_response):
        override = str(environ.get("HTTP_X_HTTP_METHOD_OVERRIDE") or "").strip().upper()
        if environ.get("REQUEST_METHOD") == "POST" and override == "PATCH":
            environ["REQUEST_METHOD"] = "PATCH"
        return self.wsgi_app(environ, start_response)


def configure_logging(app: Flask) -> None:
    level = os.environ.get("LOG_LEVEL", "INFO").upper()
    handlers = {
        "console": {
            "class": "logging.StreamHandler",
            "formatter": "message",
            "stream": "ext://sys.stdout",
        }
    }
    root_handlers = ["console"]
    log_file = os.environ.get("LOG_FILE", "").strip()
    if log_file:
        handlers["file"] = {
            "class": "logging.FileHandler",
            "formatter": "default",
            "filename": log_file,
            "encoding": "utf-8",
        }
        root_handlers.append("file")

    for handler in handlers.values():
        handler["filters"] = ["request_privacy"]
    dictConfig(
        {
            "version": 1,
            "disable_existing_loggers": False,
            "filters": {"request_privacy": {"()": RequestLogFilter}},
            "formatters": {
                "message": {"format": "%(message)s"},
                "default": {
                    "format": LOG_FORMAT,
                }
            },
            "handlers": handlers,
            "root": {
                "level": level,
                "handlers": root_handlers,
            },
        }
    )
    # Also project before per-app handlers (including any added after startup).
    for item in tuple(app.logger.filters):
        if getattr(item, "_safehome_request_filter", False):
            app.logger.removeFilter(item)
    privacy_filter = RequestLogFilter()
    privacy_filter._safehome_request_filter = True
    app.logger.addFilter(privacy_filter)
    app.logger.setLevel(level)


def _sync_content_on_startup(app: Flask) -> None:
    # A failed sync is logged and the service still starts; the admin plan/apply route stays available.
    try:
        with app.app_context():
            result = sync_content_on_startup()
        app.logger.warning("content sync on startup: %s", json.dumps(result, ensure_ascii=False))
    except Exception:
        app.logger.exception("content sync on startup failed")


def create_app(
    config_class: type[Config] | dict = Config,
    config_overrides: dict | None = None,
    init_database: bool = True,
) -> Flask:
    if isinstance(config_class, dict):
        config_overrides = {**config_class, **(config_overrides or {})}
        config_class = Config
    app = Flask(__name__)
    app.json = SafeHomeJSONProvider(app)
    app.config.from_object(config_class)
    if config_overrides:
        app.config.update(config_overrides)
        for name in ("DB_PROVIDER", "DATABASE_PATH", "DEPLOYMENT_CHANNEL"):
            explicit_name = f"{name}_EXPLICIT"
            if name in config_overrides and explicit_name not in config_overrides:
                app.config[explicit_name] = bool(config_overrides[name])
    if is_non_dev_env(app.config["APP_ENV"]):
        app.config["MEDIA_LOCAL_VIDEO_FALLBACK_ENABLED"] = False
    if config_overrides and "SESSION_SECRET_KEY" in config_overrides:
        app.config["SECRET_KEY"] = app.config["SESSION_SECRET_KEY"]
    elif config_overrides and "SECRET_KEY" in config_overrides:
        app.config["SESSION_SECRET_KEY"] = app.config["SECRET_KEY"]
    else:
        app.config["SECRET_KEY"] = app.config["SESSION_SECRET_KEY"]
    runtime_config = type("AppConfig", (config_class,), {
        key: value for key, value in app.config.items() if key.isupper()
    })
    if app.config.get("CONTENT_DIR") is not None:
        app.config["CONTENT_DIR"] = Path(app.config["CONTENT_DIR"])
    if app.config.get("DATABASE_PATH") is not None:
        app.config["DATABASE_PATH"] = Path(app.config["DATABASE_PATH"])
    runtime_config.validate()
    app.config.pop("JSON_AS_ASCII", None)
    configure_logging(app)
    if init_database:
        with app.app_context():
            if str(app.config.get("APP_ENV") or "").lower() == "production":
                database_status = check_database_health()
                if not database_status.get("ok"):
                    reasons = database_status.get("profile_errors") or [
                        database_status.get("error_code") or "database_not_ready"
                    ]
                    raise RuntimeError("生产数据库启动检查失败：" + ", ".join(reasons))
                if app.config.get("CONTENT_SYNC_ON_STARTUP"):
                    _sync_content_on_startup(app)
            else:
                init_db()
                # Production never changes schema during application startup.
                # Development/validation keep explicit additive migrations for
                # isolated local or synthetic data only.
                with get_connection() as conn:
                    apply_pending_schema_migrations(conn)
                    conn.commit()
    with app.app_context():
        warm_parsed_content_cache()
    app.extensions["safehome_build_identity"] = load_build_identity(app.config["CONTENT_DIR"])

    for blueprint in CORE_2C_BLUEPRINTS:
        app.register_blueprint(blueprint)
    channel = effective_deployment_channel(app.config)
    if channel["deployment_channel"] == "internal_admin":
        for module_name in INTERNAL_ADMIN_BLUEPRINT_MODULES:
            app.register_blueprint(import_module(f"routes.{module_name}").bp)
    elif channel["supervision_enabled"]:
        app.register_blueprint(import_module("routes.supervision").bp)
    elif channel["requested_channel"] == "public_2c":
        app.register_blueprint(import_module("routes.supervision_participant").participant_bp)
        app.register_blueprint(import_module("routes.supportive_review").bp)
        app.register_blueprint(import_module("routes.feedback_ledger_participant").participant_bp)
        app.register_blueprint(import_module("routes.therapeutic_assessment_participant").participant_bp)
        app.register_blueprint(import_module("routes.relationship_pilot_participant").participant_bp)
    with app.app_context():
        load_compiled_rules()

    @app.before_request
    def begin_request_trace():
        incoming = str(request.headers.get("X-Request-ID") or "").strip()
        g.request_id = safe_request_id(incoming)
        g.request_started_at = time.perf_counter()

    @app.after_request
    def add_cors_headers(response):
        record_response(response.status_code)
        request_id = getattr(g, "request_id", uuid.uuid4().hex)
        duration_ms = round((time.perf_counter() - getattr(g, "request_started_at", time.perf_counter())) * 1000, 2)
        response.headers["X-Request-ID"] = request_id
        build_identity = app.extensions.get("safehome_build_identity") or {}
        response.headers["X-SafeHome-Build-ID"] = str(build_identity.get("build_id") or "unknown")
        response.headers["X-SafeHome-Service-Version"] = SERVICE_VERSION
        actor_scope = "anonymous"
        cached_actor_map = getattr(g, "_safehome_actor_cache", None)
        if isinstance(cached_actor_map, dict) and cached_actor_map:
            cached_actor, _cached_err = next(iter(cached_actor_map.values()))
            if cached_actor:
                actor_scope = str(cached_actor.get("role") or "anonymous")
        error_code = None
        if response.status_code >= 400 and response.mimetype == "application/json":
            body = response.get_json(silent=True)
            if isinstance(body, dict) and isinstance(body.get("error"), dict):
                error_code = str(body["error"].get("code") or "") or None
        try:
            retry_count = max(0, min(int(request.headers.get("X-Retry-Count") or 0), 100))
        except (TypeError, ValueError):
            retry_count = 0
        log_request_completion(
            app.logger, request_id=request_id, status=response.status_code,
            duration_ms=duration_ms, actor_scope=actor_scope, error_code=error_code,
            retry_count=retry_count,
        )
        origin = request.headers.get("Origin")
        if origin in app.config.get("ALLOWED_ORIGINS", []):
            response.headers["Access-Control-Allow-Origin"] = origin
        response.headers["Access-Control-Allow-Headers"] = "Content-Type, Authorization, Idempotency-Key, X-Request-ID, X-Retry-Count, X-Recovered, X-HTTP-Method-Override, If-None-Match"
        response.headers["Access-Control-Expose-Headers"] = "ETag, X-Request-ID"
        response.headers["Access-Control-Allow-Methods"] = "GET, POST, PUT, PATCH, DELETE, OPTIONS"
        response.headers.setdefault("X-Content-Type-Options", "nosniff")
        response.headers.setdefault("X-Frame-Options", "DENY")
        response.headers.setdefault("Referrer-Policy", "no-referrer")
        response.headers.setdefault("Permissions-Policy", "camera=(), microphone=(), geolocation=()")
        response.headers.setdefault("Cross-Origin-Opener-Policy", "same-origin")
        response.headers.setdefault("Cross-Origin-Resource-Policy", "same-origin")
        if request.path.startswith("/api/"):
            response.headers.setdefault("Cache-Control", "no-store")
            public_content_paths = {
                "/api/content-map/triage-clusters", "/api/content-map/library",
                "/api/content-map/phrases", "/api/content-map/posters",
                "/api/content-map/perfectionism-grid", "/api/cards", "/api/cards/quick",
                "/api/insights/peer-scene-counts",
            }
            if request.method in {"GET", "HEAD"} and response.status_code == 200 and request.path in public_content_paths and "include_unapproved" not in request.args:
                data = g._safehome_response_data
                serialized = json.dumps(data, ensure_ascii=False, sort_keys=True, separators=(",", ":"))
                response.set_etag(hashlib.sha1(serialized.encode("utf-8")).hexdigest(), weak=True)
                response.headers["Cache-Control"] = "public, max-age=300"
                response.vary.add("Origin")
                response.make_conditional(request)
            response.headers.setdefault(
                "Content-Security-Policy",
                "default-src 'none'; frame-ancestors 'none'; base-uri 'none'",
            )
        forwarded_proto = str(request.headers.get("X-Forwarded-Proto") or "").lower()
        if str(app.config.get("APP_ENV") or "").lower() == "production" and (request.is_secure or forwarded_proto == "https"):
            response.headers.setdefault("Strict-Transport-Security", "max-age=31536000; includeSubDomains")
        if request.method == "GET" and request.path in LEGACY_LIMIT_PATHS and "limit" in request.args:
            response.headers["Deprecation"] = "true"
            response.headers["Sunset"] = "Sat, 31 Oct 2026 00:00:00 GMT"
            # CloudBase/Gunicorn rejects the former repository-relative Link
            # header as an invalid HTTP header and turns an otherwise valid
            # 200 response into a gateway 502. Keep the standard lifecycle
            # headers and publish migration guidance in the API contract.
        return response

    @app.errorhandler(InputValidationError)
    def handle_input_validation(error):
        return jsonify({
            "ok": False,
            "error": {"code": error.code, "message": error.message, "details": {"field": error.field}},
            "request_id": getattr(g, "request_id", None),
        }), 400

    @app.errorhandler(Exception)
    def handle_exception(error):
        remember_request_exception(error)
        if isinstance(error, HTTPException):
            status = error.code or 500
            code = "not_found" if status == 404 else "http_error"
            message = "没有找到对应接口。" if status == 404 else "请求暂时没有完成，请稍后再试。"
            return jsonify({"ok": False, "error": {"code": code, "message": message}, "request_id": getattr(g, "request_id", None)}), status

        return jsonify({"ok": False, "error": {"code": "internal_error", "message": "服务暂时没有响应，请稍后再试。"}, "request_id": getattr(g, "request_id", None)}), 500

    @app.get("/healthz")
    def healthz():
        return jsonify(
            {
                "ok": True,
                "service": "safehome-backend",
                "version": SERVICE_VERSION,
            }
        )

    @app.get("/healthz/deep")
    def deep_healthz():
        if not protected_health_allowed():
            return jsonify({"ok": False, "error": {"code": "operations_health_forbidden", "message": "该健康检查仅限内部运维访问。"}}), 403
        return jsonify(build_readiness_payload(app))

    @app.get("/readyz")
    def readyz():
        if not protected_health_allowed():
            return jsonify({"ok": False, "error": {"code": "operations_health_forbidden", "message": "该健康检查仅限内部运维访问。"}}), 403
        payload = build_readiness_payload(app)
        return jsonify(payload), 200 if payload["ok"] else 503

    app.wsgi_app = PatchOverrideMiddleware(app.wsgi_app)
    from services.runtime_bootstrap import configure_app

    configure_app(app)
    return app


def build_readiness_payload(app: Flask) -> dict:
    database = check_database_health()
    content = check_content_health(app.config["CONTENT_DIR"], app.config["DEPLOYMENT_CHANNEL"])
    build = load_build_identity(app.config["CONTENT_DIR"])
    deployment = deployment_consistency(build, database, str(app.config.get("APP_ENV") or ""))
    protected = protected_runtime_components()
    return {
        "ok": bool(
            database.get("ok")
            and content.get("ok")
            and deployment.get("ok")
            and protected["redis"].get("ok")
            and protected["queues"].get("ok")
            and protected["scheduler"].get("ok")
        ),
        "service": "safehome-backend",
        "env": app.config.get("APP_ENV"),
        "version": SERVICE_VERSION,
        "build": public_build_identity(build),
        "deployment": deployment,
        "database": database,
        "content": content,
        **protected,
        "runtime_metrics": runtime_metrics_snapshot(),
        "operational_backlog": operational_backlog(),
    }


app = create_app()


if __name__ == "__main__":
    port = int(os.environ.get("PORT", "5050"))
    app.run(host="0.0.0.0", port=port, debug=os.environ.get("FLASK_DEBUG") == "1")
