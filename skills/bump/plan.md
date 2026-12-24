# The plan of the migration board

`/forge:bump` collects the plan and hands it to the board's script, which refuses a file that breaks this format and names each fault. The rules at the top of its `SKILL.md` hold here too. Everything here only reads the copy.

## 1. Read each item's package

Call `read_package` for every item on the board, through every page: call again with `offset` set to `next_offset` until that is null, and join each text and each list in order. Set `since` to the item's own `from` in the record, not to `brought_in`. Only when `change.note` says that this release predates the item map, and the item's entry has no `declined`, call again with `since` set to `brought_in`. Leave `since` out for an item the copy does not hold. Make the first call alone, then a few at a time.

With more than ten items, give them to subagents in groups of ten, at most three at a time. Each changes no file and returns only the finished entries of section 4 and, beside each entry, what section 3 needs: the release its last call had as `since`, `change.note`, `change.paths` and `change.touched_paths`.

Call `read_item` only for an item declined last time, and for one section 3 finds to touch the team's code. Read every page, and keep only `current.learnings`.

## 2. Judge the earlier declines

For each item declined last time, take the steps released after its `declined_from`. It is worth another look when one of these is true, and never for another reason:

- One of those steps, or a learning of theirs, answers the reason in its `note`. A step that is not described yet answers nothing.
- An item the copy holds, or another item on the board, builds on it.

Write `why` as one or two plain sentences that say what is different now. When nothing is different, `worth` is false and `why` is null.

## 3. Find the team's own changed lines

**The files the team touched.** The hand-over is the first commit that `git log --reverse --diff-filter=A --format=%H -- .forge/items.yml` prints. The touched files are what `git diff --name-only --no-renames <hand-over>` and `git ls-files --others --exclude-standard` print. Count every path as touched when `git rev-parse --is-shallow-repository` prints `true`, when there is no such commit, or when `git ls-tree "<hand-over>^" -- .forge/items/` lists anything. Its error "Not a valid object name" means that the hand-over is the first commit, so it lists nothing.

**The files to compare.** For each item, take the first that fits:

| The item | Compare |
| - | - |
| The copy does not hold it, and `.forge/items/<id>.yml` exists | Nothing. `unchecked` is "Your copy keeps its own versions for this item, and taking it replaces them." |
| `change.paths` is null | Nothing. When `touched_paths` is empty or holds 200 paths, or one of them is touched, `unchecked` says why from `change.note`. Otherwise the team touched none of its files |
| The copy holds it | Its `change.paths` with the status `changed` or `removed` that are touched. Skip one held as `copy` when its source is compared too. `copies` in `.forge/items/<id>.yml` lists the copies of each source. Also each touched path with the status `added`, held as `whole`, that exists in the copy: the team's own file |
| The copy does not hold it | Each touched path it holds as `whole` that exists in the copy: the team's own file |

An item with nothing to compare and no `unchecked` applies cleanly.

**The limit.** Compare at most 30 files in one run, the items with the fewest such files first. An item with a file past that limit gets `unchecked`: "This run compared 30 files, its limit, and <n> files of this item are not among them." The team's own file past the limit is a conflict without a diff instead. With more than five files to compare, give them to subagents by item, at most three at a time, which return only the `conflicts` and `unchecked` of each item. Number the files up front, from 1, so no two write the same one.

**One file with an old text of Velta's.**

1. Read Velta's old text with `read_item_text`, with `release` set to the `since` that section 1 ended with for the item. `offset` counts files: it is the path's place, from 0, among the item's `paths` without the `added` ones. A page often holds the next files too, so use them. When `text` is null and the note says that the file is too long, read it with `read_template_file` at the same release, through every page, and join the pages.
2. Run `shasum -a 256 "<path>"` on the copy's file. When it equals `digest`, the team changed nothing in it. Go to the next file.
3. Read the new text the same way at the owned release, where the place counts the `paths` without the `removed` ones.
4. Save both texts exactly as served, as `.tmp/forge-board/text/<n>.old` and `<n>.new`. Run `shasum -a 256` on both. When one differs from its `digest`, write it again once, and after that the file is unchecked.
5. Run the board's `lines --old <file> --new <file> --ours "<path>" --save <n>`, each with its full path. Give `/dev/null` for the new text of a `removed` file, and for a file the team deleted. It prints counts and line ranges, and keeps both changes in the board's folder, where the card shows them as a diff. Never open what it saved, and never copy code into the plan or this session. When it refuses a file, the item is `unchecked`, with the reason it gave.
6. Its `hunks` are line ranges of the copy's file. Keep those on the item's own lines, by `holds`: `whole` is every line, `frame` every line outside other items' blocks, `blocks` the lines from `item:begin <id>` to `item:end <id>` and the rows ending in `item:row <id>`, `claims` the spans the item's `entry` names, which `read_item_text` gives at `offset` 0 only, `copy` what its source holds, and `with` only the lines `with_from` names. For an item whose `entry` has `pins`, leave out the lines they name: the migration keeps the newer version of the two there, so they never conflict. When you keep all of them, the count is `lines` and the conflict's `hunks` is null. Otherwise add up the ranges you keep, and `hunks` lists the `index` of each.
7. A count above 0 is a conflict: the path, the count, `<n>` as its `diff`, the `nature` of the team's own change, and one sentence on what the team changed there and why it matters to them. Say "Raises the login limit from 5 to 20 tries", never "Touches 3 lines". Quote no secret.

**The team's own file, at a path Velta adds.** Read Velta's text as steps 3 and 4 do. When the copy's file has the same `digest`, it is no conflict. Otherwise run `lines` as step 5 does, with `/dev/null` as `--old`. A count above 0 is a conflict: that count as its `lines`, `<n>` as its `diff`, `own-file` as its `nature` and `hunks` null. `what` says what the team's file does and how Velta's differs. When Velta's text is not served, `lines` refuses the file or the limit is reached, it stays a conflict: `lines` is that file's number of lines, at least 1, `diff` is null, and `what` says that the two could not be compared.

**The nature.** Judge the lines the team changed, not Velta's. When more than one fits, take the last:

| `nature` | The team changed |
| - | - |
| `formatting` | Only layout. `lines` says `whitespace` for a hunk that changes only indentation, line breaks or the width of a gap, but where indentation has a meaning, as in Python and YAML, read the lines before you call it formatting |
| `docs` | Comments, documentation, or an instruction people or agents read |
| `settings` | A value: a limit, a version, a name, a switch |
| `behaviour` | What the code or a workflow does |

Any other file whose text is not served, or a call that is refused, makes the item `unchecked`, with the server's reason in plain words, such as "Could not compare it with your changes. Velta serves no text for Release v2.3." An item that could not be checked never counts as clean. Do not guess.

## 4. Write the plan

Before the first file, write `.tmp/forge-board/.gitignore` with the one line `*` when it is missing. Write the plan as `.tmp/forge-board/draft.json`:

```json
{
  "schema": 1,
  "company": "Example Co",
  "copy": "example-co/example-template",
  "version": "copy 3",
  "next_version": "copy 4",
  "from": "v2.3",
  "to": "v2.6",
  "declined_only": false,
  "items": [
    {
      "id": "deploy-gate",
      "name": "Deploy gate",
      "component": "Backend",
      "required": false,
      "state": "changed",
      "held": "v1",
      "version": "v2.0",
      "release": "v2.5",
      "steps": [
        { "kind": "version", "label": "v2.0", "release": "v2.5", "bullets": ["Safer production deploys"], "line": null }
      ],
      "learnings": [{ "version": "v2.0", "text": "A deploy job held its credentials while it restored a cache." }],
      "size": { "files": 45, "lines": 1431 },
      "files": ["backend/template/.github/workflows/cd.yml.jinja"],
      "needs": [],
      "builds_on_held": ["test-rules"],
      "missing": [],
      "instructions": "Rewrite the production deploy job in Velta's order, and carry over each step you added.",
      "validations": ["The deploy job restores no cache while it holds credentials"],
      "conflicts": [
        { "file": "backend/template/.github/workflows/cd.yml.jinja", "lines": 18, "nature": "behaviour", "what": "Posts a chat notice after the production deploy.", "diff": 1, "hunks": null }
      ],
      "unchecked": null,
      "declined_last": null
    },
    {
      "id": "release-versioning",
      "name": "Release versioning",
      "component": "Workspace",
      "required": false,
      "state": "new",
      "held": null,
      "version": "v1.1",
      "release": "v2.6",
      "steps": [
        { "kind": "version", "label": "v1.0", "release": "v2.1", "bullets": ["One version for each release"], "line": null },
        { "kind": "patch", "label": "v1.1", "release": "v2.6", "bullets": [], "line": "Reads the newest tag, whoever made it" }
      ],
      "learnings": [],
      "size": null,
      "files": [],
      "needs": ["deploy-gate"],
      "builds_on_held": [],
      "missing": [],
      "instructions": null,
      "validations": [],
      "conflicts": [],
      "unchecked": null,
      "declined_last": {
        "version": "v1.0",
        "release": "v2.1",
        "date": "2026-10-02",
        "reason": "We tag our releases by hand.",
        "since": ["Reads the newest tag, whoever made it"],
        "worth": true,
        "why": "It now works beside tags made by hand. It reads the newest tag, whoever made it."
      }
    }
  ],
  "held_needs": [{ "id": "quiet-commands", "name": "Quiet commands", "needs": ["release-versioning"] }]
}
```

| Field | Value |
| - | - |
| `company`, `to` | `whoami`'s `company` and `owned_release` |
| `copy`, `version`, `from` | The record's `repository`, `version` and `brought_in` |
| `next_version` | `version` with its number one higher |
| `declined_only` | True for a board of declined items only |
| `component` | The first of `area_tags`, or "Across the components" when there is none |
| `required` | Always false. The server marks no structural change, so never infer one |
| `state` | `new` when the copy does not hold the item, `unchanged` for a held item declined last time with nothing released since, otherwise `changed` |
| `held` | Null when the copy does not hold it. When the first gain is a patch of the version it holds, the label before that one, such as `v2.0` before `v2.1`. Otherwise `v<holds>` |
| `version`, `release` | `owned_version` and the item's own `owned_release` from `list_items` |
| `steps` | `card.gains`: `kind`, `label`, `release`, `bullets` and `line` as served, and `described` when the answer carries it. When there is none, one step with the owned version and release, no bullets and no line, whose `kind` is `patch` when the version has a patch number above 0. The board words a step with `described: false`, or without bullets and line, "Not described yet" |
| `learnings` | For each learning of a version after the held one, the version, and its problem and fix in one or two sentences. Empty for an item `read_item` was not called for |
| `size` | `change.files_changed` and `change.lines_changed`. Null when both are null, and when `size_source` is `recorded` and there is no gain |
| `files` | The `change.paths` whose status is not `unchanged`, or `change.touched_paths` when `paths` is null |
| `needs`, `builds_on_held`, `missing` | Each item in `needs.items` goes into one of them: `needs` holds the ids on the board, `builds_on_held` the ids off the board that the copy holds, and `missing` the others, each as `{"id", "name"}` |
| `instructions` | `bring_in` and `where_files_differ` in at most three sentences |
| `validations` | The title of each |
| `conflicts` | What section 3 found. `file` is the path from the copy's root |
| `declined_last` | Null unless the record's entry has `declined`. `version` is the label of the step with that version at `declined_from`, or `v<declined>`. `release`, `date` and `reason` are the entry's `declined_from`, `date` and `note`, the reason null without a note. `since` lists the bullets and lines of the steps after `declined_from`, and only "Not described yet." for a step that is not described |
| `held_needs` | Each item the copy holds that builds on an item on the board, whether it is on the board itself or not, with the needs of the version the copy holds. `git grep -n -e "^name:" -e "^builds_on:" -- .forge/items` prints what each builds on. Empty when there is none, or no such folder |

Leave out an item that `list_items` did not give as owned, also from `missing` and `held_needs`. Add no field of your own.
