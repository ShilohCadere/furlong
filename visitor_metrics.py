"""First-party, coarse visitor funnel. No IPs, form values or full URLs."""
from contextlib import closing
from datetime import datetime, timedelta, timezone
import re
import secrets
import sqlite3
import time
from urllib.parse import urlsplit

from flask import request, session, make_response
from itsdangerous import URLSafeTimedSerializer, BadData

COOKIE = "furlong_visitor"
MAX_AGE = 30 * 86400
CLIENT_EVENTS = {"login_view", "register_view", "engaged", "register_click", "register_start"}
BOT = re.compile(r"bot|crawler|spider|scanner|curl|wget|headless|python-requests|go-http-client|iPhone OS 13_2_3", re.I)


def init_visitors(db):
    db.execute("""CREATE TABLE IF NOT EXISTS visitor_events (
        browser TEXT NOT NULL, day TEXT NOT NULL, event TEXT NOT NULL,
        source TEXT NOT NULL, last_at REAL NOT NULL,
        PRIMARY KEY (browser, day, event)
    )""")
    db.execute("CREATE INDEX IF NOT EXISTS visitor_events_day ON visitor_events(day)")


def day_now():
    return datetime.now(timezone.utc).date()


def source_category(referrer):
    try:
        host = (urlsplit(referrer).hostname or "").lower()
    except ValueError:
        return "Direct / unknown"
    if not host or host in {"gofurlong.com", "www.gofurlong.com", "furlong.onrender.com"}:
        return "Direct / unknown"
    if any(host == h or host.endswith("." + h) for h in
           ("google.com", "bing.com", "duckduckgo.com", "search.yahoo.com")):
        return "Search"
    if any(host == h or host.endswith("." + h) for h in
           ("facebook.com", "instagram.com", "reddit.com", "linkedin.com", "t.co", "x.com", "tiktok.com")):
        return "Social"
    return "Other referral"


def visitor_summary(db):
    cutoff = (day_now() - timedelta(days=6)).isoformat()
    # Only count browsers that executed the public-page JavaScript.
    rows = db.execute("""SELECT browser, day, event, source, last_at FROM visitor_events
                         WHERE day>=? ORDER BY last_at""", (cutoff,)).fetchall()
    days = {}
    for browser, day, event, source, last_at in rows:
        d = days.setdefault((browser, day), {"events": set(), "last": None, "source": source})
        d["events"].add(event)
        if event in {"login_view", "register_view"}:
            d["last"] = event
    eligible = {k: v for k, v in days.items() if v["last"]}
    browsers = {}
    exits = {"Login": 0, "Registration": 0, "Submitted": 0}
    for (browser, day), d in eligible.items():
        b = browsers.setdefault(browser, {"events": set(), "source": d["source"]})
        b["events"].update(d["events"])
        if "register_submit" in d["events"]:
            exits["Submitted"] += 1
        elif d["last"] == "register_view":
            exits["Registration"] += 1
        else:
            exits["Login"] += 1
    counts = {e: sum(e in b["events"] for b in browsers.values()) for e in
              ("home_request", "login_view", "register_view", "engaged", "register_click",
               "register_start", "register_submit", "register_error", "register_success")}
    sources = {}
    for b in browsers.values():
        sources[b["source"]] = sources.get(b["source"], 0) + 1
    return {"visitors": len(browsers), "counts": counts, "sources": sources, "exits": exits}


def install_visitors(app, db_connect, owner_config):
    signer = URLSafeTimedSerializer(app.secret_key, salt="furlong-visitor-v1")

    def identity():
        try:
            value = signer.loads(request.cookies.get(COOKIE, ""), max_age=MAX_AGE)
            if isinstance(value, dict) and re.fullmatch(r"[a-f0-9]{32}", value.get("id", "")):
                return value
        except (BadData, TypeError, ValueError):
            pass
        return None

    def opted_out():
        return request.headers.get("DNT") == "1" or request.headers.get("Sec-GPC") == "1"

    def is_owner():
        config = owner_config()
        return bool(config and session.get("user_id") and
                    session.get("username", "").casefold() == config[0].casefold())

    def set_cookie(response, value):
        response.set_cookie(COOKIE, signer.dumps(value), max_age=MAX_AGE, httponly=True,
                            secure=app.config.get("SESSION_COOKIE_SECURE", False), samesite="Lax")

    def record(value, events):
        try:
            with closing(db_connect()) as db, db:
                today = day_now()
                db.execute("DELETE FROM visitor_events WHERE day<?",
                           ((today - timedelta(days=29)).isoformat(),))
                for event in events:
                    db.execute("""INSERT INTO visitor_events VALUES (?,?,?,?,?)
                        ON CONFLICT(browser,day,event) DO UPDATE SET last_at=excluded.last_at""",
                        (value["id"], today.isoformat(), event, value["source"], time.time()))
        except sqlite3.Error:
            app.logger.warning("Could not record visitor analytics")

    @app.post("/visitor-event")
    def visitor_event():
        value = identity()
        event = request.form.get("event", "")
        if (owner_config() and value and not value.get("owner") and not opted_out()
                and not session.get("user_id") and not BOT.search(request.user_agent.string)
                and event in CLIENT_EVENTS):
            record(value, [event])
        return make_response("", 204)

    @app.after_request
    def visitor_response(response):
        if not owner_config():
            return response
        value = identity()
        # Remove pre-login activity when the owner is recognized; remember this browser.
        if is_owner():
            if value and not value.get("owner"):
                try:
                    with closing(db_connect()) as db, db:
                        db.execute("DELETE FROM visitor_events WHERE browser=?", (value["id"],))
                except sqlite3.Error:
                    app.logger.warning("Could not exclude owner visitor activity")
                    return response
            if not value or not value.get("owner"):
                set_cookie(response, {"id": secrets.token_hex(16), "source": "Direct / unknown", "owner": True})
            return response
        if opted_out():
            if value and not value.get("owner"):
                try:
                    with closing(db_connect()) as db, db:
                        db.execute("DELETE FROM visitor_events WHERE browser=?", (value["id"],))
                except sqlite3.Error:
                    app.logger.warning("Could not remove opted-out visitor activity")
                response.delete_cookie(COOKIE, samesite="Lax")
            return response
        if (value and value.get("owner")) or BOT.search(request.user_agent.string):
            return response
        public_get = (request.method == "GET" and request.path in {"/", "/login", "/register"}
                      and response.status_code in {200, 302, 303} and not session.get("user_id"))
        registration_post = request.method == "POST" and request.path == "/register"
        if public_get and not value:
            value = {"id": secrets.token_hex(16), "source": source_category(request.referrer or "")}
            set_cookie(response, value)
        if value and public_get and request.path == "/":
            record(value, ["home_request"])
        if value and registration_post:
            events = ["register_submit"]
            if response.status_code >= 400:
                events.append("register_error")
            elif response.status_code in {200, 302, 303}:
                events.append("register_success")
            record(value, events)
        return response
