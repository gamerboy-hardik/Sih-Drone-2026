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


def event(
    detection_id="20260924_184932_946708",
    evidence_image="event.jpg",
):
    return DetectionEvent(
        detection_id=detection_id,
        timestamp="2026-09-24T18:49:32.946687+00:00",
        source="hawkeye_rgb",
        camera="/dev/video0",
        detections=(DetectionObject("person", 0.9, BoundingBox(1, 2, 3, 4)),),
        person_count=1,
        latitude=None,
        longitude=None,
        altitude=None,
        evidence_image=evidence_image,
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
        token = "i" * 43
        with patch.dict("os.environ", {"BACKEND_INGEST_TOKEN": token}):
            result = deliver_pending(self.outbox, "http://backend/api/detections")
        self.assertEqual(result.delivered, 1)
        state = self.outbox.state(event().detection_id)
        self.assertIsNotNone(state.delivered_at)
        body = json.loads(urlopen.call_args.args[0].data)
        self.assertEqual(body["detection_id"], event().detection_id)
        self.assertEqual(urlopen.call_args.args[0].headers["Authorization"], f"Bearer {token}")


class EvidenceDeliveryTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.outbox = Outbox(Path(self.temp.name) / "outbox.sqlite3")
        self.evidence_path = Path(self.temp.name) / "event.jpg"
        self.jpeg = bytes([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0xff, 0xd9])

    def tearDown(self):
        self.temp.cleanup()

    def queue_evidence(self, path=None, queued_event=None):
        queued_event = queued_event or event()
        self.outbox.enqueue(queued_event, evidence_path=path or self.evidence_path)
        self.outbox.mark_delivered(queued_event.detection_id)

    @patch("urllib.request.urlopen", return_value=Response())
    def test_successful_multipart_upload_marks_evidence_delivered(self, urlopen):
        self.evidence_path.write_bytes(self.jpeg)
        self.queue_evidence()
        token = "i" * 43
        with patch.dict("os.environ", {"BACKEND_INGEST_TOKEN": token}):
            result = deliver_evidence_pending(self.outbox, "http://backend/api/detections")
        self.assertEqual((result.attempted, result.delivered, result.failed), (1, 1, 0))
        self.assertIsNotNone(self.outbox.state(event().detection_id).evidence_delivered_at)
        request = urlopen.call_args.args[0]
        self.assertEqual(request.method, "PUT")
        self.assertTrue(request.full_url.endswith("/api/evidence/event.jpg"))
        self.assertIn(self.jpeg, request.data)
        self.assertEqual(len(request.headers["X-evidence-sha256"]), 64)
        self.assertEqual(request.headers["Authorization"], f"Bearer {token}")

    @patch("urllib.request.urlopen")
    def test_missing_evidence_file_is_quarantined_permanently(self, urlopen):
        self.queue_evidence(Path(self.temp.name) / "missing.jpg")
        now = datetime.now(timezone.utc)
        result = deliver_evidence_pending(
            self.outbox,
            "http://backend/api/detections",
            now=now,
        )
        self.assertEqual((result.attempted, result.delivered, result.failed, result.quarantined), (1, 0, 0, 1))
        state = self.outbox.state(event().detection_id)
        self.assertIsNotNone(state.delivered_at)
        self.assertIsNone(state.evidence_delivered_at)
        self.assertEqual(state.evidence_attempts, 1)
        self.assertEqual(state.evidence_status, "quarantined")
        self.assertIsNotNone(state.evidence_quarantined_at)
        self.assertIn("missing.jpg", state.evidence_last_error)
        self.assertEqual(self.outbox.pending_evidence(now=now), [])
        self.assertEqual(self.outbox.pending_evidence(now=now + timedelta(days=365)), [])
        urlopen.assert_not_called()

    @patch("urllib.request.urlopen")
    def test_two_zero_byte_jpegs_are_quarantined_without_upload(self, urlopen):
        events = [
            event("20260924_184932_946708", "zero-a.jpg"),
            event("20260924_184932_946709", "zero-b.jpg"),
        ]
        for queued_event in events:
            path = Path(self.temp.name) / queued_event.evidence_image
            path.write_bytes(b"")
            self.queue_evidence(path, queued_event)
        result = deliver_evidence_pending(self.outbox, "http://backend/api/detections")
        self.assertEqual((result.attempted, result.delivered, result.failed, result.quarantined), (2, 0, 0, 2))
        for queued_event in events:
            state = self.outbox.state(queued_event.detection_id)
            self.assertEqual(state.evidence_status, "quarantined")
            self.assertIn("zero bytes", state.evidence_last_error)
            self.assertIsNone(state.evidence_delivered_at)
        self.assertEqual(self.outbox.pending_evidence(), [])
        urlopen.assert_not_called()

    @patch("urllib.request.urlopen")
    def test_corrupt_jpeg_signatures_are_quarantined(self, urlopen):
        fixtures = [
            (event("20260924_184932_946710", "bad-start.jpg"), b"not-jpeg\xff\xd9", "start signature"),
            (event("20260924_184932_946711", "bad-end.jpg"), b"\xff\xd8not-finished", "end signature"),
        ]
        for queued_event, content, _reason in fixtures:
            path = Path(self.temp.name) / queued_event.evidence_image
            path.write_bytes(content)
            self.queue_evidence(path, queued_event)
        result = deliver_evidence_pending(self.outbox, "http://backend/api/detections")
        self.assertEqual(result.quarantined, 2)
        for queued_event, _content, reason in fixtures:
            state = self.outbox.state(queued_event.detection_id)
            self.assertEqual(state.evidence_status, "quarantined")
            self.assertIn(reason, state.evidence_last_error)
        urlopen.assert_not_called()

    @patch("urllib.request.urlopen", side_effect=urllib.error.URLError("offline"))
    def test_valid_evidence_transient_upload_failure_keeps_backoff(self, urlopen):
        self.evidence_path.write_bytes(self.jpeg)
        self.queue_evidence()
        now = datetime.now(timezone.utc)
        result = deliver_evidence_pending(self.outbox, "http://backend/api/detections", now=now)
        self.assertEqual((result.failed, result.quarantined), (1, 0))
        state = self.outbox.state(event().detection_id)
        self.assertEqual(state.evidence_status, "pending")
        self.assertEqual(state.evidence_attempts, 1)
        self.assertIsNone(state.evidence_delivered_at)
        self.assertEqual(self.outbox.pending_evidence(now=now), [])
        self.assertEqual(len(self.outbox.pending_evidence(now=now + timedelta(seconds=3))), 1)
        urlopen.assert_called_once()

    @patch("urllib.request.urlopen", return_value=Response())
    def test_duplicate_success_response_is_a_delivery_acknowledgement(self, _urlopen):
        self.evidence_path.write_bytes(self.jpeg)
        self.queue_evidence()
        result = deliver_evidence_pending(self.outbox, "http://backend/api/detections")
        self.assertEqual(result.delivered, 1)
        self.assertEqual(self.outbox.pending_evidence(), [])


if __name__ == "__main__":
    unittest.main()

