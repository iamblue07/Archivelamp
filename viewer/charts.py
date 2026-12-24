"""One question behind every chart: count or measure something, by one thing, optionally split by a second one.

SOURCES lists what can be asked. The page builds its menus from it, so a new entry here shows up there by itself.
"""
from __future__ import annotations

from dataclasses import dataclass
from datetime import date, timedelta
from typing import Any, Callable

from .insights import _EVENT_WORDS, MINE, _security_events
from .parsing import fold
from .queries import _REL_FILTER, AGE, AGES, CYCLES, PERIODS, RELATION, BadRequest, _event_where, _int, _message_where, _when
from .store import Store

OTHER = "\x01"  # everything outside the largest groups of a split
ENOUGH = 20  # records a group needs to be ranked by an average
MAX_BARS, MAX_SERIES = 200, 60
PAUSE = 1800  # seconds without activity that end a session


@dataclass
class Dim:
    """Something to group by. key and name are SQL; named says how the page shows a key (a name, a date, a code it has words for)."""
    label: str
    key: str
    name: str = ""
    join: str = ""
    where: str = ""
    shown: str = "name"
    order: bool = False  # keys have an order of their own


@dataclass
class Measure:
    label: str
    sql: str
    unit: str = ""  # "%" , "min", "s", "days" or nothing for a plain number
    adds: bool = True  # whether the values of two groups may be added up
    where: str = ""


@dataclass
class Data:
    label: str
    table: str
    time: str  # SQL for the local time, or "" when the records have no date
    dims: dict[str, Dim]
    measures: dict[str, Measure]
    where: Callable[[Store, dict], tuple[str, list]]
    filters: tuple[str, ...] = ()  # which filters the page offers
    prepare: Callable[[Store], Any] | None = None
    note: str = ""


# ------------------------------------------------------------ prepared tables

def _table(s: Store, name: str, cols: str, rows: Any) -> bool:
    s.db.execute(f"DROP TABLE IF EXISTS {name}")
    s.db.execute(f"CREATE TABLE {name}({cols})")
    s.db.executemany(f"INSERT INTO {name} VALUES({','.join('?' * (cols.count(',') + 1))})", rows)
    return True


def _visits(s: Store) -> None:
    s.cached("t:visit", lambda: _table(s, "visit", "lt INT, type TEXT, device TEXT, place TEXT, ip TEXT", (
        (e["lt"], e["type"] or None, e["device"] or None, e["place"] or None, e["ip"] or None) for e in _security_events(s))))


def _replies(s: Store) -> None:
    """Every time one side of a one-to-one chat answered the other within 12 hours."""
    def rows():
        last = None
        for r in s.db.execute("SELECT m.thread, m.ms, m.lt, m.person FROM message m JOIN thread t ON t.id=m.thread WHERE t.size<=2 AND t.folder='inbox' AND m.kind!='reaction' AND m.ms>0 ORDER BY m.thread, m.ms, m.id"):
            thread, ms, lt, person = r
            if last and last[0] == thread and last[2] != person and ms - last[1] <= 12 * 3600_000:
                yield lt, thread, person, (ms - last[1]) // 1000
            last = (thread, ms, person)
    s.cached("t:reply", lambda: _table(s, "reply", "lt INT, thread INT, person INT, secs INT", rows()))


def _sessions(s: Store) -> None:
    """Stretches of activity by the user (messages written, likes, comments and so on) without a pause of half an hour."""
    def rows():
        start = last = n = 0
        for (lt,) in s.db.execute(f"SELECT lt FROM message WHERE person=? AND ms>0 UNION ALL SELECT lt FROM event WHERE ts>0 AND kind IN ({MINE}) ORDER BY 1", (s.info.get("me") or 0,)):
            if n and lt - last > PAUSE:
                yield start, last - start, n
                n = 0
            if not n:
                start = lt
            last, n = lt, n + 1
        if n:
            yield start, last - start, n
    s.cached("t:session", lambda: _table(s, "session", "lt INT, secs INT, n INT", rows()))


# -------------------------------------------------------------------- filters

def _dated(t: str, base: str = "1", **cols: str) -> Callable[[Store, dict], tuple[str, list]]:
    """Dates, plus filters that compare one column. cols: filter -> SQL with one question mark."""
    def where(s: Store, p: dict) -> tuple[str, list]:
        w, a = [base], []
        _when(p, t, w, a)
        for name, sql in cols.items():
            if p.get(name):
                w.append(sql)
                a.append(p[name])
        return " AND ".join(w), a
    return where


def _activity(s: Store, p: dict) -> tuple[str, list]:
    return _event_where(p)


def _messages(s: Store, p: dict) -> tuple[str, list]:
    w, a = _message_where(s, p)
    return f"m.kind!='reaction' AND {w}", a


def _reactions(s: Store, p: dict) -> tuple[str, list]:
    side = p.get("side")
    w, a = _message_where(s, {k: v for k, v in p.items() if k != "side"})
    if side in ("me", "them"):
        w += f" AND r.person{'=' if side == 'me' else '!='}?"
        a.append(s.info.get("me") or 0)
    if p.get("emoji"):
        w += " AND r.emoji=?"
        a.append(p["emoji"])
    return w, a


def _reply_filter(s: Store, p: dict) -> tuple[str, list]:
    w: list[str] = []
    a: list = []
    _when(p, "r.lt", w, a)
    if p.get("side") in ("me", "them"):
        w.append(f"r.person{'=' if p['side'] == 'me' else '!='}?")
        a.append(s.info.get("me") or 0)
    if p.get("thread"):
        w.append("r.thread=?")
        a.append(_int(p, "thread"))
    return " AND ".join(w) or "1", a


def _accounts(s: Store, p: dict) -> tuple[str, list]:
    w, a = [], []
    if p.get("topic"):
        w.append("a.topic IS NULL" if p["topic"] == "-" else "a.topic=?")
        a += [] if p["topic"] == "-" else [p["topic"]]
    if p.get("rel"):
        w.append(_REL_FILTER.get(p["rel"], "1"))
    return " AND ".join(w) or "1", a


# -------------------------------------------------------------------- sources

_COUNT = "COUNT(*)"
_WORDS = "SUM(CASE WHEN m.kind='text' THEN LENGTH(TRIM(m.text))-LENGTH(REPLACE(TRIM(m.text),' ',''))+1 END)"
_ACC = "JOIN account a ON a.id=e.acc"
_STAT = "CAST(REPLACE(json_extract(d.insights, '$.\"{}\"'), ',', '') AS INT)"
_NAME = "COALESCE(a.name, '@'||a.username)"
_CHAT = "JOIN thread t ON t.id={}.thread"
_LENGTHS = "CASE WHEN LENGTH(m.text)<=5 THEN 0 WHEN LENGTH(m.text)<=20 THEN 1 WHEN LENGTH(m.text)<=50 THEN 2 WHEN LENGTH(m.text)<=100 THEN 3 WHEN LENGTH(m.text)<=300 THEN 4 ELSE 5 END"
_WAITS = "CASE WHEN r.secs<60 THEN 0 WHEN r.secs<300 THEN 1 WHEN r.secs<900 THEN 2 WHEN r.secs<3600 THEN 3 WHEN r.secs<10800 THEN 4 ELSE 5 END"
_SITS = "CASE WHEN v.secs<60 THEN 0 WHEN v.secs<300 THEN 1 WHEN v.secs<900 THEN 2 WHEN v.secs<1800 THEN 3 WHEN v.secs<3600 THEN 4 ELSE 5 END"
# Names for keys that are numbers.
STEPS = {
    "age": AGES,
    "length": ("Up to 5 letters", "6 to 20", "21 to 50", "51 to 100", "101 to 300", "More than 300"),
    "wait": ("Under 1 minute", "1 to 5 minutes", "5 to 15 minutes", "15 to 60 minutes", "1 to 3 hours", "3 to 12 hours"),
    "sitting": ("Under 1 minute", "1 to 5 minutes", "5 to 15 minutes", "15 to 30 minutes", "30 to 60 minutes", "Over an hour"),
}


def _days(t: str) -> Measure:
    return Measure("Days with activity", f"COUNT(DISTINCT {t}/86400)", "days", False)


def _per_day(t: str) -> Measure:
    return Measure("Average per active day", f"ROUND(COUNT(*)*1.0/COUNT(DISTINCT {t}/86400), 1)", "", False)


SOURCES: dict[str, Data] = {
    "messages": Data(
        "Messages", "message m", "m.lt",
        {
            "side": Dim("You or others", "CASE WHEN m.person={me} THEN 'me' ELSE 'them' END", shown="side"),
            "chat": Dim("Conversation", "m.thread", "t.title", _CHAT.format("m")),
            "sender": Dim("Sender", "m.person", "CASE WHEN m.person={me} THEN 'You' ELSE p.name END", "JOIN person p ON p.id=m.person"),
            "mkind": Dim("What was sent", "m.kind", shown="mkind"),
            "size": Dim("One to one or group", "CASE WHEN t.size<=2 THEN 'direct' ELSE 'group' END", join=_CHAT.format("m"), shown="size"),
            "owner": Dim("Account whose post was shared", "LOWER(m.owner)", where="m.owner IS NOT NULL", shown="account"),
            "length": Dim("Length of the text", _LENGTHS, where="m.kind='text'", shown="length", order=True),
        },
        {
            "count": Measure("Messages", _COUNT), "words": Measure("Words written", _WORDS), "avg_words": Measure("Words per text message", f"ROUND({_WORDS}*1.0/SUM(m.kind='text'), 1)", "", False, "m.kind='text'"),
            "share": Measure("Part written by you", "ROUND(100.0*SUM(m.person={me})/COUNT(*), 1)", "%", False), "chats": Measure("Different conversations", "COUNT(DISTINCT m.thread)", "", False),
            "people": Measure("Different senders", "COUNT(DISTINCT m.person)", "", False), "questions": Measure("Messages with a question mark", "SUM(m.kind='text' AND m.text LIKE '%?%' AND m.text NOT LIKE '%http%')"),
            "minutes": Measure("Minutes in calls", "ROUND(SUM(m.secs)/60.0, 1)", "min", True, "m.secs>0"), "days": _days("m.lt"), "per_day": _per_day("m.lt"),
        }, _messages, ("thread", "side", "mkind", "size", "q")),
    "reactions": Data(
        "Reactions to messages", "reaction r JOIN message m ON m.id=r.message", "m.lt",
        {
            "emoji": Dim("Emoji", "r.emoji"), "side": Dim("You or others", "CASE WHEN r.person={me} THEN 'me' ELSE 'them' END", shown="side"),
            "reactor": Dim("Who reacted", "r.person", "CASE WHEN r.person={me} THEN 'You' ELSE p.name END", "JOIN person p ON p.id=r.person"),
            "author": Dim("Whose message", "m.person", "CASE WHEN m.person={me} THEN 'You' ELSE w.name END", "JOIN person w ON w.id=m.person"),
            "chat": Dim("Conversation", "m.thread", "t.title", _CHAT.format("m")), "mkind": Dim("Reacted to", "m.kind", shown="mkind"),
        },
        {"count": Measure("Reactions", _COUNT), "messages": Measure("Messages with a reaction", "COUNT(DISTINCT r.message)", "", False), "emoji": Measure("Different emoji", "COUNT(DISTINCT r.emoji)", "", False), "people": Measure("Different people", "COUNT(DISTINCT r.person)", "", False)},
        _reactions, ("thread", "side", "size"), note="Dated by the message, because the export does not say when a reaction was added."),
    "replies": Data(
        "Reply times", "reply r", "r.lt",
        {
            "wait": Dim("Waiting time", _WAITS, shown="wait", order=True), "side": Dim("You or others", "CASE WHEN r.person={me} THEN 'me' ELSE 'them' END", shown="side"),
            "chat": Dim("Conversation", "r.thread", "t.title", _CHAT.format("r")),
        },
        {"median": Measure("Typical reply time", "median(r.secs)/60.0", "min", False), "count": Measure("Replies", _COUNT), "quick": Measure("Replies within 5 minutes", "ROUND(100.0*SUM(r.secs<300)/COUNT(*), 1)", "%", False)},
        _reply_filter, ("thread", "side"), _replies, "One-to-one conversations only. Pauses of more than 12 hours are not counted as replies."),
    "activity": Data(
        "Likes, views and other activity", "event e", "e.lt",
        {
            "kind": Dim("Kind of activity", "e.kind", shown="kind"), "account": Dim("Account", "a.username", _NAME, _ACC, shown="account"), "topic": Dim("Topic (estimate)", "COALESCE(e.topic, '-')", shown="topic"),
            "tag": Dim("Hashtag", "g.name", "'#'||g.name", "JOIN event_tag et ON et.event=e.id JOIN tag g ON g.id=et.tag"), "rel": Dim("Your connection", RELATION, join=_ACC, shown="rel"),
            "ptype": Dim("Post or reel", "COALESCE(e.ptype, 'other')", shown="ptype"), "age": Dim("Age of the post", AGE, where="e.posted IS NOT NULL", shown="age", order=True), "title": Dim("Title or search term", "e.title", where="e.title IS NOT NULL"),
        },
        {
            "count": Measure("Entries", _COUNT), "accounts": Measure("Different accounts", "COUNT(DISTINCT e.acc)", "", False), "days": _days("e.lt"), "per_day": _per_day("e.lt"),
            "followed": Measure("Part from accounts you follow", "ROUND(100.0*SUM(e.acc IN (SELECT id FROM account WHERE following))/COUNT(*), 1)", "%", False, "e.acc IS NOT NULL"),
            "fresh": Measure("Part of posts under a day old", "ROUND(100.0*SUM(e.ts-e.posted<86400)/COUNT(*), 1)", "%", False, "e.posted IS NOT NULL"), "age": Measure("Typical age of the post", "median(e.ts-e.posted)/86400.0", "days", False, "e.posted IS NOT NULL"),
        }, _activity, ("kind", "user", "topic", "tag", "rel", "ptype", "q")),
    "follows": Data(
        "Followers and following", "rel r JOIN account a ON a.id=r.acc", "r.lt",
        {"rel": Dim("List", "r.rel", shown="list"), "topic": Dim("Topic (estimate)", "COALESCE(a.topic, '-')", shown="topic"), "mutual": Dim("Your connection", RELATION, shown="rel")},
        {"count": Measure("People", _COUNT), "active": Measure("Part you have interacted with", "ROUND(100.0*SUM(a.engaged>0)/COUNT(*), 1)", "%", False)},
        lambda s, p: _dated("r.lt", "1" if p.get("list") else "r.rel IN ('follower','following')", list="r.rel=?")(s, p), ("list",),
        note="Only people who are still on the list. Anyone who left is missing from the export."),
    "accounts": Data(
        "Accounts", "account a", "",
        {"account": Dim("Account", "a.username", _NAME, shown="account"), "rel": Dim("Your connection", RELATION, shown="rel"), "topic": Dim("Topic (estimate)", "COALESCE(a.topic, '-')", shown="topic")},
        {
            "count": Measure("Accounts", _COUNT), "engaged": Measure("Interactions", "SUM(a.engaged)"), "likes": Measure("Posts you liked", "SUM(a.likes)"), "story_likes": Measure("Stories you liked", "SUM(a.story_likes)"), "comments": Measure("Comments", "SUM(a.comments)"),
            "messages": Measure("Messages", "SUM(a.messages)"), "shares": Measure("Posts you sent to others", "SUM(a.shares)"), "saves": Measure("Posts you saved", "SUM(a.saves)"), "views": Measure("Posts viewed", "SUM(a.views)"),
            "hidden": Measure("Marked not interested", "SUM(a.hidden)"), "ads": Measure("Ads seen", "SUM(a.ads)"),
        }, _accounts, ("rel", "topic")),
    "sessions": Data(
        "Sessions", "session v", "v.lt", {"sitting": Dim("Length", _SITS, shown="sitting", order=True)},
        {"count": Measure("Sessions", _COUNT), "minutes": Measure("Minutes in total", "ROUND(SUM(v.secs)/60.0)", "min"), "median": Measure("Typical length", "median(CASE WHEN v.n>1 THEN v.secs END)/60.0", "min", False), "actions": Measure("Actions per session", "ROUND(AVG(v.n), 1)", "", False), "days": _days("v.lt"), "per_day": _per_day("v.lt")},
        _dated("v.lt"), (), _sessions, "A session is a stretch of messages you wrote, likes, comments and similar actions without a pause of half an hour. Time spent only looking is not in the export. The typical length leaves out sessions with a single action."),
    "uploads": Data(
        "Your posts and stories", "media d", "d.lt", {"utype": Dim("Kind", "d.kind", shown="utype")},
        {
            "count": Measure("Uploads", _COUNT), **{k: Measure(f"{label}, typical", f"median({_STAT.format(name)})", "", False, f"{_STAT.format(name)} IS NOT NULL") for k, label, name in (("reach", "Accounts reached", "Accounts reached"), ("impressions", "Impressions", "Impressions"))},
            "reach_sum": Measure("Accounts reached, added up", f"SUM({_STAT.format('Accounts reached')})"), "impressions_sum": Measure("Impressions, added up", f"SUM({_STAT.format('Impressions')})"), "visits": Measure("Profile visits", f"SUM({_STAT.format('Profile visits')})"),
            "replies": Measure("Replies", f"SUM({_STAT.format('Replies')})"), "likes": Measure("Likes", f"SUM(COALESCE(d.likes, {_STAT.format('Likes')}))"),
        }, _dated("d.lt", utype="d.kind=?"), ("utype",)),
    "logins": Data(
        "Logins and account activity", "visit v", "v.lt",
        {"type": Dim("What happened", "v.type", where="v.type IS NOT NULL"), "device": Dim("Device", "v.device", where="v.device IS NOT NULL"), "place": Dim("Place", "v.place", where="v.place IS NOT NULL"), "ip": Dim("Internet address", "v.ip", where="v.ip IS NOT NULL")},
        {"count": Measure("Entries", _COUNT), "devices": Measure("Different devices", "COUNT(DISTINCT v.device)", "", False), "places": Measure("Different places", "COUNT(DISTINCT v.place)", "", False), "ips": Measure("Different internet addresses", "COUNT(DISTINCT v.ip)", "", False), "days": _days("v.lt")},
        _dated("v.lt"), (), _visits),
    "companies": Data(
        "Reports from companies", "event e", "e.lt",
        {"company": Dim("Company", "e.title", where="e.title IS NOT NULL"), "what": Dim("What was reported", "UPPER(json_extract(e.extra, '$.Event'))", where="json_extract(e.extra, '$.Event')!=''")},
        {"count": Measure("Reports", _COUNT), "companies": Measure("Different companies", "COUNT(DISTINCT e.title)", "", False), "days": _days("e.lt")},
        _dated("e.lt", "e.kind='offsite'", company="e.title=?"), ()),
}


# ------------------------------------------------------------------- answers

def _source(p: dict) -> Data:
    if p.get("data") not in SOURCES:
        raise BadRequest("Unknown kind of data")
    return SOURCES[p["data"]]


def _dim(src: Data, name: str) -> Dim:
    if src.time and name in PERIODS:
        return Dim(name.capitalize(), PERIODS[name].format(t=src.time), where=f"{src.time}>0", shown=name, order=True)
    if src.time and name in CYCLES:
        return Dim(name, CYCLES[name].format(t=src.time), where=f"{src.time}>0", shown=name, order=True)
    if name not in src.dims:
        raise BadRequest("This cannot be grouped that way")
    return src.dims[name]


def _between(kind: str, lo: str, hi: str) -> list[str]:
    """Every period from lo to hi, so that empty ones are shown as empty."""
    if kind == "year":
        return [str(y) for y in range(int(lo), int(hi) + 1)]
    if kind in ("month", "quarter"):
        n = 12 if kind == "month" else 4
        num = lambda k: int(k[:4]) * n + int(k[5:].lstrip("Q")) - 1
        return [f"{i // n:04}-" + (f"{i % n + 1:02}" if kind == "month" else f"Q{i % n + 1}") for i in range(num(lo), num(hi) + 1)]
    d, end, step = date.fromisoformat(lo), date.fromisoformat(hi), timedelta(7 if kind == "week" else 1)
    out = []
    while d <= end and len(out) < 20000:
        out.append(d.isoformat())
        d += step
    return out


_ALL = {"hour": range(24), "weekday": range(7), "monthday": range(1, 32), "yearmonth": range(1, 13), **{k: range(len(v)) for k, v in STEPS.items()}}


def chart(s: Store, p: dict) -> dict:
    """x: [{k, label}], s: the series, v: one row of values per series. Everything else says how to read them."""
    p = {k: v for k, v in p.items() if v not in ("", None)}
    return s.cached(("chart", tuple(sorted(p.items()))), lambda: _chart(s, p))


def _chart(s: Store, p: dict) -> dict:
    src = _source(p)
    if src.prepare:
        src.prepare(s)
    m = src.measures.get(p.get("measure") or next(iter(src.measures)))
    m2 = src.measures.get(p["measure2"]) if p.get("measure2") else None
    if m is None or (p.get("measure2") and m2 is None):
        raise BadRequest("Unknown measure")
    where, args = src.where(s, p)
    for x in (m, m2):
        if x and x.where:
            where += f" AND {x.where}"
    me = str(int(s.info.get("me") or 0))
    sql = lambda text: text.replace("{me}", me)
    by = p.get("by") or "month"
    if by == "auto":
        by = _step(s, src, where, args, sql)
    X, S = _dim(src, by), _dim(src, p["split"]) if p.get("split") else None
    if S and p["split"] == by:
        raise BadRequest("Choose two different things to group by")
    where = " AND ".join([f"({where})", *(d.where for d in (X, S) if d and d.where)])
    tables = " ".join([src.table, *dict.fromkeys(d.join for d in (X, S) if d and d.join)])
    agg = m.sql + (f", {m2.sql}" if m2 else "")

    # A share, average or middle value of a handful of records says little.
    typical = not m.adds and any(w in m.sql for w in ("median(", "AVG(", "/"))
    enough = f"COUNT(*)>={ENOUGH} DESC, " if typical else ""

    def keys(d: Dim, name: str, limit: int, picked: str) -> tuple[list[dict], int]:
        """The groups to show, largest first or in their own order, and how many are left out."""
        if picked:
            want = [k for k in picked.split("\n") if k][:MAX_SERIES]
            either = [*want, *(int(k) for k in want if k.isdigit())]  # ids are numbers, years are text
            rows = s.rows(sql(f"SELECT {d.key} k, MIN({d.name or d.key}) label FROM {tables} WHERE {where} AND {d.key} IN ({','.join('?' * len(either))}) GROUP BY 1"), [*args, *either])
            return sorted(rows, key=lambda r: want.index(str(r["k"]))), 0
        rows = s.rows(sql(f"SELECT {d.key} k, MIN({d.name or d.key}) label, {m.sql} n FROM {tables} WHERE {where} GROUP BY 1 HAVING k IS NOT NULL ORDER BY {'1' if d.order else enough + 'n DESC, 1'} LIMIT ?"), [*args, 20000 if d.order else limit])
        left = 0 if d.order or len(rows) < limit else s.one(sql(f"SELECT COUNT(DISTINCT {d.key}) FROM {tables} WHERE {where}"), args) - len(rows)
        if d.order and rows:
            full = _ALL.get(name) or _between(name, min(r["k"] for r in rows), max(r["k"] for r in rows))
            rows = [{"k": k} for k in full]
        return rows, left

    top = max(1, min(_int(p, "top", 15), MAX_BARS))
    xs, left = keys(X, by, top, p.get("xkeys", ""))
    ss, more = keys(S, p["split"], max(1, min(_int(p, "splits", 6), MAX_SERIES)), p.get("skeys", "")) if S else ([{"k": ""}], 0)
    steps = lambda name, rows: [{"k": r["k"], "label": _name(name, r["k"], r.get("label"))} for r in rows]
    xs, ss = steps(by, xs), steps(p.get("split"), ss)[-MAX_SERIES:]

    cond, extra = "", []
    if not X.order and xs:
        cond = f" AND {X.key} IN ({','.join('?' * len(xs))})"
        extra = [x["k"] for x in xs]
    if S:
        group = S.key if S.order else f"CASE WHEN {S.key} IN ({','.join('?' * len(ss))}) THEN {S.key} ELSE '{OTHER}' END"
        first = [] if S.order else [x["k"] for x in ss]
    else:
        group, first = "''", []
    grid: dict[Any, dict[Any, tuple]] = {}
    if xs and ss:
        for k, x, *v in s.db.execute(sql(f"SELECT {group}, {X.key}, {agg} FROM {tables} WHERE {where}{cond} GROUP BY 1, 2"), [*first, *args, *extra]):
            grid.setdefault(k, {})[x] = tuple(v)
    if S and OTHER in grid and not p.get("skeys"):
        ss.append({"k": OTHER, "label": f"Other ({more})" if more > 0 else "Other"})
    empty = 0 if m.adds else None
    pick = lambda i: [[_round(grid.get(r["k"], {}).get(x["k"], (empty, None))[i]) for x in xs] for r in ss]
    all_ = s.db.execute(sql(f"SELECT {agg}, COUNT(*) FROM {tables} WHERE {where}"), args).fetchone()
    return {
        "x": xs, "s": ss, "v": pick(0), **({"v2": pick(1), "measure2": m2.label, "unit2": m2.unit} if m2 else {}), "by": by, "split": p.get("split"), "xshown": X.shown, "sshown": S.shown if S else None,
        "measure": m.label, "unit": m.unit, "adds": m.adds, "total": _round(all_[0]), "rows": all_[-1], "left": max(0, left), "ordered": X.order, "note": " ".join(x for x in (src.note, f"Groups with fewer than {ENOUGH} records come last." if typical and not X.order else "") if x),
    }


def _name(dim: str, key: Any, label: Any) -> Any:
    if dim in STEPS:
        return STEPS[dim][key]
    return _EVENT_WORDS.get(key, str(key).replace("_", " ").capitalize()) if dim == "what" else label


def _round(x: Any) -> Any:
    return round(x, 2) if isinstance(x, float) else x


def _step(s: Store, src: Data, where: str, args: list, sql: Callable[[str], str]) -> str:
    """Days for short stretches of time, months for long ones."""
    lo, hi = s.db.execute(sql(f"SELECT MIN(NULLIF({src.time or 0},0)), MAX({src.time or 0}) FROM {src.table} WHERE {where}"), args).fetchone()
    days = ((hi or 0) - (lo or 0)) / 86400
    return "day" if days <= 100 else "week" if days <= 400 else "month"


def chart_options(s: Store, p: dict) -> dict:
    """What a chart can be made of, for the menus of the chart builder."""
    present = {
        "activity": s.one("SELECT 1 FROM event LIMIT 1"), "messages": s.one("SELECT 1 FROM message LIMIT 1"), "reactions": s.one("SELECT 1 FROM reaction LIMIT 1"), "follows": s.one("SELECT 1 FROM rel LIMIT 1"), "uploads": s.one("SELECT 1 FROM media LIMIT 1"),
        "companies": s.one("SELECT 1 FROM event WHERE kind='offsite' LIMIT 1"), "logins": bool(_security_events(s)), "accounts": s.one("SELECT 1 FROM account LIMIT 1"),
    }
    present["replies"] = present["messages"]
    present["sessions"] = present["messages"] or present["activity"]
    return {
        "data": [{"key": k, "label": d.label, "dated": bool(d.time), "note": d.note, "filters": d.filters, "dims": [[n, x.label, x.order] for n, x in d.dims.items()], "measures": [[n, x.label, x.adds, x.unit] for n, x in d.measures.items()]}
                 for k, d in SOURCES.items() if present.get(k)],
        "kinds": [r["kind"] for r in s.rows("SELECT kind, COUNT(*) n FROM event GROUP BY 1 ORDER BY n DESC")], "mkinds": [r["kind"] for r in s.rows("SELECT kind, COUNT(*) n FROM message WHERE kind!='reaction' GROUP BY 1 ORDER BY n DESC")],
        "lists": [r["rel"] for r in s.rows("SELECT rel, COUNT(*) n FROM rel WHERE ts>0 GROUP BY 1 ORDER BY n DESC")], "utypes": [r["kind"] for r in s.rows("SELECT kind, COUNT(*) n FROM media GROUP BY 1 ORDER BY n DESC")],
    }


def choices(s: Store, p: dict) -> dict:
    """The groups of one kind that match what was typed, largest first."""
    src, name = _source(p), p.get("dim", "")
    if src.prepare:
        src.prepare(s)
    d = _dim(src, name)
    me = str(int(s.info.get("me") or 0))

    def make() -> list[dict]:
        rows = s.rows(f"SELECT {d.key} k, MIN({d.name or d.key}) label, COUNT(*) n FROM {src.table} {d.join} WHERE {d.where or '1'} GROUP BY 1 HAVING k IS NOT NULL ORDER BY n DESC, 1 LIMIT 20000".replace("{me}", me))
        return [{**r, "label": str(_name(name, r["k"], r["label"]))} for r in rows]

    q = fold(p.get("q", "").strip().lstrip("@#"))
    rows = s.cached(("choices", p["data"], name), make)
    return {"rows": [r for r in rows if not q or q in fold(f"{r['label']} {r['k']}")][:12], "shown": d.shown}


ROUTES = {f.__name__: f for f in (chart, chart_options, choices)}
