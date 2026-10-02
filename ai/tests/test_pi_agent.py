from pathlib import Path
import subprocess
import tempfile
import unittest

from ai.agent.service import PiServiceManager, build_process_specs, validate_start_request
from ai.camera_source import open_capture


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
            self.assertEqual(probes, ["http://127.0.0.1:8080/video"])
            self.assertEqual(state["services"]["camera"]["state"], "running")
            manager.stop()

    def test_detector_process_is_always_launched_headless(self):
        config = validate_start_request(request(camera_mode="android_usb"))
        detector = build_process_specs(config, Path("/project"), python="python")[0]
        self.assertEqual(detector.name, "ai_detector")
        self.assertEqual(detector.env["DISASTER_HEADLESS"], "1")

    def test_no_camera_sitl_starts_no_pi_processes(self):
        with tempfile.TemporaryDirectory() as directory:
            manager = PiServiceManager(Path(directory), popen=lambda *_args, **_kwargs: self.fail("must not start"))
            state = manager.start(request())
            self.assertEqual(state["services"]["ai_detector"]["state"], "waiting")
            self.assertFalse(manager.processes)

    def test_network_camera_failure_is_exposed(self):
        def fail(_url): raise RuntimeError("camera offline")
        with tempfile.TemporaryDirectory() as directory:
            manager = PiServiceManager(Path(directory), probe=fail)
            with self.assertRaisesRegex(RuntimeError, "camera offline"):
                manager.start(request(camera_mode="network"))

    def test_camera_capture_keeps_v4l2_and_uses_generic_backend_for_urls(self):
        class FakeCv2:
            CAP_V4L2 = 200
            def __init__(self): self.calls = []
            def VideoCapture(self, *args): self.calls.append(args); return args
        cv2 = FakeCv2()
        open_capture(cv2, "/dev/video0")
        open_capture(cv2, "http://127.0.0.1:8080/video")
        self.assertEqual(cv2.calls, [("/dev/video0", 200), ("http://127.0.0.1:8080/video",)])


if __name__ == "__main__":
    unittest.main()
