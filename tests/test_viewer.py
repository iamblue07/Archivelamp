"""Run with:  python -m unittest discover tests      (uses made-up data only)"""
import ast
import http.client
import io
import json
import os
import subprocess
import sys
import tempfile
import threading
import unittest
import zipfile
import zlib
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
from build import build, host_files
from viewer import charts as C
from viewer import figures as F
from viewer import insights as I
from viewer import queries as Q
from viewer import site
from viewer.api import Api, _cell, _dump
from viewer.parsing import as_ts, fix_text, flatten, fold, iter_records, iter_thread
from viewer.server import App, make_server
from viewer import store as store_module
from viewer.source import BLOCK, Source
from viewer.store import Store

T = 1_700_000_000


def owner(user, name="Name"):
    return {"title": "Owner", "dict": [{"title": "", "dict": [{"label": "URL", "value": ""}, {"label": "Name", "value": name}, {"label": "Username", "value": user}]}]}


def like(i, user, caption="", tags=()):
    url = f"https://www.instagram.com/{'reel' if i % 2 else 'p'}/C{i}/"
    return {"timestamp": T + i, "media": [], "label_values": [
        {"label": "URL", "value": url, "href": url}, {"label": "Caption", "value": caption},
        {"title": "Hashtags", "dict": [{"title": "", "dict": [{"label": "Name", "value": t}]} for t in tags]}, owner(user)]}


def follower(u):
    return {"title": "", "string_list_data": [{"href": "", "value": u, "timestamp": T}]}


FILES = {
    "your_instagram_activity/likes/liked_posts.json": [like(1, "memes", "funny", ["funnymemes", "meme"]), like(2, "memes", "lmao"), like(3, "alice", "c\u00c4\u0083utare")],
    "connections/followers_and_following/followers_1.json": [follower("alice"), follower("fan")],
    "connections/followers_and_following/following.json": {"relationships_following": [{"title": u, "string_list_data": [{"href": f"https://www.instagram.com/_u/{u}", "timestamp": T}]} for u in ("alice", "ghost")]},
    "your_instagram_activity/messages/inbox/alice_1/message_1.json": {
        "participants": [{"name": "Name"}, {"name": "Me"}], "title": "Name", "messages": [
            {"sender_name": "Me", "timestamp_ms": (T + 60) * 1000, "content": "hello there", "reactions": [{"reaction": "\u00e2\u009d\u00a4", "actor": "Name"}]},
            {"sender_name": "Name", "timestamp_ms": T * 1000, "content": "Name sent an attachment.", "share": {"link": "https://www.instagram.com/reel/X/", "original_content_owner": "memes"}},
            {"sender_name": "Name", "timestamp_ms": T * 1000, "content": "Liked a message"}]},
    "your_instagram_activity/messages/inbox/bob_2/message_1.json": {"participants": [{"name": "Bob"}, {"name": "Me"}], "title": "Bob", "messages": []},
    "personal_information/personal_information/personal_information.json": {"profile_user": [{"title": "x", "string_map_data": {"Username": {"value": "me_myself", "timestamp": 0}}}]},
}


def load(files=FILES):
    s = Store()
    for path, data in files.items():
        s.ingest(path, Source.of(data if isinstance(data, bytes) else json.dumps(data).encode()))
    s.finish({})
    return s


class Parsing(unittest.TestCase):
    def test_text(self):
        self.assertEqual(fix_text("c\u00c4\u0083utare"), "căutare")
        self.assertEqual(fix_text("already fine é"), "already fine é")
        self.assertEqual(fold("Căutare Știri"), "cautare stiri")

    def test_reading_in_pieces_changes_nothing(self):
        for text in (' [ {"a":1.5} , {"a":"\\u00c4\\u0083 \\\\ \\"]},"} , null, 12345 ] ', '{"w":[{"a":1},{"b":[]}],"n":[],"v":-31,"x":{"y":true}}', '{"timestamp":1,"label_values":[1,2]}', "[]", "{}"):
            whole = list(iter_records([text]))
            for size in range(1, 12):
                self.assertEqual(list(iter_records(text[i:i + size] for i in range(0, len(text), size))), whole, (text, size))
        chat = '{"participants":[{"name":"A"}],"messages":[{"content":"x"},{"content":"y"}],"title":"T"}'
        want = [("participants", [{"name": "A"}]), ("messages", {"content": "x"}), ("messages", {"content": "y"}), ("title", "T")]
        self.assertEqual(list(iter_thread(chat)), want)
        self.assertEqual(list(iter_thread([chat])), want)

    def test_damage_is_noticed_without_reading_on(self):
        parts = iter(['[{"a":1}, oops' + " " * 5000, *["x" * 5000] * 9])
        with self.assertRaises(ValueError):
            list(iter_records(parts))
        self.assertEqual(len(list(parts)), 9)

    def test_timestamps(self):
        self.assertEqual([as_ts(x) for x in (T, T * 1000, T * 1_000_000, 0, None, "x", -5)], [T, T, T, 0, 0, 0, 0])

    def test_iter_records(self):
        self.assertEqual(list(iter_records(' [ {"a":1} , {"a":2} ] ')), [{"a": 1}, {"a": 2}])
        self.assertEqual(list(iter_records('{"w":[{"a":1},{"a":2}],"n":[],"v":3}')), [{"a": 1}, {"a": 2}, {"v": 3}])
        self.assertEqual(list(iter_records("[]")), [])
        self.assertEqual(len(list(iter_records('{"timestamp":1,"label_values":[1,2]}'))), 1)
        for bad in ("", "[1 2]", '[{"a":', '{"a":[1', "nope"):
            with self.assertRaises(ValueError):
                list(iter_records(bad))

    def test_flatten(self):
        rows = flatten({"timestamp": T, "label_values": [{"label": "A", "value": "b"}, {"label": "L", "value": "https://x.y"}, {"label": "Zero", "timestamp_value": 0}]})
        self.assertEqual(rows, [["Time", T, "time"], ["A", "b", "text"], ["L", "https://x.y", "url"]])


class Data(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.s = load()

    def users(self, lst):
        return {r["username"] for r in Q.people(self.s, {"list": lst})["rows"]}

    def test_follow_lists(self):
        self.assertEqual(self.users("not_back"), {"ghost"})
        self.assertEqual(self.users("fans"), {"fan"})
        self.assertEqual(self.users("mutual"), {"alice"})

    def test_likes_per_account(self):
        g = Q.group(self.s, {"kind": "like", "by": "account"})
        self.assertEqual([(r["key"], r["n"]) for r in g["rows"]], [("memes", 2), ("alice", 1)])
        self.assertEqual((g["total"], g["sum"]), (2, 3))
        rows = Q.events(self.s, {"kind": "like", "user": "memes"})["rows"]
        self.assertEqual(len(rows), 2)
        self.assertTrue(rows[0]["url"].startswith("https://www.instagram.com/"))

    def test_topics(self):
        acc = {r["username"]: r["topic"] for r in Q.people(self.s, {"list": "all"})["rows"]}
        self.assertEqual(acc["memes"], "Humour & memes")
        self.assertEqual(acc["alice"], "People you know")

    def test_search_ignores_accents_and_wildcards(self):
        self.assertEqual(Q.events(self.s, {"q": "cautare"})["total"], 1)
        self.assertEqual(Q.events(self.s, {"q": "%"})["total"], 0)

    def test_messages(self):
        t = Q.threads(self.s, {})["rows"]
        self.assertEqual([(x["title"], x["count"], x["sent"], x["username"]) for x in t], [("Name", 2, 1, "alice")])
        st = Q.thread_stats(self.s, {"thread": str(t[0]["id"])})
        self.assertEqual((st["total"], st["sent"], I.friends(self.s)[0]["reply_me"]), (2, 1, 60))
        self.assertEqual(st["owners"][0]["key"], "memes")
        kinds = {m["kind"] for m in Q.messages(self.s, {"thread": str(t[0]["id"])})["rows"]}
        self.assertEqual(kinds, {"text", "reel", "reaction"})

    def test_reaction_notices_are_shown_but_never_counted(self):
        self.assertEqual(Q.messages(self.s, {"mkind": "reaction"})["total"], 1)
        for p, n in (({}, 2), ({"side": "them"}, 1), ({"thread": "1", "side": "them"}, 1), ({"size": "direct"}, 2)):
            self.assertEqual(Q.messages(self.s, p)["total"], n, p)

    def test_name_that_shows_nothing(self):
        s = load({"likes/liked_posts.json": [like(1, "memes"), {**like(2, "blank"), "label_values": [*like(2, "x")["label_values"][:2], owner("blank", "\u2800 \u3164")]}]})
        self.assertEqual({r["username"]: r["name"] for r in Q.events(s, {})["rows"]}, {"memes": "Name", "blank": None})

    def test_post_date_from_its_link(self):
        n, code = ((T * 1000 - 1314220021721) << 23) + 5, ""
        while n:
            n, d = divmod(n, 64)
            code = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_"[d] + code
        url = f"https://www.instagram.com/reel/{code}/"
        self.assertEqual(store_module.posted_at(url, T + 60), T)
        self.assertIsNone(store_module.posted_at(url, T - 9 * 86400))  # nobody likes a post before it exists
        self.assertIsNone(store_module.posted_at("https://www.instagram.com/p/C1/", T))

    def test_every_route_survives_an_empty_archive(self):
        for s in (load({}), self.s):
            for name, fn in {**Q.ROUTES, **I.ROUTES, **F.ROUTES, **C.ROUTES}.items():
                try:
                    fn(s, {"user": "nobody", "thread": "99", "file": "99", "d": "2023-11-14", "m": "2023-11", "md": "11-14", "year": "2023", "q": "hello", "data": "messages", "dim": "chat"})
                except Q.BadRequest:
                    pass

    def test_bad_files_do_not_stop_import(self):
        s = load({**FILES, "a/broken.json": b'[{"a":', "a/liked_comments.json": b"[1,null,{}]", "a/empty.json": b"", "a/deep.json": b"[" * 100000,
                  "x/followers_2.json": b'[{"string_list_data":null},5]', "x/messages/inbox/q/message_1.json": b'{"participants":null,"messages":[null,{}]}'})
        self.assertGreaterEqual(len(I.home(s, {})["errors"]), 3)
        self.assertEqual(Q.group(s, {"kind": "like"})["sum"], 3)

    def test_old_export_layout(self):
        s = load({"likes/liked_posts.json": {"likes_media_likes": [{"title": "old", "string_list_data": [{"href": "https://www.instagram.com/p/A/", "value": "\u00f0\u009f\u0091\u008d", "timestamp": T}]}]},
                  "ads_information/ads_and_topics/posts_viewed.json": {"impressions_history_posts_seen": [{"string_map_data": {"Author": {"value": "seen"}, "Time": {"timestamp": T}}}]}})
        self.assertEqual({(r["kind"], r["username"], r["ts"]) for r in Q.events(s, {})["rows"]}, {("like", "old", T), ("post_view", "seen", T)})


def chat(name, lines):
    """lines: (sender, day, minute, text)"""
    return {"participants": [{"name": name}, {"name": "Me"}], "title": name, "messages": [
        {"sender_name": who, "timestamp_ms": (T + day * 86400 + minute * 60) * 1000, "content": text} for who, day, minute, text in reversed(lines)]}


class Insights(unittest.TestCase):
    def setUp(self):
        talk = [(("Me", "Ana")[k % 2], d, k, "hello") for d in range(30) for k in range(6)]
        self.s = load({**FILES,
            "your_instagram_activity/messages/inbox/ana_3/message_1.json": chat("Ana", talk),
            "your_instagram_activity/messages/inbox/dan_4/message_1.json": chat("Dan", [("Me", 0, 0, "hi"), ("Dan", 0, 5, "where are you?"), ("Dan", 0, 6, "hello")]),
            "your_instagram_activity/messages/inbox/eva_5/message_1.json": chat("Eva", [("Eva", 0, 0, "are you there?"), ("Me", 0, 5, "yes")]),
            "your_instagram_activity/messages/message_requests/spam_6/message_1.json": chat("Spam", [("Spam", 0, 0, "win a prize?")])})

    def test_friend_summary(self):
        f = next(f for f in I.friends(self.s) if f["name"] == "Ana")
        self.assertEqual((f["total"], f["sent"], f["days"], f["streak"], f["starts"], f["starts_me"], f["reply_me"], f["reply_them"]), (180, 90, 30, 30, 30, 30, 60, 60))

    def test_unanswered_questions(self):
        b = I.bonds(self.s, {})
        self.assertEqual([x["name"] for x in b["waiting_me"]], ["Dan"])  # Eva got an answer, Spam is only a request
        self.assertEqual(b["waiting_me"][0]["text"], "where are you?")
        self.assertEqual([x["name"] for x in b["requests"]], ["Spam"])

    def test_day_and_calendar_agree(self):
        d = I._dstr(self.s.local(T) // 86400)
        day, month = I.day(self.s, {"d": d}), I.month(self.s, {"m": d[:7]})
        self.assertEqual(sum(c["n"] for c in day["chats"]), 6 + 3 + 2 + 2)  # requests are left out of the day
        self.assertEqual(day["kinds"]["like"], 3)
        self.assertEqual(month["days"][d]["activity"], 3)

    def test_cleanup_reasons(self):
        rows = I.cleanup(self.s, {})["rows"]
        self.assertEqual([r["username"] for r in rows], ["ghost"])

    def test_compare_works_both_ways(self):
        old = {"follower": {"alice": T - 9, "gone": T - 9}, "following": {"alice": T - 9}}
        r = I.compare(self.s, old)
        self.assertEqual(([x["username"] for x in r["lost"]], [x["username"] for x in r["gained"]], [x["username"] for x in r["added"]]), (["gone"], ["fan"], ["ghost"]))
        newer = I.compare(self.s, {k: {u: T + 99 for u in v} for k, v in old.items()})
        self.assertEqual(([x["username"] for x in newer["lost"]], [x["username"] for x in newer["gained"]]), (["fan"], ["gone"]))
        with self.assertRaises(Q.BadRequest):
            I.compare(self.s, {"follower": {}, "following": {}})

    def test_overview_lists_records_with_dates(self):
        r = I.home(self.s, {})
        self.assertEqual((r["records"]["like"]["n"], r["records"]["like"]["first"], r["records"]["like"]["last"]), (3, T + 1, T + 3))
        self.assertEqual([x["username"] for x in r["not_back"]], ["ghost"])
        self.assertEqual(r["messaged"][0]["name"], "Ana")

    def test_devices_and_places_can_be_found_in_the_log(self):
        ua = "Instagram 300.0 Android (34/14; 480dpi; 1080x2115; samsung; SM-S931B; pa1q; qcom; en_US; 1)"
        s = load({"security_and_login_information/login_and_profile_creation/login_activity.json": {"account_history_login_history": [
            {"title": "2023", "string_map_data": {"User Agent": {"value": ua}, "IP Address": {"value": "192.0.2.1"}, "Location": {"value": "Springfield, US"}, "Time": {"timestamp": T}}}]}})
        found = I.footprint(s, {})
        self.assertEqual([d["key"] for d in found["devices"]], ["Samsung Galaxy S25"])
        for r in found["devices"] + found["places"]:
            self.assertEqual(Q.security(s, {"q": r["key"]})["total"], r["n"])

    def test_contact_history_search_and_order(self):
        names = lambda **p: [f["name"] for f in I.friendships(self.s, p)["rows"]]
        self.assertEqual(names(sort="total")[0], "Ana")
        self.assertEqual(names(q="ev"), ["Eva"])
        self.assertEqual(names(sort="name", dir="asc"), sorted(names()))


class Charts(unittest.TestCase):
    setUp = Insights.setUp

    def chart(self, **p):
        return C.chart(self.s, p)

    def test_every_grouping_and_measure(self):
        for data, src in C.SOURCES.items():
            for by in [*src.dims, *(["auto", "month", "weekday"] if src.time else [])]:
                for measure in src.measures:
                    r = self.chart(data=data, by=by, measure=measure)
                    self.assertEqual([len(row) for row in r["v"]], [len(r["x"])] * len(r["s"]), (data, by, measure))

    def test_adds_up_to_the_records(self):
        for by, split in (("month", "side"), ("chat", "mkind"), ("hour", "weekday"), ("sender", None)):
            r = self.chart(data="messages", by=by, top="50", **({"split": split} if split else {}))
            self.assertEqual(sum(map(sum, r["v"])), r["total"], by)
            self.assertEqual(r["total"], Q.messages(self.s, {})["total"], by)

    def test_records_behind_a_mark(self):
        r = self.chart(data="messages", by="chat", split="side")
        for x, *ns in zip(r["x"], *r["v"]):
            for s, n in zip(r["s"], ns):
                self.assertEqual(Q.messages(self.s, {"thread": str(x["k"]), "side": s["k"]})["total"], n, (x, s))
        r = self.chart(data="activity", by="ptype")
        for x, n in zip(r["x"], r["v"][0]):
            self.assertEqual(Q.events(self.s, {"ptype": x["k"]})["total"], n, x)

    def test_the_rest_goes_under_other(self):
        r = self.chart(data="messages", by="month", split="chat", splits="1")
        self.assertEqual((r["s"][0]["label"], r["s"][-1]["k"], len(r["s"])), ("Ana", C.OTHER, 2))
        self.assertEqual(sum(map(sum, r["v"])), r["total"])

    def test_empty_periods_are_kept(self):
        r = self.chart(data="messages", by="day", thread="", **{"from": str(T - 86400), "to": str(T + 40 * 86400)})
        days = [x["k"] for x in r["x"]]
        self.assertEqual(days, sorted(set(days)))
        self.assertEqual(len(days), 30)

    def test_unknown_choices_are_refused(self):
        for p in ({"data": "nothing"}, {"data": "messages", "by": "1; DROP TABLE message"}, {"data": "messages", "measure": "x"}, {"data": "messages", "by": "chat", "split": "chat"}):
            with self.assertRaises(Q.BadRequest, msg=str(p)):
                C.chart(self.s, p)

    def test_menus(self):
        self.assertIn("messages", [d["key"] for d in C.chart_options(self.s, {})["data"]])
        self.assertEqual([r["label"] for r in C.choices(self.s, {"data": "messages", "dim": "chat", "q": "an"})["rows"]], ["Ana", "Dan"])


class TooLargeForMemory(unittest.TestCase):
    def test_the_rest_is_still_shown(self):
        chat = {"participants": [{"name": "A"}, {"name": "Me"}], "messages": [{"sender_name": "A", "timestamp_ms": T * 1000 + i, "content": "x"} for i in range(5000)], "title": "Still named"}
        before, store_module.MAX_DB = store_module.MAX_DB, 1
        try:
            s = load({"messages/inbox/a_1/message_1.json": chat, "connections/followers_and_following/followers_1.json": [follower("a"), follower("b")]})
        finally:
            store_module.MAX_DB = before
        self.assertEqual(Q.threads(s, {})["rows"][0]["title"], "Still named")
        self.assertEqual(s.one("SELECT COUNT(*) FROM message"), 1998)
        self.assertEqual([f["error"].split(". ")[1].split(" entries")[0] for f in Q.files(s, {"sort": "path"})["rows"]], ["3,002", "2"])
        self.assertEqual(Q.raw(s, {"file": 2})["total"], 2)
        self.assertEqual(Q.raw(s, {"file": 1, "offset": 5000})["rows"][0]["values"][0][:2], ["sender name", "A"])


class InBrowser(unittest.TestCase):
    """The calls the page's worker makes."""

    def setUp(self):
        self.api = Api()

    def add(self, path, raw, method=8):
        c = zlib.compressobj(9, zlib.DEFLATED, -15)
        stored = c.compress(raw) + c.flush() if method == 8 else raw
        return self.api.call("add", path, method, len(stored), lambda start, length: stored[start:start + length])

    def get(self, name, **p):
        value, error, _ = self.api.call("get", name, json.dumps(p))
        self.assertIsNone(error, name)
        return json.loads(value)

    def test_open_compare_export_and_close(self):
        self.assertEqual(self.api.call("get", "home", "{}"), [None, "No export is open.", True])
        steps = []
        self.api.on_progress = steps.append
        self.api.call("begin")
        for path, data in FILES.items():
            self.assertEqual(self.add(path, json.dumps(data).encode()), [None, None, False])
        self.add("connections/x.json", json.dumps([follower(f"u{i}") for i in range(4500)]).encode())
        self.assertEqual(steps, [2000, 4000])
        self.assertIn("compression", self.add("x/odd.json", b"abc", 99)[0])
        info = json.loads(self.api.call("finish", json.dumps({"media": {"count": 2}}))[0])
        self.assertEqual(info["media"]["count"], 2)
        self.assertEqual(self.get("people", list="not_back")["total"], 1)
        for name in ("home", "bonds", "circle", "years", "identity"):
            self.get(name)
        self.assertIn("ghost", self.api.call("export", "people", json.dumps({"list": "not_back"}))[0])
        self.assertEqual(self.api.call("get", "group", json.dumps({"by": "nope"}))[1:], ["Unknown grouping", False])
        self.assertIsNotNone(self.api.call("get", "../secret", "{}")[1])
        # A second export is compared and then forgotten.
        self.api.call("begin_compare")
        self.add("connections/followers_and_following/followers_1.json", json.dumps([follower("alice"), follower("left")]).encode())
        self.assertEqual([r["username"] for r in json.loads(self.api.call("finish_compare")[0])["lost"]], ["left"])
        self.assertIsNone(self.api.other)
        self.assertEqual(self.get("people", list="followers")["total"], 2)
        self.api.call("close")
        self.assertTrue(self.api.call("get", "home", "{}")[2])

    def test_hostile_export(self):
        bad = {"innerHTML": "<img src=x>"}
        self.api.call("begin")
        person = "=cmd|'/c calc'!A1"
        for path, data in {
            "messages/inbox/a_1/message_1.json": {"participants": [{"name": person}, {"name": "Me"}], "messages": [{"sender_name": person, "timestamp_ms": 9 * 10**18, "content": "x"}, {"sender_name": "Me", "timestamp_ms": 10**30}]},
            "past_instagram_insights/posts.json": {"x": [{"media_map_data": {"a": {"uri": "media/a.jpg"}}, "string_map_data": {"Likes": {"value": bad}, "Reach": {"value": "5"}}}]},
            "personal_information/odd.json": [{"label": bad, "value": "v"}],
            "connections/followers_and_following/followers_1.json": [follower("'; DROP TABLE account;--"), follower("ok")],
        }.items():
            self.assertEqual(self.add(path, json.dumps(data).encode()), [None, None, False])
        self.api.call("finish", "{}")
        self.assertEqual([m["ms"] for m in self.get("messages", limit=9)["rows"]], [0, 0])
        for name in ("years", "bonds", "home"):  # impossible dates must not break a page
            self.get(name)
        self.assertEqual(self.get("my_media")["rows"][0]["insights"], {"Reach": "5"})
        odd = next(f for f in self.get("files")["rows"] if f["path"].endswith("odd.json"))
        self.assertTrue(all(isinstance(k, str) for row in self.get("raw", file=odd["id"])["rows"] for k, *_ in row["values"]))
        self.assertEqual(self.get("people", list="followers", q="drop")["total"], 1)
        self.get("people", list="followers", sort="username; DROP TABLE account", q="%_\\'")

    def test_all_files_pages_through_everything(self):
        self.api.call("begin")
        chat = {"participants": [{"name": "A"}, {"name": "Me"}], "messages": [{"sender_name": "A", "timestamp_ms": T * 1000 + i, "content": f"line {i}"} for i in range(70)], "title": "A"}
        self.add("messages/inbox/a_1/message_1.json", json.dumps(chat).encode())
        self.add("x/long.json", json.dumps([{"v": 1}, {str(i): i for i in range(1000)}]).encode())
        self.add("x/damaged.json", json.dumps([{"v": i} for i in range(50)]).encode()[:300])
        self.api.call("finish", "{}")
        ids = {f["path"]: f for f in self.get("files")["rows"]}
        self.assertEqual(ids["messages/inbox/a_1/message_1.json"]["records"], 70)
        page = self.get("raw", file=1, offset=60, limit=20)
        self.assertEqual((page["total"], [r["n"] for r in page["rows"]]), (72, list(range(60, 72))))
        found = self.get("raw", file=1, q="line 69")
        self.assertEqual((found["total"], found["rows"][0]["n"]), (1, 70))
        seen = []
        while not seen or row["more"]:
            row = self.get("raw", file=2, offset=1, limit=1, skip=len(seen))["rows"][0]
            seen += row["values"]
        self.assertEqual([v for _, v, _ in seen], list(range(1000)))
        damaged = ids["x/damaged.json"]
        self.assertTrue(damaged["error"])
        self.assertGreater(damaged["entries"], 20)
        self.assertEqual(self.get("raw", file=damaged["id"], limit=100)["total"], damaged["entries"])

    def test_zip_that_disappears(self):
        self.api.call("begin")
        raw, there = json.dumps([follower("a" * 30 + str(i)) for i in range(20000)]).encode(), [True]
        self.assertGreater(len(raw), BLOCK)
        read = lambda start, length: raw[start:start + length] if there[0] else 1 / 0
        self.assertEqual(self.api.call("add", "followers_1.json", 0, len(raw), read), [None, None, False])
        self.api.call("finish", "{}")
        there[0] = False
        self.assertIn("no longer be read", self.api.call("get", "raw", json.dumps({"file": 1}))[1])
        self.assertEqual(self.get("people", list="followers")["total"], 20000)  # what was loaded still works

    def test_csv_cells_never_run_as_formulas(self):
        for v in ("=1+1", "+1", "-1", "@SUM(A1)", " =1", "\n=1", "\t=1", "＝1"):
            self.assertEqual(_cell("title", v), "'" + v)
        self.assertEqual([_cell("title", "a=1"), _cell("likes", -1)], ["a=1", -1])

    def test_broken_text_still_leaves_python(self):
        self.assertEqual(json.loads(_dump({"a": "x\ud83d"})), {"a": "x?"})

    def test_topics_do_not_depend_on_the_start(self):
        code = "from viewer.topics import score, best; print([best(score(c, []), 0) for c in ('dog pizza car guitar gym', 'beach music makeup football')])"
        run = lambda seed: subprocess.run([sys.executable, "-B", "-c", code], cwd=ROOT, env={**os.environ, "PYTHONHASHSEED": seed}, capture_output=True, check=True).stdout
        self.assertEqual(len({run(s) for s in "1234"}), 1)


class Site(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.app = App(0)
        cls.port = cls.app.server_address[1]
        threading.Thread(target=cls.app.serve_forever, daemon=True).start()

    @classmethod
    def tearDownClass(cls):
        cls.app.shutdown()
        cls.app.server_close()

    def req(self, method, path, **headers):
        c = http.client.HTTPConnection("127.0.0.1", self.port, timeout=10)
        c.request(method, path, None, headers)
        r = c.getresponse()
        out = r.status, dict(r.getheaders()), r.read()
        c.close()
        return out

    def test_busy_port_falls_back(self):
        other = make_server(self.port)
        self.assertNotEqual(other.server_address[1], self.port)
        other.server_close()

    def test_serves_files_only(self):
        status, headers, _ = self.req("GET", "/")
        self.assertEqual((status, headers["Content-Security-Policy"]), (200, site.HEADERS["Content-Security-Policy"]))
        self.assertNotIn("Set-Cookie", headers)
        self.assertEqual(self.req("GET", "/pyodide/pyodide.asm.wasm")[1]["Content-Type"], "application/wasm")
        self.assertEqual(self.req("GET", "/", Host="evil.example")[0], 404)
        self.assertEqual(self.req("POST", "/")[0], 501)  # there is no way to send it anything
        for p in ("/../server.py", "/..%2fserver.py", "/js/../../server.py", "/C:/Windows/win.ini", "/api/home"):
            self.assertEqual(self.req("GET", p)[0], 404, p)

    def test_engine_has_everything_it_imports(self):
        self.assertEqual(site.engine(), site.engine())
        with tempfile.TemporaryDirectory() as d:
            zipfile.ZipFile(io.BytesIO(site.engine())).extractall(d)
            subprocess.run([sys.executable, "-B", "-c", "from viewer.api import Api; Api()"], cwd=d, check=True)

    def test_build(self):
        with tempfile.TemporaryDirectory() as d:
            out = Path(d) / "dist"
            for _ in range(2):  # building again replaces the old folder
                build(out, "Ana <ana@example.com>", "Host Inc.")
            files = {p.relative_to(out).as_posix() for p in out.rglob("*") if p.is_file()}
            self.assertLessEqual({"index.html", "privacy.html", "404.html", "licenses.txt", "engine.zip", "js/worker.js", "pyodide/pyodide.asm.wasm"}, files)
            privacy = (out / "privacy.html").read_text(encoding="utf-8")
            for text in ("Ana &lt;ana@example.com&gt;", "(Host Inc.)", site.NAME):
                self.assertIn(text, privacy)
            self.assertNotRegex(privacy, r"\{\{|<!--")
            self.assertIn("Content-Security-Policy", (out / "index.html").read_text(encoding="utf-8"))
            mine = Path(d) / "mine"
            mine.mkdir()
            (mine / "keep.txt").write_text("x")
            with self.assertRaises(SystemExit):
                build(mine, "x")
            self.assertTrue((mine / "keep.txt").exists())

    def test_hosts_get_the_current_headers(self):
        for name, text in host_files().items():
            self.assertEqual((ROOT / name).read_text(encoding="utf-8"), text, f"{name} is out of date. Run: python build.py --host-files")

    def test_build_needs_a_contact_and_runs_on_old_python(self):
        for p in ("build.py", "viewer/site.py", "viewer/__init__.py"):
            ast.parse((ROOT / p).read_text(encoding="utf-8"), feature_version=(3, 9))
        with tempfile.TemporaryDirectory() as d:
            env = {k: v for k, v in os.environ.items() if k != "CONTACT"}
            r = subprocess.run([sys.executable, "-B", "build.py", "--out", d], cwd=ROOT, env=env, capture_output=True)
            self.assertEqual((r.returncode, os.listdir(d)), (1, []))

    def test_page_loads_nothing_from_elsewhere(self):
        """Addresses in the page must be relative, so the site also works in a subfolder."""
        for p in (*site.STATIC.glob("*.html"), *(site.STATIC / "js").rglob("*.js")):
            self.assertNotRegex(p.read_text(encoding="utf-8"), r"""(?:src|href)=["']/|from ["']/|fetch\(["'`]""", p.name)


if __name__ == "__main__":
    unittest.main()
