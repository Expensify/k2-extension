"""One-issue, read-only Codex pilot for the K2 Workday queue."""

import datetime
import contextlib
import json
import os
import re
import shutil
import sqlite3
import subprocess
import threading
import uuid
from pathlib import Path

ISSUE_URL = re.compile(r"https://github\.com/[\w.-]+/[\w.-]+/issues/\d+$", re.I)
BUGBOT = re.compile(r"\[bugbot\]", re.I)
MAX_SECONDS = 600
MAX_COMMANDS = 30


def timestamp():
    return datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="seconds")


class Workday:
    def __init__(self, state_dir):
        self.state_dir = Path(state_dir)
        self.database = self.state_dir / "workday.sqlite"
        self._lock = threading.Lock()
        self._process = None
        self._init_db()

    @contextlib.contextmanager
    def _connect(self):
        connection = sqlite3.connect(self.database, timeout=10)
        connection.row_factory = sqlite3.Row
        try:
            with connection:
                yield connection
        finally:
            connection.close()

    def _init_db(self):
        self.state_dir.mkdir(parents=True, exist_ok=True)
        with self._connect() as db:
            db.execute("""CREATE TABLE IF NOT EXISTS runs (
                id TEXT PRIMARY KEY, issue_url TEXT NOT NULL, title TEXT NOT NULL,
                column_name TEXT NOT NULL, status TEXT NOT NULL, started_at TEXT NOT NULL,
                ended_at TEXT, model TEXT NOT NULL, session_id TEXT, input_tokens INTEGER,
                cached_input_tokens INTEGER, output_tokens INTEGER, summary TEXT, error TEXT
            )""")
            db.execute("""CREATE TABLE IF NOT EXISTS activity (
                run_id TEXT NOT NULL, at TEXT NOT NULL, detail TEXT NOT NULL
            )""")
            db.execute("CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)")
            db.execute("UPDATE runs SET status = 'interrupted', ended_at = ?, error = 'Companion restarted during this run' WHERE status = 'running'", (timestamp(),))

    def _activity(self, run_id, detail):
        with self._connect() as db:
            db.execute("INSERT INTO activity VALUES (?, ?, ?)", (run_id, timestamp(), detail[:500]))

    def _update(self, run_id, **fields):
        with self._connect() as db:
            db.execute(
                "UPDATE runs SET " + ", ".join(f"{key} = ?" for key in fields) + " WHERE id = ?",
                (*fields.values(), run_id),
            )

    def status(self):
        with self._connect() as db:
            paused = db.execute("SELECT value FROM settings WHERE key = 'paused'").fetchone()
            run = db.execute("SELECT * FROM runs ORDER BY started_at DESC LIMIT 1").fetchone()
            if not run:
                return {"run": None, "paused": bool(paused and paused[0] == "1")}
            activities = db.execute("SELECT at, detail FROM activity WHERE run_id = ? ORDER BY rowid DESC LIMIT 20", (run["id"],)).fetchall()
            return {"run": {**dict(run), "activity": [dict(row) for row in reversed(activities)]}, "paused": bool(paused and paused[0] == "1")}

    def pause(self):
        with self._connect() as db:
            db.execute("INSERT OR REPLACE INTO settings VALUES ('paused', '1')")
        return self.status()

    def shutdown(self):
        if self._process and self._process.poll() is None:
            self._process.kill()

    def start(self, queue):
        if not isinstance(queue, list) or len(queue) > 500:
            raise ValueError("queue must be a list of at most 500 issues")
        codex = shutil.which("codex")
        if not codex:
            raise ValueError("Codex CLI is not installed")
        root = Path(os.environ.get("K2_WORKDAY_ROOT", Path.home() / "Expensidev"))
        if not root.is_dir():
            raise ValueError(f"Workday checkout does not exist: {root}")
        model = os.environ.get("K2_WORKDAY_MODEL", "gpt-6-luna")
        with self._lock:
            with self._connect() as db:
                db.execute("BEGIN IMMEDIATE")
                active = db.execute("SELECT id FROM runs WHERE status = 'running' LIMIT 1").fetchone()
                if active:
                    return self.status()
                today = datetime.datetime.now(datetime.timezone.utc).date().isoformat()
                prior = {row[0] for row in db.execute("SELECT issue_url FROM runs WHERE started_at >= ?", (today,))}
                issue = next((item for item in queue if self._eligible(item) and item["url"] not in prior), None)
                if not issue:
                    raise ValueError("No untried, ready BugBot issue in the queue")
                run_id = str(uuid.uuid4())
                db.execute(
                    "INSERT INTO runs (id, issue_url, title, column_name, status, started_at, model) VALUES (?, ?, ?, ?, 'running', ?, ?)",
                    (run_id, issue["url"], issue["title"][:500], issue["column"], timestamp(), model),
                )
                db.execute("INSERT OR REPLACE INTO settings VALUES ('paused', '0')")
            self._activity(run_id, "Started one read-only BugBot investigation")
            threading.Thread(target=self._run, args=(run_id, issue, codex, root, model), daemon=True).start()
        return self.status()

    @staticmethod
    def _eligible(issue):
        return (
            isinstance(issue, dict)
            and isinstance(issue.get("url"), str)
            and ISSUE_URL.fullmatch(issue["url"])
            and isinstance(issue.get("title"), str)
            and BUGBOT.search(issue["title"])
            and issue.get("column") in ("Daily", "Weekly", "Monthly")
            and issue.get("state") == "Ready for triage"
        )

    def _run(self, run_id, issue, codex, root, model):
        prompt = (
            f"$investigate-bugbot-issue Investigate {issue['url']}.\n"
            "This is the first K2 Workday pilot. Keep all work read-only. Do not edit files, run queries against production, "
            "post messages, create PRs, or start other agents. Use the issue context below, then gather only the evidence "
            "available through your approved tools. Report missing access clearly. Finish with a short verdict, evidence, "
            "next step, and any question for the user.\n\n"
            f"Issue title: {issue['title'][:500]}\n"
            f"Issue body from K2's latest GitHub refresh:\n{issue.get('body', '')[:12000]}"
        )
        command = [codex, "-a", "never", "exec", "--json", "--sandbox", "read-only", "-c", "model_reasoning_effort=low", "-m", model, "-C", str(root), "-"]
        trace_dir = self.state_dir / "workday-traces"
        trace_dir.mkdir(parents=True, exist_ok=True)
        timed_out = False
        try:
            with (trace_dir / f"{run_id}.stderr").open("w") as stderr, (trace_dir / f"{run_id}.jsonl").open("w") as trace:
                process = subprocess.Popen(
                    command, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=stderr, text=True,
                    env={**os.environ, "K2_WORKDAY_RUN": run_id, "K2_WORKDAY_TITLE": issue["title"][:500]},
                )
                self._process = process
                timer = threading.Timer(MAX_SECONDS, process.kill)
                timer.start()
                process.stdin.write(prompt)
                process.stdin.close()
                command_count = 0
                try:
                    for line in process.stdout:
                        trace.write(line)
                        trace.flush()
                        try:
                            event = json.loads(line)
                        except ValueError:
                            continue
                        kind = event.get("type")
                        item = event.get("item") or {}
                        if kind == "thread.started":
                            self._update(run_id, session_id=event.get("thread_id"))
                            self._activity(run_id, "Codex session started")
                        elif kind == "item.started" and item.get("type") == "command_execution":
                            command_count += 1
                            self._activity(run_id, "Checking source: " + str(item.get("command", ""))[:250])
                            if command_count > MAX_COMMANDS:
                                process.kill()
                                self._activity(run_id, "Stopped at the pilot command limit")
                        elif kind == "item.completed" and item.get("type") == "agent_message":
                            self._update(run_id, summary=str(item.get("text", ""))[:4000])
                        elif kind == "turn.completed":
                            usage = event.get("usage") or {}
                            self._update(run_id, input_tokens=usage.get("input_tokens"), cached_input_tokens=usage.get("cached_input_tokens"), output_tokens=usage.get("output_tokens"))
                        elif kind in ("turn.failed", "error"):
                            self._activity(run_id, "Codex reported an error")
                    code = process.wait()
                    timed_out = code != 0 and command_count <= MAX_COMMANDS and timer.finished.is_set()
                finally:
                    timer.cancel()
                    if process.stdin and not process.stdin.closed:
                        process.stdin.close()
                    if process.stdout:
                        process.stdout.close()
                    if process.poll() is None:
                        process.kill()
                        process.wait()
                    self._process = None
            self._update(run_id, status="complete" if code == 0 else "failed", ended_at=timestamp(), error=None if code == 0 else ("Stopped at the time limit" if timed_out else f"Codex exited with status {code}; see local trace"))
            self._activity(run_id, "Investigation finished" if code == 0 else "Investigation stopped")
        except (OSError, ValueError) as error:
            self._update(run_id, status="failed", ended_at=timestamp(), error=str(error)[:500])
            self._activity(run_id, "Could not start Codex")
