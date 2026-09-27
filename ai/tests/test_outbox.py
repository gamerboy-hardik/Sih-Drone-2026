from pathlib import Path
from datetime import datetime, timedelta, timezone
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


if __name__ == "__main__":
    unittest.main()

