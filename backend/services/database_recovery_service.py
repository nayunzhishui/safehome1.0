"""Optional verified MySQL TLS and isolated synthetic backup/restore helpers."""

from __future__ import annotations

import hashlib
import json
import os
import shutil
import sqlite3
import ssl
import tempfile
from collections.abc import Callable
from contextlib import closing
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from services.referential_integrity_service import RELATIONSHIPS


ROOT = Path(__file__).resolve().parents[2]
DEFAULT_POLICY_PATH = ROOT / "config" / "rc0810" / "database_recovery_policy.json"
ALLOWED_TLS_VERSIONS = {"TLSv1.2": ssl.TLSVersion.TLSv1_2, "TLSv1.3": ssl.TLSVersion.TLSv1_3}


@dataclass(frozen=True)
class RecoveryError(ValueError):
    message: str

    def __str__(self) -> str:
        return self.message


def _utc_now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def tls_contract_errors(
    settings: Any,
    policy: dict[str, Any] | None = None,
) -> list[str]:
    if str(getattr(settings, "APP_ENV", "")).lower() != "production" or str(
        getattr(settings, "DB_PROVIDER", "")
    ).lower() != "mysql":
        return []
    errors: list[str] = []
    tls_policy = (policy or load_recovery_policy()).get("tls", {})
    if tls_policy.get("mode") == "cloudbase_private_network_exception":
        exception = tls_policy.get("exception", {})
        if str(getattr(settings, "DEPLOYMENT_CLOUDBASE_ENV_ID", "")) != str(
            exception.get("cloudbase_environment_id", "")
        ):
            errors.append("mysql_tls_exception_environment_mismatch")
        if str(getattr(settings, "DEPLOYMENT_CLOUDBASE_SERVICE", "")) != str(
            exception.get("cloudbase_service", "")
        ):
            errors.append("mysql_tls_exception_service_mismatch")
        normalized_host = str(getattr(settings, "MYSQL_HOST", "") or "").strip().lower().rstrip(".")
        approved_host = str(getattr(settings, "DB_APPROVED_HOST_SHA256", "") or "").strip().lower()
        if not normalized_host or hashlib.sha256(normalized_host.encode("utf-8")).hexdigest() != approved_host:
            errors.append("mysql_tls_exception_host_not_approved")
        return errors
    ca_path = str(getattr(settings, "MYSQL_SSL_CA", "") or "").strip()
    # Without a CA, MySQLConnection uses its existing non-TLS connection path.
    if not ca_path:
        return []
    if not Path(ca_path).is_file():
        errors.append("mysql_tls_ca_required")
    if not bool(getattr(settings, "MYSQL_SSL_VERIFY_IDENTITY", False)):
        errors.append("mysql_tls_identity_verification_required")
    if str(getattr(settings, "MYSQL_TLS_MIN_VERSION", "")) not in ALLOWED_TLS_VERSIONS:
        errors.append("mysql_tls_minimum_version_too_low")
    return errors


def mysql_ssl_context(ca_path: str | Path | None, minimum_version: str) -> ssl.SSLContext:
    version = ALLOWED_TLS_VERSIONS.get(str(minimum_version))
    if version is None:
        raise RecoveryError("MySQL TLS 最低版本必须为 TLSv1.2 或 TLSv1.3")
    context = ssl.create_default_context(cafile=str(ca_path) if ca_path else None)
    context.minimum_version = version
    context.check_hostname = True
    context.verify_mode = ssl.CERT_REQUIRED
    return context


def verify_peer_hostname(certificate: dict[str, Any], hostname: str) -> None:
    ssl.match_hostname(certificate, hostname)


def public_tls_contract(
    ca_path: str,
    minimum_version: str,
    verify_identity: bool,
    *,
    mode: str = "required",
) -> dict[str, Any]:
    tls_enabled = bool(str(ca_path or "").strip())
    return {
        "mode": str(mode),
        "transport": "tls" if tls_enabled else "plaintext_private_network_exception",
        "ca_configured": tls_enabled,
        "verify_identity": bool(verify_identity) if tls_enabled else False,
        "minimum_version": str(minimum_version) if tls_enabled else None,
    }


def load_recovery_policy(path: str | Path | None = None) -> dict[str, Any]:
    payload = json.loads(Path(path or DEFAULT_POLICY_PATH).read_text(encoding="utf-8"))
    if payload.get("schema") != "safehome.rc0810.database-recovery-policy.v1":
        raise RecoveryError("数据库恢复策略版本无效")
    return payload


def _safe_identifier(value: str) -> str:
    if not value.replace("_", "a").isalnum() or not value:
        raise RecoveryError("关系合同包含非法标识符")
    return value


def _table_names(conn: sqlite3.Connection) -> set[str]:
    return {
        str(row[0])
        for row in conn.execute(
            "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'"
        ).fetchall()
    }


def _required_relationships() -> list[dict[str, Any]]:
    """Preserve F16 policy checks and additionally cover every runtime relation."""
    indexed = {}
    for item in load_recovery_policy()["relationships"]:
        key = tuple(item[field] for field in ("child_table", "child_column", "parent_table", "parent_column"))
        indexed[key] = dict(item)
    for name, child, column, parent, parent_column, nullable in RELATIONSHIPS:
        key = (child, column, parent, parent_column)
        relation = indexed.setdefault(key, {
            "id": name, "child_table": child, "child_column": column,
            "parent_table": parent, "parent_column": parent_column,
        })
        relation["nullable"] = nullable
    return list(indexed.values())


def detect_orphans(conn: sqlite3.Connection, relationships: list[dict[str, Any]]) -> dict[str, Any]:
    tables = _table_names(conn)
    results: dict[str, Any] = {}
    for relation in relationships:
        child = _safe_identifier(str(relation["child_table"]))
        parent = _safe_identifier(str(relation["parent_table"]))
        child_column = _safe_identifier(str(relation["child_column"]))
        parent_column = _safe_identifier(str(relation["parent_column"]))
        skip_null = f"c.{child_column} IS NOT NULL AND " if relation.get("nullable") else ""
        query = (
            f"SELECT COUNT(*) FROM {child} c WHERE {skip_null}"
            f"NOT EXISTS (SELECT 1 FROM {parent} p WHERE p.{parent_column} = c.{child_column})"
        )
        missing = sorted({child, parent} - tables)
        count = None if missing else int(conn.execute(query).fetchone()[0])
        results[str(relation["id"])] = {
            "status": "missing_table" if missing else ("passed" if count == 0 else "failed"),
            "ok": count == 0,
            "missing_tables": missing,
            "child_table": child,
            "child_column": child_column,
            "orphan_count": count,
            "orphan_detection_sql": query,
        }
    return results


def _require_offline(path: Path) -> None:
    if any(os.path.lexists(str(path) + tail) for tail in ("-wal", "-shm", "-journal")):
        raise RecoveryError("恢复文件仍有 SQLite 日志或共享内存；请先离线封存")


def _require_idle_target(path: Path) -> None:
    """Probe for readers/writers immediately before publishing into a stopped environment."""
    _require_offline(path)
    with path.open("rb") as stream:
        header = stream.read(20)
    if header[:16] != b"SQLite format 3\0" or header[18:20] != b"\x01\x01":
        raise RecoveryError("原目标不是离线回滚日志模式 SQLite")
    try:
        with closing(sqlite3.connect(path.as_uri() + "?mode=rw", uri=True, timeout=0)) as conn:
            conn.execute("BEGIN EXCLUSIVE")
            conn.rollback()
    except sqlite3.Error as exc:
        raise RecoveryError("原目标仍被占用或无法取得独占锁") from exc
    _require_offline(path)


def _database_snapshot(path: Path) -> dict[str, Any]:
    _require_offline(path)
    conn = sqlite3.connect(path.as_uri() + "?mode=ro&immutable=1", uri=True)
    conn.row_factory = sqlite3.Row
    try:
        integrity = str(conn.execute("PRAGMA integrity_check").fetchone()[0])
        tables = sorted(_table_names(conn))
        counts: dict[str, int] = {}
        samples: dict[str, str] = {}
        for table in tables:
            safe = _safe_identifier(table)
            counts[table] = int(conn.execute(f"SELECT COUNT(*) FROM {safe}").fetchone()[0])
            rows = conn.execute(f"SELECT * FROM {safe} ORDER BY rowid LIMIT 10").fetchall()
            encoded = json.dumps(
                [dict(row) for row in rows], ensure_ascii=False, sort_keys=True, default=str
            ).encode("utf-8")
            samples[table] = hashlib.sha256(encoded).hexdigest()
        schema_head = None
        if "explicit_schema_migrations" in tables:
            row = conn.execute(
                "SELECT version FROM explicit_schema_migrations ORDER BY version DESC LIMIT 1"
            ).fetchone()
            schema_head = str(row["version"]) if row else None
        relationships = detect_orphans(conn, _required_relationships())
        return {
            "ok": integrity == "ok" and bool(schema_head) and all(item["ok"] for item in relationships.values()),
            "integrity_check": integrity,
            "schema_head": schema_head,
            "table_counts": counts,
            "sample_hashes": samples,
            "relationships": relationships,
            "orphan_count": sum(item["orphan_count"] or 0 for item in relationships.values()),
        }
    finally:
        conn.close()


def create_sqlite_backup(
    source_path: str | Path,
    backup_path: str | Path,
    *,
    encryption_state: str,
    source_kind: str = "synthetic_sqlite",
) -> dict[str, Any]:
    """Write a new, standalone snapshot. Online source may have committed WAL pages."""
    source = Path(source_path).resolve(strict=True)
    backup = Path(backup_path).absolute()
    if not source.is_file() or os.path.lexists(backup):
        raise RecoveryError("源无效或备份目标已存在")
    _require_offline(backup)
    started_at = _utc_now()
    backup.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=backup.parent, prefix=".safehome-backup-") as stage:
        temporary = Path(stage) / "snapshot.sqlite3"
        with closing(sqlite3.connect(source.as_uri() + "?mode=ro", uri=True)) as reader:
            with closing(sqlite3.connect(temporary)) as writer:
                reader.backup(writer, pages=256)
                if writer.execute("PRAGMA journal_mode=DELETE").fetchone()[0] != "delete":
                    raise RecoveryError("无法生成独立 SQLite 备份")
        snapshot = _database_snapshot(temporary)
        if snapshot["integrity_check"] != "ok":
            raise RecoveryError("备份完整性检查失败")
        manifest = {
            "schema": "safehome.rc0810.database-backup-manifest.v1",
            "source_kind": source_kind,
            "schema_head": snapshot["schema_head"],
            "table_counts": snapshot["table_counts"],
            "sample_hashes": snapshot["sample_hashes"],
            "sha256": _sha256(temporary),
            "started_at": started_at,
            "finished_at": _utc_now(),
            "encryption_state": str(encryption_state),
            "production_release_approved": False,
        }
        # Same filesystem, no overwrite; never publish a partially copied snapshot.
        os.link(temporary, backup)
    return manifest


def _validate_target_marker(target: Path) -> None:
    marker_path = target.parent / ".safehome-recovery-target.json"
    if not marker_path.is_file():
        raise RecoveryError("缺少隔离恢复目标标识")
    try:
        marker = json.loads(marker_path.read_text(encoding="utf-8"))
    except json.JSONDecodeError as exc:
        raise RecoveryError("隔离恢复目标标识无效") from exc
    if marker.get("environment") == "production":
        raise RecoveryError("禁止恢复到 production 目标")
    if marker.get("environment") != "isolated_validation" or marker.get("allowed_target") != target.name:
        raise RecoveryError("隔离恢复目标标识不匹配")


def _checked_snapshot(path: Path, manifest: dict[str, Any], *, allow_legacy: bool) -> dict[str, Any]:
    if _sha256(path) != manifest["sha256"]:
        raise RecoveryError("暂存副本摘要不匹配")
    snapshot = _database_snapshot(path)
    if snapshot["integrity_check"] != "ok":
        raise RecoveryError("恢复副本完整性检查失败")
    for field, label in (("schema_head", "版本"), ("table_counts", "表计数"), ("sample_hashes", "抽样摘要")):
        if not snapshot[field] or snapshot[field] != manifest.get(field):
            raise RecoveryError(f"恢复后{label}不匹配")
    if snapshot["orphan_count"]:
        raise RecoveryError("恢复副本存在孤儿记录")
    if not snapshot["ok"]:
        # Older synthetic migration drills start before the supported runtime schema.
        # They may be inspected in isolation, never accepted as a complete restore.
        head = snapshot["schema_head"]
        archived = (
            allow_legacy and manifest.get("source_kind") == "synthetic_sqlite"
            and manifest.get("encryption_state") == "synthetic_unencrypted"
            and isinstance(head, str) and len(head) == 14
            and head[-4] == "_" and head[-3:].isdigit() and 0 < int(head[-3:]) < 78
        )
        if not archived:
            raise RecoveryError("恢复副本缺少关键关系表")
    return snapshot


def restore_sqlite_backup(
    backup_path: str | Path,
    manifest: dict[str, Any],
    target_path: str | Path,
    *,
    inject_failure: bool = False,
    verify_staged: Callable[[Path], dict[str, Any]] | None = None,
    before_publish: Callable[[Path], None] | None = None,
) -> dict[str, Any]:
    """Publish only a checked, offline copy in an explicitly marked isolation directory."""
    backup = Path(backup_path).resolve()
    raw_target = Path(target_path)
    target = raw_target.resolve()
    if raw_target.is_symlink() or target == backup or (target.exists() and target.samefile(backup)):
        raise RecoveryError("恢复目标必须是独立离线文件")
    _validate_target_marker(target)
    if not isinstance(manifest, dict) or manifest.get("schema") != "safehome.rc0810.database-backup-manifest.v1":
        raise RecoveryError("备份清单版本无效")
    if not backup.is_file() or _sha256(backup) != manifest.get("sha256"):
        raise RecoveryError("备份校验摘要不匹配")
    if manifest.get("source_kind") != "synthetic_sqlite" and verify_staged is None:
        raise RecoveryError("缺少独立隐私后验")
    _require_offline(backup)
    _require_offline(target)
    previous = _sha256(target) if target.exists() else None
    already = previous == manifest["sha256"]
    with tempfile.TemporaryDirectory(dir=target.parent, prefix=".safehome-restore-") as stage:
        candidate = Path(stage) / "staged.restore"
        shutil.copyfile(backup, candidate)
        if inject_failure:
            raise RecoveryError("模拟恢复中断")
        legacy_drill = verify_staged is None and (previous is None or already)
        snapshot = _checked_snapshot(candidate, manifest, allow_legacy=legacy_drill)
        if verify_staged is not None:
            privacy = verify_staged(candidate)
            if privacy.get("ok") is not True or privacy.get("post_cutpoint_checked") is not True:
                raise RecoveryError("恢复副本未通过切点后隐私核验")
        if previous is not None:
            _require_idle_target(target)
            if not already and before_publish is not None:
                before_publish(target)
        _require_offline(target)
        _require_offline(candidate)
        _validate_target_marker(target)
        if target.is_symlink() or (_sha256(target) if target.exists() else None) != previous:
            raise RecoveryError("原目标在恢复期间已经变化")
        if _sha256(candidate) != manifest["sha256"]:
            raise RecoveryError("恢复核验后副本已变化")
        if not already:
            os.replace(candidate, target)
    return {
        "ok": snapshot["ok"],
        "status": "already_restored" if already else "restored",
        "post_restore": snapshot,
        "permission_check": "isolated_validation_only" if snapshot["ok"] else "legacy_synthetic_archive_only",
        "production_release_approved": False,
    }
