"""One structured result for the assessment, growth tab and authorized dossier."""

import json

import pytest

from test_assessments_route import _erq_result, _exploratory
from test_research_workspace import _admin_headers, _fresh_app, _wechat_login


@pytest.fixture
def account(tmp_path, monkeypatch):
    app = _fresh_app(tmp_path, monkeypatch)
    client = app.test_client()
    uid, token = _wechat_login(client, "synthetic-aggregate-person")
    result = _erq_result(client, token)
    with app.app_context():
        from database import get_connection
        from services import participant_exploratory_analysis_service as summaries

        yield app, client, uid, token, result, get_connection, summaries


def _seed(connect, uid, rows):
    with connect() as conn:
        for index, (scene, intensity, child_rating) in enumerate(rows):
            stamp = f"2026-09-10T12:{index:02}:00+00:00"
            conn.execute(
                """INSERT INTO emotion_diaries
                   (id, user_id, scene, event_description, parent_emotion, parent_emotion_intensity,
                    child_emotion, child_emotion_intensity, created_at, updated_at)
                   VALUES (?, ?, ?, 'synthetic-note', '生气', ?, '烦躁', ?, ?, ?)""",
                (f"row-{index}", uid, scene, intensity, child_rating, stamp, stamp),
            )
        conn.commit()


def test_catalogue_only_scene_names_and_distinct_custom_support_across_views(account):
    app, client, uid, token, result, connect, _ = account
    _seed(connect, uid, [(scene, 5, 2) for scene in (
        "自填样例甲", "自填样例乙", "自填样例丙", "自填样例丙", "作业拖延", "作业拖延",
    )])
    assessment = _exploratory(client, token, result)
    growth = client.get("/api/growth/overview", headers={"Authorization": f"Bearer {token}"})
    assert growth.status_code == 200
    staff = client.get(
        f"/api/research/participants/{uid}/modules/exploratory_analysis", headers=_admin_headers(app)[1],
    )
    assert staff.status_code == 200
    for item in (assessment, growth.get_json()["data"]["emotion_insights"], staff.get_json()["data"]["items"][0]):
        assert item["raw_text_included"] is False
        assert "自填样例" not in json.dumps(item, ensure_ascii=False)
        graph = item["interaction_network"]
        assert graph["summary"]["supported_record_count"] == 4
        assert graph["summary"]["suppressed_pair_count"] == 2
        assert sorted(edge["support"] for edge in graph["edges"]) == [2, 2]
        assert any(edge["scene"] == "作业拖延" for edge in graph["edges"])


def test_whole_number_intensities_only_and_zero_is_valid(account):
    _, client, uid, token, result, connect, _ = account
    _seed(connect, uid, [("亲子沟通", value, 5 if index == 0 else 2.5)
                         for index, value in enumerate((0, 10, 4, 6, 1, 2.5, 10.4, -0.1))])
    item = _exploratory(client, token, result)
    assert (item["usable_record_count"], item["excluded_record_count"]) == (5, 3)
    assert item["affect"]["intensity_range"] == {"minimum": 0, "maximum": 10}
    assert item["affect"]["overall_average_intensity"] == 4.2
    assert item["parent_child"]["pairs"][0]["average_child_intensity"] == 5
    assert item["affect"]["trend"]["available"] is False


def test_trend_rounds_once_and_pair_count_is_not_the_display_cap(account):
    *_, service = account
    trend = service._intensity_trend([("场景", "情绪", value) for value in (4, 3, 3, 1, 1, 0)])
    assert trend["difference"] == 2.7
    pairs = service._parent_child_pairs([("场景", "情绪", 3, f"类别{i}", 5) for i in range(9)] * 2)
    assert len(pairs["pairs"]) == 8
    assert "9 个" in pairs["summary_text"] and "8 个" in pairs["summary_text"]


def test_unrelated_person_review_cannot_release_this_summary(account):
    _, client, uid, token, result, connect, _ = account
    _seed(connect, uid, [("亲子沟通", 4, 2)] * 5)
    other, _ = _wechat_login(client, "synthetic-aggregate-other")
    with connect() as conn:
        conn.execute(
            """INSERT INTO feedback_results
               (id, user_id, tags_json, supportive_feedback, recommended_card_ids_json, risk_level, created_at)
               VALUES ('f-1', ?, '[]', 'fixture', '[]', 'high', '2026-09-11')""", (uid,),
        )
        conn.execute(
            """INSERT INTO risk_review_records
               (id, user_id, source_type, source_id, risk_level, review_status, created_at, updated_at)
               VALUES ('r-1', ?, 'feedback', 'f-1', 'high', 'closed', '2026-09-11', '2026-09-11')""", (other,),
        )
        conn.commit()
    assert _exploratory(client, token, result)["availability"] == "withheld"
    with connect() as conn:
        conn.execute("UPDATE risk_review_records SET user_id=? WHERE id='r-1'", (uid,))
        conn.commit()
    assert _exploratory(client, token, result)["availability"] == "available"
