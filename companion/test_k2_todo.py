import json
import os
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
from http.server import ThreadingHTTPServer
from pathlib import Path
from unittest import mock

import k2_todo

SESSION = "8e522fdb-8848-4b49-b6ff-a3849b15dc65"
HANDLE_PROMPT = k2_todo.handle_prompt


def in_foreground(*args, **kwargs):
    return HANDLE_PROMPT(*args, in_background=False)


class CompanionTestCase(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        patches = [
            mock.patch.object(k2_todo, "STATE_DIR", Path(directory.name)),
            mock.patch.object(k2_todo, "ensure_server"),
            mock.patch.object(k2_todo, "github_title", return_value=None),
            mock.patch.dict(os.environ, {"CLAUDE_CODE_ENTRYPOINT": "claude-vscode"}),
        ]
        for patch in patches:
            patch.start()
            self.addCleanup(patch.stop)
        os.environ.pop("K2_TODO_CHILD", None)
        os.environ.pop("CI", None)

    def events(self):
        return [{k: v for k, v in e.items() if k not in ("seq", "stateAt", "statusAt", "time")} for e in k2_todo.read_events(0)[0]]

    def hook(self, **data):
        with mock.patch.object(k2_todo, "handle_prompt", side_effect=in_foreground):
            k2_todo.claude_hook({"session_id": SESSION, "cwd": "/repo", **data})


class FirstWorkLinkTest(unittest.TestCase):
    def test_ignores_ide_context_and_picks_earliest_link(self):
        prompt = (
            "<ide_selection>https://github.com/Expensify/App/pull/1</ide_selection>"
            "Help with https://expensify.slack.com/archives/C1/p1796240319745769?thread_ts=1796240000.000100 "
            "and https://github.com/Expensify/App/issues/2"
        )

        self.assertEqual(k2_todo.first_work_link(prompt), "https://expensify.slack.com/archives/C1/p1796240319745769?thread_ts=1796240000.000100")
        self.assertIsNone(k2_todo.first_work_link("no links here"))

    def test_pasted_list_of_links_is_not_a_single_work_item(self):
        prompt = "Here's my plan:\n" + "\n".join(f"- https://github.com/Expensify/App/pull/{n}#top" for n in range(1, 5))

        self.assertIsNone(k2_todo.first_work_link(prompt))
        self.assertEqual(k2_todo.first_work_link(prompt.rsplit("\n", 1)[0]), "https://github.com/Expensify/App/pull/1#top")


class EventLogTest(CompanionTestCase):
    def test_events_are_numbered_and_old_ones_pruned(self):
        with mock.patch.object(k2_todo, "MAX_EVENTS", 2):
            for number in range(6):
                k2_todo.append_event({"type": "state", "n": number})

            events, latest = k2_todo.read_events(0)
            self.assertEqual(latest, 6)
            self.assertEqual([e["seq"] for e in events], [4, 5, 6])
            k2_todo.append_event({"type": "state", "n": 6})
            self.assertEqual([e["n"] for e in k2_todo.read_events(5)[0]], [5, 6])


class ClaudeHookTest(CompanionTestCase):
    def test_first_prompt_link_links_the_chat_and_later_events_set_its_state(self):
        url = "https://github.com/Expensify/App/pull/107174"
        with mock.patch.object(k2_todo, "summarize_prompt", return_value=("running the manual tests", "Test App#107174")):
            self.hook(hook_event_name="UserPromptSubmit", prompt=f"Please manually test {url}")
        self.hook(hook_event_name="PreToolUse", tool_name="AskUserQuestion")
        self.hook(hook_event_name="PostToolUse", tool_name="AskUserQuestion")
        self.hook(hook_event_name="PreToolUse", tool_name="Bash")
        self.hook(hook_event_name="Stop")
        self.hook(hook_event_name="Notification", notification_type="idle_prompt")

        self.assertEqual(self.events(), [
            {"type": "link", "url": url, "title": "Test App#107174", "session": SESSION, "client": "vscode", "cwd": "/repo", "status": "running the manual tests"},
            {"type": "state", "session": SESSION, "state": "working"},
            {"type": "state", "session": SESSION, "state": "needs_input"},
            {"type": "state", "session": SESSION, "state": "working"},
            {"type": "state", "session": SESSION, "state": "ready"},
        ])

    def test_later_prompts_update_the_status_but_never_link_a_new_task(self):
        with mock.patch.dict(os.environ, {"CLAUDE_CODE_ENTRYPOINT": "cli"}):
            with mock.patch.object(k2_todo, "summarize_prompt", return_value=(None, None)):
                self.hook(hook_event_name="UserPromptSubmit", prompt="What does this function do?")
                self.hook(hook_event_name="UserPromptSubmit", prompt="Now look at https://github.com/Expensify/App/issues/5")
            self.assertEqual(self.events(), [])

            k2_todo.link_chat("https://github.com/Expensify/App/issues/9", "Fix it", SESSION, "claude", "/repo")
            with mock.patch.object(k2_todo, "summarize_prompt", return_value=("checking CI", None)):
                self.hook(hook_event_name="UserPromptSubmit", prompt="check CI on https://github.com/Expensify/App/issues/6")

        self.assertEqual(self.events(), [
            {"type": "link", "url": "https://github.com/Expensify/App/issues/9", "title": "Fix it", "session": SESSION, "client": "claude", "cwd": "/repo"},
            {"type": "state", "session": SESSION, "state": "working"},
            {"type": "status", "session": SESSION, "status": "checking CI"},
        ])

    def test_unlinked_and_headless_chats_are_ignored(self):
        self.hook(hook_event_name="Stop")
        with mock.patch.dict(os.environ, {"CLAUDE_CODE_ENTRYPOINT": "sdk-cli"}):
            self.hook(hook_event_name="UserPromptSubmit", prompt="Review https://github.com/Expensify/App/pull/1")

        self.assertEqual(self.events(), [])


class OpenCodeTest(CompanionTestCase):
    def test_opencode_prompts_and_states(self):
        session = "ses_f6e0e5c80ffeOxh92wXkl39r57"
        with mock.patch.object(k2_todo, "handle_prompt", side_effect=in_foreground):
            with mock.patch.object(k2_todo, "summarize_prompt", return_value=(None, None)):
                k2_todo.opencode_event({"kind": "prompt", "session": session, "cwd": "/repo", "prompt": "Fix https://github.com/Expensify/App/issues/3"})
        k2_todo.opencode_event({"kind": "state", "session": session, "state": "needs_input"})
        k2_todo.opencode_event({"kind": "state", "session": "not-opencode", "state": "ready"})

        self.assertEqual(self.events(), [
            {"type": "link", "url": "https://github.com/Expensify/App/issues/3", "title": None, "session": session, "client": "opencode", "cwd": "/repo"},
            {"type": "state", "session": session, "state": "working"},
            {"type": "state", "session": session, "state": "needs_input"},
        ])


class ServerTest(CompanionTestCase):
    def test_requires_the_k2_header_and_serves_events_and_the_list(self):
        server = ThreadingHTTPServer(("127.0.0.1", 0), k2_todo.Handler)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        base = f"http://127.0.0.1:{server.server_address[1]}"
        k2_todo.append_event({"type": "state", "session": SESSION, "state": "ready"})

        def call(path, body=None, headers=None):
            request = urllib.request.Request(base + path, data=body and json.dumps(body).encode(), headers=headers or {})
            try:
                with urllib.request.urlopen(request) as response:
                    return response.status, json.loads(response.read())
            except urllib.error.HTTPError as error:
                return error.code, None

        header = {"X-K2-Todo": "1"}
        self.assertEqual(call("/api/events?after=0")[0], 403)
        self.assertEqual(call("/api/events?after=0", headers={**header, "Host": "evil.example"})[0], 403)
        status, body = call("/api/events?after=0", headers=header)
        self.assertEqual((status, body["latest"], len(body["events"])), (200, 1, 1))
        self.assertEqual(call("/api/events?after=1", headers=header)[1]["events"], [])

        items = [{"html": "Task", "indent": 0, "chats": [{"session": SESSION}]}]
        self.assertEqual(call("/api/list", {"items": items}, header)[0], 200)
        self.assertEqual(k2_todo.chat_context(SESSION), ("Task", None))


if __name__ == "__main__":
    unittest.main()
