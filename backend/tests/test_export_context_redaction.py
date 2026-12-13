"""All free-form export context shares the masking promise made for the body."""

import json

from test_p7_03_export_inventory_and_smoke import app, export


def test_context_and_text_use_the_same_redaction_and_do_not_change_types_or_storage(app):
    from database import get_connection

    scene = "联系我 synthetic@example.org"
    description = "合成内容 +86 138-0000-0000"
    with app.app_context(), get_connection() as conn:
        conn.execute(
            "UPDATE emotion_diaries SET scene = ?, event_description = ?, parent_emotion_intensity = 0 WHERE user_id = ?",
            (scene, description, "parent"),
        )
        conn.commit()
    for kind, extra in (("texts", {"source": "diaries", "confirm_raw_text": 1}), ("diaries", {})):
        row = export(app, type=kind, format="json", user_id="parent", **extra).get_json()["rows"][0]
        assert row["parent_emotion_intensity"] == 0 and row["child_emotion"] is None
        assert row["scene"] == "联系我 [邮箱已去标识]"
        assert "synthetic@example.org" not in json.dumps(row)
        if kind == "texts":
            assert row["event_description"] == "合成内容 [手机号已去标识]"
            assert row["identifiers_masked"] == 2
    with app.app_context(), get_connection() as conn:
        saved = conn.execute("SELECT scene, event_description FROM emotion_diaries WHERE user_id = 'parent'").fetchone()
        assert (saved["scene"], saved["event_description"]) == (scene, description)


def test_masking_handles_common_mobile_formats_and_terminal_punctuation(app):
    from services.research_text_export_service import mask_identifiers

    for value in ("+8613800000000", "138 0000 0000", "138-0000-0000", "１３８００００００００"):
        assert mask_identifiers(value) == ("[手机号已去标识]", 1)
    assert mask_identifiers("邮箱 synthetic@example.org.") == ("邮箱 [邮箱已去标识].", 1)
    assert mask_identifiers("证件 11000020000101000X")[1] == 1
    assert mask_identifiers("2026-12-13 03:18:00") == ("2026-12-13 03:18:00", 0)


def test_network_identifiers_are_not_returned_in_free_text(app):
    from services.research_text_export_service import mask_identifiers

    for address in ("192.0.2.1", "::ffff:192.0.2.1", "2001:db8::1", "2001:0db8:0000:0000:0000:0000:0000:0001"):
        assert mask_identifiers(f"地址 {address}。") == ("地址 [网络地址已去标识]。", 1)
    assert mask_identifiers("用时 0:01:02，得分 3.5") == ("用时 0:01:02，得分 3.5", 0)
