# Changelog

Every release of the forge plugin, newest first. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the version follows [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added

- `/forge:scaffold`, which starts a new product from your company's copy of the template. You say what you want to build, Claude proposes a setup and explains what is hard to change later, and you see the whole setup in one overview before anything is written. You end with a workspace ready for its own `/setup`.
- `/forge:adopt`, which lists the items your company owns that a repository could still take and how each one arrives. In a repository that was never built from the template, it checks what each item builds on against your code, and records the items you already have in place.
- `/forge:port`, which brings one item into a repository that follows no copy of the template, or as an exception into a project that does, in one pull request, proven by the item's own checks and recorded in `.forge/items.yml`.
- `/forge:bump`, which opens the migration board in your company's copy of the template. The board is a page on your own computer where you take or decline each item a release brings, or take back what the copy declined before. Where an item changes a file your team changed, the board shows both changes line by line. Your choices can be undone, and what you type is kept when the page reloads. It needs the latest plugin and Python 3.9 or later.
- The migration itself. Once you press Start, `/forge:bump` lands what you took in small bundles, each as its own pull request. It merges only the lines an item owns, keeps what your team changed, runs the checks Velta wrote for each item, and merges as far as you allowed on the board. A closed session picks up where it stopped. It needs uv and the GitHub CLI.
- `/forge:bump` in a project that follows your copy, which brings in what the copy took since in one pull request, and names each place where it carried the project's own lines across.
- `/forge:board`, which answers the notes you leave for Claude on the migration board, each on its own card, and brings a stopped board back.
- The Velta Forge icon for the plugin's listing, and the Forge mark and links in the README.

### Changed

- `/forge:setup` tells Velta Forge when it finishes, and whether it ran in your company's copy of the template. Finishing it there ticks "Run the setup" on your company's Get started list.

## [0.1.0] - 2026-12-05

### Added

- The `forge` plugin, in the `velta-forge` marketplace.
- The connection to the Velta Forge server. Once you sign in, your agent can read the practices your company has access to, find how Forge handles a problem and read the learnings behind each practice.
- `/forge:setup`, which checks the connection, your sign-in and the plugin's version, checks the repository's `.forge/` record, records your company in `.forge/config.yml` and turns the plugin on for the repository with auto-update.
- The `.forge/items.yml` record, which lists each item a repository holds or declined.
