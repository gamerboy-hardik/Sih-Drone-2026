"""Low-rate background telemetry sampler and durable delivery worker."""

from __future__ import annotations

import threading

try:
    from ai.vehicle.provider import VehicleProvider
except ImportError:  # Supports direct execution: python ai/person_detection.py
    from vehicle.provider import VehicleProvider

from .delivery import deliver_telemetry_pending
from .event import TelemetryEvent
from .outbox import TelemetryOutbox


class TelemetryReporter:
    def __init__(
        self,
        provider: VehicleProvider,
        outbox: TelemetryOutbox,
        backend_url: str,
        *,
        interval_seconds: float = 5,
        state_max_age_seconds: float = 10,
    ) -> None:
        self.provider = provider
        self.outbox = outbox
        self.backend_url = backend_url
        self.interval_seconds = max(1, interval_seconds)
        self.state_max_age_seconds = max(0.1, state_max_age_seconds)
        self._stop = threading.Event()
        self._thread: threading.Thread | None = None

    def start(self) -> None:
        if self._thread and self._thread.is_alive():
            return
        self._stop.clear()
        self._thread = threading.Thread(target=self._run, name="telemetry-reporter", daemon=True)
        self._thread.start()

    def stop(self) -> None:
        self._stop.set()
        if self._thread and self._thread.is_alive():
            self._thread.join(timeout=self.interval_seconds + 2)

    def sample_once(self) -> TelemetryEvent:
        event = TelemetryEvent.from_state(
            self.provider.snapshot(), max_age_seconds=self.state_max_age_seconds
        )
        self.outbox.enqueue(event)
        deliver_telemetry_pending(self.outbox, self.backend_url)
        return event

    def _run(self) -> None:
        while not self._stop.is_set():
            try:
                self.sample_once()
            except Exception:
                # Vehicle and network failures must never terminate perception.
                pass
            self._stop.wait(self.interval_seconds)
