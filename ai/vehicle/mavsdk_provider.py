"""MAVSDK-gRPC telemetry provider for PX4 SITL or explicitly configured hardware."""

from __future__ import annotations

import asyncio
from dataclasses import replace
import logging
import math
import threading
from typing import Any, AsyncIterator, Callable

from .provider import VehicleProvider
from .state import VehicleState, utc_now

logger = logging.getLogger(__name__)


class MavsdkVehicleProvider(VehicleProvider):
    def __init__(
        self,
        system_address: str,
        vehicle_source: str,
        *,
        reconnect_seconds: float = 3.0,
        connect_timeout_seconds: float = 10.0,
        system_factory: Callable[[], Any] | None = None,
    ) -> None:
        self.system_address = system_address
        self.vehicle_source = vehicle_source
        self.reconnect_seconds = max(0.1, reconnect_seconds)
        self.connect_timeout_seconds = max(0.1, connect_timeout_seconds)
        self._system_factory = system_factory
        self._state = VehicleState.unavailable(vehicle_source)
        self._lock = threading.Lock()
        self._stop = threading.Event()
        self._loop: asyncio.AbstractEventLoop | None = None
        self._main_task: asyncio.Task[Any] | None = None
        self._thread: threading.Thread | None = None
        self._last_error_signature: str | None = None

    def start(self) -> None:
        if self._thread and self._thread.is_alive():
            return
        self._stop.clear()
        self._thread = threading.Thread(target=self._thread_main, name="mavsdk-telemetry", daemon=True)
        self._thread.start()

    def snapshot(self) -> VehicleState:
        with self._lock:
            return self._state.sanitized()

    def stop(self) -> None:
        self._stop.set()
        if self._loop and self._loop.is_running():
            self._loop.call_soon_threadsafe(
                lambda: self._main_task.cancel() if self._main_task and not self._main_task.done() else None
            )
        if self._thread and self._thread.is_alive():
            self._thread.join(timeout=5)

    def _set(self, **changes: Any) -> None:
        with self._lock:
            if changes.get("connected") is False:
                self._state = VehicleState.unavailable(self.vehicle_source)
                return
            self._state = replace(
                self._state,
                timestamp=utc_now().isoformat(),
                vehicle_source=self.vehicle_source,
                **changes,
            ).sanitized()

    def _thread_main(self) -> None:
        self._loop = asyncio.new_event_loop()
        asyncio.set_event_loop(self._loop)
        try:
            self._main_task = self._loop.create_task(self._run())
            try:
                self._loop.run_until_complete(self._main_task)
            except asyncio.CancelledError:
                pass
        finally:
            pending = asyncio.all_tasks(self._loop)
            for task in pending:
                task.cancel()
            if pending:
                self._loop.run_until_complete(asyncio.gather(*pending, return_exceptions=True))
            self._loop.close()

    def _make_system(self) -> Any:
        if self._system_factory:
            return self._system_factory()
        try:
            from mavsdk_grpc import System
        except ImportError as exc:
            raise RuntimeError(
                "MAVSDK provider requires requirements-vehicle.txt; use VEHICLE_PROVIDER=none without it"
            ) from exc
        return System()

    async def _run(self) -> None:
        while not self._stop.is_set():
            tasks: list[asyncio.Task[Any]] = []
            try:
                vehicle = self._make_system()
                await asyncio.wait_for(
                    vehicle.connect(system_address=self.system_address),
                    timeout=self.connect_timeout_seconds,
                )
                await asyncio.wait_for(self._wait_connected(vehicle), timeout=self.connect_timeout_seconds)
                self._set(connected=True)
                if self._last_error_signature:
                    logger.info("MAVSDK vehicle connection recovered for source %s", self.vehicle_source)
                    self._last_error_signature = None
                tasks = [
                    asyncio.create_task(self._watch_connection(vehicle)),
                    asyncio.create_task(self._consume(vehicle.telemetry.position(), self._position)),
                    asyncio.create_task(self._consume(vehicle.telemetry.heading(), lambda value: self._set(heading_deg=value.heading_deg))),
                    asyncio.create_task(self._consume(vehicle.telemetry.velocity_ned(), self._velocity)),
                    asyncio.create_task(self._consume(vehicle.telemetry.battery(), self._battery)),
                    asyncio.create_task(self._consume(vehicle.telemetry.armed(), lambda value: self._set(armed=value))),
                    asyncio.create_task(self._consume(vehicle.telemetry.flight_mode(), lambda value: self._set(flight_mode=self._enum_name(value)))),
                    asyncio.create_task(self._consume(vehicle.telemetry.gps_info(), lambda value: self._set(gps_fix=self._enum_name(value.fix_type)))),
                ]
                await asyncio.gather(*tasks)
            except (asyncio.CancelledError, KeyboardInterrupt):
                break
            except Exception as error:
                signature = f"{type(error).__name__}: {error}"
                if signature != self._last_error_signature:
                    logger.warning("MAVSDK vehicle connection failed for source %s: %s", self.vehicle_source, signature)
                    self._last_error_signature = signature
                self._set(connected=False)
            finally:
                for task in tasks:
                    task.cancel()
                if tasks:
                    await asyncio.gather(*tasks, return_exceptions=True)
            if not self._stop.is_set():
                await self._sleep_interruptibly(self.reconnect_seconds)
        self._set(connected=False)

    async def _wait_connected(self, vehicle: Any) -> None:
        async for state in vehicle.core.connection_state():
            if state.is_connected:
                return
        raise ConnectionError("MAVSDK connection stream ended")

    async def _watch_connection(self, vehicle: Any) -> None:
        async for state in vehicle.core.connection_state():
            if not state.is_connected:
                raise ConnectionError("vehicle disconnected")
        raise ConnectionError("MAVSDK connection stream ended")

    async def _consume(self, stream: AsyncIterator[Any], callback: Callable[[Any], None]) -> None:
        async for value in stream:
            callback(value)
        raise ConnectionError("MAVSDK telemetry stream ended")

    def _position(self, value: Any) -> None:
        self._set(
            latitude=value.latitude_deg,
            longitude=value.longitude_deg,
            absolute_altitude_m=value.absolute_altitude_m,
            relative_altitude_m=value.relative_altitude_m,
        )

    def _velocity(self, value: Any) -> None:
        components = (value.north_m_s, value.east_m_s, value.down_m_s)
        speed = math.sqrt(sum(float(component) ** 2 for component in components))
        self._set(velocity_mps=speed)

    def _battery(self, value: Any) -> None:
        remaining = value.remaining_percent
        self._set(battery_percentage=float(remaining) * 100 if remaining is not None else None)

    @staticmethod
    def _enum_name(value: Any) -> str | None:
        name = getattr(value, "name", None)
        return name if isinstance(name, str) else str(value) if value is not None else None

    async def _sleep_interruptibly(self, seconds: float) -> None:
        elapsed = 0.0
        while elapsed < seconds and not self._stop.is_set():
            interval = min(0.2, seconds - elapsed)
            await asyncio.sleep(interval)
            elapsed += interval
