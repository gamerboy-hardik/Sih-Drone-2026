from __future__ import annotations

from datetime import datetime, timedelta, timezone
import os
from pathlib import Path
import socket
import subprocess
import tempfile
import time
import unittest
import urllib.request

try:
    import psycopg
except ImportError:
    psycopg = None

from ai.events import BoundingBox, DetectionEvent, DetectionObject
from ai.transport.http_delivery import deliver_evidence_pending, deliver_pending
from ai.transport.outbox import Outbox
from ai.telemetry.delivery import deliver_telemetry_pending
from ai.telemetry.event import TelemetryEvent
from ai.telemetry.outbox import TelemetryOutbox
from ai.vehicle.state import VehicleState


DATABASE_URL = os.environ.get("TEST_DATABASE_URL")
PROJECT_ROOT = Path(__file__).resolve().parents[2]
TELEMETRY_ID = "44444444-4444-4444-8444-444444444444"


def pipeline_event() -> DetectionEvent:
    return DetectionEvent(
        detection_id="20990101_010101_000010",
        timestamp="2099-01-01T01:01:01+00:00",
        source="pipeline_integration_test",
        camera="synthetic",
        detections=(DetectionObject("person", 0.93, BoundingBox(10, 20, 30, 40)),),
        person_count=1,
        latitude=None,
        longitude=None,
        altitude=None,
        evidence_image="temporary-fixture.jpg",
    )


@unittest.skipUnless(DATABASE_URL and psycopg, "requires TEST_DATABASE_URL and psycopg")
class PerceptionToDatabasePipelineTests(unittest.TestCase):
    def setUp(self):
        self.database = psycopg.connect(DATABASE_URL, autocommit=True)
        self.database.execute("DELETE FROM detections WHERE detection_id = %s", (pipeline_event().detection_id,))
        self.database.execute("DELETE FROM telemetry WHERE telemetry_id = %s", (TELEMETRY_ID,))
        self.temp = tempfile.TemporaryDirectory()
        with socket.socket() as candidate:
            candidate.bind(("127.0.0.1", 0))
            self.port = candidate.getsockname()[1]
        self.url = f"http://127.0.0.1:{self.port}/api/detections"
        self.source_evidence = Path(self.temp.name) / "temporary-fixture.jpg"
        self.source_evidence.write_bytes(bytes([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0xff, 0xd9]))
        self.backend_evidence_dir = Path(self.temp.name) / "backend-evidence"
        self.server = None

    def tearDown(self):
        if self.server is not None:
            self.server.terminate()
            try:
                self.server.wait(timeout=5)
            except subprocess.TimeoutExpired:
                self.server.kill()
                self.server.wait(timeout=5)
            if self.server.stdout is not None:
                self.server.stdout.close()
        self.database.execute("DELETE FROM detections WHERE detection_id = %s", (pipeline_event().detection_id,))
        self.database.execute("DELETE FROM telemetry WHERE telemetry_id = %s", (TELEMETRY_ID,))
        self.database.close()
        self.temp.cleanup()

    def start_backend(self):
        environment = os.environ.copy()
        environment.update({
            "DATABASE_URL": DATABASE_URL,
            "HOST": "127.0.0.1",
            "PORT": str(self.port),
            "EVIDENCE_DIR": str(self.backend_evidence_dir),
        })
        self.server = subprocess.Popen(
            ["node", "backend/src/server.js"],
            cwd=PROJECT_ROOT,
            env=environment,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
        )
        health_url = f"http://127.0.0.1:{self.port}/api/health"
        for _ in range(50):
            if self.server.poll() is not None:
                output = self.server.stdout.read()
                self.fail(f"backend exited before readiness:\n{output}")
            try:
                with urllib.request.urlopen(health_url, timeout=0.2) as response:
                    if response.status == 200:
                        return
            except OSError:
                time.sleep(0.1)
        self.fail("backend did not become ready")

    def test_offline_retry_delivery_acknowledgement_and_database_idempotency(self):
        event = pipeline_event()
        first_outbox = Outbox(Path(self.temp.name) / "first.sqlite3")
        self.assertTrue(first_outbox.enqueue(event, evidence_path=self.source_evidence))

        failed_at = datetime.now(timezone.utc)
        failed = deliver_pending(first_outbox, self.url, timeout=0.2, now=failed_at)
        self.assertEqual((failed.attempted, failed.delivered, failed.failed), (1, 0, 1))
        failed_state = first_outbox.state(event.detection_id)
        self.assertIsNone(failed_state.delivered_at)
        self.assertIsNone(failed_state.evidence_delivered_at)
        self.assertEqual(failed_state.attempts, 1)
        self.assertEqual(first_outbox.pending(now=failed_at), [])

        self.start_backend()
        retried = deliver_pending(first_outbox, self.url, now=failed_at + timedelta(seconds=3))
        self.assertEqual((retried.attempted, retried.delivered, retried.failed), (1, 1, 0))
        self.assertIsNotNone(first_outbox.state(event.detection_id).delivered_at)
        evidence = deliver_evidence_pending(first_outbox, self.url)
        self.assertEqual((evidence.attempted, evidence.delivered, evidence.failed), (1, 1, 0))
        self.assertIsNotNone(first_outbox.state(event.detection_id).evidence_delivered_at)
        self.assertEqual(
            (self.backend_evidence_dir / event.evidence_image).read_bytes(),
            self.source_evidence.read_bytes(),
        )

        with self.database.cursor() as cursor:
            cursor.execute("SELECT count(*) FROM detections WHERE detection_id = %s", (event.detection_id,))
            self.assertEqual(cursor.fetchone()[0], 1)
            cursor.execute(
                "SELECT count(*) FROM detection_objects o JOIN detections d ON d.id = o.detection_id WHERE d.detection_id = %s",
                (event.detection_id,),
            )
            self.assertEqual(cursor.fetchone()[0], 1)

        second_outbox = Outbox(Path(self.temp.name) / "second.sqlite3")
        self.assertTrue(second_outbox.enqueue(event, evidence_path=self.source_evidence))
        duplicate = deliver_pending(second_outbox, self.url)
        self.assertEqual((duplicate.attempted, duplicate.delivered, duplicate.failed), (1, 1, 0))
        self.assertIsNotNone(second_outbox.state(event.detection_id).delivered_at)
        duplicate_evidence = deliver_evidence_pending(second_outbox, self.url)
        self.assertEqual(
            (duplicate_evidence.attempted, duplicate_evidence.delivered, duplicate_evidence.failed),
            (1, 1, 0),
        )
        self.assertIsNotNone(second_outbox.state(event.detection_id).evidence_delivered_at)
        with self.database.cursor() as cursor:
            cursor.execute("SELECT count(*) FROM detections WHERE detection_id = %s", (event.detection_id,))
            self.assertEqual(cursor.fetchone()[0], 1)

    def test_vehicle_telemetry_outbox_to_postgis(self):
        self.start_backend()
        state = VehicleState(
            timestamp=datetime.now(timezone.utc).isoformat(),
            connected=True,
            vehicle_source="px4_sitl",
            latitude=47.3977,
            longitude=8.5456,
            absolute_altitude_m=488.1,
            relative_altitude_m=10.2,
            heading_deg=180,
            velocity_mps=3.5,
            battery_percentage=74,
            armed=False,
            flight_mode="HOLD",
            gps_fix="FIX_3D",
        )
        generated = TelemetryEvent.from_state(state, max_age_seconds=10)
        event = TelemetryEvent(**{**generated.__dict__, "telemetry_id": TELEMETRY_ID})
        telemetry_outbox = TelemetryOutbox(Path(self.temp.name) / "telemetry.sqlite3")
        self.assertTrue(telemetry_outbox.enqueue(event))
        delivered = deliver_telemetry_pending(telemetry_outbox, self.url)
        self.assertEqual((delivered.attempted, delivered.delivered, delivered.failed), (1, 1, 0))
        self.assertTrue(telemetry_outbox.is_delivered(TELEMETRY_ID))

        with self.database.cursor() as cursor:
            cursor.execute(
                """SELECT source, connected, ST_Y(location::geometry), ST_X(location::geometry), battery_percentage
                   FROM telemetry WHERE telemetry_id = %s""",
                (TELEMETRY_ID,),
            )
            row = cursor.fetchone()
            self.assertEqual(row, ("px4_sitl", True, 47.3977, 8.5456, 74.0))


if __name__ == "__main__":
    unittest.main()

