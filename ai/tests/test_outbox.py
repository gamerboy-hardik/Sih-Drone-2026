from pathlib import Path
from contextlib import closing
from datetime import datetime, timedelta, timezone
import sqlite3
import tempfile
import unittest

from ai.events import BoundingBox, DetectionEvent, DetectionObject
from ai.transport.outbox import Outbox


def event():
    return DetectionEvent(
        detection_id="20260924_184932_946708",
        timestamp="2026-09-24T18:49:32.946687+00:00",
        source="hawkeye_rgb",
        camera="/dev/video0",
        detections=(DetectionObject("person", 0.9, BoundingBox(1, 2, 3, 4)),),
        person_count=1,
        latitude=None,
        longitude=None,
        altitude=None,
        evidence_image="event.jpg",
    )


class OutboxTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.outbox = Outbox(Path(self.temp.name) / "outbox.sqlite3")

    def tearDown(self):
        self.temp.cleanup()

    def test_enqueue_is_idempotent(self):
        self.assertTrue(self.outbox.enqueue(event()))
        self.assertFalse(self.outbox.enqueue(event()))
        self.assertEqual(len(self.outbox.pending()), 1)

    def test_delivered_item_is_not_pending(self):
        self.outbox.enqueue(event())
        self.outbox.mark_delivered(event().detection_id)
        self.assertEqual(self.outbox.pending(), [])

    def test_failure_increments_attempt_and_defers_retry(self):
        self.outbox.enqueue(event())
        now = datetime.now(timezone.utc)
        self.outbox.mark_failed(event().detection_id, "offline", now=now)
        self.assertEqual(self.outbox.pending(), [])
        state = self.outbox.state(event().detection_id)
        self.assertEqual(state.attempts, 1)
        self.assertEqual(state.last_error, "offline")
        self.assertEqual(len(self.outbox.pending(now=now + timedelta(seconds=3))), 1)

    def test_evidence_waits_for_metadata_and_has_independent_delivery_state(self):
        evidence_path = Path(self.temp.name) / "event.jpg"
        evidence_path.write_bytes(b"jpeg fixture")
        self.outbox.enqueue(event(), evidence_path=evidence_path)
        self.assertEqual(self.outbox.pending_evidence(), [])

        self.outbox.mark_delivered(event().detection_id)
        pending = self.outbox.pending_evidence()
        self.assertEqual(len(pending), 1)
        self.assertEqual(pending[0].evidence_path, str(evidence_path))

        self.outbox.mark_evidence_delivered(event().detection_id)
        self.assertEqual(self.outbox.pending_evidence(), [])
        self.assertIsNotNone(self.outbox.state(event().detection_id).evidence_delivered_at)

    def test_permanent_evidence_failure_is_quarantined_and_never_pending(self):
        evidence_path = Path(self.temp.name) / "broken.jpg"
        self.outbox.enqueue(event(), evidence_path=evidence_path)
        self.outbox.mark_delivered(event().detection_id)
        self.outbox.mark_evidence_permanent_failure(event().detection_id, "zero-byte JPEG")
        state = self.outbox.state(event().detection_id)
        self.assertIsNotNone(state.delivered_at)
        self.assertIsNone(state.evidence_delivered_at)
        self.assertEqual(state.evidence_status, "quarantined")
        self.assertIsNotNone(state.evidence_quarantined_at)
        self.assertEqual(state.evidence_last_error, "zero-byte JPEG")
        self.assertEqual(state.evidence_attempts, 1)
        self.assertEqual(
            self.outbox.pending_evidence(now=datetime.now(timezone.utc) + timedelta(days=365)),
            [],
        )
        self.outbox.mark_evidence_delivered(event().detection_id)
        state = self.outbox.state(event().detection_id)
        self.assertEqual(state.evidence_status, "quarantined")
        self.assertIsNone(state.evidence_delivered_at)

    def test_existing_outbox_schema_is_migrated_in_place(self):
        legacy_path = Path(self.temp.name) / "legacy.sqlite3"
        with closing(sqlite3.connect(legacy_path)) as connection:
            with connection:
                connection.execute(
                    """
                    CREATE TABLE outbox (
                        detection_id TEXT PRIMARY KEY,
                        payload TEXT NOT NULL,
                        attempts INTEGER NOT NULL DEFAULT 0,
                        next_attempt_at TEXT NOT NULL,
                        delivered_at TEXT,
                        last_error TEXT
                    )
                    """
                )
        Outbox(legacy_path)
        with closing(sqlite3.connect(legacy_path)) as connection:
            columns = {row[1] for row in connection.execute("PRAGMA table_info(outbox)")}
        self.assertTrue({
            "evidence_path",
            "evidence_attempts",
            "evidence_next_attempt_at",
            "evidence_delivered_at",
            "evidence_last_error",
            "evidence_status",
            "evidence_quarantined_at",
        }.issubset(columns))


if __name__ == "__main__":
    unittest.main()

