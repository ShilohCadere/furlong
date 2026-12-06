"""Temporary production smoke test, using only Resend's simulator address."""
import os
from pathlib import Path
from threading import Thread

from account_email import EmailDeliveryError, send_account_email

SERVICE_ID = "srv-dbkenv6i0phs73cf5qlg"
MOUNT = Path("/var/data")
MARKER = ".furlong-resend-sdk-simulator-20261206"
SUBJECT = "Furlong connection test"


def run(logger):
    try:
        send_account_email("delivered@resend.dev", SUBJECT, SUBJECT)
    except EmailDeliveryError as error:
        logger.warning("Furlong SDK simulator: category=%s status=%s",
                       error.category, error.status)
    except Exception:
        logger.warning("Furlong SDK simulator: category=unexpected_error")
    else:
        logger.warning("Furlong SDK simulator: category=accepted")


def start_once(logger):
    if (os.environ.get("RENDER") != "true"
            or os.environ.get("RENDER_SERVICE_ID") != SERVICE_ID
            or os.environ.get("IS_PULL_REQUEST") == "true"):
        return
    try:
        if not os.path.ismount(MOUNT):
            logger.warning("Furlong SDK simulator: category=persistent_volume_unavailable")
            return
        with (MOUNT / MARKER).open("x", encoding="ascii"):
            pass
    except FileExistsError:
        return
    except OSError:
        logger.warning("Furlong SDK simulator: category=marker_error")
        return
    Thread(target=run, args=(logger,), daemon=True, name="resend-sdk-simulator").start()
