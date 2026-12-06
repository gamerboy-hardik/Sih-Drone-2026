"""Camera capture selection while preserving the existing CAMERA_DEVICE contract."""

from __future__ import annotations

from urllib.parse import urlsplit
from urllib.request import Request, urlopen
import time

import numpy as np


MAX_SNAPSHOT_BYTES = 10 * 1024 * 1024


class SnapshotCapture:
    """OpenCV-compatible capture that polls a finite JPEG snapshot endpoint."""

    def __init__(
        self,
        cv2_module,
        source: str,
        *,
        opener=urlopen,
        timeout_seconds: float = 5.0,
        attempts: int = 15,
        retry_delay_seconds: float = 1.0,
        min_interval_seconds: float = 1.0,
        sleeper=time.sleep,
        clock=time.monotonic,
    ):
        self.cv2 = cv2_module
        self.source = source
        self.opener = opener
        self.timeout_seconds = timeout_seconds
        self.attempts = attempts
        self.retry_delay_seconds = retry_delay_seconds
        if not 0.5 <= min_interval_seconds <= 5.0:
            raise ValueError("snapshot interval must be between 0.5 and 5 seconds")
        self.min_interval_seconds = min_interval_seconds
        self.sleeper = sleeper
        self.clock = clock
        self.last_request_started_at = None
        self.closed = False
        self.last_error = ""
        self.failure_kind = None

    def isOpened(self):  # noqa: N802 - mirrors cv2.VideoCapture
        return not self.closed

    def read(self):
        if self.closed:
            return False, None
        for attempt in range(self.attempts):
            try:
                # A snapshot endpoint is deliberately rate-limited. Inference can
                # finish faster than the phone can safely serve a new JPEG; keeping
                # this synchronous also guarantees one in-flight camera request.
                if self.last_request_started_at is not None:
                    remaining = self.min_interval_seconds - (self.clock() - self.last_request_started_at)
                    if remaining > 0:
                        self.sleeper(remaining)
                self.last_request_started_at = self.clock()
                # A snapshot is a finite, one-frame HTTP response.  Do not retain
                # an MJPEG/video client or a cached browser-style response between
                # reads: every call deliberately asks the camera for a fresh JPEG.
                request = Request(self.source, headers={
                    "Accept": "image/jpeg",
                    "Cache-Control": "no-cache",
                    "Pragma": "no-cache",
                    "Connection": "close",
                })
                with self.opener(request, timeout=self.timeout_seconds) as response:
                    encoded = response.read(MAX_SNAPSHOT_BYTES + 1)
                if not encoded:
                    raise ValueError("camera returned an empty snapshot")
                if len(encoded) > MAX_SNAPSHOT_BYTES:
                    raise ValueError("camera snapshot exceeds the size limit")
                if not encoded.startswith(b"\xff\xd8") or not encoded.endswith(b"\xff\xd9"):
                    raise ValueError("camera returned an invalid JPEG snapshot")
                frame = self.cv2.imdecode(np.frombuffer(encoded, dtype=np.uint8), self.cv2.IMREAD_COLOR)
                if frame is None:
                    raise ValueError("OpenCV could not decode the camera snapshot")
                self.last_error = ""
                self.failure_kind = None
                return True, frame
            # Some unit-test camera facades intentionally expose only imdecode;
            # production OpenCV supplies ``error``.  Keep both interfaces valid.
            except (OSError, ValueError, getattr(self.cv2, "error", RuntimeError)) as error:
                self.last_error = str(error)
                self.failure_kind = "source_unavailable" if isinstance(error, OSError) else "temporary_frame_failure"
                # The retry backoff below already spaces failed requests. Reset the
                # successful-read limiter so a retry does not sleep twice.
                self.last_request_started_at = None
                if attempt + 1 < self.attempts:
                    self.sleeper(self.retry_delay_seconds)
        return False, None

    def release(self):
        self.closed = True


def _is_snapshot_url(source: str) -> bool:
    if not source.startswith(("http://", "https://")):
        return False
    return urlsplit(source).path.lower().endswith(("/shot.jpg", "/photo.jpg"))


def open_capture(cv2_module, source: str, *, opener=urlopen):
    """Use V4L2 for Linux device nodes and OpenCV's normal URL backend otherwise."""
    if source.startswith("/dev/video"):
        return cv2_module.VideoCapture(source, cv2_module.CAP_V4L2)
    if _is_snapshot_url(source):
        return SnapshotCapture(cv2_module, source, opener=opener)
    return cv2_module.VideoCapture(source)


class CaptureUnavailable(RuntimeError):
    """The bounded recovery budget was exhausted."""


class RecoveringCapture:
    """Single-client capture with finite I/O and a consecutive-failure budget.

    Construction never contacts the source. Only decoded frames establish health.
    State messages deliberately contain no camera URL or exception text (secrets).
    """

    def __init__(self, cv2_module, source, *, attempts=6, sleeper=time.sleep,
                 snapshot_interval_seconds=1.0,
                 factory=None, report=print):
        if not 1 <= attempts <= 20:
            raise ValueError("capture attempts must be between 1 and 20")
        self.cv2 = cv2_module
        self.source = source
        self.attempts = attempts
        self.sleeper = sleeper
        self.snapshot_interval_seconds = snapshot_interval_seconds
        self.factory = factory or self._open
        self.report = report
        self.capture = None
        self.closed = False
        self.state = None
        self.last_error = ""
        self._state("source_unavailable")

    def _state(self, value):
        if value != self.state:
            self.state = value
            self.report(f"[CAMERA] {value}")

    def _open(self):
        if _is_snapshot_url(self.source):
            return SnapshotCapture(
                self.cv2, self.source, attempts=1,
                min_interval_seconds=self.snapshot_interval_seconds,
            )
        if self.source.startswith(("http://", "https://")):
            # FFmpeg accepts these open-only properties; never fall back to an
            # unbounded backend when the installed backend rejects them.
            return self.cv2.VideoCapture(
                self.source, self.cv2.CAP_FFMPEG,
                [self.cv2.CAP_PROP_OPEN_TIMEOUT_MSEC, 5000,
                 self.cv2.CAP_PROP_READ_TIMEOUT_MSEC, 5000],
            )
        return open_capture(self.cv2, self.source)

    def isOpened(self):
        return not self.closed

    def read(self):
        if self.closed:
            return False, None
        for attempt in range(self.attempts):
            try:
                if self.capture is None:
                    self.capture = self.factory()
                if not self.capture.isOpened():
                    self._state("source_unavailable")
                    raise OSError("source unavailable")
                ok, frame = self.capture.read()
                if ok and frame is not None:
                    self.last_error = ""
                    self._state("running")
                    return True, frame
                detail = getattr(self.capture, "last_error", "")
                if detail:
                    self.last_error = detail
                self._state(getattr(self.capture, "failure_kind", None) or "temporary_frame_failure")
            except (OSError, ValueError, self.cv2.error) as error:
                self.last_error = str(error)
                self._state("source_unavailable")
            finally:
                if self.state != "running" and self.capture is not None:
                    self.capture.release()
                    self.capture = None
            if attempt + 1 < self.attempts:
                self._state("recovering")
                self.sleeper(min(2 ** attempt, 8))
        prefix = "capture recovery budget exhausted"
        self.last_error = f"{prefix}; last camera error: {self.last_error}" if self.last_error else prefix
        self._state("permanently_failed")
        return False, None

    def release(self):
        self.closed = True
        if self.capture is not None:
            self.capture.release()
            self.capture = None
