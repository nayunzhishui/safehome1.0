"""Researcher view of completed scales, scale invitations and scale exports.

Invitations reuse the participant message center instead of a new table:
message_type="assessment_invitation", source_type="assessment_worksheet",
source_id=<worksheet id>. Whether an invitation was answered is derived from
assessment_results (same participant and worksheet, submitted after the
invitation), so there is no second status to keep in sync.

The in-app answer sheet and the scale CSV exports read answers through
answered_items(), so a new worksheet needs no changes here.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
import json
from typing import Callable

from database import json_loads, new_id, now_iso, row_to_dict, rows_to_dicts, write_audit_log
from services.assessment_execution_service import effective_item_score
from services.message_service import create_message, public_message


INVITATION_MESSAGE_TYPE = "assessment_invitation"
INVITATION_SOURCE_TYPE = "assessment_worksheet"
INVITATION_SENDER_ROLES = frozenset({"researcher", "supervisor", "admin"})
PARTICIPANT_ROLES = frozenset({"parent", "student", "user"})

_ANSWERED_AFTER_INVITATION = """
    SELECT {column} FROM assessment_results a
    WHERE a.user_id = m.user_id AND a.worksheet_id = m.source_id AND a.created_at >= m.created_at
"""

WorksheetLookup = Callable[[str], "dict | None"]


class ResearchAssessmentError(ValueError):
    def __init__(self, code: str, message: str, status: int = 400) -> None:
        super().__init__(message)
        self.code = code
        self.status = status


def catalog_item(worksheet: dict) -> dict:
    return {
        "id": worksheet.get("id"),
        "title": worksheet.get("display_title") or worksheet.get("source_title") or worksheet.get("id"),
        "category": worksheet.get("category") or "",
        "question_count": len(worksheet.get("questions") or []),
    }


def _is_number(value) -> bool:
    return isinstance(value, (int, float)) and not isinstance(value, bool)


def result_worksheet(row: dict, lookup: WorksheetLookup) -> dict:
    """The worksheet exactly as the participant saw it when submitting.

    Results keep a content snapshot, so later wording edits do not rewrite what
    an old answer meant; the current worksheet is only a fallback.
    """
    snapshot = json_loads(row.get("content_snapshot_json"), {}) or {}
    return snapshot.get("worksheet_payload") or lookup(str(row.get("worksheet_id") or "")) or {}


def answered_items(row: dict, worksheet: dict, *, include_free_text: bool) -> list[dict]:
    """One entry per answered question, in questionnaire order.

    Exports pass include_free_text=False: typed answers can hold names or other
    identifying details, so only their length leaves the system, as in the
    other exports.
    """
    questions = [item for item in worksheet.get("questions") or [] if isinstance(item, dict) and item.get("id")]
    by_id = {item["id"]: item for item in questions}
    order = {item["id"]: number for number, item in enumerate(questions, start=1)}
    dimension_labels = {
        item.get("code") or item.get("key"): item.get("label")
        for item in worksheet.get("dimensions") or []
        if isinstance(item, dict) and item.get("label")
    }
    items = []
    for answer in json_loads(row.get("answers_json"), []) or []:
        if not isinstance(answer, dict):
            continue
        question_id = answer.get("question_id")
        question = by_id.get(question_id) or {}
        value = answer.get("value")
        option = next(
            (item for item in question.get("options") or [] if str(item.get("value")) == str(value)),
            None,
        )
        raw_score = answer.get("score")
        if option is not None:
            label = option.get("label") or str(value)
        elif include_free_text:
            label = "" if value is None else str(value)
        else:
            label = f"（文字作答 {len(str(value or '').strip())} 字，不导出原文）"
        dimension = question.get("dimension") or ""
        items.append({
            "question_no": order.get(question_id, len(questions) + len(items) + 1),
            "question_id": question_id,
            "question_text": answer.get("prompt") or question.get("prompt") or "",
            "dimension": dimension_labels.get(dimension) or dimension,
            "answer_value": "" if option is None else option.get("value"),
            "answer_label": label,
            "raw_score": raw_score if _is_number(raw_score) else "",
            "scored_value": effective_item_score(question, raw_score) if _is_number(raw_score) else "",
        })
    return sorted(items, key=lambda item: item["question_no"])


def _dimension_scores(row: dict) -> list[dict]:
    scores = json_loads(row.get("scores_json"), {}) or {}
    return [item for item in scores.get("dimensions") or [] if isinstance(item, dict)]


def load_assessment_result(conn, user_id: str, result_id: str) -> dict | None:
    row = conn.execute(
        "SELECT * FROM assessment_results WHERE id = ? AND user_id = ?",
        (result_id, user_id),
    ).fetchone()
    return row_to_dict(row) if row else None


def assessment_result_detail(row: dict, lookup: WorksheetLookup) -> dict:
    worksheet = result_worksheet(row, lookup)
    return {
        "id": row.get("id"),
        "worksheet_id": row.get("worksheet_id"),
        "worksheet_title": row.get("worksheet_title") or worksheet.get("display_title") or row.get("worksheet_id"),
        "created_at": row.get("created_at"),
        "total_score": row.get("total_score"),
        "result_summary": row.get("result_summary") or "",
        "dimensions": [
            {"label": item.get("label") or item.get("key"), "score": item.get("score"), "score_range": item.get("score_range")}
            for item in _dimension_scores(row)
        ],
        "answers": [
            {"question_id": item["question_id"], "prompt": item["question_text"], "answer": item["answer_label"]}
            for item in answered_items(row, worksheet, include_free_text=True)
        ],
    }


def item_export_rows(rows, lookup: WorksheetLookup, anonymize: Callable[[str], str]) -> list[dict]:
    """Long table: one row per answered question, any mix of worksheets."""
    export = []
    for source in rows:
        row = dict(source)
        worksheet = result_worksheet(row, lookup)
        for item in answered_items(row, worksheet, include_free_text=False):
            export.append({
                "result_id": row["id"],
                "anonymous_id": anonymize(str(row["user_id"])),
                "worksheet_id": row.get("worksheet_id"),
                "worksheet_title": row.get("worksheet_title") or worksheet.get("display_title") or "",
                **item,
                "total_score": row.get("total_score"),
                "created_at": row.get("created_at"),
            })
    return export


_BEIJING = timezone(timedelta(hours=8))


def beijing_time(value) -> str:
    """'2026-10-17 13:21' in Beijing time, for labels people read in Excel."""
    try:
        parsed = datetime.fromisoformat(str(value))
    except ValueError:
        return str(value or "")
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=timezone.utc)
    return parsed.astimezone(_BEIJING).strftime("%Y-%m-%d %H:%M")


def _unique(name: str, taken: set[str]) -> str:
    candidate, suffix = name, 2
    while candidate in taken:
        candidate, suffix = f"{name} ({suffix})", suffix + 1
    taken.add(candidate)
    return candidate


def _dimension_key(item: dict) -> str:
    return str(item.get("key") or item.get("label") or "")


@dataclass
class _ScaleBlock:
    headers: tuple[str, ...]
    by_result: dict[str, dict]


def _scale_columns(prefix: str, worksheet: dict, rows: list[dict], taken: set[str]) -> _ScaleBlock:
    """Build a sparse block from the definitions actually used at submission.

    An item ID alone is not a version. Retired questions keep their own columns;
    reused IDs with changed wording, scoring, or options never share cells.
    """
    dimensions = {}
    questions = {}
    by_result = {}
    for row in rows:
        cells = {}
        frozen = result_worksheet(row, lambda _: worksheet)
        for item in _dimension_scores(row):
            key = _dimension_key(item)
            if not key:
                continue
            label = item.get("label") or key
            revision = (key, label, json.dumps(item.get("score_range"), sort_keys=True))
            if revision not in dimensions:
                dimensions[revision] = _unique(f"{prefix}维度:{label}", taken)
            cells[dimensions[revision]] = item.get("score")

        columns = {}
        for number, question in enumerate(frozen.get("questions") or [], start=1):
            if not isinstance(question, dict) or not question.get("id"):
                continue
            revision = json.dumps(question, sort_keys=True, ensure_ascii=False, separators=(",", ":"))
            if revision not in questions:
                prompt = str(question.get("prompt") or "").strip()[:40]
                questions[revision] = _unique(f"{prefix}Q{number} {prompt}".strip(), taken)
            columns[question["id"]] = questions[revision]
        for item in answered_items(row, frozen, include_free_text=False):
            column = columns.get(item["question_id"])
            if column:
                cells[column] = item["raw_score"] if item["raw_score"] != "" else item["answer_label"]
        by_result[row["id"]] = cells
    return _ScaleBlock((*dimensions.values(), *questions.values()), by_result)


def _fill_scale(line: dict, row: dict | None, block: _ScaleBlock) -> None:
    cells = block.by_result.get(row["id"], {}) if row else {}
    for column in block.headers:
        line[column] = cells.get(column, "")


def wide_export_rows(rows, worksheet: dict, lookup: WorksheetLookup, anonymize: Callable[[str], str]) -> list[dict]:
    """One worksheet, one row per answer sheet: total, dimensions, then one column per question."""
    rows = [dict(item) for item in rows]
    columns = _scale_columns("", worksheet, rows, {"result_id", "anonymous_id", "created_at", "total_score"})
    export = []
    for row in rows:
        line = {
            "result_id": row["id"],
            "anonymous_id": anonymize(str(row["user_id"])),
            "created_at": row.get("created_at"),
            "total_score": row.get("total_score"),
        }
        _fill_scale(line, row, columns)
        export.append(line)
    return export


def person_wide_export_rows(rows, worksheet_order: list[str], lookup: WorksheetLookup, anonymize: Callable[[str], str]) -> list[dict]:
    """One row per person with several scales side by side.

    Every answer sheet is kept: a scale filled three times gets three column
    groups labelled 第1次/第2次/第3次 (oldest first) with their Beijing fill-in
    time. Expects rows ordered oldest first.
    """
    rows = [dict(item) for item in rows]
    sheets: dict[str, dict[str, list[dict]]] = {}
    for row in rows:
        sheets.setdefault(str(row["user_id"]), {}).setdefault(str(row["worksheet_id"]), []).append(row)
    present = {str(row["worksheet_id"]) for row in rows}
    order = [item for item in dict.fromkeys(worksheet_order) if item in present] + sorted(present - set(worksheet_order))
    taken = {"anonymous_id"}
    blocks = []
    for worksheet_id in order:
        by_person = [person[worksheet_id] for person in sheets.values() if worksheet_id in person]
        worksheet = lookup(worksheet_id) or result_worksheet(by_person[0][0], lookup)
        title = catalog_item(worksheet)["title"] if worksheet else worksheet_id
        for number in range(1, max(len(items) for items in by_person) + 1):
            prefix = f"{title}·第{number}次·"
            kth = [items[number - 1] for items in by_person if len(items) >= number]
            blocks.append((
                worksheet_id,
                number,
                _unique(f"{prefix}填写时间(北京)", taken),
                _unique(f"{prefix}总分", taken),
                _scale_columns(prefix, worksheet, kth, taken),
            ))
    export = []
    for user_id, person in sheets.items():
        line = {"anonymous_id": anonymize(user_id)}
        for worksheet_id, number, time_column, total_column, columns in blocks:
            items = person.get(worksheet_id, [])
            row = items[number - 1] if len(items) >= number else None
            line[time_column] = beijing_time(row.get("created_at")) if row else ""
            line[total_column] = row.get("total_score") if row else ""
            _fill_scale(line, row, columns)
        export.append(line)
    return export


def list_assessment_invitations(conn, user_id: str, limit: int = 30) -> list[dict]:
    rows = conn.execute(
        f"""
        SELECT m.id, m.source_id AS worksheet_id, m.title, m.status, m.created_at, m.read_at, m.withdrawn_at,
            ({_ANSWERED_AFTER_INVITATION.format(column="a.id")} ORDER BY a.created_at ASC, a.id ASC LIMIT 1) AS result_id,
            ({_ANSWERED_AFTER_INVITATION.format(column="MIN(a.created_at)")}) AS completed_at
        FROM messages m
        WHERE m.user_id = ? AND m.message_type = ?
        ORDER BY m.created_at DESC, m.id DESC
        LIMIT ?
        """,
        (user_id, INVITATION_MESSAGE_TYPE, limit),
    ).fetchall()
    items = []
    for item in rows_to_dicts(rows):
        if item.pop("withdrawn_at", None) or item.get("status") == "withdrawn":
            item.update(status="withdrawn", state="withdrawn", result_id=None, completed_at=None)
        elif item.get("result_id"):
            item["state"] = "completed"
        elif item.get("status") == "read":
            item["state"] = item["status"]
        else:
            item["state"] = "sent"
        items.append(item)
    return items


def withdraw_assessment_invitation(
    conn, actor: dict, user_id: str, invitation_id: str, *, reason: str = "",
) -> dict:
    """Participant scope is checked by the route. Mutation and audit share its transaction."""
    if not user_id or not invitation_id or not isinstance(reason, str) or len(reason) > 500:
        raise ResearchAssessmentError("validation_error", "请核对邀请编号，撤回原因不能超过500字。", 400)
    role = actor.get("original_role") or actor.get("role")
    actor_id = str(actor.get("id") or "")
    if not actor_id or role not in INVITATION_SENDER_ROLES or actor.get("role") not in INVITATION_SENDER_ROLES:
        raise ResearchAssessmentError("forbidden", "仅限正式研究人员撤回邀请。", 403)

    # Use a current read, even if MySQL has a pre-existing repeatable-read snapshot.
    lock = " FOR UPDATE" if getattr(conn, "provider", "") == "mysql" else ""
    key = (invitation_id, user_id, INVITATION_MESSAGE_TYPE)

    def load_invitation():
        row = conn.execute(
            """SELECT id, sender_id, source_id AS worksheet_id, title, status, created_at, read_at, withdrawn_at
               FROM messages WHERE id = ? AND user_id = ? AND message_type = ?""" + lock,
            key,
        ).fetchone()
        if not row:
            raise ResearchAssessmentError("not_found", "未找到此量表邀请。", 404)
        item = dict(row)
        if item.pop("sender_id") != actor_id and role not in {"supervisor", "admin"}:
            raise ResearchAssessmentError("forbidden", "只能撤回自己发送的邀请。", 403)
        if item.pop("withdrawn_at", None):
            item["status"] = "withdrawn"
        return item

    item = load_invitation()
    already = item["status"] == "withdrawn"
    if not already:
        # messages has withdrawn_at, not updated_at. Check completion in the write,
        # not just in a previous SELECT: a submission can race this request.
        changed = conn.execute(
            """UPDATE messages SET status = 'withdrawn', withdrawn_at = ?
               WHERE id = ? AND user_id = ? AND message_type = ? AND status != 'withdrawn' AND withdrawn_at IS NULL
                 AND NOT EXISTS (
                    SELECT 1 FROM assessment_results a
                    WHERE a.user_id = messages.user_id AND a.worksheet_id = messages.source_id
                      AND a.created_at >= messages.created_at
                 )""",
            (now_iso(), *key),
        ).rowcount
        if not changed:
            item = load_invitation()
            if item["status"] != "withdrawn":
                raise ResearchAssessmentError("assessment_invitation_completed", "量表已完成，无法撤回。", 409)
            already = True
        else:
            write_audit_log(
                conn, "research_assessment_invitation_withdrawn", actor_id, "user", user_id,
                {"message_id": invitation_id, "worksheet_id": item["worksheet_id"], "has_reason": bool(reason.strip())},
            )
    return {**item, "status": "withdrawn", "state": "withdrawn", "already_withdrawn": already,
            "result_id": None, "completed_at": None}


def send_assessment_invitation(conn, actor: dict, user_id: str, worksheet: dict) -> dict:
    worksheet_id = str(worksheet.get("id") or "")
    pending = conn.execute(
        f"""
        SELECT m.id FROM messages m
        WHERE m.user_id = ? AND m.message_type = ? AND m.source_id = ? AND m.status != 'withdrawn' AND m.withdrawn_at IS NULL
          AND NOT EXISTS ({_ANSWERED_AFTER_INVITATION.format(column="1")})
        LIMIT 1
        """,
        (user_id, INVITATION_MESSAGE_TYPE, worksheet_id),
    ).fetchone()
    if pending:
        raise ResearchAssessmentError("assessment_invitation_pending", "已经发过这份量表，对方还没填写。", 409)
    item = catalog_item(worksheet)
    body = "\n".join([
        f"研究团队邀请你填写《{item['title']}》，共 {item['question_count']} 题。",
        "填不填由你决定。填好后，结果和你自己在测一测里做的一样，保存在你的记录里，研究团队也能看到。",
        "点下方“去填写”开始。",
    ])
    message = create_message(
        conn,
        user_id,
        f"邀请你填写《{item['title']}》",
        body,
        INVITATION_MESSAGE_TYPE,
        INVITATION_SOURCE_TYPE,
        worksheet_id,
        sender_id=str(actor["id"]),
        sender_role=str(actor.get("original_role") or actor.get("role") or "researcher"),
        idempotency_key=f"assessment-invitation:{new_id('inv')}",
    )
    write_audit_log(
        conn,
        "research_assessment_invitation_sent",
        actor["id"],
        "user",
        user_id,
        {"worksheet_id": worksheet_id, "message_id": message["id"]},
    )
    return public_message(message)
