"""Pure preprocessing and postprocessing for the restored YOLO11n ONNX model.

The operations intentionally mirror the original ``person_detection.py`` math:
direct 640x640 resize (no letterboxing), class-score argmax, COCO person class 0,
integer xywh conversion, and OpenCV NMSBoxes.
"""

from __future__ import annotations

import cv2
import numpy as np


def preprocess_image(frame: np.ndarray, input_size: int = 640) -> np.ndarray:
    image = cv2.resize(frame, (input_size, input_size))
    image = cv2.cvtColor(image, cv2.COLOR_BGR2RGB)
    image = image.astype(np.float32) / 255.0
    image = np.transpose(image, (2, 0, 1))
    return np.expand_dims(image, axis=0)


def parse_yolo11_output(output: np.ndarray) -> np.ndarray:
    """Convert model output [1, 84, anchors] to [anchors, 84]."""
    return output[0].transpose(1, 0)


def scale_bbox(
    xywh: np.ndarray,
    original_width: int,
    original_height: int,
    input_size: int = 640,
) -> list[int]:
    x, y, width, height = xywh
    x_scale = original_width / input_size
    y_scale = original_height / input_size
    x1 = int((x - width / 2) * x_scale)
    y1 = int((y - height / 2) * y_scale)
    x2 = int((x + width / 2) * x_scale)
    y2 = int((y + height / 2) * y_scale)

    # Clip model predictions to the real image boundary.
    x1 = max(0, min(x1, original_width - 1))
    y1 = max(0, min(y1, original_height - 1))
    x2 = max(x1 + 1, min(x2, original_width))
    y2 = max(y1 + 1, min(y2, original_height))

    return [x1, y1, x2 - x1, y2 - y1]


def person_candidates(
    output: np.ndarray,
    original_width: int,
    original_height: int,
    input_size: int = 640,
    confidence_threshold: float = 0.40,
    person_class: int = 0,
) -> tuple[list[list[int]], list[float]]:
    boxes: list[list[int]] = []
    scores: list[float] = []
    for prediction in parse_yolo11_output(output):
        class_scores = prediction[4:]
        class_id = int(np.argmax(class_scores))
        confidence = float(class_scores[class_id])
        if class_id != person_class or confidence < confidence_threshold:
            continue
        boxes.append(scale_bbox(prediction[:4], original_width, original_height, input_size))
        scores.append(confidence)
    return boxes, scores


def nms_indices(
    boxes: list[list[int]],
    scores: list[float],
    confidence_threshold: float = 0.40,
    nms_threshold: float = 0.45,
) -> list[int]:
    indices = cv2.dnn.NMSBoxes(boxes, scores, confidence_threshold, nms_threshold)
    if len(indices) == 0:
        return []
    return [int(index) for index in np.asarray(indices).flatten()]


def postprocess_person_detections(
    output: np.ndarray,
    original_width: int,
    original_height: int,
    input_size: int = 640,
    confidence_threshold: float = 0.40,
    nms_threshold: float = 0.45,
    person_class: int = 0,
) -> list[dict]:
    boxes, scores = person_candidates(
        output,
        original_width,
        original_height,
        input_size,
        confidence_threshold,
        person_class,
    )
    return [
        {
            "type": "person",
            "confidence": round(scores[index], 4),
            "bbox": dict(zip(("x", "y", "width", "height"), boxes[index])),
        }
        for index in nms_indices(boxes, scores, confidence_threshold, nms_threshold)
    ]

