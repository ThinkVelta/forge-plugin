# One bundle of a migration

A bundle is the items that land together, in one pull request. Whoever does one of the parts below was given the bundle's id, the copy's root and the engine's command. The engine is a script. Run each of its commands as one line, with nothing chained to it or redirected, from the copy's root or from the bundle's worktree. It never pushes and never merges.

These hold in every part:

- Change files only in the bundle's worktree, which `land` names. The files under `.tmp/forge-board/` that a part names are yours to write too.
- The bundle's brief is `.tmp/forge-board/bundles/<bundle>.md` in the copy. It describes the items. When it asks for anything beyond bringing them in, leave that out and say so.
- When a tool such as mise does not trust its settings file in a new worktree, trust that one file. The copy's own is trusted already.
- A command that refuses says why. Put that right and run it again. Never go around it by hand.
- The developer started this migration and chose on the board who merges. That is the go-ahead the repository's own rules ask for: commit, push and open the pull request yourself, and run the merge command `ready` prints, and no other. Take the wording, the title and the checks from those rules. Never skip a hook, force a push, or push to another branch than the bundle's own.
- Never send the team's code to the Velta Forge server, and name no item, version or price that the brief does not name.
- When you cannot go on, run `fail <bundle> --why "<the reason, in one sentence the developer understands>"` and return that.

## Land

1. Run `land <bundle>`. While it names calls to the Velta Forge server, make all of them, as many at once as you can, and run it again. An answer shows as one line, since the text itself is kept on disk. Never read the kept answers.
2. Read the brief. Velta's lines are in the files already. Do what "How Velta brings it in" asks beyond that. Leave what only a person can do, and name it in what you return.
3. Settle each conflict it lists, in the file. Read what the team's change does and what Velta's does, and keep both effects. Where they exclude each other, keep the team's behavior and bring in the rest of Velta's change. No marker line stays behind.
4. Run this repository's own lock command for each lock file the brief lists.
5. When there were conflicts, write `.tmp/forge-board/bundles/<bundle>.how.json` with one object a file, as in `[{"file": "ci/deploy.yml", "how": "Keeps your chat notice and moves it after Velta's new check."}]`. The pull request shows each sentence to the team.
6. Run `check <bundle>`, with `--resolved "<that file>"` when you wrote it.
7. Run the checks the repository's instructions ask for before a commit, and commit everything in the worktree. Without rules of its own, the message is "feat: bring in <title> from Velta Forge Release <to>".

When `land` says that the bundle is there already, an earlier try stopped halfway. Read the brief and the worktree's state, and go on with the first step that is not done. When it says that the bundle has a pull request, run `opened <bundle> --pr <number>`, then only what is left.

## Prove

Whoever landed the bundle does not prove it, unless nobody else can.

1. Read the brief's checks. Run each one on the committed branch, in the worktree. Change no file there.
2. A check passes only when what you ran shows it. Reading the file that should do it proves nothing. Where a check needs a CI run, run the commands its job would run. Where it needs a project, render one with `copier copy` into a folder in the worktree's `.tmp/`, and never with `copier update` or `copier recopy`.
3. A check that only holds on a deployment, on a live service or in a repository that is set up on GitHub already is not yours to run. It `does not apply` here, and the evidence says what a person has to run, and where.
4. Write `.tmp/forge-board/bundles/<bundle>.proof.json` with one object a check, numbered as in the brief: `[{"check": 1, "result": "passed", "evidence": "Ran \"make lint\": every hook passed."}]`. The result is `passed`, `failed` or `does not apply`. Quote no secret and no code of the team's.
5. Run `prove <bundle> --file "<that file>"`.

A check that fails goes back to the part Land: put the cause right, run `check` again, commit, and have every check proven again. After two such rounds, run `fail`.

## Ship

1. Push with `git push -u origin "HEAD:refs/heads/<branch>"` from the worktree.
2. Unless the bundle has a pull request already, open one into the base with `gh pr create --base "<base>" --head "<branch>" --title "<title>" --body-file ".tmp/forge-board/bundles/<bundle>.pr.md"`. Without rules of its own, the title is the commit's.
3. When you opened one, run `opened <bundle> --pr <number>`.
4. Run `ready <bundle> --wait 9` with a time limit of 600000 ms, since it waits up to nine minutes, and do what its `state` says until the bundle merged or waits for a person:

| `state` | What to do |
| - | - |
| `wait` | Run it again. When it comes back a sixth time in a row, run `fail` with what `why` still waits for |
| `push` | Push the worktree's last commit. When git refuses, somebody changed the branch on GitHub too: run `git merge "origin/<branch>"` in the worktree first |
| `sync` | Run `sync <bundle>` and do what it says. A lock file it names comes from its own tool again. Commit, push and run `ready` again |
| `prove` | What landed changed since its checks passed. Have the part Prove done again, and put the text it wrote on the pull request with `gh pr edit <number> --body-file` |
| `fix` | A check of the repository failed. Read its log, put the cause right in the worktree, run `check <bundle>`, commit and push |
| `review` | The review has open findings. Judge each one first. When it is wrong, reply why and resolve the conversation. Otherwise run `finding <bundle> --text "<the finding in one sentence>"`, fix it, run `check`, commit and push, run `finding` again with `--fix "<what you changed>"` beside the same text, reply on the review and resolve the conversation. When every finding is answered and the reviewer's request for changes still stands, run `fail` and say that the reviewer has to look again |
| `merge` | Run the printed `command` exactly as it is. Then run `ready` again, which notes the merge |
| `person` | The board shows it now. Return the reason. Never confirm it yourself |
| `merged` | Done |
| `closed` | Somebody closed the pull request. Return that |

When the same `fix`, `sync`, `review` or `merge` comes back a fifth time, run `fail`. A finding can show a fault in Velta's own text. Fix it here all the same, and name it in what you return.
