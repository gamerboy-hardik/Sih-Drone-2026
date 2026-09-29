"""MAVSDK waypoint executor restricted to PX4 SITL."""

from __future__ import annotations

import asyncio
import math
from typing import Any, Awaitable, Callable

from .model import Mission, assert_sitl_execution

ProgressCallback = Callable[[int, int], Awaitable[None]]
CancellationCheck = Callable[[], Awaitable[bool]]
StatusCallback = Callable[[str], Awaitable[None]]


class MavsdkMissionExecutor:
    def __init__(
        self,
        system_address: str,
        vehicle_source: str,
        *,
        connect_timeout_seconds: float = 15,
        health_timeout_seconds: float = 45,
        connect_attempts: int = 3,
        system_factory: Callable[[], Any] | None = None,
        sdk_types_factory: Callable[[], tuple[Any, Any]] | None = None,
    ) -> None:
        self.system_address = system_address
        self.vehicle_source = vehicle_source
        self.connect_timeout_seconds = max(1, connect_timeout_seconds)
        self.health_timeout_seconds = max(1, health_timeout_seconds)
        self.connect_attempts = max(1, connect_attempts)
        self.system_factory = system_factory
        self.sdk_types_factory = sdk_types_factory

    async def execute(
        self, mission: Mission, on_status: StatusCallback, on_progress: ProgressCallback,
        is_cancel_requested: CancellationCheck,
    ) -> str:
        assert_sitl_execution(self.vehicle_source, mission.environment)
        vehicle = await self._connect()
        await asyncio.wait_for(self._wait_ready(vehicle), timeout=self.health_timeout_seconds)
        if await is_cancel_requested():
            return "cancelled"

        mission_item, mission_plan = self._sdk_types()
        plan = mission_plan([self._make_item(mission_item, waypoint, index == 0) for index, waypoint in enumerate(mission.waypoints)])
        await vehicle.mission.set_return_to_launch_after_mission(True)
        await vehicle.mission.upload_mission(plan)
        await on_status("uploaded")
        if await is_cancel_requested():
            return "cancelled"
        await on_status("starting")
        await vehicle.action.arm()
        try:
            await vehicle.mission.start_mission()
            await on_status("active")
            progress_stream = vehicle.mission.mission_progress().__aiter__()
            progress_task = asyncio.create_task(anext(progress_stream))
            while True:
                done, _ = await asyncio.wait({progress_task}, timeout=1.0)
                if not done:
                    if await is_cancel_requested():
                        progress_task.cancel()
                        await self._cancel_to_rtl(vehicle)
                        return "cancelled"
                    continue
                progress = progress_task.result()
                await on_progress(progress.current, progress.total)
                if await is_cancel_requested():
                    await self._cancel_to_rtl(vehicle)
                    return "cancelled"
                if progress.total > 0 and progress.current >= progress.total:
                    return "completed"
                progress_task = asyncio.create_task(anext(progress_stream))
        except BaseException:
            try:
                await vehicle.action.return_to_launch()
            except Exception:
                pass
            raise

    async def _connect(self) -> Any:
        assert_sitl_execution(self.vehicle_source, "px4_sitl")
        last_error: Exception | None = None
        for attempt in range(self.connect_attempts):
            vehicle = self._make_system()
            try:
                await asyncio.wait_for(vehicle.connect(system_address=self.system_address), self.connect_timeout_seconds)
                await asyncio.wait_for(self._wait_connected(vehicle), self.connect_timeout_seconds)
                return vehicle
            except Exception as exc:
                last_error = exc
                if attempt + 1 < self.connect_attempts:
                    await asyncio.sleep(min(4, 2 ** attempt))
        raise ConnectionError(f"PX4 SITL connection failed after {self.connect_attempts} attempts") from last_error

    async def _wait_connected(self, vehicle: Any) -> None:
        async for state in vehicle.core.connection_state():
            if state.is_connected:
                return
        raise ConnectionError("MAVSDK connection stream ended")

    async def _wait_ready(self, vehicle: Any) -> None:
        async for health in vehicle.telemetry.health():
            if health.is_global_position_ok and health.is_home_position_ok:
                return
        raise ConnectionError("MAVSDK health stream ended")

    async def _cancel_to_rtl(self, vehicle: Any) -> None:
        try:
            await vehicle.mission.pause_mission()
        finally:
            await vehicle.action.return_to_launch()

    def _make_system(self) -> Any:
        if self.system_factory:
            return self.system_factory()
        try:
            from mavsdk_grpc import System
        except ImportError as exc:
            raise RuntimeError("mission execution requires requirements-vehicle.txt") from exc
        return System()

    def _sdk_types(self) -> tuple[Any, Any]:
        if self.sdk_types_factory:
            return self.sdk_types_factory()
        from mavsdk_grpc.mission import MissionItem, MissionPlan
        return MissionItem, MissionPlan

    @staticmethod
    def _make_item(mission_item: Any, waypoint: Any, takeoff: bool) -> Any:
        return mission_item(
            waypoint.latitude, waypoint.longitude, waypoint.relative_altitude_m,
            waypoint.speed_mps or 5.0, False,
            math.nan, math.nan, mission_item.CameraAction.NONE,
            math.nan, math.nan, waypoint.acceptance_radius_m or 2.0,
            math.nan, math.nan,
            mission_item.VehicleAction.TAKEOFF if takeoff else mission_item.VehicleAction.NONE,
        )
