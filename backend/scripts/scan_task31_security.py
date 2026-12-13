"""Local, redacted Task 31 security configuration scanner.

This scanner never prints secret values and does not claim a network advisory scan.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import re
import subprocess
from pathlib import Path


ROOT = Path(__file__).resolve().parents[2]
SECRET_PATTERNS = (
    re.compile(r"-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----"),
    re.compile(r"\bsk-[A-Za-z0-9_-]{20,}\b"),
    re.compile(r"\bAKID[A-Za-z0-9]{12,}\b"),
)
SOURCE_SUFFIXES = {".py", ".ts", ".tsx", ".js", ".json", ".yaml", ".yml"}
ACTIVE_ROOT_DOCS = ("AGENTS.md", "DESIGN.md", "ARCHITECTURE.md", "CONTEXT.md", "README.md")
AGENTS_MAX_BYTES = 10240
LOCAL_DOC_PATH_RE = re.compile(
    r"(?<![A-Za-z0-9_./\\:-])((?:apps|backend|content|docs|scripts|shared|config|design)[/\\][^\s`'\"()\[\]<>，。；：、）]+)"
)
LOCAL_PATH_LEAK_RE = re.compile(
    r"(?:[A-Za-z]:[/\\]Users[/\\]|AppData[/\\]Local[/\\]Temp)",
    re.IGNORECASE,
)
_TEMPLATE_MARKERS = ("*", "<", ">", "{", "}", "$", "...", "…")
_TEMPLATE_PARAM_RE = re.compile(r"/:[A-Za-z_]")


def check_root_docs_hygiene(root: Path = ROOT) -> dict:
    dead_links: list[str] = []
    local_path_leaks: list[str] = []
    for doc_name in ACTIVE_ROOT_DOCS:
        doc_path = root / doc_name
        if not doc_path.is_file():
            continue
        text = _read(doc_path)
        for match in LOCAL_DOC_PATH_RE.finditer(text):
            raw = match.group(1).replace("\\", "/")
            candidate = raw.split("#", 1)[0].rstrip(".,;:!?）”。’'")
            if not candidate:
                continue
            if any(marker in candidate for marker in _TEMPLATE_MARKERS) or _TEMPLATE_PARAM_RE.search(candidate):
                continue
            if not (root / candidate).exists():
                entry = f"{doc_name}:{candidate}"
                if entry not in dead_links:
                    dead_links.append(entry)
        for leak in LOCAL_PATH_LEAK_RE.finditer(text):
            entry = f"{doc_name}:{leak.group(0)}"
            if entry not in local_path_leaks:
                local_path_leaks.append(entry)

    agents_path = root / "AGENTS.md"
    agents_bytes = agents_path.stat().st_size if agents_path.is_file() else -1
    agents_over_budget = agents_bytes < 0 or agents_bytes > AGENTS_MAX_BYTES
    return {
        "dead_links": dead_links,
        "agents_bytes": agents_bytes,
        "agents_max_bytes": AGENTS_MAX_BYTES,
        "agents_over_budget": agents_over_budget,
        "local_path_leaks": local_path_leaks,
    }


def _tracked_files(root: Path) -> list[Path]:
    result = subprocess.run(
        ["git", "ls-files", "-z"], cwd=root, check=True, capture_output=True
    )
    return [root / name.decode("utf-8") for name in result.stdout.split(b"\0") if name]


def _read(path: Path) -> str:
    try:
        return path.read_text(encoding="utf-8")
    except (OSError, UnicodeDecodeError):
        return ""


_REQUIREMENT_INCLUDE_RE = re.compile(r"^(?:-r|--requirement)(?:\s+|=)(.+)$")


def _collect_requirement_pins(req_path: Path, *, seen: set[Path] | None = None) -> tuple[list[str], list[str]]:
    """Recursively resolve `-r/--requirement` includes and collect pinned vs unpinned specs."""
    visited = seen if seen is not None else set()
    resolved = req_path.resolve()
    if resolved in visited:
        return [], []
    visited.add(resolved)
    if not resolved.exists():
        return [], [str(req_path.name)]

    dependencies: list[str] = []
    unpinned: list[str] = []
    for raw_line in _read(resolved).splitlines():
        line = raw_line.split("#", 1)[0].strip()
        if not line:
            continue
        include_match = _REQUIREMENT_INCLUDE_RE.match(line)
        if include_match:
            include_target = include_match.group(1).strip().strip("'\"")
            target_path = (resolved.parent / include_target).resolve()
            if not target_path.exists():
                unpinned.append(line)
                continue
            nested_deps, nested_unpinned = _collect_requirement_pins(target_path, seen=visited)
            dependencies.extend(nested_deps)
            unpinned.extend(nested_unpinned)
            continue
        dependencies.append(line)
        if "==" not in line:
            unpinned.append(line)
    return dependencies, unpinned


def run_scan(root: Path = ROOT) -> dict:
    tracked = _tracked_files(root)
    source_files = [
        path for path in tracked
        if path.suffix.lower() in SOURCE_SUFFIXES or path.name == "Dockerfile"
    ]
    secret_hits: list[str] = []
    for path in source_files:
        relative = path.relative_to(root).as_posix()
        if relative.startswith(("docs/", "content/", "backend/tests/", "apps/web/tests/")):
            continue
        text = _read(path)
        if any(pattern.search(text) for pattern in SECRET_PATTERNS):
            secret_hits.append(relative)

    _dependencies, unpinned = _collect_requirement_pins(root / "backend" / "requirements.txt")
    docker = _read(root / "Dockerfile")
    container_runs_as_non_root = re.search(
        r"(?m)^USER\s+(?:safehome|nonroot|65532(?::65532)?)\s*$", docker
    ) is not None
    config = _read(root / "backend" / "config.py")
    app = _read(root / "backend" / "app.py")
    forbidden_artifacts = [
        path.relative_to(root).as_posix()
        for path in tracked
        if path.suffix.lower() in {".db", ".sqlite", ".sqlite3", ".pem", ".key"}
        or any(part in {"node_modules", "__pycache__", ".venv", "dist"} for part in path.parts)
    ]
    doc_hygiene = check_root_docs_hygiene(root)
    docs_budget_ok = not doc_hygiene["dead_links"] and not doc_hygiene["agents_over_budget"]
    checks = [
        {"id": "tracked_secret_patterns", "status": "passed" if not secret_hits else "failed", "severity": "blocker", "count": len(secret_hits), "paths": secret_hits},
        {"id": "dependency_pins", "status": "passed" if not unpinned else "failed", "severity": "warning", "count": len(unpinned), "packages": unpinned},
        {"id": "container_non_root", "status": "passed" if container_runs_as_non_root else "failed", "severity": "blocker"},
        {"id": "cors_allowlist", "status": "passed" if "origin in app.config.get(\"ALLOWED_ORIGINS\"" in app else "failed", "severity": "blocker"},
        {"id": "production_default_secret_guards", "status": "passed" if ("生产环境禁止使用默认 SECRET_KEY" in config or ("非开发环境必须配置独立强密钥" in config and all(k in config for k in ("SESSION_SECRET_KEY", "PHONE_HASH_PEPPER", "ANONYMIZATION_SALT", "DATA_ENCRYPTION_KEY")))) and "生产环境禁止使用默认 ADMIN_EXPORT_TOKEN" in config else "failed", "severity": "blocker"},
        {"id": "api_security_headers", "status": "passed" if all(name in app for name in ("X-Content-Type-Options", "X-Frame-Options", "Referrer-Policy", "Permissions-Policy")) else "failed", "severity": "blocker"},
        {"id": "tracked_runtime_artifacts", "status": "passed" if not forbidden_artifacts else "failed", "severity": "blocker", "count": len(forbidden_artifacts), "paths": forbidden_artifacts},
        {"id": "root_docs_dead_links_and_budget", "status": "passed" if docs_budget_ok else "failed", "severity": "blocker", "dead_links": doc_hygiene["dead_links"], "agents_bytes": doc_hygiene["agents_bytes"], "agents_max_bytes": doc_hygiene["agents_max_bytes"]},
        {"id": "root_docs_local_path_leak", "status": "passed" if not doc_hygiene["local_path_leaks"] else "failed", "severity": "blocker", "count": len(doc_hygiene["local_path_leaks"]), "leaks": doc_hygiene["local_path_leaks"]},
        {"id": "network_dependency_advisories", "status": "evidence_pending", "severity": "external_gate", "reason": "本地离线扫描不连接漏洞库，需CI或获批网络环境生成依赖告警证据。"},
    ]
    blockers = [item["id"] for item in checks if item["status"] == "failed" and item["severity"] == "blocker"]
    warnings = [item["id"] for item in checks if item["status"] in {"failed", "evidence_pending"} and item["severity"] != "blocker"]
    payload = {
        "schema": "safehome.task31.security_scan.v1",
        "mode": "local_static_redacted",
        "hard_checks_passed": not blockers,
        "blockers": blockers,
        "warnings": warnings,
        "checks": checks,
        "secret_values_returned": False,
        "production_approval_inferred": False,
    }
    payload["artifact_hash"] = hashlib.sha256(
        json.dumps(payload, ensure_ascii=False, sort_keys=True).encode("utf-8")
    ).hexdigest()
    return payload


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--json", action="store_true")
    args = parser.parse_args()
    result = run_scan()
    if args.json:
        print(json.dumps(result, ensure_ascii=False, indent=2))
    else:
        print(f"security scan: blockers={len(result['blockers'])}; warnings={len(result['warnings'])}; hash={result['artifact_hash'][:16]}")
    return 0 if result["hard_checks_passed"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
