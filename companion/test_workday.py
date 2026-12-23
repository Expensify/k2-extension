import os
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from workday import Workday


class WorkdayTest(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name)
        self.workday = Workday(self.root / "state")
        patches = [
            mock.patch.dict(os.environ, {"K2_WORKDAY_ROOT": str(self.root), "K2_WORKDAY_MODEL": "test-model"}),
            mock.patch("workday.shutil.which", return_value="/usr/bin/codex"),
        ]
        for patch in patches:
            patch.start()
            self.addCleanup(patch.stop)

    def test_picks_first_ready_bugbot_and_does_not_start_it_twice(self):
        queue = [
            {"url": "https://github.com/Expensify/Expensify/issues/1", "title": "[HOLD] [BugBot] One", "column": "Daily", "state": "On hold"},
            {"url": "https://github.com/Expensify/Expensify/issues/2", "title": "Other issue", "column": "Daily", "state": "Ready for triage"},
            {"url": "https://github.com/Expensify/Expensify/issues/3", "title": "[bUgBoT] Three", "column": "Weekly", "state": "Ready for triage"},
        ]
        with mock.patch.object(Workday, "_run"):
            first = self.workday.start(queue)["run"]
            second = self.workday.start(queue)["run"]
        self.assertEqual(first["id"], second["id"])
        self.assertEqual(first["issue_url"], queue[2]["url"])
        self.assertEqual(first["model"], "test-model")
        self.assertEqual(first["status"], "running")
        self.assertTrue(self.workday.pause()["paused"])

        restarted = Workday(self.root / "state")
        self.assertEqual(restarted.status()["run"]["status"], "interrupted")
        with self.assertRaisesRegex(ValueError, "No untried"):
            restarted.start(queue)

    def test_rejects_missing_or_invalid_queue(self):
        with self.assertRaisesRegex(ValueError, "queue must be"):
            self.workday.start(None)
        with self.assertRaisesRegex(ValueError, "No untried"):
            self.workday.start([{"url": "https://evil.example/issues/1", "title": "[BugBot]", "column": "Daily", "state": "Ready for triage"}])

    def test_collects_session_activity_summary_and_usage_from_codex_events(self):
        fake_codex = self.root / "fake-codex"
        fake_codex.write_text(
            f"#!{sys.executable}\n"
            "import json, sys\n"
            "assert sys.argv[1:4] == ['-a', 'never', 'exec']\n"
            "sys.stdin.read()\n"
            "for event in [\n"
            "    {'type': 'thread.started', 'thread_id': 'session-1'},\n"
            "    {'type': 'item.started', 'item': {'type': 'command_execution', 'command': 'rg receipt'}},\n"
            "    {'type': 'item.completed', 'item': {'type': 'agent_message', 'text': 'Bug confirmed'}},\n"
            "    {'type': 'turn.completed', 'usage': {'input_tokens': 120, 'cached_input_tokens': 20, 'output_tokens': 40}},\n"
            "]: print(json.dumps(event))\n"
        )
        fake_codex.chmod(0o755)
        run_id = "test-run"
        issue = {"url": "https://github.com/Expensify/Expensify/issues/3", "title": "[BugBot] Receipt", "body": "Reproduction steps", "column": "Daily"}
        with self.workday._connect() as db:
            db.execute(
                "INSERT INTO runs (id, issue_url, title, column_name, status, started_at, model) VALUES (?, ?, ?, ?, 'running', ?, ?)",
                (run_id, issue["url"], issue["title"], issue["column"], "2026-12-23", "test-model"),
            )
        self.workday._run(run_id, issue, str(fake_codex), self.root, "test-model")
        run = self.workday.status()["run"]
        self.assertEqual(run["status"], "complete")
        self.assertEqual(run["session_id"], "session-1")
        self.assertEqual(run["summary"], "Bug confirmed")
        self.assertEqual((run["input_tokens"], run["cached_input_tokens"], run["output_tokens"]), (120, 20, 40))
        self.assertTrue(any("rg receipt" in event["detail"] for event in run["activity"]))


if __name__ == "__main__":
    unittest.main()
