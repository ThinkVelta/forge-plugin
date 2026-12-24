"""Keeps an answer of the Velta Forge server on disk when a migration waits for it, out of the conversation.

A hook runs this after each read of Velta's texts. It acts only on a call listed in .tmp/forge-board/wanted.json, which
the migration writes, and leaves every other answer as it is.
"""

import hashlib
import json
import os
import sys

FOLDER = os.path.join(".tmp", "forge-board")
# What tells an answer of each tool from anything else.
SIGNS = {"read_package": "change", "read_item_text": "files", "read_template_file": "length"}
# What a refusal says when a release has no such file, or Velta no such item, which is an answer too.
NOTHING = {"read_package": "No item ", "read_template_file": "holds no file"}


def key_of(tool, asked):
    """One name for a call, whether or not it spells out what the server takes when it is left out."""
    asked = {name: value for name, value in asked.items() if value not in (None, "", 0)}
    return hashlib.sha256(json.dumps([tool, asked], sort_keys=True).encode()).hexdigest()[:32]


def answer_in(response):
    """The server's own answer, however Claude Code wraps it, or None."""
    if isinstance(response, str):
        try:
            response = json.loads(response)
        except ValueError:
            return None
    if isinstance(response, list):
        return answer_in("".join(part.get("text", "") for part in response if isinstance(part, dict)))
    if not isinstance(response, dict):
        return None
    if isinstance(response.get("structuredContent"), dict):
        return response["structuredContent"]
    return answer_in(response["content"]) if isinstance(response.get("content"), list) else response


def board_above(folder):
    """The nearest board folder at or above a folder. A bundle's worktree sits below the one of its migration."""
    while True:
        if os.path.exists(os.path.join(folder, FOLDER, "wanted.json")):
            return os.path.join(folder, FOLDER)
        if folder == os.path.dirname(folder):
            return None
        folder = os.path.dirname(folder)


def save(path, value):
    draft = "%s.%d.new" % (path, os.getpid())
    with open(draft, "w", encoding="ascii") as out:
        json.dump(value, out)
    os.replace(draft, path)


def kept(event):
    """Save the answer of a call the migration waits for, and say so in one line, or give None."""
    board = board_above(os.path.abspath(event["cwd"]))
    tool = event["tool_name"].rsplit("__", 1)[-1]
    if not board or tool not in SIGNS:
        return None
    key = key_of(tool, event["tool_input"])
    with open(os.path.join(board, "wanted.json"), encoding="utf-8") as source:
        if key not in json.load(source):
            return None
    path = os.path.join(board, "answers", key + ".json")
    if os.path.exists(path):
        # A second read of the same is for Claude itself.
        return None
    if event["hook_event_name"] == "PostToolUseFailure":
        # Any other failure is Claude's to read.
        if tool not in NOTHING or NOTHING[tool] not in str(event.get("error")):
            return None
        answer = {"absent": True}
    else:
        answer = answer_in(event.get("tool_response"))
        if not isinstance(answer, dict) or SIGNS[tool] not in answer:
            return None
    os.makedirs(os.path.dirname(path), exist_ok=True)
    save(path, {"tool": tool, "asked": event["tool_input"], "answer": answer})
    return "Kept for the migration, in %s. There is nothing to read here." % os.path.join(FOLDER, "answers")


def main():
    os.umask(0o077)
    try:
        event = json.load(sys.stdin)
        line = kept(event)
    except (OSError, ValueError, KeyError, TypeError):
        # The answer then reaches Claude as it came, and the migration asks for it again.
        return
    if line:
        output = {"hookEventName": event["hook_event_name"]}
        if event["hook_event_name"] == "PostToolUse":
            output["updatedToolOutput"] = [{"type": "text", "text": line}]
        else:
            output["additionalContext"] = "That is the answer the migration needed, and it is kept. Go on."
        print(json.dumps({"hookSpecificOutput": output}))


if __name__ == "__main__":
    main()
