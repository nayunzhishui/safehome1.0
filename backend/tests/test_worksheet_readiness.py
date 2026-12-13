"""Readiness compares required worksheet identities, never counts alone."""

from test_healthz import _fresh_app


def test_same_size_but_missing_content_worksheet_blocks_readiness(tmp_path, monkeypatch):
    app = _fresh_app(tmp_path, monkeypatch)
    with app.app_context():
        import database

        worksheet = database.load_content_json("assessment_worksheets.json")["worksheets"][0]
        before = database.check_database_health()
        assert before["ok"] and before["worksheets_sync_ok"]
        with database.get_connection() as conn:
            conn.execute(
                "UPDATE assessment_worksheets SET id = ? WHERE id = ?",
                ("extra-admin-scale", worksheet["id"]),
            )
            conn.commit()
        response = app.test_client().get("/readyz")
        assert response.status_code == 503
        status = response.get_json()["database"]
        assert status["ok"] is False and status["worksheets_sync_ok"] is False
        assert status["assessment_worksheets_count"] == before["assessment_worksheets_count"]
        assert "extra-admin-scale" not in response.get_data(as_text=True)
        # Health checks are read-only. Explicit sync restores the missing
        # worksheet, while retaining the administrator's independent scale.
        with database.get_connection() as conn:
            assert conn.execute(
                "SELECT id FROM assessment_worksheets WHERE id = ?", (worksheet["id"],),
            ).fetchone() is None
            database.sync_assessment_worksheets(conn)
            conn.commit()
        recovered = app.test_client().get("/readyz")
        assert recovered.status_code == 200
        status = recovered.get_json()["database"]
        assert status["worksheets_sync_ok"] is True
        assert status["assessment_worksheets_count"] == before["assessment_worksheets_count"] + 1


def test_duplicate_or_missing_worksheet_ids_cannot_count_as_synced(tmp_path, monkeypatch):
    app = _fresh_app(tmp_path, monkeypatch)
    with app.app_context():
        import database

        load = database.load_content_json
        worksheet = load("assessment_worksheets.json")["worksheets"][0]
        for invalid in ([worksheet, worksheet], [{}], ["invalid"], [{"id": " "}], []):
            def load_for_check(filename, conn=None):
                if filename == "assessment_worksheets.json":
                    return {"worksheets": invalid}
                return load(filename, conn=conn)

            monkeypatch.setattr(database, "load_content_json", load_for_check)
            status = database.check_database_health()
            assert status["ok"] is False and status["worksheets_sync_ok"] is False
            assert "error_code" not in status
