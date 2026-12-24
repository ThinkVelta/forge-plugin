"""Lands one item's lines in one file, and leaves every other item's lines as the file has them.

Three texts meet: the team's file, what Velta's text is there without the item's change, and the same with it. Velta's
two are put together line by line from its old and its new release, by the item each line belongs to.
"""

import dataclasses
import difflib
import re

from board import Refused, changes, region
from itemmap import Json

VERSION = re.compile(
    r"\bsha256:[0-9a-f]{64}\b|\b[0-9a-f]{40}\b|\bv?\d+(?:\.\d+)*(?:[-.]?(?:alpha|beta|rc|dev|post|a|b)[\d.]*)?\b"
)
NUMBERS = re.compile(r"v?(\d+(?:\.\d+)*)(.*)")
PACKAGE = re.compile(r"@?[A-Za-z][\w./-]*[A-Za-z0-9]")
LABELS = re.compile(
    r"\b(?:uses|with|version|image|rev|requires|packageManager|depName|datasource|dependencies|renovate)\b"
)
LOCKS = ("uv.lock", "pnpm-lock.yaml", "package-lock.json", ".terraform.lock.hcl")
MARKS = ("<<<<<<< ", "||||||| ", ">>>>>>> ")
# Stands for the owner of a line that another item brought.
ALONG = ""


@dataclasses.dataclass
class Result:
    """What landing one item did to one file. lines is None for a file that goes, or that stays away."""

    lines: list = None
    # Each place where the team's change and Velta's meet, as {"kind", "lines"}.
    conflicts: list = dataclasses.field(default_factory=list)
    skipped: list = dataclasses.field(default_factory=list)
    # Whether the item's lines are in the file exactly as Velta ships them.
    exact: bool = True
    # Whether the file held changes of the team's.
    edited: bool = False


def land(path, item, ours, old, new, held, landed, names, anew=False):
    """One item into one file.

    ours, old and new are lists of lines, or None where the file does not exist. old and new come with the map of their
    release, as (lines, map). held is the items the copy held with the old text, landed those it has from the new one by
    now, and names the labels a conflict shows for the three texts. anew says that the copy did not follow the item
    until now, though its files can hold some of the item's lines.
    """
    commas = path.endswith((".json", ".jsonc"))
    if commas:
        bare = [without_commas(each) for each in (ours, old and old[0], new and new[0])]
        commas = all(bare)
    if commas:
        ours, old, new = ours and bare[0], old and (bare[1], old[1]), new and (bare[2], new[1])
    was, now = held_lines(path, old, held), held_lines(path, new, held | landed | {item})
    for at, (line, owner) in enumerate(now or []):
        # A line that waited for an item the copy did not hold came with that item, whoever owns it.
        if not owner.needs <= held:
            comes = ALONG if owner.needs <= held | landed else item
            now[at] = (line, owner._replace(owner=comes, around=comes))
    landed = landed | {ALONG}
    if ours is None:
        result = absent(path, item, was, now, new, landed)
    elif was is None and now is None:
        result = Result(ours)
    elif new is None:
        result = gone(ours, was) if old[1].root(path)[0] == item else Result(ours)
    elif now is None:
        # Another item owns the file now, and the copy does not hold that one.
        result = Result(ours)
    elif was is None and new[1].root(path)[0] == item:
        result = in_place_of(ours, fresh(now, landed | {item}))
    else:
        result = updated(item, ours, was or [], now, held, landed, names, item in new[1].raising, anew)
    if commas and result.lines is not None and not marked(result.lines):
        result.lines = with_commas(result.lines)
    return result


def held_lines(path, text, held):
    """The lines of Velta's file that a copy holding these items has, each with its owner, or None for no file."""
    if text is None or not text[1].root(path)[1] <= held:
        return None
    return [(line, owner) for line, owner in zip(text[0], text[1].owners(path, text[0])) if owner.needs <= held]


def absent(path, item, was, now, new, landed):
    """The copy does not have the file."""
    if was is not None and now is not None:
        # Velta gave this file before, so the team took it out.
        mine = [[line for line, owner in side if owner.owner == item] for side in (was, now)]
        if mine[0] == mine[1]:
            return Result(edited=True)
        return Result(conflicts=[{"kind": "deleted", "lines": len(mine[1])}], exact=False, edited=True)
    if now is not None and new[1].root(path)[0] == item:
        return Result(fresh(now, landed | {item}))
    # The file comes with the item that owns it, and then holds this item's lines too.
    return Result()


def fresh(now, items):
    """A file Velta adds, with the lines of the items that have landed. The others bring theirs."""
    return [line for line, owner in now if owner.around in items]


def gone(ours, was):
    """Velta took the file out."""
    count = team_lines([line for line, _ in was], ours)
    return Result(ours, [{"kind": "removed", "lines": count}], exact=False, edited=True) if count else Result()


def in_place_of(ours, velta):
    """Velta adds a file where the team has one of its own."""
    count = team_lines(velta, ours)
    return Result(velta, [{"kind": "own-file", "lines": count}] if count else [], exact=not count, edited=count > 0)


def team_lines(velta, ours):
    return sum((end - start) or (old_end - old_start) for old_start, old_end, start, end in changes(velta, ours))


# ---------------------------------------------------------------- Velta's text, without the item's change and with it


def updated(item, ours, was, now, held, landed, names, raises, anew):
    sides, hunks, came, raised = apart(was, now, held)
    base, theirs = (taken(sides, hunks, came, raised, held, items) for items in (landed, landed | {item}))
    place = {key: at for at, (key, _) in enumerate(theirs)}
    to = [place.get(key) for key, _ in base]
    foreign = [sides[side][at][1].owner != item for (side, at), _ in base]
    behind = {at for at, ((side, line), _) in enumerate(base) if anew and not side and was[line][1].owner == item}
    base, theirs, skipped = [line for _, line in base], [line for _, line in theirs], []
    if raises:
        ours, base, theirs, skipped = settled(ours, base, theirs, behind)
    edited = ours != base
    base, theirs = beside(ours, base, theirs, to, foreign)
    lines, conflicts = merged(base, ours, theirs, names)
    return Result(lines, conflicts, skipped=skipped, exact=lines == theirs and not skipped, edited=edited)


def apart(was, now, held):
    """Leaves a pinned line's version to the item that pins it, and its place to the item whose text it sits in.

    Answers both of Velta's texts with every such line as the old text had it, where the two differ, the old line each
    pinned line of the new text was, and by old line each raise with the item it is of.
    """
    sides, raised = (list(was), list(now)), {}
    texts = [[line for line, _ in side] for side in sides]
    pinned = [{at for at, (_, owner) in enumerate(side) if owner.around != owner.owner} for side in sides]
    came = {to: at for at, to in twins(*texts, *pinned).items()}
    for to, at in came.items():
        if texts[0][at] != texts[1][to]:
            raised[at] = (was[at][1].owner, texts[1][to])
        for side, spot in zip(sides, (at, to)):
            side[spot] = (texts[0][at], side[spot][1]._replace(owner=side[spot][1].around))
    hunks = differing(*sides, held)
    for start, end, first, last, shared in hunks:
        # A pinned line that comes or goes together with the text around it is part of that text.
        spots = [(0, at) for at in range(start, end)] + [(1, at) for at in range(first, last)]
        if not shared and any(at not in pinned[side] for side, at in spots):
            for side, at in spots:
                line, owner = sides[side][at]
                sides[side][at] = (line, owner._replace(owner=owner.around))
    return sides, hunks, came, raised


def differing(old, new, held):
    """Where Velta's two texts differ, whichever new items have landed by now, as segments answers it.

    Only one item's own lines match, out of those the copy could hold all along. What is shared beyond that changed
    hands: it was one item's line, and is another's now.
    """
    known = [at for at, (_, owner) in enumerate(new) if owner.needs <= held]
    whose = [[(line, owner.owner) for line, owner in side] for side in (old, new)]
    old, new = [line for line, _ in old], [line for line, _ in new]
    same, found, a, b = [], [], 0, 0
    for start, end, first, last, shared in segments(whose[0], [whose[1][at] for at in known]):
        same += zip(range(start, end), known[first:last]) if shared else []
    for at, to in [*same, (len(old), len(new))]:
        found += [
            (a + start, a + end, b + first, b + last, shared)
            for start, end, first, last, shared in segments(old[a:at], new[b:to])
        ]
        a, b = at + 1, to + 1
    return found


def twins(old, new, among=None, against=None):
    """The line of new that each line of old with a version became, whatever its version and place are now."""
    masked = [
        [VERSION.sub("#", line) + (package(text, at) if VERSION.search(line) else "") for at, line in enumerate(text)]
        for text in (old, new)
    ]
    among = {at for at, line in enumerate(old) if VERSION.search(line)} if among is None else among
    against = set(range(len(new))) if against is None else against
    found = {
        start + at: first + at
        for start, end, first, _, shared in segments(*masked)
        if shared
        for at in range(end - start)
        if start + at in among and first + at in against
    }
    spare = {}
    for at in sorted(against - set(found.values())):
        spare.setdefault(masked[1][at], []).append(at)
    for at in sorted(among - set(found)):
        if spare.get(masked[0][at]):
            found[at] = spare[masked[0][at]].pop(0)
    return found


def taken(sides, hunks, came, raised, held, items):
    """Velta's old lines with those of the given items as its new ones are, each with the side and line it is from."""
    old, new = sides
    found, at = [], 0
    for old_start, old_end, new_start, new_end, shared in hunks:
        found += [(0, each) for each in range(at, old_start)]
        at = old_end
        if shared:
            # Only a line that is a new item's now can go with the item that had it, until that new item lands.
            for one, other in zip(range(old_start, old_end), range(new_start, new_end)):
                owner = new[other][1]
                if owner.needs <= held or owner.owner in items or old[one][1].owner not in items:
                    found.append((0, one))
            continue
        for one, other in pairs(runs(old, old_start, old_end), runs(new, new_start, new_end)):
            if one and one[0] not in items:
                found += [(0, each) for each in range(*one[1:])]
            if other and other[0] in items:
                found += [(0, came[each]) if each in came else (1, each) for each in range(*other[1:])]
    found += [(0, each) for each in range(at, len(old))]
    return [
        (
            key,
            raised[key[1]][1] if key[0] == 0 and raised.get(key[1], (None,))[0] in items else sides[key[0]][key[1]][0],
        )
        for key in found
    ]


def runs(lines, start, end):
    """The lines from start to end, grouped by owner, as (owner, first, last)."""
    found = []
    for at in range(start, end):
        owner = lines[at][1].owner
        if found and found[-1][0] == owner:
            found[-1][2] = at + 1
        else:
            found.append([owner, at, at + 1])
    return found


def pairs(ours, its):
    """The runs of both sides in order, side by side where one owner's run answers the other's."""
    match = difflib.SequenceMatcher(None, [each[0] for each in ours], [each[0] for each in its], autojunk=False)
    for tag, a, b, c, d in match.get_opcodes():
        if tag == "equal":
            yield from zip(ours[a:b], its[c:d])
        else:
            yield from ((each, None) for each in ours[a:b])
            yield from ((None, each) for each in its[c:d])


def beside(ours, base, theirs, to, foreign):
    """Both of Velta's texts, with what differs in the team's file on other items' lines alone put into each.

    Those lines are not this item's to judge: another item can have landed there from another release. to names the
    line of theirs each line of base is, and foreign whether it is another item's.
    """
    old, new = [[line] for line in base], [[line] for line in theirs]
    for first, last, start, end in changes(base, ours):
        lines = ours[start:end]
        if first == last:
            at = first - 1 if first and foreign[first - 1] else first
            if at == len(base) or not foreign[at]:
                continue
            for text, spot in ((old, at), (new, to[at])):
                if spot is not None:
                    text[spot] = text[spot] + lines if at < first else lines + text[spot]
        elif all(foreign[first:last]):
            spots = to[first:last]
            if any(spots) and spots != list(range(spots[0] or 0, (spots[0] or 0) + len(spots))):
                continue
            for text, each in ((old, range(first, last)), (new, spots)):
                for spot, put in zip(each, [lines] + [[]] * (last - first - 1)):
                    if spot is not None:
                        text[spot] = put
    return [line for each in old for line in each], [line for each in new for line in each]


def merged(base, ours, theirs, names):
    """The three-way merge, as git does it: the lines, and each place where both sides changed and differ."""
    client, velta, lines, conflicts, at = changes(base, ours), changes(base, theirs), [], [], 0
    while client or velta:
        first = end = min(side[0][0] for side in (client, velta) if side)
        mine, its = [], []
        while True:
            if client and client[0][0] <= end:
                mine.append(client.pop(0))
                end = max(end, mine[-1][1])
            elif velta and velta[0][0] <= end:
                its.append(velta.pop(0))
                end = max(end, its[-1][1])
            else:
                break
        lines += base[at:first]
        yours = region(mine, first, end, ours) if mine else base[first:end]
        new = region(its, first, end, theirs) if its else base[first:end]
        at = end
        if not its or yours == new:
            lines += yours
        elif not mine:
            lines += new
        else:
            start = len(lines) + 1
            lines += [
                MARKS[0] + names[0],
                *yours,
                MARKS[1] + names[1],
                *base[first:end],
                "=======",
                *new,
                MARKS[2] + names[2],
            ]
            count = sum((stop - begin) or (old_end - old_begin) for old_begin, old_end, begin, stop in mine)
            conflicts.append({"kind": "both", "lines": count, "at": start})
    return lines + base[at:], conflicts


def segments(ours, new):
    """Both texts in order, a stretch at a time, as (start, end, first, last, whether the two share it)."""
    found, a, b = [], 0, 0
    for start, end, first, last in [*changes(ours, new), (len(ours), len(ours), len(new), len(new))]:
        found += [(a, start, b, first, True), (start, end, first, last, False)]
        a, b = end, last
    return [each for each in found if each[0] < each[1] or each[2] < each[3]]


# ---------------------------------------------------------------- versions


def settled(ours, base, theirs, behind):
    """Raises only the versions the copy is behind on, and leaves every other version line as the copy has it.

    Each version line then reads the same in all three texts, so the merge after this sees the other lines alone. behind
    names the lines of base whose raises the copy never followed, so each of them can be older than Velta's old text.
    """
    ours, base, theirs, skipped = list(ours), list(base), list(theirs), []
    client, velta = twins(base, ours), twins(base, theirs)
    for at, old in enumerate(base):
        new = theirs[velta[at]] if at in velta else old
        # Without a twin the team wrote the line in another form, so what Velta raises there stays out.
        yours = ours[client[at]] if at in client else None
        held, was, wanted = numbers(yours or old), numbers(old), numbers(new)
        if new == old and (at not in behind or at not in velta or held == wanted):
            continue
        if yours and (wanted >= was if yours == old else (at in behind or was <= held) and held < wanted):
            ours[client[at]] = base[at] = new
        else:
            base[at] = theirs[velta[at]] = yours or old
            skipped.append({"name": package(base, at), "yours": shown(yours), "velta": shown(new)})
    return ours, base, theirs, skipped


def numbers(line):
    """The versions of a line, to compare with another line's. A release that is no final one comes before it."""
    found = (
        NUMBERS.fullmatch(each)
        for each in VERSION.findall(line)
        if not re.fullmatch(r"(?:sha256:)?[0-9a-f]{40,64}", each)
    )
    return [([int(part) for part in each[1].split(".")], not each[2]) for each in found if each]


def shown(line):
    return ", ".join(each for each in VERSION.findall(line or "") if len(each) < 40) or None


def package(lines, at):
    """What a version line is about: a name on it, or the nearest one above it that says whose, such as owner/name."""
    for back, line in enumerate(reversed(lines[max(0, at - 15) : at + 1])):
        name = max(PACKAGE.findall(LABELS.sub(" ", VERSION.sub(" ", line))), key=len, default="")
        if name and (not back or "/" in name and not line.lstrip().startswith(("#", "//", "{#"))):
            return name
    return VERSION.sub("", lines[at]).strip(" \t:=\"'")


# ---------------------------------------------------------------- the commas of a JSON file


def commas_in(text):
    """The offsets of the commas between members, and of the end of each value that lacks one after it."""
    found, missing, reader, ended = [], [], Json(text), None
    while True:
        mark = reader.skip()
        if not mark:
            return found, missing
        if mark == '"' or mark not in "{}[]:,":
            reader.value()
        else:
            reader.at += 1
        if mark == ",":
            found.append(reader.at - 1)
        elif mark not in "}]:" and ended is not None:
            missing.append(ended)
        ended = None if mark in "{[:," else reader.at


def without_commas(lines):
    """The lines without the commas that end them, so that the last member of a list is like any other.

    Answers None for a text that is no JSON, and any text there is not as an empty one. A file that still holds a
    conflict was left without its commas.
    """
    if lines is None:
        return [""]
    text = "\n".join(lines)
    try:
        ending = [at for at in commas_in(text)[0] if re.match(r",[ \t]*(?://.*)?(?:\n|$)", text[at:])]
    except ValueError:
        return lines if marked(lines) else None
    for at in reversed(ending):
        text = text[:at] + text[at + 1 :]
    return text.split("\n")


def marked(lines):
    return any(line.startswith(MARKS) for line in lines)


def with_commas(lines):
    text = "\n".join(lines)
    try:
        missing = commas_in(text)[1]
    except ValueError as problem:
        raise Refused("The commas of a JSON file cannot be put back: %s." % problem)
    for at in reversed(missing):
        text = text[:at] + "," + text[at:]
    return text.split("\n")
