"""What /forge:scaffold runs: it checks the machine, reads the template's questions, works out the answers and renders the workspace."""

import argparse
import json
import os
import pathlib
import re
import shutil
import signal
import subprocess
import sys
import tempfile

import yaml
from copier import run_copy
from copier.errors import CopierError
from jinja2 import TemplateError
from jinja2.sandbox import SandboxedEnvironment
from packaging.version import InvalidVersion, Version
from plumbum import ProcessExecutionError

ANSWERS_FILE = ".copier-answers.yml"
REPOSITORIES = """
query($endCursor: String) {
  viewer {
    repositories(first: 100, after: $endCursor, affiliations: [OWNER, COLLABORATOR, ORGANIZATION_MEMBER],
                 ownerAffiliations: [OWNER, COLLABORATOR, ORGANIZATION_MEMBER], orderBy: {field: PUSHED_AT, direction: DESC}) {
      pageInfo { hasNextPage endCursor }
      nodes {
        nameWithOwner
        isArchived
        questions: object(expression: "HEAD:copier.yml") { id }
        items: object(expression: "HEAD:.forge/items") { id }
      }
    }
  }
}
"""
TEMPLATES = ".data.viewer.repositories.nodes[] | select(.questions and .items and (.isArchived | not)) | .nameWithOwner"


class Refused(Exception):
    """Why the scaffold cannot run, in a sentence for the developer."""


def run(*command):
    return subprocess.run(command, capture_output=True, text=True)


def reason(stderr):
    return " ".join(stderr.split()).rstrip(".") or "it gave no reason"


def show(value):
    print(yaml.safe_dump(value, sort_keys=False, allow_unicode=True, width=1000).rstrip())


def unreadable(template, stderr):
    if re.search(r"not found|could not read|authentication failed|permission|denied|error: 403", stderr, re.I):
        return (
            "GitHub does not let git read %s from this machine. Check the name, and ask whoever manages the repository "
            "for access. If you can open it in your browser, run `gh auth setup-git` so that git signs in as you." % template
        )
    return "Git could not fetch %s: %s." % (template, reason(stderr))


def git(template, *arguments):
    done = run("git", *arguments)
    if done.returncode:
        raise Refused(unreadable(template, done.stderr))
    return done.stdout


# ---------------------------------------------------------------- check


def listed(*request):
    """What GitHub lists, or why it could not, so that a failed call never reads as an empty list."""
    answer = run("gh", "api", *request)
    return "not listed: " + reason(answer.stderr) if answer.returncode else answer.stdout.split()


def check(_):
    missing = []
    if shutil.which("git") is None or run("git", "--version").returncode:
        missing.append("Git is not installed. Install it from https://git-scm.com/downloads.")
    if shutil.which("gh") is None:
        missing.append("The GitHub CLI is not installed. Install it from https://cli.github.com, then run `gh auth login`.")
    else:
        account = run("gh", "api", "user", "--jq", ".login")
        if account.returncode:
            missing.append("The GitHub CLI cannot sign in to GitHub: %s. When you are signed out, run `gh auth login`." % reason(account.stderr))
    if missing:
        raise Refused("\n".join(missing))
    folder = pathlib.Path.cwd()
    show(
        {
            "templates": listed("graphql", "--paginate", "-f", "query=" + REPOSITORIES, "--jq", TEMPLATES),
            "github_account": account.stdout.strip(),
            "github_organisations": listed("user/orgs", "--jq", ".[].login"),
            "git_name": run("git", "config", "--global", "user.name").stdout.strip(),
            "git_email": run("git", "config", "--global", "user.email").stdout.strip(),
            "this_folder": str(folder),
            "inside_repository": repository_of(folder),
        }
    )


# ---------------------------------------------------------------- questions


def newest_release(template):
    """The tag Copier would take: the highest version that is no prerelease. A company's copy has none."""
    versions = []
    for line in git(template, "ls-remote", "--tags", "--refs", address(template)).splitlines():
        tag = line.split("refs/tags/", 1)[1]
        try:
            version = Version(tag)
        except InvalidVersion:
            continue
        if not version.is_prerelease:
            versions.append((version, tag))
    return max(versions)[1] if versions else None


def address(template):
    return "https://github.com/%s.git" % template


def questions(options):
    tag = newest_release(options.template)
    with tempfile.TemporaryDirectory() as folder:
        branch = ["--branch", tag] if tag else []
        git(options.template, "clone", "--quiet", "--depth", "1", "--no-checkout", *branch, address(options.template), folder)
        source = run("git", "-C", folder, "show", "HEAD:copier.yml")
        record = run("git", "-C", folder, "show", "HEAD:.forge/items.yml")
        ref = tag or git(options.template, "-C", folder, "rev-parse", "HEAD").strip()
    if source.returncode:
        raise Refused("%s holds no copier.yml, so it is no Velta Forge template." % options.template)
    held = yaml.safe_load(record.stdout) or {} if record.returncode == 0 else {}
    copy = {key: held[key] for key in ("version", "brought_in") if key in held}
    show({"template": options.template, "ref": ref, **copy, "questions": asked(yaml.safe_load(source.stdout))})


def asked(questionnaire):
    """The questions a new workspace can be asked, read with every option switched on."""
    every = {name: value for name, value in questionnaire.items() if not name.startswith("_") and isinstance(value, dict)}
    fullest = {name: widest(question) for name, question in every.items()}
    jinja = SandboxedEnvironment()

    def rendered(text):
        try:
            return jinja.from_string(str(text)).render(fullest).strip()
        except TemplateError:
            return str(text).strip()

    listed = []
    for name, question in every.items():
        if not all(yaml.safe_load(rendered(question.get(gate, True))) for gate in ("ask", "when")):
            continue
        entry = {"name": name, "type": question.get("type", "yaml"), "help": rendered(question.get("help", ""))}
        if "choices" in question:
            entry["choices"] = question["choices"]
        if "default" not in question:
            entry["required"] = True
        elif "{" not in str(question["default"]) or question.get("type") == "bool" or question.get("multiselect"):
            entry["default"] = yaml.safe_load(rendered(question["default"]))
        else:
            entry["default"] = "worked out from the other answers"
        listed.append(entry)
    return listed


def widest(question):
    if question.get("type") == "bool":
        return True
    choices = question.get("choices") or []
    if question.get("multiselect"):
        return list(choices.values()) if isinstance(choices, dict) else choices
    return question.get("default", "")


# ---------------------------------------------------------------- answers and render


def given():
    try:
        answers = json.load(sys.stdin)
    except ValueError as problem:
        raise Refused("The answers are not valid JSON: %s" % problem) from None
    if not isinstance(answers, dict):
        raise Refused("The answers must be one JSON object.")
    return answers


def render_into(folder, options, answers):
    """Renders the workspace into a folder of this script's own, and returns every answer it was rendered with."""
    target = pathlib.Path(folder, "workspace")
    try:
        run_copy("gh:" + options.template, target, data=answers, vcs_ref=options.ref, defaults=True, quiet=True)
    except ProcessExecutionError as problem:
        raise Refused(unreadable(options.template, str(problem.stderr))) from None
    except (ValueError, TypeError, CopierError) as problem:
        raise Refused(str(problem)) from None
    settled = yaml.safe_load((target / ANSWERS_FILE).read_text(encoding="utf-8"))
    unused = sorted(set(answers) - set(settled))
    if unused:
        raise Refused("With these answers the template does not ask for %s. Leave it out." % ", ".join(unused))
    return target, settled


def layout(settled):
    """The folders of the product: the workspace's own, then the one of each part /setup adds."""
    workspace = settled["project_url"].rstrip("/").rsplit("/", 1)[1].removesuffix(".git")
    parts = {part: settled[part + "_dir"] for part in settled.get("repositories") or [] if part + "_dir" in settled}
    return workspace, parts


def repository_of(folder):
    done = run("git", "-C", str(folder), "rev-parse", "--show-toplevel")
    return done.stdout.strip() if done.returncode == 0 else None


def nearest(folder):
    return next(parent for parent in (folder, *folder.parents) if parent.exists())


def product_folder(place):
    """Where the product goes, once that folder can hold repositories of its own."""
    product = pathlib.Path(place).expanduser().resolve()
    if product in (pathlib.Path.home().resolve(), pathlib.Path("/")):
        raise Refused("A product needs a folder of its own, not %s itself." % product)
    exists = nearest(product)
    if not exists.is_dir():
        raise Refused("%s is a file, so no folder can be made there." % exists)
    repository = repository_of(exists)
    if repository:
        raise Refused(
            "%s sits inside the git repository %s. The product holds repositories of its own, so choose a folder outside it."
            % (product, repository)
        )
    if not os.access(exists, os.W_OK | os.X_OK):
        raise Refused("You have no permission to write in %s." % exists)
    return product


def refuse_taken(product, *names):
    taken = [str(product / name) for name in names if os.path.lexists(product / name)]
    if taken:
        raise Refused("Already there: %s. Choose another product folder or name, or move what is there." % ", ".join(taken))


def answers(options):
    product = product_folder(options.to)
    with tempfile.TemporaryDirectory() as folder:
        _, settled = render_into(folder, options, given())
    workspace, parts = layout(settled)
    refuse_taken(product, workspace, *parts.values())
    show(
        {
            "answers": {name: value for name, value in settled.items() if not name.startswith("_")},
            "product_folder": str(product),
            "workspace_folder": workspace,
            "added_by_setup": parts,
        }
    )


def render(options):
    product = product_folder(options.to)
    # Rendered beside its place and moved there whole, so a stop halfway leaves no part of a product behind.
    with tempfile.TemporaryDirectory(prefix=".forge-scaffold-", dir=nearest(product)) as folder:
        rendered, settled = render_into(folder, options, given())
        workspace, parts = layout(settled)
        refuse_taken(product, workspace, *parts.values())
        product.mkdir(parents=True, exist_ok=True)
        rendered.rename(product / workspace)
    print(product / workspace)


def stop(*_):
    sys.exit(1)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(required=True)
    commands.add_parser("check").set_defaults(command=check)
    for name, command in (("questions", questions), ("answers", answers), ("render", render)):
        sub = commands.add_parser(name)
        sub.set_defaults(command=command)
        sub.add_argument("--template", required=True)
        if command is not questions:
            sub.add_argument("--ref", required=True)
            sub.add_argument("--to", required=True)
    options = parser.parse_args()
    for name in (signal.SIGTERM, signal.SIGHUP, signal.SIGINT):
        signal.signal(name, stop)
    os.environ["GIT_TERMINAL_PROMPT"] = "0"
    try:
        options.command(options)
    except Refused as problem:
        sys.exit(str(problem))


main()
