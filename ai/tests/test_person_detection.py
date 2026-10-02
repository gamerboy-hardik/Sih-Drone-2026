from pathlib import Path
from types import SimpleNamespace
import json
import tempfile
import unittest
from unittest.mock import patch

import numpy as np

from ai import person_detection


DETECTION = {
    "confidence": 0.91,
    "bbox": {"x": 1, "y": 1, "width": 2, "height": 2},
}


class FakeCamera:
    def __init__(self, frame):
        self.reads = [(True, frame), (False, None)]

    def read(self):
        return self.reads.pop(0)


class FakeSession:
    def __init__(self):
        self.calls = []

    def run(self, outputs, inputs):
        self.calls.append((outputs, inputs))
        return ["synthetic-output"]


class FakeCv2:
    FONT_HERSHEY_SIMPLEX = 0

    def __init__(self, quit_on_key=False):
        self.quit_on_key = quit_on_key
        self.rectangles = []
        self.text = []
        self.writes = []
        self.imshow_calls = []
        self.wait_key_calls = 0

    def rectangle(self, *args):
        self.rectangles.append(args)

    def putText(self, *args):
        self.text.append(args)

    def imwrite(self, path, _frame):
        self.writes.append(path)
        return True

    def imshow(self, title, frame):
        self.imshow_calls.append((title, frame))

    def waitKey(self, delay):
        self.wait_key_calls += 1
        return ord("q") if self.quit_on_key else -1


class NoGuiCv2(FakeCv2):
    def imshow(self, *_args):
        raise AssertionError("headless path must not call cv2.imshow")

    def waitKey(self, *_args):
        raise AssertionError("headless path must not call cv2.waitKey")

    def destroyAllWindows(self):
        raise AssertionError("headless path must not call cv2.destroyAllWindows")


class FakeOutbox:
    def __init__(self):
        self.enqueued = []

    def enqueue(self, event, evidence_path=None):
        self.enqueued.append((event, evidence_path))


class PersonDetectionRuntimeTests(unittest.TestCase):
    def test_headless_mode_takes_precedence_and_preview_can_be_explicit(self):
        self.assertFalse(person_detection.preview_enabled({"DISASTER_HEADLESS": "1", "DISASTER_PREVIEW": "1"}))
        self.assertFalse(person_detection.preview_enabled({"DISASTER_PREVIEW": "0"}))
        self.assertTrue(person_detection.preview_enabled({"DISASTER_PREVIEW": "1"}))
        person_detection.close_preview(NoGuiCv2(), False)

    def test_headless_path_runs_inference_logging_and_evidence_without_gui(self):
        frame = np.zeros((4, 4, 3), dtype=np.uint8)
        camera = FakeCamera(frame)
        session = FakeSession()
        cv2 = NoGuiCv2()
        outbox = FakeOutbox()
        event = {"detection_id": "synthetic", "objects": [DETECTION]}
        summary = SimpleNamespace(delivered=0, failed=0, quarantined=0)

        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            log_file = root / "detections.jsonl"
            evidence_dir = root / "evidence"
            with (
                patch.object(person_detection, "preprocess_image", return_value="tensor") as preprocess,
                patch.object(person_detection, "postprocess_person_detections", return_value=[DETECTION]) as postprocess,
                patch.object(person_detection, "build_detection_event", return_value=event),
                patch.object(person_detection, "deliver_pending", return_value=summary),
                patch.object(person_detection, "deliver_evidence_pending", return_value=summary),
            ):
                person_detection.run_detection_loop(
                    camera,
                    session,
                    "images",
                    outbox,
                    SimpleNamespace(snapshot=lambda: {"connected": False}),
                    "http://backend/api/detections",
                    "http://camera/video",
                    cv2_module=cv2,
                    display_preview=False,
                    log_file=str(log_file),
                    evidence_dir=str(evidence_dir),
                )

            preprocess.assert_called_once()
            postprocess.assert_called_once_with(
                "synthetic-output", 4, 4, 640, 0.40, 0.45, 0
            )
            self.assertEqual(session.calls, [(None, {"images": "tensor"})])
            self.assertEqual(len(cv2.rectangles), 1)
            self.assertEqual(len(cv2.writes), 1)
            self.assertEqual(len(outbox.enqueued), 1)
            self.assertEqual(outbox.enqueued[0][0], event)
            self.assertEqual(json.loads(log_file.read_text(encoding="utf-8")), event)

    def test_interactive_preview_is_available_when_enabled(self):
        frame = np.zeros((4, 4, 3), dtype=np.uint8)
        cv2 = FakeCv2(quit_on_key=True)
        with tempfile.TemporaryDirectory() as directory:
            with (
                patch.object(person_detection, "preprocess_image", return_value="tensor"),
                patch.object(person_detection, "postprocess_person_detections", return_value=[]),
            ):
                person_detection.run_detection_loop(
                    FakeCamera(frame),
                    FakeSession(),
                    "images",
                    FakeOutbox(),
                    SimpleNamespace(snapshot=lambda: {}),
                    "http://backend/api/detections",
                    "/dev/video0",
                    cv2_module=cv2,
                    display_preview=True,
                    evidence_dir=str(Path(directory) / "evidence"),
                )
        self.assertEqual(len(cv2.imshow_calls), 1)
        self.assertEqual(cv2.wait_key_calls, 1)


if __name__ == "__main__":
    unittest.main()
