"""Reporting units, missing data and distinct-contributor thresholds."""
from datetime import timedelta

from test_group_insights_population import NOW, _group, _person, sample


def _record(user, intensity=5, *, child=None, age=1):
    return {
        "user": str(user), "intensity": intensity, "emotion": "A", "emotions": ["A", "B"],
        "child_emotion": "C", "child_intensity": child, "created_at": NOW - timedelta(days=age),
    }


def test_sparse_intensity_cells_are_not_recoverable_by_subtraction(sample):
    _, _, service = sample
    records = [_record(i, 4) for i in range(10)] + [_record(0, 9)] * 12
    assert service._intensity_bands(records) == []
    records.extend([_record(1, 10), _record(2, 8)])
    bands = service._intensity_bands(records)
    assert {item["key"]: item["record_count"] for item in bands} == {"low": 0, "middle": 10, "high": 14}


def test_child_intensity_counts_only_distinct_nonmissing_contributors(sample):
    _, _, service = sample
    records = [_record(i) for i in range(10)] + [_record(0, child=9)] * 3
    pair = service._parent_child_pairs(records)["pairs"][0]
    assert pair["participant_count"] == 10 and pair["average_parent_intensity"] == 5
    assert pair["average_child_intensity"] is None
    records.extend([_record(1, child=3), _record(2, child=0)])
    assert service._parent_child_pairs(records)["pairs"][0]["average_child_intensity"] == 6


def test_persistent_links_require_distinct_support_in_each_half(sample):
    _, _, service = sample
    records = [_record(i, age=20) for i in range(10)] + [_record(0, age=2)] * 8
    start = NOW - timedelta(days=30)
    first = service._emotion_network(records, start, 30)
    assert first["strongest_links"][0]["participant_count"] == 10
    assert first["persistence"]["persistent_link_count"] == 0
    records.extend([_record(1, age=3), _record(2, age=15)])
    second = service._emotion_network(records, start, 30)
    assert second["persistence"]["persistent_link_count"] == 1
    assert second["persistence"]["persistence_rate"] == 1


def test_person_balanced_summary_and_invalid_intensity_handling(sample):
    _, conn, service = sample
    for index in range(10):
        _person(conn, index, intensity=2)
    for index in range(10):
        conn.execute(
            """INSERT INTO emotion_diaries (id, user_id, scene, event_description, parent_emotion,
                   parent_emotion_intensity, created_at, updated_at)
               VALUES (?, 'synthetic-group-0', '亲子沟通', 'private-entry', '着急', 10, ?, ?)""",
            (f"synthetic-extra-{index}", NOW.isoformat(), NOW.isoformat()),
        )
    _person(conn, 10, intensity=6.8)
    result = _group(conn, service)
    assert result["record_count"] == 21 and result["excluded_record_count"] == 1
    assert result["participant_count"] == 10 and result["usable_record_count"] == 20
    assert result["affect"]["average_intensity"] == 6
    assert "2.7" in result["summary_text"] and "等权" in result["summary_text"]
    assert "0–10" in result["boundary_notice"]
