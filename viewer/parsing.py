"""Reading Meta's JSON: streaming, text repair and field extraction.

Meta changes the shape of its export often and ships several shapes at once:

* ``label_values``      - list of {label, value | timestamp_value | dict | vec}
* ``string_map_data``   - {label: {value, href, timestamp}}
* ``string_list_data``  - [{value, href, timestamp}] with the username in ``title``

Everything below turns any of those into one plain ``Record``.
"""
from __future__ import annotations

import json
import re
import unicodedata
from dataclasses import dataclass, field
from functools import lru_cache
from typing import Any, Iterable, Iterator

_DECODER = json.JSONDecoder()
_WS = re.compile(r"[ \t\r\n]*")
_USERNAME = re.compile(r"^[A-Za-z0-9._]{1,40}$")
_FIRST_KEY = re.compile(r'\s*\{\s*"([^"]*)"')
# Keys that mean "this whole object is one record" rather than "a list lives under this key".
_SINGLE_KEYS = {"participants", "messages", "timestamp", "media", "label_values", "title", "thread_path"}


# ---------------------------------------------------------------- text helpers

def fix_text(s: str) -> str:
    """Undo Meta's double encoding (UTF-8 bytes written out as Latin-1 characters)."""
    if s.isascii():
        return s
    try:
        return s.encode("latin-1").decode("utf-8")
    except (UnicodeEncodeError, UnicodeDecodeError):
        return s


def fix_tree(o: Any) -> Any:
    if isinstance(o, str):
        return fix_text(o)
    if isinstance(o, list):
        return [fix_tree(x) for x in o]
    if isinstance(o, dict):
        return {fix_text(k): fix_tree(v) for k, v in o.items()}
    return o


_MARKS = re.compile("[\u0300-\u036f\u1ab0-\u1aff\u1dc0-\u1dff\u20d0-\u20ff\ufe20-\ufe2f]+")


@lru_cache(maxsize=512)
def fold(s: str) -> str:
    """Lower-case and strip accents/fancy letterforms, so 'Căutare' matches 'cautare'."""
    if s.isascii():
        return s.lower()
    return _MARKS.sub("", unicodedata.normalize("NFKD", s)).casefold()


# ----------------------------------------------------------------- streaming

# A run of escaped Latin-1 characters, or an escaped backslash, which must never be split.
# Both start with one literal backslash, so the search can jump from one to the next.
_ESCAPED_RUN = re.compile(r"\\(?:\\|u00[89a-fA-F][0-9a-fA-F](?:\\u00[89a-fA-F][0-9a-fA-F])*)")


def _repair_run(m: re.Match) -> str:
    return _repair(m.group())


@lru_cache(maxsize=1 << 16)  # the same letters and emoji come back all the time
def _repair(run: str) -> str:
    if len(run) == 2:
        return run
    try:
        return bytes(int(run[k + 4 : k + 6], 16) for k in range(0, len(run), 6)).decode("utf-8")
    except UnicodeDecodeError:
        return run


def _decode_fixed(text: str, i: int) -> tuple[Any, int]:
    """Decode one value and repair its text. Repairing the JSON source is far faster than walking the result."""
    value, end = _DECODER.raw_decode(text, i)
    if not text[i:end].isascii():
        value = fix_tree(value)
    elif text.find("\\u00", i, end) != -1:
        value = json.loads(_ESCAPED_RUN.sub(_repair_run, text[i:end]), strict=False)
    return value, end


MAX_ENTRY = 1 << 28  # characters in one entry. Nothing real comes close; it stops a damaged file from filling the memory.


class _Reader:
    """A window that moves over a text of any length. Only the part being decoded is in memory."""

    def __init__(self, parts: Iterable[str]) -> None:
        self.parts = iter(parts)
        self.text = next(self.parts, "").removeprefix("\ufeff")
        self.at = 0
        self.passed = 0  # characters already dropped, for error messages

    def more(self) -> bool:
        """Drop what was read and at least double the rest, so a long entry is not tried again for every piece."""
        rest = self.text[self.at:]
        if len(rest) > MAX_ENTRY:
            raise ValueError("One entry in this file is too large to read.")
        new, n = [], 0
        for part in self.parts:
            new.append(part)
            n += len(part)
            if n > len(rest):
                break
        self.passed += self.at
        self.text, self.at = rest + "".join(new), 0
        return n > 0

    def peek(self) -> str:
        """The next character that is not a space, or nothing at the end."""
        while True:
            self.at = _WS.match(self.text, self.at).end()
            if self.at < len(self.text) or not self.more():
                return self.text[self.at : self.at + 1]

    def expect(self, *chars: str) -> str:
        c = self.peek()
        if c not in chars or not c:
            raise ValueError(f"Malformed JSON near character {self.passed + self.at}")
        self.at += 1
        return c

    def value(self) -> Any:
        self.peek()
        while True:
            try:
                value, end = _decode_fixed(self.text, self.at)
            except json.JSONDecodeError as exc:
                # An error far from the end of the window is a real one. Otherwise the entry may just continue.
                cut = exc.msg.startswith("Unterminated string") or len(self.text) - exc.pos < 200
                if cut and self.more():
                    continue
                raise ValueError(f"{exc.msg} near character {self.passed + exc.pos}") from None
            if end == len(self.text) and self.more():  # a number could continue
                continue
            self.at = end
            return value

    def items(self) -> Iterator[Any]:
        """The elements of an array, one at a time."""
        self.expect("[")
        if self.peek() == "]":
            self.at += 1
            return
        while True:
            yield self.value()
            if self.expect(",", "]") == "]":
                return

    def members(self) -> Iterator[tuple[str, Any, bool]]:
        """The members of an object as (key, value, False). An array gives (key, element, True) for each element."""
        self.expect("{")
        while self.peek() != "}":
            key = self.value()
            self.expect(":")
            if self.peek() == "[":
                for value in self.items():
                    yield key, value, True
            else:
                yield key, self.value(), False
            if self.expect(",", "}") == "}":
                return
        self.at += 1


def iter_records(parts: Iterable[str]) -> Iterator[Any]:
    """Yield every record of an export file, decoding only one at a time."""
    r = _Reader(parts)
    first = r.peek()
    if first == "[":
        yield from (value for value in r.items() if value is not None)
        return
    if first != "{":
        raise ValueError("Not a JSON object or array")
    m = _FIRST_KEY.match(r.text, r.at)
    while m is None and len(r.text) < 1000 and r.more():
        m = _FIRST_KEY.match(r.text, r.at)
    if m is None or m.group(1) in _SINGLE_KEYS:
        value = r.value()
        if value:
            yield value
        return
    # {"some_wrapper_key": [ ...records... ], ...}
    for key, value, listed in r.members():
        if value is not None or not listed:
            yield value if listed or isinstance(value, dict) else {key: value}


def iter_thread(parts: Iterable[str]) -> Iterator[tuple[str, Any]]:
    """Yield a chat file as ("messages", message) for every message and (key, value) for everything else."""
    name, items = "", []
    for key, value, listed in _Reader(parts).members():
        if items and (key != name or not listed):
            yield name, items
            items = []
        if listed and key != "messages":
            name = key
            items.append(value)
        else:
            yield key, value
    if items:
        yield name, items


# ---------------------------------------------------------------- extraction

@dataclass
class Record:
    ts: int = 0
    username: str = ""
    name: str = ""
    profile_url: str = ""
    url: str = ""
    text: str = ""
    title: str = ""
    brand: str = ""
    tags: list[str] = field(default_factory=list)
    fields: dict[str, Any] = field(default_factory=dict)
    times: dict[str, int] = field(default_factory=dict)
    media: list[dict] = field(default_factory=list)
    has_target: bool = False  # the record points at a concrete post


def as_ts(v: Any) -> int:
    """Seconds since epoch, or 0. Accepts seconds, milliseconds and microseconds."""
    try:
        n = int(v)
    except (TypeError, ValueError, OverflowError):
        return 0
    while n > 100_000_000_000:
        n //= 1000
    return n if n > 0 else 0


def username_from_url(url: str) -> str:
    m = re.match(r"https?://(?:www\.)?instagram\.com/(?:_u/|stories/)?([A-Za-z0-9._]+)/?", url or "")
    if m and m.group(1) not in {"p", "reel", "reels", "tv", "stories", "explore", "_u", "s", "share"}:
        return m.group(1)
    return ""


_IGNORED = re.compile(r"font size|colou?r$", re.I)


def _person(entries: list) -> dict[str, str]:
    out = {}
    values = []
    for e in entries:
        if isinstance(e, dict):
            v = e.get("value") or ""
            values.append(v)
            if e.get("label") in ("URL", "Name", "Username"):
                out[e["label"]] = v
    # Exports made in another language translate the labels but keep the order URL, Name, Username.
    if "Username" not in out and len(values) >= 3 and _USERNAME.match(str(values[2])):
        out = {"URL": values[0], "Name": values[1], "Username": values[2]}
    return out


def _walk_labels(items: list, rec: Record, depth: int = 0) -> None:
    for it in items:
        if not isinstance(it, dict):
            continue
        label = it.get("label") or it.get("title") or ""
        if "media" in it and isinstance(it["media"], list):
            rec.media.extend(m for m in it["media"] if isinstance(m, dict))
            continue
        if "timestamp_value" in it:
            t = as_ts(it["timestamp_value"])
            if t:
                rec.times.setdefault(label, t)
            continue
        if isinstance(it.get("vec"), list):
            vals = [v.get("value") for v in it["vec"] if isinstance(v, dict) and v.get("value")]
            if vals:
                rec.fields.setdefault(label, vals)
            continue
        if isinstance(it.get("dict"), list):
            inner = it["dict"]
            if not inner:
                continue
            groups = [g["dict"] for g in inner if isinstance(g, dict) and isinstance(g.get("dict"), list) and "label" not in g]
            if not groups:
                _walk_labels(inner, rec, depth + 1)
                continue
            if label == "Hashtags" or all(len(g) == 1 and "value" in g[0] for g in groups if g):
                rec.tags.extend(str(g[0]["value"]) for g in groups if g and g[0].get("value"))
                continue
            person = _person(groups[0])
            if label in ("Owner", "Author") or (person and label not in ("Brand partner", "Media")):
                if person.get("Username") and not rec.username:
                    rec.username = person["Username"]
                    rec.name = person.get("Name", "")
                    rec.profile_url = person.get("URL", "")
                continue
            if label == "Brand partner":
                rec.brand = rec.brand or person.get("Username", "")
                continue
            if label == "Media":
                rec.has_target = True
                for g in groups:
                    _walk_labels(g, rec, depth + 1)
                continue
            rec.fields.setdefault(label, [flat_dict(g) for g in groups[:500]])
            continue
        value = it.get("value")
        href = it.get("href")
        if value in (None, "") and not href:
            continue
        if href and "instagram.com" in href or label == "URL":
            rec.url = rec.url or href or value
        elif label == "Caption":
            rec.text = rec.text or value
        elif not _IGNORED.search(label):
            rec.fields.setdefault(label, value if value not in (None, "") else href)


def flat_dict(entries: list) -> dict[str, Any]:
    out: dict[str, Any] = {}
    for e in entries:
        if isinstance(e, dict):
            label = e.get("label") or e.get("title") or ""
            if "timestamp_value" in e:
                out[label] = {"ts": as_ts(e["timestamp_value"])}
            elif e.get("value") not in (None, ""):
                out[label] = e["value"]
    return out


def extract(raw: dict) -> Record:
    rec = Record()
    if not isinstance(raw, dict):
        return rec
    rec.ts = as_ts(raw.get("timestamp") or raw.get("creation_timestamp"))
    title = raw.get("title")
    rec.title = title if isinstance(title, str) else ""

    labels = raw.get("label_values")
    if isinstance(labels, list):
        # A bare {URL, Name, Username} record describes an account, not a post.
        flat = {e.get("label"): e.get("value") for e in labels if isinstance(e, dict)}
        if "Username" in flat or (
            len(labels) == 3 and all(isinstance(e, dict) and set(e) <= {"label", "value", "href"} for e in labels)
            and "URL" not in flat and _person(labels)
        ):
            p = _person(labels)
            rec.username, rec.name, rec.profile_url = p.get("Username", ""), p.get("Name", ""), p.get("URL", "")
            labels = [e for e in labels if e.get("label") not in ("URL", "Name", "Username")] if "Username" in flat else []
        _walk_labels(labels, rec)

    smd = raw.get("string_map_data")
    if isinstance(smd, dict):
        for label, cell in smd.items():
            if not isinstance(cell, dict):
                continue
            value, href, t = cell.get("value"), cell.get("href"), as_ts(cell.get("timestamp"))
            if t:
                rec.times.setdefault(label, t)
                rec.ts = rec.ts or t
            if href and not rec.url:
                rec.url = href
            if value in (None, ""):
                continue
            if label in ("Author", "Media Owner", "Media owner"):
                rec.username = rec.username or value
            elif label == "Comment":
                rec.text = value
            else:
                rec.fields.setdefault(label, value)

    sld = raw.get("string_list_data")
    if isinstance(sld, list):
        for cell in sld:
            if not isinstance(cell, dict):
                continue
            rec.ts = rec.ts or as_ts(cell.get("timestamp"))
            rec.url = rec.url or cell.get("href") or ""
            if cell.get("value"):
                rec.fields.setdefault("Value", cell["value"])

    if isinstance(raw.get("media"), list):
        rec.media.extend(m for m in raw["media"] if isinstance(m, dict))
    return rec


# ---------------------------------------------------- generic view of anything

def flatten(o: Any, prefix: str = "", out: list | None = None, limit: int = 400) -> list[list]:
    """Turn any record into [label, value, type] rows for display. type: text | time | url."""
    if out is None:
        out = []
    if len(out) >= limit:
        return out

    def add(label: str, v: Any, kind: str = "text") -> None:
        if v in (None, "", [], {}):
            return
        if isinstance(v, str) and v.startswith(("http://", "https://")):
            kind = "url"
        out.append([str(label or "Value"), v, kind])

    join = lambda label: f"{prefix} › {label}" if prefix and label else str(prefix or label)
    if isinstance(o, dict):
        if "label" in o or ("title" in o and "dict" in o and len(o) <= 3):
            label = join(o.get("label") or o.get("title") or "")
            if "timestamp_value" in o:
                t = as_ts(o["timestamp_value"])
                add(label, t or None, "time")
            for k in ("dict", "vec", "media"):
                if o.get(k):
                    flatten(o[k], label, out, limit)
            add(label, o.get("value") or o.get("href"))
            return out
        for k, v in o.items():
            if k == "label_values":
                flatten(v, prefix, out, limit)
            elif k == "string_map_data" and isinstance(v, dict):
                for label, cell in v.items():
                    if isinstance(cell, dict):
                        add(join(label), cell.get("value"))
                        add(join(label), cell.get("href"))
                        add(join(label), as_ts(cell.get("timestamp")) or None, "time")
            elif k == "string_list_data":
                flatten(v, prefix, out, limit)
            elif re.search(r"timestamp(_ms)?$", k) and isinstance(v, (int, float)):
                add(join("Time" if k == "timestamp" else k.replace("_", " ")), as_ts(v) or None, "time")
            elif isinstance(v, (dict, list)):
                flatten(v, join("" if k in ("dict", "vec") else k.replace("_", " ")), out, limit)
            else:
                add(join("" if k == "value" else k.replace("_", " ")), v)
    elif isinstance(o, list):
        for v in o:
            flatten(v, prefix, out, limit)
    else:
        add(prefix, o)
    return out
