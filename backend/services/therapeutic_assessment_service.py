"""Human-led, non-diagnostic therapeutic-assessment collaboration workflow."""

from __future__ import annotations

import sqlite3
from dataclasses import dataclass
from datetime import date

from database import (
    get_connection,
    json_dumps,
    json_loads,
    load_content_json,
    new_id,
    now_iso,
    row_to_dict,
    rows_to_dicts,
    write_audit_log,
)
from services.risk_service import check_text_risk
from services.risk_review_service import create_risk_review_record
from services.safety_scheduler_service import SchedulerError, assert_automation_allowed
from services.therapeutic_assessment_level_service import human_review_intake_open, level as service_level


BOUNDARY_NOTICE = "本功能用于共同理解当前体验和商量下一小步，不构成诊断、治疗承诺或疗效评分。"
FORMAL_ROLES = {"researcher", "supervisor", "admin"}
REVIEW_ROLES = {"supervisor", "admin"}
ALLOWED_COMPLEXITY = {"individual_adult_low_risk", "child", "couple", "multi_person", "diagnostic"}


@dataclass
class TherapeuticAssessmentError(ValueError):
    code: str
    message: str
    status: int = 400
    details: dict | None = None

    def __str__(self) -> str:
        return self.message


def _page_number(value, name: str, *, minimum: int = 0, maximum: int = 2147483647) -> int:
    if isinstance(value, str) and value.isascii() and value.isdigit() and len(value) <= 10:
        value = int(value)
    if type(value) is not int or not minimum <= value <= maximum:
        raise TherapeuticAssessmentError("validation_error", f"{name} 超出有效范围。")
    return value


def _expected_version(payload: dict, field: str) -> int:
    value = payload.get(field)
    if type(value) is not int or not 1 <= value <= 2147483647:
        raise TherapeuticAssessmentError("validation_error", f"{field} 必须是有效的正整数版本号。")
    return value


def _required_text(payload: dict, key: str, limit: int) -> str:
    value = str(payload.get(key) or "").strip()
    if not value or len(value) > limit:
        raise TherapeuticAssessmentError("validation_error", f"{key}不能为空且不能超过{limit}字。")
    return value


def _idempotency(value: str) -> str:
    normalized = str(value or "").strip()[:128]
    if not normalized:
        raise TherapeuticAssessmentError("validation_error", "写入操作需要 Idempotency-Key。")
    return normalized


def _feedback_policy() -> dict:
    return load_content_json("therapeutic_assessment_feedback_policy.json")


def _action_policy() -> dict:
    return load_content_json("therapeutic_assessment_action_policy.json")


def _feedback_fields(case: dict, payload: dict) -> dict:
    policy = _feedback_policy()
    source = str(payload.get("source") or "human")
    if source not in {"human", "ai_draft"}:
        raise TherapeuticAssessmentError("validation_error", "反馈来源不受支持。")
    layer = str(payload.get("feedback_layer") or "layer_1")
    if layer in set(policy.get("offline_only_layers") or []):
        raise TherapeuticAssessmentError(
            "challenge_layer_offline_only",
            "挑战性内容不进入数字自动流程，需要线下人工协作。",
            409,
        )
    if layer not in set(policy.get("digital_layers") or []):
        raise TherapeuticAssessmentError("validation_error", "反馈层级不受支持。")
    recipient = str(payload.get("recipient_user_id") or case["participant_user_id"])
    if recipient != str(case["participant_user_id"]):
        raise TherapeuticAssessmentError("recipient_scope_error", "反馈接收者必须是该协作记录的参与者。", 422)
    uncertainty = _required_text(payload, "uncertainty", 1000)
    next_step = _required_text(payload, "next_step", 1000)
    participant_content = _required_text(payload, "participant_content", 3000)
    letter_title = str(payload.get("letter_title") or "给你的阶段性反馈").strip()[:120]
    evidence = payload.get("evidence")
    if not isinstance(evidence, list) or not evidence or not all(isinstance(item, str) and item.strip() for item in evidence):
        raise TherapeuticAssessmentError("evidence_required", "反馈必须至少给出一条可核对的依据。", 422)
    observations = payload.get("observations") or []
    alternatives = payload.get("alternatives") or []
    if observations and not any(str(item).strip() for item in alternatives):
        raise TherapeuticAssessmentError(
            "alternatives_required",
            "给出观察时，请同时给出至少一种其它可能的理解。",
            422,
        )
    checked_text = "\n".join((letter_title, participant_content, next_step))
    matched = [phrase for phrase in policy.get("blocked_phrases") or [] if phrase in checked_text]
    if matched:
        raise TherapeuticAssessmentError(
            "feedback_language_blocked",
            "反馈包含诊断、责备、保证或读心式表达，不能进入发送流程。",
            422,
            {"matched_rule_count": len(matched)},
        )
    return {
        "source": source,
        "feedback_layer": layer,
        "recipient_user_id": recipient,
        "letter_title": letter_title,
        "observations": observations,
        "evidence": [item.strip() for item in evidence],
        "alternatives": alternatives,
        "uncertainty": uncertainty,
        "next_step": next_step,
        "human_discussion": payload.get("human_discussion") or [],
        "participant_content": participant_content,
    }


def _assert_feedback_evidence_authorized(
    conn,
    actor: dict,
    case: dict,
    evidence: list,
    *,
    for_update: bool = False,
) -> None:
    data_item_ids = {
        item.strip().split(":", 1)[1].strip()
        for item in evidence
        if item.strip().startswith("data-item:")
    }
    if not data_item_ids:
        return
    from services.therapeutic_assessment_consent_service import _can_read

    lock = " FOR UPDATE" if for_update and getattr(conn, "provider", None) == "mysql" else ""
    for item_id in sorted(data_item_ids):
        row = conn.execute(
            "SELECT * FROM therapeutic_assessment_data_items WHERE id = ?" + lock,
            (item_id,),
        ).fetchone()
        item = row_to_dict(row) if row is not None else None
        if (
            not item
            or str(item["case_id"]) != str(case["id"])
            or item["status"] != "active"
            or not _can_read(conn, actor, item)
        ):
            raise TherapeuticAssessmentError(
                "evidence_scope_error",
                "反馈引用了当前研究者未获授权的资料。",
                403,
            )


def _insert_feedback_version(
    conn,
    case: dict,
    actor: dict,
    fields: dict,
    *,
    supersedes_feedback_id: str | None = None,
) -> dict:
    version_no = int(
        conn.execute(
            "SELECT COALESCE(MAX(version_no), 0) + 1 AS n FROM therapeutic_assessment_feedback_versions WHERE case_id = ?",
            (case["id"],),
        ).fetchone()["n"]
    )
    feedback_id = new_id("ta_feedback")
    timestamp = now_iso()
    conn.execute(
        """
        INSERT INTO therapeutic_assessment_feedback_versions (
            id, case_id, version_no, author_id, source, status,
            feedback_layer, recipient_user_id, letter_title,
            observations_json, evidence_json, alternatives_json, uncertainty,
            next_step, human_discussion_json, participant_content,
            supersedes_feedback_id, created_at
        ) VALUES (?, ?, ?, ?, ?, 'draft', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            feedback_id,
            case["id"],
            version_no,
            str(actor["id"]),
            fields["source"],
            fields["feedback_layer"],
            fields["recipient_user_id"],
            fields["letter_title"],
            json_dumps(fields["observations"]),
            json_dumps(fields["evidence"]),
            json_dumps(fields["alternatives"]),
            fields["uncertainty"],
            fields["next_step"],
            json_dumps(fields["human_discussion"]),
            fields["participant_content"],
            supersedes_feedback_id,
            timestamp,
        ),
    )
    return row_to_dict(
        conn.execute(
            "SELECT * FROM therapeutic_assessment_feedback_versions WHERE id = ?",
            (feedback_id,),
        ).fetchone()
    )


def _case_row(conn, case_id: str, *, for_update: bool = False) -> dict:
    lock = " FOR UPDATE" if for_update and getattr(conn, "provider", None) == "mysql" else ""
    row = conn.execute("SELECT * FROM therapeutic_assessment_cases WHERE id = ?" + lock, (case_id,)).fetchone()
    if row is None:
        raise TherapeuticAssessmentError("not_found", "没有找到该协作记录。", 404)
    return row_to_dict(row)


def _authorization_scope(raw: str | None) -> dict:
    try:
        scope = json_loads(raw, {})
    except (ValueError, TypeError):
        return {}
    if not isinstance(scope, dict):
        return {}
    dimensions = {"case_ids", "complexity_scopes", "readiness_levels"} & scope.keys()
    if not dimensions:
        return {}
    for name in dimensions:
        entries = scope[name]
        if not isinstance(entries, list) or not entries or not all(isinstance(v, str) and v.strip() for v in entries):
            return {}
    # Legacy grants may predate snapshots. An incomplete snapshot, however, cannot prove scope.
    if "case_scope_snapshots" in scope:
        snapshots = scope["case_scope_snapshots"]
        if not isinstance(snapshots, dict) or not scope.get("case_ids") or set(snapshots) != set(scope["case_ids"]):
            return {}
    return scope


def _authorization_scope_matches(scope: dict, case: dict) -> bool:
    if not scope:
        return False
    case_ids = scope.get("case_ids", [])
    complexities = scope.get("complexity_scopes", [])
    readiness = scope.get("readiness_levels", [])
    snapshots = scope.get("case_scope_snapshots")
    if isinstance(snapshots, dict) and str(case["id"]) in snapshots:
        snapshot = snapshots[str(case["id"])]
        if not isinstance(snapshot, dict) or (
            str(snapshot.get("complexity_scope") or "") != str(case["complexity_scope"])
            or str(snapshot.get("readiness_level") or "") != str(case["readiness_level"])
        ):
            return False
    return (
        (not case_ids or str(case["id"]) in case_ids)
        and (not complexities or str(case["complexity_scope"]) in complexities)
        and (not readiness or str(case["readiness_level"]) in readiness)
    )


def _supervisor_has_case_scope(conn, actor_id: str, case: dict) -> bool:
    queue_scope = conn.execute(
        """
        SELECT 1 FROM therapeutic_assessment_work_queue
        WHERE case_id = ? AND assigned_user_id = ? AND status = 'claimed'
        LIMIT 1
        """,
        (str(case["id"]), actor_id),
    ).fetchone()
    if queue_scope is not None:
        return True
    researcher_id = str(case.get("assigned_researcher_id") or "")
    if not researcher_id:
        return False
    timestamp = now_iso()
    rows = rows_to_dicts(conn.execute(
        """
        SELECT a.scope_json FROM therapeutic_assessment_authorizations a
        JOIN users u ON u.id = a.user_id AND u.status = 'active' AND u.role IN ('researcher','supervisor','admin')
        WHERE a.user_id = ? AND a.supervisor_user_id = ? AND a.status = 'active'
          AND a.starts_at <= ? AND a.expires_at > ? AND a.evidence_ref <> ''
        """,
        (researcher_id, actor_id, timestamp, timestamp),
    ).fetchall())
    return any(
        _authorization_scope_matches(_authorization_scope(row.get("scope_json")), case)
        for row in rows
    )


def _can_read(conn, actor: dict, case: dict) -> bool:
    actor_id = str(actor["id"])
    role = str(actor.get("role") or "")
    return (
        actor_id == str(case["participant_user_id"])
        or role == "admin"
        or (role == "supervisor" and _supervisor_has_case_scope(conn, actor_id, case))
        or (role == "researcher" and actor_id == str(case.get("assigned_researcher_id") or ""))
    )


def _assert_read(conn, actor: dict, case: dict) -> None:
    if not _can_read(conn, actor, case):
        raise TherapeuticAssessmentError("not_found", "没有找到该协作记录。", 404)


def _assert_participant(actor: dict, case: dict) -> None:
    if str(actor["id"]) != str(case["participant_user_id"]):
        raise TherapeuticAssessmentError("forbidden", "只能修改自己的协作记录。", 403)


def _assert_researcher(conn, actor: dict, case: dict) -> None:
    role = str(actor.get("role") or "")
    if role not in FORMAL_ROLES:
        raise TherapeuticAssessmentError("forbidden", "该操作仅向正式研究角色开放。", 403)
    if role == "researcher" and str(actor["id"]) != str(case.get("assigned_researcher_id") or ""):
        raise TherapeuticAssessmentError("forbidden", "研究者只能处理分配给自己的记录。", 403)
    if role == "supervisor" and not _supervisor_has_case_scope(conn, str(actor["id"]), case):
        raise TherapeuticAssessmentError("not_found", "没有找到该协作记录。", 404)


def _is_integrity_error(exc: Exception) -> bool:
    if isinstance(exc, sqlite3.IntegrityError):
        return True
    if exc.__class__.__name__ != "IntegrityError":
        return False
    args = getattr(exc, "args", ())
    if not args:
        return True
    if isinstance(args[0], int):
        return args[0] == 1062
    return str(args[0]) == "1062" or not str(args[0]).isdigit()


def _event(conn, case_id: str, actor: dict, action: str, key: str, before: int | None, after: int | None, metadata: dict) -> None:
    try:
        conn.execute(
            """
            INSERT INTO therapeutic_assessment_events (
                id, case_id, actor_id, action, before_version, after_version,
                idempotency_key, metadata_json, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (new_id("ta_event"), case_id, str(actor["id"]), action, before, after, key, json_dumps(metadata), now_iso()),
        )
    except Exception as exc:
        if not _is_integrity_error(exc):
            raise
        lock_suffix = " FOR SHARE" if getattr(conn, "provider", "sqlite") == "mysql" else ""
        existing = conn.execute(
            "SELECT case_id, action FROM therapeutic_assessment_events WHERE actor_id = ? AND idempotency_key = ?" + lock_suffix,
            (str(actor["id"]), key),
        ).fetchone()
        if existing and existing["case_id"] == case_id and existing["action"] == action:
            raise TherapeuticAssessmentError("already_processed", "该操作已经处理。", 409) from exc
        raise TherapeuticAssessmentError("idempotency_conflict", "该提交标识已用于其它操作。", 409) from exc


def _expand_case(conn, case: dict) -> dict:
    item = dict(case)
    item["shared_scope"] = json_loads(item.pop("shared_scope_json", None), [])
    item["question_candidates"] = json_loads(item.pop("question_candidates_json", None), [])
    item["question_quality"] = json_loads(item.pop("question_quality_json", None), {})
    item["best_guess_notice"] = "最好猜测不是结论，可以随新资料修订或删除。"
    item["service_level"] = service_level(str(item.get("readiness_level") or "L0"))
    feedback = rows_to_dicts(
        conn.execute(
            "SELECT * FROM therapeutic_assessment_feedback_versions WHERE case_id = ? ORDER BY version_no",
            (item["id"],),
        ).fetchall()
    )
    for version in feedback:
        for field in ("observations", "evidence", "alternatives", "human_discussion"):
            version[field] = json_loads(version.pop(f"{field}_json", None), [])
    deliveries = rows_to_dicts(
        conn.execute(
            "SELECT * FROM therapeutic_assessment_feedback_deliveries WHERE case_id = ? ORDER BY sent_at",
            (item["id"],),
        ).fetchall()
    )
    responses = rows_to_dicts(
        conn.execute(
            "SELECT * FROM therapeutic_assessment_feedback_responses WHERE case_id = ? ORDER BY created_at",
            (item["id"],),
        ).fetchall()
    )
    for version in feedback:
        version["deliveries"] = [entry for entry in deliveries if entry["feedback_id"] == version["id"]]
        version["participant_responses"] = [entry for entry in responses if entry["feedback_id"] == version["id"]]
    item["feedback_versions"] = feedback
    item["actions"] = rows_to_dicts(
        conn.execute(
            "SELECT * FROM therapeutic_assessment_actions WHERE case_id = ? ORDER BY created_at",
            (item["id"],),
        ).fetchall()
    )
    for action in item["actions"]:
        action["stop_conditions"] = json_loads(action.pop("stop_conditions_json", None), [])
    item["boundary_notice"] = BOUNDARY_NOTICE
    item["efficacy_score"] = None
    return item


def _present_case(conn, case: dict, actor: dict) -> dict:
    from services.therapeutic_assessment_safety_service import _is_withdrawn

    if _is_withdrawn(case) or case.get("consent_status") != "active":
        # A closed record is a receipt, not permission to fetch its private history.
        return {
            **{key: case[key] for key in (
                "id", "status", "workflow_state", "consent_status", "version", "updated_at"
            )},
            "feedback_versions": [], "actions": [], "shared_scope": [],
            "boundary_notice": BOUNDARY_NOTICE,
        }
    item = _expand_case(conn, case)
    if str(actor.get("role") or "") in {"parent", "student"}:
        item["feedback_versions"] = [
            {
                "id": version["id"],
                "case_id": version["case_id"],
                "version_no": version["version_no"],
                "status": version["status"],
                "feedback_layer": version["feedback_layer"],
                "letter_title": version["letter_title"],
                "participant_content": version["participant_content"],
                "participant_response": (
                    version["participant_responses"][-1] if version["participant_responses"] else None
                ),
                "delivery_count": len(
                    [entry for entry in version["deliveries"] if entry["status"] == "sent"]
                ),
                "sent_at": version.get("sent_at"),
                "created_at": version["created_at"],
            }
            for version in item["feedback_versions"]
            if version["status"] == "sent"
        ]
        for field in ("qualification_evidence_ref", "supervision_evidence_ref", "ethics_evidence_ref"):
            item.pop(field, None)
        item.pop("risk_level", None)
        item["support_signal"] = (
            "needs_human_understanding"
            if item.get("status") == "support_required"
            or item.get("safety_state") in {"needs_human_review", "safety_path"}
            else "ordinary_flow"
        )
    return item


def _shared_scope(payload: dict) -> list[str]:
    scope = payload.get("shared_scope") if isinstance(payload, dict) else None
    if not isinstance(scope, list) or not scope or not all(isinstance(v, str) and v.strip() for v in scope):
        raise TherapeuticAssessmentError("validation_error", "请明确选择共享范围。")
    return scope


def _case_creation_receipt(conn, actor: dict, key: str, question: str, scope: list[str], complexity: str,
                           enrollment_id: str | None) -> dict | None:
    event = conn.execute(
        """SELECT case_id, action, metadata_json, before_version FROM therapeutic_assessment_events
           WHERE actor_id = ? AND idempotency_key = ?""",
        (actor["id"], key),
    ).fetchone()
    if not event:
        return None
    original = json_loads(event["metadata_json"], {})
    if event["action"] != "case_created" or not isinstance(original, dict) or original.get("shared_scope") != scope:
        raise TherapeuticAssessmentError("idempotency_conflict", "该标识已用于其他协作操作。", 409)
    case = _case_row(conn, event["case_id"])
    _assert_participant(actor, case)
    if (
        case["assessment_question"] != question or case["complexity_scope"] != complexity
        or case.get("enrollment_id") != enrollment_id
    ):
        raise TherapeuticAssessmentError("idempotency_conflict", "该标识已用于其他协作记录。", 409)
    return _present_case(conn, case, actor)


def create_case(actor: dict, payload: dict, idempotency_key: str) -> tuple[dict, int]:
    key = _idempotency(idempotency_key)
    if str(actor.get("role") or "") not in {"parent", "student"}:
        raise TherapeuticAssessmentError("forbidden", "协作问题由参与者本人发起。", 403)
    if not isinstance(payload, dict) or not isinstance(payload.get("assessment_question"), str):
        raise TherapeuticAssessmentError("validation_error", "请填写协作问题。")
    enrollment_id = payload.get("enrollment_id")
    if enrollment_id is not None and not isinstance(enrollment_id, str):
        raise TherapeuticAssessmentError("validation_error", "报名记录标识格式无效。")
    if payload.get("consent") is not True:
        raise TherapeuticAssessmentError("consent_required", "需要先同意本次共享范围。", 409)
    question = _required_text(payload, "assessment_question", 1000)
    scope = _shared_scope(payload)
    complexity = str(payload.get("complexity_scope") or "individual_adult_low_risk")
    if complexity not in ALLOWED_COMPLEXITY:
        raise TherapeuticAssessmentError("validation_error", "不支持的协作范围。")
    # 先保留幂等重放语义，再检查质量队列容量；队列暂停不能让一次已成功的
    # 创建请求在重试时变成失败。随后正式事务中再次检查，覆盖并发重放。
    with get_connection() as conn:
        existing = _case_creation_receipt(conn, actor, key, question, scope, complexity, enrollment_id)
        if existing:
            return existing, 200
    risk = check_text_risk([question], source="therapeutic_assessment")
    with get_connection() as conn:
        if not human_review_intake_open():
            raise TherapeuticAssessmentError(
                "human_review_not_open",
                "真人支持性复核暂未开放，可以先使用自助整理。",
                409,
            )
        try:
            assert_automation_allowed(conn, "therapeutic_intake")
        except SchedulerError as exc:
            raise TherapeuticAssessmentError(exc.code, exc.message, exc.status) from exc
    from services.therapeutic_assessment_quality_service import (
        assert_new_case_intake_allowed,
    )

    assert_new_case_intake_allowed()
    with get_connection() as conn:
        _lock_actor(conn, actor)
        existing = _case_creation_receipt(conn, actor, key, question, scope, complexity, enrollment_id)
        if existing:
            return existing, 200
        timestamp = now_iso()
        case_id = new_id("ta_case")
        needs_human_support = bool(risk["requires_review"]) or risk["risk_level"] in {"medium", "high"}
        status = "support_required" if needs_human_support else "open"
        conn.execute(
            """
            INSERT INTO therapeutic_assessment_cases (
                id, participant_user_id, enrollment_id, assessment_question,
                working_question, question_candidates_json, question_quality_json,
                shared_scope_json, consent_status, status, risk_level,
                workflow_state, hypothesis_state, safety_state,
                complexity_scope, readiness_level, assigned_researcher_id,
                version, created_by, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, '[]', '{}', ?, 'active', ?, ?, 'submitted', 'observations_only', ?,
                      ?, 'L0', ?, 1, ?, ?, ?)
            """,
            (
                # assigned_researcher_id 固定为 NULL：参与者不能自选研究者，
                # 研究者只能由督导/管理员通过 assign_case 分配，避免绕过分配门授予读权限。
                case_id, str(actor["id"]), payload.get("enrollment_id"), question, question,
                json_dumps(scope), status, risk["risk_level"],
                "needs_human_review" if needs_human_support else "low_risk",
                complexity,
                None, str(actor["id"]), timestamp, timestamp,
            ),
        )
        _event(
            conn,
            case_id,
            actor,
            "case_created",
            key,
            None,
            1,
            {
                "risk_level": risk["risk_level"],
                "shared_scope": scope,
                "workflow_state": "submitted",
                "hypothesis_state": "observations_only",
                "safety_state": "needs_human_review" if needs_human_support else "low_risk",
            },
        )
        write_audit_log(conn, "therapeutic_assessment_case_created", str(actor["id"]), "therapeutic_assessment_case", case_id, {"risk_level": risk["risk_level"], "consent_status": "active"})
        if needs_human_support:
            ta_risk = {**risk, "requires_review": True, "requires_human_review": True}
            create_risk_review_record(
                conn,
                str(actor["id"]),
                "therapeutic_assessment_case",
                case_id,
                ta_risk,
            )
        conn.commit()
        result = _present_case(conn, _case_row(conn, case_id), actor)
    return result, 201


def _case_scope_clause(conn, actor: dict) -> tuple[str, tuple]:
    """Scope alias c before counting or paging; competency alone never grants a case."""
    role, uid = actor.get("role"), str(actor["id"])
    if role in {"parent", "student"}:
        return "c.participant_user_id = ?", (uid,)
    if role == "researcher":
        return "c.assigned_researcher_id = ?", (uid,)
    if role == "admin":
        return "1 = 1", ()
    if role != "supervisor":
        raise TherapeuticAssessmentError("forbidden", "当前角色不能查看协作记录。", 403)

    # Scope snapshots have variable JSON shapes. Validate them with the same
    # matcher used for individual reads, without loading question or feedback text.
    now = now_iso()
    grants = conn.execute(
        """SELECT c.id, c.complexity_scope, c.readiness_level, a.scope_json
           FROM therapeutic_assessment_authorizations a
           JOIN users u ON u.id = a.user_id AND u.status = 'active'
                AND u.role IN ('researcher','supervisor','admin')
           JOIN therapeutic_assessment_cases c ON c.assigned_researcher_id = a.user_id
           WHERE a.supervisor_user_id = ? AND a.status = 'active' AND a.evidence_ref <> ''
             AND a.starts_at <= ? AND a.expires_at > ?""", (uid, now, now)
    ).fetchall()
    ids = sorted({
        row["id"] for row in grants
        if _authorization_scope_matches(_authorization_scope(row["scope_json"]), row)
    })
    claimed = """EXISTS (SELECT 1 FROM therapeutic_assessment_work_queue q
                 WHERE q.case_id = c.id AND q.assigned_user_id = ? AND q.status = 'claimed')"""
    if not ids:
        return claimed, (uid,)
    marks = ", ".join("?" for _ in ids)
    return f"({claimed} OR c.id IN ({marks}))", (uid, *ids)


def list_cases(actor: dict, *, limit=50, offset=0) -> dict:
    actor = _formal_actor(actor)
    limit = _page_number(limit, "limit", minimum=1, maximum=200)
    offset = _page_number(offset, "offset")
    with get_connection() as conn:
        clause, params = _case_scope_clause(conn, actor)
        source = f"""FROM therapeutic_assessment_cases c
                     JOIN users u ON u.id = c.participant_user_id AND u.status = 'active'
                     WHERE {clause}"""
        total = conn.execute(f"SELECT COUNT(*) AS n {source}", params).fetchone()["n"]
        rows = conn.execute(
            f"SELECT c.* {source} ORDER BY c.created_at DESC, c.id DESC LIMIT ? OFFSET ?",
            (*params, limit, offset),
        ).fetchall()
        items = [_present_case(conn, row_to_dict(row), actor) for row in rows]
        write_audit_log(conn, "therapeutic_assessment_cases_viewed", str(actor["id"]),
                        "therapeutic_assessment_case", "list", {"count": len(items)})
        conn.commit()
    return {"items": items, "count": len(items), "total": total, "limit": limit,
            "offset": offset, "boundary_notice": BOUNDARY_NOTICE}


def get_case(actor: dict, case_id: str) -> dict:
    actor = _formal_actor(actor)
    with get_connection() as conn:
        case = _case_row(conn, case_id)
        _assert_read(conn, actor, case)
        if not conn.execute("SELECT 1 FROM users WHERE id = ? AND status = 'active'",
                            (case["participant_user_id"],)).fetchone():
            raise TherapeuticAssessmentError("not_found", "没有找到该协作记录。", 404)
        result = _present_case(conn, case, actor)
        write_audit_log(conn, "therapeutic_assessment_case_viewed", str(actor["id"]), "therapeutic_assessment_case", case_id, {})
        conn.commit()
        return result


def _participant_case_for_update(conn, actor: dict, case_id: str, *, withdrawing: bool = False) -> dict:
    """Serialize ordinary participant writes against one another and both exit routes."""
    from services.therapeutic_assessment_safety_service import _is_withdrawn

    _lock_actor(conn, actor)
    case = _case_row(conn, case_id, for_update=True)
    _assert_participant(actor, case)
    if _is_withdrawn(case) or (not withdrawing and case["consent_status"] != "active"):
        raise TherapeuticAssessmentError("withdrawn", "该协作已经撤回或授权失效，不能再变更。", 409)
    return case


def update_scope(actor: dict, case_id: str, payload: dict, idempotency_key: str) -> dict:
    key = _idempotency(idempotency_key)
    scope = _shared_scope(payload)
    expected = payload.get("expected_version")
    if type(expected) is not int or expected < 1:
        raise TherapeuticAssessmentError("validation_error", "需要有效的协作版本号。")
    actor = _formal_actor(actor)
    with get_connection() as conn:
        case = _participant_case_for_update(conn, actor, case_id)
        if _operation_receipt(conn, actor, key, case, "scope_updated", before=expected, shared_scope=scope):
            return _present_case(conn, case, actor)
        if int(case["version"]) != expected:
            raise TherapeuticAssessmentError("version_conflict", "记录已更新，请刷新后重试。", 409)
        updated_at = now_iso()
        cursor = conn.execute(
            "UPDATE therapeutic_assessment_cases SET shared_scope_json = ?, version = version + 1, updated_at = ? WHERE id = ? AND version = ?",
            (json_dumps(scope), updated_at, case_id, expected),
        )
        if cursor.rowcount != 1:
            raise TherapeuticAssessmentError("version_conflict", "记录已更新，请刷新后重试。", 409)
        _event(conn, case_id, actor, "scope_updated", key, expected, expected + 1, {"shared_scope": scope})
        write_audit_log(conn, "therapeutic_assessment_scope_updated", str(actor["id"]), "therapeutic_assessment_case", case_id, {"before_version": expected, "after_version": expected + 1})
        result = _present_case(conn, _case_row(conn, case_id), actor)
        conn.commit()
        return result


def participant_transition(actor: dict, case_id: str, payload: dict, idempotency_key: str, action: str) -> dict:
    key = _idempotency(idempotency_key)
    if not isinstance(payload, dict) or action not in {"withdraw", "disagree"}:
        raise TherapeuticAssessmentError("validation_error", "请提供有效的参与者操作。")
    expected = payload.get("expected_version")
    if expected is not None and (type(expected) is not int or expected < 1):
        raise TherapeuticAssessmentError("validation_error", "协作版本号应为正整数。")
    raw_note = payload.get("note")
    note = raw_note.strip() if isinstance(raw_note, str) else ""
    if action == "disagree" and (not note or len(note) > 1000):
        raise TherapeuticAssessmentError("validation_error", "请用1至1000字简要说明不同意见。")
    actor = _formal_actor(actor)
    with get_connection() as conn:
        case = _participant_case_for_update(conn, actor, case_id, withdrawing=action == "withdraw")
        receipt = _operation_receipt(conn, actor, key, case, action, before=expected, note_length=len(note))
        if receipt is not None:
            if action != "disagree" or note != case.get("disagreement_note"):
                raise TherapeuticAssessmentError("idempotency_conflict", "意见已更新，请重新读取。", 409)
            return _present_case(conn, case, actor)
        before = int(case["version"])
        if expected is not None and expected != before:
            raise TherapeuticAssessmentError("version_conflict", "记录已更新，请刷新后重试。", 409)
        status = "withdrawn" if action == "withdraw" else case["status"]
        consent = "withdrawn" if action == "withdraw" else case["consent_status"]
        workflow = (
            "withdrawn"
            if action == "withdraw"
            else "revision_requested"
            if case.get("workflow_state") == "participant_check"
            else case.get("workflow_state")
        )
        timestamp = now_iso()
        cursor = conn.execute(
            """
            UPDATE therapeutic_assessment_cases
            SET status = ?, consent_status = ?, workflow_state = ?, disagreement_note = ?,
                withdrawn_at = ?, version = version + 1, updated_at = ?
            WHERE id = ? AND version = ?
            """,
            (
                status,
                consent,
                workflow,
                note if action == "disagree" else case.get("disagreement_note"),
                timestamp if action == "withdraw" else case.get("withdrawn_at"),
                timestamp,
                case_id,
                before,
            ),
        )
        if cursor.rowcount != 1:
            raise TherapeuticAssessmentError("version_conflict", "记录已更新，请刷新后重试。", 409)
        _event(conn, case_id, actor, action, key, before, before + 1, {"note_length": len(note)})
        write_audit_log(conn, f"therapeutic_assessment_{action}", str(actor["id"]), "therapeutic_assessment_case", case_id, {"before_version": before, "after_version": before + 1})
        result = _present_case(conn, _case_row(conn, case_id), actor)
        conn.commit()
        return result


def _formal_actor(actor: dict) -> dict:
    """A display role is not a qualification to operate on a participant's case."""
    if not actor.get("showcase_access") and "original_role" not in actor:
        return actor
    return {"id": actor["id"], "role": actor.get("original_role")}


def _case_for_management(conn, actor: dict, case_id: str) -> dict:
    _lock_actor(conn, actor)
    case = _case_row(conn, case_id, for_update=True)
    _assert_read(conn, actor, case)
    if case["status"] == "withdrawn" or case["consent_status"] != "active":
        raise TherapeuticAssessmentError("consent_withdrawn", "协作授权已撤回，不能继续分配或登记。", 409)
    return case


def assign_case(actor: dict, case_id: str, payload: dict, idempotency_key: str) -> dict:
    key = _idempotency(idempotency_key)
    actor = _formal_actor(actor)
    if str(actor.get("role") or "") not in REVIEW_ROLES:
        raise TherapeuticAssessmentError("forbidden", "只有督导或管理员可以分配记录。", 403)
    researcher_id = _required_text(payload, "researcher_id", 128)
    with get_connection() as conn:
        case = _case_for_management(conn, actor, case_id)
        if _operation_receipt(conn, actor, key, case, "assigned", researcher_id=researcher_id):
            return _present_case(conn, case, actor)
        staff = conn.execute("SELECT role, status FROM users WHERE id = ?", (researcher_id,)).fetchone()
        if not staff or staff["role"] not in FORMAL_ROLES or staff["status"] != "active":
            raise TherapeuticAssessmentError("validation_error", "请选择在岗的研究团队成员。")
        before = int(case["version"])
        conn.execute("UPDATE therapeutic_assessment_cases SET assigned_researcher_id = ?, version = version + 1, updated_at = ? WHERE id = ?", (researcher_id, now_iso(), case_id))
        _event(conn, case_id, actor, "assigned", key, before, before + 1, {"researcher_id": researcher_id})
        write_audit_log(conn, "therapeutic_assessment_assigned", str(actor["id"]), "therapeutic_assessment_case", case_id, {"researcher_id": researcher_id})
        conn.commit()
        return _present_case(conn, _case_row(conn, case_id), actor)


def set_readiness(actor: dict, case_id: str, payload: dict, idempotency_key: str) -> dict:
    key = _idempotency(idempotency_key)
    actor = _formal_actor(actor)
    if str(actor.get("role") or "") not in REVIEW_ROLES:
        raise TherapeuticAssessmentError("forbidden", "只有督导或管理员可登记人工门禁证据。", 403)
    refs = {name: _required_text(payload, name, 500) for name in ("qualification_evidence_ref", "supervision_evidence_ref", "ethics_evidence_ref")}
    with get_connection() as conn:
        case = _case_for_management(conn, actor, case_id)
        if _operation_receipt(conn, actor, key, case, "readiness_confirmed", **refs):
            return _present_case(conn, case, actor)
        if case["risk_level"] != "low" or case["complexity_scope"] != "individual_adult_low_risk":
            raise TherapeuticAssessmentError("external_gate_required", "该范围仍需D01-D26资格、督导和伦理门禁，不能进入发送阶段。", 409)
        before = int(case["version"])
        conn.execute(
            """
            UPDATE therapeutic_assessment_cases SET readiness_level = 'L2',
                qualification_evidence_ref = ?, supervision_evidence_ref = ?,
                ethics_evidence_ref = ?, version = version + 1, updated_at = ? WHERE id = ?
            """,
            (refs["qualification_evidence_ref"], refs["supervision_evidence_ref"], refs["ethics_evidence_ref"], now_iso(), case_id),
        )
        _event(conn, case_id, actor, "readiness_confirmed", key, before, before + 1, refs)
        write_audit_log(conn, "therapeutic_assessment_readiness_confirmed", str(actor["id"]), "therapeutic_assessment_case", case_id, {"evidence_refs_recorded": True})
        conn.commit()
        return _present_case(conn, _case_row(conn, case_id), actor)


def _lock_actor(conn, actor: dict) -> str:
    """Serialize this actor's idempotency namespace before locking any individual item."""
    mysql = getattr(conn, "provider", None) == "mysql"
    lock = " FOR UPDATE" if mysql else ""
    if not mysql:
        conn.execute("BEGIN IMMEDIATE")
    user = conn.execute("SELECT role, status FROM users WHERE id = ?" + lock, (actor["id"],)).fetchone()
    if not user or user["status"] != "active" or user["role"] != actor.get("original_role", actor["role"]):
        raise TherapeuticAssessmentError("forbidden", "账号状态已变更，请重新登录。", 403)
    return lock


def _feedback_for_change(conn, actor: dict, feedback_id: str) -> tuple[dict, dict]:
    lock = _lock_actor(conn, actor)
    row = conn.execute(
        "SELECT * FROM therapeutic_assessment_feedback_versions WHERE id = ?" + lock, (feedback_id,)
    ).fetchone()
    if not row:
        raise TherapeuticAssessmentError("not_found", "没有找到反馈版本。", 404)
    feedback = row_to_dict(row)
    return feedback, _case_row(conn, feedback["case_id"], for_update=True)


def _assert_draft_allowed(conn, actor: dict, case: dict) -> None:
    from services.therapeutic_assessment_competency_service import assert_task_authorized
    from services.therapeutic_assessment_safety_service import assert_normal_flow_allowed

    _assert_researcher(conn, actor, case)
    assert_normal_flow_allowed(conn, case)
    assert_task_authorized(conn, actor, case, "feedback_draft")
    if case["status"] in {"withdrawn", "support_required"} or case["consent_status"] != "active":
        raise TherapeuticAssessmentError("invalid_state", "当前记录不能创建普通反馈。", 409)


def _recheck_feedback_sources(conn, feedback: dict, case: dict) -> None:
    """Revalidate the original author's sources, without granting the reviewer access."""
    try:
        evidence = json_loads(feedback["evidence_json"], [])
    except (ValueError, TypeError):
        evidence = None
    if not isinstance(evidence, list) or not evidence or not all(isinstance(ref, str) and ref.strip() for ref in evidence):
        raise TherapeuticAssessmentError("evidence_scope_error", "反馈依据需要重新核对。", 403)
    if not any(ref.strip().startswith("data-item:") for ref in evidence):
        return
    author = conn.execute(
        "SELECT id, role, status FROM users WHERE id = ?", (feedback["author_id"],)
    ).fetchone()
    if not author or author["status"] != "active" or author["role"] not in FORMAL_ROLES:
        raise TherapeuticAssessmentError("evidence_scope_error", "反馈资料授权需要重新核对。", 403)
    _assert_feedback_evidence_authorized(conn, row_to_dict(author), case, evidence, for_update=True)


def _operation_receipt(
    conn, actor: dict, key: str, case: dict, action: str, *, before: int | None = None, **identity,
) -> dict | None:
    """A key spans actor + action + object. It is never sufficient as a lookup by itself."""
    event = conn.execute(
        """SELECT case_id, action, metadata_json, before_version FROM therapeutic_assessment_events
           WHERE actor_id = ? AND idempotency_key = ?""",
        (actor["id"], key),
    ).fetchone()
    if not event:
        return None
    metadata = json_loads(event["metadata_json"], {})
    if (
        event["case_id"] != case["id"] or event["action"] != action
        or (before is not None and event["before_version"] != before)
        or not isinstance(metadata, dict)
        or any(metadata.get(name) != value for name, value in identity.items())
    ):
        raise TherapeuticAssessmentError("idempotency_conflict", "该提交标识已用于其他协作操作。", 409)
    return metadata


def _draft_receipt(conn, actor: dict, key: str, case: dict, fields: dict, previous_id: str | None = None) -> dict | None:
    action = "feedback_revised" if previous_id else "feedback_drafted"
    receipt = _operation_receipt(conn, actor, key, case, action, supersedes_feedback_id=previous_id)
    if receipt is None:
        return None
    version = conn.execute(
        """SELECT * FROM therapeutic_assessment_feedback_versions
           WHERE id = ? AND case_id = ? AND author_id = ?""",
        (receipt.get("feedback_id"), case["id"], actor["id"]),
    ).fetchone()
    if not version or version["supersedes_feedback_id"] != previous_id:
        raise TherapeuticAssessmentError("idempotency_conflict", "未能确认原反馈版本。", 409)
    # Compare with immutable draft content, not with mutable status or later reviews.
    for name, value in fields.items():
        if name in {"observations", "evidence", "alternatives", "human_discussion"}:
            prior = json_loads(version[name + "_json"], [])
        else:
            prior = version[name]
        if prior != value:
            raise TherapeuticAssessmentError("idempotency_conflict", "草稿内容已变化，请重新提交。", 409)
    return row_to_dict(version)


def _feedback_risk(fields: dict) -> dict:
    return check_text_risk(
        [fields["letter_title"], fields["participant_content"], fields["next_step"]],
        source="therapeutic_assessment_feedback",
    )


def _route_feedback_risk(conn, actor: dict, case: dict, risk: dict) -> None:
    """Run before any draft or delivery write. Only the human review is committed on denial."""
    if not (risk["requires_review"] or risk.get("requires_human_review")
            or risk["risk_level"] in {"medium", "high"}):
        return
    create_risk_review_record(
        conn, str(case["participant_user_id"]), "therapeutic_assessment_feedback_attempt", case["id"],
        {**risk, "requires_review": True, "requires_human_review": True},
    )
    write_audit_log(conn, "therapeutic_assessment_feedback_risk_queued", str(actor["id"]),
                    "therapeutic_assessment_case", case["id"], {"risk_level": risk["risk_level"]})
    conn.commit()
    raise TherapeuticAssessmentError("risk_review_required", "反馈文本触发安全复核，不能进入普通发送流程。", 409)


def _assert_current_delivery(conn, actor: dict, case: dict, feedback: dict) -> None:
    from services.therapeutic_assessment_safety_service import _is_withdrawn

    if _is_withdrawn(case) or not conn.execute(
        "SELECT 1 FROM users WHERE id = ? AND status = 'active'", (case["participant_user_id"],)
    ).fetchone():
        raise TherapeuticAssessmentError("consent_withdrawn", "协作授权已失效，不能发送。", 409)
    newer = conn.execute(
        """SELECT 1 FROM therapeutic_assessment_feedback_versions
           WHERE case_id = ? AND version_no > ? AND (feedback_layer = ? OR supersedes_feedback_id = ?)
           LIMIT 1""",
        (case["id"], feedback["version_no"], feedback["feedback_layer"], feedback["id"]),
    ).fetchone()
    if newer:
        raise TherapeuticAssessmentError("version_conflict", "已有新版反馈，请重新复核。", 409)
    if case.get("risk_level") in {"medium", "high"}:
        raise TherapeuticAssessmentError("human_support_required", "当前记录需要真人复核。", 409)
    _route_feedback_risk(conn, actor, case, _feedback_risk(feedback))


def create_feedback(actor: dict, case_id: str, payload: dict, idempotency_key: str) -> tuple[dict, int]:
    actor = _formal_actor(actor)
    key = _idempotency(idempotency_key)
    with get_connection() as conn:
        case = _case_row(conn, case_id)
        _assert_draft_allowed(conn, actor, case)
        fields = _feedback_fields(case, payload)
        _assert_feedback_evidence_authorized(conn, actor, case, fields["evidence"])
    risk = _feedback_risk(fields)
    with get_connection() as conn:
        _lock_actor(conn, actor)
        case = _case_row(conn, case_id, for_update=True)
        _assert_draft_allowed(conn, actor, case)
        _assert_feedback_evidence_authorized(conn, actor, case, fields["evidence"], for_update=True)
        _route_feedback_risk(conn, actor, case, risk)
        version = _draft_receipt(conn, actor, key, case, fields)
        if version:
            return version, 200
        result = _insert_feedback_version(conn, case, actor, fields)
        conn.execute(
            "UPDATE therapeutic_assessment_cases SET workflow_state = 'feedback_draft', updated_at = ? WHERE id = ?",
            (now_iso(), case_id),
        )
        _event(conn, case_id, actor, "feedback_drafted", key, case["version"], case["version"], {"feedback_id": result["id"], "source": fields["source"], "layer": fields["feedback_layer"]})
        write_audit_log(conn, "therapeutic_assessment_feedback_drafted", str(actor["id"]), "therapeutic_assessment_feedback", result["id"], {"case_id": case_id, "source": fields["source"], "layer": fields["feedback_layer"]})
        conn.commit()
    return result, 201


def review_feedback(actor: dict, feedback_id: str, payload: dict, idempotency_key: str) -> dict:
    key = _idempotency(idempotency_key)
    actor = _formal_actor(actor)
    if str(actor.get("role") or "") not in REVIEW_ROLES:
        raise TherapeuticAssessmentError("forbidden", "发送前必须由督导或管理员人工复核。", 403)
    decision = str(payload.get("decision") or "")
    if decision not in {"approved", "changes_requested"}:
        raise TherapeuticAssessmentError("validation_error", "人工复核结论不受支持。")
    with get_connection() as conn:
        feedback, case = _feedback_for_change(conn, actor, feedback_id)
        from services.therapeutic_assessment_competency_service import (
            assert_task_authorized,
        )

        _assert_researcher(conn, actor, case)
        assert_task_authorized(conn, actor, case, "feedback_review")
        if _operation_receipt(conn, actor, key, case, f"feedback_{decision}", feedback_id=feedback_id):
            return feedback
        from services.therapeutic_assessment_safety_service import assert_normal_flow_allowed

        assert_normal_flow_allowed(conn, case)
        if case["readiness_level"] != "L2":
            raise TherapeuticAssessmentError("readiness_gate", "L0/L1记录不能进入人工确认和发送。", 409)
        if feedback["status"] != "draft":
            raise TherapeuticAssessmentError("invalid_state", "只有草稿版本可以复核；如需修改，请新建版本。", 409)
        if case["consent_status"] != "active" or case["status"] == "withdrawn":
            raise TherapeuticAssessmentError("consent_withdrawn", "参与者已撤回，不能复核。", 409)
        if str(feedback["author_id"]) == str(actor["id"]):
            raise TherapeuticAssessmentError("self_review_forbidden", "起草人不能复核自己撰写的反馈。", 403)
        if decision == "approved":
            _recheck_feedback_sources(conn, feedback, case)
        status = "reviewed" if decision == "approved" else "draft"
        conn.execute("UPDATE therapeutic_assessment_feedback_versions SET status = ?, reviewed_by = ?, reviewed_at = ? WHERE id = ?", (status, str(actor["id"]), now_iso(), feedback_id))
        conn.execute(
            "UPDATE therapeutic_assessment_cases SET workflow_state = ?, updated_at = ? WHERE id = ?",
            ("professional_review" if decision == "approved" else "feedback_draft", now_iso(), case["id"]),
        )
        _event(conn, case["id"], actor, f"feedback_{decision}", key, case["version"], case["version"], {"feedback_id": feedback_id})
        write_audit_log(conn, f"therapeutic_assessment_feedback_{decision}", str(actor["id"]), "therapeutic_assessment_feedback", feedback_id, {"case_id": case["id"]})
        conn.commit()
        return row_to_dict(conn.execute("SELECT * FROM therapeutic_assessment_feedback_versions WHERE id = ?", (feedback_id,)).fetchone())


def _insert_feedback_delivery(conn, feedback: dict, case: dict, actor: dict, key: str) -> dict:
    timestamp = now_iso()
    sequence = int(
        conn.execute(
            "SELECT COALESCE(MAX(sequence_no), 0) + 1 AS n FROM therapeutic_assessment_feedback_deliveries WHERE feedback_id = ?",
            (feedback["id"],),
        ).fetchone()["n"]
    )
    delivery_id = new_id("ta_delivery")
    conn.execute(
        """
        INSERT INTO therapeutic_assessment_feedback_deliveries (
            id, feedback_id, case_id, recipient_user_id, sequence_no, status,
            sent_by, sent_at, idempotency_key, created_at
        ) VALUES (?, ?, ?, ?, ?, 'sent', ?, ?, ?, ?)
        """,
        (
            delivery_id,
            feedback["id"],
            case["id"],
            feedback.get("recipient_user_id") or case["participant_user_id"],
            sequence,
            str(actor["id"]),
            timestamp,
            key,
            timestamp,
        ),
    )
    return row_to_dict(
        conn.execute(
            "SELECT * FROM therapeutic_assessment_feedback_deliveries WHERE id = ?",
            (delivery_id,),
        ).fetchone()
    )


def send_feedback(actor: dict, feedback_id: str, idempotency_key: str) -> dict:
    key = _idempotency(idempotency_key)
    actor = _formal_actor(actor)
    if str(actor.get("role") or "") not in REVIEW_ROLES:
        raise TherapeuticAssessmentError("forbidden", "只有人工复核角色可以发送。", 403)
    with get_connection() as conn:
        feedback, case = _feedback_for_change(conn, actor, feedback_id)
        from services.therapeutic_assessment_competency_service import (
            assert_task_authorized,
        )

        _assert_researcher(conn, actor, case)
        assert_task_authorized(conn, actor, case, "feedback_review")
        if _operation_receipt(conn, actor, key, case, "feedback_sent", feedback_id=feedback_id):
            return feedback
        from services.therapeutic_assessment_safety_service import assert_normal_flow_allowed

        assert_normal_flow_allowed(conn, case)
        if feedback["status"] != "reviewed" or case["readiness_level"] != "L2":
            raise TherapeuticAssessmentError("human_review_required", "反馈尚未完成人工复核。", 409)
        if case["consent_status"] != "active" or case["status"] == "withdrawn":
            raise TherapeuticAssessmentError("consent_withdrawn", "参与者已撤回，不能发送。", 409)
        _recheck_feedback_sources(conn, feedback, case)
        _assert_current_delivery(conn, actor, case, feedback)
        from services.publication_gate_service import (
            PublicationGateError,
            assert_candidate_approved,
            evaluate_candidate,
            mark_published,
        )

        try:
            candidate = evaluate_candidate(
                conn,
                actor,
                channel="therapeutic_feedback",
                subject_type="therapeutic_assessment_feedback",
                subject_id=feedback_id,
                recipient_user_id=str(
                    feedback.get("recipient_user_id") or case["participant_user_id"]
                ),
                content={
                    "title": feedback["letter_title"],
                    "participant_content": feedback["participant_content"],
                    "next_step": feedback["next_step"],
                },
                source_refs=json_loads(feedback["evidence_json"], []),
                idempotency_key=f"therapeutic-feedback:{key}",
                context={
                    "permission_granted": True,
                    "consent_active": case["consent_status"] == "active",
                    "recipient_matches_scope": str(
                        feedback.get("recipient_user_id")
                        or case["participant_user_id"]
                    )
                    == str(case["participant_user_id"]),
                    "source_authorized": True,
                    "language_checked": True,
                    "responsible_role": str(actor.get("role") or ""),
                    "publisher_id": str(actor["id"]),
                    "author_id": str(feedback["author_id"]),
                    "reviewer_id": str(feedback.get("reviewed_by") or ""),
                    "human_reviewed": bool(feedback.get("reviewed_by")),
                    "risk_level": str(case.get("risk_level") or "low"),
                    "high_risk_reviewed": False,
                    "ordinary_training_path": False,
                    "multi_party": False,
                },
            )
            assert_candidate_approved(candidate)
        except PublicationGateError as exc:
            conn.commit()
            raise TherapeuticAssessmentError(
                exc.code,
                exc.message,
                exc.status,
                exc.details,
            ) from exc
        timestamp = now_iso()
        _insert_feedback_delivery(conn, feedback, case, actor, key)
        conn.execute("UPDATE therapeutic_assessment_feedback_versions SET status = 'sent', sent_at = ? WHERE id = ?", (timestamp, feedback_id))
        conn.execute(
            "UPDATE therapeutic_assessment_cases SET status = 'feedback_sent', workflow_state = 'participant_check', updated_at = ? WHERE id = ?",
            (timestamp, case["id"]),
        )
        sent_feedback = row_to_dict(
            conn.execute(
                "SELECT * FROM therapeutic_assessment_feedback_versions WHERE id = ?",
                (feedback_id,),
            ).fetchone()
        )
        from services.therapeutic_assessment_quality_service import enqueue_quality_review

        enqueue_quality_review(conn, sent_feedback, case)
        mark_published(conn, candidate["id"], actor)
        _event(conn, case["id"], actor, "feedback_sent", key, case["version"], case["version"], {"feedback_id": feedback_id})
        write_audit_log(conn, "therapeutic_assessment_feedback_sent", str(actor["id"]), "therapeutic_assessment_feedback", feedback_id, {"case_id": case["id"], "human_reviewed": True})
        conn.commit()
        return sent_feedback


def submit_feedback_response(actor: dict, feedback_id: str, payload: dict, idempotency_key: str) -> tuple[dict, int]:
    key = _idempotency(idempotency_key)
    recognition = str(payload.get("recognition") or "")
    if recognition not in set(_feedback_policy().get("recognition_options") or []):
        raise TherapeuticAssessmentError("validation_error", "反馈核对选项不受支持。")
    disagreement = str(payload.get("disagreement_note") or "").strip()[:2000]
    if recognition == "not_like" and not disagreement:
        raise TherapeuticAssessmentError("disagreement_note_required", "选择“不像”时，请写下不一致之处。", 422)
    with get_connection() as conn:
        feedback, case = _feedback_for_change(conn, actor, feedback_id)
        _assert_participant(actor, case)
        if feedback["status"] != "sent" or feedback.get("withdrawn_at"):
            raise TherapeuticAssessmentError("feedback_not_available", "这份反馈当前不能核对。", 409)
        receipt = _operation_receipt(
            conn, actor, key, case, "feedback_response_recorded", feedback_id=feedback_id, recognition=recognition,
        )
        existing = conn.execute(
            "SELECT * FROM therapeutic_assessment_feedback_responses WHERE participant_user_id = ? AND idempotency_key = ?",
            (str(actor["id"]), key),
        ).fetchone()
        if receipt or existing:
            if (
                not receipt or not existing or existing["feedback_id"] != feedback_id or existing["case_id"] != case["id"]
                or existing["recognition"] != recognition or (existing["disagreement_note"] or "") != disagreement
            ):
                raise TherapeuticAssessmentError("idempotency_conflict", "该提交标识已用于其他核对内容。", 409)
            return row_to_dict(existing), 200
        if case["consent_status"] != "active" or case["status"] == "withdrawn":
            raise TherapeuticAssessmentError("consent_withdrawn", "已撤回的协作不能继续核对。", 409)
        latest = conn.execute(
            "SELECT id FROM therapeutic_assessment_feedback_responses WHERE feedback_id = ? AND participant_user_id = ? ORDER BY created_at DESC LIMIT 1",
            (feedback_id, str(actor["id"])),
        ).fetchone()
        response_id = new_id("ta_response")
        timestamp = now_iso()
        conn.execute(
            """
            INSERT INTO therapeutic_assessment_feedback_responses (
                id, feedback_id, case_id, participant_user_id, recognition,
                disagreement_note, supersedes_response_id, idempotency_key, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                response_id,
                feedback_id,
                case["id"],
                str(actor["id"]),
                recognition,
                disagreement or None,
                latest["id"] if latest else None,
                key,
                timestamp,
            ),
        )
        next_workflow = "revision_requested" if recognition in {"partly_like", "not_like"} else "participant_check"
        conn.execute(
            """
            UPDATE therapeutic_assessment_cases
            SET workflow_state = ?, disagreement_note = CASE WHEN ? = '' THEN disagreement_note ELSE ? END,
                version = version + 1, updated_at = ?
            WHERE id = ?
            """,
            (next_workflow, disagreement, disagreement, timestamp, case["id"]),
        )
        _event(conn, case["id"], actor, "feedback_response_recorded", key, case["version"], int(case["version"]) + 1, {"feedback_id": feedback_id, "recognition": recognition})
        write_audit_log(conn, "therapeutic_assessment_feedback_response_recorded", str(actor["id"]), "therapeutic_assessment_feedback", feedback_id, {"case_id": case["id"], "recognition": recognition, "disagreement_present": bool(disagreement)})
        conn.commit()
        return row_to_dict(
            conn.execute(
                "SELECT * FROM therapeutic_assessment_feedback_responses WHERE id = ?",
                (response_id,),
            ).fetchone()
        ), 201


def revise_feedback(actor: dict, feedback_id: str, payload: dict, idempotency_key: str) -> tuple[dict, int]:
    actor = _formal_actor(actor)
    key = _idempotency(idempotency_key)
    reason = _required_text(payload, "revision_reason", 1000)
    with get_connection() as conn:
        previous, case = _feedback_for_change(conn, actor, feedback_id)
        _assert_draft_allowed(conn, actor, case)
        expected = _expected_version(payload, "expected_lifecycle_version")
        if expected != int(previous.get("lifecycle_version") or 1):
            raise TherapeuticAssessmentError("version_conflict", "反馈版本已变化，请重新读取。", 409)
        merged = {
            "source": "human",
            "feedback_layer": payload.get("feedback_layer") or previous["feedback_layer"],
            "recipient_user_id": previous.get("recipient_user_id") or case["participant_user_id"],
            "letter_title": payload.get("letter_title") or previous["letter_title"],
            "observations": payload.get("observations", json_loads(previous["observations_json"], [])),
            "evidence": payload.get("evidence", json_loads(previous["evidence_json"], [])),
            "alternatives": payload.get("alternatives", json_loads(previous["alternatives_json"], [])),
            "uncertainty": payload.get("uncertainty") or previous["uncertainty"],
            "next_step": payload.get("next_step") or previous["next_step"],
            "human_discussion": payload.get("human_discussion", json_loads(previous["human_discussion_json"], [])),
            "participant_content": payload.get("participant_content") or previous["participant_content"],
        }
        fields = _feedback_fields(case, merged)
        _assert_feedback_evidence_authorized(conn, actor, case, fields["evidence"], for_update=True)
        replay = _draft_receipt(conn, actor, key, case, fields, previous_id=feedback_id)
        if replay:
            return replay, 200
        _route_feedback_risk(conn, actor, case, _feedback_risk(fields))
        revised = _insert_feedback_version(conn, case, actor, fields, supersedes_feedback_id=feedback_id)
        conn.execute(
            "UPDATE therapeutic_assessment_cases SET workflow_state = 'feedback_draft', updated_at = ? WHERE id = ?",
            (now_iso(), case["id"]),
        )
        _event(conn, case["id"], actor, "feedback_revised", key, case["version"], case["version"], {"feedback_id": revised["id"], "supersedes_feedback_id": feedback_id, "revision_reason_present": bool(reason)})
        write_audit_log(conn, "therapeutic_assessment_feedback_revised", str(actor["id"]), "therapeutic_assessment_feedback", revised["id"], {"case_id": case["id"], "supersedes_feedback_id": feedback_id})
        conn.commit()
        return revised, 201


def withdraw_feedback(actor: dict, feedback_id: str, payload: dict, idempotency_key: str) -> dict:
    actor = _formal_actor(actor)
    key = _idempotency(idempotency_key)
    reason = _required_text(payload, "reason", 1000)
    with get_connection() as conn:
        feedback, case = _feedback_for_change(conn, actor, feedback_id)
        _assert_researcher(conn, actor, case)
        if _operation_receipt(conn, actor, key, case, "feedback_withdrawn", feedback_id=feedback_id):
            if feedback.get("withdrawal_reason") != reason:
                raise TherapeuticAssessmentError("idempotency_conflict", "该提交标识已用于其他撤回原因。", 409)
            return feedback
        from services.therapeutic_assessment_competency_service import (
            assert_task_authorized,
        )

        task_code = "feedback_review" if feedback["status"] == "sent" else "feedback_draft"
        assert_task_authorized(conn, actor, case, task_code)
        if feedback["status"] == "sent" and str(actor.get("role") or "") not in REVIEW_ROLES:
            raise TherapeuticAssessmentError("forbidden", "已发送反馈只能由督导或管理员撤回。", 403)
        expected = _expected_version(payload, "expected_lifecycle_version")
        current = int(feedback.get("lifecycle_version") or 1)
        if expected != current:
            raise TherapeuticAssessmentError("version_conflict", "反馈版本已变化，请重新读取。", 409)
        if feedback["status"] == "withdrawn":
            return feedback
        timestamp = now_iso()
        conn.execute(
            "UPDATE therapeutic_assessment_feedback_versions SET status = 'withdrawn', withdrawn_at = ?, withdrawal_reason = ?, lifecycle_version = lifecycle_version + 1 WHERE id = ?",
            (timestamp, reason, feedback_id),
        )
        conn.execute(
            "UPDATE therapeutic_assessment_feedback_deliveries SET status = 'withdrawn', withdrawn_by = ?, withdrawn_at = ?, withdrawal_reason = ? WHERE feedback_id = ? AND status = 'sent'",
            (str(actor["id"]), timestamp, reason, feedback_id),
        )
        if case.get("workflow_state") not in {"withdrawn", "archived"}:
            conn.execute(
                "UPDATE therapeutic_assessment_cases SET workflow_state = 'revision_requested', updated_at = ? WHERE id = ?",
                (timestamp, case["id"]),
            )
        _event(conn, case["id"], actor, "feedback_withdrawn", key, current, current + 1, {"feedback_id": feedback_id})
        write_audit_log(conn, "therapeutic_assessment_feedback_withdrawn", str(actor["id"]), "therapeutic_assessment_feedback", feedback_id, {"case_id": case["id"], "reason_present": True})
        conn.commit()
        return row_to_dict(conn.execute("SELECT * FROM therapeutic_assessment_feedback_versions WHERE id = ?", (feedback_id,)).fetchone())


def resend_feedback(actor: dict, feedback_id: str, idempotency_key: str) -> dict:
    key = _idempotency(idempotency_key)
    actor = _formal_actor(actor)
    if str(actor.get("role") or "") not in REVIEW_ROLES:
        raise TherapeuticAssessmentError("forbidden", "只有督导或管理员可以重新发送反馈。", 403)
    with get_connection() as conn:
        feedback, case = _feedback_for_change(conn, actor, feedback_id)
        from services.therapeutic_assessment_competency_service import (
            assert_task_authorized,
        )

        _assert_researcher(conn, actor, case)
        assert_task_authorized(conn, actor, case, "feedback_review")
        if feedback["status"] != "sent" or feedback.get("withdrawn_at"):
            raise TherapeuticAssessmentError("invalid_state", "只有仍有效的已发送反馈可以重发。", 409)
        receipt = _operation_receipt(conn, actor, key, case, "feedback_resent", feedback_id=feedback_id)
        existing = conn.execute(
            "SELECT * FROM therapeutic_assessment_feedback_deliveries WHERE sent_by = ? AND idempotency_key = ?",
            (str(actor["id"]), key),
        ).fetchone()
        if receipt or existing:
            if (
                not receipt or not existing or existing["feedback_id"] != feedback_id
                or existing["case_id"] != case["id"] or existing["id"] != receipt.get("delivery_id")
            ):
                raise TherapeuticAssessmentError("idempotency_conflict", "该提交标识已用于其他发送操作。", 409)
            return row_to_dict(existing)
        from services.therapeutic_assessment_safety_service import assert_normal_flow_allowed

        assert_normal_flow_allowed(conn, case)
        if case["consent_status"] != "active" or case["status"] == "withdrawn":
            raise TherapeuticAssessmentError("consent_withdrawn", "参与者已撤回，不能重发。", 409)
        if case["readiness_level"] != "L2":
            raise TherapeuticAssessmentError("readiness_gate", "当前记录不满足人工发送要求。", 409)
        _recheck_feedback_sources(conn, feedback, case)
        _assert_current_delivery(conn, actor, case, feedback)
        delivery = _insert_feedback_delivery(conn, feedback, case, actor, key)
        _event(conn, case["id"], actor, "feedback_resent", key, feedback.get("lifecycle_version"), feedback.get("lifecycle_version"), {"feedback_id": feedback_id, "delivery_id": delivery["id"], "sequence_no": delivery["sequence_no"]})
        write_audit_log(conn, "therapeutic_assessment_feedback_resent", str(actor["id"]), "therapeutic_assessment_feedback", feedback_id, {"case_id": case["id"], "sequence_no": delivery["sequence_no"]})
        conn.commit()
        return delivery


def _action_feedback(conn, case: dict, feedback_id: str | None) -> str:
    """F10: use the referenced sent version, never another version as proof for it."""
    from services.therapeutic_assessment_safety_service import assert_normal_flow_allowed

    if case["status"] == "withdrawn" or case["consent_status"] != "active":
        raise TherapeuticAssessmentError("withdrawn", "该协作已经撤回，不能继续记录行动。", 409)
    assert_normal_flow_allowed(conn, case)
    scope = _action_policy()["allowed_case_scope"]
    if (
        case["risk_level"] != scope["risk_level"]
        or case["complexity_scope"] != scope["complexity_scope"]
        or case["readiness_level"] not in scope["readiness_levels"]
        or case["workflow_state"] == "archived"
    ):
        raise TherapeuticAssessmentError("action_scope_blocked", "当前记录不进入普通行动推荐。", 409)
    if feedback_id is not None:
        row = conn.execute(
            """SELECT id, status, withdrawn_at, reviewed_by, recipient_user_id
               FROM therapeutic_assessment_feedback_versions WHERE case_id = ? AND id = ?""",
            (case["id"], feedback_id),
        ).fetchone()
        if not row:
            raise TherapeuticAssessmentError("validation_error", "引用的反馈版本不属于该协作记录。", 422)
    else:
        row = conn.execute(
            """SELECT id, status, withdrawn_at, reviewed_by, recipient_user_id
               FROM therapeutic_assessment_feedback_versions WHERE case_id = ? AND status = 'sent'
               AND withdrawn_at IS NULL ORDER BY version_no DESC LIMIT 1""",
            (case["id"],),
        ).fetchone()
    if (
        not row or row["status"] != "sent" or row["withdrawn_at"] or not row["reviewed_by"]
        or (row["recipient_user_id"] and row["recipient_user_id"] != case["participant_user_id"])
    ):
        raise TherapeuticAssessmentError("feedback_not_sent", "收到经人工复核的有效反馈后才能继续。", 409)
    return str(row["id"])


def _can_continue_action(conn, case: dict, feedback_id: str | None, status: str) -> bool:
    try:
        _action_feedback(conn, case, feedback_id)
    except TherapeuticAssessmentError:
        # Exit is always possible. Do not collect new observations or restart the case on exit.
        if status not in {"stopped", "declined"}:
            raise
        return False
    return True


def create_action(actor: dict, case_id: str, payload: dict, idempotency_key: str) -> tuple[dict, int]:
    if not isinstance(payload, dict):
        raise TherapeuticAssessmentError("validation_error", "行动请求必须是对象。")
    key = _idempotency(idempotency_key)
    action_text = _required_text(payload, "action_text", 500)
    purpose_text = _required_text(payload, "purpose_text", 500)
    planned_date = str(payload.get("planned_date") or "").strip()
    if planned_date:
        try:
            valid_date = date.fromisoformat(planned_date).isoformat() == planned_date
        except ValueError:
            valid_date = False
        if not valid_date:
            raise TherapeuticAssessmentError("validation_error", "计划日期需使用有效的YYYY-MM-DD日期。")
    policy = _action_policy()
    if not all(payload.get(field) is True for field in policy["required_confirmations"]):
        raise TherapeuticAssessmentError(
            "action_safety_confirmation_required",
            "行动必须由参与者自愿选择，并确认可逆、可停止。",
            422,
        )
    reminder_mode = str(payload.get("reminder_mode") or "none")
    reminder_privacy = str(payload.get("reminder_privacy") or "generic_preview")
    if reminder_mode not in set(policy["reminder_modes"]):
        raise TherapeuticAssessmentError("validation_error", "提醒方式不受支持。")
    if reminder_privacy not in set(policy["reminder_privacy_options"]):
        raise TherapeuticAssessmentError("validation_error", "提醒隐私方式不受支持。")
    stop_conditions = payload.get("stop_conditions")
    if not isinstance(stop_conditions, list) or not stop_conditions or not all(
        isinstance(item, str) and item.strip() for item in stop_conditions
    ):
        raise TherapeuticAssessmentError("validation_error", "至少需要一条停止条件。")
    stop_conditions = [str(item).strip()[:300] for item in stop_conditions if str(item).strip()][:10]
    setback_plan = _required_text(payload, "setback_plan", 800)
    training_card_id = str(payload.get("training_card_id") or "").strip()[:128] or None
    if training_card_id:
        from services.release_gate_service import filter_and_decorate_clinical_items

        visible_cards = filter_and_decorate_clinical_items(
            load_content_json("training_cards.json").get("cards", [])
        )
        card_ids = {
            str(item.get("id") or "")
            for item in visible_cards
            if isinstance(item, dict)
        }
        if training_card_id not in card_ids:
            raise TherapeuticAssessmentError("validation_error", "关联训练卡不存在。", 422)
    feedback_version_id = payload.get("feedback_version_id")
    if feedback_version_id is not None and (not isinstance(feedback_version_id, str) or not feedback_version_id.strip()):
        raise TherapeuticAssessmentError("validation_error", "反馈版本标识无效。")
    with get_connection() as conn:
        _lock_actor(conn, actor)
        case = _case_row(conn, case_id, for_update=True)
        _assert_participant(actor, case)
        receipt = _operation_receipt(conn, actor, key, case, "action_chosen")
        if receipt:
            result = row_to_dict(conn.execute(
                """SELECT * FROM therapeutic_assessment_actions
                   WHERE id = ? AND case_id = ? AND participant_user_id = ?""",
                (receipt.get("action_id"), case_id, actor["id"]),
            ).fetchone())
            if not result:
                raise TherapeuticAssessmentError("idempotency_conflict", "找不到原行动回执。", 409)
            _action_feedback(conn, case, result["feedback_version_id"])
            result["stop_conditions"] = json_loads(result.pop("stop_conditions_json", None), [])
            expected = {
                "action_text": action_text, "purpose_text": purpose_text, "planned_date": planned_date or None,
                "reminder_mode": reminder_mode, "reminder_privacy": reminder_privacy, "stop_conditions": stop_conditions,
                "setback_plan": setback_plan, "training_card_id": training_card_id,
            }
            if feedback_version_id:
                expected["feedback_version_id"] = feedback_version_id
            if any(result[field] != value for field, value in expected.items()):
                raise TherapeuticAssessmentError("idempotency_conflict", "该标识已用于其他行动内容。", 409)
            return result, 200
        feedback_version_id = _action_feedback(conn, case, feedback_version_id)
        action_id = new_id("ta_action")
        timestamp = now_iso()
        conn.execute(
            """
            INSERT INTO therapeutic_assessment_actions (
                id, case_id, participant_user_id, feedback_version_id, action_text,
                purpose_text, planned_date, reminder_mode, reminder_privacy,
                stop_conditions_json, setback_plan, training_card_id,
                status, version, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'chosen', 1, ?, ?)
            """,
            (
                action_id,
                case_id,
                str(actor["id"]),
                feedback_version_id,
                action_text,
                purpose_text,
                planned_date or None,
                reminder_mode,
                reminder_privacy,
                json_dumps(stop_conditions),
                setback_plan,
                training_card_id,
                timestamp,
                timestamp,
            ),
        )
        conn.execute(
            "UPDATE therapeutic_assessment_cases SET workflow_state = 'action_selected', updated_at = ? WHERE id = ?",
            (timestamp, case_id),
        )
        _event(conn, case_id, actor, "action_chosen", key, case["version"], case["version"], {"action_id": action_id})
        write_audit_log(conn, "therapeutic_assessment_action_chosen", str(actor["id"]), "therapeutic_assessment_action", action_id, {"case_id": case_id})
        conn.commit()
        result = row_to_dict(conn.execute("SELECT * FROM therapeutic_assessment_actions WHERE id = ?", (action_id,)).fetchone())
        result["stop_conditions"] = json_loads(result.pop("stop_conditions_json", None), [])
        return result, 201


def update_action(actor: dict, action_id: str, payload: dict, idempotency_key: str) -> dict:
    key = _idempotency(idempotency_key)
    if not isinstance(payload, dict):
        raise TherapeuticAssessmentError("validation_error", "行动请求必须是对象。")
    status = str(payload.get("status") or "")
    if status not in {"completed", "declined", "stopped"}:
        raise TherapeuticAssessmentError("validation_error", "动作状态不受支持。")
    with get_connection() as conn:
        lock = _lock_actor(conn, actor)
        row = conn.execute(
            "SELECT * FROM therapeutic_assessment_actions WHERE id = ?" + lock, (action_id,)
        ).fetchone()
        if row is None:
            raise TherapeuticAssessmentError("not_found", "没有找到该行动记录。", 404)
        action = row_to_dict(row)
        if str(action["participant_user_id"]) != str(actor["id"]):
            raise TherapeuticAssessmentError("forbidden", "只能更新自己的行动记录。", 403)
        case = _case_row(conn, action["case_id"], for_update=True)
        _assert_participant(actor, case)
        expected = payload.get("expected_version")
        if type(expected) is not int or expected < 1:
            raise TherapeuticAssessmentError("version_conflict", "行动记录已变化，请重新读取。", 409)
        collect = _can_continue_action(conn, case, action.get("feedback_version_id"), status)
        note = (str(payload.get("followup_note") or "").strip()[:1000] or None) if collect else None
        linked_checkin_id = (str(payload.get("linked_checkin_id") or "").strip() or None) if collect else None
        replay = _operation_receipt(conn, actor, key, case, f"action_{status}", action_id=action_id)
        if replay:
            if (
                action["status"] != status or action["version"] != expected + 1
                or (collect and (action["followup_note"] != note or action["linked_checkin_id"] != linked_checkin_id))
            ):
                raise TherapeuticAssessmentError("idempotency_conflict", "该标识已用于其他行动记录。", 409)
            action["stop_conditions"] = json_loads(action.pop("stop_conditions_json", None), [])
            return action
        if expected != action["version"] or action["status"] != "chosen":
            raise TherapeuticAssessmentError("version_conflict", "行动记录已变化，请重新读取。", 409)
        if linked_checkin_id and not conn.execute(
            "SELECT 1 FROM checkins WHERE id = ? AND user_id = ?",
            (linked_checkin_id, str(actor["id"])),
        ).fetchone():
            raise TherapeuticAssessmentError("validation_error", "关联打卡不属于当前参与者。", 422)
        timestamp = now_iso()
        cursor = conn.execute(
            """
            UPDATE therapeutic_assessment_actions
            SET status = ?, followup_note = ?, linked_checkin_id = COALESCE(?, linked_checkin_id),
                version = version + 1, completed_at = ?, updated_at = ?
            WHERE id = ? AND version = ?
            """,
            (
                status,
                note or None,
                linked_checkin_id,
                timestamp if status == "completed" else action.get("completed_at"),
                timestamp,
                action_id,
                expected,
            ),
        )
        if cursor.rowcount != 1:
            raise TherapeuticAssessmentError("version_conflict", "行动记录已变化，请重新读取。", 409)
        if collect:
            conn.execute(
                "UPDATE therapeutic_assessment_cases SET workflow_state = ?, updated_at = ? WHERE id = ?",
                ("followup" if status == "completed" else "participant_check", timestamp, action["case_id"]),
            )
        _event(conn, action["case_id"], actor, f"action_{status}", key, expected, expected + 1,
               {"action_id": action_id, "followup_present": bool(note)})
        write_audit_log(conn, f"therapeutic_assessment_action_{status}", str(actor["id"]), "therapeutic_assessment_action", action_id, {"case_id": action["case_id"]})
        conn.commit()
        result = row_to_dict(conn.execute("SELECT * FROM therapeutic_assessment_actions WHERE id = ?", (action_id,)).fetchone())
        result["stop_conditions"] = json_loads(result.pop("stop_conditions_json", None), [])
        return result
