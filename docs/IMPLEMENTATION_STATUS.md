# Implementation Status

Status is based on files restored on 2026-09-27 and the supplied project handoff. “Existing” means source or artifacts are present now; it does not imply current verification.

| Component | Existing | Implemented | Tested PC | Tested Pi | Real Hardware | Simulated | Next Action |
|---|---|---|---|---|---|---|---|
| Hawkeye RGB capture | Yes | Proof of concept | No | Historical only | Historical only | No | Add device discovery and hardware-marked tests |
| YOLO11n ONNX inference | Yes | Proven script + reusable pre/post-processing | Synthetic regression tests | Historical only | Historical Hawkeye input | No | Re-test complete ONNX session on Pi after storage recovery |
| Person post-processing/NMS | Yes | Reusable module preserving original math | Yes, deterministic synthetic outputs | Historical only | Historical only | No | Add Pi performance/real-frame verification |
| Evidence JPEG capture | Yes | Proof of concept | No | Historical only | Historical only | No | Make writes atomic and retain event/evidence linkage |
| Evidence transfer | Yes | Multipart PUT, SHA-256 idempotency, transient retry, permanent invalid-file quarantine | Yes, unit and live PostgreSQL pipeline | No | No | Synthetic JPEG fixtures only | Verify quarantine and one valid Hawkeye upload on Pi |
| Detection JSONL log | Yes | Proof of concept | 31 restored events validated | Historical only | Historical only | No | Integrate atomic persistence into capture loop |
| Offline retry queue | Yes | SQLite outbox + HTTP worker | Yes, including live recovery lifecycle | No | No | No | Add process-crash durability stress tests |
| Express health endpoint | Yes | App factory + repository health | Yes with memory and PostgreSQL | Historical prototype only | N/A | N/A | Keep in regression suite |
| One-click launcher | Yes | Dashboard control plane, health orchestration, authenticated fixed-action Pi agent | Automated state/config/safety tests | No | No | Process fakes only | Manually validate Windows/WSL/Pi startup |
| Detection ingestion API | Yes | Validated and idempotent | Yes with memory and PostgreSQL | Historical prototype only | N/A | N/A | Add authentication before remote deployment |
| Missions API | Yes | Validated CRUD, atomic claim, tokenized state machine, cancellation | Unit + live PostgreSQL | No | No | SITL contract fixtures | Add authentication before any network deployment |
| Telemetry API | Yes | Validated, idempotent POST + list/latest health | Unit + live PostgreSQL | No | No | Synthetic SITL-labeled fixtures | Validate against a running PX4 SITL instance |
| Telemetry database storage | Yes | PostGIS + vehicle fields + unique telemetry ID | Live insert/retrieve/idempotency | No | No | Synthetic SITL-labeled fixtures | Add retention policy before long missions |
| PostgreSQL | Yes | Repository + applied initial migration | Yes, PostgreSQL 17.5 container | No | No | No | Add migration version tracking before schema changes |
| PostGIS | Yes | Geography schema and GiST indexes | Yes, PostGIS 3.5.2 spatial insert/query | No | No | Synthetic coordinates only | Add spatial query use cases later |
| pgvector | No | Planned only | No | No | No | No | Defer until a demonstrated semantic-search use case |
| PC simulator | Yes | PX4 SITL telemetry proven; mission command path implemented | Automated mission control tests | No | No | Telemetry manually validated | Perform manual Gazebo waypoint flight below |
| Next.js dashboard | Yes | Telemetry/status/map simulation labeling | Production build/typecheck | No | No | Synthetic data presentation | Validate interactively with SITL |
| NEO-M8N GPS | No | Interface planned | No | No | No | No | Keep coordinates nullable; add adapter abstraction |
| Pixhawk/PX4/MAVLink | No | Read-only MAVSDK provider abstraction | Software tests; no live SITL yet | No | No | Provider/source fixtures only | Run documented PX4 SITL manual validation |
| Thermal camera/fusion | No | Planned only | No | No | No | No | Define interfaces only when hardware is selected |
| Autonomous navigation | Partial | SITL-only waypoint upload/start/progress/cancel/RTL | Software + API + PostGIS tests | No | Explicitly blocked | Synthetic control fixtures | Perform manual Gazebo waypoint flight; do not enable hardware |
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

## One-click launcher verification — 2026-10-02

- Added `/launcher` as a Windows control plane over existing services, persistent non-secret configuration, health-derived service states, owned-process stop behavior, and operator logs.
- Added an authenticated, fixed-action Pi agent for camera/ADB validation and existing detector/telemetry process supervision. It has no arbitrary command endpoint.
- Physical Pixhawk startup is monitor-only: the process-plan and orchestrator tests prove that it does not start the mission worker or construct arm, takeoff, motor, or flight commands. This is software verification only, not physical-hardware validation.
- Python suite with live database URL: **57 passed, 0 failed, 0 skipped**.
- Backend unit/API/orchestration suite: **26 passed, 0 failed, 0 skipped**.
- Live PostgreSQL/PostGIS suite: **12 passed, 0 failed, 0 skipped**; the launcher health query also calls `PostGIS_Version()`.
- Dashboard ESLint: **0 errors, 1 pre-existing `<img>` warning**. Next.js production build/typecheck: **passed**, all 12 routes including `/launcher` generated.
- Runtime smoke check: `/launcher` returned HTTP 200, rendered its title, and `/api/launcher/status` returned all 11 service states.
- `git diff --check`, Python compilation, and both PowerShell launcher-script parses passed.
- No Raspberry Pi, Hawkeye, Android phone, WSL PX4/Gazebo, physical Pixhawk, GPS, motors, or real flight was exercised in this verification. Those distributed endpoints still require the documented manual setup/validation.

## Launcher credential and endpoint cleanup — 2026-10-03

- Added a one-time Windows installer that generates a persistent 256-bit Pi-agent credential, stores it only in ignored local configuration, transfers it over SSH without putting it in the command line, and invokes the fixed Pi installer.
- Added a systemd service and installer for boot-time Pi-agent startup using root-owned mode-`0600` `/etc/disaster-drone/pi-agent.env`. The installer and unit were syntax/configuration reviewed, but were not installed on or tested against a real Pi in this run.
- The Windows backend automatically loads the persistent credential. A stale manual `PI_AGENT_TOKEN` shell export is deliberately superseded by the local secret file so both sides remain matched.
- SITL telemetry and mission endpoints are now fixed and exactly validated as `14550` and `14540`. The UI fields are read-only, legacy bad saved endpoints are migrated while preserving the Pi address, low port `1` is rejected, and process-plan tests assert the exact WSL arguments.
- Physical Pixhawk startup remains monitor-only and continues to start no autonomous mission worker or flight command.
- Python suite with live PostgreSQL/PostGIS: **57 passed, 0 failed, 0 skipped**. Backend unit/API/launcher suite: **28 passed, 0 failed, 0 skipped**. Live PostgreSQL/PostGIS suite: **12 passed, 0 failed, 0 skipped**.
- Dashboard ESLint: **0 errors, 1 pre-existing `<img>` warning**. Next.js production build/typecheck: **passed**, all 12 routes generated.

## Launcher runtime lifecycle hardening — 2026-10-03

- WSL launcher services now require child-process survival before becoming `running`; early exit code and last output are retained for the launcher status/log view.
- Stop clears only launcher-owned process records. Start after stop launches fresh children, while targeted recovery restarts dead/configuration-stale workers and reuses healthy owned workers.
- Saving a changed WSL backend URL marks telemetry and mission workers for recovery. Both new workers receive the exact configured URL; no universal Windows IP is hard-coded.
- Pi health can no longer overwrite the WSL telemetry card in SITL mode. Physical mode continues to accept Pi telemetry and remains monitor-only with no mission worker or flight command.
- MAVSDK connection and telemetry delivery exceptions now emit deduplicated nonfatal diagnostics. Pi detector launches enable unbuffered output and Python fault handling and point failures to `logs/launcher/pi-ai_detector.log`.
- Windows secret ACL hardening now uses ordinary `icacls` DACL operations and remains nonfatal if the filesystem refuses optional hardening.
- Python suite with live PostgreSQL/PostGIS: **58 passed, 0 failed, 0 skipped**. Backend unit/API/launcher suite: **37 passed, 0 failed, 0 skipped**. Live PostgreSQL/PostGIS suite: **12 passed, 0 failed, 0 skipped**.
- Dashboard ESLint: **0 errors, 1 pre-existing `<img>` warning**. Next.js production build/typecheck: **passed**, all 12 routes generated. Node, PowerShell, and installer shell syntax checks plus `git diff --check` passed.
- User runtime validation confirmed fresh launcher-owned PX4, telemetry, and mission-worker processes, the configured LAN backend URL, MAVSDK telemetry on `14550`, connected real SITL telemetry at the backend, and correct Pi/WSL health ownership. No physical vehicle, motors, or flight action was exercised.

## Launcher restart reconciliation — 2026-10-03

- Backend startup and every launcher status refresh now rediscover Pi, camera, detector, evidence-outbox, WSL PX4, telemetry-worker, mission-worker, vehicle, database, and dashboard liveness instead of trusting old in-memory cards.
- Pi reconciliation remains an authenticated fixed operation. WSL adoption requires a unique configured command signature plus exact working directory. Ownership is explicit (`owned`, `reconciled`, or `external`), and Stop System ignores unrelated external processes.
- Automated verification: backend/API/launcher suite **49 passed**; Python suite **66 passed, 2 skipped**; `git diff --check` passed. Hardware/distributed restart behavior still requires the documented manual Windows/WSL/Pi validation; it is not claimed as runtime-verified here.

## Headless Pi detector — 2026-10-03

- The detector GUI path is now explicitly controlled by `DISASTER_HEADLESS`/`DISASTER_PREVIEW`. Headless execution completely skips `cv2.imshow`, `cv2.waitKey`, and `cv2.destroyAllWindows`; inference, bounding-box annotation, evidence encoding, durable outbox insertion, and delivery are unchanged.
- The authenticated Pi agent sets `DISASTER_HEADLESS=1` for every detector process, preventing Qt/XCB initialization under `disaster-pi-agent.service`. Manual preview remains available explicitly with `DISASTER_PREVIEW=1`.
- Full Python suite with live PostgreSQL/PostGIS: **62 passed, 0 failed, 0 skipped**. Tests cover headless GUI exclusion, inference/evidence orchestration, explicit interactive preview, and the Pi-agent environment contract.
- This headless correction is automated-test verified on Windows. Synchronizing the two Pi runtime files and repeating a real Pi detector start remains required; no OpenCV, ONNX Runtime, NumPy, model, or ML dependency was changed.

## Offline field network profile — 2026-10-04

- Added isolated `normal` and `field` launcher profiles. Field runtime resolution fixes the Windows ground station at `10.10.10.1`, the authenticated Pi agent at `10.10.10.2:8765`, and Pi/SITL detection delivery at `10.10.10.1:3000/api/detections` without overwriting saved Normal endpoints.
- Field mode keeps MAVSDK telemetry/mission endpoints at `14550`/`14540`, keeps physical Pixhawk monitor-only, preserves the headless detector and evidence quarantine, and disables live video so it cannot compete with higher-priority metadata/evidence delivery.
- Detection and evidence HTTP delivery now runs in a non-blocking background worker. It drains detection metadata before small evidence batches, retains existing exponential backoff and idempotent identifiers, continues inference while the link is down, and resumes queue draining automatically after recovery.
- Launcher/Pi status now reports network mode/state, ground/Pi/backend reachability, approximate latency, last acknowledged detection delivery, pending metadata/evidence, quarantined evidence, and store-and-forward/video state. The `/launcher` UI presents responsive `FIELD NETWORK`, `ONLINE`/`DEGRADED`/`OFFLINE`, and `STORE-AND-FORWARD ACTIVE` indicators.
- Automated verification: backend/API/launcher suite **52 passed, 0 failed**; Python suite **69 passed, 0 failed, 2 skipped** (the two live PostgreSQL pipeline tests require `TEST_DATABASE_URL` and `psycopg`); dashboard ESLint **passed**; production build/typecheck **passed**; Python/Node syntax checks and `git diff --check` **passed**.
- Docker Desktop was not able to expose the local Compose database port in this run, so the live PostgreSQL/PostGIS suites and real private-link cable-disconnect/reconnect exercise remain explicitly unverified. No Pi, camera, PX4, Pixhawk, GPS, motors, or flight operation was started or tested.

## Pi launcher authentication diagnostics — 2026-10-07

- Confirmed the Windows credential is loaded from ignored `config/launcher-secrets.env` before orchestrator construction and successfully authenticates against the live Pi `GET /v1/health` endpoint without printing the credential.
- The observed timeout was not an authentication failure: the saved launcher profile was `field`, which intentionally redirected reconciliation to `10.10.10.2`, while the reachable Pi was on the Normal network address. The ignored local launcher config was corrected to Normal mode using the current LAN endpoints.
- Pi request failures now distinguish missing credential, HTTP 401/403, TCP refusal, unreachable host/network/DNS, HTTP timeout, rejected requests, and Pi HTTP 5xx failures. Startup logs report credential presence/source and effective network/Pi target without logging secret material.
- Endpoint contract tests cover authenticated health, start, reconcile, stop, and restart-failed routes; unexpected Pi handler failures now return a sanitized HTTP 500 response.
- Verification: backend/API/launcher suite **60 passed, 0 failed**; Python suite **72 passed, 0 failed, 2 live-database skips**; strict Python `ResourceWarning` checks, PowerShell parsing, Node syntax checks, and `git diff --check` passed. Dashboard source was not changed for this correction, so its lint/build was not rerun.

## PX4 SITL software-layer verification — 2026-09-28

- Added a default-off vehicle provider boundary, optional MAVSDK-gRPC adapter, freshness validation, reconnect design, and clean null behavior.
- Added independent SQLite telemetry durability and idempotent backend/PostGIS ingestion without changing detection/evidence retry columns.
- Simulation and hardware sources are explicit. Hawkeye remains `source=hawkeye_rgb`; attached SITL location is separately `vehicle_source=px4_sitl`.
- Dashboard production build/typecheck passed with explicit simulation indicators on telemetry, status, and map views.
- Python suite: **38 passed, 0 failed, 0 skipped**, including a live temporary telemetry-outbox → Express → PostgreSQL/PostGIS test.
- Backend API suite: **15 passed, 0 failed, 0 skipped**. PostgreSQL/PostGIS suite: **8 passed, 0 failed, 0 skipped**.
- Dashboard: ESLint passed and the Next.js 16.3.6 production build/typecheck generated all 11 routes.
- Dependency audits: backend **0 vulnerabilities**; dashboard **0 vulnerabilities**.
- MAVSDK dependency verification used `pip install --dry-run`: only `mavsdk-grpc`, `grpcio`, `protobuf`, and `typing-extensions` would be installed; no ML/CUDA packages were added.
- Default no-PX4 provider start/snapshot/stop regression passed without importing or installing MAVSDK.
- Automated fixtures are synthetic and source-labeled. No PX4 SITL process, Raspberry Pi, Pixhawk, GPS, motors, or real flight was exercised by these tests.
- See `docs/PX4_SITL.md` for the required manual WSL2/SITL validation.

## Manual PX4 SITL validation — 2026-09-29

- User-validated end to end: Gazebo X500 → PX4 SITL → MAVLink UDP → `mavsdk-grpc` → telemetry outbox → Express → PostgreSQL/PostGIS → dashboard.
- `/telemetry` and `/status` displayed the connected `px4_sitl` source explicitly as simulation.
- The operations map now consumes the latest connected, fresh telemetry fix as a distinct aircraft position, labels SITL visibly, and fits the viewport across aircraft and detection coordinates.
- This remains software-in-the-loop validation. No physical Pixhawk, physical GPS, motor output, or real flight is claimed.

## SITL waypoint mission implementation — 2026-09-29

- Added migration `003_sitl_missions.sql`, ordered PostGIS waypoints, a persisted mission state machine, atomic worker claims, execution tokens, idempotent execution/cancellation, and explicit simulation environment fields.
- Added the companion `scripts/mission_worker.py` control path using MAVSDK Mission APIs. It requires explicit MAVSDK + `px4_sitl` configuration, waits for global/home readiness, uploads before arming, reports progress, configures completion RTL, and uses pause → RTL for active cancellation.
- Added a guarded `/missions` control UI and distinct cyan mission path/waypoint layer on `/map`. Aircraft, mission, and detection positions remain semantically distinct.
- Python: **47 passed, 0 failed, 0 skipped** with the live database URL. Backend API: **21 passed, 0 failed, 0 skipped**. PostgreSQL/PostGIS: **12 passed, 0 failed, 0 skipped**.
- Dashboard ESLint: **0 errors, 1 pre-existing `<img>` warning**. Next.js 16.3.6 production build/typecheck: **passed**, all 11 routes generated.
- Migration 003 was executed successfully against the real PostgreSQL/PostGIS Compose service.
- Automated results do **not** prove a Gazebo flight. Manual X500 takeoff/waypoints/progress/RTL validation remains required before this milestone can be called complete. No Raspberry Pi, Pixhawk hardware, GPS hardware, motors, or physical aircraft was used.

## Evidence-transfer verification — 2026-09-28

- Backend unit tests: **11 passed, 0 failed, 0 skipped**.
- Python tests with live database URL: **26 passed, 0 failed, 0 skipped**.
- Existing PostgreSQL/PostGIS integration tests: **8 passed, 0 failed, 0 skipped**.
- Verified successful multipart upload and existing evidence GET route, matching duplicate retry, conflicting duplicate rejection, path traversal rejection, MIME and JPEG-content validation, upload size limit, missing local evidence retention/backoff, automatic legacy-outbox schema migration, and the live SQLite → Express → PostgreSQL + evidence-directory lifecycle.
- Backend dependency audit: **0 vulnerabilities**.
- Restored runtime artifacts remained unchanged: **31 detection events and 31 evidence JPGs**.
- No Raspberry Pi or real camera was exercised during this PC verification.

## Permanent evidence failure handling — 2026-09-30

- Added automatic SQLite migration for explicit `pending`, `delivered`, and `quarantined` evidence state plus quarantine timestamp and retained error reason.
- Evidence is checked locally for existence, non-zero length, JPEG start signature, and JPEG end signature before any HTTP request.
- Missing, zero-byte, corrupt, and invalidly named evidence is logically quarantined and excluded from `pending_evidence()` forever. Detection metadata remains delivered, the evidence is not marked uploaded, and no file is deleted or replaced.
- Valid evidence retains the existing multipart upload, acknowledgement, idempotency, and transient exponential-backoff behavior.
- Automated fixtures cover both known zero-byte cases, missing evidence, corrupt start/end signatures, valid upload, transient upload failure, state migration, and permanent pending exclusion. No Pi, Hawkeye, runtime evidence file, or PX4/SITL code was exercised or modified.
- Full Python suite with live database integration: **51 passed, 0 failed, 0 skipped**.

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

