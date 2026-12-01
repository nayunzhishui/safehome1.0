"""Owner-only export of what participants wrote, with identifiers masked.

Every other export keeps free text out (lengths only). This one exists for
later qualitative or text analysis, so the export route asks for an explicit
confirmation each time and audits it. Phone numbers, emails, ID numbers and IP
addresses are masked; names and schools cannot be recognised automatically.

Sources follow the user-written fields of the offline text contract
(analysis/text_analysis). System and supervisor text, contact fields and
human-support requests (crisis details plus contact) stay out. To add a source,
add one TextSource entry here and its label in the mini program export panel.
"""

from __future__ import annotations

from dataclasses import dataclass
import re
from typing import Callable

from services.research_assessment_service import WorksheetLookup, answered_items, result_worksheet
from services.field_crypto_service import decrypt_diary_fields


@dataclass(frozen=True)
class TextSource:
    label: str
    table: str
    context_fields: tuple[str, ...]
    text_fields: tuple[str, ...]


TEXT_SOURCES: dict[str, TextSource] = {
    "diaries": TextSource(
        "情绪日记",
        "emotion_diaries",
        ("event_time", "scene", "parent_emotion", "parent_emotion_intensity", "child_emotion", "child_emotion_intensity"),
        ("event_description", "automatic_thought", "body_sensation", "behavior", "raw_text"),
    ),
    "checkins": TextSource(
        "练习感想",
        "checkins",
        ("card_id", "emotion_before", "emotion_after", "helpfulness_rating"),
        ("reflection",),
    ),
    "thermometer": TextSource(
        "情绪温度计备注",
        "emotion_thermometer",
        ("emotion_label", "intensity_level", "valence_level", "arousal_level", "control_level"),
        ("brief_text",),
    ),
}
# Typed answers inside scales live in assessment_results.answers_json.
ASSESSMENT_TEXT_SOURCE = "assessment_answers"

_PII_PATTERNS = (
    ("phone", re.compile(r"(?<!\d)1[3-9]\d{9}(?!\d)"), "[手机号已去标识]"),
    (
        "email",
        re.compile(
            r"(?i)(?<![A-Z0-9._%+-])[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}"
            r"(?![A-Z0-9._%+-])"
        ),
        "[邮箱已去标识]",
    ),
    (
        "identity_document",
        re.compile(r"(?<!\d)\d{17}[\dXx](?!\d)"),
        "[证件号已去标识]",
    ),
    (
        "ip_address",
        re.compile(
            r"(?<!\d)(?:25[0-5]|2[0-4]\d|1?\d?\d)"
            r"(?:\.(?:25[0-5]|2[0-4]\d|1?\d?\d)){3}(?!\d)"
        ),
        "[网络地址已去标识]",
    ),
    (
        "wechat_id",
        re.compile(r"(?i)(微信号|wechat\s*id)\s*[:：]?\s*[a-z][-_a-z0-9]{5,19}"),
        "[微信号已去标识]",
    ),
)


def mask_identifiers(text: object) -> tuple[str, int]:
    masked = str(text or "")
    total = 0
    for _category, pattern, replacement in _PII_PATTERNS:
        masked, count = pattern.subn(replacement, masked)
        total += count
    return masked, total


def is_text_source(key: str) -> bool:
    return key in TEXT_SOURCES or key == ASSESSMENT_TEXT_SOURCE


def record_text_rows(source: TextSource, rows, anonymize: Callable[[str], str]) -> list[dict]:
    """One row per record that has any text: context columns, then masked text columns."""
    export = []
    for raw in rows:
        row = decrypt_diary_fields(raw) if source.table == "emotion_diaries" else dict(raw)
        texts: dict[str, str] = {}
        masked = 0
        for field in source.text_fields:
            if field in row:
                value, count = mask_identifiers(row.get(field))
                texts[field] = value.strip()
                masked += count
        if not any(texts.values()):
            continue
        export.append({
            "record_id": row["id"],
            "anonymous_id": anonymize(str(row["user_id"])),
            **{field: row.get(field) for field in source.context_fields if field in row},
            **texts,
            "identifiers_masked": masked,
            "created_at": row.get("created_at"),
        })
    return export


def assessment_text_rows(rows, lookup: WorksheetLookup, anonymize: Callable[[str], str]) -> list[dict]:
    """One row per typed (non-option) answer inside a scale."""
    export = []
    for raw in rows:
        row = dict(raw)
        worksheet = result_worksheet(row, lookup)
        for item in answered_items(row, worksheet, include_free_text=True):
            if item["answer_value"] != "":
                continue
            text, masked = mask_identifiers(item["answer_label"])
            if not text.strip():
                continue
            export.append({
                "result_id": row["id"],
                "anonymous_id": anonymize(str(row["user_id"])),
                "worksheet_id": row.get("worksheet_id"),
                "worksheet_title": row.get("worksheet_title") or worksheet.get("display_title") or "",
                "question_no": item["question_no"],
                "question_text": item["question_text"],
                "answer_text": text.strip(),
                "identifiers_masked": masked,
                "created_at": row.get("created_at"),
            })
    return export
