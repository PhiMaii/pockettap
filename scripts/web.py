#!/usr/bin/env python3
"""Webseite lokal oeffnen: python scripts/web.py [PORT], dann http://localhost:8080 in Chrome.

Nur von diesem PC aus erreichbar. Web Bluetooth funktioniert nur ueber localhost oder https.
"""
import sys
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path


class Handler(SimpleHTTPRequestHandler):
    # Windows liefert .js je nach Registry als text/plain, dann laedt Chrome keine Module
    extensions_map = {**SimpleHTTPRequestHandler.extensions_map, ".js": "text/javascript"}

    def end_headers(self):
        self.send_header("Cache-Control", "no-cache")
        super().end_headers()


port = int(sys.argv[1]) if len(sys.argv) > 1 else 8080
folder = Path(sys.argv[2] if len(sys.argv) > 2 else Path(__file__).parent.parent / "web").resolve()
print(f"http://localhost:{port}  (Strg+C beendet)", flush=True)
ThreadingHTTPServer(("127.0.0.1", port), partial(Handler, directory=str(folder))).serve_forever()
