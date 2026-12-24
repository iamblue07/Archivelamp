"""Makes the "dist" folder, which Vercel or Render puts online. Run: python build.py --contact "Your name, you@example.com" """
import argparse
import html
import json
import os
import shutil
import sys
from pathlib import Path

if sys.version_info < (3, 9):
    sys.exit("Python 3.9 or newer is needed.")

from viewer import site

HERE = Path(__file__).parent
HEADERS = {**site.HEADERS, "Strict-Transport-Security": "max-age=31536000", "Cache-Control": "no-cache"}  # no-cache: always ask whether a file changed
COMMAND = "python3 build.py"
NOT_FOUND = """<!doctype html><html lang="en"><meta charset="utf-8"><title>Page not found</title><p>This page does not exist.</p></html>
"""


def build(out: Path, contact: str, host: str = "") -> int:
    """Write the site to `out` and return its size in bytes."""
    if out.exists():
        # Only ever replace a folder this script made.
        if not (out / "engine.zip").is_file() and any(out.iterdir()):
            raise SystemExit(f"{out} exists and was not made by this script. Choose another folder with --out.")
        shutil.rmtree(out)
    out.mkdir(parents=True)
    for src in sorted(p for p in site.STATIC.rglob("*") if p.is_file()):
        if src.suffix not in site.TYPES:
            raise SystemExit(f"{src} does not belong in the site. Remove it, then build again.")  # e.g. a photo from an export
        name = src.relative_to(site.STATIC)
        data = site.read(name.as_posix())
        if src.suffix == ".html":
            # The same rules as the header, in case the host does not send it.
            text = data.decode().replace('<meta charset="utf-8">', f'<meta charset="utf-8">\n<meta http-equiv="Content-Security-Policy" content="{html.escape(site.CSP)}">', 1)
            text = text.replace("<!--contact-->", f"<h2>Who runs this site</h2>\n<p>{html.escape(contact)}</p>")
            data = text.replace("<!--host-->", f" ({html.escape(host)})" if host else "").encode()
        (out / name).parent.mkdir(parents=True, exist_ok=True)
        (out / name).write_bytes(data)
    (out / "engine.zip").write_bytes(site.engine())
    (out / "404.html").write_text(NOT_FOUND, encoding="utf-8")
    return sum(p.stat().st_size for p in out.rglob("*") if p.is_file())


def host_files() -> dict:
    """The settings Vercel and Render read from the repository."""
    vercel = {
        "$schema": "https://openapi.vercel.sh/vercel.json", "framework": None, "installCommand": "", "buildCommand": COMMAND, "outputDirectory": "dist",
        "headers": [{"source": "/(.*)", "headers": [{"key": k, "value": v} for k, v in HEADERS.items()]}],
    }
    render = f"""services:
  - type: web
    runtime: static
    name: {site.NAME.lower()}
    buildCommand: {COMMAND}
    staticPublishPath: ./dist
    envVars:
      - key: CONTACT  # Render asks for it: your name and email, shown on the privacy page
        sync: false
      - key: SKIP_INSTALL_DEPS
        value: "true"
    headers:
""" + "".join(f"      - path: /*\n        name: {k}\n        value: {json.dumps(v)}\n" for k, v in HEADERS.items())
    return {"vercel.json": json.dumps(vercel, indent=2) + "\n", "render.yaml": render}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Build the site.")
    parser.add_argument("--contact", default=os.environ.get("CONTACT", ""), help="who runs the site and how to reach them, shown on the privacy page (or set CONTACT)")
    parser.add_argument("--out", type=Path, default=HERE / "dist", help="folder to write (default: dist)")
    parser.add_argument("--host-files", action="store_true", help="only rewrite vercel.json and render.yaml, after a change to the name or headers")
    args = parser.parse_args()
    if args.host_files:
        for name, text in host_files().items():
            (HERE / name).write_bytes(text.encode())
        sys.exit()
    if not args.contact.strip():
        sys.exit('The privacy page must say who runs the site. Set the CONTACT environment variable, or use --contact "Your name, you@example.com".')
    host = "Vercel Inc., USA" if os.environ.get("VERCEL") else "Render Services, Inc., USA" if os.environ.get("RENDER") else ""
    size = build(args.out, args.contact.strip(), host)
    print(f"Built {args.out} ({size / 1e6:.1f} MB)")
