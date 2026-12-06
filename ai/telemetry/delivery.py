"""HTTP delivery for the isolated telemetry outbox."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime
import os
import urllib.error
import urllib.request

from .outbox import TelemetryOutbox


def _request_headers() -> dict[str, str]:
    headers = {"Content-Type": "application/json"}
    token = os.environ.get("BACKEND_INGEST_TOKEN", "").strip()
    if token:
        headers["Authorization"] = f"Bearer {token}"
    return headers


@dataclass(frozen=True)
class TelemetryDeliverySummary:
    attempted: int = 0
    delivered: int = 0
    failed: int = 0
    last_error: str | None = None


def telemetry_url(detection_url: str) -> str:
    url = detection_url.rstrip("/")
    if not url.endswith("/detections"):
        raise ValueError("BACKEND_URL must end with /api/detections")
    return f"{url.rsplit('/', 1)[0]}/telemetry"


def deliver_telemetry_pending(
    outbox: TelemetryOutbox,
    backend_url: str,
    *,
    timeout: float = 2,
    limit: int = 20,
    now: datetime | None = None,
) -> TelemetryDeliverySummary:
    attempted = delivered = failed = 0
    last_error = None
    endpoint = telemetry_url(backend_url)
    for item in outbox.pending(limit=limit, now=now):
        attempted += 1
        request = urllib.request.Request(
            endpoint,
            data=item.payload.encode("utf-8"),
            headers=_request_headers(),
            method="POST",
        )
        try:
            with urllib.request.urlopen(request, timeout=timeout) as response:
                if not 200 <= response.status < 300:
                    raise RuntimeError(f"backend returned HTTP {response.status}")
            outbox.mark_delivered(item.telemetry_id)
            delivered += 1
        except (OSError, RuntimeError, urllib.error.URLError) as error:
            outbox.mark_failed(item.telemetry_id, str(error), now=now)
            failed += 1
            reason = getattr(error, "reason", error)
            last_error = f"{type(error).__name__}: {reason}"
    return TelemetryDeliverySummary(attempted, delivered, failed, last_error)
