"""Serves the site's files on this computer. It never receives any data: everything runs in the browser."""
from __future__ import annotations

import socket
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import PurePosixPath
from urllib.parse import urlsplit

from . import site


class App(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = False  # on Windows, reuse would let another program share the port

    def __init__(self, port: int) -> None:
        super().__init__(("127.0.0.1", port), Handler)
        port = self.server_address[1]
        self.hosts = {f"127.0.0.1:{port}", f"localhost:{port}"}

    def handle_error(self, request, client_address) -> None:
        """A browser closing a connection early is normal; stay quiet and keep serving."""


class Handler(BaseHTTPRequestHandler):
    server: App
    protocol_version = "HTTP/1.1"
    server_version = site.NAME
    sys_version = ""

    def log_message(self, *args) -> None:
        """Do not list every request in the window."""

    def do_GET(self) -> None:
        path = urlsplit(self.path).path.lstrip("/")
        # Another site that points its name at 127.0.0.1 still sends its own Host.
        body = site.read(path) if self.headers.get("Host") in self.server.hosts else None
        self.send_response(200 if body is not None else 404)
        self.send_header("Content-Type", site.TYPES.get(PurePosixPath(path or "index.html").suffix, "application/octet-stream") if body is not None else "text/plain")
        body = b"Not found" if body is None else body
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        for k, v in site.HEADERS.items():
            self.send_header(k, v)
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    do_HEAD = do_GET


def make_server(port: int = 8765) -> App:
    """Use the given port, or any free one when it is taken."""
    try:
        return App(port)
    except OSError as e:
        if isinstance(e, socket.gaierror):
            raise
        return App(0)
