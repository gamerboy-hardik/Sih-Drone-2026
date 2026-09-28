"""Provider interface and safe no-flight-controller default."""

from __future__ import annotations

from abc import ABC, abstractmethod
import os

from .state import VEHICLE_SOURCES, VehicleState


class VehicleProvider(ABC):
    vehicle_source: str

    @abstractmethod
    def start(self) -> None:
        """Start background state collection without blocking perception."""

    @abstractmethod
    def snapshot(self) -> VehicleState:
        """Return the latest immutable state snapshot."""

    @abstractmethod
    def stop(self) -> None:
        """Stop background work and release resources."""


class NullVehicleProvider(VehicleProvider):
    vehicle_source = "unavailable"

    def start(self) -> None:
        return None

    def snapshot(self) -> VehicleState:
        return VehicleState.unavailable()

    def stop(self) -> None:
        return None


def create_vehicle_provider(environ: dict[str, str] | None = None) -> VehicleProvider:
    values = environ if environ is not None else os.environ
    provider = values.get("VEHICLE_PROVIDER", "none").strip().lower()
    if provider in {"", "none", "null"}:
        return NullVehicleProvider()
    if provider != "mavsdk":
        raise ValueError("VEHICLE_PROVIDER must be 'none' or 'mavsdk'")
    source = values.get("VEHICLE_SOURCE", "px4_sitl").strip().lower()
    if source not in VEHICLE_SOURCES - {"unavailable"}:
        raise ValueError("VEHICLE_SOURCE must be 'px4_sitl' or 'px4_hardware'")
    from .mavsdk_provider import MavsdkVehicleProvider

    return MavsdkVehicleProvider(
        system_address=values.get("MAVSDK_SYSTEM_ADDRESS", "udpin://0.0.0.0:14540"),
        vehicle_source=source,
        reconnect_seconds=float(values.get("MAVSDK_RECONNECT_SECONDS", "3")),
        connect_timeout_seconds=float(values.get("MAVSDK_CONNECT_TIMEOUT_SECONDS", "10")),
    )
