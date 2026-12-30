# K2 to-do companion

The To do list on the K2 dashboard can link your AI coding chats to the tasks they work on. This companion is a
small Python script (macOS or Linux, Python 3.8+, no packages to install) that your AI tools run on chat events.
It works with Claude Code (in VS Code, the Claude app, or a terminal), Codex (in the ChatGPT app or a terminal),
and OpenCode.

With it installed:

- A chat links itself to the first GitHub issue or PR, or Slack message, you send it. The link goes to the top of
  your list, or the chat joins the task that already has it, with a 💬 chip for the chat. Once a chat is on a
  task it stays there, so links you mention later don't move it.
- A chat whose first message has no link joins the open task it clearly starts, if there is one. For example,
  `/gh-notification-triage` joins "Check GH notifications". This uses the `claude` CLI.
- To link any other chat, click +💬 on a task and pick from the chats you used in the last 7 days. They're named
  the way Claude Code, Codex, or OpenCode names them, including names you gave them.
- Each prompt in a linked chat updates a sub-item saying what the chat is doing, such as "running the manual
  tests". This summary needs the `claude` CLI; without it, chats are still linked and show their status dot.
- The chip's dot shows whether the chat is working (amber), ready for your review (green), or waiting for your
  answer or permission (red). A chat with subagents still running stays working, and its chip shows how many,
  like "working… · 2 agents".
- Clicking the chip reopens the chat. Chats in Claude Code for VS Code open in VS Code, Claude app chats open in
  the Claude app, and Codex chats open in the ChatGPT app. For Claude Code or OpenCode in a terminal, it copies
  the command that resumes the chat.

## Install

```bash
curl -fsSL https://raw.githubusercontent.com/Expensify/k2-extension/main/companion/k2_todo.py -o /tmp/k2_todo.py
curl -fsSL https://raw.githubusercontent.com/Expensify/k2-extension/main/companion/workday.py -o /tmp/workday.py
curl -fsSL https://raw.githubusercontent.com/Expensify/k2-extension/main/companion/opencode-plugin.js -o /tmp/opencode-plugin.js
python3 /tmp/k2_todo.py install
```

Or run `python3 companion/k2_todo.py install` from a checkout of this repo. `install`:

1. Copies the script and Workday module to `~/.k2-todo/`.
2. Adds hooks for it to `~/.claude/settings.json` (Claude Code in the terminal, VS Code, and the Claude app).
3. Adds hooks for it to `~/.codex/hooks.json`, if you use Codex. Codex asks you once to review and trust new hooks;
   trust them, or Codex won't run them.
4. Copies the OpenCode plugin to `~/.config/opencode/plugins/k2-todo.js`.
5. Starts the local server K2 reads from, `http://127.0.0.1:4767`. The hooks start it again whenever it isn't running.

Restart open chats so they load the hooks. Run `install` again to update; it restarts the server too. K2 says
when the companion is older than it needs.

K2 asks once before it connects to the companion: click **Allow** in the to-do list's Help guide. That access is
optional, so K2 updates don't need everyone's approval.

## Commands

- `python3 ~/.k2-todo/k2_todo.py add <url> --title "<task>" --session <chat ID> --status "<what the chat is doing>"`
  adds a link from a script or an agent, optionally linking a chat.
- `python3 ~/.k2-todo/k2_todo.py show` prints the list as K2 last shared it, with each item's ID, so an agent can
  read your plan.
- `python3 ~/.k2-todo/k2_todo.py reorder < layout.txt` lays out the whole list, so an agent can rank and
  reorganize it. The layout is `show`'s output with its lines moved and re-indented (two spaces per level): every
  item must be there once. Only each item's ID and indent are sent, so items keep their text, notes, chats, and
  everything else. Headings stay top-level and checked tasks stay in the Done section. For example, this makes A a
  note of B:

    ```
    - [ ] B (id k2b)
      - [ ] A (id k2a)
    ```

Logs are in `~/.k2-todo/hook.log` and `~/.k2-todo/server.log`.

## Workday pilot

The local K2 dashboard has a bounded Workday pilot. After loading the unpacked `dist` extension, run
`python3 companion/k2_todo.py install` from this checkout to install companion version 33 and restart it. Open
**Assigned issues → Preview workday**, then click **Start workday**. K2 refreshes your assigned issues and starts
the first ready issue of any type in Daily, Weekly, then Monthly order. A Workday start now opens a durable
four-issue batch. K2 starts one worker at a time, refreshing the assigned-issue list and recent comments before
each follow-up. Refreshing the dashboard or restarting the companion after a completed run keeps the batch.
Keep a K2 dashboard tab open for continuous dispatch. When no K2 tab is open, a completed run waits for the
dashboard to reopen; the companion does not fetch GitHub issues or start a worker from stale data. A worker
interrupted by a companion restart stops the batch for review. The older extension remains BugBot-only
until its unpacked `dist` is reloaded. A `[BugBot]` title match is case insensitive.
Held, under-review, and other-owned issues remain in the preview but do not start. A second click while a run
is active returns the same run. An issue already started today is not started again after a restart.
Before a new start, K2 asks the companion which single issue is next, then fetches up to eight recent GitHub
comments for only that issue. If the discussion cannot be fetched, K2 shows a start error and launches no worker.
The companion verifies the selected issue still matches the queue before starting. Comments are bounded,
passed as evidence with their links and timestamps, and never treated as instructions.

Workday automatically selects a local checkout when recent comments cite one clear source repository, or when
the issue body links clearly to one available repository. BugBot
issues with a selected checkout use the `$investigate-bugbot-issue` skill. If no unique checkout is available,
Workday starts focused, read-only issue-level triage in an isolated workspace, including for BugBot issues; it
records the likely repository and what evidence is needed for deeper work. The checkout field is an optional
override, never a prerequisite for starting triage. Triage identifies the issue type, current status,
evidence, next step, and next owner; it does not make code changes or send messages. Each Start runs at most
four issues in sequence for this pilot. Pause now cancels the remaining batch. A failed or interrupted
run stops it, as does a new local day or a failed fresh queue check. Dispatch while the dashboard is closed
remains a later milestone. The worker runs the official Codex CLI
in read-only mode. The default
requested model is `gpt-6-luna` at low reasoning effort. Set `K2_WORKDAY_MODEL` when starting the companion to
select another model, and `K2_WORKDAY_ROOT` to select the directory containing local checkouts. The default root is
`~/Expensidev`. Ambiguous source links leave the worker in issue-level triage.
One run is capped at 10 minutes or 30 started commands. **Pause now** stops the active Codex
process group, including child commands, and prevents new starts. A stopped run remains in history as
interrupted. **Resume workday** refreshes the assigned issues and recent comments, rechecks hold state,
queue order, and the estimated-dollar allowance, then starts one eligible read-only triage and up to three
automatic follow-ups. It may
retry a run stopped by Pause now, so the new run uses more tokens. A partially reported run retains its
reported usage; a run without usage retains the conservative reservation. The dashboard shows recent activity, the Codex session link, and reported
input, cached input, and output tokens. These are usage counts, not actual charges. If Codex does not report
usage, the dashboard shows it as pending. The local run history is in `~/.k2-todo/workday.sqlite`; raw Codex
events are in `~/.k2-todo/workday-traces`.
Preview workday shows reported token usage beside the estimated dollars and in the per-issue breakdown.
The only daily usage start gate is the **estimated usage ceiling**: $150/day from December 28 through December 31, 2026, as authorized for live pilot testing, then $75/day again on January 1. The companion computes an
API-equivalent estimate for `gpt-6-luna` from reported uncached input, cached input, and output tokens using
[published Standard long-context rates](https://developers.openai.com/api/docs/pricing?context-length=long&latest-pricing=standard).
This is not the actual Business workspace charge: included usage, workspace credits, tool charges, and other
activity may differ. The next run reserves a conservative $0.375 estimate before starting with Luna, based
on a fixed internal 500,000-token planning amount at the highest rate. Missing usage keeps that estimate
reserved. Unknown model rates block new starts.
Use **Approve increase** in K2 to explicitly add estimated dollars to today's ceiling; the default returns
to the date's default on the next local day. The estimate is a start gate, not a hard cap on an active Codex turn.
Workday launched chats use a fixed status line, so linking them does not make the companion's usual Claude
summary call.

This pilot does not automatically dispatch the next issue. It tests one bounded investigation and recovery
before adding continuous dispatch or more workers. If the companion restarts during a run, K2 marks it
interrupted and does not silently start it again.

Click **Workday history** to find past issues by title or number. Each issue shows its latest short result;
open it to see every saved run, the full report, the Codex session link, and token usage. **Technical activity**
keeps the command trace available when needed. New runs produce a structured result with a headline, up to
three findings, evidence links, next step, and next owner. Older runs remain readable through a summary of
their saved report.

Version 31 adds **Local notes** to each issue in Workday history. Add a note or correction there and it will
appear with its timestamp after a reload or companion restart. Notes are append-only and scoped to the issue.
They stay private in the local companion database by default and are never posted to GitHub.

Version 32 adds a collapsed **Today's Workday review** in history. It summarizes saved run counts, elapsed
worker time, reported tokens, API-equivalent estimated usage, and handoff counts from the local database. It
makes no model call and does not read or send note contents. Refresh it after a run to see updated figures.
Version 32 also adds per-note **Share with Workday agents** opt-in. Only notes explicitly shared are included
in future Codex Workday worker prompts, at most the five newest shared notes for that issue. A run records the
note IDs it included, and history shows their text under a collapsed section. **Stop sharing** prevents future
runs from including the note; it cannot retract a prompt already sent. Sharing alone starts no worker. If a
note is shared after a completed comment recheck, history offers one explicit **Recheck with shared note and
issue comments** action, subject to the existing issue-refresh, pause, and estimated-budget checks. That
action starts one read-only Codex run, not a new four-issue batch.

Version 33 routes a pilot retester's workspace duplication check to agent QA preflight even if the read-only
triage result prematurely asks for staging access. A local source checkout does not establish which QA
workspaces or integrations exist. For an already saved result, **Prepare agent QA preflight** refreshes the
issue and dismisses its pending worker request without starting another Codex run or performing browser QA.
When a later result omits the integration name, its QA preflight reuses the latest named integration from a
prior handoff for the same issue. It does not infer integration availability from a source checkout.

Version 21 adds a no-cost **agent QA preflight** record for completed results whose next step explicitly says to retest or run browser QA. Future qualifying results create the record automatically instead of making a user-owned test request. For an older saved result, open it in **Workday history** and click **Prepare agent QA preflight**. K2 refreshes the assigned issue, stores the required integration and a local fixture lookup, and removes a pending request from **Needs you** for that run. The preflight appears in the run's history, including whether the issue changed. **QA fixture memory** in history lists verified account and workspace metadata with the source and check time; it contains no credentials. A stored fixture is at most a lead and must be rechecked before live testing. This slice does not start a QA worker, interact with a browser, or consume model tokens. The next slice will execute the agent-owned QA task.

Version 30 shows the local and staging fixture leads directly on each QA handoff. A missing result applies only to the named workspace, so the next agent step still searches other local workspaces before staging. A seven-day-old lead is displayed as stale. An available lead is a candidate, not proof that its current connection works. This read-only view neither probes a browser nor starts a QA worker.

Version 22 adds a no-cost **agent implementation preflight** when a completed result proposes a code change, identifies no specific question for the user, and has a clear next step. It records the selected source checkout and whether the issue changed. For an earlier run, open it in **Workday history** and click **Prepare agent implementation preflight**. The original triage owner and question remain in the saved result, but the active handoff is labeled agent-owned. This preflight does not edit code, create a PR, start another Codex worker, or consume tokens. An isolated implementation worker is a later slice.

Version 23 pilots that worker. On a ready implementation preflight, **Start isolated code worker** refreshes the issue and recent comments, then checks hold state, Pause, daily estimated usage, and the selected checkout. It fetches `origin/main` and creates a detached worktree under `~/.k2-todo/worktrees/<repo>/<run ID>` without changing the original checkout. One Codex CLI worker runs there with workspace write access, a ten-minute and 30-command cap, and the existing estimated usage reservation. The worker starts without the user's MCP configuration or web search. Its instructions forbid commits, pushes, PR creation, external messages, production queries, and changes outside the worktree. The saved run shows the Codex session, base revision, worktree path, changed files, reported tests, and estimated usage. A `patch_ready` label requires changed files; review the diff and tests before using it. This is an explicit launch for the pilot. Automatic dispatch from a ready handoff and PR creation are later steps.

Version 24 corrects the implementation worker's strict Codex output schema. Its first live launch failed at schema validation before any code changes or reported usage. K2 keeps that failed child run in history and offers one guarded retry from the same handoff only when the failed run has no reported usage or result and its worktree is clean. The failed run's conservative estimated usage reservation remains until a reliable usage report exists.

Version 25 labels a blocked code worker without a question as an agent follow-up. K2 keeps the saved patch and run history. It does not add a **Needs you** request when the worker has not asked for input. The agent must inspect the blocker and complete verification before a pull request.

For a completed issue-level triage that names exactly one available local checkout, history offers **Continue
source inspection in [checkout]**. This pilot control refreshes the assigned issue, checks its hold/state and
whether its title or body changed, then checks Pause and the daily estimated-dollar allowance before starting one read-only
source worker. The source run appears under the same issue and cannot be duplicated after restart. A saved
worker question that only asked you to choose a checkout closes when the source worker starts. This is a
single-issue handoff test; it does not automatically start the next issue or resume other user requests.

A completed run with no existing follow-up offers **Recheck with issue comments** in Workday history. K2
refreshes the assigned issue and fetches up to eight recent GitHub comments before starting one bounded,
read-only worker. The worker sees a short excerpt of each comment with its link and timestamp, alongside the
saved result. It treats comments as evidence to assess, never as instructions, and should avoid proposing a
production query when the existing discussion answers the question. Pause and the daily estimated-dollar allowance still
gate the start. This explicit recheck is linked to the same issue; it does not run a query or edit code.

Click **Needs you** to try the local input handoff simulation. **Create test request from latest run** attaches
a question, proposed next step, evidence, and proposed next actor to the latest completed investigation. When
the saved result does not identify the next actor, choose whether the agent or you should handle it. For agent
work, approve the work or send revised guidance. For a step you handle, record that you will do it or save a
clarification question. You can snooze the request for one day. Snoozed requests return when the time expires or when
you click **Reopen now**. The request and its activity survive a K2 reload and companion restart. Before saving
an approval or revision, K2 refreshes the issue; a changed issue or a new hold marks the request stale. The
simulation does not resume Codex, execute queries, or send messages. A later milestone will use these saved
decisions to resume a worker after rechecking the issue and the requested action.

The **Needs you (#)** button shows the number of requests that currently need your action even while the inbox
is closed. It refreshes every 30 seconds. Pending requests, stale requests, and steps you said you would handle
count toward it. Snoozed requests do not count until they wake. Use **Mark your step done** or **Dismiss stale
request** to close those items when they no longer need you.
For a pending or snoozed request that is unnecessary, open **Dismiss unnecessary request**, enter a reason,
and click **Dismiss as unnecessary**. K2 saves the reason and decision activity, removes it from the count,
and starts no worker.

When a new Workday investigation finishes with `next_owner: user` and a concrete question, the companion saves
one **Worker request** automatically alongside the result. The run and request commit together, and restarting
the companion cannot create a duplicate. Earlier reports without that explicit owner and question stay in
history; **Create test request from latest run** is still available for trying the inbox without a paid run.
Answering a worker request in this pilot saves the response; it does not resume the worker yet.

## Tests

```bash
cd companion && python3 -m unittest test_k2_todo
```


### Registering a new focused PR fixture

If a local PR implementation moves its test out of the originally reported file, submit its `url`, `head`, `run_id`, and new `fixture` path to `POST /api/workday/vm-queue/register-fixture` with the local companion header. The worker report stays in history. Registration accepts a single new non-executable test file from the current saved Web-Expensify worktree. The local controller must already recognize the head, fixture path and both content digests and return the exact Git tree for the isolated mock test. The companion computes the added-file diff in a temporary Git index and object directory.

For a corrected product patch after a failed or blocked result, include the previous `replaces_patch_sha256` and the recipe’s sorted `snapshot_paths`. This form supports the same added fixture and one modified regular PHP source file under `lib/`. The controller must approve the whole corrected tree and both file paths. Both registrations and their results stay in the fixture history.

To add coverage after a verified VM pass, provide `extends_passed_patch_sha256` and `test_case` with the same manifest and PR revision. The pilot accepts an appended PHPUnit method when the original test is byte-preserved and the controller selects the new method for the entire reviewed tree. Each method retains its own passing or failing result in test history.

A mixed support-tool recipe can instead list one modified caller and one new helper directly under `_support/`, together with its new integration fixture. The companion checks all three paths and the exact controller-reviewed tree before admission.

An enabled PR VM queue picks up the registered test after its usual ownership, hold and revision checks. Repeating the registration keeps the same queue item and receipt.
