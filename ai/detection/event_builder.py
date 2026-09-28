"""Build backward-compatible detection events with an optional vehicle snapshot."""

from __future__ import annotations

from typing import Any, Iterable, Mapping

try:
    from ai.vehicle.state import VehicleState
except ImportError:  # Supports direct execution: python ai/person_detection.py
    from vehicle.state import VehicleState


def build_detection_event(
    *,
    detection_id: str,
    timestamp: str,
    camera: str,
    detections: Iterable[Mapping[str, Any]],
    evidence_image: str,
    vehicle_state: VehicleState,
    state_max_age_seconds: float,
) -> dict[str, Any]:
    objects = [dict(item) for item in detections]
    vehicle = vehicle_state.to_wire(max_age_seconds=state_max_age_seconds)
    fresh = bool(vehicle["fresh"])
    latitude = vehicle["latitude"] if fresh else None
    longitude = vehicle["longitude"] if fresh else None
    altitude = vehicle["absolute_altitude_m"] if fresh else None
    return {
        "detection_id": detection_id,
        "timestamp": timestamp,
        "source": "hawkeye_rgb",
        "camera": camera,
        "detections": objects,
        "person_count": sum(item.get("type") == "person" for item in objects),
        "latitude": latitude,
        "longitude": longitude,
        "altitude": altitude,
        "evidence_image": evidence_image,
        "vehicle_source": vehicle["vehicle_source"],
        "vehicle_state": vehicle,
    }
