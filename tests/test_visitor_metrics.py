import tempfile
import unittest
import sqlite3
from pathlib import Path
from flask import Flask, session
from visitor_metrics import init_visitors, install_visitors, visitor_summary, source_category


class VisitorMetricsTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.db = Path(self.temp.name) / "test.db"
        with self.connect() as db:
            init_visitors(db)
        self.app = Flask(__name__)
        self.app.secret_key = "test"
        self.app.config["TESTING"] = True
        self.app.add_url_rule("/login", "login", lambda: "login")
        self.app.add_url_rule("/register", "register", lambda: ("error", 400), methods=["GET", "POST"])
        @self.app.get("/owner")
        def owner():
            session.update(user_id=1, username="owner")
            return "owner"
        install_visitors(self.app, self.connect, lambda: ("owner", "owner@example.test"))
        self.client = self.app.test_client()
        self.headers = {"User-Agent": "Mozilla/5.0 Chrome/150"}
    def connect(self):
        return sqlite3.connect(self.db)
    def summary(self):
        with self.connect() as db:
            return visitor_summary(db)
    def event(self, event):
        return self.client.post("/visitor-event", data={"event": event}, headers=self.headers)
    def test_funnel_deduplicates_and_records_error(self):
        self.client.get("/login", headers={**self.headers, "Referer": "https://www.google.com/search?q=private"})
        self.event("login_view")
        self.event("login_view")
        self.event("register_click")
        self.client.get("/register", headers=self.headers)
        self.event("register_view")
        self.event("register_start")
        self.client.post("/register", headers=self.headers)
        s = self.summary()
        self.assertEqual(s["visitors"], 1)
        for e in ("login_view", "register_click", "register_view", "register_start", "register_submit", "register_error"):
            self.assertEqual(s["counts"][e], 1)
        self.assertEqual(s["sources"], {"Search": 1})
        self.assertEqual(s["exits"]["Submitted"], 1)
    def test_owner_removes_prelogin_activity(self):
        self.client.get("/login", headers=self.headers)
        self.event("login_view")
        self.assertEqual(self.summary()["visitors"], 1)
        self.client.get("/owner", headers=self.headers)
        self.assertEqual(self.summary()["visitors"], 0)
    def test_no_js_no_count_and_opt_out(self):
        self.client.get("/login", headers=self.headers)
        self.assertEqual(self.summary()["visitors"], 0)
        self.client.post("/visitor-event", data={"event": "login_view"}, headers={**self.headers, "Sec-GPC": "1"})
        self.assertEqual(self.summary()["visitors"], 0)
    def test_bot_excluded(self):
        self.client.get("/login", headers={"User-Agent": "Googlebot"})
        self.event("login_view")
        self.assertEqual(self.summary()["visitors"], 0)
    def test_source_category(self):
        self.assertEqual(source_category("https://gofurlong.com/"), "Direct / unknown")
        self.assertEqual(source_category("https://google.com.evil.test/"), "Other referral")
