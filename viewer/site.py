"""The site as files: the page, the Python code it runs in the browser, and the security headers. Used by main.py and build.py, which must also run on Python 3.9."""
from __future__ import annotations

import io
import zipfile
from pathlib import Path

NAME = "Archivelamp"  # the app's name, everywhere it is shown
ROOT = Path(__file__).parent
STATIC = ROOT / "static"
ENGINE = ("__init__.py", "api.py", "charts.py", "figures.py", "insights.py", "parsing.py", "queries.py", "source.py", "store.py", "topics.py")  # what the browser runs

# Nothing may load from, or be sent to, any other site. The one exception is Instagram's post viewer.
# 'wasm-unsafe-eval' allows WebAssembly (Python itself), not JavaScript eval.
CSP = (
    "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; style-src 'self'; img-src 'self' blob: data:; media-src blob:; "
    "connect-src 'self'; frame-src https://www.instagram.com; base-uri 'none'; form-action 'none'"
)
HEADERS = {
    "Content-Security-Policy": CSP + "; frame-ancestors 'none'",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "no-referrer",
    "Cross-Origin-Resource-Policy": "same-origin",
    "Cross-Origin-Opener-Policy": "same-origin",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=(), browsing-topics=()",
}
TYPES = {
    ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8",
    ".json": "application/json", ".svg": "image/svg+xml", ".txt": "text/plain; charset=utf-8", ".wasm": "application/wasm", ".zip": "application/zip",
}


def engine() -> bytes:
    """The Python code as one zip. Always the same bytes for the same code."""
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as z:
        for name in ENGINE:
            z.writestr(zipfile.ZipInfo(f"viewer/{name}"), (ROOT / name).read_bytes(), zipfile.ZIP_DEFLATED)
    return out.getvalue()


def read(path: str) -> bytes | None:
    """One file of the site by its address, or None."""
    if path == "engine.zip":
        return engine()
    target = (STATIC / (path or "index.html")).resolve()
    if not (target.is_relative_to(STATIC.resolve()) and target.is_file()):
        return None
    data = target.read_bytes()
    return data.replace(b"{{name}}", NAME.encode()) if target.suffix == ".html" else data
