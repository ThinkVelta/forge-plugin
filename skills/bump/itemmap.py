"""Which item owns each line of Velta's template, read from the item map a release carries.

The copy's own .forge/README.md gives the format. Ownership is read on Velta's texts, never on a file the team can
have edited, since an edit can move or remove what a claim or a marker names.
"""

import collections
import json
import re

import yaml

from board import Refused

CORE = "template-core"
ENTRIES = ".forge/items/"
NAME = r"[a-z0-9]+(?:-[a-z0-9]+)*"
MARKER = re.compile(
    r"(?:#|//|/\*|<!--|\{#-?) item:(begin|end) (%s)(?: with (%s(?:,%s)*))?(?: \*/| -->| -?#\})?" % (NAME, NAME, NAME)
)
ROW = re.compile(r"<!-- item:row (%s) -->\s*\|\s*$" % NAME)
CONDITION = re.compile(r"\{%.*?%\}")
STRING = re.compile(r'"(?:[^"\\]|\\.)*"')
SCALAR = re.compile(r"-?[0-9][0-9.eE+-]*|true|false|null")
KEY = re.compile(r'\.?("(?:[^"\\]|\\.)*"|[A-Za-z0-9_$@/-]+)')
SELECTOR = re.compile(r'\[(?:(\d+)|([A-Za-z0-9_$-]*)(=|\^=|~=)("(?:[^"\\]|\\.)*"|[^\]]*))\]')

# owner is the item a line belongs to, and needs every item that must be held for the line to land, its owner included.
# around is the owner too, but for a pinned version: the line's place is then the item's whose text it sits in.
Line = collections.namedtuple("Line", "owner needs around")
Block = collections.namedtuple("Block", "first last item needs pin")


def lines_of(text):
    """The lines of a text without the last line break, which every text of the template ends with."""
    lines = text.split("\n")
    return lines if lines[-1] else lines[:-1]


def renamed(gone, came):
    """The path each new file had before, where its name changed in a condition or in the ending .jinja alone."""
    names = [collections.defaultdict(list), collections.defaultdict(list)]
    for found, paths in zip(names, (gone, came)):
        for path in paths:
            found[CONDITION.sub("", path).removesuffix(".jinja")].append(path)
    old, new = names
    return {paths[0]: old[name][0] for name, paths in new.items() if len(paths) == len(old.get(name, ())) == 1}


class Map:
    """The item map of one release: each item's entry, by its id."""

    def __init__(self, release, entries):
        self.release = release
        self.entries = {}
        for name, text in entries.items():
            try:
                entry = yaml.safe_load(text)
            except yaml.YAMLError as problem:
                raise Refused("The entry of %s in the item map of %s cannot be read: %s" % (name, release, problem))
            self.entries[name] = entry if isinstance(entry, dict) else {}
        self.files, self.dirs, self.copies = {}, {}, []
        self.claims = collections.defaultdict(list)
        # The items that raise versions.
        self.raising = {name for name, entry in self.entries.items() if entry.get("pins")}
        for name, entry in self.entries.items():
            for each in entry.get("files") or []:
                path, needs = (each, ()) if isinstance(each, str) else (each["path"], each.get("with") or ())
                self.files[path] = (name, frozenset([name, *needs]))
            for path in entry.get("frames") or []:
                self.files[path] = (name, frozenset([name]))
            for prefix in entry.get("dirs") or []:
                self.dirs[prefix] = (name, frozenset([name]))
            self.copies += [(copy, source) for source, copies in (entry.get("copies") or {}).items() for copy in copies]
            for kind in ("keys", "lines", "pins"):
                for claim in entry.get(kind) or []:
                    for path in claim["files"]:
                        self.claims[path].append((kind, name, claim))

    def source(self, path):
        """The file a copy takes its owner, blocks and claims from, or the path itself."""
        for copy, source in self.copies:
            if path == copy:
                return source
            if copy.endswith("/") and path.startswith(copy):
                return source + path[len(copy) :]
        return path

    def rename(self, old, new):
        """Read the file at old under the path it has in a later release."""
        self.files[new], self.claims[new] = self.root(old), self.claims[self.source(old)]

    def root(self, path):
        """The item that owns a file, and every item that must be held for the file to land."""
        path = self.source(path)
        if path.startswith(".forge/"):
            return CORE, frozenset([CORE])
        if path in self.files:
            return self.files[path]
        prefix = max((each for each in self.dirs if path.startswith(each)), key=len, default=None)
        if prefix is None:
            raise Refused("The item map of %s names no owner for %s." % (self.release, path))
        return self.dirs[prefix]

    def owners(self, path, lines):
        """The owner of each line of a file, and what the line needs to land."""
        owner, needs = self.root(path)
        result = [Line(owner, needs, owner)] * len(lines)
        # An outer block comes before the ones inside it, so the innermost block names the owner.
        for block in sorted(self.blocks(path, lines), key=lambda each: (each.first, -each.last, each.pin)):
            for at in range(block.first, block.last + 1):
                around = result[at].around if block.pin else block.item
                result[at] = Line(block.item, result[at].needs | block.needs, around)
        return result

    def blocks(self, path, lines):
        found, opened = [], []
        for at, line in enumerate(lines):
            if "item:" not in line:
                continue
            marker, row = MARKER.fullmatch(line.strip()), ROW.search(line)
            if marker and marker[1] == "begin":
                opened.append((at, marker[2], frozenset([marker[2], *(marker[3] or marker[2]).split(",")])))
            elif marker:
                if not opened or opened[-1][1] != marker[2]:
                    raise Refused("%s has a block of %s that never opened, at line %d." % (path, marker[2], at + 1))
                first, item, needs = opened.pop()
                found.append(Block(first, at, item, needs, False))
            elif row:
                found.append(Block(at, at, row[1], frozenset([row[1]]), False))
        if opened:
            raise Refused(
                "%s has a block of %s that never ends, from line %d." % (path, opened[-1][1], opened[-1][0] + 1)
            )
        for kind, item, claim in self.claims.get(self.source(path), ()):
            needs = frozenset([item, *(claim.get("with") or ())])
            for first, last in spans(kind, claim, path, lines):
                found.append(Block(first, last, item, needs, kind == "pins"))
        return found


# ---------------------------------------------------------------- the lines a claim names
#
# A claim can name lines that Velta's own template has and no client's copy does. It then names none here.


def spans(kind, claim, path, lines):
    if kind == "keys":
        return key_spans(claim["paths"], path, lines)
    if "each" in claim:
        found = re.compile(claim["each"])
        return [
            (at, at) for at, line in enumerate(lines) if any(not commented(line, hit) for hit in found.finditer(line))
        ]
    first = [at for at, line in enumerate(lines) if re.search(claim["from"], line)]
    if len(first) > 1:
        raise Refused("%s holds %d lines that %r names, not one." % (path, len(first), claim["from"]))
    return [line_span(claim, path, lines, at) for at in first]


def commented(line, hit):
    """Whether a match only reads as one inside a comment. A pin that is a comment itself starts with its mark."""
    words = line.lstrip()
    return words.startswith(("#", "//")) and not hit.group().lstrip().startswith(("#", "//"))


def line_span(claim, path, lines, start):
    end = start
    mark = claim.get("to") or claim.get("before")
    if mark:
        end = next((at for at in range(start + 1, len(lines)) if re.search(mark, lines[at])), None)
        if end is None:
            raise Refused("%s holds no line that %r names after line %d." % (path, mark, start + 1))
        if not claim.get("to"):
            end -= 1
            while end > start and not lines[end].strip():
                end -= 1
    elif claim.get("to_eof"):
        end = len(lines) - 1
    # A block with a blank line or the end of the file after it owns the blank lines above it.
    if end + 1 >= len(lines) or not lines[end + 1].strip():
        while start and not lines[start - 1].strip():
            start -= 1
    return start, end


class Json:
    """A JSON text, comments let through, read into (kind, start, end, content) with offsets into the text."""

    def __init__(self, text):
        self.text, self.at = text, 0

    def skip(self):
        while self.at < len(self.text):
            if self.text[self.at].isspace():
                self.at += 1
            elif self.text.startswith("//", self.at):
                self.at = (self.text.find("\n", self.at) + 1) or len(self.text)
            elif self.text.startswith("/*", self.at):
                self.at = (self.text.find("*/", self.at) + 2) if "*/" in self.text[self.at :] else len(self.text)
            else:
                break
        return self.text[self.at : self.at + 1]

    def value(self):
        opening, start = self.skip(), self.at
        if opening not in ("{", "["):
            found = STRING.match(self.text, self.at) or SCALAR.match(self.text, self.at)
            if not found:
                raise ValueError("no value at character %d" % self.at)
            self.at = found.end()
            return "scalar", start, self.at, json.loads(found.group())
        self.at += 1
        children = []
        while self.skip() not in ("}", "]", ""):
            first, key = self.at, None
            if opening == "{":
                found = STRING.match(self.text, self.at)
                if not found:
                    raise ValueError("no key at character %d" % self.at)
                key, self.at = json.loads(found.group()), found.end()
                if self.skip() != ":":
                    raise ValueError("no colon at character %d" % self.at)
                self.at += 1
            child = self.value()
            children.append((key, first, child))
            if self.skip() == ",":
                self.at += 1
        self.at += 1
        return ("object" if opening == "{" else "array"), start, self.at, children


def key_spans(paths, path, lines):
    text = "\n".join(lines)
    try:
        document = Json(text).value()
        found = [span for each in paths for span in named(document, each)]
    except (ValueError, RecursionError) as problem:
        raise Refused("%s cannot be read for the keys an item names in it: %s." % (path, problem))
    result = []
    for start, end in found:
        first, last = text.count("\n", 0, start), text.count("\n", 0, end - 1)
        while first and lines[first - 1].strip().startswith("//"):
            first -= 1
        result.append((first, last))
    return result


def named(document, expression):
    """The offsets of each node a key path names."""
    nodes, at = [(document[1], document)], 0
    while at < len(expression):
        step = SELECTOR.match(expression, at) or KEY.match(expression, at)
        if not step:
            raise ValueError("the key path %s cannot be read" % expression)
        at = step.end()
        test = picks(step)
        nodes = [
            (first, child)
            for _, node in nodes
            if node[0] in ("object", "array")
            for place, (key, first, child) in enumerate(node[3])
            if test(place, key, child)
        ]
    return [(first, node[2]) for first, node in nodes]


def picks(step):
    if step.re is KEY:
        wanted = json.loads(step[1]) if step[1].startswith('"') else step[1]
        return lambda place, key, child: key == wanted
    index, member, how, raw = step.groups()
    if index is not None:
        return lambda place, key, child: place == int(index)
    value = json.loads(raw)

    def test(place, key, child):
        if member:
            child = next((each for name, _, each in child[3] if name == member), None) if child[0] == "object" else None
        if not child or child[0] != "scalar":
            return False
        if how == "=":
            return type(child[3]) is type(value) and child[3] == value
        if not isinstance(child[3], str):
            return False
        return child[3].startswith(value) if how == "^=" else bool(re.search(value, child[3]))

    return test
