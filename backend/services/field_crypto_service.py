# Author: Antigravity | Date: 2026-12-01 | Tool created by Antigravity
"""Versioned authenticated encryption for diary free text."""

import base64
import hashlib
import hmac
import os
from functools import lru_cache

from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from flask import current_app, has_app_context


DIARY_TEXT_FIELDS = (
    "event_description", "automatic_thought", "body_sensation", "behavior", "raw_text",
)


def _config_value(name):
    if has_app_context():
        return current_app.config[name]
    from config import Config
    return getattr(Config, name)


@lru_cache(maxsize=8)
def encryption_key(value) -> bytes:
    if isinstance(value, bytes):
        if len(value) != 32:
            raise ValueError("DATA_ENCRYPTION_KEY bytes must contain exactly 32 bytes")
        return value
    text = str(value or "").strip()
    if not text:
        raise ValueError("DATA_ENCRYPTION_KEY is required")
    if len(text) == 64:
        try:
            return bytes.fromhex(text)
        except ValueError:
            pass
    try:
        decoded = base64.b64decode(text + "=" * (-len(text) % 4), altchars=b"-_", validate=True)
        if len(decoded) == 32:
            return decoded
    except ValueError:
        pass
    return hashlib.scrypt(text.encode("utf-8"), salt=b"safehome:diary:v1", n=16384, r=8, p=1, dklen=32)


def encrypt_field(plaintext):
    if plaintext is None:
        return None
    nonce = os.urandom(12)
    ciphertext = AESGCM(encryption_key(_config_value("DATA_ENCRYPTION_KEY"))).encrypt(
        nonce, str(plaintext).encode("utf-8"), b"safehome:diary:v1",
    )
    return "v1:" + base64.urlsafe_b64encode(nonce + ciphertext).decode("ascii")


def decrypt_field(value):
    if not isinstance(value, str) or not value.startswith("v1:"):
        return value
    packed = base64.b64decode(value[3:], altchars=b"-_", validate=True)
    return AESGCM(encryption_key(_config_value("DATA_ENCRYPTION_KEY"))).decrypt(
        packed[:12], packed[12:], b"safehome:diary:v1",
    ).decode("utf-8")


def encrypt_diary_fields(row):
    return {key: encrypt_field(value) if key in DIARY_TEXT_FIELDS else value for key, value in dict(row).items()}


def decrypt_diary_fields(row):
    if row is None:
        return None
    return {key: decrypt_field(value) if key in DIARY_TEXT_FIELDS else value for key, value in dict(row).items()}


def anonymized_digest(value) -> str:
    salt = str(_config_value("ANONYMIZATION_SALT")).encode("utf-8")
    return hmac.new(salt, str(value).encode("utf-8"), hashlib.sha256).hexdigest()
