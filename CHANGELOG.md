# Changelog

Every release of the forge plugin, newest first. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the version follows [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added

- The Velta Forge icon for the plugin's listing, and the Forge mark and links in the README.

## [0.1.0] - 2026-12-05

### Added

- The `forge` plugin, in the `velta-forge` marketplace.
- The connection to the Velta Forge MCP server. Once you sign in, Claude can read the items your company owns, search the learnings library and read the proof behind a learning.
- `/forge:setup`, which checks the connection, your sign-in and the plugin's version, checks the repository's `.forge/` record, records your company in `.forge/config.yml` and turns the plugin on for the repository with auto-update.
- The `.forge/items.yml` record, which lists each item a repository holds or declined.
