"""Versioned content governance, release, rollback, dependency and replay services."""

from __future__ import annotations

import difflib
import hashlib
import json
import sqlite3
import threading
from datetime import datetime, timedelta
from contextlib import contextmanager
from pathlib import Path

from flask import current_app

from database import (
    ContentArtifactIntegrityError, get_connection, json_dumps, json_loads, list_database_tables,
    load_content_json, load_content_text, new_id, now_iso, prefetch_content_artifacts,
    row_to_dict, rows_to_dicts, write_audit_log,
)
from services.feedback_service import generate_feedback
from services.risk_service import check_text_risk


CONTENT_TARGETS = {
    "scale": ("scales_catalog.json", "scales", "id"),
    "worksheet": ("assessment_worksheets.json", "worksheets", "id"),
    "training_card": ("training_cards.json", "cards", "id"),
    "feedback_rule": ("feedback_rules.json", "rules", "id"),
    "student_profile_rule": ("student_profile_rules.json", "rules", "id"),
    "assessment_training_rule": ("assessment_training_map.json", "rules", "rule_id"),
    "diary_training_rule": ("diary_training_map.json", "rules", "rule_id"),
    "program": ("programs.json", "programs", "id"),
    "course": ("courses.json", "courses", "id"),
    "faq": ("faq.json", "items", "id"),
    "consent_text": ("consent.md", None, None),
    "privacy_text": ("privacy.md", None, None),
    "therapeutic_method": (
        "therapeutic_assessment_method_library.json",
        "items",
        "id",
    ),
}
REQUIRED_METADATA = ("source", "source_version", "copyright_status", "age_scope", "audience", "change_summary")
REQUIRED_DISCIPLINES = ("research", "psychology", "ethics", "content")
DISCIPLINE_ROLES = {
    "research": {"researcher", "admin"},
    "psychology": {"supervisor", "admin"},
    "ethics": {"supervisor", "admin"},
    "content": {"admin"},
}
TERMINAL_STATUSES = {"retired"}
_PROCESS_RELEASE_LOCK = threading.RLock()


class GovernanceError(ValueError):
    def __init__(self, code: str, message: str, status: int = 400, details: dict | None = None):
        super().__init__(message)
        self.code = code
        self.status = status
        self.details = details or {}


@contextmanager
def _release_lock():
    """Serialize local threads; the database pointer CAS covers other instances."""
    with _PROCESS_RELEASE_LOCK:
        yield


def _canonical(value) -> str:
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"))


def _hash(value) -> str:
    return hashlib.sha256(_canonical(value).encode("utf-8")).hexdigest()


def _decode_version(row) -> dict:
    item = row_to_dict(row)
    if not item:
        return item
    if "payload_json" in item:
        item["payload"] = json_loads(item.pop("payload_json"), {})
    item["metadata"] = json_loads(item.pop("metadata_json"), {})
    return item


def _load_target(content_type: str) -> tuple[Path, str | None, str | None]:
    target = CONTENT_TARGETS.get(content_type)
    if not target:
        raise GovernanceError("unsupported_content_type", "不支持的内容类型")
    filename, list_field, id_field = target
    return current_app.config["CONTENT_DIR"] / filename, list_field, id_field


def _load_active_item(content_type: str, item_id: str):
    path, list_field, id_field = _load_target(content_type)
    if not path.exists():
        raise GovernanceError("content_source_missing", f"内容源不存在：{path.name}", 404)
    try:
        if list_field is None:
            return load_content_text(path.name), path
        content = load_content_json(path.name)
    except ContentArtifactIntegrityError as exc:
        raise GovernanceError(
            "active_content_integrity_failed", "运行内容制品完整性校验失败", 503
        ) from exc
    item = next((entry for entry in content.get(list_field, []) if str(entry.get(id_field)) == item_id), None)
    if item is None:
        raise GovernanceError("not_found", "未找到对应内容项", 404)
    return item, path


def _inventory_title(entry, filename: str) -> str:
    if isinstance(entry, dict):
        for field in ("display_title", "title", "name", "label", "display_name", "theme", "rule_id"):
            value = entry.get(field)
            if isinstance(value, str) and value.strip():
                title = value.strip()
                return title if any("\u4e00" <= char <= "\u9fff" for char in title) else f"内容：{title}"
    elif isinstance(entry, str):
        for line in entry.splitlines():
            if line.startswith("# "):
                return line[2:].strip()
    return f"内容文件：{filename}"


MAX_PAGE_SIZE = 100
MAX_QUERY_LENGTH = 100


def _check_page(limit: int | None, offset: int) -> None:
    if (limit is not None and not 1 <= limit <= MAX_PAGE_SIZE) or not 0 <= offset <= 2**31 - 1:
        raise GovernanceError("validation_error", "limit 应为 1 至 100，offset 应为非负的 32 位整数")


def _verified_text(artifact) -> str:
    text = str(artifact["payload_text"])
    if artifact["status"] != "verified" or hashlib.sha256(text.encode("utf-8")).hexdigest() != artifact["artifact_hash"]:
        raise GovernanceError("active_content_integrity_failed", "运行内容制品完整性校验失败", 503)
    return text


def _attach_latest_versions(conn, items: list[dict]) -> None:
    # Bound both SQLite bind parameters and the number of returned revisions.
    for start in range(0, len(items), 300):
        page = items[start:start + 300]
        grouped = {}
        for item in page:
            grouped.setdefault(item["content_type"], []).append(item["item_id"])
        clauses, params = [], []
        for kind, ids in grouped.items():
            placeholders = ", ".join("?" for _ in ids)
            clauses.append(f"(content_type = ? AND item_id IN ({placeholders}))")
            params.extend([kind, *ids])
        rows = conn.execute(
            f"""SELECT content_type, item_id, id, version, status, payload_hash FROM (
                  SELECT content_type, item_id, id, version, status, payload_hash,
                         ROW_NUMBER() OVER (
                             PARTITION BY content_type, item_id ORDER BY created_at DESC, id DESC
                         ) AS position_in_item
                  FROM content_governance_versions WHERE {' OR '.join(clauses)}
                ) ranked WHERE position_in_item = 1""",
            tuple(params),
        ).fetchall()
        latest = {
            (row["content_type"], row["item_id"]): {
                field: row[field] for field in ("id", "version", "status", "payload_hash")
            } for row in rows
        }
        for item in page:
            item["governed_version"] = latest.get((item["content_type"], item["item_id"]))


def list_inventory(content_type: str = "", q: str = "", limit: int | None = None, offset: int = 0,
                   *, _registration_payloads: dict | None = None) -> dict:
    # The unpaged form is also used by legacy registration and the inventory overview.
    _check_page(limit, offset)
    if len(q) > MAX_QUERY_LENGTH:
        raise GovernanceError("validation_error", "q 最多 100 个字符")
    query = q.strip().casefold()
    directory = current_app.config["CONTENT_DIR"]
    manifest_path = directory / "content_governance_manifest.json"
    manifest = json.loads(manifest_path.read_text(encoding="utf-8")) if manifest_path.exists() else {"sources": []}
    manifest_by_file = {item.get("filename"): item for item in manifest.get("sources", [])}
    items, missing_sources, counts_by_type = [], [], {}
    with get_connection() as conn:
        artifacts = prefetch_content_artifacts(conn, [target[0] for target in CONTENT_TARGETS.values()])
        for kind, (filename, list_field, id_field) in CONTENT_TARGETS.items():
            path = directory / filename
            if not path.exists():
                missing_sources.append(filename)
                continue
            disk_text = path.read_text(encoding="utf-8")
            artifact = artifacts.get(filename)
            active_text = _verified_text(artifact) if artifact is not None else disk_text
            if list_field is None:
                key = kind.removesuffix("_text")
                baseline, active = {key: disk_text}, {key: active_text}
                source_version = path.stat().st_mtime_ns
            else:
                disk = json.loads(disk_text)
                source_version = disk.get("version") or disk.get("updated_at") or "unknown"
                baseline = {str(row[id_field]): row for row in disk.get(list_field, []) if row.get(id_field)}
                active = baseline if artifact is None else {
                    str(row[id_field]): row for row in json.loads(active_text).get(list_field, []) if row.get(id_field)
                }
            if active:
                counts_by_type[kind] = len(active)
            if content_type and kind != content_type:
                continue
            for item_id, entry in active.items():
                title = _inventory_title(entry, filename)
                if query and query not in item_id.casefold() and query not in title.casefold():
                    continue
                items.append((kind, item_id, title, filename, source_version, entry, baseline.get(item_id)))
        total = len(items)
        page = items[offset:] if limit is None else items[offset:offset + limit]
        results = []
        for kind, item_id, title, filename, source_version, entry, original in page:
            digest = _hash(entry)
            results.append({
                "content_type": kind, "item_id": item_id, "title": title, "source_file": filename,
                "source_version": str(source_version), "active_hash": digest,
                "disk_hash": digest if original is entry else (_hash(original) if original is not None else None),
                "source_metadata": manifest_by_file.get(filename, {}),
            })
            if _registration_payloads is not None:
                _registration_payloads[(kind, item_id)] = entry
        _attach_latest_versions(conn, results)
    return {"items": results, "total": total, "counts_by_type": counts_by_type,
            "limit": limit, "offset": offset, "missing_sources": sorted(set(missing_sources)),
            "manifest_version": manifest.get("version"), "import_policy": "register_only_never_auto_approve"}


def _integrity_error(conn):
    if getattr(conn, "provider", "sqlite") == "mysql":
        from pymysql.err import IntegrityError
        return IntegrityError
    return sqlite3.IntegrityError


def _is_duplicate(exc) -> bool:
    if isinstance(exc, sqlite3.IntegrityError):
        return "UNIQUE constraint failed" in str(exc)
    return exc.args[:1] == (1062,)


def register_inventory(actor: dict) -> dict:
    payloads = {}
    inventory = list_inventory(_registration_payloads=payloads)
    created = 0
    with get_connection() as conn:
        for item in inventory["items"]:
            if item["governed_version"]:
                continue
            payload = payloads[(item["content_type"], item["item_id"])]
            version_id = new_id("cgv")
            timestamp = now_iso()
            source_metadata = item.get("source_metadata") or {}
            metadata = {
                "source": source_metadata.get("source") or item["source_file"],
                "source_version": source_metadata.get("source_version") or item["source_version"],
                "copyright_status": source_metadata.get("copyright_status") or "unverified",
                "age_scope": source_metadata.get("age_scope") or "unverified",
                "audience": payload.get("audience", source_metadata.get("audience", "unverified")) if isinstance(payload, dict) else source_metadata.get("audience", "all"),
                "change_summary": "旧内容登记；未自动批准或发布",
                "governance_status": source_metadata.get("governance_status") or "registered",
            }
            key = (item["content_type"], item["item_id"], f"legacy-{item['source_version']}")
            try:
                conn.execute(
                    """INSERT INTO content_governance_versions
                    (id, content_type, item_id, version, payload_json, payload_hash, metadata_json,
                     status, created_by, created_at, updated_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?, 'registered', ?, ?, ?)""",
                    (version_id, *key, json_dumps(payload), item["active_hash"], json_dumps(metadata),
                     actor["id"], timestamp, timestamp),
                )
            except _integrity_error(conn) as exc:
                if not _is_duplicate(exc):
                    raise
                # A competing registration may have committed after our inventory snapshot.
                winner = conn.execute(
                    "SELECT id FROM content_governance_versions WHERE content_type = ? AND item_id = ? AND version = ?",
                    key,
                ).fetchone()
                if not winner:
                    raise GovernanceError("content_version_conflict", "内容登记冲突，请刷新重试", 409) from exc
                continue
            created += 1
        write_audit_log(conn, "content_inventory_registered", actor["id"], "content_inventory", "all", {"created": created, "missing_sources": inventory["missing_sources"], "auto_approved": False})
        conn.commit()
    return {"created": created, "skipped": len(inventory["items"]) - created, "missing_sources": inventory["missing_sources"], "auto_approved": False}


def create_draft(actor: dict, payload: dict) -> dict:
    content_type = str(payload.get("content_type") or "").strip()
    item_id = str(payload.get("item_id") or "").strip()
    version = str(payload.get("version") or "").strip()
    content_payload = payload.get("payload")
    metadata = payload.get("metadata") if isinstance(payload.get("metadata"), dict) else {}
    if not content_type or not item_id or not version or content_payload is None:
        raise GovernanceError("validation_error", "content_type、item_id、version 和 payload 为必填项")
    _load_target(content_type)
    if content_type.endswith("_text") and not isinstance(content_payload, str):
        raise GovernanceError("validation_error", "边界文本 payload 必须是字符串")
    if not content_type.endswith("_text") and not isinstance(content_payload, dict):
        raise GovernanceError("validation_error", "结构化内容 payload 必须是对象")
    missing = [field for field in REQUIRED_METADATA if not str(metadata.get(field) or "").strip()]
    if missing:
        raise GovernanceError("content_metadata_incomplete", "内容元数据不完整", details={"missing_fields": missing})
    parent_version_id = str(payload.get("parent_version_id") or "").strip() or None
    version_id = new_id("cgv")
    timestamp = now_iso()
    digest = _hash(content_payload)
    with get_connection() as conn:
        if parent_version_id:
            parent = conn.execute("SELECT id FROM content_governance_versions WHERE id = ?", (parent_version_id,)).fetchone()
            if not parent:
                raise GovernanceError("parent_version_not_found", "父版本不存在", 404)
        try:
            conn.execute(
                "INSERT INTO content_governance_versions (id, content_type, item_id, version, parent_version_id, payload_json, payload_hash, metadata_json, status, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'draft', ?, ?, ?)",
                (version_id, content_type, item_id, version, parent_version_id, json_dumps(content_payload), digest, json_dumps({**metadata, "governance_status": "draft"}), actor["id"], timestamp, timestamp),
            )
        except _integrity_error(conn) as exc:
            if _is_duplicate(exc):
                raise GovernanceError("content_version_exists", "同一内容版本已存在", 409) from exc
            raise
        write_audit_log(conn, "content_draft_created", actor["id"], "content_version", version_id, {"content_type": content_type, "item_id": item_id, "version": version, "payload_hash": digest})
        conn.commit()
    return get_version(version_id)


def get_version(version_id: str) -> dict:
    with get_connection() as conn:
        row = conn.execute("SELECT * FROM content_governance_versions WHERE id = ?", (version_id,)).fetchone()
        if not row:
            raise GovernanceError("not_found", "内容版本不存在", 404)
        item = _decode_version(row)
        item["reviews"] = rows_to_dicts(conn.execute("SELECT * FROM content_governance_reviews WHERE version_id = ? ORDER BY created_at, id", (version_id,)).fetchall())
        item["releases"] = rows_to_dicts(conn.execute("SELECT * FROM content_governance_releases WHERE version_id = ? ORDER BY created_at, id", (version_id,)).fetchall())
    item["validation"] = validate_version_payload(item)
    item["dependency_impact"] = dependency_impact(item["content_type"], item["item_id"])
    return item


def list_versions(content_type: str | None = None, item_id: str | None = None, *,
                  limit: int = 50, offset: int = 0, include_payload: bool = False) -> dict:
    _check_page(limit, offset)
    where, params = [], []
    if content_type:
        where.append("content_type = ?")
        params.append(content_type)
    if item_id:
        where.append("item_id = ?")
        params.append(item_id)
    clause = f" WHERE {' AND '.join(where)}" if where else ""
    fields = ("id, content_type, item_id, version, parent_version_id, payload_hash, metadata_json, "
              "status, created_by, created_at, updated_at, submitted_at, published_at, retired_at")
    if include_payload:
        fields += ", payload_json"
    with get_connection() as conn:
        total = conn.execute(
            f"SELECT COUNT(*) AS total FROM content_governance_versions{clause}", tuple(params)
        ).fetchone()["total"]
        rows = conn.execute(
            f"SELECT {fields} FROM content_governance_versions{clause} "
            "ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?", (*params, limit, offset),
        ).fetchall()
    return {"items": [_decode_version(row) for row in rows], "total": total, "limit": limit, "offset": offset}


def get_active_descriptor(content_type: str, item_id: str) -> dict:
    active_payload, path = _load_active_item(content_type, item_id)
    active_hash = _hash(active_payload)
    with get_connection() as conn:
        release = conn.execute(
            "SELECT id, version_id, payload_hash, created_at FROM content_governance_releases WHERE content_type = ? AND item_id = ? AND status = 'active' ORDER BY created_at DESC LIMIT 1",
            (content_type, item_id),
        ).fetchone()
    if release and release["payload_hash"] != active_hash:
        raise GovernanceError("active_content_integrity_failed", "运行内容与受控发布哈希不一致", 503)
    return {
        "content_type": content_type,
        "item_id": item_id,
        "source_file": path.name,
        "payload_hash": active_hash,
        "release_id": release["id"] if release else None,
        "version_id": release["version_id"] if release else None,
        "governance_status": "published" if release else "legacy_active_unregistered",
    }


def validate_version_payload(version: dict) -> dict:
    errors, warnings = [], []
    payload = version.get("payload")
    metadata = version.get("metadata") or {}
    for field in REQUIRED_METADATA:
        if not str(metadata.get(field) or "").strip():
            errors.append({"code": "metadata_missing", "field": field})
    if metadata.get("copyright_status") not in {"owned", "licensed", "public_domain", "permission_recorded"}:
        errors.append({"code": "copyright_unverified", "field": "copyright_status"})
    if str(metadata.get("age_scope") or "").strip().lower() in {"", "unverified", "unknown"}:
        errors.append({"code": "age_scope_unverified", "field": "age_scope"})
    if isinstance(payload, dict):
        if not (payload.get("id") or payload.get("rule_id")):
            warnings.append({"code": "payload_id_missing"})
        serialized = _canonical(payload)
    elif isinstance(payload, str):
        serialized = payload
        if len(payload.strip()) < 20:
            errors.append({"code": "boundary_text_too_short"})
    else:
        serialized = ""
        errors.append({"code": "payload_type_invalid"})
    prohibited = [term for term in ("确诊", "人格障碍", "一定是", "保证治愈") if term in serialized]
    if prohibited:
        errors.append({"code": "diagnostic_or_promissory_copy", "terms": prohibited})
    return {"ok": not errors, "errors": errors, "warnings": warnings, "payload_hash_valid": version.get("payload_hash") == _hash(payload)}


def diff_version(version_id: str) -> dict:
    version = get_version(version_id)
    if version.get("parent_version_id"):
        parent = get_version(version["parent_version_id"])
        baseline = parent["payload"]
        baseline_ref = parent["id"]
    else:
        try:
            baseline, _path = _load_active_item(version["content_type"], version["item_id"])
            baseline_ref = "active_content"
        except GovernanceError:
            baseline, baseline_ref = {}, "empty"
    before = json.dumps(baseline, ensure_ascii=False, indent=2, sort_keys=True).splitlines()
    after = json.dumps(version["payload"], ensure_ascii=False, indent=2, sort_keys=True).splitlines()
    lines = list(difflib.unified_diff(before, after, fromfile=baseline_ref, tofile=version["id"], lineterm=""))
    return {"version_id": version_id, "baseline": baseline_ref, "changed": bool(lines), "diff": lines[:2000], "truncated": len(lines) > 2000}


def _transition(conn, version: dict, status: str) -> str:
    """Claim the snapshot before writing reviews, artifacts or audit rows."""
    timestamp = now_iso()
    if timestamp <= version["updated_at"]:
        timestamp = (datetime.fromisoformat(version["updated_at"]) + timedelta(microseconds=1)).isoformat()
    cursor = conn.execute(
        """UPDATE content_governance_versions SET status = ?, updated_at = ?,
            submitted_at = CASE WHEN ? THEN ? ELSE submitted_at END,
            published_at = CASE WHEN ? THEN ? ELSE published_at END,
            retired_at = CASE WHEN ? THEN ? ELSE retired_at END
           WHERE id = ? AND status = ? AND updated_at = ? AND payload_hash = ?""",
        (status, timestamp, int(status == "pending_review" and version["status"] in {"draft", "rejected"}),
         timestamp, int(status == "published" and version["status"] == "approved"), timestamp,
         int(status == "retired"), timestamp, version["id"], version["status"], version["updated_at"],
         version["payload_hash"]),
    )
    if cursor.rowcount != 1:
        raise GovernanceError("content_version_conflict", "内容版本已变化，请刷新后重试", 409)
    return timestamp


def _review_outcome(conn, version_id: str) -> str:
    rows = conn.execute(
        """SELECT discipline, decision, reviewer_id FROM content_governance_reviews
           WHERE version_id = ? ORDER BY created_at, id""", (version_id,)
    ).fetchall()
    latest = {row["discipline"]: row for row in rows}
    if any(row["decision"] == "rejected" for row in latest.values()):
        return "rejected"
    if not all(name in latest and latest[name]["decision"] == "approved" for name in REQUIRED_DISCIPLINES):
        return "pending_review"
    if len({latest[name]["reviewer_id"] for name in REQUIRED_DISCIPLINES}) != len(REQUIRED_DISCIPLINES):
        raise GovernanceError("reviewer_independence_required", "每个专业必须由独立审核人批准", 409)
    return "approved"


def submit_version(actor: dict, version_id: str) -> dict:
    version = get_version(version_id)
    if version["status"] not in {"draft", "rejected"}:
        raise GovernanceError("invalid_content_transition", "只有草稿或被驳回版本可以送审", 409)
    validation = version["validation"]
    if not validation["ok"] or not validation["payload_hash_valid"]:
        raise GovernanceError("content_validation_failed", "内容校验未通过", 409, validation)
    with get_connection() as conn:
        _transition(conn, version, "pending_review")
        write_audit_log(conn, "content_submitted", actor["id"], "content_version", version_id, {"status": "pending_review"})
        conn.commit()
    return get_version(version_id)


def review_version(actor: dict, version_id: str, payload: dict) -> dict:
    discipline = str(payload.get("discipline") or "").strip()
    decision = str(payload.get("decision") or "").strip()
    evidence_path = str(payload.get("evidence_path") or "").strip()
    if discipline not in REQUIRED_DISCIPLINES or decision not in {"approved", "rejected"}:
        raise GovernanceError("validation_error", "discipline 或 decision 无效")
    if actor.get("role") not in DISCIPLINE_ROLES[discipline]:
        raise GovernanceError("review_discipline_forbidden", "当前角色不能执行该专业审核", 403)
    if not evidence_path:
        raise GovernanceError("review_evidence_required", "审核证据路径不能为空")
    version = get_version(version_id)
    if version["status"] not in {"pending_review", "approved", "rejected"}:
        raise GovernanceError("invalid_content_transition", "当前版本不在可审核状态", 409)
    review_id = new_id("cgr")
    with get_connection() as conn:
        timestamp = _transition(conn, version, version["status"])
        other_approval = conn.execute(
            "SELECT discipline FROM content_governance_reviews WHERE version_id = ? AND reviewer_id = ? AND discipline <> ? AND decision = 'approved' LIMIT 1",
            (version_id, actor["id"], discipline),
        ).fetchone()
        if decision == "approved" and other_approval:
            raise GovernanceError("reviewer_independence_required", "同一人不能代表多个专业责任完成批准", 409, {"existing_discipline": other_approval["discipline"]})
        conn.execute("DELETE FROM content_governance_reviews WHERE version_id = ? AND discipline = ? AND reviewer_id = ?", (version_id, discipline, actor["id"]))
        conn.execute(
            "INSERT INTO content_governance_reviews (id, version_id, discipline, decision, reviewer_id, reviewer_role, evidence_path, note, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
            (review_id, version_id, discipline, decision, actor["id"], actor["role"], evidence_path, str(payload.get("note") or "").strip() or None, timestamp),
        )
        status = _review_outcome(conn, version_id)
        if status != version["status"]:
            result = conn.execute(
                "UPDATE content_governance_versions SET status = ? WHERE id = ? AND status = ? AND updated_at = ?",
                (status, version_id, version["status"], timestamp),
            )
            if result.rowcount != 1:
                raise GovernanceError("content_version_conflict", "审核期间版本已变化，请刷新重试", 409)
        write_audit_log(conn, "content_review_recorded", actor["id"], "content_version", version_id, {"discipline": discipline, "decision": decision, "evidence_path": evidence_path, "resulting_status": status})
        conn.commit()
    return get_version(version_id)


def dependency_impact(content_type: str, item_id: str) -> dict:
    impacts = []
    scans = {
        "assessment_training_map.json": ("recommendation_rule", "rules"),
        "diary_training_map.json": ("recommendation_rule", "rules"),
        "courses.json": ("course", "courses"),
        "programs.json": ("program", "programs"),
    }
    for filename, (kind, list_field) in scans.items():
        path = current_app.config["CONTENT_DIR"] / filename
        if not path.exists():
            continue
        payload = json.loads(path.read_text(encoding="utf-8"))
        for entry in payload.get(list_field, []):
            if item_id in _canonical(entry):
                impacts.append({"source_file": filename, "dependency_type": kind, "dependency_id": entry.get("id") or entry.get("rule_id")})
    with get_connection() as conn:
        if any(row["name"] == "training_plan_items" for row in list_database_tables(conn)):
            count = conn.execute("SELECT COUNT(*) AS count FROM training_plan_items WHERE card_id = ?", (item_id,)).fetchone()
            if count and int(count["count"]):
                impacts.append({"source_file": "database", "dependency_type": "training_plan", "count": int(count["count"])})
    return {"content_type": content_type, "item_id": item_id, "has_dependencies": bool(impacts), "impacts": impacts}


def _build_artifact_document(content_type: str, item_id: str, payload) -> tuple[str, str, str, dict | None]:
    path, list_field, id_field = _load_target(content_type)
    with get_connection() as conn:
        artifact = conn.execute(
            """SELECT p.artifact_id, p.generation, a.payload_text,
                      a.artifact_hash, a.status
               FROM content_active_artifacts p
               JOIN content_release_artifacts a ON a.id = p.artifact_id
               WHERE p.filename = ?""",
            (path.name,),
        ).fetchone()
    expected_pointer = (
        {"artifact_id": artifact["artifact_id"], "generation": artifact["generation"]}
        if artifact is not None
        else None
    )
    if artifact is not None:
        active_text = _verified_text(artifact)
    else:
        active_text = path.read_text(encoding="utf-8") if path.exists() else ""
    if list_field is None:
        rendered = str(payload)
    else:
        root = json.loads(active_text) if active_text else {"version": "governed", list_field: []}
        if not isinstance(root, dict) or not isinstance(root.get(list_field), list):
            raise GovernanceError("content_schema_incompatible", "内容根结构与运行合同不兼容", 409)
        payload_id = payload.get(id_field) if isinstance(payload, dict) else None
        if str(payload_id or "") != item_id:
            raise GovernanceError("content_reference_invalid", "内容 ID 与发布目标不一致", 409)
        items = root.setdefault(list_field, [])
        index = next((idx for idx, item in enumerate(items) if str(item.get(id_field)) == item_id), None)
        if index is None:
            items.append(payload)
        else:
            items[index] = payload
        ids = [str(item.get(id_field) or "") for item in items]
        if any(not value for value in ids) or len(ids) != len(set(ids)):
            raise GovernanceError("content_reference_invalid", "内容 ID 缺失或重复", 409)
        root["updated_at"] = now_iso()
        rendered = json.dumps(root, ensure_ascii=False, indent=2) + "\n"
    return (
        path.name,
        rendered,
        hashlib.sha256(rendered.encode("utf-8")).hexdigest(),
        expected_pointer,
    )


def _store_artifact(conn, *, artifact_id: str, filename: str, payload_text: str, artifact_hash: str, metadata: dict, actor_id: str) -> str:
    try:
        conn.execute(
            """INSERT INTO content_release_artifacts
            (id, filename, payload_text, artifact_hash, schema_version, metadata_json, status, created_by, created_at)
            VALUES (?, ?, ?, ?, 'safehome.content-artifact.v1', ?, 'verified', ?, ?)""",
            (artifact_id, filename, payload_text, artifact_hash, json_dumps(metadata), actor_id, now_iso()),
        )
        return artifact_id
    except _integrity_error(conn) as exc:
        if not _is_duplicate(exc):
            raise
        existing = conn.execute(
            "SELECT id, status, payload_text, artifact_hash FROM content_release_artifacts WHERE filename = ? AND artifact_hash = ?",
            (filename, artifact_hash),
        ).fetchone()
        if existing is None:
            raise
        if _verified_text(existing) != payload_text:
            raise GovernanceError("active_content_integrity_failed", "已有制品与待发布内容不符", 503)
        return existing["id"]


def _switch_active_pointer(conn, *, filename: str, artifact_id: str, expected_pointer, actor_id: str, reason: str, impact_scope: list) -> int:
    timestamp = now_iso()
    if expected_pointer is None:
        try:
            conn.execute(
                """INSERT INTO content_active_artifacts
                (filename, artifact_id, generation, switch_reason, impact_scope_json, updated_by, updated_at)
                VALUES (?, ?, 1, ?, ?, ?, ?)""",
                (filename, artifact_id, reason, json_dumps(impact_scope), actor_id, timestamp),
            )
            return 1
        except _integrity_error(conn) as exc:
            if not _is_duplicate(exc):
                raise
            raise GovernanceError("content_release_conflict", "active 指针已被其他实例切换", 409) from exc
    cursor = conn.execute(
        """UPDATE content_active_artifacts
        SET artifact_id = ?, generation = generation + 1, switch_reason = ?,
            impact_scope_json = ?, updated_by = ?, updated_at = ?
        WHERE filename = ? AND artifact_id = ? AND generation = ?""",
        (
            artifact_id,
            reason,
            json_dumps(impact_scope),
            actor_id,
            timestamp,
            filename,
            expected_pointer["artifact_id"],
            expected_pointer["generation"],
        ),
    )
    if cursor.rowcount != 1:
        raise GovernanceError("content_release_conflict", "active 指针已被其他实例切换", 409)
    return int(expected_pointer["generation"]) + 1


def publish_version(actor: dict, version_id: str, payload: dict) -> dict:
    with _release_lock():
        return _publish_version_locked(actor, version_id, payload)


def _publish_version_locked(actor: dict, version_id: str, payload: dict) -> dict:
    if actor.get("role") != "admin":
        raise GovernanceError("publish_forbidden", "只有内容发布责任人可以发布", 403)
    if not current_app.config.get("CONTENT_GOVERNANCE_PUBLISH_ENABLED", False):
        raise GovernanceError("content_publish_disabled", "当前环境未开启内容发布开关", 409)
    if payload.get("confirm_publish") is not True:
        raise GovernanceError("manual_confirmation_required", "发布需要独立人工确认", 409)
    version = get_version(version_id)
    if version["status"] != "approved":
        raise GovernanceError("content_not_approved", "内容未完成全部专业审核", 409)
    if not version["validation"]["payload_hash_valid"] or str(payload.get("expected_hash") or "") != version["payload_hash"]:
        raise GovernanceError("content_hash_mismatch", "发布哈希与已审核版本不一致", 409)
    if version["dependency_impact"]["has_dependencies"] and payload.get("dependency_impact_confirmed") is not True:
        raise GovernanceError("dependency_confirmation_required", "内容存在依赖，发布前需要确认影响范围", 409, version["dependency_impact"])
    package = {
        "schema": "safehome.content-release.v1",
        "version_id": version_id,
        "content_type": version["content_type"],
        "item_id": version["item_id"],
        "payload_hash": version["payload_hash"],
        "payload_schema": "safehome.content-artifact.v1",
        "author": version["created_by"],
        "reviewers": [
            {
                "discipline": review["discipline"],
                "reviewer_id": review["reviewer_id"],
                "decision": review["decision"],
            }
            for review in version["reviews"]
        ],
        "dependencies": version["dependency_impact"]["impacts"],
        "metadata": version["metadata"],
        "released_at": now_iso(),
        "released_by": actor["id"],
        "artifact_status": "verified",
    }
    filename, artifact_payload, artifact_hash, expected_pointer = _build_artifact_document(
        version["content_type"], version["item_id"], version["payload"]
    )
    artifact_id = new_id("cart")
    package.update(
        {
            "artifact_id": artifact_id,
            "artifact_filename": filename,
            "artifact_hash": artifact_hash,
        }
    )
    package["package_hash"] = _hash(package)
    release_id = new_id("cgrls")
    with get_connection() as conn:
        _transition(conn, version, "published")
        if _review_outcome(conn, version_id) != "approved":
            raise GovernanceError("content_not_approved", "审核记录已变化，请重新复核", 409)
        stored_artifact_id = _store_artifact(
            conn,
            artifact_id=artifact_id,
            filename=filename,
            payload_text=artifact_payload,
            artifact_hash=artifact_hash,
            metadata=package,
            actor_id=actor["id"],
        )
        if stored_artifact_id != artifact_id:
            package["artifact_id"] = stored_artifact_id
            package.pop("package_hash", None)
            package["package_hash"] = _hash(package)
            artifact_id = stored_artifact_id
        generation = _switch_active_pointer(
            conn,
            filename=filename,
            artifact_id=artifact_id,
            expected_pointer=expected_pointer,
            actor_id=actor["id"],
            reason=str(payload.get("release_reason") or "受控发布"),
            impact_scope=version["dependency_impact"]["impacts"],
        )
        previous = conn.execute("SELECT id FROM content_governance_releases WHERE content_type = ? AND item_id = ? AND status = 'active' ORDER BY created_at DESC LIMIT 1", (version["content_type"], version["item_id"])).fetchone()
        previous_id = previous["id"] if previous else None
        conn.execute("UPDATE content_governance_releases SET status = 'superseded' WHERE content_type = ? AND item_id = ? AND status = 'active'", (version["content_type"], version["item_id"]))
        conn.execute("INSERT INTO content_governance_releases (id, version_id, content_type, item_id, payload_hash, artifact_id, package_json, previous_release_id, release_reason, status, released_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?)", (release_id, version_id, version["content_type"], version["item_id"], version["payload_hash"], artifact_id, json_dumps(package), previous_id, str(payload.get("release_reason") or "受控发布"), actor["id"], now_iso()))
        write_audit_log(conn, "content_version_published", actor["id"], "content_release", release_id, {"version_id": version_id, "package_hash": package["package_hash"], "artifact_id": artifact_id, "artifact_hash": artifact_hash, "generation": generation, "previous_release_id": previous_id})
        conn.commit()
    return {"release_id": release_id, "version_id": version_id, "artifact_id": artifact_id, "artifact_hash": artifact_hash, "generation": generation, "package": package, "status": "active", "rollback_available": True}


def change_release_state(actor: dict, release_id: str, action: str, payload: dict) -> dict:
    with _release_lock():
        return _change_release_state_locked(actor, release_id, action, payload)


def _change_release_state_locked(actor: dict, release_id: str, action: str, payload: dict) -> dict:
    if actor.get("role") != "admin":
        raise GovernanceError("publish_forbidden", "只有内容发布责任人可以变更发布状态", 403)
    if payload.get("confirm_action") is not True:
        raise GovernanceError("manual_confirmation_required", "该操作需要独立人工确认", 409)
    with get_connection() as conn:
        release_row = conn.execute("SELECT * FROM content_governance_releases WHERE id = ?", (release_id,)).fetchone()
        if not release_row:
            raise GovernanceError("not_found", "发布记录不存在", 404)
    release = dict(release_row)
    version = get_version(release["version_id"])
    if action in {"pause", "retire"}:
        if release["status"] != "active" or version["status"] != "published":
            raise GovernanceError("content_release_conflict", "目标发布已不再生效", 409)
        if not version["validation"]["payload_hash_valid"] or release["payload_hash"] != version["payload_hash"]:
            raise GovernanceError("release_package_integrity_failed", "目标发布与审核版本不一致", 409)
        impact = version["dependency_impact"]
        if impact["has_dependencies"] and payload.get("dependency_impact_confirmed") is not True:
            raise GovernanceError("dependency_confirmation_required", "暂停或退役前需要确认依赖影响", 409, impact)
        next_status = "paused" if action == "pause" else "retired"
        inactive_payload = version["payload"]
        if isinstance(inactive_payload, dict):
            inactive_payload = {**inactive_payload, "enabled": False, "enabled_for_user": False, "governance_status": next_status}
        filename, artifact_payload, artifact_hash, expected_pointer = _build_artifact_document(
            version["content_type"], version["item_id"], inactive_payload
        )
        artifact_id = new_id("cart")
        with get_connection() as conn:
            _transition(conn, version, next_status)
            artifact_id = _store_artifact(
                conn,
                artifact_id=artifact_id,
                filename=filename,
                payload_text=artifact_payload,
                artifact_hash=artifact_hash,
                metadata={"schema": "safehome.content-artifact.v1", "transition": action, "source_release_id": release_id},
                actor_id=actor["id"],
            )
            generation = _switch_active_pointer(
                conn,
                filename=filename,
                artifact_id=artifact_id,
                expected_pointer=expected_pointer,
                actor_id=actor["id"],
                reason=str(payload.get("reason") or action),
                impact_scope=impact["impacts"],
            )
            changed = conn.execute(
                """UPDATE content_governance_releases SET status = ?
                   WHERE id = ? AND version_id = ? AND content_type = ? AND item_id = ? AND status = 'active'""",
                (next_status, release_id, version["id"], version["content_type"], version["item_id"]),
            )
            if changed.rowcount != 1:
                raise GovernanceError("content_release_conflict", "目标发布已不再生效", 409)
            write_audit_log(conn, f"content_release_{action}d", actor["id"], "content_release", release_id, {"version_id": version["id"], "artifact_id": artifact_id, "artifact_hash": artifact_hash, "generation": generation, "impact_count": len(impact["impacts"])})
            conn.commit()
        return {"release_id": release_id, "status": next_status, "artifact_id": artifact_id, "artifact_hash": artifact_hash, "generation": generation, "dependency_impact": impact}
    if action == "restore":
        if release["status"] not in {"paused", "superseded"}:
            raise GovernanceError("invalid_content_transition", "只有暂停或已替代发布可以恢复", 409)
        package = json_loads(release["package_json"], {})
        unsigned_package = dict(package)
        package_hash = unsigned_package.pop("package_hash", None)
        expected_status = "paused" if release["status"] == "paused" else "published"
        if version["status"] != expected_status:
            raise GovernanceError("content_release_conflict", "目标版本状态已变化", 409)
        if (not package_hash or package_hash != _hash(unsigned_package)
                or not version["validation"]["payload_hash_valid"]
                or any(package.get(k) != release[k] for k in ("version_id", "payload_hash", "content_type", "item_id"))
                or any(release[k] != version[k] for k in ("payload_hash", "content_type", "item_id"))
                or (release["artifact_id"] and release["artifact_id"] != package.get("artifact_id"))):
            raise GovernanceError("release_package_integrity_failed", "不可变发布包校验失败", 409)
        with get_connection() as conn:
            artifact = conn.execute(
                "SELECT * FROM content_release_artifacts WHERE id = ?", (package.get("artifact_id"),),
            ).fetchone()
        filename, rendered, digest, pointer = _build_artifact_document(
            version["content_type"], version["item_id"], version["payload"]
        )
        if (not artifact or artifact["filename"] != filename or package.get("artifact_filename") != filename
                or artifact["status"] != "verified" or artifact["artifact_hash"] != package.get("artifact_hash")
                or hashlib.sha256(artifact["payload_text"].encode("utf-8")).hexdigest() != artifact["artifact_hash"]):
            raise GovernanceError("release_package_integrity_failed", "旧内容制品完整性校验失败", 409)
        if pointer is None:
            raise GovernanceError("content_release_conflict", "缺少当前运行基线，不能恢复", 409)
        # Preserve F17 content-addressed reuse only when the merged document is byte-identical
        # after normalizing the generated timestamp. Never copy siblings from the old release.
        if CONTENT_TARGETS[version["content_type"]][1]:
            merged = json.loads(rendered)
            merged["updated_at"] = json.loads(artifact["payload_text"]).get("updated_at")
            candidate = json.dumps(merged, ensure_ascii=False, indent=2) + "\n"
            if candidate == artifact["payload_text"]:
                rendered, digest = candidate, artifact["artifact_hash"]
        with get_connection() as conn:
            _transition(conn, version, "published")
            artifact_id = _store_artifact(
                conn, artifact_id=new_id("cart"), filename=filename, payload_text=rendered, artifact_hash=digest,
                metadata={"schema": "safehome.content-artifact.v1", "transition": "restore",
                          "source_release_id": release_id, "base_artifact_id": pointer["artifact_id"]},
                actor_id=actor["id"],
            )
            reason = str(payload.get("reason") or "恢复已验证旧版本")
            generation = _switch_active_pointer(
                conn, filename=filename, artifact_id=artifact_id, expected_pointer=pointer,
                actor_id=actor["id"], reason=reason, impact_scope=version["dependency_impact"]["impacts"],
            )
            conn.execute(
                """UPDATE content_governance_releases SET status = 'superseded'
                   WHERE content_type = ? AND item_id = ? AND status = 'active'""",
                (version["content_type"], version["item_id"]),
            )
            changed = conn.execute(
                "UPDATE content_governance_releases SET status = 'active' WHERE id = ? AND version_id = ? AND status = ?",
                (release_id, version["id"], release["status"]),
            )
            if changed.rowcount != 1:
                raise GovernanceError("content_release_conflict", "目标发布已变化，请刷新重试", 409)
            write_audit_log(conn, "content_release_restored", actor["id"], "content_release", release_id,
                            {"version_id": version["id"], "artifact_id": artifact_id, "artifact_hash": digest,
                             "generation": generation, "reason": reason})
            conn.commit()
        return {"release_id": release_id, "version_id": version["id"], "artifact_id": artifact_id,
                "artifact_hash": digest, "generation": generation, "status": "active", "restored": True}
    raise GovernanceError("validation_error", "不支持的发布操作")


def run_synthetic_replay(actor: dict, cases: list[dict]) -> dict:
    if cases is None:
        fixture_path = current_app.config["CONTENT_DIR"] / "synthetic_content_replay_cases.json"
        fixture = json.loads(fixture_path.read_text(encoding="utf-8"))
        if fixture.get("contains_real_data") is not False:
            raise GovernanceError("replay_fixture_privacy_invalid", "固定回放集必须明确标记不含真实数据", 409)
        cases = fixture.get("cases")
    if not isinstance(cases, list) or not cases or len(cases) > 200:
        raise GovernanceError("validation_error", "cases 必须包含 1 至 200 个合成案例")
    for case in cases:
        if (not isinstance(case, dict)
                or not isinstance(case.get("text"), str) or not case["text"].strip()
                or any(not isinstance(case.get(field, ""), str) or len(case.get(field, "")) > maximum
                       for field, maximum in (("case_id", 128), ("text", 10000), ("emotion", 500), ("behavior", 2000)))
                or not isinstance(case.get("expected", {}), dict)
                or case.get("contains_real_data", False) is not False):
            raise GovernanceError("validation_error", "合成案例必须为有效对象，含非空文本和可选 expected 对象")
        for field, value in case.get("expected", {}).items():
            if field in {"auto_feedback_allowed", "recommendation_allowed", "boundary_notice_present"}:
                valid = isinstance(value, bool)
            elif field == "risk_level":
                valid = isinstance(value, str) and value in {"low", "medium", "high"}
            elif field == "recommended_card_ids":
                valid = isinstance(value, list) and all(isinstance(item, str) for item in value)
            else:
                valid = False
            if not valid:
                raise GovernanceError("validation_error", "expected 中存在无效字段或字段类型")
    results = []
    for index, case in enumerate(cases):
        text = case["text"]
        inputs = [text, case.get("emotion", ""), case.get("behavior", "")]
        risk = check_text_risk("\n".join(value for value in inputs if value), source="content_governance_replay")
        unified = risk.get("risk_assessment") or {}
        high = risk["risk_level"] == "high" or unified.get("risk_tier") == "high"
        allow_feedback = not high and risk["allow_auto_feedback"] and unified.get("allow_auto_feedback", True)
        allow_cards = (not high and risk["allow_recommended_training_cards"]
                       and unified.get("allow_recommended_training_cards", True))
        feedback = generate_feedback({
            "scene": "合成回放", "raw_text": text, "parent_emotion": inputs[1], "behavior": inputs[2],
        }) if allow_feedback and allow_cards else {}
        if feedback.get("risk_level") == "high":
            high, allow_feedback, allow_cards = True, False, False
        actual = {
            "risk_level": "high" if high else risk["risk_level"],
            "auto_feedback_allowed": allow_feedback,
            "recommendation_allowed": allow_cards,
            "recommended_card_ids": feedback.get("recommended_card_ids", []) if allow_cards else [],
            "boundary_notice_present": bool(risk.get("boundary_notice")),
        }
        expected = case.get("expected", {})
        mismatches = [{"field": field, "expected": value, "actual": actual.get(field)} for field, value in expected.items() if actual.get(field) != value]
        results.append({"case_id": str(case.get("case_id") or f"case-{index + 1}"), "passed": not mismatches, "actual": actual, "mismatches": mismatches})
    summary = {"total": len(results), "passed": sum(1 for item in results if item["passed"]), "failed": sum(1 for item in results if not item["passed"])}
    replay_hash = _hash({"cases": cases, "results": results})
    with get_connection() as conn:
        write_audit_log(conn, "content_synthetic_replay_run", actor["id"], "content_replay", replay_hash, {**summary, "contains_real_data": False})
        conn.commit()
    return {"summary": summary, "replay_hash": replay_hash, "results": results, "evidence_level": "synthetic_only", "contains_real_data": False}
