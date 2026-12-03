# K2 to-do companion

The To do list on the K2 dashboard can link your AI coding chats to the tasks they work on. This companion is a
small Python script (macOS or Linux, Python 3.8+, no packages to install) that your AI tools run on chat events.

With it installed:

- When a chat's first prompt links a GitHub issue or PR, or a Slack message, the link goes to the top of your
  list with a 💬 chip for the chat.
- Each prompt in a linked chat updates a sub-item saying what the chat is doing, such as "running the manual
  tests". This summary needs the `claude` CLI; without it, chats are still linked and show their status dot.
- The chip's dot shows whether the chat is working (amber), ready for your review (green), or waiting for your
  answer or permission (red).
- Clicking the chip reopens the chat. Chats in Claude Code for VS Code open in VS Code. For Claude Code or
  OpenCode in a terminal, it copies the command that resumes the chat.

## Install

```bash
curl -fsSL https://raw.githubusercontent.com/Expensify/k2-extension/main/companion/k2_todo.py -o /tmp/k2_todo.py
curl -fsSL https://raw.githubusercontent.com/Expensify/k2-extension/main/companion/opencode-plugin.js -o /tmp/opencode-plugin.js
python3 /tmp/k2_todo.py install
```

Or run `python3 companion/k2_todo.py install` from a checkout of this repo. `install`:

1. Copies the script to `~/.k2-todo/k2_todo.py`.
2. Adds hooks for it to `~/.claude/settings.json` (Claude Code in the terminal and in VS Code).
3. Copies the OpenCode plugin to `~/.config/opencode/plugins/k2-todo.js`.
4. Starts the local server K2 reads from, `http://127.0.0.1:4767`. The hooks start it again whenever it isn't running.

Restart open chats so they load the hooks. Run `install` again to update.

## Commands

- `python3 ~/.k2-todo/k2_todo.py add <url> --title "<task>" --session <chat ID> --status "<what the chat is doing>"`
  adds a link from a script or an agent, optionally linking a chat.
- `python3 ~/.k2-todo/k2_todo.py show` prints the list as K2 last shared it, so an agent can read your plan.

Logs are in `~/.k2-todo/hook.log` and `~/.k2-todo/server.log`.

## Tests

```bash
cd companion && python3 -m unittest test_k2_todo
```
