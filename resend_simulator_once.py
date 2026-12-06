"""Temporary, single-use diagnostic. No accounts, tokens, or real recipients."""
import json
import os
from pathlib import Path
from threading import Thread
from urllib.error import HTTPError, URLError
from urllib.request import HTTPRedirectHandler, Request, build_opener

SERVICE_ID = "srv-dbkenv6i0phs73cf5qlg"
MOUNT = Path("/var/data")
MARKER = ".furlong-resend-simulator-20261206"
ENDPOINT = "https://api.resend.com/emails"
SUBJECT = "Furlong connection test"
ERROR_NAMES = {
    "validation_error", "missing_api_key", "restricted_api_key", "invalid_api_key",
    "invalid_permission", "suspended_api_key", "rate_limit_exceeded", "daily_quota_exceeded",
    "monthly_quota_exceeded", "invalid_from_address", "application_error",
}


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def classify(body):
    try:
        result = json.loads(body)
    except (ValueError, UnicodeError):
        normalized = body.lower()
        return "edge_1010" if b"error code: 1010" in normalized else "non_json_response"
    name = result.get("name") if isinstance(result, dict) else None
    if not isinstance(name, str) or name not in ERROR_NAMES:
        return "unclassified_api_error"
    message = result.get("message")
    if name == "validation_error" and isinstance(message, str):
        message = message.lower()
        if "testing emails" in message:
            return "test_sender_restricted"
        if "domain is not verified" in message:
            return "sender_domain_not_verified"
        if "api key is invalid" in message:
            return "invalid_api_key"
    return name


def run(logger):
    key = os.environ.get("RESEND_API_KEY")
    sender = os.environ.get("FURLONG_EMAIL_FROM")
    if not (key and sender):
        logger.warning("Furlong simulator: category=missing_config")
        return
    data = json.dumps({"from": sender, "to": ["delivered@resend.dev"],
                       "subject": SUBJECT, "text": SUBJECT}).encode()
    headers = {"Authorization": "Bearer " + key, "Content-Type": "application/json"}
    request = Request(ENDPOINT, data, headers, method="POST")
    try:
        with build_opener(NoRedirect()).open(request, timeout=7) as response:
            logger.warning("Furlong simulator: status=%s category=accepted", response.status)
    except HTTPError as error:
        try:
            category = classify(error.read(4096))
        except Exception:
            category = "unreadable_error"
        finally:
            error.close()
        logger.warning("Furlong simulator: status=%s category=%s", error.code, category)
    except (TimeoutError, URLError):
        logger.warning("Furlong simulator: category=transport_error")
    except Exception:
        logger.warning("Furlong simulator: category=unexpected_error")


def start_once(logger):
    if (os.environ.get("RENDER") != "true"
            or os.environ.get("RENDER_SERVICE_ID") != SERVICE_ID
            or os.environ.get("IS_PULL_REQUEST") == "true"):
        return
    try:
        if not os.path.ismount(MOUNT):
            logger.warning("Furlong simulator: category=persistent_volume_unavailable")
            return
        with (MOUNT / MARKER).open("x", encoding="ascii"):
            pass
    except FileExistsError:
        return
    except OSError:
        logger.warning("Furlong simulator: category=marker_error")
        return
    Thread(target=run, args=(logger,), daemon=True, name="resend-simulator-once").start()
