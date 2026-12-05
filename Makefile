# The Claude Code release whose plugin validator runs. Its rules change between releases, so it moves only on purpose.
CLAUDE_CODE_VERSION := 2.1.332

.PHONY: check validate consistency release-check

check: validate consistency

# npm 12 runs no install script unless allowed, and the validator needs its own.
validate:
	CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1 npm_config_allow_scripts=@anthropic-ai/claude-code npx --yes @anthropic-ai/claude-code@$(CLAUDE_CODE_VERSION) plugin validate . --strict

consistency:
	@version="$$(jq -r .version .claude-plugin/plugin.json)" || exit 1; \
	printf '%s\n' "$$version" | grep -Eqx '(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)' \
		|| { echo "plugin.json: version '$$version' is not MAJOR.MINOR.PATCH"; exit 1; }; \
	jq -e 'all(.plugins[]; has("version") | not)' .claude-plugin/marketplace.json > /dev/null \
		|| { echo "marketplace.json: an entry sets a version, which plugin.json alone holds"; exit 1; }; \
	jq -e '.mcpServers == {"forge": {"type": "http", "url": "https://mcp.forge.thinkvelta.ai"}}' .mcp.json > /dev/null \
		|| { echo ".mcp.json: the one server must be forge, at https://mcp.forge.thinkvelta.ai"; exit 1; }; \
	for skill in skills/*/SKILL.md; do \
		grep -qF "This skill is part of forge plugin version $$version." "$$skill" \
			|| { echo "$$skill: does not say it is part of forge plugin version $$version"; exit 1; }; \
		sed -n '2,/^---$$/p' "$$skill" | grep -Eqx 'disable-model-invocation: (true|false)' \
			|| { echo "$$skill: its frontmatter must set disable-model-invocation to true or false"; exit 1; }; \
	done; \
	newest="$$(grep -Eo -m 1 '^## \[[0-9]+\.[0-9]+\.[0-9]+\]' CHANGELOG.md | tr -d '#[] ')"; \
	[ "$$newest" = "$$version" ] || { echo "CHANGELOG.md: newest release is '$$newest', plugin.json says $$version"; exit 1; }; \
	echo "consistency: version $$version everywhere"
	@node -e 'let bad = 0; for (const f of process.argv.slice(1)) require("fs").readFileSync(f, "utf8").split("\n").forEach((l, i) => { if (/[^\t\r\x20-\x7e]/.test(l)) { console.log(f + ":" + (i + 1) + ": a character outside printable ASCII, which clients would load unseen"); bad = 1; } }); process.exit(bad);' .mcp.json .claude-plugin/*.json $$(find skills -type f)

# A release raises the version whenever a plugin file changed, or clients never receive it. BASE is the release's base, such as origin/main.
release-check:
	@[ -n "$(BASE)" ] || { echo "release-check: set BASE, such as BASE=origin/main"; exit 1; }; \
	git rev-parse --verify --quiet "$(BASE)^{commit}" > /dev/null || { echo "release-check: $(BASE) is no commit"; exit 1; }; \
	new="$$(jq -r .version .claude-plugin/plugin.json)" || exit 1; \
	if ! git cat-file -e "$(BASE):.claude-plugin/plugin.json" 2> /dev/null; then \
		echo "release-check: $(BASE) holds no plugin yet, so $$new is the first release"; exit 0; \
	fi; \
	if git diff --quiet "$(BASE)" -- .claude-plugin .mcp.json skills; then \
		echo "release-check: no plugin file changed since $(BASE)"; exit 0; \
	fi; \
	old="$$(git show "$(BASE):.claude-plugin/plugin.json" | jq -r .version)" || exit 1; \
	jq -en --arg a "$$old" --arg b "$$new" '($$a | split(".") | map(tonumber)) < ($$b | split(".") | map(tonumber))' > /dev/null \
		|| { echo "release-check: version $$new is not newer than $$old on $(BASE), so clients would not update"; exit 1; }; \
	echo "release-check: version $$old to $$new"
