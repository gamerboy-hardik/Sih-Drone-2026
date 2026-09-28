# Implementation Status

Status is based on files restored on 2026-09-27 and the supplied project handoff. “Existing” means source or artifacts are present now; it does not imply current verification.

| Component | Existing | Implemented | Tested PC | Tested Pi | Real Hardware | Simulated | Next Action |
|---|---|---|---|---|---|---|---|
| Hawkeye RGB capture | Yes | Proof of concept | No | Historical only | Historical only | No | Add device discovery and hardware-marked tests |
| YOLO11n ONNX inference | Yes | Proven script + reusable pre/post-processing | Synthetic regression tests | Historical only | Historical Hawkeye input | No | Re-test complete ONNX session on Pi after storage recovery |
| Person post-processing/NMS | Yes | Reusable module preserving original math | Yes, deterministic synthetic outputs | Historical only | Historical only | No | Add Pi performance/real-frame verification |
| Evidence JPEG capture | Yes | Proof of concept | No | Historical only | Historical only | No | Make writes atomic and retain event/evidence linkage |
| Evidence transfer | Yes | Multipart PUT with independent SQLite retry state and SHA-256 idempotency | Yes, unit and live PostgreSQL pipeline | No | No | Synthetic JPEG fixtures only | Verify with one real Hawkeye detection on Pi |
| Detection JSONL log | Yes | Proof of concept | 31 restored events validated | Historical only | Historical only | No | Integrate atomic persistence into capture loop |
| Offline retry queue | Yes | SQLite outbox + HTTP worker | Yes, including live recovery lifecycle | No | No | No | Add process-crash durability stress tests |
| Express health endpoint | Yes | App factory + repository health | Yes with memory and PostgreSQL | Historical prototype only | N/A | N/A | Keep in regression suite |
| Detection ingestion API | Yes | Validated and idempotent | Yes with memory and PostgreSQL | Historical prototype only | N/A | N/A | Add authentication before remote deployment |
| Missions API | No | No | No | No | No | No | Implement after database repository layer |
| Telemetry API | No | No | No | No | No | No | Build endpoints after this milestone; database storage is tested |
| Telemetry database storage | Yes | Schema | Yes, insert/retrieve integration test | No | No | Simulated test fixture only | Add repository/API layer later |
| PostgreSQL | Yes | Repository + applied initial migration | Yes, PostgreSQL 17.5 container | No | No | No | Add migration version tracking before schema changes |
| PostGIS | Yes | Geography schema and GiST indexes | Yes, PostGIS 3.5.2 spatial insert/query | No | No | Synthetic coordinates only | Add spatial query use cases later |
| pgvector | No | Planned only | No | No | No | No | Defer until a demonstrated semantic-search use case |
| PC simulator | No | No | No | No | No | No | Add deterministic event/telemetry simulator |
| Next.js dashboard | No | No | No | No | No | No | Build after API/database contracts stabilize |
| NEO-M8N GPS | No | Interface planned | No | No | No | No | Keep coordinates nullable; add adapter abstraction |
| Pixhawk/PX4/MAVLink | No | Planned only | No | No | No | No | Start with SITL only after milestone one |
| Thermal camera/fusion | No | Planned only | No | No | No | No | Define interfaces only when hardware is selected |
| Autonomous navigation | No | Planned only | No | No | No | No | Defer until perception/data pipeline is reliable |
| Report generation | No | Planned only | No | No | No | No | Defer until incident and mission data are stable |
| SD-card reliability | Suspect | N/A | N/A | Failed checks | Real card showed I/O errors | N/A | Offline repair, then replace with known-good media |

## Restored artifacts

- `ai/person_detection.py`: monolithic proven-path implementation.
- `camera_test.py`: direct `/dev/video0` V4L2 test.
- `models/yolo11n.onnx`: 10,930,182-byte restored model. SHA-256 recorded locally as `634279b40c07c6391472c51ad45b81ebc48706a9a1fe72dd3396322acd0c053b`; compare it with a trusted backup/source before deployment.
- `logs/detections.jsonl`: restored detection events.
- `logs/evidence/`: restored evidence JPEGs.
- `backend/server.js`: minimal Express health and ingestion endpoints.

No present file is evidence of a successful test on the freshly reflashed Pi.

## Evidence-transfer verification — 2026-09-28

- Backend unit tests: **11 passed, 0 failed, 0 skipped**.
- Python tests with live database URL: **26 passed, 0 failed, 0 skipped**.
- Existing PostgreSQL/PostGIS integration tests: **8 passed, 0 failed, 0 skipped**.
- Verified successful multipart upload and existing evidence GET route, matching duplicate retry, conflicting duplicate rejection, path traversal rejection, MIME and JPEG-content validation, upload size limit, missing local evidence retention/backoff, automatic legacy-outbox schema migration, and the live SQLite → Express → PostgreSQL + evidence-directory lifecycle.
- Backend dependency audit: **0 vulnerabilities**.
- Restored runtime artifacts remained unchanged: **31 detection events and 31 evidence JPGs**.
- No Raspberry Pi or real camera was exercised during this PC verification.

## Perception-to-database milestone verification — 2026-09-27

- Python tests: **21 passed, 0 failed, 0 skipped**. This includes 9 deterministic YOLO preprocessing/post-processing tests, event validation, SQLite outbox/backoff tests, HTTP delivery tests, and one live cross-process outbox-to-PostgreSQL lifecycle test.
- Backend unit tests: **4 passed, 0 failed, 0 skipped**.
- PostgreSQL/PostGIS integration tests: **8 passed, 0 failed, 0 skipped** against the real Compose service.
- Database versions tested: PostgreSQL 17.5 and PostGIS 3.5.2.
- Live lifecycle proved: offline HTTP failure → event retained → exponential backoff → Express recovery → PostgreSQL detection/object persistence → 2xx acknowledgement → SQLite delivered marker.
- Duplicate lifecycle proved: the same `detection_id` was delivered again from a second temporary outbox; PostgreSQL retained exactly one detection row.
- Database coverage proved: connectivity, extension availability, mission insertion, detection/object insertion and retrieval, nullable GPS, SRID 4326 geography, idempotency, telemetry insert/retrieve, and rollback on an invalid object confidence.
- Restored artifact audit after testing: **31 valid unique events, 31 matching evidence images, 0 missing evidence**. Tests used temporary files and reserved future-dated IDs and cleaned their database rows.
- No Raspberry Pi, Hawkeye, GPS hardware, flight controller, or other real hardware was exercised in this milestone.

