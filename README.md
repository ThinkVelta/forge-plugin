# Velta Forge plugin for Claude Code

The `forge` plugin connects Claude Code to Velta Forge. Once you sign in with the work address your company added, Claude can read the items your company owns, search the learnings library and read the proof behind a learning. The plugin's setup skill prepares a repository for Velta Forge. It records your company there and turns the plugin on for everyone who works in it.

The plugin holds skills and the address of the Velta Forge MCP server, and nothing else. Anyone can install it. What Claude can read through it depends on what your company owns.

## Requirements

- Claude Code 2.1.292 or later, kept up to date.
- A Velta Forge account. An admin of your company adds your work address.

## Install

In Claude Code, install the plugin from our marketplace, `velta-forge`, which this adds first:

```text
/plugin install forge --marketplace ThinkVelta/forge-plugin
```

The same from a terminal:

```shell
claude plugin install forge --marketplace ThinkVelta/forge-plugin
```

Then start a new Claude Code session, or run `/reload-plugins` in an open one.

## Sign in

The plugin's MCP server asks you to sign in once:

1. Run `/mcp` in Claude Code and select the forge server (`plugin:forge:forge`).
2. Choose "Authenticate". A browser opens on Velta Forge's sign-in page.
3. Sign in with the work address your company added, and allow the connection.

Claude Code keeps you signed in after that. An address no company has added cannot sign in. The sign-in page says so and links to [Velta Forge](https://thinkvelta.ai/forge).

## Set up a repository

Start Claude Code at the repository's root and run `/forge:setup`. It checks that you are signed in and that your plugin is new enough. It then checks the repository's `.forge/` record and writes two files:

- `.forge/config.yml`, which records your company for the repository.
- `.claude/settings.json`, which adds our marketplace with auto-update and turns the plugin on for the repository.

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

## The `.forge/` record

Every repository the plugin works in keeps its own record in `.forge/items.yml`, committed and reviewed like any other file. It lists each item the repository holds or declined, and holds no text of any item:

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

A skill that needs a newer plugin stops and prints these steps. Questions about your items keep working on an older plugin.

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

`make check` validates the plugin and the marketplace, checks that the version agrees everywhere it appears, and checks that the server address is the production one. It needs Node.js 22 or later, npm 11 or later, and `jq`. Every pull request runs it, and a pull request into `main` also checks that a changed plugin carries a newer version.

## License

[Apache License 2.0](LICENSE)
