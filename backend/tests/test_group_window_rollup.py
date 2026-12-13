"""Synthetic, one-pass input for the group workbench. SQL eligibility has separate coverage."""

from datetime import timedelta
from statistics import median

from test_group_insights_population import NOW, _group, sample


class DiaryStream:
    def __init__(self, levels):
        self.levels = levels
        self.queries = 0

    def execute(self, sql, params):
        self.queries += 1
        assert self.queries == 1
        for index, value in enumerate(self.levels):
            yield {
                "user_id": f"synthetic-{index % 13}",
                "created_at": (NOW - timedelta(days=index % 29)).isoformat(),
                "scene": "未登记文本",
                "parent_emotion": "着急、平静",
                "parent_emotion_intensity": value,
                "child_emotion": "委屈",
                "child_emotion_intensity": value if index % 2 else None,
            }


def test_order_statistics_are_exact_for_ties_even_odd_and_skewed_input(sample):
    _, _, service = sample
    for levels in ([0] * 13, [10] * 11, [0] * 7 + [7] * 7, [3] * 12 + [10],
                   [i % 11 for i in range(3301)]):
        stream = DiaryStream(levels)
        summary = _group(stream, service)
        assert stream.queries == 1
        assert summary["participant_count"] == min(13, len(levels))
        assert summary["usable_record_count"] == len(levels)
        assert summary["affect"]["median_intensity"] == median(levels)
        assert summary["affect"]["average_intensity"] == round(sum(levels) / len(levels), 1)
        assert summary["affect"]["scenes"][0]["label"] == "其他未分类场景"


def test_repeated_contributions_have_distinct_denominators(sample):
    _, _, service = sample
    levels = [0, 2, 4, 6, 9, 10] * 130
    summary = _group(DiaryStream(levels), service)
    affect = summary["affect"]
    assert [cell["record_count"] for cell in affect["intensity_bands"]] == [260, 260, 260]
    pair = affect["parent_child"]["pairs"][0]
    assert pair["participant_count"] == 13 and pair["record_count"] == len(levels)
    assert pair["average_child_intensity"] == round(sum(levels[1::2]) / len(levels[1::2]), 1)
    cooccurrence = summary["network"]["emotion_cooccurrence"]
    assert cooccurrence["strongest_links"][0]["participant_count"] == 13
    assert cooccurrence["persistence"]["persistent_link_count"] == 1
    assert summary["network"]["scene_emotion"]["links"][0]["lift"] == 1.0
