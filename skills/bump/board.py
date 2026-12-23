"""The migration board of /forge:bump: its state, its page's server and the session's commands."""

import sys

if sys.version_info < (3, 9):
    sys.exit("The migration board needs Python 3.9 or newer, and this is Python %d.%d." % sys.version_info[:2])

import argparse
import contextlib
import copy
import datetime
import difflib
import errno
import hashlib
import hmac
import http.server
import itertools
import json
import math
import os
import pathlib
import re
import secrets
import signal
import socketserver
import subprocess
import threading
import time
import urllib.parse
import webbrowser

try:
    import fcntl
except ImportError:
    sys.exit("The migration board needs macOS or Linux. On Windows, run Claude Code inside WSL.")

HOST = "127.0.0.1"
PORT = 47317
MAX_BODY = 64 * 1024
MAX_NOTE = 4000
MAX_REASON = 2000
CONTEXT = 3
MAX_FILE_ROWS = 400
MAX_ITEM_ROWS = 2000
MAX_ROW = 400
MAX_WORK = 10**9
BOARD_SCHEMA = 2
AT_ONCE = 3
NATURES = ("formatting", "docs", "settings", "behaviour", "own-file")
MERGE_LEVELS = ("always", "open", "unchanged", "person")
DEFAULT_SETTINGS = {"merge": "open", "workflows": True, "reports": True}
KIND_LABELS = {"structural": "Structural change", "new": "New item", "version": "New version", "patch": "Patch only"}
ACROSS = "Across the components"
COLUMNS = {
    "queued": "queued",
    "building": "running",
    "pr-open": "running",
    "checks": "running",
    "review": "review",
    "waiting": "you",
    "failed": "you",
    "merged": "merged",
}
LOCKED = {
    "handed": "The board is with your Claude session, so its choices are locked.",
    "running": "The migration is running, so its choices are locked.",
    "done": "This migration is finished. Run /forge:bump to open the next board.",
    "closed": "The board is closed. Run /forge:bump to open it again.",
}


class Refused(Exception):
    """A request the board turns down, with the plain sentence that says why."""


# ---------------------------------------------------------------- small helpers


def now():
    return datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def moment(text):
    value = datetime.datetime.fromisoformat(text.replace("Z", "+00:00"))
    return value if value.tzinfo else value.replace(tzinfo=datetime.timezone.utc)


def release_key(label):
    return tuple(int(part) for part in label[1:].split("."))


def major(label):
    return release_key(label)[0]


def unusable(problem):
    where = " (%s)" % problem.filename if problem.filename else ""
    return "The board's files cannot be used: %s%s." % (problem.strerror or problem, where)


def plural(count, one, many):
    return "%d %s" % (count, one if count == 1 else many)


def listed(names):
    return names[0] if len(names) == 1 else ", ".join(names[:-1]) + " and " + names[-1]


def clean(text):
    """Text a person typed: one kind of line break, no control characters, nothing UTF-8 cannot hold."""
    text = text.replace("\r\n", "\n").replace("\r", "\n")
    text = re.sub(r"[\x00-\x08\x0b-\x1f\x7f]", "", text)
    return text.encode("utf-8", "replace").decode("utf-8")


# ---------------------------------------------------------------- checking the files the session hands over
#
# A check takes a value, its path and the list of faults, and adds what is wrong. Every fault is named at once.


def text(limit=4000, blank=False):
    def check(value, path, faults):
        if not isinstance(value, str):
            faults.append("%s: must be text" % path)
        elif not blank and not value.strip():
            faults.append("%s: is empty" % path)
        elif len(value) > limit:
            faults.append("%s: is longer than %d characters" % (path, limit))

    return check


def matching(pattern, example):
    def check(value, path, faults):
        if not isinstance(value, str) or not re.fullmatch(pattern, value):
            faults.append("%s: must read like %s" % (path, example))

    return check


def number(least=0):
    def check(value, path, faults):
        if isinstance(value, bool) or not isinstance(value, int) or value < least:
            faults.append("%s: must be a whole number of %d or more" % (path, least))

    return check


def flag(value, path, faults):
    if not isinstance(value, bool):
        faults.append("%s: must be true or false" % path)


def one_of(*values):
    def check(value, path, faults):
        if isinstance(value, (bool, list, dict)) or value not in values:
            faults.append("%s: must be one of %s" % (path, ", ".join(json.dumps(each) for each in values)))

    return check


def maybe(inner):
    def check(value, path, faults):
        if value is not None:
            inner(value, path, faults)

    return check


def many(inner, least=0, most=2000):
    def check(value, path, faults):
        if not isinstance(value, list):
            faults.append("%s: must be a list" % path)
            return
        if not least <= len(value) <= most:
            faults.append("%s: must hold %d to %d entries, and holds %d" % (path, least, most, len(value)))
        for index, each in enumerate(value[:most]):
            inner(each, "%s[%d]" % (path, index), faults)

    return check


def shape(required, optional=None, extra=False):
    known = dict(required, **(optional or {}))

    def check(value, path, faults):
        if not isinstance(value, dict):
            faults.append("%s: must be an object" % (path or "the file"))
            return
        prefix = path + "." if path else ""
        for key in required:
            if key not in value:
                faults.append("%s%s: is missing" % (prefix, key))
        for key, each in value.items():
            if key in known:
                known[key](each, prefix + key, faults)
            elif not extra:
                faults.append("%s%s: is no field of this file" % (prefix, key))

    return check


def when(value, path, faults):
    try:
        moment(value)
    except (AttributeError, TypeError, ValueError):
        faults.append("%s: must be a time like 2026-11-12T09:20:00Z" % path)


def day(value, path, faults):
    try:
        if not re.fullmatch(r"\d{4}-\d\d-\d\d", value):
            raise ValueError
        datetime.date.fromisoformat(value)
    except (TypeError, ValueError):
        faults.append("%s: must be a real date like 2026-11-12" % path)


def item_id(value, path, faults):
    matching(r"[a-z0-9]+(-[a-z0-9]+)*", "deploy-gate")(value, path, faults)
    if isinstance(value, str) and len(value) > 40:
        faults.append("%s: is longer than 40 characters" % path)


RELEASE = matching(r"v\d{1,6}\.\d{1,6}", "v2.6")
VERSION = matching(r"v\d{1,6}(\.\d{1,6})?", "v2.0")
COPY_VERSION = matching(r"copy [1-9]\d{0,8}", "copy 3")
NAMED = shape({"id": item_id, "name": text(200)})
SIZE = shape({"files": maybe(number()), "lines": maybe(number())}, {"moved": maybe(number())})
CONFLICT = shape(
    {
        "file": text(1000),
        "lines": number(1),
        "what": text(2000),
        "nature": one_of(*NATURES),
        "diff": maybe(number(1)),
    },
    {"hunks": maybe(many(number(), least=1))},
)

PLAN = shape(
    {
        "schema": one_of(1),
        "company": text(200),
        "copy": matching(r"[^/\s]+(/[^/\s]+)?", "example-co/example-template"),
        "version": COPY_VERSION,
        "next_version": COPY_VERSION,
        "from": RELEASE,
        "to": RELEASE,
        "declined_only": flag,
        "items": many(
            shape(
                {
                    "id": item_id,
                    "name": text(200),
                    "component": text(100),
                    "required": flag,
                    "state": one_of("new", "changed", "unchanged"),
                    "held": maybe(VERSION),
                    "version": VERSION,
                    "release": RELEASE,
                    "steps": many(
                        shape(
                            {"kind": one_of("version", "patch"), "label": VERSION, "release": RELEASE},
                            {
                                "bullets": maybe(many(text(2000))),
                                "line": maybe(text(2000, blank=True)),
                                "described": maybe(flag),
                            },
                        )
                    ),
                    "size": maybe(SIZE),
                    "files": many(text(1000), most=5000),
                    "needs": many(item_id),
                    "conflicts": many(CONFLICT),
                    "unchecked": maybe(text(2000)),
                    "declined_last": maybe(
                        shape(
                            {
                                "version": VERSION,
                                "release": RELEASE,
                                "date": day,
                                "reason": maybe(text(20000, blank=True)),
                                "since": many(text(2000)),
                                "worth": flag,
                                "why": maybe(text(2000, blank=True)),
                            }
                        )
                    ),
                },
                {
                    "script": maybe(text(1000)),
                    "learnings": many(shape({"version": VERSION, "text": text(20000)})),
                    "instructions": maybe(text(200000, blank=True)),
                    "validations": many(text(20000)),
                    "builds_on_held": many(item_id),
                    "missing": many(NAMED),
                },
            ),
            least=1,
        ),
    },
    {"held_needs": many(shape({"id": item_id, "name": text(200), "needs": many(item_id)}))},
)

RUN = shape(
    {
        "schema": one_of(1),
        "started": when,
        "finished": maybe(when),
        "from": RELEASE,
        "to": RELEASE,
        "version": COPY_VERSION,
        "bundles": many(
            shape(
                {
                    "id": text(40),
                    "title": text(200),
                    "items": many(item_id, least=1),
                    "needs": many(text(40)),
                    "stage": text(40),
                },
                {
                    "size": maybe(SIZE),
                    "branch": maybe(text(300)),
                    "pr": maybe(shape({"number": number(1), "url": matching(r"https://[^\s\"'<>]+", "https://...")})),
                    "exact": maybe(flag),
                    "finding": maybe(
                        shape(
                            {"text": text(20000), "status": text(40)},
                            {"fix": maybe(text(20000, blank=True)), "reported": maybe(flag)},
                            extra=True,
                        )
                    ),
                    "waits_because": maybe(text(2000)),
                    "merged_at": maybe(when),
                    "merged_by": maybe(text(200)),
                },
                extra=True,
            ),
            least=1,
        ),
    },
    {
        "started_by": maybe(text(200)),
        "engine": maybe(text(40)),
        "estimate_minutes": maybe(number()),
        "log": many(shape({"at": when, "text": text(4000)}, {"bundle": maybe(text(40))}, extra=True), most=20000),
    },
    extra=True,
)

ANSWERS = many(shape({"note": text(40), "text": text(20000)}), least=1)


def checked(value, check, related=None):
    """Raise every fault of a file at once. The rules between its fields run only once each field reads right."""
    faults = []
    check(value, "", faults)
    if not faults and related:
        related(value, faults)
    if faults:
        raise Refused("\n".join(faults))
    return value


def related_plan(plan, faults):
    on_board = {item["id"] for item in plan["items"]}
    seen = set()
    if release_key(plan["to"]) < release_key(plan["from"]):
        faults.append("to: %s is older than from, %s" % (plan["to"], plan["from"]))
    for index, item in enumerate(plan["items"]):
        path = "items[%d] (%s)" % (index, item["id"])
        if item["id"] in seen:
            faults.append("%s: is on the board twice" % path)
        seen.add(item["id"])
        elsewhere = set(item.get("builds_on_held", [])) | {each["id"] for each in item.get("missing", [])}
        for need in item["needs"]:
            if need == item["id"]:
                faults.append("%s.needs: the item names itself" % path)
            elif need not in on_board and need not in elsewhere:
                faults.append("%s.needs: %s is not on the board, nor in builds_on_held or missing" % (path, need))
        for need in sorted(elsewhere & on_board):
            faults.append("%s: %s is on the board, so it belongs in needs alone" % (path, need))
        for release in [item["release"]] + [step["release"] for step in item["steps"]]:
            if release_key(release) > release_key(plan["to"]):
                faults.append("%s: Release %s is newer than %s, the release owned" % (path, release, plan["to"]))
        if item["required"] and item["declined_last"]:
            faults.append("%s: a required item cannot have been declined" % path)
        if plan["declined_only"] and not item["declined_last"]:
            faults.append("%s.declined_last: is null on a board of declined items only" % path)


def related_run(plan, choices):
    def check(run, faults):
        names = [bundle["id"] for bundle in run["bundles"]]
        placed = {}
        if (run["from"], run["to"]) != (plan["from"], plan["to"]):
            faults.append("from, to: the board goes from %s to %s" % (plan["from"], plan["to"]))
        for index, bundle in enumerate(run["bundles"]):
            path = "bundles[%d] (%s)" % (index, bundle["id"])
            if names.count(bundle["id"]) > 1:
                faults.append("%s: its id is used twice" % path)
            for need in bundle["needs"]:
                if need not in names or need == bundle["id"]:
                    faults.append("%s.needs: %s is no other bundle of this run" % (path, need))
            for each in bundle["items"]:
                if each not in choices:
                    faults.append("%s.items: %s is not on the board" % (path, each))
                elif choices[each]["choice"] != "take":
                    faults.append("%s.items: %s is not taken" % (path, each))
                elif each in placed:
                    faults.append("%s.items: %s is already in bundle %s" % (path, each, placed[each]))
                placed.setdefault(each, bundle["id"])
            if bundle["stage"] == "failed" and not bundle.get("waits_because"):
                faults.append("%s.waits_because: a failed bundle says why" % path)
            if run["finished"] and bundle["stage"] != "merged":
                faults.append("%s.stage: the run is finished, so every bundle must be merged" % path)
        if run["finished"] and moment(run["finished"]) < moment(run["started"]):
            faults.append("finished: is before started")

    return check


# ---------------------------------------------------------------- the files on disk


class Store:
    """The board's folder. Every change is a read, a change and a renamed write under one lock."""

    def __init__(self, folder):
        self.folder = os.path.abspath(folder)

    def path(self, name):
        return os.path.join(self.folder, name)

    def create(self):
        os.makedirs(self.folder, exist_ok=True)
        os.chmod(self.folder, 0o700)
        for name in ("text", "diffs", "shown"):
            os.makedirs(self.path(name), exist_ok=True)
        if not os.path.exists(self.path(".gitignore")):
            with open(self.path(".gitignore"), "w", encoding="ascii") as out:
                out.write("*\n")

    @contextlib.contextmanager
    def locked(self):
        try:
            handle = open(self.path("lock"), "a")
        except FileNotFoundError:
            raise Refused("There is no migration board here yet. Run /forge:bump to open one.")
        with handle:
            fcntl.flock(handle, fcntl.LOCK_EX)
            yield

    def load(self, name):
        try:
            with open(self.path(name), encoding="utf-8") as source:
                return json.load(source)
        except FileNotFoundError:
            return None
        except ValueError:
            raise Refused(
                "%s is not valid JSON. Restore it, or remove %s to start afresh." % (self.path(name), self.folder)
            )

    def save(self, name, value):
        self.write(name, json.dumps(value, indent=1))

    def write(self, name, words):
        draft = self.path(name + ".new")
        with open(draft, "w", encoding="ascii") as out:
            out.write(words)
            out.flush()
            os.fsync(out.fileno())
        os.replace(draft, self.path(name))

    def remove(self, name):
        with contextlib.suppress(FileNotFoundError):
            os.unlink(self.path(name))

    def parts(self):
        plan, board = self.load("plan.json"), self.load("board.json")
        if plan is None or board is None:
            raise Refused("There is no migration board here yet. Run /forge:bump to open one.")
        if board["schema"] != BOARD_SCHEMA:
            raise Refused(
                "This board was opened by another version of the forge plugin. Run /forge:bump to open it again. "
                "Your choices and notes stay."
            )
        run = self.load("run.json") if board["phase"] == "running" else None
        if board["phase"] == "running" and run is None:
            raise Refused("%s is missing, so the board cannot show the migration." % self.path("run.json"))
        return plan, board, run

    def state(self):
        with self.locked():
            parts = self.parts()
        return state_of(*parts, address=self.address())

    def diffs(self, key):
        """The changes one item's card shows, a file each in the order of its touches."""
        with self.locked():
            plan, _, _ = self.parts()
            item_on(plan, key)
            shown = self.load(shown_name(plan["diffs"]))
        if shown is None:
            raise Refused("The board's folder no longer holds these changes. Run /forge:bump to compare them again.")
        return {"item": key, "diffs": plan["diffs"], "files": shown[key]}

    def change(self, action, *args):
        """Apply one action to the board and give the new state, or raise Refused and leave the files alone."""
        with self.locked():
            plan, board, run = self.parts()
            before = copy.deepcopy(board)
            result = action(plan, board, run, *args)
            if board != before:
                self.save("board.json", board)
        return result if result is not None else state_of(plan, board, run, address=self.address())

    def serving(self):
        """Whether a server holds this folder. Its lock goes with its process, so a crash leaves none behind."""
        try:
            with open(self.path("server.lock")) as handle:
                fcntl.flock(handle, fcntl.LOCK_SH | fcntl.LOCK_NB)
                return False
        except FileNotFoundError:
            return False
        except BlockingIOError:
            return True

    def address(self, token=False):
        server = self.load("server.json") if self.serving() else None
        if not server or not server["pid"]:
            return None
        return "http://%s:%d/" % (HOST, server["port"]) + ("#k=" + server["token"] if token else "")


# ---------------------------------------------------------------- choices and what they pull along


def closure(start, edges):
    found, queue = set(), [start]
    while queue:
        for each in edges.get(queue.pop(), ()):
            if each not in found and each != start:
                found.add(each)
                queue.append(each)
    return found


class Ties:
    """Which items on the board need which, directly and through others."""

    def __init__(self, plan):
        self.items = {item["id"]: item for item in plan["items"]}
        needs = {key: [need for need in item["needs"] if need in self.items] for key, item in self.items.items()}
        needed_by = {key: [other for other in self.items if key in needs[other]] for key in self.items}
        self.needs = {key: closure(key, needs) for key in self.items}
        self.blocks = {key: closure(key, needed_by) for key in self.items}

    def required_by(self, key):
        """The first required item that falls with this one, itself included."""
        for each, item in self.items.items():
            if item["required"] and (each == key or each in self.blocks[key]):
                return item
        return None


def group_of(item):
    if item["required"]:
        return "required"
    return "decide" if item["declined_last"] or item["conflicts"] or item["unchecked"] else "clean"


def choices_of(plan, decisions, ties=None):
    """Each item's choice, and the item that moved it.

    Only what the developer pressed is stored, oldest first. Playing it again from the defaults gives the rest, so
    taking a press back also gives every item it moved its earlier choice, unless a later press still moves it.
    """
    ties = ties or Ties(plan)
    result = {
        key: {"choice": None if group_of(item) == "decide" else "take", "auto": None}
        for key, item in ties.items.items()
    }

    def move(keys, choice, cause):
        for key in keys:
            if result[key]["choice"] != choice:
                result[key] = {"choice": choice, "auto": cause}

    for key, item in ties.items.items():
        if item["required"]:
            move(ties.needs[key], "take", key)
    for decision in decisions:
        key, choice = decision["id"], decision["choice"]
        if key not in ties.items or (choice == "decline" and ties.required_by(key)):
            continue
        result[key] = {"choice": choice, "auto": None}
        move(ties.needs[key] if choice == "take" else ties.blocks[key], choice, key)
    return result


# ---------------------------------------------------------------- bundles, cost and support


def bundles_of(plan, choices, ties):
    """The pull requests the taken items land in: a preview, until a run brings its own."""
    taken = [item for item in ordered(plan) if choices[item["id"]]["choice"] == "take"]
    structural = [item for item in taken if item["required"]]
    before = {need for item in structural for need in ties.needs[item["id"]]}
    groups = {}
    for item in taken:
        key = item["id"] if rank(item) < 2 else (item["component"], item["id"] in before)
        groups.setdefault(key, []).append(item)
    groups = sorted(groups.values(), key=lambda group: rank(group[0]))
    needs = [bundle_needs(index, groups, structural, ties) for index in range(len(groups))]
    return numbered(*merged_cycles(groups, needs))


def rank(item):
    return 0 if item["required"] else 1 if item["conflicts"] or item["unchecked"] else 2


def bundle_needs(index, groups, structural, ties):
    """The bundles this one waits for: those its items need, and every structural change that does not need it."""
    where = {item["id"]: at for at, group in enumerate(groups) for item in group}
    found = {where[need] for item in groups[index] for need in item["needs"] if need in where}
    for place, lead in enumerate(structural):
        for item in groups[index]:
            follows = not item["required"] or item in structural[place + 1 :]
            if follows and item["id"] not in ties.needs[lead["id"]]:
                found.add(where[lead["id"]])
    return found - {index}


def merged_cycles(groups, needs):
    edges = dict(enumerate(needs))
    reach = {index: closure(index, edges) for index in edges}
    head = {index: min([index] + [other for other in reach[index] if index in reach[other]]) for index in edges}
    heads = sorted(set(head.values()))
    joined = [[item for index in edges if head[index] == each for item in groups[index]] for each in heads]
    links = [
        {heads.index(head[need]) for index in edges if head[index] == each for need in needs[index]} - {at}
        for at, each in enumerate(heads)
    ]
    return joined, links


def numbered(groups, needs):
    order = []
    while len(order) < len(groups):
        order.append(next(at for at in range(len(groups)) if at not in order and needs[at] <= set(order)))
    return [
        {
            "id": "B-%d" % (place + 1),
            "title": bundle_title(groups[at]),
            "items": [item["id"] for item in groups[at]],
            "needs": ["B-%d" % (order.index(need) + 1) for need in sorted(needs[at], key=order.index)],
            "why": bundle_why(groups[at]),
        }
        for place, at in enumerate(order)
    ]


def bundle_title(group):
    if len(group) == 1:
        return group[0]["name"]
    components = {item["component"] for item in group}
    return components.pop() if len(components) == 1 else ACROSS


def bundle_why(group):
    if len(group) > 1:
        names = listed([item["name"] for item in group])
        return names + (", together since they need each other" if any(rank(item) < 2 for item in group) else "")
    item = group[0]
    if item["required"]:
        return "Alone and first, the structural change"
    if item["conflicts"]:
        return "Alone, since it touches your lines"
    if item["unchecked"]:
        return "Alone, since it could not be checked against your changes"
    return "Applies cleanly"


def confirmed(bundles, items, merge):
    """The bundles a person confirms under this merge level."""
    if merge == "always":
        return set()
    return {
        bundle["id"]
        for bundle in bundles
        if merge == "person" or any(items[key]["conflicts"] or items[key]["unchecked"] for key in bundle["items"])
    }


def estimate(bundles, waits, workflows):
    """Minutes until the last merge, three bundles at once, rounded up to five.

    Ten minutes a bundle, fifteen on subagents, and ten more where a person confirms, which holds no other bundle up
    but those that need it: planning figures, unmeasured.
    """
    build, clock, left = 10 if workflows else 15, 0, list(bundles)
    built, merged = {}, {}
    while left:
        for bundle in list(left):
            working = sum(1 for end in built.values() if end > clock)
            if working < AT_ONCE and all(merged.get(need, math.inf) <= clock for need in bundle["needs"]):
                built[bundle["id"]] = clock + build
                merged[bundle["id"]] = clock + build + (10 if bundle["id"] in waits else 0)
                left.remove(bundle)
        clock = min([end for end in [*built.values(), *merged.values()] if end > clock], default=clock)
    return int(math.ceil(max(merged.values(), default=0) / 5.0) * 5)


def size_of(item):
    size = item["size"]
    if not size or size["files"] is None or size["lines"] is None:
        return None
    return {"files": size["files"], "lines": size["lines"]}


def files_edited(items):
    """Each path once, since items share files, plus the files an item counts without naming them."""
    paths, unnamed = set(), 0
    for item in items:
        paths.update(item["files"])
        size = size_of(item)
        unnamed += max(0, size["files"] - len(set(item["files"]))) if size else 0
    return len(paths) + unnamed


def cost_of(plan, choices, settings, ties):
    bundles = bundles_of(plan, choices, ties)
    waits = confirmed(bundles, ties.items, settings["merge"])
    made = [each["choice"] for each in choices.values()]
    taken = [item for key, item in ties.items.items() if choices[key]["choice"] == "take"]
    return {
        "items": len(taken),
        "declined": made.count("decline"),
        "undecided": made.count(None),
        "pull_requests": len(bundles),
        "files": files_edited(taken),
        "lines": sum(size_of(item)["lines"] for item in taken if size_of(item)),
        "unsized": sum(1 for item in taken if not size_of(item)),
        "ci_runs": 2 * len(bundles),
        "minutes": estimate(bundles, waits, settings["workflows"]),
        "at_once": AT_ONCE,
        "confirmations": len(waits),
        "bundles": bundles,
    }


def support_of(plan, choices, ties):
    """A gap is a taken or held item that builds on something the copy neither holds nor takes, as the board stands."""
    gaps = [
        {"id": key, "name": item["name"], "needs": {"id": missing["id"], "name": missing["name"]}}
        for key, item in ties.items.items()
        if choices[key]["choice"] == "take"
        for missing in item.get("missing", [])
    ]
    for held in plan.get("held_needs", []):
        if held["id"] in ties.items and choices[held["id"]]["choice"] == "take":
            continue
        for need in held["needs"]:
            item = ties.items.get(need)
            if item and not item["held"] and choices[need]["choice"] != "take":
                gaps.append({"id": held["id"], "name": held["name"], "needs": {"id": need, "name": item["name"]}})
    return {"level": "day-rate" if gaps else "full", "gaps": gaps}


# ---------------------------------------------------------------- the state document


def kind_of(item):
    if item["required"]:
        return "structural"
    if not item["held"]:
        return "new"
    return "patch" if major(item["held"]) == major(item["version"]) else "version"


def ordered(plan):
    return sorted(plan["items"], key=lambda item: (not item["required"], release_key(item["release"])))


def touches_of(items):
    files = [
        {
            "path": each["file"],
            "lines": each["lines"],
            "what": each["what"],
            "nature": each["nature"],
            "diff": each["diff"] is not None,
        }
        for item in items
        for each in item["conflicts"]
    ]
    return {"lines": sum(each["lines"] for each in files), "files": files} if files else None


def reason_of(item, board):
    kept = (item["declined_last"] or {}).get("reason") or ""
    return board["reasons"].get(item["id"], kept)


def needs_of(plan, item, choices, ties):
    held_names = {each["id"]: each["name"] for each in plan.get("held_needs", [])}
    missing = {each["id"]: each["name"] for each in item.get("missing", [])}
    result = []
    for key in dict.fromkeys(item["needs"] + item.get("builds_on_held", []) + list(missing)):
        need = {"id": key, "name": held_names.get(key, key), "where": "held", "choice": None}
        if key in ties.items:
            need.update(name=ties.items[key]["name"], where="board", choice=choices[key]["choice"])
        elif key in missing:
            need.update(name=missing[key], where="missing")
        result.append(need)
    return result


def shown_step(step):
    bullets, line = step.get("bullets") or [], (step.get("line") or "").strip() or None
    described = step.get("described")
    if described is None:
        # A server that does not send the flag yet: only the text can tell.
        described = bool(bullets or line)
    if not described:
        # What came with such a step only stands in for a description, so it never shows as one.
        bullets, line = [], None
    return {
        "kind": step["kind"],
        "label": step["label"],
        "release": step["release"],
        "bullets": bullets,
        "line": line,
        "described": described,
    }


def shown_item(plan, item, board, choices, ties):
    choice = choices[item["id"]]
    held, version, last = item["held"], item["version"], item["declined_last"]
    return {
        "id": item["id"],
        "name": item["name"],
        "component": item["component"],
        "kind": kind_of(item),
        "range": "%s to %s" % (held, version) if held and held != version else version,
        "version": version,
        "release": item["release"],
        "required": item["required"],
        "script": item.get("script"),
        "group": group_of(item),
        "touches": touches_of([item]),
        "unchecked": item["unchecked"],
        "declined_last": dict(last, reason=last["reason"] or "", why=last["why"] or "") if last else None,
        "steps": [shown_step(step) for step in item["steps"]],
        "size": size_of(item),
        "files": item["files"],
        "learnings": item.get("learnings", []),
        "instructions": item.get("instructions") or "",
        "validations": item.get("validations", []),
        "needs": needs_of(plan, item, choices, ties),
        "blocks": [
            {"id": key, "name": other["name"]} for key, other in ties.items.items() if key in ties.blocks[item["id"]]
        ],
        "held_by": [
            {"id": each["id"], "name": each["name"]}
            for each in plan.get("held_needs", [])
            if item["id"] in each["needs"]
            and each["id"] not in ties.blocks[item["id"]]
            and (each["id"] not in choices or choices[each["id"]]["choice"] != "take")
        ],
        "choice": choice["choice"],
        "auto": {"id": choice["auto"], "name": ties.items[choice["auto"]]["name"]} if choice["auto"] else None,
        "reason": reason_of(item, board),
        "notes": [
            {key: note[key] for key in ("id", "who", "answers", "text", "at", "status", "seen")}
            for note in board["notes"]
            if note["item"] == item["id"]
        ],
    }


def counts_of(items):
    def count(field, value):
        return sum(1 for item in items if item[field] == value)

    return {
        "items": len(items),
        "structural": count("kind", "structural"),
        "new": count("kind", "new"),
        "version": count("kind", "version"),
        "patch": count("kind", "patch"),
        "to_decide": count("group", "decide"),
        "undecided": count("choice", None),
        "clean": count("group", "clean"),
        "taken": count("choice", "take"),
        "declined": count("choice", "decline"),
    }


def waiting_notes(board):
    return [note for note in board["notes"] if note["who"] == "you" and note["status"] == "waiting"]


def notes_text(plan, board, items, phase, address):
    """What Copy for Claude copies. The address leaves the token out, since the text is pasted elsewhere."""
    waiting = waiting_notes(board)
    if not waiting:
        return ""
    doing = "bringing in Release %s" % plan["to"]
    if plan["declined_only"]:
        doing = "taking back what the copy declined"
    elif phase in ("running", "done"):
        doing = "the migration that brings in Release %s" % plan["to"]
    where = "the migration board at %s" % address.rstrip("/") if address else "the migration board"
    count = plural(len(waiting), "note waits", "notes wait")
    parts = ["Notes from %s for %s, %s. %s for you." % (where, plan["copy"], doing, count)]
    for item in items:
        texts = [note["text"] for note in waiting if note["item"] == item["id"]]
        if not texts:
            continue
        facts = [{"take": "taken", "decline": "declined", None: "waits for my decision"}[item["choice"]]]
        if item["touches"]:
            facts.append("touches %s I changed" % plural(item["touches"]["lines"], "line", "lines"))
        lines = ["- " + each.replace("\n", "\n  ") for each in texts]
        parts.append("\n".join(["%s (%s)" % (item["name"], ", ".join(facts))] + lines))
    parts.append("Answer each note on its card and mark it read, as /forge:board does.")
    return "\n\n".join(parts)


def minutes_between(start, end):
    return max(0, int((end - moment(start)).total_seconds() // 60))


def shown_run(run, ties):
    bundles = []
    for bundle in run["bundles"]:
        items = [ties.items[key] for key in bundle["items"]]
        extra = {
            "column": COLUMNS.get(bundle["stage"], "running"),
            "kind": list(dict.fromkeys(KIND_LABELS[kind_of(item)] for item in items)),
            "touches": touches_of(items),
            "names": [item["name"] for item in items],
        }
        bundles.append(dict(bundle, **extra))
    left = None
    if run.get("estimate_minutes") and not run["finished"]:
        spent = minutes_between(run["started"], datetime.datetime.now(datetime.timezone.utc))
        left = max(0, run["estimate_minutes"] - spent) or None
    return dict(
        run,
        log=run.get("log", []),
        bundles=bundles,
        merged=sum(1 for bundle in bundles if bundle["column"] == "merged"),
        total=len(bundles),
        waiting=sum(1 for bundle in bundles if bundle["column"] == "you"),
        minutes_left=left,
    )


def done_of(run, items):
    taken = [item for item in items if item["choice"] == "take"]
    declined = [item for item in items if item["choice"] == "decline"]
    return {
        "version": run["version"],
        "brought_in": run["to"],
        "taken": [{key: item[key] for key in ("id", "name", "version")} for item in taken],
        "declined": [{key: item[key] for key in ("id", "name", "reason")} for item in declined],
        "pulls": [
            {
                "number": bundle["pr"]["number"],
                "url": bundle["pr"]["url"],
                "title": bundle["title"],
                "items": bundle["items"],
                "merged_by": bundle.get("merged_by"),
            }
            for bundle in run["bundles"]
            if bundle.get("pr")
        ],
        "minutes": minutes_between(run["started"], moment(run["finished"])),
    }


def phase_of(board, run):
    return "done" if board["phase"] == "running" and run["finished"] else board["phase"]


def state_of(plan, board, run, address=None):
    ties = Ties(plan)
    choices = choices_of(plan, board["decisions"], ties)
    phase = phase_of(board, run)
    items = [shown_item(plan, item, board, choices, ties) for item in ordered(plan)]
    state = {
        "phase": phase,
        "company": plan["company"],
        "copy": plan["copy"],
        "version": plan["version"],
        "next_version": plan["next_version"],
        "from": plan["from"],
        "to": plan["to"],
        "declined_only": plan["declined_only"],
        "diffs": plan["diffs"],
        "counts": counts_of(items),
        "items": items,
        "support": support_of(plan, choices, ties),
        "cost": cost_of(plan, choices, board["settings"], ties),
        "settings": board["settings"],
        "notes": {
            "waiting": len(waiting_notes(board)),
            "unseen": sum(1 for note in board["notes"] if not note["seen"]),
            "text": notes_text(plan, board, items, phase, address),
        },
        "session": board["session"],
        "run": shown_run(run, ties) if run else None,
        "done": done_of(run, items) if phase == "done" else None,
    }
    revision = hashlib.sha256(json.dumps(state, sort_keys=True).encode("ascii")).hexdigest()[:16]
    return dict({"rev": revision}, **state)


# ---------------------------------------------------------------- what the page can change


def only_in(board, run, *phases):
    phase = phase_of(board, run)
    if phase not in phases:
        raise Refused(LOCKED[phase])


def item_on(plan, key):
    for item in plan["items"]:
        if item["id"] == key:
            return item
    raise Refused("That item is no longer on the board. Reload the page.")


def announce(board, kind):
    board["event_count"] += 1
    board["event"] = {"number": board["event_count"], "event": kind, "at": now()}


def decide(plan, board, run, body):
    only_in(board, run, "deciding")
    item, choice = item_on(plan, body["id"]), body["choice"]
    ties = Ties(plan)
    if choice == "decline":
        lead = ties.required_by(item["id"])
        if lead is item:
            raise Refused("%s is required, so it cannot be declined by itself." % item["name"])
        if lead:
            raise Refused("%s needs %s and is required, so it cannot be declined." % (lead["name"], item["name"]))
    if choice and choices_of(plan, board["decisions"], ties)[item["id"]]["choice"] == choice:
        return
    board["undo"][item["id"]] = {"left": choice, "before": pressed(board, item["id"])}
    board["press_count"] += 1
    press(board, item["id"], {"id": item["id"], "choice": choice, "press": board["press_count"]} if choice else None)


def pressed(board, key):
    return next((each for each in board["decisions"] if each["id"] == key), None)


def press(board, key, decision):
    kept = [each for each in board["decisions"] if each["id"] != key]
    board["decisions"] = sorted(kept + ([decision] if decision else []), key=lambda each: each["press"])


def undo(plan, board, run, body):
    """Take back the last press on one item, and leave every other press as it is."""
    only_in(board, run, "deciding")
    item, now_there = item_on(plan, body["id"]), pressed(board, body["id"])
    last = board["undo"].pop(item["id"], None)
    if not last or (now_there and now_there["choice"]) != last["left"]:
        raise Refused("%s was decided again since, so there is nothing to undo." % item["name"])
    press(board, item["id"], last["before"])


def set_reason(plan, board, run, body):
    only_in(board, run, "deciding")
    item, words = item_on(plan, body["id"]), clean(body["text"])
    if words != reason_of(item, board):
        board["reasons"][item["id"]] = words


def set_settings(plan, board, run, body):
    only_in(board, run, "deciding", "running")
    if phase_of(board, run) == "running" and set(body) - {"merge"}:
        raise Refused("The migration is running, so only who merges can still change.")
    board["settings"].update(body)


def add_note(plan, board, run, body):
    only_in(board, run, "deciding", "handed", "running")
    item, words = item_on(plan, body["item"]), clean(body["text"]).strip()
    if not words:
        raise Refused("Write the note first.")
    if run and any(item["id"] in each["items"] and each["stage"] == "merged" for each in run["bundles"]):
        raise Refused("%s is merged, so a note no longer reaches it." % item["name"])
    # Leaving the field and pressing the button both save, so the same words arrive twice.
    if any(note["item"] == item["id"] and note["text"] == words for note in waiting_notes(board)):
        return
    append_note(board, item["id"], "you", words)


def append_note(board, item, who, words, answers=None):
    board["note_count"] += 1
    note = {"id": "N-%d" % board["note_count"], "item": item, "who": who, "answers": answers, "text": words}
    mine = who == "you"
    board["notes"].append(dict(note, at=now(), status="waiting" if mine else "read", seen=mine))


def waiting_note(board, key):
    for note in waiting_notes(board):
        if note["id"] == key:
            return note
    raise Refused("Claude has read that note, or it is gone, so it can no longer change.")


def edit_note(plan, board, run, body):
    note, words = waiting_note(board, body["id"]), clean(body["text"]).strip()
    if not words:
        raise Refused("Write the note first.")
    note["text"] = words


def remove_note(plan, board, run, body):
    waiting_note(board, body["id"])
    board["notes"] = [note for note in board["notes"] if note["id"] != body["id"]]


def mark_seen(plan, board, run, body):
    for note in board["notes"]:
        if note["id"] in body["ids"]:
            note["seen"] = True


def start(plan, board, run, body):
    only_in(board, run, "deciding")
    made = [each["choice"] for each in choices_of(plan, board["decisions"]).values()]
    if None in made:
        raise Refused("%s for your decision." % plural(made.count(None), "item waits", "items wait"))
    if "take" not in made:
        raise Refused("Every item is declined, so there is nothing to start. Close the board instead.")
    board["phase"], board["session"] = "handed", None
    announce(board, "start")


def close(plan, board, run, body):
    only_in(board, run, "deciding")
    if any(each["choice"] != "decline" for each in choices_of(plan, board["decisions"]).values()):
        raise Refused("Only a board where every item is declined can be closed.")
    board["phase"], board["session"], board["recorded"] = "closed", None, False
    announce(board, "close")


def reopen(plan, board, run, body):
    if board["phase"] != "closed":
        raise Refused("The board is not closed.")
    if board["recorded"]:
        raise Refused("Your Claude session has recorded this board. Run /forge:bump to open it again.")
    board["phase"], board["event"] = "deciding", None


ID = text(100)
ACTIONS = {
    "/api/decide": (decide, shape({"id": ID, "choice": maybe(one_of("take", "decline"))})),
    "/api/undo": (undo, shape({"id": ID})),
    "/api/reason": (set_reason, shape({"id": ID, "text": text(MAX_REASON, blank=True)})),
    "/api/settings": (set_settings, shape({}, {"merge": one_of(*MERGE_LEVELS), "workflows": flag, "reports": flag})),
    "/api/note": (add_note, shape({"item": ID, "text": text(MAX_NOTE, blank=True)})),
    "/api/note/edit": (edit_note, shape({"id": ID, "text": text(MAX_NOTE, blank=True)})),
    "/api/note/remove": (remove_note, shape({"id": ID})),
    "/api/seen": (mark_seen, shape({"ids": many(ID)})),
    "/api/start": (start, shape({})),
    "/api/close": (close, shape({})),
    "/api/reopen": (reopen, shape({})),
}


# ---------------------------------------------------------------- the page's server


PAGE = os.path.join(os.path.dirname(os.path.abspath(__file__)), "page")
ASSETS = dict.fromkeys(("/", "/decide", "/start", "/run", "/done"), ("board.html", "text/html; charset=utf-8"))
ASSETS["/board.css"] = ("board.css", "text/css; charset=utf-8")
ASSETS["/fonts.css"] = ("fonts.css", "text/css; charset=utf-8")
ASSETS["/dom.js"] = ("dom.js", "text/javascript; charset=utf-8")
ASSETS["/diff.js"] = ("diff.js", "text/javascript; charset=utf-8")
ASSETS["/board.js"] = ("board.js", "text/javascript; charset=utf-8")
SECURITY_HEADERS = {
    "Content-Security-Policy": "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; "
    "font-src data:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
    "X-Content-Type-Options": "nosniff",
    "Cache-Control": "no-store",
    "Referrer-Policy": "no-referrer",
}
DOOR = "open.html"
DOOR_PAGE = """<!doctype html>
<meta charset="utf-8">
<title>Migration board</title>
<meta http-equiv="refresh" content="0; url=%s">
"""


class Stopped(Exception):
    """The folder no longer names this server, so it ends."""


class Server(http.server.ThreadingHTTPServer):
    daemon_threads = True
    # A browser opens several connections at once, and a full queue resets the ones past it.
    request_queue_size = 32
    # macOS would bind beside a program that listens on every address, and take its local traffic.
    allow_reuse_address = sys.platform != "darwin"

    def __init__(self, port, store, token):
        self.store, self.token, self.checked_at = store, token, 0.0
        super().__init__((HOST, port), Handler)
        self.origin = "http://%s:%d" % (HOST, self.server_port)

    def server_bind(self):
        # HTTPServer looks the host's name up here, which can hang for seconds on a machine that is offline.
        socketserver.TCPServer.server_bind(self)
        self.server_name, self.server_port = HOST, self.server_address[1]

    def service_actions(self):
        if time.monotonic() - self.checked_at < 0.5:
            return
        self.checked_at = time.monotonic()
        if (self.store.load("server.json") or {}).get("token") != self.token:
            raise Stopped

    def shutdown_request(self, request):
        # The side that closes first keeps the port busy for a while, so the browser goes first and a restart fits.
        with contextlib.suppress(OSError):
            request.settimeout(1)
            request.recv(1)
        super().shutdown_request(request)

    def handle_error(self, request, client_address):
        if not isinstance(sys.exc_info()[1], OSError):
            super().handle_error(request, client_address)


class Handler(http.server.BaseHTTPRequestHandler):
    timeout = 15

    def version_string(self):
        return "forge-board"

    def log_message(self, *args):
        pass

    def send_error(self, code, message=None, explain=None):
        self.answer(code, {"error": "The board does not answer that request."})

    def answer(self, code, value=None, body=b"", kind="application/json"):
        if value is not None:
            body = json.dumps(value).encode("ascii")
        self.send_response(code)
        for name, content in SECURITY_HEADERS.items():
            self.send_header(name, content)
        if code != 204:
            self.send_header("Content-Type", kind)
            self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        if code != 204 and self.command != "HEAD":
            self.wfile.write(body)

    def header_is(self, name, wanted):
        return self.headers.get_all(name, []) == [wanted]

    def host_refused(self):
        if self.header_is("Host", self.server.origin[len("http://") :]):
            return False
        self.answer(403, {"error": "The board answers only at its own address."})
        return True

    def token_refused(self):
        sent = self.headers.get("X-Forge-Board", "")
        if hmac.compare_digest(sent.encode("utf-8", "replace"), self.server.token.encode("utf-8")):
            return False
        self.answer(401, {"error": "Open the address your Claude session printed."})
        return True

    def refuse_method(self):
        if not self.host_refused():
            self.answer(405, {"error": "The board does not answer that kind of request."})

    do_HEAD = do_OPTIONS = do_PUT = do_PATCH = do_DELETE = do_TRACE = do_CONNECT = refuse_method

    def do_GET(self):
        if self.host_refused():
            return
        path, _, query = self.path.partition("?")
        asked = urllib.parse.parse_qs(query)
        if path == "/api/state":
            if not self.token_refused():
                self.send_result(self.server.store.state, known=asked.get("rev"))
        elif path == "/api/diff":
            if not self.token_refused():
                self.send_result(lambda: self.server.store.diffs(asked.get("item", [""])[0]))
        elif path in ASSETS:
            self.send_asset(*ASSETS[path])
        else:
            self.answer(404, {"error": "The board has no such page."})

    def send_result(self, work, known=None):
        try:
            result = work()
        except Refused as refusal:
            self.answer(409, {"error": str(refusal)})
        except OSError as problem:
            self.answer(500, {"error": unusable(problem)})
        else:
            self.answer(204 if known and known == [result["rev"]] else 200, result)

    def send_asset(self, name, kind):
        try:
            with open(os.path.join(PAGE, name), "rb") as source:
                body = source.read()
        except OSError:
            self.answer(500, {"error": "The plugin's page file %s cannot be read. Update the plugin." % name})
            return
        self.answer(200, body=body, kind=kind)

    def do_POST(self):
        if self.host_refused():
            return
        if not self.header_is("Origin", self.server.origin):
            self.answer(403, {"error": "The board takes changes only from its own page."})
            return
        if self.token_refused():
            return
        if self.path not in ACTIONS:
            self.answer(404, {"error": "The board has no such page."})
            return
        action, check = ACTIONS[self.path]
        body = self.read_body(check)
        if body is not None:
            self.send_result(lambda: self.server.store.change(action, body))

    def read_body(self, check):
        length = self.headers.get("Content-Length", "")
        if self.headers.get_content_type() != "application/json":
            return self.answer(415, {"error": "The board takes JSON only."})
        if "Transfer-Encoding" in self.headers or not re.fullmatch(r"[0-9]{1,18}", length):
            return self.answer(411, {"error": "The request does not say how long it is."})
        if int(length) > MAX_BODY:
            # Reading a little of it lets the browser see the answer instead of a broken connection.
            self.rfile.read(min(int(length), 4 * MAX_BODY))
            return self.answer(413, {"error": "That is too long for the board to save."})
        try:
            body = json.loads(self.rfile.read(int(length)).decode("utf-8"))
            return checked(body, check)
        except Refused as refusal:
            return self.answer(400, {"error": str(refusal)})
        except (ValueError, RecursionError):
            return self.answer(400, {"error": "The request is not valid JSON."})


def open_browser(store):
    """Open the page that leads to the board, since every user of the machine can read a command's arguments."""
    # Without a display, Python would start a text browser inside the session's own terminal.
    if sys.platform.startswith("linux") and not any(map(os.environ.get, ("DISPLAY", "WAYLAND_DISPLAY", "BROWSER"))):
        return
    with contextlib.suppress(Exception):
        webbrowser.open(pathlib.Path(store.path(DOOR)).as_uri())


def claim_folder(store):
    """Hold the folder's server lock, or give None when another server does. Checks for one take it for an instant."""
    handle = open(store.path("server.lock"), "a")
    for _ in range(10):
        try:
            fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
            return handle
        except BlockingIOError:
            time.sleep(0.05)
    handle.close()
    return None


def running_address(store):
    for _ in range(50):
        address = store.address(token=True)
        if address:
            return address
        time.sleep(0.1)
    raise Refused("Another board server holds this folder but does not say where it listens. Run serve again.")


def bind(port, kept, store):
    """Listen on the kept port with its key, or on another with a new key.

    A page left open goes on sending its key to the old port, so whoever holds that port by now may have it.
    """
    before = [(kept["port"], kept["token"])] if kept else []
    for wanted, token in [*before, (port, None), (0, None)]:
        try:
            return Server(wanted, store, token or secrets.token_urlsafe(32))
        except (OSError, OverflowError) as problem:
            if wanted == 0 or getattr(problem, "errno", None) not in (errno.EADDRINUSE, errno.EACCES):
                said = "The board cannot listen on %s, port %d: %s. A sandbox can forbid it."
                raise Refused(said % (HOST, wanted, problem))


# ---------------------------------------------------------------- the session's commands


def show(value):
    print(json.dumps(value, ensure_ascii=False), flush=True)


def read_json(path):
    try:
        with open(path, encoding="utf-8") as source:
            return json.load(source)
    except OSError as problem:
        raise Refused("%s cannot be read: %s." % (path, problem.strerror))
    except (ValueError, RecursionError) as problem:
        raise Refused("%s is not valid JSON: %s." % (path, problem))


def fresh_board():
    return {
        "schema": BOARD_SCHEMA,
        "phase": "deciding",
        "decisions": [],
        "press_count": 0,
        "undo": {},
        "reasons": {},
        "settings": dict(DEFAULT_SETTINGS),
        "notes": [],
        "note_count": 0,
        "event": None,
        "event_count": 0,
        "session": None,
        "recorded": False,
        "earlier_declines": [],
    }


def carried_over(old_plan, old, plan):
    """The board for a new plan, and whether it keeps the choices of the one before it."""
    board = fresh_board()
    if not old_plan or not old:
        return board, False
    # Numbers never start again, so a wait for an event after N stays right across boards.
    board["event_count"], board["note_count"] = old["event_count"], old["note_count"]
    if any(old_plan[key] != plan[key] for key in ("company", "copy")):
        return board, False
    known = {item["id"] for item in plan["items"]}
    board["settings"] = old["settings"]
    board["notes"] = [note for note in old["notes"] if note["item"] in known]
    # A board that was recorded or whose run finished is over, so its declines come back as decisions to make.
    if old["recorded"]:
        # .forge/items.yml holds its reasons by now, and the team can have reworded them there.
        return board, False
    board["reasons"] = {key: words for key, words in old["reasons"].items() if key in known}
    if old["phase"] == "running":
        return board, False
    kept = all(old_plan[key] == plan[key] for key in ("from", "to"))
    if kept:
        # A board of an earlier version has no number on its presses, only their order.
        presses = [each for each in old["decisions"] if each["id"] in known]
        board["decisions"] = [dict(each, press=number) for number, each in enumerate(presses, 1)]
        board["press_count"] = len(presses)
    if not old["decisions"]:
        # Nothing was decided since these were dropped, and an open that was cut never named them.
        board["earlier_declines"] = [each for each in old["earlier_declines"] if each["id"] in known]
    elif not kept:
        choices = choices_of(old_plan, old["decisions"])
        board["earlier_declines"] = [
            {"id": item["id"], "name": item["name"], "reason": reason_of(item, old)}
            for item in old_plan["items"]
            if item["id"] in known and choices[item["id"]]["choice"] == "decline"
        ]
    return board, kept


def command_open(store, options):
    plan = checked(read_json(options.plan), PLAN, related_plan)
    store.create()
    with store.locked():
        old_plan, old = store.load("plan.json"), store.load("board.json")
        run = store.load("run.json") if old and old["phase"] == "running" else None
        if run and not run["finished"]:
            raise Refused("A migration is still running here, so its board stays. Run serve to show it.")
        board, kept = carried_over(old_plan, old, plan)
        # Named by its content, so the plan before this one keeps its own until the new plan is in place.
        words = json.dumps(shown_diffs(store, plan))
        plan["diffs"] = hashlib.sha256(words.encode("ascii")).hexdigest()[:16]
        store.write(shown_name(plan["diffs"]), words)
        # The board goes first: cut between the two, the old plan stands with no choice made for another release.
        store.save("board.json", board)
        store.save("plan.json", plan)
        store.remove("run.json")
        for name in os.listdir(store.path("shown")):
            if os.path.join("shown", name) != shown_name(plan["diffs"]):
                store.remove(os.path.join("shown", name))
    state = state_of(plan, board, None)
    show(
        {
            "kept": kept,
            "earlier_declines": board["earlier_declines"],
            "phase": state["phase"],
            "counts": state["counts"],
            "support": state["support"]["level"],
            "last_event": board["event_count"],
        }
    )


def command_serve(store, options):
    store.state()
    lock = claim_folder(store)
    if not lock:
        address = running_address(store)
        print(address, flush=True)
        if options.browser:
            open_browser(store)
        return
    # The port and its key outlive the server, so a tab left open works again once the board is back.
    kept = store.load("server.json")
    if kept:
        store.save("server.json", dict(kept, pid=None))
    server = bind(options.port, kept, store)
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(0))
    try:
        address = "%s/#k=%s" % (server.origin, server.token)
        store.write(DOOR, DOOR_PAGE % address)
        store.save("server.json", {"port": server.server_port, "token": server.token, "pid": os.getpid()})
        print(address, flush=True)
        if options.browser:
            threading.Thread(target=open_browser, args=(store,), daemon=True).start()
        server.serve_forever()
    except Stopped:
        pass
    finally:
        server.server_close()
        store.remove(DOOR)
        lock.close()


def command_stop(store, options):
    serving = store.serving()
    # The server ends once the file no longer names it, so no process is ever signalled by a stale number.
    store.remove("server.json")
    if not serving:
        store.remove(DOOR)
        print("No board server runs here.")
        return
    for _ in range(100):
        if not store.serving():
            print("Stopped the board's server.")
            return
        time.sleep(0.1)
    raise Refused("The board's server did not stop within ten seconds.")


def command_wait(store, options):
    while True:
        with store.locked():
            plan, board, _ = store.parts()
        event = board["event"]
        if event and event["number"] > options.after:
            break
        time.sleep(0.4)
    choices = choices_of(plan, board["decisions"])
    picked = {choice: [key for key in choices if choices[key]["choice"] == choice] for choice in ("take", "decline")}
    notes = len(waiting_notes(board))
    show(dict(event, taken=picked["take"], declined=picked["decline"], settings=board["settings"], waiting_notes=notes))


def command_status(store, options):
    with store.locked():
        plan, board, run = store.parts()
    state = state_of(plan, board, run)
    status = {
        "phase": state["phase"],
        "counts": state["counts"],
        "support": state["support"]["level"],
        "address": store.address(token=True),
        "last_event": board["event_count"],
        "waiting_notes": state["notes"]["waiting"],
    }
    if state["run"]:
        status["run"] = {key: state["run"][key] for key in ("merged", "total", "waiting", "minutes_left")}
    show(status)


def command_notes(store, options):
    def read(plan, board, run):
        names = {item["id"]: item["name"] for item in plan["items"]}
        waiting = waiting_notes(board)
        for note in waiting:
            note["status"] = "read"
        return [
            {"id": note["id"], "item": note["item"], "name": names[note["item"]], "text": note["text"]}
            for note in waiting
        ]

    show(store.change(read))


def command_answer(store, options):
    answers = checked(read_json(options.file), ANSWERS)

    def reply(plan, board, run):
        notes = {note["id"]: note for note in board["notes"] if note["who"] == "you"}
        unknown = [each["note"] for each in answers if each["note"] not in notes]
        if unknown:
            raise Refused("The board holds no note %s, so nothing was answered." % ", ".join(unknown))
        for each in answers:
            note = notes[each["note"]]
            note["status"] = "read"
            append_note(board, note["item"], "claude", clean(each["text"]).strip(), answers=note["id"])
        return {"answered": len(answers), "cards": len({notes[each["note"]]["item"] for each in answers})}

    show(store.change(reply))


def command_hold(store, options):
    line = " ".join(clean(options.line).split())
    if not line:
        raise Refused("The line is empty. Say why the board goes back.")

    def hold(plan, board, run):
        if board["phase"] != "handed":
            raise Refused("The board was not handed over, so there is nothing to hand back.")
        board["phase"], board["event"], board["session"] = "deciding", None, {"line": line, "at": now()}

    show({"phase": store.change(hold)["phase"]})


def command_run(store, options):
    run = read_json(options.file)
    with store.locked():
        plan, board, _ = store.parts()
        if board["phase"] not in ("handed", "running"):
            raise Refused("The developer has not pressed Start, so no run can be shown.")
        checked(run, RUN, related_run(plan, choices_of(plan, board["decisions"])))
        store.save("run.json", run)
        if board["phase"] == "handed":
            board["phase"], board["event"] = "running", None
            store.save("board.json", board)
    state = store.state()
    show({"phase": state["phase"], "merged": state["run"]["merged"], "total": state["run"]["total"]})


# ---------------------------------------------------------------- the record


def git_root():
    try:
        found = subprocess.run(["git", "rev-parse", "--show-toplevel"], capture_output=True, text=True)
    except OSError:
        raise Refused("git was not found, so the board cannot find your copy.")
    if found.returncode:
        raise Refused("This folder is not a git repository. Run this in your copy of the template.")
    return found.stdout.rstrip("\n")


def held_fields(record, key):
    """What the record says the copy holds of one item, as (holds, from)."""
    line = re.search(r"(?m)^[ ]+%s:[ ]*\{(.*)$" % re.escape(key), record)
    fields = re.split(r"[ ,]note:", line.group(1))[0] if line else ""
    holds, origin = re.search(r"\bholds:\s*(\d+)", fields), re.search(r"(?<![\w-])from:\s*(v\d+\.\d+)", fields)
    return (holds.group(1), origin.group(1)) if holds and origin else None


def held_versions(items, path):
    if not items:
        return {}
    path = path or os.path.join(git_root(), ".forge", "items.yml")
    try:
        with open(path, encoding="utf-8") as source:
            record = source.read()
    except (OSError, ValueError):
        raise Refused("%s cannot be read, so what the copy holds of %s is unknown." % (path, items[0]["name"]))
    held = {item["id"]: held_fields(record, item["id"]) for item in items}
    unknown = [key for key in held if not held[key]]
    if unknown:
        raise Refused("%s does not say on one line what the copy holds of %s." % (path, ", ".join(unknown)))
    return held


def quoted(words):
    """A YAML double-quoted text on one line, whose braces a template render would otherwise read."""
    words = " ".join(part.strip() for part in clean(words).replace("\t", " ").splitlines() if part.strip())
    for plain, escaped in (("\\", "\\\\"), ('"', '\\"'), ("{", "\\x7B"), ("}", "\\x7D")):
        words = words.replace(plain, escaped)
    return '"%s"' % "".join(each if each.isprintable() else "\\U%08X" % ord(each) for each in words)


def record_line(item, reason, held, date):
    fields = ["holds: %s" % held[0], "from: %s" % held[1]] if held else []
    fields += ["declined: %d" % major(item["version"]), "declined_from: %s" % item["release"], "date: %s" % date]
    if reason.strip():
        fields.append("note: %s" % quoted(reason))
    return "  %s: { %s }" % (item["id"], ", ".join(fields))


def command_record_lines(store, options):
    faults = []
    day(options.date, "--date", faults)
    if faults:
        raise Refused(faults[0])

    def record(plan, board, run):
        if phase_of(board, run) in ("deciding", "handed"):
            raise Refused("The board is still open, so there is nothing to record yet.")
        choices = choices_of(plan, board["decisions"])
        declined = [item for item in plan["items"] if choices[item["id"]]["choice"] == "decline"]
        held = held_versions([item for item in declined if item["held"]], options.record)
        board["recorded"] = True
        return [record_line(item, reason_of(item, board), held.get(item["id"]), options.date) for item in declined]

    for line in store.change(record):
        print(line)


# ---------------------------------------------------------------- which of the client's lines Velta's change touches


def read_lines(path):
    if path == os.devnull:
        return []
    try:
        with open(path, "rb") as source:
            data = source.read()
    except OSError as problem:
        raise Refused("%s cannot be read: %s." % (path, problem.strerror))
    if b"\0" in data:
        raise Refused("%s is not a text file, so its lines cannot be compared." % path)
    lines = data.replace(b"\r\n", b"\n").split(b"\n")
    return lines if lines[-1] else lines[:-1]


class Matcher(difflib.SequenceMatcher):
    """A matcher that gives up on two texts whose many equal lines would take it minutes."""

    def __init__(self, old, new):
        super().__init__(None, old, new, autojunk=False)
        self.work = 0
        self.upto = [0, *itertools.accumulate(len(self.b2j.get(line, ())) for line in old)]

    def find_longest_match(self, old_start, old_end, new_start, new_end):
        self.work += self.upto[old_end] - self.upto[old_start]
        if self.work > MAX_WORK:
            raise Refused("The file is too large to compare.")
        return super().find_longest_match(old_start, old_end, new_start, new_end)


def changes(old, new):
    """The changed ranges between two texts, as (old start, old end, new start, new end)."""
    shorter = min(len(old), len(new))
    head = next((at for at in range(shorter) if old[at] != new[at]), shorter)
    tail = next((at for at in range(shorter - head) if old[-1 - at] != new[-1 - at]), shorter - head)
    matcher = Matcher(old[head : len(old) - tail], new[head : len(new) - tail])
    return [(head + a, head + b, head + c, head + d) for tag, a, b, c, d in matcher.get_opcodes() if tag != "equal"]


def touched(client, velta, ours, new):
    """The places where changes of both sides meet, as git merges: side by side counts, equal edits do not.

    Each place is the client's changes there and Velta's.
    """
    client, velta, found = list(client), list(velta), []
    while client and velta:
        first = end = min(client[0][0], velta[0][0])
        mine, theirs = [], []
        while True:
            if client and client[0][0] <= end:
                mine.append(client.pop(0))
                end = max(end, mine[-1][1])
            elif velta and velta[0][0] <= end:
                theirs.append(velta.pop(0))
                end = max(end, theirs[-1][1])
            else:
                break
        if mine and theirs and region(mine, first, end, ours) != region(theirs, first, end, new):
            found.append((mine, theirs))
    return found


def region(hunks, first, end, lines):
    """One side's text for the lines first to end of the old text."""
    return lines[hunks[0][2] - (hunks[0][0] - first) : hunks[-1][3] + (end - hunks[-1][1])]


def command_lines(store, options):
    if options.save is not None and options.save < 1:
        raise Refused("--save takes a number of 1 or more.")
    old, new, ours = (read_lines(path) for path in (options.old, options.new, options.ours))
    base = options.old != os.devnull
    client, velta = changes(old, ours), changes(old, new)
    if base:
        places = touched(client, velta, ours, new)
    else:
        # Velta's file takes the place of the client's own, so any difference counts, an empty file of Velta's too.
        places = [(client, velta)] if ours != new else []
    count, hunks = 0, []
    for index, (mine, _) in enumerate(places):
        for old_start, old_end, start_at, end_at in mine:
            # Lines the client removed are gone from the copy, so they count as they were and point where they stood.
            count += (end_at - start_at) or (old_end - old_start)
            first = min(start_at + 1, max(len(ours), 1))
            spaced = same_but_spaces(old[old_start:old_end] if base else new, ours[start_at:end_at])
            hunks.append({"index": index, "start": first, "end": max(first, end_at), "whitespace": spaced})
    if options.save is not None:
        replaced = [] if base else changes(ours, new)
        old, new, ours = readable(old), readable(new), readable(ours)
        if base:
            shorten(old, (client, ours), (velta, new))
            shown = [
                {
                    "yours": sides(old, ours, client, mine, [each for each in velta if each not in theirs]),
                    "velta": sides(old, new, velta, theirs, [each for each in client if each not in mine]),
                }
                for mine, theirs in places
            ]
        else:
            shorten(ours, (replaced, new))
            shown = [{"yours": [], "velta": sides(ours, new, replaced, replaced, [])} for _ in places]
        store.create()
        path = None if options.ours == os.devnull else os.path.abspath(options.ours)
        store.write(saved_name(options.save), json.dumps({"path": path, "base": base, "places": shown}))
    show({"lines": count, "hunks": hunks})


def same_but_spaces(before, after):
    """A gap that opens or closes can part or join two arguments, so only its width and line breaks are layout."""
    return on_one_line(before) == on_one_line(after)


def on_one_line(lines):
    """A line break reads as one blank, and just inside a round or square bracket as nothing."""
    parts = []
    for line in filter(None, (b" ".join(line.split()) for line in lines)):
        if parts and not parts[-1].endswith((b"(", b"[")) and not line.startswith((b")", b"]")):
            parts.append(b" ")
        parts.append(line)
    return b"".join(parts)


# ---------------------------------------------------------------- the changes a card shows


def shorten(old, *others):
    """Cut the lines that are too long for the page, in place, to the part where a changed one starts to differ."""
    starts, pairs = {}, []
    for hunks, new in others:
        for old_start, old_end, new_start, new_end in hunks:
            for at, to in zip(range(old_start, old_end), range(new_start, new_end)):
                if max(len(old[at]), len(new[to])) > MAX_ROW:
                    same = len(os.path.commonprefix([old[at], new[to]]))
                    starts[at] = min(same, starts.get(at, same))
                    pairs.append((at, new, to))
    for _, new in others:
        placed = {to: starts[at] for at, lines, to in pairs if lines is new}
        new[:] = [part_of(line, placed.get(at, 0)) for at, line in enumerate(new)]
    old[:] = [part_of(line, starts.get(at, 0)) for at, line in enumerate(old)]
    for at, new, to in pairs:
        if old[at] == new[to]:
            new[to] += " (differs further on)"


def part_of(line, differs):
    """A line of at most MAX_ROW characters, from a little before where it differs, with dots where it is cut."""
    if len(line) <= MAX_ROW:
        return line
    start = max(0, min(differs - 40, len(line) - MAX_ROW + 1)) if differs >= MAX_ROW - 40 else 0
    end = len(line) if len(line) - start < MAX_ROW else start + MAX_ROW - 1 - bool(start)
    return ("\u2026" if start else "") + line[start:end] + ("\u2026" if end < len(line) else "")


def saved_name(number):
    return os.path.join("diffs", "%d.json" % number)


def shown_name(key):
    return os.path.join("shown", key + ".json")


def sides(old, new, every, picked, others):
    """The picked changes, which follow each other in every, as git shows them: close ones together, in context."""
    first, end = picked[0][0], picked[-1][1]
    # Another change is no context, the other side's neither, so the lines around these stop where one starts.
    around = [each for each in every if each not in picked] + others
    floor = max((each[1] for each in around if each[1] <= first), default=0)
    ceiling = min((each[0] for each in around if each[0] >= end), default=len(old))
    groups = []
    for each in picked:
        if groups and each[0] - groups[-1][-1][1] <= 2 * CONTEXT:
            groups[-1].append(each)
        else:
            groups.append([each])
    return [side(old, new, group, floor, ceiling) for group in groups]


def side(old, new, group, floor, ceiling):
    first, end = max(floor, group[0][0] - CONTEXT), min(ceiling, group[-1][1] + CONTEXT)
    rows, at = [], first
    for old_start, old_end, new_start, new_end in group:
        rows += [[" ", line] for line in old[at:old_start]]
        rows += [["-", line] for line in old[old_start:old_end]]
        rows += [["+", line] for line in new[new_start:new_end]]
        at = old_end
    rows += [[" ", line] for line in old[at:end]]
    return {"start_old": first + 1, "start_new": group[0][2] - (group[0][0] - first) + 1, "rows": rows}


def shown_diffs(store, plan):
    """For each item, what its card shows of every file it touches: null for a file without a comparison."""
    faults, shown = [], {}
    for index, item in enumerate(plan["items"]):
        room, shown[item["id"]] = MAX_ITEM_ROWS, []
        for at, conflict in enumerate(item["conflicts"]):
            path = "items[%d].conflicts[%d] (%s)" % (index, at, conflict["file"])
            diff = saved_diff(store, conflict, path, faults) if conflict["diff"] else None
            if diff:
                diff, used = within(diff, min(room, MAX_FILE_ROWS))
                room -= used
            shown[item["id"]].append(diff)
    if faults:
        raise Refused("\n".join(faults))
    return shown


def saved_diff(store, conflict, path, faults):
    """The comparison a conflict names, with the places it keeps, or None and the fault that says what is wrong."""
    number = conflict["diff"]
    saved = store.load(saved_name(number))
    count = len(saved["places"]) if saved else 0
    kept = range(count) if conflict.get("hunks") is None else sorted(set(conflict["hunks"]))
    if not saved:
        faults.append("%s.diff: no comparison %d is saved, so run lines with --save %d first" % (path, number, number))
    elif saved["path"] and not saved["path"].endswith("/" + conflict["file"]):
        faults.append("%s.diff: comparison %d is of another file, %s" % (path, number, saved["path"]))
    elif saved["base"] == (conflict["nature"] == "own-file"):
        faults.append("%s.nature: must be own-file for a file compared without an old text, and only then" % path)
    elif not kept or kept[-1] >= count:
        faults.append("%s.hunks: must name indexes that lines printed for comparison %d" % (path, number))
    else:
        return {"base": saved["base"], "hunks": [saved["places"][each] for each in kept]}
    return None


def rows_in(changed):
    return sum(len(each["rows"]) for each in changed)


def tally_of(changed):
    marks = [mark for each in changed for mark, _ in each["rows"]]
    return {"added": marks.count("+"), "removed": marks.count("-")}


def first_rows(changed, room):
    kept = []
    for each in changed:
        if room > 0:
            kept += [each] if len(each["rows"]) <= room else cut_side(each, room)
            room -= len(each["rows"])
    return kept


def cut_side(whole, room):
    """The first rows of one side, with room for what a change adds beside what it removes."""
    old, new, kept = whole["start_old"], whole["start_new"], []
    for same, run in itertools.groupby(whole["rows"], key=lambda row: row[0] == " "):
        run = list(run)
        removed, added = [[row for row in run if row[0] == mark] for mark in "-+"]
        if same or len(run) <= room:
            pieces = [(old, run[:room])]
        else:
            first = min(len(removed), max(room // 2, room - len(added)))
            pieces = [(old, removed[:first]), (old + len(removed), added[: room - first])]
        for start, rows in pieces:
            if rows and kept and next_old(kept[-1]) == start:
                kept[-1]["rows"] += rows
            elif rows:
                kept.append({"start_old": start, "start_new": new, "rows": rows})
        room -= sum(len(rows) for _, rows in pieces)
        if room <= 0:
            break
        old += len(run) - len(added)
        new += len(run) - len(removed)
    return kept


def next_old(piece):
    return piece["start_old"] + sum(mark != "+" for mark, _ in piece["rows"])


def within(diff, room):
    """The diff in at most this many rows, with what it leaves out and the full counts, and how many rows it takes."""
    tally = {side: tally_of([each for hunk in diff["hunks"] for each in hunk[side]]) for side in ("yours", "velta")}
    hunks, left, cut = [], room, 0
    for hunk in diff["hunks"]:
        # A long change on one side leaves the other at least half of the room.
        yours = first_rows(hunk["yours"], max(left // 2, left - rows_in(hunk["velta"])))
        left -= rows_in(yours)
        velta = first_rows(hunk["velta"], left)
        left -= rows_in(velta)
        cut += rows_in(hunk["yours"]) + rows_in(hunk["velta"]) - rows_in(yours) - rows_in(velta)
        if yours or velta:
            hunks.append({"yours": yours, "velta": velta})
    return dict(diff, hunks=hunks, cut=cut, tally=tally), room - left


# ---------------------------------------------------------------- hiding what looks like a secret


DOTS = "\u2022" * 8
MAX_READ = 4000
KEY_BEGIN = re.compile(r"-----BEGIN [A-Z0-9 ]{0,40}PRIVATE KEY[A-Z ]{0,10}-----")
KEY_END = re.compile(r"-----END [A-Z0-9 ]{0,40}PRIVATE KEY")
KEY_RUN = re.compile(r"[A-Za-z0-9+/=]{16,}")
KEY_HEADER = re.compile(r"\W{0,20}[A-Z][A-Za-z-]{2,20}: ")
# A name that sounds like a secret, or an entry's "value", and what stands between it and the text it is given: an
# assignment with or without a type, a default as in ${NAME:-text} and getenv("NAME", "text"), or an "or".
SECRETIVE = re.compile(r"(?i)passw(?:or)?d|pwd|passphrase|secret|credential|token|key")
STRONG = re.compile(r"(?i)passw|pwd|passphrase|secret|credential")
ASSIGNED = re.compile(
    r"""(?ix)
    (?P<name>(?:passw(?:or)?d|pwd|passphrase|secret|credential|token|key)[\w.-]{0,40}|\bvalue)
    ["'`]?[\])]?\s{0,8}
    (?::\s?[\w\[\]|.\ ]{1,40}=|:[-=]|=>|={1,3}|:
    |(?P<default>,\s{0,8}(?:default\s?=\s?)?|\|\||\?\?|\bor\b)(?=\s{0,8}[bfru]{0,2}["'`]))
    \s{0,8}(?:[bfru]{0,2}(?P<mark>\"{3}|'{3}|["'`]))?
    """
)
QUOTED = {mark: re.compile(r"(?:\\.|[^%s\\])*" % mark) for mark in "\"'`"}
ENTRY = re.compile(r"""(?i)\b(?:name|key)["']?\s{0,8}[:=]\s{0,8}["']?(?P<name>[\w.-]+)""")
EXPORTED = re.compile(r"\s*(?:export\s+|-\s+)?[\w.-]+=$")
PHRASE = re.compile(r"(?!.*\b(?:if|or|and|not|in|is|await)\b)[\w'-]+(?: [\w'-]+){2,}$")
# What stands for a value kept elsewhere, such as ${NAME}, {{ name }}, $(command), <placeholder>, $NAME or a call.
STANDS_IN = re.compile(r"\$\{\{[^}]*\}\}|\{\{[^}]*\}\}|\$?\{[\w.]+\}|\$\([^)]*\)|%\(\w+\)s|%\w+%|<[\w .-]+>")
REFERENCE = re.compile(
    r"""(?x)
    (?:\$[A-Za-z_]\w*
    |(?:(?:await|new)\s)?[A-Za-z_$][\w.$:>-]*(?:(?:\(.*\)|\[.*\]|<.*>)[\w.()\[\]!?]*|[(\[{])
    |[\[({](?:.*["',:\])}].*)?)[\s,;:)}\]]*$
    """
)
KNOWN = re.compile(
    r"\b(?:[srp]k[-_](?:live|test|ant|proj)[-_][\w-]{8,}|gh[opsur]_\w{16,}|github_pat_\w{16,}|xox[a-z]-[\w-]{8,}"
    r"|AKIA[0-9A-Z]{16}|eyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]*)"
)
SIGNED_IN = re.compile(
    r"""(?ix)
    (\bauthorization["'`\]]{0,2}\s{0,8}[:=,]\s{0,8}["'`]?(?:[a-z]{1,20}\s{1,8})?|\b(?:bearer|basic)\s{1,8})
    (?=[a-z+/_.~-]{0,400}[\d=]|[\w+/=.~-]{24})[\w+/=.~-]{12,}
    """
)
IN_ADDRESS = re.compile(r"(://[^\s/:@\"']{0,100}:)[^\s/@\"'$<{][^\s/@\"']{2,}(?=@)")


def readable(lines):
    """A file's lines as the page shows them: secrets as dots, and unseen characters by their code."""
    lines = hidden([line[:MAX_READ].decode("utf-8", "replace") for line in lines])
    return ["".join(c if c.isprintable() or c == "\t" else "<U+%04X>" % ord(c) for c in line) for line in lines]


def hidden(lines):
    result, inside, entry = [], False, ""
    for line in lines:
        begin, end = KEY_BEGIN.search(line), KEY_END.search(line)
        if begin:
            inside = not end
            rest = line[begin.end() :]
            line = line[: begin.end()] + (DOTS if len(rest) > 16 else rest)
        elif inside and end:
            inside = False
            line = (DOTS if end.start() > 16 else line[: end.start()]) + line[end.start() :]
        elif inside and in_key(line):
            line = DOTS if line.strip() else line
        else:
            inside = False
            named = ENTRY.search(line)
            entry = named["name"] if named else entry if line.strip() else ""
            line = IN_ADDRESS.sub(r"\1" + DOTS, without_values(line, entry))
            line = SIGNED_IN.sub(r"\1" + DOTS, KNOWN.sub(DOTS, line))
        result.append(line)
    return result


def in_key(line):
    """Whether a line can belong to a private key's text, also where code or a quote wraps it."""
    words = re.sub(r"\\n|[\s#/*\"'`+\\>,;-]", " ", line).split()
    return len(words) < 2 or bool(KEY_RUN.search(line) or KEY_HEADER.match(line))


def without_values(line, entry):
    """The line with dots for each value whose name sounds like a secret. An entry's value goes by the entry's name."""
    shown, at = [], 0
    while True:
        found = ASSIGNED.search(line, at)
        if not found:
            return "".join(shown) + line[at:]
        name = entry if found["name"].lower() == "value" else found["name"]
        length = secret_length(name, found, line)
        shown.append(line[at : found.end()] + (DOTS if length else ""))
        at = found.end() + length


def secret_length(name, found, line):
    """How much of the line after an assignment is a secret, 0 for none."""
    if not SECRETIVE.search(name):
        return 0
    start, strong = found.end(), STRONG.search(name)
    if found["mark"]:
        value = QUOTED[found["mark"][0]].match(line, start)[0]
    else:
        value = re.split(r"\s#", line[start:], maxsplit=1)[0].rstrip()
    if re.match(r"https?://", value) or refers(value, found["mark"]):
        return 0
    if strong and found["mark"] and not found["default"]:
        return len(value) if len(value) >= 4 else 0
    if not found["mark"]:
        if strong and " " in value and (EXPORTED.match(line[:start]) or PHRASE.match(value)):
            return len(value)
        value = re.match(r"\S*", value)[0].rstrip(",;:)}]\"'`")
    return len(value) if looks_secret(name, value, found) else 0


def refers(value, quoted):
    """Whether a value only names where the real one is kept."""
    rest = STANDS_IN.sub("", value)
    if rest != value and not re.search(r"\w", rest):
        return True
    return bool(re.match(r"\$[A-Za-z_]\w*$", value) if quoted else REFERENCE.match(value))


def looks_secret(name, value, found):
    digit = any(each.isdigit() for each in value)
    if STRONG.search(name):
        if value.isdigit():
            return len(value) >= 8
        marked = digit or re.search(r"[^\w./:-]", value) or found["name"].isupper()
        return len(value) >= (6 if marked else 12)
    plain = re.match(r"\S+$" if found["mark"] else r"[\w+/=.~!@%^&*:#?$-]+$", value)
    return bool(plain) and ((digit and len(value) >= 16) or (value.isalpha() and len(value) >= 24))


# ---------------------------------------------------------------- the command line


COMMANDS = {
    "open": command_open,
    "serve": command_serve,
    "wait": command_wait,
    "status": command_status,
    "notes": command_notes,
    "answer": command_answer,
    "hold": command_hold,
    "run": command_run,
    "record-lines": command_record_lines,
    "stop": command_stop,
    "lines": command_lines,
}


def parser():
    top = argparse.ArgumentParser(prog="board.py", description=__doc__, allow_abbrev=False)
    commands = top.add_subparsers(dest="command", required=True, metavar="command")

    def command(name, about):
        added = commands.add_parser(name, help=about, description=about, allow_abbrev=False)
        added.add_argument("--dir", help="the board's folder, .tmp/forge-board under the git root by default")
        return added

    command("open", "check a plan and open its board").add_argument("--plan", required=True)
    serve = command("serve", "serve the board's page on this machine")
    serve.add_argument("--port", type=int, default=PORT)
    serve.add_argument("--no-browser", dest="browser", action="store_false")
    command("wait", "wait until the developer starts or closes the board").add_argument("--after", type=int, default=0)
    command("status", "say where the board stands")
    command("notes", "print the waiting notes and mark them read")
    command("answer", "put replies on the notes' cards").add_argument("--file", required=True)
    command("hold", "hand a started board back").add_argument("--line", required=True)
    command("run", "show the state of a running migration").add_argument("--file", required=True)
    record = command("record-lines", "print the record's line of each declined item")
    record.add_argument("--date", default=datetime.date.today().isoformat())
    record.add_argument("--record", help="the record that says what the copy holds, .forge/items.yml by default")
    lines = command("lines", "count the client's changed lines that Velta's change touches")
    for name in ("--old", "--new", "--ours"):
        lines.add_argument(name, required=True)
    lines.add_argument("--save", type=int, help="also save the comparison under this number, for the plan to name")
    command("stop", "stop the board's server")
    return top


def main():
    options = parser().parse_args()
    os.umask(0o077)
    for stream in (sys.stdout, sys.stderr):
        stream.reconfigure(encoding="utf-8", errors="backslashreplace")
    try:
        if options.command == "lines" and options.save is None:
            command_lines(None, options)
        else:
            folder = options.dir or os.path.join(git_root(), ".tmp", "forge-board")
            COMMANDS[options.command](Store(folder), options)
    except Refused as refusal:
        sys.exit(str(refusal))
    except OSError as problem:
        sys.exit(unusable(problem))
    except KeyboardInterrupt:
        sys.exit(130)


if __name__ == "__main__":
    main()
