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
        self.instance = "primary"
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
            self.assertEqual(args["instance_id"], self.instance)
            return {"prepared": True, "commits": [{"sha": self.sha, "instances": {self.instance: "already_present"}}]}
        if method == "vm_pool_status":
            return {"instances": [{"instance_id": self.instance, "guest_reachable": True, "vagrant_state": "running",
                    "auth_port_4444": "listening", "services": {"auth": "active", "bedrock": "active"},
                    "reservation": {"state": "reserved" if self.held else "available",
                                    "contact_session_id": self.task["request_id"] if self.held else None}}]}
        if method == "vm_reserve":
            self.assertEqual(args["instance_id"], self.instance)
            self.held = True
            return {"reserved": True, "instance_id": self.instance, "reservation_token": args["request_capability"]}
        if method == "web_start":
            self.assertEqual(args["instance_id"], self.instance)
            self.assertEqual(args["test_resource_slot"], 2)
            self.assertEqual(args["expected_web_sha"], self.sha)
            return {"started": True, "job_id": self.job}
        if method == "vm_job":
            return {"instance_id": self.instance, "operation": "web_test", "job_id": self.job, "state": "completed",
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

    def test_opt_in_pool_pins_workday2_through_poll_and_cleanup(self):
        self.instance = "workday2"

        def multi(method, args):
            result = self.rpc(method, args)
            if method == "workday_fixture_recipe":
                result["prepare_instance_ids"] = ["primary", "workday2", "secondary"]
            if method == "vm_pool_status":
                selected, = result["instances"]
                result["instances"] = [dict(selected, instance_id="secondary"),
                                       dict(selected, instance_id="primary", active_job={"state":"running"}), selected]
            return result

        with patch.object(vm, "_rpc", multi):
            self.assertEqual(vm.start(self.task)["state"], "running")
            journal = vm._journal(self.task)
            self.assertIn('"instance_id": "workday2"', journal.read_text())
            self.assertEqual(vm.start(self.task)["state"], "passed")  # Reload persisted job
            self.assertIn("workday2", vm.poll(self.task)["detail"])
        self.assertEqual(self.calls.count("web_start"), 1)
        self.assertEqual(self.calls.count("vm_release"), 1)

    def test_reserved_primary_and_healthy_secondary_cannot_expand_legacy_recipe(self):
        def legacy(method, args):
            result = self.rpc(method, args)
            if method == "vm_pool_status":
                primary, = result["instances"]
                result["instances"] = [dict(primary, instance_id="workday2"), dict(primary, instance_id="secondary"),
                                       dict(primary, reservation={"state":"reserved"})]
            return result

        with patch.object(vm, "_rpc", legacy):
            self.assertEqual(vm.start(self.task)["state"], "unavailable")
        self.assertNotIn("web_prepare_commits", self.calls)
        self.assertNotIn("vm_reserve", self.calls)

    def test_rejected_primary_releases_before_alternate_is_admitted(self):
        starts = []
        def pool(method, args):
            if method in ("web_prepare_commits", "vm_reserve", "web_start"):
                self.instance = args["instance_id"]
            result = self.rpc(method, args)
            if method == "vm_pool_status":
                owned, = result["instances"]
                other = "primary" if self.instance == "workday2" else "workday2"
                result["instances"].append(dict(owned, instance_id=other, reservation={"state": "available"}))
            elif method == "workday_fixture_recipe":
                result["prepare_instance_ids"] = ["primary", "workday2"]
            elif method == "web_start":
                starts.append(self.instance)
                if self.instance == "primary":
                    return {"started": False, "failure_category": "no_eligible_vm",
                            "instance_failures": {"primary": "auth_baseline_unavailable"}}
            return result

        with patch.object(vm, "_rpc", pool):
            self.assertEqual(vm.start(self.task)["defer"], "alternate_vm_available")
            self.assertFalse(self.held)
            self.assertEqual(vm.start(self.task)["state"], "running")
            self.assertEqual(vm.poll(self.task)["state"], "passed")
        self.assertEqual(starts, ["primary", "workday2"])
        self.assertEqual(self.calls.count("vm_release"), 2)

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

    def test_recovered_missing_result_releases_only_with_complete_proof(self):
        changes = {}

        def recovered(method, args):
            result = self.rpc(method, args)
            if method == "vm_job":
                for field in ("cleanup_status", "selected_test_result", "test_exit_code"):
                    del result[field]
                result.update(failure_category="guest_result_missing", result_category="cleanup_failed",
                              exit_code=2, recovery_probe="stopped", test_resource_cleanup_pending=False,
                              web_snapshot_cleanup_pending=False)
                for field, value in changes.items():
                    if value is None:
                        result.pop(field)
                    else:
                        result[field] = value
            return result

        with patch.object(vm, "_rpc", recovered):
            self.assertEqual(vm.start(self.task)["state"], "running")
            for field, value in (
                ("exit_code", 0), ("exit_code", 2.0), ("failure_category", None), ("result_category", "passed"),
                ("state", "recovery_required"), ("recovery_probe", "snapshot_cleanup_pending"),
                ("web_snapshot_cleanup_status", "deferred"), ("web_snapshot_cleanup_pending", True),
                ("web_snapshot_cleanup_pending", None), ("test_resource_cleanup_pending", None),
                ("test_resource_cleanup_pending", 0), ("cleanup_status", "failed"), ("test_exit_code", 0),
                ("selected_test_result", {"executed": True, "status": "passed"}),
                ("job_id", "cd" * 16), ("operation", "web_prepare"), ("instance_id", "workday2"),
                ("test_file", "other.php"), ("test_case", "Other::test"), ("expected_web_sha", "0" * 40),
                ("contact_session_id", str(uuid.uuid4())),
            ):
                with self.subTest(field=field, value=value):
                    changes[field] = value
                    self.assertEqual(vm.poll(self.task)["state"], "unknown")
                    self.assertTrue(self.held)
                    del changes[field]
            receipt = vm.poll(self.task)
            self.assertEqual(receipt["state"], "blocked")
            self.assertIn("no PHPUnit result", receipt["detail"])
            self.assertTrue(receipt["restored"])
            self.assertFalse(self.held)
            self.assertEqual(vm.poll(self.task), receipt)
            self.assertEqual(self.calls.count("vm_release"), 1)
            self.assertEqual(self.calls.count("web_start"), 1)

    def test_new_fixture_qualifies_exactly_one_added_file_and_builds_reviewed_tree(self):
        tracked = self.tree / self.fixture
        tracked.write_text("base\n")
        added = tracked.with_name("AddedTest.php")
        added.write_text("approved new test\n")
        fixture = added.relative_to(self.tree).as_posix()
        task = {**self.task, "fixture":fixture}
        identity = vm.new_fixture_evidence(task)
        self.assertEqual(identity["fixture_sha256"], hashlib.sha256(added.read_bytes()).hexdigest())
        self.assertEqual(vm._git(self.tree, "diff", "--cached"), b"")
        digest = vm._git(self.tree, "hash-object", fixture).decode().strip()
        diff = (f"diff --git a/{fixture} b/{fixture}\nnew file mode 100644\n"
                f"index {'0' * 40}..{digest}\n--- /dev/null\n+++ b/{fixture}\n@@ -0,0 +1 @@\n+approved new test\n")
        self.assertEqual(identity["patch_sha256"], hashlib.sha256(diff.encode()).hexdigest())
        recipe = {"supported":True, "protocol_version":1, "prepare_instance_id":"primary",
                  "test_resource_slot":2, "chatgpt_mode":"mock", "snapshot_tree":identity["snapshot_tree"]}
        with patch.object(vm, "_rpc", return_value={**recipe, "snapshot_tree":"c"*40}), self.assertRaisesRegex(ValueError, "no matching"):
            vm.qualify_new_fixture(task)
        with patch.object(vm, "_rpc", return_value=recipe) as rpc:
            self.assertEqual(vm.qualify_new_fixture(task), identity)
            self.assertEqual(rpc.call_args.args[1]["patch_sha256"], identity["patch_sha256"])
        snapshot = vm._snapshot({**task, **identity}, identity["snapshot_tree"])
        self.assertEqual(vm._git(self.web, "rev-parse", snapshot + "^{tree}").decode().strip(), identity["snapshot_tree"])
        self.assertEqual(vm._git(self.web, "diff-tree", "--no-commit-id", "--name-status", "-r", snapshot),
                         ("A\t" + fixture + "\n").encode())
        self.assertEqual(vm._git(self.tree, "ls-files", "--others", "--exclude-standard"), (fixture + "\n").encode())
        added.write_text("changed test\n")
        with self.assertRaises(ValueError):
            vm._snapshot({**task, **identity}, identity["snapshot_tree"])
        other = added.with_name("Other.php")
        other.write_text("extra")
        with self.assertRaises(ValueError):
            vm.new_fixture_evidence(task)
        other.unlink()
        tracked.write_text("additional tracked edit")
        with self.assertRaises(ValueError):
            vm.new_fixture_evidence(task)
        vm._git(self.tree, "add", self.fixture)
        tracked.write_text("base\n")
        with self.assertRaises(ValueError):
            vm.new_fixture_evidence(task)
        vm._git(self.tree, "restore", "--staged", self.fixture)
        added.chmod(0o755)
        with self.assertRaises(ValueError):
            vm.new_fixture_evidence(task)
        added.unlink()
        added.symlink_to(tracked)
        with self.assertRaises(ValueError):
            vm.new_fixture_evidence(task)

    def test_reviewed_product_edit_and_unchanged_new_fixture_are_pinned_together(self):
        (self.tree / self.fixture).write_text("base\n")
        source = "lib/Notification/Standard.php"
        path = self.tree / source
        path.parent.mkdir(parents=True)
        path.write_text("original product\n")
        vm._git(self.tree, "add", source)
        vm._git(self.tree, "-c", "user.name=Test", "-c", "user.email=t@example.org", "-c", "commit.gpgsign=false",
                "commit", "-qm", "product baseline")
        fixture = "_tests/integration/AddedTest.php"
        (self.tree / fixture).write_text("original regression test\n")
        task = {**self.task, "fixture":fixture, "head":vm._git(self.tree, "rev-parse", "HEAD").decode().strip()}
        old = vm.new_fixture_evidence(task)
        path.write_text("corrected product\n")
        with self.assertRaises(ValueError):
            vm.new_fixture_evidence(task)
        task["snapshot_paths"] = [fixture, source]
        identity = vm.new_fixture_evidence(task)
        self.assertEqual(identity["fixture_sha256"], old["fixture_sha256"])
        self.assertNotEqual(identity["patch_sha256"], old["patch_sha256"])
        recipe = {"supported":True, "protocol_version":1, "prepare_instance_id":"primary",
                  "snapshot_tree":identity["snapshot_tree"], "test_resource_slot":2, "chatgpt_mode":"mock"}
        with patch.object(vm, "_rpc", return_value=recipe), self.assertRaisesRegex(ValueError, "matching reviewed"):
            vm.qualify_new_fixture(task)
        with patch.object(vm, "_rpc", return_value={**recipe, "snapshot_paths":task["snapshot_paths"]}):
            self.assertEqual(vm.qualify_new_fixture(task), identity)
        snapshot = vm._snapshot({**task, **identity}, identity["snapshot_tree"])
        self.assertEqual(vm._git(self.tree, "show", snapshot+":"+source), b"corrected product\n")
        self.assertEqual(vm._git(self.tree, "show", snapshot+":"+fixture), b"original regression test\n")
        self.assertEqual(vm._git(self.tree, "diff-tree","-r","--name-only","--no-commit-id",snapshot).decode().splitlines(),
                         [fixture,source])
        with self.assertRaises(ValueError):
            vm._snapshot({**task, **identity}, old["snapshot_tree"])
        (self.tree/self.fixture).write_text("extra change\n")
        with self.assertRaises(ValueError):
            vm.new_fixture_evidence(task)

    def test_support_fixture_requires_the_exact_new_helper_and_tracked_caller(self):
        (self.tree/self.fixture).write_text("base\n")
        caller = "_support/_emailtest.php"
        helper = "_support/EmailTestPreview.php"
        fixture = "_tests/integration/support/EmailTestPreviewTest.php"
        (self.tree/caller).parent.mkdir()
        (self.tree/caller).write_text("old caller\n")
        vm._git(self.tree, "add", caller)
        vm._git(self.tree, "-c", "user.name=Test", "-c", "user.email=t@example.org", "-c", "commit.gpgsign=false",
                "commit", "-qm", "tracked caller")
        (self.tree/fixture).parent.mkdir()
        contents = {caller:"new caller\n", helper:"new helper\n", fixture:"new test\n"}
        for filename, data in contents.items():
            (self.tree/filename).write_text(data)
        task = {**self.task, "fixture":fixture, "head":vm._git(self.tree, "rev-parse", "HEAD").decode().strip(),
                "snapshot_paths":sorted(contents)}
        identity = vm.new_fixture_evidence(task)
        sha = vm._snapshot({**task, **identity}, identity["snapshot_tree"])
        for filename, data in contents.items():
            self.assertEqual(vm._git(self.tree, "show", sha+":"+filename), data.encode())
        self.assertEqual(vm._git(self.tree, "diff-tree", "--name-status", "-r", "--no-commit-id", sha).decode().splitlines(),
                         ["A\t"+helper, "M\t"+caller, "A\t"+fixture])
        for paths in ([fixture, caller, helper], [fixture, helper], [helper, caller, fixture, self.fixture],
                      ["../escape.php", caller, fixture], [helper, "_support/missing.php", fixture]):
            with self.subTest(paths=paths), self.assertRaises(ValueError):
                vm.new_fixture_evidence({**task, "snapshot_paths":paths})
        with patch.object(vm, "_rpc", return_value={"supported":True, "protocol_version":1, "prepare_instance_id":"primary",
                "snapshot_tree":identity["snapshot_tree"], "test_resource_slot":2, "chatgpt_mode":"mock",
                "snapshot_paths":[caller, fixture]}), self.assertRaisesRegex(ValueError, "matching reviewed"):
            vm.qualify_new_fixture(task)
        (self.tree/self.fixture).write_text("other edit\n")
        with self.assertRaises(ValueError):
            vm.new_fixture_evidence(task)
        (self.tree/self.fixture).write_text("base\n")
        (self.tree/helper).chmod(0o755)
        with self.assertRaises(ValueError):
            vm.new_fixture_evidence(task)
        (self.tree/helper).unlink()
        (self.tree/helper).symlink_to(self.tree/caller)
        with self.assertRaises(ValueError):
            vm.new_fixture_evidence(task)

    def test_expanded_case_preserves_previous_class_and_verified_controller_evidence(self):
        (self.tree/self.fixture).write_text("base\n")
        fixture = "_tests/integration/ExtraTest.php"
        path = self.tree/fixture
        original = b"<?php\nclass ExtraTest {\n    public function testOriginal() { expected(); }\n}\n"
        path.write_bytes(original)
        common = {**self.task,"fixture":fixture,"snapshot_paths":[fixture]}
        old = vm.new_fixture_evidence(common)
        snapshot = vm._snapshot({**common,**old},old["snapshot_tree"])
        self.assertTrue(snapshot)
        previous = {**old, "head":common["head"], "snapshot_paths":None}
        receipt = {**common, **old, "job_id":self.job, "status":"passed"}
        journal = {**vm._identity(receipt), "job_id":self.job, "case":"ExtraTest::testOriginal",
                   "phase":"done", "commit":snapshot, "outcome":{"state":"passed"}}
        vm._save(vm._journal(receipt), journal)
        changed = original[:-2] + b"    public function testAdditional() { anotherCheck(); }\n}\n"
        path.write_bytes(changed)
        task = {**common, "test_case":"ExtraTest::testAdditional"}
        fresh = vm.new_fixture_evidence(task)
        self.assertEqual(vm.verify_extended_coverage(task,previous,receipt,fresh),journal["case"])
        with self.assertRaisesRegex(ValueError,"different PHPUnit"):
            vm.verify_extended_coverage({**task,"test_case":journal["case"]},previous,receipt,fresh)
        with self.assertRaisesRegex(ValueError,"saved controller job"):
            vm.verify_extended_coverage(task,previous,{**receipt,"job_id":"different"},fresh)
        path.write_bytes(changed.replace(b"expected();",b"omitted();"))
        with self.assertRaisesRegex(ValueError,"preserve"):
            vm.verify_extended_coverage(task,previous,receipt,vm.new_fixture_evidence(task))
        with patch.object(vm,"_rpc",return_value={"prepare_instance_id":"primary", "test_case":journal["case"]}):
            with self.assertRaisesRegex(vm.ControllerError,"registered PHPUnit case"):
                vm._recipe({**task,**fresh})
