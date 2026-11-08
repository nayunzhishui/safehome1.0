"""关闭超过 30 分钟仍未支付的订单。

由负责人或定时任务运行：
    python backend/scripts/close_expired_orders.py
    python backend/scripts/close_expired_orders.py --now 2026-11-08T12:00:00+00:00
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

BACKEND = Path(__file__).resolve().parents[1]
if str(BACKEND) not in sys.path:
    sys.path.insert(0, str(BACKEND))

from services.commerce_service import close_expired_orders  # noqa: E402


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="关闭过期未支付订单")
    parser.add_argument("--now", help="当前时间（ISO 8601，仅测试用）")
    args = parser.parse_args(argv)
    closed = close_expired_orders(args.now)
    print(json.dumps({"closed": closed}, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
