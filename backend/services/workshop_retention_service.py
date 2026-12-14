"""Internal workshop research: current explicit grants, fixed cells, no personal rows."""

from collections import Counter
from datetime import datetime, timedelta, timezone
from itertools import groupby
import json
from operator import itemgetter

from database import get_connection
from services.participant_safeguard_service import _current_guardian_decision, _guardian_link
from services.privacy_request_service import authorized_research_user_ids
from services.product_events_service import ALLOWED_METADATA_VALUES
from services.research_access_service import participant_scope_clause


# Kept in parity with scripts/commercial_metrics_summary by a test. Runtime
# services cannot import scripts, and the cutoff is not caller-configurable.
MIN_PRIVACY_CELL_N = 5
_WORKSHOPS = sorted(ALLOWED_METADATA_VALUES["workshop_key"])
_TIERS = ("l1", "l2", "l3")
_BEIJING = timezone(timedelta(hours=8))
_BATCH = 300


def _eligible_batches(conn, actor):
    """Resolve grants and formal assignments *before* reading either source."""
    scope, args = participant_scope_clause(actor, "u.id", assigned_only=True)
    authorized = sorted(authorized_research_user_ids(conn))
    for offset in range(0, len(authorized), _BATCH):
        batch = authorized[offset:offset + _BATCH]
        marks = ", ".join("?" for _ in batch)
        rows = conn.execute(
            f"""SELECT u.id AS user_id, u.role, u.age_band, g.guardian_user_id,
                       g.guardian_consent_status, g.guardian_consent_record_id
                FROM users u LEFT JOIN participant_minor_safeguards g
                  ON g.user_id = u.id AND g.age_band = 'under_14'
                  AND g.status = 'active' AND g.child_assent_status = 'assented'
                  AND g.guardian_consent_status = 'active'
                WHERE u.id IN ({marks}) AND ({scope}) AND u.status = 'active'
                  AND (u.role = 'parent' OR (u.role = 'student'
                       AND (u.age_band = '14_or_over' OR
                            (u.age_band = 'under_14' AND g.guardian_user_id IS NOT NULL))))
                  AND NOT EXISTS (SELECT 1 FROM privacy_requests p
                      WHERE p.user_id = u.id AND p.request_type = 'delete_my_data'
                        AND p.status NOT IN ('cancelled', 'rejected'))
                  AND NOT EXISTS (SELECT 1 FROM privacy_self_delete_requests d
                      WHERE d.user_id = u.id AND d.status <> 'cancelled')""",
            [*batch, *args],
        ).fetchall()
        eligible = set()
        for row in rows:
            uid = row["user_id"]
            if uid not in batch:
                continue
            if row["role"] == "student" and row["age_band"] == "under_14":
                # Check live link and decision evidence even with the development
                # safeguards switch off. Do not run migrations on this read path.
                link = _guardian_link(conn, row["guardian_user_id"], uid)
                if not _current_guardian_decision(conn, dict(row), link):
                    continue
            eligible.add(uid)
        if eligible:
            yield eligible


def _object(raw):
    try:
        value = json.loads(raw)
    except (ValueError, TypeError, RecursionError):
        return {}
    return value if isinstance(value, dict) else {}


def _timeline(rows, now):
    for row in rows:
        try:
            stamp = datetime.fromisoformat(row["created_at"].replace("Z", "+00:00"))
            if not stamp.tzinfo or stamp > now:
                continue
            stamp = stamp.astimezone(_BEIJING)
        except (AttributeError, TypeError, ValueError, OverflowError):
            continue
        payload = _object(row["payload_json"])
        if payload.get("is_logged_in", True) is not True:
            continue
        if row["event_name"] == "app_entry":
            yield stamp, "", ""
        elif row["event_name"] == "workshop_step_completed":
            key, tier = payload.get("workshop_key"), payload.get("tier")
            if key in _WORKSHOPS and tier in _TIERS:
                yield stamp, key, tier


def _count_participant(rows, now, stages, retention):
    """One user, one first completion, no chains across workshops or timestamp ties."""
    first_day = None
    returned = False
    last = {}
    for stamp, key, tier in sorted(_timeline(rows, now)):
        day = stamp.date()
        if first_day is not None and 1 <= (day - first_day).days <= 7:
            returned = True
        if not key:
            continue
        if first_day is None:
            first_day = day
        depth, previous = last.get(key, (0, None))
        if depth < len(_TIERS) and tier == _TIERS[depth] and (not previous or stamp > previous):
            last[key] = (depth + 1, stamp)
            stages[key, tier] += 1
    # D7 is a whole local calendar day; only midnight on D8 closes the window.
    if first_day is not None and (now.date() - first_day).days > 7:
        retention["eligible"] += 1
        retention["returned"] += int(returned)


def _count_batch(conn, users, now, stages, retention, snapshots):
    marks = ", ".join("?" for _ in users)
    # merge_anon_events can fill user_id retrospectively, retaining anon_id.
    # Neither that identity nor a client-supplied login flag proves a signed-in
    # event. Omit ambiguous dual-ID rows rather than attributing guest history.
    rows = conn.execute(
        f"""SELECT user_id, event_name, payload_json, created_at FROM product_events
            WHERE user_id IN ({marks}) AND (anon_id IS NULL OR anon_id = '')
              AND event_name IN ('workshop_step_completed', 'app_entry')
            ORDER BY user_id""", sorted(users),
    )
    for uid, events in groupby(rows, key=itemgetter("user_id")):
        if uid in users:
            _count_participant(events, now, stages, retention)
    # Never pull unrelated notes, free text, or dates from the state document.
    for row in conn.execute(
        f"""SELECT user_id, CASE WHEN JSON_VALID(state_json)
            THEN JSON_EXTRACT(state_json, '$.workshop_mastery') END AS mastery
            FROM perfectionism_states WHERE user_id IN ({marks})""", sorted(users),
    ):
        if row["user_id"] not in users:
            continue
        mastery = _object(row["mastery"])
        for key in _WORKSHOPS:
            item = mastery.get(key)
            if not isinstance(item, dict):
                continue
            for tier in _TIERS:
                count = item.get(tier)
                if type(count) is int and count > 0:
                    snapshots[key, tier] += 1


def _suppress(*counts):
    # Nested distinct-user counts: subtracting adjacent stages would otherwise
    # expose a small nonempty dropout cell, even when both stages exceed k.
    return any(n < MIN_PRIVACY_CELL_N for n in counts) or any(
        0 < a - b < MIN_PRIVACY_CELL_N for a, b in zip(counts, counts[1:])
    )


def _funnel(key, stages):
    l1, l2, l3 = (stages[key, tier] for tier in _TIERS)
    hidden = _suppress(l1, l2, l3)
    return {
        "workshop_key": key, "suppressed": hidden,
        "l1_users": None if hidden else l1,
        "l2_users": None if hidden else l2,
        "l3_users": None if hidden else l3,
        "l1_to_l2_rate": None if hidden else round(l2 / l1, 6),
        "l2_to_l3_rate": None if hidden else round(l3 / l2, 6),
    }


def _snapshot_cell(n):
    return {"suppressed": n < MIN_PRIVACY_CELL_N, "users": n if n >= MIN_PRIVACY_CELL_N else None}


def workshop_retention(actor):
    """No totals across overlapping workshops, date slices or caller-defined filters."""
    now = datetime.now(_BEIJING)
    stages, retention, snapshots = Counter(), Counter(), Counter()
    with get_connection() as conn:
        for users in _eligible_batches(conn, actor):
            _count_batch(conn, users, now, stages, retention, snapshots)
    eligible, returned = retention["eligible"], retention["returned"]
    hidden = _suppress(eligible, returned)
    return {
        "privacy_min_n": MIN_PRIVACY_CELL_N,
        "event_source": "product_events",
        "d7_return_within_7d": {
            "definition": "北京时间首次有效工坊完成后第1至7日内再次进入或完成工坊步骤，仅计完整观察至第7日结束的参与者。",
            "suppressed": hidden,
            "denominator": None if hidden else eligible,
            "numerator": None if hidden else returned,
            "rate": None if hidden else round(returned / eligible, 6),
        },
        "workshop_funnel": [_funnel(key, stages) for key in _WORKSHOPS],
        "mastery_snapshot_summary": {
            "source": "workshop_mastery",
            "definition": "独立累计快照，各工坊对应阶段计数大于零的去重人数，不用于计算留存或转化。",
            "by_workshop": [
                {"workshop_key": key, **{t: _snapshot_cell(snapshots[key, t]) for t in _TIERS}}
                for key in _WORKSHOPS
            ],
        },
    }
