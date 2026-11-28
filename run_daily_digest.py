"""Run a fresh Role Radar scan and send the resulting filtered-role digest."""

from __future__ import annotations

import argparse
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).parent


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--all", action="store_true", help="Send all currently filtered jobs, even previously sent ones.")
    args = parser.parse_args()

    print("Starting daily Role Radar scan...", flush=True)
    subprocess.run([sys.executable, str(ROOT / "generate_jobs.py")], check=True)

    command = [sys.executable, str(ROOT / "send_daily_digest.py")]
    if args.all:
        command.append("--all")
    print("Scan completed; evaluating the email digest...", flush=True)
    subprocess.run(command, check=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
