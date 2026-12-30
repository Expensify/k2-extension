#!/usr/bin/env python3
"""K2 to-do companion: links your AI chats to the to-do list on the K2 dashboard.

Claude Code and Codex hooks and an OpenCode plugin run this script on chat events. It writes those events to a log
that the K2 extension reads from http://127.0.0.1:4767, and starts that local server when it isn't running.

Usage:
  k2_todo.py install          Register the Claude Code and Codex hooks and the OpenCode plugin
  k2_todo.py add URL [--title TEXT] [--session ID] [--status TEXT]
  k2_todo.py show             Print the to-do list as K2 last shared it, with each item's ID
  k2_todo.py reorder < LAYOUT       Lay out the whole list as LAYOUT shows it: show's output with its lines
                                   moved and re-indented
  k2_todo.py serve [--port N]
  k2_todo.py hook [--client codex]   Claude Code or Codex hook; reads the hook JSON on stdin
  k2_todo.py opencode         OpenCode plugin event; reads JSON on stdin
"""

import argparse
import contextlib
import datetime
import fcntl
import html
import json
import os
import re
import shutil
import socket
import subprocess
import sys
import threading
import time
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse

from workday import Workday

STATE_DIR = Path(os.environ.get("K2_TODO_DIR", Path.home() / ".k2-todo"))
PORT = int(os.environ.get("K2_TODO_PORT", "4767"))
MAX_EVENTS = 1000
CLAUDE_DIR = Path(os.environ.get("CLAUDE_CONFIG_DIR", Path.home() / ".claude"))
CODEX_DIR = Path(os.environ.get("CODEX_HOME", Path.home() / ".codex"))

# Where the Claude desktop app keeps the Claude Code chats it runs, as <account>/<org>/local_<id>.json
CLAUDE_DESKTOP_SESSIONS = Path.home() / "Library" / "Application Support" / "Claude" / "claude-code-sessions"

# K2 asks the user to update the companion when this is lower than the version it needs
VERSION = 54
RECENT_CHAT_DAYS = 7
MAX_RECENT_CHATS = 20

# The most open tasks offered when matching a chat that has no link to one of them
MAX_MATCH_TASKS = 60

# A subagent stops counting as running after this long, in case its stop event never came, such as after a crash
MAX_SUBAGENT_HOURS = 3

GITHUB = re.compile(r"https://github\.com/([\w.-]+)/([\w.-]+)/(pull|issues)/(\d+)[^\s<>\"')\]]*", re.I)
HEADING = re.compile(r"#{1,6}\s")
SLACK = re.compile(r"https://[\w.-]+\.slack\.com/archives/([A-Z0-9]+)/p(\d{16})[^\s<>\"')\]]*", re.I)
WORKDAY = None
WORKDAY_INIT_LOCK = threading.Lock()
VM_QUEUE_WAKE = threading.Event()


def get_workday():
    global WORKDAY
    with WORKDAY_INIT_LOCK:
        if WORKDAY is None or WORKDAY.state_dir != STATE_DIR:
            WORKDAY = Workday(STATE_DIR)
        return WORKDAY


def now_iso():
    return datetime.datetime.now().isoformat(timespec="microseconds")


@contextlib.contextmanager
def locked():
    STATE_DIR.mkdir(parents=True, exist_ok=True)
    with open(STATE_DIR / "lock", "w") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        yield


def read_lines():
    try:
        return [json.loads(line) for line in (STATE_DIR / "events.jsonl").read_text().splitlines() if line.strip()]
    except FileNotFoundError:
        return []


def append_event(event):
    """Adds an event to the log with the next sequence number, keeping the newest MAX_EVENTS."""
    with locked():
        events = read_lines()
        event = {**event, "seq": (events[-1]["seq"] if events else 0) + 1}
        events.append(event)
        path = STATE_DIR / "events.jsonl"
        if len(events) > 2 * MAX_EVENTS:
            temporary = path.with_suffix(".tmp")
            temporary.write_text("".join(json.dumps(e) + "\n" for e in events[-MAX_EVENTS:]))
            os.replace(temporary, path)
        else:
            with open(path, "a") as log:
                log.write(json.dumps(event) + "\n")
    return event


def read_events(after):
    events = read_lines()
    return [event for event in events if event["seq"] > after], (events[-1]["seq"] if events else 0)


def load_json(path, default):
    try:
        return json.loads(path.read_text())
    except (FileNotFoundError, ValueError):
        return default


def write_json(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_suffix(".tmp")
    temporary.write_text(json.dumps(value, indent=1, ensure_ascii=False))
    os.replace(temporary, path)


def session_path(session):
    return STATE_DIR / "sessions" / (re.sub(r"[^\w.-]", "_", session) + ".json")


def link_key(url):
    match = GITHUB.match(url)
    if match:
        return ("github", match[1].lower(), match[2].lower(), match[4])
    match = SLACK.match(url)
    if match:
        return ("slack", match[1].upper(), match[2])
    return ("url", url.split("#")[0].rstrip("/"))


def first_work_link(text):
    """The GitHub issue/PR or Slack message a chat is about, from its first prompt."""
    # IDE context (open file, selection) is not what the chat is about.
    text = re.sub(r"<(ide_[a-z_]+)\b[^>]*>.*?</\1>", "", text, flags=re.S)
    matches = sorted([*GITHUB.finditer(text), *SLACK.finditer(text)], key=lambda m: m.start())
    # A pasted to-do list or digest names many items, so it isn't a chat about one of them.
    if not matches or len({link_key(m[0]) for m in matches}) > 3:
        return None
    return matches[0][0]


def plain_text(fragment):
    return html.unescape(re.sub(r"<[^>]+>", "", fragment)).strip()


def chat_context(session):
    """The plain text of the chat's task and of its status sub-item, from the list K2 last shared."""
    items = load_json(STATE_DIR / "list.json", {}).get("items", [])
    for index, item in enumerate(items):
        if not any(chat.get("session") == session for chat in item.get("chats", [])):
            continue
        if not item.get("auto"):
            return plain_text(item["html"]), None
        parent = next((items[i] for i in range(index - 1, -1, -1) if items[i]["indent"] < item["indent"]), None)
        return (plain_text(parent["html"]) if parent else None), plain_text(item["html"])
    state = load_json(session_path(session), {})
    return state.get("task"), state.get("status")


def is_linked(session):
    return load_json(session_path(session), {}).get("linked") or chat_context(session) != (None, None)


def open_tasks():
    """The unchecked tasks and notes on the list K2 last shared, as (id, text), for matching a chat without a link.
    Section headings, status sub-items, and anything in a checked task's block are left out."""
    tasks = []
    is_in_done_block = False
    for item in load_json(STATE_DIR / "list.json", {}).get("items", []):
        if item["indent"] == 0:
            is_in_done_block = bool(item.get("done"))
        text = plain_text(item["html"])
        if text and not is_in_done_block and not item.get("done") and not item.get("auto") and not HEADING.match(text):
            tasks.append((item["id"], text))
    return tasks[:MAX_MATCH_TASKS]


STATUS_INSTRUCTIONS = """You write the one-line status a person keeps under a task on their to-do list. It says what their AI coding agent is doing for them in one chat, based on their latest message to that agent.

Write 2 to 8 words, starting lowercase with a present participle, with no trailing period and without "AI is" or "Claude is". Name the concrete action. Examples:
- running the manual tests
- addressing a comment from Ionatan
- generating a PR review walkthrough
- drafting a reply to Greg
- fixing the failing Jest test

Set keep to true and status to "" when there is a current status and the message does not change what the agent is working on, such as a short go-ahead, thanks, or a slash command with no request.

When asked for a title, also write the to-do item for the linked task: a verb and the task in a few words, naming the person for a Slack ask, e.g. "Help Greg with the tag picker not saving". Otherwise set title to "".

When the request lists open tasks, set task to the number of the task the message starts work on. Only pick one when the message clearly names the same work, e.g. "/gh-notification-triage" starts "Check GH notifications". Otherwise set task to 0."""


def summarize_prompt(prompt, task, previous, wants_title, tasks=()):
    """Asks Haiku for the chat's new status line, a task title when linking a new task, and which of `tasks`, the
    open (id, text) tasks, the chat is about. Returns (status or None to keep the current one, title or None,
    matching task ID or None). Needs the claude CLI."""
    prompt = clean_prompt(prompt)
    claude = shutil.which("claude")
    if not prompt or not claude:
        return None, None, None
    request = (
        f"Task on the to-do list: {task or 'not added yet'}\n"
        f"Current status: {previous or 'none'}\n"
        f"Title wanted: {'yes' if wants_title else 'no'}\n\n"
        f"The person's latest message to the agent:\n<message>\n{prompt[:4000]}\n</message>"
    )
    if tasks:
        request += "\n\nOpen tasks:\n" + "\n".join(f"{number}. {text}" for number, (_, text) in enumerate(tasks, 1))
    schema = {
        "type": "object",
        "properties": {"status": {"type": "string"}, "keep": {"type": "boolean"}, "title": {"type": "string"},
                       "task": {"type": "integer"}},
        "required": ["status", "keep", "title", "task"],
    }
    try:
        result = subprocess.run(
            [claude, "-p", request, "--system-prompt", STATUS_INSTRUCTIONS, "--model", "haiku", "--tools", "",
             "--setting-sources", "", "--no-session-persistence", "--disable-slash-commands",
             "--json-schema", json.dumps(schema), "--output-format", "json"],
            capture_output=True, text=True, timeout=90, cwd=os.environ.get("TMPDIR", "/tmp"),
            # Keeps this summary chat from running the hooks again.
            env={**os.environ, "K2_TODO_CHILD": "1"},
        )
        output = json.loads(result.stdout).get("structured_output") or {}
    except (OSError, ValueError, subprocess.TimeoutExpired):
        return None, None, None
    clean = lambda text: re.sub(r"\s+", " ", text or "").strip().rstrip(".")[:120] or None
    status = None if output.get("keep") else clean(output.get("status"))
    number = output.get("task")
    task_id = tasks[number - 1][0] if isinstance(number, int) and 0 < number <= len(tasks) else None
    return status, clean(output.get("title")) if wants_title else None, task_id


def github_title(url):
    match = GITHUB.match(url)
    if not match or not shutil.which("gh"):
        return None
    try:
        result = subprocess.run(
            ["gh", "api", f"repos/{match[1]}/{match[2]}/issues/{match[4]}", "--jq", ".title"],
            capture_output=True, text=True, timeout=20,
        )
        return result.stdout.strip() if result.returncode == 0 and result.stdout.strip() else None
    except (OSError, subprocess.TimeoutExpired):
        return None


def update_session(session, **fields):
    with locked():
        state = load_json(session_path(session), {})
        state.update(fields)
        write_json(session_path(session), state)
    return state


def link_chat(url, title, session, client, cwd, status=None, status_at=None, item_id=None):
    """Adds the link to the top of the K2 list, with the chat linked on it when there is a session. With item_id,
    links the chat on that task instead, and title is the task's text."""
    now = datetime.datetime.now()
    event = {"type": "link", "itemID": item_id} if item_id else {"type": "link", "url": url, "title": title}
    if session:
        event.update({"session": session, "client": client, "cwd": cwd, "time": f"{now:%H:%M}"})
        if status:
            event.update({"status": status, "statusAt": status_at or now_iso()})
        saved = update_session(session, linked=True, seen=True, task=title, status=status, client=client, cwd=cwd)
        event.update(chat_fields(saved))
    append_event(event)


def chat_fields(state):
    """What K2 needs on a chat's chip besides its state: how many subagents it has running, and the desktop app's
    ID for the chat, which K2 links to."""
    fields = {"subagents": len(running_subagents(state)), "appSession": state.get("appSession")}
    return {key: value for key, value in fields.items() if value}


def set_state(session, state, at=None):
    at = at or now_iso()
    saved = update_session(session, state=state, stateAt=at)
    event = {"type": "state", "session": session, "state": state, "stateAt": at}
    if saved.get("appSession"):
        event["appSession"] = saved["appSession"]
    append_event(event)


def running_subagents(state):
    """The chat's running subagents, as {agent ID: when it started}."""
    cutoff = (datetime.datetime.now() - datetime.timedelta(hours=MAX_SUBAGENT_HOURS)).isoformat(timespec="microseconds")
    return {agent: started for agent, started in state.get("subagents", {}).items() if started > cutoff}


def update_subagents(session, agent, is_start):
    """Records that a chat started or finished a subagent, or with no agent, that all of them ended."""
    with locked():
        state = load_json(session_path(session), {})
        agents = running_subagents(state)
        if not agent:
            agents.clear()
        elif is_start:
            agents[agent] = now_iso()
        else:
            agents.pop(agent, None)
        if agents == state.get("subagents", {}):
            return
        state["subagents"] = agents
        write_json(session_path(session), state)
    if is_linked(session):
        ensure_server()
        append_event({"type": "subagents", "session": session, "subagents": len(agents)})


def desktop_session(session):
    """The Claude desktop app's ID for a Claude Code chat it runs, which its links use, like local_96be4341-…"""
    for path in CLAUDE_DESKTOP_SESSIONS.glob("*/*/local_*.json"):
        with contextlib.suppress(OSError):
            if session in path.read_text() and load_json(path, {}).get("cliSessionId") == session:
                return path.stem
    return None


def clean_prompt(prompt):
    """The prompt's own text on one line, without IDE context, reminders, or pasted text."""
    prompt = re.sub(r"<(ide_[a-z_]+|system-reminder)\b[^>]*>.*?</\1>", "", prompt, flags=re.S)
    prompt = re.sub(r"<pasted_content\b[^>]*>.*?</pasted_content\b[^>]*>", "[pasted text]", prompt, flags=re.S)
    return re.sub(r"\s+", " ", prompt).strip()


def claude_chat_title(session, transcript):
    """The chat's name in Claude Code: the latest one the user gave it, or else the one Claude Code generated."""
    path = Path(transcript) if transcript else next(CLAUDE_DIR.glob(f"projects/*/{session}.jsonl"), None)
    titles = {}
    try:
        with open(path) as lines:
            for line in lines:
                if '"custom-title"' not in line and '"ai-title"' not in line:
                    continue
                with contextlib.suppress(ValueError):
                    entry = json.loads(line)
                    titles[entry.get("type")] = entry.get("customTitle") or entry.get("aiTitle") or titles.get(entry.get("type"))
    except (OSError, TypeError):
        return None
    return titles.get("custom-title") or titles.get("ai-title")


def codex_chat_title(session):
    """The chat's latest name in Codex, which Codex or the user gave it."""
    title = None
    with contextlib.suppress(OSError):
        for line in (CODEX_DIR / "session_index.jsonl").read_text().splitlines():
            if session in line:
                with contextlib.suppress(ValueError):
                    title = json.loads(line).get("thread_name") or title
    return title


def recent_chats():
    """The chats seen in the last few days, newest first, for picking one to link to a task in K2."""
    paths = sorted((STATE_DIR / "sessions").glob("*.json"), key=lambda path: path.stat().st_mtime, reverse=True)
    cutoff = time.time() - RECENT_CHAT_DAYS * 86400
    chats = []
    for path in paths:
        if len(chats) == MAX_RECENT_CHATS or path.stat().st_mtime < cutoff:
            break
        state = load_json(path, {})
        session = state.get("id") or path.stem
        if not state.get("client"):
            continue
        title = state.get("title")
        if not title and state["client"] in ("vscode", "claude", "desktop"):
            title = claude_chat_title(session, state.get("transcript"))
        elif not title and state["client"] == "codex":
            title = codex_chat_title(session)
        prompt = state.get("firstPrompt") or ""
        chats.append({
            "session": session,
            "client": state["client"],
            "cwd": state.get("cwd"),
            "title": title or (prompt[:80] + "…" if len(prompt) > 80 else prompt) or None,
            "state": state.get("state"),
            "stateAt": state.get("stateAt"),
            **chat_fields(state),
            "lastActive": datetime.datetime.fromtimestamp(path.stat().st_mtime).isoformat(timespec="seconds"),
        })
    return chats


def ensure_server():
    """Starts the local server for K2 unless one is already running."""
    with contextlib.suppress(OSError), socket.create_connection(("127.0.0.1", PORT), timeout=0.2):
        return
    STATE_DIR.mkdir(parents=True, exist_ok=True)
    log = open(STATE_DIR / "server.log", "a")
    subprocess.Popen([sys.executable, str(Path(__file__).resolve()), "serve"], stdin=subprocess.DEVNULL,
                     stdout=log, stderr=log, start_new_session=True)


def handle_state(session, state, is_idle_notice=False):
    """Records that a linked chat is working, ready for review, or waiting on the user."""
    if not is_linked(session):
        return
    saved = load_json(session_path(session), {})
    # The idle notice only ends a "working" that no other event ended, such as after the user pressed Esc.
    if is_idle_notice and saved.get("state") != "working":
        return
    # A chat with subagents still running isn't ready: it goes on when they report back.
    if state == "ready" and running_subagents(saved):
        if saved.get("state") == "working":
            return
        state = "working"
    ensure_server()
    set_state(session, state)


def handle_prompt(session, client, cwd, prompt, in_background=True, transcript=None):
    """Links a chat to the first work link it is given, and keeps its status sub-item current."""
    prompt_at = now_iso()
    state = load_json(session_path(session), {})
    linked = is_linked(session)
    if linked:
        ensure_server()
        set_state(session, "working", prompt_at)

    # Once a chat is on a task, links in later prompts are usually examples or side references, so it stays there.
    url = None if linked else first_work_link(prompt)

    # A chat without a link may still start a task on the list, like "/gh-notification-triage" for "Check GH
    # notifications". Only its first prompt is matched, so a chat about something else doesn't ask on every prompt.
    tasks = open_tasks() if not linked and not url and not state.get("firstPrompt") else []
    update_session(session, id=session, seen=True, client=client, cwd=cwd,
                   firstPrompt=state.get("firstPrompt") or clean_prompt(prompt)[:200] or None,
                   **({"transcript": transcript} if transcript else {}))
    if client == "codex" and os.environ.get("K2_WORKDAY_RUN") and url:
        ensure_server()
        link_chat(url, os.environ.get("K2_WORKDAY_TITLE") or None, session, client, cwd,
                  "investigating BugBot issue", prompt_at)
        set_state(session, "working", prompt_at)
        return
    if not url and not linked and not tasks:
        return

    # Summarizing takes seconds, so finish after the hook returns to keep from delaying the prompt.
    if in_background and os.fork():
        return
    if in_background:
        os.setsid()
        log = open(STATE_DIR / "hook.log", "a")
        os.dup2(os.open(os.devnull, os.O_RDONLY), 0)
        os.dup2(log.fileno(), 1)
        os.dup2(log.fileno(), 2)
    try:
        status, title, task_id = summarize_prompt(prompt, *chat_context(session), wants_title=bool(url), tasks=tasks)
        print(f"{prompt_at[:16].replace('T', ' ')} {client} {session} {url or task_id or 'status'}: {status or '(kept)'}",
              flush=True)
        if url or task_id:
            ensure_server()
            if url:
                link_chat(url, github_title(url) or title, session, client, cwd, status, prompt_at)
            else:
                link_chat(None, dict(tasks)[task_id], session, client, cwd, status, prompt_at, item_id=task_id)
            # A short turn may already have ended, and then this older time leaves "ready" alone.
            set_state(session, "working", prompt_at)
        elif status and linked:
            update_session(session, status=status)
            append_event({"type": "status", "session": session, "status": status, "statusAt": prompt_at})
    except (OSError, ValueError, KeyError) as error:
        print(f"  failed: {error}", flush=True)
    if in_background:
        os._exit(0)


CLAUDE_STATES = {
    "Stop": "ready",
    "StopFailure": "ready",
    "SessionEnd": "ready",
    # Codex sends this when the user stops a turn
    "Interrupt": "ready",
    # Codex asks for permission with this event instead of a notification
    "PermissionRequest": "needs_input",
}

CLAUDE_CLIENTS = {"claude-vscode": "vscode", "claude-desktop": "desktop"}


def claude_hook(data, is_codex=False):
    """Handles a Claude Code hook, or a Codex one, which sends the same JSON."""
    if os.environ.get("K2_TODO_CHILD") or os.environ.get("CI"):
        return
    entrypoint = os.environ.get("CLAUDE_CODE_ENTRYPOINT", "")
    # Headless runs, such as `claude -p` scripts, aren't chats the user follows.
    if not is_codex and entrypoint.startswith("sdk"):
        return
    session = data.get("session_id", "")
    if not session:
        return
    client = "codex" if is_codex else CLAUDE_CLIENTS.get(entrypoint, "claude")
    if client == "desktop" and not load_json(session_path(session), {}).get("appSession"):
        app_session = desktop_session(session)
        if app_session:
            update_session(session, appSession=app_session)

    event = data.get("hook_event_name") or "UserPromptSubmit"
    if event in ("SubagentStart", "SubagentStop"):
        update_subagents(session, data.get("agent_id"), event == "SubagentStart")
        return
    if event == "UserPromptSubmit":
        # Codex also sends the prompts its subagents get, which aren't the user's.
        if not data.get("agent_id"):
            handle_prompt(session, client, data.get("cwd") or os.getcwd(), data.get("prompt", ""),
                          transcript=data.get("transcript_path"))
        return

    notification = data.get("notification_type")
    asks = data.get("tool_name") == "AskUserQuestion"
    if event == "SessionEnd":
        update_subagents(session, None, False)
    if event in CLAUDE_STATES:
        handle_state(session, CLAUDE_STATES[event])
    elif notification == "idle_prompt":
        handle_state(session, "ready", is_idle_notice=True)
    elif notification in ("permission_prompt", "elicitation_dialog") or (event == "PreToolUse" and asks):
        handle_state(session, "needs_input")
    elif event == "PostToolUse" and asks:
        handle_state(session, "working")


def opencode_event(data):
    session = data.get("session", "")
    if not session.startswith("ses_"):
        return
    if data.get("kind") == "prompt":
        handle_prompt(session, "opencode", data.get("cwd") or os.getcwd(), data.get("prompt", ""))
    elif data.get("kind") == "title" and data.get("title"):
        update_session(session, id=session, client="opencode", cwd=data.get("cwd"), title=data["title"])
    elif data.get("state") in ("working", "ready", "needs_input"):
        handle_state(session, data["state"])


def _pr_read_query(query, variables):
    """Only fixed read-only queries defined below are sent to github.com."""
    gh = shutil.which("gh") or shutil.which("gh", path="/opt/homebrew/bin:/usr/local/bin")
    if not gh:
        raise ValueError("The local companion could not find GitHub CLI.")
    try:
        result = subprocess.run(
            [gh, "api", "--hostname", "github.com", "graphql", "--input", "-"],
            input=json.dumps({"query": query, "variables": variables}), capture_output=True,
            text=True, timeout=25, env={**os.environ, "GH_PROMPT_DISABLED": "1"},
        )
        payload = json.loads(result.stdout)
    except (OSError, subprocess.TimeoutExpired, ValueError):
        raise ValueError("Local GitHub evidence was unavailable. Check gh authentication and connectivity.")
    if not isinstance(payload, dict) or not isinstance(payload.get("data"), dict):
        raise ValueError("Local GitHub could not read this evidence. Check repository access and try again.")
    return payload["data"], payload.get("errors", [])


def read_pr_evidence(url):
    match = re.fullmatch(r"https://github\.com/Expensify/([A-Za-z0-9][\w.-]{0,99})/pull/([1-9]\d{0,8})", url or "", re.ASCII)
    if not match:
        raise ValueError("Choose an Expensify pull request from the inventory.")
    data, errors = _pr_read_query("""query($repo: String!, $number: Int!) {
      repository(owner:"Expensify", name:$repo) { pullRequest(number:$number) {
        url title viewerDidAuthor labels(first:100){nodes{name} pageInfo{hasNextPage}} state isDraft headRefOid mergeable reviewDecision
        reviewRequests(first:50) {pageInfo{hasNextPage} nodes{requestedReviewer{... on User{login} ... on Team{slug}}}}
        reviewThreads(first:100) {pageInfo{hasNextPage} nodes{isResolved}}
        commits(last:1) {nodes{commit{oid statusCheckRollup{state contexts(first:75) {
          pageInfo{hasNextPage} nodes{
            ... on CheckRun{name status conclusion}
            ... on StatusContext{context state}
          }
        }}}}}
      }}
    }""", {"repo": match[1], "number": int(match[2])})
    pr = (data.get("repository") or {}).get("pullRequest")
    if not pr or not pr.get("headRefOid") or pr["url"].lower() != url.lower():
        raise ValueError("The pull request is unavailable to local GitHub.")
    def denied(field):
        return any(not e.get("path") or field in e["path"] for e in errors)
    requests = pr.get("reviewRequests") if not denied("reviewRequests") else None
    people = []
    if requests:
        for row in requests["nodes"]:
            reviewer = row.get("requestedReviewer") or {}
            if reviewer.get("login"):
                people.append({"name": reviewer["login"], "role": "unverified"})
            elif reviewer.get("slug"):
                people.append({"name": reviewer["slug"], "role": "team"})
            else:
                people.append({"name": "Unidentified reviewer", "role": "unverified"})
    # Look up only the requested individuals. A failed team lookup leaves the role unknown.
    individuals = [p for p in people if p["role"] == "unverified" and p["name"] != "Unidentified reviewer"][:10]
    if individuals:
        declarations = ", ".join(f"$u{i}: String!" for i in range(len(individuals)))
        fields = " ".join(f"u{i}:members(first:10,query:$u{i}){{nodes{{login}}}}" for i in range(len(individuals)))
        teams = {"internal": "engineering", "contributor": "contributor-plus", "backend": "backend-contributors"}
        selections = " ".join(f'{key}:team(slug:"{slug}"){{{fields}}}' for key, slug in teams.items())
        try:
            memberships, _ = _pr_read_query(f'query({declarations}){{organization(login:"Expensify"){{{selections}}}}}',
                                            {f"u{i}": p["name"] for i, p in enumerate(individuals)})
        except ValueError:
            memberships = {}
        for i, person in enumerate(individuals):
            for role, team in (memberships.get("organization") or {}).items():
                members = ((team or {}).get(f"u{i}") or {}).get("nodes") or []
                if any(m["login"].lower() == person["name"].lower() for m in members):
                    person["role"] = teams[role]
                    break
    threads = pr.get("reviewThreads") if not denied("reviewThreads") else None
    commits = ((pr.get("commits") or {}).get("nodes") or [])
    commit = commits[0]["commit"] if commits else {}
    known_ci = commit.get("oid") == pr["headRefOid"] and not denied("commits")
    rollup = (commit.get("statusCheckRollup") or {}) if known_ci else {}
    contexts = rollup.get("contexts") or {}
    checks = []
    for check in contexts.get("nodes", []):
        if check and ("name" in check or "context" in check):
            checks.append({"name": check.get("name") or check.get("context"),
                           "state": check.get("conclusion") or check.get("status") or check.get("state")})
    labels = pr.get("labels")
    held = None if not labels or denied("labels") or labels["pageInfo"]["hasNextPage"] else any(
        label["name"].lower() in ("hold","on hold") for label in labels["nodes"])
    if re.search(r"\[hold\b", pr.get("title",""),re.I):
        held = True
    return {"title": pr.get("title",""), "mine":pr.get("viewerDidAuthor"), "held":held,
            "url": pr["url"], "head": pr["headRefOid"], "checked_at": datetime.datetime.now(datetime.timezone.utc).isoformat(),
            "state": pr["state"], "draft": pr["isDraft"], "mergeable": pr.get("mergeable"), "review": pr.get("reviewDecision"),
            "reviewers": people if requests else None, "more_reviewers": bool(requests and requests["pageInfo"]["hasNextPage"]),
            "unresolved": sum(not t["isResolved"] for t in threads["nodes"]) if threads else None,
            "more_threads": bool(threads and threads["pageInfo"]["hasNextPage"]),
            "ci": rollup.get("state") or ("NO_CHECKS" if known_ci else "UNAVAILABLE"),
            "checks": checks, "more_checks": bool((contexts.get("pageInfo") or {}).get("hasNextPage"))}


def read_vm_pr_evidence(url, issue_url):
    evidence = read_pr_evidence(url)
    if issue_url:
        match = re.fullmatch(r"https://github\.com/Expensify/([A-Za-z0-9][\w.-]{0,99})/issues/([1-9]\d{0,8})", issue_url, re.ASCII)
        if not match:
            raise ValueError("The linked issue is outside the supported PR verification scope.")
        data, errors = _pr_read_query("""query($repo:String!, $number:Int!) {
            repository(owner:"Expensify",name:$repo) {issue(number:$number) {
              url state title labels(first:100){nodes{name} pageInfo{hasNextPage}}
            }}}""", {"repo": match[1], "number": int(match[2])})
        issue = (data.get("repository") or {}).get("issue") or {}
        evidence["issue_title"] = issue.get("title")
        labels = issue.get("labels") or {}
        evidence["issue_eligible"] = bool(not errors and issue.get("url", "").lower() == issue_url.lower()
            and issue.get("state") == "OPEN" and isinstance(issue.get("title"), str)
            and not re.search(r"\[hold\b", issue["title"], re.I)
            and labels.get("pageInfo", {}).get("hasNextPage") is False and
            all(label["name"].lower() not in ("hold", "on hold") for label in labels["nodes"]))
    return evidence


class Handler(BaseHTTPRequestHandler):
    def allowed(self):
        # Rejects DNS-rebinding requests from sites that resolve to 127.0.0.1. Web pages can't send the custom
        # header without a CORS preflight, which this server never approves.
        host = self.headers.get("Host", "").split(":")[0]
        return host in ("127.0.0.1", "localhost") and self.headers.get("X-K2-Todo") == "1"

    def reply(self, status, body):
        payload = json.dumps(body, ensure_ascii=False).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)

    def do_GET(self):
        if not self.allowed():
            return self.reply(403, {"error": "forbidden"})
        url = urlparse(self.path)
        if url.path == "/api/workday/vm-queue/health":
            import workday_vm_controller
            return self.reply(200, workday_vm_controller.health())
        if url.path == "/api/workday/pr-steps":
            return self.reply(200,get_workday().pr_steps())
        if url.path == "/api/workday/coverage":
            return self.reply(200, get_workday().coverage())
        if url.path == "/api/workday/status":
            return self.reply(200, get_workday().status())
        if url.path == "/api/workday/budget":
            return self.reply(200, get_workday().budget())
        if url.path == "/api/workday/daily-review":
            return self.reply(200, get_workday().daily_review())
        if url.path == "/api/workday/decisions":
            return self.reply(200, get_workday().decisions())
        if url.path == "/api/workday/qa/fixtures":
            return self.reply(200, get_workday().qa_fixtures())
        if url.path in ("/api/workday/history", "/api/workday/issue"):
            query = parse_qs(url.query)
            try:
                offset = int((query.get("offset") or ["0"])[0])
                if url.path == "/api/workday/history":
                    result = get_workday().history((query.get("search") or [""])[0], offset)
                else:
                    result = get_workday().issue((query.get("url") or [""])[0], offset)
                return self.reply(200, result)
            except (TypeError, ValueError) as error:
                return self.reply(400, {"error": str(error)})
        if url.path == "/api/chats":
            return self.reply(200, {"chats": recent_chats(), "version": VERSION})
        if url.path != "/api/events":
            return self.reply(404, {"error": "not found"})
        try:
            after = int((parse_qs(url.query).get("after") or ["0"])[0] or 0)
        except ValueError:
            return self.reply(400, {"error": "after must be a number"})
        events, latest = read_events(after)
        return self.reply(200, {"events": events, "latest": latest, "version": VERSION})

    def do_POST(self):
        if not self.allowed():
            return self.reply(403, {"error": "forbidden"})
        if self.path in ("/api/workday/vm-queue/pause", "/api/workday/vm-queue/result", "/api/workday/vm-queue/retest",
                        "/api/workday/vm-queue/register-fixture"):
            try:
                length = int(self.headers.get("Content-Length", 0))
                if not 0 < length <= 8192:
                    raise ValueError("Invalid VM queue request size.")
                body = json.loads(self.rfile.read(length))
                if not isinstance(body, dict):
                    raise ValueError("Invalid VM queue request.")
                workday = get_workday()
                if self.path.endswith("/pause"):
                    result = workday.set_vm_queue_paused(body.get("paused"))
                elif self.path.endswith("/register-fixture"):
                    result = workday.register_vm_fixture(body)
                elif self.path.endswith("/retest"):
                    result = workday.queue_vm_retest(body)
                else:
                    result = workday.record_vm_result(body)
                VM_QUEUE_WAKE.set()
                return self.reply(200, result)
            except (ValueError, TypeError) as error:
                return self.reply(400, {"error": str(error)})
        if self.path in ("/api/workday/pr-step/save","/api/workday/pr-step/verify","/api/workday/pr-step/start"):
            try:
                length = int(self.headers.get("Content-Length",0))
                if not 0 < length <= 16000:
                    raise ValueError("Invalid PR step request size.")
                body = json.loads(self.rfile.read(length))
                if not isinstance(body,dict) or not all(isinstance(body.get(k),str) for k in ("url","head")):
                    raise ValueError("Choose a PR revision.")
                workday = get_workday()
                if self.path.endswith("/save"):
                    result = workday.save_pr_step(body["url"],body["head"],body.get("step"),body.get("issue_url"))
                elif self.path.endswith("/verify"):
                    result = workday.verify_pr_step(body["url"],body["head"],read_pr_evidence)
                else:
                    result = workday.start_pr_step(body["url"],body["head"],read_pr_evidence)
                return self.reply(200,result)
            except (TypeError,ValueError) as error:
                return self.reply(400,{"error":str(error)})
        if self.path == "/api/workday/pr-evidence":
            try:
                length = int(self.headers.get("Content-Length", 0))
                if not 0 < length <= 512:
                    raise ValueError("Invalid PR evidence request size.")
                body = json.loads(self.rfile.read(length))
                if not isinstance(body, dict) or not isinstance(body.get("url"), str):
                    raise ValueError("A PR URL is required.")
                return self.reply(200, {"evidence": read_pr_evidence(body["url"])})
            except (TypeError, ValueError) as error:
                return self.reply(400, {"error": str(error)})
        if self.path in ("/api/workday/coverage", "/api/workday/handoff", "/api/workday/overdue-context"):
            try:
                size = int(self.headers.get("Content-Length", 0))
                if not 0 < size <= 2000000:
                    raise ValueError("Invalid request size")
                body = json.loads(self.rfile.read(size))
                if self.path.endswith("/overdue-context"):
                    return self.reply(200, get_workday().overdue_context(body["issues"]))
                if self.path.endswith("/coverage"):
                    return self.reply(200, get_workday().coverage(body["queue"]))
                return self.reply(200, get_workday().handoff(body["issue_url"], body.get("owner", ""),
                                  body.get("reason", ""), body.get("follow_up", ""), body.get("undo", False)))
            except (KeyError, TypeError, ValueError) as error:
                return self.reply(400, {"error": str(error)})
        if self.path == "/api/workday/notes":
            try:
                length = int(self.headers.get("Content-Length", 0))
                if length < 1 or length > 10000:
                    raise ValueError("Invalid note request size")
                body = json.loads(self.rfile.read(length))
                return self.reply(200, get_workday().add_issue_note(body["issue_url"], body["body"]))
            except (KeyError, ValueError, TypeError) as error:
                return self.reply(400, {"error": str(error)})
        if self.path == "/api/workday/notes/share":
            try:
                length = int(self.headers.get("Content-Length", 0))
                if length < 1 or length > 10000:
                    raise ValueError("Invalid note sharing request size")
                body = json.loads(self.rfile.read(length))
                return self.reply(200, get_workday().share_issue_note(body["issue_url"], body["note_id"], body["shared"]))
            except (KeyError, ValueError, TypeError) as error:
                return self.reply(400, {"error": str(error)})
        if self.path == "/api/shutdown":
            if WORKDAY is not None:
                WORKDAY.shutdown()
            self.reply(200, {"ok": True})
            threading.Thread(target=self.server.shutdown, daemon=True).start()
            return None
        if self.path == "/api/workday/pause":
            return self.reply(200, get_workday().pause())
        if self.path == "/api/workday/pause-now":
            try:
                return self.reply(200, get_workday().pause_now())
            except ValueError as error:
                return self.reply(400, {"error": str(error)})
        if self.path == "/api/workday/dispatch/stop":
            try:
                body = json.loads(self.rfile.read(int(self.headers.get("Content-Length", 0))))
                return self.reply(200, get_workday().stop_dispatch(body["dispatch_id"], body["expected_run_id"],
                                                                 body.get("reason", "Stopped after a queue refresh error")))
            except (KeyError, ValueError, TypeError) as error:
                return self.reply(400, {"error": str(error)})
        if self.path == "/api/workday/start":
            try:
                body = json.loads(self.rfile.read(int(self.headers.get("Content-Length", 0))))
                return self.reply(200, get_workday().start(body["queue"], body.get("repository"), body.get("all_issue_types", False),
                                                         body.get("requested_issue_url"), body.get("automatic_after_run_id"), body.get("dispatch", False), body.get("dispatch_scope", "four"), body.get("followup_id")))
            except (KeyError, ValueError, TypeError) as error:
                return self.reply(400, {"error": str(error)})
        if self.path == "/api/workday/next":
            try:
                body = json.loads(self.rfile.read(int(self.headers.get("Content-Length", 0))))
                return self.reply(200, get_workday().next_issue(body["queue"], body.get("all_issue_types", False), body.get("allow_empty", False)))
            except (KeyError, ValueError, TypeError) as error:
                return self.reply(400, {"error": str(error)})
        if self.path == "/api/workday/continue-source":
            try:
                body = json.loads(self.rfile.read(int(self.headers.get("Content-Length", 0))))
                return self.reply(200, get_workday().continue_source(body["run_id"], body["issue"]))
            except (KeyError, ValueError, TypeError) as error:
                return self.reply(400, {"error": str(error)})
        if self.path == "/api/workday/recheck-comments":
            try:
                body = json.loads(self.rfile.read(int(self.headers.get("Content-Length", 0))))
                return self.reply(200, get_workday().recheck_comments(body["run_id"], body["issue"]))
            except (KeyError, ValueError, TypeError) as error:
                return self.reply(400, {"error": str(error)})
        if self.path == "/api/workday/verify-local":
            try:
                body = json.loads(self.rfile.read(int(self.headers.get("Content-Length", 0))))
                return self.reply(200, get_workday().verify_local(body["run_id"], body["issue"]))
            except (KeyError, ValueError, TypeError) as error:
                return self.reply(400, {"error": str(error)})
        if self.path == "/api/workday/qa/prepare":
            try:
                body = json.loads(self.rfile.read(int(self.headers.get("Content-Length", 0))))
                return self.reply(200, get_workday().prepare_qa(body["run_id"], body["issue"]))
            except (KeyError, ValueError, TypeError) as error:
                return self.reply(400, {"error": str(error)})
        if self.path == "/api/workday/code/prepare":
            try:
                body = json.loads(self.rfile.read(int(self.headers.get("Content-Length", 0))))
                return self.reply(200, get_workday().prepare_code(body["run_id"], body["issue"]))
            except (KeyError, ValueError, TypeError) as error:
                return self.reply(400, {"error": str(error)})
        if self.path == "/api/workday/code/start":
            try:
                body = json.loads(self.rfile.read(int(self.headers.get("Content-Length", 0))))
                return self.reply(200, get_workday().start_code(body["run_id"], body["issue"]))
            except (KeyError, ValueError, TypeError) as error:
                return self.reply(400, {"error": str(error)})
        if self.path == "/api/workday/qa/fixture":
            try:
                body = json.loads(self.rfile.read(int(self.headers.get("Content-Length", 0))))
                return self.reply(200, get_workday().record_qa_fixture(body))
            except (KeyError, ValueError, TypeError) as error:
                return self.reply(400, {"error": str(error)})
        if self.path == "/api/workday/spend-approval":
            try:
                body = json.loads(self.rfile.read(int(self.headers.get("Content-Length", 0))))
                return self.reply(200, get_workday().approve_additional_spend(body["additional_usd"]))
            except (KeyError, ValueError, TypeError) as error:
                return self.reply(400, {"error": str(error)})
        if self.path in ("/api/workday/closure/save", "/api/workday/closure/sync"):
            try:
                length = int(self.headers.get("Content-Length", 0))
                if not 0 < length <= 120000:
                    raise ValueError("Invalid closure request size")
                body = json.loads(self.rfile.read(length))
                if self.path.endswith("/save"):
                    return self.reply(200, get_workday().save_closure_draft(body["id"], body["draft"], body.get("expected")))
                return self.reply(200, get_workday().sync_closed_issues(body["issues"]))
            except (KeyError, TypeError, ValueError) as error:
                return self.reply(400, {"error": str(error)})
        if self.path in ("/api/workday/decision/demo", "/api/workday/decision/respond"):
            try:
                length = int(self.headers.get("Content-Length", 0))
                if length < 1 or length > 250000:
                    raise ValueError("Invalid decision request size")
                body = json.loads(self.rfile.read(length))
                if self.path.endswith("/demo"):
                    result = get_workday().create_demo_decision(body["run_id"], body["issue"])
                else:
                    result = get_workday().respond_to_decision(
                        body["id"], body["choice"], body.get("guidance", ""), body.get("issue"), body.get("actor")
                    )
                return self.reply(200, result)
            except (KeyError, ValueError, TypeError) as error:
                return self.reply(400, {"error": str(error)})
        if self.path != "/api/list":
            return self.reply(404, {"error": "not found"})
        try:
            body = json.loads(self.rfile.read(int(self.headers.get("Content-Length", 0))))
            items = body["items"]
            if not isinstance(items, list):
                raise ValueError("items must be a list")
        except (KeyError, ValueError, TypeError) as error:
            return self.reply(400, {"error": str(error)})
        write_json(STATE_DIR / "list.json", {"items": items, "at": now_iso()})
        return self.reply(200, {"ok": True})

    def log_message(self, *args):
        pass


def vm_dispatch_loop():
    import workday_vm_controller
    workday = get_workday()
    while True:
        VM_QUEUE_WAKE.clear()
        try:
            delay = workday.vm_tick(workday_vm_controller, read_vm_pr_evidence)
        except Exception as exc:
            # Keep servicing other HTTP requests; retain any recorded admission
            # for reconciliation after an unexpected controller or local error.
            with workday._connect() as db:
                workday._vm_message(db, f"VM queue check could not finish ({type(exc).__name__}).")
            delay = 60
        VM_QUEUE_WAKE.wait(delay)


def serve(port):
    try:
        server = ThreadingHTTPServer(("127.0.0.1", port), Handler)
    except OSError as error:
        raise SystemExit(f"Could not listen on 127.0.0.1:{port} ({error}). Is another companion running?")
    threading.Thread(target=vm_dispatch_loop, daemon=True, name="workday-vm-dispatch").start()
    server.serve_forever()


def show():
    items = load_json(STATE_DIR / "list.json", {}).get("items")
    if items is None:
        raise SystemExit("K2 hasn't shared the list yet. Open the K2 dashboard on GitHub.")
    for item in items:
        links = [f"{plain_text(label)}: {html.unescape(href)}" for href, label in re.findall(r'<a href="([^"]*)">(.*?)</a>', item["html"])]
        chats = [f"chat {chat.get('time', '')} ({chat.get('client', 'vscode')}, {chat.get('state', 'no state')}): {chat['session']}"
                 for chat in item.get("chats", [])]
        mark = "x" if item.get("done") else " "
        print("  " * item.get("indent", 0) + f"- [{mark}] {plain_text(item['html'])} (id {item.get('id')})"
              + "".join(f"\n      {line}" for line in links + chats))


# A line of show's output: two spaces per indent level, a checkbox, the item's text, and its ID
LAYOUT_LINE = re.compile(r"^( *)- \[[ x]\] .*\(id ([^()\s]+)\)\s*$")


def reorder(layout):
    """Asks K2 to lay out the whole list as `layout` shows it, in show's format. Only each item's ID and indent are
    sent, so K2 keeps everything else about the items. Lines without an ID, such as show's link and chat lines, are
    skipped."""
    entries = [{"id": match[2], "indent": len(match[1]) // 2} for match in map(LAYOUT_LINE.match, layout.splitlines()) if match]
    ids = [entry["id"] for entry in entries]
    known = [item.get("id") for item in load_json(STATE_DIR / "list.json", {}).get("items", [])]
    problems = [
        f"{label}: {', '.join(found)}"
        for label, found in [
            ("Not on the list K2 last shared", [task_id for task_id in ids if task_id not in known]),
            ("Listed more than once", sorted({task_id for task_id in ids if ids.count(task_id) > 1})),
            ("Left out, but every item must be listed", [task_id for task_id in known if task_id not in ids]),
        ]
        if found
    ]
    if problems:
        raise SystemExit("\n".join(problems) + "\nRun show for the current list and its IDs.")
    ensure_server()
    append_event({"type": "reorder", "items": entries})
    return len(entries)


OPENCODE_PLUGIN = Path(__file__).with_name("opencode-plugin.js")
WORKDAY_MODULE = Path(__file__).with_name("workday.py")


def install(manual_fistbumps=False):
    """Copies this script to the state folder and registers it with Claude Code and OpenCode."""
    STATE_DIR.mkdir(parents=True, exist_ok=True)
    if manual_fistbumps:
        (STATE_DIR / "manual-fistbumps").touch(mode=0o600, exist_ok=True)
    script = STATE_DIR / "k2_todo.py"
    if Path(__file__).resolve() != script.resolve():
        shutil.copy(Path(__file__), script)
    if WORKDAY_MODULE.resolve() != (STATE_DIR / "workday.py").resolve():
        shutil.copy(WORKDAY_MODULE, STATE_DIR / "workday.py")
    controller = Path(__file__).with_name("workday_vm_controller.py")
    if controller.resolve() != (STATE_DIR / controller.name).resolve():
        shutil.copy(controller, STATE_DIR / controller.name)
    claude_events = {
        "UserPromptSubmit": None, "Stop": None, "StopFailure": None, "SessionEnd": None, "Notification": None,
        "PreToolUse": "AskUserQuestion", "PostToolUse": "AskUserQuestion", "SubagentStart": None, "SubagentStop": None,
    }
    codex_events = dict.fromkeys(
        ["UserPromptSubmit", "Stop", "SessionEnd", "Interrupt", "PermissionRequest", "SubagentStart", "SubagentStop"])
    configs = [("Claude Code", Path.home() / ".claude" / "settings.json", claude_events, f"python3 {script} hook")]
    # Codex runs in the ChatGPT desktop app and in the terminal, and keeps its hooks in their own file.
    if CODEX_DIR.exists():
        configs.append(("Codex", CODEX_DIR / "hooks.json", codex_events, f"python3 {script} hook --client codex"))
    for name, settings_path, wanted, command in configs:
        try:
            settings = json.loads(settings_path.read_text()) if settings_path.exists() else {}
        except ValueError as error:
            raise SystemExit(f"{settings_path} isn't valid JSON ({error}), so the hooks weren't added. Fix it and run install again.")
        hooks = settings.setdefault("hooks", {})
        for event, matcher in wanted.items():
            groups = [group for group in hooks.get(event, []) if not any("k2_todo.py" in hook.get("command", "") for hook in group.get("hooks", []))]
            group = {"hooks": [{"type": "command", "command": command}]}
            if matcher:
                group = {"matcher": matcher, **group}
            hooks[event] = groups + [group]
        write_json(settings_path, settings)
        print(f"Registered the {name} hooks in {settings_path}")
    if CODEX_DIR.exists():
        print("Codex asks you to review and trust new hooks once. Trust them so Codex chats show on the list.")

    plugin_dir = Path.home() / ".config" / "opencode" / "plugins"
    plugin_dir.mkdir(parents=True, exist_ok=True)
    plugin = OPENCODE_PLUGIN.read_text().replace("__K2_TODO_SCRIPT__", str(script))
    (plugin_dir / "k2-todo.js").write_text(plugin)
    print(f"Installed the OpenCode plugin in {plugin_dir / 'k2-todo.js'}")
    restart_server()
    print(f"The companion is listening on http://127.0.0.1:{PORT}. Restart running chats to pick up the hooks.")


def restart_server():
    """Stops a running server, which may be an older version of this script, and starts this one."""
    request = urllib.request.Request(f"http://127.0.0.1:{PORT}/api/shutdown", data=b"{}", method="POST",
                                     headers={"X-K2-Todo": "1"})
    with contextlib.suppress(OSError):
        urllib.request.urlopen(request, timeout=2).close()
    # Servers from before /api/shutdown existed are stopped by their process ID
    with contextlib.suppress(OSError, subprocess.SubprocessError, ValueError):
        pids = subprocess.run(["lsof", "-ti", f"tcp:{PORT}", "-sTCP:LISTEN"], capture_output=True, text=True, timeout=5).stdout.split()
        for pid in pids:
            command = subprocess.run(["ps", "-o", "command=", "-p", pid], capture_output=True, text=True, timeout=5).stdout
            if "k2_todo.py" in command:
                os.kill(int(pid), 15)
    for _ in range(20):
        with contextlib.suppress(OSError), socket.create_connection(("127.0.0.1", PORT), timeout=0.2):
            time.sleep(0.1)
            continue
        break
    ensure_server()


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    commands = parser.add_subparsers(dest="command", required=True)
    installer = commands.add_parser("install")
    installer.add_argument("--manual-fistbumps", action="store_true", help="Keep FistBump scheduling out of Workday on this computer")
    add_parser = commands.add_parser("add")
    add_parser.add_argument("url")
    add_parser.add_argument("--title")
    add_parser.add_argument("--session", help="The chat to link, such as $CLAUDE_CODE_SESSION_ID")
    add_parser.add_argument("--status", help="What the chat is doing, shown as a sub-item that holds the chat link")
    commands.add_parser("show")
    commands.add_parser("reorder", help="Reads the new layout of the whole list on stdin, in show's format")
    serve_parser = commands.add_parser("serve")
    serve_parser.add_argument("--port", type=int, default=PORT)
    hook_parser = commands.add_parser("hook")
    hook_parser.add_argument("--client", choices=["claude", "codex"], default="claude")
    commands.add_parser("opencode")
    args = parser.parse_args()

    if args.command == "install":
        install(manual_fistbumps=args.manual_fistbumps)
    elif args.command == "add":
        client = CLAUDE_CLIENTS.get(os.environ.get("CLAUDE_CODE_ENTRYPOINT", ""), "claude")
        ensure_server()
        link_chat(args.url, args.title or github_title(args.url), args.session, client, os.getcwd(), args.status)
        print(f"Added {args.url} to the K2 to-do list")
    elif args.command == "show":
        show()
    elif args.command == "reorder":
        print(f"Asked K2 to lay out {reorder(sys.stdin.read())} items")
    elif args.command == "serve":
        serve(args.port)
    else:
        try:
            data = json.load(sys.stdin)
        except ValueError:
            return
        if args.command == "hook":
            claude_hook(data, is_codex=args.client == "codex")
        else:
            opencode_event(data)


if __name__ == "__main__":
    main()
