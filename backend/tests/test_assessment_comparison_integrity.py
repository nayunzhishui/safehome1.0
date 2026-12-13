"""Only current, compatible measurement evidence may produce a score delta."""

import json

import pytest

from test_p7_03_export_inventory_and_smoke import app, insert


def _row(score=3, *, version="v1", sheet="form", **overrides):
    return {
        "worksheet_id": sheet, "worksheet_title": "练习问卷", "worksheet_version": version,
        "scoring_version": "sum-v1", "total_score": score,
        "raw_scale_json": json.dumps({"ranges": [{"min": 0, "max": 5}]}),
        "scores_json": json.dumps({"dimensions": [{"key": "A", "score": score}]}),
        **overrides,
    }


def _insert(app, *rows):
    from database import get_connection

    with app.app_context(), get_connection() as conn:
        for n, row in enumerate(rows, 1):
            insert(conn, "assessment_results", id=f"measure-{n}", user_id="parent", answers_json="[]",
                   created_at=f"2026-12-0{n}T12:00:00+00:00", **row)
        conn.commit()


def _history(app):
    response = app.test_client().get("/api/assessment-results/history?worksheet_id=form",
                                     headers=app.test_headers["parent"])
    assert response.status_code == 200
    return response.get_json()["data"]


def test_latest_delta_belongs_to_the_last_point_not_an_older_pair(app):
    _insert(app, _row(2), _row(4), _row(1, version="v2"))
    result = _history(app)
    assert result["comparable_pairs"] == 1
    assert result["points"][1]["total_delta"] == 2
    assert not result["points"][-1]["comparable_to_previous"]
    assert result["latest_delta"] is None
    detail = app.test_client().get("/api/assessment-results/measure-3", headers=app.test_headers["parent"])
    assert detail.status_code == 200 and detail.get_json()["data"]["history"]["latest_delta"] is None


def test_bad_history_stays_visible_without_arithmetic_or_damage_to_new_pairs(app):
    _insert(app, _row(raw_scale_json="unavailable"), _row(scores_json='{"dimensions":4}'),
            _row(4), _row(0))
    result = _history(app)
    assert [p["id"] for p in result["points"]] == [f"measure-{i}" for i in range(1, 5)]
    assert result["comparable_pairs"] == 1
    assert result["points"][1]["dimensions"] == []
    assert result["latest_delta"] == {"total_delta": -4, "dimension_deltas": {"A": -4}}


@pytest.mark.parametrize("fields", [
    {"raw_scale_json": '{"ranges":[null]}'},
    {"raw_scale_json": '{"ranges":[{"min":5,"max":0}]}'},
    {"raw_scale_json": '{"ranges":[{"min":true,"max":5}]}'},
    {"raw_scale_json": '{"ranges":[{"min":0,"max":5}],"worksheet_id":"another"}'},
    {"scores_json": '{"dimensions":[{"key":"A","score":3},{"key":"A","score":4}]}'},
    {"scores_json": '{"dimensions":[{"key":"A","score":false}]}'},
    {"scores_json": '{"dimensions":[{"key":"A","score":NaN}]}'},
    {"scores_json": '[]'},
    {"worksheet_version": " "},
    {"total_score": "invalid"},
])
def test_malformed_metadata_is_not_proof_of_comparability(fields):
    from services.progress_summary_service import _assessment_summary

    result = _assessment_summary([_row(**fields), _row(**fields)])["repeated_worksheets"][0]
    assert not result["comparable"]
    assert result["score_delta"] is None and result["dimension_trends"] == []


def test_comparison_requires_same_sheet_and_consistent_dimension_units():
    from services.progress_summary_service import assessments_comparable, _assessment_summary
    from services.report_service import _build_assessment_summary

    assert not assessments_comparable(_row(sheet="first"), _row(sheet="other"))
    assert assessments_comparable(_row(1), _row(0))
    def with_range(maximum, score):
        scores = {"dimensions": [{"key": "A", "score": score, "score_range": {"minimum": 0, "maximum": maximum}}]}
        return _row(score, scores_json=json.dumps(scores))

    points = [with_range(10, 2), with_range(5, 4)]
    assert _assessment_summary(points)["repeated_worksheets"][0]["score_delta"] is None
    assert _build_assessment_summary(points)["dimension_summaries"][0]["direction"] == "暂不比较"
