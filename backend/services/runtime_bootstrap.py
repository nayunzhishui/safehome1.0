"""Production runtime bootstrap kept separate from Flask domain code."""

from __future__ import annotations

import hashlib
import os
from typing import Any

from flask import g, jsonify, request
from werkzeug.middleware.proxy_fix import ProxyFix

from services.mysql_pool_runtime import install_mysql_pool, status as mysql_pool_status
from services.redis_service import health as redis_health
from services.request_rate_limit_service import rate_limit


_PRE_APP_STATUS: dict[str, Any] = {}


def _bool(name: str, default: bool = False) -> bool:
    raw = os.environ.get(name)
    if raw is None:
        return default
    return raw.strip().lower() in {"1", "true", "yes", "on"}


def install_pre_app() -> dict[str, Any]:
    """Install adapters that must exist before app.py imports routes/services."""
    global _PRE_APP_STATUS
    mysql = install_mysql_pool()
    rag = {"installed": False, "reason": "disabled"}
    if _bool("RAG_V2_ENABLED", default=False):
        from services.rag_v2_service import install_rag_v2

        rag = install_rag_v2()
    _PRE_APP_STATUS = {"mysql_pool": mysql, "rag": rag}
    return dict(_PRE_APP_STATUS)


def _identity_key(app, value: str) -> str:
    secret = str(app.config.get("SECRET_KEY") or "safehome-runtime")
    return hashlib.sha256(f"{secret}:{value}".encode("utf-8")).hexdigest()[:24]


def _client_key(app) -> str:
    return _identity_key(app, str(request.remote_addr or "unknown"))


def _limit_for_path(path: str, config: dict[str, Any]) -> tuple[str, int, int] | None:
    if path == "/api/auth/login":
        return "auth-login", int(config.get("REDIS_LOGIN_RATE_LIMIT_PER_MINUTE", 20)), 60
    public_limits = {
        "/api/auth/register": ("auth-register", "REGISTER_RATE_LIMIT_PER_MINUTE"),
        "/api/auth/wechat-login": ("auth-wechat-login", "WECHAT_LOGIN_RATE_LIMIT_PER_MINUTE"),
        "/api/auth/wechat-h5-login": ("auth-wechat-h5-login", "WECHAT_LOGIN_RATE_LIMIT_PER_MINUTE"),
        "/api/auth/phone-login": ("auth-phone-login", "PHONE_LOGIN_RATE_LIMIT_PER_MINUTE"),
        "/api/commerce/orders": ("commerce-orders", "COMMERCE_ORDER_RATE_LIMIT_PER_MINUTE"),
        "/api/product-events": ("product-events", "PRODUCT_EVENTS_RATE_LIMIT_PER_MINUTE"),
    }
    if path in public_limits:
        dimension, setting = public_limits[path]
        return dimension, int(config.get(setting, 30)), 60
    if path.startswith("/api/ai-qa/") and path not in {"/api/ai-qa/config", "/api/ai-qa/use-cases"}:
        return "ai-qa", int(config.get("REDIS_AI_RATE_LIMIT_PER_MINUTE", 60)), 60
    return None


def _identity_limit_for_path(app) -> tuple[str, str, int] | None:
    if request.path == "/api/commerce/orders":
        from routes.auth_utils import AuthError, get_current_actor

        try:
            actor = get_current_actor(allow_legacy_admin=False)
        except AuthError:
            return None
        if actor is not None:
            return "commerce-orders-user", str(actor["id"]), int(app.config.get("COMMERCE_ORDER_USER_RATE_LIMIT_PER_MINUTE", 30))
        return None
    if request.path not in {"/api/auth/login", "/api/auth/phone-login"}:
        return None
    payload = request.get_json(silent=True)
    if not isinstance(payload, dict):
        return None
    if request.path == "/api/auth/login":
        username = str(payload.get("username") or "").strip().casefold()
        if username:
            return "auth-login-account", username, int(app.config.get("LOGIN_ACCOUNT_RATE_LIMIT_PER_MINUTE", 60))
    else:
        for field in ("phone", "phone_number", "anonymous_id"):
            identifier = str(payload.get(field) or "").strip()
            if identifier:
                return f"auth-phone-login-{field}", identifier, int(app.config.get("PHONE_LOGIN_IDENTIFIER_RATE_LIMIT_PER_MINUTE", 60))
    return None


def configure_app(app) -> dict[str, Any]:
    """Apply infrastructure-only WSGI/runtime controls; no UI behavior lives here."""
    if "safehome_engineering_runtime" in app.extensions:
        return app.extensions["safehome_engineering_runtime"]
    max_body = int(app.config.get("MAX_REQUEST_BODY_BYTES", 1024 * 1024))
    app.config["MAX_CONTENT_LENGTH"] = max_body

    proxy_hops = int(app.config.get("TRUST_PROXY_HOPS", 0))
    if proxy_hops >= 1:
        app.wsgi_app = ProxyFix(
            app.wsgi_app,
            x_for=proxy_hops,
            x_proto=proxy_hops,
            x_host=proxy_hops,
            x_port=proxy_hops,
        )

    @app.before_request
    def distributed_runtime_rate_limit():
        if request.method in {"GET", "HEAD", "OPTIONS"}:
            return None
        if request.path in {
            "/api/auth/login", "/api/auth/register", "/api/auth/wechat-login",
            "/api/auth/wechat-h5-login", "/api/auth/phone-login", "/api/commerce/orders",
            "/api/product-events",
        } and request.method != "POST":
            return None
        spec = _limit_for_path(request.path, app.config)
        if spec is None:
            return None
        bucket_name, limit, window = spec
        decision = rate_limit(
            f"{bucket_name}:{_client_key(app)}",
            limit=limit,
            window_seconds=window,
        )
        if decision["allowed"]:
            identity_spec = _identity_limit_for_path(app)
            if identity_spec is not None:
                dimension, identity, identity_limit = identity_spec
                decision = rate_limit(
                    f"{dimension}:{_identity_key(app, identity)}",
                    limit=identity_limit,
                    window_seconds=window,
                )
        g.request_rate_limit = decision
        if decision["allowed"]:
            return None
        unavailable = not decision.get("available")
        response = jsonify(
            {
                "ok": False,
                "error": {
                    "code": "rate_limit_unavailable" if unavailable else "rate_limited",
                    "message": "请求保护暂时不可用，请稍后再试。" if unavailable else "请求过于频繁，请稍后再试。",
                },
                "request_id": getattr(g, "request_id", None),
            }
        )
        response.status_code = 503 if unavailable else 429
        response.headers["Retry-After"] = str(decision["retry_after"])
        return response

    @app.after_request
    def add_runtime_rate_headers(response):
        decision = getattr(g, "request_rate_limit", None)
        if isinstance(decision, dict) and decision.get("available"):
            response.headers["X-RateLimit-Limit"] = str(decision["limit"])
            response.headers["X-RateLimit-Remaining"] = str(decision["remaining"])
        return response

    status = {
        "pre_app": dict(_PRE_APP_STATUS),
        "mysql_pool": mysql_pool_status(),
        "redis": redis_health(),
        "proxy_hops": proxy_hops,
        "max_request_body_bytes": max_body,
    }
    app.extensions["safehome_engineering_runtime"] = status
    return status
