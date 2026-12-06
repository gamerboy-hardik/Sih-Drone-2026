import atexit
import json
import os
import time
import uuid
import threading
from datetime import datetime, timezone
from pathlib import Path

import cv2

try:
    from .detection.yolo11 import postprocess_person_detections, preprocess_image
    from .detection.event_builder import build_detection_event
    from .telemetry.outbox import TelemetryOutbox
    from .telemetry.reporter import TelemetryReporter
    from .transport.outbox import Outbox
    from .transport.worker import DeliveryWorker
    from .vehicle.provider import create_vehicle_provider
    from .camera_source import RecoveringCapture, CaptureUnavailable
except ImportError:  # Supports direct execution: python ai/person_detection.py
    from detection.yolo11 import postprocess_person_detections, preprocess_image
    from detection.event_builder import build_detection_event
    from telemetry.outbox import TelemetryOutbox
    from telemetry.reporter import TelemetryReporter
    from transport.outbox import Outbox
    from transport.worker import DeliveryWorker
    from vehicle.provider import create_vehicle_provider
    from camera_source import RecoveringCapture, CaptureUnavailable


BASE_DIR = Path(__file__).resolve().parent.parent
MODEL_PATH = str(BASE_DIR / "models" / "yolo11n.onnx")
LOG_FILE = str(BASE_DIR / "logs" / "detections.jsonl")
EVIDENCE_DIR = str(BASE_DIR / "logs" / "evidence")
OUTBOX_FILE = str(BASE_DIR / "logs" / "outbox.sqlite3")

INPUT_SIZE = 640
CONFIDENCE_THRESHOLD = 0.40
NMS_THRESHOLD = 0.45
PERSON_CLASS = 0
SAVE_INTERVAL = 2.0
SNAPSHOT_SAVE_INTERVAL = 15.0
TRUE_VALUES = {"1", "true", "yes", "on"}


def environment_flag(name, default=False, environ=None):
    source = os.environ if environ is None else environ
    value = source.get(name)
    if value is None:
        return default
    return value.strip().lower() in TRUE_VALUES


def preview_enabled(environ=None):
    """Keep manual preview by default, but headless always takes precedence."""
    environ = os.environ if environ is None else environ
    if environment_flag("DISASTER_HEADLESS", environ=environ):
        return False
    return environment_flag("DISASTER_PREVIEW", default=True, environ=environ)


def detection_save_interval(camera_source, environ=None):
    """Keep snapshot-phone demos from writing duplicate evidence every frame."""
    environ = os.environ if environ is None else environ
    is_snapshot_source = camera_source.lower().split("?", 1)[0].endswith(("/shot.jpg", "/photo.jpg"))
    default_value = SNAPSHOT_SAVE_INTERVAL if is_snapshot_source else SAVE_INTERVAL
    value = float(environ.get("DISASTER_DETECTION_SAVE_INTERVAL_SECONDS", str(default_value)))
    if not 1.0 <= value <= 3600.0:
        raise ValueError("DISASTER_DETECTION_SAVE_INTERVAL_SECONDS must be between 1 and 3600")
    return value


def annotate_detections(cv2_module, frame, detections):
    """Draw evidence annotations without creating or interacting with a GUI window."""
    for detection in detections:
        x = detection["bbox"]["x"]
        y = detection["bbox"]["y"]
        width = detection["bbox"]["width"]
        height = detection["bbox"]["height"]
        confidence = detection["confidence"]
        cv2_module.rectangle(frame, (x, y), (x + width, y + height), (0, 255, 0), 2)
        cv2_module.putText(
            frame,
            f"Person {confidence:.2f}",
            (x, max(y - 10, 20)),
            cv2_module.FONT_HERSHEY_SIMPLEX,
            0.6,
            (0, 255, 0),
            2,
        )


def show_preview(cv2_module, frame, person_count):
    """Render the optional interactive preview. Never call this in headless mode."""
    cv2_module.putText(
        frame,
        f"People detected: {person_count}",
        (20, 40),
        cv2_module.FONT_HERSHEY_SIMPLEX,
        1,
        (0, 255, 0),
        2,
    )
    cv2_module.imshow("Disaster Drone AI", frame)
    return cv2_module.waitKey(1) & 0xFF == ord("q")


def close_preview(cv2_module, display_preview):
    if display_preview:
        cv2_module.destroyAllWindows()


def run_detection_loop(
    camera,
    session,
    input_name,
    outbox,
    vehicle_provider,
    backend_url,
    camera_source,
    *,
    cv2_module=cv2,
    display_preview=False,
    log_file=LOG_FILE,
    evidence_dir=EVIDENCE_DIR,
    state_max_age_seconds=10.0,
    save_interval_seconds=SAVE_INTERVAL,
):
    """Run inference and durable delivery; display_preview controls GUI use only."""
    last_saved_time = 0
    os.makedirs(evidence_dir, exist_ok=True)

    while True:
        read_ok, frame = camera.read()
        if not read_ok:
            detail = getattr(camera, "last_error", "")
            print(f"ERROR: Could not read frame{f': {detail}' if detail else ''}")
            raise CaptureUnavailable("camera recovery exhausted")

        original_height, original_width = frame.shape[:2]
        image = preprocess_image(frame, INPUT_SIZE)
        output = session.run(None, {input_name: image})[0]
        detections = postprocess_person_detections(
            output,
            original_width,
            original_height,
            INPUT_SIZE,
            CONFIDENCE_THRESHOLD,
            NMS_THRESHOLD,
            PERSON_CLASS,
        )
        person_count = len(detections)
        annotate_detections(cv2_module, frame, detections)

        current_time = time.time()
        if person_count > 0 and current_time - last_saved_time >= save_interval_seconds:
            timestamp = datetime.now(timezone.utc).isoformat()
            detection_id = str(uuid.uuid4())
            image_filename = f"{detection_id}.jpg"
            image_path = os.path.join(evidence_dir, image_filename)

            try:
                if not cv2_module.imwrite(image_path, frame):
                    raise OSError("JPEG encoder returned failure")
                content = Path(image_path).read_bytes()
                if not content.startswith(b"\xff\xd8") or not content.endswith(b"\xff\xd9"):
                    raise OSError("JPEG file is incomplete")
            except (OSError, cv2.error):
                print("[EVIDENCE] JPEG save failed; event was not queued")
                last_saved_time = current_time
                continue
            event = build_detection_event(
                detection_id=detection_id,
                timestamp=timestamp,
                camera=camera_source,
                detections=detections,
                evidence_image=image_filename,
                vehicle_state=vehicle_provider.snapshot(),
                state_max_age_seconds=state_max_age_seconds,
            )
            with open(log_file, "a", encoding="utf-8") as log:
                log.write(json.dumps(event) + "\n")
            outbox.enqueue(event, evidence_path=image_path)

            print(f"[DETECTION] {person_count} person(s) -> {image_filename}")
            last_saved_time = current_time

        if display_preview and show_preview(cv2_module, frame, person_count):
            break


def main():
    import onnxruntime as ort

    camera_source = os.environ.get("CAMERA_DEVICE") or "/dev/video0"
    backend_url = os.environ.get("BACKEND_URL", "http://localhost:3000/api/detections")
    state_max_age_seconds = float(os.environ.get("VEHICLE_STATE_MAX_AGE_SECONDS", "10"))
    telemetry_interval_seconds = float(os.environ.get("TELEMETRY_INTERVAL_SECONDS", "5"))
    snapshot_interval_seconds = float(os.environ.get("DISASTER_SNAPSHOT_INTERVAL_SECONDS", "1"))
    save_interval_seconds = detection_save_interval(camera_source)
    display_preview = preview_enabled()

    os.makedirs(EVIDENCE_DIR, exist_ok=True)
    outbox = Outbox(OUTBOX_FILE)
    session = ort.InferenceSession(MODEL_PATH, providers=["CPUExecutionProvider"])
    input_name = session.get_inputs()[0].name
    print("YOLO model loaded")

    delivery_stop = threading.Event()
    delivery_thread = None
    if not environment_flag("DISASTER_EXTERNAL_DELIVERY"):
        delivery_thread = threading.Thread(
            target=DeliveryWorker(outbox, backend_url).run,
            args=(delivery_stop,), name="outbox-delivery", daemon=True,
        )
        delivery_thread.start()

    camera = RecoveringCapture(cv2, camera_source, snapshot_interval_seconds=snapshot_interval_seconds)
    if not camera.isOpened():
        print("ERROR: Could not open Hawkeye camera")
        return 1

    print("Camera configured; waiting for a decoded frame.")
    print("Detection logging enabled.")
    print("Preview enabled. Press Q to quit." if display_preview else "Headless mode enabled; preview disabled.")

    vehicle_provider = create_vehicle_provider()
    vehicle_provider.start()
    telemetry_reporter = None
    if vehicle_provider.vehicle_source != "unavailable":
        telemetry_reporter = TelemetryReporter(
            vehicle_provider,
            TelemetryOutbox(OUTBOX_FILE),
            backend_url,
            interval_seconds=telemetry_interval_seconds,
            state_max_age_seconds=state_max_age_seconds,
        )
        telemetry_reporter.start()

    def stop_vehicle_services():
        delivery_stop.set()
        if delivery_thread is not None:
            delivery_thread.join(timeout=1)
        if telemetry_reporter is not None:
            telemetry_reporter.stop()
        vehicle_provider.stop()

    atexit.register(stop_vehicle_services)
    try:
        run_detection_loop(
            camera,
            session,
            input_name,
            outbox,
            vehicle_provider,
            backend_url,
            camera_source,
            display_preview=display_preview,
            state_max_age_seconds=state_max_age_seconds,
            save_interval_seconds=save_interval_seconds,
        )
    except CaptureUnavailable:
        return 2
    finally:
        camera.release()
        close_preview(cv2, display_preview)
        stop_vehicle_services()
        atexit.unregister(stop_vehicle_services)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
