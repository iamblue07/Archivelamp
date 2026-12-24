"""What the page can ask for. In the browser this runs inside Pyodide, in a background worker (static/js/worker.js)."""
from __future__ import annotations

import csv
import io
import json
import time
import traceback
from typing import Any, Callable

from . import charts, figures, insights, queries
from .source import Source, Unreadable
from .store import Store

ROUTES = {**queries.ROUTES, **insights.ROUTES, **figures.ROUTES, **charts.ROUTES}


class NotLoaded(Exception):
    pass


class Api:
    """Every method takes and returns plain text or bytes, so nothing has to be converted between Python and JavaScript."""

    def __init__(self, on_progress: Callable[[int], Any] | None = None) -> None:
        self.on_progress = on_progress
        self.store: Store | None = None
        self.other: Store | None = None  # a second export, only while it is being compared

    # -------------------------------------------------------------- loading

    def begin(self) -> None:
        self.close()
        self.store = Store()
        self.store.on_progress = self.on_progress

    def begin_compare(self) -> None:
        self._ready()
        self.other = Store()

    def add(self, path: str, method: int, stored: int, read: Callable[[int, int], Any]) -> str | None:
        """Load one file of the zip. read(start, length) returns a part of it, as stored there. Returns what went wrong, if anything."""
        store = self.other or self.store
        if store is None or store.ready:
            raise NotLoaded

        def part(start: int, length: int) -> bytes:
            data = read(start, length)
            # JavaScript memory is copied in one go; bytes() would go through it number by number.
            return data.to_bytes() if hasattr(data, "to_bytes") else data

        return store.ingest(path[:500], Source(part, stored, method))

    def finish(self, info: str) -> str:
        if self.store is None or self.store.ready:
            raise NotLoaded
        self.store.finish(json.loads(info))
        try:
            insights.home(self.store, {})  # the heavy counting happens here, behind the progress bar, and is then cached
        except Exception:  # a summary that fails must not block the import
            traceback.print_exc()
        return _dump(self.store.info)

    def finish_compare(self) -> str:
        """Compare the follower lists of the second export with the first, and forget the second."""
        store, other = self._ready(), self.other
        if other is None:
            raise NotLoaded
        try:
            other.finish({})
            old: dict[str, dict[str, int]] = {"follower": {}, "following": {}}
            for r in other.rows("SELECT a.username, r.rel, r.ts FROM rel r JOIN account a ON a.id=r.acc WHERE r.rel IN ('follower','following')"):
                old[r["rel"]][r["username"]] = r["ts"] or 0
        finally:
            self.cancel_compare()
        return _dump(insights.compare(store, old))

    def cancel_compare(self) -> None:
        if self.other:
            self.other.close()
        self.other = None

    def close(self) -> None:
        self.cancel_compare()
        if self.store:
            self.store.close()
        self.store = None

    # -------------------------------------------------------------- reading

    def _ready(self) -> Store:
        if self.store is None or not self.store.ready:
            raise NotLoaded
        return self.store

    def get(self, name: str, params: str) -> str:
        fn = ROUTES.get(name)
        if fn is None:
            raise queries.BadRequest("Not found")
        p = json.loads(params)
        p.pop("_export", None)
        return _dump(fn(self._ready(), p))

    def set_topic(self, user: str, topic: str) -> None:
        self._ready().set_topic(user, topic or None)

    def export(self, name: str, params: str) -> str:
        """A list as CSV text."""
        if name not in queries.EXPORTABLE:
            raise queries.BadRequest("Not found")
        rows = queries.ROUTES[name](self._ready(), {**json.loads(params), "_export": "1", "limit": "100000000", "offset": "0"})["rows"]
        out = io.StringIO()
        out.write("\ufeff")  # lets Excel recognise UTF-8
        if rows:
            cols = [c for c in rows[0] if c not in ("id", "ns", "s", "thread")]
            w = csv.writer(out)
            w.writerow(cols)
            for r in rows:
                w.writerow([_cell(c, r.get(c)) for c in cols])
        return _clean(out.getvalue())

    # ---------------------------------------------------------------- calls

    def call(self, op: str, *args: Any) -> list:
        """Run one method. Always answers [result, error message, whether the data is gone]."""
        try:
            return [getattr(self, op)(*args), None, False]
        except NotLoaded:
            return [None, "No export is open.", True]
        except (queries.BadRequest, Unreadable) as e:
            return [None, str(e), False]
        except MemoryError:
            return [None, "This browser tab ran out of memory. Close other tabs, or try on a computer with more memory.", False]
        except Exception:
            traceback.print_exc()  # shows up in the browser's console, to help find the cause
            return [None, "Something went wrong while reading that. The rest of the app still works.", False]


def _clean(text: str) -> str:
    """Half of an emoji (a lone surrogate) cannot leave Python as text."""
    return text.encode("utf-8", "replace").decode()


def _dump(data: object) -> str:
    return _clean(json.dumps(data, ensure_ascii=False, separators=(",", ":")))


def _cell(col: str, v: object) -> object:
    if v is None:
        return ""
    if col in ("ts", "first", "last", "since", "follower_ts", "following_ts") and isinstance(v, int):
        return time.strftime("%Y-%m-%d %H:%M:%S", time.localtime(v)) if v else ""
    if col == "ms" and isinstance(v, int):
        return time.strftime("%Y-%m-%d %H:%M:%S", time.localtime(v // 1000)) if v else ""
    if isinstance(v, (dict, list)):
        v = json.dumps(v, ensure_ascii=False)
    # Captions come from strangers: stop a spreadsheet from running one as a formula.
    if isinstance(v, str) and (v[:1] in ("\t", "\r", "\n") or v.lstrip()[:1] in tuple("=+-@＝＋－＠")):
        return "'" + v
    return v
