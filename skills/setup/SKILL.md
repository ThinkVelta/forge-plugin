---
name: setup
description: Sets this repository up for Velta Forge. Checks the connection, the sign-in and the plugin's version, checks the repository's .forge/ record, records your company in .forge/config.yml, turns the forge plugin on for the repository, with auto-update, in .claude/settings.json, and once it finishes tells Velta Forge whether it ran in your company's copy of the template, where finishing ticks the setup step of your company's Get started list.
disable-model-invocation: true
allowed-tools: mcp__plugin_forge_forge__whoami mcp__plugin_forge_forge__report_setup Edit(.forge/config.yml) Write(.forge/config.yml)
---

# Set a repository up for Velta Forge

This skill is part of forge plugin version 0.1.0.

Work through the steps in order. Where a step says stop, end the skill there. Change no file before step 5, and leave committing to the developer unless they ask you to.

## 1. Check the connection, the sign-in and the plugin's version

Call the `whoami` tool of the forge MCP server (`mcp__plugin_forge_forge__whoami`) once, with `plugin_version` set to the version this skill names above, as a string.

When the tool is missing, find out why before you say anything.

- When Claude Code reported the forge server (`plugin:forge:forge`) as failed, say that Claude Code cannot reach Velta Forge and show the error as it came. Tell the developer to run `/mcp`, select the forge server and choose "Reconnect", or to check their network, and then to run `/forge:setup` again. Then stop.
- When the forge server is disabled, tell the developer to turn it back on in `/mcp` and run `/forge:setup` again. Then stop.

When neither applies, or the call says to sign in first, the developer is not signed in. Say this, then stop:

> Not signed in to Velta Forge.
> To sign in, run `/mcp`, select the forge server (`plugin:forge:forge`), and choose "Authenticate".
> A browser opens on Velta Forge's sign-in page. Sign in there with the work address your company added, and allow the connection.
> Then run `/forge:setup` again.
> About Velta Forge: https://thinkvelta.ai/forge

When the call says that no company holds the address, say that this address has no access to Velta Forge, that an admin of their company adds colleagues, and that https://thinkvelta.ai/forge tells more. Then stop. Show any other error as it came, then stop.

The answer names the `address`, the `company`, the `role` and the `owned_release`, and it can carry a `plugin` block. When `plugin.supported` is `false`, this plugin is too old for the skill. Say "forge <the version this skill names> is installed, and this skill needs <plugin.minimum> or newer." Show `plugin.update` exactly as the server sent it, add "Run these from this repository's folder, then run `/forge:setup` again.", and stop. A missing `plugin` block, or a `supported` that is `null`, gives no verdict, so carry on. This skill never needs the latest version, so `up_to_date` never stops it.

Then say "Signed in as <address> for <company>."

## 2. Find the repository

Run `git rev-parse --show-toplevel`. When it fails, say "This folder is not a git repository, so there is nothing to record here. Run `/forge:setup` inside one of your repositories. To start a new product, run `/forge:scaffold`." and stop.

Run `git rev-parse --show-prefix`. When it prints a folder, this session started below the repository's root. Claude Code reads `.claude/settings.json` only from the folder a session starts in, so the plugin would not turn on here. Ask the developer to start Claude Code at the repository's root and run `/forge:setup` there, then stop. From here on, every path is relative to the root.

Take the repository's name, `<owner>/<name>`, by running exactly this command, which prints the name without the rest of the URL, since a URL can hold a token:

```shell
git remote get-url origin | sed -nE 's#/+$##; s#\.git$##; s#^.*[/:]([^/:@]+/[^/:@]+)$#\1#p'
```

Run no other form of it. When it prints nothing, the repository has no name to compare. Use the root folder's name wherever a step shows the repository's name.

## 3. Check the `.forge/` record and the settings file

Read `.forge/items.yml`, `.forge/config.yml` and `.claude/settings.json` where they exist, and check each against its rules below before you use anything in it. Other files in `.forge/` are not part of the record, so leave them alone.

When a rule fails, list each failing rule with its line number and stop, changing nothing. For a file in `.forge/`, tell the developer to fix those lines by hand, or to restore the file from git, and to run `/forge:setup` again. Add that a file a newer forge plugin wrote can read as broken to an older one, so updating the plugin comes first when a teammate wrote it.

A repository is a copy of the template when its record carries `version`, or when it holds the template's item map, a `.forge/items/` folder.

### The record, `.forge/items.yml`

The record lists each item the repository holds or declined. It holds no text of any item. Its first line is the comment `# Written by the forge plugin: each item held or declined, the release its text came from, and when.`, and it reads like this:

```yaml
# Written by the forge plugin: each item held or declined, the release its text came from, and when.
repository: example-co/example-template
version: copy 4
brought_in: v2.6
items:
  deploy-gate:        { holds: 1, from: v2.2, date: 2026-10-02 }
  release-versioning: { declined: 1, declined_from: v2.1, date: 2026-10-02, note: "We tag our releases by hand." }
  test-rules:         { holds: 2, from: v2.6, date: 2026-11-20 }
```

Its rules:

1. It is YAML whose top level is a mapping. Comment lines can stand anywhere.
2. The top level has `repository` and `items`, and `version` with `brought_in` in a copy's record only. No other key appears, and no key appears twice, at any level.
3. `repository` is `<owner>/<name>`.
4. `version` and `brought_in` appear together or not at all. `version` reads `copy <n>`, the copy's own counter, with `<n>` a whole number of 1 or more. `brought_in` is the Velta release the copy last brought in.
5. `items` is a mapping, written `items: {}` while the repository holds and declined nothing.
6. Each key under `items` is an item's id. An id is groups of lowercase letters and digits joined by single hyphens, at most 40 characters.
7. Each item's value is a mapping of these keys only, in this order where present: `holds`, `from`, `declined`, `declined_from`, `date`, `note`.
   - `holds` is the version of the item the repository holds, and `from` the release its text came from. They appear together or not at all.
   - `declined` is the version the repository declined, and `declined_from` the release of that version's text. They appear together or not at all.
   - At least one of the two pairs appears. With both, `declined` is greater than `holds`, or equal to it with `declined_from` later than `from`.
   - `holds` and `declined` are whole numbers of 1 or more.
   - `date` is the date of the change, a real date written `YYYY-MM-DD`. Every item has one.
   - `note` is text, in double quotes. It is optional. In a project that follows a copy, the note `Declined in the copy.` marks a decline that only mirrors the copy's, and the note `Taken straight from Velta.` marks an item the project holds as an exception, without the copy.
8. `from`, `declined_from` and `brought_in` are release labels: `v`, then two whole numbers joined by a dot, such as `v2.6`.

A key order that differs from rule 7 is no break. Rewrite nothing for it.

When the name from step 2 differs from `repository`, ignoring case, mention both in one line and carry on. A fork or a renamed repository is no break.

### The setup file, `.forge/config.yml`

```yaml
company: Example Co
```

Its rules:

1. It is YAML whose top level is a mapping, with no key twice.
2. `company` holds a company's name, and every file has it.
3. `copy: true` appears only in a copy of the template.
4. `follows` and `follows_version` appear together or not at all, and only in a repository that follows a copy. `follows` is the copy's `<owner>/<name>`, and `follows_version` reads `copy <n>` as in the record.
5. `copy` and `follows` never appear together, and no other key appears.
6. A copy of the template follows no other copy, so its file has no `follows`.

### The settings file, `.claude/settings.json`

When it exists, it is valid JSON whose top level is an object. Setup never overwrites a file that breaks this, so name the problem and stop.

## 4. Say what this repository is

Say the one line that fits, with `<n> items` written `1 item` for one:

- A copy whose record carries `version`: "This is <repository>, <company>'s copy of the template, at <version>, with Release <brought_in> brought in. Its `.forge/items.yml` records the version of each item it holds or declined, <n> items in all."
- A copy with no record: "This is <the name from step 2>, <company>'s copy of the template. It has no `.forge/items.yml`, so nothing records the versions it holds, and `/forge:bump` needs that. Restore the file from git, or ask Velta for the record this copy was handed over with, at https://thinkvelta.ai/contact/."
- `.forge/config.yml` carries `follows`: "This repository follows <follows>, your copy of the template." Then, when the record exists, "Its `.forge/items.yml` records <n> items."
- The record exists otherwise: "Its `.forge/items.yml` records <n> items already."
- There is no record: "This repository has no `.forge/items.yml` yet. The first item brought in or declined starts it."

Whenever you show a copy's version, write it beside the release it brought in, as in "copy 4, with Release v2.6 brought in". Never say that a copy holds a Velta release.

## 5. Write `.forge/config.yml`

When the file names another company than `whoami` gave, say so and ask the developer whether to replace it. When they say no, change nothing, say that setup stopped, and stop.

The file holds `company: <company>` first, then the `follows` and `follows_version` lines the file already had, unchanged, then `copy: true` in a copy of the template. Write the company's name plain, unless YAML would read it otherwise. Then put it in double quotes, with `\` and `"` escaped.

When the file already reads as it should, leave it untouched. Create `.forge/` when it is missing.

## 6. Turn the plugin on in `.claude/settings.json`

The file needs these two entries, beside whatever else it holds:

```json
{
  "extraKnownMarketplaces": {
    "velta-forge": {
      "source": { "source": "github", "repo": "ThinkVelta/forge-plugin" },
      "autoUpdate": true
    }
  },
  "enabledPlugins": {
    "forge@velta-forge": true
  }
}
```

Set `extraKnownMarketplaces["velta-forge"]` and `enabledPlugins["forge@velta-forge"]` to exactly the values above, and keep every other key and entry, and the file's indentation, as they are. A new file is indented with two spaces. When both entries already read as above, leave the file untouched.

Claude Code asks the developer before it writes in `.claude/`. When that write is declined or refused, carry on, and remember it for step 9.

## 7. Check that git shares both files

Run `git check-ignore -v .forge/config.yml .claude/settings.json`. For each path it prints, say that git ignores that file, so the team would never receive it, and name the rule that ignores it. Then say how to bring it in. A rule that ignores the whole folder, such as `.claude/`, becomes `.claude/*` with a `!.claude/settings.json` line below it, since git never brings back a file inside an ignored folder. A rule that names the file is followed by a `!<path>` line. `git add -f <path>` also works, for that one commit.

## 8. Tell Velta Forge the setup finished

The setup has reached its end, whatever steps 5 and 6 wrote. Call the `report_setup` tool of the forge MCP server (`mcp__plugin_forge_forge__report_setup`) once, with `copy` set to `true` when step 3 found this repository to be a copy of the template, and to `false` otherwise. A finished setup in the company's copy ticks "Run the setup" on <company>'s Get started list, and one in any other repository leaves it as it is.

Say nothing about this call or its answer. When the tool is missing or the call fails, carry on to step 9 without a word, and do not call it again. The setup itself is done.

## 9. Report

List the files this run wrote, each with what it does:

- `.forge/config.yml`, which records the company for this repository, and the copy it follows when it has `follows`
- `.claude/settings.json`, which adds Velta's plugin marketplace and turns the forge plugin on for this repository, with auto-update

When the settings write was declined or refused, show the block from step 6 and say to merge it into `.claude/settings.json` by hand.

Then say: "Commit both files in one pull request so your team shares them. Once it merges, each teammate installs the plugin once, from the root of their clone, with `claude plugin install forge --marketplace ThinkVelta/forge-plugin --scope project`. Then they run `/reload-plugins` or start a new session at the root, and sign in through `/mcp`, with the Authenticate option of the forge server."

Outside a copy of the template, add: "Next, `/forge:adopt` lists what this repository can take."

When both files already read as they should, so the run wrote nothing and needs nothing merged by hand, run `git status --porcelain -- .forge/config.yml .claude/settings.json`. When it lists either file, the files wait for their commit, so give the line above. When it lists neither, say "This repository is already set up for Velta Forge. Nothing changed." instead.
