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
  <a href="#set-up-a-repository">Set up a repository</a> &middot;
  <a href="#bring-practices-in">Bring practices in</a> &middot;
  <a href="#updating">Updating</a>
</p>

Velta Forge gives your team a project template with rules, checks and code reviews for coding agents, and the tools to bring those practices into the repositories you already use. This plugin connects Claude Code to the Forge practice library. Once you sign in, your agent can read the practices your company has access to, find how Forge handles a problem, and read the learnings behind each practice.

Your code stays in your own repositories. What reaches Velta is your sign-in, your plugin's version and what your agent asks the library. When `/forge:setup` finishes, it also tells Velta whether it ran in your company's copy of the template, and nothing else about the repository. Once a practice your agent brought in has merged, `/forge:adopt` or `/forge:port` tells Velta which practice it was, and nothing about where it went.

The plugin holds skills and the address of the Forge server, and nothing else. Anyone can install it. What your agent can read through it depends on what your company has access to. To learn what Forge offers your team, see [thinkvelta.ai/forge](https://thinkvelta.ai/forge/), or [contact us](https://thinkvelta.ai/contact/).

## Requirements

- Claude Code 2.1.292 or later, kept up to date.
- A Velta Forge account. An admin of your company adds your work address.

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

## Set up a repository

Start Claude Code at the repository's root and run `/forge:setup`. It checks that you are signed in and that your plugin is new enough. It then checks the repository's `.forge/` record and writes two files:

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
- **A project that follows your company's copy of the template.** It lists how each item arrives. Items reach a project through the copy, so nothing is brought in by hand.
- **Your company's copy of the template.** Items come in with a release, one by one, so it only says so.

`/forge:port <item-id>` brings one item into a repository that follows no copy. Your agent adapts the item to your code, keeps what your team changed, and shows you the files it will add or edit before it touches any. A CI check goes into your existing test workflow. The pull request opens once the item's own checks pass, and it carries the item's entry in the `.forge/` record. The item counts as brought in when your team merges it. A record can also decline an item, and `/forge:adopt` then leaves it out until your company owns a newer version of it.

To see the list without being asked anything and without a file changing, run `/forge:adopt list only`.

Both use the [GitHub CLI](https://cli.github.com/), signed in as you. It reads the repository's pull requests, opens the one `/forge:port` prepares and, in a project that follows your copy, reads the copy's record.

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

A skill that needs a newer plugin stops and prints these steps. Questions about your practices keep working on an older plugin.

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
