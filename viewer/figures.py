"""Figures and breakdowns shown next to the lists: how much, how often, since when, and with whom."""
from __future__ import annotations

from collections import Counter, defaultdict
from datetime import date
from typing import Any

from . import insights
from .charts import _replies, _sessions
from .insights import DAY, MINE, SKIP_FOLDERS, _dstr, _now, _security_events
from .queries import _REL_FILTER, CYCLES, PERIODS, RELATION, BadRequest, _event_where, _int, _message_where, _when
from .store import Store

MONTH, YEAR, HOUR, WEEKDAY = PERIODS["month"], PERIODS["year"], CYCLES["hour"], CYCLES["weekday"]
WORDS = "SUM(CASE WHEN m.kind='text' THEN LENGTH(TRIM(m.text))-LENGTH(REPLACE(TRIM(m.text),' ',''))+1 ELSE 0 END)"
SHARED = "'reel','post','story','link'"


def _me(s: Store) -> int:
    return int(s.info.get("me") or 0)


def _streak(days: list[int]) -> tuple[int, int]:
    """Longest run of consecutive days, and the day it ended. days must be sorted."""
    best = end = run = 0
    last = None
    for d in days:
        run = run + 1 if last is not None and d == last + 1 else 1
        if run > best:
            best, end = run, d
        last = d
    return best, end


def _pause(days: list[int]) -> tuple[int, int]:
    """Longest stretch without anything, in days, and the day it ended."""
    return max(((b - a - 1, b) for a, b in zip(days, days[1:])), default=(0, 0))


# ----------------------------------------------------------- lists of activity

def event_figures(s: Store, p: dict) -> dict:
    """A summary of whatever the list below it shows."""
    where, args = _event_where(p)

    def make() -> dict:
        days = s.rows(f"SELECT e.lt/86400 d, COUNT(*) n FROM event e WHERE {where} AND e.ts>0 GROUP BY 1 ORDER BY 1", args)
        one = s.rows(
            f"SELECT COUNT(*) n, COUNT(DISTINCT e.acc) accounts, SUM(e.acc IN (SELECT id FROM account WHERE following)) followed, SUM(e.acc IS NOT NULL) known, SUM(e.topic IS NOT NULL) topics, "
            f"median(e.ts-e.posted) age, SUM(e.ts-e.posted<86400) fresh, SUM(e.posted IS NOT NULL) dated, SUM(e.ptype='reel') reels, SUM(e.ptype='post') posts FROM event e WHERE {where}", args)[0]
        if not days:
            return {**one, "days": 0}
        top = lambda t: s.rows(f"SELECT {t.format(t='e.lt')} k, COUNT(*) n FROM event e WHERE {where} AND e.ts>0 GROUP BY 1 ORDER BY 2 DESC LIMIT 1", args)[0]
        now, best = _now(s) // DAY, max(days, key=lambda r: r["n"])
        within = lambda a, b: sum(r["n"] for r in days if now - a < r["d"] <= now - b)
        run = [r["d"] for r in days]
        streak, pause = _streak(run), _pause(run)
        return {
            **one, "days": len(days), "first_day": _dstr(days[0]["d"]), "last_day": _dstr(days[-1]["d"]), "span": days[-1]["d"] - days[0]["d"] + 1, "busiest": _dstr(best["d"]), "busiest_n": best["n"], "weekday": top(WEEKDAY), "hour": top(HOUR), "month": top(MONTH),
            "streak": streak[0], "streak_end": _dstr(streak[1]), "pause": pause[0], "pause_end": _dstr(pause[1]) if pause[0] else None, "last30": within(30, 0), "before30": within(60, 30),
        }

    return s.cached(("event_figures", where, tuple(args)), make)


# ---------------------------------------------------------------- comparisons

def recent(s: Store, p: dict) -> dict:
    """The last days next to the same number of days before."""
    days = max(1, min(_int(p, "days", 30), 3650))

    def make() -> dict:
        end = (_now(s) // DAY + 1) * DAY
        mid, lo, me = end - days * DAY, end - 2 * days * DAY, _me(s)
        _sessions(s)
        _replies(s)
        out: dict[str, list] = {}

        def add(sql: str, *args: Any) -> None:
            for i, (a, b) in enumerate(((mid, end), (lo, mid))):
                for k, v in s.rows(sql.format(when=f"lt>={a} AND lt<{b}"), args)[0].items():
                    out.setdefault(k, [0, 0])[i] = v or 0

        add("SELECT SUM(person=?) sent, SUM(person!=?) received, COUNT(DISTINCT thread) chats FROM message WHERE {when} AND kind!='reaction'", me, me)
        for side, test in (("reply_me", "="), ("reply_them", "!=")):
            add("SELECT median(secs) " + side + " FROM reply WHERE {when} AND person" + test + "?", me)
        kinds = {"likes": "'like'", "story_likes": "'story_like'", "comment_likes": "'comment_like'", "comments": "'comment'", "saved": "'saved'", "hidden": "'not_interested','profile_hidden'", "answers": "'poll','quiz','question','slider'", "reports": "'offsite'"}
        add("SELECT " + ", ".join(f"SUM(kind IN ({v})) {k}" for k, v in kinds.items()) + " FROM event WHERE {when}")
        add("SELECT COUNT(DISTINCT acc) accounts FROM event WHERE {when} AND kind='like'")
        add("SELECT SUM(rel='follower') followers, SUM(rel='following') following FROM rel WHERE {when}")
        add("SELECT COUNT(*) uploads FROM media WHERE {when}")
        add("SELECT COUNT(*) sessions, SUM(secs)/60 minutes, COUNT(DISTINCT lt/86400) days FROM session WHERE {when}")
        out["logins"] = [sum(a <= e["lt"] < b for e in _security_events(s)) for a, b in ((mid, end), (lo, mid))]
        return {"rows": [{"key": k, "now": v[0], "before": v[1]} for k, v in out.items() if v[0] or v[1]], "from": mid, "to": end, "before": lo}

    return s.cached(("recent", days), make)


def periods(s: Store, p: dict) -> dict:
    """One row of totals per year, month or week."""
    step = p.get("step") or "month"
    if step not in PERIODS:
        raise BadRequest("Unknown period")
    k = PERIODS[step].format(t="lt")

    def make() -> list[dict]:
        me = _me(s)
        _sessions(s)
        out: dict[str, dict] = defaultdict(dict)
        for sql, args in (
            (f"SELECT {k} k, SUM(person=?) sent, SUM(person!=?) received, COUNT(DISTINCT thread) chats FROM message WHERE ms>0 AND kind!='reaction' GROUP BY 1", (me, me)),
            (f"SELECT {k} k, SUM(kind='like') likes, SUM(kind='story_like') story_likes, SUM(kind='comment_like') comment_likes, SUM(kind='comment') comments, SUM(kind='saved') saved, "
             f"SUM(kind='not_interested') hidden, SUM(kind='offsite') reports FROM event WHERE ts>0 GROUP BY 1", ()),
            (f"SELECT {k} k, SUM(rel='follower') followers, SUM(rel='following') following FROM rel WHERE ts>0 GROUP BY 1", ()),
            (f"SELECT {k} k, COUNT(*) uploads FROM media WHERE ts>0 GROUP BY 1", ()),
            (f"SELECT {k} k, COUNT(*) sessions, SUM(secs)/60 minutes, COUNT(DISTINCT lt/86400) days FROM session GROUP BY 1", ()),
        ):
            for r in s.rows(sql, args):
                out[r.pop("k")].update(r)
        return [{"k": key, **v} for key, v in sorted(out.items(), reverse=True) if any(v.values())]

    return {"rows": s.cached(("periods", step), make)}


# --------------------------------------------------------------------- people

def follow_history(s: Store, p: dict) -> dict:
    """When people were added to the follower lists, and who followed first."""
    step = p.get("step") if p.get("step") in PERIODS else "year"

    def make() -> dict:
        rows: dict[str, dict] = {}
        for r in s.rows(f"SELECT {PERIODS[step].format(t='r.lt')} k, SUM(r.rel='follower') followers, SUM(r.rel='following') following, SUM(r.rel='follower' AND a.following) you_too, SUM(r.rel='following' AND a.follower) they_too, "
                        "SUM(r.rel='following' AND a.engaged=0) silent FROM rel r JOIN account a ON a.id=r.acc WHERE r.rel IN ('follower','following') AND r.ts>0 GROUP BY 1 ORDER BY 1"):
            rows[r["k"]] = r
        followers = following = 0
        for r in rows.values():
            followers += r["followers"]
            following += r["following"]
            r["all_followers"], r["all_following"] = followers, following
        both = s.rows("SELECT follower_ts-following_ts d FROM account WHERE follower AND following AND follower_ts>0 AND following_ts>0")
        you, they = sorted(r["d"] for r in both if r["d"] > 0), sorted(-r["d"] for r in both if r["d"] < 0)
        mid = lambda x: x[len(x) // 2] if x else None
        day = s.rows("SELECT lt/86400 d, COUNT(*) n FROM rel WHERE rel='follower' AND ts>0 GROUP BY 1 ORDER BY 2 DESC LIMIT 1")
        return {"rows": list(rows.values())[::-1], "you_first": len(you), "they_first": len(they), "same": len(both) - len(you) - len(they), "you_wait": mid(you), "they_wait": mid(they), "best_day": _dstr(day[0]["d"]) if day else None, "best_day_n": day[0]["n"] if day else 0,
                **s.rows("SELECT SUM(follower) followers, SUM(following) following, SUM(follower AND following) mutual, SUM(following AND engaged=0) silent FROM account")[0]}

    return s.cached(("follow_history", step), make)


_CONTACT = "CASE WHEN a.engaged=0 THEN 0 WHEN a.engaged<=5 THEN 1 WHEN a.engaged<=20 THEN 2 WHEN a.engaged<=100 THEN 3 ELSE 4 END"
_PEOPLE_BY = {
    "rel": RELATION, "topic": "COALESCE(a.topic, '-')", "contact": _CONTACT,
    "year": "strftime('%Y', COALESCE(NULLIF(a.following_ts,0), a.follower_ts), 'unixepoch')", "last": "strftime('%Y', NULLIF(a.last,0), 'unixepoch')",
}


def people_groups(s: Store, p: dict) -> dict:
    """Accounts in groups, with what the user did there."""
    key, scope = _PEOPLE_BY.get(p.get("by") or "rel"), p.get("scope") or "connected"
    if not key:
        raise BadRequest("Unknown grouping")
    where = "a.following OR a.follower" if scope == "connected" else _REL_FILTER.get(scope, "1")
    return {"rows": s.rows(
        f"SELECT {key} key, COUNT(*) n, SUM(a.following) following, SUM(a.follower) followers, SUM(a.following AND a.follower) mutual, SUM(a.engaged>0) active, SUM(a.likes) likes, SUM(a.story_likes) story_likes, SUM(a.comment_likes) comment_likes, "
        f"SUM(a.comments) comments, SUM(a.saves) saves, SUM(a.messages) messages, SUM(a.shares) shares, SUM(a.views) views, SUM(a.hidden) hidden, MAX(a.last) last FROM account a WHERE {where} GROUP BY 1 HAVING key IS NOT NULL ORDER BY n DESC")}


# ------------------------------------------------------------------- messages

def _sides(s: Store, where: str, args: list) -> dict[str, dict]:
    me = _me(s)
    rows = s.rows(
        f"SELECT CASE WHEN m.person={me} THEN 'me' ELSE 'them' END side, COUNT(*) n, SUM(m.kind='text') texts, {WORDS} words, SUM(CASE WHEN m.kind='text' THEN LENGTH(m.text) ELSE 0 END) letters, "
        f"SUM(m.kind='text' AND m.text LIKE '%?%' AND m.text NOT LIKE '%http%') questions, SUM(m.kind IN ('photo','video')) media, SUM(m.kind='audio') audio, SUM(m.kind IN ({SHARED})) shared, "
        f"SUM(m.ms>0 AND {HOUR.format(t='m.lt')}<6) night, SUM(m.ms>0 AND {WEEKDAY.format(t='m.lt')}>4) weekend, COUNT(DISTINCT m.lt/86400) days FROM message m WHERE m.kind!='reaction' AND {where} GROUP BY 1", args)
    return {r.pop("side"): r for r in rows}


def chat_figures(s: Store, p: dict) -> dict:
    """You and the others next to each other, for one conversation or all of them, and a row per year."""
    where, args = _message_where(s, {k: v for k, v in p.items() if k in ("thread", "from", "to", "size")})

    def make() -> dict:
        me = _me(s)
        sides = _sides(s, where, args)
        for side, test in (("me", "="), ("them", "!=")):
            if side in sides:
                r = s.rows(f"SELECT m.id, m.thread, LENGTH(m.text) n FROM message m WHERE m.kind='text' AND m.person{test}? AND {where} ORDER BY n DESC LIMIT 1", [me, *args])
                sides[side]["longest"] = r[0] if r else None
                sides[side]["reactions"] = s.one(f"SELECT COUNT(*) FROM reaction r JOIN message m ON m.id=r.message WHERE r.person{test}? AND {where}", [me, *args])
        days = s.rows(f"SELECT m.lt/86400 d, COUNT(*) n FROM message m WHERE m.ms>0 AND m.kind!='reaction' AND {where} GROUP BY 1 ORDER BY 1", args)
        run = [r["d"] for r in days]
        best = max(days, key=lambda r: r["n"]) if days else None
        streak, pause = _streak(run), _pause(run)
        years = s.rows(
            f"SELECT {YEAR.format(t='m.lt')} k, COUNT(*) n, SUM(m.person=?) sent, SUM(m.person!=?) received, {WORDS} words, COUNT(DISTINCT m.lt/86400) days, COUNT(DISTINCT m.thread) chats, SUM(m.kind IN ('photo','video','audio')) media, SUM(m.kind IN ({SHARED})) shared "
            f"FROM message m WHERE m.ms>0 AND m.kind!='reaction' AND {where} GROUP BY 1 ORDER BY 1 DESC", [me, me, *args])
        hour = s.rows(f"SELECT {HOUR.format(t='m.lt')} k, COUNT(*) n FROM message m WHERE m.ms>0 AND m.kind!='reaction' AND {where} GROUP BY 1 ORDER BY 2 DESC LIMIT 1", args)
        week = s.rows(f"SELECT {WEEKDAY.format(t='m.lt')} k, COUNT(*) n FROM message m WHERE m.ms>0 AND m.kind!='reaction' AND {where} GROUP BY 1 ORDER BY 2 DESC LIMIT 1", args)
        month = s.rows(f"SELECT {MONTH.format(t='m.lt')} k, COUNT(*) n FROM message m WHERE m.ms>0 AND m.kind!='reaction' AND {where} GROUP BY 1 ORDER BY 2 DESC LIMIT 1", args)
        return {
            "sides": sides, "years": years, "days": len(days), "span": run[-1] - run[0] + 1 if run else 0, "busiest": _dstr(best["d"]) if best else None, "busiest_n": best["n"] if best else 0, "streak": streak[0], "streak_end": _dstr(streak[1]),
            "pause": pause[0], "pause_end": _dstr(pause[1]), "hour": hour[0] if hour else None, "weekday": week[0] if week else None, "month": month[0] if month else None, "calls": s.rows(f"SELECT COUNT(*) n, SUM(m.secs) secs, MAX(m.secs) longest FROM message m WHERE m.secs>0 AND {where}", args)[0],
            "links": s.one(f"SELECT COUNT(*) FROM message m WHERE m.kind='text' AND m.text LIKE '%http%' AND {where}", args), "reacted": s.one(f"SELECT COUNT(DISTINCT r.message) FROM reaction r JOIN message m ON m.id=r.message WHERE {where}", args),
        }

    return s.cached(("chat_figures", where, tuple(args)), make)


def members(s: Store, p: dict) -> dict:
    """Everybody who wrote in one conversation."""
    tid, me = _int(p, "thread"), _me(s)

    def make() -> list[dict]:
        rows = {r["person"]: r for r in s.rows(
            f"SELECT m.person, p.name, m.person={me} mine, COUNT(*) n, SUM(m.kind='text') texts, {WORDS} words, SUM(m.kind='text' AND m.text LIKE '%?%' AND m.text NOT LIKE '%http%') questions, SUM(m.kind IN ('photo','video','audio')) media, "
            f"SUM(m.kind IN ({SHARED})) shared, COUNT(DISTINCT m.lt/86400) days, MIN(NULLIF(m.ms,0))/1000 first, MAX(m.ms)/1000 last, 0 given, 0 received, 0 starts FROM message m JOIN person p ON p.id=m.person WHERE m.thread=? AND m.kind!='reaction' GROUP BY 1", (tid,))}
        for col, who in (("given", "r.person"), ("received", "m.person")):
            for r in s.rows(f"SELECT {who} person, COUNT(*) n FROM reaction r JOIN message m ON m.id=r.message WHERE m.thread=? GROUP BY 1", (tid,)):
                if r["person"] in rows:
                    rows[r["person"]][col] = r["n"]
        last = 0
        for person, ms in s.db.execute("SELECT person, ms FROM message WHERE thread=? AND kind!='reaction' AND ms>0 ORDER BY ms, id", (tid,)):
            if ms - last > 12 * 3600_000 and person in rows:
                rows[person]["starts"] += 1
            last = ms
        return sorted(rows.values(), key=lambda r: -r["n"])

    return {"rows": s.cached(("members", tid), make)}


def group_chats(s: Store, p: dict) -> dict:
    def make() -> list[dict]:
        me = _me(s)
        out = {r["thread"]: {**r, "writers": 0, "top": None, "top_n": 0, "rank": None} for r in s.rows("SELECT id thread, title name, size, count n, sent, first, last FROM thread WHERE size>2 AND count>0 AND folder!='broadcast' ORDER BY count DESC LIMIT 2000")}
        for r in s.rows("SELECT m.thread, m.person, p.name, COUNT(*) n FROM message m JOIN thread t ON t.id=m.thread JOIN person p ON p.id=m.person WHERE t.size>2 AND m.kind!='reaction' GROUP BY 1, 2 ORDER BY 1, 4 DESC"):
            if g := out.get(r["thread"]):
                g["writers"] += 1
                if not g["top"]:
                    g["top"], g["top_n"] = "You" if r["person"] == me else r["name"], r["n"]
                if r["person"] == me:
                    g["rank"] = g["writers"]
        return list(out.values())

    return {"rows": s.cached("group_chats", make)}


def calls(s: Store, p: dict) -> dict:
    """Calls that ended or were missed. The messages that only say a call started are left out."""
    call = "m.kind='call' AND (m.secs IS NOT NULL OR m.text LIKE '%ended%' OR m.text LIKE '%missed%')"
    return s.cached("calls", lambda: {
        "chats": s.rows(f"SELECT m.thread, t.title name, a.username, t.size, COUNT(*) n, SUM(COALESCE(m.secs,0)>0) answered, SUM(m.secs) secs, MAX(m.secs) longest, MAX(m.ms)/1000 last FROM message m JOIN thread t ON t.id=m.thread LEFT JOIN account a ON a.id=t.acc WHERE {call} GROUP BY 1 ORDER BY secs DESC, n DESC LIMIT 500"),
        "rows": s.rows(f"SELECT m.id, m.thread, t.title name, m.ms/1000 ts, COALESCE(m.secs,0) secs, m.text, m.person={_me(s)} mine FROM message m JOIN thread t ON t.id=m.thread WHERE {call} ORDER BY m.ms DESC LIMIT 1000"),
    })


def reactions(s: Store, p: dict) -> dict:
    """Emoji given and received, between whom, and the messages that got the most."""
    where, args = _message_where(s, {k: v for k, v in p.items() if k in ("thread", "from", "to")})
    me = _me(s)

    def make() -> dict:
        join = "reaction r JOIN message m ON m.id=r.message"
        people: dict[int, dict] = {}
        for r in s.rows(f"SELECT CASE WHEN r.person={me} THEN m.person ELSE r.person END person, SUM(r.person={me}) by_you, SUM(r.person!={me}) to_you FROM {join} WHERE (r.person={me} OR m.person={me}) AND r.person!=m.person AND {where} GROUP BY 1", args):
            people[r["person"]] = r
        for r in s.rows(f"SELECT m.person, r.person who, r.emoji, COUNT(*) n FROM {join} WHERE (r.person={me} OR m.person={me}) AND r.person!=m.person AND {where} GROUP BY 1, 2, 3 ORDER BY 4 DESC", args):
            side, person = ("fav_you", r["person"]) if r["who"] == me else ("fav_them", r["who"])
            people[person].setdefault(side, r["emoji"])
        names = {r["id"]: r["name"] for r in s.rows(f"SELECT id, name FROM person WHERE id IN ({','.join(map(str, people)) or '0'})")}
        top = s.rows(f"SELECT m.id, m.thread, t.title chat, p.name sender, m.person={me} mine, m.ms/1000 ts, m.kind, COALESCE(m.text, m.caption) text, COUNT(*) n, GROUP_CONCAT(r.emoji, '') emoji FROM {join} JOIN thread t ON t.id=m.thread JOIN person p ON p.id=m.person WHERE {where} GROUP BY m.id HAVING n>1 ORDER BY n DESC, m.ms DESC LIMIT 100", args)
        for r in top:
            r["text"] = (r["text"] or "")[:300]
        return {
            "emoji": s.rows(f"SELECT r.emoji key, COUNT(*) n, SUM(r.person={me}) by_you, SUM(r.person!={me} AND m.person={me}) to_you, COUNT(DISTINCT r.person) people FROM {join} WHERE {where} GROUP BY 1 ORDER BY 2 DESC LIMIT 300", args),
            "people": sorted(({**r, "name": names.get(k, ""), "n": r["by_you"] + r["to_you"]} for k, r in people.items()), key=lambda r: -r["n"])[:500], "top": top,
        }

    return s.cached(("reactions", where, tuple(args)), make)


def shares(s: Store, p: dict) -> dict:
    """Whose posts were sent around in conversations, and which posts more than once."""
    me = _me(s)
    return s.cached("shares", lambda: {
        "accounts": s.rows(f"SELECT o.username, a.name, a.following, a.follower, o.n, o.by_you, o.n-o.by_you by_others, o.chats, o.first, o.last FROM (SELECT LOWER(m.owner) username, COUNT(*) n, SUM(m.person={me}) by_you, COUNT(DISTINCT m.thread) chats, "
                           "MIN(NULLIF(m.ms,0))/1000 first, MAX(m.ms)/1000 last FROM message m WHERE m.owner IS NOT NULL GROUP BY 1 ORDER BY 2 DESC LIMIT 1000) o LEFT JOIN account a ON a.username=o.username ORDER BY o.n DESC"),
        "accounts_n": s.one("SELECT COUNT(DISTINCT LOWER(owner)) FROM message"),
        "posts": s.rows(f"SELECT m.link, MAX(m.owner) owner, SUBSTR(MAX(m.caption),1,300) caption, MAX(m.kind) kind, COUNT(*) n, SUM(m.person={me}) by_you, COUNT(DISTINCT m.thread) chats, MAX(m.ms)/1000 last FROM message m WHERE m.kind IN ('reel','post') AND m.link IS NOT NULL GROUP BY 1 HAVING n>1 ORDER BY n DESC, last DESC LIMIT 200"),
        "senders": s.rows(f"SELECT p.name, m.person={me} mine, COUNT(*) n, SUM(m.kind='reel') reels, SUM(m.kind='post') posts, SUM(m.kind='story') stories, COUNT(DISTINCT LOWER(m.owner)) accounts, MAX(m.ms)/1000 last FROM message m JOIN person p ON p.id=m.person WHERE m.kind IN ('reel','post','story') GROUP BY m.person ORDER BY 3 DESC LIMIT 500"),
    })


def word(s: Store, p: dict) -> dict:
    """How often a word or phrase was written, by whom and when."""
    if len(p.get("q", "").strip()) < 2:
        return {"n": 0}
    where, args = _message_where(s, {"q": p["q"], "mkind": "text"})
    me = _me(s)

    def make() -> dict:
        edge = lambda d: s.rows(f"SELECT m.id, m.thread, m.ms/1000 ts, m.text, p.name sender, m.person={me} mine FROM message m JOIN person p ON p.id=m.person WHERE m.ms>0 AND {where} ORDER BY m.ms {d} LIMIT 1", args)
        out = s.rows(f"SELECT COUNT(*) n, SUM(m.person={me}) by_you, COUNT(DISTINCT m.thread) chats, COUNT(DISTINCT m.person) people FROM message m WHERE {where}", args)[0]
        if not out["n"]:
            return out
        return {**out, "first": edge("ASC"), "last": edge("DESC"), "years": s.rows(f"SELECT {YEAR.format(t='m.lt')} k, COUNT(*) n, SUM(m.person={me}) by_you FROM message m WHERE m.ms>0 AND {where} GROUP BY 1 ORDER BY 1 DESC", args),
                "senders": s.rows(f"SELECT p.name, m.person={me} mine, COUNT(*) n FROM message m JOIN person p ON p.id=m.person WHERE {where} GROUP BY m.person ORDER BY 3 DESC LIMIT 12", args),
                "threads": s.rows(f"SELECT t.id thread, t.title name, COUNT(*) n FROM message m JOIN thread t ON t.id=m.thread WHERE {where} GROUP BY 1 ORDER BY 3 DESC LIMIT 12", args)}

    return s.cached(("word", tuple(args)), make)


# ------------------------------------------------------------------- timeline

def habits(s: Store, p: dict) -> dict:
    """When the user is active: sessions, days in a row, parts of the day and weekdays."""
    _sessions(s)
    _replies(s)
    me = _me(s)
    w: list[str] = ["1"]
    a: list = []
    _when({k: v for k, v in p.items() if k in ("from", "to")}, "lt", w, a)
    when = " AND ".join(w)

    def make() -> dict:
        one = s.rows(f"SELECT COUNT(*) n, SUM(secs) secs, median(CASE WHEN n>1 THEN secs END) median, SUM(n=1) single, MAX(secs) longest, AVG(n) actions, COUNT(DISTINCT lt/86400) days, MIN(lt) first, MAX(lt) last FROM session WHERE {when}", a)[0]
        if not one["n"]:
            return {"sessions": one}
        days = [r["d"] for r in s.rows(f"SELECT DISTINCT lt/86400 d FROM session WHERE {when} ORDER BY 1", a)]
        streak, pause = _streak(days), _pause(days)
        run, d = 0, days[-1]
        known = set(days)
        while d in known:
            run, d = run + 1, d - 1
        parts: dict[str, dict[int, dict]] = {}
        for name, key in (("hours", HOUR.format(t="lt")), ("weekdays", WEEKDAY.format(t="lt"))):
            rows: dict[int, dict] = {i: {"k": i, "sent": 0, "received": 0, "likes": 0, "hidden": 0, "other": 0, "sessions": 0, "minutes": 0, "reply": None} for i in range(24 if name == "hours" else 7)}
            for sql, args in (
                (f"SELECT {key} k, SUM(person={me}) sent, SUM(person!={me}) received FROM message WHERE ms>0 AND kind!='reaction' AND {when} GROUP BY 1", a),
                (f"SELECT {key} k, SUM(kind='like') likes, SUM(kind='not_interested') hidden, SUM(kind IN ({MINE}) AND kind!='like') other FROM event WHERE ts>0 AND {when} GROUP BY 1", a),
                (f"SELECT {key} k, COUNT(*) sessions, SUM(secs)/60 minutes FROM session WHERE {when} GROUP BY 1", a), (f"SELECT {key} k, median(secs) reply FROM reply WHERE person={me} AND {when} GROUP BY 1", a),
            ):
                for r in s.rows(sql, args):
                    rows[r["k"]].update(r)
            parts[name] = rows
        long = s.rows(f"SELECT lt, secs, n FROM session WHERE {when} ORDER BY secs DESC LIMIT 10", a)
        return {"sessions": one, "span": days[-1] - days[0] + 1, "streak": streak[0], "streak_end": _dstr(streak[1]), "run": run, "pause": pause[0], "pause_end": _dstr(pause[1]), "longest": [{**r, "day": _dstr(r["lt"] // DAY)} for r in long], **{k: list(v.values()) for k, v in parts.items()}}

    return s.cached(("habits", when, tuple(a)), make)


def firsts(s: Store, p: dict) -> dict:
    """Dated firsts, round numbers and extremes. Each one says where to look it up."""

    def make() -> list[dict]:
        me = _me(s)
        out: list[dict] = []
        marks = ",".join("?" * len(SKIP_FOLDERS))

        def add(group: str, what: str, lt: int | None, text: str = "", view: str = "", **params: Any) -> None:
            if lt and lt > DAY:
                out.append({"group": group, "what": what, "lt": lt, "text": text, "view": view or "day", "params": params or {"d": _dstr(lt // DAY)}})

        for what, test in (("First message you wrote", "m.person=?"), ("First message you received", "m.person!=?")):
            for r in s.rows(f"SELECT m.id, m.thread, m.lt, t.title, m.text FROM message m JOIN thread t ON t.id=m.thread WHERE m.ms>0 AND m.kind!='reaction' AND {test} AND t.folder NOT IN ({marks}) ORDER BY m.ms LIMIT 1", (me, *SKIP_FOLDERS)):
                add("Firsts", what, r["lt"], f"{r['title']}: {r['text'] or 'no text'}"[:200], "messages", thread=r["thread"], around=r["id"])
        for kind, what in (("like", "First liked post"), ("story_like", "First liked story"), ("comment", "First comment"), ("saved", "First saved post"), ("not_interested", "First post marked not interested"), ("poll", "First poll answered")):
            for r in s.rows("SELECT e.lt, a.username, e.title, e.text FROM event e LEFT JOIN account a ON a.id=e.acc WHERE e.kind=? AND e.ts>0 ORDER BY e.ts LIMIT 1", (kind,)):
                add("Firsts", what, r["lt"], " ".join(x for x in ("@" + r["username"] if r["username"] else "", r["title"] or r["text"] or "") if x)[:200])
        for rel, what in (("following", "First account you followed, of those you still follow"), ("follower", "First follower who is still there")):
            for r in s.rows("SELECT r.lt, a.username, a.name FROM rel r JOIN account a ON a.id=r.acc WHERE r.rel=? AND r.ts>0 ORDER BY r.ts LIMIT 1", (rel,)):
                add("Firsts", what, r["lt"], r["name"] or "@" + r["username"], "follow", list="following" if rel == "following" else "followers", sort="since", dir="asc")
        for r in s.rows("SELECT lt, kind FROM media WHERE ts>0 AND kind!='profile photo' ORDER BY ts LIMIT 1"):
            add("Firsts", "First upload in the export", r["lt"], r["kind"].capitalize())
        for e in [e for e in _security_events(s) if e["lt"]][-1:]:
            add("Firsts", "First login or account event", e["lt"], ", ".join(x for x in (e["type"], e["device"], e["place"]) if x), "security")

        for table, where, what in (("message", f"person={me} AND ms>0 AND kind!='reaction'", "message you wrote"), ("event", "kind='like' AND ts>0", "liked post")):
            n = s.one(f"SELECT COUNT(*) FROM {table} WHERE {where}")
            for mark in (100, 1000, 5000, 10_000, 25_000, 50_000, 100_000, 250_000, 500_000, 1_000_000):
                if mark <= n:
                    add("Round numbers", f"{mark:,}th {what}", s.one(f"SELECT lt FROM {table} WHERE {where} ORDER BY lt LIMIT 1 OFFSET ?", (mark - 1,)))
        followers = [r["lt"] for r in s.rows("SELECT lt FROM rel WHERE rel='follower' AND ts>0 ORDER BY ts")]
        for mark in (100, 250, 500, 1000, 5000, 10_000, 100_000):
            if mark <= len(followers):
                add("Round numbers", f"{mark:,}th follower who is still there", followers[mark - 1])

        def busiest(what: str, noun: str, table: str, where: str) -> None:
            for r in s.rows(f"SELECT lt/86400 d, COUNT(*) n FROM {table} WHERE {where} GROUP BY 1 ORDER BY 2 DESC LIMIT 1"):
                if r["n"] > 1:
                    add("Records", what, r["d"] * DAY + 1, f"{r['n']:,} {noun}")

        busiest("Day with the most messages", "messages", "message", "ms>0 AND kind!='reaction'")
        busiest("Day you wrote the most", "messages", "message", f"ms>0 AND kind!='reaction' AND person={me}")
        busiest("Day with the most likes", "liked posts", "event", "ts>0 AND kind='like'")
        busiest("Day with the most new followers", "people, counting only those still there", "rel", "ts>0 AND rel='follower'")
        busiest("Day with the most uploads", "photos and videos", "media", "ts>0")
        for r in s.rows("SELECT m.id, m.thread, m.lt, t.title, LENGTH(m.text) n FROM message m JOIN thread t ON t.id=m.thread WHERE m.kind='text' AND m.person=? AND m.ms>0 ORDER BY n DESC LIMIT 1", (me,)):
            add("Records", "Longest message you wrote", r["lt"], f"{r['n']:,} characters, to {r['title']}", "messages", thread=r["thread"], around=r["id"])
        for r in s.rows("SELECT m.id, m.thread, m.lt, t.title, m.secs FROM message m JOIN thread t ON t.id=m.thread WHERE m.secs>0 AND m.ms>0 ORDER BY m.secs DESC LIMIT 1"):
            add("Records", "Longest call", r["lt"], f"{r['secs'] // 60} minutes, {r['title']}", "messages", thread=r["thread"], around=r["id"])
        for r in s.rows("SELECT m.id, m.thread, m.lt, t.title, COUNT(*) n FROM reaction r JOIN message m ON m.id=r.message JOIN thread t ON t.id=m.thread WHERE m.ms>0 GROUP BY m.id HAVING n>1 ORDER BY n DESC, m.ms LIMIT 1"):
            add("Records", "Message with the most reactions", r["lt"], f"{r['n']} reactions in {r['title']}", "messages", thread=r["thread"], around=r["id"])
        for r in s.rows("SELECT e.lt, e.ts-e.posted n, a.username FROM event e LEFT JOIN account a ON a.id=e.acc WHERE e.kind='like' AND e.posted IS NOT NULL ORDER BY n DESC LIMIT 1"):
            add("Records", "Oldest post when you liked it", r["lt"], f"{r['n'] / 31556952:.1f} years old" + (f", by @{r['username']}" if r["username"] else ""))
        h = habits(s, {})
        if h.get("streak"):
            for x in h["longest"][:1]:
                add("Records", "Longest session", x["lt"], f"{x['secs'] // 60} minutes, {x['n']} messages, likes and other actions")
            add("Records", "Most active days in a row", _day(h["streak_end"]), f"{h['streak']} days, ending then")
            if h["pause"]:
                add("Records", "Longest time without activity", _day(h["pause_end"]), f"{h['pause']:,} days, ending then")
        return out

    return {"rows": s.cached("firsts", make)}


def _day(text: str) -> int:
    return (date.fromisoformat(text) - date(1970, 1, 1)).days * DAY + 1


# ------------------------------------------------------------------ about you

def networks(s: Store, p: dict) -> dict:
    """Internet addresses, with the places and devices seen on each."""

    def make() -> dict:
        ips: dict[str, dict] = {}
        years: dict[str, dict] = defaultdict(lambda: {"n": 0, "places": set(), "devices": set(), "ips": set()})
        seen: Counter = Counter()
        for e in _security_events(s):
            y = years[_dstr(e["lt"] // DAY)[:4]]
            y["n"] += 1
            for key, group in (("place", "places"), ("device", "devices"), ("ip", "ips")):
                if e[key]:
                    y[group].add(e[key])
            if e["place"] and e["device"]:
                seen[e["place"], e["device"]] += 1
            if e["ip"]:
                r = ips.setdefault(e["ip"], {"key": e["ip"], "n": 0, "first": e["ts"], "last": e["ts"], "places": set(), "devices": set()})
                r["n"] += 1
                r["first"], r["last"] = min(r["first"], e["ts"]), max(r["last"], e["ts"])
                for key, group in (("place", "places"), ("device", "devices")):
                    if e[key]:
                        r[group].add(e[key])
        flat = lambda r: {k: sorted(v) if isinstance(v, set) else v for k, v in r.items()}
        return {
            "ips": sorted(map(flat, ips.values()), key=lambda r: -r["last"])[:2000], "years": [{"k": k, **{a: len(b) if isinstance(b, set) else b for a, b in v.items()}} for k, v in sorted(years.items(), reverse=True) if k > "1970"],
            "pairs": [{"place": a, "device": b, "n": n} for (a, b), n in seen.most_common(200)],
        }

    return s.cached("networks", make)


def person(s: Store, p: dict) -> dict:
    """The side panel: what insights.person knows, plus the figures of the activity and of the conversation."""
    out = insights.person(s, p)
    if out.get("username") and out.get("likes", 0) + out.get("story_likes", 0) + out.get("comments", 0):
        out["figures"] = event_figures(s, {"user": out["username"], "kind": "like,story_like,comment"})
    if out.get("friend"):
        out["writing"] = chat_figures(s, {"thread": str(out["friend"]["thread"])})
    return out


ROUTES = {f.__name__: f for f in (person, event_figures, recent, periods, follow_history, people_groups, chat_figures, members, group_chats, calls, reactions, shares, word, habits, firsts, networks)}
