"""Read-only questions the interface can ask. Every list is paged; nothing returns unbounded data."""
from __future__ import annotations

import json
import re
import zlib
from collections import Counter
from itertools import islice
from typing import Any, Iterator

from .parsing import flatten, fold
from .store import Store

MAX_PAGE = 200


class BadRequest(ValueError):
    pass


def _int(p: dict, key: str, default: int = 0) -> int:
    try:
        return int(p.get(key) or default)
    except ValueError as exc:
        raise BadRequest(f"{key} must be a number") from exc


def _page(p: dict) -> tuple[int, int]:
    cap = 100_000_000 if p.get("_export") else MAX_PAGE
    return max(1, min(_int(p, "limit", 50), cap)), max(0, _int(p, "offset"))


def _like(q: str) -> str:
    return "%" + re.sub(r"([\\%_])", r"\\\1", fold(q.strip())) + "%"


def _order(p: dict, allowed: dict[str, str], default: str) -> str:
    col = allowed.get(p.get("sort", ""), allowed[default])
    direction = "ASC" if p.get("dir") == "asc" else "DESC"
    return f"{col} {direction} NULLS LAST"


def _loads(rows: list[dict], *cols: str) -> list[dict]:
    for r in rows:
        for c in cols:
            if r.get(c):
                r[c] = json.loads(r[c])
    return rows


# --------------------------------------------------------------------- time

# A local time (seconds) in SQL -> the period it belongs to. These say when something happened ...
PERIODS = {
    "day": "strftime('%Y-%m-%d', {t}, 'unixepoch')",
    "week": "strftime('%Y-%m-%d', {t}-(({t}/86400+3)%7)*86400, 'unixepoch')",  # its Monday
    "month": "strftime('%Y-%m', {t}, 'unixepoch')",
    "quarter": "strftime('%Y', {t}, 'unixepoch')||'-Q'||((strftime('%m', {t}, 'unixepoch')+2)/3)",
    "year": "strftime('%Y', {t}, 'unixepoch')",
}
# ... and these at which point of a day, week or year. Monday is 0.
CYCLES = {
    "hour": "{t}/3600%24",
    "weekday": "({t}/86400+3)%7",
    "monthday": "CAST(strftime('%d', {t}, 'unixepoch') AS INT)",
    "yearmonth": "CAST(strftime('%m', {t}, 'unixepoch') AS INT)",
}
# How old a post was when the user liked, saved or saw it.
AGES = ("Within an hour", "Within a day", "Within a week", "Within a month", "Within a year", "Older than a year")
AGE = "CASE WHEN e.ts-e.posted<3600 THEN 0 WHEN e.ts-e.posted<86400 THEN 1 WHEN e.ts-e.posted<604800 THEN 2 WHEN e.ts-e.posted<2629746 THEN 3 WHEN e.ts-e.posted<31556952 THEN 4 ELSE 5 END"


def _real(s: Store, lt: int) -> int:
    """A local time as a real timestamp."""
    return 2 * lt - s.local(lt) if lt else 0


def _when(p: dict, t: str, w: list[str], a: list) -> None:
    """The filters every dated list has: from, to, weekday and hour."""
    for key, test in (("from", f"{t}>=?"), ("to", f"{t}<?")):
        if p.get(key):
            w.append(test)
            a.append(_int(p, key))
    for key, name in (("wd", "weekday"), ("hr", "hour")):
        if p.get(key, "") != "":
            w.append(f"{t}>0 AND {CYCLES[name].format(t=t)}=?")
            a.append(_int(p, key))


# ------------------------------------------------------------------- events

def _event_where(p: dict) -> tuple[str, list]:
    w, a = [], []
    if kinds := [k for k in p.get("kind", "").split(",") if k]:
        w.append(f"e.kind IN ({','.join('?' * len(kinds))})")
        a += kinds
    if p.get("user"):
        w.append("e.acc=(SELECT id FROM account WHERE username=?)")
        a.append(p["user"].lower())
    if p.get("topic"):
        w.append("e.topic IS NULL" if p["topic"] == "-" else "e.topic=?")
        a += [] if p["topic"] == "-" else [p["topic"]]
    if p.get("tag"):
        w.append("e.id IN (SELECT event FROM event_tag WHERE tag=(SELECT id FROM tag WHERE name=?))")
        a.append(p["tag"].lower())
    if p.get("ptype"):
        w.append("COALESCE(e.ptype, 'other')=?")
        a.append(p["ptype"])
    if p.get("title"):
        w.append("e.title=?")
        a.append(p["title"])
    _when(p, "e.lt", w, a)
    if p.get("age", "") != "":
        w.append(f"e.posted IS NOT NULL AND {AGE}=?")
        a.append(_int(p, "age"))
    if p.get("rel") in _REL_FILTER:
        w.append(f"e.acc IN (SELECT id FROM account a WHERE {_REL_FILTER[p['rel']]})")
    if p.get("q", "").strip():
        q = _like(p["q"])
        w.append(
            "(COALESCE(e.s, e.text, '') LIKE ? ESCAPE '\\' OR e.title LIKE ? ESCAPE '\\' OR e.extra LIKE ? ESCAPE '\\' OR e.acc IN "
            "(SELECT id FROM account WHERE username LIKE ? ESCAPE '\\' OR COALESCE(ns, name) LIKE ? ESCAPE '\\'))"
        )
        a += [q] * 5
    return " AND ".join(w) or "1", a


_REL_FILTER = {
    "following": "a.following=1", "not_following": "a.following=0", "follower": "a.follower=1",
    "mutual": "a.following=1 AND a.follower=1", "stranger": "a.following=0 AND a.follower=0",
    "only_following": "a.following=1 AND a.follower=0", "only_follower": "a.following=0 AND a.follower=1",
}


RELATION = "CASE WHEN a.following AND a.follower THEN 'mutual' WHEN a.following THEN 'following' WHEN a.follower THEN 'follower' ELSE 'stranger' END"


def event_rows(s: Store, where: str, args: list, order: str, limit: int, offset: int = 0, tags: bool = True) -> list[dict]:
    rows = s.rows(
        f"SELECT e.id, e.kind, e.ts, e.posted, e.url, e.ptype, e.title, e.text, e.extra, e.topic, a.username, a.name, a.following, a.follower "
        f"FROM event e LEFT JOIN account a ON a.id=e.acc WHERE {where} ORDER BY {order} LIMIT ? OFFSET ?", [*args, limit, offset])
    if rows and tags:
        ids = [r["id"] for r in rows]
        found: dict[int, list[str]] = {}
        for t in s.rows(f"SELECT et.event, t.name FROM event_tag et JOIN tag t ON t.id=et.tag WHERE et.event IN ({','.join('?' * len(ids))})", ids):
            found.setdefault(t["event"], []).append(t["name"])
        for r in rows:
            r["tags"] = found.get(r["id"], [])
    return _loads(rows, "extra")


def events(s: Store, p: dict) -> dict:
    where, args = _event_where(p)
    limit, offset = _page(p)
    order = _order(p, {"ts": "e.ts", "username": "a.username", "title": "e.title", "topic": "e.topic", "kind": "e.kind"}, "ts")
    rows = event_rows(s, where, args, f"{order}, e.id DESC", limit, offset, tags=not p.get("_export"))
    return {"rows": rows, "total": s.one(f"SELECT COUNT(*) FROM event e WHERE {where}", args)}


_GROUPS = {
    "account": ("a.username", "JOIN account a ON a.id=e.acc", "a.username AS key, a.name, a.topic, a.following, a.follower"),
    "topic": ("COALESCE(e.topic, '-')", "", "COALESCE(e.topic, '-') AS key, COUNT(DISTINCT e.acc) AS accounts"),
    "tag": ("t.name", "JOIN event_tag et ON et.event=e.id JOIN tag t ON t.id=et.tag", "t.name AS key, COUNT(DISTINCT e.acc) AS accounts"),
    "ptype": ("COALESCE(e.ptype, 'other')", "", "COALESCE(e.ptype, 'other') AS key, COUNT(DISTINCT e.acc) AS accounts"),
    "kind": ("e.kind", "", "e.kind AS key, COUNT(DISTINCT e.acc) AS accounts"),
    "title": ("e.title", "", "e.title AS key"),
    "rel": (RELATION, "JOIN account a ON a.id=e.acc", f"{RELATION} AS key, COUNT(DISTINCT e.acc) AS accounts"),
    "age": (AGE, "", f"{AGE} AS key, COUNT(DISTINCT e.acc) AS accounts"),
    **{k: (x.format(t="e.lt"), "", f"{x.format(t='e.lt')} AS key, COUNT(DISTINCT e.acc) AS accounts") for k, x in {**PERIODS, **CYCLES}.items()},
}


def group(s: Store, p: dict) -> dict:
    by = p.get("by", "account")
    if by not in _GROUPS:
        raise BadRequest("Unknown grouping")
    key, join, cols = _GROUPS[by]
    where, args = _event_where(p)
    if by == "title":
        where += " AND e.title IS NOT NULL"
    if by in PERIODS or by in CYCLES:
        where += " AND e.ts>0"
    if by == "age":
        where += " AND e.posted IS NOT NULL"
    limit, offset = _page(p)
    order = _order(p, {"count": "n", "key": "key", "first": "first", "last": "last"}, "count")
    rows = s.rows(
        f"SELECT {cols}, COUNT(*) AS n, MIN(NULLIF(e.ts,0)) AS first, MAX(e.ts) AS last FROM event e {join} WHERE {where} "
        f"GROUP BY {key} ORDER BY {order}, key LIMIT ? OFFSET ?",
        [*args, limit, offset],
    )
    total = s.one(f"SELECT COUNT(DISTINCT {key}) FROM event e {join} WHERE {where}", args)
    return {"rows": rows, "total": total, "sum": s.one(f"SELECT COUNT(*) FROM event e WHERE {where}", args)}


# ------------------------------------------------------------------- people

_PEOPLE = {
    "not_back": "a.following=1 AND a.follower=0",
    "fans": "a.following=0 AND a.follower=1",
    "mutual": "a.following=1 AND a.follower=1",
    "following": "a.following=1",
    "followers": "a.follower=1",
    "silent": "a.following=1 AND a.engaged=0",
    "liked_strangers": "a.following=0 AND a.likes+a.story_likes+a.comments+a.saves>=3",
}


def people_counts(s: Store, p: dict) -> dict:
    def make() -> dict:
        out = {k: s.one(f"SELECT COUNT(*) FROM account a WHERE {w}") for k, w in _PEOPLE.items()}
        for r in s.rows("SELECT rel, COUNT(*) n FROM rel GROUP BY rel"):
            out.setdefault("rel:" + r["rel"], r["n"])
        out["all"] = s.one("SELECT COUNT(*) FROM account")
        return out

    return s.cached("people_counts", make)


_CONTACT = {"none": "a.engaged=0", "little": "a.engaged BETWEEN 1 AND 5", "some": "a.engaged BETWEEN 6 AND 20", "often": "a.engaged BETWEEN 21 AND 100", "most": "a.engaged>100", "any": "a.engaged>0"}


def people(s: Store, p: dict) -> dict:
    lst = p.get("list", "not_back")
    join, since, args = "", "COALESCE(a.following_ts, a.follower_ts)", []
    if lst.startswith("rel:"):
        join, since = "JOIN rel r ON r.acc=a.id AND r.rel=?", "r.ts"
        args.append(lst[4:])
        where = "1"
    elif lst == "all":
        where = "1"
    elif lst in _PEOPLE:
        where = _PEOPLE[lst]
        if lst in ("fans", "followers"):
            since = "a.follower_ts"
    else:
        raise BadRequest("Unknown list")
    if p.get("topic"):
        where += " AND a.topic IS NULL" if p["topic"] == "-" else " AND a.topic=?"
        args += [] if p["topic"] == "-" else [p["topic"]]
    if p.get("rel") in _REL_FILTER:
        where += f" AND {_REL_FILTER[p['rel']]}"
    if p.get("contact") in _CONTACT:
        where += f" AND {_CONTACT[p['contact']]}"
    if p.get("from") or p.get("to"):
        where += f" AND {since}>=? AND {since}<?"
        args += [_real(s, _int(p, "from")), _real(s, _int(p, "to")) or 1 << 40]
    if p.get("q", "").strip():
        where += " AND (a.username LIKE ? ESCAPE '\\' OR COALESCE(a.ns, a.name) LIKE ? ESCAPE '\\')"
        args += [_like(p["q"])] * 2
    limit, offset = _page(p)
    cols = ("likes", "story_likes", "comment_likes", "comments", "saves", "views", "messages", "shares", "hidden", "engaged", "last", "first", "username", "name", "topic", "ads")
    order = _order(p, {**{c: f"a.{c}" for c in cols}, "since": "since"}, "since")
    rows = s.rows(
        f"SELECT a.*, {since} AS since FROM account a {join} WHERE {where} ORDER BY {order}, a.username LIMIT ? OFFSET ?", [*args, limit, offset]
    )
    return {"rows": rows, "total": s.one(f"SELECT COUNT(*) FROM account a {join} WHERE {where}", args)}


def account(s: Store, p: dict) -> dict:
    rows = s.rows("SELECT * FROM account WHERE username=?", (p.get("user", "").lower(),))
    if not rows:
        raise BadRequest("That account is not in the export")
    a = rows[0]
    a["rels"] = s.rows("SELECT rel, ts FROM rel WHERE acc=?", (a["id"],))
    a["threads"] = s.rows("SELECT id, title, count, last FROM thread WHERE acc=? ORDER BY count DESC", (a["id"],))
    a["kinds"] = s.rows("SELECT kind, COUNT(*) n, MAX(ts) last FROM event WHERE acc=? GROUP BY kind ORDER BY n DESC", (a["id"],))
    a["tags"] = s.rows("SELECT t.name AS key, COUNT(*) n FROM event e JOIN event_tag et ON et.event=e.id JOIN tag t ON t.id=et.tag WHERE e.acc=? GROUP BY t.id ORDER BY n DESC LIMIT 15", (a["id"],))
    a["shared_by"] = s.rows(
        "SELECT p.name AS key, COUNT(*) n FROM message m JOIN person p ON p.id=m.person WHERE m.owner=? COLLATE NOCASE GROUP BY 1 ORDER BY n DESC LIMIT 10", (a["username"],))
    return a


# ----------------------------------------------------------------- overview

def overview(s: Store, p: dict) -> dict:
    """Totals for the Likes page and the file list."""

    def make() -> dict:
        kinds = {r["kind"]: r["n"] for r in s.rows("SELECT kind, COUNT(*) n FROM event GROUP BY kind")}
        return {
            "kinds": kinds, "total_likes": kinds.get("like", 0), "media": s.info.get("media"),
            "liked_accounts": s.one("SELECT COUNT(*) FROM account WHERE likes>0"),
            "liked_not_followed": s.one("SELECT SUM(likes) FROM account WHERE following=0") or 0,
            "files": s.rows("SELECT section, COUNT(*) files, SUM(size) size FROM file GROUP BY section ORDER BY SUM(size) DESC"),
        }

    return s.cached("overview", make)


# ----------------------------------------------------------------- messages

def threads(s: Store, p: dict) -> dict:
    where, args = "t.count>0", []
    if p.get("folder"):
        where += " AND t.folder=?"
        args.append(p["folder"])
    if p.get("size") == "direct":
        where += " AND t.size<=2"
    elif p.get("size") == "group":
        where += " AND t.size>2"
    if p.get("q", "").strip():
        where += " AND COALESCE(t.ns, t.title) LIKE ? ESCAPE '\\'"
        args.append(_like(p["q"]))
    limit, offset = _page(p)
    order = _order(p, {"count": "t.count", "last": "t.last", "first": "t.first", "title": "t.title", "sent": "t.sent", "size": "t.size", "share": "t.sent*1.0/t.count"}, "count")
    rows = s.rows(
        f"SELECT t.id, t.title, t.folder, t.size, t.count, t.sent, t.first, t.last, a.username FROM thread t LEFT JOIN account a ON a.id=t.acc WHERE {where} ORDER BY {order} LIMIT ? OFFSET ?",
        [*args, limit, offset])
    return {"rows": rows, "total": s.one(f"SELECT COUNT(*) FROM thread t WHERE {where}", args)}


def _message_where(s: Store, p: dict) -> tuple[str, list]:
    w, a = [], []
    if p.get("thread"):
        w.append("m.thread=?")
        a.append(_int(p, "thread"))
    if kinds := [k for k in p.get("mkind", "").split(",") if k]:
        w.append(f"m.kind IN ({','.join('?' * len(kinds))})")
        a += kinds
    if p.get("owner"):
        w.append("m.owner=? COLLATE NOCASE")
        a.append(p["owner"])
    if p.get("side") in ("me", "them"):
        w.append(f"m.person{'=' if p['side'] == 'me' else '!='}?")
        a.append(s.info.get("me") or 0)
    if p.get("sender"):
        w.append("m.person=?")
        a.append(_int(p, "sender"))
    if p.get("size") in ("direct", "group"):
        w.append(f"m.thread IN (SELECT id FROM thread WHERE size{'<=' if p['size'] == 'direct' else '>'}2)")
    _when(p, "m.lt", w, a)
    if p.get("q", "").strip():
        w.append("COALESCE(m.s, COALESCE(m.text,'')||' '||COALESCE(m.caption,'')) LIKE ? ESCAPE '\\'")
        a.append(_like(p["q"]))
    # "Reacted to your message" notices are shown while reading a conversation, but never counted as messages.
    if not kinds and w != ["m.thread=?"]:
        w.append("m.kind!='reaction'")
    return " AND ".join(w) or "1", a


def messages(s: Store, p: dict) -> dict:
    where, args = _message_where(s, p)
    limit, offset = _page(p)
    order = _order(p, {"ts": "m.ms"}, "ts")
    if p.get("around"):
        # Page containing one message, so search results can be opened in context.
        mid = _int(p, "around")
        ms = s.one("SELECT ms FROM message WHERE id=?", (mid,)) or 0
        before = s.one(f"SELECT COUNT(*) FROM message m WHERE {where} AND m.ms>?", [*args, ms])
        offset = max(0, before - limit // 2)
    rows = s.rows(
        f"SELECT m.id, m.thread, m.ms, m.kind, m.text, m.link, m.owner, m.caption, m.secs, m.media, p.name AS sender, m.person=? AS mine, t.title AS thread_title "
        f"FROM message m JOIN person p ON p.id=m.person JOIN thread t ON t.id=m.thread WHERE {where} ORDER BY {order}, m.id LIMIT ? OFFSET ?",
        [s.info.get("me") or 0, *args, limit, offset])
    if rows and not p.get("_export"):
        ids = [r["id"] for r in rows]
        by: dict[int, list] = {}
        for r in s.rows(f"SELECT r.message, r.emoji, p.name FROM reaction r JOIN person p ON p.id=r.person WHERE r.message IN ({','.join('?' * len(ids))})", ids):
            by.setdefault(r["message"], []).append([r["emoji"], r["name"]])
        for r in rows:
            r["reactions"] = by.get(r["id"], [])
    return {"rows": _loads(rows, "media"), "total": s.one(f"SELECT COUNT(*) FROM message m WHERE {where}", args), "offset": offset}


_EMOJI = re.compile("[\U0001F300-\U0001FAFF\u2600-\u27BF\u2B50\u2764](?:\uFE0F|[\U0001F3FB-\U0001F3FF]|\u200D[\U0001F300-\U0001FAFF\u2600-\u27BF]\uFE0F?)*")
_WORD = re.compile(r"[^\W\d_]{3,}")
_STOP = set(
    "the and you that for are but not with this have was just what your can its it's from they get got out all one like how don dont will "
    "about there when she him her his then too than our who why did had has were been would them also more some because i'm "
    "nu da si să sa am ai are ca că ce de la in în pe cu un una din mai dar ma mă te se o eu tu el ea noi voi ei imi îmi iti îți "
    "asta aia sunt este esti ești era fi fie cum cand când daca dacă unde doar sau iar nici tot toate aici acolo acum pentru fara fără "
    "care cine prea foarte bine decat decât lui lor avea avem aveti atunci deci spre pana până nimic ceva cineva oricum vreau stiu știu "
    "https http www com instagram reel stai gen dupa după mie tie ție asa așa".split())


def newest_texts(s: Store, where: str = "1", args: Any = ()) -> Iterator[tuple[int, int, str]]:
    """(person, local time, text) of the newest messages. This many are plenty for counting words, and it takes a few seconds at most."""
    left = 20_000_000  # characters
    for person, lt, text in s.db.execute(f"SELECT m.person, m.lt, m.text FROM message m WHERE {where} AND m.kind='text' ORDER BY m.id DESC LIMIT 300000", args):
        yield person, lt, text
        left -= len(text)
        if left < 0:
            return


def thread(s: Store, p: dict) -> dict:
    """Name, dates and size of one conversation."""
    rows = s.rows("SELECT t.*, a.username FROM thread t LEFT JOIN account a ON a.id=t.acc WHERE t.id=?", (_int(p, "thread"),))
    if not rows:
        raise BadRequest("Unknown conversation")
    return _loads(rows, "members")[0]


def thread_stats(s: Store, p: dict) -> dict:
    tid = _int(p, "thread")
    where, args = ("m.thread=?", [tid]) if tid else ("1", [])
    me = s.info.get("me") or 0

    def make() -> dict:
        real = where + " AND m.kind!='reaction'"
        out: dict[str, Any] = {
            "senders": s.rows(f"SELECT p.name AS key, m.person={int(me)} AS mine, COUNT(*) n FROM message m JOIN person p ON p.id=m.person WHERE {real} GROUP BY m.person ORDER BY n DESC LIMIT 30", args),
            "kinds": s.rows(f"SELECT m.kind AS key, COUNT(*) n FROM message m WHERE {real} GROUP BY 1 ORDER BY n DESC", args),
            "owners": s.rows(f"SELECT m.owner AS key, COUNT(*) n FROM message m WHERE {real} AND m.owner IS NOT NULL GROUP BY lower(m.owner) ORDER BY n DESC LIMIT 15", args),
            "reactions": s.rows(f"SELECT r.emoji AS key, COUNT(*) n FROM reaction r JOIN message m ON m.id=r.message WHERE {where} GROUP BY 1 ORDER BY n DESC LIMIT 12", args),
            "secs": s.one(f"SELECT SUM(m.secs) FROM message m WHERE {where}", args) or 0,
            "total": s.one(f"SELECT COUNT(*) FROM message m WHERE {real}", args),
            "sent": s.one(f"SELECT COUNT(*) FROM message m WHERE {real} AND m.person=?", [*args, me]),
        }
        words: Counter = Counter()
        emoji: Counter = Counter()
        for *_, text in newest_texts(s, where, args):
            words.update(w for w in _WORD.findall(text.lower()) if w not in _STOP)
            if not text.isascii():
                emoji.update(_EMOJI.findall(text))
        out["words"] = [{"key": k, "n": n} for k, n in words.most_common(40)]
        out["emoji"] = [{"key": k, "n": n} for k, n in emoji.most_common(24)]
        if not tid:
            out["threads"] = s.rows("SELECT id, title AS key, count AS n FROM thread WHERE count>0 ORDER BY count DESC LIMIT 12")
        return out

    return s.cached(("thread_stats", tid), make)


# ------------------------------------------------------- content, security ...

def my_media(s: Store, p: dict) -> dict:
    where, args = "1", []
    if p.get("mkind"):
        where += " AND kind=?"
        args.append(p["mkind"])
    if p.get("from") or p.get("to"):
        where += " AND lt>=? AND lt<?"
        args += [_int(p, "from"), _int(p, "to") or 1 << 40]
    limit, offset = _page(p)
    stat = lambda k: f"CAST(REPLACE(json_extract(insights, '$.\"{k}\"'), ',', '') AS INT)"
    order = _order(p, {"ts": "ts", "likes": "COALESCE(likes, " + stat("Likes") + ")", "reach": stat("Accounts reached"), "impressions": stat("Impressions"), "replies": stat("Replies"), "visits": stat("Profile visits"), "shares": stat("Shares"), "kind": "kind"}, "ts")
    rows = s.rows(f"SELECT * FROM media WHERE {where} ORDER BY {order}, uri LIMIT ? OFFSET ?", [*args, limit, offset])
    return {
        "rows": _loads(rows, "insights"), "total": s.one(f"SELECT COUNT(*) FROM media WHERE {where}", args),
        "kinds": s.rows("SELECT kind AS key, COUNT(*) n FROM media GROUP BY 1 ORDER BY n DESC"),
        "stats": s.rows(f"SELECT kind, COUNT(*) n, MIN(NULLIF(ts,0)) first, MAX(ts) last, {', '.join(f'median({stat(k)}) {name}, MAX({stat(k)}) {name}_max' for name, k in (('reach', 'Accounts reached'), ('impressions', 'Impressions')))}, "
                        f"SUM({stat('Replies')}) replies, SUM({stat('Profile visits')}) visits, SUM({stat('Shares')}) shares, SUM(COALESCE(likes, {stat('Likes')})) likes FROM media GROUP BY 1 ORDER BY 2 DESC"),
    }


# Model codes as phones report them -> names people know.
_SAMSUNG = {
    "S938": "Galaxy S25 Ultra", "S936": "Galaxy S25+", "S931": "Galaxy S25", "S928": "Galaxy S24 Ultra", "S926": "Galaxy S24+", "S921": "Galaxy S24", "S918": "Galaxy S23 Ultra", "S916": "Galaxy S23+",
    "S911": "Galaxy S23", "S908": "Galaxy S22 Ultra", "S906": "Galaxy S22+", "S901": "Galaxy S22", "G998": "Galaxy S21 Ultra", "G996": "Galaxy S21+", "G991": "Galaxy S21", "G990": "Galaxy S21 FE", "G780": "Galaxy S20 FE",
    "G781": "Galaxy S20 FE", "G988": "Galaxy S20 Ultra", "G985": "Galaxy S20+", "G986": "Galaxy S20+", "G980": "Galaxy S20", "G981": "Galaxy S20", "G975": "Galaxy S10+", "G973": "Galaxy S10", "G970": "Galaxy S10e",
    "G965": "Galaxy S9+", "G960": "Galaxy S9", "G955": "Galaxy S8+", "G950": "Galaxy S8", "G935": "Galaxy S7 edge", "G930": "Galaxy S7", "G925": "Galaxy S6 edge", "G920": "Galaxy S6", "A556": "Galaxy A55", "A546": "Galaxy A54",
    "A536": "Galaxy A53", "A528": "Galaxy A52s", "A526": "Galaxy A52", "A525": "Galaxy A52", "A515": "Galaxy A51", "A505": "Galaxy A50", "A715": "Galaxy A71", "A705": "Galaxy A70", "A405": "Galaxy A40", "A415": "Galaxy A41",
    "A217": "Galaxy A21s", "A125": "Galaxy A12", "A105": "Galaxy A10", "A520": "Galaxy A5 (2017)", "A510": "Galaxy A5 (2016)", "J530": "Galaxy J5 (2017)", "J510": "Galaxy J5 (2016)", "J500": "Galaxy J5",
}
_IPHONE = dict(x.split("=") for x in (
    "8,1=6s|8,2=6s Plus|8,4=SE|9,1=7|9,3=7|9,2=7 Plus|9,4=7 Plus|10,1=8|10,4=8|10,2=8 Plus|10,5=8 Plus|10,3=X|10,6=X|11,8=XR|11,2=XS|11,4=XS Max|11,6=XS Max|12,1=11|12,3=11 Pro|12,5=11 Pro Max|12,8=SE (2020)|"
    "13,1=12 mini|13,2=12|13,3=12 Pro|13,4=12 Pro Max|14,4=13 mini|14,5=13|14,2=13 Pro|14,3=13 Pro Max|14,6=SE (2022)|14,7=14|14,8=14 Plus|15,2=14 Pro|15,3=14 Pro Max|15,4=15|15,5=15 Plus|16,1=15 Pro|16,2=15 Pro Max|"
    "17,1=16 Pro|17,2=16 Pro Max|17,3=16|17,4=16 Plus").split("|"))


def device_name(raw: str) -> str:
    if m := re.search(r"SM-([A-Z]\d{3})", raw):
        return f"Samsung {_SAMSUNG[m[1]]}" if m[1] in _SAMSUNG else f"Samsung {m[0]}"
    if m := re.match(r"iPhone(\d+,\d+)$", raw):
        return f"iPhone {_IPHONE[m[1]]}" if m[1] in _IPHONE else raw
    return raw


def _device(ua: str) -> str:
    if ua.startswith("C++/"):
        return "Meta’s own servers"
    if "Instagram" in ua and (m := re.search(r"Android \([^;]*;[^;]*;[^;]*;\s*([^;]+);\s*([^;]+);", ua)):
        brand, model = m[1].split("/")[0].strip(), m[2].strip()
        return model if "Build" in brand else f"{brand} {model}"
    if m := re.search(r"\((iPhone|iPad)[\d,]*", ua):
        return m[0][1:]
    browser = next((n for k, n in (("Edg/", "Edge"), ("OPR/", "Opera"), ("Firefox/", "Firefox"), ("Chrome/", "Chrome"), ("Safari/", "Safari")) if k in ua), "")
    system = next((n for k, n in (("iPhone", "iPhone"), ("Android", "Android"), ("Windows", "Windows"), ("Mac OS", "Mac"), ("Linux", "Linux")) if k in ua), "")
    return " on ".join(x for x in (browser, system) if x) or "Unknown device"


def security(s: Store, p: dict) -> dict:
    def make() -> dict:
        rows = _loads(s.rows("SELECT ts, kind, title, extra FROM event WHERE kind IN ('login','logout','account_event') ORDER BY ts DESC"), "extra")
        if any(r["kind"] == "account_event" and r["title"].lower() in ("log in", "login") for r in rows):
            rows = [r for r in rows if r["kind"] == "account_event"]  # the richer file repeats the plain login list
        groups: dict[str, dict[str, dict]] = {"device": {}, "ip": {}, "place": {}}
        events_ = []
        for r in rows:
            x = r.get("extra") or {}
            low = {k.lower(): v for k, v in x.items() if isinstance(v, str)}
            ua = low.get("user agent", "")
            model = _device(ua) if ua else ""
            item = {
                "ts": r["ts"], "type": r["title"] or {"login": "Log in", "logout": "Log out"}.get(r["kind"], ""), "device": device_name(model), "model": model if model != device_name(model) else "",
                "ip": low.get("ip address", ""), "place": low.get("location", ""),
                "detail": " → ".join("picture file" if v.lstrip('"').startswith("{") else v for v in (low.get("previous value"), low.get("new value")) if v) or low.get("email type", ""),
            }
            events_.append(item)
            for g, acc in groups.items():
                if item[g]:
                    e = acc.setdefault(item[g], {"key": item[g], "n": 0, "first": r["ts"], "last": r["ts"]})
                    e["n"] += 1
                    e["first"] = min(e["first"], r["ts"])
                    e["last"] = max(e["last"], r["ts"])
        return {"events": events_, **{g: sorted(v.values(), key=lambda e: -e["last"])[:200] for g, v in groups.items()}}

    data = s.cached("security", make)
    limit, offset = _page(p)
    q, kind = fold(p.get("q", "").strip()), p.get("type", "")
    lo, hi = _real(s, _int(p, "from")), _real(s, _int(p, "to")) or 1 << 40
    ev = [e for e in data["events"] if lo <= e["ts"] < hi and (not kind or e["type"] == kind) and (not q or q in fold(" ".join(str(v) for v in e.values())))]
    if p.get("dir") == "asc":
        ev = ev[::-1]
    return {**data, "events": None, "rows": ev[offset : offset + limit], "total": len(ev), "types": Counter(e["type"] for e in data["events"]).most_common()}


def facts(s: Store, p: dict) -> dict:
    """Small settings-style files, shown as label/value cards."""
    prefixes = [x for x in p.get("prefix", "").split(",") if x]
    out = []
    for f in s.rows("SELECT id, path, records FROM file WHERE size<200000 AND error IS NULL ORDER BY path"):
        if any(f["path"].startswith(x) or f["path"].rsplit("/", 1)[-1].startswith(x) for x in prefixes):
            recs = [flatten(r) for r in islice(s.raw_records(f["id"]), 60)]
            out.append({"path": f["path"], "records": [r for r in recs if r], "total": f["records"]})
    return {"files": out}


def insights(s: Store, p: dict) -> dict:
    out = {}
    for f in s.rows("SELECT id, path FROM file WHERE path LIKE '%insights/%'"):
        name = f["path"].rsplit("/", 1)[-1][:-5]
        if name in ("audience_insights", "content_interactions", "profiles_reached"):
            for r in islice(s.raw_records(f["id"]), 1):
                out[name] = [x[:2] for x in flatten(r) if x[2] == "text"]
    return out


def contacts(s: Store, p: dict) -> dict:
    """Address book entries. An entry is matched to an account when exactly one account has that name."""

    def make() -> list[dict]:
        names: dict[str, list[str]] = {}
        for r in s.rows("SELECT username, name FROM account WHERE name IS NOT NULL AND (follower OR following OR engaged)"):
            names.setdefault(" ".join(sorted(fold(r["name"]).split())), []).append(r["username"])
        rows = s.rows("SELECT * FROM contact")
        for r in rows:
            found = names.get(" ".join(sorted(fold(r["name"] or "").split())), [])
            r["type"] = "email" if "@" in (r["info"] or "") else "phone" if r["info"] else ""
            r["username"] = found[0] if len(found) == 1 and r["name"] else None
        return rows

    rows = s.cached("contacts", make)
    q, sort = fold(p.get("q", "").strip()), p.get("sort") if p.get("sort") in ("name", "info", "type", "username") else "name"
    hit = [r for r in rows if (not q or q in fold(f"{r['name']} {r['info']}")) and (not p.get("type") or r["type"] == p["type"]) and (not p.get("match") or bool(r["username"]) == (p["match"] == "yes"))]
    hit.sort(key=lambda r: (not r[sort], fold(r[sort] or "")), reverse=p.get("dir") == "desc")
    limit, offset = _page(p)
    phones = Counter(re.sub(r"[\s().-]", "", r["info"]) for r in rows if r["type"] == "phone")
    return {"rows": hit[offset:offset + limit], "total": len(hit), "all": len(rows), "emails": sum(r["type"] == "email" for r in rows), "phones": sum(phones.values()), "matched": sum(bool(r["username"]) for r in rows),
            "twice": sum(n - 1 for n in phones.values()), "nameless": sum(not r["name"] for r in rows)}


# ------------------------------------------------------------- raw & search

def files(s: Store, p: dict) -> dict:
    where, args = "1", []
    if p.get("q", "").strip():
        where, args = "path LIKE ? ESCAPE '\\'", [_like(p["q"])]
    limit, offset = _page(p)
    order = _order(p, {"path": "path", "size": "size", "records": "records"}, "size")
    return {"rows": s.rows(f"SELECT * FROM file WHERE {where} ORDER BY {order} LIMIT ? OFFSET ?", [*args, limit, offset]),
            "total": s.one(f"SELECT COUNT(*) FROM file WHERE {where}", args)}


VALUES = 400  # values of one entry shown at a time


def raw(s: Store, p: dict) -> dict:
    """The entries of one file, straight from the zip. rows: {n: number of the entry, values, more: whether it has more values}."""
    fid = _int(p, "file")
    info = s.rows("SELECT * FROM file WHERE id=?", (fid,))
    if not info:
        raise BadRequest("Unknown file")
    limit, offset = _page(p)
    skip = max(0, _int(p, "skip"))  # values of an entry that are already on screen
    q = fold(p.get("q", "").strip())

    def show(n: int, entry: Any) -> dict:
        values = flatten(entry, limit=skip + VALUES + 1)
        return {"n": n, "values": values[skip:skip + VALUES], "more": len(values) > skip + VALUES}

    if q:
        # Laying out an entry is slow, so first look whether the longest plain word is in it at all.
        # "value" and "time" are labels this app adds itself.
        word = max((w for w in re.findall(r"[^\W_]+", q) if w not in "value time"), key=len, default="")

        def match(entry: Any) -> bool:
            return word in fold(repr(entry)) and any(q in fold(f"{a} {b}") for a, b, _ in flatten(entry, limit=1 << 30))

        found = s.cached(("raw", fid, q), lambda: [n for n, entry in _entries(s, fid) if match(entry)])
        want = found[offset:offset + limit]
    else:
        want = range(offset, min(offset + limit, info[0]["entries"]))
    rows = [show(n, entry) for n, entry in islice(_entries(s, fid), want[-1] + 1) if n in want] if want else []
    return {"file": info[0], "rows": rows, "total": len(found) if q else info[0]["entries"]}


def _entries(s: Store, fid: int) -> Iterator[tuple[int, Any]]:
    """Numbered entries, up to where the file is damaged."""
    try:
        yield from enumerate(s.raw_records(fid))
    except (ValueError, RecursionError, zlib.error):
        return


def search(s: Store, p: dict) -> dict:
    q = p.get("q", "").strip()
    if len(q) < 2:
        return {"accounts": None, "events": None, "messages": None, "threads": None}
    base = {"q": q, "limit": "8"}
    out = {
        "accounts": people(s, {**base, "list": "all", "sort": "engaged"}),
        "events": events(s, base), "messages": messages(s, base), "threads": threads(s, base), "contacts": contacts(s, base),
        "tags": s.rows("SELECT t.name AS key, COUNT(*) n FROM tag t JOIN event_tag et ON et.tag=t.id WHERE t.name LIKE ? ESCAPE '\\' GROUP BY t.id ORDER BY n DESC LIMIT 12", (_like(q),)),
    }
    return out


ROUTES = {
    f.__name__: f
    for f in (events, group, people, people_counts, account, overview, threads, messages, thread, thread_stats,
              my_media, security, facts, insights, contacts, files, raw, search)
}
EXPORTABLE = {"events", "group", "people", "threads", "messages", "security", "contacts"}
