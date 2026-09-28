"""Detection event contract shared by capture, storage, and transport code."""

from __future__ import annotations

from dataclasses import asdict, dataclass
from datetime import datetime
import json
import re
from typing import Any

try:
    from .vehicle.state import VEHICLE_SOURCES
except ImportError:  # Supports imports from directly executed ai scripts.
    from vehicle.state import VEHICLE_SOURCES


DETECTION_ID_RE = re.compile(r"^(?:[0-9]{8}_[0-9]{6}_[0-9]{6}|[0-9a-fA-F-]{36})$")


@dataclass(frozen=True)
class BoundingBox:
    x: int
    y: int
    width: int
    height: int

    def validate(self) -> None:
        if self.x < 0 or self.y < 0:
            raise ValueError("bbox coordinates must be non-negative")
        if self.width <= 0 or self.height <= 0:
            raise ValueError("bbox dimensions must be positive")


@dataclass(frozen=True)
class DetectionObject:
    type: str
    confidence: float
    bbox: BoundingBox

    def validate(self) -> None:
        if not self.type.strip():
            raise ValueError("detection type is required")
        if not 0.0 <= self.confidence <= 1.0:
            raise ValueError("confidence must be between 0 and 1")
        self.bbox.validate()


@dataclass(frozen=True)
class DetectionEvent:
    detection_id: str
    timestamp: str
    source: str
    camera: str
    detections: tuple[DetectionObject, ...]
    person_count: int
    latitude: float | None
    longitude: float | None
    altitude: float | None
    evidence_image: str
    vehicle_source: str = "unavailable"
    vehicle_state: dict[str, Any] | None = None

    def validate(self) -> None:
        if not DETECTION_ID_RE.fullmatch(self.detection_id):
            raise ValueError("detection_id has an unsupported format")
        try:
            datetime.fromisoformat(self.timestamp.replace("Z", "+00:00"))
        except ValueError as exc:
            raise ValueError("timestamp must be ISO 8601") from exc
        if not self.source.strip() or not self.camera.strip():
            raise ValueError("source and camera are required")
        if self.person_count < 0:
            raise ValueError("person_count must be non-negative")
        if self.person_count != sum(item.type == "person" for item in self.detections):
            raise ValueError("person_count must match person detections")
        for item in self.detections:
            item.validate()
        if (self.latitude is None) != (self.longitude is None):
            raise ValueError("latitude and longitude must both be null or both be present")
        if self.latitude is not None and not -90 <= self.latitude <= 90:
            raise ValueError("latitude must be between -90 and 90")
        if self.longitude is not None and not -180 <= self.longitude <= 180:
            raise ValueError("longitude must be between -180 and 180")
        if not self.evidence_image.strip():
            raise ValueError("evidence_image is required")
        if self.vehicle_source not in VEHICLE_SOURCES:
            raise ValueError("unsupported vehicle_source")
        if self.vehicle_state is not None and not isinstance(self.vehicle_state, dict):
            raise ValueError("vehicle_state must be an object or null")

    def to_dict(self) -> dict[str, Any]:
        self.validate()
        result = asdict(self)
        result["detections"] = [asdict(item) for item in self.detections]
        return result

    def to_json(self) -> str:
        return json.dumps(self.to_dict(), separators=(",", ":"))

    @classmethod
    def from_dict(cls, value: dict[str, Any]) -> "DetectionEvent":
        objects = tuple(
            DetectionObject(
                type=item["type"],
                confidence=float(item["confidence"]),
                bbox=BoundingBox(**item["bbox"]),
            )
            for item in value["detections"]
        )
        event = cls(
            detection_id=value["detection_id"],
            timestamp=value["timestamp"],
            source=value["source"],
            camera=value["camera"],
            detections=objects,
            person_count=int(value["person_count"]),
            latitude=value.get("latitude"),
            longitude=value.get("longitude"),
            altitude=value.get("altitude"),
            evidence_image=value["evidence_image"],
            vehicle_source=value.get("vehicle_source", "unavailable"),
            vehicle_state=value.get("vehicle_state"),
        )
        event.validate()
        return event


