"""Privacy-minimal, first-party account activity for Furlong's owner."""
from contextlib import closing
from datetime import datetime, timedelta, timezone
import logging
import os
import sqlite3

from flask import abort, make_response, render_template, request, session


def owner_config():
    username = os.environ.get("FURLONG_OWNER_USERNAME", "").strip()
    email = os.environ.get("FURLONG_OWNER_EMAIL", "").strip()
    return (username, email) if username and email else None


def utc_day():
    return datetime.now(timezone.utc).date()


def init_metrics(db):
    db.execute("""CREATE TABLE IF NOT EXISTS usage_tracking (
        id INTEGER PRIMARY KEY CHECK (id=1), started_on TEXT NOT NULL
    )""")
    db.execute("""CREATE TABLE IF NOT EXISTS account_activity (
        user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        last_active_on TEXT NOT NULL
    )""")
    config = owner_config()
    if config:
        db.execute("INSERT OR IGNORE INTO usage_tracking VALUES (1,?)", (utc_day().isoformat(),))
        status = owner_setup_problem(db, config)
        if status:
            logging.getLogger(__name__).warning("Usage metrics owner setup: %s", status)


def owner_setup_problem(db, config):
    """Report a configuration problem without logging account identifiers."""
    row = db.execute("""SELECT email IS NOT NULL AND trim(email)<>'' AS has_email,
                               email=? COLLATE NOCASE AS email_matches, email_verified
                        FROM users WHERE username=? COLLATE NOCASE""",
                     (config[1], config[0])).fetchone()
    if row is None:
        return "owner account not found"
    has_email, email_matches, verified = row
    if not has_email:
        return "owner account has no email"
    if not email_matches:
        return "owner email does not match configuration"
    if not verified:
        return "owner email is not verified"
    return None


def install_metrics(app, db_connect):
    def owner_id():
        config = owner_config()
        uid = session.get("user_id")
        if not config or not uid:
            return None
        if session.get("username", "").casefold() != config[0].casefold():
            return None
        with closing(db_connect()) as db:
            row = db.execute("""SELECT id FROM users WHERE id=? AND username=? COLLATE NOCASE
                                AND email=? COLLATE NOCASE AND email_verified=1""",
                             (uid, *config)).fetchone()
        return row["id"] if row else None

    @app.context_processor
    def owner_metrics_nav():
        return {"owner_metrics_enabled": request.endpoint == "home" and owner_id() is not None}

    @app.after_request
    def remember_activity(response):
        config = owner_config()
        uid = session.get("user_id")
        if (not config or not uid or request.method != "GET" or response.status_code != 200
                or response.mimetype != "text/html"
                or request.endpoint in {"login", "register", "verify_email", "reset_password",
                    "forgot_password", "resend_verification", "owner_metrics", "static"}
                or session.get("username", "").casefold() == config[0].casefold()):
            return response
        today = utc_day().isoformat()
        if session.get("_last_measured_day") != today:
            try:
                with closing(db_connect()) as db, db:
                    db.execute("""INSERT INTO account_activity (user_id, last_active_on) VALUES (?,?)
                        ON CONFLICT(user_id) DO UPDATE SET last_active_on=excluded.last_active_on
                        WHERE account_activity.last_active_on < excluded.last_active_on""", (uid, today))
                session["_last_measured_day"] = today
            except sqlite3.Error:
                app.logger.warning("Could not record aggregate usage activity")
        return response

    @app.get("/owner/metrics")
    def owner_metrics():
        uid = owner_id()
        if uid is None:
            abort(404)
        today = utc_day()
        with closing(db_connect()) as db:
            started = db.execute("SELECT started_on FROM usage_tracking WHERE id=1").fetchone()
            verified = db.execute("""SELECT count(*) FROM users
                WHERE email_verified=1 AND email IS NOT NULL AND id<>?""", (uid,)).fetchone()[0]
            active = db.execute("""SELECT
                count(CASE WHEN last_active_on>=? THEN 1 END) AS weekly,
                count(*) AS monthly FROM account_activity WHERE last_active_on>=? AND user_id<>?""",
                ((today-timedelta(days=6)).isoformat(), (today-timedelta(days=29)).isoformat(), uid)
            ).fetchone()
            trips = db.execute("SELECT count(*) FROM trips WHERE user_id<>?", (uid,)).fetchone()[0]
        response = make_response(render_template("owner_metrics.html", verified=verified, active=active,
            trips=trips, today=today.isoformat(), start=started["started_on"] if started else None))
        response.headers["Cache-Control"] = "private, no-store"
        return response
