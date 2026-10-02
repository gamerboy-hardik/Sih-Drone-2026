import cv2
import onnxruntime as ort
import atexit
import json
import os
import time
from datetime import datetime, timezone
from pathlib import Path

try:
    from .detection.yolo11 import postprocess_person_detections, preprocess_image
    from .detection.event_builder import build_detection_event
    from .telemetry.outbox import TelemetryOutbox
    from .telemetry.reporter import TelemetryReporter
    from .transport.http_delivery import deliver_evidence_pending, deliver_pending
    from .transport.outbox import Outbox
    from .vehicle.provider import create_vehicle_provider
except ImportError:  # Supports direct execution: python ai/person_detection.py
    from detection.yolo11 import postprocess_person_detections, preprocess_image
    from detection.event_builder import build_detection_event
    from telemetry.outbox import TelemetryOutbox
    from telemetry.reporter import TelemetryReporter
    from transport.http_delivery import deliver_evidence_pending, deliver_pending
    from transport.outbox import Outbox
    from vehicle.provider import create_vehicle_provider

# Project paths
BASE_DIR = Path(__file__).resolve().parent.parent

MODEL_PATH = str(BASE_DIR / "models" / "yolo11n.onnx")
LOG_FILE = str(BASE_DIR / "logs" / "detections.jsonl")
EVIDENCE_DIR = str(BASE_DIR / "logs" / "evidence")
OUTBOX_FILE = str(BASE_DIR / "logs" / "outbox.sqlite3")

CAMERA = os.environ.get("CAMERA_DEVICE") or "/dev/video0"
BACKEND_URL = os.environ.get("BACKEND_URL", "http://localhost:3000/api/detections")
VEHICLE_STATE_MAX_AGE_SECONDS = float(os.environ.get("VEHICLE_STATE_MAX_AGE_SECONDS", "10"))
TELEMETRY_INTERVAL_SECONDS = float(os.environ.get("TELEMETRY_INTERVAL_SECONDS", "5"))
INPUT_SIZE = 640
CONFIDENCE_THRESHOLD = 0.40
NMS_THRESHOLD = 0.45

PERSON_CLASS = 0

os.makedirs(EVIDENCE_DIR, exist_ok=True)
outbox = Outbox(OUTBOX_FILE)
# Load YOLO
session = ort.InferenceSession(
    MODEL_PATH,
    providers=["CPUExecutionProvider"]
)

input_name = session.get_inputs()[0].name

print("YOLO model loaded")

# CAMERA can be a local V4L2 device (/dev/video0) or a network stream.
if str(CAMERA).startswith(("http://", "https://", "rtsp://")):
    print(f"Starting network camera: {CAMERA}")
    camera = cv2.VideoCapture(CAMERA)
else:
    print(f"Starting local camera: {CAMERA}")
    camera = cv2.VideoCapture(CAMERA, cv2.CAP_V4L2)
    camera.set(cv2.CAP_PROP_FRAME_WIDTH, 1280)
    camera.set(cv2.CAP_PROP_FRAME_HEIGHT, 720)
    camera.set(cv2.CAP_PROP_FPS, 30)

if not camera.isOpened():
    print("ERROR: Could not open Hawkeye camera")
    exit()

print("Camera connected!")
print("Detection logging enabled.")
print("Press Q to quit.")

vehicle_provider = create_vehicle_provider()
vehicle_provider.start()
telemetry_reporter = None
if vehicle_provider.vehicle_source != "unavailable":
    telemetry_reporter = TelemetryReporter(
        vehicle_provider,
        TelemetryOutbox(OUTBOX_FILE),
        BACKEND_URL,
        interval_seconds=TELEMETRY_INTERVAL_SECONDS,
        state_max_age_seconds=VEHICLE_STATE_MAX_AGE_SECONDS,
    )
    telemetry_reporter.start()


def stop_vehicle_services():
    if telemetry_reporter is not None:
        telemetry_reporter.stop()
    vehicle_provider.stop()


atexit.register(stop_vehicle_services)

last_saved_time = 0
SAVE_INTERVAL = 2.0

while True:

    ret, frame = camera.read()

    if not ret:
        print("ERROR: Could not read frame")
        break

    original_height, original_width = frame.shape[:2]
    image = preprocess_image(frame, INPUT_SIZE)

    # YOLO inference
    output = session.run(
        None,
        {input_name: image}
    )[0]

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

    for detection in detections:
        x = detection["bbox"]["x"]
        y = detection["bbox"]["y"]
        w = detection["bbox"]["width"]
        h = detection["bbox"]["height"]
        confidence = detection["confidence"]

        # Draw box
        cv2.rectangle(
            frame,
            (x, y),
            (x + w, y + h),
            (0, 255, 0),
            2
        )

        label = (
            f"Person {confidence:.2f}"
        )

        cv2.putText(
            frame,
            label,
            (x, max(y - 10, 20)),
            cv2.FONT_HERSHEY_SIMPLEX,
            0.6,
            (0, 255, 0),
            2
        )

    # Save detection event
    current_time = time.time()

    if (
        person_count > 0
        and current_time - last_saved_time
        >= SAVE_INTERVAL
    ):

        timestamp = datetime.now(
            timezone.utc
        ).isoformat()

        detection_id = (
            datetime.now(
                timezone.utc
            ).strftime(
                "%Y%m%d_%H%M%S_%f"
            )
        )

        image_filename = (
            f"{detection_id}.jpg"
        )

        image_path = os.path.join(
            EVIDENCE_DIR,
            image_filename
        )

        # Save evidence image
        cv2.imwrite(
            image_path,
            frame
        )

        event = build_detection_event(
            detection_id=detection_id,
            timestamp=timestamp,
            camera=CAMERA,
            detections=detections,
            evidence_image=image_filename,
            vehicle_state=vehicle_provider.snapshot(),
            state_max_age_seconds=VEHICLE_STATE_MAX_AGE_SECONDS,
        )

        with open(
            LOG_FILE,
            "a"
        ) as log:

            log.write(
                json.dumps(event)
                + "\n"
            )
        outbox.enqueue(event, evidence_path=image_path)
        delivery = deliver_pending(outbox, BACKEND_URL)
        evidence_delivery = deliver_evidence_pending(outbox, BACKEND_URL)
        if delivery.delivered:
            print(f"[API] Delivered {delivery.delivered} queued detection(s)")
        if delivery.failed:
            print(f"[API] {delivery.failed} detection(s) remain queued for retry")
        if evidence_delivery.delivered:
            print(f"[API] Delivered {evidence_delivery.delivered} evidence image(s)")
        if evidence_delivery.failed:
            print(f"[API] {evidence_delivery.failed} evidence image(s) remain queued for retry")
        if evidence_delivery.quarantined:
            print(f"[API] {evidence_delivery.quarantined} invalid evidence image(s) quarantined; metadata remains delivered")
        print(
            f"[DETECTION] "
            f"{person_count} person(s) "
            f"→ {image_filename}"
        )

        last_saved_time = current_time

    # Display count
    cv2.putText(
        frame,
        f"People detected: {person_count}",
        (20, 40),
        cv2.FONT_HERSHEY_SIMPLEX,
        1,
        (0, 255, 0),
        2
    )

    cv2.imshow(
        "Disaster Drone AI",
        frame
    )

    if cv2.waitKey(1) & 0xFF == ord("q"):
        break

camera.release()
cv2.destroyAllWindows()
stop_vehicle_services()
