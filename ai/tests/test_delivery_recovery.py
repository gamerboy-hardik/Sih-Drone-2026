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
        for host in ("192.168.1.9", "10.10.10.1"):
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
        handler_class = create_handler(manager, "synthetic-test-token-abcdefghijklmnopqrstuvwxyz")
        handler = object.__new__(handler_class)
        handler._send = Mock()
        handler.path = "/v1/health"
        handler.headers = {}
        handler.do_GET()
        handler._send.assert_called_with(401, {"error": "authorization_required"})
        manager.status.assert_not_called()
        handler.do_POST()
        manager.start.assert_not_called()
        handler.headers = {"Authorization": "Bearer synthetic-test-token-abcdefghijklmnopqrstuvwxyz"}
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

    def test_unattended_background_worker_recovers_after_simulated_backend_outage(self):
        from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
        import threading
        import time

        received_metadata = []
        received_evidence = []
        server_healthy = False
        server_lock = threading.Lock()

        class MockBackendHandler(BaseHTTPRequestHandler):
            def log_message(self, format, *args):
                pass

            def do_POST(self):
                with server_lock:
                    healthy = server_healthy
                if not healthy:
                    self.send_response(503)
                    self.send_header("Content-Type", "application/json")
                    self.end_headers()
                    self.wfile.write(b'{"error": "service_unavailable"}')
                    return
                length = int(self.headers.get("Content-Length", 0))
                body = self.rfile.read(length)
                received_metadata.append(json.loads(body.decode("utf-8")))
                self.send_response(201)
                self.send_header("Content-Type", "application/json")
                self.end_headers()
                self.wfile.write(b'{"status": "created"}')

            def do_PUT(self):
                with server_lock:
                    healthy = server_healthy
                if not healthy:
                    self.send_response(503)
                    self.send_header("Content-Type", "application/json")
                    self.end_headers()
                    self.wfile.write(b'{"error": "service_unavailable"}')
                    return
                length = int(self.headers.get("Content-Length", 0))
                body = self.rfile.read(length)
                received_evidence.append((self.path, body, self.headers.get("X-Evidence-SHA256")))
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.end_headers()
                self.wfile.write(b'{"status": "ok"}')

        server = ThreadingHTTPServer(("127.0.0.1", 0), MockBackendHandler)
        server_port = server.server_port
        server_thread = threading.Thread(target=server.serve_forever, daemon=True)
        server_thread.start()

        try:
            with tempfile.TemporaryDirectory() as directory:
                root = Path(directory)
                outbox_path = root / "unattended_outbox.sqlite3"
                outbox = Outbox(outbox_path)
                image_path = root / "unattended_evidence.jpg"
                image_bytes = b"\xff\xd8fixture-evidence-payload\xff\xd9"
                image_path.write_bytes(image_bytes)

                backend_url = f"http://127.0.0.1:{server_port}/api/detections"
                event = {
                    "detection_id": "unattended-auto-test-1",
                    "timestamp": datetime.now(timezone.utc).isoformat(),
                    "evidence_image": image_path.name,
                }
                # 1. Enqueue event into isolated SQLite outbox
                self.assertTrue(outbox.enqueue(event, image_path))
                self.assertFalse(outbox.enqueue(event, image_path))

                # 2. Worker configured with interval=1 for fast autonomous looping
                worker = DeliveryWorker(outbox, backend_url, interval=1)
                stop_event = threading.Event()
                worker_thread = threading.Thread(target=worker.run, args=(stop_event,), daemon=True)

                # 3. Start autonomous background loop while server is FAILING (503)
                worker_thread.start()

                # 4. Wait until the worker attempts delivery and encounters 503
                deadline = time.time() + 5.0
                initial_failure_observed = False
                while time.time() < deadline:
                    st = outbox.state("unattended-auto-test-1")
                    if st and st.attempts >= 1:
                        initial_failure_observed = True
                        break
                    time.sleep(0.05)

                self.assertTrue(initial_failure_observed, "Worker must attempt delivery and record initial failure")
                st = outbox.state("unattended-auto-test-1")
                self.assertIsNone(st.delivered_at, "Must not be delivered during 503 outage")
                self.assertEqual(st.evidence_status, "pending")
                self.assertIsNone(st.evidence_delivered_at)
                self.assertIn("503", str(st.last_error))
                self.assertEqual(len(received_metadata), 0, "No successful metadata received during outage")
                self.assertEqual(len(received_evidence), 0, "No evidence sent before metadata delivery")

                # 5. Restore backend to healthy WITHOUT calling any manual sender!
                with server_lock:
                    server_healthy = True

                # 6. Wait for the background worker loop to autonomously retry and drain the queue
                recovery_deadline = time.time() + 10.0
                drained = False
                while time.time() < recovery_deadline:
                    st = outbox.state("unattended-auto-test-1")
                    if st and st.delivered_at is not None and st.evidence_delivered_at is not None:
                        drained = True
                        break
                    time.sleep(0.1)

                self.assertTrue(drained, "Background worker must autonomously drain metadata and evidence upon recovery")

                # 7. Stop worker loop
                stop_event.set()
                worker_thread.join(timeout=3.0)

                # 8. Assert complete delivery, zero pending, zero quarantined
                final_state = outbox.state("unattended-auto-test-1")
                self.assertIsNotNone(final_state.delivered_at)
                self.assertIsNotNone(final_state.evidence_delivered_at)
                self.assertEqual(final_state.evidence_status, "delivered")
                self.assertEqual(outbox.pending(), [])
                self.assertEqual(outbox.pending_evidence(), [])
                self.assertEqual(len(received_metadata), 1)
                self.assertEqual(received_metadata[0]["detection_id"], "unattended-auto-test-1")
                self.assertEqual(len(received_evidence), 1)
                self.assertIn("unattended_evidence.jpg", received_evidence[0][0])
        finally:
            server.shutdown()
            server.server_close()
            server_thread.join(timeout=2.0)
