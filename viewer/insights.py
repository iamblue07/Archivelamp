"""Summaries built from the raw rows: people, conversations, days, years, devices and companies.

Everything here is derived from the export with plain counting. Nothing is guessed beyond what
each docstring says, and "now" always means the newest entry in the export, not today's date.
"""
from __future__ import annotations

import re
from collections import Counter, defaultdict
from datetime import date, datetime, timezone
from itertools import islice
from typing import Any

from .parsing import extract, flatten, fold
from .queries import (_EMOJI, _STOP, _WORD, BadRequest, _int, _like, _loads, account, event_rows, newest_texts, people_counts, security)
from .store import Store
from .topics import FRIENDS

DAY = 86400
GONE = {"instagram user", "instagrammer", "utilizator instagram", "facebook user"}  # shown when an account was deleted
_NOTICE = {"edited", "attachment", "sent", "message", "unsent"}  # words Instagram itself puts in messages
SKIP_FOLDERS = ("message_requests", "broadcast")
MINE = "'like','comment_like','story_like','saved','comment','poll','quiz','question','slider','repost'"  # things the user did on purpose


def _now(s: Store) -> int:
    hi = s.one("SELECT MAX(lt) FROM message") or 0
    return max(hi, s.info.get("last") or 0)


def _dstr(day: int) -> str:
    return datetime.fromtimestamp(day * DAY, timezone.utc).strftime("%Y-%m-%d")


# ------------------------------------------------------------------ friends

def friends(s: Store, lo: int = 0, hi: int = 1 << 60) -> list[dict]:
    """One summary per one-to-one chat, built in a single pass over the messages."""

    def make() -> list[dict]:
        me = s.info.get("me") or 0
        marks = ",".join("?" * len(SKIP_FOLDERS))
        info = {r["id"]: r for r in s.rows(
            f"SELECT t.id, t.title, a.username FROM thread t LEFT JOIN account a ON a.id=t.acc WHERE t.size<=2 AND t.count>0 AND t.folder NOT IN ({marks})", SKIP_FOLDERS)}
        out: dict[int, dict] = {}
        cur = s.db.execute(
            "SELECT m.thread, m.ms, m.lt, m.person, m.kind, m.id FROM message m JOIN thread t ON t.id=m.thread "
            f"WHERE t.size<=2 AND t.folder NOT IN ({marks}) AND m.kind!='reaction' AND m.ms>0 AND m.lt>=? AND m.lt<? ORDER BY m.thread, m.ms, m.id", (*SKIP_FOLDERS, lo, hi))
        f: dict[str, Any] | None = None
        tid = prev_ms = prev_day = prev_mine = None
        streak = 0
        for thread, ms, lt, person, kind, mid in cur:
            if thread != tid:
                tid, prev_ms, prev_day, streak = thread, None, None, 0
                f = out[tid] = {"total": 0, "sent": 0, "days": 0, "streak": 0, "reels_in": 0, "reels_out": 0, "starts_me": 0,
                                "starts": 0, "gap": 0, "gap_end": 0, "first": ms // 1000, "first_id": mid, "months": Counter(), "wait_me": [], "wait_them": []}
            mine = person == me
            day = lt // DAY
            f["total"] += 1
            f["sent"] += mine
            if kind in ("reel", "post"):
                f["reels_out" if mine else "reels_in"] += 1
            if day != prev_day:
                f["days"] += 1
                f["months"][day] += 0
                streak = streak + 1 if prev_day is not None and day == prev_day + 1 else 1
                if streak > f["streak"]:
                    f["streak"] = streak
                prev_day = day
            f["months"][day] += 1
            if prev_ms is None or ms - prev_ms > 12 * 3600_000:
                f["starts"] += 1
                f["starts_me"] += mine
            elif mine != prev_mine:
                f["wait_me" if mine else "wait_them"].append(ms - prev_ms)
            if prev_ms is not None and (ms - prev_ms) // 1000 > f["gap"]:
                f["gap"], f["gap_end"] = (ms - prev_ms) // 1000, ms // 1000
            prev_ms, prev_mine = ms, mine
            f["last"], f["last_id"], f["last_mine"], f["last_lt"] = ms // 1000, mid, mine, lt
        rows = []
        now = _now(s) // DAY
        for i, f in out.items():
            if i not in info:
                continue
            days = f.pop("months")
            med = lambda x: sorted(x)[len(x) // 2] // 1000 if x else None
            f["reply_me"], f["reply_them"] = med(f.pop("wait_me")), med(f.pop("wait_them"))
            f["received"] = f["total"] - f["sent"]
            f["recent"] = sum(n for d, n in days.items() if d > now - 60)
            f["before"] = sum(n for d, n in days.items() if now - 425 < d <= now - 60)
            by_month: Counter = Counter()
            for d, n in days.items():
                by_month[_dstr(d)[:7]] += n
            f["peak"] = by_month.most_common(1)[0][0]
            best = max(days, key=lambda d: days[d])
            f["best_day"], f["best_day_n"] = _dstr(best), days[best]
            title = info[i]["title"]
            rows.append({"thread": i, "name": title, "username": info[i]["username"], "gone": title.strip().lower() in GONE, **f})
        rows.sort(key=lambda r: -r["total"])
        return rows

    return s.cached(("friends", lo, hi), make)


def _text(s: Store, mid: int) -> str:
    r = s.rows("SELECT text, caption, kind FROM message WHERE id=?", (mid,))
    return (r[0]["text"] or r[0]["caption"] or "") if r else ""


def _open_question(s: Store, f: dict) -> dict | None:
    """The question a chat ended on: anywhere in the last few messages, as long as the other side never wrote after it."""
    for m in s.rows("SELECT id, person, kind, text FROM message WHERE thread=? AND kind!='reaction' ORDER BY ms DESC, id LIMIT 6", (f["thread"],)):
        if (m["person"] == (s.info.get("me") or 0)) != bool(f["last_mine"]):
            return None
        if m["kind"] == "text" and "?" in (m["text"] or "") and "http" not in m["text"]:
            return m
    return None


def friendships(s: Store, p: dict) -> dict:
    """One-to-one chats with their history, busiest first."""
    sort = p.get("sort") if p.get("sort") in ("name", "total", "sent", "days", "streak", "first", "last", "reels_in", "reels_out", "recent") else "total"
    key = (lambda f: fold(f["name"])) if sort == "name" else (lambda f: f.get(sort) or 0)
    rows = sorted((f for f in friends(s) if fold(p.get("q", "")) in fold(f["name"] + " " + (f["username"] or ""))), key=key, reverse=p.get("dir") != "asc")
    off, limit = max(0, _int(p, "offset")), max(1, min(_int(p, "limit", 24), 200))
    return {"rows": rows[off:off + limit], "total": len(rows)}


def circle(s: Store, p: dict) -> dict:
    """Closest people: two-way chatting counts most, then likes, story likes and comments for people who follow the user."""
    lo = _now(s) - 365 * DAY if p.get("period") == "year" else 0

    def make() -> dict:
        people: dict[str, dict] = {}
        for f in friends(s, lo):
            if f["gone"] or not f["sent"] or not f["received"]:
                continue
            key = f["username"] or f"#{f['thread']}"
            e = people.setdefault(key, {"name": f["name"], "username": f["username"], "thread": f["thread"], "messages": 0, "likes": 0, "score": 0.0})
            e["messages"] += f["total"]
            e["score"] += 2 * min(f["sent"], f["received"]) + .15 * f["total"]
        for r in s.rows(
            "SELECT a.username, a.name, SUM(e.kind='like') l, SUM(e.kind='story_like') sl, SUM(e.kind='comment') c, SUM(e.kind='comment_like') cl "
            "FROM event e JOIN account a ON a.id=e.acc WHERE a.follower=1 AND e.lt>=? AND e.kind IN ('like','story_like','comment','comment_like') GROUP BY a.id", (lo,)):
            e = people.setdefault(r["username"], {"name": r["name"] or r["username"], "username": r["username"], "thread": None, "messages": 0, "likes": 0, "score": 0.0})
            e["likes"] = r["l"] + r["sl"]
            e["score"] += 2 * r["l"] + 3 * r["sl"] + 4 * r["c"] + r["cl"]
        rows = sorted(people.values(), key=lambda e: -e["score"])[:42]
        for r in rows:
            r["score"] = round(r["score"])
        return {"rows": rows}

    return s.cached(("circle", lo), make)


def bonds(s: Store, p: dict) -> dict:
    """Conversations that grew or stopped, open questions, message requests and chats with deleted accounts."""

    def make() -> dict:
        now = _now(s)
        real = [f for f in friends(s) if not f["gone"]]
        both = [f for f in real if f["sent"] and f["received"]]
        ago = lambda f: (now - f["last_lt"]) // DAY
        slim = lambda f, **x: {k: f[k] for k in ("thread", "name", "username", "total", "sent", "received", "first", "last", "peak")} | x
        drifted = sorted((f for f in both if f["total"] >= 100 and ago(f) > 180), key=lambda f: -f["total"])
        closer = sorted((f for f in both if f["recent"] >= 25 and f["recent"] / 60 > 1.5 * f["before"] / 365), key=lambda f: -(f["recent"] / 60) / (f["before"] / 365 + .15))
        waiting_me, waiting_them = [], []
        for f in both:
            if ago(f) >= 2:
                q = _open_question(s, f)
                if q:
                    (waiting_them if f["last_mine"] else waiting_me).append(slim(f, text=q["text"][:300], message=q["id"]))
        gone = [f for f in friends(s) if f["gone"]]
        requests = s.rows("SELECT id AS thread, title AS name, count, last FROM thread WHERE folder='message_requests' AND count>0 ORDER BY last DESC LIMIT 100")
        for r in requests:
            t = s.rows("SELECT id, text, caption, kind FROM message WHERE thread=? AND kind!='reaction' ORDER BY ms LIMIT 1", (r["thread"],))
            r["text"] = ((t[0]["text"] or t[0]["caption"] or "") if t else "")[:300]
        return {
            "drifted": [slim(f, quiet=ago(f)) for f in drifted[:12]],
            "closer": [slim(f, recent=f["recent"], before=round(f["before"] / 365 * 60)) for f in closer[:8]],
            "waiting_me": sorted(waiting_me, key=lambda f: -f["last"])[:20], "waiting_them": sorted(waiting_them, key=lambda f: -f["last"])[:20],
            "gone": [slim(f) for f in gone if f["total"] >= 10][:12], "requests": requests,
        }

    return s.cached("bonds", make)


def voice(s: Store, p: dict) -> dict:
    """Words the user writes far more often than the people they chat with, plus favourite emoji."""

    def make() -> dict:
        me = s.info.get("me") or 0
        mine: Counter = Counter()
        other: Counter = Counter()
        emoji: Counter = Counter()
        for person, text in newest_texts(s):
            words = _WORD.findall(text.lower())
            if person == me:
                mine.update(words)
                if not text.isascii():
                    emoji.update(_EMOJI.findall(text))
            else:
                other.update(words)
        a, b = sum(mine.values()) or 1, sum(other.values()) or 1
        floor = max(8, a // 6000)
        rows = [{"key": w, "n": n, "x": round((n / a) / ((other[w] + 3) / b), 1)} for w, n in mine.items() if n >= floor and w not in _STOP and w not in _NOTICE and "http" not in w and "www" not in w]
        rows.sort(key=lambda r: -r["x"] * min(r["n"], 150) ** .6)
        return {"words": rows[:14], "emoji": [{"key": k, "n": n} for k, n in emoji.most_common(10)], "written": a}

    return s.cached("voice", make)


# --------------------------------------------------------------------- days

def _day_bounds(d: str) -> tuple[int, int]:
    try:
        t = int(datetime.strptime(d, "%Y-%m-%d").replace(tzinfo=timezone.utc).timestamp())
    except ValueError as exc:
        raise BadRequest("Dates look like 2024-05-31") from exc
    return t, t + DAY


def day(s: Store, p: dict) -> dict:
    """Everything the export knows about one calendar day."""
    lo, hi = _day_bounds(p.get("d", ""))
    me = s.info.get("me") or 0
    chats = s.rows(
        "SELECT t.id AS thread, t.title AS name, t.size, a.username, COUNT(*) n, SUM(m.person=?) sent, MIN(m.id) first_id FROM message m JOIN thread t ON t.id=m.thread "
        "LEFT JOIN account a ON a.id=t.acc WHERE m.lt>=? AND m.lt<? AND m.kind!='reaction' AND t.folder!='message_requests' GROUP BY t.id ORDER BY n DESC", (me, lo, hi))
    for c in chats[:6]:
        c["lines"] = s.rows(
            "SELECT m.id, m.text, p.name AS sender, m.person=? AS mine FROM message m JOIN person p ON p.id=m.person WHERE m.thread=? AND m.lt>=? AND m.lt<? AND m.kind='text' "
            "AND length(m.text) BETWEEN 8 AND 240 ORDER BY m.ms LIMIT 3", (me, c["thread"], lo, hi))
    kinds = {r["kind"]: r["n"] for r in s.rows("SELECT kind, COUNT(*) n FROM event WHERE lt>=? AND lt<? GROUP BY kind", (lo, hi))}
    sec = [e for e in _security_events(s) if lo <= e["lt"] < hi]
    return {
        "date": p["d"], "chats": chats[:30], "kinds": kinds,
        "media": _loads(s.rows("SELECT uri, kind, ts, caption, likes, insights FROM media WHERE lt>=? AND lt<? ORDER BY ts", (lo, hi)), "insights"),
        "events": event_rows(s, f"e.lt>=? AND e.lt<? AND e.kind IN ({MINE},'search','link')", [lo, hi], "e.ts", 60),
        "follows": _follows(s, lo, hi),
        "changes": _loads(s.rows("SELECT title, extra FROM event WHERE kind='profile_change' AND lt>=? AND lt<?", (lo, hi)), "extra"),
        "places": list(dict.fromkeys(e["place"] for e in sec if e["place"])), "devices": list(dict.fromkeys(e["device"] for e in sec if e["device"])),
    }


def _follows(s: Store, lo: int, hi: int) -> list[dict]:
    rows = s.rows("SELECT a.username, a.name, r.rel, r.ts FROM rel r JOIN account a ON a.id=r.acc WHERE r.rel IN ('follower','following') AND r.ts>=? AND r.ts<?", (lo - 54000, hi + 54000))
    return [r for r in rows if lo <= s.local(r["ts"]) < hi]


def month(s: Store, p: dict) -> dict:
    """What happened on each day of a month, with one of the user's own photos where there is one."""
    m = p.get("m", "")
    lo, _ = _day_bounds(m + "-01")
    y, mo = map(int, m.split("-"))
    hi = int(datetime(y + mo // 12, mo % 12 + 1, 1, tzinfo=timezone.utc).timestamp())
    days: dict[int, dict] = defaultdict(lambda: {"messages": 0, "activity": 0, "media": None, "media_n": 0})
    for r in s.rows("SELECT lt/86400 d, COUNT(*) n FROM message WHERE lt>=? AND lt<? GROUP BY 1", (lo, hi)):
        days[r["d"]]["messages"] = r["n"]
    for r in s.rows(f"SELECT lt/86400 d, COUNT(*) n FROM event WHERE lt>=? AND lt<? AND kind IN ({MINE}) GROUP BY 1", (lo, hi)):
        days[r["d"]]["activity"] = r["n"]
    for r in s.rows("SELECT lt/86400 d, MIN(uri) uri, COUNT(*) n FROM media WHERE lt>=? AND lt<? GROUP BY 1", (lo, hi)):
        days[r["d"]].update(media=r["uri"], media_n=r["n"])
    span = s.cached("span", lambda: (_first(s), _now(s)))
    return {"days": {_dstr(d): v for d, v in days.items()}, "first": _dstr(span[0] // DAY), "last": _dstr(span[1] // DAY)}


def _first(s: Store) -> int:
    a = s.one("SELECT MIN(lt) FROM event WHERE ts>0 AND kind NOT IN ('login','account_event','logout')") or 0
    b = s.one("SELECT MIN(NULLIF(lt,0)) FROM message") or a
    return min(a or b, b)


def on_this_day(s: Store, p: dict) -> dict:
    """The same calendar date in every year before the newest entry."""
    md = p.get("md", "")
    if not re.fullmatch(r"\d\d-\d\d", md):
        raise BadRequest("Dates look like 05-31")
    first, last = _first(s), _now(s)
    out = []
    for y in range(int(_dstr(last // DAY)[:4]), int(_dstr(first // DAY)[:4]) - 1, -1):
        try:
            date(y, int(md[:2]), int(md[3:]))
        except ValueError:
            continue
        d = day(s, {"d": f"{y}-{md}"})
        if d["chats"] or d["events"] or d["media"] or d["follows"]:
            d["events"] = d["events"][:6]
            d["chats"] = d["chats"][:3]
            out.append(d)
    return {"years": out}


def years(s: Store, p: dict) -> dict:
    """One portrait per year: who, what, where."""

    def make() -> list[dict]:
        out: dict[str, dict] = defaultdict(dict)
        Y = "strftime('%Y', {}, 'unixepoch')"
        for r in s.rows(f"SELECT {Y.format('lt')} y, SUM(kind='like') likes, SUM(kind='comment') comments, SUM(kind='saved') saved, SUM(kind='story_like') story_likes FROM event WHERE ts>0 GROUP BY 1"):
            if r["likes"] or r["comments"] or r["story_likes"]:
                out[r.pop("y")].update(r)
        for r in s.rows(f"SELECT {Y.format('lt')} y, COUNT(*) n, SUM(person=?) sent FROM message WHERE ms>0 AND kind!='reaction' GROUP BY 1", (s.info.get("me") or 0,)):
            out[r["y"]].update(messages=r["n"], sent=r["sent"])
        for r in s.rows(f"SELECT y, username, name, n FROM (SELECT {Y.format('e.lt')} y, a.username, a.name, COUNT(*) n, ROW_NUMBER() OVER (PARTITION BY {Y.format('e.lt')} ORDER BY COUNT(*) DESC) k "
                        "FROM event e JOIN account a ON a.id=e.acc WHERE e.kind='like' AND e.ts>0 GROUP BY 1,2) WHERE k=1"):
            out[r["y"]]["top_account"] = r
        for r in s.rows(f"SELECT y, topic, n FROM (SELECT {Y.format('lt')} y, topic, COUNT(*) n, ROW_NUMBER() OVER (PARTITION BY {Y.format('lt')} ORDER BY COUNT(*) DESC) k "
                        "FROM event WHERE kind IN ('like','saved') AND ts>0 AND topic IS NOT NULL AND topic!=? GROUP BY 1,2) WHERE k=1", (FRIENDS,)):
            if r["n"] >= 5:
                out[r["y"]]["topic"] = r
        marks = ",".join("?" * len(SKIP_FOLDERS))
        for r in s.rows(f"SELECT y, thread, name, username, n FROM (SELECT {Y.format('m.lt')} y, t.id thread, t.title name, a.username, COUNT(*) n, ROW_NUMBER() OVER (PARTITION BY {Y.format('m.lt')} ORDER BY COUNT(*) DESC) k "
                        f"FROM message m JOIN thread t ON t.id=m.thread LEFT JOIN account a ON a.id=t.acc WHERE t.size<=2 AND t.folder NOT IN ({marks}) AND m.ms>0 AND m.kind!='reaction' GROUP BY 1,2) WHERE k=1", SKIP_FOLDERS):
            out[r["y"]]["top_chat"] = r
        for r in s.rows(f"SELECT {Y.format('ts')} y, SUM(rel='follower') followers, SUM(rel='following') following FROM rel WHERE ts>0 AND rel IN ('follower','following') GROUP BY 1"):
            out[r["y"]].update(new_followers=r["followers"], new_following=r["following"])
        for r in s.rows("SELECT uri, lt, kind FROM media WHERE lt>0 ORDER BY COALESCE(likes, 0) DESC, lt"):
            y = out[_dstr(r["lt"] // DAY)[:4]]
            y["media_n"] = y.get("media_n", 0) + 1
            y.setdefault("media", [])
            if len(y["media"]) < 12:
                y["media"].append(r["uri"])
        for r in _loads(s.rows("SELECT lt, title, extra FROM event WHERE kind='profile_change' AND lt>0 ORDER BY lt"), "extra"):
            out[_dstr(r["lt"] // DAY)[:4]].setdefault("changes", []).append({"what": r["title"], "to": (r["extra"] or {}).get("New value", ""), "from": (r["extra"] or {}).get("Previous value", "")})
        seen: set[str] = set()
        for e in reversed(_security_events(s)):
            for key in ("place", "device"):
                if e[key] and e[key] not in seen and e["lt"]:
                    seen.add(e[key])
                    out[_dstr(e["lt"] // DAY)[:4]].setdefault("new_" + key, []).append(e[key])
        return [{"year": y, **v} for y, v in sorted(out.items(), reverse=True) if any(v.get(k) for k in ("likes", "messages", "media", "new_followers"))]

    return {"rows": s.cached("years", make)}


# ----------------------------------------------------------------- the file

def _security_events(s: Store) -> list[dict]:
    def make() -> list[dict]:
        security(s, {"limit": "1"})
        return [{**e, "lt": s.local(e["ts"]), "device": "" if e["device"] == "Meta’s own servers" else e["device"]} for e in s.cache["security"]["events"]]

    return s.cached("security_events", make)


def footprint(s: Store, p: dict) -> dict:
    """Places and devices as Meta logged them, newest first."""

    def make() -> dict:
        out: dict[str, dict[str, dict]] = {"places": {}, "devices": {}}
        for e in _security_events(s):
            for g, k in (("places", "place"), ("devices", "device")):
                if e[k]:
                    r = out[g].setdefault(e[k], {"key": e[k], "n": 0, "first": e["ts"], "last": e["ts"]})
                    r["n"] += 1
                    r["first"], r["last"] = min(r["first"], e["ts"]), max(r["last"], e["ts"])
        return {g: sorted(v.values(), key=lambda r: -r["last"]) for g, v in out.items()} | {"ips": len({e["ip"] for e in _security_events(s) if e["ip"]}), "events": len(_security_events(s))}

    return s.cached("footprint", make)


_EVENT_WORDS = {
    "PURCHASE": "Purchase", "ADD_TO_CART": "Added to cart", "VIEW_CONTENT": "Viewed a product or page", "PAGE_VIEW": "Opened a page", "SEARCH": "Search",
    "ACTIVATE_APP": "Opened their app", "COMPLETE_REGISTRATION": "Signed up", "LEAD": "Filled in a form", "INITIATE_CHECKOUT": "Started a checkout", "SUBSCRIBE": "Subscribed",
    "ADD_TO_WISHLIST": "Saved a product", "CONTACT": "Contacted them", "INSTALL": "Installed their app", "LOGIN": "Logged in", "CUSTOM": "Custom event (not described)",
}


def trackers(s: Store, p: dict) -> dict:
    """Companies that reported the user's behaviour outside Instagram, in plain words."""

    def make() -> dict:
        sites: dict[str, dict] = {}
        for r in s.rows("SELECT title, ts, json_extract(extra,'$.Event') ev FROM event WHERE kind='offsite'"):
            x = sites.setdefault(r["title"], {"key": r["title"], "n": 0, "first": 0, "last": 0, "what": Counter()})
            x["n"] += 1
            if r["ts"]:
                x["first"] = min(x["first"] or r["ts"], r["ts"])
                x["last"] = max(x["last"], r["ts"])
            if r["ev"]:
                x["what"][_EVENT_WORDS.get(r["ev"].upper(), r["ev"].replace("_", " ").lower())] += 1
        rows = sorted(sites.values(), key=lambda x: -x["n"])
        for x in rows:
            x["what"] = x["what"].most_common()
        ads = s.rows("SELECT a.username AS username, a.name, COUNT(*) n, MAX(e.ts) last FROM event e JOIN account a ON a.id=e.acc WHERE e.kind IN ('ad_view','ad_click') GROUP BY a.id ORDER BY n DESC LIMIT 24")
        return {"sites": rows, "events": sum(x["n"] for x in rows), "ads": ads, "ads_seen": s.one("SELECT COUNT(*) FROM event WHERE kind='ad_view'"),
                "advertisers": s.one("SELECT COUNT(DISTINCT title) FROM event WHERE kind='advertiser'"), "hidden": s.one("SELECT COUNT(*) FROM event WHERE kind='ad_hidden'")}

    return s.cached("trackers", make)


def identity(s: Store, p: dict) -> dict:
    """Name, contact details and sign-up data, pulled from the small profile files."""
    f: dict[str, Any] = {}
    for r in s.rows("SELECT id, path FROM file WHERE size<200000 AND error IS NULL AND (path LIKE 'personal_information/%' OR path LIKE '%signup_details%')"):
        name = r["path"].rsplit("/", 1)[-1][:-5]
        if name in ("personal_information", "signup_details", "confirmed_emails", "possible_emails", "confirmed_mobile_numbers", "profile_based_in"):
            for raw in islice(s.raw_records(r["id"]), 5):
                rec = extract(raw)
                f.setdefault(name, []).append({**rec.fields, **{k: {"ts": t} for k, t in rec.times.items()}})
                if name == "profile_based_in":
                    f[name][-1].update({a.split(" › ")[-1]: b for a, b, _ in flatten(raw)})
    return {"facts": f, "photo": s.one("SELECT uri FROM media WHERE kind='profile photo' ORDER BY ts DESC LIMIT 1")}


# ------------------------------------------------------------ people details

def person(s: Store, p: dict) -> dict:
    """Everything between the user and one account or one chat."""
    out: dict[str, Any] = {}
    tid = _int(p, "thread")
    if p.get("user"):
        out = account(s, p)
        tid = tid or (out["threads"][0]["id"] if out["threads"] else 0)
        acc = out["id"]
        out["by_year"] = s.rows("SELECT strftime('%Y', lt, 'unixepoch') y, COUNT(*) n FROM event WHERE acc=? AND ts>0 AND kind IN ('like','story_like','comment') GROUP BY 1 ORDER BY n DESC", (acc,))
        out["first_like"] = event_rows(s, "e.acc=? AND e.kind='like'", [acc], "e.ts", 1)
        out["events"] = event_rows(s, "e.acc=? AND e.kind NOT IN ('suggested')", [acc], "e.ts DESC", 12)
        out["rank"] = 1 + s.one("SELECT COUNT(*) FROM account WHERE likes>?", (out["likes"],)) if out["likes"] else None
        out["my_shares"] = s.rows("SELECT t.id AS thread, t.title AS name, COUNT(*) n FROM message m JOIN thread t ON t.id=m.thread WHERE m.owner=? COLLATE NOCASE AND m.person=? GROUP BY t.id ORDER BY n DESC LIMIT 5", (out["username"], s.info.get("me") or 0))
    if tid:
        f = next((f for f in friends(s) if f["thread"] == tid), None)
        if f:
            out["friend"] = {**f, "first_text": _text(s, f["first_id"])[:300], "last_text": _text(s, f["last_id"])[:300]}
            out["emoji"] = s.rows("SELECT r.emoji AS key, COUNT(*) n FROM reaction r JOIN message m ON m.id=r.message WHERE m.thread=? GROUP BY 1 ORDER BY n DESC LIMIT 6", (tid,))
    if not out:
        raise BadRequest("Nothing found for this person")
    return out


def cleanup(s: Store, p: dict) -> dict:
    """Accounts the user follows, weakest tie first, with the reasons."""
    now = _now(s)
    rows = s.rows("SELECT username, name, topic, follower, close, following_ts, likes, story_likes, comments, saves, polls, messages, views, last, engaged FROM account WHERE following=1")
    for r in rows:
        quiet = (now - r["last"]) // DAY if r["last"] else None
        r["quiet"] = quiet
        r["weak"] = (0 if r["follower"] else 3) + (3 if not r["engaged"] else 2 if quiet is None or quiet > 730 else 1 if quiet > 365 else 0) - (5 if r["close"] else 0) - (3 if r["messages"] > 20 else 0) - (1 if r["views"] else 0)
    rows = [r for r in rows if r["weak"] >= 2]
    rows.sort(key=lambda r: (-r["weak"], r["engaged"], r["username"]))
    return {"rows": rows[:2000]}


def compare(s: Store, old: dict[str, dict[str, int]]) -> dict:
    """Difference between this export and another one. Works whichever of the two is older."""
    cur: dict[str, dict[str, int]] = {"follower": {}, "following": {}}
    for r in s.rows("SELECT a.username, r.rel, r.ts FROM rel r JOIN account a ON a.id=r.acc WHERE r.rel IN ('follower','following')"):
        cur[r["rel"]][r["username"]] = r["ts"]
    if not old["follower"] and not old["following"]:
        raise BadRequest("That export has no follower lists. Pick one that includes “Followers and following”.")
    newest = lambda x: max([0, *x["follower"].values(), *x["following"].values()])
    a, b = old, cur
    if newest(old) > newest(cur):
        a, b = cur, old
    names = {r["username"]: r["name"] for r in s.rows("SELECT username, name FROM account WHERE follower OR following")}
    rows = lambda users: sorted(({"username": u, "name": names.get(u), "still": u in b["following"] or u in b["follower"], "following": u in b["following"], "follower": u in b["follower"]} for u in users), key=lambda r: r["username"])
    return {"from": newest(a), "to": newest(b), "shared": len(a["follower"].keys() & b["follower"].keys() | a["following"].keys() & b["following"].keys()), "lost": rows(a["follower"].keys() - b["follower"].keys()), "gained": rows(b["follower"].keys() - a["follower"].keys()),
            "dropped": rows(a["following"].keys() - b["following"].keys()), "added": rows(b["following"].keys() - a["following"].keys())}


# ------------------------------------------------------------ topics, search

def topic_cards(s: Store, p: dict) -> dict:
    """Per topic: liked, saved, shown and hidden posts, and the accounts liked most."""
    kinds = {"like": ("like",), "saved": ("saved",), "viewed": ("story_view", "post_view", "video_view"), "hidden": ("not_interested",)}

    def make() -> dict:
        counts: dict[str, dict[str, int]] = {}
        for g, ks in kinds.items():
            counts[g] = {r["topic"]: r["n"] for r in s.rows(f"SELECT topic, COUNT(*) n FROM event WHERE kind IN ({','.join('?' * len(ks))}) AND topic IS NOT NULL GROUP BY 1", ks)}
        tops: dict[str, list] = defaultdict(list)
        for r in s.rows("SELECT topic, username, name, n FROM (SELECT e.topic, a.username, a.name, COUNT(*) n, ROW_NUMBER() OVER (PARTITION BY e.topic ORDER BY COUNT(*) DESC) k "
                        "FROM event e JOIN account a ON a.id=e.acc WHERE e.kind='like' AND e.topic IS NOT NULL GROUP BY 1,2) WHERE k<=4"):
            tops[r["topic"]].append(r)
        return {
            "topics": [{"key": t, "n": n, "saved": counts["saved"].get(t, 0), "viewed": counts["viewed"].get(t, 0), "hidden": counts["hidden"].get(t, 0), "top": tops[t]} for t, n in sorted(counts["like"].items(), key=lambda x: -x[1])],
            "known": sum(counts["like"].values()), "total": s.one("SELECT COUNT(*) FROM event WHERE kind='like'"),
            "tags": s.rows("SELECT t.name AS key, COUNT(*) n FROM event e JOIN event_tag et ON et.event=e.id JOIN tag t ON t.id=et.tag WHERE e.kind='like' AND t.name NOT IN "
                           "('fyp','reels','reel','viral','explore','explorepage','foryou','foryoupage','instagram','trending','instagood','fy','reelsinstagram','viralreels','trendingreels','fypシ','explorepage✨','fypage','reelitfeelit') GROUP BY t.id ORDER BY n DESC LIMIT 60"),
            "meta": s.rows("SELECT title AS key FROM event WHERE kind='meta_topic' AND title IS NOT NULL LIMIT 200"),
        }

    return s.cached("topic_cards", make)


def lookup(s: Store, p: dict) -> dict:
    """Fast suggestions for the search box."""
    q = p.get("q", "").strip().lstrip("@#")
    if not q:
        return {"accounts": [], "threads": [], "tags": []}
    like, start = _like(q), _like(q)[1:]
    return {
        "accounts": s.rows("SELECT username, name, following, follower, likes FROM account WHERE username LIKE ? ESCAPE '\\' OR COALESCE(ns, name) LIKE ? ESCAPE '\\' "
                           "ORDER BY (username LIKE ? ESCAPE '\\' OR COALESCE(ns, name) LIKE ? ESCAPE '\\') * (1 + following + follower) DESC, engaged DESC, username LIMIT 6", (like, like, start, start)),
        "threads": s.rows("SELECT t.id, t.title, t.count, t.size FROM thread t WHERE t.count>0 AND COALESCE(t.ns, t.title) LIKE ? ESCAPE '\\' ORDER BY t.count DESC LIMIT 5", (like,)),
        "tags": s.rows("SELECT name AS key FROM tag WHERE name LIKE ? ESCAPE '\\' ORDER BY length(name) LIMIT 4", (start,)),
    }


# ---------------------------------------------------------------- overview

def home(s: Store, p: dict) -> dict:
    """The overview: which records exist, for which dates, and the main lists in short."""

    def make() -> dict:
        b = bonds(s, {})
        tr = trackers(s, {})
        fp = footprint(s, {})
        records = {r["kind"]: r for r in s.rows("SELECT kind, COUNT(*) n, MIN(NULLIF(ts,0)) first, MAX(ts) last FROM event GROUP BY kind")}
        records["message"] = s.rows("SELECT COUNT(*) n, MIN(NULLIF(ms,0))/1000 first, MAX(ms)/1000 last FROM message WHERE kind!='reaction'")[0]
        records["media"] = s.rows("SELECT COUNT(*) n, MIN(NULLIF(ts,0)) first, MAX(ts) last FROM media")[0]
        return {
            "username": s.info.get("username"), "me": s.me_name, "first": _first(s), "last": _now(s), "people": people_counts(s, {}), "records": records,
            "threads": s.one("SELECT COUNT(*) FROM thread WHERE count>0"), "contacts": s.one("SELECT COUNT(*) FROM contact"), "files": s.one("SELECT COUNT(*) FROM file"),
            "not_back": s.rows("SELECT username, name FROM account WHERE following=1 AND follower=0 ORDER BY following_ts DESC LIMIT 5"),
            "liked": s.rows("SELECT username, name, likes n FROM account WHERE likes>0 ORDER BY likes DESC LIMIT 5"),
            "messaged": [{"thread": f["thread"], "name": f["name"], "username": f["username"], "n": f["total"]} for f in friends(s) if not f["gone"]][:5],
            "topics": [{"key": x["key"], "n": x["n"]} for x in topic_cards(s, {})["topics"] if x["key"] != FRIENDS][:5],
            "companies": [{"key": x["key"], "n": x["n"]} for x in tr["sites"][:5]], "companies_n": len(tr["sites"]),
            "places": [{"key": x["key"], "n": x["n"]} for x in sorted(fp["places"], key=lambda x: -x["n"])[:5]], "places_n": len(fp["places"]),
            "devices": [{"key": x["key"], "last": x["last"]} for x in fp["devices"][:3]], "devices_n": len(fp["devices"]),
            "waiting": len(b["waiting_me"]), "requests": len(b["requests"]), "little": len(cleanup(s, {})["rows"]),
            "errors": s.rows("SELECT path, error FROM file WHERE error IS NOT NULL LIMIT 50"),
        }

    return s.cached("home", make)


ROUTES = {f.__name__: f for f in (friendships, circle, bonds, voice, day, month, on_this_day, years, footprint, trackers, identity, person, cleanup, topic_cards, lookup, home)}
