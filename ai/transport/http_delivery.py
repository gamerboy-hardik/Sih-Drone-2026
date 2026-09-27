"""HTTP delivery worker for the durable SQLite outbox."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime
import urllib.error
import urllib.request

try:
    from ai.transport.outbox import Outbox
except ImportError:  # Supports imports from directly executed ai scripts.
    from transport.outbox import Outbox


@dataclass(frozen=True)
class DeliverySummary:
    attempted: int = 0
    delivered: int = 0
    failed: int = 0


def deliver_pending(
    outbox: Outbox,
    backend_url: str,
    *,
    timeout: float = 2.0,
    limit: int = 50,
    now: datetime | None = None,
) -> DeliverySummary:
    attempted = delivered = failed = 0
    for item in outbox.pending(limit=limit, now=now):
        attempted += 1
        request = urllib.request.Request(
            backend_url,
            data=item.payload.encode("utf-8"),
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        try:
            with urllib.request.urlopen(request, timeout=timeout) as response:
                if not 200 <= response.status < 300:
                    raise RuntimeError(f"backend returned HTTP {response.status}")
            outbox.mark_delivered(item.detection_id)
            delivered += 1
        except (OSError, RuntimeError, urllib.error.URLError) as error:
            outbox.mark_failed(item.detection_id, str(error))
            failed += 1
    return DeliverySummary(attempted, delivered, failed)

