"""Role-scoped participant summaries and lazy, paged research modules."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import date, timedelta

from database import json_loads, list_database_columns, list_database_tables, load_content_json, rows_to_dicts
from services.participant_exploratory_analysis_service import build_participant_exploratory_analysis
from services.field_crypto_service import anonymized_digest, decrypt_diary_fields


@dataclass(frozen=True)
class ModuleSpec:
    label: str
    table: str
    fields: tuple[str, ...]
    type_field: str | None = None
    status_field: str | None = None
    sensitive: bool = False
    fixed_where: str = ""
    fixed_params: tuple[str, ...] = ()
    json_fields: tuple[str, ...] = ()
    roles: frozenset[str] | None = None


class ParticipantModulePermissionError(PermissionError):
    """Raised when an actor lacks formal role access to a privileged dossier module."""


MODULE_SPECS: dict[str, ModuleSpec] = {
    "assessments": ModuleSpec(
        "支持性测评", "assessment_results",
        ("id", "worksheet_id", "worksheet_title", "category", "total_score", "result_summary", "profile_model_id", "profile_cluster_id", "profile_confidence", "created_at"),
        type_field="category", sensitive=True,
    ),
    "measurements": ModuleSpec(
        "测一测", "emotion_thermometer",
        ("id", "intensity_level", "valence_level", "arousal_level", "control_level", "emotion_label", "brief_text", "created_at"),
        type_field="emotion_label", sensitive=True,
    ),
    "diaries": ModuleSpec(
        "情绪日记", "emotion_diaries",
        ("id", "event_time", "scene", "event_description", "parent_emotion", "parent_emotion_intensity", "child_emotion", "child_emotion_intensity", "automatic_thought", "body_sensation", "behavior", "created_at"),
        type_field="scene", sensitive=True,
    ),
    "training": ModuleSpec(
        "训练记录", "checkins",
        ("id", "card_id", "completed", "emotion_before", "emotion_after", "reflection", "helpfulness_rating", "skip_reason", "created_at"),
        type_field="card_id", status_field="completed", sensitive=True,
    ),
    "stage_reports": ModuleSpec(
        "阶段报告", "relationship_screening_reports",
        ("id", "enrollment_id", "version", "status", "report_json", "confirmed_at", "created_at", "updated_at"),
        status_field="status", sensitive=True, json_fields=("report_json",),
    ),
    "relationship_pilot": ModuleSpec(
        "关系探索试点", "relationship_pilot_tasks",
        ("id", "enrollment_id", "task_type", "narration", "answers_json", "risk_level", "review_status", "created_at", "updated_at"),
        type_field="task_type", status_field="review_status", sensitive=True, json_fields=("answers_json",),
    ),
    "project_tests": ModuleSpec(
        "项目测试", "records",
        ("id", "source_id", "data_json", "created_at", "updated_at"),
        type_field="source_id", sensitive=True, fixed_where="module_type = ?", fixed_params=("program_entry",), json_fields=("data_json",),
    ),
    "messages": ModuleSpec(
        "消息", "messages",
        ("id", "sender_role", "message_type", "title", "body", "source_type", "source_id", "status", "created_at", "read_at"),
        type_field="message_type", status_field="status", sensitive=True,
    ),
    "human_support": ModuleSpec(
        "人工支持", "supervision_requests",
        ("id", "source_type", "source_id", "source_title", "message", "risk_hint", "risk_level", "status", "supervisor_reply", "created_at", "replied_at"),
        type_field="source_type", status_field="status", sensitive=True,
        roles=frozenset({"supervisor", "admin"}),
    ),
}


def can_read_module(actor: dict | None, module_key: str) -> bool:
    spec = MODULE_SPECS.get(module_key)
    if spec is None or not spec.roles:
        return True
    if not isinstance(actor, dict):
        return False
    if actor.get("showcase_access") or actor.get("showcase_full_access"):
        effective_role = str(actor.get("original_role") or "")
    else:
        effective_role = str(actor.get("role") or "")
    return effective_role in spec.roles


def anonymous_id(user_id: str) -> str:
    return f"anon_{anonymized_digest(user_id)[:12]}"


def resolve_anonymous_search_user_ids(conn, query: str) -> list[str]:
    """Exact matches only; callers must intersect these candidates with their SQL scope."""
    target = str(query or "").strip().casefold()
    if not target.startswith("anon_") or target == "anon_":
        return []
    # Historical IDs need not equal the current keyed digest. Avoid SQL-specific
    # hash functions, and never use LIKE (an underscore is literal here).
    rows = conn.execute("SELECT id, anonymous_id FROM users WHERE COALESCE(status, 'active') != 'deleted'")
    return [
        str(row["id"]) for row in rows
        if str(row["anonymous_id"] or "").casefold() == target or anonymous_id(str(row["id"])).casefold() == target
    ]


def _date_bounds(clauses: list[str], params: list, date_from: str, date_to: str) -> None:
    if date_from:
        clauses.append("created_at >= ?")
        params.append(date_from)
    if date_to:
        if len(date_to) == 10:
            try:
                # The ISO date prefix sorts before any timestamp on that day.
                following = date.fromisoformat(date_to) + timedelta(days=1)
            except (ValueError, OverflowError):
                pass
            else:
                clauses.append("created_at < ?")
                params.append(following.isoformat())
                return
        clauses.append("created_at <= ?")
        params.append(date_to)


def _card_titles(conn) -> dict[str, str]:
    titles = {}
    for card in load_content_json("training_cards.json", conn=conn).get("cards", []):
        if not isinstance(card, dict) or not card.get("id"):
            continue
        if card.get("review_status") == "pending_clinical_review" or card.get("enabled_for_production") is False:
            continue
        for field in ("user_facing_title", "title"):
            title = str(card.get(field) or "").strip()
            if any(0x4E00 <= ord(char) <= 0x9FFF for char in title):
                titles[str(card["id"])] = title
                break
    return titles


def _table_columns(conn, table: str) -> set[str]:
    return {str(row["name"]) for row in list_database_columns(conn, table)}


def _table_exists(conn, table: str) -> bool:
    return table in {str(row["name"]) for row in list_database_tables(conn)}


def module_catalog(conn, user_id: str) -> list[dict]:
    tables = {row["name"] for row in list_database_tables(conn)}
    counts = []
    params = []
    for key, spec in MODULE_SPECS.items():
        if spec.table not in tables:
            continue
        where = "user_id = ?" + (f" AND {spec.fixed_where}" if spec.fixed_where else "")
        counts.append(f"SELECT '{key}' AS module_key, COUNT(*) AS n FROM {spec.table} WHERE {where}")
        params.extend((user_id, *spec.fixed_params))
    rows = conn.execute(" UNION ALL ".join(counts), tuple(params)).fetchall() if counts else []
    totals = {row["module_key"]: int(row["n"]) for row in rows}
    items = [
        {"key": key, "label": spec.label, "count": totals.get(key, 0), "sensitive": spec.sensitive}
        for key, spec in MODULE_SPECS.items()
    ]
    timeline_count = sum(item["count"] for item in items)
    items.append({"key": "exploratory_analysis", "label": "情绪与互动线索", "count": 1, "sensitive": True})
    items.append({"key": "timeline", "label": "时间线", "count": timeline_count, "sensitive": False})
    return items


def participant_summary(conn, user_id: str) -> dict | None:
    user = conn.execute(
        "SELECT id AS user_id, nickname, role, status, created_at, updated_at FROM users WHERE id = ? AND COALESCE(status, 'active') != 'deleted'",
        (user_id,),
    ).fetchone()
    if user is None:
        return None
    enrollment = conn.execute(
        "SELECT id, status, review_status, assigned_researcher_id, created_at FROM relationship_pilot_enrollments WHERE user_id = ? ORDER BY created_at DESC LIMIT 1",
        (user_id,),
    ).fetchone()
    assignment = None
    if enrollment and _table_exists(conn, "research_scope_assignments"):
        assignment = conn.execute(
            "SELECT actor_id, assignment_role, status, updated_at FROM research_scope_assignments WHERE enrollment_id = ? ORDER BY updated_at DESC LIMIT 1",
            (enrollment["id"],),
        ).fetchone()
    catalog = module_catalog(conn, user_id)
    return {
        "participant": {**dict(user), "anonymous_id": anonymous_id(user_id)},
        "enrollment": dict(enrollment) if enrollment else None,
        "assignment": dict(assignment) if assignment else None,
        "modules": catalog,
        "audit_summary": {
            "related_event_count": int(conn.execute("SELECT COUNT(*) AS count FROM audit_logs WHERE target_id = ? OR actor_id = ?", (user_id, user_id)).fetchone()["count"])
        },
        "boundary_notice": "原始填写仅供授权研究审阅，不得直接改写；研究者备注、反馈版本与处置状态另存并保留审计。",
    }


def _normalize_rows(rows: list[dict], json_fields: tuple[str, ...]) -> list[dict]:
    normalized = []
    for row in rows:
        item = dict(row)
        for field in json_fields:
            if field in item:
                value = json_loads(item.pop(field), {})
                if field == "data_json" and isinstance(value, dict):
                    item.update(value)
                else:
                    item[field.removesuffix("_json")] = value
        normalized.append(item)
    return normalized


def list_module(
    conn,
    user_id: str,
    module_key: str,
    *,
    page: int,
    page_size: int,
    date_from: str = "",
    date_to: str = "",
    item_type: str = "",
    status: str = "",
    batch: str = "",
    actor: dict | None = None,
) -> dict:
    if module_key == "timeline":
        return _timeline(conn, user_id, page=page, page_size=page_size, date_from=date_from, date_to=date_to, item_type=item_type)
    if module_key == "exploratory_analysis":
        analysis = build_participant_exploratory_analysis(conn, user_id)
        return _page_payload(
            module_key,
            "情绪与互动线索",
            [{"id": "exploratory_analysis", **analysis}],
            1,
            1,
            1,
            True,
        )
    spec = MODULE_SPECS.get(module_key)
    if spec is None:
        raise KeyError(module_key)
    if spec.roles and not can_read_module(actor, module_key):
        raise ParticipantModulePermissionError("仅限督导或管理员查看人工支持留言明细。")
    if not _table_exists(conn, spec.table):
        return _page_payload(module_key, spec.label, [], 0, page, page_size, spec.sensitive)
    clauses = ["user_id = ?"]
    params: list[object] = [user_id]
    if spec.fixed_where:
        clauses.append(spec.fixed_where)
        params.extend(spec.fixed_params)
    columns = _table_columns(conn, spec.table)
    fields = [field for field in spec.fields if field in columns]
    if "created_at" in columns:
        _date_bounds(clauses, params, date_from, date_to)
    if item_type and spec.type_field and spec.type_field in columns:
        clauses.append(f"{spec.type_field} = ?")
        params.append(item_type)
    if status and spec.status_field and spec.status_field in columns:
        if spec.status_field == "completed":
            clauses.append("completed = ?")
            params.append(1 if status in {"completed", "1", "true"} else 0)
        else:
            clauses.append(f"{spec.status_field} = ?")
            params.append(status)
    if batch:
        if "study_batch" in columns:
            clauses.append("study_batch = ?")
            params.append(batch)
        elif "data_json" in columns:
            clauses.append("data_json LIKE ?")
            params.append(f'%"study_batch":"{batch}"%')
    where = " AND ".join(clauses)
    total = int(conn.execute(f"SELECT COUNT(*) AS count FROM {spec.table} WHERE {where}", tuple(params)).fetchone()["count"])
    offset = (page - 1) * page_size
    rows = rows_to_dicts(conn.execute(
        f"SELECT {', '.join(fields)} FROM {spec.table} WHERE {where} ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?",
        tuple([*params, page_size, offset]),
    ).fetchall())
    if module_key == "training" and rows:
        titles = _card_titles(conn)
        for row in rows:
            row["card_title"] = titles.get(row.get("card_id"), "训练卡")
    if spec.table == "emotion_diaries":
        rows = [decrypt_diary_fields(row) for row in rows]
    return _page_payload(module_key, spec.label, _normalize_rows(rows, spec.json_fields), total, page, page_size, spec.sensitive)


def _timeline(conn, user_id: str, *, page: int, page_size: int, date_from: str, date_to: str, item_type: str) -> dict:
    # Merge only a narrow, safe projection in SQL. No notes, bodies, answers,
    # event descriptions or participant-provided titles enter this result set.
    modules = []
    page_params: list[object] = []
    counts = []
    params: list[object] = []
    tables = {row["name"] for row in list_database_tables(conn)}
    for key, spec in MODULE_SPECS.items():
        if (item_type and key != item_type) or spec.table not in tables:
            continue
        columns = _table_columns(conn, spec.table)
        if not {"id", "user_id", "created_at"}.issubset(columns):
            continue
        clauses = ["user_id = ?"]
        start = len(params)
        params.append(user_id)
        if spec.fixed_where:
            clauses.append(spec.fixed_where)
            params.extend(spec.fixed_params)
        _date_bounds(clauses, params, date_from, date_to)
        page_params.extend(params[start:])
        page_params.append(page * page_size)
        source = f"FROM {spec.table} WHERE {' AND '.join(clauses)}"
        counts.append(f"SELECT COUNT(*) AS n {source}")
        detail = {"assessments": "worksheet_title", "training": "card_id"}.get(key)
        if detail is None or detail not in columns:
            detail = "NULL"
        modules.append(f"SELECT id, created_at, '{key}' AS module_key, {detail} AS detail {source}")
    offset = (page - 1) * page_size
    total = 0
    events = []
    if counts:
        count_sql = " UNION ALL ".join(counts)
        total = int(conn.execute(f"SELECT SUM(n) AS n FROM ({count_sql}) totals", tuple(params)).fetchone()["n"])
    if offset < total:
        # A row ranked below the window in its own module cannot enter this page.
        streams = [
            f"SELECT id, created_at, module_key, detail FROM ({sql} ORDER BY created_at DESC, id DESC LIMIT ?) chunk"
            for sql in modules
        ]
        rows = conn.execute(
            " UNION ALL ".join(streams) + " ORDER BY created_at DESC, id DESC, module_key ASC LIMIT ? OFFSET ?",
            (*page_params, page_size, offset),
        ).fetchall()
        titles = _card_titles(conn) if any(row["module_key"] == "training" for row in rows) else {}
        for row in rows:
            key = row["module_key"]
            label = MODULE_SPECS[key].label
            detail = titles.get(row["detail"], "训练卡") if key == "training" else row["detail"]
            events.append({
                "id": row["id"], "module": key, "module_label": label, "created_at": row["created_at"],
                "summary": f"{label} · {detail}" if detail else label,
            })
    return _page_payload("timeline", "时间线", events, total, page, page_size, False)


def _page_payload(module_key: str, label: str, items: list[dict], total: int, page: int, page_size: int, sensitive: bool) -> dict:
    return {
        "module": module_key,
        "module_label": label,
        "items": items,
        "count": len(items),
        "total": total,
        "page": page,
        "page_size": page_size,
        "has_more": (page - 1) * page_size + len(items) < total,
        "sensitive": sensitive,
        "timezone": "Asia/Shanghai",
    }
