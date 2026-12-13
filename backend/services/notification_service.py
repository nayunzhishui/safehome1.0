"""Consent-aware, idempotent WeChat subscription notification service."""

import json
from datetime import date, datetime, timedelta, timezone
from http.client import HTTPException
from urllib.parse import urlencode
from urllib.request import Request, urlopen

from flask import current_app
from itsdangerous import BadData, URLSafeSerializer

from database import get_connection, json_loads, new_id, now_iso, row_to_dict
from services.training_schedule_service import assignment_schedule, current_local_day


CHANNEL = "wechat_subscribe"
TRAINING_DUE = "training_due"
ALLOWED_DECISIONS = {"accept": "accepted", "reject": "rejected", "ban": "banned"}
_TOKEN_CACHE = {"appid": "", "value": "", "expires_at": 0.0}

REAUTHORIZATION_ERROR_CODES = {"43101", "user_refuse", "subscription_refused"}
TEMPLATE_ERROR_CODES = {"40037", "template_invalid", "subscription_fields_invalid", "subscription_fields_missing"}
# Unconfirmed receipts have no safe automatic retry. Preserve the original
# error code so an operator can distinguish them from a rejected recipient.
PERMANENT_ERROR_CODES = {"40003", "invalid_openid", "invalid_recipient", "receipt_unconfirmed"}


def classify_notification_error(error_code: str) -> str:
    code = str(error_code or "").strip().lower()
    if code in REAUTHORIZATION_ERROR_CODES:
        return "reauthorization_required"
    if code in TEMPLATE_ERROR_CODES:
        return "template_error"
    if code in PERMANENT_ERROR_CODES:
        return "permanent_failure"
    return "retryable"


def delivery_retry_category(delivery) -> str:
    """A historical retry flag must not override a refusal or unconfirmed receipt."""
    classified = classify_notification_error(delivery["error_code"])
    if classified != "retryable":
        return classified
    return str(delivery["retry_category"] or classified)


def _next_retry_at(attempt_count: int) -> str:
    delay_minutes = min(5 * (2 ** min(9, max(attempt_count - 1, 0))), 24 * 60)
    return (datetime.now(timezone.utc) + timedelta(minutes=delay_minutes)).isoformat()


class NotificationError(RuntimeError):
    def __init__(self, code: str, message: str, status: int = 400) -> None:
        super().__init__(message)
        self.code = code
        self.status = status


def _config(name: str, default=None):
    return current_app.config.get(name, default)


def subscription_capability() -> dict:
    template_id = str(_config("WECHAT_TRAINING_DUE_TEMPLATE_ID", "") or "").strip()
    mode = str(_config("WECHAT_SUBSCRIBE_MODE", "once") or "once")
    return {
        "available": bool(template_id),
        "notification_type": TRAINING_DUE,
        "template_id": template_id or None,
        "subscription_mode": mode,
        "send_enabled": bool(_config("WECHAT_SUBSCRIBE_SEND_ENABLED", False)),
        "prompt_timing": "after_cadence_saved",
        "notice": "微信提醒需要单独授权；拒绝或关闭不会影响训练卡使用。",
    }


def _preference(conn, user_id: str, template_id: str) -> dict | None:
    row = conn.execute(
        """
        SELECT id, channel, notification_type, template_id, subscription_mode,
               consent_status, consented_at, last_prompted_at, revoked_at, updated_at
        FROM notification_preferences
        WHERE user_id = ? AND channel = ? AND notification_type = ? AND template_id = ?
        LIMIT 1
        """,
        (user_id, CHANNEL, TRAINING_DUE, template_id),
    ).fetchone()
    return row_to_dict(row)


def get_preference(user_id: str) -> dict | None:
    template_id = str(_config("WECHAT_TRAINING_DUE_TEMPLATE_ID", "") or "").strip()
    if not template_id:
        return None
    with get_connection() as conn:
        return _preference(conn, user_id, template_id)


def _preference_version(timestamp: str, previous: str | None) -> str:
    """Keep the update token monotonic without changing the actual consent time."""
    if previous:
        try:
            last = datetime.fromisoformat(previous)
            if last >= datetime.fromisoformat(timestamp):
                return (last + timedelta(microseconds=1)).isoformat()
        except (ValueError, TypeError, OverflowError):
            # An unreadable legacy timestamp should not prevent a new refusal.
            pass
    return timestamp


def record_consent(user_id: str, template_id: str, decision: str, source: str = "miniprogram") -> dict:
    configured_id = str(_config("WECHAT_TRAINING_DUE_TEMPLATE_ID", "") or "").strip()
    if not configured_id:
        raise NotificationError("subscription_template_unavailable", "订阅消息模板尚未配置", 503)
    if template_id != configured_id:
        raise NotificationError("subscription_template_mismatch", "订阅消息模板与当前配置不一致", 400)
    status = ALLOWED_DECISIONS.get(str(decision or "").strip().lower())
    if not status:
        raise NotificationError("invalid_subscription_decision", "授权结果不在允许范围内", 400)
    mode = str(_config("WECHAT_SUBSCRIBE_MODE", "once") or "once")
    with get_connection() as conn:
        # Serialize first saves on the account: a preference row may not exist yet.
        mysql = getattr(conn, "provider", None) == "mysql"
        if not mysql and not conn.in_transaction:
            conn.execute("BEGIN IMMEDIATE")
        lock = " FOR UPDATE" if mysql else ""
        user = conn.execute(f"SELECT status FROM users WHERE id = ?{lock}", (user_id,)).fetchone()
        if user is None or user["status"] != "active":
            raise NotificationError("account_unavailable", "账号暂不可用", 403)
        existing = _preference(conn, user_id, template_id)
        timestamp = now_iso()
        version = _preference_version(timestamp, existing and existing["updated_at"])
        consented_at = timestamp if status == "accepted" else None
        revoked_at = timestamp if status in {"rejected", "banned"} else None
        if existing:
            preference_id = existing["id"]
            conn.execute(
                """
                UPDATE notification_preferences
                SET subscription_mode = ?, consent_status = ?, consent_source = ?, consented_at = ?,
                    last_prompted_at = ?, revoked_at = ?, updated_at = ?
                WHERE id = ?
                """,
                (mode, status, source, consented_at, timestamp, revoked_at, version, preference_id),
            )
        else:
            preference_id = new_id("notify_pref")
            conn.execute(
                """
                INSERT INTO notification_preferences (
                    id, user_id, channel, notification_type, template_id, subscription_mode,
                    consent_status, consent_source, consented_at, last_prompted_at, revoked_at,
                    created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    preference_id, user_id, CHANNEL, TRAINING_DUE, template_id, mode,
                    status, source, consented_at, timestamp, revoked_at, timestamp, version,
                ),
            )
        from database import write_audit_log

        write_audit_log(
            conn,
            action="wechat_subscription_consent_recorded",
            actor_id=user_id,
            target_type="notification_preference",
            target_id=preference_id,
            metadata={"decision": status, "notification_type": TRAINING_DUE, "subscription_mode": mode},
        )
        receipt = _preference(conn, user_id, template_id)
        conn.commit()
    return receipt or {}


_DUE_ASSIGNMENTS = """
    SELECT r.id, r.user_id, r.data_json, r.updated_at, u.wechat_openid,
           p.id AS preference_id, p.template_id, p.subscription_mode, p.updated_at AS preference_version,
           (SELECT MAX(c.created_at) FROM checkins c
            WHERE c.user_id = r.user_id AND c.completed = 1) AS latest_completed_at
    FROM records r
    JOIN users u ON u.id = r.user_id AND u.status = 'active'
    JOIN notification_preferences p ON p.user_id = r.user_id
        AND p.channel = ? AND p.notification_type = ?
    WHERE r.module_type = 'training_plan_assignment' AND r.source_id = 'current'
      AND p.consent_status = 'accepted' AND p.revoked_at IS NULL AND p.template_id = ?
"""


def _candidate(row: dict, day: date) -> dict | None:
    try:
        assignment = json_loads(row.get("data_json"), {})
        if not isinstance(assignment, dict):
            return None
        schedule = assignment_schedule(assignment, row.get("latest_completed_at"), today=day)
    except (TypeError, ValueError, OverflowError):
        # A corrupt schedule must not take down reminders for unrelated users.
        return None
    if not schedule or not schedule.get("is_due_today") or not row.get("wechat_openid"):
        return None
    schedule_key = day.isoformat()
    return {
        "user_id": row["user_id"],
        "openid": row["wechat_openid"],
        "preference_id": row["preference_id"],
        "preference_version": row["preference_version"],
        "assignment_id": row["id"],
        "assignment_version": row["updated_at"],
        "template_id": row["template_id"],
        "subscription_mode": row["subscription_mode"],
        "schedule_key": schedule_key,
        "idempotency_key": f"{TRAINING_DUE}:{row['user_id']}:{schedule_key}:{row['template_id']}",
        "scheduled_for": schedule.get("next_practice_date") or schedule_key,
    }


DEFAULT_BATCH_SIZE = 10
MAX_BATCH_SIZE = 20


class _CandidatePage(list):
    """Keep list semantics for callers that need only this page's eligible recipients."""

    def __init__(self, candidates=(), *, scanned_count=0, next_cursor=None):
        super().__init__(candidates)
        self.scanned_count = scanned_count
        self.next_cursor = next_cursor


def due_candidates(
    run_day: date | None = None, batch_size: int = DEFAULT_BATCH_SIZE, cursor: str | None = None,
) -> _CandidatePage:
    """Scan by stable preference key, never by offset into a shrinking once-consent set."""
    if type(batch_size) is not int or not 1 <= batch_size <= MAX_BATCH_SIZE:
        raise NotificationError("validation_error", f"batch_size 必须为 1 至 {MAX_BATCH_SIZE} 的整数。")
    template_id = str(_config("WECHAT_TRAINING_DUE_TEMPLATE_ID", "") or "").strip()
    day = run_day or current_local_day()
    signer = URLSafeSerializer(
        current_app.config["SECRET_KEY"], salt=f"notifications:training-due:{day.isoformat()}:{template_id}",
    )
    after = ""
    if cursor is not None:
        if not isinstance(cursor, str) or not cursor or len(cursor) > 512 or not cursor.isascii():
            raise NotificationError("validation_error", "通知分页游标无效。")
        try:
            after = signer.loads(cursor)
        except BadData as exc:
            raise NotificationError("validation_error", "通知分页游标无效或不属于本次调度。") from exc
        if not isinstance(after, str) or not after:
            raise NotificationError("validation_error", "通知分页游标无效。")
    if not template_id:
        return _CandidatePage()
    # Pick the latest assignment BEFORE pagination. An older active row must
    # never surface after a pause, even across page boundaries or timestamp ties.
    with get_connection() as conn:
        rows = conn.execute(
            _DUE_ASSIGNMENTS + """
              AND p.id > ?
              AND r.id = (
                  SELECT latest.id FROM records latest
                  WHERE latest.user_id = p.user_id
                    AND latest.module_type = 'training_plan_assignment' AND latest.source_id = 'current'
                  ORDER BY latest.updated_at DESC, latest.id DESC LIMIT 1
              )
              ORDER BY p.id LIMIT ?
            """,
            (CHANNEL, TRAINING_DUE, template_id, after, batch_size + 1),
        ).fetchall()
    scanned = rows[:batch_size]
    # Advance even when all scanned rows are paused, corrupt or not due yet.
    next_cursor = signer.dumps(scanned[-1]["preference_id"]) if len(rows) > batch_size else None
    return _CandidatePage(
        filter(None, (_candidate(dict(row), day) for row in scanned)),
        scanned_count=len(scanned), next_cursor=next_cursor,
    )


def _current_claim(conn, candidate: dict, day: date) -> bool:
    """Serialize workers on the fresh subscription, not during the provider call."""
    mysql = getattr(conn, "provider", None) == "mysql"
    if not mysql and not conn.in_transaction:
        conn.execute("BEGIN IMMEDIATE")
    lock = " FOR UPDATE" if mysql else ""
    template_id = str(_config("WECHAT_TRAINING_DUE_TEMPLATE_ID", "") or "").strip()
    row = conn.execute(
        _DUE_ASSIGNMENTS + " AND r.user_id = ? AND p.id = ? "
        f"ORDER BY r.updated_at DESC, r.id DESC LIMIT 1{lock}",
        (CHANNEL, TRAINING_DUE, template_id, candidate["user_id"], candidate["preference_id"]),
    ).fetchone()
    return row is not None and _candidate(dict(row), day) == candidate


def _change_claimed_preference(conn, candidate: dict, status: str) -> None:
    """An old provider response cannot consume a new grant or undo a refusal."""
    timestamp = now_iso()
    conn.execute(
        """
        UPDATE notification_preferences
        SET consent_status = ?, revoked_at = ?, updated_at = ?
        WHERE id = ? AND user_id = ? AND consent_status = 'accepted' AND updated_at = ?
        """,
        (status, timestamp if status == "rejected" else None,
         _preference_version(timestamp, candidate["preference_version"]),
         candidate["preference_id"], candidate["user_id"], candidate["preference_version"]),
    )


def _verify_send_result(result) -> None:
    code = result.get("errcode") if isinstance(result, dict) else None
    if isinstance(code, str) and 0 < len(code) <= 10 and code.removeprefix("-").isdecimal():
        code = int(code)
    if type(code) is not int:
        # Without a trustworthy response a second delivery may duplicate the first.
        raise NotificationError("receipt_unconfirmed", "未确认送达，需人工核对后再处理。", 502)
    if code != 0:
        raise NotificationError(str(code), "微信返回发送失败状态。", 502)


def _template_data() -> dict:
    raw = str(_config("WECHAT_TRAINING_DUE_TEMPLATE_FIELDS", "") or "").strip()
    try:
        mapping = json.loads(raw)
    except (ValueError, RecursionError) as exc:
        raise NotificationError("subscription_fields_invalid", "订阅模板字段配置不是有效 JSON", 503) from exc
    if not isinstance(mapping, dict) or not mapping:
        raise NotificationError("subscription_fields_missing", "订阅模板字段尚未配置", 503)
    values = {
        "title": "今天可以练一次",
        "time": current_local_day().isoformat(),
        "note": "选一张最容易完成的训练卡即可",
    }
    data = {}
    for keyword, semantic in mapping.items():
        if not keyword.strip() or not isinstance(semantic, str) or semantic not in values:
            raise NotificationError("subscription_fields_invalid", "订阅模板字段包含未知语义", 503)
        data[str(keyword)] = {"value": values[semantic]}
    return data


def _wechat_json(url: str, payload: dict | None = None) -> dict:
    try:
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8") if payload is not None else None
        request = Request(url, data=body, headers={"Content-Type": "application/json"}, method="POST" if body else "GET")
    except (TypeError, ValueError, RecursionError):
        raise NotificationError("subscription_fields_invalid", "通知请求格式无效。", 503) from None
    try:
        with urlopen(request, timeout=8) as response:
            return json.loads(response.read().decode("utf-8"))
    except (OSError, HTTPException, ValueError, RecursionError):
        # Do not expose a request URL, response body or credential in diagnostics.
        raise NotificationError("wechat_service_unavailable", "微信通知服务暂时没有响应", 502) from None


def _access_token() -> str:
    import time

    appid = str(_config("WECHAT_APPID", "") or "")
    if (
        _TOKEN_CACHE["appid"] == appid
        and _TOKEN_CACHE["value"]
        and time.time() < float(_TOKEN_CACHE["expires_at"])
    ):
        return str(_TOKEN_CACHE["value"])
    secret = str(_config("WECHAT_SECRET", "") or "")
    # Stable tokens are shared across workers and isolated from /cgi-bin/token.
    result = _wechat_json(
        "https://api.weixin.qq.com/cgi-bin/stable_token",
        {"grant_type": "client_credential", "appid": appid, "secret": secret, "force_refresh": False},
    )
    token = result.get("access_token") if isinstance(result, dict) else None
    lifetime = result.get("expires_in", 7200) if isinstance(result, dict) else None
    if isinstance(lifetime, str) and len(lifetime) <= 10 and lifetime.isdecimal():
        lifetime = int(lifetime)
    if (not isinstance(token, str) or not token.isascii() or not token.strip()
            or type(lifetime) is not int or not 0 < lifetime <= 9_999_999_999):
        raise NotificationError("wechat_access_token_failed", "微信通知凭证获取失败", 502)
    # A short-lived credential can be used once, never cached beyond its expiry.
    _TOKEN_CACHE.update({"appid": appid, "value": token, "expires_at": time.time() + max(lifetime - 300, 0)})
    return token


def _training_due_page() -> str:
    # The original default moved into the tools subpackage. Preserve operator
    # overrides and query parameters; never emit the removed root alias.
    target = "subpackages/tools/pages/personalized-plan/index"
    configured = str(_config("WECHAT_TRAINING_DUE_PAGE") or "").strip()
    path, separator, query = configured.partition("?")
    if path.lstrip("/") == "pages/personalized-plan/index":
        return target + separator + query
    return configured or target


def _post_subscription(token: str, payload: dict) -> dict:
    url = "https://api.weixin.qq.com/cgi-bin/message/subscribe/send?" + urlencode({"access_token": token})
    try:
        return _wechat_json(url, payload)
    except NotificationError as exc:
        if exc.code != "wechat_service_unavailable":
            raise
        # At this point a delivery may have succeeded. Only token acquisition
        # and explicit provider rejections are safe to retry without a receipt.
        raise NotificationError("receipt_unconfirmed", "未确认送达，需人工核对后再处理。", 502) from None


def send_wechat_subscription(candidate: dict) -> dict:
    payload = {
        "touser": candidate["openid"],
        "template_id": candidate["template_id"],
        "page": _training_due_page(),
        "miniprogram_state": "formal" if str(_config("APP_ENV", "development")).lower() == "production" else "trial",
        "lang": "zh_CN",
        "data": _template_data(),
    }
    token = _access_token()
    result = _post_subscription(token, payload)
    if isinstance(result, dict) and str(result.get("errcode") or "") in {"40001", "40014", "42001"}:
        # A rejected token sends nothing; drop it and retry once with a fresh one.
        if _TOKEN_CACHE["value"] == token:
            _TOKEN_CACHE.update({"value": "", "expires_at": 0.0})
        result = _post_subscription(_access_token(), payload)
    return result


def run_due_notifications(
    *, dry_run: bool = True, run_day: date | None = None,
    batch_size: int = DEFAULT_BATCH_SIZE, cursor: str | None = None,
) -> dict:
    candidates = due_candidates(run_day, batch_size, cursor)
    page = {
        "scanned_count": candidates.scanned_count,
        "has_more": candidates.next_cursor is not None,
        "next_cursor": candidates.next_cursor,
        "candidate_count": len(candidates),
    }
    if dry_run:
        return {
            **page, "dry_run": True, "sent": 0, "skipped_duplicate": 0, "failed": 0,
            "deferred": 0, "dead_lettered": 0, "requires_action": 0,
        }
    if not bool(_config("WECHAT_SUBSCRIBE_SEND_ENABLED", False)):
        raise NotificationError("subscription_send_disabled", "微信订阅消息真实发送开关尚未开启", 503)
    sent = skipped = failed = deferred = dead_lettered = requires_action = 0
    for candidate in candidates:
        with get_connection() as conn:
            if not _current_claim(conn, candidate, run_day or current_local_day()):
                deferred += 1
                continue
            timestamp = now_iso()
            lock = " FOR UPDATE" if getattr(conn, "provider", None) == "mysql" else ""
            existing = conn.execute(
                f"""
                SELECT id, status, attempt_count, retry_category, next_attempt_at,
                       max_attempts, dead_lettered_at, error_code
                FROM notification_deliveries WHERE idempotency_key = ? LIMIT 1{lock}
                """,
                (candidate["idempotency_key"],),
            ).fetchone()
            if existing:
                if existing["status"] != "failed":
                    skipped += 1
                    continue
                category = delivery_retry_category(existing)
                if category != "retryable":
                    requires_action += 1
                    continue
                max_attempts = int(existing["max_attempts"] or 3)
                if existing["dead_lettered_at"] or int(existing["attempt_count"] or 0) >= max_attempts:
                    if not existing["dead_lettered_at"]:
                        conn.execute(
                            "UPDATE notification_deliveries SET dead_lettered_at = ?, next_attempt_at = NULL, updated_at = ? WHERE id = ?",
                            (timestamp, timestamp, existing["id"]),
                        )
                        conn.commit()
                    dead_lettered += 1
                    continue
                if existing["next_attempt_at"] and str(existing["next_attempt_at"]) > timestamp:
                    deferred += 1
                    continue
                delivery_id = existing["id"]
                claimed = conn.execute(
                    """
                    UPDATE notification_deliveries
                    SET status = 'sending', attempt_count = attempt_count + 1,
                        last_attempt_at = ?, error_code = NULL, error_message = NULL, updated_at = ?
                    WHERE id = ? AND status = 'failed' AND attempt_count = ? AND dead_lettered_at IS NULL
                    """,
                    (timestamp, timestamp, delivery_id, existing["attempt_count"]),
                )
                if claimed.rowcount != 1:
                    skipped += 1
                    continue
            else:
                delivery_id = new_id("notify_delivery")
                conn.execute(
                    """
                    INSERT INTO notification_deliveries (
                        id, user_id, preference_id, notification_type, template_id, schedule_key,
                        idempotency_key, status, attempt_count, scheduled_for, created_at, updated_at, last_attempt_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, 'sending', 1, ?, ?, ?, ?)
                    """,
                    (
                        delivery_id, candidate["user_id"], candidate["preference_id"], TRAINING_DUE,
                        candidate["template_id"], candidate["schedule_key"], candidate["idempotency_key"],
                        candidate["scheduled_for"], timestamp, timestamp, timestamp,
                    ),
                )
            conn.commit()
        try:
            result = send_wechat_subscription(candidate)
            _verify_send_result(result)
            with get_connection() as conn:
                delivered = conn.execute(
                    """
                    UPDATE notification_deliveries
                    SET status = 'sent', sent_at = ?, provider_message_id = ?, error_code = NULL,
                        error_message = NULL, retry_category = NULL, next_attempt_at = NULL,
                        dead_lettered_at = NULL, updated_at = ?
                    WHERE id = ? AND status = 'sending' AND last_attempt_at = ?
                    """,
                    (now_iso(), str(result.get("msgid") or "") or None, now_iso(), delivery_id, timestamp),
                )
                if delivered.rowcount != 1:
                    requires_action += 1
                    continue
                if candidate["subscription_mode"] == "once":
                    _change_claimed_preference(conn, candidate, "consumed")
                conn.commit()
            sent += 1
        except NotificationError as exc:
            with get_connection() as conn:
                delivery = conn.execute(
                    "SELECT attempt_count, max_attempts FROM notification_deliveries "
                    "WHERE id = ? AND status = 'sending' AND last_attempt_at = ?",
                    (delivery_id, timestamp),
                ).fetchone()
                if delivery is None:
                    requires_action += 1
                    continue
                attempt_count = int(delivery["attempt_count"] or 1)
                max_attempts = int(delivery["max_attempts"] or 3)
                category = classify_notification_error(exc.code)
                exhausted = category == "retryable" and attempt_count >= max_attempts
                recorded = conn.execute(
                    """
                    UPDATE notification_deliveries
                    SET status = 'failed', error_code = ?, error_message = ?, retry_category = ?,
                        next_attempt_at = ?, dead_lettered_at = ?, updated_at = ?
                    WHERE id = ? AND status = 'sending' AND last_attempt_at = ?
                    """,
                    (
                        exc.code,
                        str(exc)[:200],
                        category,
                        _next_retry_at(attempt_count) if category == "retryable" and not exhausted else None,
                        now_iso() if exhausted else None,
                        now_iso(),
                        delivery_id, timestamp,
                    ),
                )
                if recorded.rowcount != 1:
                    requires_action += 1
                    continue
                if category == "reauthorization_required":
                    _change_claimed_preference(conn, candidate, "rejected")
                conn.commit()
            failed += 1
    return {
        **page,
        "dry_run": False,
        "sent": sent,
        "skipped_duplicate": skipped,
        "failed": failed,
        "deferred": deferred,
        "dead_lettered": dead_lettered,
        "requires_action": requires_action,
    }
