"""Validated telemetry wire event built from a vehicle snapshot."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timezone
import json
from typing import Any
import uuid

try:
    from ai.vehicle.state import VEHICLE_SOURCES, VehicleState
except ImportError:  # Supports direct execution: python ai/person_detection.py
    from vehicle.state import VEHICLE_SOURCES, VehicleState


@dataclass(frozen=True)
class TelemetryEvent:
    telemetry_id: str
    timestamp: str
    vehicle_source: str
    connected: bool
    latitude: float | None
    longitude: float | None
    absolute_altitude_m: float | None
    relative_altitude_m: float | None
    heading_deg: float | None
    velocity_mps: float | None
    battery_percentage: float | None
    armed: bool | None
    flight_mode: str | None
    gps_fix: str | None

    @classmethod
    def from_state(
        cls,
        state: VehicleState,
        *,
        max_age_seconds: float,
        now: datetime | None = None,
    ) -> "TelemetryEvent":
        observed_at = now or datetime.now(timezone.utc)
        wire = state.to_wire(max_age_seconds=max_age_seconds, now=observed_at)
        fresh = wire.pop("fresh")
        wire.pop("timestamp")
        if not fresh:
            for field in (
                "latitude", "longitude", "absolute_altitude_m", "relative_altitude_m",
                "heading_deg", "velocity_mps", "battery_percentage", "armed", "flight_mode", "gps_fix",
            ):
                wire[field] = None
        return cls(
            telemetry_id=str(uuid.uuid4()),
            timestamp=observed_at.isoformat(),
            **wire,
        )

    def validate(self) -> None:
        uuid.UUID(self.telemetry_id)
        datetime.fromisoformat(self.timestamp.replace("Z", "+00:00"))
        if self.vehicle_source not in VEHICLE_SOURCES:
            raise ValueError("unsupported vehicle_source")
        if (self.latitude is None) != (self.longitude is None):
            raise ValueError("latitude and longitude must both be null or present")
        if self.latitude is not None and not -90 <= self.latitude <= 90:
            raise ValueError("latitude out of range")
        if self.longitude is not None and not -180 <= self.longitude <= 180:
            raise ValueError("longitude out of range")

    def to_dict(self) -> dict[str, Any]:
        self.validate()
        return dict(self.__dict__)

    def to_json(self) -> str:
        return json.dumps(self.to_dict(), separators=(",", ":"))
