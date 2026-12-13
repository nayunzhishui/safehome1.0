"""Restore an offline SQLite copy only after integrity, relationship and privacy checks."""

import argparse
import json
import os
import shutil
import sqlite3
import sys
from datetime import datetime, timezone
from pathlib import Path


PROJECT_ROOT = Path(__file__).resolve().parents[2]
DEFAULT_DATABASE_PATH = PROJECT_ROOT / "backend" / "safehome.sqlite3"
if __package__ in (None, ""):
    sys.path.insert(0, str(PROJECT_ROOT / "backend"))

from scripts.backup_sqlite import require_offline_profile  # noqa: E402
from scripts.verify_privacy_restore import file_sha256, verify  # noqa: E402
from services.database_recovery_service import RecoveryError, restore_sqlite_backup  # noqa: E402


def database_path() -> Path:
    return Path(os.environ.get("DATABASE_PATH", DEFAULT_DATABASE_PATH)).absolute()


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="校验并恢复至已标记且已停写的隔离 SQLite 目录")
    parser.add_argument("backup_path", type=Path, help="含同名 .manifest.json 清单的备份")
    parser.add_argument("--post-cutpoint-db", type=Path, required=True, help="独立封存的最新注销与撤回决定")
    parser.add_argument("--post-cutpoint-sha256", required=True, help="由独立托管方提供的最新快照摘要")
    return parser.parse_args()


def _preserve_offline_target(target: Path) -> None:
    """Only called after staging and offline checks; never used to copy an active database."""
    timestamp = datetime.now(timezone.utc).strftime("%Y%m%d_%H%M%S_%f")
    before_restore = target.with_name(f"{target.name}.before_restore_{timestamp}")
    before_restore.touch(exist_ok=False)
    try:
        shutil.copy2(target, before_restore)
        if file_sha256(target) != file_sha256(before_restore):
            raise RecoveryError("恢复前离线快照校验失败")
    except (OSError, ValueError):
        before_restore.unlink(missing_ok=True)
        raise


def main() -> int:
    args = parse_args()
    try:
        require_offline_profile()
        key = os.getenv("PRIVACY_TOMBSTONE_SECRET")
        if not key:
            raise RecoveryError("恢复需要墓碑核验配置")
        backup = args.backup_path.resolve(strict=True)
        target = database_path()
        evidence = args.post_cutpoint_db.resolve(strict=True)
        if evidence.samefile(backup) or (target.exists() and evidence.samefile(target)):
            raise RecoveryError("注销/撤回证明源必须独立于原库和备份")
        manifest = json.loads(Path(str(backup) + ".manifest.json").read_text(encoding="utf-8"))

        def verify_staged(path: Path) -> dict:
            return verify(path, key.encode("utf-8"), post_cutpoint_db=evidence,
                          post_cutpoint_sha256=args.post_cutpoint_sha256)

        result = restore_sqlite_backup(
            backup, manifest, target, verify_staged=verify_staged, before_publish=_preserve_offline_target,
        )
    except (OSError, ValueError, sqlite3.Error) as exc:
        detail = str(exc) if isinstance(exc, RecoveryError) else type(exc).__name__
        print(f"SQLite 恢复已阻断：{detail}", file=sys.stderr)
        return 1
    print(f"SQLite 隔离恢复完成：{result['status']}，未批准生产发布")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
