---
name: adopt
description: Lists which of the Velta Forge items your company owns this repository could still take, against its .forge/ record, says how each one arrives, and brings them in one by one when asked. Use it when the developer asks what the Forge has for this repository, wants its practices brought in, or runs /forge:adopt.
argument-hint: "[list only]"
disable-model-invocation: false
allowed-tools: mcp__plugin_forge_forge__whoami mcp__plugin_forge_forge__list_items mcp__plugin_forge_forge__read_item mcp__plugin_forge_forge__search_library mcp__plugin_forge_forge__report_item
---

# List what this repository can still take

This skill is part of forge plugin version 0.1.0.

Work through the steps in order. Where a step says stop, end the skill there. When the developer wrote "list only", or nobody is there to answer, this is a list-only run: change no file, ask nothing, and skip steps 8 to 10.

## 1. Check the sign-in, the repository and the record

Read `${CLAUDE_PLUGIN_ROOT}/skills/setup/SKILL.md` and do its steps 1 to 3, with these differences:

- Where they name `/forge:setup`, say `/forge:adopt`. The version to send and to show is the one this skill names above.
- Outside a git repository, say "This folder is not a git repository, so there is no record to compare with. Run `/forge:adopt` inside one of your repositories." and stop.
- Leave out the `git rev-parse --show-prefix` check and `.claude/settings.json`. A session may start in a subfolder, but every path is relative to the root that `git rev-parse --show-toplevel` prints.

When `.forge/config.yml` names another company than `whoami` gave, name both, say that this list would be the wrong company's, and stop.

## 2. Say how items reach this repository

- **The company's copy of the template**: setup's step 3 found it to be a copy, or `.forge/config.yml` has `copy: true`. Say "This is <repository>, <company>'s copy of the template. `/forge:bump` opens the migration board, where you take or decline each item a release brings, and lands what you took." Stop.
- **A project that follows the copy**: `.forge/config.yml` has `follows`. Do steps 3 and 4, and step 10 when the developer leaves an item out.
- **Any other repository**: do step 3, then go on from step 5. When it holds a `.copier-answers.yml`, first ask whether it was generated from the company's copy of the template. If it was, say that it is not connected to that copy yet and that items brought in by hand would bypass the copy, and stop. A list-only run says that this is not known and goes on.

## 3. Compare what the company owns with the record

Call `list_items` without a filter, and again with each `next_offset` until it is null. When `owned_release` is null, say that <company> owns no release yet, so there is nothing to bring in, and stop.

An item's `owned_version`, such as `v2.1`, is its version, 2, and its patch. Its `owned_release` is the release its text comes from. Compare release labels number by number, so `v2.10` is newer than `v2.9`.

Compare with the record as the team has it. Run `git fetch origin`, and read it with `git show "origin/<base>:.forge/items.yml"`, where the base is the branch the repository's own instructions name for pull requests, or else the default branch, which `git ls-remote --quiet --symref origin HEAD` prints. No file there means there is no record yet. Entries this checkout added and has not committed count too, but not on a `forge/port-` branch, where they belong to a port that is not finished. When origin cannot be read, use the file in this checkout and say so. From here on, "the record" means this one.

Give each item the first state that fits its entry in the record:

| State | When |
| - | - |
| Up to date | `holds` is above the owned version, or equals it with `from` at or after the owned release |
| Declined here | `declined` is above the owned version, or equals it with `declined_from` at or after the owned release |
| New here | There is no `holds` |
| Newer than what it holds | Anything else |

A decline older than what the company owns now has ended, but not in a project that follows the copy. List that item as new, or as newer than what the repository holds, and do not mention the decline.

Every list this skill shows holds only items the company owns. Never add an item, a version or a count from `newer`.

## 4. In a project that follows the copy

Read the record of the copy that `follows` names, on its default branch:

```shell
gh api -H "Accept: application/vnd.github.raw+json" "repos/<follows>/contents/.forge/items.yml"
```

When that fails, ask for the folder of a local clone of the copy and read the file there. A list-only run does not ask. Check the record against the rules in setup's step 3. When there is no valid record to read, say why, and show the list all the same: an item the project itself declined stays out with its note, and every other item arrives in a way that is "not known".

A decline in this project whose note is exactly `Declined in the copy.` only mirrors the copy's. It ends as soon as the copy holds the item, and the item then has the state it would have without the decline. Until then it reads as the copy's own.

Show the items that are not up to date, in this form, and say in one line how many are up to date:

| State | Item | How it arrives |
| - | - | - |
| Newer than what it holds | Test rules v2.1 | Your copy holds it, so `/forge:bump` here brings it in |
| Newer than what it holds | Commit format v3.0 | Your copy holds version 2, which `/forge:bump` here brings in. Version 3 comes once your copy takes it. |
| New here | Deploy gate v1.0 | Once your copy takes it |
| Declined in your copy | Release versioning v1.0 | Stays out until your copy takes it |
| Declined here | Quiet commands v1.2 | Stays out: "We keep our own runner." |

Take the first row that fits each item:

1. **Declined here**: this project's entry has `declined`, whatever the version, and it does not only mirror the copy's. Show its note. It stays out until the developer takes the decline out of the record.
2. **Your copy holds it**: the copy's record holds what the company owns, by the rule for "Up to date" in step 3.
3. **Your copy holds an earlier version**: the copy holds less than the company owns, but a newer version than this project holds or ever declined, or the same version from a later release. Name the version the copy holds, and say that the rest comes once the copy takes it, or that the copy declined it.
4. **Declined in your copy**: the copy's record declines it, by the rule for "Declined here" in step 3.
5. **Once your copy takes it**: anything else.

Then point to what comes next, and bring nothing in by hand:

- When any fits row 2 or 3: "Your copy already holds <those items>. `/forge:bump` here brings them in, in one pull request, with nothing to decide."
- When any fits row 3 or 5: "Next, `/forge:bump` in `<follows>` opens the migration board, where your copy takes or declines each item of the release <company> owns."
- When neither applies: "Nothing to bring in." Name the declined items that stay out.

## 5. Find what is in review or has landed

`/forge:port` names its branch `forge/port-<item id>-<version>`, such as `forge/port-test-rules-v2.1`, with `-2` or a higher number at the end when it started over. List the pull requests from such branches:

```shell
gh pr list --state all --limit 200 --search "head:forge/port-" --json number,state,url,headRefName
```

Match each branch name in full against the ids of the owned items.

- **Open**, at any version: the item is in review, and the repository does not hold it yet. Leave it out of what can be brought in, and name it with its version and its pull request.
- **Merged**: go by the record.

When at least one is merged, at any version, and the record holds its item, call `report_item` once, with the id of one of them. It ticks "Bring in a first item" on the company's Get started list. Say nothing about the call or its answer, and go on when it fails.

When `gh` cannot list them, say in one line that items in review could not be checked, and go on.

## 6. Check each item against the repository

Take the items that are new here or newer than what the repository holds, and that are not in review. Say how many there are to check. Leave out of account what an unfinished port changed in this checkout. Read each with `read_item`, through every page. An item's area only says where it sits in the template, so it decides nothing here. With more than ten to read, give them to subagents in groups of ten, and have each return only the verdict and its evidence for each item. A subagent changes no file.

Paths in an item are the template's. As they read in a repository, a leading `<part>/template/` and a trailing `.jinja` fall away. Judge by what a file does, not by its path or name. No item says where it can land, so this check decides. Take the first verdict that fits:

- **In place**: the repository, as the base has it, already does everything the item's learnings ask. Prove it with the item's own `validations`, by the rules in step 7 of `${CLAUDE_PLUGIN_ROOT}/skills/port/SKILL.md`. Run none that would change a file of the repository, a service or a deployment. A temporary file outside the repository is fine. A check that would pass without the item proves nothing, and a hook or a job counts only when something here runs it. An item without proof is not in place.
- **Waits**: the repository lacks a part or a job the item works on, and the item does not add it, going by its `bring_in` and the files it names.
- **After <items>**: it builds on items the company owns that the repository neither holds nor has in place. An item in review is not held yet. Say so when the record declines one of them.
- **Fits**: anything else.

An item that installs on a developer's computer and puts nothing in a repository is not one to list here.

## 7. Show the list

Show one table of the items that can be brought in, now or later:

| Item | Builds on | Here |
| - | - | - |
| Test rules v2.1 | nothing else | fits, goes into `AGENTS.md` |
| Deploy gate v1.0 | Test rules | after Test rules |
| Session auth v1.3 | 4 files | fits once there is a backend |

Below it, say in a sentence each, leaving out what does not apply: which items fit now, which come after others, what the waiting ones wait for, which are in place already and what proved it, and which are in review, with their pull requests. When the record declines items, say how many stay out for that reason. When the table is empty, say "Nothing to bring in." first.

When an item fits, end with the one to start with, the one most others build on: "`/forge:port <id>` brings <name> in, in its own pull request."

## 8. Record what is in place

Write nothing on a `forge/port-` branch, or when the committed `.forge/items.yml` of this checkout differs from the base's. Ask the developer to switch to the base and pull first. When uncommitted entries of an earlier run are in the way of that, note them, put the file back as the branch has it, and write them again after the pull.

Leave out an item whose entry an open pull request from step 5 already carries.

For each item in place, write its entry in `.forge/items.yml`, by the record's rules in setup's step 3:

- `holds` is the owned version, `from` its owned release, `date` today's date as `date +%F` prints it, and `note` is `"Already in place."`.
- An older `declined` pair and its note go. Every other line stays as it is.
- A new file starts with the comment line the rules give, then `repository` with the name from setup's step 2, then `items`. When the repository has no such name, ask for it.

Say which entries were added and that they belong in a pull request, so the team shares them. The next `/forge:port` carries them along.

## 9. Bring items in when asked

When the developer asked for items to be brought in, or now says which, name the ones that fit, in the order they come in, and have them agree to that list once. Then run the `forge:port` skill for one item at a time, each in its own pull request. Never bring an item in without that skill.

An item that builds on another waits until that one's pull request has merged. While the branch pull requests go into has no `.forge/items.yml` yet, the first pull request creates it, so the others wait until that one has merged.

## 10. Leave an item out when asked

When the developer says to leave an item out, write that in its entry in `.forge/items.yml`, by the same rules as in step 8 and in the same cases: `declined` is the owned version, `declined_from` its owned release, `date` today's date, and `note` their reason in their words. An older `holds` pair stays. In a project that follows the copy, this declines the item for that project alone.

Say that the entry belongs in a pull request. In a repository that follows no copy, the next `/forge:port` carries it along.

## What to say about locked versions and prices

- Asked how the Forge solves a problem, search with `search_library`. When the answer is a version the company does not own, say that it is locked, with that version's bullets and the release that delivers it, and nothing more of it.
- Name the price of an upgrade only when the developer asks and `whoami` gives the role `admin`, and only a price the server gave. When it gave none, say so and point to https://thinkvelta.ai/contact/.
- Anyone else who asks hears what changed since the company's release and what it improved, never an amount, and that an admin of <company> asks for upgrades. What changed is what `list_items` gives as `newer` with `show` set to `everything`: its bullets, and no more than them.
