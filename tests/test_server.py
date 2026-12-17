"""Run with: python -m unittest discover tests"""
import http.client
import io
import json
import sys
import tempfile
import threading
import unittest
import zipfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from journal.demo import seed_demo  # noqa: E402
from journal.storage import Store  # noqa: E402
from journal.web import JournalServer  # noqa: E402

PNG = b"\x89PNG\r\n\x1a\n" + b"0" * 32
TRADE = {"symbol": "NQ", "direction": "long", "entry_time": "2026-01-05T14:00:00Z"}


class ServerTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.store = Store(self.tmp.name)
        self.server = JournalServer(("127.0.0.1", 0), self.store)
        self.port = self.server.server_address[1]
        threading.Thread(target=self.server.serve_forever, daemon=True).start()

    def tearDown(self):
        self.server.shutdown()
        self.server.server_close()
        self.tmp.cleanup()

    def call(self, method, path, body=None, headers=None):
        conn = http.client.HTTPConnection("127.0.0.1", self.port, timeout=5)
        sent = {"X-Journal": "1"} if headers is None else headers
        if isinstance(body, (dict, list)):
            body = json.dumps(body)
        conn.request(method, path, body, sent)
        reply = conn.getresponse()
        data = reply.read()
        conn.close()
        if reply.getheader("Content-Type") == "application/json":
            data = json.loads(data)
        return reply.status, data

    def add(self):
        status, data = self.call("POST", "/api/trades", TRADE)
        self.assertEqual(status, 201)
        return data["ids"][0]

    def test_trade_chart_and_note_round_trip(self):
        trade_id = self.add()
        status, chart = self.call("POST", "/api/trades/%d/charts" % trade_id, PNG, {"X-Journal": "1", "X-Label": "Entry"})
        self.assertEqual(status, 201)
        self.assertEqual(self.call("GET", "/charts/" + chart["file"]), (200, PNG))
        self.call("PUT", "/api/notes/2026-01-05", {"lesson": "wait"})
        self.call("PUT", "/api/trades/%d" % trade_id, dict(TRADE, symbol="ES"))

        state = self.call("GET", "/api/state")[1]
        self.assertEqual(state["trades"][0]["symbol"], "ES")
        self.assertEqual(state["trades"][0]["charts"][0]["label"], "Entry")
        self.assertEqual(state["notes"]["2026-01-05"]["lesson"], "wait")

        self.assertEqual(self.call("DELETE", "/api/trades/%d" % trade_id)[0], 200)
        self.assertEqual(self.call("GET", "/api/state")[1]["trades"], [])
        self.assertTrue((Path(self.tmp.name) / "trash" / chart["file"]).is_file())

    def test_bad_input_is_refused(self):
        self.assertEqual(self.call("POST", "/api/trades", {"symbol": ""})[0], 400)
        trade_id = self.add()
        self.assertEqual(self.call("POST", "/api/trades/%d/charts" % trade_id, b"<svg onload=x>")[0], 400)
        self.assertEqual(self.call("GET", "/charts/..%2Fjournal.db")[0], 404)
        self.assertEqual(self.call("GET", "/..%2Fserver.py")[0], 404)
        self.assertEqual(self.call("GET", "/../server.py")[0], 404)

    def test_other_websites_cannot_write_or_read(self):
        self.assertEqual(self.call("POST", "/api/trades", TRADE, {})[0], 403)
        foreign = {"X-Journal": "1", "Origin": "http://evil.example"}
        self.assertEqual(self.call("POST", "/api/trades", TRADE, foreign)[0], 403)
        self.assertEqual(self.call("GET", "/api/state", None, {"Host": "evil.example"})[0], 403)

    def test_backup_and_restore(self):
        trade_id = self.add()
        self.call("POST", "/api/trades/%d/charts" % trade_id, PNG)
        status, backup = self.call("GET", "/api/backup")
        self.assertEqual(status, 200)
        self.assertEqual(len(zipfile.ZipFile(io.BytesIO(backup)).namelist()), 2)
        self.call("DELETE", "/api/trades/%d" % trade_id)
        self.assertEqual(self.call("POST", "/api/restore", backup)[0], 200)
        trades = self.call("GET", "/api/state")[1]["trades"]
        self.assertEqual(len(trades), 1)
        self.assertEqual(self.call("GET", "/charts/" + trades[0]["charts"][0]["file"]), (200, PNG))
        self.assertEqual(self.call("POST", "/api/restore", b"not a zip")[0], 400)
        self.assertEqual(len(self.call("GET", "/api/state")[1]["trades"]), 1)

    def test_demo_journal_is_seeded_once(self):
        seed_demo(self.store)
        count = len(self.store.state()["trades"])
        self.assertGreater(count, 100)
        seed_demo(self.store)
        self.assertEqual(len(self.store.state()["trades"]), count)


if __name__ == "__main__":
    unittest.main()
