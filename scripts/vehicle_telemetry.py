"""Run vehicle telemetry collection without starting camera inference."""

from __future__ import annotations

import argparse
import json
import os
from pathlib import Path
import sys
import time

PROJECT_ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(PROJECT_ROOT))

from ai.telemetry.outbox import TelemetryOutbox
from ai.telemetry.reporter import TelemetryReporter
from ai.vehicle.provider import create_vehicle_provider


def main() -> int:
    parser = argparse.ArgumentParser(description="Sample MAVSDK vehicle state into the durable telemetry outbox")
    parser.add_argument("--outbox", default=str(PROJECT_ROOT / "logs" / "outbox.sqlite3"))
    parser.add_argument("--url", default=os.environ.get("BACKEND_URL", "http://localhost:3000/api/detections"))
    parser.add_argument("--count", type=int, default=0, help="samples to send; 0 runs until Ctrl+C")
    args = parser.parse_args()
    provider = create_vehicle_provider()
    interval = max(1, float(os.environ.get("TELEMETRY_INTERVAL_SECONDS", "5")))
    reporter = TelemetryReporter(
        provider,
        TelemetryOutbox(args.outbox),
        args.url,
        interval_seconds=interval,
        state_max_age_seconds=float(os.environ.get("VEHICLE_STATE_MAX_AGE_SECONDS", "10")),
    )
    provider.start()
    sent = 0
    try:
        while args.count == 0 or sent < args.count:
            event = reporter.sample_once()
            print(json.dumps(event.to_dict(), indent=2))
            sent += 1
            if args.count == 0 or sent < args.count:
                time.sleep(interval)
    except KeyboardInterrupt:
        return 0
    finally:
        provider.stop()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
