---
name: scaffold
description: Starts a new product from the Velta Forge template a company holds. Talks through what the developer wants to build, proposes a setup, explains what is hard to change later, shows the whole setup in one overview and, after a clear yes, renders the product's workspace, ready for its own /setup. Use it when the developer wants to start or scaffold a new product with Velta Forge, or runs /forge:scaffold. A repository that already exists is connected with /forge:setup instead.
argument-hint: "[what you want to build]"
disable-model-invocation: false
allowed-tools:
  - Bash(uvx --exclude-newer "3 days" --from "copier>=9.19.1" python -I "${CLAUDE_PLUGIN_ROOT}/skills/scaffold/scaffold.py" check)
  - Bash(uvx --exclude-newer "3 days" --from "copier>=9.19.1" python -I "${CLAUDE_PLUGIN_ROOT}/skills/scaffold/scaffold.py" questions *)
  - Bash(uvx --exclude-newer "3 days" --from "copier>=9.19.1" python -I "${CLAUDE_PLUGIN_ROOT}/skills/scaffold/scaffold.py" answers *)
---

# Start a new product

This skill is part of forge plugin version 0.1.0.

What the developer said they want to build, if anything: $ARGUMENTS

You guide one developer through five short steps, from an idea to a workspace on their machine. The workspace is the product's first repository, and its own `/setup` adds the others. Nothing is written into their folders before they say yes in step 5.

## How to talk

Every open step is one message in exactly the layout its section gives: the title, one sentence that says what to do, then the table or block. Nothing comes before the title and nothing after the last line. Do not greet, thank, confirm what they said, announce what comes next or explain how this works.

- Talk in plain chat, and end your turn to hear the answer. Never use the `AskUserQuestion` tool here, not even for a yes or no: it leaves no room for a question back or for added context.
- Number the rows of every table, and count on across the two tables of step 5, so that they can answer "yes 1, 2, 3, no 4".
- In steps 2 to 4 a row says in one short sentence what it is for, in words that someone who never heard of it understands. Your suggestion stands alone in the last column, in bold. Never write `<br>`, which a terminal shows as text:

  > | 1 | Linear | Tracks the work as tickets. | **Add** |

- In steps 2 and 4 a yes adds the row and a no leaves it out, whatever you suggested. "Yes to all" adds every row, and "fine" takes your suggestions. When they name only what to add, the rest stays out. Never ask what a yes meant.
- In step 3 a row they do not mention stands as you suggested, and you go on, since step 5 asks for their yes to all of it.
- A step their earlier words already answer in full is not asked. It still shows, with what you took from it, in the same message and above the next open step, one block for each such step:

  > ## Step 2 of 5: Choose the parts
  >
  > <One sentence: what this step settles.>
  >
  > **Recorded:** <their answer, in a few words>

- When they ask or doubt something, answer in one or two sentences without a title, and end with what is still open. When they do not know, say what you would pick. When an answer changes an earlier step, show only the rows that change.
- Use their product's words. Leave out Copier, JSON and the names the template gives its questions. No emoji.
- Look only at what the script prints, at what they point you to, such as a demo, and in step 4 at the service a tool uses. Never search their other projects or their machine.
- Say about the template only what its questions, the script and this skill say. When you do not know, say so.

## Before step 1

Do this silently. Each command is one line that starts as below, followed by `check`, `questions`, `answers` or `render`, and nothing else runs in it:

```shell
uvx --exclude-newer "3 days" --from "copier>=9.19.1" python -I "${CLAUDE_PLUGIN_ROOT}/skills/scaffold/scaffold.py"
```

Run `check`. Only when something is missing, say so in this layout, wait for them, and run it again:

> ## Before we start: <what is missing>
>
> <One sentence: what to run, and to tell you when it is done.>
>
> <The command, in a block>

- When the shell does not know `uvx`, uv is missing: `brew install uv` on macOS, or https://docs.astral.sh/uv/getting-started/installation/. Ask for the GitHub CLI and `gh auth login` in the same message, since `check` cannot look for them yet. When uv refuses `3 days`, it is older than 0.9.17 and needs an update.
- Under `templates`, `check` prints the Velta Forge templates they can read, a company's own copy included. With one, use it. With several, ask which one. With none, or a reason why they could not be listed, ask for the `owner/name` of their company's copy. Whoever manages a copy they cannot open gives them access. A company without one finds out how to get it at https://thinkvelta.ai/forge/, and the skill ends there.

Then run `questions --template <owner/name>`. It prints the `ref` to build from and every question this template asks, some only after another answer, such as a tracker's address once the tracker is on. Templates differ, so never assume a question that is not listed.

A command that refuses prints one sentence. Say in your own words what it means and how to fix it, never as an error dump. When it reads as a dropped connection, run the command once more first.

## Step 1: Describe your product

When they already said what they want to build, show this step as recorded, with the last line below kept under it: it says what this conversation creates.

> ## Step 1 of 5: Describe your product
>
> Tell me what you want to build, who uses it, and whether they use it in a browser, on a phone or both.
>
> These five steps create your product's workspace. You then start `/setup` in it, which builds the parts you pick here.

## Step 2: Choose the parts

> ## Step 2 of 5: Choose the parts
>
> Tell me which of these to add, since a part you leave out is hard to add later.
>
> | # | Part | What it is for | Suggested |
> | - | - | - | - |

One row for each part the template offers, about what it does for their product. Suggest **Add** or **Leave out**. A mobile app needs the backend, which it signs in against. Adding a part later is a reviewed change in every repository it touches, through the workspace's own `/template-port`.

When they mention code that already exists for this product, it gets a row too, and stays as it is. You need its folder name, its main branch and the command that must pass before a commit, so ask for what they did not say. It has to sit beside the workspace in the product folder, cloned or moved there once that exists.

## Step 3: Name and place it

> ## Step 3 of 5: Name and place it
>
> Confirm these or give me yours, since the names are hard to change later.
>
> | # | What | Where it shows | Suggested |
> | - | - | - | - |

- **Name.** Spelled the way users should read it. A public site shows it as typed. The web app's browser tab and the mobile app's icon start out with "App" or "Mobile" behind it, one line to change in each. Folders, repositories and code use it in lowercase, with a hyphen for everything but a to z and digits, accented letters included: "Mia's Kitchen" becomes `mia-s-kitchen`. The row says only that users read it and gives that form. Keep the rest for when they ask.
- **GitHub owner.** The user or organisation every repository lives under. Suggest one from `github_account` and `github_organisations`, the template's own owner first when it is among them. When they name one that is in neither, say in the row that their GitHub login does not list it.
- **App identifier**, with a mobile app only. The App Store and Google Play tie the app to it for good once its first build ships, so say "permanent" in the row. It is a domain the product owns, reversed, with the name behind it, such as `com.acme.miaskitchen` for acme.com, or `com.miaskitchen.app` for miaskitchen.com. The template's own suggestion comes from the author's email address, which is often the wrong domain. Build it from a domain they named. Without one, suggest `io.github.exampleorg.miaskitchen` from the GitHub owner, and ask in the row for the domain if they have one. Between the dots it takes only lowercase letters and digits, starting with a letter.
- **Folder.** Where the product goes on this machine, with its repositories side by side in it. Suggest the full path of a new folder named after the product, in the folder this session runs in, or beside the repository when `inside_repository` names one, and say they can paste another path. A path they paste is the product folder itself. When it already exists and holds other things, suggest a folder named after the product inside it.

## Step 4: Pick your tools

> ## Step 4 of 5: Pick your tools
>
> Tell me which of these to add, and I leave out the rest.
>
> | # | Tool | What it is for | Suggested |
> | - | - | - | - |

One row for each tool the questions offer, such as Linear or the Orca launcher. Suggest what the question's default says, and **Add** for one they told you they use. Whether agent sessions can message each other is no choice: when the template asks it, keep its default and give it no row. The Orca row says that its sessions can message each other, whichever Claude account they run under. These are hard to change later too.

- **What you need now**, such as an address, is asked for in the row, after what the tool is for. With a tool that reaches this company's account of that service, look there first and suggest what exists for this product. When nothing does, as is usual for a new product's Linear team, offer to create it if a tool can, and take the name and prefix they give or suggest them. Create it only after their yes in step 5, and until then use the address it will have, such as `https://linear.app/acme/team/MIA`. Without such a tool, ask them to create it and paste the address.
- **What comes later** is no reason to ask about a tool or to advise against it. A new product has no repositories yet, so nothing has access to them: `/setup` arranges that when it creates them. Leave a tool out yourself only when it can never work here, as when it serves GitHub organisations alone and the owner is a person.

## Step 5: Check your setup

Write the one-sentence description yourself, and take the author from git when it has one. Every other question keeps its default.

Run this with every answer you settled, keyed by the question's name, without the ones that keep their default. It builds the workspace in a temporary folder, deletes it, and prints every answer as it would be used:

```shell
uvx --exclude-newer "3 days" --from "copier>=9.19.1" python -I "${CLAUDE_PLUGIN_ROOT}/skills/scaffold/scaffold.py" answers --template <owner/name> --ref <ref> --to "<product folder>" <<'ANSWERS'
{"project_name": "Example", "repositories": ["backend", "app"]}
ANSWERS
```

When it refuses an answer or the folder, settle that with them and run it again. Then fill this in from what it printed, never from memory:

> ## Step 5 of 5: Check your setup
>
> Say yes to create this folder with the setup below, or tell me what to change.
>
> ```text
> <full path of the product folder>
>   <workspace folder>   created now
>   <each part's folder>   added by /setup
> ```
>
> **<Product name>**: <the description>
>
> **Hard to change later**
>
> | # | Setting | Value |
> | - | - | - |
> | | <the parts, the parts left out if any, the name, the name in code, the GitHub owner, the app identifier, each tool> | |
>
> **Filled in for you**
>
> | # | Setting | Value |
> | - | - | - |
> | | <every other answer in plain words, whether sessions message each other aside, and the template with its release> | |

Name each setting in two to four words, as in "Dependency updates". A value is "Yes", "No" or the answer itself, such as an address, and nothing else. The steps before this one did the explaining. Add a few words only for something they asked for themselves, or for what their yes also creates, as in "Yes, new team `PRIX`".

A company's copy has a `version` and the release it `brought_in` instead of a release of its own. Show them together, as in "copy 4, with Release v2.6 brought in".

Nothing is created before a clear yes to this overview: no folder, and nothing in another service such as Linear. A yes with one exact change in it is a yes to the overview with that change, unless it touches something hard to change later. For any other change, run `answers` again, show the rows that changed, and ask for the yes again.

## Create it

First create what the overview said their yes creates elsewhere, such as a Linear team, and take its address from the answer. When that fails, stop and settle it with them before anything else.

Then run the command of step 5 again with `render` in place of `answers`, and the same template, `ref` and folder. Fill in the real address and any change that came with their yes. It prints the path of the finished workspace. When it refuses, no folder is left behind. Say that, what went wrong and what to do, and name what you did create elsewhere, which the next try uses.

> ## Done: <Product name> is ready for /setup
>
> Start Docker, then run this in a terminal:
>
> ```shell
> cd "<path of the workspace>" && mise trust && claude
> ```
>
> Then type this there, to add the parts and create the GitHub repositories:
>
> ```text
> /setup <what they already told you>
> ```

- Leave Docker out without a backend.
- `mise trust` lets the workspace's pinned tool versions load, which a new folder may not do by itself. Leave it out when `mise` is not installed: `/setup` asks for it.
- With an existing repository, the first block starts with the command that clones or moves it into the product folder.
- `/setup` cannot see this conversation, so its line carries what a part's own questions will ask and they already answered, and where a demo they pointed you to is, as in `/setup The backend runs on Railway.` Take nothing they did not say or show you. With nothing to pass on, it is `/setup` alone.
- Never start `/setup` yourself. It needs a new session, since Claude Code loads a project's skills and settings from the folder it starts in.
