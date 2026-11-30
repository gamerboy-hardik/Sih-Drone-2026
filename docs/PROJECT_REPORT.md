# RAKSHA AI / Disaster Response Drone — Project Report

**Report date:** 30 November 2026  
**Project:** SIH Drone 2026 — RAKSHA AI disaster-response command center  
**Repository supplied by the team:** <https://github.com/gamerboy-hardik/Sih-Drone-2026>

> This report describes what is present in the recovered project source and its technical handoff documents. A feature appearing in source code does not by itself prove it is validated on the Raspberry Pi, camera, or aircraft. Current runtime observations and those limits are called out separately below.

## 1. Executive overview

RAKSHA AI is a disaster-response drone software prototype. It is intended to help a ground operator review imagery, identify people, retain and deliver evidence, see aircraft telemetry on a map, and prepare a rescue mission. The Raspberry Pi is the edge computer for camera input and person detection. A Windows PC hosts the API, database, dashboard, and development launcher. PX4/Pixhawk is treated as the flight controller; the companion computer is not intended to replace its stabilization or failsafes.

The central data path is:

```text
Phone/IP camera or V4L2 camera
        -> Raspberry Pi / OpenCV
        -> YOLO11n ONNX person detection
        -> annotated JPEG + detection event
        -> durable SQLite outbox and retry worker
        -> Windows Express API
        -> PostgreSQL + PostGIS
        -> Next.js operations dashboard
```

PX4 SITL telemetry has its own path through MAVSDK and a separate SQLite telemetry queue into the same backend. A separate mission worker implements waypoint missions for PX4 SITL only.

## 2. Why the project exists

After a flood, earthquake, landslide, or similar emergency, responders need to survey a wide area quickly and turn camera observations into information they can review. This project is intended to:

- run person detection close to the camera on a small companion computer;
- save evidence and detection metadata even when the network is unavailable;
- forward queued information to a ground station when a connection returns;
- display detections, evidence, aircraft telemetry, and mission information in one operator dashboard; and
- keep a human operator responsible for interpreting detections and approving actions.

The design favors a local/offline-capable workflow because a disaster-area network may be intermittent. It also keeps flight-critical stabilization on PX4/Pixhawk and makes mission execution fail closed unless the explicitly configured environment is PX4 SITL.

## 3. What has been built

### Edge perception and evidence on Raspberry Pi

- Camera input is configurable for Linux V4L2 devices, an Android phone over USB/ADB, or a network/IP camera. The detector reads the selected source through OpenCV and includes camera recovery behavior.
- `ai/person_detection.py` loads `models/yolo11n.onnx` with ONNX Runtime's CPU execution provider.
- The detector resizes frames to 640×640, runs inference, selects the COCO person class, filters detections by confidence, performs OpenCV non-maximum suppression, and maps bounding boxes back to the input frame.
- When people are detected, it annotates and saves a JPEG, creates a timestamped event, appends it to a JSON Lines log, and queues the metadata and evidence for delivery. Snapshot cameras have a longer default save interval to avoid saving the same still repeatedly.
- Headless operation is supported for a systemd-managed Pi; the preview window is optional for interactive use.

**Important:** The bundled sample/stock photos in the Survivors screen are illustrative reference images. They are not output from YOLO, not Pi evidence, and not live camera frames. Live evidence belongs in the AI Detection Center.

### Reliable delivery when offline

- Detection metadata and evidence are stored in a local SQLite outbox before network delivery.
- Delivery retries with backoff and idempotent detection identifiers, so a retry does not intentionally create a duplicate detection.
- Evidence upload is separate from metadata delivery. The backend checks file names, size, MIME/JPEG signatures, and SHA-256 idempotency; permanently invalid evidence is quarantined instead of endlessly retried.
- Telemetry has its own SQLite outbox and acknowledgement state, preventing telemetry retries from corrupting detection/evidence retry state.

### Windows backend and persistent database

- The Node.js/Express backend exposes health, detection ingestion and lookup, evidence transfer, telemetry, mission, and launcher endpoints.
- Request validation checks event shape, timestamps, counts, coordinates, bounding boxes, telemetry source, and mission/waypoint bounds.
- PostgreSQL stores detections, detected objects, evidence references, telemetry, missions, and ordered waypoints. PostGIS stores geographic points and spatial indexes.
- Migrations are kept under `database/migrations`. Docker Compose runs the PostGIS database with a named persistent volume.
- If `DATABASE_URL` is missing, the backend falls back to in-memory detection storage; those records are lost when the process restarts. The local startup script is configured to use the persistent Docker database.

### Dashboard and operator workspaces

The Next.js dashboard includes:

| Workspace | Purpose |
|---|---|
| Overview | Current operations summary, service state, detections and priority information |
| Live Disaster Map | Map detections, aircraft telemetry, and mission routes while identifying simulation data |
| Drone Fleet / Telemetry | Show vehicle connection, GPS, mode, altitude, battery, and other telemetry fields when available |
| AI Detection Center | Review stored detection records and their evidence |
| Video Search | Embed the separately hosted semantic video-search demo; an on-page notice explains that uploaded footage goes to that external service, not the RAKSHA backend |
| Survivors | Demonstration triage cases with explicit presentation labels and reference-photo attribution |
| Emergency Alerts | Surface operator-facing system/incident issues |
| Live Vision | Camera/video or visual evidence view, subject to configured camera support |
| Autonomous Nav / Missions | Prepare and inspect waypoint missions; execution is guarded for SITL |
| SITREP Reports | Report-generation interface/scaffolding based on stored operations data |
| System Analytics / Status | Inspect backend, database, telemetry, network and delivery health |
| Edge AI Gateway / Launcher | Configure and control supported Pi, camera, database, backend, dashboard and SITL processes |

The launcher is a control plane over the existing services. It provides configuration, health checks, startup/stop/recovery controls, and logs. Service status may be inferred from recent external detections or telemetry when a service was started outside the launcher; that observation is not the same as direct authenticated process health from the Pi.

The Video Search workspace embeds `https://godlike.web.app/search`, a separate service whose page advertises YOLO11n, CLIP + FAISS, and CPU inference. It is not wired into the RAKSHA detection API or database. The page allows a user to select/upload video, so the workspace warns that footage is handled by the external host.

### Vehicle telemetry and simulation missions

- A vehicle-provider interface allows the detector to run without MAVSDK by default (`NullVehicleProvider`).
- The optional MAVSDK provider collects sanitized vehicle state and reconnects after connection loss. Stale or missing GPS data stays null instead of being fabricated or plotted at `(0,0)`.
- SITL telemetry is sampled to its own durable queue and ingested into PostGIS.
- A separate mission state machine stores draft/ready/execution/progress/cancel states and ordered waypoints. The worker waits for PX4 health, uploads the mission through MAVSDK, reports progress, and requests RTL after completion or cancellation.
- Backend and worker gates require the explicit `px4_sitl` environment. The code rejects hardware mission execution. This is a software safety boundary, not proof that the application is flight-certified.

### Pi agent and Windows launcher

- The Pi agent is an authenticated, fixed-action service installed through the supplied scripts and a systemd unit.
- Its API accepts validated camera/vehicle/backend settings and supervises only known project processes. It does not expose an arbitrary shell-command endpoint.
- The Windows installer provisions a shared credential into local ignored configuration and a root-owned Pi environment file. Secret files and runtime configuration are intended to stay out of Git.
- The PowerShell launcher starts the persistent database, backend and dashboard, determines the active Windows Wi-Fi address for Pi-to-PC API access, and reports health.

## 4. Technology stack

| Layer | Technologies found in the project | Role |
|---|---|---|
| Edge runtime | Raspberry Pi OS/Linux, Python 3, systemd | Run camera, detector, agent and delivery workers |
| Camera/vision | OpenCV, V4L2, Android ADB, HTTP/IP camera | Capture frames or snapshots |
| AI inference | YOLO11n model exported to ONNX, ONNX Runtime CPU, NumPy | Detect people on the edge device |
| Local durability | SQLite, JSON Lines | Queue events/evidence/telemetry and retain local logs |
| Backend | Node.js, Express 5, JavaScript | HTTP API, validation, orchestration and persistence adapter |
| Main database | PostgreSQL 17, PostGIS 3.5, SQL migrations | Relational, geographic and mission storage |
| Frontend | Next.js 16, React 19, TypeScript, Tailwind CSS 4 | Dashboard routes and operator views |
| Mapping/UI | Leaflet, React Leaflet, Lucide React | Interactive maps, markers, icons and controls |
| Vehicle integration | PX4, MAVLink/UDP, MAVSDK gRPC Python package | SITL telemetry and guarded waypoint missions |
| Simulation/development | WSL2, Ubuntu 24.04, PX4 SITL, Gazebo, Docker Compose | Simulated vehicle and local database environment |
| Windows operations | PowerShell, Docker Desktop, Node.js | Local startup, installation, and dashboard/backend hosting |

The repository also contains a separate `Raksha/RAKSHA` web project and model-training artifacts. The currently connected operations dashboard is the `dashboard/` Next.js application; avoid assuming the separate folder is its runtime frontend without checking its own README and deployment configuration.

## 5. How a detection moves through the system

1. The operator selects a camera source and backend URL in the launcher.
2. The Pi agent validates the request and checks the configured camera source.
3. The detector reads a frame and runs YOLO11n inference on the Pi CPU.
4. Person boxes are annotated on the frame. If the save interval permits, the detector writes a JPEG and builds a detection event.
5. The event and evidence reference are durably queued in SQLite before transmission.
6. A background worker retries metadata and evidence separately while the network is unavailable.
7. The backend validates the request and writes the detection/object/evidence reference to PostgreSQL/PostGIS. Repeated IDs are handled idempotently.
8. The dashboard fetches API records and displays detections, available evidence and mapped locations. Coordinates are only included when a fresh vehicle fix is available; that fix represents aircraft position at detection time, not a calculated survivor location.

## 6. Current state observed during recovery

On 30 November 2026 during recovery work, the local backend health endpoint responded successfully with PostgreSQL storage and connected vehicle telemetry. The launcher status endpoint observed recent Pi detection activity and fresh PX4 SITL telemetry. The current configured phone/IP camera endpoint was `http://10.39.8.132:8080/shot.jpg`; it had previously returned a JPEG successfully. The dashboard was served locally at `http://127.0.0.1:3011` and the backend at the Windows hotspot interface on port `3010`.

These addresses are runtime values for the current hotspot and may change. The Windows launcher did not start the externally managed Pi/SITL processes, so the updated service cards reported observed activity and labeled it external. The token-protected Pi process health endpoint was not directly verified by the Windows status check in that snapshot. Mission execution remained disabled. The report does not claim that a live Gazebo mission or real aircraft flight was underway.

Earlier handoff entries record automated verification of Python, backend, PostgreSQL/PostGIS, and dashboard paths at different milestones. They also explicitly list hardware validation as incomplete. Treat those test results as historical project records; rerun the relevant checks against the current checkout before a release.

## 7. What is still incomplete or needs validation

- Re-run the complete test suites and production frontend build from the current project copy.
- Confirm the Raspberry Pi agent, active detector, current camera, and evidence worker directly on the Pi after every network/IP change.
- Confirm that the currently served phone URL returns frames consistently, not just a single successful snapshot.
- Validate actual detector quality, false positives, and performance on representative aerial/disaster imagery. The model detects a person class; source code alone does not establish survivor identification or urgency classification accuracy.
- Verify maps only show valid GPS fixes. A detection with the aircraft's position does not precisely geolocate a person in the image.
- PX4 SITL/Gazebo waypoint flight needs a fresh manual verification session; mission code and unit/API tests alone are not a completed simulated flight.
- No claim is made here of hardware-in-the-loop, physical Pixhawk, GPS receiver, motor, or real-flight validation. Real-aircraft mission execution remains blocked by design in the current software path.
- Add authentication/authorization and deployment hardening before exposing detection, telemetry, or mission APIs beyond a trusted development network. The Pi agent and launcher-control routes have authentication, but do not assume that every API route is production-secured.
- Establish backup/restore, database retention, model provenance/checksum, and operational monitoring before field use.
- Survivor reference scenarios are presentation examples. They must remain visually distinguished from real detections and evidence.

## 8. Local development and startup

From the project root on Windows, install the Node packages if absent:

```powershell
npm.cmd --prefix backend install
npm.cmd --prefix dashboard install
```

Then run the provided local launcher:

```powershell
.\start-local.ps1
```

The current launcher script starts PostGIS in Docker, waits for it to become healthy, then starts the backend and Next.js development server when they are not already responding. In the recovery setup it used backend port `3010`, dashboard port `3011`, and database port `55433`. It binds the API to the active Windows Wi-Fi IPv4 address so the Pi can reach it. Confirm the printed/active address after switching hotspots.

The launcher portal is `/launcher`. Select the correct camera mode and URL, confirm the Pi backend URL is reachable on the same network, and keep mission execution disabled unless deliberately running the documented PX4 SITL setup. Do not infer that pressing Start on the dashboard has started the Pi detector if the selected profile or Pi authentication is unavailable.

For detailed setup, see:

- [Architecture](ARCHITECTURE.md)
- [Launcher and deployment](LAUNCHER.md)
- [PX4 SITL](PX4_SITL.md)
- [Testing](TESTING.md)
- [Evidence transfer](EVIDENCE_TRANSFER.md)
- [Recovery notes](RECOVERY.md)
- [Implementation status](IMPLEMENTATION_STATUS.md)
- [Roadmap](ROADMAP.md)

## 9. Key project files

| Path | Contents |
|---|---|
| `ai/person_detection.py` | Edge detection loop and event/evidence creation |
| `ai/detection/` | YOLO preprocessing/post-processing and event builder |
| `ai/transport/`, `ai/telemetry/` | Durable queues, retry and delivery code |
| `ai/vehicle/` | Null and MAVSDK vehicle-provider abstractions/state |
| `ai/missions/` | SITL-only mission model, worker client and MAVSDK executor |
| `ai/agent/`, `scripts/pi_agent.py` | Authenticated Pi service management agent |
| `backend/src/` | Express APIs, validation, repositories and Windows launcher |
| `dashboard/src/` | Next.js pages, reusable UI, maps and operator views |
| `database/migrations/` | PostgreSQL/PostGIS schema and mission migrations |
| `scripts/` | Windows/Pi installation, startup, telemetry and mission tools |
| `deploy/systemd/` | Pi systemd service definition |
| `models/` | Model notes; ONNX model binaries are excluded from Git by default |
| `docs/` | Architecture, setup, testing, recovery, status and roadmap |

## 10. Terminology

- **SITL:** Software-in-the-loop simulation. The vehicle is simulated, rather than a physical aircraft.
- **MAVLink:** Telemetry and command protocol used between PX4 and companion software.
- **MAVSDK:** Python API used here for vehicle state and SITL mission operations.
- **PostGIS:** PostgreSQL extension for storing and querying geographic data.
- **Outbox:** Local durable queue that preserves data until the receiver acknowledges delivery.
- **Human-in-the-loop:** Operators review information and retain authority over rescue decisions and safety-critical actions.

