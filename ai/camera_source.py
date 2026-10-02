"""Camera capture selection while preserving the existing CAMERA_DEVICE contract."""

from __future__ import annotations


def open_capture(cv2_module, source: str):
    """Use V4L2 for Linux device nodes and OpenCV's normal URL backend otherwise."""
    if source.startswith("/dev/video"):
        return cv2_module.VideoCapture(source, cv2_module.CAP_V4L2)
    return cv2_module.VideoCapture(source)
