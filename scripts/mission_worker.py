"""Run the SITL-only MAVSDK mission worker."""

from __future__ import annotations

import argparse
import asyncio
import os
from pathlib import Path
import signal
import sys

PROJECT_ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(PROJECT_ROOT))

from ai.missions.client import MissionApiClient
from ai.missions.executor import MavsdkMissionExecutor
from ai.missions.model import assert_sitl_execution
from ai.missions.worker import MissionWorker


async def run(args: argparse.Namespace) -> None:
    vehicle_provider = os.environ.get("VEHICLE_PROVIDER", "none").strip().lower()
    vehicle_source = os.environ.get("VEHICLE_SOURCE", "unavailable").strip().lower()
    if vehicle_provider != "mavsdk":
        raise PermissionError("VEHICLE_PROVIDER must be explicitly set to mavsdk")
    assert_sitl_execution(vehicle_source, "px4_sitl")
    client = MissionApiClient(args.url, timeout_seconds=args.http_timeout)
    executor = MavsdkMissionExecutor(
        os.environ.get("MISSION_MAVSDK_SYSTEM_ADDRESS", os.environ.get("MAVSDK_SYSTEM_ADDRESS", "udpin://0.0.0.0:14540")),
        vehicle_source,
        connect_timeout_seconds=float(os.environ.get("MAVSDK_CONNECT_TIMEOUT_SECONDS", "15")),
        health_timeout_seconds=float(os.environ.get("MISSION_HEALTH_TIMEOUT_SECONDS", "45")),
    )
    worker = MissionWorker(client, executor, poll_seconds=args.poll_seconds)
    loop = asyncio.get_running_loop()
    for name in ("SIGINT", "SIGTERM"):
        signum = getattr(signal, name, None)
        if signum is not None:
            try:
                loop.add_signal_handler(signum, worker.stop)
            except NotImplementedError:
                pass
    await worker.run()


def main() -> int:
    parser = argparse.ArgumentParser(description="Execute backend-queued waypoint missions against PX4 SITL only")
    parser.add_argument("--url", default=os.environ.get("BACKEND_URL", "http://127.0.0.1:3000/api/detections"))
    parser.add_argument("--poll-seconds", type=float, default=2)
    parser.add_argument("--http-timeout", type=float, default=5)
    args = parser.parse_args()
    try:
        asyncio.run(run(args))
    except KeyboardInterrupt:
        pass
    except PermissionError as exc:
        print(f"REFUSING MISSION EXECUTION: {exc}", file=sys.stderr)
        return 2
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
