"""Velta's texts and packages, put together from the answers that keep.py kept, and the calls still to make."""

import hashlib
import json
import os

from board import Refused
from itemmap import CORE, ENTRIES, Map
from keep import key_of

# A file that the release does not have, and one that the server does not hand out since it is no text.
ABSENT, UNSERVED = object(), object()
# A page holds about ten entries of the item map. Asking a little closer leaves few gaps.
ENTRIES_A_PAGE = 8


def words_of(data):
    """The text a file's bytes hold, or UNSERVED for bytes that are no text."""
    try:
        return UNSERVED if b"\0" in data else data.decode()
    except UnicodeDecodeError:
        return UNSERVED


class Texts:
    """What the server answered so far. Each reader gives None for what is still to come, and notes the calls for it."""

    def __init__(self, folder, items):
        # items is about how many items a release has, so that their entries are asked for in one go.
        self.items = items
        self.missing, self.maps = {}, {}
        self.kept, self.files, self.lists, self.pages = {}, {}, {}, {}
        names = os.listdir(folder) if os.path.isdir(folder) else []
        for name in sorted(each for each in names if each.endswith(".json")):
            with open(os.path.join(folder, name), encoding="utf-8") as source:
                self.read(json.load(source))

    def read(self, saved):
        tool, asked, answer = saved["tool"], saved["asked"], saved["answer"]
        self.kept[key_of(tool, asked)] = answer
        at = int(asked.get("offset") or 0)
        if tool == "read_item_text":
            pages = self.lists.setdefault((answer["item_id"], answer["release"]), [])
            pages.append((at, answer["files"], answer["next_offset"]))
            for each in answer["files"]:
                self.files[answer["release"], each["path"]] = each
        elif tool == "read_template_file":
            where = asked["release"], asked["path"]
            self.pages.setdefault(where, []).append((at, answer))

    def ask(self, tool, **asked):
        asked = {name: value for name, value in asked.items() if value not in (None, 0)}
        key = key_of(tool, asked)
        if key not in self.kept:
            self.missing[key] = (tool, asked)
        return self.kept.get(key)

    def text(self, release, path, place=None, ours=None):
        """One file at a release. place is an item that holds it, and where the file stands among that item's files."""
        file = self.files.get((release, path))
        if (
            file is None
            and place
            and not self.ask("read_item_text", item_id=place[0], release=release, offset=place[1])
        ):
            return None
        if file and file["text"] is not None:
            return file["text"]
        if file and ours is not None and hashlib.sha256(ours).hexdigest() == file["digest"]:
            return words_of(ours)
        pages = sorted(self.pages.get((release, path), []), key=lambda page: page[0])
        if not pages:
            self.ask("read_template_file", path=path, release=release)
            return None
        if "absent" in pages[0][1]:
            return ABSENT
        if pages[0][1]["length"] is None:
            return UNSERVED
        # A page holds fewer characters where the text has many that JSON writes longer.
        step = len(pages[0][1]["content"]) * 9 // 10
        spans = [(at, at + len(page["content"])) for at, page in pages]
        behind = unread(spans, pages[0][1]["length"], step)
        for at in behind:
            self.ask("read_template_file", path=path, release=release, offset=at)
        if behind:
            return None
        whole = ""
        for at, page in pages:
            whole += page["content"][len(whole) - at :]
        if file and hashlib.sha256(whole.encode()).hexdigest() != file["digest"]:
            raise Refused("The pages of %s at %s do not add up to the file the server names." % (path, release))
        return whole

    def map(self, release):
        """The item map of a release."""
        if release in self.maps:
            return self.maps[release]
        pages = sorted(self.lists.get((CORE, release), []), key=lambda page: page[0])
        ends = [at + n for at, files, _ in pages for n, each in enumerate(files) if each["path"] > ENTRIES + "~"]
        ends += [at + len(files) for at, files, after in pages if after is None]
        spans = [(at, at + len(files)) for at, files, _ in pages]
        end = min(ends) if ends else max([self.items if pages else 1, *(last + 1 for _, last in spans)])
        behind = unread(spans, end, ENTRIES_A_PAGE)
        for at in behind:
            self.ask("read_item_text", item_id=CORE, release=release, offset=at)
        if behind:
            return None
        entries = {
            each["path"][len(ENTRIES) : -len(".yml")]: self.text(release, each["path"])
            for _, files, _ in pages
            for each in files
            if each["path"].startswith(ENTRIES) and each["path"].endswith(".yml")
        }
        if None in entries.values():
            return None
        self.maps[release] = Map(release, entries)
        self.maps[release].texts = entries
        return self.maps[release]

    def package(self, item, since):
        """How to bring an item in, from the release its text in the copy came from."""
        pages, at = [], 0
        while at is not None:
            page = self.ask("read_package", item_id=item, since=since, offset=at)
            if page is None:
                return None
            if "absent" in page:
                # An item the company added to its copy itself.
                return dict.fromkeys(("release", "note", "paths"), None) | {
                    "bring_in": "",
                    "where_files_differ": "",
                    "needs_from_you": [],
                    "tools": [],
                    "checks": [],
                }
            pages.append(page)
            at = page["next_offset"]
        checks = []
        for part in (part for page in pages for part in page["validations"]):
            if part["continues"] and checks:
                checks[-1]["instruction"] += part["instruction"]
            else:
                checks.append({"title": part["title"], "instruction": part["instruction"]})
        paths = [page["change"]["paths"] for page in pages]
        return {
            "release": pages[0]["change"]["to_release"],
            "note": pages[0]["change"]["note"],
            "paths": None if None in paths else sorted(sum(paths, []), key=lambda each: each["path"]),
            "bring_in": "".join(page["instructions"]["bring_in"] or "" for page in pages),
            "where_files_differ": "".join(page["instructions"]["where_files_differ"] or "" for page in pages),
            "needs_from_you": sum((page["needs_from_you"] for page in pages), []),
            "tools": sum((page["needs"]["tools"] for page in pages), []),
            "checks": checks,
        }


def unread(spans, end, step):
    """Where to read on, so that nothing before end stays unread."""
    starts, at = [], 0
    for first, last in [*sorted(spans), (end, end)]:
        starts += range(at, min(first, end), max(step, 1))
        at = max(at, last)
    return starts
