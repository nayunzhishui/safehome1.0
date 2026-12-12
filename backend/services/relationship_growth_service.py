"""Longitudinal growth module for relationship-pilot records, curves and researcher queues."""

from __future__ import annotations

from database import get_connection, json_dumps, json_loads, new_id, now_iso, row_to_dict, rows_to_dicts, write_audit_log
from services.relationship_enrollment_service import (
    RelationshipPilotError,
    ServiceResult,
    dimension_lookup,
    enrollment_by_id,
    expand_enrollment,
    RESEARCH_ROLES,
    four_layer_profile,
    minimize_claimable_enrollment,
)
from services.research_access_service import sees_all_participants
from services.risk_review_service import create_risk_review_record
from services.risk_service import check_text_risk


def create_longitudinal_entry(actor: dict, enrollment_id: str, payload: dict, idempotency_key: str = "") -> ServiceResult:
    entry_type = str(payload.get("entry_type") or "weekly_supplement")
    if entry_type not in {"weekly_supplement", "key_event"}:
        raise RelationshipPilotError("validation_error", "不支持该连续记录类型。")
    measures = payload.get("measures") or {}
    narratives = payload.get("narratives") or {}
    if entry_type == "weekly_supplement":
        required = {"active_social_count", "authentic_expression_count", "setback_coping", "approach_willingness", "worry_intensity"}
        if not required <= set(measures):
            raise RelationshipPilotError("validation_error", "补充测量字段不完整。")
        try:
            social_count = int(measures["active_social_count"])
            expression_count = int(measures["authentic_expression_count"])
            willingness = int(measures["approach_willingness"])
            worry = int(measures["worry_intensity"])
        except (TypeError, ValueError) as exc:
            raise RelationshipPilotError("validation_error", "补充测量必须使用有效数字。") from exc
        if social_count < 0 or expression_count < 0 or willingness not in range(1, 6) or worry not in range(1, 6):
            raise RelationshipPilotError("validation_error", "次数不能为负，意愿和担忧强度需为1到5。")
        measures = {**measures, "active_social_count": social_count, "authentic_expression_count": expression_count, "approach_willingness": willingness, "worry_intensity": worry}
    elif not str(narratives.get("event_summary") or "").strip():
        raise RelationshipPilotError("validation_error", "关键事件记录不能为空。")
    text_values = [str(value) for value in narratives.values()] + [str(measures.get("setback_coping") or "")]
    risk = check_text_risk(text_values, source="relationship_longitudinal")
    idempotency_key = str(idempotency_key or "").strip()[:128]
    with get_connection() as conn:
        enrollment = enrollment_by_id(conn, enrollment_id)
        if not enrollment:
            raise RelationshipPilotError("not_found", "没有找到报名记录。", 404)
        if str(actor["id"]) != str(enrollment["user_id"]):
            raise RelationshipPilotError("forbidden", "只能保存自己的连续记录。", 403)
        if idempotency_key:
            existing = conn.execute(
                "SELECT * FROM relationship_longitudinal_entries WHERE user_id = ? AND idempotency_key = ?",
                (enrollment["user_id"], idempotency_key),
            ).fetchone()
            if existing:
                item = row_to_dict(existing)
                if item["enrollment_id"] != enrollment_id or item["entry_type"] != entry_type:
                    raise RelationshipPilotError("idempotency_conflict", "该提交标识已用于其它记录。", 409)
                item["measures"] = json_loads(item.get("measures_json"), {})
                item["narratives"] = json_loads(item.get("narratives_json"), {})
                return ServiceResult(item)
        entry_id = new_id("rel_long")
        timestamp = now_iso()
        try:
            conn.execute(
                """
                INSERT INTO relationship_longitudinal_entries (
                    id, enrollment_id, user_id, entry_type, measures_json, narratives_json,
                    event_at, risk_level, review_status, idempotency_key, created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (entry_id, enrollment_id, enrollment["user_id"], entry_type, json_dumps(measures), json_dumps(narratives), payload.get("event_at") or timestamp, risk["risk_level"], "priority_review" if risk["requires_review"] else "recorded", idempotency_key or None, timestamp, timestamp),
            )
        except Exception:
            if idempotency_key:
                existing = conn.execute(
                    "SELECT * FROM relationship_longitudinal_entries WHERE user_id = ? AND idempotency_key = ?",
                    (enrollment["user_id"], idempotency_key),
                ).fetchone()
                if existing:
                    item = row_to_dict(existing)
                    item["measures"] = json_loads(item.get("measures_json"), {})
                    item["narratives"] = json_loads(item.get("narratives_json"), {})
                    return ServiceResult(item)
            raise
        create_risk_review_record(conn, enrollment["user_id"], "relationship_longitudinal_entry", entry_id, risk)
        write_audit_log(conn, "relationship_longitudinal_recorded", actor["id"], "relationship_longitudinal_entry", entry_id, {"entry_type": entry_type, "risk_level": risk["risk_level"]})
        conn.commit()
        row = conn.execute("SELECT * FROM relationship_longitudinal_entries WHERE id = ?", (entry_id,)).fetchone()
    item = row_to_dict(row)
    item["measures"] = json_loads(item.get("measures_json"), {})
    item["narratives"] = json_loads(item.get("narratives_json"), {})
    item["boundary_notice"] = "连续记录只用于观察变化和探索线索，不构成风险评估或疗效证明。"
    return ServiceResult(item, 201)


def get_growth(actor: dict, requested_user_id: str = "") -> ServiceResult:
    if actor.get("role") in {"researcher", "admin", "supervisor"} and requested_user_id:
        user_id = requested_user_id
    else:
        user_id = str(actor["id"])
    with get_connection() as conn:
        # Growth spans all rounds. Fail closed if any round lacks active scope;
        # a single scope check avoids per-round connections and access lookups.
        if getattr(conn, "provider", "") != "mysql" and not conn.in_transaction:
            conn.execute("BEGIN IMMEDIATE")
        check_scope = actor.get("role") in RESEARCH_ROLES and not sees_all_participants(actor)
        if check_scope:
            missing = conn.execute(
                """SELECT 1 FROM relationship_pilot_enrollments e
                   WHERE e.user_id = ? AND NOT EXISTS (
                       SELECT 1 FROM research_scope_assignments a WHERE a.enrollment_id = e.id
                         AND a.actor_id = ? AND a.assignment_role = ? AND a.status = 'active'
                         AND (a.expires_at IS NULL OR a.expires_at > ?)
                   ) LIMIT 1""",
                (user_id, actor["id"], actor["role"], now_iso()),
            ).fetchone()
            if missing:
                raise RelationshipPilotError("not_found", "没有找到可访问的参与者资料。", 404)
        enrollment_rows = rows_to_dicts(conn.execute(
            """SELECT id, dimensions_json, radar_features_json, profile_json, created_at
               FROM relationship_pilot_enrollments WHERE user_id = ? ORDER BY created_at, id""",
            (user_id,),
        ).fetchall())
        if actor.get("role") in {"researcher", "supervisor"} and requested_user_id and not enrollment_rows:
            raise RelationshipPilotError(
                "not_found",
                "没有找到可访问的参与者资料。",
                404,
                {"required_capability": "research.report.read"},
            )
        task_rows = rows_to_dicts(conn.execute("SELECT id, enrollment_id, task_type, risk_level, review_status, created_at FROM relationship_pilot_tasks WHERE user_id = ? ORDER BY created_at", (user_id,)).fetchall())
        report_rows = rows_to_dicts(conn.execute("SELECT id, enrollment_id, status, version, created_at FROM relationship_screening_reports WHERE user_id = ? ORDER BY created_at", (user_id,)).fetchall())
        long_rows = rows_to_dicts(conn.execute(
            """SELECT id, entry_type, measures_json, narratives_json, event_at, created_at, risk_level
               FROM relationship_longitudinal_entries WHERE user_id = ? ORDER BY event_at, created_at""",
            (user_id,),
        ).fetchall())
        message_rows = rows_to_dicts(conn.execute(
            """SELECT id, title, created_at FROM messages
               WHERE user_id = ? AND message_type = 'relationship_stage_feedback'
                 AND status != 'withdrawn' AND withdrawn_at IS NULL ORDER BY created_at""",
            (user_id,),
        ).fetchall())
        therapeutic_rows = rows_to_dicts(
            conn.execute(
                """
                SELECT c.id, c.assessment_question, c.created_at,
                       f.sent_at, f.version_no
                FROM therapeutic_assessment_cases c
                JOIN therapeutic_assessment_feedback_versions f ON f.case_id = c.id
                WHERE c.participant_user_id = ? AND f.status = 'sent'
                ORDER BY f.sent_at, f.version_no
                """,
                (user_id,),
            ).fetchall()
        )
        therapeutic_actions = rows_to_dicts(
            conn.execute(
                "SELECT id, action_text, status, created_at FROM therapeutic_assessment_actions WHERE participant_user_id = ? ORDER BY created_at",
                (user_id,),
            ).fetchall()
        )
        if enrollment_rows:
            write_audit_log(conn, "relationship_growth_viewed", actor["id"], "relationship_growth", user_id, {"rounds": len(enrollment_rows)})
            conn.commit()
    timeline = []
    curves: dict[str, list[dict]] = {}
    for round_no, enrollment in enumerate(enrollment_rows, 1):
        expanded = expand_enrollment(enrollment)
        timeline.append({"id": enrollment["id"], "type": "assessment", "title": f"第{round_no}次关系探索测评", "created_at": enrollment["created_at"], "summary": expanded["profile"].get("profile_name")})
        for key, value in dimension_lookup(expanded["dimensions"]).items():
            curves.setdefault(key, []).append({"round": round_no, "value": value, "created_at": enrollment["created_at"]})
    for task in task_rows:
        timeline.append({"id": task["id"], "type": "project_task", "title": "关系绘画" if task["task_type"] == "relationship_drawing" else "句子补全", "created_at": task["created_at"], "summary": task["review_status"]})
    for report in report_rows:
        timeline.append({"id": report["id"], "type": "report", "title": "关系健康初筛报告", "created_at": report["created_at"], "summary": report["status"]})
    for row in long_rows:
        measures = json_loads(row.get("measures_json"), {})
        timeline.append({
            "id": row["id"],
            "type": row["entry_type"],
            "title": "每周补充测量" if row["entry_type"] == "weekly_supplement" else "关键关系事件",
            "created_at": row.get("event_at") or row["created_at"],
            "summary": "已完成本周补充记录" if row["entry_type"] == "weekly_supplement" else "已记录一条关键事件",
            "risk_level": row["risk_level"],
        })
        for key in ["active_social_count", "authentic_expression_count", "approach_willingness", "worry_intensity"]:
            if isinstance(measures.get(key), (int, float)):
                curves.setdefault(key, []).append({"round": len(curves.get(key, [])) + 1, "value": measures[key], "created_at": row.get("event_at") or row["created_at"]})
    for message in message_rows:
        timeline.append({"id": message["id"], "type": "researcher_feedback", "title": "阶段性反馈", "created_at": message["created_at"], "summary": "研究者已发送阶段性反馈"})
    for item in therapeutic_rows:
        timeline.append({
            "id": item["id"],
            "type": "therapeutic_assessment",
            "title": "共同理解反馈",
            "created_at": item.get("sent_at") or item["created_at"],
            "summary": f"第{item['version_no']}版反馈已共同查看",
        })
    for item in therapeutic_actions:
        timeline.append({
            "id": item["id"],
            "type": "therapeutic_action",
            "title": "共同选择的小行动",
            "created_at": item["created_at"],
            "summary": "已复盘一个小行动" if item["status"] == "completed" else "已选择一个低压力小行动",
        })
    timeline.sort(key=lambda row: row.get("created_at") or "")
    changes = []
    for key, points in curves.items():
        if len(points) >= 2:
            changes.append({"dimension": key, "from": points[0]["value"], "to": points[-1]["value"], "change": round(points[-1]["value"] - points[0]["value"], 2)})
    if enrollment_rows:
        four_layer = four_layer_profile(enrollment_rows[-1], len(enrollment_rows), changes)
    else:
        four_layer = {"basic": {}, "tension": {"clues": []}, "mechanism": {"hypotheses": []}, "dynamic": {"rounds_count": 0, "changes": []}}
    growth_report = {
        "change_summary": "已有多次记录，可结合曲线讨论变化。" if changes else "目前记录较少，先保留起点，不急于判断趋势。",
        "important_events": [item for item in timeline if item["type"] in {"key_event", "weekly_supplement", "project_task"}][-5:],
        "self_narratives": [{"entry_type": row["entry_type"], "created_at": row.get("event_at") or row["created_at"], "content": json_loads(row.get("narratives_json"), {})} for row in long_rows][-5:],
        "researcher_confirmations": [{"id": row["id"], "title": row["title"], "created_at": row["created_at"]} for row in message_rows][-5:],
        "therapeutic_discussion_clues": [
            {
                "id": row["id"],
                "question": row["assessment_question"],
                "feedback_version": row["version_no"],
                "created_at": row.get("sent_at") or row["created_at"],
            }
            for row in therapeutic_rows
        ][-5:],
        "therapeutic_action_clues": [
            {"id": row["id"], "action_text": row["action_text"], "status": row["status"], "created_at": row["created_at"]}
            for row in therapeutic_actions
        ][-5:],
        "next_step": "选择一个用户愿意、低压力且可退出的小行动，并在下一次记录中复盘。",
        "four_layer_profile": four_layer,
        "boundary_notice": "成长报告只记录变化和探索线索，不构成诊断或关系能力评价，也不构成疗效证明。",
    }
    latest_enrollment_id = enrollment_rows[-1]["id"] if enrollment_rows else None
    return ServiceResult(
        {
            "user_id": user_id,
            "latest_enrollment_id": latest_enrollment_id,
            "can_record": latest_enrollment_id is not None,
            "curves": curves,
            "timeline": timeline,
            "growth_report": growth_report,
        }
    )


def researcher_dashboard(
    actor: dict, *, limit: int = 100, offset: int = 0, status: str = "", q: str = "",
) -> ServiceResult:
    role = actor.get("role")
    if role not in RESEARCH_ROLES or not actor.get("id"):
        raise RelationshipPilotError("forbidden", "无权访问研究者工作台。", 403)
    try:
        limit = min(100, max(1, int(limit)))
        offset = min(2_147_483_647, max(0, int(offset)))
    except (ValueError, TypeError, OverflowError) as exc:
        raise RelationshipPilotError("validation_error", "分页参数无效。") from exc
    status, q = str(status or "").strip(), str(q or "").strip()
    if len(q) > 128 or len(status) > 64:
        raise RelationshipPilotError("validation_error", "筛选条件过长。")

    params = []
    # assigned_researcher_id is a denormalized pointer, not an authorization
    # grant. In particular, it can outlive an expired/revoked assignment.
    access = "1"
    unrestricted = sees_all_participants(actor)
    if not unrestricted:
        access = """EXISTS (
            SELECT 1 FROM research_scope_assignments a
            WHERE a.enrollment_id = e.id AND a.actor_id = ? AND a.assignment_role = ?
              AND a.status = 'active' AND (a.expires_at IS NULL OR a.expires_at > ?)
        )"""
        params.extend([actor["id"], role, now_iso()])
    conditions = ["COALESCE(u.status, 'active') != 'deleted'", """NOT EXISTS (
        SELECT 1 FROM consent_records c
        WHERE c.user_id = e.user_id AND c.consent_type IN ('anonymous_research', 'research_authorization')
          AND c.agreed = 0 AND c.created_at = (
              SELECT MAX(c2.created_at) FROM consent_records c2
              WHERE c2.user_id = c.user_id AND c2.consent_type = c.consent_type
          )
    )"""]
    if status:
        conditions.append("e.status = ?")
        params.append(status)
    if q:
        # Escape wildcards; a claimable row may only be found by visible metadata.
        term = q.replace("!", "!!").replace("%", "!%").replace("_", "!_")
        conditions.append("(LOWER(u.nickname) LIKE LOWER(?) ESCAPE '!' OR e.id = ?)")
        params.extend([f"%{term}%", q])
    visible = "scoped.has_scope = 1"
    if role == "researcher" and not unrestricted:
        visible += """ OR (
            scoped.assigned_researcher_id IS NULL AND scoped.status IN ('enrolled', 'active')
            AND NOT EXISTS (
                SELECT 1 FROM research_scope_assignments reserved_scope
                WHERE reserved_scope.enrollment_id = scoped.id AND reserved_scope.assignment_role = 'researcher'
                  AND reserved_scope.status = 'active'
            )
        )"""
    source = f"""
        FROM (
            SELECT e.id, e.assigned_researcher_id, e.status, e.review_status, e.created_at, e.updated_at,
                   u.nickname, {access} AS has_scope
            FROM relationship_pilot_enrollments e
            JOIN users u ON u.id = e.user_id
            WHERE {' AND '.join(conditions)}
        ) scoped
        WHERE ({visible})
    """
    with get_connection() as conn:
        if getattr(conn, "provider", "") != "mysql" and not conn.in_transaction:
            conn.execute("BEGIN IMMEDIATE")
        total = int(conn.execute(f"SELECT COUNT(*) AS n {source}", tuple(params)).fetchone()["n"])
        rows = conn.execute(
            f"""
            SELECT p.id, p.nickname, p.status, p.review_status, p.created_at, p.updated_at, p.has_scope,
                   e.user_id, e.assessment_result_id, e.worksheet_id, e.profile_model_id, e.profile_cluster_id,
                   e.dimensions_json, e.radar_features_json, e.profile_json, e.consent_scope, e.assigned_researcher_id,
                   (SELECT COUNT(*) FROM relationship_pilot_tasks t WHERE t.enrollment_id = e.id) AS tasks_count,
                   r.id AS report_id, r.status AS report_status,
                   (SELECT COUNT(*) FROM relationship_research_notes n WHERE n.enrollment_id = e.id) AS notes_count,
                   (SELECT MAX(CASE WHEN t.risk_level IN ('medium', 'high') THEN 1 ELSE 0 END)
                    FROM relationship_pilot_tasks t WHERE t.enrollment_id = e.id) AS has_priority_risk
            FROM (
                SELECT scoped.id, scoped.nickname, scoped.status, scoped.review_status,
                       scoped.created_at, scoped.updated_at, scoped.has_scope
                {source} ORDER BY scoped.created_at DESC, scoped.id DESC LIMIT ? OFFSET ?
            ) p
            LEFT JOIN relationship_pilot_enrollments e ON e.id = p.id AND p.has_scope = 1
            LEFT JOIN relationship_screening_reports r ON r.id = (
                SELECT latest.id FROM relationship_screening_reports latest
                WHERE latest.enrollment_id = e.id ORDER BY latest.created_at DESC, latest.id DESC LIMIT 1
            )
            ORDER BY p.created_at DESC, p.id DESC
            """,
            (*params, limit, offset),
        ).fetchall()
        write_audit_log(conn, "relationship_research_dashboard_viewed", actor["id"],
                        "relationship_pilot_dashboard", "all", {"records_count": len(rows)})
        conn.commit()
    items = [
        expand_enrollment(item) if item.pop("has_scope") else minimize_claimable_enrollment(item)
        for item in rows_to_dicts(rows)
    ]
    return ServiceResult({
        "items": items, "count": len(items), "total": total, "limit": limit, "offset": offset,
        "has_more": offset + len(items) < total,
        "boundary_notice": "洞察提示只作为访谈探索线索，不构成诊断或人格判断。",
    })
