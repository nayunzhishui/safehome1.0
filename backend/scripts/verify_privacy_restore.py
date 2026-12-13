"""Read-only privacy tombstone verification for a restored SQLite backup."""

from __future__ import annotations

import argparse
import hashlib
import hmac
import json
import os
import re
import sqlite3
from contextlib import closing
from pathlib import Path


USER_TABLES = (
    "goals", "emotion_diaries", "emotion_thermometer", "feedback_results", "checkins",
    "assessment_results", "student_profiles", "student_profile_followups", "student_sandplay_entries",
    "parent_assessment_submissions", "records", "consent_records", "risk_review_records", "weekly_reports",
    "supervision_requests", "messages", "notification_preferences", "notification_deliveries",
    "relationship_pilot_enrollments", "relationship_screening_reports", "relationship_pilot_tasks",
    "relationship_narratives", "relationship_longitudinal_entries", "relationship_hypothesis_feedback", "feedback_ledger",
    "therapeutic_assessment_cases", "therapeutic_assessment_actions",
)

TABLE_SCOPES = {
    "consent_records": "account_identity",
    "goals": "participant_records", "emotion_diaries": "participant_records", "emotion_thermometer": "participant_records",
    "assessment_results": "participant_records", "student_profiles": "participant_records", "student_profile_followups": "participant_records",
    "student_sandplay_entries": "participant_records", "parent_assessment_submissions": "participant_records", "risk_review_records": "participant_records",
    "feedback_results": "feedback_and_training", "feedback_ledger": "feedback_and_training", "checkins": "feedback_and_training",
    "weekly_reports": "feedback_and_training", "supervision_requests": "feedback_and_training",
    "messages": "messages_and_notifications", "notification_preferences": "messages_and_notifications", "notification_deliveries": "messages_and_notifications",
    "relationship_pilot_enrollments": "relationship_pilot", "relationship_screening_reports": "relationship_pilot",
    "relationship_pilot_tasks": "relationship_pilot", "relationship_narratives": "relationship_pilot",
    "relationship_longitudinal_entries": "relationship_pilot", "relationship_hypothesis_feedback": "relationship_pilot",
    "records": "research_outputs",
    "therapeutic_assessment_cases": "therapeutic_assessment",
    "therapeutic_assessment_actions": "therapeutic_assessment",
}


def _subject(secret: bytes, user_id: str) -> str:
    return hmac.new(secret, str(user_id).encode("utf-8"), hashlib.sha256).hexdigest()


def _read_tombstones(conn, *, strict: bool):
    """Union every (subject, scope); retain separate proofs for successive decisions."""
    fields = "subject_hash, scope_json" + (", created_at, proof_hash" if strict else "")
    decisions = set()
    by_subject: dict[str, set[str]] = {}
    count = 0
    allowed = set(TABLE_SCOPES.values())
    for row in conn.execute(f"SELECT {fields} FROM privacy_deletion_tombstones"):
        count += 1
        subject, scopes = row["subject_hash"], json.loads(row["scope_json"])
        if not isinstance(subject, str) or not re.fullmatch("[a-f0-9]{64}", subject):
            raise ValueError("墓碑主体无效")
        if not isinstance(scopes, list) or not scopes or any(
            not isinstance(scope, str) or scope not in allowed for scope in scopes
        ):
            raise ValueError("墓碑范围无效")
        by_subject.setdefault(subject, set()).update(scopes)
        if strict:
            if not row["created_at"] or not re.fullmatch("[a-f0-9]{64}", row["proof_hash"] or ""):
                raise ValueError("缺少决定凭据")
            for scope in scopes:
                decisions.add((subject, scope, row["created_at"], row["proof_hash"]))
    return count, by_subject, decisions


def _latest_consent(conn, secret: bytes):
    """Order exactly as consent_service.latest_consent_event, separately by consent type."""
    latest, withdrawals = {}, {}
    for row in conn.execute("""
        SELECT id, COALESCE(subject_id, user_id) AS subject, consent_type, agreed,
               event_type, event_version, revoked_at, created_at
        FROM consent_records WHERE consent_type IN ('anonymous_research','research_authorization')
        ORDER BY event_version DESC, created_at DESC, id DESC
    """):
        if not row["subject"] or not row["id"] or not row["created_at"] or row["agreed"] not in (0, 1):
            raise ValueError("撤回证明不完整")
        key = (_subject(secret, row["subject"]), row["consent_type"])
        event = (row["agreed"], row["id"], row["event_version"],
                 row["created_at"], row["event_type"], row["revoked_at"])
        latest.setdefault(key, event)
        if not row["agreed"] or row["event_type"] == "self_withdrawn" or row["revoked_at"]:
            withdrawals.setdefault(key, set()).add(event)
    return latest, withdrawals


def _verify_decisions(conn, secret: bytes, external, tables: set[str]) -> dict:
    count, scopes, proofs = _read_tombstones(conn, strict=external is not None)
    missing, withdrawal_gap = 0, 0
    withdrawing = set()
    if external is not None:
        _, authoritative, expected = _read_tombstones(external, strict=True)
        missing = len(expected - proofs)
        for digest, values in authoritative.items():
            scopes.setdefault(digest, set()).update(values)
        local_latest, local_withdrawals = _latest_consent(conn, secret)
        latest, withdrawals = _latest_consent(external, secret)
        for key, decisions in withdrawals.items():
            # A later grant changes current state but cannot substitute for an absent withdrawal.
            if latest[key] in decisions:
                withdrawing.add(key[0])
            if not decisions.issubset(local_withdrawals.get(key, ())) or local_latest.get(key) != latest[key]:
                withdrawal_gap += 1

    violations = {}

    def matches(uid, scope):
        return scope in scopes.get(_subject(secret, uid), ())

    if "users" in tables:
        identity_fields = ("username", "phone_or_email", "password_hash", "wechat_openid",
                           "wechat_unionid", "wechat_oa_openid", "phone_hash", "avatar_url")
        present = {row["name"] for row in conn.execute("PRAGMA table_info(users)")}
        identity = " OR ".join(f"{name} IS NOT NULL" for name in identity_fields if name in present) or "0"
        violations["users"] = sum(
            matches(row["id"], "account_identity") and (row["status"] != "deleted" or bool(row["residual"]))
            for row in conn.execute(f"SELECT id, status, ({identity}) AS residual FROM users")
        )
    for table in USER_TABLES:
        if table not in tables:
            continue
        column = "participant_user_id" if table.startswith("therapeutic_assessment_") else "user_id"
        if table == "records":
            # Match the split in privacy_request_service._table_count.
            rows = conn.execute("SELECT DISTINCT user_id, module_type FROM records WHERE user_id IS NOT NULL")
            violations[table] = sum(
                matches(row[0], "participant_records" if row[1] in ("thermometer_anchor", "deep_report")
                        else "research_outputs") for row in rows
            )
        else:
            rows = conn.execute(f"SELECT DISTINCT {column} FROM {table} WHERE {column} IS NOT NULL")
            violations[table] = sum(matches(row[0], TABLE_SCOPES[table]) for row in rows)
    if "therapeutic_assessment_cases" in tables:
        for table in ("therapeutic_assessment_feedback_versions", "therapeutic_assessment_events"):
            if table in tables:
                rows = conn.execute(
                    f"SELECT DISTINCT c.participant_user_id FROM {table} d "
                    "JOIN therapeutic_assessment_cases c ON c.id = d.case_id "
                    "WHERE c.participant_user_id IS NOT NULL"
                )
                violations[table] = sum(matches(row[0], "therapeutic_assessment") for row in rows)
    if withdrawing:
        for table in ("student_profiles", "student_profile_followups", "student_sandplay_entries",
                      "parent_assessment_submissions", "records"):
            if table in tables:
                rows = conn.execute(f"SELECT DISTINCT user_id FROM {table} WHERE export_allowed <> 0")
                violations[table + "_export"] = sum(_subject(secret, row[0]) in withdrawing for row in rows)
    violations = {name: value for name, value in violations.items() if value}
    reason = None
    if missing or withdrawal_gap:
        reason = "post_cutpoint_decisions_missing"
    elif violations:
        reason = "deleted_subject_reappeared_after_restore"
    return {
        "ok": reason is None,
        "reason": reason,
        "tombstone_count": count,
        "missing_tombstone_scope_count": missing,
        "missing_withdrawal_count": withdrawal_gap,
        "violation_counts": violations,
        "raw_identifiers_included": False,
        "post_cutpoint_checked": external is not None,
        "production_release_approved": False,
    }


def _blocked(reason):
    return {"ok": False, "reason": reason, "tombstone_count": 0, "violation_counts": {},
            "raw_identifiers_included": False, "post_cutpoint_checked": False,
            "production_release_approved": False}


def file_sha256(path):
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def _sealed(path):
    return not any(os.path.lexists(str(path) + suffix) for suffix in ("-wal", "-shm", "-journal"))


def verify(database_path: Path, secret: bytes, *, post_cutpoint_db: Path | None = None,
           post_cutpoint_sha256: str | None = None) -> dict:
    """Local-only calls are diagnostics. Restore needs an independently sealed decision snapshot.

    The custodian provides the fresh SQLite cutpoint export and its digest separately.
    It must cover both deletion proofs and current research consent decisions.
    This checks matching decisions without importing or changing the underlying rows.
    """
    if not secret:
        raise ValueError("必须提供与执行时一致的墓碑HMAC密钥")
    try:
        restored = Path(database_path).resolve(strict=True)
        with closing(sqlite3.connect(restored.as_uri() + "?mode=ro", uri=True)) as conn:
            conn.row_factory = sqlite3.Row
            conn.execute("BEGIN")
            tables = {row[0] for row in conn.execute("SELECT name FROM sqlite_master WHERE type='table'")}
            if "privacy_deletion_tombstones" not in tables:
                return _blocked("tombstone_table_missing")
            if post_cutpoint_db is None:
                if post_cutpoint_sha256 is not None:
                    return _blocked("external_source_missing")
                return _verify_decisions(conn, secret, None, tables)
            evidence = Path(post_cutpoint_db).resolve(strict=True)
            if (restored.samefile(evidence) or not _sealed(evidence) or not post_cutpoint_sha256
                    or not hmac.compare_digest(file_sha256(evidence), post_cutpoint_sha256)):
                return _blocked("external_snapshot_invalid")
            with closing(sqlite3.connect(evidence.as_uri() + "?mode=ro&immutable=1", uri=True)) as external:
                external.row_factory = sqlite3.Row
                if external.execute("PRAGMA integrity_check").fetchone()[0] != "ok":
                    return _blocked("external_integrity_failed")
                result = _verify_decisions(conn, secret, external, tables)
            if not _sealed(evidence) or not hmac.compare_digest(file_sha256(evidence), post_cutpoint_sha256):
                return _blocked("external_snapshot_changed")
            return result
    except (OSError, sqlite3.Error, ValueError, TypeError):
        return _blocked("privacy_evidence_invalid")


def main() -> int:
    parser = argparse.ArgumentParser(description="只读核对恢复库与独立封存的最新注销/撤回决定")
    parser.add_argument("--db", type=Path, required=True)
    parser.add_argument("--post-cutpoint-db", type=Path, required=True)
    parser.add_argument("--post-cutpoint-sha256", required=True)
    parser.add_argument("--secret", help="兼容旧调用；优先使用 PRIVACY_TOMBSTONE_SECRET 环境变量")
    args = parser.parse_args()
    key = args.secret or os.getenv("PRIVACY_TOMBSTONE_SECRET")
    result = verify(args.db, key.encode("utf-8"), post_cutpoint_db=args.post_cutpoint_db,
                    post_cutpoint_sha256=args.post_cutpoint_sha256) if key else _blocked("secret_missing")
    print(json.dumps(result, ensure_ascii=False, sort_keys=True))
    return 0 if result["ok"] and result["post_cutpoint_checked"] else 2


if __name__ == "__main__":
    raise SystemExit(main())
