"""The in-memory database for one export, and everything that writes to it.

SQLite runs on ':memory:' with temp storage in memory too, so nothing reaches the disk.
"""
from __future__ import annotations

import json
import re
import sqlite3
from datetime import datetime
from typing import Any, Iterator

from . import topics
from .parsing import Record, as_ts, extract, fold, iter_records, iter_thread, username_from_url
from .source import Source, Unreadable

SCHEMA = """
CREATE TABLE file(id INTEGER PRIMARY KEY, path TEXT, section TEXT, size INT, records INT, entries INT, error TEXT);
CREATE TABLE account(id INTEGER PRIMARY KEY, username TEXT UNIQUE, name TEXT, ns TEXT, profile_url TEXT,
  topic TEXT, topic_share REAL,
  follower INT DEFAULT 0, following INT DEFAULT 0, close INT DEFAULT 0, blocked INT DEFAULT 0,
  follower_ts INT, following_ts INT,
  likes INT DEFAULT 0, comment_likes INT DEFAULT 0, story_likes INT DEFAULT 0, comments INT DEFAULT 0,
  saves INT DEFAULT 0, views INT DEFAULT 0, ads INT DEFAULT 0, hidden INT DEFAULT 0, polls INT DEFAULT 0,
  shares INT DEFAULT 0, messages INT DEFAULT 0, engaged INT DEFAULT 0, first INT, last INT);
CREATE TABLE rel(acc INT, rel TEXT, ts INT, lt INT, PRIMARY KEY(acc, rel)) WITHOUT ROWID;
CREATE TABLE event(id INTEGER PRIMARY KEY, kind TEXT, ts INT, lt INT, acc INT, url TEXT, ptype TEXT,
  title TEXT, text TEXT, s TEXT, extra TEXT, topic TEXT, posted INT);
CREATE TABLE tag(id INTEGER PRIMARY KEY, name TEXT UNIQUE);
CREATE TABLE event_tag(tag INT, event INT, PRIMARY KEY(tag, event)) WITHOUT ROWID;
CREATE TABLE person(id INTEGER PRIMARY KEY, name TEXT UNIQUE);
CREATE TABLE thread(id INTEGER PRIMARY KEY, path TEXT UNIQUE, folder TEXT, title TEXT, ns TEXT, size INT,
  members TEXT, acc INT, count INT DEFAULT 0, sent INT DEFAULT 0, first INT, last INT);
CREATE TABLE message(id INTEGER PRIMARY KEY, thread INT, ms INT, lt INT, person INT, kind TEXT, text TEXT,
  s TEXT, link TEXT, owner TEXT, caption TEXT, secs INT, media TEXT);
CREATE TABLE reaction(message INT, person INT, emoji TEXT);
CREATE TABLE media(uri TEXT PRIMARY KEY, kind TEXT, ts INT, lt INT, caption TEXT, likes INT, insights TEXT) WITHOUT ROWID;
CREATE TABLE contact(name TEXT, info TEXT);
"""
# The tables may take this much before indexes. A browser tab can hold 4 GB at most. Entries beyond it are
# counted but not loaded; "All files" still shows them, because it reads from the zip.
MAX_DB = 1500 << 20

INDEXES = """
CREATE INDEX event_kind ON event(kind, ts);
CREATE INDEX event_acc ON event(acc);
CREATE INDEX event_lt ON event(lt);
CREATE INDEX message_lt ON message(lt);
CREATE INDEX account_likes ON account(likes);
CREATE INDEX event_tag_event ON event_tag(event);
CREATE INDEX message_thread ON message(thread, ms);
CREATE INDEX message_owner ON message(owner) WHERE owner IS NOT NULL;
CREATE INDEX reaction_message ON reaction(message);
"""

# File name (number suffix removed) -> kind of event.
EVENT_FILES = {
    "liked_posts": "like",
    "liked_comments": "comment_like",
    "story_likes": "story_like",
    "saved_posts": "saved",
    "saved_collections": "saved",
    "saved_music": "saved_music",
    "stories_viewed": "story_view",
    "posts_viewed": "post_view",
    "videos_watched": "video_view",
    "ads_viewed": "ad_view",
    "ads_clicked": "ad_click",
    "suggested_profiles_viewed": "suggested",
    "suggested_accounts_viewed": "suggested",
    "posts_youre_not_interested_in": "not_interested",
    "posts_youre_interested_or_not_interested_in": "feedback",
    "profiles_youre_not_interested_in": "profile_hidden",
    "accounts_youre_not_interested_in": "profile_hidden",
    "post_comments": "comment",
    "reels_comments": "comment",
    "hype": "comment",
    "polls": "poll",
    "quizzes": "quiz",
    "questions": "question",
    "emoji_sliders": "slider",
    "emoji_story_reactions": "story_like",
    "story_reaction_sticker_reactions": "story_like",
    "countdowns": "countdown",
    "threads_viewed": "thread_view",
    "liked_threads": "thread_like",
    "reposts": "repost",
    "note_and_repost_interactions": "note",
    "profile_searches": "search",
    "account_searches": "search",
    "word_or_phrase_searches": "search",
    "keyword_searches": "search",
    "tag_searches": "search",
    "place_searches": "search",
    "link_history": "link",
    "profile_activity": "account_event",
    "login_activity": "login",
    "logout_activity": "logout",
    "profile_changes": "profile_change",
    "password_change_activity": "account_event",
    "in-app_message": "ad_message",
    "information_youve_submitted_to_advertisers": "ad_form",
    "expired_apps": "app",
    "active_apps": "app",
    "your_topics": "meta_topic",
    "recommended_topics": "meta_topic",
    "your_reels_topics": "meta_topic",
    "your_reels_sentiments": "meta_topic",
    "ads_interests": "meta_topic",
}
REL_FILES = {
    "followers": "follower",
    "following": "following",
    "close_friends": "close",
    "blocked_profiles": "blocked",
    "blocked_accounts": "blocked",
    "restricted_profiles": "restricted",
    "restricted_accounts": "restricted",
    "pending_follow_requests": "pending",
    "recent_follow_requests": "requested",
    "recently_unfollowed_profiles": "unfollowed",
    "recently_unfollowed_accounts": "unfollowed",
    "removed_suggestions": "removed_suggestion",
    "follow_requests_youve_received": "request_received",
    "hide_story_from": "hide_story",
    "profiles_youve_favorited": "favourite",
    "profiles_youve_favourited": "favourite",
    "accounts_youve_favorited": "favourite",
}
MEDIA_FILES = {
    "posts": "post", "stories": "story", "reels": "reel", "igtv_videos": "reel", "profile_photos": "profile photo",
    "archived_posts": "archived", "other_content": "other", "recently_deleted_content": "deleted",
}
# Kinds that say something about what the user enjoys.
TASTE = {"like", "saved", "story_like", "comment_like", "story_view", "post_view", "video_view", "repost", "comment", "feedback", "not_interested", "ad_view"}

_ATTACH = re.compile(r"sent an attachment\.?$", re.I)
_REACTED = re.compile(r"^(reacted .{1,40} to (your|a) message|liked a message)", re.I)
_CALL = re.compile(r"(started (a|an) (video chat|audio call|video call|call)|(video chat|call) ended|missed (a |your )?(video |audio )?(chat|call))", re.I)
_POST = re.compile(r"instagram\.com/(?:[A-Za-z0-9._]+/)?(p|reel|reels|tv|stories|share)/")


# Some people use a name made only of characters that show nothing.
_INVISIBLE = re.compile("[\\s\u00ad\u034f\u115f\u1160\u17b4\u17b5\u200b-\u200f\u2060-\u206f\u2800\u3164\ufe0f\ufeff\uffa0]*")


def post_type(url: str | None) -> str | None:
    if not url:
        return None
    m = _POST.search(url)
    return {"p": "post", "reel": "reel", "reels": "reel", "tv": "reel", "stories": "story", "share": "post"}[m.group(1)] if m else None


_CODE = re.compile(r"instagram\.com/(?:[A-Za-z0-9._]+/)?(?:p|reel|reels|tv)/([A-Za-z0-9_-]{8,})")
_DIGITS = {c: i for i, c in enumerate("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_")}


def posted_at(url: str | None, seen: int) -> int | None:
    """When a post went online. Its link is a number whose upper part counts milliseconds since 2011."""
    m = _CODE.search(url or "")
    if not m or not seen:
        return None
    n = 0
    for c in m[1][:11]:  # links to private posts are longer; the number is at the start
        n = n * 64 + _DIGITS[c]
    ts = ((n >> 23) + 1314220021721) // 1000
    return ts if 1314220022 < ts <= seen + 86400 else None


class Median:
    """median(x) for SQL."""

    def __init__(self) -> None:
        self.values: list[float] = []

    def step(self, x: Any) -> None:
        if x is not None:
            self.values.append(x)

    def finalize(self) -> float | None:
        self.values.sort()
        return self.values[len(self.values) // 2] if self.values else None


def file_key(path: str) -> str:
    name = path.rsplit("/", 1)[-1].rsplit(".", 1)[0].lower().replace("'", "").replace("\u2019", "")
    return re.sub(r"_\d+$", "", name)


def is_chat(path: str) -> bool:
    return ("/messages/" in path or path.startswith("messages/")) and file_key(path) == "message"


class Store:
    def __init__(self) -> None:
        self.db = sqlite3.connect(":memory:")
        self.db.row_factory = sqlite3.Row
        self.db.executescript(
            "PRAGMA journal_mode=OFF; PRAGMA synchronous=OFF; PRAGMA temp_store=MEMORY; PRAGMA cache_size=-64000;" + SCHEMA
        )
        self.db.create_aggregate("median", 1, Median)
        self.sources: dict[int, Source] = {}
        self.full = False
        self._entries = self._left = self._about = 0  # of the file being read: entries, those not loaded, and those about a chat itself
        self.cache: dict[Any, Any] = {}
        self.ready = False
        self.progress = 0  # records read so far
        self.on_progress: Any = None  # called now and then during import, so a long file does not look frozen
        self.info: dict[str, Any] = {}
        self._acc: dict[str, int] = {}
        self._acc_name: dict[int, str] = {}
        self._acc_url: dict[int, str] = {}
        self._acc_score: dict[int, dict[str, float]] = {}
        self._tags: dict[str, int] = {}
        self._people: dict[str, int] = {}
        self._offsets: dict[int, int] = {}
        self._event_id = 0
        self._message_id = 0
        self.owner_username = ""
        self.me_name = ""

    def close(self) -> None:
        self.sources.clear()
        self.cache.clear()
        self.db.close()

    # ------------------------------------------------------------- reading

    def rows(self, sql: str, args: Any = ()) -> list[dict]:
        return [dict(r) for r in self.db.execute(sql, args)]

    def one(self, sql: str, args: Any = ()) -> Any:
        r = self.db.execute(sql, args).fetchone()
        return r[0] if r else None

    def cached(self, key: Any, make: Any) -> Any:
        if key not in self.cache:
            if len(self.cache) > 300:
                self.cache.clear()
            self.cache[key] = make()
        return self.cache[key]

    def raw_records(self, file_id: int) -> Iterator[Any]:
        """The entries of a file as they are in the export. A chat gives one entry per message."""
        src, path = self.sources[file_id], self.one("SELECT path FROM file WHERE id=?", (file_id,))
        if not is_chat(path):
            return iter_records(src.text())
        return (v if k == "messages" and isinstance(v, dict) else {k: v} for k, v in iter_thread(src.text()))

    # ------------------------------------------------------------- helpers

    def _iter(self, entries: Iterator[Any]) -> Iterator[Any]:
        """Count what is read. Once the memory is used up, go on counting but hand nothing on."""
        for entry in entries:
            self._entries += 1
            self.progress += 1
            if not self.progress % 2000:
                self.full = self.full or self.one("PRAGMA page_count") * self.one("PRAGMA page_size") > MAX_DB
                if self.on_progress:
                    self.on_progress(self.progress)
            if self.full and not (isinstance(entry, tuple) and entry[0] != "messages"):  # a chat's name is always kept
                self._left += 1
            else:
                yield entry

    def _records(self, src: Source) -> Iterator[Any]:
        return self._iter(iter_records(src.text()))

    def local(self, ts: int) -> int:
        """Timestamp shifted so that UTC maths on it gives the user's wall-clock time."""
        if not ts:
            return 0
        bucket = ts // 900
        off = self._offsets.get(bucket)
        if off is None:
            try:
                off = int(datetime.fromtimestamp(ts).astimezone().utcoffset().total_seconds())
            except (OverflowError, OSError, ValueError):
                off = 0
            self._offsets[bucket] = off
        return ts + off

    def account(self, username: str, name: str = "", url: str = "") -> int | None:
        username = username.strip().lstrip("@")
        if not username or len(username) > 200:
            return None
        key = username.lower()
        i = self._acc.get(key)
        if i is None:
            i = self._acc[key] = len(self._acc) + 1
        if name and not self._acc_name.get(i) and not _INVISIBLE.fullmatch(name):
            self._acc_name[i] = name
        if url and url.startswith("http") and "instagram.com" not in url and "fbcdn" not in url:
            self._acc_url.setdefault(i, url)
        return i

    def _person_id(self, name: str) -> int:
        i = self._people.get(name)
        if i is None:
            i = self._people[name] = len(self._people) + 1
        return i

    @staticmethod
    def _search(text: str | None) -> str | None:
        """Accent-folded copy, only where it differs, to keep memory low."""
        if not text or text.isascii():
            return None
        return fold(text)

    # ------------------------------------------------------------- writing

    def ingest(self, path: str, src: Source) -> str | None:
        """Read one JSON file. If it is damaged, everything before the damage counts. Returns what went wrong."""
        fid = self.db.execute("INSERT INTO file(path, section) VALUES(?,?)", (path, path.split("/", 1)[0])).lastrowid
        self.sources[fid] = src
        self._entries = self._left = self._about = 0
        error = None
        try:
            self._route(path, src)
        except Unreadable:
            raise
        except RecursionError:
            error = "The file is nested too deeply to read."
        except MemoryError:
            self.full = True
            error = "There was not enough memory to load all of this file."
        except Exception as exc:  # one odd file must not stop the import
            error = f"{type(exc).__name__}: {exc}"[:300]
        if self._left:
            error = f"This export is larger than a browser tab can hold. {self._left:,} entries of this file are shown only here, not on the other pages."
        self.db.execute("UPDATE file SET size=?, records=?, entries=?, error=? WHERE id=?", (src.size, self._entries - self._about, self._entries, error, fid))
        return error

    def _route(self, path: str, src: Source) -> None:
        key = file_key(path)
        if is_chat(path):
            return self._messages(path, src)
        if "/messages/" in path or path.startswith("messages/"):
            for _ in self._records(src):
                pass  # only shown in "All files"
            return None
        insights = "insights" in path
        in_threads = "/threads/" in path
        if not insights and not in_threads and key in REL_FILES:
            return self._relations(REL_FILES[key], src)
        if in_threads and key in REL_FILES:
            return self._relations("threads_" + REL_FILES[key], src)
        if key in EVENT_FILES and not insights:
            return self._events(EVENT_FILES[key], key, src)
        if key in MEDIA_FILES and ("/media/" in path or "/content/" in path or path.startswith(("content/", "media/")) or insights):
            return self._media(MEDIA_FILES[key], src, insights)
        for raw in self._records(src):
            if not isinstance(raw, dict):
                continue
            if key == "synced_contacts":
                f = extract(raw).fields
                name = " ".join(str(f[k]) for k in ("First Name", "Last Name", "First name", "Last name", "Surname") if f.get(k))
                self.db.execute("INSERT INTO contact VALUES(?,?)", (name, str(f.get("Contact Information") or f.get("Contact information") or "")))
            elif key == "your_activity_off_meta_technologies" or key == "your_activity_off_meta":
                self._offsite(raw)
            elif key == "ad_preferences":
                self._ad_preferences(raw)
            elif key.startswith("advertisers_using_your_activity") and raw.get("advertiser_name"):
                how = [k.replace("has_", "").replace("_", " ") for k, v in raw.items() if v is True]
                self._add_event("advertiser", Record(title=raw["advertiser_name"], fields={"How": how}))
            elif key == "personal_information":
                f = extract(raw).fields
                self.owner_username = str(f.get("Username") or self.owner_username)

    def _add_event(self, kind: str, r: Record, title: str = "") -> None:
        self._event_id += 1
        acc = self.account(r.username, r.name, r.profile_url) if r.username else None
        ptype = post_type(r.url)
        topic = None
        if kind in TASTE and (r.text or r.tags):
            sc = topics.score(r.text if kind != "comment" else "", r.tags)
            if sc:
                topic, _ = topics.best(sc, 3)
                if acc:
                    mine = self._acc_score.setdefault(acc, {})
                    for t, v in sc.items():
                        mine[t] = mine.get(t, 0) + v
        extra = dict(r.fields)
        for k, t in r.times.items():
            if t != r.ts:
                extra[k] = {"ts": t}
        if r.brand:
            extra["Brand partner"] = r.brand
        title = title or r.title or ""
        self.db.execute(
            "INSERT INTO event VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)",
            (
                self._event_id, kind, r.ts, self.local(r.ts), acc, r.url or None, ptype, title or None, r.text or None,
                self._search(f"{title} {r.text}" if title else r.text), json.dumps(extra, ensure_ascii=False) if extra else None, topic, posted_at(r.url, r.ts),
            ),
        )
        if r.tags:
            rows = []
            for t in dict.fromkeys(x.lower().lstrip("#") for x in r.tags):
                if t:
                    tid = self._tags.setdefault(t, len(self._tags) + 1)
                    rows.append((tid, self._event_id))
            self.db.executemany("INSERT OR IGNORE INTO event_tag VALUES(?,?)", rows)

    def _events(self, kind: str, key: str, src: Source) -> None:
        for raw in self._records(src):
            if not isinstance(raw, dict):
                continue
            r = extract(raw)
            title = ""
            value = r.fields.pop("Value", "")
            if kind in ("like", "comment_like", "story_like", "saved", "thread_like"):
                # Older layout: the username is the record title and the value is a thumbs-up.
                if not r.username and r.title:
                    r.username = r.title
                if kind == "comment_like":
                    value = ""
                r.title = ""
                if value and len(str(value)) > 4:
                    title = str(value)
            elif kind == "search":
                term = r.fields.pop("Search", "") or r.title or value
                r.title, title = "", str(term)
                r.url = r.url if "fbcdn" not in r.url else ""
                r.fields = {"Type": key.split("_")[0].replace("word", "words")}
                if key.startswith(("profile", "account", "user")):
                    r.username = title
            elif kind == "link":
                site = next((v for k, v in r.fields.items() if isinstance(v, str) and v.startswith("http")), "")
                name = next((k for k in r.fields if k.lower().startswith("title")), "")
                title = str(r.fields.pop(name, "")) if name else ""
                r.url = r.url or site
                r.fields = {k: v for k, v in r.fields.items() if v != site}
            elif kind in ("poll", "quiz", "question", "slider"):
                title = str(r.fields.pop("Question", ""))
                opts = [str(r.fields.pop(k)) for k in list(r.fields) if re.match(r"Option \d+$", k)]
                if opts:
                    r.fields["Options"] = opts
            elif kind == "saved_music":
                title = " — ".join(str(r.fields.pop(k)) for k in ("Title", "Artist") if r.fields.get(k))
            elif kind == "account_event":
                title = str(r.fields.pop("Type", "") or r.title)
            elif kind == "profile_change":
                title = str(r.fields.pop("Changed", "") or r.title)
            elif kind == "meta_topic":
                title = str(r.fields.pop("Name", "") or r.title or value)
            elif kind == "app":
                title = str(r.fields.pop("Name", "") or r.title)
            elif kind in ("login", "logout"):
                r.title = ""
            elif kind == "ad_message":
                title = str(r.fields.pop("Message", ""))
            elif kind == "ad_form":
                title = str(r.fields.pop("Question", "") or "Form answer")
            self._add_event(kind, r, title)

    def _offsite(self, raw: dict) -> None:
        site = raw.get("title") or raw.get("name") or "Unknown"
        found = False
        for lv in raw.get("label_values", []):
            for ev in lv.get("vec") or []:
                if isinstance(ev, dict) and isinstance(ev.get("dict"), list):
                    r = extract({"label_values": ev["dict"]})
                    r.ts = next(iter(r.times.values()), 0)
                    r.fields = {"Event": str(r.fields.get("Event", ""))}
                    self._add_event("offsite", r, site)
                    found = True
        for ev in raw.get("events", []) if isinstance(raw.get("events"), list) else []:
            if isinstance(ev, dict):
                self._add_event("offsite", Record(ts=as_ts(ev.get("timestamp")), fields={"Event": str(ev.get("type", ""))}), site)
                found = True
        if not found:
            self._add_event("offsite", Record(), site)

    def _ad_preferences(self, raw: dict) -> None:
        for lv in raw.get("label_values", []):
            if lv.get("label", lv.get("title")) in ("Hidden ads", "Hidden advertisers"):
                for g in lv.get("dict") or []:
                    r = extract({"label_values": g.get("dict") or []})
                    r.ts = next(iter(r.times.values()), 0)
                    title = str(r.fields.pop("Ad title", "") or r.fields.pop("Advertiser", ""))
                    self._add_event("ad_hidden", r, title)

    def _relations(self, rel: str, src: Source) -> None:
        for raw in self._records(src):
            if not isinstance(raw, dict):
                continue
            r = extract(raw)
            username = r.username or r.fields.get("Value") or r.title or username_from_url(r.url)
            acc = self.account(str(username), r.name, r.profile_url)
            if acc:
                self.db.execute(
                    "INSERT INTO rel VALUES(?,?,?,?) ON CONFLICT(acc, rel) DO UPDATE SET ts=max(ts, excluded.ts), lt=max(lt, excluded.lt)", (acc, rel, r.ts, self.local(r.ts))
                )

    def _media(self, kind: str, src: Source, insights: bool) -> None:
        for raw in self._records(src):
            if not isinstance(raw, dict):
                continue
            stats = None
            if insights:
                items = [m for m in (raw.get("media_map_data") or {}).values() if isinstance(m, dict)]
                stats = {k: v["value"] for k, v in (raw.get("string_map_data") or {}).items() if isinstance(v, dict) and v.get("value") and isinstance(v["value"], (str, int, float))}
            else:
                items = [raw] if "uri" in raw else extract(raw).media
            for m in items:
                uri = m.get("uri")
                if not uri:
                    continue
                ts = as_ts(m.get("creation_timestamp") or raw.get("creation_timestamp") or raw.get("timestamp"))
                self.db.execute(
                    "INSERT INTO media VALUES(?,?,?,?,?,?,?) ON CONFLICT(uri) DO UPDATE SET ts=COALESCE(NULLIF(ts,0), excluded.ts), "
                    "caption=COALESCE(caption, excluded.caption), likes=COALESCE(likes, excluded.likes), insights=COALESCE(insights, excluded.insights)",
                    (uri, kind, ts, self.local(ts), m.get("title") or raw.get("title") or None, raw.get("like_count"), json.dumps(stats) if stats else None),
                )

    def _messages(self, path: str, src: Source) -> None:
        thread_path = path.rsplit("/", 1)[0]
        self.db.execute("INSERT OR IGNORE INTO thread(path) VALUES(?)", (thread_path,))
        tid, known = self.db.execute("SELECT id, title FROM thread WHERE path=?", (thread_path,)).fetchone()
        about: dict[str, Any] = {}
        batch: list[tuple] = []
        reactions: list[tuple] = []

        def save() -> None:
            self.db.executemany("INSERT INTO message VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)", batch)
            self.db.executemany("INSERT INTO reaction VALUES(?,?,?)", reactions)
            batch.clear()
            reactions.clear()

        try:
            for key, msg in self._iter(iter_thread(src.text())):
                if key != "messages":
                    self._about += 1
                    if key in ("participants", "title"):
                        about[key] = msg
                    continue
                if not isinstance(msg, dict):
                    continue
                self._message_id += 1
                batch.append(self._message(tid, self._message_id, msg))
                for r in msg.get("reactions") or []:
                    if isinstance(r, dict) and r.get("reaction"):
                        reactions.append((self._message_id, self._person_id(str(r.get("actor", ""))), r["reaction"]))
                if len(batch) >= 5000:
                    save()
        finally:  # a damaged file keeps the messages before the damage
            save()
            if known is None:
                people = about.get("participants")
                members = [str(p.get("name", "")) for p in people if isinstance(p, dict)] if isinstance(people, list) else []
                title = str(about.get("title") or ", ".join(members[:3]) or "Conversation")
                m = re.search(r"messages/([^/]+)/", path)
                self.db.execute(
                    "UPDATE thread SET folder=?, title=?, ns=?, size=?, members=? WHERE id=?",
                    (m.group(1) if m else "", title, self._search(title), len(members), json.dumps(members, ensure_ascii=False), tid))

    def _message(self, tid: int, mid: int, m: dict) -> tuple:
        try:
            ms = int(m.get("timestamp_ms") or 0)
        except (TypeError, ValueError):
            ms = 0
        if not 0 < ms < 10**14:  # not a real date
            ms = 0
        text = m.get("content") or None
        share = m.get("share") if isinstance(m.get("share"), dict) else None
        link = owner = caption = None
        media = []
        for key, short in (("photos", "photo"), ("videos", "video"), ("audio_files", "audio"), ("gifs", "photo")):
            for x in m.get(key) or []:
                if isinstance(x, dict) and x.get("uri"):
                    media.append([short, x["uri"]])
        if share:
            link = share.get("link")
            owner = share.get("original_content_owner") or share.get("profile_share_username")
            caption = share.get("share_text") or share.get("profile_share_name")
        if text and _ATTACH.search(text):
            text = None
        secs = m.get("call_duration")
        if secs is not None or (text and len(text) < 90 and _CALL.search(text)):
            kind = "call"
        elif text and _REACTED.match(text):
            kind = "reaction"
        elif media:
            kind = media[0][0]
        elif share:
            kind = post_type(link) or ("post" if owner else "link")
        elif text:
            kind = "text"
        else:
            kind = "unavailable"
        return (
            mid, tid, ms, self.local(ms // 1000), self._person_id(str(m.get("sender_name", ""))), kind, text,
            self._search(f"{text or ''} {caption or ''}") if (text or caption) else None, link, owner, caption, secs,
            json.dumps(media) if media else None,
        )

    # ----------------------------------------------------------- finishing

    def finish(self, info: dict) -> None:
        """Build the per-account summary, topics and indexes once all files are in."""
        db = self.db
        for (owner,) in db.execute("SELECT DISTINCT owner FROM message WHERE owner IS NOT NULL").fetchall():
            self.account(owner)
        rels: dict[int, set[str]] = {}
        for acc, rel in db.execute("SELECT acc, rel FROM rel WHERE rel IN ('follower','following','close')"):
            rels.setdefault(acc, set()).add(rel)
        rows = []
        for username, i in self._acc.items():
            sc = dict(self._acc_score.get(i, {}))
            name = self._acc_name.get(i, "")
            hints = topics.score_name(username, name)
            for t, v in hints.items():
                sc[t] = sc.get(t, 0) + v
            topic, share = topics.best(sc, 3)
            mine = rels.get(i, set())
            if not hints and ("close" in mine or {"follower", "following"} <= mine):
                topic, share = topics.FRIENDS, 1
            elif share < (0.25 if hints else 0.35):
                topic, share = None, 0
            rows.append((i, username, name or None, self._search(name), self._acc_url.get(i), topic, round(share, 3)))
        db.executemany("INSERT INTO account(id, username, name, ns, profile_url, topic, topic_share) VALUES(?,?,?,?,?,?,?)", rows)
        db.executemany("INSERT INTO tag VALUES(?,?)", [(i, t) for t, i in self._tags.items()])
        db.executemany("INSERT INTO person VALUES(?,?)", [(i, t) for t, i in self._people.items()])
        db.executescript(INDEXES)
        db.executescript("""
            UPDATE event SET topic=a.topic FROM account a WHERE a.id=event.acc AND a.topic IS NOT NULL
              AND (event.topic IS NULL OR a.topic='People you know');
            UPDATE account SET follower=1, follower_ts=r.ts FROM rel r WHERE r.acc=account.id AND r.rel='follower';
            UPDATE account SET following=1, following_ts=r.ts FROM rel r WHERE r.acc=account.id AND r.rel='following';
            UPDATE account SET close=1 FROM rel r WHERE r.acc=account.id AND r.rel='close';
            UPDATE account SET blocked=1 FROM rel r WHERE r.acc=account.id AND r.rel='blocked';
            UPDATE account SET likes=g.l, comment_likes=g.cl, story_likes=g.sl, comments=g.c, saves=g.sv, views=g.v,
              ads=g.ad, hidden=g.h, polls=g.p, first=g.f, last=g.la
            FROM (SELECT acc, SUM(kind='like') l, SUM(kind='comment_like') cl, SUM(kind='story_like') sl,
                SUM(kind='comment') c, SUM(kind='saved') sv, SUM(kind IN ('story_view','post_view','video_view','thread_view')) v,
                SUM(kind IN ('ad_view','ad_click')) ad, SUM(kind IN ('not_interested','profile_hidden')) h,
                SUM(kind IN ('poll','quiz','question','slider','countdown')) p, MIN(NULLIF(ts,0)) f, MAX(ts) la
              FROM event WHERE acc IS NOT NULL GROUP BY acc) g WHERE g.acc=account.id;
            UPDATE thread SET count=g.n, first=g.f, last=g.l
            FROM (SELECT thread, SUM(kind!='reaction') n, MIN(NULLIF(ms,0))/1000 f, MAX(ms)/1000 l FROM message GROUP BY thread) g WHERE g.thread=thread.id;
        """)
        me = self._find_me()
        if me:
            db.execute("UPDATE thread SET sent=(SELECT COUNT(*) FROM message m WHERE m.thread=thread.id AND m.person=? AND m.kind!='reaction')", (me,))
        db.execute(
            "UPDATE account SET shares=g.n FROM (SELECT lower(owner) o, COUNT(*) n FROM message WHERE owner IS NOT NULL AND person=? GROUP BY 1) g "
            "WHERE g.o=account.username", (me or 0,))
        self._link_threads()
        db.execute("UPDATE account SET engaged=likes+comment_likes+story_likes+comments+saves+polls+messages")
        db.commit()
        db.execute("ANALYZE")
        lo, hi = db.execute("SELECT MIN(NULLIF(lt,0)), MAX(lt) FROM event").fetchone()
        self.info = {**info, "me": me, "first": lo, "last": hi, "topics": topics.TOPICS, "username": self.owner_username}
        self._acc_score.clear()
        self._offsets.clear()
        self.ready = True

    def set_topic(self, username: str, topic: str | None) -> None:
        """Let the user correct a guess for the rest of this session."""
        acc = self.db.execute("SELECT id FROM account WHERE username=?", (username.lower(),)).fetchone()
        if acc and (topic is None or topic in topics.TOPICS):
            self.db.execute("UPDATE account SET topic=?, topic_share=1 WHERE id=?", (topic, acc[0]))
            self.db.execute("UPDATE event SET topic=? WHERE acc=?", (topic, acc[0]))
            self.cache.clear()

    def _find_me(self) -> int | None:
        """The account owner is the one participant that shows up in nearly every conversation."""
        counts: dict[str, int] = {}
        for (members,) in self.db.execute("SELECT members FROM thread"):
            for name in dict.fromkeys(json.loads(members)):
                counts[name] = counts.get(name, 0) + 1
        if not counts:
            return None
        name = max(counts, key=lambda n: counts[n])
        self.me_name = name
        return self._person_id(name) if name in self._people else None

    def _link_threads(self) -> None:
        """Match one-to-one chats to accounts. The export gives chats a display name only."""
        by_name: dict[str, list[int]] = {}
        known: dict[str, int] = {}
        for r in self.db.execute("SELECT id, username, name FROM account WHERE follower OR following OR engaged OR likes OR story_likes"):
            known[r["username"]] = r["id"]
            if r["name"]:
                by_name.setdefault(fold(r["name"]).strip(), []).append(r["id"])
        for r in self.db.execute("SELECT id, path, title, count FROM thread WHERE size<=2").fetchall():
            slug = re.sub(r"_\d+$", "", r["path"].rsplit("/", 1)[-1]).lower()
            names = by_name.get(fold(r["title"]).strip(), [])
            acc = names[0] if len(names) == 1 else known.get(r["title"].lower()) or known.get(slug)
            if acc:
                self.db.execute("UPDATE thread SET acc=? WHERE id=?", (acc, r["id"]))
                self.db.execute("UPDATE account SET messages=messages+? WHERE id=?", (r["count"], acc))
