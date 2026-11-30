"""Compatibility facade for the native database connection pool."""

from __future__ import annotations

from typing import Any

import database


class PooledMySQLConnection(database.MySQLConnection):
    """Legacy pooled adapter using the same native pool and transaction handling."""

    _pooled = True

    def __init__(self):
        self._connection = database._get_mysql_pool().connection(shareable=False)


def pool_settings() -> dict[str, Any]:
    return database.mysql_pool_settings()


def install_mysql_pool() -> dict[str, Any]:
    """Retained for bootstrap callers; native pooling needs no installation."""
    return status()


def status() -> dict[str, Any]:
    settings = pool_settings()
    enabled = settings["enabled"]
    provider = database._runtime_config().DB_PROVIDER
    return {
        "installed": enabled,
        "enabled": enabled,
        "reason": "installed" if enabled else "sqlite_provider" if provider != "mysql" else "disabled_by_config",
        "provider": provider,
        "settings": settings,
        "pool_created": database._MYSQL_POOL is not None,
    }
