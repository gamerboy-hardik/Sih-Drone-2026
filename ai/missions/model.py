"""Validated mission wire model shared by the API client and executor."""

from __future__ import annotations

from dataclasses import dataclass
import math
from typing import Any


def _number(value: Any, name: str, minimum: float, maximum: float) -> float:
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value):
        raise ValueError(f"{name} must be a finite number")
    result = float(value)
    if result < minimum or result > maximum:
        raise ValueError(f"{name} must be between {minimum} and {maximum}")
    return result


@dataclass(frozen=True)
class MissionWaypoint:
    sequence: int
    latitude: float
    longitude: float
    relative_altitude_m: float
    acceptance_radius_m: float | None = None
    speed_mps: float | None = None

    @classmethod
    def from_dict(cls, value: dict[str, Any], expected_sequence: int) -> "MissionWaypoint":
        sequence = value.get("sequence", expected_sequence)
        if sequence != expected_sequence:
            raise ValueError("mission waypoints must have contiguous ordered sequence values")
        optional_radius = value.get("acceptance_radius_m")
        optional_speed = value.get("speed_mps")
        return cls(
            sequence=sequence,
            latitude=_number(value.get("latitude"), "latitude", -90, 90),
            longitude=_number(value.get("longitude"), "longitude", -180, 180),
            relative_altitude_m=_number(value.get("relative_altitude_m"), "relative_altitude_m", 2, 120),
            acceptance_radius_m=None if optional_radius is None else _number(optional_radius, "acceptance_radius_m", 0.5, 50),
            speed_mps=None if optional_speed is None else _number(optional_speed, "speed_mps", 0.5, 20),
        )


@dataclass(frozen=True)
class Mission:
    id: str
    name: str
    status: str
    environment: str
    completion_action: str
    execution_token: str
    waypoints: tuple[MissionWaypoint, ...]
    cancel_requested_at: str | None = None

    @classmethod
    def from_dict(cls, value: dict[str, Any]) -> "Mission":
        raw_waypoints = value.get("waypoints")
        if not isinstance(raw_waypoints, list) or not 1 <= len(raw_waypoints) <= 100:
            raise ValueError("mission must contain between 1 and 100 waypoints")
        waypoints = tuple(MissionWaypoint.from_dict(item, index) for index, item in enumerate(raw_waypoints))
        token = value.get("execution_token")
        if not isinstance(token, str) or not token:
            raise ValueError("claimed mission requires an execution_token")
        return cls(
            id=str(value.get("id", "")), name=str(value.get("name", "")), status=str(value.get("status", "")),
            environment=str(value.get("environment", "")), completion_action=str(value.get("completion_action", "")),
            execution_token=token, waypoints=waypoints, cancel_requested_at=value.get("cancel_requested_at"),
        )


def assert_sitl_execution(vehicle_source: str, mission_environment: str) -> None:
    """Fail closed: this milestone grants no authority to command physical vehicles."""
    if vehicle_source != "px4_sitl" or mission_environment != "px4_sitl":
        raise PermissionError("autonomous mission execution is restricted to explicit px4_sitl configuration")
