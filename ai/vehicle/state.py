"""Validated, provider-independent vehicle state snapshots."""

from __future__ import annotations

from dataclasses import asdict, dataclass, replace
from datetime import datetime, timezone
import math
from typing import Any


VEHICLE_SOURCES = frozenset({"unavailable", "px4_sitl", "px4_hardware"})


def utc_now() -> datetime:
    return datetime.now(timezone.utc)


def _number(value: Any, minimum: float | None = None, maximum: float | None = None) -> float | None:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    result = float(value)
    if not math.isfinite(result):
        return None
    if minimum is not None and result < minimum:
        return None
    if maximum is not None and result > maximum:
        return None
    return result


@dataclass(frozen=True)
class VehicleState:
    timestamp: str
    connected: bool
    vehicle_source: str
    latitude: float | None = None
    longitude: float | None = None
    absolute_altitude_m: float | None = None
    relative_altitude_m: float | None = None
    heading_deg: float | None = None
    velocity_mps: float | None = None
    battery_percentage: float | None = None
    armed: bool | None = None
    flight_mode: str | None = None
    gps_fix: str | None = None

    @classmethod
    def unavailable(cls, source: str = "unavailable") -> "VehicleState":
        if source not in VEHICLE_SOURCES:
            source = "unavailable"
        return cls(timestamp=utc_now().isoformat(), connected=False, vehicle_source=source)

    def sanitized(self) -> "VehicleState":
        source = self.vehicle_source if self.vehicle_source in VEHICLE_SOURCES else "unavailable"
        latitude = _number(self.latitude, -90, 90)
        longitude = _number(self.longitude, -180, 180)
        if latitude is None or longitude is None:
            latitude = longitude = None
        return replace(
            self,
            connected=bool(self.connected),
            vehicle_source=source,
            latitude=latitude,
            longitude=longitude,
            absolute_altitude_m=_number(self.absolute_altitude_m),
            relative_altitude_m=_number(self.relative_altitude_m),
            heading_deg=_number(self.heading_deg, 0, 360),
            velocity_mps=_number(self.velocity_mps, 0),
            battery_percentage=_number(self.battery_percentage, 0, 100),
            armed=self.armed if isinstance(self.armed, bool) else None,
            flight_mode=self.flight_mode.strip() if isinstance(self.flight_mode, str) and self.flight_mode.strip() else None,
            gps_fix=self.gps_fix.strip() if isinstance(self.gps_fix, str) and self.gps_fix.strip() else None,
        )

    def is_fresh(self, max_age_seconds: float, now: datetime | None = None) -> bool:
        if not self.connected or max_age_seconds <= 0:
            return False
        try:
            observed = datetime.fromisoformat(self.timestamp.replace("Z", "+00:00"))
            if observed.tzinfo is None:
                observed = observed.replace(tzinfo=timezone.utc)
        except (AttributeError, ValueError):
            return False
        age = ((now or utc_now()) - observed.astimezone(timezone.utc)).total_seconds()
        return 0 <= age <= max_age_seconds

    def to_wire(self, *, max_age_seconds: float, now: datetime | None = None) -> dict[str, Any]:
        state = self.sanitized()
        result = asdict(state)
        result["fresh"] = state.is_fresh(max_age_seconds, now)
        return result
