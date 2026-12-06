"""Transactional account email delivery. No credentials or tokens are logged."""
import os

import resend
from requests.exceptions import Timeout
from resend.exceptions import ResendError


# This process uses a single provider key, loaded by the SDK from RESEND_API_KEY.
# Keep a bounded wait on the signup and resend paths.
resend.default_http_client = resend.RequestsClient(timeout=10)


class EmailDeliveryError(RuntimeError):
    """A safe error category and optional upstream HTTP status."""

    def __init__(self, category, status=None):
        super().__init__(category)
        self.category = category
        self.status = status


def configured():
    return bool(os.environ.get("RESEND_API_KEY") and os.environ.get("FURLONG_EMAIL_FROM")
                and os.environ.get("FURLONG_BASE_URL"))


def send_account_email(to, subject, body):
    """Send through the official Resend SDK; fail closed on errors."""
    if not configured() or not resend.api_key:
        raise EmailDeliveryError("missing_config")
    base = os.environ["FURLONG_BASE_URL"].rstrip("/")
    if not base.startswith("https://"):
        raise EmailDeliveryError("invalid_base_url")
    try:
        response = resend.Emails.send({
            "from": os.environ["FURLONG_EMAIL_FROM"],
            "to": [to],
            "subject": subject,
            "text": body,
        })
    except ResendError as exc:
        if exc.error_type == "HttpClientError":
            underlying = exc.__context__
            if isinstance(getattr(underlying, "__cause__", None), Timeout):
                raise EmailDeliveryError("provider_timeout") from None
            raise EmailDeliveryError("provider_connection_error") from None
        code = str(exc.code)
        status = int(code) if len(code) == 3 and code.isascii() and code.isdigit() else None
        raise EmailDeliveryError("provider_http_error", status) from None
    except (Timeout, TimeoutError):
        raise EmailDeliveryError("provider_timeout") from None
    if not isinstance(response, dict) or not response.get("id"):
        raise EmailDeliveryError("provider_unexpected_response")
