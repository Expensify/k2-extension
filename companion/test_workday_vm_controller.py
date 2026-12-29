import hashlib
import os
from pathlib import Path
import subprocess
import tempfile
import unittest
import uuid
from unittest.mock import patch

import workday_vm_controller as vm


class ControllerBridgeTest(unittest.TestCase):
    def setUp(self):
        scratch = tempfile.TemporaryDirectory()
        self.addCleanup(scratch.cleanup)
        base = Path(scratch.name).resolve()
        self.state = base / "state"
        self.web = base / "Web-Expensify"
        self.web.mkdir()
        self.fixture = "_tests/integration/ExampleTest.php"
        path = self.web / self.fixture
        path.parent.mkdir(parents=True)
        path.write_text("base\n")

        def git(tree, *args):
            return subprocess.check_output(["git", "-C", str(tree), *args], stderr=subprocess.DEVNULL).strip()
        git(self.web, "init", "-q")
        git(self.web, "add", ".")
        git(self.web, "-c", "user.name=Test", "-c", "user.email=test@localhost", "-c", "commit.gpgsign=false",
            "commit", "-qm", "base fixture")
        run = str(uuid.uuid4())
        self.tree = self.state / "worktrees/Web-Expensify" / run
        self.tree.parent.mkdir(parents=True)
        git(self.web, "worktree", "add", "--detach", str(self.tree), "HEAD")
        (self.tree / self.fixture).write_text("patch\n")
        self.env = patch.dict(os.environ, {"K2_TODO_DIR": str(self.state), "K2_WORKDAY_ROOT": str(base)})
        self.env.start()
        self.addCleanup(self.env.stop)
        self.task = {"request_id": str(uuid.uuid4()), "run_id": run, "worktree_path": str(self.tree),
                     "head": git(self.web, "rev-parse", "HEAD").decode(), "fixture": self.fixture,
                     "patch_sha256": hashlib.sha256(vm._git(self.tree, "diff", "--binary", "HEAD")).hexdigest(),
                     "fixture_sha256": hashlib.sha256(b"patch\n").hexdigest()}
        self.snapshot = vm._snapshot(self.task)
        self.calls = []
        self.held = False
        self.job = "ab" * 16

    def rpc(self, method, args):
        self.calls.append(method)
        if method == "workday_fixture_recipe":
            snapshot = self.snapshot
            return {"supported": True, "prepare_instance_id": "primary", "protocol_version": 1, "test_case": "ExampleTest::testExample",
                    "snapshot_tree": vm._git(self.web, "rev-parse", snapshot + "^{tree}").decode().strip(),
                    "chatgpt_mode": "mock", "test_resource_slot": 2}
        if method == "web_prepare_commits":
            self.sha, = args["expected_web_shas"]
            self.assertEqual(args["instance_id"], "primary")
            return {"prepared": True, "commits": [{"sha": self.sha, "instances": {"primary": "already_present"}}]}
        if method == "vm_pool_status":
            return {"instances": [{"instance_id": "primary", "guest_reachable": True, "vagrant_state": "running",
                    "auth_port_4444": "listening", "services": {"auth": "active", "bedrock": "active"},
                    "reservation": {"state": "reserved" if self.held else "available",
                                    "contact_session_id": self.task["request_id"] if self.held else None}}]}
        if method == "vm_reserve":
            self.held = True
            return {"reserved": True, "instance_id": "primary", "reservation_token": args["request_capability"]}
        if method == "web_start":
            self.assertEqual(args["test_resource_slot"], 2)
            self.assertEqual(args["expected_web_sha"], self.sha)
            return {"started": True, "job_id": self.job}
        if method == "vm_job":
            return {"instance_id": "primary", "operation": "web_test", "job_id": self.job, "state": "completed",
                    "contact_session_id": self.task["request_id"], "expected_web_sha": self.sha,
                    "test_file": self.fixture, "test_case": "ExampleTest::testExample",
                    "web_snapshot_cleanup_status": "clean", "cleanup_status": "clean", "result_category": "passed",
                    "selected_test_result": {"executed": True, "status": "passed"}, "exit_code": 0, "test_exit_code": 0}
        if method == "vm_release":
            self.held = False
            return {"released": True}
        self.fail(method)

    def test_pinned_snapshot_and_restart(self):
        with patch.object(vm, "_rpc", self.rpc):
            self.assertEqual(vm.prepare(self.task)["state"], "ready")
            self.assertEqual(vm.start(self.task)["state"], "running")
            self.assertEqual(vm._git(self.web, "show", self.sha + ":" + self.fixture), b"patch\n")
            self.assertEqual(vm._git(self.web, "rev-parse", "HEAD").decode().strip(), self.task["head"])
            self.assertEqual(vm._git(self.tree, "diff", "--cached"), b"")
            receipt = vm.poll(self.task)
            self.assertEqual(receipt["state"], "passed")
            self.assertTrue(receipt["restored"])
            self.assertEqual(vm.poll(self.task), receipt)
            self.assertEqual(self.calls.count("web_start"), 1)
            self.assertEqual(self.calls.count("vm_release"), 1)

    def test_older_controller_cannot_prepare_all_repositories(self):
        def old_controller(method, args):
            result = self.rpc(method, args)
            if method == "workday_fixture_recipe":
                result.pop("prepare_instance_id")
            return result

        with patch.object(vm, "_rpc", old_controller):
            self.assertEqual(vm.prepare(self.task)["state"], "unavailable")
            self.assertEqual(vm.start(self.task)["state"], "unavailable")
        self.assertNotIn("web_prepare_commits", self.calls)
        self.assertNotIn("vm_reserve", self.calls)

    def test_preparation_receipt_must_match_only_the_primary_instance(self):
        def wrong_scope(method, args):
            result = self.rpc(method, args)
            if method == "web_prepare_commits":
                result["commits"][0]["instances"]["secondary"] = "imported"
            return result

        with patch.object(vm, "_rpc", wrong_scope):
            self.assertEqual(vm.start(self.task)["state"], "unavailable")
        self.assertNotIn("vm_reserve", self.calls)

    def test_changed_patch_cannot_start(self):
        (self.tree / self.fixture).write_text("changed\n")
        with patch.object(vm, "_rpc", self.rpc):
            self.assertEqual(vm.start(self.task)["state"], "unavailable")
        self.assertNotIn("vm_reserve", self.calls)

    def test_lost_start_response_never_submits_again(self):
        def lost(method, args):
            self.assertNotEqual(self.calls.count("web_start"), 2)
            result = self.rpc(method, args)
            if method == "web_start":
                raise vm.ControllerError("lost response")
            return result
        with patch.object(vm, "_rpc", lost):
            self.assertEqual(vm.start(self.task)["state"], "unknown")
            self.assertEqual(vm.start(self.task)["state"], "unknown")
            self.assertEqual(self.calls.count("web_start"), 1)
            self.assertTrue(self.held)

    def test_auth_baseline_rejection_is_safe_and_survives_a_poll(self):
        marker = "private controller diagnostic"

        def rejected(method, args):
            result = self.rpc(method, args)
            if method == "web_start":
                return {"started": False, "failure_category": "no_eligible_vm",
                        "instance_failures": {"primary": "auth_baseline_unavailable", "secondary": marker},
                        "error": marker}
            return result

        with patch.object(vm, "_rpc", rejected):
            outcome = vm.start(self.task)
            self.assertEqual(outcome["state"], "unavailable")
            self.assertEqual(outcome["defer"], "auth_baseline_unavailable")
            self.assertIn("verified installed Auth build", outcome["detail"])
            self.assertNotIn(marker, repr(outcome))
            self.assertFalse(self.held)
            self.assertEqual(self.calls.count("vm_release"), 1)
            recovered = vm.poll(self.task)
            self.assertEqual(recovered["defer"], outcome["defer"])
            self.assertEqual(recovered["state"], "unadmitted")
        for failures in ({"primary": marker}, marker, None):
            fallback = vm._declined_test({"failure_category": "no_eligible_vm", "instance_failures": failures})
            self.assertEqual(fallback["defer"], "test_declined")
            self.assertNotIn(marker, repr(fallback))

    def test_incomplete_cleanup_holds_lease(self):
        def dirty(method, args):
            result = self.rpc(method, args)
            if method == "vm_job":
                result["test_resource_cleanup_pending"] = True
            return result
        with patch.object(vm, "_rpc", dirty):
            vm.start(self.task)
            self.assertEqual(vm.poll(self.task)["state"], "unknown")
            self.assertTrue(self.held)
