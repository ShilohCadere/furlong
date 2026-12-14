"""Privacy-minimal, first-party account activity for Furlong's owner."""
from contextlib import closing
from datetime import datetime, timedelta, timezone
import hashlib
import logging
import os
import secrets
import sqlite3
import time

from flask import abort, make_response, redirect, render_template, request, session, url_for

from visitor_metrics import init_visitors, install_visitors, visitor_summary

from account_email import EmailDeliveryError, send_account_email


def owner_config():
    username = os.environ.get("FURLONG_OWNER_USERNAME", "").strip()
    email = os.environ.get("FURLONG_OWNER_EMAIL", "").strip()
    return (username, email) if username and email else None


def utc_day():
    return datetime.now(timezone.utc).date()


def init_metrics(db):
    init_visitors(db)
    db.execute("""CREATE TABLE IF NOT EXISTS usage_tracking (
        id INTEGER PRIMARY KEY CHECK (id=1), started_on TEXT NOT NULL
    )""")
    db.execute("""CREATE TABLE IF NOT EXISTS account_activity (
        user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        last_active_on TEXT NOT NULL
    )""")
    db.execute("""CREATE TABLE IF NOT EXISTS metrics_owner_proof (
        user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        email_fingerprint TEXT NOT NULL
    )""")
    db.execute("""CREATE TABLE IF NOT EXISTS metrics_owner_codes (
        user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        email_fingerprint TEXT NOT NULL, token_hash TEXT NOT NULL,
        created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL
    )""")
    config = owner_config()
    if config:
        db.execute("INSERT OR IGNORE INTO usage_tracking VALUES (1,?)", (utc_day().isoformat(),))
        status = owner_setup_problem(db, config)
        if status:
            logging.getLogger(__name__).warning("Usage metrics owner setup: %s", status)


def owner_setup_problem(db, config):
    """Report a configuration problem without logging account identifiers."""
    row = db.execute("""SELECT id, email IS NOT NULL AND trim(email)<>'' AS has_email,
                               email=? COLLATE NOCASE AS email_matches, email_verified
                        FROM users WHERE username=? COLLATE NOCASE""",
                     (config[1], config[0])).fetchone()
    if row is None:
        return "owner account not found"
    uid, has_email, email_matches, verified = row
    if not has_email:
        if has_owner_proof(db, uid, config[1]):
            return None
        return "owner account has no email"
    if not email_matches:
        return "owner email does not match configuration"
    if not verified:
        return "owner email is not verified"
    return None


def fingerprint(value):
    return hashlib.sha256(value.encode()).hexdigest()


def email_fingerprint(email):
    return fingerprint(email.casefold())


def has_owner_proof(db, uid, email):
    return db.execute(
        "SELECT 1 FROM metrics_owner_proof WHERE user_id=? AND email_fingerprint=?",
        (uid, email_fingerprint(email)),
    ).fetchone() is not None


def install_metrics(app, db_connect):
    install_visitors(app, db_connect, owner_config)
    def owner_state(db, config):
        """Only the configured account may qualify, including for setup."""
        uid = session.get("user_id")
        if not config or not uid:
            return None
        if session.get("username", "").casefold() != config[0].casefold():
            return None
        row = db.execute("""SELECT email,email_verified,email=? COLLATE NOCASE AS matches
                            FROM users WHERE id=? AND username=? COLLATE NOCASE""",
                         (config[1], uid, config[0])).fetchone()
        if row is None:
            return None
        if row["email"] and row["email"].strip():
            return "ready" if row["matches"] and row["email_verified"] else None
        return "ready" if has_owner_proof(db, uid, config[1]) else "setup"

    def setup_page(message=None, status=200):
        response = make_response(render_template("owner_metrics_setup.html", message=message), status)
        response.headers["Cache-Control"] = "private, no-store"
        return response

    @app.context_processor
    def owner_metrics_nav():
        if request.endpoint != "home":
            return {"owner_metrics_enabled": False}
        with closing(db_connect()) as db:
            return {"owner_metrics_enabled": owner_state(db, owner_config()) is not None}

    @app.post("/owner/metrics/verify")
    def verify_metrics_owner():
        config = owner_config()
        uid = session.get("user_id")
        action = request.form.get("action")
        with closing(db_connect()) as db, db:
            db.execute("BEGIN IMMEDIATE")
            if owner_state(db, config) != "setup":
                abort(404)
            recipient = config[1]
            proof_key = email_fingerprint(recipient)
            now = int(time.time())
            if action == "send":
                recent = db.execute("""SELECT 1 FROM metrics_owner_codes
                    WHERE user_id=? AND created_at>?""", (uid, now-60)).fetchone()
                if recent:
                    return setup_page("A code was requested recently. Check your inbox or try again in a minute.", 429)
                code = secrets.token_urlsafe(32)
                db.execute("""INSERT INTO metrics_owner_codes VALUES (?,?,?,?,?)
                    ON CONFLICT(user_id) DO UPDATE SET email_fingerprint=excluded.email_fingerprint,
                    token_hash=excluded.token_hash, created_at=excluded.created_at, expires_at=excluded.expires_at""",
                    (uid, proof_key, fingerprint(code), now, now+1800))
            elif action == "verify":
                code = request.form.get("code", "").strip()
                if not 30 <= len(code) <= 100:
                    return setup_page("That code is invalid or expired. Request a new code if needed.", 400)
                consumed = db.execute("""DELETE FROM metrics_owner_codes
                    WHERE user_id=? AND email_fingerprint=? AND token_hash=? AND expires_at>?""",
                    (uid, proof_key, fingerprint(code), now))
                if consumed.rowcount != 1:
                    return setup_page("That code is invalid or expired. Request a new code if needed.", 400)
                db.execute("""INSERT INTO metrics_owner_proof(user_id,email_fingerprint) VALUES (?,?)
                    ON CONFLICT(user_id) DO UPDATE SET email_fingerprint=excluded.email_fingerprint""",
                    (uid, proof_key))
                return redirect(url_for("owner_metrics"), code=303)
            else:
                abort(400)
        try:
            send_account_email(recipient, "Your Furlong usage metrics code",
                               "Paste this one-time code into Furlong's Usage metrics page:\n\n"
                               + code + "\n\nIt expires in 30 minutes. Don't share it with anyone.")
        except EmailDeliveryError as error:
            app.logger.warning("Metrics owner code was not sent: category=%s", error.category)
            return setup_page("The email couldn't be sent. Try again in a minute.", 503)
        return setup_page("Code sent to the configured owner email. Paste it below.")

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
        uid = session.get("user_id")
        today = utc_day()
        with closing(db_connect()) as db:
            state = owner_state(db, owner_config())
            if state == "setup":
                return setup_page()
            if state != "ready":
                abort(404)
            started = db.execute("SELECT started_on FROM usage_tracking WHERE id=1").fetchone()
            verified = db.execute("""SELECT count(*) FROM users
                WHERE email_verified=1 AND email IS NOT NULL AND id<>?""", (uid,)).fetchone()[0]
            active = db.execute("""SELECT
                count(CASE WHEN last_active_on>=? THEN 1 END) AS weekly,
                count(*) AS monthly FROM account_activity WHERE last_active_on>=? AND user_id<>?""",
                ((today-timedelta(days=6)).isoformat(), (today-timedelta(days=29)).isoformat(), uid)
            ).fetchone()
            trips = db.execute("SELECT count(*) FROM trips WHERE user_id<>?", (uid,)).fetchone()[0]
            accounts = db.execute("""SELECT username, id=? AS is_current,
                CASE WHEN email IS NULL OR trim(email)='' THEN 'No email on file'
                     WHEN email_verified=1 THEN 'Email verified'
                     ELSE 'Email not verified' END AS email_status
                FROM users ORDER BY is_current DESC, username COLLATE NOCASE""", (uid,)).fetchall()
            visitors = visitor_summary(db)
        response = make_response(render_template("owner_metrics.html", verified=verified, active=active, visitors=visitors,
            trips=trips, accounts=accounts, today=today.isoformat(), start=started["started_on"] if started else None))
        response.headers["Cache-Control"] = "private, no-store"
        return response
