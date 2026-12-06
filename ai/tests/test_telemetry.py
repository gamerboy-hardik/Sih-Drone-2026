from __future__ import annotations

from datetime import datetime, timedelta, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
import tempfile
import threading
import unittest
from unittest.mock import patch

from ai.telemetry.delivery import deliver_telemetry_pending, telemetry_url
from ai.telemetry.event import TelemetryEvent
from ai.telemetry.outbox import TelemetryOutbox
from ai.vehicle.state import VehicleState


class TelemetryTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.outbox = TelemetryOutbox(Path(self.temp.name) / "outbox.sqlite3")

    def tearDown(self):
        self.temp.cleanup()

    def test_event_from_fresh_state(self):
        event = self._event()
        self.assertEqual(event.vehicle_source, "px4_sitl")
        self.assertEqual(event.latitude, 47.3977)
        self.assertEqual(event.battery_percentage, 75)

    def test_stale_state_drops_telemetry_values(self):
        state = VehicleState(
            timestamp=(datetime.now(timezone.utc) - timedelta(seconds=30)).isoformat(),
            connected=True, vehicle_source="px4_sitl", latitude=47, longitude=8,
        )
        event = TelemetryEvent.from_state(state, max_age_seconds=5)
        self.assertTrue(event.connected)
        self.assertIsNone(event.latitude)
        self.assertIsNone(event.longitude)

    def test_outbox_retry_and_idempotent_enqueue(self):
        event = self._event()
        self.assertTrue(self.outbox.enqueue(event))
        self.assertFalse(self.outbox.enqueue(event))
        failed_at = datetime.now(timezone.utc)
        result = deliver_telemetry_pending(
            self.outbox, "http://127.0.0.1:1/api/detections", timeout=0.05, now=failed_at
        )
        self.assertEqual((result.attempted, result.failed), (1, 1))
        self.assertTrue(result.last_error)
        self.assertNotIn("/api/detections", result.last_error)
        self.assertEqual(self.outbox.pending(now=failed_at), [])

    def test_successful_delivery_marks_event(self):
        received = []
        authorization = []

        class Handler(BaseHTTPRequestHandler):
            def do_POST(self):
                body = self.rfile.read(int(self.headers["content-length"]))
                received.append(json.loads(body))
                authorization.append(self.headers.get("Authorization"))
                self.send_response(201)
                self.end_headers()

            def log_message(self, *_args):
                return None

        server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            event = self._event()
            self.outbox.enqueue(event)
            url = f"http://127.0.0.1:{server.server_port}/api/detections"
            token = "i" * 43
            with patch.dict("os.environ", {"BACKEND_INGEST_TOKEN": token}):
                result = deliver_telemetry_pending(self.outbox, url)
            self.assertEqual((result.attempted, result.delivered, result.failed), (1, 1, 0))
            self.assertTrue(self.outbox.is_delivered(event.telemetry_id))
            self.assertEqual(received[0]["vehicle_source"], "px4_sitl")
            self.assertEqual(authorization, [f"Bearer {token}"])
            self.assertEqual(telemetry_url(url), f"http://127.0.0.1:{server.server_port}/api/telemetry")
        finally:
            server.shutdown()
            server.server_close()
            thread.join()

    @staticmethod
    def _event():
        state = VehicleState(
            timestamp=datetime.now(timezone.utc).isoformat(), connected=True, vehicle_source="px4_sitl",
            latitude=47.3977, longitude=8.5456, absolute_altitude_m=488,
            relative_altitude_m=12, heading_deg=90, velocity_mps=4.2,
            battery_percentage=75, armed=False, flight_mode="HOLD", gps_fix="FIX_3D",
        )
        return TelemetryEvent.from_state(state, max_age_seconds=10)


if __name__ == "__main__":
    unittest.main()
