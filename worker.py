"""Always-on local worker that executes dashboard-requested tests and full scans.

One worker serves exactly one Role Radar account (ROLE_RADAR_USER_EMAIL or
ROLE_RADAR_USER_ID). It only claims queue rows owned by that account, so any
number of per-account workers can run side by side against the same Supabase.
"""
import argparse
import json
import os
import signal
import subprocess
import sys
import threading
import time
from datetime import UTC, datetime
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from generate_jobs import (
    ROOT,
    fail_interrupted_scans,
    load_local_env,
    process_queued_scans,
    process_queued_tests,
    supabase_admin_client,
    worker_user_id,
)


class WorkerState:
    """Shared, thread-safe status reported by the health endpoint."""

    def __init__(self, account: str, stale_after: float) -> None:
        self.lock = threading.Lock()
        self.account = account
        self.user_id: str | None = None
        self.stale_after = stale_after
        self.started_at = time.time()
        self.last_ok: float | None = None
        self.last_error: str | None = None
        self.busy_since: float | None = None
        self.scans = 0
        self.tests = 0

    def snapshot(self) -> tuple[bool, dict]:
        with self.lock:
            now = time.time()
            # While a scan runs, polling pauses; that is healthy, not stale.
            fresh = self.busy_since is not None or (self.last_ok is not None and now - self.last_ok <= self.stale_after)
            healthy = self.user_id is not None and fresh
            iso = lambda ts: datetime.fromtimestamp(ts, UTC).isoformat() if ts else None
            return healthy, {
                "status": "ok" if healthy else "unhealthy",
                "account": self.account,
                "user_id": self.user_id,
                "started_at": iso(self.started_at),
                "last_successful_poll": iso(self.last_ok),
                "busy_since": iso(self.busy_since),
                "last_error": self.last_error,
                "scans_run": self.scans,
                "tests_run": self.tests,
            }


def start_health_server(state: WorkerState, port: int) -> ThreadingHTTPServer:
    class Handler(BaseHTTPRequestHandler):
        def do_GET(self) -> None:  # noqa: N802 (http.server API)
            if self.path.rstrip("/") not in ("/health", ""):
                self.send_error(404)
                return
            healthy, body = state.snapshot()
            payload = json.dumps(body).encode()
            self.send_response(200 if healthy else 503)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(payload)))
            self.end_headers()
            self.wfile.write(payload)

        def log_message(self, *_args) -> None:
            pass  # health probes every few seconds would drown the worker log

    server = ThreadingHTTPServer(("0.0.0.0", port), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return server


def make_scan_runner(timeout: int):
    def run_full_scan(user_id: str) -> None:
        env = dict(os.environ, ROLE_RADAR_USER_ID=user_id)
        try:
            subprocess.run([sys.executable, str(ROOT / "generate_jobs.py")], check=True, env=env, timeout=timeout)
        except subprocess.TimeoutExpired as exc:
            raise RuntimeError(f"Scan exceeded {timeout} seconds and was stopped.") from exc
        except subprocess.CalledProcessError as exc:
            raise RuntimeError(f"Scan exited with code {exc.returncode}; see the worker log.") from exc

    return run_full_scan


def main() -> None:
    load_local_env()
    parser = argparse.ArgumentParser()
    parser.add_argument("--once", action="store_true", help="Poll the queues one time and exit.")
    args = parser.parse_args()

    interval = max(1, int(os.getenv("POLL_INTERVAL_SECONDS", "3")))
    max_backoff = max(interval, int(os.getenv("MAX_BACKOFF_SECONDS", "60")))
    scan_timeout = int(os.getenv("SCAN_TIMEOUT_SECONDS", "1800"))
    health_port = int(os.getenv("HEALTH_PORT", "8080"))
    account = os.getenv("ROLE_RADAR_USER_EMAIL") or os.getenv("ROLE_RADAR_USER_ID") or "unconfigured"

    state = WorkerState(account, stale_after=max(30, interval * 10))
    stop = threading.Event()
    for sig in (signal.SIGTERM, signal.SIGINT):
        signal.signal(sig, lambda *_: stop.set())
    server = None if args.once else start_health_server(state, health_port)

    client = supabase_admin_client()
    # Resolve the account once. A newly added person may not have signed in
    # yet, so keep retrying (reported as unhealthy) rather than crash-looping.
    user_id = None
    while user_id is None:
        try:
            resolved = worker_user_id(client)
            fail_interrupted_scans(client, resolved)
            user_id = resolved
        except Exception as exc:
            if args.once:
                raise
            print(f"Waiting for account: {exc}", flush=True)
            with state.lock:
                state.last_error = str(exc)
            if stop.wait(max_backoff):
                if server:
                    server.shutdown()
                return
    with state.lock:
        state.user_id = user_id
    print(f"Role Radar worker serving {account} ({user_id}); polling every {interval}s.", flush=True)

    run_scan = make_scan_runner(scan_timeout)
    delay = interval
    while not stop.is_set():
        try:
            tests = process_queued_tests(client, user_id)
            with state.lock:
                state.tests += tests
                state.busy_since = time.time()
            try:
                scans = process_queued_scans(client, user_id, run_scan)
            finally:
                with state.lock:
                    state.busy_since = None
            with state.lock:
                state.scans += scans
                state.last_ok = time.time()
                state.last_error = None
            delay = interval
        except Exception as exc:
            print(f"Worker error: {exc}", flush=True)
            with state.lock:
                state.last_error = str(exc)
            delay = min(max_backoff, delay * 2)
            client = supabase_admin_client()  # drop a possibly broken connection
        if args.once:
            break
        stop.wait(delay)

    if server:
        server.shutdown()
    print("Role Radar worker stopped.", flush=True)


if __name__ == "__main__":
    main()
