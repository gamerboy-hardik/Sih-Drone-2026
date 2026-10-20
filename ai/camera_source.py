"""Camera capture selection while preserving the existing CAMERA_DEVICE contract."""

from __future__ import annotations

from urllib.parse import urlsplit
from urllib.request import urlopen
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
        sleeper=time.sleep,
    ):
        self.cv2 = cv2_module
        self.source = source
        self.opener = opener
        self.timeout_seconds = timeout_seconds
        self.attempts = attempts
        self.retry_delay_seconds = retry_delay_seconds
        self.sleeper = sleeper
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
                with self.opener(self.source, timeout=self.timeout_seconds) as response:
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
            except (OSError, ValueError) as error:
                self.last_error = str(error)
                self.failure_kind = "source_unavailable" if isinstance(error, OSError) else "temporary_frame_failure"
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
                 factory=None, report=print):
        if not 1 <= attempts <= 20:
            raise ValueError("capture attempts must be between 1 and 20")
        self.cv2 = cv2_module
        self.source = source
        self.attempts = attempts
        self.sleeper = sleeper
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
            return SnapshotCapture(self.cv2, self.source, attempts=1)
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
                self._state(getattr(self.capture, "failure_kind", None) or "temporary_frame_failure")
            except (OSError, ValueError, self.cv2.error):
                self._state("source_unavailable")
            finally:
                if self.state != "running" and self.capture is not None:
                    self.capture.release()
                    self.capture = None
            if attempt + 1 < self.attempts:
                self._state("recovering")
                self.sleeper(min(2 ** attempt, 8))
        self.last_error = "capture recovery budget exhausted"
        self._state("permanently_failed")
        return False, None

    def release(self):
        self.closed = True
        if self.capture is not None:
            self.capture.release()
            self.capture = None
