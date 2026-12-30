"""Run revision-pinned Workday fixtures through the existing local VM controller."""
import hashlib
import http.client
import json
import os
from pathlib import Path
import re
import secrets
import stat
import subprocess
import tempfile
import time
import uuid


class ControllerError(Exception):
    """Safe message. Transport exceptions may contain the private endpoint."""


def _state_dir():
    return Path(os.environ.get("K2_TODO_DIR", Path.home() / ".k2-todo")).resolve()


def _root():
    return Path(os.environ.get("K2_WORKDAY_ROOT", Path.home() / "Expensidev")).resolve()


def _rpc(method, arguments):
    token_file = _root() / ".vagrant/vm-mcp-control-token"
    try:
        info = token_file.lstat()
        if not stat.S_ISREG(info.st_mode) or info.st_uid != os.getuid() or info.st_mode & 0o077:
            raise ControllerError("VM controller token permissions need repair.")
        token = token_file.read_text().strip()
        if not re.fullmatch(r"[A-Za-z0-9_-]{40,100}", token):
            raise ControllerError("VM controller configuration needs repair.")
        client = http.client.HTTPConnection("127.0.0.1", 8767, timeout=65)
        try:
            client.request("POST", "/" + token + "/mcp", json.dumps({
                "jsonrpc": "2.0", "id": 1, "method": "tools/call",
                "params": {"name": method, "arguments": arguments},
            }), {"Content-Type": "application/json", "Accept": "application/json, text/event-stream",
                 "MCP-Protocol-Version": "2025-03-26"})
            response = client.getresponse()
            if response.status != 200:
                raise ControllerError("VM controller did not accept the request.")
            raw = response.read(2_000_001)
            if len(raw) > 2_000_000:
                raise ValueError("Oversized controller reply")
            payload = json.loads(raw)
            result = payload.get("result") or {}
            if result.get("isError") or not result.get("content"):
                raise ControllerError("VM controller does not provide the required patch operation.")
            data = json.loads(result["content"][0]["text"])
            if not isinstance(data, dict):
                raise ValueError()
            return data
        finally:
            client.close()
    except (OSError, http.client.HTTPException, ValueError, KeyError, IndexError, TypeError):
        raise ControllerError("VM controller is unavailable or returned an unreadable result.") from None


def _answer(state, detail, **fields):
    return {"state": state, "detail": detail, **fields}


def _identity(task):
    identity = {key: task[key] for key in ("request_id", "head", "fixture", "patch_sha256", "fixture_sha256")}
    if task.get("test_case"):
        identity["test_case"] = task["test_case"]
    return identity


WORKDAY_INSTANCES = ("primary", "workday2")


def _candidates(recipe):
    if recipe.get("prepare_instance_id") != "primary":
        raise ControllerError("Upgrade the VM controller to enable instance-scoped patch preparation.")
    ids = recipe.get("prepare_instance_ids", ["primary"])
    if not isinstance(ids, list) or "primary" not in ids:
        raise ControllerError("The controller returned an invalid Workday VM inventory.")
    # Only these Workday registrations may receive a patch, even if other pool
    # entries are healthy or a future controller advertises more instances.
    return [instance for instance in WORKDAY_INSTANCES if instance in ids]


def _recipe(task):
    recipe = _rpc("workday_fixture_recipe", {
        "expected_web_sha": task["head"], "test_file": task["fixture"],
        "patch_sha256": task["patch_sha256"], "fixture_sha256": task["fixture_sha256"],
    })
    _candidates(recipe)
    if task.get("test_case") and recipe.get("test_case") != task["test_case"]:
        raise ControllerError("The controller recipe does not match the registered PHPUnit case.")
    return recipe


def prepare(task):
    try:
        recipe = _recipe(task)
        if recipe.get("supported") is not True or recipe.get("protocol_version") != 1:
            return _answer("unsupported", "This fixture and local patch need a supported VM test recipe.")
        return _answer("ready", "The controller recognizes the fixture and patch.")
    except ControllerError as error:
        return _answer("unavailable", str(error))


def _git(tree, *args, data=None, env=None):
    return subprocess.run(["git", "--no-optional-locks", "-C", str(tree), *args], input=data, stdout=subprocess.PIPE,
                          stderr=subprocess.DEVNULL, env=env, timeout=40, check=True).stdout


def _fixture_checkout(task):
    tree = _state_dir() / "worktrees" / "Web-Expensify" / str(uuid.UUID(task["run_id"]))
    fixture = task["fixture"]
    if not re.fullmatch(r"_tests/integration/(?:[A-Za-z0-9_]+/)*[A-Za-z0-9_]+Test\.php", fixture):
        raise ValueError("invalid test file")
    path = tree / fixture
    if tree != tree.resolve() or tree != Path(task["worktree_path"]) or path != path.resolve():
        raise ValueError("fixture checkout changed")
    if Path(_git(tree, "rev-parse", "--path-format=absolute", "--git-common-dir").decode().strip()).resolve() != (
            _root() / "Web-Expensify/.git").resolve():
        raise ValueError("wrong object store")
    if _git(tree, "rev-parse", "HEAD").decode().strip() != task["head"]:
        raise ValueError("revision changed")
    return tree, fixture


def new_fixture_evidence(task):
    """Fingerprint one added test without writing to the worktree, shared index, or shared object store."""
    identity, _ = _new_fixture(task, *_fixture_checkout(task))
    return identity


def _new_fixture(task, tree, fixture):
    head = task["head"]
    paths = task.get("snapshot_paths", [fixture])
    if not isinstance(paths, list) or not all(isinstance(name, str) for name in paths) or paths != sorted(set(paths)) or fixture not in paths:
        raise ValueError("Expected a sorted manifest of unique reviewed file paths including the fixture.")
    sources = [name for name in paths if name != fixture]
    support_pair = len(sources) == 2 and all(re.fullmatch(r"_support/[A-Za-z0-9_]+\.php", name) for name in sources)
    if sources and not support_pair and (len(sources) != 1 or not re.fullmatch(r"lib/(?:[A-Za-z0-9_]+/)*[A-Za-z0-9_]+\.php", sources[0])):
        raise ValueError("Unsupported reviewed PHP source manifest.")
    added = [fixture]
    modified = []
    for name in sources:
        entry = _git(tree, "ls-tree", head, "--", name)
        if entry.startswith(b"100644 blob "):
            modified.append(name)
        elif support_pair and not entry:
            added.append(name)
        else:
            raise ValueError("Expected a tracked regular source file or the reviewed new support helper.")
    if support_pair and len(modified) != 1:
        raise ValueError("A support fixture requires one new helper and one modified caller.")
    untracked = b"".join(name.encode() + b"\0" for name in sorted(added))
    changed = b"".join(b"M\0" + name.encode() + b"\0" for name in modified)
    if (_git(tree, "ls-files", "--others", "--exclude-standard", "-z") != untracked
            or _git(tree, "diff", "--name-only", "-z", "--cached", head)
            or _git(tree, "diff", "--name-status", "--no-renames", "-z") != changed
            or _git(tree, "ls-tree", head, "--", fixture)):
        raise ValueError("The local changes must match the complete reviewed fixture manifest.")
    contents = {}
    for name in paths:
        file_path = tree / name
        if file_path.resolve() != file_path:
            raise ValueError("Reviewed paths must be inside the checkout without symlinks.")
        with os.fdopen(os.open(file_path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK), "rb") as handle:
            mode = os.fstat(handle.fileno()).st_mode
            if not stat.S_ISREG(mode) or mode & 0o111:
                raise ValueError("Reviewed files must be regular non-executable files.")
            contents[name] = handle.read()
    with tempfile.TemporaryDirectory() as directory:
        objects = Path(directory) / "objects"
        objects.mkdir()
        env = {**os.environ, "GIT_INDEX_FILE": str(Path(directory) / "index"),
               "GIT_OBJECT_DIRECTORY": str(objects), "GIT_ALTERNATE_OBJECT_DIRECTORIES": str(_root() / "Web-Expensify/.git/objects")}
        _git(tree, "read-tree", head, env=env)
        _stage_files(tree, env, contents)
        diff = _git(tree, "-c", "core.abbrev=40", "diff", "--cached", "--binary", "--full-index", "--no-ext-diff",
                    "--no-textconv", "--no-renames", "--no-color", "--src-prefix=a/", "--dst-prefix=b/",
                    head, "--", *paths, env=env)
        return {"snapshot_tree": _git(tree, "write-tree", env=env).decode().strip(),
                "patch_sha256": hashlib.sha256(diff).hexdigest(), "fixture_sha256": hashlib.sha256(contents[fixture]).hexdigest()}, contents


def _stage_files(tree, env, contents):
    for name, data in contents.items():
        blob = _git(tree, "hash-object", "-w", "--stdin", data=data, env=env).decode().strip()
        _git(tree, "update-index", "--add", "--cacheinfo", f"100644,{blob},{name}", env=env)


def qualify_new_fixture(task):
    try:
        identity = new_fixture_evidence(task)
        recipe = _recipe({**task, **identity})
    except (ControllerError, OSError, subprocess.SubprocessError) as error:
        raise ValueError("Could not verify the new fixture with the local controller.") from error
    if (recipe.get("supported") is not True or recipe.get("protocol_version") != 1 or
            recipe.get("snapshot_tree") != identity["snapshot_tree"] or recipe.get("test_resource_slot") != 2 or
            recipe.get("chatgpt_mode") != "mock" or
            recipe.get("snapshot_paths", [task["fixture"]]) != task.get("snapshot_paths", [task["fixture"]])):
        raise ValueError("The controller has no matching reviewed recipe for this exact new fixture.")
    return identity


def verify_extended_coverage(task, previous, receipt, identity):
    """Require a distinct reviewed PHPUnit method appended to the exact previously tested class."""
    if not receipt or receipt["status"] != "passed" or not receipt["job_id"] or not receipt["request_id"]:
        raise ValueError("Expanded coverage needs a verified VM pass for the original patch.")
    fixture = task["fixture"]
    test_class = Path(fixture).stem
    match = re.fullmatch(re.escape(test_class) + r"::(test[A-Za-z0-9_]+)", str(task.get("test_case", "")))
    if not match:
        raise ValueError("Specify the new PHPUnit method in the existing test class.")
    try:
        journal = json.loads(_journal(receipt).read_text())
        if (journal.get("phase") != "done" or journal.get("job_id") != receipt["job_id"] or
                any(journal.get(k) != receipt[k] for k in ("request_id", "head", "fixture", "patch_sha256", "fixture_sha256")) or
                journal.get("outcome", {}).get("state") != "passed"):
            raise ValueError("The original VM pass does not match its saved controller job.")
        old_case = journal.get("case")
        if (not isinstance(old_case, str) or not re.fullmatch(re.escape(test_class) + r"::test[A-Za-z0-9_]+", old_case)
                or old_case == task["test_case"]):
            raise ValueError("Expanded coverage must select a different PHPUnit method.")
        tree, _ = _fixture_checkout(task)
        commit = journal.get("commit")
        if (not isinstance(commit, str) or not re.fullmatch(r"[0-9a-f]{40}", commit)
                or _git(tree, "rev-parse", commit + "^{tree}").decode().strip() != previous["snapshot_tree"]):
            raise ValueError("The previous controller job ran a different source tree.")
        paths = json.loads(previous["snapshot_paths"]) if previous["snapshot_paths"] else [fixture]
        if task["snapshot_paths"] != paths or previous["head"] != task["head"]:
            raise ValueError("Expanded coverage must keep the previously reviewed manifest and PR revision.")
        checked, files = _new_fixture(task, tree, fixture)
        if checked != identity:
            raise ValueError("The reviewed patch changed during registration.")
        original = _git(tree, "show", previous["snapshot_tree"] + ":" + fixture)
        # The new controller-reviewed product tree may differ. Preserve all previous test assertions.
        updated = files[fixture]
        if (hashlib.sha256(original).hexdigest() != receipt["fixture_sha256"] or not original.endswith(b"}\n") or
                not updated.startswith(original[:-2]) or not updated.endswith(b"}\n")):
            raise ValueError("Expanded coverage must preserve the entire previously tested class.")
        addition = updated[len(original)-2:-2].strip()
        signature = b"public function " + match[1].encode() + b"("
        if not addition.startswith(signature) or signature in original:
            raise ValueError("The selected method was not appended to the previous test class.")
        return old_case
    except (OSError, subprocess.SubprocessError, json.JSONDecodeError) as error:
        raise ValueError("Could not verify the previous passing snapshot and controller receipt.") from error


def _snapshot(task, expected_tree=None):
    """Build one commit object from verified bytes. No branch, checkout or shared index writes."""
    tree, fixture = _fixture_checkout(task)
    if _git(tree, "ls-files", "--others", "--exclude-standard", "-z"):
        identity, contents = _new_fixture(task, tree, fixture)
        if (not expected_tree or expected_tree != identity["snapshot_tree"]
                or any(task[key] != identity[key] for key in ("patch_sha256", "fixture_sha256"))):
            raise ValueError("new fixture differs from reviewed recipe")
    else:
        data = (tree / fixture).read_bytes()
        diff = _git(tree, "diff", "--binary", "--no-ext-diff", "--no-textconv", "HEAD")
        if (hashlib.sha256(data).hexdigest() != task["fixture_sha256"] or
                hashlib.sha256(diff).hexdigest() != task["patch_sha256"] or
                _git(tree, "diff", "--name-only", "-z", "HEAD") != fixture.encode() + b"\0"):
            raise ValueError("patch changed or includes additional files")
        entry = _git(tree, "ls-tree", "HEAD", "--", fixture)
        if not entry.startswith(b"100644 blob ") or entry.split(b"\t", 1)[1].rstrip(b"\n") != fixture.encode():
            raise ValueError("test is not a tracked regular file")
        contents = {fixture: data}
    with tempfile.TemporaryDirectory() as directory:
        env = {**os.environ, "GIT_INDEX_FILE": str(Path(directory) / "index"),
               "GIT_AUTHOR_NAME": "K2 Workday", "GIT_COMMITTER_NAME": "K2 Workday",
               "GIT_AUTHOR_EMAIL": "workday@localhost", "GIT_COMMITTER_EMAIL": "workday@localhost",
               "GIT_AUTHOR_DATE": "2000-01-01T00:00:00Z", "GIT_COMMITTER_DATE": "2000-01-01T00:00:00Z"}
        _git(tree, "read-tree", task["head"], env=env)
        _stage_files(tree, env, contents)
        tree_id = _git(tree, "write-tree", env=env).decode().strip()
        if expected_tree is not None and tree_id != expected_tree:
            raise ValueError("local snapshot differs from reviewed tree")
        return _git(tree, "-c", "commit.gpgsign=false", "commit-tree", tree_id, "-p", task["head"],
                    "-m", "Verify local Workday fixture", env=env).decode().strip()


def _journal(task):
    directory = _state_dir() / "vm-attempts"
    directory.mkdir(mode=0o700, exist_ok=True)
    return directory / str(uuid.UUID(task["request_id"]))


def _save(path, record):
    # Persist the intent before calling the service. Never repeat an ambiguous start.
    with tempfile.NamedTemporaryFile(dir=path.parent, mode="w", delete=False) as handle:
        json.dump(record, handle)
        handle.flush()
        os.fsync(handle.fileno())
    os.replace(handle.name, path)
    fd = os.open(path.parent, os.O_RDONLY)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)


def _pool():
    return {row["instance_id"]: row for row in _rpc("vm_pool_status", {}).get("instances", [])
            if isinstance(row, dict) and row.get("instance_id") in WORKDAY_INSTANCES}


def _owned_vm(rec):
    # v46 journals existed before workday2 and always referred to primary.
    row = _pool().get(rec.get("instance_id", "primary"))
    if row is None:
        raise ControllerError("The controller cannot identify the VM for the saved lease.")
    return row


def _available(row):
    return (_healthy(row) and not row.get("active_job") and row.get("concierge_plugin") != "missing"
            and (row.get("reservation") or {}).get("state") in ("available", "unreserved"))


def _healthy(row):
    return (row.get("vagrant_state") == "running" and row.get("guest_reachable") is True and
            row.get("auth_port_4444") == "listening" and
            all((row.get("services") or {}).get(s) == "active" for s in ("auth", "bedrock")))


def _release(path, rec):
    # An interrupted release is reconciled against the saved reservation identity.
    row = _owned_vm(rec)
    if not _healthy(row) or row.get("active_job"):
        return _answer("unknown", "Waiting for the reserved VM’s cleanup and service health.")
    reservation = row.get("reservation") or {}
    if reservation.get("state") == "reserved" and reservation.get("contact_session_id") == rec["request_id"]:
        if _rpc("vm_release", {"reservation_token": rec["capability"]}).get("released") is not True:
            return _answer("unknown", "VM reservation release is unconfirmed.")
    elif reservation.get("state") != "available" and reservation.get("state") != "unreserved":
        return _answer("unknown", "Waiting for confirmation of the original VM reservation release.")
    rec["phase"] = "done"
    _save(path, rec)
    return rec["outcome"]


def _declined_test(result, instance="primary", alternate=False):
    # The controller may attach diagnostics containing paths or capability data.
    # Match fixed codes and return only locally authored messages to K2.
    failures = result.get("instance_failures")
    if (result.get("failure_category") == "no_eligible_vm" and isinstance(failures, dict)
            and failures.get(instance) == "auth_baseline_unavailable"):
        detail = f"The {instance} VM needs a verified installed Auth build before this PR test can run."
        if alternate:
            return _answer("unavailable", detail + " Workday will check another available VM.",
                           defer="alternate_vm_available")
        return _answer("unavailable", detail + " The test was deferred for up to 24 hours.",
                       defer="auth_baseline_unavailable")
    return _answer("unavailable", "Controller declined this test before admission. Workday will recheck it in five minutes.",
                   defer="test_declined")


def start(task):
    path = _journal(task)
    history = []
    skipped = {}
    if path.exists():
        previous = json.loads(path.read_text())
        if (previous.get("phase") != "done" or previous.get("outcome", {}).get("state") not in ("unavailable", "unadmitted")
                or any(previous.get(k) != v for k, v in _identity(task).items())):
            return poll(task)
        # Closed before test admission. Preserve the logical request; acquire a new lease only after confirmed closure.
        history = previous.get("previous_reservations", [])
        history.append({"outcome": previous["outcome"], "reservation_id": previous.get("reservation_id"),
                        "instance_id": previous.get("instance_id", "primary")})
        if previous["outcome"].get("defer") != "auth_baseline_unavailable":
            skipped = {key: deadline for key, deadline in previous.get("skipped", {}).items()
                       if key in WORKDAY_INSTANCES and deadline > time.time()}
    try:
        recipe = _recipe(task)
        if recipe.get("supported") is not True or recipe.get("protocol_version") != 1:
            return _answer("unavailable", "VM recipe is unavailable for this patch.")
        if (not re.fullmatch(r"[a-f0-9]{40}", str(recipe.get("snapshot_tree", ""))) or
                recipe.get("test_resource_slot") != 2 or recipe.get("chatgpt_mode") != "mock"):
            return _answer("unavailable", "The controller returned an incompatible fixture recipe.")
        pool = _pool()
        available = [key for key in _candidates(recipe) if key not in skipped and _available(pool.get(key, {}))]
        if not available:
            return _answer("unavailable", "Waiting for a healthy, unreserved Workday VM.")
        instance = available[0]
        # The recipe's manifest is authoritative on each admission, including after a restart.
        sha = _snapshot({**task, "snapshot_paths": recipe.get("snapshot_paths", [task["fixture"]])}, recipe["snapshot_tree"])
        preparation = _rpc("web_prepare_commits", {"expected_web_shas": [sha], "instance_id": instance})
        commits = preparation.get("commits")
        if (preparation.get("prepared") is not True or not isinstance(commits, list) or len(commits) != 1
                or not isinstance(commits[0], dict) or commits[0].get("sha") != sha
                or commits[0].get("instances") not in ({instance: "already_present"}, {instance: "imported"})):
            return _answer("unavailable", "The controller could not prepare the pinned Web revision and dependencies.")
    except ControllerError as error:
        return _answer("unavailable", str(error))
    except (ValueError, OSError, subprocess.SubprocessError):
        return _answer("unavailable", "The exact local patch could not be staged.")
    rec = {**_identity(task), "commit": sha, "case": recipe["test_case"], "capability": secrets.token_urlsafe(32),
           "phase": "reserving", "previous_reservations": history, "instance_id": instance, "skipped": skipped}
    _save(path, rec)
    try:
        reservation = _rpc("vm_reserve", {"instance_id": instance, "request_capability": rec["capability"],
                                          "contact_session_id": task["request_id"]})
        if reservation.get("reserved") is not True:
            if reservation.get("wait_id"):
                _rpc("vm_wait_cancel", {"wait_id": reservation["wait_id"]})
            if reservation.get("reserved") is not False:
                raise ControllerError("VM reservation outcome is unknown.")
            rec["phase"] = "done"
            rec["outcome"] = _answer("unavailable", f"The {instance} VM reservation was declined.")
            _save(path, rec)
            return rec["outcome"]
        if reservation.get("instance_id") != instance or reservation.get("reservation_token") != rec["capability"]:
            raise ControllerError("VM reservation identity could not be confirmed.")
        rec["reservation_id"] = reservation.get("reservation_id")
        rec["phase"] = "starting"
        _save(path, rec)
        result = _rpc("web_start", {"instance_id": instance, "expected_web_sha": sha,
                      "test_file": task["fixture"], "test_case": rec["case"], "chatgpt_mode": "mock", "test_resource_slot": 2,
                      "reservation_token": rec["capability"], "contact_session_id": task["request_id"]})
        if result.get("started") is False and not result.get("job_id"):
            outcome = _declined_test(result, instance, alternate=len(available) > 1)
            if outcome.get("defer") == "alternate_vm_available":
                rec["skipped"][instance] = time.time() + 24 * 60 * 60
            rec.update(phase="releasing", outcome=outcome)
            _save(path, rec)
            return _release(path, rec)
        if result.get("started") is not True or not re.fullmatch(r"[a-f0-9]{32}", str(result.get("job_id", ""))):
            raise ControllerError("Test submission needs reconciliation.")
        rec.update(phase="running", job_id=result["job_id"])
        _save(path, rec)
        return _answer("running", f"Running the focused fixture on the {instance} VM.", job_id=rec["job_id"])
    except ControllerError as error:
        return _answer("unknown", str(error))


def poll(task):
    path = _journal(task)
    if not path.exists():
        # The driver has not yet recorded a reservation intent. No mutating VM operation preceded it.
        return _answer("unadmitted", "No VM reservation was attempted.", request_id=task["request_id"])
    rec = json.loads(path.read_text())
    if rec.get("instance_id", "primary") not in WORKDAY_INSTANCES:
        return _answer("unknown", "The saved test refers to an unsupported VM.")
    if any(rec.get(k) != v for k, v in _identity(task).items()):
        return _answer("unknown", "Saved VM attempt identity does not match.")
    try:
        if rec["phase"] == "done":
            if rec["outcome"]["state"] == "unavailable":
                return {**rec["outcome"], "state": "unadmitted", "request_id": rec["request_id"]}
            return rec["outcome"]
        if rec["phase"] == "releasing":
            outcome = _release(path, rec)
            if outcome["state"] == "unavailable":
                return {**outcome, "state": "unadmitted", "request_id": rec["request_id"]}
            return outcome
        if rec["phase"] == "reserving":
            row = _owned_vm(rec)
            if (row.get("reservation") or {}).get("contact_session_id") != rec["request_id"]:
                return _answer("unknown", "The controller has not confirmed the original reservation outcome.")
            rec.update(phase="releasing", outcome=_answer("unadmitted", "Reservation recovered before test admission.", request_id=rec["request_id"]))
            _save(path, rec)
            return _release(path, rec)
        if rec["phase"] == "starting":
            job = _owned_vm(rec).get("active_job") or {}
            if job.get("contact_session_id") != rec["request_id"] or not re.fullmatch(r"[a-f0-9]{32}", str(job.get("job_id", ""))):
                return _answer("unknown", "The original test submission needs its controller job ID.")
            rec.update(phase="running", job_id=job["job_id"])
            _save(path, rec)
        job = _rpc("vm_job", {"job_id": rec["job_id"], "reservation_token": rec["capability"]})
        if job.get("state") in ("queued", "running"):
            if job.get("job_id") != rec["job_id"] or job.get("instance_id") != rec.get("instance_id", "primary"):
                return _answer("unknown", "Waiting for the original VM job identity.", job_id=rec["job_id"])
            return _answer("running", f"Waiting for the focused test on {rec.get('instance_id', 'primary')}.", job_id=rec["job_id"])
        # Recovery can verify cleanup even when the original guest never returned test evidence.
        recovered_without_result = (
            job.get("failure_category") == "guest_result_missing" and job.get("result_category") == "cleanup_failed"
            and type(job.get("exit_code")) is int and job["exit_code"] == 2 and job.get("recovery_probe") == "stopped"
            and job.get("test_resource_cleanup_pending") is False and job.get("web_snapshot_cleanup_pending") is False
            and all(field not in job for field in ("cleanup_status", "selected_test_result", "test_exit_code"))
        )
        if (job.get("job_id") != rec["job_id"] or job.get("state") != "completed" or
                job.get("instance_id") != rec.get("instance_id", "primary") or job.get("operation") != "web_test" or
                job.get("contact_session_id") != rec["request_id"] or job.get("expected_web_sha") != rec["commit"] or job.get("test_file") != rec["fixture"] or
                job.get("test_case") != rec["case"] or job.get("web_snapshot_cleanup_pending") or
                job.get("test_resource_cleanup_pending") or job.get("web_snapshot_cleanup_status") != "clean" or
                (job.get("cleanup_status") != "clean" and not recovered_without_result)):
            return _answer("unknown", "Waiting for verified completion and cleanup of the original VM job.", job_id=rec["job_id"])
        selected = job.get("selected_test_result")
        status = "blocked"
        if (selected == {"executed": True, "status": "passed"} and job.get("exit_code") == 0 and
                job.get("test_exit_code") == 0 and job.get("result_category") == "passed" and
                job.get("cleanup_status") == "clean"):
            status = "passed"
        elif selected == {"executed": True, "status": "failed"}:
            status = "failed"
        detail = {"passed": "Focused PHPUnit test passed.", "failed": "Focused PHPUnit test failed.",
                  "blocked": "The VM job finished without a verified PHPUnit result."}[status]
        if recovered_without_result:
            detail = "VM recovery confirmed cleanup. The guest returned no PHPUnit result."
        rec.update(phase="releasing", outcome=_answer(status, detail + f" VM: {rec.get('instance_id', 'primary')}.", restored=True, job_id=rec["job_id"], **_identity(task)))
        _save(path, rec)
        return _release(path, rec)
    except ControllerError as error:
        return _answer("unknown", str(error), job_id=rec.get("job_id"))


def health():
    """Report the recipe's eligible Workday pool without acquiring a lease."""
    try:
        probe = _rpc("workday_fixture_recipe", {"expected_web_sha": "0" * 40, "test_file": "",
                     "patch_sha256": "0" * 64, "fixture_sha256": "0" * 64})
        if probe.get("protocol_version") != 1:
            return _answer("unavailable", "Install the controller with Workday patch support.")
        ids = _candidates(probe)
        pool = _pool()
        available = [instance for instance in ids if _available(pool.get(instance, {}))]
        if available:
            return _answer("ready", "Controller connected. Available Workday VMs: " + ", ".join(available) + ".")
        return _answer("busy", "Controller connected. Waiting for a healthy, available Workday VM: " + ", ".join(ids) + ".")
    except ControllerError as error:
        return _answer("unavailable", str(error))
