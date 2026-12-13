"""E4 商业化六大指标离线汇总：只输出聚合指标，不输出个人隐私记录。

用法（在仓库根目录）：
    python backend/scripts/commercial_metrics_summary.py --since 2026-11-01
    python backend/scripts/commercial_metrics_summary.py --since 2026-11-01 --exclude 排除名单.txt

--since 是北京时间日期（YYYY-MM-DD），统计从当天 00:00 起的新增与事件。
--exclude 每行一个 user_id；访谈与内部测试账号名单由负责人保管，不放进仓库。

指标口径（对照商业化行动方案 1025 表 5）：
1. 7 日回访率（retention_7d）：全局首次 app_entry 在 --since 之后的用户，首次进入次日起 7 天内回访比例；
2. 急救卡完成率（quick_card_completion）：quick_card_completed / quick_card_started（按事件与去重用户双口径）；
3. 练习前后变化均值与中位分布（practice_before_after_change）：completed=1 且有前后分数的打卡中 (before - after) 的均值、中位数与分位分布；
4. 本周复盘查看率（weekly_report_view）：--since 起活跃用户中触发 weekly_report_viewed 的比例；
5. 付费转化率（payment_conversion）：--since 起付费墙曝光用户 / 活跃用户中完成付费（paid/delivered）的比例。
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

from database import get_connection, get_latest_explicit_migration_version  # noqa: E402
from scripts.channel_summary import returned_within_7_days  # noqa: E402


BEIJING = ZoneInfo("Asia/Shanghai")
ENTRY_ACTION = "product_event_app_entry"
LANDING_ACTION = "product_event_landing_view"
TRIAGE_ACTION = "product_event_triage_complete"
MICRO_DONE_ACTION = "product_event_micro_practice_done"
AUTH_CONVERTED_ACTION = "product_event_auth_converted"
RETENTION_HOOK_ACTION = "product_event_retention_hook_set"
PATTERN_VIEWED_ACTION = "product_event_pattern_map_viewed"
WORKSHOP_STEP_ACTION = "product_event_workshop_step_completed"
QUICK_STARTED_ACTION = "product_event_quick_card_started"
QUICK_COMPLETED_ACTION = "product_event_quick_card_completed"
WEEKLY_VIEWED_ACTION = "product_event_weekly_report_viewed"
PAYWALL_SHOWN_ACTION = "product_event_paywall_shown"
PAID_ORDER_STATUSES = ("paid", "delivered")
MIN_PRIVACY_CELL_N = 5
FUNNEL_EVENT_NAMES = (
    "app_entry",
    "landing_view",
    "triage_complete",
    "micro_practice_done",
    "auth_converted",
    "retention_hook_set",
    "pattern_map_viewed",
    "workshop_step_completed",
    "quick_card_started",
    "quick_card_completed",
    "weekly_report_viewed",
    "paywall_shown",
)


def returned_on_day_1(first_seen: datetime, moments) -> bool:
    """北京时间首次进入后次日（D1，天差 == 1）是否回访。"""
    first_day = first_seen.astimezone(BEIJING).date()
    return any((moment.astimezone(BEIJING).date() - first_day).days == 1 for moment in moments)


def _suppress_small_cells(counts: dict[str, int], *, min_n: int = MIN_PRIVACY_CELL_N) -> dict[str, dict]:
    """小样本单元隐私抑制：0 < count < min_n 时隐藏具体数值，防去匿名化反推。"""
    out: dict[str, dict] = {}
    for key, val in sorted(counts.items()):
        if val <= 0:
            continue
        if val < min_n:
            out[key] = {"status": "suppressed", "count": None, "min_n": min_n}
        else:
            out[key] = {"status": "available", "count": val}
    return out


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


def _quantile(sorted_values: list[float], q: float) -> float:
    if len(sorted_values) == 1:
        return float(sorted_values[0])
    pos = (len(sorted_values) - 1) * q
    low = int(pos)
    high = min(low + 1, len(sorted_values) - 1)
    frac = pos - low
    return float(sorted_values[low]) + (float(sorted_values[high]) - float(sorted_values[low])) * frac


def _round_rate(numerator: int, denominator: int) -> float | None:
    if denominator <= 0:
        return None
    return round(numerator / denominator, 4)


def _parse_metadata(raw) -> dict:
    if isinstance(raw, dict):
        return raw
    try:
        parsed = json.loads(raw or "{}")
    except (TypeError, ValueError):
        return {}
    return parsed if isinstance(parsed, dict) else {}


def build_metrics_summary(
    *,
    entries: list[dict],
    activity: list[dict],
    product_events: list[dict],
    practice_rows: list[dict],
    orders: list[dict],
    since: str,
    excluded: set[str] | None = None,
) -> dict:
    """纯函数汇总六大商业化核心指标；不输出任何 user_id 或明文内容。"""
    excluded = excluded or set()
    cutoff = since_cutoff_utc(since)

    # 1) 7 日回访率（与 A3 channel_summary 同口径：全局首次进入 >= cutoff，不含进入当天）
    first_entry: dict[str, datetime] = {}
    for row in entries:
        actor_id = row.get("actor_id")
        if not actor_id or actor_id in excluded:
            continue
        created_at = _parse_time(row.get("created_at"))
        if created_at is None:
            continue
        if actor_id not in first_entry or created_at < first_entry[actor_id]:
            first_entry[actor_id] = created_at

    cohort = {actor_id: moment for actor_id, moment in first_entry.items() if moment >= cutoff}

    activity_moments: dict[str, list[datetime]] = {}
    active_users: set[str] = set(cohort.keys())
    recording_users: set[str] = set()
    for row in activity:
        user_id = row.get("user_id")
        if not user_id or user_id in excluded:
            continue
        created_at = _parse_time(row.get("created_at"))
        if created_at is None:
            continue
        if created_at >= cutoff:
            active_users.add(str(user_id))
            if row.get("is_record", True):
                recording_users.add(str(user_id))
        if user_id in cohort:
            activity_moments.setdefault(str(user_id), []).append(created_at)

    retained_d1_users = 0
    retained_users = 0
    for user_id, first_seen in cohort.items():
        moments = activity_moments.get(user_id, ())
        if returned_on_day_1(first_seen, moments):
            retained_d1_users += 1
        if returned_within_7_days(first_seen, moments):
            retained_users += 1

    # 2) 急救卡完成率 + 4) 本周复盘查看率 + 5a) 付费墙曝光 + 6) 7 节点留存漏斗
    quick_started_events = 0
    quick_completed_events = 0
    quick_started_users: set[str] = set()
    quick_completed_users: set[str] = set()
    weekly_viewed_events = 0
    weekly_viewed_users: set[str] = set()
    paywall_shown_events = 0
    first_paywall: dict[str, datetime] = {}
    paywall_by_source: dict[str, int] = {"deep_report": 0, "four_week_plan": 0, "full_courses": 0, "other": 0}

    funnel_events_count = {
        "entry": len(cohort),
        "triage_complete": 0,
        "micro_practice_done": 0,
        "auth_converted": 0,
        "retention_hook_set": 0,
        "pattern_map_viewed": 0,
        "workshop_step_completed": 0,
    }
    funnel_actors: dict[str, set[str]] = {
        "entry": set(cohort.keys()),
        "triage_complete": set(),
        "micro_practice_done": set(),
        "auth_converted": set(),
        "retention_hook_set": set(),
        "pattern_map_viewed": set(),
        "workshop_step_completed": set(),
    }
    channel_actors: dict[str, set[str]] = {}
    for row in entries:
        actor_id = row.get("actor_id")
        if not actor_id or actor_id in excluded or actor_id not in cohort:
            continue
        meta = _parse_metadata(row.get("metadata_json"))
        ch = str(row.get("channel") or meta.get("channel") or "other").strip() or "other"
        channel_actors.setdefault(ch, set()).add(str(actor_id))
    cluster_actors: dict[str, set[str]] = {}
    workshop_actors: dict[str, set[str]] = {}

    for row in product_events:
        actor_id = row.get("actor_id")
        if not actor_id or actor_id in excluded:
            continue
        created_at = _parse_time(row.get("created_at"))
        if created_at is None or created_at < cutoff:
            continue
        actor_key = str(actor_id)
        active_users.add(actor_key)
        action = str(row.get("action") or "")
        meta = _parse_metadata(row.get("metadata_json"))
        if action in (ENTRY_ACTION, LANDING_ACTION):
            funnel_actors["entry"].add(actor_key)
            ch = str(row.get("channel") or meta.get("channel") or "other").strip() or "other"
            channel_actors.setdefault(ch, set()).add(actor_key)
        elif action == TRIAGE_ACTION:
            funnel_events_count["triage_complete"] += 1
            funnel_actors["triage_complete"].add(actor_key)
            cid = str(meta.get("cluster_id") or "").strip()
            if cid:
                cluster_actors.setdefault(cid, set()).add(actor_key)
        elif action == MICRO_DONE_ACTION:
            funnel_events_count["micro_practice_done"] += 1
            funnel_actors["micro_practice_done"].add(actor_key)
        elif action == AUTH_CONVERTED_ACTION:
            funnel_events_count["auth_converted"] += 1
            funnel_actors["auth_converted"].add(actor_key)
        elif action == RETENTION_HOOK_ACTION:
            funnel_events_count["retention_hook_set"] += 1
            funnel_actors["retention_hook_set"].add(actor_key)
        elif action == PATTERN_VIEWED_ACTION:
            funnel_events_count["pattern_map_viewed"] += 1
            funnel_actors["pattern_map_viewed"].add(actor_key)
        elif action == WORKSHOP_STEP_ACTION:
            funnel_events_count["workshop_step_completed"] += 1
            funnel_actors["workshop_step_completed"].add(actor_key)
            wkey = str(meta.get("workshop_key") or "").strip()
            if wkey:
                workshop_actors.setdefault(wkey, set()).add(actor_key)
        elif action == QUICK_STARTED_ACTION:
            quick_started_events += 1
            quick_started_users.add(actor_key)
        elif action == QUICK_COMPLETED_ACTION:
            quick_completed_events += 1
            quick_completed_users.add(actor_key)
        elif action == WEEKLY_VIEWED_ACTION:
            weekly_viewed_events += 1
            weekly_viewed_users.add(actor_key)
            funnel_events_count["pattern_map_viewed"] += 1
            funnel_actors["pattern_map_viewed"].add(actor_key)
        elif action == PAYWALL_SHOWN_ACTION:
            paywall_shown_events += 1
            first_paywall[actor_key] = min(first_paywall.get(actor_key, created_at), created_at)
            source = str(meta.get("paywall_source") or "other")
            bucket_key = source if source in paywall_by_source else "other"
            paywall_by_source[bucket_key] += 1

    # 3) 练习前后变化均值与中位分布（仅 completed=1 且前后分均存在）
    drops: list[float] = []
    for row in practice_rows:
        user_id = row.get("user_id")
        if not user_id or user_id in excluded:
            continue
        created_at = _parse_time(row.get("created_at"))
        if created_at is None or created_at < cutoff:
            continue
        if not row.get("completed", 1):
            continue
        active_users.add(str(user_id))
        recording_users.add(str(user_id))
        before = row.get("before_thermometer_level")
        after = row.get("after_thermometer_level")
        if before is None or after is None:
            before = row.get("emotion_before")
            after = row.get("emotion_after")
        if before is None or after is None:
            continue
        drops.append(float(int(before) - int(after)))

    drops_sorted = sorted(drops)
    if drops_sorted:
        mean_drop = round(sum(drops_sorted) / len(drops_sorted), 2)
        median_drop = round(_quantile(drops_sorted, 0.5), 2)
        p25_drop = round(_quantile(drops_sorted, 0.25), 2)
        p75_drop = round(_quantile(drops_sorted, 0.75), 2)
        min_drop = round(drops_sorted[0], 2)
        max_drop = round(drops_sorted[-1], 2)
        improved_count = sum(1 for value in drops_sorted if value > 0)
        unchanged_count = sum(1 for value in drops_sorted if value == 0)
        increased_count = sum(1 for value in drops_sorted if value < 0)
    else:
        mean_drop = median_drop = p25_drop = p75_drop = min_drop = max_drop = None
        improved_count = unchanged_count = increased_count = 0

    # 5b) 付费订单转化
    orders_created_count = 0
    orders_created_users: set[str] = set()
    paid_orders_count = 0
    paid_users: set[str] = set()
    paywall_converted_users: set[str] = set()
    refunded_orders_count = 0
    paid_amount_fen = 0

    for order in orders:
        user_id = order.get("user_id")
        if not user_id or user_id in excluded:
            continue
        created_at = _parse_time(order.get("created_at"))
        if created_at is None or created_at < cutoff:
            continue
        orders_created_count += 1
        orders_created_users.add(str(user_id))
        status = str(order.get("status") or "")
        if status in PAID_ORDER_STATUSES:
            paid_orders_count += 1
            paid_users.add(str(user_id))
            paid_at = _parse_time(order.get("paid_at") or order.get("delivered_at"))
            exposed_at = first_paywall.get(str(user_id))
            if paid_at is not None and exposed_at is not None and exposed_at <= paid_at:
                paywall_converted_users.add(str(user_id))
            paid_amount_fen += int(order.get("amount_fen") or 0)
        elif status == "refunded":
            refunded_orders_count += 1

    active_count = len(active_users)
    record_viewers = weekly_viewed_users & recording_users
    cohort_count = len(cohort)
    entry_users = funnel_actors["entry"]
    activated_users = entry_users & (funnel_actors["triage_complete"] | funnel_actors["micro_practice_done"])
    triage_users = funnel_actors["triage_complete"]
    micro_done_users = funnel_actors["micro_practice_done"]
    d1_rate = _round_rate(retained_d1_users, cohort_count)
    d7_rate = _round_rate(retained_users, cohort_count)
    return {
        "since": since,
        "timezone": "Asia/Shanghai",
        "privacy_min_n": MIN_PRIVACY_CELL_N,
        "excluded_users": len(excluded),
        "active_users": active_count,
        "activation_rate": _round_rate(len(activated_users), len(entry_users)),
        "d1_retention": {
            "cohort_users": cohort_count,
            "retained_users": retained_d1_users,
            "rate": d1_rate,
        },
        "d7_retention": {
            "cohort_users": cohort_count,
            "retained_users": retained_users,
            "rate": d7_rate,
        },
        "micro_practice_completion_rate": _round_rate(len(micro_done_users & triage_users), len(triage_users)),
        "avg_delta": mean_drop,
        "funnel_7_nodes": {
            node: {
                "users": len(funnel_actors[node]),
                "events": funnel_events_count[node],
            }
            for node in (
                "entry",
                "triage_complete",
                "micro_practice_done",
                "auth_converted",
                "retention_hook_set",
                "pattern_map_viewed",
                "workshop_step_completed",
            )
        },
        "breakdowns": {
            "by_channel": _suppress_small_cells({k: len(v) for k, v in channel_actors.items()}),
            "by_cluster": _suppress_small_cells({k: len(v) for k, v in cluster_actors.items()}),
            "by_workshop": _suppress_small_cells({k: len(v) for k, v in workshop_actors.items()}),
        },
        "retention_7d": {
            "cohort_users": cohort_count,
            "retained_users": retained_users,
            "rate": d7_rate,
        },
        "quick_card_completion": {
            "started_events": quick_started_events,
            "completed_events": quick_completed_events,
            "started_users": len(quick_started_users),
            "completed_users": len(quick_completed_users),
            "event_completion_rate": _round_rate(quick_completed_events, quick_started_events),
            "user_completion_rate": _round_rate(len(quick_completed_users), len(quick_started_users)),
        },
        "practice_before_after_change": {
            "paired_count": len(drops_sorted),
            "mean_drop": mean_drop,
            "median_drop": median_drop,
            "p25_drop": p25_drop,
            "p75_drop": p75_drop,
            "min_drop": min_drop,
            "max_drop": max_drop,
            "improved_count": improved_count,
            "unchanged_count": unchanged_count,
            "increased_count": increased_count,
            "improved_rate": _round_rate(improved_count, len(drops_sorted)),
        },
        "weekly_report_view": {
            "active_users": len(recording_users),
            "viewed_users": len(record_viewers),
            "view_events": weekly_viewed_events,
            "rate": _round_rate(len(record_viewers), len(recording_users)),
        },
        "payment_conversion": {
            "paywall_shown_events": paywall_shown_events,
            "paywall_shown_users": len(first_paywall),
            "paywall_by_source": paywall_by_source,
            "orders_created_count": orders_created_count,
            "orders_created_users": len(orders_created_users),
            "paid_orders_count": paid_orders_count,
            "paid_users": len(paid_users),
            "refunded_orders_count": refunded_orders_count,
            "paid_amount_fen": paid_amount_fen,
            "paywall_to_paid_rate": _round_rate(len(paywall_converted_users), len(first_paywall)),
            "active_to_paid_rate": _round_rate(len(paid_users & active_users), active_count),
            "order_to_paid_rate": _round_rate(paid_orders_count, orders_created_count),
        },
    }


def load_inputs(conn, cutoff: datetime) -> dict:
    cutoff_iso = cutoff.isoformat()
    entries = [
        dict(row)
        for row in conn.execute(
            "SELECT actor_id, metadata_json, created_at FROM audit_logs WHERE action = ? ORDER BY created_at ASC",
            (ENTRY_ACTION,),
        ).fetchall()
    ]
    try:
        pe_entries = conn.execute(
            "SELECT user_id, anon_id, channel, payload_json AS metadata_json, created_at "
            "FROM product_events WHERE event_name IN ('app_entry', 'landing_view') "
            "AND (user_id IS NOT NULL OR anon_id IS NOT NULL) ORDER BY created_at ASC"
        ).fetchall()
        for row in pe_entries:
            item = dict(row)
            uid = item.pop("user_id", None)
            aid = item.pop("anon_id", None)
            actor = str(uid) if uid else (f"anon:{aid}" if aid else None)
            if actor:
                item["actor_id"] = actor
                entries.append(item)
    except Exception:
        pass
    activity: list[dict] = []
    activity.extend(
        dict(row)
        for row in conn.execute(
            "SELECT actor_id AS user_id, created_at, 0 AS is_record FROM audit_logs "
            "WHERE action LIKE 'product_event_%' AND created_at >= ?",
            (cutoff_iso,),
        ).fetchall()
    )
    try:
        pe_activity = conn.execute(
            "SELECT user_id, anon_id, created_at "
            "FROM product_events WHERE (user_id IS NOT NULL OR anon_id IS NOT NULL) AND created_at >= ?",
            (cutoff_iso,),
        ).fetchall()
        for row in pe_activity:
            actor = str(row["user_id"]) if row["user_id"] else (f"anon:{row['anon_id']}" if row["anon_id"] else None)
            if actor:
                activity.append({"user_id": actor, "created_at": row["created_at"], "is_record": 0})
    except Exception:
        pass
    for table in ("emotion_diaries", "checkins", "emotion_thermometer", "assessment_results"):
        activity.extend(
            dict(row)
            for row in conn.execute(
                f"SELECT user_id, created_at FROM {table} WHERE created_at >= ?",
                (cutoff_iso,),
            ).fetchall()
        )
    product_events = [
        dict(row)
        for row in conn.execute(
            "SELECT actor_id, action, metadata_json, created_at FROM audit_logs "
            "WHERE action IN (?, ?, ?, ?) AND created_at >= ?",
            (
                QUICK_STARTED_ACTION,
                QUICK_COMPLETED_ACTION,
                WEEKLY_VIEWED_ACTION,
                PAYWALL_SHOWN_ACTION,
                cutoff_iso,
            ),
        ).fetchall()
    ]
    try:
        placeholders = ", ".join("?" for _ in FUNNEL_EVENT_NAMES)
        pe_rows = conn.execute(
            f"SELECT user_id, anon_id, event_name, channel, "
            f"payload_json AS metadata_json, created_at "
            f"FROM product_events WHERE (user_id IS NOT NULL OR anon_id IS NOT NULL) "
            f"AND event_name IN ({placeholders}) AND created_at >= ?",
            (*FUNNEL_EVENT_NAMES, cutoff_iso),
        ).fetchall()
        for row in pe_rows:
            item = dict(row)
            uid = item.pop("user_id", None)
            aid = item.pop("anon_id", None)
            actor = str(uid) if uid else (f"anon:{aid}" if aid else None)
            if not actor:
                continue
            item["actor_id"] = actor
            item["action"] = f"product_event_{item.pop('event_name')}"
            product_events.append(item)
    except Exception:
        pass
    practice_rows = [
        dict(row)
        for row in conn.execute(
            """
            SELECT c.user_id, c.completed, c.emotion_before, c.emotion_after, c.created_at,
                   before_t.intensity_level AS before_thermometer_level,
                   after_t.intensity_level AS after_thermometer_level
            FROM checkins c
            LEFT JOIN emotion_thermometer before_t
              ON before_t.id = c.before_thermometer_id AND before_t.user_id = c.user_id
            LEFT JOIN emotion_thermometer after_t
              ON after_t.id = c.after_thermometer_id AND after_t.user_id = c.user_id
            WHERE c.completed = 1 AND c.created_at >= ?
            """,
            (cutoff_iso,),
        ).fetchall()
    ]
    orders = []
    if (get_latest_explicit_migration_version(conn) or "") >= "2026_11_08_079":
        orders = [
            dict(row)
            for row in conn.execute(
                "SELECT user_id, status, amount_fen, created_at, paid_at, delivered_at "
                "FROM orders WHERE created_at >= ?",
                (cutoff_iso,),
            ).fetchall()
        ]
    return {
        "entries": entries,
        "activity": activity,
        "product_events": product_events,
        "practice_rows": practice_rows,
        "orders": orders,
    }


def main(argv: list[str] | None = None) -> int:
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    parser = argparse.ArgumentParser(description="E4 商业化六大指标离线汇总（只出汇总数）")
    parser.add_argument("--since", required=True, help="起始日期 YYYY-MM-DD（北京时间）")
    parser.add_argument("--exclude", help="排除名单文件，每行一个 user_id")
    args = parser.parse_args(argv)

    cutoff = since_cutoff_utc(args.since)
    excluded = read_exclude(args.exclude)
    with get_connection() as conn:
        inputs = load_inputs(conn, cutoff)
    summary = build_metrics_summary(**inputs, since=args.since, excluded=excluded)
    print(json.dumps(summary, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
