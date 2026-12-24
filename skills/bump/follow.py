# /// script
# requires-python = ">=3.14"
# dependencies = ["copier==9.19.1"]
#
# [tool.uv]
# exclude-newer = "2026-12-20T00:00:00Z"
# ///
"""Brings a project what its company's copy of the template took since the project last followed it.

It renders the project from the copy twice with `copier copy`, at the commit the project follows and at the new one, and
merges the difference into the project. What the project declined itself stays as it is. It never pushes and never
merges.
"""

import argparse
import contextlib
import datetime
import itertools
import json
import os
import pathlib
import re
import shutil
import sys

# The plugin's folder stays as it was installed.
sys.dont_write_bytecode = True

import merge
import yaml
from board import (
    Refused,
    Store,
    changes,
    checked,
    git_root,
    major,
    plural,
    quoted,
    read_json,
    release_key,
)
from itemmap import ENTRIES, Map, lines_of, renamed
from land import (
    ENTRY,
    MANIFESTS,
    PROOF,
    RECORD,
    RESOLVED,
    ask,
    call,
    entries_of,
    faults_in,
    git,
    inside,
    listed_checks,
    proof_lines,
    results_of,
    skip_line,
    told_of,
    with_entry,
    with_field,
)
from texts import Texts

CONFIG = ".forge/config.yml"
ANSWERS = ".copier-answers.yml"
# The notes that say whose decision an entry of the project's record is.
MIRRORED = "Declined in the copy."
STRAIGHT = "Taken straight from Velta."

TOLD = {
    "both": "The project and the copy changed the same lines. The file holds both, between conflict markers.",
    "deleted": "The copy changed this file and the project had deleted it. It is still deleted.",
    "removed": "The copy took this file out and the project had changed it. It is still there.",
    "own-file": "The copy adds a file here and the project had one of its own. The copy's is in its place now. "
    "`git show {base}:<path>` prints the project's.",
    "binary": "The project and the copy both changed this file, and it is no text. It is as the project had it.",
    "declined": "The project keeps {item} out, and what the copy changed of it here could not be told from the rest. "
    "Take that out by hand.",
}


# ---------------------------------------------------------------- files


def look(folder, path):
    """A file as (bytes, whether it is a link, whether it can run), or None."""
    whole = inside(folder, path)
    if os.path.islink(whole):
        return os.readlink(whole).encode(), True, False
    try:
        with open(whole, "rb") as source:
            return source.read(), False, os.access(whole, os.X_OK)
    except (FileNotFoundError, NotADirectoryError, IsADirectoryError):
        return None


def place(folder, path, file):
    whole = inside(folder, path)
    with contextlib.suppress(FileNotFoundError):
        os.unlink(whole)
    if file is None:
        return
    data, link, runs = file
    os.makedirs(os.path.dirname(whole), exist_ok=True)
    if link:
        os.symlink(data.decode(), whole)
        return
    with open(whole, "wb") as out:
        out.write(data)
    os.chmod(whole, 0o755 if runs else 0o644)


def words_in(*files):
    """The text of each file, or None when one is a link or no text."""
    try:
        return (
            None if any(link or b"\0" in data for data, link, _ in files) else [data.decode() for data, _, _ in files]
        )
    except UnicodeDecodeError:
        return None


def files_in(folder):
    found = []
    for at, folders, names in os.walk(folder):
        links = [name for name in folders if os.path.islink(os.path.join(at, name))]
        found += [os.path.relpath(os.path.join(at, name), folder) for name in names + links]
    return found


# ---------------------------------------------------------------- the copy


def whole(record):
    """Whether a copy's record is from before or after a migration, not from the middle of one."""
    done = release_key(str(record["brought_in"]))
    return all(
        release_key(str(each[key])) <= done
        for each in record["items"].values()
        for key in ("from", "declined_from")
        if key in each
    )


def record_at(copy, commit):
    record = entries_of(git(copy, "show", commit + ":" + RECORD))
    if not {"version", "brought_in"} <= set(record):
        raise Refused(
            "%s in the repository this project follows carries no version, so that is no copy of the template." % RECORD
        )
    return record


def newest(copy):
    """The last commit of the copy's default branch that is not in the middle of a migration."""
    after = None
    for commit in git(copy, "log", "--first-parent", "--format=%H", "origin/HEAD", "--", RECORD).split():
        if whole(record_at(copy, commit)):
            return git(copy, "rev-parse", after + "^" if after else "origin/HEAD").strip()
        after = commit
    raise Refused("The copy has no commit outside a migration yet, so there is nothing to follow.")


def map_at(copy, commit):
    names = [name for name in git(copy, "ls-tree", "--name-only", commit, ENTRIES).split() if name.endswith(".yml")]
    found = Map(
        commit[:7], {name[len(ENTRIES) : -len(".yml")]: git(copy, "show", commit + ":" + name) for name in names}
    )
    # A version goes back as well as up here, where a set of versions the project declined returns to what it was.
    found.raising = set()
    return found


def unpack(copy, commit, folder):
    git(copy, "read-tree", commit)
    git(copy, "checkout-index", "--all", "--force", "--prefix=%s/" % folder)


def without(folder, path, entries, items, pinned=True):
    """Take out of a template's file what only lands with one of these items, their lines in other items' text too when
    pinned says so."""
    file = look(folder, path)
    if entries.root(path)[1] & items:
        place(folder, path, None)
    elif words := words_in(file):
        lines = lines_of(words[0])
        left = [
            line
            for line, owner in zip(lines, entries.owners(path, lines))
            if not (owner.needs if pinned or owner.around == owner.owner else owner.needs - {owner.owner}) & items
        ]
        if left != lines:
            bare = merge.without_commas(left) if path.endswith((".json", ".jsonc")) else None
            left = merge.with_commas(bare) if bare else left
            place(folder, path, (("\n".join(left) + "\n").encode(), False, file[2]))


def keep_out(copy, old, new, left, folder):
    """Put an item's own lines in the new template back to what the old one has. Gives where that could not be done."""
    before, after, unclear = map_at(copy, old), map_at(copy, new), []
    paths = [path for path in git(copy, "diff", "--name-only", "--no-renames", "-z", old, new).split("\0") if path]
    unpack(copy, old, folder + ".old")
    unpack(copy, new, folder + ".new")
    gone = [path for path in paths if look(folder + ".old", path) and not look(folder + ".new", path)]
    came = [path for path in paths if look(folder + ".new", path) and not look(folder + ".old", path)]
    names = renamed(gone, came)
    for path, other in names.items():
        with contextlib.suppress(Refused):
            before.rename(other, path)
    for item in left:
        for path in paths:
            if path.startswith(".forge/") or path in names.values():
                continue
            was, now, here = (
                look(folder + ".old", names.get(path, path)),
                look(folder + ".new", path),
                look(folder, path),
            )
            try:
                if was is None and here:
                    # A version stays as the new text has it, since a project that raises its own still needs the line.
                    without(folder, path, after, {item}, pinned=False)
                    continue
                texts = words_in(*(each for each in (was, now, here) if each))
                if texts is None:
                    if item in {side.root(path)[0] for side, file in ((before, was), (after, now)) if file}:
                        place(folder, path, was)
                    continue
                was_text, now_text, here_text = (each and lines_of(each[0].decode()) for each in (was, now, here))
                result = merge.land(
                    path,
                    item,
                    here_text,
                    None if now is None else (now_text, after),
                    None if was is None else (was_text, before),
                    frozenset(after.entries),
                    frozenset(),
                    ("", "", ""),
                )
            except Refused:
                # The company changed this file so that its item map names nothing in it. It holds no item's lines then.
                continue
            if result.conflicts:
                unclear.append({"file": path, "kind": "declined", "item": item})
            elif result.lines != here_text:
                runs = (here or was)[2]
                place(
                    folder,
                    path,
                    None if result.lines is None else (("\n".join(result.lines) + "\n").encode(), False, runs),
                )
    return unclear


def render(source, answers, folder):
    """The project as `copier copy` makes it from a template folder with its own answers."""
    with open(source + ".answers.yml", "w", encoding="utf-8") as out:
        yaml.safe_dump(
            {key: value for key, value in answers.items() if not key.startswith("_")}, out, allow_unicode=True
        )
    command = [sys.executable, "-m", "copier", "copy", "--quiet", "--defaults", "--overwrite", "--skip-tasks"]
    call(*command, "--data-file", source + ".answers.yml", source, folder, cwd=os.path.dirname(source))
    os.unlink(source + ".answers.yml")


# ---------------------------------------------------------------- the merge


def pins_of(entries, component, path):
    """What names a version line of a file, from the copy's item map."""
    name = os.path.basename(path)
    claims = [claim for entry in entries.values() for claim in entry.get("pins") or []]
    return [
        re.compile(claim["each"])
        for claim in claims
        if any(each.startswith(component + "/template/") and name in os.path.basename(each) for each in claim["files"])
    ]


def settle(ours, base, theirs, pins):
    """Where the project moved a version itself, take the newer of the two, so that the lines no longer differ."""
    ours, base, theirs, skipped = list(ours), list(base), list(theirs), []
    mine, copy = merge.twins(base, ours), merge.twins(base, theirs)
    for at, old in enumerate(base):
        if at not in mine or at not in copy or not any(pin.search(old) for pin in pins):
            continue
        yours, new = ours[mine[at]], theirs[copy[at]]
        if new == old or yours in (old, new):
            continue
        if merge.numbers(old) <= merge.numbers(yours) < merge.numbers(new):
            ours[mine[at]] = base[at] = new
        else:
            base[at] = theirs[copy[at]] = yours
            skipped.append({"name": merge.package(base, at), "yours": merge.shown(yours), "velta": merge.shown(new)})
    return ours, base, theirs, skipped


def merged(path, texts, pins, names):
    """The project's text with the copy's change in it: text, conflicts, versions left alone, lines carried across."""
    sides = [lines_of(each) for each in texts]
    bare = [merge.without_commas(each) for each in sides] if path.endswith((".json", ".jsonc")) else [None]
    sides = bare if all(bare) else sides
    *sides, skipped = settle(*sides, pins)
    lines, conflicts = merge.merged(sides[1], sides[0], sides[2], names)
    kept = [
        "`%s`" % next((line.strip() for line in sides[0][first:last] if line.strip()), "")[:90].replace("`", "'")
        + (" and %s after it" % plural(last - first - 1, "line", "lines") if last - first > 1 else "")
        if last > first
        else "%s taken out" % plural(end - start, "line", "lines")
        for start, end, first, last in ([] if conflicts else changes(sides[1], sides[0]))
    ]
    if all(bare) and not conflicts:
        lines = merge.with_commas(lines)
    return "\n".join(lines) + ("\n" if texts[0].endswith("\n") or not texts[0] else ""), conflicts, skipped, kept


def bring_in(tree, old, new, entries, component, names):
    """The difference between two renders, in the project's tree."""
    told = {"conflicts": [], "skipped": [], "kept": {}, "relock": set(), "written": []}
    for path in sorted({*files_in(old), *files_in(new)}):
        was, now, ours = look(old, path), look(new, path), look(tree, path)
        if was == now or path in (RECORD, CONFIG, ANSWERS):
            continue
        told["written"].append(path)
        if ours and was and now and was[2] == now[2]:
            now = (*now[:2], ours[2])
        same = ours and was and ours[:2] == was[:2]
        texts = words_in(ours, was, now) if ours and was and now else None
        if same or (ours is None and was is None) or (ours and now and ours[:2] == now[:2]):
            place(tree, path, now)
        elif ours is None:
            told["conflicts"] += [{"file": path, "kind": "deleted"}] if now else []
        elif now is None:
            told["conflicts"].append({"file": path, "kind": "removed"})
        elif os.path.basename(path) in merge.LOCKS:
            # A lock file only ever comes from its own tool.
            told["relock"].add(path)
        elif was is None:
            place(tree, path, now)
            told["conflicts"].append({"file": path, "kind": "own-file"})
        elif texts is None:
            told["conflicts"].append({"file": path, "kind": "binary"})
        else:
            words, met, skipped, kept = merged(path, texts, pins_of(entries, component, path), names)
            place(tree, path, (words.encode(), False, now[2]))
            told["conflicts"] += [{"file": path, "kind": each["kind"]} for each in met]
            told["skipped"] += [dict(each, file=path) for each in skipped]
            told["kept"][path] = kept
        folder, name = os.path.split(path)
        if name in MANIFESTS or name.endswith(".tf"):
            beside = [os.path.join(folder, lock) for lock in merge.LOCKS]
            told["relock"].update(each for each in beside if look(tree, each))
    return dict(told, relock=sorted(told["relock"]))


# ---------------------------------------------------------------- the record


def left_out(record, theirs):
    """The items this follow leaves as the project has them, each with why."""
    found = {}
    for key, entry in record["items"].items():
        copy = theirs["items"].get(key) or {}
        if "declined" in entry and entry.get("note") != MIRRORED:
            found[key] = "The project declined it: %s" % (entry.get("note") or "no reason noted")
        elif entry.get("note") == STRAIGHT and version_of(copy) <= version_of(entry):
            found[key] = "The project took it straight from Velta, and the copy holds nothing newer."
    return found


def version_of(entry):
    return (entry["holds"], release_key(str(entry["from"]))) if "holds" in entry else (0, (0, 0))


def recorded(words, rendered, theirs, left):
    """The project's record after the follow. rendered is the record a render of the new copy gives the project."""
    today = datetime.date.today().isoformat()
    lines = {found[1]: line for line in rendered.split("\n") if (found := ENTRY.match(line))}
    mine = entries_of(words)["items"]
    gone = [key for key, entry in mine.items() if key not in {**left, **lines} and "holds" in entry]
    kept = [line for line in words.split("\n") if not ((found := ENTRY.match(line)) and found[1] in gone)]
    words = "\n".join(kept)
    for key, line in lines.items():
        entry, copy = mine.get(key) or {}, version_of(theirs["items"][key])
        if key not in left or (entry.get("note") == STRAIGHT and copy == version_of(entry)):
            words = with_entry(words, key, line)
        elif "declined" in entry and copy > (entry["declined"], release_key(str(entry["declined_from"]))):
            # The decline goes with the item, so it holds for the version the copy has now.
            fields = ["holds: %d" % entry["holds"], "from: %s" % entry["from"]] if "holds" in entry else []
            fields += ["declined: %d" % copy[0], "declined_from: %s" % theirs["items"][key]["from"], "date: %s" % today]
            fields += ["note: " + quoted(entry["note"])] if entry.get("note") else []
            words = with_entry(words, key, "  %s: { %s }" % (key, ", ".join(fields)))
    return words if entries_of(words)["items"] else with_field(words, "items", "{}")


def answered(ours, old, new, commit):
    """The project's answers with what the new copy asks beside them, at the commit it follows now."""
    source = re.search(r"(?m)^_src_path:.*$", ours)[0]
    rest = [re.sub(r"(?m)^_(?:commit|src_path):.*\n", "", each) for each in (ours, old, new)]
    lines, conflicts = merge.merged(lines_of(rest[1]), lines_of(rest[0]), lines_of(rest[2]), ("", "", ""))
    if conflicts:
        raise Refused(
            "%s was changed by hand where the copy's questions changed. Restore it from git, then run this again."
            % ANSWERS
        )
    at = next((at for at, line in enumerate(lines) if not line.startswith("#")), len(lines))
    # A commit of digits alone would read as a number.
    return "\n".join([*lines[:at], yaml.safe_dump({"_commit": commit}).strip(), source, *lines[at:]]) + "\n"


# ---------------------------------------------------------------- the commands


def command_start(store, options):
    root = os.path.dirname(os.path.dirname(store.folder))
    store.create()
    state = store.load("follow.json")
    if not options.afresh:
        listing = ["pr", "list", "--state", "all", "--limit", "100", "--search", "head:forge/follow-"]
        pulls = json.loads(call("gh", *listing, "--json", "number,state,url,headRefName", cwd=root))
        opened = next((each for each in pulls if each["state"] == "OPEN"), None)
        if opened:
            print("#%d follows the copy already, and waits for your team: %s" % (opened["number"], opened["url"]))
            return
        if state and state["branch"] not in [each["headRefName"] for each in pulls]:
            print("An earlier session started this in `%s`. Go on there with `read`." % state["tree"])
            return
    tree = store.path("trees/follow")
    if os.path.isdir(tree):
        if state and not options.afresh and git(tree, "status", "--porcelain"):
            raise Refused("`%s` holds work nobody committed. Commit it, or run this with --afresh to delete it." % tree)
        git(root, "worktree", "remove", "--force", tree)
    store.remove("follow.json")
    store.remove("wanted.json")
    shutil.rmtree(store.path("answers"), ignore_errors=True)
    folder = store.path("follow")
    shutil.rmtree(folder, ignore_errors=True)
    os.makedirs(folder)
    try:
        state = followed(root, folder, options)
    finally:
        shutil.rmtree(folder)
    if state:
        store.save("follow.json", state)
        files = len({each["file"] for each in state["conflicts"]})
        told = plural(len(state["taken"]), "item", "items"), state["tree"], plural(files, "file", "files")
        print("Brought %s into `%s`, with %s to settle. Run `read`." % told)


def free_branch(root, base, name):
    """The first branch of this name, or of it with a number, that holds nothing base lacks, here and on origin."""
    for branch in itertools.chain([name], ("%s-%d" % (name, at) for at in itertools.count(2))):
        places = ["refs/heads/" + branch, "refs/remotes/origin/" + branch]
        found = git(root, "for-each-ref", "--format=%(refname)", *places).split()
        if all(git(root, "rev-list", "--count", base + ".." + each).strip() == "0" for each in found):
            return branch


def followed(root, folder, options):
    """Bring the copy's changes into a worktree of the project. Gives what came in, or None when nothing is new."""
    git(root, "fetch", "--quiet", "origin")
    base = "origin/" + options.base
    if git(root, "diff", "--merge-base", base, "--", RECORD):
        raise Refused(
            "%s in this checkout holds entries that %s does not have yet. Merge those or drop them first, since this "
            "goes by what is merged." % (RECORD, base)
        )
    ours = {path: git(root, "show", base + ":" + path) for path in (RECORD, CONFIG, ANSWERS)}
    config, answers, record = yaml.safe_load(ours[CONFIG]), yaml.safe_load(ours[ANSWERS]), entries_of(ours[RECORD])
    if "follows" not in config:
        raise Refused("%s names no copy this project follows." % CONFIG)
    copy, was, now = (os.path.join(folder, name) for name in ("copy", "was", "now"))
    call("gh", "repo", "clone", config["follows"], copy, "--", "--quiet", "--no-checkout", cwd=root)
    old = git(copy, "rev-parse", "--verify", "--quiet", str(answers["_commit"]) + "^{commit}", ok=(0, 1)).strip()
    if not old:
        missing = (config["follows"], answers["_commit"], ANSWERS)
        raise Refused("%s has no commit %s, which %s says this project follows." % missing)
    new = newest(copy)
    before, theirs = record_at(copy, old), record_at(copy, new)
    source = os.path.join(folder, "source")
    unpack(copy, old, source)
    render(source, answers, was)
    # What the project stopped declining comes in like a new item, so the old side goes without it.
    held = entries_of(look(was, RECORD)[0].decode())["items"]
    left = left_out(record, theirs)
    back = {
        key
        for key, entry in held.items()
        if key not in left and version_of(entry) > version_of(record["items"].get(key) or {})
    }
    if back:
        shutil.rmtree(was)
        entries = map_at(copy, old)
        for path in files_in(source):
            if not path.startswith(".forge/"):
                with contextlib.suppress(Refused):
                    without(source, path, entries, back)
        render(source, answers, was)
    shutil.rmtree(source)
    if not back and git(copy, "rev-list", "--count", old + ".." + new).strip() == "0":
        holds = (config["follows"], theirs["version"])
        print("This project has everything %s holds, at %s. Nothing to bring in." % holds)
        return None
    if major(theirs["brought_in"]) > major(before["brought_in"]):
        raise Refused(
            "%s took Release %s, which comes with a structural change. This version of the plugin cannot bring one "
            "into a project, so nothing changed." % (config["follows"], theirs["brought_in"])
        )
    unpack(copy, new, source)
    unclear = keep_out(copy, old, new, left, source) if left else []
    given = dict(each.split("=", 1) for each in options.data)
    # Copier reads each answer as the kind of value its question takes.
    render(source, dict(answers, **given), now)
    branch = free_branch(root, base, "forge/follow-%s-%s" % (theirs["version"].replace(" ", "-"), new[:7]))
    tree = os.path.join(os.path.dirname(folder), "trees", "follow")
    git(root, "worktree", "prune")
    git(root, "worktree", "add", "--quiet", "--no-track", "-B", branch, tree, base)
    entries = map_at(copy, new).entries
    named = {key: str(entry.get("name") or key) for key, entry in entries.items()}
    labels = ("your project", "the copy before", "the copy now")
    told = bring_in(tree, was, now, entries, answers["component"], labels)
    rendered = {path: look(now, path)[0].decode() for path in (RECORD, ANSWERS)}
    commit = git(copy, "describe", "--tags", "--always", new).strip()
    files = {
        RECORD: recorded(ours[RECORD], rendered[RECORD], theirs, left),
        CONFIG: with_field(ours[CONFIG], "follows_version", theirs["version"]),
        ANSWERS: answered(ours[ANSWERS], look(was, ANSWERS)[0].decode(), rendered[ANSWERS], commit),
    }
    for path, words in files.items():
        place(tree, path, (words.encode(), False, False))
    taken = {
        key: {"name": named.get(key, key), "holds": entry["holds"], "from": entry["from"]}
        for key, entry in entries_of(rendered[RECORD])["items"].items()
        if key not in left and version_of(entry) != version_of(record["items"].get(key) or {})
    }
    asked = {key: value for key, value in yaml.safe_load(rendered[ANSWERS]).items() if key[0] != "_"}
    return dict(
        told,
        conflicts=told["conflicts"] + unclear,
        branch=branch,
        tree=tree,
        base=base,
        follows=config["follows"],
        was=str(before["version"]),
        to=str(theirs["version"]),
        release=str(theirs["brought_in"]),
        taken=taken,
        left=[{"id": key, "name": named.get(key, key), "why": why} for key, why in left.items()],
        asked={key: value for key, value in asked.items() if key not in answers},
    )


def running(store):
    state = store.load("follow.json") if os.path.isdir(store.folder) else None
    if not state:
        raise Refused("Nothing is under way here. Run `start` first.")
    return state


def checks_of(store, state):
    """The checks Velta wrote for each item that came in, or None after naming the calls that bring them."""
    texts = Texts(store.path("answers"), len(state["taken"]))
    packages = {key: texts.package(key, None) for key in state["taken"]}
    if ask(store, texts, "read"):
        return None, None
    return packages, [dict(each, item=key) for key, package in packages.items() for each in package["checks"]]


def command_read(store, options):
    state = running(store)
    packages, checks = checks_of(store, state)
    if packages is None:
        return
    lines = ["# %s of %s" % (state["to"], state["follows"]), ""]
    lines += ["The branch `%s` is in `%s`. Work only there." % (state["branch"], state["tree"])]
    lines += ["", "## Items that came in", ""]
    lines += [
        "- %s (`%s`), version %d of Release %s" % (each["name"], key, each["holds"], each["from"])
        for key, each in state["taken"].items()
    ]
    if state["conflicts"]:
        lines += ["", "## Conflicts", "", "Settle each one in the file, then say how in the file `check` takes.", ""]
        for each in state["conflicts"]:
            lines.append(
                "- `%s`: %s"
                % (
                    each["file"],
                    TOLD[each["kind"]].replace("{base}", state["base"]).replace("{item}", each.get("item", "")),
                )
            )
    if state["relock"]:
        lines += [
            "",
            "## Lock files",
            "",
            "Run this repository's own lock command for each. It can change nothing.",
            "",
        ]
        lines += ["- `%s`" % path for path in state["relock"]]
    for key, package in packages.items():
        lines += told_of(state["taken"][key]["name"], package)
    lines += ["", "## Checks", "", "Each must pass on the committed branch, or not apply to a project."]
    newer = [each["release"] for each in packages.values() if each["release"]]
    if any(release_key(release) > release_key(state["release"]) for release in newer):
        lines += [
            "The copy is at Release %s, and Velta wrote some of these for a newer one. " % state["release"]
            + "One that needs what only the newer text has does not apply."
        ]
    lines += ["", *listed_checks(checks)]
    store.create()
    with open(store.path("follow.md"), "w", encoding="utf-8") as out:
        out.write("\n".join(lines).rstrip() + "\n")
    print("Read `%s`. Then run `check`." % store.path("follow.md"))


def command_check(store, options):
    state = running(store)
    tree = state["tree"]
    how = (
        {each["file"]: each["how"] for each in checked(read_json(options.resolved), RESOLVED)}
        if options.resolved
        else {}
    )
    how = dict(state.get("how", {}), **how)
    changed = git(tree, "diff", "--name-only", "--no-renames", "-z", state["base"]).split("\0")
    fresh = git(tree, "ls-files", "--others", "--exclude-standard", "-z").split("\0")
    faults = faults_in(tree, changed + fresh, {each["file"] for each in state["conflicts"]}, how)
    if faults:
        raise Refused("\n".join(faults))
    store.save("follow.json", dict(state, how=how))
    print("The files hold together. Commit them, then `prove` the checks.")


def command_prove(store, options):
    state = running(store)
    left = git(state["tree"], "status", "--porcelain").strip()
    if left:
        raise Refused("Commit what is in the worktree first:\n%s" % left)
    packages, checks = checks_of(store, state)
    if packages is None:
        return
    results = results_of(checks, checked(read_json(options.file), PROOF))
    failed = [each["title"] for each in results if each["result"] == "failed"]
    if failed:
        raise Refused(
            "Failed: %s. Settle them in the worktree, then check, commit and prove again." % ", ".join(failed)
        )
    with open(store.path("follow.pr.md"), "w", encoding="utf-8") as out:
        out.write(body_of(state, results))
    print("The pull request's text is in `%s`. Push `%s` and open it." % (store.path("follow.pr.md"), state["branch"]))


def body_of(state, results):
    lines = [
        "Brings this project from %s to %s of %s, with what the copy itself changed."
        % (state["was"], state["to"], state["follows"])
    ]
    if state["taken"]:
        lines += ["", "## Items", ""]
        lines += [
            "- **%s**, version %d of Release %s" % (each["name"], each["holds"], each["from"])
            for each in state["taken"].values()
        ]
    if state["left"]:
        lines += ["", "## Left as they are", ""] + [
            "- **%s**: %s" % (each["name"], each["why"]) for each in state["left"]
        ]
    if state["conflicts"]:
        lines += ["", "## Where it met this project's own changes", ""]
        lines += ["- `%s`: %s" % (path, how) for path, how in sorted(state["how"].items())]
    kept = {path: each for path, each in state["kept"].items() if each}
    if kept:
        lines += ["", "## This project's own lines, carried across", ""] + [
            "- `%s`: %s" % (path, "; ".join(each)) for path, each in kept.items()
        ]
    if state["skipped"]:
        lines += ["", "## Versions left alone", ""] + ["- " + skip_line(each) for each in state["skipped"]]
    if state["asked"]:
        lines += ["", "## New questions of the copy, with their answers", ""]
        lines += ["- `%s`: `%s`" % (key, json.dumps(value)) for key, value in state["asked"].items()]
    if results:
        lines += ["", "## Checks", "", *proof_lines(results)]
    return "\n".join(lines) + "\n"


COMMANDS = {"start": command_start, "read": command_read, "check": command_check, "prove": command_prove}


def parser():
    top = argparse.ArgumentParser(prog="follow.py", description=__doc__, allow_abbrev=False)
    commands = top.add_subparsers(dest="command", required=True, metavar="command")
    about = "bring in what the copy took since, on a branch of its own"
    start = commands.add_parser("start", help=about, description=about, allow_abbrev=False)
    start.add_argument("--base", required=True, help="the branch pull requests go into")
    start.add_argument(
        "--afresh", action="store_true", help="start over, and delete what an earlier session did not commit"
    )
    about = "answer a new question of the copy that has no answer of its own"
    start.add_argument("--data", action="append", default=[], metavar="QUESTION=ANSWER", help=about)
    about = "name the calls for the items' checks, then write what to settle and to prove"
    commands.add_parser("read", help=about, description=about, allow_abbrev=False)
    about = "check the files before they are committed"
    commands.add_parser("check", help=about, description=about, allow_abbrev=False).add_argument("--resolved")
    about = "take the results of the items' own checks, and write the pull request's text"
    commands.add_parser("prove", help=about, description=about, allow_abbrev=False).add_argument(
        "--file", required=True
    )
    return top


def main():
    options = parser().parse_args()
    os.umask(0o077)
    try:
        above = [pathlib.Path.cwd(), *pathlib.Path.cwd().parents]
        folder = next(
            (each / ".tmp/forge-board" for each in above if (each / ".tmp/forge-board/follow.json").exists()), None
        )
        COMMANDS[options.command](Store(folder or os.path.join(git_root(), ".tmp", "forge-board")), options)
    except Refused as refusal:
        sys.exit(str(refusal))
    except KeyboardInterrupt:
        sys.exit(130)


if __name__ == "__main__":
    main()
