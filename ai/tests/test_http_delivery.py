from datetime import datetime, timedelta, timezone
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
import urllib.error

from ai.events import BoundingBox, DetectionEvent, DetectionObject
from ai.transport.http_delivery import deliver_evidence_pending, deliver_pending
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


class Response:
    status = 201
    def __enter__(self): return self
    def __exit__(self, *_args): return False


class HttpDeliveryTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.outbox = Outbox(Path(self.temp.name) / "outbox.sqlite3")
        self.outbox.enqueue(event())

    def tearDown(self):
        self.temp.cleanup()

    @patch("urllib.request.urlopen", side_effect=urllib.error.URLError("offline"))
    def test_failed_send_remains_queued_with_backoff(self, _urlopen):
        now = datetime.now(timezone.utc)
        result = deliver_pending(self.outbox, "http://127.0.0.1:1/api/detections", now=now)
        self.assertEqual(result.failed, 1)
        state = self.outbox.state(event().detection_id)
        self.assertIsNone(state.delivered_at)
        self.assertEqual(state.attempts, 1)
        self.assertEqual(self.outbox.pending(now=now), [])
        self.assertEqual(len(self.outbox.pending(now=now + timedelta(seconds=3))), 1)

    @patch("urllib.request.urlopen", return_value=Response())
    def test_successful_send_marks_event_delivered(self, urlopen):
        result = deliver_pending(self.outbox, "http://backend/api/detections")
        self.assertEqual(result.delivered, 1)
        state = self.outbox.state(event().detection_id)
        self.assertIsNotNone(state.delivered_at)
        body = json.loads(urlopen.call_args.args[0].data)
        self.assertEqual(body["detection_id"], event().detection_id)


class EvidenceDeliveryTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.outbox = Outbox(Path(self.temp.name) / "outbox.sqlite3")
        self.evidence_path = Path(self.temp.name) / "event.jpg"
        self.jpeg = bytes([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0xff, 0xd9])

    def tearDown(self):
        self.temp.cleanup()

    def queue_evidence(self, path=None):
        self.outbox.enqueue(event(), evidence_path=path or self.evidence_path)
        self.outbox.mark_delivered(event().detection_id)

    @patch("urllib.request.urlopen", return_value=Response())
    def test_successful_multipart_upload_marks_evidence_delivered(self, urlopen):
        self.evidence_path.write_bytes(self.jpeg)
        self.queue_evidence()
        result = deliver_evidence_pending(self.outbox, "http://backend/api/detections")
        self.assertEqual((result.attempted, result.delivered, result.failed), (1, 1, 0))
        self.assertIsNotNone(self.outbox.state(event().detection_id).evidence_delivered_at)
        request = urlopen.call_args.args[0]
        self.assertEqual(request.method, "PUT")
        self.assertTrue(request.full_url.endswith("/api/evidence/event.jpg"))
        self.assertIn(self.jpeg, request.data)
        self.assertEqual(len(request.headers["X-evidence-sha256"]), 64)

    def test_missing_evidence_file_remains_queued_with_backoff(self):
        self.queue_evidence(Path(self.temp.name) / "missing.jpg")
        now = datetime.now(timezone.utc)
        result = deliver_evidence_pending(
            self.outbox,
            "http://backend/api/detections",
            now=now,
        )
        self.assertEqual((result.attempted, result.delivered, result.failed), (1, 0, 1))
        state = self.outbox.state(event().detection_id)
        self.assertIsNone(state.evidence_delivered_at)
        self.assertEqual(state.evidence_attempts, 1)
        self.assertIn("missing.jpg", state.evidence_last_error)
        self.assertEqual(self.outbox.pending_evidence(now=now), [])
        self.assertEqual(len(self.outbox.pending_evidence(now=now + timedelta(seconds=3))), 1)

    @patch("urllib.request.urlopen", return_value=Response())
    def test_duplicate_success_response_is_a_delivery_acknowledgement(self, _urlopen):
        self.evidence_path.write_bytes(self.jpeg)
        self.queue_evidence()
        result = deliver_evidence_pending(self.outbox, "http://backend/api/detections")
        self.assertEqual(result.delivered, 1)
        self.assertEqual(self.outbox.pending_evidence(), [])


if __name__ == "__main__":
    unittest.main()

