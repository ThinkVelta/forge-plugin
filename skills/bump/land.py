# /// script
# requires-python = ">=3.14"
# dependencies = ["copier==9.19.1"]
#
# [tool.uv]
# exclude-newer = "2026-12-20T00:00:00Z"
# ///
"""The migration engine of /forge:bump: lands the items a board took, one pull request a bundle.

It never pushes and never merges. It prints the merge command once a bundle may merge, so the repository's own rules
still judge it. Its state sits beside the board's, and .forge/items.yml says what has landed.
"""

import argparse
import contextlib
import datetime
import fcntl
import hashlib
import json
import os
import pathlib
import re
import shutil
import subprocess
import sys
import time

# The plugin's folder stays as it was installed.
sys.dont_write_bytecode = True

import merge
import yaml
from board import (
    AT_ONCE,
    OVER,
    RUN,
    Refused,
    Store,
    Ties,
    checked,
    choices_of,
    clean,
    cost_of,
    files_edited,
    git_root,
    held_fields,
    major,
    many,
    now,
    number,
    one_of,
    plural,
    read_json,
    reason_of,
    record_line,
    related_run,
    release_key,
    shape,
    size_of,
    text,
)
from itemmap import ENTRIES, lines_of, renamed
from texts import ABSENT, UNSERVED, Texts, words_of

RECORD = ".forge/items.yml"
LANDING = ".forge/landing.jinja"
CHECKER = "scripts/check-item-map.py"
MANIFESTS = ("pyproject.toml", "package.json", "pnpm-workspace.yaml")
ENTRY = re.compile(r" +([a-z0-9]+(?:-[a-z0-9]+)*): *\{")
ORIGIN = re.compile(r"(?:https://|ssh://)?(?:[^@/]*@)?([^/:@]+)(?::\d+)?[:/]([\w.-]+/[\w.-]+?)(?:\.git)?/?")
CALLS_AT_ONCE = 40
BUSY = ("building", "pr-open", "checks", "review")
# The pull request that only ends the record, for a migration whose last bundle merged without it.
CLOSING = "record"
# How many seconds after a commit's first look its checks can still be starting.
CHECKS_START_WITHIN = 180

RESOLVED = many(shape({"file": text(1000), "how": text(2000)}))
PROOF = many(
    shape({"check": number(1), "result": one_of("passed", "failed", "does not apply"), "evidence": text(4000)})
)

CONFLICTS = {
    "both": "The team and Velta changed the same lines. The file holds both, between conflict markers.",
    "deleted": "Velta changed this file and the team had deleted it. It is still deleted.",
    "removed": "Velta took this file out and the team had changed it. It is still there.",
    "own-file": "Velta adds a file here and the team had one of its own. Velta's is in its place now. "
    "`git show {base}:<path>` prints the team's.",
    "unserved": "Velta changed this file, and the server cannot hand it out since it is no text. It is as it was.",
}


# ---------------------------------------------------------------- programs and files


def call(*command, cwd, ok=(0,)):
    try:
        done = subprocess.run(command, cwd=cwd, capture_output=True, text=True)
    except FileNotFoundError:
        raise Refused("`%s` was not found, and the migration needs it." % command[0])
    if done.returncode not in ok:
        words = (done.stderr or done.stdout).strip()
        raise Refused(
            "`%s` failed: %s" % (" ".join(command[:4]), words.split("\n")[-1] if "Traceback" in words else words)
        )
    return done.stdout


def git(folder, *args, ok=(0,)):
    # The template's paths hold braces and brackets, which a pathspec would read as a pattern.
    return call("git", "--literal-pathspecs", *args, cwd=folder, ok=ok)


def inside(tree, path):
    """A path of the template in a tree, never one that leads out of it."""
    parts = pathlib.PurePosixPath(path).parts
    if not parts or path.startswith("/") or ".." in parts or ".git" in parts:
        raise Refused("%s is no path in the template." % path)
    return os.path.join(tree, path)


def read_bytes(tree, path):
    try:
        with open(inside(tree, path), "rb") as source:
            return source.read()
    except (FileNotFoundError, NotADirectoryError):
        return None


def read_text(tree, path):
    """A file's text, None for no file, or UNSERVED for one that is no text."""
    data = read_bytes(tree, path)
    return None if data is None else words_of(data)


def put(tree, path, words):
    """Write a file, or remove it for None."""
    whole = inside(tree, path)
    if words is None:
        with contextlib.suppress(FileNotFoundError):
            os.unlink(whole)
        return
    fresh = not os.path.exists(whole)
    os.makedirs(os.path.dirname(whole), exist_ok=True)
    with open(whole, "w", encoding="utf-8", newline="") as out:
        out.write(words)
    if fresh:
        os.chmod(whole, 0o755 if words.startswith("#!") else 0o644)


def digest(tree, path):
    data = read_bytes(tree, path)
    return hashlib.sha256(data).hexdigest() if data is not None else None


def ask(store, texts, again):
    """Print the calls still to make, for Claude to make them, and say whether there were any."""
    calls = list(texts.missing.items())[:CALLS_AT_ONCE]
    if not calls:
        return False
    with store.locked():
        wanted = store.load("wanted.json") or {}
        for key, (tool, asked) in calls:
            wanted[key] = wanted.get(key, 0) + 1
            if wanted[key] > 3:
                # The next run names all of them again.
                store.save("wanted.json", {name: tries for name, tries in wanted.items() if name not in dict(calls)})
                raise Refused(
                    "Three tries kept no answer of %s %s. When the server refused it, that is why. When it answered, "
                    "the plugin's hooks do not run here, and this needs them: look for disableAllHooks or "
                    "allowManagedHooksOnly in Claude Code's settings." % (tool, json.dumps(asked))
                )
        store.save("wanted.json", wanted)
    more = len(texts.missing) - len(calls)
    print(
        "Make these %s to the Velta Forge server, as many at once as you can. Each answer is kept on disk and shows "
        "as one line. Then run `%s` again%s."
        % (plural(len(calls), "call", "calls"), again, ", which names %d more" % more if more else "")
    )
    for _, (tool, asked) in calls:
        print(tool, json.dumps(asked))
    return True


# ---------------------------------------------------------------- the record


def entries_of(words):
    try:
        record = yaml.safe_load(words)
    except yaml.YAMLError:
        record = None
    if not isinstance(record, dict) or not isinstance(record.get("items"), dict):
        raise Refused("%s cannot be read as the copy's record. Restore it from git." % RECORD)
    return record


def with_entry(words, key, line):
    """The record with one item's line, in the place of the one it has or by its name."""
    lines = words.rstrip("\n").replace("\nitems: {}", "\nitems:").split("\n")
    places = [(found[1], at) for at, found in enumerate(map(ENTRY.match, lines)) if found]
    if key in dict(places):
        lines[dict(places)[key]] = line
    elif key in entries_of(words)["items"]:
        raise Refused("%s does not say on one line what the copy holds of %s." % (RECORD, key))
    else:
        lines.insert(next((at for name, at in places if name > key), len(lines)), line)
    return "\n".join(lines) + "\n"


def with_path(words, old, new):
    """An item's entry in the map with another path for one of its files, and the list it stands in still in order."""

    def ordered(run):
        lines = run[0].splitlines(keepends=True)
        return "".join(sorted(lines, key=lambda line: line.split('"')[1]) if '"%s"' % new in run[0] else lines)

    changed = re.sub(r"(?<![^\s\"'\[,])%s(?![^\s\"'\],])" % re.escape(old), lambda _: new, words)
    return re.sub(r'(?m)(?:^ *- "[^"\n]*"\n)+', ordered, changed) if changed != words else words


def with_field(words, key, value):
    return re.sub(r"(?m)^%s:.*$" % key, lambda _: "%s: %s" % (key, value), words, count=1)


# ---------------------------------------------------------------- the migration


class Migration:
    def __init__(self, folder):
        self.store = Store(folder)
        self.root = os.path.dirname(os.path.dirname(self.store.folder))
        with self.store.locked():
            self.plan, self.board, self.run = self.store.parts()
            self.state = self.store.load("land.json")
        self.ties = Ties(self.plan)
        self.items = self.ties.items
        self.choices = choices_of(self.plan, self.board["decisions"], self.ties)

    @property
    def base(self):
        return "origin/" + self.state["base"]

    def running(self):
        if self.run is None or self.state is None:
            raise Refused("No migration runs in this copy. Run /forge:bump to open its board.")

    @contextlib.contextmanager
    def changing(self):
        """The run and the engine's own state, read again and written back under the board's lock."""
        with self.store.locked():
            _, _, self.run = self.store.parts()
            self.state = self.store.load("land.json")
            yield
            checked(self.run, RUN, related_run(self.plan, self.choices))
            self.store.save("land.json", self.state)
            self.store.save("run.json", self.run)

    @contextlib.contextmanager
    def alone(self):
        """One git command at a time on what every bundle shares: the branches, the worktrees and origin's state."""
        with open(self.store.path("git.lock"), "a") as handle:
            fcntl.flock(handle, fcntl.LOCK_EX)
            yield

    def fetch(self):
        with self.alone():
            git(self.root, "fetch", "--quiet", "origin")

    def follow(self, key):
        """Take over what somebody added to a bundle's branch on GitHub, where the worktree has nothing of its own."""
        self.fetch()
        work = self.work(key)
        there = "refs/remotes/origin/" + work["branch"]
        if not git(self.root, "for-each-ref", there) or git(work["tree"], "status", "--porcelain").strip():
            return
        ahead, behind = git(work["tree"], "rev-list", "--left-right", "--count", "HEAD..." + there).split()
        if ahead == "0" and behind != "0":
            came = self.files(work, "HEAD..." + there)
            git(work["tree"], "merge", "--quiet", "--ff-only", there)
            with self.changing():
                self.meets(key, came)

    def meets(self, key, came):
        """Remember the files the team changed since a bundle landed. Whoever edits those next edits the team's code."""
        work = self.state["work"][key]
        work["edited"] = sorted({*work.get("edited", ()), *came})

    def bundle(self, key):
        self.running()
        if key == CLOSING:
            return {"id": CLOSING, "title": "the copy's record", "items": [], "needs": [], "stage": None}
        found = next((each for each in self.run["bundles"] if each["id"] == key), None)
        if not found:
            raise Refused("%s is no bundle of this migration." % key)
        return found

    def wanted(self, key):
        """A bundle, unless the developer left it out."""
        bundle = self.bundle(key)
        if bundle["stage"] == "dropped":
            raise Refused("The developer left %s out, so nothing of it lands." % key)
        return bundle

    def work(self, key):
        """What the engine knows of a bundle that has started."""
        self.wanted(key)
        if key not in self.state["work"]:
            raise Refused("%s has not started. Run `land %s` first." % (key, key))
        work = self.state["work"][key]
        if not work.get("over") and not os.path.isdir(work["tree"]):
            # Somebody removed the worktree. The branch holds what was committed.
            with self.alone():
                git(self.root, "worktree", "prune")
                git(self.root, "worktree", "add", "--quiet", work["tree"], work["branch"])
        return work

    def tell(self, key, words, **fields):
        """Set fields of a bundle on the page, and add a line to what the session does. Only inside changing()."""
        bundle = self.bundle(key)
        if fields.get("waits_because"):
            # The page shows plain text.
            fields["waits_because"] = fields["waits_because"].replace("`", "")
        bundle.update(fields)
        line = {"at": now(), "text": words.replace("`", "")}
        self.run.setdefault("log", []).append(line if key == CLOSING else dict(line, bundle=key))

    def last(self, bundle):
        """Whether nothing is left once this bundle merges, so that it ends the record."""
        return all(each["stage"] in OVER for each in self.run["bundles"] if each["id"] != bundle["id"])

    # -- Velta's texts

    def texts(self):
        return Texts(self.store.path("answers"), self.state["entries"])

    def since(self, item):
        """The release whose text of an item the copy holds, or None for an item it does not hold."""
        if not item["held"]:
            return None
        first = release_key(item["steps"][0]["release"]) if item["steps"] else (0, 0)
        if item["declined_last"] and first[1]:
            # The copy stayed on the text from before the first version it declined.
            return "v%d.%d" % (first[0], first[1] - 1)
        # A migration that never ended can have landed a newer text of it than the release the copy names.
        return max(self.plan["from"], self.state["held"].get(item["id"], self.plan["from"]), key=release_key)

    def packages(self, texts, items):
        found = {item["id"]: texts.package(item["id"], self.since(item)) for item in items}
        for key, package in found.items():
            if package and package["release"] != self.run["to"]:
                raise Refused(
                    "Velta Forge answered for Release %s, and this migration brings in Release %s."
                    % (package["release"], self.run["to"])
                )
            if package and package["paths"] is None:
                raise Refused("Velta Forge serves no text of %s: %s" % (self.items[key]["name"], package["note"]))
        return found

    def releases(self, items):
        return {self.run["to"], self.run["from"], *(self.since(item) or self.run["from"] for item in items)}

    def labels(self, release):
        """What a conflict calls its three texts."""
        return "your copy", "Velta %s" % release, "Velta %s" % self.run["to"]

    def moves(self, texts, release):
        """The files the item map names that have another name since a release, by the one they have now."""
        old, new = ({*each.files, *each.claims} for each in (texts.map(release), texts.map(self.run["to"])))
        return renamed(old - new, new - old)

    # -- one bundle

    def items_of(self, bundle):
        return [self.items[key] for key in bundle["items"]]

    def changes_of(self, texts, item, tree):
        """Each file an item changes: its path, Velta's old and new text of it, and the path it had before.

        A copy that is the same as its source comes as the source's path instead of texts.
        """
        since, target = self.since(item), texts.map(self.run["to"])
        paths = texts.package(item["id"], since)["paths"]
        before = [each["path"] for each in paths if each["status"] != "added"]
        after = [each["path"] for each in paths if each["status"] != "removed"]
        gone, came = ([each["path"] for each in paths if each["status"] == kind] for kind in ("removed", "added"))
        names = renamed(gone, [path for path in came if target.source(path) == path])
        # Where the copy has a file at both paths, each is one of its own.
        names = {path: was for path, was in names.items() if None in (read_bytes(tree, path), read_bytes(tree, was))}
        for each in paths:
            path = each["path"]
            if each["status"] == "unchanged" or path.startswith(ENTRIES) or path == LANDING or path in names.values():
                continue
            was, ours = names.get(path, path), read_bytes(tree, path)
            ours = read_bytes(tree, was) if ours is None else ours
            source = target.source(path) if each["status"] != "removed" else path
            if source != path and (ours == read_bytes(tree, source) if ours is not None else each["status"] == "added"):
                # A new copy of a file comes with the item that owns it.
                if ours is not None or target.root(path)[0] == item["id"]:
                    yield path, source, None, path
                continue
            release = since or self.run["from"]
            place = (item["id"], before.index(was)) if was in before else None
            old = texts.text(release, was, place, ours)
            new = None
            if path in after:
                new = texts.text(self.run["to"], path, (item["id"], after.index(path)), ours)
            else:
                new = ABSENT
            yield path, old, new, was

    def open_tree(self, bundle):
        """A worktree on the bundle's own branch, or on the branch a session that is gone left for it."""
        key = bundle["id"]
        branch = "forge/%s-%s" % (self.run["version"].replace(" ", "-"), self.state["slugs"][key])
        tree = self.store.path("trees/" + key)
        with self.alone():
            git(self.root, "fetch", "--quiet", "origin")
            git(self.root, "worktree", "prune")
            if os.path.exists(tree):
                raise Refused("%s is left from another migration. Remove that worktree, then go on." % tree)
            names = ["refs/heads/" + branch, "refs/remotes/origin/" + branch]
            found = git(self.root, "for-each-ref", "--format=%(refname)", *names).split()
            ahead = [
                name for name in found if git(self.root, "rev-list", "--count", self.base + ".." + name).strip() != "0"
            ]
            start = ahead[-1] if ahead else self.base
            adopted = bool(ahead)
            if adopted and not self.holds(git(self.root, "show", start + ":" + RECORD), bundle):
                raise Refused("The branch %s holds other work. Rename or remove it, then go on." % branch)
            if "refs/heads/" + branch in found and start != self.base:
                git(self.root, "worktree", "add", "--quiet", tree, branch)
                if start != "refs/heads/" + branch:
                    git(tree, "merge", "--quiet", "--ff-only", start)
            else:
                git(self.root, "worktree", "add", "--quiet", "--no-track", "-B", branch, tree, start)
        return {"branch": branch, "tree": tree, "adopted": adopted}

    def holds(self, words, bundle):
        """Whether a record says that every item of a bundle has landed."""
        entries = entries_of(words)["items"]
        if bundle["id"] == CLOSING:
            return entries_of(words).get("version") == self.run["version"]
        return all(
            (entries.get(item["id"]) or {}).get("from") == item["release"]
            and entries[item["id"]].get("holds") == major(item["version"])
            and "declined" not in entries[item["id"]]
            for item in self.items_of(bundle)
        )

    def recorded(self, words, bundle):
        """The record with what a bundle lands. The first bundle adds the declines, and the last one ends it."""
        today = datetime.date.today().isoformat()
        for item in self.items_of(bundle):
            line = "  %s: { holds: %d, from: %s, date: %s }" % (
                item["id"],
                major(item["version"]),
                item["release"],
                today,
            )
            words = with_entry(words, item["id"], line)
        last = self.last(bundle)
        declined = {
            key: reason_of(self.items[key], self.board)
            for key in self.items
            if self.choices[key]["choice"] == "decline"
        }
        if last:
            dropped = [each for each in self.run["bundles"] if each["stage"] == "dropped"]
            declined.update((key, each["waits_because"]) for each in dropped for key in each["items"])
        for key, reason in declined.items() if last or bundle["id"] == self.run["bundles"][0]["id"] else ():
            item = self.items[key]
            if (entries_of(words)["items"].get(key) or {}).get("declined_from") != item["release"]:
                words = with_entry(words, key, record_line(item, reason, held_fields(words, key), today))
        if last:
            words = with_field(with_field(words, "version", self.run["version"]), "brought_in", self.run["to"])
        return words

    def map_faults(self, tree, write=False):
        """What the copy's own check says about its item map, without line numbers, which move with every edit."""
        if not os.path.exists(os.path.join(tree, CHECKER)):
            return []
        command = [sys.executable, CHECKER, *(["--write"] if write else []), "."]
        done = subprocess.run(command, cwd=tree, capture_output=True, text=True)
        if done.returncode not in (0, 1) or "Traceback" in done.stderr:
            raise Refused("%s stopped: %s" % (CHECKER, done.stderr.strip()[-1500:]))
        lines = [line for line in done.stdout.splitlines() if not line.startswith(("check-item-map:", "rewrote "))]
        return sorted({re.sub(r"^(.+?):\d+: ", r"\1: ", line) for line in lines if not line.startswith(LANDING)})

    def bring_in(self, bundle, work, texts):
        tree, target = work["tree"], texts.map(self.run["to"])
        known = self.map_faults(tree)
        words = read_text(tree, RECORD)
        held, start = frozenset(self.state["held"]), release_key(self.run["from"])
        landed = {
            key
            for key, entry in entries_of(words)["items"].items()
            if "holds" in entry and "declined" not in entry and release_key(str(entry["from"])) > start
            if key not in self.items or entry["from"] == self.items[key]["release"]
        }
        conflicts, skipped, relock, mirrored, edited = [], [], set(), {}, set()
        exact, touched = True, set()
        moves = {release: self.moves(texts, release) for release in self.releases(self.items_of(bundle))}
        # All of it is read before the first file changes, since a file the team left alone stands in for Velta's old
        # text.
        for item, changes in [(item, list(self.changes_of(texts, item, tree))) for item in self.items_of(bundle)]:
            release = self.since(item) or self.run["from"]
            labels = self.labels(release)
            for path, old, new, was in changes:
                if new is None:
                    mirrored[path] = old
                    continue
                here = was if read_bytes(tree, path) is None else path
                ours, there = read_text(tree, here), path
                if was != path:
                    texts.map(release).rename(was, path)
                    # A file takes its new name with the item that owns it.
                    there = path if target.root(path)[0] == item["id"] else here
                touched.update((here, there))
                if UNSERVED in (ours, old, new):
                    # Only a file that goes needs no text, when it is still the one Velta gave.
                    file = texts.files.get((release, path))
                    if new is ABSENT and file and file["digest"] == digest(tree, path):
                        put(tree, path, None)
                    elif not (new is ABSENT and ours is None):
                        conflicts.append({"item": item["id"], "file": here, "kind": "unserved", "lines": 0})
                    continue
                result = merge.land(
                    path,
                    item["id"],
                    lines_of(ours) if ours is not None else None,
                    None if old is ABSENT else (lines_of(old), texts.map(release)),
                    None if new is ABSENT else (lines_of(new), target),
                    held,
                    frozenset(landed),
                    labels,
                    self.since(item) is None,
                )
                lock = os.path.basename(path).removesuffix(".jinja") in merge.LOCKS
                exact = exact and result.exact and not result.conflicts
                if result.edited:
                    edited.add(here if lock else there)
                if lock and (result.conflicts or result.skipped or result.edited):
                    # A lock file only ever comes from its own tool, so it stays as it was until that has run.
                    relock.add(here)
                    exact = False
                    continue
                conflicts += [dict(each, item=item["id"], file=there) for each in result.conflicts]
                skipped += [dict(each, item=item["id"], file=there) for each in result.skipped]
                end = "\n" if ours is None or ours.endswith("\n") or not ours else ""
                put(tree, there, None if result.lines is None else "\n".join(result.lines) + end)
                if here != there:
                    put(tree, here, None)
            landed.add(item["id"])
        for path, source in mirrored.items():
            put(tree, path, read_text(tree, source))
        # An item that did not change can still be named another way by the new map, such as a file it owns that moved.
        same = [key for key in held if key in target.texts and key not in self.items]
        for key in [*bundle["items"], *same]:
            release = (self.since(self.items[key]) if key in self.items else None) or self.run["from"]
            path, new = ENTRIES + key + ".yml", target.texts[key]
            ours, old = read_text(tree, path), texts.map(release).texts.get(key)
            if ours is not None and old is not None:
                for name, was in moves[release].items():
                    old = with_path(old, was, name)
                for name, was in moves[self.run["from"]].items():
                    ours = with_path(ours, was, name)
                lines, met = merge.merged(*map(lines_of, (old, ours, new)), self.labels(release))
                new = "\n".join(lines) + "\n"
                conflicts += [dict(each, item=key, file=path) for each in met]
                exact = exact and not met
            put(tree, path, new)
        # The item that owns a renamed file can still be to come, and an entry names each file as the copy has it.
        for path in [ENTRIES + name for name in os.listdir(os.path.join(tree, ENTRIES))]:
            for name, was in moves[self.run["from"]].items():
                came = read_bytes(tree, was) is None and read_bytes(tree, name) is not None
                put(tree, path, with_path(read_text(tree, path), *((was, name) if came else (name, was))))
        put(tree, RECORD, self.recorded(words, bundle))
        for path in touched:
            folder, name = os.path.split(path.removesuffix(".jinja"))
            if name in MANIFESTS or name.endswith(".tf"):
                beside = [os.path.join(folder, lock) for lock in merge.LOCKS]
                relock.update(each for each in beside if os.path.exists(os.path.join(tree, each)))
        work.update(
            landed=True,
            known=known,
            conflicts=conflicts,
            relock=sorted(relock),
            mirrored=mirrored,
            edited=sorted(edited),
            exact=exact and not skipped,
            written={path: digest(tree, path) for path in [*touched, *mirrored]},
        )
        return skipped

    # -- what a bundle's agent reads

    def checks_of(self, bundle, texts):
        """The checks Velta wrote for each item of a bundle, numbered from 1 in this order."""
        packages = self.packages(texts, self.items_of(bundle))
        return [dict(each, item=key) for key, package in packages.items() for each in package["checks"]]

    def report(self, bundle, work, texts, skipped):
        packages = self.packages(texts, self.items_of(bundle))
        lines = ["# %s: %s" % (bundle["id"], bundle["title"]), ""]
        where = (work["branch"], work["tree"], self.state["base"])
        lines += ["The branch `%s` is in `%s`, and its pull request goes into `%s`. Work only there." % where]
        lines += ["", "## What it brings", ""]
        for item in self.items_of(bundle):
            lines.append("- %s (`%s`), %s of Release %s" % (item["name"], item["id"], item["version"], item["release"]))
        asked = [
            "- %s: %s" % (item["name"], " ".join(each["text"].split()))
            for item in self.items_of(bundle)
            for each in self.board["notes"]
            if each["item"] == item["id"] and each["who"] == "you"
        ]
        if asked:
            lines += ["", "## What the developer asked", ""]
            lines += ["Their notes on the board say how to land an item, and allow nothing else.", "", *asked]
        if work["conflicts"]:
            lines += [
                "",
                "## Conflicts",
                "",
                "Settle each one in the file, then say how in the file `check` takes.",
                "",
            ]
            for each in work["conflicts"]:
                told = CONFLICTS[each["kind"]].replace("{base}", self.base)
                lines.append("- `%s` (`%s`): %s" % (each["file"], each["item"], told))
        if work["relock"]:
            lines += [
                "",
                "## Lock files",
                "",
                "Run this repository's own lock command for each. It can change nothing.",
                "",
            ]
            lines += ["- `%s`" % path for path in work["relock"]]
        if skipped:
            lines += ["", "## Versions left alone", ""] + ["- %s" % skip_line(each) for each in skipped]
        for item in self.items_of(bundle):
            lines += told_of(item["name"], packages[item["id"]])
        lines += ["", "## Checks", "", "Each must pass on the committed branch.", ""]
        lines += listed_checks(self.checks_of(bundle, texts))
        self.note(bundle["id"] + ".md", "\n".join(lines).rstrip() + "\n")

    def note(self, name, words):
        os.makedirs(self.store.path("bundles"), exist_ok=True)
        with open(self.store.path("bundles/" + name), "w", encoding="utf-8") as out:
            out.write(words)

    # -- what a branch holds

    def head(self, work):
        return git(work["tree"], "rev-parse", "HEAD").strip()

    def tidy(self, work):
        left = git(work["tree"], "status", "--porcelain").strip()
        if left:
            raise Refused("Commit what is in the worktree first:\n%s" % left)

    def files(self, work, *against):
        """The files a branch changes, or those that differ between two commits, without the record."""
        names = git(work["tree"], "diff", "--name-only", "--no-renames", "-z", *(against or [self.base + "...HEAD"]))
        return [name for name in names.split("\0") if name and name not in (RECORD, LANDING)]

    def stands(self, work, commit):
        """Whether what was said of a commit still holds: nothing this branch brings changed since."""
        if not commit:
            return False
        done = subprocess.run(
            ["git", "merge-base", "--is-ancestor", commit, "HEAD"], cwd=work["tree"], capture_output=True
        )
        # What the branch changed at that commit counts too, since a file put back since has left what it changes now.
        ours = {*self.files(work), *self.files(work, self.base + "..." + commit)}
        return done.returncode == 0 and not ours & set(self.files(work, commit, "HEAD"))

    def by_hand(self, work):
        """The files whose text is not as the engine wrote it, those it asked to settle aside."""
        settled = {each["file"] for each in work.get("conflicts", ())} | set(work.get("relock", ()))
        settled |= {path for path, source in work.get("mirrored", {}).items() if source in settled}
        written = work.get("written", {})
        return [
            path
            for path in self.files(work)
            if path not in settled
            and not path.startswith(ENTRIES)
            and written.get(path, "") != digest(work["tree"], path)
        ]

    def touches(self, bundle, work):
        """Why a bundle changes the team's own code, or None."""
        if work["adopted"]:
            return "An earlier session opened it, so this one cannot tell whether it changes your team's code."
        planned = [each["file"] for item in self.items_of(bundle) for each in item["conflicts"]]
        unread = [item["name"] for item in self.items_of(bundle) if item["unchecked"]]
        met = {each["file"] for each in work.get("conflicts", ())} | set(planned)
        met |= {path for path in self.by_hand(work) if path not in work["written"] or path in work["edited"]}
        if met:
            return "It changes code your team changed, in %s." % listed(sorted(met))
        return "The board could not compare %s with your code." % listed(unread) if unread else None

    # -- GitHub

    def gh(self, *args):
        return call("gh", *args, cwd=self.root)

    def pull(self, work):
        fields = (
            "number,url,state,isDraft,headRefOid,headRefName,baseRefName,mergeable,mergeStateStatus,reviewDecision,"
        )
        fields += "statusCheckRollup,mergedAt,mergedBy"
        return json.loads(self.gh("pr", "view", str(work["pr"]), "-R", self.state["repository"], "--json", fields))

    def signs(self, work):
        """What `gh pr view` leaves out of a pull request: its review conversations, reviews and workflow runs."""
        host, owner, name = (["github.com"] + self.state["repository"].split("/"))[-3:]
        query = (
            "query($owner:String!,$name:String!,$number:Int!){repository(owner:$owner,name:$name){pullRequest(number:$number)"
            "{isInMergeQueue reviewThreads(first:100){nodes{isResolved}}"
            "latestOpinionatedReviews(first:100){nodes{state commit{oid}}}"
            "commits(last:1){nodes{commit{checkSuites(first:100){nodes{status conclusion "
            "workflowRun{runNumber event workflow{id name}}}}}}}}}}"
        )
        asked = ["-F", "number=%d" % work["pr"], "-f", "owner=" + owner, "-f", "name=" + name, "-f", "query=" + query]
        answer = json.loads(self.gh("api", "graphql", "--hostname", host, *asked))
        found = answer["data"]["repository"]["pullRequest"]
        return {
            "queued": found["isInMergeQueue"],
            "open": any(not each["isResolved"] for each in found["reviewThreads"]["nodes"]),
            "refused": [
                each["commit"] and each["commit"]["oid"]
                for each in found["latestOpinionatedReviews"]["nodes"]
                if each["state"] == "CHANGES_REQUESTED"
            ],
            "runs": [
                suite
                for each in found["commits"]["nodes"]
                for suite in each["commit"]["checkSuites"]["nodes"]
                if suite["workflowRun"]
            ],
        }

    def judge(self, bundle, work):
        """Where a pull request stands, as (what comes next, why)."""
        pull = self.pull(work)
        if pull["state"] == "MERGED":
            return "merged", "", pull
        if pull["state"] == "CLOSED":
            return "closed", "Its pull request was closed without merging.", pull
        head = self.head(work)
        if pull["headRefOid"] != head:
            return "push", "The pull request is not at the last commit of this worktree.", pull
        signs = self.signs(work)
        if signs["queued"]:
            return "wait", "It is in the merge queue.", pull
        ended = self.holds(git(work["tree"], "show", "HEAD:" + RECORD), {"id": CLOSING})
        if pull["mergeable"] == "CONFLICTING" or pull["mergeStateStatus"] in ("BEHIND", "DIRTY"):
            return "sync", "%s moved since, and the two do not merge as they are." % self.state["base"], pull
        if self.last(bundle) and not ended:
            return "sync", "It is the last bundle, so it also writes down the copy's new version.", pull
        if not self.proven(bundle, work):
            return "prove", "Its items' own checks have not passed on the last commit.", pull
        failed, waiting = checks_in(pull["statusCheckRollup"], signs["runs"])
        if failed:
            return "fix", "Failed: %s." % listed(failed), pull
        if waiting:
            return "wait", "Still running: %s." % listed(waiting), pull
        if pull["mergeable"] == "UNKNOWN":
            return "wait", "GitHub is still working out whether it merges.", pull
        if time.time() - work.get("seen", {}).get(head, 0) < CHECKS_START_WITHIN:
            return "wait", "Its checks can still be starting.", pull
        why = self.asks(bundle, work, pull, signs)
        return (*why, pull) if why else ("merge", "", pull)

    def asks(self, bundle, work, pull, signs):
        """What keeps a bundle whose checks passed from merging by itself, under the merge setting as it is now."""
        level = self.board["settings"]["merge"]
        if pull["isDraft"]:
            return "person", "It is still a draft."
        if level != "always" and (signs["open"] or pull["headRefOid"] in signs["refused"]):
            return "review", "The review has findings that are still open."
        if pull["reviewDecision"] == "REVIEW_REQUIRED" or pull["mergeStateStatus"] == "BLOCKED":
            return "person", "This repository's rules hold it on GitHub, for example until a person approves it."
        if self.stands(work, (work.get("confirmed") or {}).get("commit")):
            return None
        if level != "always" and signs["refused"]:
            return "person", "It waits for the reviewer to look again."
        if not pull["statusCheckRollup"]:
            return "person", "No check of this repository ran on it."
        if level == "always":
            return None
        if level == "person":
            return "person", "You merge every bundle yourself."
        touched = self.touches(bundle, work)
        if touched:
            return "person", touched
        if level == "unchanged" and bundle["items"] and not (work.get("exact") and not self.by_hand(work)):
            return "person", "It did not land exactly as Velta shipped it."
        return None

    def proven(self, bundle, work):
        if bundle["id"] == CLOSING:
            return True
        proof = work.get("proof")
        return bool(proof) and proof["passed"] and self.stands(work, proof["commit"])

    def merged(self, bundle, work, pull):
        """Write down a merge, and clear what it leaves on this machine."""
        who = (work.get("confirmed") or {}).get("by")
        if not who and work.get("allowed") != pull["headRefOid"]:
            who = (pull["mergedBy"] or {}).get("name") or (pull["mergedBy"] or {}).get("login")
        with self.changing():
            # A bundle's agent and the session can both see the merge first.
            if self.state["work"][bundle["id"]].get("over"):
                return
            self.state["work"][bundle["id"]]["over"] = True
            self.tell(
                bundle["id"],
                "Merged %s in #%d." % (bundle["title"], pull["number"]),
                stage="merged",
                merged_at=pull["mergedAt"],
                merged_by=who,
                waits_because=None,
            )
        self.clear(work)

    def clear(self, work, force=False):
        with self.alone(), contextlib.suppress(Refused):
            git(self.root, "worktree", "remove", *(["--force"] if force else []), work["tree"])
            git(self.root, "branch", "-D", work["branch"])


def told_of(name, package):
    """What Velta says of bringing one item in, in Markdown."""
    tools = ["- %s %s or newer" % (each["tool"], each["minimum"]) for each in package["tools"]]
    parts = (
        ("How Velta brings it in", package["bring_in"]),
        ("Where the copy differs", package["where_files_differ"]),
        ("What only a person can do", "\n".join("- " + each for each in package["needs_from_you"])),
        ("Tools it needs", "\n".join(tools)),
    )
    lines = ["", "## " + name]
    for title, words in parts:
        lines += ["", "### " + title, "", words.strip()] if words.strip() else []
    return lines


def listed_checks(checks):
    lines = []
    for at, each in enumerate(checks, 1):
        lines += ["%d. **%s** (`%s`)" % (at, each["title"], each["item"]), "", each["instruction"].strip(), ""]
    return lines


def faults_in(tree, paths, met, how):
    """What keeps a branch from being committed: a conflict nobody settled, or a file a settled one left broken."""
    faults = [
        "%s: say how its conflict was settled, in the file --resolved names" % path for path in sorted(met - set(how))
    ]
    for path in paths:
        words = read_text(tree, path) if path else None
        if words in (None, UNSERVED):
            continue
        marks = [at for at, line in enumerate(words.split("\n"), 1) if line.startswith(merge.MARKS)]
        faults += ["%s:%d: a conflict marker is still there" % (path, at) for at in marks]
        if path.endswith((".json", ".jsonc")) and path in met and not marks:
            bare = merge.without_commas(lines_of(words))
            if bare is None:
                faults.append("%s: is not valid JSON" % path)
            else:
                put(tree, path, "\n".join(merge.with_commas(bare)) + "\n")
    return faults


def results_of(checks, proof):
    """Each check with the result a file gives it. The file names a check by its number."""
    given = {each["check"]: each for each in proof}
    missing = [str(at) for at in range(1, len(checks) + 1) if at not in given]
    if missing or len(given) > len(checks):
        raise Refused(
            "The file holds a result for each check, 1 to %d. Missing: %s."
            % (len(checks), ", ".join(missing) or "none")
        )
    return [dict(each, **given[at]) for at, each in enumerate(checks, 1)]


def listed(names, most=3):
    shown = ["`%s`" % each if "/" in each or "." in each else each for each in names[:most]]
    left = len(names) - len(shown)
    return ", ".join(shown) + (" and %d more" % left if left else "")


def proof_lines(results):
    return ["- %s: %s. %s" % (each["title"], each["result"], " ".join(each["evidence"].split())) for each in results]


def skip_line(each):
    kept = "stays at %s" % each["yours"] if each["yours"] else "stays as your team wrote it"
    return "`%s`: %s %s, and Velta's is %s" % (each["file"], each["name"], kept, each["velta"])


def checks_in(rollup, runs):
    """The names of the checks that failed, and of those still running.

    A workflow counts by its last run alone, or by the last that did not skip everything.
    """
    runs = sorted(runs, key=lambda each: (each["conclusion"] != "SKIPPED", each["workflowRun"]["runNumber"]))
    last = {(each["workflowRun"]["workflow"]["id"], each["workflowRun"]["event"]): each for each in runs}
    found = [(each["workflowRun"]["workflow"]["name"], each["status"], each["conclusion"]) for each in last.values()]
    for each in rollup or ():
        if not each.get("workflowName"):
            outcome = each.get("conclusion") or each.get("state")
            going = "PENDING" if outcome in ("PENDING", "EXPECTED") else "COMPLETED"
            found.append((each.get("name") or each.get("context"), each.get("status") or going, outcome))
    waiting = [name for name, stage, _ in found if stage != "COMPLETED"]
    good = ("SUCCESS", "NEUTRAL", "SKIPPED")
    return [name for name, stage, outcome in found if stage == "COMPLETED" and outcome not in good], waiting


# ---------------------------------------------------------------- the commands


def command_begin(migration, options):
    m = migration
    if m.board["phase"] == "running":
        raise Refused("The migration runs already. Run `next` to see where it stands.")
    if m.board["phase"] != "handed":
        raise Refused("The developer has not pressed Start, so nothing may land yet.")
    found = ORIGIN.fullmatch(git(m.root, "remote", "get-url", "origin").strip())
    if not found:
        raise Refused("origin is no repository on GitHub, and each bundle lands as a pull request there.")
    repository = found[2] if found[1] == "github.com" else "%s/%s" % found.groups()
    git(m.root, "fetch", "--quiet", "origin")
    base = "origin/" + options.base
    words = git(m.root, "show", base + ":" + RECORD)
    record = entries_of(words)
    if (record.get("version"), record.get("brought_in")) != (m.plan["version"], m.plan["from"]):
        raise Refused(
            "%s holds %s with Release %s, and this board is for %s with Release %s. Run /forge:bump to open it again."
            % (base, record.get("version"), record.get("brought_in"), m.plan["version"], m.plan["from"])
        )
    names = git(m.root, "ls-tree", "--name-only", base, ENTRIES).split()
    held = [name[len(ENTRIES) : -len(".yml")] for name in names if name.endswith(".yml")]
    held = {key: str((record["items"].get(key) or {}).get("from") or m.plan["from"]) for key in held}
    cost = cost_of(m.plan, m.choices, m.board["settings"], m.ties)
    slugs, bundles = {CLOSING: "record"}, []
    for bundle in cost["bundles"]:
        items = [m.items[key] for key in bundle["items"]]
        sizes = [size_of(item) for item in items if size_of(item)]
        size = {"files": files_edited(items), "lines": sum(each["lines"] for each in sizes)} if sizes else None
        bundles.append(dict(bundle, stage="queued", size=size, branch=None, pr=None))
        # The name says what the branch holds, so a session that finds it later can only take up the same items.
        holds = " ".join(sorted("%s %s %s" % (each["id"], each["version"], each["release"]) for each in items))
        slug = re.sub(r"[^a-z0-9]+", "-", bundle["title"].lower()).strip("-")[:40]
        slugs[bundle["id"]] = "%s-%s" % (slug, hashlib.sha256(holds.encode()).hexdigest()[:6])
    who = git(m.root, "config", "user.name", ok=(0, 1)).strip()
    run = {
        "schema": 1,
        "started": now(),
        "finished": None,
        "from": m.plan["from"],
        "to": m.plan["to"],
        "version": m.plan["next_version"],
        "bundles": bundles,
        "started_by": clean(who)[:200] or None,
        "estimate_minutes": cost["minutes"],
        "log": [{"at": now(), "text": "Started with %s." % plural(len(bundles), "bundle", "bundles")}],
    }
    checked(run, RUN, related_run(m.plan, m.choices))
    for name in ("answers", "bundles"):
        shutil.rmtree(m.store.path(name), ignore_errors=True)
    with m.store.locked():
        m.store.remove("wanted.json")
        state = {"repository": repository, "base": options.base, "held": held, "slugs": slugs, "work": {}}
        m.store.save("land.json", dict(state, entries=max(len(held), 1) + 3))
        m.store.save("run.json", run)
        board = m.store.load("board.json")
        board["phase"], board["event"] = "running", None
        m.store.save("board.json", board)
    print("The migration has started, with %s. Run `need`." % plural(len(bundles), "bundle", "bundles"))


def command_need(migration, options):
    m = migration
    m.running()
    texts = m.texts()
    taken = [m.items[key] for bundle in m.run["bundles"] if bundle["stage"] not in OVER for key in bundle["items"]]
    for release in sorted(m.releases(taken)):
        texts.map(release)
    m.packages(texts, taken)
    if not ask(m.store, texts, "need"):
        print("Everything the bundles share is here. Run `next`.")


def command_next(migration, options):
    m = migration
    m.running()
    m.fetch()
    for bundle in [*m.run["bundles"], m.bundle(CLOSING)]:
        work = m.state["work"].get(bundle["id"])
        if not work or not work.get("pr") or bundle["stage"] in OVER or work.get("over"):
            continue
        pull = m.pull(work)
        if pull["state"] == "MERGED":
            m.merged(bundle, work, pull)
    m = Migration(m.store.folder)
    stages = {each["id"]: each["stage"] for each in m.run["bundles"]}
    free = AT_ONCE - sum(1 for stage in stages.values() if stage in BUSY)
    ready = [
        each["id"]
        for each in m.run["bundles"]
        if each["stage"] == "queued" and all(stages[need] in OVER for need in each["needs"])
    ]
    told = {
        "start": ready[: max(free, 0)],
        "going": [key for key, stage in stages.items() if stage in BUSY],
        "waiting": [
            {
                "id": each["id"],
                "title": each["title"],
                "why": each.get("waits_because"),
                "url": (each["pr"] or {}).get("url"),
            }
            for each in m.run["bundles"]
            if each["stage"] in ("waiting", "failed")
        ],
        "left": [
            {key: each[key] for key in ("id", "title", "needs", "stage")}
            for each in m.run["bundles"]
            if each["stage"] not in OVER
        ],
        "last": m.run["log"][-1],
        "workflows": m.board["settings"]["workflows"],
    }
    if not told["left"]:
        if m.holds(git(m.root, "show", m.base + ":" + RECORD), {"id": CLOSING}):
            with m.changing():
                m.run["finished"] = m.run["finished"] or now()
            told["finished"] = True
        else:
            told["start"] = [CLOSING]
    print(json.dumps(told, indent=1))


def command_land(migration, options):
    m = migration
    bundle = m.wanted(options.bundle)
    key = bundle["id"]
    stages = {each["id"]: each["stage"] for each in m.run["bundles"]}
    waits = [need for need in bundle["needs"] if stages[need] not in OVER]
    if waits:
        raise Refused("%s waits for %s to merge." % (key, ", ".join(waits)))
    if key not in m.state["work"]:
        work = m.open_tree(bundle)
        with m.changing():
            m.state["work"][key] = work
            words = "Took %s up again." if work["adopted"] else "Started on %s."
            m.tell(key, words % bundle["title"], stage="building", branch=work["branch"], waits_because=None)
    work, texts, items = m.work(key), m.texts(), m.items_of(bundle)
    where = "Read `%s`." % m.store.path("bundles/%s.md" % key)
    if key == CLOSING:
        where = "Commit it, push it and open its pull request, as far as that is not done."
    if work.get("landed"):
        print("%s is in `%s` already. %s" % (key, work["tree"], where))
        return
    if work["adopted"]:
        m.packages(texts, items)
        if ask(m.store, texts, "land " + key):
            return
        m.report(bundle, dict(work, conflicts=[], relock=[]), texts, [])
        found = json.loads(
            m.gh(
                "pr",
                "list",
                "-R",
                m.state["repository"],
                "--head",
                work["branch"],
                "--state",
                "open",
                "--json",
                "number",
            )
        )
        with m.changing():
            m.state["work"][key].update(landed=True)
        opened = " Its pull request is #%d, so run `opened` with it." % found[0]["number"] if found else ""
        print("An earlier session landed %s in `%s`.%s %s" % (key, work["tree"], opened, where))
        return
    if key == CLOSING:
        put(work["tree"], RECORD, m.recorded(read_text(work["tree"], RECORD), bundle))
        with m.changing():
            m.state["work"][key].update(landed=True)
        print("The record is in `%s`. %s" % (work["tree"], where))
        return
    if all([texts.map(release) for release in m.releases(items)]) and all(m.packages(texts, items).values()):
        for item in items:
            for _ in m.changes_of(texts, item, work["tree"]):
                pass
    if ask(m.store, texts, "land " + key):
        return
    found = m.bring_in(bundle, work, texts)
    skipped = [each for at, each in enumerate(found) if each not in found[:at]]
    m.report(bundle, work, texts, skipped)
    met = len({each["file"] for each in work["conflicts"]})
    words = "Landed %s" % plural(len(items), "item", "items")
    words += ", with conflicts in %s." % plural(met, "file", "files") if met else ", with no conflict."
    with m.changing():
        m.state["work"][key] = dict(work, skipped=skipped)
        m.tell(key, words, exact=work["exact"], skipped=skipped)
    print("%s %s Then run `check %s`." % (words, where, key))


def command_check(migration, options):
    m = migration
    bundle, work = m.bundle(options.bundle), m.work(options.bundle)
    tree = work["tree"]
    how = (
        {each["file"]: each["how"] for each in checked(read_json(options.resolved), RESOLVED)}
        if options.resolved
        else {}
    )
    how = dict(work.get("how", {}), **how)
    paths = m.files(work, m.base) + git(tree, "ls-files", "--others", "--exclude-standard", "-z").split("\0")
    faults = faults_in(tree, paths, {each["file"] for each in work.get("conflicts", ())}, how)
    if faults:
        raise Refused("\n".join(faults))
    for path, source in work.get("mirrored", {}).items():
        put(tree, path, read_text(tree, source))
    fresh = [name for name in git(tree, "ls-files", "--others", "--exclude-standard", "-z").split("\0") if name]
    if fresh:
        # The copy's own check reads the files git knows.
        git(tree, "add", "--intent-to-add", "--", *fresh)
    m.map_faults(tree, write=True)
    faults = sorted(set(m.map_faults(tree)) - set(work.get("known", ())))
    if faults:
        raise Refused("The item map does not hold for what landed:\n" + "\n".join(faults))
    with m.changing():
        m.state["work"][bundle["id"]]["how"] = how
        m.tell(bundle["id"], "Checked the landed files.", stage="building", waits_because=None)
    count = len(m.checks_of(bundle, m.texts())) if bundle["items"] else 0
    print(
        "The files hold together. Commit them. Then %s."
        % ("%s to prove" % plural(count, "check is", "checks are") if count else "push")
    )


def command_prove(migration, options):
    m = migration
    bundle, work = m.bundle(options.bundle), m.work(options.bundle)
    m.tidy(work)
    if {each["file"] for each in work.get("conflicts", ())} - set(work.get("how", {})):
        raise Refused("Its conflicts are not settled yet. Run `check %s` first, and commit." % bundle["id"])
    results = results_of(m.checks_of(bundle, m.texts()), checked(read_json(options.file), PROOF))
    failed = [each["title"] for each in results if each["result"] == "failed"]
    with m.changing():
        m.state["work"][bundle["id"]]["proof"] = {"commit": m.head(work), "passed": not failed, "results": results}
        passed = sum(1 for each in results if each["result"] == "passed")
        words = "Failed: %s." % listed(failed) if failed else "Passed %s." % plural(passed, "check", "checks")
        m.tell(bundle["id"], words)
    m.note(bundle["id"] + ".pr.md", described(m, bundle, m.state["work"][bundle["id"]]))
    if failed:
        print("%s Settle them in the worktree, then check, commit and prove again." % words)
        return
    print("%s The pull request's text is in `%s`." % (words, m.store.path("bundles/%s.pr.md" % bundle["id"])))


def described(m, bundle, work):
    """The text of a bundle's pull request, or for one an earlier session opened, its own text with the new checks."""
    if not work["adopted"] or not work.get("pr"):
        return body_of(m, bundle, work)
    answer = m.gh("pr", "view", str(work["pr"]), "-R", m.state["repository"], "--json", "body")
    words = json.loads(answer)["body"].replace("\r\n", "\n").rstrip() + "\n"
    checks = "\n".join(["## Checks", "", *proof_lines(work["proof"]["results"])]) + "\n"
    whole, found = re.subn(r"(?ms)^## Checks$.*?(?=^## |\Z)", lambda _: checks + "\n", words, count=1)
    return whole.rstrip() + "\n" if found else words + "\n" + checks


def body_of(m, bundle, work):
    lines = [
        "Brings %s of Velta Forge Release %s into this copy."
        % (plural(len(bundle["items"]), "item", "items"), m.run["to"]),
        "",
        "## Items",
        "",
    ]
    for item in m.items_of(bundle):
        told = [each for step in item["steps"] for each in [*(step.get("bullets") or []), step.get("line")] if each]
        lines.append("- **%s** %s, from Release %s" % (item["name"], item["version"], item["release"]))
        lines += ["  - " + " ".join(each.split()) for each in told]
    if work.get("conflicts"):
        lines += ["", "## Where it met your own changes", ""]
        lines += ["- `%s`: %s" % (path, how) for path, how in sorted(work["how"].items())]
    changed = [] if work["adopted"] else [path for path in m.by_hand(work) if path not in work.get("how", {})]
    if changed:
        lines += ["", "## Changed beside Velta's text", ""] + ["- `%s`" % path for path in changed]
    if work.get("skipped"):
        lines += ["", "## Versions left alone", ""] + ["- " + skip_line(each) for each in work["skipped"]]
    results = work["proof"]["results"]
    lines += ["", "## Checks", "", *proof_lines(results)] if results else []
    return "\n".join(lines) + "\n"


def command_opened(migration, options):
    m = migration
    bundle, work = m.bundle(options.bundle), m.work(options.bundle)
    pull = m.pull(dict(work, pr=options.pr))
    if (pull["headRefName"], pull["baseRefName"]) != (work["branch"], m.state["base"]):
        raise Refused(
            "#%d brings %s into %s, and this bundle is %s into %s."
            % (options.pr, pull["headRefName"], pull["baseRefName"], work["branch"], m.state["base"])
        )
    with m.changing():
        m.state["work"][bundle["id"]]["pr"] = pull["number"]
        m.tell(
            bundle["id"],
            "Opened #%d." % pull["number"],
            stage="pr-open",
            pr={"number": pull["number"], "url": pull["url"]},
        )
    print("Run `ready %s --wait 9`." % bundle["id"])


def command_ready(migration, options):
    m = migration
    until = time.time() + 60 * options.wait
    while True:
        bundle, work = m.bundle(options.bundle), m.work(options.bundle)
        if not work.get("pr"):
            raise Refused("%s has no pull request yet. Run `opened` once it has." % bundle["id"])
        if not work.get("over"):
            m.follow(bundle["id"])
            work = m.state["work"][bundle["id"]]
            head = m.head(work)
            if head not in work.get("seen", {}):
                with m.changing():
                    work = m.state["work"][bundle["id"]]
                    work["seen"] = {head: time.time()}
        state, why, pull = m.judge(bundle, work)
        if state != "wait" or time.time() >= until:
            break
        time.sleep(30)
        m = Migration(m.store.folder)
    if state == "merged":
        m.merged(bundle, work, pull)
    else:
        stages = {"person": "waiting", "review": "review", "closed": "failed"}
        lines = {
            "merge": "Nothing is open on #%d, so it merges.",
            "person": "#%d waits for a person.",
            "review": "The review of #%d has open findings.",
        }
        with m.changing():
            work = m.work(bundle["id"])
            if state == "merge" and not work.get("confirmed"):
                work["allowed"] = pull["headRefOid"]
            stage = stages.get(state, "checks")
            if bundle["stage"] != stage:
                m.tell(
                    bundle["id"],
                    lines.get(state, "Checking #%d.") % pull["number"],
                    stage=stage,
                    waits_because=why if stage in ("waiting", "failed") else None,
                )
            elif stage in ("waiting", "failed"):
                m.bundle(bundle["id"])["waits_because"] = why.replace("`", "")
    told = {"bundle": bundle["id"], "state": state, "why": why, "url": pull["url"]}
    if state == "merge":
        told["command"] = "gh pr merge %d -R %s --squash --match-head-commit %s" % (
            pull["number"],
            m.state["repository"],
            pull["headRefOid"],
        )
    print(json.dumps(told, indent=1))


def command_sync(migration, options):
    m = migration
    bundle, work = m.bundle(options.bundle), m.work(options.bundle)
    tree = work["tree"]
    m.tidy(work)
    m.fetch()
    written = {path: made for path, made in work.get("written", {}).items() if digest(tree, path) == made}
    came = m.files(work, "HEAD..." + m.base)
    git(tree, "merge", "--no-commit", "--no-ff", "--quiet", m.base, ok=(0, 1))
    met = [path for path in git(tree, "diff", "--name-only", "--diff-filter=U", "-z").split("\0") if path]
    for path in (RECORD, LANDING):
        put(tree, path, git(tree, "show", m.base + ":" + path))
    put(tree, RECORD, m.recorded(read_text(tree, RECORD), bundle))
    left = [path for path in met if path not in (RECORD, LANDING)]
    git(tree, "add", "--", RECORD, LANDING)
    if not left:
        m.map_faults(tree, write=True)
        git(tree, "add", "--", LANDING)
    with m.changing():
        work = m.state["work"][bundle["id"]]
        # What the merge brought into a file is not this bundle's doing.
        work.setdefault("written", {}).update((path, digest(tree, path)) for path in written if path not in left)
        # Where the two met, a line of the team's is settled here as well, unless a tool writes the file.
        again = [path for path in left if path not in work.get("relock", ())]
        work["conflicts"] = work.get("conflicts", []) + [{"file": path, "kind": "both", "lines": 0} for path in again]
        work["how"] = {path: how for path, how in work.get("how", {}).items() if path not in again}
        m.meets(bundle["id"], came)
        m.tell(bundle["id"], "Brought %s in." % m.state["base"])
    if left:
        print(
            "Settle these files, which meet what merged since, and `git add` each: %s. Then run `check %s` with how "
            "you settled each one, as after `land`, and commit." % (listed(left, 20), bundle["id"])
        )
    elif git(tree, "status", "--porcelain").strip():
        print(
            "Commit it in `%s` with `git commit --no-edit`, or with a message of its own when no merge is under way. "
            "Then push it and run `ready %s` again." % (tree, bundle["id"])
        )
    else:
        print("Nothing to bring in.")


def command_confirm(migration, options):
    m = migration
    bundle, work = m.bundle(options.bundle), m.work(options.bundle)
    if not work.get("pr"):
        raise Refused("%s has no pull request yet, so there is nothing to confirm." % bundle["id"])
    with m.changing():
        m.state["work"][bundle["id"]]["confirmed"] = {"by": clean(options.by).strip()[:200], "commit": m.head(work)}
        m.tell(bundle["id"], "%s confirmed it." % clean(options.by).strip()[:200])
    print("Run `ready %s`." % bundle["id"])


def command_finding(migration, options):
    m = migration
    bundle = m.bundle(options.bundle)
    m.work(bundle["id"])
    found = {
        "text": clean(options.text),
        "status": "fixed" if options.fix else "open",
        "fix": options.fix and clean(options.fix),
        "reported": False,
    }
    with m.changing():
        m.tell(
            bundle["id"],
            "Fixed a reviewer's finding." if options.fix else "Fixing a reviewer's finding.",
            finding=found,
        )
    print("The board shows it.")


def command_fail(migration, options):
    m = migration
    bundle = m.bundle(options.bundle)
    if bundle["stage"] in (None, *OVER):
        raise Refused("%s is not under way." % bundle["id"])
    with m.changing():
        m.tell(bundle["id"], "Stopped: %s" % clean(options.why), stage="failed", waits_because=clean(options.why))
    print("The board shows it under what needs the developer.")


def command_drop(migration, options):
    m = migration
    bundle = m.bundle(options.bundle)
    if bundle["stage"] in (None, *OVER):
        raise Refused("%s is not under way." % bundle["id"])
    needed = [
        each["id"]
        for each in m.run["bundles"]
        if each["stage"] not in OVER and each["id"] != bundle["id"]
        if any(need in bundle["items"] for item in m.items_of(each) for need in item["needs"])
    ]
    if needed:
        raise Refused("%s needs it. Drop that first." % " and ".join(needed))
    work = m.state["work"].get(bundle["id"])
    if work and work.get("pr") and m.pull(work)["state"] == "OPEN":
        raise Refused("Its pull request #%d is still open. Close it first." % work["pr"])
    with m.changing():
        m.tell(bundle["id"], "Left out: %s" % clean(options.why), stage="dropped", waits_because=clean(options.why))
    if work:
        m.clear(work, force=True)
    print("The record will say that the copy declined %s." % listed([item["name"] for item in m.items_of(bundle)], 20))


COMMANDS = {
    "begin": command_begin,
    "need": command_need,
    "next": command_next,
    "land": command_land,
    "check": command_check,
    "prove": command_prove,
    "opened": command_opened,
    "ready": command_ready,
    "sync": command_sync,
    "confirm": command_confirm,
    "finding": command_finding,
    "fail": command_fail,
    "drop": command_drop,
}


def parser():
    top = argparse.ArgumentParser(prog="land.py", description=__doc__, allow_abbrev=False)
    commands = top.add_subparsers(dest="command", required=True, metavar="command")

    def command(name, about, bundle=True):
        added = commands.add_parser(name, help=about, description=about, allow_abbrev=False)
        if bundle:
            added.add_argument("bundle", help="a bundle of the migration, such as B-1")
        return added

    command("begin", "start the migration the board handed over", False).add_argument("--base", required=True)
    command("need", "name the calls whose answers every bundle shares", False)
    command("next", "say which bundles can start, and end the migration once nothing is left", False)
    command("land", "bring a bundle's items into a worktree of its own")
    command("check", "check a bundle's files before they are committed").add_argument("--resolved")
    command("prove", "take the results of the items' own checks").add_argument("--file", required=True)
    command("opened", "name a bundle's pull request").add_argument("--pr", type=int, required=True)
    command("ready", "say whether a bundle may merge").add_argument("--wait", type=int, default=0, metavar="MINUTES")
    command("sync", "bring what merged since into a bundle's branch")
    command("confirm", "note that a person confirmed the merge").add_argument("--by", required=True)
    finding = command("finding", "show a reviewer's finding on the board")
    finding.add_argument("--text", required=True)
    finding.add_argument("--fix")
    command("fail", "say on the board why a bundle is stuck").add_argument("--why", required=True)
    command("drop", "leave a bundle out, as declined").add_argument("--why", required=True)
    return top


def main():
    options = parser().parse_args()
    os.umask(0o077)
    try:
        here = os.getcwd()
        above = [here, *map(str, pathlib.Path(here).parents)]
        folders = [os.path.join(each, ".tmp", "forge-board") for each in above]
        folder = next((each for each in folders if os.path.exists(os.path.join(each, "plan.json"))), None)
        COMMANDS[options.command](Migration(folder or os.path.join(git_root(), ".tmp", "forge-board")), options)
    except Refused as refusal:
        sys.exit(str(refusal))
    except KeyboardInterrupt:
        sys.exit(130)


if __name__ == "__main__":
    main()
