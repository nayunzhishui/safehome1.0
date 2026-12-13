"""Offline SQLite disaster recovery: disposable fixtures; no user data or live DB."""

from __future__ import annotations

import hashlib
import hmac
import json
import sqlite3
import sys
from contextlib import closing
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from scripts import backup_sqlite, restore_sqlite, verify_privacy_restore as privacy
from services import database_recovery_service as recovery
from services.referential_integrity_service import RELATIONSHIPS


KEY = b"synthetic-restore-unit-fixture"
SUBJECT = "synthetic-1"
DIGEST = hmac.new(KEY, SUBJECT.encode(), hashlib.sha256).hexdigest()


def _hash(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def _db(path):
    with closing(sqlite3.connect(path)) as conn:
        conn.executescript("""
            CREATE TABLE users (id TEXT PRIMARY KEY, status TEXT);
            INSERT INTO users VALUES ('synthetic-1', 'active');
            CREATE TABLE explicit_schema_migrations (version TEXT PRIMARY KEY);
            INSERT INTO explicit_schema_migrations VALUES ('2026_12_01_087');
            CREATE TABLE assessment_results (user_id TEXT);
            CREATE TABLE checkins (user_id TEXT);
            CREATE TABLE messages (user_id TEXT);
            CREATE TABLE research_work_items (user_id TEXT);
            CREATE TABLE therapeutic_assessment_cases (participant_user_id TEXT);
            CREATE TABLE emotion_diaries (user_id TEXT);
            CREATE TABLE consent_records (
                id TEXT, user_id TEXT, subject_id TEXT, consent_type TEXT, event_version INTEGER,
                created_at TEXT, agreed INTEGER, event_type TEXT, revoked_at TEXT
            );
            CREATE TABLE family_links (parent_user_id TEXT, student_user_id TEXT);
            INSERT INTO family_links VALUES ('synthetic-1', NULL);
            CREATE TABLE risk_review_records (user_id TEXT);
            CREATE TABLE relationship_pilot_enrollments (id TEXT, user_id TEXT);
            CREATE TABLE research_delivery_workflows (enrollment_id TEXT);
            CREATE TABLE privacy_deletion_tombstones (
                subject_hash TEXT, replacement_user_id TEXT, scope_json TEXT,
                created_at TEXT, proof_hash TEXT
            );
        """)
    return path


def _edit(path, sql, params=()):
    with closing(sqlite3.connect(path)) as conn:
        conn.execute(sql, params)
        conn.commit()


def _deletion(path, *scopes, instant="2026-12-01T00:00:00+00:00"):
    _edit(path, "INSERT INTO privacy_deletion_tombstones VALUES (?, 'removed', ?, ?, ?)",
          (DIGEST, json.dumps(scopes), instant, hashlib.sha256(instant.encode()).hexdigest()))


def _withdrawal(path, *, version=2):
    _edit(path, """INSERT INTO consent_records VALUES
        (?, ?, ?, 'anonymous_research', ?, '2026-12-13', 0, 'self_withdrawn', '2026-12-13')""",
        (f"decision-{version}", SUBJECT, SUBJECT, version))


def _target(tmp_path):
    target = tmp_path / "target.sqlite3"
    (tmp_path / ".safehome-recovery-target.json").write_text(
        json.dumps({"environment": "isolated_validation", "allowed_target": target.name}),
        encoding="utf-8",
    )
    return target


def _backup(source):
    backup = source.with_name("snapshot.sqlite3")
    manifest = recovery.create_sqlite_backup(source, backup, encryption_state="synthetic_unencrypted")
    return backup, manifest


def _verify(target, decisions):
    return privacy.verify(target, KEY, post_cutpoint_db=decisions, post_cutpoint_sha256=_hash(decisions))


def test_cli_online_copy_includes_committed_uncheckpointed_wal(tmp_path, monkeypatch):
    source = _db(tmp_path / "source.sqlite3")
    monkeypatch.setenv("DATABASE_PATH", str(source))
    monkeypatch.setenv("DB_PROVIDER", "sqlite")
    monkeypatch.setenv("APP_ENV", "development")
    monkeypatch.setattr(backup_sqlite, "BACKUP_DIR", tmp_path / "copies")
    with closing(sqlite3.connect(source)) as writer:
        writer.execute("PRAGMA journal_mode=WAL")
        writer.execute("PRAGMA wal_autocheckpoint=0")
        writer.execute("INSERT INTO checkins VALUES (?)", (SUBJECT,))
        writer.commit()
        assert Path(str(source) + "-wal").stat().st_size > 0
        assert backup_sqlite.main() == 0
        snapshot, = backup_sqlite.BACKUP_DIR.glob("*.sqlite3")
        with closing(sqlite3.connect(snapshot.as_uri() + "?mode=ro", uri=True)) as check:
            assert check.execute("SELECT COUNT(*) FROM checkins").fetchone()[0] == 1
        manifest = json.loads(Path(str(snapshot) + ".manifest.json").read_text(encoding="utf-8"))
        assert manifest["sha256"] == _hash(snapshot)
        assert manifest["table_counts"]["checkins"] == 1
        assert manifest["source_kind"] == "offline_sqlite"


def test_backup_missing_source_never_creates_empty_database(tmp_path):
    missing = tmp_path / "missing.sqlite3"
    with pytest.raises((recovery.RecoveryError, FileNotFoundError)):
        _backup(missing)
    assert not missing.exists()


def test_current_snapshot_verifies_runtime_and_policy_without_relaxing_nullable_links(tmp_path):
    backup, manifest = _backup(_db(tmp_path / "source.sqlite3"))
    restored = recovery.restore_sqlite_backup(backup, manifest, _target(tmp_path))
    assert restored["ok"] is True
    checked = restored["post_restore"]["relationships"]
    assert len(checked) == 12
    assert {item["id"] for item in recovery.load_recovery_policy()["relationships"]} <= set(checked)
    assert {f"{table}.{column}" for _, table, column, *_ in RELATIONSHIPS} <= {
        f"{item['child_table']}.{item['child_column']}" for item in checked.values()
    }


@pytest.mark.parametrize("fault", [
    "INSERT INTO checkins VALUES ('no-such-subject')",
    "INSERT INTO research_delivery_workflows VALUES ('unbound')",
    "INSERT INTO family_links VALUES (NULL, 'synthetic-1')",
    "DROP TABLE risk_review_records",
    "DROP TABLE research_work_items",
])
def test_block_orphans_and_absent_critical_tables_before_publication(tmp_path, fault):
    source = _db(tmp_path / "source.sqlite3")
    _edit(source, fault)
    backup, manifest = _backup(source)
    target = _db(_target(tmp_path))
    previous = _hash(target)
    with pytest.raises(recovery.RecoveryError):
        recovery.restore_sqlite_backup(backup, manifest, target)
    assert _hash(target) == previous
    assert not list(tmp_path.glob("*.restore"))


@pytest.mark.parametrize("field", ["schema_head", "table_counts", "sample_hashes"])
def test_same_digest_does_not_skip_postconditions(tmp_path, field):
    backup, manifest = _backup(_db(tmp_path / "source.sqlite3"))
    target = _target(tmp_path)
    recovery.restore_sqlite_backup(backup, manifest, target)
    with pytest.raises(recovery.RecoveryError):
        recovery.restore_sqlite_backup(backup, {**manifest, field: None}, target)


@pytest.mark.parametrize("suffix", ["-wal", "-shm", "-journal"])
def test_stale_sidecar_prevents_overwrite(tmp_path, suffix):
    backup, manifest = _backup(_db(tmp_path / "source.sqlite3"))
    target = _db(_target(tmp_path))
    _edit(target, "INSERT INTO messages VALUES (?)", (SUBJECT,))
    before = _hash(target)
    sidecar = Path(str(target) + suffix)
    sidecar.write_bytes(b"synthetic-sidecar")
    with pytest.raises(recovery.RecoveryError):
        recovery.restore_sqlite_backup(backup, manifest, target)
    assert _hash(target) == before and sidecar.read_bytes() == b"synthetic-sidecar"


def test_multiple_deletions_merge_distinct_scopes_even_with_overlap(tmp_path):
    target = _db(tmp_path / "target.sqlite3")
    _deletion(target, "participant_records")
    _deletion(target, "feedback_and_training")
    _edit(target, "INSERT INTO emotion_diaries VALUES (?)", (SUBJECT,))
    result = privacy.verify(target, KEY)
    assert not result["ok"] and result["violation_counts"] == {"emotion_diaries": 1}


def test_external_decisions_block_missing_or_stale_tombstone_even_without_rows(tmp_path):
    target, evidence = _db(tmp_path / "t.sqlite3"), _db(tmp_path / "e.sqlite3")
    _deletion(evidence, "participant_records", instant="2026-12-02T00:00:00+00:00")
    assert not _verify(target, evidence)["ok"]
    _deletion(target, "participant_records")
    assert not _verify(target, evidence)["ok"]
    _deletion(target, "participant_records", instant="2026-12-02T00:00:00+00:00")
    result = _verify(target, evidence)
    assert result["ok"] and result["post_cutpoint_checked"]
    assert DIGEST not in json.dumps(result) and SUBJECT not in json.dumps(result)


def test_research_withdrawal_must_be_current_and_not_reexported(tmp_path):
    target, evidence = _db(tmp_path / "t.sqlite3"), _db(tmp_path / "e.sqlite3")
    _withdrawal(evidence)
    _withdrawal(target, version=1)
    assert not _verify(target, evidence)["ok"]
    _withdrawal(target)
    assert _verify(target, evidence)["ok"]
    _edit(target, "CREATE TABLE records (user_id TEXT, module_type TEXT, export_allowed INTEGER)")
    _edit(target, "INSERT INTO records VALUES (?, 'other', 1)", (SUBJECT,))
    result = _verify(target, evidence)
    assert not result["ok"] and SUBJECT not in json.dumps(result)


def test_external_source_requires_independent_verified_snapshot(tmp_path):
    target, evidence = _db(tmp_path / "t.sqlite3"), _db(tmp_path / "e.sqlite3")
    assert not _verify(target, target)["ok"]
    assert not privacy.verify(target, KEY, post_cutpoint_db=evidence, post_cutpoint_sha256="0" * 64)["ok"]
    _edit(evidence, "DROP TABLE consent_records")
    assert not _verify(target, evidence)["ok"]


def test_cli_checks_current_decisions_before_replacing_and_preserves_prior_copy(tmp_path, monkeypatch):
    source = _db(tmp_path / "source.sqlite3")
    target = _db(_target(tmp_path))
    _edit(target, "INSERT INTO messages VALUES (?)", (SUBJECT,))
    before = _hash(target)
    evidence = _db(tmp_path / "e.sqlite3")
    _withdrawal(evidence)
    backup, manifest = _backup(source)
    Path(str(backup) + ".manifest.json").write_text(json.dumps(manifest), encoding="utf-8")
    monkeypatch.setenv("DB_PROVIDER", "sqlite")
    monkeypatch.setenv("APP_ENV", "development")
    monkeypatch.setenv("DATABASE_PATH", str(target))
    monkeypatch.setenv("PRIVACY_TOMBSTONE_SECRET", KEY.decode())
    monkeypatch.setattr(sys, "argv", [
        "restore_sqlite", str(backup), "--post-cutpoint-db", str(evidence),
        "--post-cutpoint-sha256", _hash(evidence),
    ])
    assert restore_sqlite.main() != 0
    assert _hash(target) == before
    _withdrawal(source)
    updated = tmp_path / "new.sqlite3"
    fresh = recovery.create_sqlite_backup(source, updated, encryption_state="synthetic_unencrypted")
    Path(str(updated) + ".manifest.json").write_text(json.dumps(fresh), encoding="utf-8")
    sys.argv[1] = str(updated)
    assert restore_sqlite.main() == 0
    assert _hash(target) == _hash(updated)
    original, = tmp_path.glob("target.sqlite3.before_restore_*")
    assert _hash(original) == before


def test_active_target_is_not_replaced_while_writer_has_reserved_lock(tmp_path):
    backup, manifest = _backup(_db(tmp_path / "source.sqlite3"))
    target = _db(_target(tmp_path))
    _edit(target, "INSERT INTO messages VALUES (?)", (SUBJECT,))
    before = _hash(target)
    with closing(sqlite3.connect(target)) as busy:
        busy.execute("BEGIN IMMEDIATE")
        with pytest.raises(recovery.RecoveryError):
            recovery.restore_sqlite_backup(backup, manifest, target)
        busy.rollback()
    assert before == _hash(target)


def test_synthetic_legacy_does_not_overwrite_current_target(tmp_path):
    source = _db(tmp_path / "source.sqlite3")
    _edit(source, "UPDATE explicit_schema_migrations SET version = '2026_08_25_070'")
    _edit(source, "DROP TABLE family_links")
    backup, manifest = _backup(source)
    target = _db(_target(tmp_path))
    before = _hash(target)
    with pytest.raises(recovery.RecoveryError):
        recovery.restore_sqlite_backup(backup, manifest, target)
    assert _hash(target) == before


def test_unapplied_withdrawal_not_erased_by_subsequent_consent_in_evidence(tmp_path):
    target, evidence = _db(tmp_path / "t.sqlite3"), _db(tmp_path / "e.sqlite3")
    _withdrawal(evidence)
    grant = """INSERT INTO consent_records VALUES
        ('grant-3', ?, ?, 'anonymous_research', 3, '2026-12-14', 1, 'self_agreed', NULL)"""
    _edit(evidence, grant, (SUBJECT, SUBJECT))
    _edit(target, grant, (SUBJECT, SUBJECT))
    assert not _verify(target, evidence)["ok"]
    _withdrawal(target)
    assert _verify(target, evidence)["ok"]


def test_deleted_status_alone_does_not_hide_remaining_identity(tmp_path):
    target, evidence = _db(tmp_path / "t.sqlite3"), _db(tmp_path / "e.sqlite3")
    _deletion(evidence, "account_identity")
    _deletion(target, "account_identity")
    _edit(target, "ALTER TABLE users ADD COLUMN phone_or_email TEXT")
    _edit(target, "UPDATE users SET status = 'deleted', phone_or_email = 'synthetic-contact'")
    result = _verify(target, evidence)
    assert not result["ok"] and "synthetic-contact" not in json.dumps(result)
    _edit(target, "UPDATE users SET phone_or_email = NULL")
    assert _verify(target, evidence)["ok"]


def test_failed_publish_leaves_old_file_and_no_staging_directory(tmp_path, monkeypatch):
    backup, manifest = _backup(_db(tmp_path / "source.sqlite3"))
    target = _db(_target(tmp_path))
    _edit(target, "INSERT INTO messages VALUES (?)", (SUBJECT,))
    previous = _hash(target)

    def interrupted_publish(_source, _target):
        raise OSError("synthetic disk full")

    monkeypatch.setattr(recovery.os, "replace", interrupted_publish)
    with pytest.raises(OSError, match="synthetic disk full"):
        recovery.restore_sqlite_backup(backup, manifest, target)
    assert _hash(target) == previous
    assert not list(tmp_path.glob(".safehome-restore-*"))
