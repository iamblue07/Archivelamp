"""Runs the app on this computer and opens it in the browser. A website does not use this file."""
import argparse
import sys
import threading
import webbrowser

if sys.version_info < (3, 10):
    sys.exit("Python 3.10 or newer is needed.")

from viewer.server import make_server
from viewer.site import NAME


def main() -> None:
    parser = argparse.ArgumentParser(description="Use the app on this computer.")
    parser.add_argument("--port", type=int, default=8765, help="port on 127.0.0.1 (default 8765)")
    parser.add_argument("--no-browser", action="store_true", help="do not open a browser window")
    args = parser.parse_args()

    server = make_server(args.port)
    url = f"http://127.0.0.1:{server.server_address[1]}/"
    print(f"{NAME} is running at {url} (press Ctrl+C to stop)", flush=True)
    if not args.no_browser:
        threading.Timer(0.5, webbrowser.open, (url,)).start()
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass  # Ctrl+C is the normal way to stop


if __name__ == "__main__":
    main()
