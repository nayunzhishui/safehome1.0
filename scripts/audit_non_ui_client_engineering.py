"""Non-UI client engineering guard for Web and WeChat mini-program transports."""
from __future__ import annotations

from pathlib import Path
import re


ROOT = Path(__file__).resolve().parents[1]
WEB_AUTH = ROOT / "apps" / "web" / "src" / "services" / "authState.ts"
MINIPROGRAM = ROOT / "apps" / "miniprogram"
# api.js is the primary transport. minorSafeguardsApi.js is an inherited,
# intentionally narrow safety transport kept separate until the large api.js
# can be refactored safely; CI enforces the same request/auth/error invariants.
ALLOWED_CONTAINER_CALLERS = {
    "services/api.js",
    "services/minorSafeguardsApi.js",
}

_SESSION_SET_RE = re.compile(
    r"""(?:safeStorageSet\(\s*["']session["']\s*,\s*AUTH_TOKEN_KEY\b|window\.sessionStorage\.setItem\(\s*AUTH_TOKEN_KEY\b)"""
)
_LOCAL_SET_RE = re.compile(
    r"""(?:safeStorageSet\(\s*["']local["']\s*,\s*AUTH_TOKEN_KEY\b|window\.localStorage\.setItem\(\s*AUTH_TOKEN_KEY\b)"""
)
_LOCAL_REMOVE_RE = re.compile(
    r"""(?:safeStorageRemove\(\s*["']local["']\s*,\s*AUTH_TOKEN_KEY\b|window\.localStorage\.removeItem\(\s*AUTH_TOKEN_KEY\b)"""
)


def check_web_auth_source(auth_source: str) -> list[str]:
    failures: list[str] = []
    if not _SESSION_SET_RE.search(auth_source):
        failures.append("Web bearer token is no longer saved to sessionStorage")
    if _LOCAL_SET_RE.search(auth_source):
        failures.append("Web bearer token must not be persisted to localStorage")
    if not _LOCAL_REMOVE_RE.search(auth_source):
        failures.append("Web legacy localStorage token cleanup is missing")
    return failures


def run_audit(root: Path = ROOT) -> list[str]:
    failures: list[str] = []

    web_auth = root / "apps" / "web" / "src" / "services" / "authState.ts"
    miniprogram = root / "apps" / "miniprogram"

    failures.extend(check_web_auth_source(web_auth.read_text(encoding="utf-8")))

    direct_callers = []
    for path in miniprogram.rglob("*.js"):
        if "wx.cloud.callContainer" not in path.read_text(encoding="utf-8", errors="ignore"):
            continue
        relative = path.relative_to(miniprogram).as_posix()
        if relative not in ALLOWED_CONTAINER_CALLERS:
            direct_callers.append(relative)
    if direct_callers:
        failures.append(
            "Mini-program CloudBase calls must stay inside reviewed transport modules; unexpected callers: "
            + ", ".join(sorted(direct_callers))
        )

    transport_invariants = {
        "services/api.js": ["X-Request-ID", "Authorization", "normalizeApiError", "callContainer"],
        "services/minorSafeguardsApi.js": ["X-Request-ID", "Authorization", "normalizeError", "callContainer", "clearAuthSession"],
    }
    for relative, required_values in transport_invariants.items():
        source = (miniprogram / relative).read_text(encoding="utf-8")
        for required in required_values:
            if required not in source:
                failures.append(f"Mini-program transport {relative} missing invariant: {required}")

    return failures


def main() -> int:
    failures = run_audit(ROOT)
    if failures:
        print("Non-UI client engineering audit failed:")
        for failure in failures:
            print(f"- {failure}")
        return 1
    print(
        "Non-UI client engineering audit passed: Web session auth + "
        "reviewed mini-program transport allowlist/invariants"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
