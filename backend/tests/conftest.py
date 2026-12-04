# Author: Antigravity | Date: 2026-12-04 | Tool created by Antigravity
"""Shared named-admin Bearer JWT helper for backend test suites."""

from __future__ import annotations

import importlib


def admin_bearer_headers(app, username: str = "admin-suite-operator") -> dict[str, str]:
    """Create or update an active named admin user in the current app DB and return Bearer headers."""
    database = importlib.import_module("database")
    auth_utils = importlib.import_module("routes.auth_utils")
    uid = f"u-{username}"
    with app.app_context():
        with database.get_connection() as conn:
            now = database.now_iso()
            conn.execute(
                """
                INSERT OR REPLACE INTO users (
                    id, username, role, nickname, status, must_change_password, auth_epoch, created_at, updated_at
                ) VALUES (?, ?, 'admin', ?, 'active', 0, 1, ?, ?)
                """,
                (uid, username, username, now, now),
            )
            conn.commit()
        token = auth_utils.generate_auth_token({"id": uid, "role": "admin", "auth_epoch": 1})
    return {"Authorization": f"Bearer {token}"}
