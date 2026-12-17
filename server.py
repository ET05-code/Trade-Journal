#!/usr/bin/env python3
"""Start the trade journal and open it in your browser.

Needs Python 3.8 or newer and nothing else.

    python server.py            your real journal (stored in ./data)
    python server.py --demo     a sample journal to look around (./data-demo)
"""
import argparse
import json
import sys
import webbrowser
from pathlib import Path
from urllib.request import urlopen

if sys.version_info < (3, 8):
    sys.exit("Trade Journal needs Python 3.8 or newer. Get it from https://www.python.org/downloads/")

from journal.demo import seed_demo
from journal.storage import Store
from journal.web import APP_ID, JournalServer

ROOT = Path(__file__).resolve().parent
DEFAULT_PORT = 8765


def already_running(port, demo):
    try:
        with urlopen("http://127.0.0.1:%d/api/ping" % port, timeout=0.5) as reply:
            info = json.load(reply)
        return info.get("app") == APP_ID and info.get("demo") == demo
    except (OSError, ValueError):
        return False


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--demo", action="store_true", help="open a sample journal")
    parser.add_argument("--port", type=int, default=DEFAULT_PORT)
    parser.add_argument("--data", help="folder to keep trades and charts in")
    parser.add_argument("--no-browser", action="store_true")
    args = parser.parse_args()

    data_dir = Path(args.data) if args.data else ROOT / ("data-demo" if args.demo else "data")
    first_port = args.port + 100 if args.demo else args.port

    server = None
    for port in range(first_port, first_port + 10):
        if already_running(port, args.demo):
            url = "http://127.0.0.1:%d/" % port
            print("The journal is already running at " + url)
            if not args.no_browser:
                webbrowser.open(url)
            return
        try:
            store = Store(data_dir)
            server = JournalServer(("127.0.0.1", port), store, demo=args.demo)
            break
        except OSError:
            continue
    if server is None:
        sys.exit("Could not open a port between %d and %d." % (first_port, first_port + 9))

    if args.demo:
        seed_demo(store)
    store.daily_backup()

    url = "http://127.0.0.1:%d/" % server.server_address[1]
    print("Trade Journal is running at " + url)
    print("Your data is saved in: %s" % data_dir.resolve())
    print("Keep this window open while you use it. Press Ctrl+C to stop.")
    if not args.no_browser:
        webbrowser.open(url)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nJournal closed.")
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
