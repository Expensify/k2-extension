"""Run from the K2 checkout: python3 companion/workday_test_page.py"""
import json
import os
import subprocess
import tempfile
import threading
from http.server import ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit

import k2_todo
from workday import Workday, timestamp

QUEUE = [{"url": f"https://github.com/example/demo/issues/{i}", "title": title, "body": "",
          "column": column, "state": state, "updatedAt": "2026-12-28T10:00:00Z"}
         for i, (title, column, state) in enumerate([
             ("Retest a vendor workflow", "Daily", "Ready for triage"),
             ("Wait for another owner", "Daily", "Owned by someone else"),
             ("Review the export format", "Weekly", "Ready for triage"),
             ("Check export timestamps", "Weekly", "Ready for triage"),
             ("Inspect a retry", "Weekly", "Ready for triage"),
             ("Compare receipt totals", "Monthly", "Ready for triage"),
             ("Wait for integration access", "Monthly", "On hold")], 1)]


class SimulatedWorkday(Workday):
    def _run(self, run_id, issue, *args, **kwargs):
        threading.Event().wait(1.5)
        with self._lock, self._connect() as db:
            paused = run_id in self._pause_requested
            self._pause_requested.discard(run_id)
            db.execute("UPDATE runs SET status=?, error=?, ended_at=? WHERE id=? AND status='running'",
                       ("interrupted" if paused else "complete", "Paused by you" if paused else None, timestamp(), run_id))


        batch = self.status()["dispatch"]
        if not paused and batch.get("active") and batch["last_run_id"] == run_id:
            try:
                self.start(QUEUE, all_issue_types=True, automatic_after_run_id=run_id)
            except ValueError as error:
                self.stop_dispatch(batch["id"], run_id, str(error))


class TestPage(k2_todo.Handler):
    def do_GET(self):
        if self.headers.get("Host") != f"127.0.0.1:{self.server.server_port}":
            return self.reply(403, {"error": "Unknown host"})
        if self.path in ("/", "/page.js"):
            data = (self.server.page_dir / "page.js").read_bytes() if self.path == "/page.js" else (
                b'<!doctype html><meta charset="utf-8"><title>Workday test board</title>'
                b'<main id="root"></main><script src="/page.js" defer></script>')
            self.send_response(200)
            self.send_header("Content-Type", "application/javascript" if self.path == "/page.js" else "text/html")
            self.send_header("Content-Security-Policy", "default-src 'self'; object-src 'none'; frame-ancestors 'none'")
            self.end_headers()
            self.wfile.write(data)
        elif urlsplit(self.path).path in {"/api/workday/" + x for x in ("coverage","status","history","decisions","issue")}:
            super().do_GET()
        else:
            self.reply(404, {"error": "Unknown test route"})

    def do_POST(self):
        origin = f"http://127.0.0.1:{self.server.server_port}"
        if not self.allowed() or self.headers.get("Origin") != origin or self.headers.get("Host") != origin[7:]:
            return self.reply(403, {"error": "Use the local test page"})
        if self.path == "/api/workday/simulate":
            try:
                size = int(self.headers.get("Content-Length", "0"))
                if not 0 < size <= 256:
                    raise ValueError("Invalid simulated batch request")
                options = json.loads(self.rfile.read(size))
                if not isinstance(options, dict):
                    raise ValueError("Invalid simulated batch options")
                return self.reply(200, k2_todo.get_workday().start(QUEUE, all_issue_types=True, dispatch=True,
                                      dispatch_scope=options.get("dispatch_scope", "four")))
            except ValueError as error:
                return self.reply(400, {"error": str(error)})
        if self.path in {"/api/workday/" + x for x in ("handoff","pause-now","notes","notes/share")}:
            return super().do_POST()
        return self.reply(404, {"error": "Unknown test route"})


def main():
    repo = Path(__file__).resolve().parents[1]
    with tempfile.TemporaryDirectory(prefix="k2-test-") as directory:
        temp = Path(directory)
        subprocess.run(["node", "tools/workday-test-page.cjs", directory], cwd=repo, check=True,
                       env={**os.environ, "BABEL_ENV": "development"})
        os.environ["K2_WORKDAY_ROOT"] = directory
        os.environ["K2_WORKDAY_MODEL"] = "gpt-6-luna"
        # Satisfy the CLI availability check on machines without Codex. The simulated worker never executes it.
        marker = temp / "codex"
        marker.touch(mode=0o700)
        os.environ["PATH"] = directory + os.pathsep + os.environ["PATH"]
        k2_todo.STATE_DIR = temp / "state"
        k2_todo.WORKDAY = SimulatedWorkday(k2_todo.STATE_DIR)
        k2_todo.WORKDAY.coverage(QUEUE)
        with ThreadingHTTPServer(("127.0.0.1", 0), TestPage) as server:
            server.page_dir = temp
            print(f"http://127.0.0.1:{server.server_port}/", flush=True)
            server.serve_forever()


if __name__ == "__main__":
    main()
