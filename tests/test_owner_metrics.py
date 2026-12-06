from datetime import date

import app as furlong
import owner_metrics as metrics


def set_up_usage(monkeypatch, tmp_path):
    monkeypatch.setenv("FURLONG_OWNER_USERNAME", "owner")
    monkeypatch.setenv("FURLONG_OWNER_EMAIL", "private-owner@example.test")
    monkeypatch.setattr(furlong, "DATABASE", tmp_path / "usage.db")
    monkeypatch.setattr(metrics, "utc_day", lambda: date(2026, 12, 6))
    furlong.init_db()
    with furlong.get_db_connection() as db:
        db.executemany("INSERT INTO users (username,password_hash,email,email_verified) VALUES (?,'test',?,?)", [
            ("owner", "private-owner@example.test", 1),
            ("traveler", "private-traveler@example.test", 1),
            ("unverified", "unverified@example.test", 0),
            ("older", "older@example.test", 1),
        ])
        db.executemany("INSERT INTO trips(name,user_id) VALUES (?,?)", [
            ("Private owner trip", 1), ("Private traveler trip", 2),
        ])
        db.execute("INSERT INTO account_activity VALUES (4,'2026-11-27')")
    return furlong.app.test_client()


def set_session(client, uid, username):
    with client.session_transaction() as s:
        s.clear()
        s.update(user_id=uid, username=username)


def test_usage_counts_not_requests_and_keeps_personal_data_private(monkeypatch, tmp_path):
    client = set_up_usage(monkeypatch, tmp_path)
    assert client.get("/owner/metrics").status_code == 302
    set_session(client, 2, "traveler")
    assert client.get("/owner/metrics").status_code == 404
    assert client.head("/").status_code == 200
    assert client.get("/login").status_code == 200
    with furlong.get_db_connection() as db:
        assert db.execute("SELECT 1 FROM account_activity WHERE user_id=2").fetchone() is None
    for _ in range(2):
        assert b"Usage metrics" not in client.get("/").data
    with furlong.get_db_connection() as db:
        assert db.execute("SELECT count(*) FROM account_activity WHERE user_id=2").fetchone()[0] == 1

    set_session(client, 1, "owner")
    assert b"Usage metrics" in client.get("/").data
    result = client.get("/owner/metrics")
    assert result.status_code == 200
    assert result.headers["Cache-Control"] == "private, no-store"
    assert b"Verified signups</dt><dd>2</dd>" in result.data
    assert b"last 7 days</dt><dd>1</dd>" in result.data
    assert b"last 30 days</dt><dd>2</dd>" in result.data
    assert b"Trips currently saved</dt><dd>1</dd>" in result.data
    assert b"tracking began 2026-12-06 UTC" in result.data
    assert b"example.test" not in result.data
    assert b"Private traveler trip" not in result.data


def test_owner_access_fails_closed_on_wrong_identity_or_missing_configuration(monkeypatch, tmp_path):
    client = set_up_usage(monkeypatch, tmp_path)
    set_session(client, 2, "owner")
    assert client.get("/owner/metrics").status_code == 404
    set_session(client, 1, "owner")
    monkeypatch.setenv("FURLONG_OWNER_EMAIL", "wrong@example.test")
    assert client.get("/owner/metrics").status_code == 404
    monkeypatch.delenv("FURLONG_OWNER_USERNAME")
    assert client.get("/owner/metrics").status_code == 404



def test_owner_setup_diagnostic_keeps_account_identifiers_private(monkeypatch, tmp_path, caplog):
    client = set_up_usage(monkeypatch, tmp_path)
    with furlong.get_db_connection() as db:
        assert metrics.owner_setup_problem(db, metrics.owner_config()) is None
        assert metrics.owner_setup_problem(db, ("missing", "nobody@example.test")) == "owner account not found"
        assert metrics.owner_setup_problem(db, ("owner", "wrong@example.test")) == "owner email does not match configuration"
        assert metrics.owner_setup_problem(db, ("unverified", "unverified@example.test")) == "owner email is not verified"
        db.execute("UPDATE users SET email=NULL WHERE username='owner'")
    caplog.clear()
    furlong.init_db()
    assert "Usage metrics owner setup: owner account has no email" in caplog.text
    assert "example.test" not in caplog.text
    set_session(client, 1, "owner")
    assert client.get("/owner/metrics").status_code == 404
