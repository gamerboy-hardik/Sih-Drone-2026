"""Camera-independent bounded delivery cycles; metadata precedes JPEG evidence."""
from contextlib import contextmanager
from datetime import datetime, timezone
import logging
import os
from pathlib import Path
import threading

from .http_delivery import deliver_pending, deliver_evidence_pending
try:
    from ..telemetry.delivery import deliver_telemetry_pending
except ImportError:  # Direct execution of ai/person_detection.py
    from telemetry.delivery import deliver_telemetry_pending

logger = logging.getLogger(__name__)


class DeliveryWorkerAlreadyRunning(RuntimeError):
    """Another process owns delivery for this durable outbox."""


@contextmanager
def delivery_worker_lock(outbox_path):
    """Hold a process-wide advisory lock without deleting durable queue data.

    The Pi agent normally owns the external worker, while manual detector runs
    may start an in-process worker. Locking guarantees only one of them can send
    a given SQLite queue at a time. The lock is released by the OS after a crash.
    """
    if not isinstance(outbox_path, (str, os.PathLike)) or not outbox_path:
        yield
        return
    lock_path = Path(f"{outbox_path}.delivery.lock")
    lock_path.parent.mkdir(parents=True, exist_ok=True)
    handle = lock_path.open("a+b")
    try:
        if os.name == "nt":
            import msvcrt
            handle.seek(0, 2)
            if handle.tell() == 0:
                handle.write(b"0")
                handle.flush()
            handle.seek(0)
            try:
                msvcrt.locking(handle.fileno(), msvcrt.LK_NBLCK, 1)
            except OSError as error:
                raise DeliveryWorkerAlreadyRunning("delivery worker already owns this outbox") from error
        else:
            import fcntl
            try:
                fcntl.flock(handle.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
            except OSError as error:
                raise DeliveryWorkerAlreadyRunning("delivery worker already owns this outbox") from error
        yield
    finally:
        try:
            if os.name == "nt":
                import msvcrt
                handle.seek(0)
                msvcrt.locking(handle.fileno(), msvcrt.LK_UNLCK, 1)
            else:
                import fcntl
                fcntl.flock(handle.fileno(), fcntl.LOCK_UN)
        except OSError:
            pass
        handle.close()


class DeliveryWorker:
    def __init__(self, outbox, backend_url, *, interval=5, metadata=deliver_pending,
                 evidence=deliver_evidence_pending, telemetry_outbox=None):
        self.outbox = outbox
        self.backend_url = backend_url
        self.interval = max(1, interval)
        self.metadata = metadata
        self.evidence = evidence
        self.telemetry_outbox = telemetry_outbox
        self.link_state = "idle"

    def cycle(self):
        metadata = self.metadata(self.outbox, self.backend_url, limit=10, timeout=2)
        # Yield to compact events when a disconnected link is detected.
        telemetry = None
        if self.telemetry_outbox is not None:
            telemetry = deliver_telemetry_pending(
                self.telemetry_outbox, self.backend_url, limit=5, timeout=2)
        evidence = None
        if not metadata.failed and not (telemetry is not None and telemetry.failed):
            evidence = self.evidence(self.outbox, self.backend_url, limit=1, timeout=5)
        failed = metadata.failed or (telemetry is not None and telemetry.failed) or (evidence is not None and evidence.failed)
        delivered = metadata.delivered or (telemetry is not None and telemetry.delivered) or (evidence is not None and evidence.delivered)
        if failed:
            self.link_state = "offline"
        elif delivered:
            self.link_state = "online"
        print(f"[DELIVERY] {self.link_state} heartbeat={datetime.now(timezone.utc).isoformat()}", flush=True)
        return metadata, evidence

    def run(self, stop=None):
        stop = stop or threading.Event()
        try:
            with delivery_worker_lock(getattr(self.outbox, "path", None)):
                while not stop.is_set():
                    try:
                        self.cycle()
                    except Exception as error:
                        logger.warning("Delivery cycle failed (%s); durable queue retained", type(error).__name__)
                    stop.wait(self.interval)
        except DeliveryWorkerAlreadyRunning:
            logger.warning("Delivery worker not started: this outbox already has an owner")
            return False
        return True
