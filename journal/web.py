"""A small local web server. It listens on this computer only."""
import json
import mimetypes
import os
import re
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote, urlsplit

from .storage import Invalid, NotFound

APP_ID = "trade-journal"
WEB_DIR = Path(__file__).resolve().parent.parent / "web"
MAX_JSON = 20 * 1024 * 1024
MAX_IMAGE = 25 * 1024 * 1024
MAX_BACKUP = 2 * 1024 * 1024 * 1024

# Windows can report odd types from the registry, so pin the ones we serve.
TYPES = {
    ".html": "text/html; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".svg": "image/svg+xml",
    ".woff2": "font/woff2",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".gif": "image/gif",
    ".webp": "image/webp",
}

CSP = (
    "default-src 'self'; img-src 'self' blob: data:; style-src 'self' 'unsafe-inline'; "
    "object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'"
)


class JournalServer(ThreadingHTTPServer):
    daemon_threads = True
    # On Windows, address reuse would let two copies share one port.
    allow_reuse_address = os.name != "nt"

    def __init__(self, address, store, demo=False):
        self.store = store
        self.demo = demo
        super().__init__(address, Handler)


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    server_version = "TradeJournal"

    def log_message(self, *args):
        pass

    # ---- helpers ---------------------------------------------------------

    def _send(self, status, body=b"", content_type="application/json", extra=None):
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Content-Security-Policy", CSP)
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("Cache-Control", "no-store")
        for key, value in (extra or {}).items():
            self.send_header(key, value)
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    def _json(self, payload, status=HTTPStatus.OK):
        self._send(status, json.dumps(payload).encode("utf-8"))

    def _fail(self, status, message):
        # The request body may be unread, so do not reuse this connection.
        self.close_connection = True
        self._json({"error": message}, status)

    def _allowed_hosts(self):
        port = self.server.server_address[1]
        return {"127.0.0.1:%d" % port, "localhost:%d" % port}

    def _guard(self):
        """Refuse requests that did not come from the journal's own page."""
        hosts = self._allowed_hosts()
        if self.headers.get("Host") not in hosts:
            return False
        if self.command in ("GET", "HEAD"):
            return True
        origin = self.headers.get("Origin")
        if origin and origin not in {"http://" + h for h in hosts}:
            return False
        # A custom header cannot be sent cross-site without a CORS preflight.
        return self.headers.get("X-Journal") == "1"

    def _body(self, limit):
        try:
            length = int(self.headers.get("Content-Length") or 0)
        except ValueError:
            raise Invalid("Bad request")
        if length < 0 or length > limit:
            raise Invalid("That file is too large")
        return self.rfile.read(length)

    def _payload(self):
        try:
            return json.loads(self._body(MAX_JSON).decode("utf-8") or "null")
        except (UnicodeDecodeError, json.JSONDecodeError):
            raise Invalid("Bad request")

    def _handle(self, route):
        if not self._guard():
            return self._fail(HTTPStatus.FORBIDDEN, "Request refused")
        try:
            route(urlsplit(self.path).path)
        except NotFound as error:
            self._fail(HTTPStatus.NOT_FOUND, str(error))
        except Invalid as error:
            self._fail(HTTPStatus.BAD_REQUEST, str(error))
        except (BrokenPipeError, ConnectionResetError):
            pass
        except Exception as error:  # show the reason instead of dropping the socket
            print("Error handling %s %s: %r" % (self.command, self.path, error))
            self._fail(HTTPStatus.INTERNAL_SERVER_ERROR, "Something went wrong: %s" % error)

    # ---- routes ----------------------------------------------------------

    def do_GET(self):
        self._handle(self._get)

    do_HEAD = do_GET

    def _get(self, path):
        store = self.server.store
        if path == "/api/ping":
            return self._json({"app": APP_ID, "demo": self.server.demo})
        if path == "/api/state":
            state = store.state()
            state["demo"] = self.server.demo
            state["dataDir"] = str(store.dir.resolve())
            return self._json(state)
        if path == "/api/backup":
            return self._send(
                HTTPStatus.OK,
                store.backup_zip(),
                "application/zip",
                {"Content-Disposition": 'attachment; filename="trade-journal-backup.zip"'},
            )
        if path.startswith("/charts/"):
            return self._file(store.chart_path(unquote(path[len("/charts/"):])))
        self._static(path)

    def _static(self, path):
        relative = unquote(path).lstrip("/") or "index.html"
        target = (WEB_DIR / relative).resolve()
        if WEB_DIR not in target.parents or not target.is_file():
            raise NotFound("Not found")
        self._file(target)

    def _file(self, path):
        kind = TYPES.get(path.suffix.lower()) or mimetypes.guess_type(path.name)[0]
        self._send(HTTPStatus.OK, path.read_bytes(), kind or "application/octet-stream")

    def do_POST(self):
        self._handle(self._post)

    def _post(self, path):
        store = self.server.store
        if path == "/api/trades":
            payload = self._payload()
            trades = payload if isinstance(payload, list) else [payload]
            return self._json({"ids": store.add_trades(trades)}, HTTPStatus.CREATED)
        match = re.fullmatch(r"/api/trades/(\d+)/charts", path)
        if match:
            label = unquote(self.headers.get("X-Label", ""))
            chart = store.add_chart(int(match.group(1)), self._body(MAX_IMAGE), label)
            return self._json(chart, HTTPStatus.CREATED)
        if path == "/api/restore":
            store.restore_zip(self._body(MAX_BACKUP))
            return self._json({"ok": True})
        raise NotFound("Not found")

    def do_PUT(self):
        self._handle(self._put)

    def _put(self, path):
        store = self.server.store
        match = re.fullmatch(r"/api/trades/(\d+)", path)
        if match:
            store.update_trade(int(match.group(1)), self._payload())
            return self._json({"ok": True})
        match = re.fullmatch(r"/api/charts/(\d+)", path)
        if match:
            payload = self._payload() or {}
            store.label_chart(int(match.group(1)), payload.get("label", ""))
            return self._json({"ok": True})
        match = re.fullmatch(r"/api/notes/(\d{4}-\d{2}-\d{2})", path)
        if match:
            store.save_note(match.group(1), self._payload())
            return self._json({"ok": True})
        if path == "/api/settings":
            store.save_settings(self._payload())
            return self._json({"ok": True})
        raise NotFound("Not found")

    def do_DELETE(self):
        self._handle(self._delete)

    def _delete(self, path):
        store = self.server.store
        match = re.fullmatch(r"/api/(trades|charts)/(\d+)", path)
        if not match:
            raise NotFound("Not found")
        kind, key = match.group(1), int(match.group(2))
        (store.delete_trade if kind == "trades" else store.delete_chart)(key)
        self._json({"ok": True})
