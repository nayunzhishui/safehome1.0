"""Group-level emotion summaries and emotion networks from consented adult diaries.

Researchers get aggregates only: no raw text, no participant identifiers and no
individual metrics. Groups smaller than ``MINIMUM_PARTICIPANTS`` return nothing,
and any category, link or week backed by fewer than the cell threshold is merged
away before the payload is built.
"""

from __future__ import annotations

from collections import Counter, defaultdict
from datetime import datetime, timedelta, timezone
from dataclasses import dataclass, field

from services.diary_aggregate_fields import UNCERTAIN_CHILD_EMOTIONS, diary_intensity, scene_labels
from services.emotion_vocabulary_service import EmotionVocabulary, load_emotion_vocabulary
from services.group_network_analysis_service import (
    _adjacency,
    _average_clustering,
    _component_sizes,
    _degree_centralization,
)


WINDOW_OPTIONS = (30, 90, 180, 365)
DEFAULT_WINDOW_DAYS = 90
MINIMUM_PARTICIPANTS = 10
MINIMUM_CELL_PARTICIPANTS = 3
MINIMUM_WEEK_PARTICIPANTS = 5
MAX_LABELS = 10
MAX_LINKS = 12
MAX_PAIRS = 8
MAX_CENTRAL = 3
# Weeks are cut on Beijing time so they match what participants and staff see.
LOCAL_OFFSET = timedelta(hours=8)
INTENSITY_BANDS = (
    ("low", "较低（0–3）", 0, 3),
    ("middle", "中等（4–6）", 4, 6),
    ("high", "较高（7–10）", 7, 10),
)
BOUNDARY_NOTICE = (
    "群体层面的描述性统计：只含明确同意研究使用的成人参与者，不含原文和个人结果；"
    "按日记入库时间选取记录、按北京时间分周，补传记录可能跨周。"
    "情绪标签可由系统根据练习后的紧绷分自动生成，不全是本人自选。"
    "强度范围为 0–10 分，小程序首页练习写入日记时最低记 1 分。"
    "图表中的平均强度按日记条数汇总，周均变化也可能来自记录人群变化。"
    "亲子情绪均来自成人记录；共同出现不代表因果，不用于推断个人、评价家庭关系或诊断。"
)
CONSENT_RULE = "仅纳入本人明确同意研究使用的家长或成人账号。按事件版本核对两类研究授权，任一最新拒绝或来源未核实均排除。"
# Match the research export rule in privacy_request_service. Only one row per
# subject joins the diary even if both consent types are present. A later
# withdrawal must win even when clocks disagree; tied ambiguous events fail closed.
CONSENTED_DIARY_OWNERS = """
    SELECT latest.owner_id
    FROM (
        SELECT COALESCE(NULLIF(subject_id, ''), user_id) AS owner_id,
               consent_type, MAX(event_version) AS last_version
        FROM consent_records
        WHERE consent_type IN ('anonymous_research', 'research_authorization')
          AND COALESCE(source, '') <> 'embedded_parent_assessment'
        GROUP BY COALESCE(NULLIF(subject_id, ''), user_id), consent_type
    ) latest
    JOIN consent_records c
      ON COALESCE(NULLIF(c.subject_id, ''), c.user_id) = latest.owner_id
     AND c.consent_type = latest.consent_type
     AND c.event_version = latest.last_version
     AND COALESCE(c.source, '') <> 'embedded_parent_assessment'
    GROUP BY latest.owner_id
    HAVING MIN(CASE WHEN c.subject_id = latest.owner_id AND c.actor_id = c.subject_id
                     AND c.source = 'participant_self' AND c.event_type = 'self_agreed'
                     AND c.agreed = 1 AND c.revoked_at IS NULL
                    THEN 1 ELSE 0 END) = 1
"""


def normalize_window(value) -> int:
    try:
        days = int(value)
    except (TypeError, ValueError):
        return DEFAULT_WINDOW_DAYS
    return days if days in WINDOW_OPTIONS else DEFAULT_WINDOW_DAYS


def _parse_time(value) -> datetime | None:
    try:
        parsed = datetime.fromisoformat(str(value))
    except (TypeError, ValueError):
        return None
    return parsed.astimezone(timezone.utc) if parsed.tzinfo else parsed.replace(tzinfo=timezone.utc)


def _usable_record(row, vocabulary: EmotionVocabulary, labels: dict[str, str], created_at: datetime) -> dict | None:
    """Emotions are counted by category; the main (first) one carries the intensity."""

    scene = str(row["scene"] or "").strip()
    emotions = vocabulary.labels(row["parent_emotion"], "parent")
    emotion = emotions[0] if emotions else ""
    intensity = diary_intensity(row["parent_emotion_intensity"])
    if not scene or not emotion or intensity is None:
        return None
    child_emotion = vocabulary.primary_label(row["child_emotion"], "child")
    child_intensity = diary_intensity(row["child_emotion_intensity"])
    return {
        "user": str(row["user_id"]),
        "scene": labels.get(scene, "其他未分类场景"),
        "emotion": emotion,
        "emotions": emotions,
        "intensity": intensity,
        "child_emotion": "" if child_emotion in UNCERTAIN_CHILD_EMOTIONS else child_emotion,
        "child_intensity": child_intensity,
        "created_at": created_at,
    }


@dataclass(slots=True)
class _Cell:
    count: int = 0
    total: int = 0
    people: set[str] = field(default_factory=set)

    def add(self, user: str, value: int) -> None:
        self.count += 1
        self.total += value
        self.people.add(user)

    def mean(self) -> float:
        return round(self.total / self.count, 1)


class _Window:
    """Summarize rows on arrival rather than retaining a second diary collection.

    Only preclassified labels reach the cells. A missing child rating is not a
    zero, and the support set for a pair differs from the set with a rating.
    All IDs stay inside this request for distinct-person counts.
    """

    def __init__(self, midpoint: datetime | None = None):
        self.midpoint = midpoint
        self.count = 0
        self.person_counts = defaultdict(int)
        self.person_totals = defaultdict(int)
        self.by_emotion = defaultdict(_Cell)
        self.by_scene = defaultdict(_Cell)
        self.by_week = defaultdict(_Cell)
        self.week_start = {}
        self.by_intensity = [_Cell() for _ in range(11)]
        self.by_scene_emotion = defaultdict(_Cell)
        self.paired = defaultdict(_Cell)
        self.rated = defaultdict(_Cell)
        self.earlier = defaultdict(set)
        self.later = defaultdict(set)

    def add(self, record: dict) -> None:
        user, value, stamp = record["user"], record["intensity"], record["created_at"]
        emotion, scene = record["emotion"], record.get("scene")
        self.count += 1
        self.person_counts[user] += 1
        self.person_totals[user] += value
        self.by_emotion[emotion].add(user, value)
        self.by_intensity[value].add(user, value)
        if scene:
            self.by_scene[scene].add(user, value)
            self.by_scene_emotion[scene, emotion].add(user, value)
        local_day = (stamp + LOCAL_OFFSET).date()
        if local_day not in self.week_start:
            self.week_start[local_day] = local_day - timedelta(days=local_day.weekday())
        self.by_week[self.week_start[local_day]].add(user, value)
        if record["child_emotion"]:
            pair = (emotion, record["child_emotion"])
            self.paired[pair].add(user, value)
            if record["child_intensity"] is not None:
                self.rated[pair].add(user, record["child_intensity"])
        period = self.earlier if self.midpoint and stamp < self.midpoint else self.later
        period[user].update(record.get("emotions") or [emotion])

    @classmethod
    def collect(cls, records, midpoint: datetime | None = None):
        if isinstance(records, cls):
            return records
        result = cls(midpoint)
        for record in records:
            result.add(record)
        return result

    def median(self) -> float | int:
        # The eleven integer levels give exact ranks without sorting the diaries.
        def at(index: int) -> int:
            for value, cell in enumerate(self.by_intensity):
                index -= cell.count
                if index < 0:
                    return value
            raise ValueError("No intensity at rank")

        middle = self.count // 2
        return at(middle) if self.count % 2 else (at(middle - 1) + at(middle)) / 2


def _category_rows(groups, total: int, participant_total: int) -> tuple[list[dict], dict]:
    rows = []
    hidden_categories = hidden_records = 0
    for label, cell in groups.items():
        participants = len(cell.people)
        if participants < MINIMUM_CELL_PARTICIPANTS:
            hidden_categories += 1
            hidden_records += cell.count
            continue
        rows.append({
            "label": label,
            "record_count": cell.count,
            "participant_count": participants,
            "record_share": round(cell.count / total, 3),
            "participant_share": round(participants / participant_total, 3),
            "average_intensity": cell.mean(),
        })
    rows.sort(key=lambda item: (-item["participant_count"], -item["record_count"], item["label"]))
    return rows[:MAX_LABELS], {
        "hidden_category_count": hidden_categories,
        "hidden_record_count": hidden_records,
        "omitted_category_count": max(0, len(rows) - MAX_LABELS),
    }


def _intensity_bands(records) -> list[dict]:
    window = _Window.collect(records)
    bands = []
    for key, label, low, high in INTENSITY_BANDS:
        cells = window.by_intensity[low:high + 1]
        count = sum(cell.count for cell in cells)
        # Only merge distinct support for small cells. A full-sized cell is
        # already sufficient. Omitting one band would reveal it by subtraction.
        if count and all(len(cell.people) < MINIMUM_CELL_PARTICIPANTS for cell in cells):
            if len(set().union(*(cell.people for cell in cells))) < MINIMUM_CELL_PARTICIPANTS:
                return []
        bands.append({"key": key, "label": label, "record_count": count, "record_share": round(count / window.count, 3)})
    return bands


def _weekly_trend(window: _Window) -> dict:
    items = []
    suppressed = 0
    for week_start, cell in sorted(window.by_week.items()):
        participants = len(cell.people)
        if participants < MINIMUM_WEEK_PARTICIPANTS:
            suppressed += 1
            continue
        items.append({
            "week_start": week_start.isoformat(),
            "participant_count": participants,
            "record_count": cell.count,
            "average_intensity": cell.mean(),
        })
    return {
        "method": "beijing_calendar_weeks",
        "minimum_week_participants": MINIMUM_WEEK_PARTICIPANTS,
        "items": items,
        "suppressed_week_count": suppressed,
    }


def _parent_child_pairs(records) -> dict:
    window = _Window.collect(records)
    parent_totals = Counter()
    for (emotion, _), cell in window.paired.items():
        parent_totals[emotion] += cell.count
    rows = []
    hidden = 0
    for (emotion, child_emotion), cell in window.paired.items():
        participants = len(cell.people)
        if participants < MINIMUM_CELL_PARTICIPANTS:
            hidden += 1
            continue
        rated = window.rated.get((emotion, child_emotion))
        child_mean = rated.mean() if rated and len(rated.people) >= MINIMUM_CELL_PARTICIPANTS else None
        rows.append({
            "parent_emotion": emotion,
            "child_emotion": child_emotion,
            "record_count": cell.count,
            "participant_count": participants,
            "share_of_parent_emotion": round(cell.count / parent_totals[emotion], 3),
            "average_parent_intensity": cell.mean(),
            "average_child_intensity": child_mean,
        })
    rows.sort(key=lambda item: (-item["participant_count"], -item["record_count"], item["parent_emotion"], item["child_emotion"]))
    return {
        "method": "parent_child_emotion_cooccurrence",
        "paired_record_count": sum(parent_totals.values()),
        "pairs": rows[:MAX_PAIRS],
        "hidden_pair_count": hidden,
        "causal_interpretation_allowed": False,
    }


def _scene_emotion_links(window: _Window) -> dict:
    links = []
    hidden = 0
    for (scene, emotion), cell in window.by_scene_emotion.items():
        participants = len(cell.people)
        if participants < MINIMUM_CELL_PARTICIPANTS:
            hidden += 1
            continue
        share_in_scene = cell.count / window.by_scene[scene].count
        share_overall = window.by_emotion[emotion].count / window.count
        links.append({
            "scene": scene,
            "emotion": emotion,
            "record_count": cell.count,
            "participant_count": participants,
            "share_in_scene": round(share_in_scene, 3),
            "share_overall": round(share_overall, 3),
            "lift": round(share_in_scene / share_overall, 2),
            "average_intensity": cell.mean(),
        })
    links.sort(key=lambda item: (-item["participant_count"], -item["lift"], item["scene"], item["emotion"]))
    return {
        "method": "scene_emotion_cooccurrence",
        "links": links[:MAX_LINKS],
        "hidden_link_count": hidden,
        "omitted_link_count": max(0, len(links) - MAX_LINKS),
    }


def _pair_weights(emotion_sets: dict[str, set[str]], nodes: set[str]) -> Counter[tuple[str, str]]:
    weights: Counter[tuple[str, str]] = Counter()
    for emotions in emotion_sets.values():
        ordered = sorted(emotions & nodes)
        for index, first in enumerate(ordered):
            for second in ordered[index + 1:]:
                weights[(first, second)] += 1
    return weights


def _emotion_network(records, window_start: datetime, window_days: int) -> dict:
    """Each person contributes at most once per link within a given period."""
    midpoint = window_start + timedelta(days=window_days / 2)
    window = _Window.collect(records, midpoint)
    emotion_sets = {}
    for user in window.person_counts:
        first, second = window.earlier.get(user), window.later.get(user)
        emotion_sets[user] = first | second if first and second else first or second
    node_support = Counter(emotion for emotions in emotion_sets.values() for emotion in emotions)
    nodes = {emotion for emotion, support in node_support.items() if support >= MINIMUM_CELL_PARTICIPANTS}
    weights = _pair_weights(emotion_sets, nodes)
    edges = [
        {"source": first, "target": second, "weight": weight}
        for (first, second), weight in weights.items()
        if weight >= MINIMUM_CELL_PARTICIPANTS
    ]
    edges.sort(key=lambda item: (-item["weight"], item["source"], item["target"]))
    node_count = len(nodes)
    edge_count = len(edges)
    graph = _adjacency(nodes, edges)
    strength = Counter()
    for edge in edges:
        strength[edge["source"]] += edge["weight"]
        strength[edge["target"]] += edge["weight"]
    central = [
        {"emotion": emotion, "linked_emotion_count": len(graph[emotion]), "link_strength": strength[emotion]}
        for emotion in sorted(nodes, key=lambda label: (-strength[label], -len(graph[label]), label))
        if strength[emotion]
    ][:MAX_CENTRAL]

    earlier = _pair_weights(window.earlier, nodes)
    later = _pair_weights(window.later, nodes)
    persistent = sum(
        1 for edge in edges
        if earlier[(edge["source"], edge["target"])] >= MINIMUM_CELL_PARTICIPANTS
        and later[(edge["source"], edge["target"])] >= MINIMUM_CELL_PARTICIPANTS
    )

    return {
        "method": "participant_level_emotion_cooccurrence",
        "node_definition": "情绪名称；至少 3 位参与者在窗口内记录过。",
        "edge_definition": "同一参与者在窗口内记录过这两种情绪；至少 3 位参与者如此才显示。",
        "node_count": node_count,
        "edge_count": edge_count,
        "hidden_node_count": len(node_support) - node_count,
        "density": round(2 * edge_count / (node_count * (node_count - 1)), 3) if node_count > 1 else 0.0,
        "average_clustering": _average_clustering(graph) if node_count else 0.0,
        "degree_centralization": _degree_centralization(graph) if node_count else 0.0,
        "component_count": len(_component_sizes(nodes, edges, MINIMUM_CELL_PARTICIPANTS)) if node_count else 0,
        "central_emotions": central,
        "strongest_links": [
            {"emotion_a": edge["source"], "emotion_b": edge["target"], "participant_count": edge["weight"]}
            for edge in edges[:5]
        ],
        "persistence": {
            "method": "earlier_half_vs_later_half",
            "persistent_link_count": persistent,
            "link_count": edge_count,
            "persistence_rate": round(persistent / edge_count, 3) if edge_count else None,
        },
        "individual_metrics": False,
    }


def _summary_text(window: _Window, emotions: list[dict], network: dict, window_days: int) -> str:
    # Keep the established participant-balanced comparison without exporting individual means.
    counts = window.person_counts
    balanced = sum(window.person_totals[user] / count for user, count in counts.items()) / len(counts)
    parts = [
        f"近 {window_days} 天，{len(counts)} 位参与者留下 {window.count} 条可用日记。",
        f"先算每人的平均强度，再按人等权汇总，均值为 {balanced:.1f} 分。",
    ]
    if emotions:
        top = emotions[0]
        parts.append(f"{top['participant_count']} 人的日记中出现过“{top['label']}”这一主要情绪标签。")
    if network["strongest_links"]:
        link = network["strongest_links"][0]
        parts.append(
            f"{link['participant_count']} 人的日记中同时出现过“{link['emotion_a']}”和“{link['emotion_b']}”，"
            "不一定在同一条日记中。"
        )
    return "".join(parts)


def build_group_insights(
    conn,
    *,
    window_days: int,
    scope_clause: str,
    scope_params: list,
    scope_label: str,
    now: datetime | None = None,
) -> dict:
    current = now or datetime.now(timezone.utc)
    current = current.astimezone(timezone.utc) if current.tzinfo else current.replace(tzinfo=timezone.utc)
    window_days = normalize_window(window_days)
    window_start = current - timedelta(days=window_days)
    vocabulary = load_emotion_vocabulary()
    labels = scene_labels()
    # ISO strings may use differing offsets. Bound the date scan, then apply
    # exact instants in UTC, including the start and excluding future records.
    rows = conn.execute(
        f"""
        SELECT d.user_id, d.scene, d.parent_emotion, d.parent_emotion_intensity,
               d.child_emotion, d.child_emotion_intensity, d.created_at
        FROM emotion_diaries d
        JOIN users u ON u.id = d.user_id
        JOIN ({CONSENTED_DIARY_OWNERS}) eligible ON eligible.owner_id = d.user_id
        WHERE d.created_at >= ? AND d.created_at < ?
          AND u.role IN ('parent', 'adult')
          AND COALESCE(u.status, 'active') != 'deleted'
          AND ({scope_clause})
        """,
        ((window_start.date() - timedelta(days=1)).isoformat(),
         (current.date() + timedelta(days=2)).isoformat(), *scope_params),
    )
    window = _Window(window_start + timedelta(days=window_days / 2))
    record_count = 0
    for row in rows:
        created_at = _parse_time(row["created_at"])
        if created_at is None or not window_start <= created_at <= current:
            continue
        record_count += 1
        record = _usable_record(row, vocabulary, labels, created_at)
        if record is not None:
            window.add(record)
    participants = len(window.person_counts)
    base = {
        "schema": "safehome.research-group-insights.v1",
        "generated_at": current.isoformat(),
        "window_days": window_days,
        "window_options": list(WINDOW_OPTIONS),
        "scope": scope_label,
        "data_mode": "consented_production_diaries",
        "thresholds": {
            "minimum_participants": MINIMUM_PARTICIPANTS,
            "minimum_cell_participants": MINIMUM_CELL_PARTICIPANTS,
            "minimum_week_participants": MINIMUM_WEEK_PARTICIPANTS,
        },
        "consent_rule": CONSENT_RULE,
        "raw_text_included": False,
        "individual_results_included": False,
        "boundary_notice": BOUNDARY_NOTICE,
    }
    if participants < MINIMUM_PARTICIPANTS:
        return {
            **base,
            "availability": "suppressed",
            "participant_count": None,
            "participant_count_band": f"少于 {MINIMUM_PARTICIPANTS} 人",
            "reason": (
                f"近 {window_days} 天有可用记录、且同意研究使用的成人参与者少于 {MINIMUM_PARTICIPANTS} 人，"
                "为保护个人信息不展示群体结果。可以放宽时间范围，或等更多参与者同意后再看。"
            ),
        }

    emotions, emotion_hidden = _category_rows(window.by_emotion, window.count, participants)
    scenes, scene_hidden = _category_rows(window.by_scene, window.count, participants)
    network = _emotion_network(window, window_start, window_days)
    return {
        **base,
        "availability": "available",
        "participant_count": participants,
        "participant_count_band": None,
        "record_count": record_count,
        "usable_record_count": window.count,
        "excluded_record_count": record_count - window.count,
        "summary_text": _summary_text(window, emotions, network, window_days),
        "affect": {
            "method": "self_recorded_emotion_labels",
            "average_intensity": round(sum(window.person_totals.values()) / window.count, 1),
            "median_intensity": window.median(),
            "intensity_bands": _intensity_bands(window),
            "emotions": emotions,
            "emotion_hidden": emotion_hidden,
            "scenes": scenes,
            "scene_hidden": scene_hidden,
            "weekly_trend": _weekly_trend(window),
            "parent_child": _parent_child_pairs(window),
        },
        "network": {
            "scene_emotion": _scene_emotion_links(window),
            "emotion_cooccurrence": network,
        },
    }
