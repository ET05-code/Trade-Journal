"""Local storage for the journal: one SQLite file plus a folder of chart images.

Everything the user creates lives inside a single data directory, which is
git-ignored so that pulling new code never touches personal trades.
"""
import io
import json
import shutil
import sqlite3
import threading
import time
import uuid
import zipfile
from contextlib import contextmanager
from datetime import date
from pathlib import Path

DB_NAME = "journal.db"
CHARTS_DIR = "charts"
TRASH_DIR = "trash"
BACKUP_DIR = "backups"
KEEP_DAILY_BACKUPS = 14

SCHEMA = """
CREATE TABLE IF NOT EXISTS trades (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    data TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS charts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    trade_id INTEGER NOT NULL REFERENCES trades(id) ON DELETE CASCADE,
    file TEXT NOT NULL,
    label TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS notes (
    day TEXT PRIMARY KEY,
    data TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS settings (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    data TEXT NOT NULL
);
"""

# Recognised image signatures. SVG is left out on purpose: it can carry script.
def sniff_image(blob):
    if blob.startswith(b"\x89PNG\r\n\x1a\n"):
        return "png"
    if blob.startswith(b"\xff\xd8\xff"):
        return "jpg"
    if blob[:6] in (b"GIF87a", b"GIF89a"):
        return "gif"
    if blob[:4] == b"RIFF" and blob[8:12] == b"WEBP":
        return "webp"
    return None


class NotFound(Exception):
    pass


class Invalid(Exception):
    pass


class Store:
    def __init__(self, data_dir):
        self.dir = Path(data_dir)
        self.charts = self.dir / CHARTS_DIR
        self.lock = threading.RLock()
        self._prepare()

    def _prepare(self):
        self.charts.mkdir(parents=True, exist_ok=True)
        with self._db() as db:
            db.executescript(SCHEMA)

    @contextmanager
    def _db(self):
        db = sqlite3.connect(str(self.dir / DB_NAME), timeout=10)
        try:
            db.execute("PRAGMA foreign_keys = ON")
            with db:
                yield db
        finally:
            db.close()

    # ---- reading ---------------------------------------------------------

    def state(self):
        with self.lock, self._db() as db:
            charts = {}
            for cid, tid, name, label in db.execute(
                "SELECT id, trade_id, file, label FROM charts ORDER BY id"
            ):
                charts.setdefault(tid, []).append({"id": cid, "file": name, "label": label})
            trades = []
            for tid, data in db.execute("SELECT id, data FROM trades ORDER BY id"):
                trade = json.loads(data)
                trade["id"] = tid
                trade["charts"] = charts.get(tid, [])
                trades.append(trade)
            notes = {day: json.loads(data) for day, data in db.execute("SELECT day, data FROM notes")}
            row = db.execute("SELECT data FROM settings WHERE id = 1").fetchone()
        return {"trades": trades, "notes": notes, "settings": json.loads(row[0]) if row else {}}

    # ---- trades ----------------------------------------------------------

    @staticmethod
    def _clean_trade(trade):
        if not isinstance(trade, dict):
            raise Invalid("A trade must be an object")
        trade = {k: v for k, v in trade.items() if k not in ("id", "charts")}
        if not str(trade.get("symbol", "")).strip():
            raise Invalid("Symbol is required")
        if trade.get("direction") not in ("long", "short"):
            raise Invalid("Direction must be long or short")
        if not trade.get("entry_time"):
            raise Invalid("Entry time is required")
        return trade

    def add_trades(self, trades):
        cleaned = [self._clean_trade(t) for t in trades]
        with self.lock, self._db() as db:
            return [
                db.execute("INSERT INTO trades (data) VALUES (?)", (json.dumps(t),)).lastrowid
                for t in cleaned
            ]

    def update_trade(self, trade_id, trade):
        trade = self._clean_trade(trade)
        with self.lock, self._db() as db:
            cur = db.execute("UPDATE trades SET data = ? WHERE id = ?", (json.dumps(trade), trade_id))
            if not cur.rowcount:
                raise NotFound("Trade not found")

    def delete_trade(self, trade_id):
        with self.lock, self._db() as db:
            files = [r[0] for r in db.execute("SELECT file FROM charts WHERE trade_id = ?", (trade_id,))]
            if not db.execute("DELETE FROM trades WHERE id = ?", (trade_id,)).rowcount:
                raise NotFound("Trade not found")
        for name in files:
            self._trash(name)

    # ---- chart images ----------------------------------------------------

    def add_chart(self, trade_id, blob, label=""):
        ext = sniff_image(blob)
        if not ext:
            raise Invalid("Only PNG, JPG, WEBP or GIF images can be saved")
        name = "%s-%s.%s" % (time.strftime("%Y%m%d"), uuid.uuid4().hex[:12], ext)
        with self.lock, self._db() as db:
            if not db.execute("SELECT 1 FROM trades WHERE id = ?", (trade_id,)).fetchone():
                raise NotFound("Trade not found")
            (self.charts / name).write_bytes(blob)
            cid = db.execute(
                "INSERT INTO charts (trade_id, file, label) VALUES (?, ?, ?)",
                (trade_id, name, str(label)[:80]),
            ).lastrowid
        return {"id": cid, "file": name, "label": str(label)[:80]}

    def label_chart(self, chart_id, label):
        with self.lock, self._db() as db:
            if not db.execute(
                "UPDATE charts SET label = ? WHERE id = ?", (str(label)[:80], chart_id)
            ).rowcount:
                raise NotFound("Chart not found")

    def delete_chart(self, chart_id):
        with self.lock, self._db() as db:
            row = db.execute("SELECT file FROM charts WHERE id = ?", (chart_id,)).fetchone()
            if not row:
                raise NotFound("Chart not found")
            db.execute("DELETE FROM charts WHERE id = ?", (chart_id,))
        self._trash(row[0])

    def chart_path(self, name):
        path = self.charts / name
        if Path(name).name != name or not path.is_file():
            raise NotFound("Chart not found")
        return path

    def _trash(self, name):
        """Deleted images are moved aside, not destroyed."""
        source = self.charts / Path(name).name
        if source.is_file():
            trash = self.dir / TRASH_DIR
            trash.mkdir(exist_ok=True)
            source.replace(trash / source.name)

    # ---- notes and settings ----------------------------------------------

    def save_note(self, day, note):
        try:
            date.fromisoformat(day)
        except ValueError:
            raise Invalid("Bad date")
        if not isinstance(note, dict):
            raise Invalid("A note must be an object")
        with self.lock, self._db() as db:
            if any(str(v).strip() for v in note.values()):
                db.execute("INSERT OR REPLACE INTO notes (day, data) VALUES (?, ?)", (day, json.dumps(note)))
            else:
                db.execute("DELETE FROM notes WHERE day = ?", (day,))

    def save_settings(self, settings):
        if not isinstance(settings, dict):
            raise Invalid("Settings must be an object")
        with self.lock, self._db() as db:
            db.execute("INSERT OR REPLACE INTO settings (id, data) VALUES (1, ?)", (json.dumps(settings),))

    # ---- backup and restore ----------------------------------------------

    def _copy_db(self, target):
        source = sqlite3.connect(str(self.dir / DB_NAME))
        dest = sqlite3.connect(str(target))
        try:
            source.backup(dest)
        finally:
            dest.close()
            source.close()

    def daily_backup(self):
        """Keep a dated copy of the database for the last two weeks."""
        folder = self.dir / BACKUP_DIR
        folder.mkdir(exist_ok=True)
        target = folder / ("journal-%s.db" % date.today().isoformat())
        with self.lock:
            if not target.exists():
                self._copy_db(target)
        for old in sorted(folder.glob("journal-*.db"))[:-KEEP_DAILY_BACKUPS]:
            old.unlink()

    def backup_zip(self):
        buffer = io.BytesIO()
        with self.lock:
            snapshot = self.dir / ("snapshot-%s.db" % uuid.uuid4().hex[:8])
            try:
                self._copy_db(snapshot)
                with zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED) as archive:
                    archive.write(snapshot, DB_NAME)
                    for image in sorted(self.charts.iterdir()):
                        if image.is_file():
                            # Images are already compressed.
                            archive.write(image, "%s/%s" % (CHARTS_DIR, image.name), zipfile.ZIP_STORED)
            finally:
                if snapshot.exists():
                    snapshot.unlink()
        return buffer.getvalue()

    def restore_zip(self, blob):
        """Replace the journal with a backup. The current one is saved first."""
        try:
            archive = zipfile.ZipFile(io.BytesIO(blob))
            names = archive.namelist()
        except zipfile.BadZipFile:
            raise Invalid("That file is not a journal backup (.zip)")
        if DB_NAME not in names:
            raise Invalid("That zip does not contain a journal")
        with self.lock:
            folder = self.dir / BACKUP_DIR
            folder.mkdir(exist_ok=True)
            stamp = time.strftime("%Y%m%d-%H%M%S")
            (folder / ("before-restore-%s.zip" % stamp)).write_bytes(self.backup_zip())

            incoming = self.dir / "incoming.db"
            incoming.write_bytes(archive.read(DB_NAME))
            try:
                check = sqlite3.connect(str(incoming))
                try:
                    check.execute("SELECT id, data FROM trades LIMIT 1")
                    check.execute("SELECT id, trade_id, file, label FROM charts LIMIT 1")
                finally:
                    check.close()
            except sqlite3.DatabaseError:
                incoming.unlink()
                raise Invalid("The journal inside that zip is damaged")

            if self.charts.exists():
                shutil.rmtree(self.charts)
            self.charts.mkdir()
            for name in names:
                head, _, tail = name.partition("/")
                # Only plain file names directly under charts/ are accepted.
                if head == CHARTS_DIR and tail and Path(tail).name == tail and "\\" not in tail:
                    blob_in = archive.read(name)
                    if sniff_image(blob_in):
                        (self.charts / tail).write_bytes(blob_in)
            incoming.replace(self.dir / DB_NAME)
            self._prepare()
