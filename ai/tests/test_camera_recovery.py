from pathlib import Path
from types import SimpleNamespace
import tempfile
import unittest
from unittest.mock import Mock, patch

import cv2
import numpy as np

from ai.camera_source import RecoveringCapture, SnapshotCapture, CaptureUnavailable
from ai import person_detection
from ai.tests.test_person_detection import FakeCamera, FakeCv2, FakeSession, FakeOutbox, DETECTION


class Capture:
    def __init__(self, ok=True, opened=True):
        self.ok = ok
        self.opened = opened
        self.released = False
    def isOpened(self): return self.opened
    def read(self): return self.ok, "frame" if self.ok else None
    def release(self): self.released = True


class RecoveryTests(unittest.TestCase):
    def test_temporary_outage_recovers_with_one_client_and_backoff(self):
        first, second = Capture(False), Capture()
        captures = iter([first, second])
        delays, states = [], []
        def factory():
            value = next(captures)
            if value is second:
                self.assertTrue(first.released)
            return value
        camera = RecoveringCapture(cv2, "http://phone/video", factory=factory,
                                   sleeper=delays.append, report=states.append)
        self.assertEqual(camera.read(), (True, "frame"))
        self.assertEqual(delays, [1])
        self.assertEqual(states, ["[CAMERA] source_unavailable", "[CAMERA] temporary_frame_failure",
                                  "[CAMERA] recovering", "[CAMERA] running"])
        camera.release()
        self.assertTrue(second.released)

    def test_persistent_failure_is_bounded_and_releases_every_client(self):
        captures = []
        def factory():
            c = Capture(opened=False)
            captures.append(c)
            return c
        delays = []
        camera = RecoveringCapture(cv2, "http://phone/video", factory=factory,
                                   sleeper=delays.append, report=lambda _: None)
        self.assertEqual(camera.read(), (False, None))
        self.assertEqual(camera.state, "permanently_failed")
        self.assertEqual(delays, [1, 2, 4, 8, 8])
        self.assertEqual(len(captures), 6)
        self.assertTrue(all(c.released for c in captures))

    def test_budget_resets_after_success_and_open_exceptions_recover(self):
        failures = [OSError(), Capture(), Capture()]
        def factory():
            c = failures.pop(0)
            if isinstance(c, Exception): raise c
            return c
        camera = RecoveringCapture(cv2, "http://phone/video", factory=factory,
                                   attempts=2, sleeper=lambda _: None, report=lambda _: None)
        self.assertTrue(camera.read()[0])
        camera.capture.ok = False
        self.assertTrue(camera.read()[0])
        self.assertEqual(camera.state, "running")
    def test_mjpeg_has_open_and_read_timeouts_and_no_unbounded_fallback(self):
        module = Mock()
        module.error = cv2.error
        camera = RecoveringCapture(module, "http://phone/video", report=lambda _: None)
        camera._open()
        module.VideoCapture.assert_called_once_with(
            "http://phone/video", module.CAP_FFMPEG,
            [module.CAP_PROP_OPEN_TIMEOUT_MSEC, 5000, module.CAP_PROP_READ_TIMEOUT_MSEC, 5000])

    def test_snapshot_has_only_one_attempt_per_reopen(self):
        camera = RecoveringCapture(cv2, "http://phone/shot.jpg", report=lambda _: None)
        capture = camera._open()
        self.assertIsInstance(capture, SnapshotCapture)
        self.assertEqual(capture.attempts, 1)
        self.assertEqual(capture.timeout_seconds, 5)

    def test_capture_failure_main_returns_nonzero_and_cleans_up(self):
        camera = Mock()
        provider = Mock(vehicle_source="unavailable")
        with (patch.object(person_detection, "Outbox"),
              patch.object(person_detection, "RecoveringCapture", return_value=camera),
              patch.object(person_detection, "create_vehicle_provider", return_value=provider),
              patch.object(person_detection.os, "makedirs"),
              patch.object(person_detection, "run_detection_loop", side_effect=CaptureUnavailable()),
              patch("onnxruntime.InferenceSession"),
              patch.dict(person_detection.os.environ, {
                  "DISASTER_EXTERNAL_DELIVERY": "1", "DISASTER_HEADLESS": "1"
              })):
            self.assertEqual(person_detection.main(), 2)
        camera.release.assert_called_once()
        provider.stop.assert_called_once()

    def test_evidence_save_errors_never_queue_or_log_events(self):
        for mode in ("false", "exception", "missing", "truncated"):
            with self.subTest(mode=mode), tempfile.TemporaryDirectory() as directory:
                module = FakeCv2()
                def write(path, frame):
                    if mode == "exception": raise cv2.error("encoder failure")
                    if mode == "truncated": Path(path).write_bytes(b"\xff\xd8partial")
                    return mode != "false"
                module.imwrite = write
                outbox = FakeOutbox()
                log = Path(directory) / "events.jsonl"
                with (patch.object(person_detection, "preprocess_image", return_value="tensor"),
                      patch.object(person_detection, "postprocess_person_detections", return_value=[DETECTION]),
                      self.assertRaises(CaptureUnavailable)):
                    person_detection.run_detection_loop(
                        FakeCamera(np.zeros((4, 4, 3), dtype=np.uint8)), FakeSession(), "images", outbox,
                        SimpleNamespace(snapshot=lambda: {}), "http://backend/api/detections", "camera",
                        cv2_module=module, evidence_dir=directory, log_file=str(log))
                self.assertEqual(outbox.enqueued, [])
                self.assertFalse(log.exists())

    def test_real_snapshot_adapter_recovers_connection_refusal_without_video_client(self):
        outcomes = iter([ConnectionRefusedError(111, "refused"), b"\xff\xd8jpeg\xff\xd9"])
        class Response:
            def __init__(self, data): self.data = data
            def __enter__(self): return self
            def __exit__(self, *_): pass
            def read(self, _limit): return self.data
        requests = []
        def opener(camera_request, timeout):
            self.assertEqual(timeout, 5)
            requests.append(camera_request)
            value = next(outcomes)
            if isinstance(value, Exception): raise value
            return Response(value)
        module = Mock()
        module.error = cv2.error
        module.imdecode.return_value = "decoded-frame"
        states, delays = [], []
        camera = RecoveringCapture(module, "http://phone/shot.jpg", sleeper=delays.append,
            factory=lambda: SnapshotCapture(module, "http://phone/shot.jpg", attempts=1, opener=opener),
            report=states.append)
        self.assertEqual(camera.read(), (True, "decoded-frame"))
        self.assertEqual(delays, [1])
        self.assertEqual(requests[0].full_url, "http://phone/shot.jpg")
        self.assertEqual(requests[0].get_header("Accept"), "image/jpeg")
        self.assertEqual(requests[0].get_header("Cache-control"), "no-cache")
        self.assertEqual(requests[0].get_header("Connection"), "close")
        module.VideoCapture.assert_not_called()
        self.assertEqual(camera.state, "running")

    def test_snapshot_fetches_a_fresh_jpeg_for_every_read(self):
        calls = []

        class Response:
            def __enter__(self): return self
            def __exit__(self, *_): pass
            def read(self, _limit): return b"\xff\xd8same-frame\xff\xd9"

        def opener(camera_request, timeout):
            calls.append((camera_request, timeout))
            return Response()

        module = Mock()
        module.error = cv2.error
        module.imdecode.side_effect = ["first", "second"]
        capture = SnapshotCapture(module, "http://phone/shot.jpg", opener=opener, attempts=1)
        self.assertEqual(capture.read(), (True, "first"))
        self.assertEqual(capture.read(), (True, "second"))
        self.assertEqual(len(calls), 2)
        self.assertTrue(all(call[0].get_header("Connection") == "close" for call in calls))
        self.assertTrue(all(call[0].get_header("Cache-control") == "no-cache" for call in calls))

    def test_interrupted_snapshot_response_recovers_with_the_exact_error_preserved(self):
        outcomes = iter([OSError("response interrupted"), b"\xff\xd8jpeg\xff\xd9"])

        class Response:
            def __init__(self, data): self.data = data
            def __enter__(self): return self
            def __exit__(self, *_): pass
            def read(self, _limit): return self.data

        def opener(_request, timeout):
            value = next(outcomes)
            if isinstance(value, Exception): raise value
            return Response(value)

        module = Mock()
        module.error = cv2.error
        module.imdecode.return_value = "frame"
        camera = RecoveringCapture(module, "http://phone/shot.jpg", attempts=2, sleeper=lambda _: None,
            factory=lambda: SnapshotCapture(module, "http://phone/shot.jpg", attempts=1, opener=opener),
            report=lambda _: None)
        self.assertEqual(camera.read(), (True, "frame"))
        self.assertEqual(camera.last_error, "")

    def test_snapshot_unavailability_keeps_last_camera_error_after_budget_exhaustion(self):
        def opener(_request, timeout):
            raise ConnectionRefusedError(111, "Connection refused")

        module = Mock()
        module.error = cv2.error
        camera = RecoveringCapture(module, "http://phone/shot.jpg", attempts=2, sleeper=lambda _: None,
            factory=lambda: SnapshotCapture(module, "http://phone/shot.jpg", attempts=1, opener=opener),
            report=lambda _: None)
        self.assertEqual(camera.read(), (False, None))
        self.assertIn("capture recovery budget exhausted", camera.last_error)
        self.assertIn("Connection refused", camera.last_error)


if __name__ == "__main__":
    unittest.main()
