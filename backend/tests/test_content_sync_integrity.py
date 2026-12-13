"""Synthetic admin content plans: source binding, conflict and recovery."""

import copy
from concurrent.futures import ThreadPoolExecutor
from threading import Barrier

from test_content_sync_and_item_safety import _app, _content, _seed_user


BASE = "/api/admin/content-sync/"


def _setup(tmp_path, monkeypatch):
    app = _app(tmp_path, monkeypatch, channel="internal_admin")
    headers = _seed_user(app, "content-owner", "admin")
    return app, headers


def _plan(app, headers):
    response = app.test_client().get(BASE + "plan", headers=headers)
    assert response.status_code == 200
    return response.get_json()["data"]


def _apply(app, headers, plan):
    return app.test_client().post(BASE + "apply", headers=headers, json={"plan_hash": plan["plan_hash"]})


def _audits(app):
    with app.app_context():
        from database import get_connection

        with get_connection() as conn:
            return conn.execute(
                "SELECT COUNT(*) FROM audit_logs WHERE action IN ('content_sync_applied','content_sync_restored')"
            ).fetchone()[0]


def test_same_fields_and_version_but_changed_values_require_a_new_plan(tmp_path, monkeypatch):
    app, headers = _setup(tmp_path, monkeypatch)
    import database
    from services import content_sync_service as service

    source = _content("training_cards.json")
    original = source["cards"][0]["title"]
    load = database.load_content_json

    def read(filename, conn=None):
        if filename == "training_cards.json":
            return copy.deepcopy(source)
        return load(filename, conn=conn)

    monkeypatch.setattr(service, "load_content_json", read)
    monkeypatch.setattr(database, "load_content_json", read)
    source["cards"][0]["title"] = "First synthetic title"
    first = _plan(app, headers)
    source["cards"][0]["title"] = "Second synthetic title"
    second = _plan(app, headers)
    assert first["tables"] == second["tables"]
    assert first["backup_hash"] == second["backup_hash"]
    assert first["content_versions"] == second["content_versions"]
    stale = _apply(app, headers, first)
    assert stale.status_code == 409
    assert stale.get_json()["error"]["code"] == "plan_changed"
    assert first["plan_hash"] != second["plan_hash"]
    assert _audits(app) == 0

    def stored_title():
        with app.app_context(), database.get_connection() as conn:
            return conn.execute(
                "SELECT title FROM training_cards WHERE id = ?", (source["cards"][0]["id"],)
            ).fetchone()[0]

    assert stored_title() == original
    assert _apply(app, headers, second).status_code == 200
    assert stored_title() == "Second synthetic title"
    assert _audits(app) == 1


def test_incomplete_apply_rolls_back_and_does_not_record_success(tmp_path, monkeypatch):
    app, headers = _setup(tmp_path, monkeypatch)
    import database
    from services import content_sync_service as service

    with app.app_context(), database.get_connection() as conn:
        conn.execute("UPDATE training_cards SET title = 'synthetic old title'")
        conn.execute("UPDATE assessment_worksheets SET display_title = 'synthetic old scale'")
        conn.commit()
    plan = _plan(app, headers)
    monkeypatch.setattr(service, "sync_assessment_worksheets", lambda *args, **kwargs: None)
    response = _apply(app, headers, plan)
    assert response.status_code == 409
    assert response.get_json()["error"]["code"] == "plan_changed"
    assert _plan(app, headers)["backup_hash"] == plan["backup_hash"]
    assert _audits(app) == 0


def test_competing_applies_only_commit_the_reviewed_change_once(tmp_path, monkeypatch):
    app, headers = _setup(tmp_path, monkeypatch)
    from database import get_connection

    with app.app_context(), get_connection() as conn:
        conn.execute("UPDATE training_cards SET title = 'synthetic old title'")
        conn.commit()
    plan = _plan(app, headers)
    barrier = Barrier(2)

    def apply_once():
        barrier.wait(timeout=10)
        return _apply(app, headers, plan).status_code

    with ThreadPoolExecutor(max_workers=2) as pool:
        futures = [pool.submit(apply_once) for _ in range(2)]
        assert sorted(future.result(timeout=20) for future in futures) == [200, 409]
    assert _plan(app, headers)["in_sync"] is True
    assert _audits(app) == 1


def test_duplicate_backup_identifier_is_refused_before_restore(tmp_path, monkeypatch):
    app, headers = _setup(tmp_path, monkeypatch)
    plan = _plan(app, headers)
    rows = plan["backup"]["training_cards"]
    rows[-1] = copy.deepcopy(rows[0])
    response = app.test_client().post(
        BASE + "restore", headers=headers, json={"backup": plan["backup"], "confirm": "restore"}
    )
    assert response.status_code == 400
    assert response.get_json()["error"]["code"] == "invalid_backup"
    assert _plan(app, headers)["backup_hash"] == plan["backup_hash"]
    assert _audits(app) == 0


def test_non_object_requests_keep_existing_confirmation_errors(tmp_path, monkeypatch):
    app, headers = _setup(tmp_path, monkeypatch)
    for route, code in (("apply", "plan_hash_required"), ("restore", "confirmation_required")):
        response = app.test_client().post(BASE + route, headers=headers, json=["not a request object"])
        assert response.status_code == 400
        assert response.get_json()["error"]["code"] == code
    assert _audits(app) == 0


def test_source_change_during_apply_rolls_back_both_tables(tmp_path, monkeypatch):
    app, headers = _setup(tmp_path, monkeypatch)
    import database
    from services import content_sync_service as service

    with app.app_context(), database.get_connection() as conn:
        conn.execute("UPDATE training_cards SET title = 'synthetic old title'")
        conn.execute("UPDATE assessment_worksheets SET display_title = 'synthetic old scale'")
        conn.commit()
    plan = _plan(app, headers)
    write = service.sync_training_cards
    read = service.load_content_json
    changed = False

    def change_after_cards(*args, **kwargs):
        nonlocal changed
        write(*args, **kwargs)
        changed = True

    def read_current(filename, conn=None):
        source = read(filename, conn=conn)
        if changed and filename == "assessment_worksheets.json":
            # A new deployment must not be silently combined with the
            # previously reviewed cards, even for a metadata-only change.
            return {**source, "version": "new-version-during-write"}
        return source

    monkeypatch.setattr(service, "sync_training_cards", change_after_cards)
    monkeypatch.setattr(service, "load_content_json", read_current)
    response = _apply(app, headers, plan)
    assert response.status_code == 409
    assert response.get_json()["error"]["code"] == "plan_changed"
    assert _plan(app, headers)["backup_hash"] == plan["backup_hash"]
    assert _audits(app) == 0
