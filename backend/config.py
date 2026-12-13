"""Configuration for the SafeHome MVP backend."""

import os
from collections.abc import Mapping
from pathlib import Path
from urllib.parse import urlsplit

from services.database_profile_service import startup_profile_errors
from services.database_recovery_service import tls_contract_errors


BASE_DIR = Path(__file__).resolve().parent
PROJECT_ROOT = BASE_DIR.parent
DEFAULT_CONTENT_DIR = BASE_DIR / "content" if (BASE_DIR / "content").exists() else PROJECT_ROOT / "content"
DEFAULT_ADMIN_EXPORT_TOKEN = "safehome-local-admin-token"
DEFAULT_SECRET_KEY = "safehome-local-dev-secret"
DEFAULT_PHONE_HASH_PEPPER = "safehome-local-phone-pepper-only"
DEFAULT_ANONYMIZATION_SALT = "safehome-local-anonymization-only"
DEFAULT_DATA_ENCRYPTION_KEY = "safehome-local-diary-encryption-only"
DB_PROVIDER_ENV_VALUE = os.environ.get("DB_PROVIDER")
DATABASE_PATH_ENV_VALUE = os.environ.get("DATABASE_PATH")


ALLOWED_DEPLOYMENT_CHANNELS = {"public_2c", "contracted_2b_batch", "internal_admin"}


def is_non_dev_env(env: str) -> bool:
    return str(env).strip().lower() not in {"development", "testing", "test", "local", "validation"}


def _channel_cfg_get(cfg, upper_key: str, lower_key: str, default=None):
    if isinstance(cfg, Mapping):
        if upper_key in cfg:
            return cfg[upper_key]
        if lower_key in cfg:
            return cfg[lower_key]
        return default
    if hasattr(cfg, upper_key):
        return getattr(cfg, upper_key)
    if hasattr(cfg, lower_key):
        return getattr(cfg, lower_key)
    return default


def deployment_channel_explicit(cfg=None) -> bool:
    if os.environ.get("DEPLOYMENT_CHANNEL") is not None:
        return True
    if cfg is not None:
        return bool(_channel_cfg_get(cfg, "DEPLOYMENT_CHANNEL_EXPLICIT", "deployment_channel_explicit", False))
    return False


def effective_deployment_channel(cfg=None) -> dict:
    """Resolve effective 2C/2B channel and enforce 3 preconditions for contracted_2b_batch."""
    if cfg is None:
        cfg = Config
    if isinstance(cfg, str):
        cfg = {"deployment_channel": cfg}
    requested = str(
        _channel_cfg_get(cfg, "DEPLOYMENT_CHANNEL", "deployment_channel", "public_2c") or "public_2c"
    ).strip().lower()
    if requested not in ALLOWED_DEPLOYMENT_CHANNELS:
        requested = "public_2c"

    queue_enabled = _channel_cfg_get(cfg, "HUMAN_REVIEW_QUEUE_ENABLED", "human_review_queue_enabled", False) is True
    roster_configured = (
        _channel_cfg_get(cfg, "DUTY_SUPERVISOR_ROSTER_CONFIGURED", "duty_supervisor_roster_configured", False) is True
    )
    protocol_id = str(
        _channel_cfg_get(cfg, "SIGNED_EMERGENCY_PROTOCOL_ID", "signed_emergency_protocol_id", "") or ""
    ).strip()

    if requested == "public_2c":
        return {
            "requested_channel": "public_2c",
            "deployment_channel": "public_2c",
            "human_review_queue_enabled": False,
            "duty_supervisor_roster_configured": False,
            "signed_emergency_protocol_id": "",
            "requires_human_review_allowed": False,
            "supervision_enabled": False,
            "preconditions_met": False,
            "missing_preconditions": [],
            "downgraded": False,
        }

    if requested == "contracted_2b_batch":
        missing = []
        if not queue_enabled:
            missing.append("HUMAN_REVIEW_QUEUE_ENABLED")
        if not roster_configured:
            missing.append("DUTY_SUPERVISOR_ROSTER_CONFIGURED")
        if not protocol_id:
            missing.append("SIGNED_EMERGENCY_PROTOCOL_ID")
        if missing:
            return {
                "requested_channel": "contracted_2b_batch",
                "deployment_channel": "public_2c",
                "human_review_queue_enabled": False,
                "duty_supervisor_roster_configured": roster_configured,
                "signed_emergency_protocol_id": protocol_id,
                "requires_human_review_allowed": False,
                "supervision_enabled": False,
                "preconditions_met": False,
                "missing_preconditions": missing,
                "downgraded": True,
            }
        return {
            "requested_channel": "contracted_2b_batch",
            "deployment_channel": "contracted_2b_batch",
            "human_review_queue_enabled": True,
            "duty_supervisor_roster_configured": True,
            "signed_emergency_protocol_id": protocol_id,
            "requires_human_review_allowed": True,
            "supervision_enabled": True,
            "preconditions_met": True,
            "missing_preconditions": [],
            "downgraded": False,
        }

    return {
        "requested_channel": "internal_admin",
        "deployment_channel": "internal_admin",
        "human_review_queue_enabled": queue_enabled,
        "duty_supervisor_roster_configured": roster_configured,
        "signed_emergency_protocol_id": protocol_id,
        "requires_human_review_allowed": False,
        "supervision_enabled": True,
        "preconditions_met": True,
        "missing_preconditions": [],
        "downgraded": False,
    }


def _switch(config, name, default=False):
    raw = _channel_cfg_get(config, name, name.lower(), default)
    return str(raw).strip().lower() in {"1", "true", "yes"}


def _staff_switch(config, name, channel, production):
    if production:
        return channel == "internal_admin" and _switch(config, name, True)
    # Keep the developer/test research workflow; content publishing remains opt-in.
    return _switch(config, name, name == "RESEARCH_OPERATIONS_WRITE_ENABLED")


def _configured_value(config, name):
    raw = _channel_cfg_get(config, name, name.lower(), "")
    value = str(raw or "").strip()
    lower = value.lower()
    if lower in {"none", "null", "todo", "unset", "demo", "test", "dummy", "xxx"}:
        return ""
    if lower.startswith(("__", "replace", "change_me", "change-me", "your_", "your-")) or (
        lower.startswith("<") and lower.endswith(">")
    ) or any(token in lower for token in ("${", "{{", "placeholder", "changeme", "example.",
                                          "待填", "请填", "占位")):
        return ""
    return value


def is_configured(config, name: str) -> bool:
    """Presence check shared with the offline preflight; never returns the supplied value."""
    return bool(_configured_value(config, name))


def _payment_status(config):
    """Static readiness, not merchant verification or permission to activate any SKU."""
    def value(name):
        return _configured_value(config, name)

    enabled = _switch(config, "COMMERCE_ENABLED")
    environment = str(_channel_cfg_get(config, "APP_ENV", "app_env", "production")).strip().lower()
    try:
        callback = urlsplit(value("WECHAT_PAY_NOTIFY_URL"))
        https = callback.scheme == "https" and bool(callback.hostname) and not callback.username
    except ValueError:
        https = False
    jsapi = all((
        value("WECHAT_PAY_MCHID"), value("WECHAT_PAY_APPID") or value("WECHAT_OA_APPID"),
        value("WECHAT_PAY_SERIAL_NO"), value("WECHAT_PAY_PRIVATE_KEY"),
        len(value("WECHAT_PAY_API_V3_KEY").encode("utf-8")) == 32,
        value("WECHAT_PAY_PLATFORM_CERT"), https,
    ))
    virtual_configured = all(value(key) for key in (
        "WECHAT_XPAY_OFFER_ID", "WECHAT_XPAY_APP_KEY", "WECHAT_XPAY_TOKEN",
    ))
    # create_order rejects providers without refund support before creating an order.
    virtual_ready = False
    if virtual_configured:
        from services.payment_provider import WechatVirtualPaymentProvider
        virtual_ready = bool(WechatVirtualPaymentProvider.supports_refund)
    mock_allowed = environment in {"development", "testing", "test", "local", "validation"}
    return {
        "commerce_enabled": enabled,
        "wechat_jsapi_ready": jsapi,
        "wechat_virtual_configured": virtual_configured,
        "wechat_virtual_ready": virtual_ready,
        "payment_ready": enabled and (mock_allowed or jsapi or virtual_ready),
    }


def commerce_payment_ready(config) -> bool:
    return _payment_status(config)["payment_ready"]


def resolve_production_switch_status(config) -> dict:
    """Return only allow-listed effective flags. No service, account or credential lookup."""
    channel = str(_channel_cfg_get(config, "DEPLOYMENT_CHANNEL", "deployment_channel", "public_2c")).strip().lower()
    if channel not in ALLOWED_DEPLOYMENT_CHANNELS:
        channel = "public_2c"
    production = str(_channel_cfg_get(config, "APP_ENV", "app_env", "production")).strip().lower() == "production"
    return {
        "deployment_channel": channel,
        "student_entry_enabled": _switch(config, "STUDENT_ENTRY_ENABLED", True),
        "research_operations_write_enabled": _staff_switch(config, "RESEARCH_OPERATIONS_WRITE_ENABLED", channel, production),
        "content_governance_publish_enabled": _staff_switch(config, "CONTENT_GOVERNANCE_PUBLISH_ENABLED", channel, production),
        "wechat_subscribe_send_enabled": _switch(config, "WECHAT_SUBSCRIBE_SEND_ENABLED"),
        "privacy_production_execution_enabled": _switch(config, "PRIVACY_PRODUCTION_EXECUTION_ENABLED"),
        "ai_qa_enabled": not production and _switch(config, "AI_QA_ENABLED"),
        "safety_scheduler_enabled": _switch(config, "SAFETY_SCHEDULER_ENABLED"),
        **_payment_status(config),
    }


class Config:
    APP_NAME = "safehome"
    APP_ENV = os.environ.get("APP_ENV", os.environ.get("FLASK_ENV", "development"))
    DB_PROVIDER = (DB_PROVIDER_ENV_VALUE or "sqlite").strip().lower()
    DB_PROVIDER_EXPLICIT = bool(DB_PROVIDER_ENV_VALUE)
    DATABASE_PATH = Path(os.environ.get("DATABASE_PATH", BASE_DIR / "safehome.sqlite3"))
    DATABASE_PATH_EXPLICIT = bool(DATABASE_PATH_ENV_VALUE)
    MYSQL_HOST = os.environ.get("MYSQL_HOST", "")
    MYSQL_PORT = int(os.environ.get("MYSQL_PORT", "3306"))
    MYSQL_USER = os.environ.get("MYSQL_USER", "")
    MYSQL_PASSWORD = os.environ.get("MYSQL_PASSWORD", "")
    MYSQL_DATABASE = os.environ.get("MYSQL_DATABASE", "")
    MYSQL_CONNECT_TIMEOUT_SECONDS = int(os.environ.get("MYSQL_CONNECT_TIMEOUT_SECONDS", "5"))
    MYSQL_READ_TIMEOUT_SECONDS = int(os.environ.get("MYSQL_READ_TIMEOUT_SECONDS", "10"))
    MYSQL_WRITE_TIMEOUT_SECONDS = int(os.environ.get("MYSQL_WRITE_TIMEOUT_SECONDS", "10"))
    MYSQL_SSL_CA = os.environ.get("MYSQL_SSL_CA", "").strip()
    MYSQL_SSL_VERIFY_IDENTITY = os.environ.get(
        "MYSQL_SSL_VERIFY_IDENTITY", "1"
    ).strip().lower() in {"1", "true", "yes", "on"}
    MYSQL_TLS_MIN_VERSION = os.environ.get("MYSQL_TLS_MIN_VERSION", "TLSv1.2").strip()
    DB_PROFILE_CONTRACT_PATH = Path(
        os.environ.get(
            "DB_PROFILE_CONTRACT_PATH",
            PROJECT_ROOT / "config" / "rc0810" / "database_profiles.json",
        )
    )
    DATABASE_DATA_WATERMARK = os.environ.get(
        "DATABASE_DATA_WATERMARK",
        "participant_production"
        if str(APP_ENV).lower() == "production"
        else (
            "synthetic_validation_only"
            if str(APP_ENV).lower() == "validation"
            else "local_fake_only"
        ),
    ).strip()
    DB_PROFILE_APPROVAL_ID = os.environ.get("DB_PROFILE_APPROVAL_ID", "").strip()
    DB_APPROVED_HOST_SHA256 = os.environ.get("DB_APPROVED_HOST_SHA256", "").strip().lower()
    DB_APPROVED_DATABASE = os.environ.get("DB_APPROVED_DATABASE", "").strip()
    DB_APPROVED_PORT = int(os.environ.get("DB_APPROVED_PORT", "0"))
    DB_APPROVED_MIGRATION_HEAD = os.environ.get("DB_APPROVED_MIGRATION_HEAD", "").strip()
    CONTENT_DIR = Path(os.environ.get("CONTENT_DIR", DEFAULT_CONTENT_DIR))
    MEDIA_CDN_BASE_URL = os.environ.get("MEDIA_CDN_BASE_URL", "").strip()
    MEDIA_SIGNING_SECRET = os.environ.get("MEDIA_SIGNING_SECRET", "").strip()
    MEDIA_SIGNED_URL_TTL_SECONDS = int(os.environ.get("MEDIA_SIGNED_URL_TTL_SECONDS", "900"))
    MEDIA_LOCAL_VIDEO_FALLBACK_ENABLED = not is_non_dev_env(APP_ENV) and os.environ.get(
        "MEDIA_LOCAL_VIDEO_FALLBACK_ENABLED", "1"
    ).strip().lower() in {"1", "true", "yes", "on"}
    SESSION_SECRET_KEY = os.environ.get("SESSION_SECRET_KEY", os.environ.get("SECRET_KEY", DEFAULT_SECRET_KEY))
    SECRET_KEY = SESSION_SECRET_KEY
    PHONE_HASH_PEPPER = os.environ.get("PHONE_HASH_PEPPER", DEFAULT_PHONE_HASH_PEPPER)
    ANONYMIZATION_SALT = os.environ.get("ANONYMIZATION_SALT", DEFAULT_ANONYMIZATION_SALT)
    DATA_ENCRYPTION_KEY = os.environ.get("DATA_ENCRYPTION_KEY", DEFAULT_DATA_ENCRYPTION_KEY)
    ADMIN_EXPORT_TOKEN = os.environ.get("ADMIN_EXPORT_TOKEN", DEFAULT_ADMIN_EXPORT_TOKEN)
    DEPLOYMENT_CLOUDBASE_ENV_ID = os.environ.get("DEPLOYMENT_CLOUDBASE_ENV_ID", "").strip()
    DEPLOYMENT_CLOUDBASE_SERVICE = os.environ.get("DEPLOYMENT_CLOUDBASE_SERVICE", "").strip()
    DEPLOYMENT_PUBLIC_BASE_URL = os.environ.get("DEPLOYMENT_PUBLIC_BASE_URL", "").strip().rstrip("/")
    DEPLOYMENT_TARGET_ENVIRONMENT = os.environ.get("DEPLOYMENT_TARGET_ENVIRONMENT", "").strip()
    DEPLOYMENT_CHANNEL_EXPLICIT = os.environ.get("DEPLOYMENT_CHANNEL") is not None
    DEPLOYMENT_CHANNEL = os.environ.get("DEPLOYMENT_CHANNEL", "public_2c").strip().lower() or "public_2c"
    HUMAN_REVIEW_QUEUE_ENABLED = os.environ.get("HUMAN_REVIEW_QUEUE_ENABLED", "0").strip().lower() in {"1", "true", "yes", "on"}
    DUTY_SUPERVISOR_ROSTER_CONFIGURED = os.environ.get("DUTY_SUPERVISOR_ROSTER_CONFIGURED", "0").strip().lower() in {"1", "true", "yes", "on"}
    SIGNED_EMERGENCY_PROTOCOL_ID = os.environ.get("SIGNED_EMERGENCY_PROTOCOL_ID", "").strip()
    SUPERVISION_LEGACY_DEV_ALLOW = False
    # Only enable on a CloudRun version with the official OpenAPI proxy.
    CLOUDBASE_OPENAPI_ENABLED = os.environ.get("CLOUDBASE_OPENAPI_ENABLED", "0").strip().lower() in {"1", "true", "yes"}
    # Separate owner-controlled access switches; never grant research/AI rights.
    COMMERCE_ENABLED = os.environ.get("COMMERCE_ENABLED", "0").strip().lower() in {"1", "true", "yes"}
    STUDENT_ENTRY_ENABLED = _switch(os.environ, "STUDENT_ENTRY_ENABLED", True)
    STRICT_RESEARCH_EXPORT_OPT_IN = str(APP_ENV).lower() == "production" or os.environ.get(
        "STRICT_RESEARCH_EXPORT_OPT_IN", "0",
    ).strip().lower() in {"1", "true", "yes"}
    TEMPORARY_ASSESSMENTS_OPEN = os.environ.get("TEMPORARY_ASSESSMENTS_OPEN", "0").strip().lower() in {"1", "true", "yes"}
    TEMPORARY_TRAINING_CARDS_OPEN = os.environ.get("TEMPORARY_TRAINING_CARDS_OPEN", "0").strip().lower() in {"1", "true", "yes"}
    TEMPORARY_PROGRAMS_OPEN = os.environ.get("TEMPORARY_PROGRAMS_OPEN", "0").strip().lower() in {"1", "true", "yes"}
    TRUST_CLOUDBASE_IDENTITY_HEADERS = os.environ.get("TRUST_CLOUDBASE_IDENTITY_HEADERS", "").strip().lower() in {
        "1",
        "true",
        "yes",
    }
    ALLOW_PRODUCTION_SQLITE = os.environ.get("ALLOW_PRODUCTION_SQLITE", "").strip().lower() in {"1", "true", "yes"}
    CONTENT_GOVERNANCE_ENFORCED = os.environ.get("CONTENT_GOVERNANCE_ENFORCED", "").strip().lower() in {
        "1",
        "true",
        "yes",
    } or str(APP_ENV).lower() == "production"
    CONTENT_GOVERNANCE_PUBLISH_ENABLED = _staff_switch(
        os.environ, "CONTENT_GOVERNANCE_PUBLISH_ENABLED", DEPLOYMENT_CHANNEL, str(APP_ENV).strip().lower() == "production",
    )
    # Owner switch: after a production boot passes the database check, copy the deployed
    # scale and training-card definitions into the database (same plan/apply as the admin route).
    CONTENT_SYNC_ON_STARTUP = os.environ.get("CONTENT_SYNC_ON_STARTUP", "0").strip().lower() in {"1", "true", "yes"}
    # Owner bootstrap: a secret code (12+ characters) the owner enters once in the mini program
    # to become the admin. It stops working after the first claim; remove it afterwards.
    OWNER_CLAIM_CODE = os.environ.get("OWNER_CLAIM_CODE", "").strip()
    # Owner switch: "all" lets researchers and supervisors see every participant (research
    # consent rules still apply); "assigned" keeps them to their assigned pilot participants.
    RESEARCH_PARTICIPANT_SCOPE = os.environ.get("RESEARCH_PARTICIPANT_SCOPE", "assigned").strip().lower()
    ALLOWED_ORIGINS = [
        origin.strip()
        for origin in os.environ.get("ALLOWED_ORIGINS", "http://127.0.0.1:5173,http://localhost:5173").split(",")
        if origin.strip()
    ]
    REDIS_URL = os.environ.get("REDIS_URL", "").strip()
    REDIS_ENABLED = os.environ.get("REDIS_ENABLED", "1").strip().lower() in {"1", "true", "yes", "on"}
    REDIS_LOGIN_RATE_LIMIT_PER_MINUTE = int(os.environ.get("REDIS_LOGIN_RATE_LIMIT_PER_MINUTE", "20"))
    LOGIN_ACCOUNT_RATE_LIMIT_PER_MINUTE = int(os.environ.get("LOGIN_ACCOUNT_RATE_LIMIT_PER_MINUTE", "60"))
    REGISTER_RATE_LIMIT_PER_MINUTE = int(os.environ.get("REGISTER_RATE_LIMIT_PER_MINUTE", "30"))
    WECHAT_LOGIN_RATE_LIMIT_PER_MINUTE = int(os.environ.get("WECHAT_LOGIN_RATE_LIMIT_PER_MINUTE", "30"))
    PHONE_LOGIN_RATE_LIMIT_PER_MINUTE = int(os.environ.get("PHONE_LOGIN_RATE_LIMIT_PER_MINUTE", "30"))
    PHONE_LOGIN_IDENTIFIER_RATE_LIMIT_PER_MINUTE = int(os.environ.get("PHONE_LOGIN_IDENTIFIER_RATE_LIMIT_PER_MINUTE", "60"))
    COMMERCE_ORDER_RATE_LIMIT_PER_MINUTE = int(os.environ.get("COMMERCE_ORDER_RATE_LIMIT_PER_MINUTE", "30"))
    COMMERCE_ORDER_USER_RATE_LIMIT_PER_MINUTE = int(os.environ.get("COMMERCE_ORDER_USER_RATE_LIMIT_PER_MINUTE", "30"))
    PRODUCT_EVENTS_RATE_LIMIT_PER_MINUTE = int(os.environ.get("PRODUCT_EVENTS_RATE_LIMIT_PER_MINUTE", "120"))
    REDIS_AI_RATE_LIMIT_PER_MINUTE = int(os.environ.get("REDIS_AI_RATE_LIMIT_PER_MINUTE", "60"))
    DATA_CLAIM_RATE_LIMIT_PER_MINUTE = int(os.environ.get("DATA_CLAIM_RATE_LIMIT_PER_MINUTE", "10"))
    DATA_CLAIM_TOKEN_TTL_SECONDS = int(os.environ.get("DATA_CLAIM_TOKEN_TTL_SECONDS", "900"))
    DATA_CLAIM_MAX_ATTEMPTS = int(os.environ.get("DATA_CLAIM_MAX_ATTEMPTS", "5"))
    MAX_REQUEST_BODY_BYTES = int(os.environ.get("MAX_REQUEST_BODY_BYTES", str(1024 * 1024)))
    TRUST_PROXY_HOPS = int(os.environ.get("TRUST_PROXY_HOPS", "1" if is_non_dev_env(APP_ENV) else "0"))
    JSON_AS_ASCII = False
    DEFAULT_PAGE_SIZE = 50
    WECHAT_APPID = os.environ.get("WECHAT_APPID", "").strip()
    WECHAT_SECRET = os.environ.get("WECHAT_SECRET", "").strip()
    WECHAT_OA_APPID = os.environ.get("WECHAT_OA_APPID", "").strip()
    WECHAT_OA_SECRET = os.environ.get("WECHAT_OA_SECRET", "").strip()
    WECHAT_PAY_MCHID = os.environ.get("WECHAT_PAY_MCHID", "").strip()
    WECHAT_PAY_APPID = os.environ.get("WECHAT_PAY_APPID", "").strip()
    WECHAT_PAY_SERIAL_NO = os.environ.get("WECHAT_PAY_SERIAL_NO", "").strip()
    WECHAT_PAY_PRIVATE_KEY = os.environ.get("WECHAT_PAY_PRIVATE_KEY", "").strip()
    WECHAT_PAY_API_V3_KEY = os.environ.get("WECHAT_PAY_API_V3_KEY", "").strip()
    WECHAT_PAY_PLATFORM_CERT = os.environ.get("WECHAT_PAY_PLATFORM_CERT", "").strip()
    WECHAT_PAY_NOTIFY_URL = os.environ.get("WECHAT_PAY_NOTIFY_URL", "").strip()
    WECHAT_PAY_REFUND_NOTIFY_URL = os.environ.get("WECHAT_PAY_REFUND_NOTIFY_URL", "").strip()
    WECHAT_PAY_VERIFY_HMAC_SECRET = os.environ.get("WECHAT_PAY_VERIFY_HMAC_SECRET", "").strip()
    WECHAT_XPAY_OFFER_ID = os.environ.get("WECHAT_XPAY_OFFER_ID", "").strip()
    WECHAT_XPAY_APP_KEY = os.environ.get("WECHAT_XPAY_APP_KEY", "").strip()
    WECHAT_XPAY_TOKEN = os.environ.get("WECHAT_XPAY_TOKEN", "").strip()
    WECHAT_XPAY_IOS_ENABLED = os.environ.get("WECHAT_XPAY_IOS_ENABLED", "0").strip().lower() in {"1", "true", "yes", "on"}
    CLOUDBASE_ACCESS_TOKEN_PATH = os.environ.get(
        "CLOUDBASE_ACCESS_TOKEN_PATH", "/.tencentcloudbase/wx/cloudbase_access_token"
    ).strip()
    LEGACY_ADMIN_TOKEN_ENABLED = False
    WECHAT_TRAINING_DUE_TEMPLATE_ID = os.environ.get("WECHAT_TRAINING_DUE_TEMPLATE_ID", "").strip()
    WECHAT_TRAINING_DUE_TEMPLATE_FIELDS = os.environ.get("WECHAT_TRAINING_DUE_TEMPLATE_FIELDS", "").strip()
    WECHAT_TRAINING_DUE_PAGE = os.environ.get(
        "WECHAT_TRAINING_DUE_PAGE", "pages/personalized-plan/index"
    ).strip()
    WECHAT_SUBSCRIBE_MODE = os.environ.get("WECHAT_SUBSCRIBE_MODE", "once").strip().lower()
    WECHAT_SUBSCRIBE_SEND_ENABLED = os.environ.get("WECHAT_SUBSCRIBE_SEND_ENABLED", "").strip().lower() in {
        "1",
        "true",
        "yes",
    }
    NOTIFICATION_SCHEDULER_TOKEN = os.environ.get("NOTIFICATION_SCHEDULER_TOKEN", "").strip()
    PRIVACY_EXECUTION_ENABLED = os.environ.get("PRIVACY_EXECUTION_ENABLED", "").strip().lower() in {"1", "true", "yes"}
    PRIVACY_RETENTION_POLICY_APPROVED = os.environ.get("PRIVACY_RETENTION_POLICY_APPROVED", "").strip().lower() in {"1", "true", "yes"}
    PRIVACY_PRODUCTION_EXECUTION_ENABLED = os.environ.get("PRIVACY_PRODUCTION_EXECUTION_ENABLED", "").strip().lower() in {"1", "true", "yes"}
    PRIVACY_TOMBSTONE_SECRET = os.environ.get(
        "PRIVACY_TOMBSTONE_SECRET", "" if str(APP_ENV).strip().lower() == "production" else SECRET_KEY
    )
    RESEARCH_OPERATIONS_WRITE_ENABLED = _staff_switch(
        os.environ, "RESEARCH_OPERATIONS_WRITE_ENABLED", DEPLOYMENT_CHANNEL, str(APP_ENV).strip().lower() == "production",
    )
    AI_QA_REQUESTED_ENABLED = os.environ.get("AI_QA_ENABLED", "0").strip().lower() in {"1", "true", "yes"}
    AI_QA_ENABLED = AI_QA_REQUESTED_ENABLED and str(APP_ENV).lower() != "production"
    AI_QA_SANDBOX_REQUESTED_ENABLED = os.environ.get(
        "AI_QA_SANDBOX_ENABLED",
        "1" if str(APP_ENV).lower() in {"development", "testing"} else "0",
    ).strip().lower() in {"1", "true", "yes"}
    AI_QA_SANDBOX_ENABLED = AI_QA_SANDBOX_REQUESTED_ENABLED and str(APP_ENV).lower() != "production"
    AI_QA_PROVIDER = os.environ.get("AI_QA_PROVIDER", "fake").strip().lower()
    AI_QA_REAL_PROVIDER_REQUESTED_ENABLED = os.environ.get(
        "AI_QA_REAL_PROVIDER_ENABLED", "0"
    ).strip().lower() in {"1", "true", "yes"}
    AI_QA_REAL_PROVIDER_ENABLED = AI_QA_REAL_PROVIDER_REQUESTED_ENABLED and str(APP_ENV).lower() != "production"
    AI_QA_REQUESTS_PER_HOUR = int(os.environ.get("AI_QA_REQUESTS_PER_HOUR", "30"))
    AI_QA_DAILY_BUDGET_MICROS = int(os.environ.get("AI_QA_DAILY_BUDGET_MICROS", "0"))
    AI_QA_TIMEOUT_MS = int(os.environ.get("AI_QA_TIMEOUT_MS", "3000"))
    AI_QA_CONNECT_TIMEOUT_MS = int(
        os.environ.get("AI_QA_CONNECT_TIMEOUT_MS", "1000")
    )
    AI_QA_READ_TIMEOUT_MS = int(
        os.environ.get("AI_QA_READ_TIMEOUT_MS", "2000")
    )
    AI_QA_PROVIDER_RETRIES = int(os.environ.get("AI_QA_PROVIDER_RETRIES", "1"))
    AI_QA_SYNTHETIC_RETENTION_DAYS = int(os.environ.get("AI_QA_SYNTHETIC_RETENTION_DAYS", "7"))
    OFFLINE_BENCHMARK_ENABLED = os.environ.get(
        "OFFLINE_BENCHMARK_ENABLED",
        "1" if str(APP_ENV).lower() in {"development", "testing"} else "0",
    ).strip().lower() in {"1", "true", "yes"}
    OFFLINE_EXTERNAL_INGEST_ENABLED = os.environ.get("OFFLINE_EXTERNAL_INGEST_ENABLED", "0").strip().lower() in {"1", "true", "yes"}
    OFFLINE_PRODUCTION_REPLACEMENT_ALLOWED = os.environ.get("OFFLINE_PRODUCTION_REPLACEMENT_ALLOWED", "0").strip().lower() in {"1", "true", "yes"}
    RESEARCH_METHODOLOGY_WORKBENCH_ENABLED = os.environ.get(
        "RESEARCH_METHODOLOGY_WORKBENCH_ENABLED",
        "1" if str(APP_ENV).lower() in {"development", "testing"} else "0",
    ).strip().lower() in {"1", "true", "yes"}
    RESEARCH_METHODOLOGY_FORMAL_FREEZE_ALLOWED = os.environ.get("RESEARCH_METHODOLOGY_FORMAL_FREEZE_ALLOWED", "0").strip().lower() in {"1", "true", "yes"}
    RESEARCH_OUTCOME_ANALYSIS_ALLOWED = os.environ.get("RESEARCH_OUTCOME_ANALYSIS_ALLOWED", "0").strip().lower() in {"1", "true", "yes"}
    RESEARCH_ANALYSIS_JOB_EXECUTION_ENABLED = os.environ.get(
        "RESEARCH_ANALYSIS_JOB_EXECUTION_ENABLED",
        "1" if str(APP_ENV).lower() in {"development", "testing"} else "0",
    ).strip().lower() in {"1", "true", "yes"}
    SECURITY_SCAN_EXECUTION_ENABLED = os.environ.get(
        "SECURITY_SCAN_EXECUTION_ENABLED",
        "1" if str(APP_ENV).lower() in {"development", "testing"} else "0",
    ).strip().lower() in {"1", "true", "yes"}
    RELIABILITY_WORKBENCH_ENABLED = os.environ.get(
        "RELIABILITY_WORKBENCH_ENABLED",
        "1" if str(APP_ENV).lower() in {"development", "testing"} else "0",
    ).strip().lower() in {"1", "true", "yes"}
    RELIABILITY_JOB_EXECUTION_ENABLED = os.environ.get(
        "RELIABILITY_JOB_EXECUTION_ENABLED",
        "1" if str(APP_ENV).lower() in {"development", "testing"} else "0",
    ).strip().lower() in {"1", "true", "yes"}
    RELIABILITY_FAULT_INJECTION_ENABLED = os.environ.get(
        "RELIABILITY_FAULT_INJECTION_ENABLED", "0"
    ).strip().lower() in {"1", "true", "yes"}
    RELIABILITY_GRADUAL_RELEASE_ENABLED = os.environ.get(
        "RELIABILITY_GRADUAL_RELEASE_ENABLED", "0"
    ).strip().lower() in {"1", "true", "yes"}
    RELIABILITY_PRODUCTION_SLO_FROZEN = os.environ.get(
        "RELIABILITY_PRODUCTION_SLO_FROZEN", "0"
    ).strip().lower() in {"1", "true", "yes"}
    OPERATIONS_HEALTH_TOKEN = os.environ.get("OPERATIONS_HEALTH_TOKEN", "").strip()
    OPERATIONS_HEALTH_TRUSTED_CIDRS = os.environ.get(
        "OPERATIONS_HEALTH_TRUSTED_CIDRS",
        "127.0.0.0/8,::1/128" if str(APP_ENV).lower() in {"development", "testing"} else "",
    ).strip()
    UX_GOVERNANCE_WORKBENCH_ENABLED = os.environ.get(
        "UX_GOVERNANCE_WORKBENCH_ENABLED",
        "1" if str(APP_ENV).lower() in {"development", "testing"} else "0",
    ).strip().lower() in {"1", "true", "yes"}
    OPERATIONS_GOVERNANCE_WORKBENCH_ENABLED = os.environ.get(
        "OPERATIONS_GOVERNANCE_WORKBENCH_ENABLED",
        "1" if str(APP_ENV).lower() in {"development", "testing"} else "0",
    ).strip().lower() in {"1", "true", "yes"}
    OPERATIONS_LOCAL_RELEASE_ENABLED = os.environ.get(
        "OPERATIONS_LOCAL_RELEASE_ENABLED",
        "1" if str(APP_ENV).lower() in {"development", "testing"} else "0",
    ).strip().lower() in {"1", "true", "yes"}
    OPERATIONS_PRODUCTION_RELEASE_ENABLED = os.environ.get(
        "OPERATIONS_PRODUCTION_RELEASE_ENABLED", "0"
    ).strip().lower() in {"1", "true", "yes"}
    PRODUCTION_FEATURES_UNLOCKED = os.environ.get(
        "PRODUCTION_FEATURES_UNLOCKED", "0"
    ).strip().lower() in {"1", "true", "yes"}
    THERAPEUTIC_ASSESSMENT_LIFECYCLE_ENABLED = os.environ.get(
        "THERAPEUTIC_ASSESSMENT_LIFECYCLE_ENABLED",
        "1" if str(APP_ENV).lower() in {"development", "testing"} else "0",
    ).strip().lower() in {"1", "true", "yes"}
    SAFETY_SCHEDULER_ENABLED = os.environ.get(
        "SAFETY_SCHEDULER_ENABLED",
        "1" if str(APP_ENV).lower() in {"development", "testing"} else "0",
    ).strip().lower() in {"1", "true", "yes"}
    SAFETY_SCHEDULER_LEASE_SECONDS = int(os.environ.get("SAFETY_SCHEDULER_LEASE_SECONDS", "120"))
    SAFETY_SCHEDULER_MAX_ATTEMPTS = int(os.environ.get("SAFETY_SCHEDULER_MAX_ATTEMPTS", "3"))

    @classmethod
    def _validate_environment_security(cls) -> None:
        if "*" in cls.ALLOWED_ORIGINS:
            raise RuntimeError("生产环境 ALLOWED_ORIGINS 禁止使用通配符")
        if not cls.ADMIN_EXPORT_TOKEN:
            raise RuntimeError("生产环境必须配置 ADMIN_EXPORT_TOKEN")
        if cls.ADMIN_EXPORT_TOKEN == DEFAULT_ADMIN_EXPORT_TOKEN:
            raise RuntimeError("生产环境禁止使用默认 ADMIN_EXPORT_TOKEN")
        secrets = {
            "SESSION_SECRET_KEY": cls.SESSION_SECRET_KEY,
            "PHONE_HASH_PEPPER": cls.PHONE_HASH_PEPPER,
            "ANONYMIZATION_SALT": cls.ANONYMIZATION_SALT,
            "DATA_ENCRYPTION_KEY": cls.DATA_ENCRYPTION_KEY,
        }
        defaults = {DEFAULT_SECRET_KEY, DEFAULT_PHONE_HASH_PEPPER, DEFAULT_ANONYMIZATION_SALT, DEFAULT_DATA_ENCRYPTION_KEY}
        for name, value in secrets.items():
            if not value or value in defaults or len(value) < 32 or len(set(value)) < 8:
                raise RuntimeError(f"非开发环境必须配置独立强密钥 {name}（至少32字符，不可使用默认值）")
        if len(set(secrets.values())) != 4:
            raise RuntimeError("SESSION_SECRET_KEY、PHONE_HASH_PEPPER、ANONYMIZATION_SALT、DATA_ENCRYPTION_KEY 必须互不相同")
        from services.field_crypto_service import encryption_key
        encryption_key(cls.DATA_ENCRYPTION_KEY)

    @classmethod
    def validate(cls) -> None:
        if is_non_dev_env(cls.APP_ENV) and str(cls.APP_ENV).strip().lower() != "production":
            cls._validate_environment_security()
        if cls.DEPLOYMENT_CHANNEL not in ALLOWED_DEPLOYMENT_CHANNELS:
            raise RuntimeError("DEPLOYMENT_CHANNEL 只能是 public_2c、contracted_2b_batch 或 internal_admin")
        if cls.DB_PROVIDER not in {"sqlite", "mysql"}:
            raise RuntimeError("DB_PROVIDER 只能是 sqlite 或 mysql")
        if cls.DB_PROVIDER == "mysql":
            missing = [
                name
                for name in ["MYSQL_HOST", "MYSQL_USER", "MYSQL_PASSWORD", "MYSQL_DATABASE"]
                if not getattr(cls, name)
            ]
            if missing:
                raise RuntimeError(f"MySQL 模式缺少环境变量：{', '.join(missing)}")
        if min(
            cls.MYSQL_CONNECT_TIMEOUT_SECONDS,
            cls.MYSQL_READ_TIMEOUT_SECONDS,
            cls.MYSQL_WRITE_TIMEOUT_SECONDS,
        ) <= 0:
            raise RuntimeError("MySQL 连接、读取和写入超时必须为正整数")
        tls_errors = tls_contract_errors(cls)
        if tls_errors:
            messages = {
                "mysql_tls_ca_required": "已配置的 MySQL TLS CA 文件不存在",
                "mysql_tls_identity_verification_required": "生产 MySQL 必须启用主机身份校验",
                "mysql_tls_minimum_version_too_low": "生产 MySQL 最低 TLS 版本必须为 TLSv1.2 或 TLSv1.3",
                "mysql_tls_exception_environment_mismatch": "MySQL 无 TLS 例外仅允许已批准的 CloudBase 环境",
                "mysql_tls_exception_service_mismatch": "MySQL 无 TLS 例外仅允许已批准的 CloudBase 服务",
                "mysql_tls_exception_host_not_approved": "MySQL 无 TLS 例外仅允许已批准的内网数据库主机",
            }
            raise RuntimeError(messages[tls_errors[0]])
        if cls.SAFETY_SCHEDULER_LEASE_SECONDS < 30 or cls.SAFETY_SCHEDULER_MAX_ATTEMPTS not in range(1, 11):
            raise RuntimeError("安全调度器租约必须不少于30秒，最大尝试次数必须为1至10")
        if cls.REDIS_LOGIN_RATE_LIMIT_PER_MINUTE not in range(5, 301) or cls.REDIS_AI_RATE_LIMIT_PER_MINUTE not in range(5, 601):
            raise RuntimeError("Redis 认证或 AI 每分钟限流配置超出允许范围")
        if cls.DATA_CLAIM_RATE_LIMIT_PER_MINUTE not in range(1, 61) or cls.DATA_CLAIM_MAX_ATTEMPTS not in range(1, 21):
            raise RuntimeError("匿名认领限流配置超出允许范围")
        if cls.DATA_CLAIM_TOKEN_TTL_SECONDS not in range(60, 3601):
            raise RuntimeError("匿名认领令牌有效期必须为60至3600秒")
        if cls.MAX_REQUEST_BODY_BYTES not in range(64 * 1024, 10 * 1024 * 1024 + 1) or cls.TRUST_PROXY_HOPS not in range(0, 5):
            raise RuntimeError("请求体或代理跳数配置超出允许范围")
        if str(cls.APP_ENV).lower() == "production" and cls.SAFETY_SCHEDULER_ENABLED:
            raise RuntimeError("F15 人工容量与值守证据未批准前禁止生产启用安全调度器")
        if str(cls.APP_ENV).lower() == "production" and not cls.DB_PROVIDER_EXPLICIT:
            raise RuntimeError("生产环境必须显式配置 DB_PROVIDER")
        profile_errors = startup_profile_errors(cls)
        if profile_errors:
            messages = {
                "database_provider_not_allowed": "production 数据库只允许 MySQL",
                "production_sqlite_override_forbidden": "生产环境禁止 ALLOW_PRODUCTION_SQLITE",
                "production_database_approval_missing": "生产数据库缺少批准摘要",
                "production_database_host_not_approved": "生产数据库主机不匹配批准摘要",
                "production_database_name_not_approved": "生产数据库名不匹配批准摘要",
                "production_database_port_not_approved": "生产数据库端口不匹配批准摘要",
                "production_database_migration_head_not_approved": "生产数据库 migration head 不匹配批准摘要",
                "database_data_watermark_mismatch": "数据库数据水印与 profile 不一致",
                "validation_sqlite_path_not_explicit": "validation SQLite 必须显式配置 DATABASE_PATH",
                "database_profile_unknown_environment": "APP_ENV 没有对应数据库 profile",
            }
            raise RuntimeError(messages.get(profile_errors[0], profile_errors[0]))
        if str(cls.APP_ENV).lower() == "production" and not cls.OPERATIONS_HEALTH_TOKEN:
            raise RuntimeError("生产环境必须配置 OPERATIONS_HEALTH_TOKEN")
        if cls.WECHAT_SUBSCRIBE_MODE not in {"once", "long_term"}:
            raise RuntimeError("WECHAT_SUBSCRIBE_MODE 只能是 once 或 long_term")
        if cls.RESEARCH_PARTICIPANT_SCOPE not in {"all", "assigned"}:
            raise RuntimeError("RESEARCH_PARTICIPANT_SCOPE 只能是 all 或 assigned")
        if cls.OWNER_CLAIM_CODE and len(cls.OWNER_CLAIM_CODE) < 12:
            raise RuntimeError("OWNER_CLAIM_CODE 不能少于12个字符")
        if cls.AI_QA_PROVIDER not in {"fake", "deepseek", "openai"}:
            raise RuntimeError("AI_QA_PROVIDER 只能是 fake、deepseek 或 openai")
        if cls.AI_QA_PROVIDER != "fake" and not cls.AI_QA_REAL_PROVIDER_ENABLED:
            raise RuntimeError(
                "真实供应商必须由服务端显式开启 AI_QA_REAL_PROVIDER_ENABLED"
            )
        if min(
            cls.AI_QA_TIMEOUT_MS,
            cls.AI_QA_CONNECT_TIMEOUT_MS,
            cls.AI_QA_READ_TIMEOUT_MS,
        ) <= 0:
            raise RuntimeError("AI供应商连接、读取和总超时必须为正整数")
        guarded_production_features = [
            name
            for name in (
                "AI_QA_ENABLED",
                "OFFLINE_EXTERNAL_INGEST_ENABLED",
                "OFFLINE_PRODUCTION_REPLACEMENT_ALLOWED",
                "RESEARCH_METHODOLOGY_FORMAL_FREEZE_ALLOWED",
                "RESEARCH_OUTCOME_ANALYSIS_ALLOWED",
                "RELIABILITY_GRADUAL_RELEASE_ENABLED",
                "RELIABILITY_PRODUCTION_SLO_FROZEN",
                "OPERATIONS_PRODUCTION_RELEASE_ENABLED",
            )
            if getattr(cls, name)
        ]
        if guarded_production_features and not cls.PRODUCTION_FEATURES_UNLOCKED:
            raise RuntimeError(
                "受控生产功能必须先显式设置 PRODUCTION_FEATURES_UNLOCKED=1："
                + ", ".join(guarded_production_features)
            )
        if str(cls.APP_ENV).lower() == "production" and cls.RELIABILITY_FAULT_INJECTION_ENABLED:
            raise RuntimeError("生产环境禁止启用 RELIABILITY_FAULT_INJECTION_ENABLED")
        if cls.WECHAT_SUBSCRIBE_SEND_ENABLED:
            missing = [
                name
                for name in [
                    "WECHAT_APPID",
                    "WECHAT_SECRET",
                    "WECHAT_TRAINING_DUE_TEMPLATE_ID",
                    "WECHAT_TRAINING_DUE_TEMPLATE_FIELDS",
                    "NOTIFICATION_SCHEDULER_TOKEN",
                ]
                if not _configured_value(cls, name)
            ]
            if missing:
                raise RuntimeError(f"启用微信订阅发送前必须配置：{', '.join(missing)}")
        if str(cls.APP_ENV).lower() == "production":
            cls._validate_environment_security()
            if cls.PRIVACY_PRODUCTION_EXECUTION_ENABLED and not cls.PRIVACY_EXECUTION_ENABLED:
                raise RuntimeError("启用生产隐私执行前必须同时开启 PRIVACY_EXECUTION_ENABLED")
            if cls.PRIVACY_PRODUCTION_EXECUTION_ENABLED and not cls.PRIVACY_RETENTION_POLICY_APPROVED:
                raise RuntimeError("启用生产隐私执行前必须确认数据保存矩阵")
            if cls.PRIVACY_PRODUCTION_EXECUTION_ENABLED and len(_configured_value(cls, "PRIVACY_TOMBSTONE_SECRET")) < 32:
                raise RuntimeError("启用生产隐私执行前墓碑密钥长度不能少于32个字符")
