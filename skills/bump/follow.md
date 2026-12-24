# Bring the copy's newer version into a project

This repository follows the company's copy of the template. The copy decided on each item on its own board, so there is no board here and nothing to decide. What the copy took since, and what the company changed in it, comes in as one pull request. The rules at the top of `/forge:bump`'s `SKILL.md` hold here too.

One script does the merge. Run each of its commands as exactly this one line, from the repository's root, with nothing chained to it or redirected:

```shell
uv run -q --script "<the folder of this file>/follow.py" <command>
```

It renders the project twice with `copier copy`, at the version of the copy it follows and at the new one, and merges the difference into the project's own files. Never run `copier update` or `copier recopy` here, in any spelling. The script never pushes and never merges.

## 1. Merge

Run `uv --version`, and when it is missing say that this needs uv, and stop. The base is the branch the repository's own instructions name for pull requests, or else the default branch, which `git ls-remote --quiet --symref origin HEAD` prints. Run `start --base "<base>"`, and go by what it prints:

- **It has everything the copy holds**: say so, and stop. When the company owns a newer release than the copy brought in, add that `/forge:bump` in the copy opens its board.
- **A pull request waits already**: give its link, and stop.
- **An earlier session started this**: ask whether to go on or to start over. `start --base "<base>" --afresh` starts over. It deletes what that session did not commit, so say that when you ask.
- **A question is required**: the new version of the copy asks something that has no answer of its own. Ask the developer, and run `start` again with `--data "<question>=<answer>"`.
- **It refuses for another reason**: show that, and stop.

## 2. Settle

Run `read`. While it names calls to the Velta Forge server, make all of them, as many at once as you can, and run it again. Each answer is kept on disk and shows as one line. Then read `.tmp/forge-board/follow.md` and work in the worktree it names. When a tool such as mise does not trust its settings file there, trust that one file, since the project's own is trusted already.

1. Settle each conflict in the file. Keep the effect of the project's change and of the copy's. Where they exclude each other, keep the project's behavior and bring in the rest. No marker line stays behind.
2. Run the repository's own lock command for each lock file it lists.
3. Do what "How Velta brings it in" asks of a project beyond the files, which are in place already. It is written for the template, so most of it is done.
4. When there were conflicts, write `.tmp/forge-board/how.json` with one object a file, as in `[{"file": "ci.yml", "how": "Keeps your chat notice and moves it after the new check."}]`.
5. Run `check`, with `--resolved "<that file>"` when you wrote it.
6. Run the checks the repository's instructions ask for before a commit, and commit everything. Without rules of its own, the message is "feat: bring in <the copy's new version> of <the copy>".

## 3. Prove

Have a subagent that did not settle anything run each check of `follow.md` on the committed branch, or do it yourself when there are none. A check `passed` only when what was run shows it. One that needs a CI run is run through the commands its job runs. One that can only hold in the template itself, or for a newer version than the project now holds, `does not apply`, and the evidence says why. One that would reach a live service runs only once the developer agrees.

Write `.tmp/forge-board/proof.json` with one object a check, as in `[{"check": 1, "result": "passed", "evidence": "Ran the test script: 42 passed."}]`, and run `prove --file "<that file>"`. When one failed, put the cause right, run `check` again, commit, and have all of them proven again.

## 4. Open the pull request

Push with `git push -u origin "HEAD:refs/heads/<branch>"` from the worktree, and open the pull request into the base with `gh pr create` and the text that `prove` wrote, `--body-file ".tmp/forge-board/follow.pr.md"`. Follow the repository's own rules for the title. Never merge it yourself unless the developer asks.

Say "Opened pull request #<n>, which brings <repository> from <old version> to <new version> of <the copy>." Name the items that came in, and those left as they are with why. Then name each line of the project's own that was carried across, as the pull request lists them, how each conflict was settled, and what only a person can do.
