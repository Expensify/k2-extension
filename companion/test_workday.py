import contextlib
import datetime
import json
import os
import sqlite3
import subprocess
import sys
import tempfile
import time
import unittest
from decimal import Decimal
from pathlib import Path
from unittest import mock

from workday import Workday, daily_default_usd, estimated_usd, result_from_message, RESULT_SCHEMA, IMPLEMENTATION_RESULT_SCHEMA


class WorkdayTest(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name)
        (self.root / ".git").mkdir()
        self.workday = Workday(self.root / "state")
        patches = [
            mock.patch.dict(os.environ, {"K2_WORKDAY_ROOT": str(self.root), "K2_WORKDAY_MODEL": "test-model"}),
            mock.patch("workday.local_day_key", return_value="2026-12-28"),
            mock.patch("workday.shutil.which", return_value="/usr/bin/codex"),
            mock.patch.dict("workday.MODEL_RATES", {"test-model": {"input": "0.20", "cached": "0.02", "output": "0.75"}}),
        ]
        for patch in patches:
            patch.start()
            self.addCleanup(patch.stop)

    def test_pr_queue_replays_once_and_pins_the_worker_to_the_pr_head(self):
        url = "https://github.com/Expensify/Web-Expensify/pull/48388"
        head = "a" * 40
        evidence = {"url": url, "head": head, "state": "OPEN", "mine": True, "held": False,
                    "title": "Notification migration", "draft": True, "ci": "NO_CHECKS", "reviewers": [],
                    "checked_at": datetime.datetime.now(datetime.timezone.utc).isoformat()}
        read = mock.Mock(return_value=evidence)
        for _ in range(2):
            self.workday.save_pr_step(url, head, "Repair the missing fixture")
            self.assertEqual(self.workday.verify_pr_step(url, head, read)["steps"][0]["status"], "queued")
        read.assert_called_once()
        self.assertEqual(len(self.workday.pr_steps()["steps"]), 1)
        (self.root / "Web-Expensify" / ".git").mkdir(parents=True)
        with mock.patch("workday.subprocess.run", return_value=mock.Mock(stdout=head)) as git, mock.patch("workday.threading.Thread.start") as worker:
            step = self.workday.start_pr_step(url, head, read)["steps"][0]
            self.assertEqual(step["status"], "running")
            self.assertEqual(git.call_args_list[0].args[0][-1], "refs/pull/48388/head")
            self.assertEqual(git.call_args_list[-1].args[0][-1], head)
            self.assertEqual(self.workday.start_pr_step(url, head, read)["steps"][0]["run_id"], step["run_id"])
            worker.assert_called_once()
        restarted = Workday(self.root / "state")
        self.assertEqual(restarted.pr_steps()["steps"][0]["status"], "interrupted")

    def test_vm_backlog_survives_restart_and_only_accepts_matching_patch_receipts(self):
        url = "https://github.com/Expensify/Web-Expensify/pull/17"
        fixture = "_tests/integration/notifications/ExampleTest.php"
        tree = self.workday.state_dir / "worktrees" / "Web-Expensify" / "sample-run"
        path = tree / fixture
        path.parent.mkdir(parents=True)
        path.write_text("old fixture")
        subprocess.run(["git", "init", "-q", str(tree)], check=True)
        subprocess.run(["git", "-C", str(tree), "add", fixture], check=True)
        subprocess.run(["git", "-C", str(tree), "-c", "user.name=Test", "-c", "user.email=t@example.org",
                        "-c", "commit.gpgsign=false", "commit", "-qm", "fixture"], check=True)
        head = subprocess.check_output(["git", "-C", str(tree), "rev-parse", "HEAD"], text=True).strip()
        path.write_text("tested fixture")
        self.workday.save_pr_step(url, head, "Fix fixture")
        with self.workday._connect() as db:
            report = json.dumps({"implementation_status": "blocked", "changed_files": [fixture, fixture, "../bad.php"]})
            db.execute("""INSERT INTO runs(id,issue_url,title,column_name,status,started_at,model,result_json,worktree_path)
                VALUES('sample-run',?,'PR','PR','complete','2026-01-01','model',?,?)""", (url, report, str(tree)))
            db.execute("UPDATE pr_steps SET run_id='sample-run' WHERE url=?", (url,))
        state = self.workday.pr_steps()
        self.assertEqual(len(state["vm_queue"]["tasks"]), 1)
        task = state["vm_queue"]["tasks"][0]
        self.assertEqual(task["status"], "Waiting for VM runner")
        patch, content = self.workday._vm_source_identity(state["steps"][0], fixture)
        receipt = {**task, "patch_sha256": patch, "fixture_sha256": content, "status": "passed",
                   "detail": "1 test, 2 assertions"}
        with self.assertRaisesRegex(ValueError, "differs"):
            self.workday.record_vm_result({**receipt, "fixture_sha256": "0" * 64})
        for _ in range(2):
            self.assertEqual(self.workday.record_vm_result(receipt)["vm_queue"]["tasks"][0]["status"], "Passed")
        self.workday.set_vm_queue_paused(True)
        queue = Workday(self.workday.state_dir).pr_steps()["vm_queue"]
        self.assertTrue(queue["paused"])
        self.assertEqual(queue["tasks"][0]["receipt"]["detail"], "1 test, 2 assertions")
        path.write_text("changed after verification")
        self.assertEqual(self.workday.pr_steps()["vm_queue"]["tasks"][0]["status"], "Patch changed or unavailable")

    def _pending_vm_step(self, number, issue_url=None):
        run = f"00000000-0000-4000-a000-{number:012}"
        url = f"https://github.com/Expensify/Web-Expensify/pull/{number}"
        fixture = "_tests/integration/notifications/ExampleTest.php"
        head = f"{number:040x}"
        self.workday.save_pr_step(url, head, "Fix fixture", issue_url)
        with self.workday._connect() as db:
            report = json.dumps({"implementation_status": "blocked", "changed_files": [fixture]})
            db.execute("""INSERT INTO runs(id,issue_url,title,column_name,status,started_at,model,result_json,worktree_path)
                VALUES(?,?,'PR','PR','complete','2026-01-01','model',?,'/example')""", (run,url,report))
            db.execute("UPDATE pr_steps SET run_id=? WHERE url=?", (run,url))
        return {"url": url,"head": head,"mine": True,"draft": True,"state": "OPEN",
                "reviewers":[],"held":False,"ci":"SUCCESS","title":"Draft"}

    def test_registered_fixture_dispatches_automatically_and_keeps_original_report(self):
        pr = self._pending_vm_step(31)
        step = self.workday.pr_steps()["steps"][0]
        fixture = "_tests/integration/notifications/MovedTest.php"
        body = {"run_id":step["run_id"], "url":step["url"], "head":step["head"], "fixture":fixture}
        with self.workday._connect() as db:
            report = json.dumps({"implementation_status":"blocked", "changed_files":["_tests/integration/notifications/Helper.php"]})
            db.execute("UPDATE runs SET result_json=? WHERE id=?", (report,step["run_id"]))
        self.workday.set_vm_queue_paused(False)
        self.assertEqual(self.workday.pr_steps()["vm_queue"]["tasks"], [])
        self.workday._vm_defer(body, "The checkout has unregistered inputs.")
        identity = {"patch_sha256":"1"*64, "fixture_sha256":"2"*64, "snapshot_tree":"3"*40}
        with mock.patch("workday.workday_vm_controller.qualify_new_fixture", side_effect=ValueError("no recipe")):
            with self.assertRaisesRegex(ValueError, "no recipe"):
                self.workday.register_vm_fixture(body)
        with mock.patch("workday.workday_vm_controller.qualify_new_fixture", return_value=identity):
            with self.assertRaisesRegex(ValueError, "current"):
                self.workday.register_vm_fixture({**body,"head":"wrong"})
            self.workday.register_vm_fixture(body)
            self.workday.register_vm_fixture(body)
        with mock.patch("workday.workday_vm_controller.qualify_new_fixture", return_value={**identity,"patch_sha256":"4"*64}):
            with self.assertRaisesRegex(ValueError, "previous failed or blocked"):
                self.workday.register_vm_fixture(body)
        # A stale concurrent check cannot recreate the pre-registration wait.
        self.workday._vm_defer(body, "The checkout has unregistered inputs.")
        resumed = Workday(self.workday.state_dir)
        queued, = resumed.pr_steps()["vm_queue"]["tasks"]
        self.assertNotIn("retry_at", queued)
        self.assertEqual(queued["fixture"], fixture)
        with resumed._connect() as db:
            self.assertEqual(db.execute("SELECT result_json FROM runs WHERE id=?", (step["run_id"],)).fetchone()[0], report)
        controller = mock.Mock()
        controller.prepare.return_value = {"state":"ready"}
        controller.start.return_value = {"state":"running","job_id":"new-fixture"}
        controller.poll.side_effect = lambda task: {**task,"restored":True,"state":"passed","detail":"Verified"}
        with mock.patch.object(Workday, "_vm_source_identity", return_value=(identity["patch_sha256"],identity["fixture_sha256"])):
            for _ in range(3):
                resumed.vm_tick(controller, lambda *_: pr)
            controller.start.assert_called_once()
            self.assertEqual(resumed.pr_steps()["vm_queue"]["tasks"][0]["status"], "Passed")

    def test_corrected_registration_migrates_prior_result_and_runs_new_patch_once(self):
        pr = self._pending_vm_step(32)
        step, = self.workday.pr_steps()["steps"]
        run_id = step["run_id"]
        fixture = "_tests/integration/notifications/ExampleTest.php"
        original = {"patch_sha256":"1"*64, "fixture_sha256":"2"*64, "snapshot_tree":"3"*40}
        corrected = {**original,"patch_sha256":"4"*64,"snapshot_tree":"5"*40}
        click = {"url":step["url"], "run_id":run_id, "head":step["head"], "fixture":fixture,
                 "snapshot_paths":[fixture, "lib/Notification/Standard.php"], "replaces_patch_sha256":original["patch_sha256"]}
        with self.workday._connect() as db:
            db.execute("DROP TABLE pr_vm_fixtures")
            db.execute("""CREATE TABLE pr_vm_fixtures(run_id,fixture,head,patch_sha256,fixture_sha256,snapshot_tree,
                           PRIMARY KEY(run_id,fixture))""")
            db.execute("INSERT INTO pr_vm_fixtures VALUES(?,?,?,?,?,?)",
                       (run_id,fixture,step["head"],original["patch_sha256"],original["fixture_sha256"],original["snapshot_tree"]))
            db.execute("""INSERT INTO pr_vm_receipts(run_id,fixture,head,patch_sha256,fixture_sha256,status,detail,checked_at)
                       VALUES(?,?,?,?,?,'blocked','Earlier harness blocked','2026-01-01')""",
                       (run_id,fixture,step["head"],original["patch_sha256"],original["fixture_sha256"]))
        worker = Workday(self.workday.state_dir)
        worker.set_vm_queue_paused(False)
        controller = mock.Mock()
        controller.prepare.return_value = {"state":"ready"}
        controller.start.return_value = {"state":"running", "job_id":"corrected"}
        controller.poll.side_effect = lambda task: {**task, "restored":True, "state":"passed", "detail":"Test passed"}
        with mock.patch("workday.workday_vm_controller.qualify_new_fixture", return_value=corrected):
            with self.assertRaisesRegex(ValueError, "previous failed or blocked"):
                worker.register_vm_fixture({**click,"replaces_patch_sha256":"stale"})
            with mock.patch.object(Workday, "_vm_source_identity", side_effect=ValueError("unregistered")):
                worker.vm_tick(controller, lambda *_: pr)
                controller.prepare.assert_not_called()
            worker.register_vm_fixture(click)
            worker.register_vm_fixture(click)
        with mock.patch.object(Workday, "_vm_source_identity", return_value=(corrected["patch_sha256"],corrected["fixture_sha256"])):
            worker = Workday(self.workday.state_dir)
            queued, = worker.pr_steps()["vm_queue"]["tasks"]
            self.assertIsNone(queued["receipt"])
            self.assertEqual(queued["test_history"][0]["status"], "blocked")
            for _ in range(3):
                worker.vm_tick(controller, lambda *_: pr)
            controller.start.assert_called_once()
            finished, = worker.pr_steps()["vm_queue"]["tasks"]
            self.assertEqual([r["status"] for r in finished["test_history"]], ["blocked","passed"])
            self.assertEqual(finished["receipt"]["patch_sha256"], corrected["patch_sha256"])
            with worker._connect() as db:
                self.assertEqual(db.execute("SELECT COUNT(*) FROM pr_vm_fixtures WHERE run_id=?", (run_id,)).fetchone()[0], 2)

    def test_expanded_passed_fixture_runs_its_distinct_case_once_and_keeps_both_results(self):
        pr = self._pending_vm_step(33)
        worker = self.workday
        step, = worker.pr_steps()["steps"]
        fixture = "_tests/integration/notifications/ExampleTest.php"
        common = {"run_id":step["run_id"], "url":step["url"], "head":step["head"], "fixture":fixture}
        first = dict(patch_sha256="1"*64, fixture_sha256="2"*64, snapshot_tree="3"*40)
        second = dict(patch_sha256="4"*64, fixture_sha256="5"*64, snapshot_tree="6"*40)
        old_case, new_case = "ExampleTest::testOriginal", "ExampleTest::testAdditional"
        expansion = {**common, "extends_passed_patch_sha256":first["patch_sha256"], "test_case":new_case}
        with mock.patch("workday.workday_vm_controller.qualify_new_fixture", return_value=first):
            worker.register_vm_fixture(common)
        with worker._connect() as db:
            db.execute("""INSERT INTO pr_vm_receipts(run_id,fixture,head,patch_sha256,fixture_sha256,status,detail,checked_at,request_id,job_id)
                       VALUES(?,?,?,?,?,'passed','First case passed','2026-01-01','first-request','first-job')""",
                       (step["run_id"],fixture,step["head"],first["patch_sha256"],first["fixture_sha256"]))
        with mock.patch("workday.workday_vm_controller.qualify_new_fixture", return_value=second):
            with self.assertRaises(ValueError):
                worker.register_vm_fixture(common)
            with mock.patch("workday.workday_vm_controller.verify_extended_coverage", return_value=old_case):
                worker.register_vm_fixture(expansion)
                worker.register_vm_fixture(expansion)
        worker = Workday(worker.state_dir)
        controller = mock.Mock()
        controller.prepare.return_value = {"state":"ready"}
        controller.start.return_value = {"state":"running","job_id":"second-job"}
        def result(task):
            return {**task, "state":"passed", "restored":True, "test_case":old_case}
        with mock.patch.object(Workday,"_vm_source_identity",return_value=(second["patch_sha256"],second["fixture_sha256"])):
            worker.set_vm_queue_paused(False)
            row, = worker.pr_steps()["vm_queue"]["tasks"]
            self.assertIsNone(row["receipt"])
            self.assertEqual(row["test_case"],new_case)
            self.assertEqual(row["test_history"][0]["test_case"],old_case)
            with self.assertRaisesRegex(ValueError,"own verified VM"):
                worker.record_vm_result({**common, **second, "status":"passed","detail":"Previous case passed"})
            worker.vm_tick(controller, lambda *_: pr)
            self.assertEqual(controller.start.call_args.args[0]["test_case"], new_case)
            controller.poll.side_effect = result
            worker.vm_tick(controller, lambda *_: pr)
            self.assertEqual(worker.pr_steps()["vm_queue"]["active"]["state"], "unknown")
            controller.poll.side_effect = lambda task: {**result(task), "test_case":new_case}
            worker.vm_tick(controller, lambda *_: pr)
            worker.vm_tick(controller, lambda *_: pr)
            controller.start.assert_called_once()
            row, = worker.pr_steps()["vm_queue"]["tasks"]
            self.assertEqual([(x["test_case"], x["job_id"]) for x in row["test_history"]],
                             [(old_case,"first-job"),(new_case,"second-job")])
            self.assertEqual(row["status"],"Passed")

    def test_vm_dispatch_is_serial_and_idle_until_enabled(self):
        first, second = [self._pending_vm_step(n) for n in (11,12)]
        evidence = {e["url"]:e for e in (first,second)}
        read = lambda url, _issue: evidence[url]
        controller = mock.Mock()
        controller.prepare.return_value = {"state":"ready"}
        controller.start.side_effect = lambda task: {"state":"running","job_id":task["run_id"]}
        controller.poll.side_effect = lambda task: {**task,"restored":True,"state":
            "passed" if task["url"] == first["url"] else "failed","detail":"PHPUnit result"}
        with mock.patch.object(Workday, "_vm_source_identity", return_value=("a"*64,"b"*64)):
            self.workday.vm_tick(controller, read)
            controller.prepare.assert_not_called()
            self.workday.set_vm_queue_paused(False)
            self.workday.vm_tick(controller, read)
            self.assertEqual(controller.start.call_args.args[0]["url"], first["url"])
            self.workday.set_vm_queue_paused(True)
            resumed = Workday(self.workday.state_dir)
            resumed.vm_tick(controller, read)
            resumed.vm_tick(controller, read)
            controller.start.assert_called_once()
            self.assertEqual(resumed.pr_steps()["vm_queue"]["tasks"][0]["status"], "Passed")
            resumed.set_vm_queue_paused(False)
            resumed.vm_tick(controller, read)
            resumed.vm_tick(controller, read)
            resumed.vm_tick(controller, read)
            self.assertEqual(controller.start.call_count, 2)
            queue = resumed.pr_steps()["vm_queue"]
            self.assertIsNone(queue["active"])
            self.assertEqual([t["status"] for t in queue["tasks"]], ["Passed","Failed"])
            self.assertTrue(all(t["receipt"]["job_id"] and t["receipt"]["request_id"] for t in queue["tasks"]))

    def test_explicit_vm_retest_preserves_history_and_deduplicates_after_restart(self):
        evidence = self._pending_vm_step(17)
        read = mock.Mock(return_value=evidence)
        controller = mock.Mock()
        controller.prepare.return_value = {"state":"ready"}
        controller.start.side_effect = lambda task: {"state":"running", "job_id":task["request_id"]}
        controller.poll.side_effect = lambda task: {**task, "restored":True, "state":"failed", "detail":"An assertion failed"}
        with mock.patch.object(Workday, "_vm_source_identity", return_value=("a"*64,"b"*64)):
            task, = self.workday.pr_steps()["vm_queue"]["tasks"]
            original = {**task, "patch_sha256":"a"*64,"fixture_sha256":"b"*64,"status":"passed","detail":"Supervised pass"}
            result = self.workday.record_vm_result(original)["vm_queue"]["tasks"][0]
            self.assertIsNone(result["receipt"]["request_id"])
            click = result["retest_action"]
            for bad in ({"url":"wrong"}, {"patch_sha256":"wrong"}, {"fixture_sha256":"wrong"},
                        {"issue_url":"wrong"}, {"basis":"wrong"}, {"head":"wrong"}):
                with self.assertRaises(ValueError):
                    self.workday.queue_vm_retest({**click, **bad})
            for _ in range(2):
                queue = self.workday.queue_vm_retest(click)["vm_queue"]
                self.assertFalse(queue["enabled"])
                self.assertEqual(queue["tasks"][0]["status"], "Retest queued")
                self.assertNotIn("retest_action", queue["tasks"][0])
            worker = Workday(self.workday.state_dir)
            worker.vm_tick(controller, read)
            controller.prepare.assert_not_called()
            worker.set_vm_queue_paused(False)
            worker.vm_tick(controller, read)
            active_id = controller.start.call_args.args[0]["request_id"]
            self.assertEqual(active_id, queue["tasks"][0]["retest_id"])
            worker.queue_vm_retest(click)
            worker = Workday(self.workday.state_dir)
            worker.vm_tick(controller, read)
            worker.queue_vm_retest(click)
            worker.vm_tick(controller, read)
            controller.start.assert_called_once()
            result, = worker.pr_steps()["vm_queue"]["tasks"]
            self.assertEqual([r["status"] for r in result["test_history"]], ["passed","failed"])
            self.assertEqual(result["test_history"][0], queue["tasks"][0]["receipt"])
            self.assertEqual(result["receipt"]["request_id"], active_id)
            with self.assertRaisesRegex(ValueError, "history"):
                worker.record_vm_result({**original, "status":"blocked"})
            next_request = worker.queue_vm_retest(result["retest_action"])["vm_queue"]["tasks"][0]
            self.assertNotEqual(active_id, next_request["retest_id"])

    def test_vm_retest_checks_handoff_hold_and_fingerprint_before_admission(self):
        issue = "https://github.com/Expensify/App/issues/20"
        evidence = self._pending_vm_step(18, issue)
        controller = mock.Mock()
        controller.prepare.return_value = {"state":"ready"}
        with mock.patch.object(Workday, "_vm_source_identity", return_value=("a"*64,"b"*64)) as identity:
            task, = self.workday.pr_steps()["vm_queue"]["tasks"]
            result = self.workday.record_vm_result({**task,"patch_sha256":"a"*64,"fixture_sha256":"b"*64,
                                                    "status":"passed","detail":"Supervised pass"})
            click = result["vm_queue"]["tasks"][0]["retest_action"]
            self.workday.handoff(issue, owner="QA", reason="Contributor testing")
            with self.assertRaisesRegex(ValueError, "parked"):
                self.workday.queue_vm_retest(click)
            self.workday.handoff(issue, undo=True)
            self.workday.queue_vm_retest(click)
            self.workday.set_vm_queue_paused(False)
            self.workday.handoff(issue, owner="QA", reason="Contributor testing")
            self.workday.vm_tick(controller, lambda *_: self.fail("parked"))
            controller.prepare.assert_not_called()
            self.workday.handoff(issue, undo=True)
            identity.return_value = ("c"*64,"b"*64)
            self.workday.vm_tick(controller, lambda *_: self.fail("changed patch"))
            controller.prepare.assert_not_called()
            identity.return_value = ("a"*64,"b"*64)
            self.workday.vm_tick(controller, lambda *_: {**evidence, "held":True, "issue_eligible":True})
            controller.start.assert_not_called()
            queue = self.workday.pr_steps()["vm_queue"]
            self.assertIn("hold", queue["tasks"][0]["status"])
            self.assertIsNone(queue["active"])

    def test_unqualified_auth_baseline_defers_task_and_allows_next_after_restart(self):
        first, second = [self._pending_vm_step(n) for n in (11, 12)]
        evidence = {e["url"]: e for e in (first, second)}
        read = lambda url, _issue: evidence[url]
        controller = mock.Mock()
        controller.prepare.return_value = {"state": "ready"}
        controller.start.side_effect = [
            {"state": "unavailable", "detail": "Primary needs a verified Auth build.", "defer": "auth_baseline_unavailable"},
            {"state": "running", "job_id": "second-job"},
        ]
        self.workday.set_vm_queue_paused(False)
        now = datetime.datetime.now(datetime.timezone.utc)
        with mock.patch.object(Workday, "_vm_source_identity", return_value=("a"*64, "b"*64)):
            self.assertEqual(self.workday.vm_tick(controller, read), 1)
            resumed = Workday(self.workday.state_dir)
            deferred = resumed.pr_steps()["vm_queue"]["tasks"][0]
            self.assertIn("Auth", deferred["status"])
            retry_at = datetime.datetime.fromisoformat(deferred["retry_at"])
            self.assertGreaterEqual(retry_at, now + datetime.timedelta(hours=24))
            self.assertIsNone(deferred["receipt"])
            resumed.vm_tick(controller, read)
            self.assertEqual(controller.start.call_args.args[0]["url"], second["url"])
            self.assertEqual(controller.start.call_count, 2)

    def test_vm_unknown_start_and_incomplete_receipt_hold_the_serial_slot(self):
        evidence = self._pending_vm_step(11)
        controller = mock.Mock()
        controller.prepare.return_value = {"state":"ready"}
        controller.start.side_effect = TimeoutError()
        controller.poll.side_effect = lambda t: {**t,"state":"passed","restored":False}
        read = lambda *_: evidence
        self.workday.set_vm_queue_paused(False)
        with mock.patch.object(Workday, "_vm_source_identity", return_value=("a"*64,"b"*64)):
            self.workday.vm_tick(controller,read)
            attempt = controller.start.call_args.args[0]["request_id"]
            resumed = Workday(self.workday.state_dir)
            resumed.vm_tick(controller,read)
            self.assertEqual(resumed.pr_steps()["vm_queue"]["active"]["state"],"unknown")
            controller.poll.side_effect = lambda t: {**t,"state":"passed","restored":True,"head":"0"*40}
            resumed.vm_tick(controller,read)
            self.assertEqual(controller.poll.call_args.args[0]["request_id"],attempt)
            self.assertIsNone(resumed.pr_steps()["vm_queue"]["tasks"][0]["receipt"])
            controller.start.assert_called_once()

    def test_definitely_unadmitted_vm_job_reuses_request_id_across_restart(self):
        evidence = self._pending_vm_step(11)
        controller = mock.Mock()
        controller.prepare.return_value = {"state": "ready"}
        controller.start.return_value = {"state": "unavailable", "detail": "VM busy"}
        self.workday.set_vm_queue_paused(False)
        with mock.patch.object(Workday, "_vm_source_identity", return_value=("a"*64, "b"*64)):
            self.workday.vm_tick(controller, lambda *_: evidence)
            first = controller.start.call_args.args[0]["request_id"]
            resumed = Workday(self.workday.state_dir)
            self.assertIsNone(resumed.pr_steps()["vm_queue"]["active"])
            resumed.vm_tick(controller, lambda *_: evidence)
            self.assertEqual(controller.start.call_args.args[0]["request_id"], first)

    def test_vm_rechecks_github_pause_and_local_patch_before_start(self):
        first = self._pending_vm_step(11)
        second = self._pending_vm_step(12)
        controller = mock.Mock()
        controller.prepare.return_value = {"state":"ready"}
        read = lambda url, _: {**first,"held":True} if url == first["url"] else second
        self.workday.set_vm_queue_paused(False)
        with mock.patch.object(Workday, "_vm_source_identity", side_effect=[
                ("a","b"),("a","b"),("a","b"),("c","b")]):
            self.workday.vm_tick(controller,read)
        queue = self.workday.pr_steps()["vm_queue"]
        self.assertIn("hold",queue["tasks"][0]["status"])
        self.assertIn("changed",queue["tasks"][1]["status"])
        self.workday.pause()
        self.workday.set_vm_queue_paused(False)
        self.workday.vm_tick(controller,read)
        controller.start.assert_not_called()

    def test_unavailable_controller_keeps_work_pending_without_looking_up_github(self):
        self._pending_vm_step(11)
        self.workday.set_vm_queue_paused(False)
        controller, read = mock.Mock(), mock.Mock()
        controller.prepare.return_value = {"state":"unavailable","detail":"Service unavailable"}
        with mock.patch.object(Workday, "_vm_source_identity", return_value=("a","b")):
            self.workday.vm_tick(controller, read)
        self.assertEqual(Workday(self.workday.state_dir).pr_steps()["vm_queue"]["message"], "Service unavailable")
        controller.start.assert_not_called()
        read.assert_not_called()

    def test_changed_or_held_draft_cannot_dispatch_a_saved_step(self):
        url = "https://github.com/Expensify/App/pull/123"
        head = "a" * 40
        self.workday.save_pr_step(url, head, "Check fixture")
        evidence = {"url": url, "head": head, "state": "OPEN", "mine": True, "held": False, "title": "Draft",
                    "draft": True, "ci": "SUCCESS", "reviewers": [], "checked_at": datetime.datetime.now(datetime.timezone.utc).isoformat()}
        for change in ({"head": "b" * 40}, {"held": True}, {"draft": False}, {"mine": False}, {"ci": "UNAVAILABLE"}, {"reviewers": None}):
            with self.assertRaisesRegex(ValueError,"no longer eligible|changed or needs"):
                self.workday.start_pr_step(url, head, lambda _: {**evidence, **change})
        self.assertIsNone(self.workday.pr_steps()["steps"][0]["run_id"])

    def test_handoff_survives_restart_and_gates_selection_and_start(self):
        first, second = [{"url": f"https://github.com/example/app/issues/{i}", "title": "Retest",
                          "column": "Daily", "state": "Ready for triage", "updatedAt": "v1"} for i in (1, 2)]
        queue = [first, first, second]
        url = first["url"]
        self.assertEqual(self.workday.coverage(queue)["counts"], {"Queued": 2})
        self.assertEqual(self.workday.next_issue(queue, True)["issue_url"], url)
        self.workday.handoff(url, "Pilot tester", "Needs integration")
        self.workday = Workday(self.root / "state")
        self.assertEqual(self.workday.next_issue(queue, True)["issue_url"], second["url"])
        with self.assertRaisesRegex(ValueError, "queue changed"):
            self.workday.start(queue, all_issue_types=True, requested_issue_url=url)
        self.assertEqual(self.workday.coverage()["counts"], {"Parked": 1, "Queued": 1})
        first["updatedAt"] = "v2"
        self.assertEqual(self.workday.coverage(queue)["rows"][0]["disposition"], "Review handoff")
        self.assertEqual(self.workday.decisions()["attention_count"], 1)
        self.workday.handoff(url, undo=True)
        self.assertEqual(self.workday.decisions()["attention_count"], 0)
        self.assertEqual(self.workday.next_issue(queue, True)["issue_url"], url)

    def test_overdue_worker_draft_is_revision_bound_and_skips_shared_guidance(self):
        for number, shared in enumerate((False, True), 1):
            issue = {"url": f"https://github.com/Expensify/App/issues/{number}", "title": "Review selector",
                     "state": "Ready for triage", "column": "Daily", "body": "Verify the selector",
                     "overdue": True, "updatedAt": "2026-12-29T10:00:00Z"}
            if shared:
                note = self.workday.add_issue_note(issue["url"], "Private working context")["note"]
                self.workday.share_issue_note(issue["url"], note["id"], True)
            with mock.patch("workday.threading.Thread.start"):
                run = self.workday.start([issue], all_issue_types=True)["run"]
            message = {"headline": "Selector ready for QA", "status_draft": "Verify the selected vendor."}
            event = {"type": "item.completed", "item": {"type": "agent_message", "text": json.dumps(message)}}
            fake = self.root / "fake-draft-worker"
            fake.write_text(f"#!{sys.executable}\nimport sys\nsys.stdin.read()\nprint({json.dumps(event)!r})\n")
            fake.chmod(0o755)
            self.workday._run(run["id"], issue, str(fake), self.root, "test-model")
            context = self.workday.overdue_context([issue])["context"][issue["url"]]["run"]
            self.assertEqual(context["draft"], None if shared else message["status_draft"])
            self.assertEqual(context["revision"], None if shared else issue["updatedAt"])

    def test_overdue_context_excludes_personal_issues_and_private_notes(self):
        url = "https://github.com/Expensify/App/issues/123"
        self.workday.manual_fistbumps = True
        self.workday.add_issue_note(url, "private note")
        self.workday.handoff(url, owner="@Owner", reason="Waiting on feedback")
        self.assertEqual(self.workday.overdue_context([{"url": url, "title": "FistBump: scheduling"}])["context"][url],
                         {"manual_only": True})
        context = self.workday.overdue_context([{"url": url, "title": "Waiting on feedback"}])
        self.assertEqual(context["context"][url]["handoff"]["owner"], "@Owner")
        self.assertNotIn("private note", json.dumps(context))
        self.assertIsNone(self.workday.status()["run"])

    def test_routed_followup_uses_fresh_evidence_once(self):
        issue = {"url": "https://github.com/Expensify/App/issues/123", "title": "Mileage pilot",
                 "body": "Mileage fix", "state": "Ready for triage", "column": "Daily", "comments": []}
        result = {"outcome": "needs_user", "next_owner": "user", "question": "Confirm it stopped after PR #12 merged?",
                  "next_step": "Check impact", "headline": "Fix merged", "findings": [], "evidence_links": []}
        with mock.patch("workday.threading.Thread.start"):
            parent = self.workday.start([issue], all_issue_types=True)["run"]
            self.workday._finish_run(parent["id"], {"status": "complete", "result_json": json.dumps(result)}, issue, result)
            decision = self.workday.decisions()["decisions"][0]
            self.assertEqual(decision["status"], "ready")
            self.assertEqual(decision["routing"]["owner"], "agent")
            self.assertEqual(self.workday.decisions()["attention_count"], 0)
            self.assertEqual(self.workday.next_issue([issue], True)["issue_url"], issue["url"])
            self.assertTrue(self.workday.next_issue([{**issue, "state": "On hold"}], True, True)["exhausted"])
            self.workday.handoff(issue["url"], reason="Handled elsewhere")
            self.assertTrue(self.workday.next_issue([issue], True, True)["exhausted"])
            self.workday.handoff(issue["url"], undo=True)
            self.workday.pause()
            with self.assertRaisesRegex(ValueError, "paused"):
                self.workday.start([issue], all_issue_types=True, followup_id=decision["id"])
            with self.workday._connect() as db:
                db.execute("UPDATE settings SET value='0' WHERE key='paused'")
            renewed = {**issue, "body": "Fresh retest comment"}
            child = self.workday.start([renewed], all_issue_types=True, followup_id=decision["id"])["run"]
            self.assertEqual(child["parent_run_id"], parent["id"])
            self.workday._finish_run(child["id"], {"status": "complete", "result_json": json.dumps(result)}, renewed, result)
            self.assertEqual(self.workday.decisions()["attention_count"], 1)
            self.assertTrue(self.workday.next_issue([renewed], True, True)["exhausted"])
            closed = next(d for d in self.workday.decisions()["decisions"] if d["id"] == decision["id"])
            self.assertIn("follow-up complete", closed["check_result"])
            self.assertTrue(any("Issue changed" in e["detail"] for e in closed["events"]))

    def test_notification_retry_corrects_checkout_once(self):
        for name in ("Expensify", "Web-Expensify"):
            (self.root / name / ".git").mkdir(parents=True)
        issue = {"url": "https://github.com/Expensify/Expensify/issues/1", "title": "[New Email Design Sys] Update travel notifications",
                 "body": "", "state": "Ready for triage", "column": "Monthly", "comments": []}
        result = {"next_owner": "user", "question": "Can you select a Web-Expensify checkout?", "next_step": "Check reachability",
                  "headline": "Source missing", "findings": [], "evidence_links": []}
        with mock.patch("workday.threading.Thread.start"):
            parent = self.workday.start([issue], repository="Expensify", all_issue_types=True)["run"]
            first = {**result, "question": "Can we confirm it stopped after PR #12?", "next_step": "Check dated reports"}
            self.workday._finish_run(parent["id"], {"status": "complete", "result_json": json.dumps(first)}, issue, first)
            issue["body"] = "Tracker: https://github.com/Expensify/Expensify/issues/455083"
            original = self.workday.decisions()["decisions"][0]
            wrong = self.workday.start([issue], all_issue_types=True, followup_id=original["id"])["run"]
            self.assertEqual(wrong["checkout_name"], "Expensify")
            self.workday._finish_run(wrong["id"], {"status": "complete", "result_json": json.dumps(result)}, issue, result)
            decision = self.workday.decisions()["decisions"][0]
            self.assertEqual(decision["routing"]["checkout"], "Web-Expensify")
            child = self.workday.start([issue], all_issue_types=True, followup_id=decision["id"])["run"]
            self.assertEqual(child["checkout_name"], "Web-Expensify")
            self.workday._finish_run(child["id"], {"status": "complete", "result_json": json.dumps(result)}, issue, result)
            self.assertTrue(self.workday.next_issue([issue], True, True)["exhausted"])

    def test_closing_preview_saves_edits_and_reconciles_verified_closure_once(self):
        issue = {"url": "https://github.com/Expensify/App/issues/1", "title": "Migration", "body": "",
                 "state": "Ready for triage", "column": "Monthly"}
        result = {"next_owner": "user", "question": "Should this issue be closed?", "next_step": "Project wrap-up",
                  "headline": "Implementation complete"}
        with mock.patch("workday.threading.Thread.start"):
            run = self.workday.start([issue], all_issue_types=True)["run"]
        self.workday._finish_run(run["id"], {"status": "complete", "result_json": json.dumps(result)}, issue, result)
        d = self.workday.decisions()["decisions"][0]
        draft = {"reason": "COMPLETED", "body": "Prepared for owner review."}
        self.workday.save_closure_draft(d["id"], draft, None)
        self.workday = Workday(self.root / "state")
        self.assertEqual(self.workday.decisions()["decisions"][0]["closure"]["saved"], draft)
        with self.assertRaisesRegex(ValueError, "changed elsewhere"):
            self.workday.save_closure_draft(d["id"], {**draft, "body": "Other edit"}, None)
        snoozed = self.workday.respond_to_decision(d["id"], "snooze_week")["decision"]
        deadline = datetime.datetime.fromisoformat(snoozed["snoozed_until"])
        self.assertEqual(deadline - datetime.datetime.fromisoformat(snoozed["updated_at"]), datetime.timedelta(days=7))
        self.assertEqual(self.workday.decisions()["attention_count"], 0)
        self.assertTrue(self.workday.next_issue([issue], True, True)["exhausted"])
        self.workday = Workday(self.root / "state")
        self.assertEqual(self.workday.decisions()["decisions"][0]["snoozed_until"], snoozed["snoozed_until"])
        with mock.patch("workday.timestamp", return_value=snoozed["snoozed_until"]):
            resumed = self.workday.decisions()
        self.assertEqual(resumed["attention_count"], 1)
        self.assertEqual(resumed["decisions"][0]["closure"]["saved"], draft)
        checked = {"id": d["id"], "url": issue["url"], "closed_at": "2099-01-01T00:00:00Z", "reason": "NOT_PLANNED"}
        self.assertEqual(self.workday.sync_closed_issues([{**checked, "url": issue["url"]+"2"}])["attention_count"], 1)
        self.assertEqual(self.workday.sync_closed_issues([{**checked, "closed_at": "2000-01-01T00:00:00Z"}])["attention_count"], 1)
        self.assertEqual(self.workday.sync_closed_issues([checked])["attention_count"], 0)
        row = self.workday.sync_closed_issues([checked])["decisions"][0]
        self.assertEqual(row["saved_closure_draft"], draft)
        self.assertEqual(row["response_kind"], "github_closed")
        self.assertEqual(sum("Closed on GitHub (Not planned)" in e["detail"] for e in row["events"]), 1)

    def test_missing_retirement_question_recovers_once_and_respects_dismissal(self):
        issue = {"url": "https://github.com/Expensify/App/issues/1", "title": "[New Email Design Sys] Travel notification",
                 "body": "", "state": "Ready for triage", "column": "Monthly"}
        result = {"headline": "Notification removed", "question": "", "next_owner": "user", "next_step": "Migration superseded by removal",
                  "evidence_links": ["https://github.com/Expensify/App/pull/2"]}
        with mock.patch("workday.threading.Thread.start"):
            run = self.workday.start([issue], all_issue_types=True)["run"]
        self.workday._finish_run(run["id"], {"status": "complete", "result_json": json.dumps(result)}, issue, result)
        self.assertEqual(self.workday.decisions()["attention_count"], 1)
        with self.workday._connect() as db:
            db.execute("DELETE FROM decisions WHERE run_id=?", (run["id"],))
        self.workday = Workday(self.root / "state")
        request = self.workday.decisions()["decisions"][0]
        self.assertIn("obsolete", request["question"])
        self.workday.respond_to_decision(request["id"], "dismiss", "Handled")
        self.workday = Workday(self.root / "state")
        self.assertEqual(self.workday.decisions()["attention_count"], 0)

    def test_dependency_wakes_once_per_day_and_idle_migration_waits(self):
        def issue(n, title):
            return {"url": f"https://github.com/Expensify/Expensify/issues/{n}", "title": title, "body": "",
                    "state": "Ready for triage", "column": "Monthly", "comments": []}
        migration = issue(1, "[New Email Design Sys] Update ChatBot notifications")
        dependency = issue(2, "NetSuite")
        other = issue(3, "Another issue")
        with mock.patch("workday.threading.Thread.start"):
            for row, question in [(migration, "Should the low-priority migration be activated?"),
                                  (dependency, "Run the cohort query once the prerequisites are ready?")]:
                run = self.workday.start([row], all_issue_types=True)["run"]
                result = {"next_owner": "user", "question": question, "next_step": "Check the issue"}
                self.workday._finish_run(run["id"], {"status": "complete", "result_json": json.dumps(result)}, row, result)
            self.assertEqual(self.workday.decisions()["attention_count"], 0)
            self.assertEqual(self.workday.next_issue([migration, other], True)["issue_url"], other["url"])
            self.assertTrue(self.workday.next_issue([dependency], True, True)["exhausted"])
            self.assertEqual(self.workday.coverage([dependency])["rows"][0]["disposition"], "Waiting for prerequisite")
            with self.workday._connect() as db:
                db.execute("UPDATE runs SET started_at='2020-01-01' WHERE issue_url=?", (dependency["url"],))
            self.assertEqual(self.workday.next_issue([dependency], True)["issue_url"], dependency["url"])
            self.assertTrue(self.workday.next_issue([{**dependency, "state": "On hold"}], True, True)["exhausted"])

    def test_query_approval_stays_with_user_even_when_evidence_language_matches(self):
        from workday import evidence_route
        route = evidence_route("Can the operator run the cohort query?", "Check if it stopped after PR #8 merged")
        self.assertEqual(route["owner"], "user")

    def test_local_verification_pins_source_and_persists_without_dispatch(self):
        repo = self.root / "Web-Expensify"
        path = "_tests/integration/examples/SampleTest.php"
        fixture = repo / path
        fixture.parent.mkdir(parents=True)
        fixture.write_text("<?php\nclass SampleTest {\n public function testOldCase() {}\n}\n")
        def git(*args):
            return subprocess.check_output(["git", "-C", str(repo), *args], stderr=subprocess.PIPE).decode().strip()
        git("init", "-q")
        git("add", ".")
        git("-c", "user.email=a@example.com", "-c", "user.name=Test", "-c", "commit.gpgsign=false", "commit", "-qm", "fixture")
        sha = git("rev-parse", "HEAD")
        fixture.write_text("<?php\nclass SampleTest {\n public function testNewCase() {}\n}\n")
        git("-c", "user.email=a@example.com", "-c", "user.name=Test", "-c", "commit.gpgsign=false", "commit", "-qam", "updated")
        url = "https://github.com/example/demo/issues/1"
        issue = {"url": url, "title": "Flaky fixture", "body": "", "state": "Ready for triage", "column": "Daily"}
        result = {"next_owner": "agent", "evidence_links": [f"https://github.com/Expensify/Web-Expensify/blob/{sha}/{path}#L2"]}
        with self.workday._connect() as db:
            db.execute("""INSERT INTO runs(id, issue_url,title,column_name,status,started_at,model,checkout_name,
                       parent_run_id,result_json,snapshot_digest) VALUES ('child',?,'Fixture','Daily','complete',
                       '2026-12-28','test-model','Web-Expensify','parent',?,?)""",
                       (url,json.dumps(result),self.workday._snapshot_digest(issue)))
        self.assertTrue(self.workday.issue(url)["runs"][0]["can_verify_local"])
        report = self.workday.verify_local("child", issue)["local_verification"]
        self.assertEqual(report["methods"], ["testOldCase"])
        self.assertFalse(report["same_fixture_at_head"])
        self.assertFalse(report["test_executed"])
        self.assertEqual(Workday(self.root / "state").issue(url)["runs"][0]["local_verification"], report)
        with self.assertRaisesRegex(ValueError, "changed"):
            self.workday.verify_local("child", {**issue, "body":"changed"})
        self.workday.handoff(url, reason="Parked")
        with self.assertRaisesRegex(ValueError, "parked"):
            self.workday.verify_local("child", issue)
        self.assertEqual(self.workday.issue(url)["total"], 1)

    def test_ready_batch_keeps_original_members_and_refreshes_priority(self):
        queue = [{"url": f"https://github.com/example/demo/issues/{i}", "title": "Check", "column": "Daily",
                  "state": "Ready for triage", "body": ""} for i in range(7)]
        with mock.patch("workday.threading.Thread.start"):
            first = self.workday.start(queue[:6] + queue[:1], all_issue_types=True, dispatch=True, dispatch_scope="ready")
            self.assertEqual(first["dispatch"]["max_runs"], 6)
            run = first["run"]
            self.workday.handoff(queue[2]["url"], reason="Someone else owns it")
            refreshed = [queue[6], queue[2], *reversed(queue[:6])]
            for expected in (5, 4, 3, 1):
                self.workday._update(run["id"], status="complete")
                self.workday = Workday(self.root / "state")
                self.assertEqual(self.workday.next_issue(refreshed, True)["issue_url"], queue[expected]["url"])
                run = self.workday.start(refreshed, all_issue_types=True, automatic_after_run_id=run["id"])["run"]
                self.assertEqual(run["issue_url"], queue[expected]["url"])
            self.workday._update(run["id"], status="complete")
            self.assertTrue(self.workday.next_issue(refreshed, True, allow_empty=True)["exhausted"])
            self.assertFalse(self.workday.stop_dispatch(first["dispatch"]["id"], run["id"])["dispatch"]["active"])
            self.assertEqual(self.workday.next_issue(refreshed, True)["issue_url"], queue[6]["url"])

    def test_prior_day_runner_blocker_respects_changed_evidence_and_new_guidance(self):
        now = datetime.datetime.now(datetime.timezone.utc)
        yesterday = (now - datetime.timedelta(days=1)).isoformat()
        older = (now - datetime.timedelta(days=2)).isoformat()
        url = "https://github.com/example/demo/issues/5"
        row = {"url": url, "title": "Integration failure", "column": "Daily", "state": "Ready for triage",
               "updatedAt": older}
        report = {"source_verified": True, "test_executed": False, "runner_unsupported": True,
                  "next_action": "Use an approved runner.", "at": yesterday}
        with self.workday._connect() as db:
            db.execute("""INSERT INTO runs(id,issue_url,title,column_name,status,started_at,model)
                          VALUES ('r',?,'Fixture','Daily','complete',?,'test-model')""",(url,yesterday))
            db.execute("INSERT INTO local_verifications VALUES ('r',?)",(json.dumps(report),))
        with mock.patch.object(self.workday, "_known_web_target_policy", return_value=True):
            self.assertIn("Waiting for test runner", self.workday.coverage([row])["counts"])
            self.assertTrue(self.workday.next_issue([row], True, True)["exhausted"])
            with self.assertRaisesRegex(ValueError, "No untried"):
                self.workday.start([row], all_issue_types=True)
            self.assertEqual(self.workday.next_issue([{**row,"updatedAt":now.isoformat()}], True)["issue_url"], url)
            note = self.workday.add_issue_note(url, "A runner is available.")["note"]
            self.workday.share_issue_note(url, note["id"], True)
            self.assertEqual(self.workday.next_issue([row], True)["issue_url"], url)

    def test_personal_fistbumps_skip_dispatch_and_retire_existing_request(self):
        issue = {"url":"https://github.com/example/app/issues/1", "title":"FistBump: A + B", "body":"",
                 "column":"Weekly", "state":"Ready for triage"}
        other = {**issue, "url":"https://github.com/example/app/issues/2", "title":"Fix FistBump display"}
        with mock.patch("workday.threading.Thread.start"):
            run = self.workday.start([issue], all_issue_types=True)["run"]
        self.workday._update(run["id"], status="complete")
        self.workday.create_demo_decision(run["id"], issue)
        self.assertEqual(self.workday.decisions()["attention_count"], 1)
        (self.workday.state_dir / "manual-fistbumps").touch()
        self.workday = Workday(self.workday.state_dir)
        self.assertEqual(self.workday.coverage([issue,other])["counts"], {"Handled by you":1,"Queued":1})
        self.assertEqual(self.workday.decisions()["decisions"], [])
        for title in ("FistBump: New + Person", "[Weekly] FIST BUMP: New + Person", "[FistBump] A + B"):
            new = {**issue, "url":"https://github.com/example/app/issues/3", "title":title}
            self.assertEqual(self.workday.next_issue([new,other], True)["issue_url"],other["url"])
            with self.assertRaisesRegex(ValueError,"No untried"):
                self.workday.start([new], all_issue_types=True)
        with self.assertRaisesRegex(ValueError,"handled by you"):
            self.workday.recheck_comments(run["id"], issue)
        self.assertFalse(self.workday.issue(issue["url"])["runs"][0]["can_recheck_comments"])
        self.assertEqual(self.workday.issue(issue["url"])["total"], 1)

    def test_temporary_estimated_daily_ceiling_returns_to_75_on_january_first(self):
        with mock.patch("workday.local_day_key", return_value="2026-12-28"):
            self.assertEqual(daily_default_usd(), Decimal("150.00"))
            self.assertEqual(self.workday.budget()["daily_usd_limit"], 150.0)
        with mock.patch("workday.local_day_key", return_value="2027-01-01"):
            self.assertEqual(daily_default_usd(), Decimal("75.00"))
            self.assertEqual(self.workday.budget()["daily_usd_limit"], 75.0)

    def test_daily_review_uses_saved_metrics_without_note_contents(self):
        first = "https://github.com/Expensify/App/issues/110457"
        second = "https://github.com/Expensify/App/issues/110458"
        self.workday.add_issue_note(first, "Private local correction")
        with self.workday._connect() as db:
            db.execute("""INSERT INTO runs (id, issue_url, title, column_name, status, started_at,
                          ended_at, model, input_tokens, cached_input_tokens, output_tokens)
                          VALUES ('complete-run', ?, 'First', 'Daily', 'complete',
                          '2026-12-28T10:00:00+00:00', '2026-12-28T10:02:00+00:00',
                          'test-model', 100, 40, 20)""", (first,))
            db.execute("""INSERT INTO runs (id, issue_url, title, column_name, status, started_at,
                          ended_at, model, input_tokens, cached_input_tokens, output_tokens)
                          VALUES ('failed-run', ?, 'Second', 'Weekly', 'failed',
                          '2026-12-28T11:00:00+00:00', '2026-12-28T11:00:30+00:00',
                          'test-model', 50, 0, 10)""", (second,))
        with mock.patch("workday.local_day_start", return_value="2026-12-28T00:00:00+00:00"):
            review = self.workday.daily_review()
        self.assertEqual((review["runs"], review["issues"], review["elapsed_seconds"]), (2, 2, 150))
        self.assertEqual((review["input_tokens"], review["cached_input_tokens"], review["output_tokens"]), (150, 40, 30))
        self.assertEqual((review["statuses"]["complete"], review["statuses"]["failed"]), (1, 1))
        self.assertEqual(review["pending_questions"], 0)
        self.assertNotIn("Private local correction", json.dumps(review))

    def test_codex_output_schemas_require_every_property(self):
        for schema in (RESULT_SCHEMA, IMPLEMENTATION_RESULT_SCHEMA):
            self.assertEqual(set(schema["required"]), set(schema["properties"]))

    def test_picks_first_ready_issue_in_queue_order_and_does_not_start_it_twice(self):
        queue = [
            {"url": "https://github.com/Expensify/Expensify/issues/1", "title": "[HOLD] [BugBot] One", "column": "Daily", "state": "On hold"},
            {"url": "https://github.com/Expensify/Expensify/issues/2", "title": "Other issue", "column": "Daily", "state": "Ready for triage"},
            {"url": "https://github.com/Expensify/Expensify/issues/3", "title": "[bUgBoT] Three", "column": "Weekly", "state": "Ready for triage"},
        ]
        with mock.patch("workday.threading.Thread.start"):
            first = self.workday.start(queue, all_issue_types=True)["run"]
            second = self.workday.start(queue, all_issue_types=True)["run"]
        self.assertEqual(first["id"], second["id"])
        self.assertEqual(first["issue_url"], queue[1]["url"])
        self.assertEqual(first["checkout_name"], self.root.name)
        self.assertEqual(first["model"], "test-model")
        self.assertEqual(first["status"], "running")
        self.assertTrue(self.workday.pause()["paused"])

        restarted = Workday(self.root / "state")
        self.assertEqual(restarted.status()["run"]["status"], "interrupted")
        with mock.patch("workday.threading.Thread.start"):
            next_run = restarted.start(queue, all_issue_types=True)["run"]
        self.assertEqual(next_run["issue_url"], queue[2]["url"])
        self.assertEqual(next_run["checkout_name"], self.root.name)
        restarted = Workday(self.root / "state")
        with self.assertRaisesRegex(ValueError, "No untried"):
            restarted.start(queue, all_issue_types=True)

    def test_pause_now_stops_streaming_worker_and_resume_rechecks_queue(self):
        issue = {"url": "https://github.com/Expensify/Expensify/issues/41", "title": "[BugBot] Pause test",
                 "body": "Synthetic issue", "column": "Daily", "state": "Ready for triage"}
        fake_codex = self.root / "fake-streaming-codex"
        fake_codex.write_text(
            f"#!{sys.executable}\nimport json, sys, time\nsys.stdin.read()\n"
            "print(json.dumps({'type': 'thread.started', 'thread_id': 'pause-session'}), flush=True)\n"
            "while True: time.sleep(0.1)\n"
        )
        fake_codex.chmod(0o755)
        with mock.patch("workday.shutil.which", return_value=str(fake_codex)):
            run = self.workday.start([issue], all_issue_types=True)["run"]
        for _ in range(150):
            if self.workday.status()["run"]["session_id"] == "pause-session":
                break
            time.sleep(0.02)
        self.assertEqual(self.workday.status()["run"]["session_id"], "pause-session")
        self.assertTrue(self.workday.pause_now()["paused"])
        self.assertTrue(self.workday.pause_now()["paused"])
        for _ in range(150):
            if self.workday.status()["run"]["status"] == "interrupted":
                break
            time.sleep(0.02)
        stopped = self.workday.status()["run"]
        self.assertEqual(stopped["status"], "interrupted")
        self.assertIn("Paused by you", stopped["error"])
        self.assertIsNone(self.workday._process)
        self.assertGreater(self.workday.budget()["estimated_counted_usd"], 0)

        restarted = Workday(self.root / "state")
        self.assertTrue(restarted.status()["paused"])
        with self.assertRaisesRegex(ValueError, "No untried"):
            restarted.next_issue([{**issue, "state": "On hold"}], all_issue_types=True)
        self.assertEqual(restarted.next_issue([issue], all_issue_types=True)["issue_url"], issue["url"])
        with mock.patch("workday.threading.Thread.start"):
            resumed = restarted.start([{**issue, "comments": []}], all_issue_types=True,
                                      requested_issue_url=issue["url"])["run"]
        self.assertNotEqual(resumed["id"], run["id"])
        self.assertFalse(restarted.status()["paused"])

    def test_pause_before_process_spawn_records_no_usage_and_retries_on_resume(self):
        issue = {"url": "https://github.com/Expensify/Expensify/issues/42", "title": "[BugBot] Before spawn",
                 "body": "Synthetic issue", "column": "Daily", "state": "Ready for triage"}
        with mock.patch("workday.threading.Thread.start"):
            run = self.workday.start([issue], all_issue_types=True)["run"]
        self.assertTrue(self.workday.pause_now()["paused"])
        sentinel = self.root / "unexpected-codex-start"
        fake_codex = self.root / "fake-codex-before-spawn"
        fake_codex.write_text(f"#!{sys.executable}\nfrom pathlib import Path\nPath({str(sentinel)!r}).touch()\n")
        fake_codex.chmod(0o755)
        self.workday._run(run["id"], issue, str(fake_codex), self.root, "test-model")
        stopped = self.workday.status()["run"]
        self.assertEqual(stopped["status"], "interrupted")
        self.assertIn("no tokens spent", stopped["error"])
        self.assertFalse(sentinel.exists())
        self.assertEqual(self.workday.next_issue([issue], all_issue_types=True)["issue_url"], issue["url"])

    def test_automatic_followup_requires_latest_completed_triage_and_respects_pause(self):
        first = {"url": "https://github.com/Expensify/Expensify/issues/51", "title": "First",
                 "body": "", "column": "Daily", "state": "Ready for triage"}
        second = {**first, "url": "https://github.com/Expensify/Expensify/issues/52", "title": "Second"}
        third = {**first, "url": "https://github.com/Expensify/Expensify/issues/53", "title": "Third"}
        with mock.patch("workday.threading.Thread.start"):
            initial = self.workday.start([first, second, third], all_issue_types=True, dispatch=True)["run"]
            self.workday._update(initial["id"], status="complete", ended_at="2026-12-28T12:00:00+00:00")
            with self.assertRaisesRegex(ValueError, "batch is no longer ready"):
                self.workday.start([first, second, third], all_issue_types=True,
                                   automatic_after_run_id="missing")
            followup = self.workday.start([first, second, third], all_issue_types=True,
                                          automatic_after_run_id=initial["id"])["run"]
        self.assertEqual(followup["issue_url"], second["url"])
        self.assertNotEqual(followup["id"], initial["id"])
        dispatch_id = self.workday.status()["dispatch"]["id"]
        self.assertTrue(self.workday.stop_dispatch(dispatch_id, initial["id"], "Stale tab error")["dispatch"]["active"])
        self.workday._update(followup["id"], status="complete", ended_at="2026-12-28T12:01:00+00:00")
        with self.assertRaisesRegex(ValueError, "batch is no longer ready"):
            self.workday.start([first, second, third], all_issue_types=True,
                               automatic_after_run_id=initial["id"])
        self.workday.pause_now()
        with self.assertRaisesRegex(ValueError, "Workday was paused"):
            self.workday.start([first, second, third], all_issue_types=True,
                               automatic_after_run_id=followup["id"])
        self.assertEqual(self.workday.status()["run"]["id"], followup["id"])

    def test_automatic_followup_rechecks_hold_and_daily_allowance(self):
        first = {"url": "https://github.com/Expensify/Expensify/issues/61", "title": "First",
                 "body": "", "column": "Daily", "state": "Ready for triage"}
        held = {**first, "url": "https://github.com/Expensify/Expensify/issues/62", "title": "[HOLD] Second",
                "state": "On hold"}
        weekly = {**first, "url": "https://github.com/Expensify/Expensify/issues/63", "title": "Weekly",
                  "column": "Weekly"}
        with mock.patch("workday.threading.Thread.start"):
            initial = self.workday.start([first], all_issue_types=True, dispatch=True)["run"]
            self.workday._update(initial["id"], status="complete", ended_at="2026-12-28T12:00:00+00:00")
            with mock.patch.object(self.workday, "_budget", return_value={"can_start_usd": False}):
                with self.assertRaisesRegex(ValueError, "allowance has no room"):
                    self.workday.start([first, held, weekly], all_issue_types=True,
                                       automatic_after_run_id=initial["id"])
            followup = self.workday.start([first, held, weekly], all_issue_types=True,
                                          automatic_after_run_id=initial["id"])["run"]
        self.assertEqual(followup["issue_url"], weekly["url"])

    def test_dispatch_survives_restart_and_stops_after_four_runs(self):
        queue = [{"url": f"https://github.com/Expensify/Expensify/issues/{number}", "title": f"Issue {number}",
                  "body": "", "column": "Daily", "state": "Ready for triage"} for number in range(71, 76)]
        with mock.patch("workday.threading.Thread.start"):
            run = self.workday.start(queue, all_issue_types=True, dispatch=True)["run"]
            dispatch_id = self.workday.status()["dispatch"]["id"]
            self.assertEqual(self.workday.status()["dispatch"]["remaining"], 3)
            for expected in range(2, 5):
                self.workday._update(run["id"], status="complete", ended_at="2026-12-28T12:00:00+00:00")
                restarted = Workday(self.root / "state")
                self.assertTrue(restarted.status()["dispatch"]["active"])
                self.assertEqual(restarted.status()["dispatch"]["id"], dispatch_id)
                run = restarted.start(queue, all_issue_types=True, automatic_after_run_id=run["id"])["run"]
                self.assertEqual(restarted.status()["dispatch"]["started"], expected)
                self.workday = restarted
            self.workday._update(run["id"], status="complete", ended_at="2026-12-28T12:00:00+00:00")
        finished = self.workday.status()["dispatch"]
        self.assertFalse(finished["active"])
        self.assertEqual((finished["started"], finished["remaining"]), (4, 0))
        self.assertEqual(finished["reason"], "Batch complete")
        with self.assertRaisesRegex(ValueError, "batch is no longer ready"):
            self.workday.start(queue, all_issue_types=True, automatic_after_run_id=run["id"])

    def test_dispatch_stops_on_pause_error_or_new_day(self):
        issue = {"url": "https://github.com/Expensify/Expensify/issues/81", "title": "Issue",
                 "body": "", "column": "Daily", "state": "Ready for triage"}
        with mock.patch("workday.threading.Thread.start"):
            run = self.workday.start([issue], all_issue_types=True, dispatch=True)["run"]
        dispatch_id = self.workday.status()["dispatch"]["id"]
        self.workday._update(run["id"], status="failed", ended_at="2026-12-28T12:00:00+00:00")
        self.assertFalse(self.workday.status()["dispatch"]["active"])
        self.assertIn("without completing", self.workday.status()["dispatch"]["reason"])
        self.assertFalse(self.workday.stop_dispatch(dispatch_id, run["id"], "No eligible issue remained")["dispatch"]["active"])
        self.assertEqual(self.workday.status()["dispatch"]["reason"], "No eligible issue remained")
        with mock.patch("workday.local_day_key", return_value="2026-12-29"):
            self.assertFalse(self.workday.status()["dispatch"]["active"])

    def test_dispatch_waits_for_new_start_after_local_day_changes(self):
        issue = {"url": "https://github.com/Expensify/Expensify/issues/91", "title": "Issue",
                 "body": "", "column": "Daily", "state": "Ready for triage"}
        with mock.patch("workday.threading.Thread.start"):
            run = self.workday.start([issue], all_issue_types=True, dispatch=True)["run"]
        self.workday._update(run["id"], status="complete", ended_at="2026-12-28T12:00:00+00:00")
        with mock.patch("workday.local_day_key", return_value="2026-12-29"):
            state = self.workday.status()["dispatch"]
            self.assertFalse(state["active"])
            self.assertIn("new local day", state["reason"])

    def test_pause_stops_durable_batch_and_restart_does_not_retry_active_worker(self):
        issue = {"url": "https://github.com/Expensify/Expensify/issues/92", "title": "Issue",
                 "body": "", "column": "Daily", "state": "Ready for triage"}
        with mock.patch("workday.threading.Thread.start"):
            run = self.workday.start([issue], all_issue_types=True, dispatch=True)["run"]
        self.assertFalse(self.workday.pause_now()["dispatch"]["active"])
        restarted = Workday(self.root / "state")
        self.assertEqual(restarted.status()["run"]["status"], "interrupted")
        self.assertFalse(restarted.status()["dispatch"]["active"])
        self.assertTrue(restarted.status()["paused"])

    def test_rejects_missing_or_invalid_queue(self):
        with self.assertRaisesRegex(ValueError, "queue must be"):
            self.workday.start(None)
        with self.assertRaisesRegex(ValueError, "all_issue_types"):
            self.workday.start([], all_issue_types="true")
        with self.assertRaisesRegex(ValueError, "No untried"):
            self.workday.start([{"url": "https://evil.example/issues/1", "title": "[BugBot]", "column": "Daily", "state": "Ready for triage"}])

    def test_old_extension_start_remains_bugbot_only_until_reload(self):
        general = {"url": "https://github.com/Expensify/Expensify/issues/201", "title": "General issue", "body": "", "column": "Daily", "state": "Ready for triage"}
        bugbot = {**general, "url": "https://github.com/Expensify/Expensify/issues/202", "title": "[BugBot] Alert"}
        with mock.patch("workday.threading.Thread.start"):
            run = self.workday.start([general, bugbot])["run"]
        self.assertEqual(run["issue_url"], bugbot["url"])

    def test_next_issue_fetches_only_selected_discussion_and_start_checks_selection(self):
        first = {"url": "https://github.com/Expensify/Expensify/issues/801", "title": "[HOLD] First", "body": "", "column": "Daily", "state": "On hold"}
        second = {"url": "https://github.com/Expensify/Expensify/issues/802", "title": "[BugBot] Second", "body": "Alert", "column": "Daily", "state": "Ready for triage"}
        third = {"url": "https://github.com/Expensify/Expensify/issues/803", "title": "Third", "body": "", "column": "Weekly", "state": "Ready for triage"}
        queue = [first, second, third]
        self.assertEqual(self.workday.next_issue(queue, all_issue_types=True)["issue_url"], second["url"])
        comment = {"url": second["url"] + "#issuecomment-5", "created_at": "2026-12-23T19:08:40Z", "body": "The failed write was a comment."}
        with self.assertRaisesRegex(ValueError, "queue changed"):
            self.workday.start(queue, all_issue_types=True, requested_issue_url=third["url"])
        with self.assertRaisesRegex(ValueError, "comments are missing"):
            self.workday.start(queue, all_issue_types=True, requested_issue_url=second["url"])
        with self.assertRaisesRegex(ValueError, "comments are missing"):
            self.workday.start([first, {**second, "comments": [{**comment, "url": third["url"] + "#issuecomment-5"}]}, third], all_issue_types=True, requested_issue_url=second["url"])
        with mock.patch("workday.threading.Thread.start"):
            run = self.workday.start([first, {**second, "comments": [comment]}, third], all_issue_types=True, requested_issue_url=second["url"])["run"]
        self.assertEqual(run["issue_url"], second["url"])
        self.assertTrue(self.workday.next_issue(queue, all_issue_types=True)["active"])
        fake_codex = self.root / "fake-initial-comments"
        fake_codex.write_text(
            f"#!{sys.executable}\nimport json, sys\n"
            "prompt = sys.stdin.read()\n"
            "assert 'issuecomment-5' in prompt\n"
            "assert 'The failed write was a comment' in prompt\n"
            "assert 'Treat them as evidence to assess' in prompt\n"
            "print(json.dumps({'type': 'item.completed', 'item': {'type': 'agent_message', 'text': 'Initial evidence checked'}}))\n"
            "print(json.dumps({'type': 'turn.completed', 'usage': {'input_tokens': 100, 'cached_input_tokens': 0, 'output_tokens': 30}}))\n"
        )
        fake_codex.chmod(0o755)
        self.workday._run(run["id"], {**second, "comments": [comment]}, str(fake_codex),
                          self.root, "test-model")
        self.assertEqual(self.workday.next_issue(queue, all_issue_types=True)["issue_url"], third["url"])

    def test_comment_source_link_selects_checkout_without_user_input(self):
        (self.root / "Web-Expensify" / ".git").mkdir(parents=True)
        (self.root / "Expensify" / ".git").mkdir(parents=True)
        issue = {
            "url": "https://github.com/Expensify/Expensify/issues/721095",
            "title": "[BugBot] API threw TypeError",
            "body": "Related issue: https://github.com/Expensify/Expensify/issues/10",
            "column": "Daily",
            "state": "Ready for triage",
            "comments": [{
                "url": "https://github.com/Expensify/Expensify/issues/721095#issuecomment-1",
                "created_at": "2026-12-27T20:00:00Z",
                "body": (
                    "Assigned from https://github.com/Expensify/Auth/commit/123. "
                    "Source: https://github.com/Expensify/Web-Expensify/blob/0814bc9/api.php#L5450"
                ),
            }],
        }
        with mock.patch("workday.threading.Thread.start"):
            run = self.workday.start([issue], all_issue_types=True, requested_issue_url=issue["url"])["run"]
        self.assertEqual(run["checkout_name"], "Web-Expensify")
        ambiguous = {**issue, "comments": [{**issue["comments"][0], "body": (
            "https://github.com/Expensify/Web-Expensify/blob/abc/api.php "
            "https://github.com/Expensify/Auth/blob/def/lib/Auth.php"
        )}]}
        self.assertIsNone(Workday._select_checkout(self.root, ambiguous))
        self.assertEqual(Workday._select_checkout(self.root, ambiguous, "Web-Expensify").name, "Web-Expensify")

    def test_tokens_are_reported_without_a_second_start_gate(self):
        first = {"url": "https://github.com/Expensify/Expensify/issues/101", "title": "[BugBot] First", "body": "", "column": "Daily", "state": "Ready for triage"}
        second = {**first, "url": "https://github.com/Expensify/Expensify/issues/102", "title": "[BugBot] Second"}
        self.assertEqual(self.workday.budget()["reported_tokens"], 0)
        self.assertTrue(self.workday.budget()["can_start"])
        with mock.patch("workday.threading.Thread.start"):
            run = self.workday.start([first])["run"]
        self.assertEqual((run["reserved_tokens"], run["checkout_name"]), (500_000, self.root.name))
        budget = self.workday.budget()
        self.assertEqual((budget["counted_tokens"], budget["reported_tokens"], budget["incomplete_runs"]), (500_000, 0, 1))
        self.assertTrue(budget["can_start"])
        self.workday._update(run["id"], status="complete", input_tokens=1_100_000, output_tokens=5_000)
        budget = self.workday.budget()
        self.assertEqual((budget["counted_tokens"], budget["reported_tokens"]), (1_105_000, 1_105_000))
        self.assertEqual(budget["issues"][0]["reported_tokens"], 1_105_000)
        self.assertTrue(budget["can_start"])
        with mock.patch("workday.threading.Thread.start"):
            second_run = self.workday.start([first, second])["run"]
        self.assertNotEqual(second_run["id"], run["id"])
        self.assertTrue(self.workday.budget()["can_start"])
        self.workday._update(second_run["id"], status="complete")
        self.assertTrue(self.workday.budget()["can_start"])
        self.assertEqual(self.workday.status()["run"]["status"], "complete")
        with mock.patch("workday.threading.Thread.start"):
            third = self.workday.start([{**second, "url": "https://github.com/Expensify/Expensify/issues/103"}])["run"]
        self.assertEqual(third["issue_url"], "https://github.com/Expensify/Expensify/issues/103")

    def test_estimated_dollars_block_new_starts_until_user_approves_more(self):
        issue = {"url": "https://github.com/Expensify/Expensify/issues/301", "title": "[BugBot] First", "body": "", "column": "Daily", "state": "Ready for triage"}
        next_issue = {**issue, "url": "https://github.com/Expensify/Expensify/issues/302"}
        with mock.patch.dict("workday.MODEL_RATES", {"test-model": {"input": "100", "cached": "100", "output": "100"}}):
            with mock.patch("workday.threading.Thread.start"):
                run = self.workday.start([issue])["run"]
            self.assertEqual(self.workday.budget()["daily_usd_limit"], 150.0)
            self.assertEqual(self.workday.budget()["estimated_counted_usd"], 50.0)
            self.workday._update(run["id"], status="complete", input_tokens=1_100_000, cached_input_tokens=0, output_tokens=0)
            self.assertEqual(self.workday.budget()["estimated_reported_usd"], 110.0)
            self.assertFalse(self.workday.budget()["can_start_usd"])
            with self.assertRaisesRegex(ValueError, "estimated Workday spend"):
                self.workday.start([next_issue])
            with self.assertRaisesRegex(ValueError, "whole cents"):
                self.workday.approve_additional_spend("1.001")
            budget = self.workday.approve_additional_spend("35.00")
            self.assertEqual((budget["daily_usd_limit"], budget["can_start_usd"]), (185.0, True))
            with mock.patch("workday.threading.Thread.start"):
                self.assertEqual(self.workday.start([next_issue])["run"]["issue_url"], next_issue["url"])
            self.assertEqual(Workday(self.root / "state").budget()["daily_usd_limit"], 185.0)

    def test_estimate_uses_uncached_cached_and_output_tokens(self):
        rates = {"input": "0.20", "cached": "0.02", "output": "0.75"}
        self.assertEqual(estimated_usd(464_466, 376_448, 2_351, rates), Decimal("0.026896"))

    def test_approved_increase_applies_only_to_the_local_day(self):
        with mock.patch("workday.local_day_key", return_value="2026-12-27"):
            self.assertEqual(self.workday.approve_additional_spend("25.00")["daily_usd_limit"], 100.0)
        with mock.patch("workday.local_day_key", return_value="2026-12-28"):
            self.assertEqual(self.workday.budget()["daily_usd_limit"], 150.0)

    def test_unpriced_model_cannot_start(self):
        issue = {"url": "https://github.com/Expensify/Expensify/issues/303", "title": "[BugBot] Alert", "body": "", "column": "Daily", "state": "Ready for triage"}
        with mock.patch.dict(os.environ, {"K2_WORKDAY_MODEL": "unpriced-model"}):
            with self.assertRaisesRegex(ValueError, "No reviewed estimated price"):
                self.workday.start([issue])

    def test_checkout_is_inferred_from_one_repo_or_explicitly_selected(self):
        parent = self.root / "repos"
        (parent / ".git").mkdir(parents=True)
        for name in ("Auth", "App"):
            (parent / name / ".git").mkdir(parents=True)
        issue = {"body": "See https://github.com/Expensify/Auth/commit/abc"}
        self.assertEqual(Workday._select_checkout(parent, issue).name, "Auth")
        self.assertIsNone(Workday._select_checkout(parent, {"body": "No repository link"}))
        self.assertIsNone(Workday._select_checkout(parent, {"body": issue["body"] + " https://github.com/Expensify/App/pull/2"}))
        self.assertEqual(Workday._select_checkout(parent, issue, "App").name, "App")
        with self.assertRaisesRegex(ValueError, "was not found"):
            Workday._select_checkout(parent, issue, "Missing")
        with self.assertRaisesRegex(ValueError, "Repository must be"):
            Workday._select_checkout(parent, issue, "../Auth")

    def test_general_issue_uses_isolated_triage_and_saves_its_type(self):
        issue = {"url": "https://github.com/Expensify/Expensify/issues/104", "title": "Investigate slow query", "body": "A query became slow", "column": "Daily", "state": "Ready for triage"}
        parent = self.root / "repos"
        (parent / "Auth" / ".git").mkdir(parents=True)
        with mock.patch.dict(os.environ, {"K2_WORKDAY_ROOT": str(parent)}), mock.patch("workday.threading.Thread.start"):
            run = self.workday.start([issue], all_issue_types=True)["run"]
        self.assertEqual(run["checkout_name"], "triage-workspace")
        fake_codex = self.root / "fake-general-codex"
        result = {"outcome": "triaged", "issue_type": "Query performance", "headline": "Query needs a focused performance check", "findings": ["The issue reports a slow query."], "next_step": "Identify the query and compare timings", "next_owner": "agent", "question": "", "evidence_links": [issue["url"]]}
        fake_codex.write_text(
            f"#!{sys.executable}\nimport json, sys\n"
            "assert sys.argv.count('--skip-git-repo-check') == 1\n"
            "prompt = sys.stdin.read()\n"
            "assert 'Triage https://github.com/Expensify/Expensify/issues/104' in prompt\n"
            "assert '$investigate-bugbot-issue' not in prompt\n"
            "assert 'Do not investigate beyond triage' in prompt\n"
            f"print(json.dumps({{'type': 'item.completed', 'item': {{'type': 'agent_message', 'text': json.dumps({result!r})}}}}))\n"
            "print(json.dumps({'type': 'turn.completed', 'usage': {'input_tokens': 120, 'cached_input_tokens': 20, 'output_tokens': 40}}))\n"
        )
        fake_codex.chmod(0o755)
        self.workday._run(run["id"], issue, str(fake_codex), self.workday.state_dir / "triage-workspace", "test-model")
        saved = self.workday.status()["run"]
        self.assertEqual(saved["status"], "complete")
        self.assertEqual(saved["result"]["issue_type"], "Query performance")
        self.assertEqual(self.workday.decisions()["attention_count"], 0)

    def test_general_issue_selects_one_linked_local_checkout_automatically(self):
        parent = self.root / "repos"
        for name in ("Auth", "App"):
            (parent / name / ".git").mkdir(parents=True)
        issue = {
            "url": "https://github.com/Expensify/Expensify/issues/106",
            "title": "Investigate slow auth request",
            "body": "Related change: https://github.com/Expensify/Auth/pull/123",
            "column": "Daily", "state": "Ready for triage",
        }
        with mock.patch.dict(os.environ, {"K2_WORKDAY_ROOT": str(parent)}), mock.patch("workday.threading.Thread.start"):
            run = self.workday.start([issue], all_issue_types=True)["run"]
        self.assertEqual(run["checkout_name"], "Auth")

    def test_ambiguous_bugbot_starts_with_issue_level_triage(self):
        parent = self.root / "repos"
        for name in ("Auth", "App"):
            (parent / name / ".git").mkdir(parents=True)
        issue = {
            "url": "https://github.com/Expensify/Expensify/issues/105",
            "title": "[BugBot] Alert",
            "body": "See https://github.com/Expensify/Auth/pull/1 and https://github.com/Expensify/App/pull/2",
            "column": "Daily", "state": "Ready for triage",
        }
        with mock.patch.dict(os.environ, {"K2_WORKDAY_ROOT": str(parent)}), mock.patch("workday.threading.Thread.start"):
            run = self.workday.start([issue], all_issue_types=True)["run"]
        self.assertEqual(run["checkout_name"], "triage-workspace")
        fake_codex = self.root / "fake-bugbot-triage"
        fake_codex.write_text(
            f"#!{sys.executable}\nimport json, sys\n"
            "assert sys.argv.count('--skip-git-repo-check') == 1\n"
            "prompt = sys.stdin.read()\n"
            "assert 'Triage BugBot report' in prompt\n"
            "assert '$investigate-bugbot-issue' not in prompt\n"
            "assert 'No local source checkout was identified' in prompt\n"
            "print(json.dumps({'type': 'item.completed', 'item': {'type': 'agent_message', 'text': 'Triage saved'}}))\n"
            "print(json.dumps({'type': 'turn.completed', 'usage': {'input_tokens': 100, 'cached_input_tokens': 0, 'output_tokens': 30}}))\n"
        )
        fake_codex.chmod(0o755)
        self.workday._run(run["id"], issue, str(fake_codex), self.workday.state_dir / "triage-workspace", "test-model")
        self.assertEqual(self.workday.status()["run"]["status"], "complete")

    def test_source_followup_uses_fresh_issue_and_local_checkout_once(self):
        root = self.root / "repos"
        for name in ("Web-Expensify", "Auth"):
            (root / name / ".git").mkdir(parents=True)
        issue = {
            "url": "https://github.com/Expensify/Expensify/issues/720562",
            "title": "[BugBot] API limit alert",
            "body": "See https://github.com/Expensify/Web-Expensify/pull/1 and https://github.com/Expensify/Auth/pull/2",
            "column": "Daily", "state": "Ready for triage",
        }
        result = {
            "outcome": "triaged", "issue_type": "GitHub API throttling", "headline": "Chore failed",
            "findings": ["The issue reports an API limit."],
            "next_step": "Inspect the comment call in Web-Expensify source.",
            "next_owner": "user", "question": "Which authorized Web-Expensify checkout should be used?",
            "evidence_links": [issue["url"]],
        }
        with mock.patch.dict(os.environ, {"K2_WORKDAY_ROOT": str(root)}), mock.patch("workday.threading.Thread.start"):
            parent = self.workday.start([issue], all_issue_types=True)["run"]
            self.assertEqual(parent["checkout_name"], "triage-workspace")
            self.workday._finish_run(parent["id"], {"status": "complete", "ended_at": "2026-12-27", "result_json": json.dumps(result)}, issue, result)
            self.assertEqual(self.workday.decisions()["attention_count"], 1)
            # Version 14 runs have no run-level snapshot digest; use their saved worker request.
            with self.workday._connect() as db:
                db.execute("UPDATE runs SET snapshot_digest = NULL WHERE id = ?", (parent["id"],))
            self.assertEqual(self.workday.issue(issue["url"])["runs"][0]["source_checkout"], "Web-Expensify")
            with self.assertRaisesRegex(ValueError, "issue changed"):
                self.workday.continue_source(parent["id"], {**issue, "body": "Updated body"})
            with self.assertRaisesRegex(ValueError, "no longer ready"):
                self.workday.continue_source(parent["id"], {**issue, "state": "On hold"})
            self.workday.pause()
            with self.assertRaisesRegex(ValueError, "paused"):
                self.workday.continue_source(parent["id"], issue)
            with self.workday._connect() as db:
                db.execute("INSERT OR REPLACE INTO settings VALUES ('paused', '0')")
            with mock.patch.dict("workday.MODEL_RATES", {"test-model": {"input": "400", "cached": "400", "output": "400"}}):
                with self.assertRaisesRegex(ValueError, "estimated Workday spend"):
                    self.workday.continue_source(parent["id"], issue)
            child = self.workday.continue_source(parent["id"], issue)["run"]
            self.assertEqual((child["parent_run_id"], child["checkout_name"]), (parent["id"], "Web-Expensify"))
            self.assertIsNone(self.workday.issue(issue["url"])["runs"][1]["source_checkout"])
            self.assertEqual(self.workday.decisions()["attention_count"], 0)
            self.assertEqual(self.workday.issue(issue["url"])["total"], 2)
            with self.assertRaisesRegex(ValueError, "already exists"):
                self.workday.continue_source(parent["id"], issue)
            fake_codex = self.root / "fake-source-codex"
            fake_codex.write_text(
                f"#!{sys.executable}\nimport json, sys\n"
                "assert '--skip-git-repo-check' not in sys.argv\n"
                "assert sys.argv[sys.argv.index('-C') + 1].endswith('Web-Expensify')\n"
                "prompt = sys.stdin.read()\n"
                "assert 'Prior triage: Chore failed' in prompt\n"
                "assert 'Do not run production queries or ask the user to choose a checkout' in prompt\n"
                "print(json.dumps({'type': 'item.completed', 'item': {'type': 'agent_message', 'text': 'Source checked'}}))\n"
                "print(json.dumps({'type': 'turn.completed', 'usage': {'input_tokens': 100, 'cached_input_tokens': 0, 'output_tokens': 30}}))\n"
            )
            fake_codex.chmod(0o755)
            self.workday._run(child["id"], issue, str(fake_codex), root / "Web-Expensify", "test-model", result)
            self.assertEqual(self.workday.status()["run"]["status"], "complete")
            restarted = Workday(self.root / "state")
            self.assertEqual(restarted.issue(issue["url"])["total"], 2)
            with self.assertRaisesRegex(ValueError, "already exists"):
                restarted.continue_source(parent["id"], issue)

    def test_source_followup_requires_one_identified_checkout(self):
        root = self.root / "repos"
        for name in ("Web-Expensify", "Auth"):
            (root / name / ".git").mkdir(parents=True)
        with self.assertRaisesRegex(ValueError, "one available source checkout"):
            Workday._source_checkout(root, {"next_step": "Inspect Web-Expensify and Auth source"})
        with self.assertRaisesRegex(ValueError, "one available source checkout"):
            Workday._source_checkout(root, {"next_step": "Inspect the relevant source"})

    def test_comment_recheck_passes_recent_evidence_and_starts_once(self):
        issue = {
            "url": "https://github.com/Expensify/Expensify/issues/720562",
            "title": "[BugBot] API limit alert", "body": "Original alert",
            "column": "Daily", "state": "Ready for triage",
        }
        comment = {
            "url": issue["url"] + "#issuecomment-8005313550",
            "created_at": "2026-12-23T19:08:40Z",
            "body": "The GitHub success comment failed after the Upwork job was saved.",
        }
        with mock.patch("workday.threading.Thread.start"):
            parent = self.workday.start([issue], all_issue_types=True)["run"]
            result = {"headline": "Exact failed write unknown", "next_step": "Check operational logs", "next_owner": "user", "question": ""}
            self.workday._finish_run(parent["id"], {"status": "complete", "ended_at": "2026-12-27", "result_json": json.dumps(result)}, issue, result)
            self.assertTrue(self.workday.issue(issue["url"])["runs"][0]["can_recheck_comments"])
            with self.assertRaisesRegex(ValueError, "comments are missing"):
                self.workday.recheck_comments(parent["id"], issue)
            with self.assertRaisesRegex(ValueError, "comments are missing"):
                self.workday.recheck_comments(parent["id"], {**issue, "comments": [{**comment, "url": "https://evil.example/1"}]})
            with self.assertRaisesRegex(ValueError, "no longer ready"):
                self.workday.recheck_comments(parent["id"], {**issue, "state": "On hold", "comments": [comment]})
            self.workday.pause()
            with self.assertRaisesRegex(ValueError, "paused"):
                self.workday.recheck_comments(parent["id"], {**issue, "comments": [comment]})
            with self.workday._connect() as db:
                db.execute("INSERT OR REPLACE INTO settings VALUES ('paused', '0')")
            child = self.workday.recheck_comments(parent["id"], {**issue, "comments": [comment]})["run"]
            self.assertEqual(child["parent_run_id"], parent["id"])
            self.assertEqual(child["checkout_name"], "comment-recheck")
            self.assertFalse(self.workday.issue(issue["url"])["runs"][1]["can_recheck_comments"])
            with self.assertRaisesRegex(ValueError, "already exists"):
                self.workday.recheck_comments(parent["id"], {**issue, "comments": [comment]})

        fake_codex = self.root / "fake-comment-codex"
        fake_codex.write_text(
            f"#!{sys.executable}\nimport json, sys\n"
            "prompt = sys.stdin.read()\n"
            "assert '--skip-git-repo-check' in sys.argv\n"
            "assert 'issuecomment-8005313550' in prompt\n"
            "assert 'The GitHub success comment failed' in prompt\n"
            "assert 'Do not propose a production query' in prompt\n"
            "assert 'Prior result to reassess: Exact failed write unknown' in prompt\n"
            "assert 'Missing headers alone do not make an identified operation unconfirmed' in prompt\n"
            "print(json.dumps({'type': 'item.completed', 'item': {'type': 'agent_message', 'text': 'Existing evidence found'}}))\n"
            "print(json.dumps({'type': 'turn.completed', 'usage': {'input_tokens': 100, 'cached_input_tokens': 0, 'output_tokens': 30}}))\n"
        )
        fake_codex.chmod(0o755)
        self.workday._run(child["id"], {**issue, "comments": [comment]}, str(fake_codex),
                          self.workday.state_dir / "triage-workspace", "test-model", result, True)
        self.assertEqual(self.workday.status()["run"]["status"], "complete")
        self.assertEqual(Workday(self.root / "state").issue(issue["url"])["total"], 2)

    def test_collects_session_activity_summary_and_usage_from_codex_events(self):
        fake_codex = self.root / "fake-codex"
        fake_codex.write_text(
            f"#!{sys.executable}\n"
            "import json, sys\n"
            "assert sys.argv[1:4] == ['-a', 'never', 'exec']\n"
            "assert '--output-schema' in sys.argv\n"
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
        self.assertEqual(run["result"]["headline"], "Bug confirmed")
        self.assertEqual(run["estimated_usd"], 0.00005)
        self.assertEqual((run["input_tokens"], run["cached_input_tokens"], run["output_tokens"]), (120, 20, 40))
        self.assertTrue(any("rg receipt" in event["detail"] for event in run["activity"]))

    def test_completed_worker_question_creates_one_durable_input_request(self):
        result = {
            "outcome": "needs_user",
            "headline": "Need a sanitized event sample",
            "findings": ["The latest event is not available through read-only tools."],
            "next_step": "Review a sanitized event sample",
            "next_owner": "user",
            "question": "Can you provide the event's command, HTTP status, and response shape?",
            "evidence_links": ["https://github.com/Expensify/Auth/commit/123"],
        }
        events = [
            {"type": "thread.started", "thread_id": "worker-session"},
            {"type": "item.completed", "item": {"type": "agent_message", "text": json.dumps(result)}},
            {"type": "turn.completed", "usage": {"input_tokens": 100, "cached_input_tokens": 20, "output_tokens": 30}},
        ]
        fake_codex = self.root / "fake-codex-question"
        fake_codex.write_text(
            f"#!{sys.executable}\nimport json, sys\nsys.stdin.read()\n"
            f"for event in {events!r}: print(json.dumps(event))\n"
        )
        fake_codex.chmod(0o755)
        issue = {"url": "https://github.com/Expensify/Expensify/issues/3", "title": "[BugBot] Receipt", "body": "Reproduction steps", "column": "Daily", "state": "Ready for triage"}
        with self.workday._connect() as db:
            db.execute(
                "INSERT INTO runs (id, issue_url, title, column_name, status, started_at, model) VALUES ('worker-run', ?, ?, 'Daily', 'running', '2026-12-23', 'test-model')",
                (issue["url"], issue["title"]),
            )
        self.workday._run("worker-run", issue, str(fake_codex), self.root, "test-model")
        self.assertEqual(self.workday.status()["run"]["status"], "complete")
        inbox = self.workday.decisions()
        self.assertEqual(inbox["attention_count"], 1)
        decision = inbox["decisions"][0]
        self.assertEqual((decision["run_id"], decision["source"], decision["next_owner"]), ("worker-run", "worker", "user"))
        self.assertEqual(decision["question"], result["question"])
        self.assertEqual(decision["proposed_action"], result["next_step"])
        self.assertEqual(decision["session_id"], "worker-session")
        self.assertEqual(decision["evidence_links"], result["evidence_links"])

        restarted = Workday(self.root / "state")
        self.assertEqual(restarted.decisions()["decisions"][0]["id"], decision["id"])
        restarted._finish_run("worker-run", {"status": "complete"}, issue, result)
        self.assertEqual((restarted.decisions()["attention_count"], len(restarted.decisions()["decisions"])), (1, 1))

    def test_retest_worker_creates_durable_agent_qa_preflight_without_user_request(self):
        issue = {"url": "https://github.com/Expensify/App/issues/110457", "title": "Preserve selected vendor", "body": "Retest in DualEntry", "column": "Daily", "state": "Ready for triage"}
        result = {"outcome": "needs_user", "issue_type": "Vendor duplication regression", "headline": "Retest the fix", "findings": [],
                  "next_step": "Retest the DualEntry create-and-duplicate flow", "next_owner": "user",
                  "question": "Can you retest it?", "evidence_links": []}
        events = [{"type": "item.completed", "item": {"type": "agent_message", "text": json.dumps(result)}},
                  {"type": "turn.completed", "usage": {"input_tokens": 100, "cached_input_tokens": 0, "output_tokens": 30}}]
        fake_codex = self.root / "fake-codex-qa"
        fake_codex.write_text(f"#!{sys.executable}\nimport json, sys\nsys.stdin.read()\nfor event in {events!r}: print(json.dumps(event))\n")
        fake_codex.chmod(0o755)
        with self.workday._connect() as db:
            db.execute("INSERT INTO runs (id, issue_url, title, column_name, status, started_at, model) VALUES ('qa-run', ?, ?, 'Daily', 'running', '2026-12-27', 'test-model')", (issue["url"], issue["title"]))
        self.workday._run("qa-run", issue, str(fake_codex), self.root, "test-model")
        run = self.workday.status()["run"]
        self.assertEqual(run["qa_handoff"]["required_integration"], "DualEntry")
        self.assertEqual(run["qa_handoff"]["status"], "fixture_check")
        self.assertEqual(self.workday.decisions()["attention_count"], 0)
        self.assertIsNone(run["qa_handoff"]["account"])
        restarted = Workday(self.root / "state")
        self.assertEqual(restarted.issue(issue["url"])["runs"][0]["qa_handoff"]["status"], "fixture_check")
        restarted._finish_run("qa-run", {"status": "complete"}, issue, result)
        self.assertEqual(restarted.issue(issue["url"])["runs"][0]["qa_handoff"]["status"], "fixture_check")

    def test_pilot_retester_access_question_routes_to_qa_preflight_first(self):
        issue = {"url": "https://github.com/Expensify/App/issues/110457", "title": "Vendor duplication",
                 "body": "DualEntry scenario", "column": "Daily", "state": "Ready for triage"}
        result = {"outcome": "needs_user", "issue_type": "Vendor duplication regression", "headline": "Retest needed",
                  "findings": [], "next_step": "Have the pilot retester verify duplication where vendor selection is available",
                  "next_owner": "user", "question": "Can you confirm who should own the K2 retest?", "evidence_links": []}
        with self.workday._connect() as db:
            db.execute("INSERT INTO runs (id, issue_url, title, column_name, status, started_at, model) "
                       "VALUES ('pilot-retest', ?, ?, 'Daily', 'running', '2026-12-28', 'test-model')",
                       (issue["url"], issue["title"]))
        self.workday._finish_run("pilot-retest", {"status": "complete", "result_json": json.dumps(result)}, issue, result)
        self.assertEqual(self.workday.decisions()["attention_count"], 0)
        self.assertEqual(self.workday.issue(issue["url"])["runs"][0]["qa_handoff"]["required_integration"], "DualEntry")

        access_question = {**result, "next_step": "Workday already owns QA. Have its pilot retester verify duplication in a workspace",
                           "question": "Can you provide access to an eligible staging workspace?"}
        self.assertTrue(Workday._is_qa_step(access_question))
        with self.workday._connect() as db:
            db.execute("INSERT INTO runs (id, issue_url, title, column_name, status, started_at, model) "
                       "VALUES ('pilot-retest-access', ?, ?, 'Daily', 'running', '2026-12-28', 'test-model')",
                       (issue["url"], issue["title"]))
        self.workday._finish_run("pilot-retest-access", {"status": "complete", "result_json": json.dumps(access_question)}, issue, access_question)
        self.assertEqual(self.workday.decisions()["attention_count"], 0)
        self.assertEqual(self.workday.issue(issue["url"])["runs"][0]["qa_handoff"]["status"], "fixture_check")

        # An older companion may already have saved the access question as a pending worker request.
        self.workday.create_demo_decision("pilot-retest-access", issue)
        self.assertEqual(self.workday.decisions()["attention_count"], 1)
        self.workday.prepare_qa("pilot-retest-access", issue)
        self.assertEqual(self.workday.decisions()["attention_count"], 0)

    def test_new_qa_handoff_keeps_known_integration_from_same_issue(self):
        issue = {"url": "https://github.com/Expensify/App/issues/110457", "title": "Vendor duplication",
                 "body": "Selected vendor disappears when duplicating", "column": "Daily", "state": "Ready for triage"}
        earlier = {"headline": "DualEntry retest needed", "next_step": "Retest the DualEntry duplication scenario",
                   "next_owner": "agent", "question": ""}
        latest = {"headline": "Fixture check needed", "next_step": "Have the pilot retester verify duplication",
                  "next_owner": "user", "question": "Can you provide staging access?"}
        for run_id, result in (("earlier-qa", earlier), ("latest-qa", latest)):
            with self.workday._connect() as db:
                db.execute("INSERT INTO runs (id, issue_url, title, column_name, status, started_at, model) "
                           "VALUES (?, ?, 'Vendor duplication', 'Daily', 'running', '2026-12-28', 'test-model')",
                           (run_id, issue["url"]))
            self.workday._finish_run(run_id, {"status": "complete", "result_json": json.dumps(result)}, issue, result)
        runs = self.workday.issue(issue["url"])["runs"]
        self.assertEqual(runs[0]["qa_handoff"]["required_integration"], "DualEntry")
        self.assertEqual(runs[1]["qa_handoff"]["required_integration"], "DualEntry")

    def test_verified_fixture_memory_and_saved_run_qa_handoff(self):
        issue = {"url": "https://github.com/Expensify/App/issues/110457", "title": "Vendor duplication", "body": "DualEntry scenario", "column": "Daily", "state": "Ready for triage"}
        result = {"outcome": "needs_user", "issue_type": "Vendor duplication", "headline": "Retest needed", "findings": [],
                  "next_step": "Retest the original scenario", "next_owner": "user", "question": "Can you test?", "evidence_links": []}
        with self.workday._connect() as db:
            db.execute("""INSERT INTO runs (id, issue_url, title, column_name, status, started_at, model,
                       result_json, snapshot_digest) VALUES ('older-run', ?, ?, 'Daily', 'complete', '2026-12-27',
                       'test-model', ?, ?)""", (issue["url"], issue["title"], json.dumps(result), Workday._snapshot_digest(issue)))
        self.assertTrue(self.workday.issue(issue["url"])["runs"][0]["can_prepare_qa"])
        with self.assertRaisesRegex(ValueError, "only reviewed metadata"):
            self.workday.record_qa_fixture({"environment": "local", "api_key": "secret"})
        observed = (datetime.datetime.now(datetime.timezone.utc) - datetime.timedelta(days=1)).isoformat(timespec="seconds")
        self.workday.record_qa_fixture({"environment": "local", "account": "qa@example.com", "workspace_id": "ABC123",
                                        "workspace_name": "QA Workspace", "integration": "DualEntry", "status": "available", "source": "local_db",
                                        "verified_at": observed})
        self.assertEqual(len(self.workday.qa_fixtures()["fixtures"]), 1)
        self.assertEqual(self.workday.qa_fixtures()["fixtures"][0]["verified_at"], observed)
        handoff = self.workday.prepare_qa("older-run", issue)["qa_handoff"]
        self.assertEqual((handoff["status"], handoff["account"], handoff["workspace_id"]), ("ready", "qa@example.com", "ABC123"))
        self.assertEqual(self.workday.prepare_qa("older-run", issue)["qa_handoff"]["run_id"], "older-run")
        self.assertEqual(self.workday.decisions()["attention_count"], 0)
        self.assertFalse(self.workday.issue(issue["url"])["runs"][0]["can_prepare_qa"])
        with self.workday._connect() as db:
            db.execute("DELETE FROM qa_handoffs WHERE run_id = 'older-run'")
        changed = self.workday.prepare_qa("older-run", {**issue, "body": "New evidence"})["qa_handoff"]
        self.assertEqual(changed["status"], "review_changed")
        with self.workday._connect() as db:
            db.execute("DELETE FROM qa_handoffs WHERE run_id = 'older-run'")
        held = self.workday.prepare_qa("older-run", {**issue, "state": "On hold"})["qa_handoff"]
        self.assertEqual(held["status"], "review_changed")

    def test_qa_handoff_shows_local_and_staging_leads_without_overstating_one_missing_workspace(self):
        issue = {"url": "https://github.com/Expensify/App/issues/110457", "title": "Vendor duplication",
                 "body": "DualEntry scenario", "column": "Daily", "state": "Ready for triage"}
        result = {"outcome": "triaged", "issue_type": "Vendor duplication", "headline": "Retest needed",
                  "findings": [], "next_step": "Retest the original scenario", "next_owner": "agent",
                  "question": "", "evidence_links": []}
        with self.workday._connect() as db:
            db.execute("INSERT INTO runs (id, issue_url, title, column_name, status, started_at, model) "
                       "VALUES ('qa-leads', ?, ?, 'Daily', 'running', '2026-12-28', 'test-model')",
                       (issue["url"], issue["title"]))
        self.workday._finish_run("qa-leads", {"status": "complete", "result_json": json.dumps(result)}, issue, result)
        self.workday.record_qa_fixture({"environment": "local", "account": "qa@example.com", "workspace_id": "ABC123",
                                        "workspace_name": "Example's Workspace", "integration": "DualEntry", "status": "missing", "source": "local_app"})
        run = self.workday.issue(issue["url"])["runs"][0]
        self.assertEqual(run["qa_fixture_leads"]["local"]["status"], "missing")
        self.assertEqual(run["qa_fixture_leads"]["staging"], {"status": "unknown"})
        self.assertIn("Search other local workspaces", run["qa_handoff"]["next_action"])

        self.workday.record_qa_fixture({"environment": "staging", "account": "stage@example.com", "workspace_id": "DEF456",
                                        "workspace_name": "Staging QA", "integration": "DualEntry", "status": "available", "source": "staging_app"})
        run = self.workday.issue(issue["url"])["runs"][0]
        self.assertEqual(run["qa_fixture_leads"]["staging"]["status"], "available")
        self.assertIn("search other local fixtures first", run["qa_handoff"]["next_action"])

        self.workday.record_qa_fixture({"environment": "local", "account": "other@example.com", "workspace_id": "GHI789",
                                        "workspace_name": "Local QA", "integration": "DualEntry", "status": "available", "source": "local_db"})
        run = self.workday.issue(issue["url"])["runs"][0]
        self.assertEqual(run["qa_fixture_leads"]["local"]["workspace_name"], "Local QA")
        self.assertIn("recheck this local workspace connection", run["qa_handoff"]["next_action"])

        with self.workday._connect() as db:
            old = (datetime.datetime.now(datetime.timezone.utc) - datetime.timedelta(days=8)).isoformat(timespec="seconds")
            db.execute("UPDATE qa_fixtures SET verified_at = ? WHERE environment = 'local' AND status = 'available'", (old,))
            older = (datetime.datetime.now(datetime.timezone.utc) - datetime.timedelta(days=9)).isoformat(timespec="seconds")
            db.execute("UPDATE qa_fixtures SET verified_at = ? WHERE environment = 'local' AND status = 'missing'", (older,))
        run = self.workday.issue(issue["url"])["runs"][0]
        self.assertEqual(run["qa_fixture_leads"]["local"]["status"], "stale")
        self.assertIn("search other local fixtures first", run["qa_handoff"]["next_action"])

    def test_live_code_result_creates_agent_handoff_and_old_run_can_be_backfilled(self):
        issue = {"url": "https://github.com/Expensify/Expensify/issues/721156", "title": "[BugBot] Missing clientSecret", "body": "Spotnana webhook", "column": "Daily", "state": "Ready for triage"}
        result = {"outcome": "triaged", "issue_type": "Webhook validation", "headline": "Missing input", "findings": [],
                  "next_step": "Implement branch-specific input validation", "next_owner": "user", "question": "", "evidence_links": []}
        self.assertFalse(Workday._is_code_step({**result, "question": "Which branch may I change?"}))
        self.assertFalse(Workday._is_code_step({**result, "next_step": "Retest the webhook"}))
        with self.workday._connect() as db:
            db.execute("INSERT INTO runs (id, issue_url, title, column_name, status, started_at, model, checkout_name, result_json, snapshot_digest) VALUES ('code-run', ?, ?, 'Daily', 'running', '2026-12-28', 'test-model', 'Web-Expensify', ?, ?)",
                       (issue["url"], issue["title"], json.dumps(result), Workday._snapshot_digest(issue)))
        self.workday._finish_run("code-run", {"status": "complete"}, issue, result)
        run = self.workday.issue(issue["url"])["runs"][0]
        self.assertEqual((run["code_handoff"]["status"], run["code_handoff"]["source_checkout"]), ("ready", "Web-Expensify"))
        self.assertEqual(self.workday.decisions()["attention_count"], 0)
        restarted = Workday(self.root / "state")
        self.assertEqual(restarted.issue(issue["url"])["runs"][0]["code_handoff"]["status"], "ready")
        with self.workday._connect() as db:
            db.execute("DELETE FROM code_handoffs WHERE run_id = 'code-run'")
        self.assertTrue(self.workday.issue(issue["url"])["runs"][0]["can_prepare_code"])
        changed = self.workday.prepare_code("code-run", {**issue, "state": "On hold"})["code_handoff"]
        self.assertEqual(changed["status"], "review_changed")
        self.assertFalse(self.workday.issue(issue["url"])["runs"][0]["can_prepare_code"])

    def test_bounded_code_worker_checks_freshness_isolation_budget_and_records_patch(self):
        issue = {"url": "https://github.com/Expensify/Expensify/issues/721156", "title": "[BugBot] Missing clientSecret", "body": "Spotnana webhook", "column": "Daily", "state": "Ready for triage"}
        result = {"outcome": "triaged", "issue_type": "Webhook validation", "headline": "Missing input", "findings": [],
                  "next_step": "Implement branch-specific input validation", "next_owner": "agent", "question": "", "evidence_links": []}
        source = self.root / "Web-Expensify"
        (source / ".git").mkdir(parents=True)
        with self.workday._connect() as db:
            db.execute("""INSERT INTO runs (id, issue_url, title, column_name, status, started_at, model,
                       checkout_name, result_json, snapshot_digest) VALUES ('code-parent', ?, ?, 'Daily', 'complete',
                       '2026-12-28', 'test-model', 'Web-Expensify', ?, ?)""",
                       (issue["url"], issue["title"], json.dumps(result), Workday._snapshot_digest(issue)))
        self.workday.prepare_code("code-parent", issue)
        with self.assertRaisesRegex(ValueError, "changed since preflight"):
            self.workday.start_code("code-parent", {**issue, "body": "Changed"})
        with self.assertRaisesRegex(ValueError, "no longer ready"):
            self.workday.start_code("code-parent", {**issue, "state": "On hold"})
        self.workday.pause()
        with self.assertRaisesRegex(ValueError, "paused"):
            self.workday.start_code("code-parent", issue)
        with self.workday._connect() as db:
            db.execute("INSERT OR REPLACE INTO settings VALUES ('paused', '0')")
        base_sha = "a" * 40
        git_calls = [subprocess.CompletedProcess([], 0, "", ""),
                     subprocess.CompletedProcess([], 0, base_sha + "\n", ""),
                     subprocess.CompletedProcess([], 0, "", "")]
        with mock.patch("workday.shutil.which", side_effect=lambda name: "/usr/bin/git" if name == "git" else "/usr/bin/codex"), \
             mock.patch("workday.subprocess.run", side_effect=git_calls) as git_run, \
             mock.patch("workday.threading.Thread.start"):
            started = self.workday.start_code("code-parent", issue)["run"]
        self.assertEqual((started["run_kind"], started["base_sha"], started["checkout_name"]),
                         ("implementation", base_sha, "Web-Expensify"))
        self.assertIn("worktrees/Web-Expensify", started["worktree_path"])
        self.assertEqual(git_run.call_count, 3)
        with self.assertRaisesRegex(ValueError, "not ready"):
            self.workday.start_code("code-parent", issue)

        code_result = {**result, "outcome": "confirmed", "headline": "Patch prepared", "next_step": "Review the local patch",
                       "implementation_status": "patch_ready", "changed_files": ["untrusted.txt"],
                       "tests": ["php -l partners/spotnana/webhook.php: passed"]}
        events = [{"type": "item.completed", "item": {"type": "agent_message", "text": json.dumps(code_result)}},
                  {"type": "turn.completed", "usage": {"input_tokens": 100, "cached_input_tokens": 20, "output_tokens": 30}}]
        fake_codex = self.root / "fake-code-worker"
        fake_codex.write_text(f"#!{sys.executable}\nimport json, sys\n"
                              "assert '--ignore-user-config' in sys.argv\n"
                              "assert '--web-search' not in sys.argv and '--no-subagents' not in sys.argv\n"
                              "overrides = [v for k, v in zip(sys.argv, sys.argv[1:]) if k == '-c']\n"
                              "assert 'web_search=\"disabled\"' in overrides and 'features.multi_agent=false' in overrides\n"
                              "assert sys.argv[sys.argv.index('--sandbox') + 1] == 'workspace-write'\n"
                              "prompt = sys.stdin.read()\nassert 'Prior evidence:' in prompt\n"
                              f"for event in {events!r}: print(json.dumps(event))\n")
        fake_codex.chmod(0o755)
        with mock.patch.object(Workday, "_worktree_changes", return_value=["partners/spotnana/webhook.php"]):
            self.workday._run(started["id"], issue, str(fake_codex), Path(started["worktree_path"]), "test-model", implementation=True)
        finished = self.workday.issue(issue["url"])["runs"][0]
        self.assertEqual((finished["status"], finished["result"]["implementation_status"]), ("complete", "patch_ready"))
        self.assertEqual(finished["result"]["changed_files"], ["partners/spotnana/webhook.php"])
        self.assertEqual(self.workday.issue(issue["url"])["runs"][1]["code_handoff"]["status"], "patch_ready")
        self.assertEqual(self.workday.decisions()["attention_count"], 0)

    def test_failed_code_worker_with_no_usage_or_changes_can_retry_once(self):
        issue = {"url": "https://github.com/Expensify/Expensify/issues/721156", "title": "[BugBot] Missing clientSecret", "body": "Spotnana webhook", "column": "Daily", "state": "Ready for triage"}
        result = {"outcome": "triaged", "issue_type": "Webhook validation", "headline": "Missing input", "findings": [],
                  "next_step": "Implement branch-specific input validation", "next_owner": "agent", "question": "", "evidence_links": []}
        source = self.root / "Web-Expensify"
        (source / ".git").mkdir(parents=True)
        old_worktree = self.root / "old-worktree"
        old_worktree.mkdir()
        with self.workday._connect() as db:
            db.execute("INSERT INTO runs (id, issue_url, title, column_name, status, started_at, model, checkout_name, result_json, snapshot_digest) VALUES ('retry-parent', ?, ?, 'Daily', 'complete', '2026-12-28', 'test-model', 'Web-Expensify', ?, ?)",
                       (issue["url"], issue["title"], json.dumps(result), Workday._snapshot_digest(issue)))
        self.workday.prepare_code("retry-parent", issue)
        with self.workday._connect() as db:
            db.execute("""INSERT INTO runs (id, issue_url, title, column_name, status, started_at, model,
                       checkout_name, parent_run_id, run_kind, worktree_path)
                       VALUES ('failed-code', ?, ?, 'Daily', 'failed', '2026-12-28', 'test-model',
                       'Web-Expensify', 'retry-parent', 'implementation', ?)""",
                       (issue["url"], issue["title"], str(old_worktree)))
            db.execute("UPDATE code_handoffs SET status = 'failed', worker_run_id = 'failed-code' WHERE run_id = 'retry-parent'")
        self.assertTrue(self.workday.issue(issue["url"])["runs"][1]["can_start_code"])
        with mock.patch("workday.shutil.which", side_effect=lambda name: "/usr/bin/git" if name == "git" else "/usr/bin/codex"), \
             mock.patch("workday.subprocess.run", return_value=subprocess.CompletedProcess([], 0, " M changed.php\n", "")):
            with self.assertRaisesRegex(ValueError, "left local changes"):
                self.workday.start_code("retry-parent", issue)
        git_calls = [subprocess.CompletedProcess([], 0, "", ""),
                     subprocess.CompletedProcess([], 0, "", ""),
                     subprocess.CompletedProcess([], 0, "a" * 40 + "\n", ""),
                     subprocess.CompletedProcess([], 0, "", "")]
        with mock.patch("workday.shutil.which", side_effect=lambda name: "/usr/bin/git" if name == "git" else "/usr/bin/codex"), \
             mock.patch("workday.subprocess.run", side_effect=git_calls), \
             mock.patch("workday.threading.Thread.start"):
            child = self.workday.start_code("retry-parent", issue)["run"]
        self.assertEqual(child["parent_run_id"], "failed-code")
        self.assertEqual(self.workday.issue(issue["url"])["runs"][2]["code_handoff"]["status"], "running")
        self.assertFalse(self.workday.issue(issue["url"])["runs"][2]["can_start_code"])

    def test_blocked_code_worker_without_question_keeps_followup_with_agent(self):
        issue = {"url": "https://github.com/Expensify/Expensify/issues/721156", "title": "[BugBot] Missing clientSecret", "body": "Spotnana webhook", "column": "Daily", "state": "Ready for triage"}
        result = {"outcome": "blocked", "issue_type": "Webhook validation", "headline": "Patch needs PHP tests", "findings": [],
                  "next_step": "Run PHP syntax and regression tests", "next_owner": "user", "question": "",
                  "evidence_links": [], "implementation_status": "blocked", "changed_files": ["partners/spotnana/webhook.php"],
                  "tests": ["php -l unavailable"]}
        with self.workday._connect() as db:
            db.execute("INSERT INTO runs (id, issue_url, title, column_name, status, started_at, model, run_kind) VALUES ('blocked-worker', ?, ?, 'Daily', 'running', '2026-12-28', 'test-model', 'implementation')",
                       (issue["url"], issue["title"]))
            db.execute("""INSERT INTO code_handoffs
                       (run_id, issue_url, source_checkout, status, next_action, snapshot_digest, created_at, updated_at, worker_run_id)
                       VALUES ('parent', ?, 'Web-Expensify', 'running', 'Old action', ?, '2026-12-28', '2026-12-28', 'blocked-worker')""",
                       (issue["url"], Workday._snapshot_digest(issue)))
        self.workday._finish_run("blocked-worker", {"status": "complete", "result_json": json.dumps(result)}, issue, result)
        self.assertEqual(self.workday.decisions()["attention_count"], 0)
        with self.workday._connect() as db:
            action = db.execute("SELECT next_action FROM code_handoffs WHERE run_id = 'parent'").fetchone()[0]
        self.assertIn("No user input requested", action)
        with self.workday._connect() as db:
            db.execute("""UPDATE code_handoffs SET next_action =
                       'Review the blocked child run and answer any specific request in Needs you.'
                       WHERE run_id = 'parent'""")
        restarted = Workday(self.root / "state")
        with restarted._connect() as db:
            action = db.execute("SELECT next_action FROM code_handoffs WHERE run_id = 'parent'").fetchone()[0]
        self.assertIn("No user input requested", action)

    def test_worker_result_without_a_user_question_does_not_create_a_request(self):
        issue = {"url": "https://github.com/Expensify/Expensify/issues/3", "title": "[BugBot] Receipt", "body": "Details", "column": "Daily", "state": "Ready for triage"}
        with self.workday._connect() as db:
            db.execute("INSERT INTO runs (id, issue_url, title, column_name, status, started_at, model) VALUES ('run', ?, ?, 'Daily', 'running', '2026-12-23', 'test-model')", (issue["url"], issue["title"]))
        self.workday._finish_run("run", {"status": "complete"}, issue, {"next_owner": "user", "question": ""})
        self.assertEqual(self.workday.decisions()["attention_count"], 0)
        self.workday._finish_run("run", {"status": "failed"}, issue, {"next_owner": "user", "question": "Can you help?"})
        self.assertEqual(self.workday.decisions()["attention_count"], 0)

    def test_history_finds_prior_issues_and_keeps_technical_activity_in_details(self):
        for number in range(23):
            url = f"https://github.com/Expensify/Expensify/issues/{number + 1}"
            with self.workday._connect() as db:
                db.execute(
                    "INSERT INTO runs (id, issue_url, title, column_name, status, started_at, model, summary) VALUES (?, ?, ?, 'Daily', 'complete', ?, 'test-model', ?)",
                    (f"run-{number}", url, f"[BugBot] Issue {number + 1}", f"2026-12-23T12:00:{number:02d}+00:00", "**Verdict: Confirmed logging risk**\n\nA source check found the logger.\n\n**Next step:** Inspect the latest event."),
                )
            self.workday._activity(f"run-{number}", "Checking source: rg logger")
        with self.workday._connect() as db:
            db.execute(
                "INSERT INTO runs (id, issue_url, title, column_name, status, started_at, model, summary) VALUES (?, ?, ?, 'Daily', 'complete', ?, 'test-model', ?)",
                ("repeat", "https://github.com/Expensify/Expensify/issues/1", "[BugBot] Issue 1", "2026-12-23T12:01:00+00:00", "**Verdict: Confirmed again**"),
            )

        first_page = self.workday.history()
        second_page = self.workday.history(offset=first_page["next_offset"])
        self.assertEqual((first_page["total"], len(first_page["issues"]), len(second_page["issues"])), (23, 20, 3))
        self.assertNotIn("activity", first_page["issues"][0])
        self.assertEqual(self.workday.history(search="issues/1")["total"], 11)
        detail = self.workday.issue("https://github.com/Expensify/Expensify/issues/1")
        self.assertEqual(detail["total"], 2)
        self.assertEqual(detail["runs"][0]["id"], "repeat")
        self.assertEqual(detail["runs"][1]["result"]["headline"], "Confirmed logging risk")
        self.assertEqual(detail["runs"][1]["result"]["next_step"], "Inspect the latest event.")
        self.assertEqual(detail["runs"][1]["activity"][0]["detail"], "Checking source: rg logger")

    def test_issue_notes_are_local_append_only_and_survive_restart(self):
        url = "https://github.com/Expensify/App/issues/110457"
        other = "https://github.com/Expensify/App/issues/110458"
        first = self.workday.add_issue_note(url, "The local fixture is missing DualEntry.")["note"]
        second = self.workday.add_issue_note(url, "Correction: check other local workspaces.")["note"]
        self.assertNotEqual(first["id"], second["id"])
        self.assertEqual(first["issue_url"], url)
        self.assertEqual(first["shared_with_workers"], 0)
        self.assertEqual([note["body"] for note in Workday(self.root / "state").issue(url)["notes"]],
                         [second["body"], first["body"]])
        self.assertEqual(self.workday.issue(other)["notes"], [])
        for bad_url, bad_body in [("invalid", "Note"), (url, " "), (url, "x" * 2001)]:
            with self.assertRaises(ValueError):
                self.workday.add_issue_note(bad_url, bad_body)

    def test_only_opted_in_issue_notes_reach_a_recheck_worker(self):
        issue = {"url": "https://github.com/Expensify/App/issues/110457", "title": "Vendor duplication",
                 "body": "Retest needed", "column": "Daily", "state": "Ready for triage"}
        comment = {"url": issue["url"] + "#issuecomment-1", "created_at": "2026-12-27T10:00:00Z",
                   "body": "The Vendors field was absent."}
        issue["comments"] = [comment]
        result = {"outcome": "triaged", "issue_type": "Vendor duplication", "headline": "Retest needed",
                  "findings": [], "next_step": "Check fixtures", "next_owner": "agent", "question": "", "evidence_links": []}
        with mock.patch("workday.threading.Thread.start"):
            parent = self.workday.start([issue], all_issue_types=True)["run"]
            self.workday._finish_run(parent["id"], {"status": "complete", "ended_at": "2026-12-27T10:00:00+00:00",
                                                    "result_json": json.dumps(result)}, issue, result)
            child = self.workday.recheck_comments(parent["id"], issue)["run"]
            self.workday._finish_run(child["id"], {"status": "complete", "ended_at": "2026-12-27T10:01:00+00:00",
                                                   "result_json": json.dumps(result)}, issue, result)
        self.assertFalse(self.workday.issue(issue["url"])["runs"][0]["can_recheck_comments"])
        private = self.workday.add_issue_note(issue["url"], "Private local correction")
        shared = self.workday.add_issue_note(issue["url"], "Check other local DualEntry workspaces first")
        with self.assertRaisesRegex(ValueError, "not found"):
            self.workday.share_issue_note("https://github.com/Expensify/App/issues/2", shared["note"]["id"], True)
        self.assertEqual(self.workday.share_issue_note(issue["url"], shared["note"]["id"], True)["note"]["shared_with_workers"], 1)
        self.assertTrue(self.workday.issue(issue["url"])["runs"][0]["recheck_uses_new_note"])
        with mock.patch("workday.threading.Thread.start"):
            grandchild = self.workday.recheck_comments(child["id"], issue)["run"]
        self.assertEqual(grandchild["used_note_ids"], [shared["note"]["id"]])
        fake_codex = self.root / "fake-note-codex"
        fake_codex.write_text(
            f"#!{sys.executable}\nimport json, sys\n"
            "prompt = sys.stdin.read()\n"
            "assert 'Check other local DualEntry workspaces first' in prompt\n"
            "assert 'Private local correction' not in prompt\n"
            "print(json.dumps({'type': 'item.completed', 'item': {'type': 'agent_message', 'text': 'Fixture check planned'}}))\n"
            "print(json.dumps({'type': 'turn.completed', 'usage': {'input_tokens': 100, 'cached_input_tokens': 0, 'output_tokens': 30}}))\n"
        )
        fake_codex.chmod(0o755)
        self.workday._run(grandchild["id"], issue, str(fake_codex),
                          self.workday.state_dir / "triage-workspace", "test-model", result, True)
        self.assertEqual(self.workday.status()["run"]["status"], "complete")
        self.assertEqual(self.workday.issue(issue["url"])["runs"][0]["used_note_ids"], [shared["note"]["id"]])
        self.assertEqual(self.workday.share_issue_note(issue["url"], shared["note"]["id"], False)["note"]["shared_with_workers"], 0)
        self.assertEqual(private["note"]["shared_with_workers"], 0)

    def test_revoked_note_is_removed_before_worker_prompt(self):
        issue = {"url": "https://github.com/Expensify/App/issues/12", "title": "Test note revocation",
                 "body": "Investigate", "column": "Daily", "state": "Ready for triage"}
        note_id = self.workday.add_issue_note(issue["url"], "Revoked instruction")["note"]["id"]
        self.workday.share_issue_note(issue["url"], note_id, True)
        with mock.patch("workday.threading.Thread.start"):
            run = self.workday.start([issue], all_issue_types=True)["run"]
        self.assertEqual(run["used_note_ids"], [note_id])
        self.workday.share_issue_note(issue["url"], note_id, False)
        fake_codex = self.root / "fake-revoked-note-codex"
        fake_codex.write_text(
            f"#!{sys.executable}\nimport json, sys\n"
            "assert 'Revoked instruction' not in sys.stdin.read()\n"
            "print(json.dumps({'type': 'item.completed', 'item': {'type': 'agent_message', 'text': 'No note included'}}))\n"
            "print(json.dumps({'type': 'turn.completed', 'usage': {'input_tokens': 100, 'cached_input_tokens': 0, 'output_tokens': 30}}))\n"
        )
        fake_codex.chmod(0o755)
        self.workday._run(run["id"], issue, str(fake_codex), self.root, "test-model")
        self.assertEqual(self.workday.issue(issue["url"])["runs"][0]["used_note_ids"], [])

    def test_existing_private_notes_migrate_without_being_shared(self):
        legacy_dir = self.root / "legacy-notes"
        legacy_dir.mkdir()
        with sqlite3.connect(legacy_dir / "workday.sqlite") as db:
            db.execute("""CREATE TABLE issue_notes (id TEXT PRIMARY KEY, issue_url TEXT NOT NULL,
                          body TEXT NOT NULL, created_at TEXT NOT NULL)""")
            db.execute("INSERT INTO issue_notes VALUES ('old', 'https://github.com/Expensify/App/issues/12', 'Keep private', '2026-12-28T10:00:00+00:00')")
        migrated = Workday(legacy_dir)
        note = migrated.issue("https://github.com/Expensify/App/issues/12")["notes"][0]
        self.assertEqual(note["body"], "Keep private")
        self.assertEqual(note["shared_with_workers"], 0)
        self.assertIsNone(note["shared_at"])

    def test_structured_result_preserves_the_short_decision_fields(self):
        result = result_from_message('{"outcome":"needs_user","headline":"Provider response may contain sensitive data","findings":["The logger stores the full response"],"next_step":"Inspect a sanitized sample","next_owner":"user","question":"Can you share the response shape?","evidence_links":["https://github.com/Expensify/Auth/commit/123"]}')
        self.assertEqual(result["next_owner"], "user")
        self.assertEqual(result["findings"], ["The logger stores the full response"])

    def test_legacy_result_is_compact_plain_text_with_evidence_preserved(self):
        result = result_from_message(
            "**Verdict: Confirmed logging risk**\n\n"
            "The [cited Auth commit](https://github.com/Expensify/Auth/commit/123) adds the `Provider error response` warning. "
            "It also stores the full response in log fields.\n\n"
            "**Next step:** Check the latest event through an approved source. Then assess the logging change."
        )
        self.assertEqual(result["findings"], ["The cited Auth commit adds the Provider error response warning."])
        self.assertEqual(result["next_step"], "Check the latest event through an approved source.")
        self.assertEqual(result["evidence_links"], ["https://github.com/Expensify/Auth/commit/123"])

    def test_migrates_existing_run_without_losing_its_result(self):
        legacy_dir = self.root / "legacy"
        legacy_dir.mkdir()
        with contextlib.closing(sqlite3.connect(legacy_dir / "workday.sqlite")) as db:
            with db:
                db.execute("CREATE TABLE runs (id TEXT PRIMARY KEY, issue_url TEXT, title TEXT, column_name TEXT, status TEXT, started_at TEXT, ended_at TEXT, model TEXT, session_id TEXT, input_tokens INTEGER, cached_input_tokens INTEGER, output_tokens INTEGER, summary TEXT, error TEXT)")
                db.execute("INSERT INTO runs (id, issue_url, title, column_name, status, started_at, model, summary) VALUES ('legacy', 'https://github.com/Expensify/Expensify/issues/720031', '[BugBot] Provider error', 'Daily', 'complete', '2026-12-23', 'gpt-6-luna', '**Verdict: Confirmed logging risk**\n\nThe warning stores the provider response.\n\n**Next step:** Inspect the latest event.')")
        migrated = Workday(legacy_dir)
        self.assertEqual(migrated.status()["run"]["result"]["headline"], "Confirmed logging risk")
        self.assertEqual(json.loads(migrated.status()["run"]["rate_json"])["output"], "0.75")
        self.assertEqual(migrated.history(search="720031")["total"], 1)

    def test_simulated_input_handoff_survives_restart_and_rechecks_the_issue(self):
        issue = {
            "url": "https://github.com/Expensify/Expensify/issues/720031",
            "title": "[BugBot] Provider response",
            "body": "Original issue details",
            "column": "Daily",
            "state": "Ready for triage",
        }
        with self.workday._connect() as db:
            db.execute(
                """INSERT INTO runs (id, issue_url, title, column_name, status, started_at, model, summary)
                   VALUES ('saved-run', ?, ?, 'Daily', 'complete', '2026-12-23', 'test-model', ?)""",
                (issue["url"], issue["title"], "**Verdict: Confirmed logging risk**\n\nThe logger stores the full response.\n\n**Next step:** Inspect a sanitized event."),
            )
        first = self.workday.create_demo_decision("saved-run", issue)["decision"]
        self.assertEqual(first["run_id"], "saved-run")
        self.assertEqual(first["status"], "pending")
        self.assertEqual(self.workday.decisions()["attention_count"], 1)
        self.assertEqual(self.workday.create_demo_decision("saved-run", issue)["decision"]["id"], first["id"])

        snoozed = self.workday.respond_to_decision(first["id"], "snooze")["decision"]
        self.assertEqual(snoozed["status"], "snoozed")
        self.assertEqual(self.workday.decisions()["attention_count"], 0)
        restarted = Workday(self.root / "state")
        self.assertEqual(restarted.decisions()["decisions"][0]["status"], "snoozed")
        reopened = restarted.respond_to_decision(first["id"], "reopen")["decision"]
        self.assertEqual(reopened["status"], "pending")
        self.assertEqual(restarted.decisions()["attention_count"], 1)
        ready = restarted.respond_to_decision(first["id"], "revise", "Use only sanitized event details", issue, "agent")["decision"]
        self.assertEqual(ready["status"], "ready")
        self.assertEqual(ready["next_owner"], "unknown")
        self.assertEqual(ready["chosen_owner"], "agent")
        self.assertEqual(ready["guidance"], "Use only sanitized event details")
        self.assertIn("no work started", ready["check_result"])
        self.assertEqual(len(ready["events"]), 4)
        self.assertEqual(restarted.decisions()["attention_count"], 0)
        self.assertEqual(Workday(self.root / "state").decisions()["decisions"][0]["run_id"], "saved-run")

        second = restarted.create_demo_decision("saved-run", issue)["decision"]
        changed = {**issue, "body": "The issue changed after the request"}
        stale = restarted.respond_to_decision(second["id"], "approve_agent", issue=changed, actor="agent")["decision"]
        self.assertEqual(stale["status"], "stale")
        self.assertEqual(restarted.decisions()["attention_count"], 1)
        self.assertIn("no work started", stale["events"][-1]["detail"])
        self.assertEqual(restarted.create_demo_decision("saved-run", changed)["decision"]["status"], "pending")
        self.assertEqual(restarted.decisions()["attention_count"], 2)
        restarted.respond_to_decision(second["id"], "complete")
        self.assertEqual(restarted.decisions()["attention_count"], 1)

    def test_snoozed_request_returns_after_one_day(self):
        issue = {"url": "https://github.com/Expensify/Expensify/issues/1", "title": "[BugBot] One", "body": "Details", "column": "Daily", "state": "Ready for triage"}
        with self.workday._connect() as db:
            db.execute("INSERT INTO runs (id, issue_url, title, column_name, status, started_at, model) VALUES ('run', ?, ?, 'Daily', 'complete', '2026-12-23', 'test-model')", (issue["url"], issue["title"]))
        decision_id = self.workday.create_demo_decision("run", issue)["decision"]["id"]
        self.workday.respond_to_decision(decision_id, "snooze")
        with self.workday._connect() as db:
            db.execute("UPDATE decisions SET snoozed_until = '2020-01-01' WHERE id = ?", (decision_id,))
        resumed = self.workday.decisions()["decisions"][0]
        self.assertEqual(resumed["status"], "pending")
        self.assertEqual(self.workday.decisions()["attention_count"], 1)
        self.assertIn("Snooze ended", resumed["events"][-1]["detail"])

    def test_unnecessary_request_can_be_dismissed_with_saved_reason(self):
        issue = {"url": "https://github.com/Expensify/Expensify/issues/720562", "title": "[BugBot] Rate limit", "body": "Alert", "column": "Daily", "state": "Ready for triage"}
        with self.workday._connect() as db:
            db.execute("INSERT INTO runs (id, issue_url, title, column_name, status, started_at, model, summary) VALUES ('recheck', ?, ?, 'Daily', 'complete', '2026-12-27', 'test-model', 'Question')", (issue["url"], issue["title"]))
        decision = self.workday.create_demo_decision("recheck", issue)["decision"]
        with self.assertRaisesRegex(ValueError, "1 to 2000"):
            self.workday.respond_to_decision(decision["id"], "dismiss", "")
        self.assertEqual(self.workday.decisions()["attention_count"], 1)
        closed = self.workday.respond_to_decision(decision["id"], "dismiss", "Existing issue comments answer this question.")["decision"]
        self.assertEqual((closed["status"], closed["response_kind"]), ("dismissed", "dismiss"))
        self.assertEqual(closed["guidance"], "Existing issue comments answer this question.")
        self.assertIn("Dismissed as unnecessary", closed["events"][-1]["detail"])
        restarted = Workday(self.root / "state")
        self.assertEqual(restarted.decisions()["attention_count"], 0)
        self.assertEqual(restarted.decisions()["decisions"][0]["status"], "dismissed")

    def test_input_handoff_rejects_wrong_issue_and_empty_revision(self):
        issue = {"url": "https://github.com/Expensify/Expensify/issues/1", "title": "[BugBot] One", "body": "Details", "column": "Daily", "state": "Ready for triage"}
        with self.workday._connect() as db:
            db.execute("INSERT INTO runs (id, issue_url, title, column_name, status, started_at, model) VALUES ('run', ?, ?, 'Daily', 'complete', '2026-12-23', 'test-model')", (issue["url"], issue["title"]))
        decision = self.workday.create_demo_decision("run", issue)["decision"]
        with self.assertRaisesRegex(ValueError, "Guidance or clarification question"):
            self.workday.respond_to_decision(decision["id"], "revise", "", issue, "agent")
        with self.assertRaisesRegex(ValueError, "does not match"):
            self.workday.respond_to_decision(decision["id"], "approve_agent", issue={**issue, "url": "https://github.com/Expensify/Expensify/issues/2"}, actor="agent")
        parked = self.workday.respond_to_decision(decision["id"], "approve_agent", issue={**issue, "state": "On hold"}, actor="agent")["decision"]
        self.assertEqual(parked["status"], "stale")

    def test_user_can_take_next_step_or_request_clarification(self):
        issue = {"url": "https://github.com/Expensify/Expensify/issues/1", "title": "[BugBot] One", "body": "Details", "column": "Daily", "state": "Ready for triage"}
        result = '{"outcome":"needs_user","headline":"Need event details","findings":[],"next_step":"Provide sanitized event details","next_owner":"user","question":"Can you provide the event shape?","evidence_links":[]}'
        with self.workday._connect() as db:
            db.execute("INSERT INTO runs (id, issue_url, title, column_name, status, started_at, model, summary) VALUES ('run', ?, ?, 'Daily', 'complete', '2026-12-23', 'test-model', ?)", (issue["url"], issue["title"], result))
        first = self.workday.create_demo_decision("run", issue)["decision"]
        self.assertEqual(first["next_owner"], "user")
        question = self.workday.respond_to_decision(first["id"], "ask_clarification", "Which event should I find?", issue, "user")["decision"]
        self.assertEqual(question["status"], "clarification_requested")
        self.assertEqual(question["chosen_owner"], "user")
        self.assertEqual(question["guidance"], "Which event should I find?")
        self.assertIn("no worker started", question["check_result"])
        second = self.workday.create_demo_decision("run", issue)["decision"]
        self.assertEqual(self.workday.respond_to_decision(second["id"], "user_take", issue=issue, actor="user")["decision"]["status"], "waiting_user")
        self.assertEqual(self.workday.decisions()["attention_count"], 1)
        self.workday.respond_to_decision(second["id"], "complete")
        self.assertEqual(self.workday.decisions()["attention_count"], 0)
        with self.assertRaisesRegex(ValueError, "Choose the agent"):
            self.workday.respond_to_decision(second["id"], "approve_agent", issue=issue, actor="user")
        legacy_tab = self.workday.create_demo_decision("run", issue)["decision"]
        self.assertEqual(
            self.workday.respond_to_decision(legacy_tab["id"], "revise", "Test guidance", issue)["decision"]["chosen_owner"],
            "agent",
        )

    def test_migrates_existing_input_request_without_losing_the_response(self):
        legacy_dir = self.root / "legacy-decisions"
        legacy_dir.mkdir()
        issue = {"url": "https://github.com/Expensify/Expensify/issues/1", "title": "[BugBot] One", "body": "Details", "column": "Daily", "state": "Ready for triage"}
        with contextlib.closing(sqlite3.connect(legacy_dir / "workday.sqlite")) as db:
            with db:
                db.execute("""CREATE TABLE decisions (
                    id TEXT PRIMARY KEY, run_id TEXT NOT NULL, issue_url TEXT NOT NULL,
                    title TEXT NOT NULL, question TEXT NOT NULL, proposed_action TEXT NOT NULL,
                    evidence_json TEXT NOT NULL, snapshot_digest TEXT NOT NULL,
                    status TEXT NOT NULL, response_kind TEXT, guidance TEXT,
                    created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
                    snoozed_until TEXT, check_result TEXT
                )""")
                db.execute("INSERT INTO decisions VALUES ('old', 'run', ?, ?, 'What next?', 'Check event', '[]', ?, 'pending', NULL, NULL, '2026-12-23', '2026-12-23', NULL, NULL)", (issue["url"], issue["title"], Workday._snapshot_digest(issue)))
        migrated = Workday(legacy_dir)
        decision = migrated.decisions()["decisions"][0]
        self.assertEqual(decision["next_owner"], "unknown")
        self.assertEqual(decision["source"], "demo")
        self.assertEqual(decision["status"], "pending")
        responded = migrated.respond_to_decision("old", "approve_agent", issue=issue, actor="agent")["decision"]
        self.assertEqual((responded["status"], responded["chosen_owner"]), ("ready", "agent"))

    def test_attention_count_includes_requests_beyond_the_display_page(self):
        with self.workday._connect() as db:
            for number in range(31):
                db.execute(
                    """INSERT INTO decisions (
                        id, run_id, issue_url, title, question, proposed_action, evidence_json,
                        snapshot_digest, status, created_at, updated_at
                    ) VALUES (?, 'run', ?, 'Issue', 'Question', 'Action', '[]', 'digest', 'pending', '2026-12-23', '2026-12-23')""",
                    (str(number), f"https://github.com/Expensify/Expensify/issues/{number + 1}"),
                )
        summary = self.workday.decisions()
        self.assertEqual(len(summary["decisions"]), 30)
        self.assertEqual(summary["attention_count"], 31)


if __name__ == "__main__":
    unittest.main()
