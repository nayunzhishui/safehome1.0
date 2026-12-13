"""Describe actual measurement and time origins without using free text for attribution."""

from datetime import timedelta

from test_group_insights_population import NOW, _group, _person, sample


def test_window_follows_ingestion_not_event_date_and_does_not_assume_label_source(sample):
    _, conn, service = sample
    for index in range(10):
        _person(conn, index, intensity=0)
    conn.execute(
        "UPDATE emotion_diaries SET event_time=?, event_description=?",
        ((NOW - timedelta(days=90)).isoformat(), "synthetic-private-do-not-classify"),
    )
    result = _group(conn, service)
    assert result["record_count"] == 10
    assert result["affect"]["average_intensity"] == 0
    assert result["affect"]["weekly_trend"]["items"][0]["week_start"] == "2026-10-19"
    assert result["affect"]["method"] == "self_recorded_emotion_labels"
    assert "synthetic-private" not in str(result)
    notice = result["boundary_notice"]
    assert "入库时间" in notice and "自动" in notice and "0–10" in notice
    assert "主要情绪标签" in result["summary_text"] and "把" not in result["summary_text"]


def test_suppression_retains_measurement_note_without_releasing_results(sample):
    _, conn, service = sample
    _person(conn, 1)
    result = _group(conn, service)
    assert result["availability"] == "suppressed" and "summary_text" not in result
    assert "入库时间" in result["boundary_notice"] and "自动" in result["boundary_notice"]
