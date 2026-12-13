"""Wave 3A: synthetic-only request, incident and persisted telemetry contracts."""

from contextlib import contextmanager
import importlib
import io
import json
import logging
from pathlib import Path

import pytest

from test_p7_01_workbench_and_self_routes import app
from test_parent_report_continuity import _payload


RAW = "CANARY_DIARY_RAW_991"
ANSWER = "CANARY_ANSWER_882"
SECRET = "CANARY_SECRET_TOKEN_773"
PHONE = "CANARY_PHONE_13800009999"
MARKERS = (RAW, ANSWER, SECRET, PHONE)
NESTED = {"notes": [{"participant_text": RAW, "raw_answer": ANSWER},
                    {"authorization": SECRET, "contact": PHONE}]}


def assert_private(*surfaces):
    for surface in surfaces:
        for marker in MARKERS:
            assert marker not in surface
        assert "13800009999" not in surface


@contextmanager
def configured_sinks(app, tmp_path, monkeypatch, capsys):
    """Exercise configured console/file formatters and a second root consumer."""
    path = tmp_path / "synthetic.log"
    module = importlib.import_module("app")
    with monkeypatch.context() as scoped:
        scoped.setenv("LOG_FILE", str(path))
        module.configure_logging(app)
        consumer = io.StringIO()
        handler = logging.StreamHandler(consumer)
        logging.getLogger().addHandler(handler)
        capsys.readouterr()

        def capture():
            captured = capsys.readouterr()
            return captured.out, captured.err, path.read_text(encoding="utf-8"), consumer.getvalue()

        try:
            yield capture
        finally:
            logging.getLogger().removeHandler(handler)
            handler.close()
    module.configure_logging(app)


def test_seven_flows_leave_no_synthetic_markers_in_four_channels(app, tmp_path, monkeypatch, capsys):
    with configured_sinks(app, tmp_path, monkeypatch, capsys) as log_sinks:
        exercise_flows(app, log_sinks)


def exercise_flows(app, log_sinks):
    from database import connection_scope, verify_audit_chain
    from services.operations_reliability_service import contains_sensitive_metadata

    @app.post("/w3/synthetic-error")
    def synthetic_error():
        raise RuntimeError(NESTED)

    client = app.test_client()
    headers = app.test_headers["p1"]
    with app.app_context(), connection_scope() as conn:
        before = conn.execute("SELECT COUNT(*) FROM audit_logs").fetchone()[0]
        event_before = conn.execute("SELECT COUNT(*) FROM product_events").fetchone()[0]

    requests = [
        ("/api/diaries", {"scene": "家庭", "parent_emotion": "担心", "event_description": RAW}, 201),
        ("/api/emotion-thermometer", {"emotion_label": "平静", "intensity_level": 5, "brief_text": RAW}, 201),
        ("/api/parent-assessments", {**_payload(client), "question_answers": {"q6": ANSWER}}, 201),
        ("/api/supervision", {"message": RAW, "contact": PHONE}, 201),
        ("/api/perfectionism/state", {"expected_version": 0, "state": {"imperfection_list": [NESTED]}}, 200),
        ("/api/auth/login", {"username": PHONE, "password": SECRET}, 401),
        ("/w3/synthetic-error", {}, 500),
    ]
    errors = []
    for path, payload, expected in requests:
        response = client.post(path, json={**payload, "extras": NESTED},
                               headers={} if path == "/api/auth/login" else headers)
        assert response.status_code == expected, (path, response.get_json().get("error", {}).get("code"))
        if expected >= 400:
            errors.append(response.get_data(as_text=True))

    # Include a positive event write and a rejected payload, not just an empty table.
    for metadata, expected in [({"action": "drawing"}, 201), (NESTED, 400)]:
        response = client.post("/api/product-events", headers=headers, json={
            "event_name": "relationship_entry_clicked", "metadata": metadata,
        })
        assert response.status_code == expected
        if expected >= 400:
            errors.append(response.get_data(as_text=True))

    with app.app_context(), connection_scope() as conn:
        audits = [dict(row) for row in conn.execute("SELECT * FROM audit_logs").fetchall()]
        events = [dict(row) for row in conn.execute("SELECT * FROM product_events").fetchall()]
        assert len(audits) > before and len(events) > event_before
        chain = verify_audit_chain(conn)
        assert chain["valid"] and chain["checked_count"] == len(audits)
    for audit in audits:
        assert not contains_sensitive_metadata(json.loads(audit["metadata_json"] or "{}")), audit["action"]
    assert_private(json.dumps(audits), json.dumps(events), *errors)
    console, stderr, file_log, consumer = log_sinks()
    for sink in (console, file_log, consumer):
        for path, _, _ in requests:
            assert path in sink
    assert_private(console, stderr, file_log, consumer)


def test_5xx_trace_has_template_code_and_class_but_no_request_or_exception_text(app, tmp_path, monkeypatch, capsys):
    with configured_sinks(app, tmp_path, monkeypatch, capsys) as log_sinks:
        exercise_failures(app, log_sinks)


def exercise_failures(app, log_sinks):
    from flask import abort

    @app.get("/w3/throw/<item>")
    def fail(item):
        try:
            raise ValueError(ANSWER)
        except ValueError as original:
            app.logger.exception("synthetic diagnostic %s", NESTED)
            raise RuntimeError(RAW) from original

    @app.get("/w3/abort")
    def unavailable():
        abort(503, description=SECRET)

    @app.get("/w3/direct")
    def direct():
        return {"error": {"code": "service_unavailable"}}, 503

    @app.get("/w3/text")
    def text_error():
        return "unavailable", 502

    client = app.test_client(use_cookies=False)
    for path, status, template, code, kind in [
        (f"/w3/throw/{PHONE}", 500, "/w3/throw/<item>", "internal_error", "RuntimeError"),
        ("/w3/abort", 503, "/w3/abort", "http_error", "ServiceUnavailable"),
        ("/w3/direct", 503, "/w3/direct", "service_unavailable", "HTTPStatusResponse"),
        ("/w3/text", 502, "/w3/text", "http_502", "HTTPStatusResponse"),
        (f"/w3/missing/{PHONE}", 404, "<unmatched>", "not_found", None),
    ]:
        response = client.get(path + "?q=" + RAW, headers={
            "Authorization": "Bearer " + SECRET, "X-Request-ID": SECRET, "Cookie": "fixture=" + ANSWER,
        })
        assert response.status_code == status
        request_id = response.headers["X-Request-ID"]
        assert request_id and request_id != SECRET
        console, stderr, file_log, consumer = log_sinks()
        assert_private(console, stderr, file_log, consumer, response.get_data(as_text=True))
        records = [json.loads(line) for line in console.splitlines() if line.startswith("{")]
        completed = [r for r in records if r.get("event") == "http_request"]
        assert len(completed) == 1
        event = completed[0]
        assert event["request_id"] == request_id and event["path"] == template
        assert event["status"] == status and event["error_code"] == code
        if status >= 500:
            assert event["route_template"] == template and event["exception_class"] == kind
            assert kind in file_log and kind in consumer
            if status == 500:
                assert event["exception_site"].startswith("test_dot_w3_pii_and_observability:")
                assert any(r["event"] == "request_diagnostic" and r["exception_class"] == "ValueError"
                           for r in records)


@pytest.fixture
def reliability(monkeypatch):
    monkeypatch.syspath_prepend(str(Path(__file__).resolve().parents[1]))
    return importlib.import_module("services.operations_reliability_service")


def incident():
    return {
        "impact_code": "affected_delivery_unknown_count",
        "started_at": "2026-08-26T00:00:00+08:00",
        "detected_at": "2026-08-26T00:01:00+08:00",
        "recovered_at": None,
        "evidence_refs": ["audit:event-1"],
        "decisions": ["disable_delivery"],
        "followup_actions": ["reconcile_recipients"],
    }


@pytest.mark.parametrize("key", ["raw_answer", "messageBody", "Participant-Text", "ＳＥＣＲＥＴ",
                                 "credential", "Authorization", "cookie", "password", "phone"])
def test_nested_incident_sensitive_keys_rejected_without_echo(reliability, key):
    payload = {**incident(), "evidence_refs": [{"detail": [{key: SECRET}]}]}
    with pytest.raises(reliability.OperationsReliabilityError) as caught:
        reliability.sanitize_incident_record(payload)
    assert caught.value.code == "incident_sensitive_field_forbidden"
    assert_private(str(caught.value))


@pytest.mark.parametrize("field,value", [
    ("impact_code", PHONE), ("started_at", RAW), ("detected_at", "2026-08-26" + SECRET),
    ("recovered_at", ANSWER), ("evidence_refs", [PHONE]), ("decisions", [NESTED]),
    ("followup_actions", ["请处理 " + RAW]), ("decisions", ["13800009999"]),
])
def test_incident_does_not_accept_text_in_machine_fields(reliability, field, value):
    with pytest.raises(reliability.OperationsReliabilityError) as caught:
        reliability.sanitize_incident_record({**incident(), field: value})
    assert_private(str(caught.value))


def test_incident_result_detaches_arrays_and_rejects_cycles(reliability):
    payload = incident()
    result = reliability.sanitize_incident_record(payload)
    assert result == payload
    payload["decisions"].append(payload)
    assert result == incident()
    with pytest.raises(reliability.OperationsReliabilityError):
        reliability.sanitize_incident_record(payload)


@pytest.mark.parametrize("ref", ["evidence://synthetic/no-participant-text", "incident-ticket-2026-12-07-01"])
def test_incident_accepts_governance_and_web_reference_formats(reliability, ref):
    payload = {**incident(), "impact_code": "feedback_rule_threshold_mismatch_pause", "evidence_refs": [ref]}
    assert reliability.sanitize_incident_record(payload) == payload


@pytest.mark.parametrize("ref", ["evidence://local?query=" + RAW, "audit:foo/../bar", "evidence://user@example.com"])
def test_incident_reference_is_not_a_free_text_url(reliability, ref):
    with pytest.raises(reliability.OperationsReliabilityError):
        reliability.sanitize_incident_record({**incident(), "evidence_refs": [ref]})
