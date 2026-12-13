"""Wave 3B: offline scheduler, real SQLite statements, and a bounded local checkout simulation."""

import gc
import importlib
import json
import math
import sqlite3
import time
import weakref
from collections import Counter, defaultdict
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from datetime import timedelta
from threading import Barrier, BoundedSemaphore, Lock, local

import pytest

from test_p7_01_workbench_and_self_routes import app, insert


@pytest.fixture(autouse=True)
def offline(monkeypatch):
    for key, value in {
        "DB_PROVIDER": "sqlite", "APP_ENV": "development", "REDIS_ENABLED": "0",
        "SAFETY_SCHEDULER_ENABLED": "0", "WECHAT_SUBSCRIBE_SEND_ENABLED": "0",
        "AI_QA_REAL_PROVIDER_ENABLED": "0", "DATABASE_DATA_WATERMARK": "local_fake_only",
    }.items():
        monkeypatch.setenv(key, value)


def test_scheduler_limits_scans_resumes_after_consumption_and_rechecks_consent(app, monkeypatch):
    from database import get_connection, now_iso

    service = importlib.import_module("services.notification_service")
    template = "offline-weekly"
    app.config.update(WECHAT_TRAINING_DUE_TEMPLATE_ID=template, WECHAT_SUBSCRIBE_MODE="once",
                      WECHAT_SUBSCRIBE_SEND_ENABLED=True)
    monkeypatch.setattr(service, "_wechat_json", lambda *a, **k: pytest.fail("outbound transport"))
    calls = []

    def send(candidate):
        uid = candidate["user_id"]
        calls.append(uid)
        if uid == "w3-02":
            # Separate writer during the stub: no transaction spans provider I/O.
            service.record_consent("w3-03", template, "reject")
        return None if uid == "w3-04" else {"errcode": 0}

    monkeypatch.setattr(service, "send_wechat_subscription", send)
    with app.app_context():
        now = now_iso()
        with closing(get_connection()) as conn, conn:
            for i in range(25):
                uid = f"w3-{i:02}"
                insert(conn, "users", id=uid, role="parent", nickname=uid, anonymous_id=uid, status="active",
                       wechat_openid="stub-" + uid, created_at=now, updated_at=now)
                for suffix, status in ([("a", "active"), ("b", "paused")] if i < 2 else [("a", "active")]):
                    insert(conn, "records", id=uid + suffix, user_id=uid, module_type="training_plan_assignment",
                           source_id="current", data_json=json.dumps({"status": status, "cadence": "daily"}),
                           created_at=now, updated_at=now, export_allowed=0)
        for i in range(25):
            uid = f"w3-{i:02}"
            service.record_consent(uid, template, "accept")
            with closing(get_connection()) as conn, conn:
                conn.execute("UPDATE notification_preferences SET id = ? WHERE user_id = ?", ("pref-" + uid, uid))
        client = app.test_client()

        def page(**payload):
            return client.post("/api/notifications/run-due", headers=app.test_headers["admin"], json=payload)

        for value in (0, -1, True, "2", 21, None, 1.5):
            assert page(batch_size=value).status_code == 400
        assert page(cursor="bad").status_code == 400
        assert page().get_json()["data"]["scanned_count"] == 10
        assert page(batch_size=20).get_json()["data"]["scanned_count"] == 20
        first = page(batch_size=2).get_json()["data"]
        assert first["scanned_count"] == 2 and first["candidate_count"] == 0 and first["has_more"]
        assert not calls
        cursor = first["next_cursor"]
        assert page(cursor="x" + cursor).status_code == 400
        assert page(cursor=[]).status_code == 400
        with pytest.raises(service.NotificationError):
            service.due_candidates(service.current_local_day() + timedelta(days=1), cursor=cursor)
        assert client.post("/api/notifications/run-due", headers=app.test_headers["p1"],
                           json={"cursor": cursor, "dry_run": False}).status_code == 403
        assert not calls
        second = page(batch_size=2, cursor=cursor, dry_run=False).get_json()["data"]
        assert second["candidate_count"] == 2 and second["sent"] == second["deferred"] == 1
        assert calls == ["w3-02"]
        third = page(batch_size=20, cursor=second["next_cursor"], dry_run=False).get_json()["data"]
        assert third["scanned_count"] == 20 and third["sent"] == 19 and third["failed"] == 1
        last = page(batch_size=2, cursor=third["next_cursor"], dry_run=False).get_json()["data"]
        assert last["sent"] == 1 and last["next_cursor"] is None and not last["has_more"]
        assert calls == ["w3-02", *(f"w3-{i:02}" for i in range(4, 25))]
        replay = page(batch_size=20, dry_run=False).get_json()["data"]
        assert replay["requires_action"] == 1 and len(calls) == 22
        with closing(get_connection()) as conn:
            row = conn.execute("SELECT retry_category, next_attempt_at FROM notification_deliveries "
                               "WHERE user_id = 'w3-04'").fetchone()
            assert tuple(row) == ("permanent_failure", None)


# Registered paths in routes/reports.py and routes/general_growth.py are
# /weekly-report and /growth/overview (not /reports/weekly and /general-growth).
READS = {
    "home/bootstrap": "pattern_progress", "weekly-report": "week_start",
    "deep-report/preview": "threshold", "checkins": "items", "diaries": "items",
    "growth/overview": "summary", "training-plan": "user_id",
}
WRITES = {
    "checkins": {"card_id": "emotion_naming", "emotion_before": 7, "emotion_after": 4},
    "diaries": {"scene": "家庭", "parent_emotion": "担心", "event_description": "一起安排周末"},
}


def timing(rows):
    """Nearest-rank p95; with 4 or 11 calls per endpoint this is the observed maximum."""
    def p95(values):
        return round(sorted(values)[math.ceil(.95 * len(rows)) - 1], 2)

    return {
        "n": len(rows),
        "p95_ms": p95(t for _, t, _ in rows),
        "pool_p95_ms": p95(c["pool_ms"] for c, _, _ in rows),
        "nonpool_p95_ms": p95(t - c["pool_ms"] for c, t, _ in rows),
        "over_800ms": sum(t > 800 for _, t, _ in rows),
    }


class Meter:
    """Count every traced statement including auth; report SQLite setup and transaction control separately."""

    def __init__(self, monkeypatch, capacity=12):
        self.local = local()
        self.guard = Lock()
        self.slots = BoundedSemaphore(capacity)
        self.active = self.peak = self.checkouts = self.returned = self.waited = 0
        self.refs = []
        raw_connect = sqlite3.connect
        meter = self

        class Connection(sqlite3.Connection):
            borrowed = False

            def release(self):
                if self.borrowed:
                    self.borrowed = False
                    with meter.guard:
                        meter.active -= 1
                        meter.returned += 1
                    meter.slots.release()

            def __exit__(self, *args):
                try:
                    return super().__exit__(*args)
                finally:
                    self.release()

            def close(self):
                try:
                    super().close()
                finally:
                    self.release()

            def execute(self, sql, *args, **kwargs):
                try:
                    return super().execute(sql, *args, **kwargs)
                except sqlite3.Error as exc:
                    # reserve_idempotency intentionally tries INSERT first. Its exact unique
                    # conflict is expected only on the 200 replay branch, never on creation.
                    duplicate = (
                        isinstance(exc, sqlite3.IntegrityError)
                        and sql.strip().startswith("INSERT INTO core_idempotency_records ")
                        and str(exc).startswith("UNIQUE constraint failed: core_idempotency_records.")
                    )
                    meter.local.counts["duplicate" if duplicate else "errors"] += 1
                    raise

        def connect(*args, **kwargs):
            if not self.slots.acquire(blocking=False):
                start = time.perf_counter()
                with self.guard:
                    self.waited += 1
                assert self.slots.acquire(timeout=15), "pool checkout stalled"
                self.local.counts["pool_ms"] += (time.perf_counter() - start) * 1000
            try:
                conn = raw_connect(*args, **kwargs, factory=Connection)
            except BaseException:
                self.slots.release()
                raise
            with self.guard:
                self.refs.append(weakref.ref(conn))
                self.checkouts += 1
                self.active += 1
                self.peak = max(self.active, self.peak)
            conn.borrowed = True
            conn.set_trace_callback(self.trace)
            return conn

        monkeypatch.setattr(sqlite3, "connect", connect)

    def trace(self, sql):
        verb = sql.lstrip().split(maxsplit=1)[0].upper()
        setup = verb == "PRAGMA" and sql.strip().upper() in {
            "PRAGMA BUSY_TIMEOUT = 5000", "PRAGMA FOREIGN_KEYS = ON", "PRAGMA JOURNAL_MODE = WAL",
        }
        key = "setup" if setup else "tx" if verb in {
            "BEGIN", "COMMIT", "ROLLBACK", "END", "SAVEPOINT", "RELEASE",
        } else "queries"
        self.local.counts[key] += 1

    def request(self, app, verb, path, run, barrier=None):
        client = app.test_client()
        headers = dict(app.test_headers["p2"])
        kwargs = {}
        if verb == "POST":
            headers["Idempotency-Key"] = f"w3-{path}-{run}"
            kwargs["json"] = WRITES[path]
        if barrier:
            barrier.wait(timeout=25)
        self.local.counts = Counter()
        start = time.perf_counter()
        response = client.open("/api/" + path, headers=headers, method=verb, **kwargs)
        elapsed = (time.perf_counter() - start) * 1000
        data = response.get_json()["data"] if response.status_code in (200, 201) else {}
        assert response.status_code in (200, 201), (verb, path, response.status_code, response.get_json())
        assert self.local.counts["duplicate"] == int(verb == "POST" and response.status_code == 200), (
            verb, path, response.status_code, self.local.counts,
        )
        if verb == "GET":
            assert response.status_code == 200 and READS[path] in data, (path, list(data))
        else:
            assert data["id"] and data["idempotency_replayed"] is (response.status_code == 200)
        return f"{verb} {path}", self.local.counts, elapsed, response.status_code, data.get("id")

    def check(self, results):
        gc.collect()
        live = sum(ref() is not None for ref in self.refs)
        print("W3_POOL", self.checkouts, self.returned, self.peak, self.waited, live)
        by_path = defaultdict(list)
        for name, counts, elapsed, status, _ in results:
            by_path[name].append((counts, elapsed, status))
        for name, rows in sorted(by_path.items()):
            ranges = {}
            for key in ("queries", "setup", "tx", "duplicate", "errors"):
                values = [c[key] for c, _, _ in rows]
                ranges[key] = (min(values), max(values))
            print("W3_COST", name, ranges, timing(rows))
        print("W3_ALL", timing([(c, t, s) for _, c, t, s, _ in results]))
        assert self.active == live == 0 and self.checkouts == self.returned > 0
        # Count transaction control in the hard cap. Report per-connection driver
        # setup independently; never subtract authentication or failed inserts.
        assert all(c["errors"] == 0 and 0 < c["queries"] <= c["queries"] + c["tx"] <= 20
                   for _, c, *_ in results)


def test_cold_and_repeat_budgets_and_query_plans(app, monkeypatch):
    from database import get_connection

    with app.app_context(), closing(get_connection()) as conn:
        plans = {
            "checkins": "SELECT * FROM checkins WHERE user_id=? ORDER BY created_at DESC, id DESC LIMIT 20",
            "emotion_diaries": "SELECT * FROM emotion_diaries WHERE user_id=? ORDER BY created_at DESC, id DESC LIMIT 20",
            "emotion_thermometer": "SELECT * FROM emotion_thermometer WHERE user_id=? AND created_at>=? ORDER BY created_at DESC",
            "user_safety_states": "SELECT * FROM user_safety_states WHERE user_id=?",
            "product_events": "SELECT * FROM product_events WHERE user_id=? AND created_at>=? ORDER BY created_at DESC",
        }
        for table, sql in plans.items():
            params = ("p2", "2020-01-01")[:sql.count("?")]
            plan = [r["detail"] for r in conn.execute("EXPLAIN QUERY PLAN " + sql, params)]
            assert plan
            print("W3_PLAN", table, plan)
    meter = Meter(monkeypatch)
    results = []
    for _ in range(2):
        results.extend(meter.request(app, "GET", path, "single") for path in READS)
        results.extend(meter.request(app, "POST", path, "single") for path in WRITES)
    meter.check(results)


def test_50_concurrent_requests_under_pool_pressure(app, monkeypatch):
    from database import get_connection

    work = [("GET", path) for path in READS] * 4 + [("POST", path) for path in WRITES] * 11
    barrier = Barrier(50)
    with monkeypatch.context() as patch:
        meter = Meter(patch)
        with ThreadPoolExecutor(max_workers=50) as pool:
            futures = [pool.submit(meter.request, app, verb, path, "mixed", barrier) for verb, path in work]
            results = [f.result(timeout=45) for f in futures]
        assert len(results) == 50 and meter.peak == 12 and meter.waited > 0
        meter.check(results)
    with app.app_context(), closing(get_connection()) as conn:
        for path, table in (("checkins", "checkins"), ("diaries", "emotion_diaries")):
            writes = [r for r in results if r[0] == "POST " + path]
            assert Counter(r[3] for r in writes) == {201: 1, 200: 10}
            ids = [r["id"] for r in conn.execute(
                f"SELECT id FROM {table} WHERE user_id=? AND client_submission_id=?", ("p2", f"w3-{path}-mixed")
            )]
            assert len(ids) == 1 and set(ids) == {r[4] for r in writes}
            receipts = conn.execute(
                "SELECT resource_id FROM core_idempotency_records WHERE actor_id=? AND idempotency_key=?",
                ("p2", f"w3-{path}-mixed"),
            ).fetchall()
            assert [r["resource_id"] for r in receipts] == ids
