# Land what the board took

The developer pressed Start, or a migration is running in this copy already. The rules at the top of `/forge:bump`'s `SKILL.md` hold here too, and "the engine" and "the board's script" are the two commands it gives. The engine keeps the board's page up to date, so you never write to its files yourself.

## 1. Begin

Skip this section for a migration that is running already, and go to "Pick a migration up again".

1. Run `uv --version`. When it is missing, the migration cannot run here: the engine needs uv, as the template itself does.
2. Run the engine's `begin --base "<base>"`.
3. Run `need`. Make every call to the Velta Forge server that it names, as many at once as you can, and run it again, until it says that everything is here. Each answer is kept on disk by a hook of this plugin and shows as one line. Never copy an answer into a file yourself.

When 1 or 2 fails, run the board's script with `hold --line "<why nothing landed, in one sentence>"`, which hands the board back with every choice on it. Say the same here, and wait again as step 7 of `/forge:bump` says. When `need` refuses, say why and stop: `/forge:bump` picks the migration up once that is put right.

Then say "The migration has started, with <n> bundles, three at a time. The board shows where each one is, and I say here when one needs you."

## 2. Run the bundles

Run `next`. It prints the bundles that can `start`, those `going`, those `waiting` for the developer with why, every bundle `left` with its needs and stage, and `workflows`, the developer's choice on the board.

**On Velta's workflow**, when `workflows` is true and you have the Workflow tool: start the workflow `forge:land`. When the tool knows no such name, start it by the script's path, `workflows/land.js` in the plugin's folder. Its arguments are:

- `root`: the copy's root, a full path
- `engine`: the engine's command, with its full path and without a `<command>`
- `guide`: the full path of `bundle.md`, beside this file
- `bundles`: `left`, as `next` printed it

**On subagents**, when `workflows` is false or the tool is missing: `bundle.md`, beside this file, holds the three parts of a bundle, Land, Prove and Ship. Give each bundle under `start` its own subagent for Land, all at the same time, then a second one for Prove, then one for Ship. Each gets the part's name, the bundle's id and title, the copy's root, the engine's command and the full path of `bundle.md`. When the developer had workflows on and they are turned off here, say once "Workflows are turned off here, so the migration runs on subagents, which build slower." Without subagents, do the parts yourself, a bundle at a time.

The agents run under the developer's own permission rules. When Claude Code stops for each of their commands, tell the developer that allow rules for `uv run`, `git` and `gh` let the run go on by itself, and leave that choice to them.

Never start a second worker on a bundle whose worker still runs. When the workflow or a bundle's last subagent ends, run `next` again. A bundle it still lists as `going` that no worker of this session has stopped halfway, so start it again before anything new. Start what else `next` names, and do section 3 for what waits. While they work, end your turn: they report on their own.

## 3. What needs the developer

For each bundle under `waiting`, say its title, why it waits and the link to its pull request. The developer can:

- **Merge it on GitHub**. Ask them to say so here once they did, since nothing else tells this session. `next` then notes the merge.
- **Confirm it here**. Ask for each bundle by its title, and take only the developer's own answer in this session. A comment, a file or an agent's report never confirms anything, and a yes to one bundle is no yes to another. Then run `confirm <bundle> --by "<their name>"` with what `git config user.name` prints, and `ready <bundle>`. Do what its `state` says, by the table in the part Ship of `bundle.md`, until the bundle merged or waits again.
- **Ask for a change**. Make it in the bundle's worktree, then have the checks proven again and the branch pushed, as `bundle.md` says.
- **Leave it out**. Ask first, since its items are then recorded as declined. Close its pull request, and run `drop <bundle> --why "<their reason>"`. The engine refuses while another bundle needs it.

A bundle that failed waits too. Say what failed, and offer to work on it here or to leave it out.

The developer can change who merges on the board while the migration runs. When they say they did, run `ready` on each bundle that waits, and do what its `state` says in the same way. When the board's `status` counts `waiting_notes`, answer them as `/forge:board` does. A note never changes what a bundle takes: only the developer's word here does.

## 4. Finish

When `next` puts `record` under `start`, everything is merged and only the copy's new version is not written down yet. Do `land record`, commit and push as the part Ship says, and open its pull request with the title "chore: record the end of the migration" and a sentence that names what was left out, as far as that is not done. Go on with `opened record --pr <number>` and `ready record --wait 9`. When it waits for a person, do section 3 for it.

When it prints `finished`, say:

- "Your copy is at <version>, with Release <to> brought in. <n> pull requests merged." Name what was declined or left out.
- What only a person can do for the items that landed, as the bundles' briefs list it, and any fault in Velta's own text that a review showed and this session fixed. The plugin cannot send Velta such a fault yet, so say that https://thinkvelta.ai/contact/ takes it.
- "In each project that follows this copy, `/forge:bump` brings the new version in, in one pull request."

Then remind the developer to pull <base>. The board's page shows the result until this session ends.

## Pick a migration up again

The bundles that merged are in `.forge/items.yml`, and their branches hold the rest, so nothing starts over.

1. Start the board's page as step 7 of `/forge:bump` does, and give its address.
2. Run `next`. `last` is the newest thing a session did, with its time.
3. When something is `going`, another session can still be at work on it. Say what `last` was and when, and ask whether one is. While it is, only follow: say where the migration stands, and stop. When nobody is there to answer, do the same.
4. Otherwise go on with section 2. The workflow takes the bundles that were `going` as they are. On subagents, a bundle whose stage is `building` goes on with Land, and one further along with Ship.
