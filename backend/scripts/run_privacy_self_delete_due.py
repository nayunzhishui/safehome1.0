# Author: Antigravity | Date: 2026-12-01 | Tool created by Antigravity
"""Run the self-delete due worker from cron or a one-shot CLI invocation.

Suggested cadence: run every five minutes. Example::

    */5 * * * * cd /path/to/safehome1.0 && python -B backend/scripts/run_privacy_self_delete_due.py --max-attempts 3

Use ``--dry-run`` first to inspect due requests without deleting data.
"""

from __future__ import annotations

import argparse
import json
import logging
import sys
import time
from pathlib import Path


BACKEND_ROOT = Path(__file__).resolve().parents[1]
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

from flask import Flask

import database
from config import Config
from services.privacy_request_service import execute_due_self_deletions


def _log(event: str, **fields) -> None:
    logging.getLogger(__name__).info(
        json.dumps(
            {"component": "privacy_self_delete_cli", "event": event, **fields},
            ensure_ascii=False,
            sort_keys=True,
        )
    )


def main() -> int:
    parser = argparse.ArgumentParser(
        description="SafeHome隐私自助注销到期调度器（建议每5分钟由cron执行一次）",
        epilog="示例：python -B backend/scripts/run_privacy_self_delete_due.py --dry-run；正式cron可使用 --max-attempts 3。",
        formatter_class=argparse.RawDescriptionHelpFormatter,
    )
    parser.add_argument("--dry-run", action="store_true", help="只列出到期申请，不执行删除")
    parser.add_argument("--now", help="用于确定性运行的UTC时间，格式与datetime.fromisoformat一致")
    parser.add_argument("--max-attempts", type=int, default=3, help="失败后的最大尝试次数")
    parser.add_argument("--retry-delay-seconds", type=float, default=1.0, help="失败重试的初始等待秒数")
    parser.add_argument("--actor-id", default="privacy-self-delete-cron", help="结构化日志中的执行者标识")
    args = parser.parse_args()
    if args.max_attempts < 1 or args.retry_delay_seconds < 0:
        parser.error("--max-attempts必须大于等于1，--retry-delay-seconds不能为负数")

    logging.basicConfig(level=logging.INFO, format="%(message)s")
    try:
        Config.validate()
    except Exception as exc:
        _log(
            "configuration_invalid",
            error_type=type(exc).__name__,
        )
        print(
            json.dumps(
                {
                    "ok": False,
                    "attempt": 0,
                    "error": {
                        "code": "configuration_invalid",
                        "type": type(exc).__name__,
                        "message": "请检查调度器配置。",
                    },
                },
                ensure_ascii=False,
            )
        )
        return 2
    # Load settings only: importing the web app would also run startup hooks.
    # The migration service's production guard requires a Flask context.
    app = Flask(__name__, static_folder=None, root_path=str(BACKEND_ROOT))
    app.config.from_object(Config)
    with app.app_context():
        if str(app.config.get("APP_ENV", "")).strip().lower() == "production":
            app.config["APP_ENV"] = "production"
            if not database.is_mysql_enabled() or not database.check_database_health().get("ok"):
                _log("database_not_ready")
                print(json.dumps({"ok": False, "attempt": 0, "error": {"code": "database_not_ready"}}))
                return 2
        return _run_worker(args)


def _run_worker(args: argparse.Namespace) -> int:
    for attempt in range(1, args.max_attempts + 1):
        try:
            result = execute_due_self_deletions(
                now=args.now,
                dry_run=args.dry_run,
                actor_id=args.actor_id,
            )
            print(json.dumps({"ok": True, "attempt": attempt, "data": result}, ensure_ascii=False))
            return 0
        except Exception as exc:
            _log(
                "run_failed",
                attempt=attempt,
                max_attempts=args.max_attempts,
                error_code=getattr(exc, "code", None),
                error_type=type(exc).__name__,
            )
            if attempt == args.max_attempts:
                print(
                    json.dumps(
                        {
                            "ok": False,
                            "attempt": attempt,
                            "error": {
                                "code": getattr(exc, "code", "privacy_self_delete_failed"),
                                "type": type(exc).__name__,
                            },
                        },
                        ensure_ascii=False,
                    )
                )
                return 1
            delay = args.retry_delay_seconds * (2 ** (attempt - 1))
            _log("retry_scheduled", attempt=attempt, next_attempt=attempt + 1, delay_seconds=delay)
            if delay:
                time.sleep(delay)
    return 1


if __name__ == "__main__":
    raise SystemExit(main())
