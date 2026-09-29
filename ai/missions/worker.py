"""Polling mission worker coordinating backend command state with PX4 SITL."""

from __future__ import annotations

import asyncio
from typing import Any

from .client import MissionApiClient
from .executor import MavsdkMissionExecutor
from .model import Mission, assert_sitl_execution


class MissionWorker:
    def __init__(self, client: MissionApiClient, executor: MavsdkMissionExecutor, *, poll_seconds: float = 2) -> None:
        self.client = client
        self.executor = executor
        self.poll_seconds = max(0.2, poll_seconds)
        self.stop_event = asyncio.Event()

    async def run(self) -> None:
        while not self.stop_event.is_set():
            try:
                handled = await self.run_once()
            except Exception as exc:
                print(f"mission worker poll failed: {exc}")
                handled = False
            if not handled:
                try:
                    await asyncio.wait_for(self.stop_event.wait(), timeout=self.poll_seconds)
                except asyncio.TimeoutError:
                    pass

    def stop(self) -> None:
        self.stop_event.set()

    async def run_once(self) -> bool:
        mission = await asyncio.to_thread(self.client.claim)
        if mission is None:
            return False
        assert_sitl_execution(self.executor.vehicle_source, mission.environment)
        current = 0
        total = len(mission.waypoints)

        async def report_progress(progress_current: int, progress_total: int) -> None:
            nonlocal current, total
            current, total = progress_current, progress_total
            await asyncio.to_thread(self.client.update_status, mission, "active", current=current, total=total)

        async def report_status(status: str) -> None:
            await asyncio.to_thread(self.client.update_status, mission, status, current=current, total=total)

        async def cancelled() -> bool:
            state = await asyncio.to_thread(self.client.get, mission.id)
            return bool(state.get("cancel_requested_at")) or self.stop_event.is_set()

        try:
            result = await self.executor.execute(mission, report_status, report_progress, cancelled)
            await asyncio.to_thread(self.client.update_status, mission, result, current=current, total=total)
        except Exception as exc:
            try:
                await asyncio.to_thread(
                    self.client.update_status, mission, "failed", current=current, total=total,
                    error_message=str(exc)[:1000],
                )
            except Exception as report_error:
                print(f"failed to report mission error: {report_error}")
            return True
        return True
