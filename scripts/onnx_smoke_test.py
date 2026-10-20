"""Read-only ONNX inference smoke test for a supplied image."""

from pathlib import Path
import sys

import cv2
import onnxruntime as ort

PROJECT_ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(PROJECT_ROOT))

from ai.detection.yolo11 import postprocess_person_detections, preprocess_image


def main() -> int:
    if len(sys.argv) != 2:
        raise SystemExit("usage: onnx_smoke_test.py IMAGE")
    frame = cv2.imread(sys.argv[1])
    if frame is None:
        raise RuntimeError("image could not be decoded")
    session = ort.InferenceSession(
        str(PROJECT_ROOT / "models" / "yolo11n.onnx"),
        providers=["CPUExecutionProvider"],
    )
    output = session.run(
        None,
        {session.get_inputs()[0].name: preprocess_image(frame, 640)},
    )[0]
    detections = postprocess_person_detections(output, frame.shape[1], frame.shape[0])
    confidence = max((item["confidence"] for item in detections), default=0.0)
    print("MODEL_PROVIDER=CPUExecutionProvider")
    print(f"MODEL_OUTPUT_SHAPE={output.shape}")
    print(f"MODEL_PERSON_DETECTIONS={len(detections)}")
    print(f"MODEL_MAX_CONFIDENCE={confidence}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
