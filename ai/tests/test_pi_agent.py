from pathlib import Path
import os
import subprocess
import tempfile
import unittest
from unittest.mock import patch

from ai.agent.service import MAX_CAMERA_PROBE_BYTES, PiServiceManager, build_process_specs, validate_start_request
from ai.camera_source import SnapshotCapture, open_capture


def request(camera_mode="none", vehicle_mode="px4_sitl"):
    return {
        "camera": {"mode": camera_mode, "device": "/dev/video0", "url": "http://127.0.0.1:8080/video"},
        "vehicle": {"mode": vehicle_mode, "system_address": "udpin://0.0.0.0:14540"},
        "backend_url": "http://192.168.1.9:3000/api/detections",
    }


class FakeProcess:
    pid = 4321
    returncode = None

    def poll(self): return self.returncode
    def terminate(self): self.returncode = 0
    def wait(self, timeout=None): return self.returncode
    def kill(self): self.returncode = -9


class PiAgentTests(unittest.TestCase):
    def test_validation_rejects_arbitrary_modes_and_commands(self):
        value = request()
        value["camera"]["mode"] = "shell"
        with self.assertRaisesRegex(ValueError, "camera.mode"):
            validate_start_request(value)
        value = request()
        value["vehicle"]["system_address"] = "; arm && takeoff"
        with self.assertRaisesRegex(ValueError, "system_address"):
            validate_start_request(value)

    def test_physical_profile_never_builds_mission_or_flight_action(self):
        config = validate_start_request(request(vehicle_mode="px4_hardware"))
        specs = build_process_specs(config, Path("/project"), python="python")
        self.assertEqual([spec.name for spec in specs], ["telemetry"])
        rendered = repr(specs).lower()
        for forbidden in ("mission_worker", " arm", "takeoff", "motor"):
            self.assertNotIn(forbidden, rendered)
        self.assertEqual(specs[0].env["VEHICLE_SOURCE"], "px4_hardware")

    def test_android_usb_is_prepared_on_pi_before_detector_starts(self):
        calls = []
        probes = []

        def fake_run(argv, **_kwargs):
            calls.append(argv)
            return subprocess.CompletedProcess(argv, 0, "List of devices attached\nphone\tdevice\n", "")

        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "logs").mkdir()
            manager = PiServiceManager(root, run=fake_run, popen=lambda *_args, **_kwargs: FakeProcess(), probe=probes.append)
            state = manager.start(request(camera_mode="android_usb"))
            self.assertEqual(calls, [["adb", "devices"], ["adb", "forward", "tcp:8080", "tcp:8080"]])
            self.assertEqual(probes, [])
            self.assertEqual(state["services"]["camera"]["state"], "source_unavailable")
            manager.stop()

    def test_detector_process_is_always_launched_headless(self):
        config = validate_start_request(request(camera_mode="android_usb"))
        detector = build_process_specs(config, Path("/project"), python="python")[0]
        self.assertEqual(detector.name, "ai_detector")
        self.assertEqual(detector.env["DISASTER_HEADLESS"], "1")

    def test_backend_ingestion_token_is_propagated_only_to_pi_producers(self):
        token = "ingestion-token-for-test-only-1234567890"
        with patch.dict(os.environ, {"BACKEND_INGEST_TOKEN": token}, clear=False):
            specs = build_process_specs(validate_start_request(request(camera_mode="network")), Path("/project"), python="python")
        self.assertEqual({spec.name for spec in specs}, {"ai_detector", "evidence_pipeline"})
        self.assertTrue(all(spec.env.get("BACKEND_INGEST_TOKEN") == token for spec in specs))

    def test_no_camera_sitl_starts_no_pi_processes(self):
        with tempfile.TemporaryDirectory() as directory:
            manager = PiServiceManager(Path(directory), popen=lambda *_args, **_kwargs: self.fail("must not start"))
            state = manager.start(request())
            self.assertEqual(state["services"]["ai_detector"]["state"], "waiting")
            self.assertFalse(manager.processes)
            stopped = manager.stop()
            self.assertEqual(stopped["services"]["ai_detector"]["state"], "stopped")

    def test_reconcile_is_fixed_authenticated_state_read_without_process_actions(self):
        with tempfile.TemporaryDirectory() as directory:
            manager = PiServiceManager(
                Path(directory),
                popen=lambda *_args, **_kwargs: self.fail("reconcile must not spawn"),
                run=lambda *_args, **_kwargs: self.fail("reconcile must not run commands"),
            )
            state = manager.reconcile()
            self.assertEqual(state["services"]["ai_detector"]["state"], "stopped")
            self.assertFalse(manager.processes)

    def test_network_camera_failure_is_exposed(self):
        def fail(_url): raise RuntimeError("camera offline")
        with tempfile.TemporaryDirectory() as directory:
            manager = PiServiceManager(Path(directory), probe=fail)
            manager.popen = lambda *_args, **_kwargs: FakeProcess()
            state = manager.start(request(camera_mode="network"))
            self.assertEqual(state["services"]["camera"]["state"], "source_unavailable")
            self.assertIn("evidence_pipeline", manager.processes)
            manager.stop()

    def test_camera_capture_keeps_v4l2_and_uses_generic_backend_for_urls(self):
        class FakeCv2:
            CAP_V4L2 = 200
            def __init__(self): self.calls = []
            def VideoCapture(self, *args): self.calls.append(args); return args
        cv2 = FakeCv2()
        open_capture(cv2, "/dev/video0")
        open_capture(cv2, "http://127.0.0.1:8080/video")
        self.assertEqual(cv2.calls, [("/dev/video0", 200), ("http://127.0.0.1:8080/video",)])

    def test_snapshot_camera_polls_finite_jpeg_without_using_video_capture(self):
        class Response:
            def __enter__(self): return self
            def __exit__(self, *_args): return None
            def read(self, _limit): return b"\xff\xd8jpeg-bytes\xff\xd9"

        class FakeCv2:
            CAP_V4L2 = 200
            IMREAD_COLOR = 1
            def __init__(self): self.calls = []
            def VideoCapture(self, *args): self.calls.append(args); return args
            def imdecode(self, encoded, mode):
                self.decoded = (bytes(encoded), mode)
                return "frame"

        cv2 = FakeCv2()
        requests = []

        def opener(request, timeout):
            requests.append((request, timeout))
            return Response()

        capture = open_capture(cv2, "http://phone:8080/shot.jpg", opener=opener)
        self.assertIsInstance(capture, SnapshotCapture)
        self.assertTrue(capture.isOpened())
        self.assertEqual(capture.read(), (True, "frame"))
        self.assertEqual(len(requests), 1)
        self.assertEqual(requests[0][0].full_url, "http://phone:8080/shot.jpg")
        self.assertEqual(requests[0][1], 5.0)
        self.assertEqual(requests[0][0].get_header("Connection"), "close")
        self.assertEqual(cv2.calls, [])
        self.assertEqual(cv2.decoded, (b"\xff\xd8jpeg-bytes\xff\xd9", cv2.IMREAD_COLOR))
        capture.release()
        self.assertFalse(capture.isOpened())

    def test_snapshot_camera_retries_transient_invalid_response(self):
        class Response:
            def __init__(self, data): self.data = data
            def __enter__(self): return self
            def __exit__(self, *_args): return None
            def read(self, _limit): return self.data

        class FakeCv2:
            IMREAD_COLOR = 1
            def imdecode(self, _encoded, _mode): return "frame"

        responses = iter([Response(b"temporarily unavailable"), Response(b"\xff\xd8jpeg\xff\xd9")])
        sleeps = []
        capture = SnapshotCapture(
            FakeCv2(),
            "http://phone:8080/shot.jpg",
            opener=lambda _url, timeout: next(responses),
            sleeper=sleeps.append,
        )
        self.assertEqual(capture.read(), (True, "frame"))
        self.assertEqual(sleeps, [1.0])
        self.assertEqual(capture.last_error, "")

    def test_snapshot_preflight_consumes_and_validates_complete_jpeg(self):
        class Response:
            status = 200
            limit = None
            def __enter__(self): return self
            def __exit__(self, *_args): return None
            def read(self, limit):
                self.limit = limit
                return b"\xff\xd8jpeg\xff\xd9"

        response = Response()
        with patch("ai.agent.service.urlopen", return_value=response):
            PiServiceManager._probe_url("http://phone:8080/shot.jpg")
        self.assertEqual(response.limit, MAX_CAMERA_PROBE_BYTES + 1)

    def test_snapshot_preflight_retries_transient_invalid_jpeg(self):
        class Response:
            status = 200
            def __init__(self, data): self.data = data
            def __enter__(self): return self
            def __exit__(self, *_args): return None
            def read(self, _limit): return self.data

        with (
            patch("ai.agent.service.urlopen", side_effect=[
                Response(b"camera restarting"),
                Response(b"\xff\xd8jpeg\xff\xd9"),
            ]),
            patch("ai.agent.service.time.sleep") as sleep,
        ):
            PiServiceManager._probe_url("http://phone:8080/shot.jpg")
        sleep.assert_called_once_with(1)

    def test_mjpeg_preflight_checks_server_root_without_opening_stream(self):
        class Response:
            status = 200
            def __enter__(self): return self
            def __exit__(self, *_args): return None
            def read(self, _limit): return b"<"

        with patch("ai.agent.service.urlopen", return_value=Response()) as open_url:
            PiServiceManager._probe_url("http://phone:8080/video")
        request = open_url.call_args.args[0]
        self.assertEqual(request.full_url, "http://phone:8080/")


if __name__ == "__main__":
    unittest.main()
