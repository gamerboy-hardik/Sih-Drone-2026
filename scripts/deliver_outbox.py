"""Deliver due events from the local outbox without starting camera inference."""

from __future__ import annotations

import argparse
import os
from pathlib import Path
import sys

PROJECT_ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(PROJECT_ROOT))

from ai.transport.http_delivery import deliver_evidence_pending, deliver_pending
from ai.transport.outbox import Outbox
from ai.telemetry.delivery import deliver_telemetry_pending
from ai.telemetry.outbox import TelemetryOutbox


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--outbox", default=str(PROJECT_ROOT / "logs" / "outbox.sqlite3"))
    parser.add_argument(
        "--url",
        default=os.environ.get("BACKEND_URL", "http://localhost:3000/api/detections"),
    )
    parser.add_argument("--watch", action="store_true")
    args = parser.parse_args()
    outbox = Outbox(args.outbox)
    if args.watch:
        from ai.transport.worker import DeliveryWorker
        DeliveryWorker(outbox, args.url, telemetry_outbox=TelemetryOutbox(args.outbox)).run()
        return 0
    summary = deliver_pending(outbox, args.url)
    evidence = deliver_evidence_pending(outbox, args.url)
    telemetry = deliver_telemetry_pending(TelemetryOutbox(args.outbox), args.url)
    print(
        f"metadata_attempted={summary.attempted} "
        f"metadata_delivered={summary.delivered} metadata_failed={summary.failed} "
        f"evidence_attempted={evidence.attempted} "
        f"evidence_delivered={evidence.delivered} evidence_failed={evidence.failed} "
        f"evidence_quarantined={evidence.quarantined} "
        f"telemetry_attempted={telemetry.attempted} "
        f"telemetry_delivered={telemetry.delivered} telemetry_failed={telemetry.failed}"
    )
    return 1 if summary.failed or evidence.failed or evidence.quarantined or telemetry.failed else 0


if __name__ == "__main__":
    raise SystemExit(main())

