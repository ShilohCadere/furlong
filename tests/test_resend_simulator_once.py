from io import BytesIO
import json
from urllib.error import HTTPError

import resend_simulator_once as simulator


def test_classifier_only_returns_known_safe_values():
    assert simulator.classify(b'error code: 1010') == "edge_1010"
    assert simulator.classify(b'{"name":"not-an-allowed-value"}') == "unclassified_api_error"
    assert simulator.classify(b'{"name":["validation_error"]}') == "unclassified_api_error"
    assert simulator.classify(b'{"name":"validation_error","message":"Domain is not verified: private"}') == "sender_domain_not_verified"


def test_simulator_sends_only_to_provider_and_logs_no_secrets(monkeypatch, caplog):
    import logging
    monkeypatch.setenv("RESEND_API_KEY", "sentinel-secret")
    monkeypatch.setenv("FURLONG_EMAIL_FROM", "no-reply@furlong.example")
    calls = []

    class Opener:
        def open(self, req, timeout):
            calls.append(json.loads(req.data))
            assert req.full_url == simulator.ENDPOINT and timeout == 7
            assert req.get_header("Authorization") == "Bearer sentinel-secret"
            raise HTTPError(req.full_url, 403, "private", None, BytesIO(b'error code: 1010'))

    monkeypatch.setattr(simulator, "build_opener", lambda *_: Opener())
    simulator.run(logging.getLogger("test"))
    assert calls == [{"from": "no-reply@furlong.example", "to": ["delivered@resend.dev"],
                      "subject": "Furlong connection test", "text": "Furlong connection test"}]
    assert "status=403 category=edge_1010" in caplog.text
    assert "sentinel-secret" not in caplog.text and "furlong.example" not in caplog.text


def test_start_requires_production_and_runs_at_most_once(monkeypatch, tmp_path):
    import logging
    starts = []

    class FakeThread:
        def __init__(self, **kwargs):
            pass

        def start(self):
            starts.append(True)

    monkeypatch.setattr(simulator, "MOUNT", tmp_path)
    monkeypatch.setattr(simulator.os.path, "ismount", lambda path: path == tmp_path)
    monkeypatch.setattr(simulator, "Thread", FakeThread)
    monkeypatch.setenv("RENDER", "true")
    monkeypatch.setenv("RENDER_SERVICE_ID", "wrong")
    logger = logging.getLogger("test")
    simulator.start_once(logger)
    monkeypatch.setenv("RENDER_SERVICE_ID", simulator.SERVICE_ID)
    monkeypatch.setenv("IS_PULL_REQUEST", "true")
    simulator.start_once(logger)
    assert starts == []
    monkeypatch.setenv("IS_PULL_REQUEST", "false")
    simulator.start_once(logger)
    simulator.start_once(logger)
    assert starts == [True]
