"""Verify production signup recovery with a synthetic account and mocked Resend."""
from urllib.parse import urlsplit

from bs4 import BeautifulSoup
import pytest
from requests.exceptions import ConnectionError, Timeout
from resend.exceptions import ResendError

import account_email
import app as furlong


@pytest.fixture
def email_settings(monkeypatch):
    monkeypatch.setenv("RESEND_API_KEY", "example-api-key-not-real")
    monkeypatch.setattr(account_email.resend, "api_key", "example-api-key-not-real")
    monkeypatch.setenv("FURLONG_EMAIL_FROM", "Furlong <no-reply@example.test>")
    monkeypatch.setenv("FURLONG_BASE_URL", "https://furlong.example.test")


@pytest.mark.parametrize(
    ("cause", "category"),
    [(Timeout("private details"), "provider_timeout"),
     (ConnectionError("private details"), "provider_connection_error")],
)
def test_transport_errors_report_only_a_safe_category(email_settings, monkeypatch, cause, category):
    def fail(*args, **kwargs):
        raise cause

    monkeypatch.setattr("resend.http_client_requests.requests.request", fail)
    with pytest.raises(account_email.EmailDeliveryError) as caught:
        account_email.send_account_email("private@example.test", "Verify", "private link")
    assert caught.value.category == category
    assert caught.value.status is None
    assert "private" not in str(caught.value)


def test_invalid_public_url_never_calls_provider(email_settings, monkeypatch):
    monkeypatch.setenv("FURLONG_BASE_URL", "http://furlong.example.test")
    monkeypatch.setattr(account_email.resend.Emails, "send", lambda *args, **kwargs: pytest.fail("Provider was called"))
    with pytest.raises(account_email.EmailDeliveryError, match="invalid_base_url"):
        account_email.send_account_email("private@example.test", "Verify", "private link")


def test_signup_failure_then_retry_verification_and_login(email_settings, monkeypatch, tmp_path, caplog):
    monkeypatch.setattr(furlong, "DATABASE", tmp_path / "test.db")
    monkeypatch.setitem(furlong.app.config, "TESTING", False)  # Include real CSRF enforcement.
    furlong.init_db()
    client = furlong.app.test_client()
    payloads = []
    def send(params):
        payloads.append(params)
        if len(payloads) <= 2:
            raise ResendError(
                403, "application_error",
                "private@example.test example-api-key-not-real private-verification-token", "",
            )
        return {"id": "mock-resend-message-id"}

    monkeypatch.setattr(account_email.resend.Emails, "send", send)

    def submit(path, **fields):
        form = BeautifulSoup(client.get(path).data, "html.parser")
        fields["_csrf_token"] = form.select_one('input[name="_csrf_token"]')["value"]
        return client.post(path, data=fields)

    email = "private@example.test"
    password = "test-password-only"
    invalid = submit("/register", username="test_traveler", email=email, password="short")
    form = BeautifulSoup(invalid.data, "html.parser")
    assert invalid.status_code == 400
    assert form.select_one('[name="username"]')["value"] == "test_traveler"
    assert form.select_one('[name="email"]')["value"] == email
    assert not form.select_one('[name="password"]').get("value")
    signup = submit("/register", username="test_traveler", email=email, password=password)
    assert signup.status_code == 503
    assert BeautifulSoup(signup.data, "html.parser").select_one('a[href="/resend-verification"]')
    assert "operation=registration_verification category=provider_http_error provider_status=403" in caplog.text
    pending = submit("/login", username="test_traveler", password=password)
    assert pending.status_code == 403
    assert b'href="/resend-verification"' in pending.data

    with furlong.get_db_connection() as db:
        assert db.execute("SELECT count(*) FROM users WHERE email=? AND email_verified=0", (email,)).fetchone()[0] == 1
        db.execute("UPDATE account_tokens SET created_at=0")
    retry = submit("/resend-verification", email=email)
    assert retry.status_code == 200
    assert b"password-reset" not in retry.data
    assert "operation=resend_verification category=provider_http_error provider_status=403" in caplog.text
    with furlong.get_db_connection() as db:
        db.execute("UPDATE account_tokens SET created_at=0")
    assert submit("/resend-verification", email=email).status_code == 200

    text = payloads[-1]["text"]
    assert payloads[-1]["to"] == [email]
    verification_url = text.splitlines()[0].removeprefix("To verify your email, open: ")
    assert text.splitlines()[2] == "This link expires automatically."
    assert urlsplit(verification_url).netloc == "furlong.example.test"
    verify_path = urlsplit(verification_url).path
    preview = furlong.app.test_client()
    assert preview.head(verify_path).status_code == 200
    preview_page = preview.get(verify_path)
    assert preview_page.status_code == 200
    assert preview_page.headers["Cache-Control"] == "no-store"
    assert preview_page.headers["Referrer-Policy"] == "no-referrer"
    assert preview.post(verify_path).status_code == 400
    with furlong.get_db_connection() as db:
        assert db.execute("SELECT count(*) FROM users WHERE email=? AND email_verified=0", (email,)).fetchone()[0] == 1
        assert db.execute("SELECT count(*) FROM account_tokens WHERE purpose='verify'").fetchone()[0] == 1
    assert submit("/login", username="test_traveler", password=password).status_code == 403

    confirmation = client.get(verify_path)
    assert confirmation.status_code == 200 and b"Verify email" in confirmation.data
    confirmed = submit(verify_path)
    assert confirmed.status_code == 303 and confirmed.location == "/login?verified=1"
    assert b"Email verified." in client.get(confirmed.location).data
    assert b"Email verified." not in client.get(confirmed.location).data
    replay = client.get(verify_path)
    assert replay.status_code == 400
    assert b'href="/resend-verification"' in replay.data
    with furlong.get_db_connection() as db:
        assert db.execute("SELECT count(*) FROM account_tokens WHERE purpose='verify'").fetchone()[0] == 0
    assert submit("/login", username="test_traveler", password=password).status_code == 302
    assert b"Your trips" in client.get("/").data
    assert all(value not in caplog.text for value in
               (email, "example-api-key-not-real", "private-verification-token", verification_url))


def test_missing_provider_id_fails_closed(email_settings, monkeypatch):
    monkeypatch.setattr(account_email.resend.Emails, "send", lambda params: {})
    with pytest.raises(account_email.EmailDeliveryError, match="provider_unexpected_response"):
        account_email.send_account_email("private@example.test", "Verify", "private link")
