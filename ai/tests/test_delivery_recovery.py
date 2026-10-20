"""Software fault injection only: no real backend, networking or camera."""
from datetime import datetime, timedelta, timezone
import json
from contextlib import closing
from pathlib import Path
import sqlite3
import tempfile
import unittest
from unittest.mock import Mock, patch

from ai.agent.service import build_process_specs, validate_start_request, PiServiceManager
from ai.tests.test_pi_agent import request, FakeProcess
from ai.transport.outbox import Outbox
from ai.transport.worker import DeliveryWorker, delivery_worker_lock
from ai.transport.http_delivery import deliver_pending, deliver_evidence_pending


class Response:
    status = 200
    def __enter__(self): return self
    def __exit__(self, *_): pass


class DeliveryRecoveryTests(unittest.TestCase):
    def test_normal_and_field_endpoints_offline_ack_loss_and_deduplication(self):
        for host in ("192.0.2.9", "10.10.10.1"):
            with self.subTest(host=host), tempfile.TemporaryDirectory() as directory:
                root = Path(directory)
                image = root / "event.jpg"
                image.write_bytes(b"\xff\xd8fixture\xff\xd9")
                outbox = Outbox(root / "queue.sqlite3")
                event = {"detection_id": "offline-unique-1", "evidence_image": "event.jpg"}
                self.assertTrue(outbox.enqueue(event, image))
                self.assertFalse(outbox.enqueue(event, image))
                url = f"http://{host}:3000/api/detections"
                clock = datetime.now(timezone.utc) + timedelta(seconds=1)
                records, evidence = {}, {}
                connected = False
                lose_ack = True
                def backend(req, timeout):
                    nonlocal lose_ack
                    self.assertIn(host, req.full_url)
                    if not connected: raise OSError("link unavailable")
                    if req.method == "POST":
                        data = json.loads(req.data)
                        records.setdefault(data["detection_id"], data)
                        if lose_ack:
                            lose_ack = False
                            raise OSError("accepted, acknowledgement lost")
                    else:
                        evidence.setdefault(req.full_url, req.data)
                    return Response()
                def metadata(outbox, url, **kwargs):
                    return deliver_pending(outbox, url, now=clock, **kwargs)
                def jpeg(outbox, url, **kwargs):
                    return deliver_evidence_pending(outbox, url, now=clock, **kwargs)
                worker = DeliveryWorker(outbox, url, metadata=metadata, evidence=jpeg)
                with patch("urllib.request.urlopen", side_effect=backend):
                    meta, photo = worker.cycle()
                    self.assertEqual(meta.failed, 1)
                    self.assertIsNone(photo)
                    self.assertEqual(outbox.pending(now=clock), [])
                    # Reopen SQLite to prove process-independent durable storage.
                    outbox = Outbox(root / "queue.sqlite3")
                    worker.outbox = outbox
                    connected = True
                    clock += timedelta(seconds=3)
                    self.assertEqual(worker.cycle()[0].failed, 1)
                    clock += timedelta(seconds=5)
                    meta, photo = worker.cycle()
                    self.assertEqual((meta.delivered, photo.delivered), (1, 1))
                    self.assertEqual(worker.cycle()[0].attempted, 0)
                    self.assertEqual(len(records), 1)
                    self.assertEqual(len(evidence), 1)
                    self.assertIsNotNone(outbox.state(event["detection_id"]).evidence_delivered_at)

    def test_old_outbox_migration_preserves_pending_metadata(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "old.sqlite3"
            with closing(sqlite3.connect(path)) as db:
                db.execute("CREATE TABLE outbox (detection_id TEXT PRIMARY KEY, payload TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0, next_attempt_at TEXT NOT NULL, delivered_at TEXT, last_error TEXT)")
                db.execute("INSERT INTO outbox (detection_id, payload, next_attempt_at) VALUES ('old', '{}', '2000-01-01')")
                db.commit()
            outbox = Outbox(path)
            self.assertEqual(outbox.pending()[0].detection_id, "old")
            self.assertEqual(outbox.state("old").evidence_status, "pending")
            self.assertEqual(outbox.pending_evidence(), [])

    def test_delivery_worker_survives_camera_exit_and_status_tracks_camera(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            processes = []
            def spawn(*args, **kwargs):
                p = FakeProcess()
                processes.append(p)
                return p
            manager = PiServiceManager(root, popen=spawn)
            state = manager.start(request(camera_mode="network"))
            detector, delivery = processes
            self.assertEqual(state["services"]["camera"]["state"], "source_unavailable")
            log = root / "logs/launcher/pi-ai_detector.log"
            for value in ("temporary_frame_failure", "recovering", "running"):
                with log.open("a") as handle: handle.write(f"[CAMERA] {value}\n")
                self.assertEqual(manager.status()["services"]["camera"]["state"], value)
            detector.returncode = 2
            status = manager.status()["services"]
            self.assertEqual(status["ai_detector"]["state"], "failed")
            self.assertEqual(status["camera"]["state"], "permanently_failed")
            self.assertEqual(status["evidence_pipeline"]["state"], "running")
            self.assertIsNone(delivery.poll())
            manager.stop()

    def test_field_endpoint_is_passed_without_network_reconfiguration(self):
        value = request(camera_mode="network")
        value["backend_url"] = "http://10.10.10.1:3000/api/detections"
        specs = build_process_specs(validate_start_request(value), Path("/project"))
        self.assertEqual([s.name for s in specs], ["ai_detector", "evidence_pipeline"])
        self.assertTrue(all(s.env["BACKEND_URL"] == value["backend_url"] for s in specs))
        self.assertEqual(specs[0].env["DISASTER_EXTERNAL_DELIVERY"], "1")

    def test_delivery_heartbeat_is_unknown_idle_or_stale_without_fabricated_connectivity(self):
        with tempfile.TemporaryDirectory() as directory:
            manager = PiServiceManager(Path(directory), popen=lambda *a, **k: FakeProcess())
            self.assertEqual(manager.status()["delivery"], {"state": "unknown", "heartbeat": None, "stale": True})
            manager.start(request(camera_mode="network"))
            log = manager.log_paths["evidence_pipeline"]
            stamp = datetime.now(timezone.utc).isoformat()
            with log.open("a") as handle: handle.write(f"[DELIVERY] idle heartbeat={stamp}\n")
            self.assertEqual(manager.status()["delivery"]["state"], "idle")
            self.assertFalse(manager.status()["delivery"]["stale"])
            old = (datetime.now(timezone.utc) - timedelta(seconds=61)).isoformat()
            with log.open("a") as handle: handle.write(f"[DELIVERY] online heartbeat={old}\n")
            self.assertTrue(manager.status()["delivery"]["stale"])
            manager.stop()

    def test_agent_reports_queue_counts_and_last_metadata_acknowledgement(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "logs").mkdir()
            outbox = Outbox(root / "logs" / "outbox.sqlite3")
            outbox.enqueue({"detection_id": "acknowledged"})
            outbox.mark_delivered("acknowledged")
            evidence = PiServiceManager(root)._evidence_counts()
            self.assertEqual(evidence["metadata_pending"], 0)
            self.assertIsNotNone(evidence["last_successful_detection_delivery"])

    def test_agent_authentication_still_guards_health_and_actions(self):
        from ai.agent.server import create_handler
        from unittest.mock import Mock
        manager = Mock()
        token = "synthetic-test-" + ("x" * 32)
        handler_class = create_handler(manager, token)
        handler = object.__new__(handler_class)
        handler._send = Mock()
        handler.path = "/v1/health"
        handler.headers = {}
        handler.do_GET()
        handler._send.assert_called_with(401, {"error": "authorization_required"})
        manager.status.assert_not_called()
        handler.do_POST()
        manager.start.assert_not_called()
        handler.headers = {"Authorization": "Bearer " + token}
        handler.do_GET()
        manager.status.assert_called_once()
        self.assertEqual(handler._send.call_args.args[0], 200)

    def test_worker_prioritizes_compact_telemetry_and_bounds_evidence_batch(self):
        from types import SimpleNamespace
        from unittest.mock import Mock
        summary = SimpleNamespace(failed=0, delivered=1)
        meta, jpeg = Mock(return_value=summary), Mock(return_value=summary)
        worker = DeliveryWorker(Mock(), "http://10.10.10.1:3000/api/detections",
                                metadata=meta, evidence=jpeg, telemetry_outbox=Mock())
        with patch("ai.transport.worker.deliver_telemetry_pending", return_value=summary) as telemetry:
            order = Mock()
            order.attach_mock(meta, "metadata")
            order.attach_mock(telemetry, "telemetry")
            order.attach_mock(jpeg, "jpeg")
            worker.cycle()
            self.assertEqual([call[0] for call in order.mock_calls], ["metadata", "telemetry", "jpeg"])
            self.assertEqual(jpeg.call_args.kwargs, {"limit": 1, "timeout": 5})
        with patch("ai.transport.worker.deliver_telemetry_pending", return_value=SimpleNamespace(failed=1, delivered=0)):
            jpeg.reset_mock()
            worker.cycle()
            jpeg.assert_not_called()
            self.assertEqual(worker.link_state, "offline")

    def test_retries_cap_at_five_minutes_and_worker_waits_after_cycle_errors(self):
        from unittest.mock import Mock
        with tempfile.TemporaryDirectory() as directory:
            outbox = Outbox(Path(directory) / "queue.sqlite3")
            outbox.enqueue({"detection_id": "retry-cap"})
            now = datetime.now(timezone.utc)
            for _ in range(20): outbox.mark_failed("retry-cap", "offline", now=now)
            state = outbox.state("retry-cap")
            self.assertEqual((datetime.fromisoformat(state.next_attempt_at) - now).total_seconds(), 300)
        worker = DeliveryWorker(Mock(), "http://backend/api/detections")
        worker.cycle = Mock(side_effect=OSError("software injected storage failure"))
        stop = Mock()
        stop.is_set.side_effect = [False, True]
        worker.run(stop)
        stop.wait.assert_called_once_with(5)

    def test_only_one_delivery_worker_can_own_an_outbox(self):
        with tempfile.TemporaryDirectory() as directory:
            outbox = Outbox(Path(directory) / "queue.sqlite3")
            worker = DeliveryWorker(outbox, "http://backend/api/detections")
            stop = Mock()
            with delivery_worker_lock(outbox.path):
                self.assertFalse(worker.run(stop))
            stop.is_set.assert_not_called()
