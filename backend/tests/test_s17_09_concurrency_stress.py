"""S17-09: conservation at the HTTP/SQLite boundary under real writer contention."""

from collections import Counter, defaultdict
from concurrent.futures import ThreadPoolExecutor
import importlib
import json
from queue import SimpleQueue
from threading import Barrier, local
from unittest.mock import patch

from test_s17_01_perfectionism_merge_concurrency import (
    MERGE, STATE, _counts, _owner, _patch, _read, app, owner,
)


INCREMENT = {"mastery_deltas": {"pie": {"l2": 1}}}


def _wire(data):
    return json.dumps(data, ensure_ascii=False, separators=(",", ":")).encode("utf-8")


def _race(app, label, jobs):
    """A missing key denotes a whole-state POST; all other jobs are PATCHes."""
    service = importlib.import_module("services.perfectionism_merge_service")
    route = importlib.import_module("routes.perfectionism")
    write, replace, backoff = service._write, route._replace_state, service._backoff
    ready = Barrier(len(jobs), timeout=45)
    worker = local()
    retries = SimpleQueue()

    def concurrent_write(conn, *args):
        # Hold each real connection just before BEGIN IMMEDIATE. A global
        # application writer lock would prevent the rendezvous from completing.
        if not hasattr(worker, "connection"):
            worker.connection = id(conn)
            ready.wait()
        return write(conn, *args)

    def concurrent_replace(*args):
        ready.wait()
        return replace(*args)

    def track_retry(attempt):
        retries.put(attempt)
        backoff(attempt)

    def submit(job):
        actor, key, body = job
        client = app.test_client()
        if key is None:
            response = client.post(STATE, headers=actor[1], json=body)
        else:
            headers = {**actor[1], "Idempotency-Key": key}
            response = client.patch(MERGE, headers=headers, data=_wire(body), content_type="application/json")
        payload = response.get_json()
        field = "data" if response.status_code == 200 else "error"
        return response.status_code, payload[field], getattr(worker, "connection", None)

    with patch.object(service, "_backoff", track_retry), patch.object(service, "_write", concurrent_write), \
            patch.object(route, "_replace_state", concurrent_replace):
        with ThreadPoolExecutor(max_workers=len(jobs)) as pool:
            results = list(pool.map(submit, jobs))
    counts = Counter(status for status, _, _ in results)
    failures = len(jobs) - sum(counts[code] for code in (200, 409, 413))
    print(f"S17-09 {label}: n={len(jobs)}, 200={counts[200]}, 409={counts[409]}, "
          f"413={counts[413]}, retries={retries.qsize()}, unexpected={failures}")
    assert failures == 0, counts
    assert len({conn for _, _, conn in results if conn is not None}) == sum(k is not None for _, k, _ in jobs)
    return [(status, body) for status, body, _ in results]


def _receipts(app, actor, expected):
    """Check exact key-to-version bindings, not just the final row count."""
    assert _counts(app, actor) == (1, len(expected))
    db = importlib.import_module("database")
    with app.app_context(), db.connection_scope() as conn:
        rows = conn.execute(
            "SELECT idempotency_key, response_status, response_json FROM core_idempotency_records "
            "WHERE actor_id = ? AND endpoint = ?", (actor[0], MERGE),
        ).fetchall()
    assert all(row["response_status"] == 200 for row in rows)
    assert {row["idempotency_key"]: json.loads(row["response_json"])["receipt"]["version"]
            for row in rows} == expected


def _all_committed(app, actor, jobs, results):
    assert all(status == 200 for status, _ in results)
    versions = [body["version"] for _, body in results]
    assert sorted(versions) == list(range(1, len(jobs) + 1))
    _receipts(app, actor, {job[1]: version for job, version in zip(jobs, versions)})
    latest = _read(app, actor)
    assert latest["version"] == len(jobs)
    return latest["state"]


def test_thirty_independent_records_across_workshops_and_anchors(app, owner):
    # Compare and handoff share prevention_notes; the kind distinguishes them.
    targets = [
        ("pie_snapshots", "pie"), ("referee_rewrites", "referee"),
        ("imperfection_list", "experiment"), ("cool_down_notes", "up"),
        ("effective_phrases", "phrases"), ("rule_rewrites", "rule"),
        ("bedtime_closures", "bedtime"), ("prevention_notes", "comparison"),
        ("prevention_notes", "handoff"), ("repair_records", "repair"),
        ("if_then_anchors", "anchor"),
    ]
    jobs, expected = [], defaultdict(list)
    for i in range(30):
        field, kind = targets[i % len(targets)]
        item = {"id": i, "kind": kind, "action": f"练习{i}"}
        expected[field].append(item)
        jobs.append((owner, f"write-{i}", {"expected_version": 0, field: {"upsert": [item]}}))
    state = _all_committed(app, owner, jobs, _race(app, "workshops", jobs))
    for field, items in expected.items():
        assert sorted(state[field], key=lambda row: row["id"]) == items


def test_twenty_four_distinct_keys_increment_exactly_once_each(app, owner):
    jobs = [(owner, f"plus-{i}", {"expected_version": 0, **INCREMENT}) for i in range(24)]
    state = _all_committed(app, owner, jobs, _race(app, "increments", jobs))
    assert state["workshop_mastery"] == {"pie": {"l2": 24}}


def test_twenty_replays_have_one_effect_and_one_receipt(app, owner):
    jobs = [(owner, "once", {"expected_version": 0, **INCREMENT})] * 20
    assert _race(app, "replays", jobs) == [(200, {"version": 1})] * 20
    _receipts(app, owner, {"once": 1})
    latest = _read(app, owner)
    assert latest["version"] == 1
    assert latest["state"]["workshop_mastery"] == {"pie": {"l2": 1}}


def test_whole_state_cas_vs_independent_patches_returns_snapshot_at_conflict(app, owner):
    _patch(app, owner, "seed", {"judge_scales": {"prior": 3}})
    seed = _read(app, owner)
    jobs = []
    for i in range(12):
        replacement = {**seed["state"], "repair_records": [f"post-{i}"]}
        jobs.append((owner, None, {"expected_version": 1, "state": replacement}))
        # PATCH without a precondition commutes with every other append.
        jobs.append((owner, f"patch-{i}", {"pie_snapshots": {"upsert": [{"id": i}]}}))
    results = _race(app, "mixed", jobs)
    commits, conflicts, keys = {}, [], {"seed": 1}
    for (_, key, request), (status, body) in zip(jobs, results):
        if status == 200:
            version = body["version"]
            assert version not in commits
            commits[version] = request
            if key is None:
                assert version == 2 and body["state"] == request["state"]
            else:
                keys[key] = version
        else:
            assert key is None and status == 409 and body["code"] == "version_conflict"
            conflicts.append(body["details"])
    assert len(conflicts) in (11, 12) and len(keys) == 13
    # Later commits can legitimately advance past a rejected writer's snapshot.
    history = {1: seed["state"]}
    for version in range(2, len(commits) + 2):
        job, old = commits[version], history[version - 1]
        if "state" in job:
            history[version] = job["state"]
        else:
            records = old.get("pie_snapshots", []) + job["pie_snapshots"]["upsert"]
            history[version] = {**old, "pie_snapshots": records}
    for detail in conflicts:
        assert detail["version"] > 1 and detail["state"] == history[detail["version"]]
    assert _read(app, owner) == {"version": max(history), "state": history[max(history)]}
    _receipts(app, owner, keys)


def test_same_record_field_rejects_all_siblings_without_partial_writes(app, owner):
    before = _read(app, owner)["state"]
    jobs = [(owner, f"edit-{i}", {
        "expected_version": 0,
        "pie_snapshots": {"upsert": [{"id": "same", "value": i}]},
        "repair_records": {"upsert": [{"id": i}]}, **INCREMENT,
    }) for i in range(24)]
    results = _race(app, "same-field", jobs)
    winner, = [i for i, result in enumerate(results) if result == (200, {"version": 1})]
    expected = {"version": 1, "state": {
        **before, "pie_snapshots": [{"id": "same", "value": winner}],
        "repair_records": [{"id": winner}], "workshop_mastery": {"pie": {"l2": 1}},
    }}
    for i, (status, body) in enumerate(results):
        if i != winner:
            assert status == 409 and body["code"] == "version_conflict" and body["details"] == expected
    assert _read(app, owner) == expected
    _receipts(app, owner, {f"edit-{winner}": 1})


def test_exact_utf8_limit_racing_overflow_rolls_back_only_oversized_write(app, owner):
    defaults = _read(app, owner)["state"]

    def record(text):
        return {"id": "edge", "text": text}

    room = 65536 - len(_wire({**defaults, "repair_records": [record("")]}))
    exact = "界" * (room // 3) + "a" * (room % 3)
    state = {**defaults, "repair_records": [record(exact)]}
    assert len(_wire(state)) == 65536
    assert len(_wire({**defaults, "repair_records": [record(exact + "x")]})) == 65537
    jobs = [(owner, key, {"repair_records": {"upsert": [record(text)]}})
            for key, text in (("legal", exact), ("overflow", exact + "x"))]
    # Both enter the transaction. Only the expanded snapshot exceeds 64 KiB.
    assert all(len(_wire(job[2])) < 65536 for job in jobs)
    good, bad = _race(app, "budget", jobs)
    assert good == (200, {"version": 1})
    assert bad[0] == 413 and bad[1]["code"] == "state_budget_exceeded"
    assert _read(app, owner) == {"version": 1, "state": state}
    _receipts(app, owner, {"legal": 1})


def test_five_owners_six_writes_each_with_identical_keys_and_record_ids(app):
    groups = [_owner(app) for _ in range(5)]
    jobs = [(actor, f"shared-{i}", {
        "expected_version": 0, "pie_snapshots": {"upsert": [{"id": i, "group": n}]}, **INCREMENT,
    }) for i in range(6) for n, actor in enumerate(groups)]
    results = _race(app, "isolation", jobs)
    for n, actor in enumerate(groups):
        state = _all_committed(app, actor, jobs[n::5], results[n::5])
        assert state["workshop_mastery"] == {"pie": {"l2": 6}}
        assert sorted(state["pie_snapshots"], key=lambda row: row["id"]) == [
            {"id": i, "group": n} for i in range(6)
        ]
