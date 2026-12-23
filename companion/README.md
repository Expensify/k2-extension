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
- The chip's dot shows whether the chat is working (amber), ready for your review (green), looping (purple), or
  waiting for your answer or permission (red). A chat with subagents still running stays working, and its chip
  shows how many, like "Working · 2 agents". A Claude Code chat that scheduled itself to check on something
  again, as `/loop` does, shows looping between checks, and ready once it cancels its schedule or closes.
- Clicking the chip reopens the chat. Chats in Claude Code for VS Code open in VS Code, Claude app chats open in
  the Claude app, and Codex chats open in the ChatGPT app. For Claude Code or OpenCode in a terminal, it copies
  the command that resumes the chat.

## Install

```bash
curl -fsSL https://raw.githubusercontent.com/Expensify/k2-extension/main/companion/k2_todo.py -o /tmp/k2_todo.py
curl -fsSL https://raw.githubusercontent.com/Expensify/k2-extension/main/companion/opencode-plugin.js -o /tmp/opencode-plugin.js
python3 /tmp/k2_todo.py install
```

Or run `python3 companion/k2_todo.py install` from a checkout of this repo. `install`:

1. Copies the script to `~/.k2-todo/k2_todo.py`.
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
- `add` and `reorder` return once K2 has applied the change, so `show` is current right after. A K2 dashboard tab
  has to be open, but it can be in the background. If none applies the change within 10 seconds, the command says
  it's queued.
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

## Tests

```bash
cd companion && python3 -m unittest test_k2_todo
```
