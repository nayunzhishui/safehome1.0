"""Research-methodology pre-freeze workbench endpoints.

These endpoints produce machine evidence and synthetic feasibility checks only.
They never record a human signature, formal freeze, or outcome-analysis approval.
"""

from flask import Blueprint, request

from routes.auth_utils import route_actor as _actor
from routes.utils import fail, ok
from services.research_methodology_service import (
    ResearchMethodologyError,
    create_evidence_package,
    disable_runtime,
    get_config,
    get_public_status,
    get_registry,
    list_evidence,
    version_history,
    run_machine_checks,
    run_simulation,
    sync_registry,
)


bp = Blueprint("research_methodology", __name__, url_prefix="/api/research/methodology")


def _response(callback):
    try:
        return ok(callback())
    except ResearchMethodologyError as exc:
        return fail(exc.code, str(exc), status=exc.status, details=exc.details or None)


def _selected_version() -> str | None:
    # Only omission selects the latest version. Invalid input must not run it.
    if not request.is_json and not request.content_length:
        return None
    payload = request.get_json(silent=True)
    if not isinstance(payload, dict):
        raise ResearchMethodologyError("methodology_version_missing", "请选择有效的研究方法版本。")
    if "version_id" not in payload:
        return None
    version_id = payload["version_id"]
    if not isinstance(version_id, str) or not version_id.strip():
        raise ResearchMethodologyError("methodology_version_missing", "研究方法版本 ID 应为非空字符串。")
    return version_id.strip()


@bp.get("/public-status")
def public_status():
    return _response(get_public_status)


@bp.get("/config")
def config():
    actor, error = _actor("researcher", "supervisor", "admin")
    if error:
        return error
    return _response(get_config)


@bp.get("/registry")
def registry():
    actor, error = _actor("researcher", "supervisor", "admin")
    if error:
        return error
    return _response(get_registry)


@bp.get("/versions")
def versions():
    actor, error = _actor("researcher", "supervisor", "admin")
    if error:
        return error
    return _response(lambda: version_history(
        offset=request.args.get("offset"), limit=request.args.get("limit"),
        summary=request.args.get("summary"),
    ))


@bp.post("/versions/sync")
def versions_sync():
    actor, error = _actor("admin")
    if error:
        return error
    return _response(lambda: sync_registry(actor))


@bp.post("/checks/run")
def checks_run():
    actor, error = _actor("researcher", "supervisor", "admin")
    if error:
        return error
    return _response(lambda: run_machine_checks(actor, _selected_version()))


@bp.post("/simulations/run")
def simulations_run():
    actor, error = _actor("researcher", "supervisor", "admin")
    if error:
        return error
    return _response(lambda: run_simulation(actor, _selected_version()))


@bp.get("/evidence")
def evidence():
    actor, error = _actor("researcher", "supervisor", "admin")
    if error:
        return error
    selected = request.args.getlist("version_id")
    if len(selected) > 1:
        return fail("methodology_version_missing", "每次只能查看一个研究方法版本。", status=400)
    return _response(lambda: list_evidence(selected[0] if selected else None))


@bp.post("/evidence-packages")
def evidence_packages():
    actor, error = _actor("supervisor", "admin")
    if error:
        return error
    return _response(lambda: create_evidence_package(actor, _selected_version()))


@bp.post("/disable")
def disable():
    actor, error = _actor("admin")
    if error:
        return error
    payload = request.get_json(silent=True) or {}
    return _response(lambda: disable_runtime(actor, payload))
