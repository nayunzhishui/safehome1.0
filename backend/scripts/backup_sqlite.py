"""Create a timestamped, online SQLite backup and a companion SHA-256 manifest."""

import json
import os
import sqlite3
import sys
from datetime import datetime, timezone
from pathlib import Path


PROJECT_ROOT = Path(__file__).resolve().parents[2]
DEFAULT_DATABASE_PATH = PROJECT_ROOT / "backend" / "safehome.sqlite3"
BACKUP_DIR = PROJECT_ROOT / "backups"
if __package__ in (None, ""):
    sys.path.insert(0, str(PROJECT_ROOT / "backend"))

from services.database_recovery_service import create_sqlite_backup  # noqa: E402


def database_path() -> Path:
    return Path(os.environ.get("DATABASE_PATH", DEFAULT_DATABASE_PATH)).resolve()


def require_offline_profile() -> None:
    provider = os.getenv("DB_PROVIDER", "sqlite").strip().lower()
    environment = os.getenv("APP_ENV", "").strip().lower()
    watermark = os.getenv("DATABASE_DATA_WATERMARK", "").strip().lower()
    if provider != "sqlite" or environment in {"production", "prod"} or watermark == "participant_production":
        raise ValueError("SQLite 离线工具不接受生产环境或非 SQLite 连接")


def main() -> int:
    try:
        require_offline_profile()
        timestamp = datetime.now(timezone.utc).strftime("%Y%m%d_%H%M%S_%f")
        target = BACKUP_DIR / f"safehome_{timestamp}.sqlite3"
        manifest = create_sqlite_backup(
            database_path(), target, encryption_state="unencrypted", source_kind="offline_sqlite",
        )
        sidecar = target.with_suffix(".sqlite3.manifest.json")
        with sidecar.open("x", encoding="utf-8", newline="\n") as stream:
            json.dump(manifest, stream, sort_keys=True, ensure_ascii=False)
            stream.write("\n")
    except (OSError, ValueError, sqlite3.Error) as exc:
        print(f"SQLite 备份或清单生成失败：{type(exc).__name__}", file=sys.stderr)
        return 1
    print(f"SQLite 备份完成：{target}；清单：{sidecar.name}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
