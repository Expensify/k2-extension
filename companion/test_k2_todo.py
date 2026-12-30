import datetime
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
from workday import daily_default_usd

SESSION = "8e522fdb-8848-4b49-b6ff-a3849b15dc65"
HANDLE_PROMPT = k2_todo.handle_prompt


def in_foreground(*args, **kwargs):
    return HANDLE_PROMPT(*args, **{**kwargs, "in_background": False})


class CompanionTestCase(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        patches = [
            mock.patch.object(k2_todo, "STATE_DIR", Path(directory.name)),
            mock.patch.object(k2_todo, "CODEX_DIR", Path(directory.name) / "codex"),
            mock.patch.object(k2_todo, "CLAUDE_DESKTOP_SESSIONS", Path(directory.name) / "desktop"),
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


class WorkdayHookTest(CompanionTestCase):
    def test_links_workday_chat_without_a_summary_model_call(self):
        url = "https://github.com/Expensify/Expensify/issues/718218"
        with mock.patch.dict(os.environ, {"K2_WORKDAY_RUN": "run-1", "K2_WORKDAY_TITLE": "[BugBot] Receipt"}):
            with mock.patch.object(k2_todo, "summarize_prompt") as summarize:
                k2_todo.handle_prompt(SESSION, "codex", "/repo", f"Investigate {url}", in_background=False)
        summarize.assert_not_called()
        self.assertEqual(self.events()[0]["url"], url)
        self.assertEqual(self.events()[0]["title"], "[BugBot] Receipt")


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
        with mock.patch.object(k2_todo, "summarize_prompt", return_value=("running the manual tests", "Test App#107174", None)):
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

    def test_an_unlinked_chat_links_on_its_first_work_link_and_then_stays_on_that_task(self):
        with mock.patch.dict(os.environ, {"CLAUDE_CODE_ENTRYPOINT": "cli"}):
            with mock.patch.object(k2_todo, "summarize_prompt", return_value=(None, None, None)):
                self.hook(hook_event_name="UserPromptSubmit", prompt="What does this function do?")
                self.assertEqual(self.events(), [])
                self.hook(hook_event_name="UserPromptSubmit", prompt="Now look at https://github.com/Expensify/App/issues/5")
            with mock.patch.object(k2_todo, "summarize_prompt", return_value=("checking CI", None, None)):
                self.hook(hook_event_name="UserPromptSubmit", prompt="check CI on https://github.com/Expensify/App/issues/6")

        self.assertEqual(self.events(), [
            {"type": "link", "url": "https://github.com/Expensify/App/issues/5", "title": None, "session": SESSION, "client": "claude", "cwd": "/repo"},
            {"type": "state", "session": SESSION, "state": "working"},
            {"type": "state", "session": SESSION, "state": "working"},
            {"type": "status", "session": SESSION, "status": "checking CI"},
        ])

    def test_first_prompt_without_a_link_links_to_the_open_task_it_matches(self):
        k2_todo.write_json(k2_todo.STATE_DIR / "list.json", {"items": [
            {"id": "h", "html": "# PR reviews", "indent": 0, "done": False, "chats": []},
            {"id": "n", "html": "Check <b>GH</b> notifications", "indent": 0, "done": False, "chats": []},
            {"id": "s", "html": "reviewing a PR", "indent": 1, "done": False, "chats": [], "auto": True},
            {"id": "d", "html": "Check Slack", "indent": 0, "done": True, "chats": []},
            {"id": "dn", "html": "a note on a done task", "indent": 1, "done": False, "chats": []},
        ]})
        summarize = mock.Mock(return_value=("triaging GitHub notifications", None, "n"))
        with mock.patch.object(k2_todo, "summarize_prompt", summarize):
            self.hook(hook_event_name="UserPromptSubmit", prompt="/gh-notification-triage")
            self.hook(hook_event_name="Stop")

        self.assertEqual(summarize.call_args.kwargs["tasks"], [("n", "Check GH notifications")])
        self.assertEqual(self.events(), [
            {"type": "link", "itemID": "n", "session": SESSION, "client": "vscode", "cwd": "/repo", "status": "triaging GitHub notifications"},
            {"type": "state", "session": SESSION, "state": "working"},
            {"type": "state", "session": SESSION, "state": "ready"},
        ])

    def test_only_the_first_prompt_is_matched_to_a_task(self):
        k2_todo.write_json(k2_todo.STATE_DIR / "list.json", {"items": [
            {"id": "n", "html": "Check GH notifications", "indent": 0, "done": False, "chats": []},
        ]})
        summarize = mock.Mock(return_value=("explaining a function", None, None))
        with mock.patch.object(k2_todo, "summarize_prompt", summarize):
            self.hook(hook_event_name="UserPromptSubmit", prompt="What does this function do?")
            self.hook(hook_event_name="UserPromptSubmit", prompt="And this one?")

        self.assertEqual(summarize.call_count, 1)
        self.assertEqual(self.events(), [])

    def test_chat_with_subagents_running(self):
        url = "https://github.com/Expensify/App/issues/7"
        with mock.patch.object(k2_todo, "summarize_prompt", return_value=(None, None, None)):
            self.hook(hook_event_name="UserPromptSubmit", prompt=f"Fan out on {url}")
        self.hook(hook_event_name="SubagentStart", agent_id="a1", agent_type="Explore")
        self.hook(hook_event_name="SubagentStart", agent_id="a2", agent_type="Explore")
        self.hook(hook_event_name="Stop")
        self.hook(hook_event_name="Notification", notification_type="idle_prompt")
        self.hook(hook_event_name="SubagentStop", agent_id="a1")
        self.hook(hook_event_name="SubagentStop", agent_id="a2")
        self.hook(hook_event_name="Stop")

        # A subagent whose stop never came stops counting after a while, and a closed chat ends its subagents
        self.hook(hook_event_name="SubagentStart", agent_id="crashed")
        state = k2_todo.load_json(k2_todo.session_path(SESSION), {})
        k2_todo.write_json(k2_todo.session_path(SESSION), {**state, "subagents": {"crashed": "2026-01-01T00:00:00.000000"}})
        self.hook(hook_event_name="Stop")
        self.hook(hook_event_name="SubagentStart", agent_id="a3")
        self.hook(hook_event_name="SessionEnd")

        self.assertEqual(self.events(), [
            {"type": "link", "url": url, "title": None, "session": SESSION, "client": "vscode", "cwd": "/repo"},
            {"type": "state", "session": SESSION, "state": "working"},
            {"type": "subagents", "session": SESSION, "subagents": 1},
            {"type": "subagents", "session": SESSION, "subagents": 2},
            {"type": "subagents", "session": SESSION, "subagents": 1},
            {"type": "subagents", "session": SESSION, "subagents": 0},
            {"type": "state", "session": SESSION, "state": "ready"},
            {"type": "subagents", "session": SESSION, "subagents": 1},
            {"type": "state", "session": SESSION, "state": "ready"},
            {"type": "subagents", "session": SESSION, "subagents": 1},
            {"type": "subagents", "session": SESSION, "subagents": 0},
            {"type": "state", "session": SESSION, "state": "ready"},
        ])

    def test_claude_desktop_chat_links_with_the_app_s_chat_id(self):
        record = k2_todo.CLAUDE_DESKTOP_SESSIONS / "account" / "org" / "local_96be4341-bd9b-4fc9-8371-b18ec9fa2733.json"
        record.parent.mkdir(parents=True)
        record.write_text(json.dumps({"sessionId": record.stem, "cliSessionId": SESSION, "title": "Revert a PR"}))
        url = "https://github.com/Expensify/App/pull/88538"
        with mock.patch.dict(os.environ, {"CLAUDE_CODE_ENTRYPOINT": "claude-desktop"}):
            with mock.patch.object(k2_todo, "summarize_prompt", return_value=(None, None, None)):
                self.hook(hook_event_name="UserPromptSubmit", prompt=f"Revert {url}")
            self.hook(hook_event_name="Stop")

        self.assertEqual(self.events(), [
            {"type": "link", "url": url, "title": None, "session": SESSION, "client": "desktop", "cwd": "/repo", "appSession": record.stem},
            {"type": "state", "session": SESSION, "state": "working", "appSession": record.stem},
            {"type": "state", "session": SESSION, "state": "ready", "appSession": record.stem},
        ])

    def test_unlinked_and_headless_chats_are_ignored(self):
        self.hook(hook_event_name="Stop")
        with mock.patch.dict(os.environ, {"CLAUDE_CODE_ENTRYPOINT": "sdk-cli"}):
            self.hook(hook_event_name="UserPromptSubmit", prompt="Review https://github.com/Expensify/App/pull/1")

        self.assertEqual(self.events(), [])


class RecentChatsTest(CompanionTestCase):
    def test_lists_recent_chats_newest_first_with_the_title_from_each_tool(self):
        transcript = Path(k2_todo.STATE_DIR) / "transcript.jsonl"
        transcript.write_text("\n".join(json.dumps(line) for line in [
            {"type": "user", "message": {"content": "hi"}},
            {"type": "ai-title", "aiTitle": "Slack thread issue with daily label"},
            {"type": "custom-title", "customTitle": "iPad selection issue"},
        ]) + "\n")
        opencode = "ses_f6e0e5c80ffeOxh92wXkl39r57"
        with mock.patch.object(k2_todo, "summarize_prompt", return_value=(None, None, None)):
            self.hook(hook_event_name="UserPromptSubmit", transcript_path=str(transcript),
                      prompt="<ide_selection>x</ide_selection>  Why does the   picker close on iPad?")
            self.hook(hook_event_name="Notification", notification_type="permission_prompt")
            with mock.patch.dict(os.environ, {"CLAUDE_CODE_ENTRYPOINT": "cli"}):
                k2_todo.claude_hook({"session_id": "untitled", "cwd": "/other", "hook_event_name": "UserPromptSubmit",
                                     "prompt": "Explain the Onyx cache " + "x" * 200})
            k2_todo.opencode_event({"kind": "title", "session": opencode, "title": "Fix the tag picker", "cwd": "/repo"})
        old = k2_todo.session_path("old")
        k2_todo.update_session("old", seen=True, client="claude", cwd="/repo")
        os.utime(old, (0, 0))
        os.utime(k2_todo.session_path(SESSION), (2000000000, 2000000000))

        chats = k2_todo.recent_chats()

        self.assertEqual([chat["session"] for chat in chats], [SESSION, opencode, "untitled"])
        self.assertEqual(chats[0]["title"], "iPad selection issue")
        self.assertEqual((chats[0]["client"], chats[0]["cwd"], chats[0]["state"]), ("vscode", "/repo", None))
        self.assertEqual((chats[1]["title"], chats[1]["client"]), ("Fix the tag picker", "opencode"))
        self.assertEqual(chats[2]["title"], "Explain the Onyx cache " + "x" * 57 + "…")
        self.assertEqual(chats[0]["lastActive"], datetime.datetime.fromtimestamp(2000000000).isoformat(timespec="seconds"))


class OpenCodeTest(CompanionTestCase):
    def test_opencode_prompts_and_states(self):
        session = "ses_f6e0e5c80ffeOxh92wXkl39r57"
        with mock.patch.object(k2_todo, "handle_prompt", side_effect=in_foreground):
            with mock.patch.object(k2_todo, "summarize_prompt", return_value=(None, None, None)):
                k2_todo.opencode_event({"kind": "prompt", "session": session, "cwd": "/repo", "prompt": "Fix https://github.com/Expensify/App/issues/3"})
        k2_todo.opencode_event({"kind": "state", "session": session, "state": "needs_input"})
        k2_todo.opencode_event({"kind": "state", "session": "not-opencode", "state": "ready"})

        self.assertEqual(self.events(), [
            {"type": "link", "url": "https://github.com/Expensify/App/issues/3", "title": None, "session": session, "client": "opencode", "cwd": "/repo"},
            {"type": "state", "session": session, "state": "working"},
            {"type": "state", "session": session, "state": "needs_input"},
        ])


class CodexTest(CompanionTestCase):
    def test_codex_prompts_states_and_title(self):
        session = "01a1c2bd-e43c-7392-b0d3-40a57b8c573b"
        url = "https://github.com/Expensify/App/issues/4"

        def hook(**data):
            with mock.patch.object(k2_todo, "handle_prompt", side_effect=in_foreground):
                k2_todo.claude_hook({"session_id": session, "cwd": "/repo", **data}, is_codex=True)

        with mock.patch.dict(os.environ, {"CLAUDE_CODE_ENTRYPOINT": "sdk-ts"}):
            with mock.patch.object(k2_todo, "summarize_prompt", return_value=(None, None, None)):
                hook(hook_event_name="UserPromptSubmit", prompt=f"Fix {url}")
                hook(hook_event_name="UserPromptSubmit", agent_id="sub", prompt="Explore https://github.com/Expensify/App/issues/9")
            hook(hook_event_name="PermissionRequest", tool_name="exec_command")
            hook(hook_event_name="Interrupt")
        k2_todo.CODEX_DIR.mkdir()
        (k2_todo.CODEX_DIR / "session_index.jsonl").write_text("\n".join(json.dumps(line) for line in [
            {"id": session, "thread_name": "Fix issue 4"},
            {"id": "other", "thread_name": "Something else"},
            {"id": session, "thread_name": "Fix the tag picker"},
        ]) + "\n")

        self.assertEqual(self.events(), [
            {"type": "link", "url": url, "title": None, "session": session, "client": "codex", "cwd": "/repo"},
            {"type": "state", "session": session, "state": "working"},
            {"type": "state", "session": session, "state": "needs_input"},
            {"type": "state", "session": session, "state": "ready"},
        ])
        self.assertEqual([(chat["title"], chat["client"]) for chat in k2_todo.recent_chats()], [("Fix the tag picker", "codex")])


class InstallTest(CompanionTestCase):
    def test_registers_claude_code_and_codex_hooks_and_keeps_other_hooks(self):
        home = k2_todo.STATE_DIR / "home"
        k2_todo.CODEX_DIR.mkdir()
        other = {"hooks": [{"type": "command", "command": "name-chat.sh", "timeout": 5}]}
        k2_todo.write_json(k2_todo.CODEX_DIR / "hooks.json", {"description": "Mine", "hooks": {"UserPromptSubmit": [other]}})
        with mock.patch.object(Path, "home", return_value=home), mock.patch.object(k2_todo, "restart_server"):
            k2_todo.install()
            k2_todo.install()

        script = k2_todo.STATE_DIR / "k2_todo.py"
        claude = k2_todo.load_json(home / ".claude" / "settings.json", {})["hooks"]
        codex = k2_todo.load_json(k2_todo.CODEX_DIR / "hooks.json", {})
        self.assertEqual(claude["SubagentStart"], [{"hooks": [{"type": "command", "command": f"python3 {script} hook"}]}])
        self.assertEqual(claude["PreToolUse"][0]["matcher"], "AskUserQuestion")
        self.assertEqual(codex["description"], "Mine")
        self.assertEqual(codex["hooks"]["UserPromptSubmit"], [
            other, {"hooks": [{"type": "command", "command": f"python3 {script} hook --client codex"}]},
        ])
        self.assertEqual(sorted(codex["hooks"]), sorted(
            ["UserPromptSubmit", "Stop", "SessionEnd", "Interrupt", "PermissionRequest", "SubagentStart", "SubagentStop"]))


class ReorderTest(CompanionTestCase):
    def test_show_prints_ids_and_reorder_sends_the_layout_of_every_item(self):
        k2_todo.write_json(k2_todo.STATE_DIR / "list.json", {"items": [
            {"id": "a1", "html": 'Review <a href="https://github.com/Expensify/App/pull/1">my PR</a>', "indent": 0},
            {"id": "n1", "html": "a note", "indent": 1},
            {"id": "h1", "html": "# PR reviews", "indent": 0},
            {"id": "r1", "html": "Review App#2", "indent": 1},
            {"id": "d1", "html": "Done task", "indent": 0, "done": True},
        ]})

        with mock.patch("sys.stdout") as stdout:
            k2_todo.show()
        printed = "".join(call.args[0] for call in stdout.write.call_args_list)
        self.assertIn("- [ ] Review my PR (id a1)\n      my PR: https://github.com/Expensify/App/pull/1", printed)
        self.assertIn("  - [ ] Review App#2 (id r1)", printed)

        k2_todo.reorder(
            "- [ ] # PR reviews (id h1)\n"
            "  - [ ] Review App#2 (id r1)\n"
            "    - [ ] a note (id n1)\n"
            "- [ ] Review my PR (id a1)\n"
            "      my PR: https://github.com/Expensify/App/pull/1\n"
            "- [x] Done task (id d1)\n"
        )
        self.assertEqual(self.events(), [{"type": "reorder", "items": [
            {"id": "h1", "indent": 0},
            {"id": "r1", "indent": 1},
            {"id": "n1", "indent": 2},
            {"id": "a1", "indent": 0},
            {"id": "d1", "indent": 0},
        ]}])

        whole_list = "- [ ] A (id a1)\n- [ ] (id n1)\n- [ ] (id h1)\n- [ ] (id r1)\n- [x] (id d1)\n"
        for layout in [
            whole_list.replace("- [x] (id d1)\n", ""),
            whole_list + "- [ ] (id missing)\n",
            whole_list + "- [ ] A (id a1)\n",
        ]:
            with self.assertRaises(SystemExit):
                k2_todo.reorder(layout)
        self.assertEqual(len(self.events()), 1)


class PREvidenceTest(unittest.TestCase):
    url = "https://github.com/Expensify/Web-Expensify/pull/48388"

    def test_limits_target_before_calling_github(self):
        with mock.patch.object(k2_todo, "_pr_read_query") as fetch:
            for url in ("https://example.org/Expensify/App/pull/1", self.url + "?args=x", self.url.replace("Expensify/", "other/", 1)):
                with self.assertRaises(ValueError):
                    k2_todo.read_pr_evidence(url)
            fetch.assert_not_called()

    def test_distinguishes_absent_and_inaccessible_evidence(self):
        pr = {"url": self.url, "headRefOid": "abc", "isDraft": True, "state": "OPEN",
              "reviewRequests": {"nodes": [], "pageInfo": {"hasNextPage": False}},
              "reviewThreads": {"nodes": [], "pageInfo": {"hasNextPage": False}},
              "commits": {"nodes": [{"commit": {"oid": "abc", "statusCheckRollup": None}}]}}
        data = {"repository": {"pullRequest": pr}}
        with mock.patch.object(k2_todo, "_pr_read_query", return_value=(data, [])) as read:
            evidence = k2_todo.read_pr_evidence(self.url)
            self.assertEqual((evidence["ci"], evidence["reviewers"], evidence["unresolved"]), ("NO_CHECKS", [], 0))
            read.assert_called_once()
        errors = [{"path": ["repository", "pullRequest", field]} for field in ("commits", "reviewRequests", "reviewThreads")]
        with mock.patch.object(k2_todo, "_pr_read_query", return_value=(data, errors)):
            evidence = k2_todo.read_pr_evidence(self.url)
            self.assertEqual((evidence["ci"], evidence["reviewers"], evidence["unresolved"]), ("UNAVAILABLE", None, None))
        pr["commits"]["nodes"][0]["commit"]["oid"] = "old"
        with mock.patch.object(k2_todo, "_pr_read_query", return_value=(data, [])):
            self.assertEqual(k2_todo.read_pr_evidence(self.url)["ci"], "UNAVAILABLE")

    def test_checks_named_reviewers_without_guessing_membership(self):
        pr = {"url": self.url, "headRefOid": "abc", "state": "OPEN", "isDraft": False,
              "reviewRequests": {"nodes": [{"requestedReviewer": {"login": name}} for name in ("alex", "other")],
                                 "pageInfo": {"hasNextPage": False}}}
        teams = {"organization": {"internal": {"u0": {"nodes": [{"login": "Alex"}]}}, "contributor": None}}
        with mock.patch.object(k2_todo, "_pr_read_query", side_effect=[({"repository": {"pullRequest": pr}}, []), (teams, [])]) as fetch:
            evidence = k2_todo.read_pr_evidence(self.url)
            self.assertEqual([p["role"] for p in evidence["reviewers"]], ["engineering", "unverified"])
            self.assertEqual(fetch.call_args.args[1], {"u0": "alex", "u1": "other"})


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
        self.assertEqual(call("/api/workday/pr-evidence", {"url": PREvidenceTest.url})[0], 403)
        self.assertEqual(call("/api/workday/pr-evidence", {"url": "invalid"}, header)[0], 400)
        with mock.patch.object(k2_todo, "read_pr_evidence", return_value={"head": "abc"}) as lookup:
            self.assertEqual(call("/api/workday/pr-evidence", {"url": PREvidenceTest.url}, header),
                             (200, {"evidence": {"head": "abc"}}))
            lookup.assert_called_once_with(PREvidenceTest.url)
        status, body = call("/api/events?after=0", headers=header)
        self.assertEqual((status, body["latest"], len(body["events"]), body["version"]), (200, 1, 1, k2_todo.VERSION))
        self.assertEqual(call("/api/events?after=1", headers=header)[1]["events"], [])

        items = [{"html": "Task", "indent": 0, "chats": [{"session": SESSION}]}]
        self.assertEqual(call("/api/list", {"items": items}, header)[0], 200)
        self.assertEqual(k2_todo.chat_context(SESSION), ("Task", None))

        k2_todo.update_session(SESSION, seen=True, client="vscode", cwd="/repo")
        self.assertEqual([chat["session"] for chat in call("/api/chats", headers=header)[1]["chats"]], [SESSION])
        self.assertEqual(call("/api/workday/status", headers=header)[1]["run"], None)
        self.assertEqual(call("/api/workday/vm-queue/register-fixture", {})[0], 403)
        self.assertEqual(call("/api/workday/vm-queue/register-fixture", {}, header)[0], 400)
        self.assertEqual(call("/api/workday/vm-queue/retest", {})[0], 403)
        self.assertEqual(call("/api/workday/vm-queue/retest", {}, header)[0], 400)
        with mock.patch.object(k2_todo.get_workday(), "queue_vm_retest", return_value={"vm_queue":{"enabled":False}}) as queue_retest:
            self.assertEqual(call("/api/workday/vm-queue/retest", {"basis":"recorded"}, header),
                             (200, {"vm_queue":{"enabled":False}}))
            queue_retest.assert_called_once_with({"basis":"recorded"})
        with mock.patch.object(k2_todo.get_workday(), "start", return_value={"run": None, "paused": False}) as start:
            self.assertEqual(call("/api/workday/start", {"queue": [], "automatic_after_run_id": "prior"}, header)[0], 200)
            start.assert_called_once_with([], None, False, None, "prior", False, "four", None)
            self.assertEqual(call("/api/workday/start", {"queue": [], "followup_id": "request"}, header)[0], 200)
            start.assert_called_with([], None, False, None, None, False, "four", "request")
        self.assertEqual(call("/api/workday/dispatch/stop", {"dispatch_id": "missing"}, header)[0], 400)
        with mock.patch.object(k2_todo.get_workday(), "stop_dispatch", return_value={"dispatch": {"active": False}}) as stop:
            self.assertEqual(call("/api/workday/dispatch/stop", {"dispatch_id": "batch", "expected_run_id": "parent"}, header),
                             (200, {"dispatch": {"active": False}}))
            stop.assert_called_once_with("batch", "parent", "Stopped after a queue refresh error")
        with mock.patch.object(k2_todo.get_workday(), "pause_now", return_value={"paused": True, "run": None}) as pause_now:
            self.assertEqual(call("/api/workday/pause-now", {}, header), (200, {"paused": True, "run": None}))
            pause_now.assert_called_once_with()
        self.assertNotIn("daily_limit", call("/api/workday/budget", headers=header)[1])
        self.assertEqual(call("/api/workday/budget", headers=header)[1]["daily_usd_limit"], float(daily_default_usd()))
        self.assertEqual(call("/api/workday/daily-review", headers=header)[1]["runs"], 0)
        self.assertEqual(call("/api/workday/budget", {"daily_limit": 750_000, "run_reservation": 250_000}, header)[0], 404)
        self.assertEqual(call("/api/workday/spend-approval", {"additional_usd": "25.00"}, header)[1]["daily_usd_limit"], float(daily_default_usd()) + 25.0)
        self.assertEqual(call("/api/workday/spend-approval", {"additional_usd": "0.001"}, header)[0], 400)
        self.assertEqual(call("/api/workday/continue-source", {"run_id": "missing", "issue": {}}, header)[0], 400)
        fixture = {"environment": "local", "account": "qa@example.com", "workspace_id": "ABC123",
                   "workspace_name": "QA Workspace", "integration": "DualEntry", "status": "available", "source": "local_db"}
        self.assertEqual(call("/api/workday/qa/fixture", fixture, header)[0], 200)
        self.assertEqual(call("/api/workday/qa/fixtures", headers=header)[1]["fixtures"][0]["account"], "qa@example.com")
        self.assertEqual(call("/api/workday/qa/prepare", {"run_id": "missing", "issue": {}}, header)[0], 400)
        self.assertEqual(call("/api/workday/code/prepare", {"run_id": "missing", "issue": {}}, header)[0], 400)
        self.assertEqual(call("/api/workday/code/start", {"run_id": "missing", "issue": {}}, header)[0], 400)
        self.assertEqual(call("/api/workday/history?search=receipt&offset=0", headers=header)[1]["issues"], [])
        self.assertEqual(call("/api/workday/issue?url=invalid", headers=header)[0], 400)
        note_issue = "https://github.com/Expensify/App/issues/110457"
        note = call("/api/workday/notes", {"issue_url": note_issue, "body": "Check other local workspaces."}, header)
        self.assertEqual(note[0], 200)
        self.assertEqual(note[1]["note"]["body"], "Check other local workspaces.")
        self.assertEqual(call(f"/api/workday/issue?url={note_issue}", headers=header)[1]["notes"][0]["id"], note[1]["note"]["id"])
        self.assertEqual(note[1]["note"]["shared_with_workers"], 0)
        self.assertEqual(call("/api/workday/notes/share", {"issue_url": note_issue, "note_id": note[1]["note"]["id"], "shared": True}, header)[1]["note"]["shared_with_workers"], 1)
        self.assertEqual(call("/api/workday/notes/share", {"issue_url": note_issue, "note_id": note[1]["note"]["id"], "shared": "true"}, header)[0], 400)
        self.assertEqual(call("/api/workday/notes", {"issue_url": note_issue, "body": ""}, header)[0], 400)
        self.assertEqual(call("/api/workday/decisions", headers=header)[1]["decisions"], [])
        self.assertEqual(call("/api/workday/decision/demo", {"run_id": "missing", "issue": {}}, header)[0], 400)

        issue = {"url": "https://github.com/Expensify/Expensify/issues/1", "title": "[BugBot] Test", "body": "Issue details", "column": "Daily", "state": "Ready for triage"}
        with k2_todo.get_workday()._connect() as db:
            db.execute("INSERT INTO runs (id, issue_url, title, column_name, status, started_at, model) VALUES ('run', ?, ?, 'Daily', 'complete', '2026-12-23', 'test-model')", (issue["url"], issue["title"]))
        status, created = call("/api/workday/decision/demo", {"run_id": "run", "issue": issue}, header)
        self.assertEqual(status, 200)
        decision_id = created["decision"]["id"]
        inbox = call("/api/workday/decisions", headers=header)[1]
        self.assertEqual((inbox["decisions"][0]["id"], inbox["attention_count"]), (decision_id, 1))
        status, answered = call("/api/workday/decision/respond", {"id": decision_id, "choice": "approve_agent", "actor": "agent", "issue": issue}, header)
        self.assertEqual((status, answered["decision"]["status"]), (200, "ready"))
        self.assertEqual(call("/api/workday/decisions", headers=header)[1]["attention_count"], 0)


if __name__ == "__main__":
    unittest.main()
