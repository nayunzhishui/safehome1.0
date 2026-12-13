"""Read-only referential-integrity audit for SafeHome SQLite/MySQL schemas."""

from __future__ import annotations

import argparse
import json
import os
import sys
from pathlib import Path


BACKEND = Path(__file__).resolve().parents[1]
if str(BACKEND) not in sys.path:
    sys.path.insert(0, str(BACKEND))

from config import Config  # noqa: E402
from database import get_connection, init_db  # noqa: E402
from services.referential_integrity_service import audit_referential_integrity  # noqa: E402


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Read-only referential-integrity audit for SafeHome schemas.",
    )
    parser.add_argument(
        "--init-dev-db",
        action="store_true",
        help="Initialize a local non-production database before running the audit.",
    )
    parser.add_argument(
        "--database-path",
        default=None,
        help="Optional SQLite path or read-only URI (e.g. file:///path/db.sqlite3?mode=ro).",
    )
    args = parser.parse_args(argv)

    if args.init_dev_db:
        env_name = str(os.environ.get("APP_ENV") or Config.APP_ENV or "").strip().lower()
        if env_name == "production":
            print("refusing --init-dev-db in production environment", file=sys.stderr)
            return 2
        init_db()

    raw_db = args.database_path if args.database_path is not None else os.environ.get("DATABASE_PATH", "")
    database_path = raw_db if isinstance(raw_db, str) and raw_db.startswith("file:") else args.database_path
    with get_connection(database_path) as conn:
        result = audit_referential_integrity(conn)
    print(json.dumps(result, ensure_ascii=False, indent=2))
    return 0 if result["ok"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
