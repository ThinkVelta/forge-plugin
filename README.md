<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/velta-forge-lines-dark.svg">
    <img src="assets/velta-forge-lines-light.svg" alt="Velta Forge" width="120">
  </picture>
</p>

<h1 align="center">Velta Forge for Claude Code</h1>

<p align="center">Make coding agents part of how your team ships.</p>

<p align="center">
  <a href="https://github.com/ThinkVelta/forge-plugin/actions/workflows/check.yml"><img src="https://github.com/ThinkVelta/forge-plugin/actions/workflows/check.yml/badge.svg?branch=main" alt="Check"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-Apache--2.0-55409A" alt="License: Apache-2.0"></a>
</p>

<p align="center">
  <a href="https://thinkvelta.ai/forge/">Velta Forge</a> &middot;
  <a href="#install">Install</a> &middot;
  <a href="#sign-in">Sign in</a> &middot;
  <a href="#start-a-new-product">Start a new product</a> &middot;
  <a href="#set-up-a-repository">Set up a repository</a> &middot;
  <a href="#bring-practices-in">Bring practices in</a> &middot;
  <a href="#bring-in-a-release">Bring in a release</a> &middot;
  <a href="#updating">Updating</a>
</p>

Velta Forge gives your team a project template with rules, checks and code reviews for coding agents, and the tools to bring those practices into the repositories you already use. This plugin connects Claude Code to the Forge practice library. Once you sign in, your agent can read the practices your company has access to, find how Forge handles a problem, and read the learnings behind each practice.

Your code stays in your own repositories. What reaches Velta is your sign-in, your plugin's version and what your agent asks the library. When `/forge:setup` finishes, it also tells Velta whether it ran in your company's copy of the template, and nothing else about the repository. Once a practice your agent brought in has merged, `/forge:adopt` or `/forge:port` tells Velta which practice it was, and nothing about where it went. The migration `/forge:bump` runs happens on your own computer. It asks the library for Velta's text of an item by the item's name and release. Your code, choices, reasons and notes are never sent to Velta.

The plugin holds skills, the migration board they open, the scripts and the workflow that land what you take, a hook that keeps the template's text out of your session while they do, and the address of the Forge server. Anyone can install it. What your agent can read through it depends on what your company has access to. To learn what Forge offers your team, see [thinkvelta.ai/forge](https://thinkvelta.ai/forge/), or [contact us](https://thinkvelta.ai/contact/).

## Requirements

- Claude Code 2.1.292 or later, kept up to date.
- A Velta Forge account. An admin of your company adds your work address.
- To start a new product, [uv](https://docs.astral.sh/uv/) 0.9.17 or later and the [GitHub CLI](https://cli.github.com/), signed in as you, on macOS, Linux or WSL.
- For the migration board, Python 3.9 or later as `python3`, on macOS, Linux or WSL.
- For landing a release, [uv](https://docs.astral.sh/uv/) and the [GitHub CLI](https://cli.github.com/), signed in as you.

## Install

In Claude Code, install the plugin. The command adds our marketplace, `velta-forge`, first:

```text
/plugin install forge --marketplace ThinkVelta/forge-plugin
```

The same from a terminal:

```shell
claude plugin install forge --marketplace ThinkVelta/forge-plugin
```

Then start a new Claude Code session, or run `/reload-plugins` in an open one.

## Sign in

The plugin's server asks you to sign in once:

1. Run `/mcp` in Claude Code and select the `plugin:forge:forge` server.
2. Choose "Authenticate". A browser opens on Velta Forge's sign-in page.
3. Sign in with the work address your company added, and allow the connection.

Claude Code keeps you signed in after that. An address no company has added cannot sign in. The sign-in page says so and links to [Velta Forge](https://thinkvelta.ai/forge/).

## Start a new product

Run `/forge:scaffold` and say what you want to build. You can start it in any folder where the plugin is on:

```text
/forge:scaffold a meal planner for busy families, in the browser and on their phones
```

Claude proposes which parts the product needs, such as a backend, a web app, a public site or a mobile app. It explains the choices that are hard to change later, like the product's name and the identifier a mobile app keeps in the stores. Ask questions, add context or change your mind at any point.

Before anything is written, you see the whole setup in one overview. After your yes, Claude creates the product's workspace, its first repository, in a new folder. Open Claude Code there and run `/setup`, which adds the other parts and connects GitHub.

The product comes from your company's copy of the template, which your own GitHub account has to be able to read. Nothing about the product is sent to Velta, and you need no Velta Forge sign-in for it. When something is missing, such as a tool or access to the template, Claude says how to fix it and leaves nothing half made.

## Set up a repository

This connects a repository that already exists. Start Claude Code at the repository's root and run `/forge:setup`. It checks that you are signed in and that your plugin is new enough. It then checks the repository's `.forge/` record and writes two files:

- `.forge/config.yml`, which records your company for the repository.
- `.claude/settings.json`, which adds our marketplace with auto-update and turns the plugin on for the repository.

When it finishes, it tells Velta Forge whether the repository is your company's copy of the template. Finishing in your copy ticks "Run the setup" on your company's Get started list. A setup that stops early, or one in any other repository, ticks nothing.

These are the entries it adds to `.claude/settings.json`, keeping everything else in the file:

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

Commit both files in one pull request so your team shares them. Once it merges, each teammate installs the plugin once, from the root of their clone:

```shell
claude plugin install forge --marketplace ThinkVelta/forge-plugin --scope project
```

Then they run `/reload-plugins`, or start a new session at the repository's root, and sign in as above. Claude Code reads `.claude/settings.json` only from the folder a session starts in.

## Bring practices in

`/forge:adopt` lists the practices and other items your company owns that the repository could still take. What it does depends on the repository:

- **A repository that was never built from the template.** Your agent checks what each item builds on against your code. It then says which items fit now, which come after others and which have to wait. An item you already have in place is proven with that item's own checks and written into the record, so you are not asked to take it again.
- **A project that follows your company's copy of the template.** It lists how each item arrives. Items reach a project through the copy, with `/forge:bump`.
- **Your company's copy of the template.** Items come in with a release, so it only points to `/forge:bump`.

`/forge:port <item-id>` brings one item into a repository that follows no copy. In a project that follows one, it does so only as an exception you confirm, and the record says so. Your agent adapts the item to your code, keeps what your team changed, and shows you the files it will add or edit before it touches any. A CI check goes into your existing test workflow. The pull request opens once the item's own checks pass, and it carries the item's entry in the `.forge/` record. The item counts as brought in when your team merges it. A record can also decline an item, and `/forge:adopt` then leaves it out until your company owns a newer version of it, or for good in a project that follows your copy.

To see the list without being asked anything and without a file changing, run `/forge:adopt list only`.

Both use the [GitHub CLI](https://cli.github.com/), signed in as you. It reads the repository's pull requests, opens the one `/forge:port` prepares and, in a project that follows your copy, reads the copy's record.

## Bring in a release

When your company owns a newer Velta release than your copy of the template brought in, run `/forge:bump` in the copy. Your agent compares the release with the copy's `.forge/` record and with the code your team changed. It then opens the migration board, a page on your own computer:

- **What's coming** shows what the release brings.
- **Decide** asks only about the items that need you: one that touches code your team changed, one that could not be checked against it, or one you declined last time. The items that apply cleanly start taken. Where the release changes a file your team changed, it shows both changes line by line, and what looks like a password or a key is dotted out.
- **Start** shows what the migration takes, such as its pull requests and files, and who merges.
- **Running** follows each pull request, and shows the ones that need you.

Nothing in your copy changes before you press Start. Then your agent lands the items in small bundles, at most three at a time, each as its own pull request:

- It merges only the lines each item owns. A line your team changed stays yours, and where your change and Velta's meet, your agent settles it and the pull request says how.
- A second agent runs the checks Velta wrote for each item. A bundle whose checks fail never merges. The pull request names each check that needs a deployment or a live service, for your team to run.
- A version your team raised already stays as it is, and the pull request names it.
- You choose who merges. By default a bundle merges itself once its checks pass and no review finding is open, and one that changes code your team changed waits for you.

Close the session and nothing is lost. `/forge:bump` picks the migration up again. The last pull request writes down the copy's new version. The board keeps your choices while your company owns the same release, and a board for a newer release keeps your reasons and notes.

In a project that follows your copy, `/forge:bump` brings in what the copy took since, in one pull request and with nothing to decide. The lines the project changed are carried across, and the pull request names each place. An item the project declined itself stays declined until you take the decline out of its record.

Bumping between major releases needs a script that this version of the plugin does not have yet, so there it says so and changes nothing.

A declined item comes back on every later board with your reason and what changed since. Your agent says which ones are worth another look before the board opens. When your company owns nothing newer, the board holds only what the copy declined. When you leave all of it declined and close the board, your agent writes the declines into `.forge/items.yml` and offers a pull request with them, which it opens with the GitHub CLI.

Leave a note for Claude on any item, such as what to keep intact or a question. Run `/forge:board` in the Claude Code session in your copy, or paste what "Copy for Claude" copies, and Claude answers on the item's card. The page works while that session is open. `/forge:board` brings it back in a new one, at the same address unless another port had to be taken, with your choices and notes, which are kept in `.tmp/forge-board/` and never committed.

## The `.forge/` record

Every repository the plugin works in keeps its own record in `.forge/items.yml`, committed and reviewed like any other file. It lists each item the repository holds or declined, whether a practice or a part of the template, and none of their text:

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

- `repository` names the repository as `<owner>/<name>`.
- `version` and `brought_in` appear only in your copy of the template. `version` is the copy's own counter, `copy 1`, `copy 2` and so on, and `brought_in` is the Velta release the copy last brought in. Together they read "copy 4, with Release v2.6 brought in".
- Each item has the version it holds (`holds`) and the release its text came from (`from`), or the version it declined (`declined`) and that version's release (`declined_from`), or both. It also has the date of that change and an optional note.

A skill checks the record before it acts on it. When a hand edit breaks the record, the skill names the lines to fix and changes nothing.

## Updating

The plugin updates itself when auto-update is on. `/forge:setup` turns it on for a repository, and you can turn it on for yourself under `/plugin`, in the Marketplaces tab. In a repository `/forge:setup` set up, that toggle also writes to the team's `.claude/settings.json`, so a change there goes through a pull request. Auto-update runs in interactive sessions only. When `DISABLE_AUTOUPDATER`, `DISABLE_UPDATES` or `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC` is set, auto-update is off, unless `FORCE_AUTOUPDATE_PLUGINS=1` is set too.

To update by hand, run these in a terminal from the repository's folder, then run `/reload-plugins` in Claude Code or start a new session. A plugin installed with `--scope project` is updated one clone at a time.

```shell
claude plugin marketplace update velta-forge
claude plugin update forge@velta-forge
```

A skill that needs a newer plugin stops and prints these steps. `/forge:bump` always needs the latest version. Questions about your practices keep working on an older plugin.

## Uninstall

In a repository `/forge:setup` set up, turn the plugin off for you alone, whichever way you installed it. This writes to the git-ignored `.claude/settings.local.json`:

```shell
claude plugin disable forge@velta-forge --scope local
```

Uninstalling with `--scope project`, or removing the marketplace without `--scope`, edits the team's `.claude/settings.json` instead.

To remove the install from the Install section above:

```shell
claude plugin uninstall forge@velta-forge --scope user
claude plugin marketplace remove velta-forge --scope user
```

To turn the plugin off for a whole team, remove its two entries from the repository's `.claude/settings.json` in a pull request.

## Development

Pull requests go into `dev`. Clients receive a change once we release it from `dev` into `main`, together with a new `version` in `.claude-plugin/plugin.json` and its entry in [CHANGELOG.md](CHANGELOG.md), dated on the day of the release.

To try a change, run `claude --plugin-dir .` from your checkout. That session loads the plugin from the checkout in place of the installed one.

`make check` validates the plugin and the marketplace, checks that the version agrees everywhere it appears, and checks that the server address is the production one. It needs Node.js 22 or later, npm 11 or later, and `jq`. Every pull request runs it. A pull request into `main` also runs `make release-check`, which checks that the server answers a client's sign-in and that a changed plugin carries a newer version. It needs `curl` as well.

## License

The plugin is licensed under the [Apache License 2.0](LICENSE). The Velta Forge name and marks are Velta's, and the licence does not cover them.
