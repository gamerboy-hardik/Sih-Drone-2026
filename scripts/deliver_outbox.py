"""Deliver due events from the local outbox without starting camera inference."""

from __future__ import annotations

import argparse
from pathlib import Path
import sys

PROJECT_ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(PROJECT_ROOT))

from ai.transport.http_delivery import deliver_pending
from ai.transport.outbox import Outbox


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--outbox", default=str(PROJECT_ROOT / "logs" / "outbox.sqlite3"))
    parser.add_argument("--url", default="http://localhost:3000/api/detections")
    args = parser.parse_args()
    summary = deliver_pending(Outbox(args.outbox), args.url)
    print(f"attempted={summary.attempted} delivered={summary.delivered} failed={summary.failed}")
    return 1 if summary.failed else 0


if __name__ == "__main__":
    raise SystemExit(main())

