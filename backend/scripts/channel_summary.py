"""A3 渠道汇总：各渠道的人数和 7 日留存，只输出汇总数，不输出个人记录。

用法（在仓库根目录）：
    python backend/scripts/channel_summary.py --since 2026-11-01
    python backend/scripts/channel_summary.py --since 2026-11-01 --exclude 排除名单.txt

--since 是北京时间日期，统计从当天 00:00 起第一次进入的用户。
--exclude 每行一个 user_id；访谈和测试账号的名单由负责人保管，不放进仓库。

口径：
- 渠道取用户在该窗口内第一次 app_entry 的 channel，之后换渠道不重复计数。
- 7 日留存：第一次进入后 7 天内（不含进入当天）再次出现任意产品事件，
  或新增一条日记/打卡/温度计记录。
- 只输出渠道级汇总；不输出 user_id、昵称、联系方式或记录内容。

生产上由负责人自己运行，见 docs/11_商业化开发/开发框架.md 第 2 节。
"""

from __future__ import annotations

import argparse
import json
import sys
from datetime import datetime, timezone
from pathlib import Path
from zoneinfo import ZoneInfo

BACKEND = Path(__file__).resolve().parents[1]
if str(BACKEND) not in sys.path:
    sys.path.insert(0, str(BACKEND))

from database import get_connection  # noqa: E402


CHANNELS = ("gzh", "sph", "group", "interview", "other")
ENTRY_ACTION = "product_event_app_entry"
RETENTION_DAYS = 7
BEIJING = ZoneInfo("Asia/Shanghai")


def since_cutoff_utc(since: str) -> datetime:
    """把北京时间的 --since 日期换算成 UTC 比较起点。"""
    try:
        day = datetime.strptime(since, "%Y-%m-%d")
    except ValueError as exc:
        raise SystemExit(f"--since 需要 YYYY-MM-DD，收到：{since}") from exc
    return day.replace(tzinfo=BEIJING).astimezone(timezone.utc)


def read_exclude(path: str | None) -> set[str]:
    if not path:
        return set()
    excluded: set[str] = set()
    for line in Path(path).read_text(encoding="utf-8").splitlines():
        value = line.strip()
        if value and not value.startswith("#"):
            excluded.add(value)
    return excluded


def _parse_time(value) -> datetime | None:
    try:
        parsed = datetime.fromisoformat(str(value))
    except (TypeError, ValueError):
        return None
    return parsed if parsed.tzinfo else parsed.replace(tzinfo=timezone.utc)


def parse_channel(metadata_json: str | None) -> str | None:
    try:
        metadata = json.loads(metadata_json or "{}")
    except (TypeError, ValueError):
        return None
    if not isinstance(metadata, dict):
        return None
    channel = metadata.get("channel")
    return channel if channel in CHANNELS else None


def build_summary(entries, activity, since: str, excluded: set[str] | None = None) -> dict:
    """按渠道聚合人数和 7 日留存。

    entries 是 app_entry 行（actor_id、metadata_json、created_at）；
    activity 是回访证据行（user_id、created_at），可来自任意产品事件或业务记录。
    """
    excluded = excluded or set()
    cutoff = since_cutoff_utc(since)
    first_entry: dict[str, tuple[datetime, str]] = {}
    skipped_rows = 0

    for row in entries:
        actor_id = row.get("actor_id")
        if not actor_id or actor_id in excluded:
            continue
        created_at = _parse_time(row.get("created_at"))
        if created_at is None:
            skipped_rows += 1
            continue
        channel = parse_channel(row.get("metadata_json")) or "unknown"
        current = first_entry.get(actor_id)
        if current is None or created_at < current[0]:
            first_entry[actor_id] = (created_at, channel)

    # 全局最早进入早于 --since 的老用户不计入本期新增统计（即使后续重发 app_entry）
    first_entry = {
        actor_id: pair
        for actor_id, pair in first_entry.items()
        if pair[0] >= cutoff
    }

    moments: dict[str, list[datetime]] = {}
    for row in activity:
        user_id = row.get("user_id")
        if not user_id or user_id in excluded or user_id not in first_entry:
            continue
        created_at = _parse_time(row.get("created_at"))
        if created_at is None:
            skipped_rows += 1
            continue
        moments.setdefault(user_id, []).append(created_at)

    buckets: dict[str, dict[str, int]] = {
        channel: {"users": 0, "retained_7d": 0} for channel in CHANNELS
    }
    unknown = {"users": 0, "retained_7d": 0}
    for actor_id, (first_seen, channel) in first_entry.items():
        bucket = buckets.get(channel, unknown)
        bucket["users"] += 1
        if returned_within_7_days(first_seen, moments.get(actor_id, ())):
            bucket["retained_7d"] += 1

    total_users = sum(bucket["users"] for bucket in buckets.values()) + unknown["users"]
    total_retained = sum(bucket["retained_7d"] for bucket in buckets.values()) + unknown["retained_7d"]
    return {
        "since": since,
        "timezone": "Asia/Shanghai",
        "retention_days": RETENTION_DAYS,
        "retention_rule": "首次进入后 7 天内再次出现任意产品事件，或新增日记/打卡/温度计记录（不含进入当天）",
        "channels": buckets,
        "unknown_channel": unknown,
        "total": {"users": total_users, "retained_7d": total_retained},
        "excluded_users": len(excluded),
        "skipped_rows": skipped_rows,
    }


def returned_within_7_days(first_seen: datetime, moments) -> bool:
    first_day = first_seen.astimezone(BEIJING).date()
    return any(
        1 <= (moment.astimezone(BEIJING).date() - first_day).days <= RETENTION_DAYS
        for moment in moments
    )


def load_app_entries(conn, cutoff: datetime) -> list[dict]:
    rows = list(
        conn.execute(
            "SELECT actor_id, metadata_json, created_at FROM audit_logs "
            "WHERE action = ? ORDER BY created_at ASC",
            (ENTRY_ACTION,),
        ).fetchall()
    )
    try:
        pe_rows = conn.execute(
            "SELECT user_id AS actor_id, payload_json AS metadata_json, channel, created_at "
            "FROM product_events WHERE event_name = 'app_entry' AND user_id IS NOT NULL "
            "ORDER BY created_at ASC"
        ).fetchall()
        for pe in pe_rows:
            item = dict(pe)
            if item.get("channel") and not item.get("metadata_json"):
                item["metadata_json"] = json.dumps({"channel": item["channel"]})
            rows.append(item)
    except Exception:
        pass
    earliest: dict[str, tuple[datetime, dict]] = {}
    for row in rows:
        row_dict = dict(row)
        actor_id = row_dict.get("actor_id")
        created_at = _parse_time(row_dict.get("created_at"))
        if not actor_id or created_at is None:
            continue
        current = earliest.get(actor_id)
        if current is None or created_at < current[0]:
            earliest[actor_id] = (created_at, row_dict)
    return [row_dict for created_at, row_dict in earliest.values() if created_at >= cutoff]


def load_activity(conn, cutoff: datetime) -> list[dict]:
    cutoff_iso = cutoff.isoformat()
    rows: list[dict] = []

    event_rows = conn.execute(
        "SELECT actor_id AS user_id, created_at FROM audit_logs "
        "WHERE action LIKE 'product_event_%' AND created_at >= ?",
        (cutoff_iso,),
    ).fetchall()
    rows.extend(dict(row) for row in event_rows)
    try:
        pe_activity = conn.execute(
            "SELECT user_id, created_at FROM product_events "
            "WHERE user_id IS NOT NULL AND created_at >= ?",
            (cutoff_iso,),
        ).fetchall()
        rows.extend(dict(row) for row in pe_activity)
    except Exception:
        pass

    for table in ("emotion_diaries", "checkins", "emotion_thermometer"):
        table_rows = conn.execute(
            f"SELECT user_id, created_at FROM {table} WHERE created_at >= ?",
            (cutoff_iso,),
        ).fetchall()
        rows.extend(dict(row) for row in table_rows)

    return rows


def main(argv: list[str] | None = None) -> int:
    # Windows 默认可能用 GBK 输出，中文会被写坏；统一按 UTF-8 输出。
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    parser = argparse.ArgumentParser(description="A3 渠道汇总（只出汇总数）")
    parser.add_argument("--since", required=True, help="起始日期 YYYY-MM-DD（北京时间）")
    parser.add_argument("--exclude", help="排除名单文件，每行一个 user_id")
    args = parser.parse_args(argv)

    cutoff = since_cutoff_utc(args.since)
    excluded = read_exclude(args.exclude)
    with get_connection() as conn:
        entries = load_app_entries(conn, cutoff)
        activity = load_activity(conn, cutoff)
    print(json.dumps(build_summary(entries, activity, args.since, excluded), ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
