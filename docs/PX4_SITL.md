# PX4 SITL telemetry and waypoint missions

The telemetry path is read-only. The separate mission worker can upload, arm, start, cancel, and RTL **only in PX4 SITL**. It rejects `px4_hardware` and is not physical-flight authorization.

## Architecture and safety boundary

```text
PX4 SITL --MAVLink/UDP--> MAVSDK provider --thread-safe snapshot--+
                                                               +--> detection event (aircraft position)
                                                               +--> telemetry SQLite outbox --> API --> PostGIS
Hawkeye --> YOLO11n --> evidence/detection SQLite outbox --------+
```

`NullVehicleProvider` is the default and has no MAVSDK dependency. `MavsdkVehicleProvider` runs its asyncio client in a background thread, reconnects after loss, and exposes sanitized immutable snapshots. Telemetry uses a separate SQLite table so it cannot block detection metadata or evidence retry state.

Mission commands take a separate path: dashboard → Express/PostgreSQL state machine → companion mission worker → MAVSDK Mission API → PX4 SITL. The backend must explicitly set `MISSION_EXECUTION_ENVIRONMENT=px4_sitl`; the worker independently requires `VEHICLE_PROVIDER=mavsdk` and `VEHICLE_SOURCE=px4_sitl`. Draft coordinates are aircraft flight waypoints and are never populated from survivor detections.

The Raspberry Pi performs perception and high-level application logic. PX4/Pixhawk remains responsible for stabilization, failsafes, and flight-critical control. SITL validation is not real-flight validation. A coordinate attached to a detection is the **aircraft position at detection time**, not the detected person’s exact ground position.

## Optional dependency

MAVSDK is deliberately separate from the ONNX requirements:

```bash
python3 -m pip install -r requirements-vehicle.txt
```

The project pins `mavsdk-grpc==3.17.4`, whose wheel is roughly 12–18 MB depending on platform. It does not install CUDA, PyTorch, or another ML stack. Version 3.x is used because its asyncio API is mature; MAVSDK 4 introduced an incompatible Python binding shortly before this implementation.

## Configuration

| Variable | Default | Meaning |
|---|---|---|
| `VEHICLE_PROVIDER` | `none` | `none` or `mavsdk` |
| `VEHICLE_SOURCE` | `px4_sitl` | `px4_sitl` or `px4_hardware`; never inferred |
| `MAVSDK_SYSTEM_ADDRESS` | `udpin://0.0.0.0:14540` | MAVSDK connection string |
| `MAVSDK_CONNECT_TIMEOUT_SECONDS` | `10` | Per-attempt connection timeout |
| `MAVSDK_RECONNECT_SECONDS` | `3` | Delay before reconnect |
| `TELEMETRY_INTERVAL_SECONDS` | `5` | Database/outbox sampling interval, minimum 1 second |
| `VEHICLE_STATE_MAX_AGE_SECONDS` | `10` | Maximum age for attaching values to a detection |
| `BACKEND_URL` | `http://localhost:3000/api/detections` | Existing detection endpoint; telemetry derives `/api/telemetry` |
| `MISSION_EXECUTION_ENVIRONMENT` | `unavailable` | Backend gate; only exact `px4_sitl` enables queue/worker status endpoints |
| `MISSION_MAVSDK_SYSTEM_ADDRESS` | inherits `MAVSDK_SYSTEM_ADDRESS` | Optional dedicated MAVLink UDP stream for the mission worker |
| `MISSION_HEALTH_TIMEOUT_SECONDS` | `45` | Maximum wait for global and home position readiness before failure |

Defaults preserve `python ai/person_detection.py` with no PX4 process and no MAVSDK installation.

## Windows development with WSL2

PX4 recommends Ubuntu under WSL2 rather than pretending native Windows is the normal Gazebo development environment. Run these one-time setup commands in a WSL2 Ubuntu shell, not PowerShell:

```bash
cd ~
git clone https://github.com/PX4/PX4-Autopilot.git --recursive
bash ./PX4-Autopilot/Tools/setup/ubuntu.sh
```

Restart WSL after the installer. Keep the PX4 checkout in the Linux filesystem for build performance.

Start the X500 simulator:

```bash
cd ~/PX4-Autopilot
make px4_sitl gz_x500
```

PX4 SITL’s standard offboard/MAVSDK destination is UDP 14540. When the Python process runs in the same Linux/WSL network namespace, use `udpin://0.0.0.0:14540`.

WSL2-to-Windows UDP behavior depends on the installed WSL networking mode and firewall. The least ambiguous validation is to run the telemetry client in the same WSL distribution as SITL, with the backend still reachable on the Windows host. If the client runs on Windows or a separate Pi, explicitly route MAVLink to that machine instead of assuming localhost crosses the boundary.

For a Pi at `192.168.1.50`, enter this in the PX4 SITL console for a temporary test:

```text
mavlink start -o 14540 -t 192.168.1.50
```

Use the Pi’s real address and allow inbound UDP 14540 on the Pi. PX4 documentation recommends a specific target or `mavlink-router` for remote simulation; uncontrolled broadcast is unsuitable when multiple simulations share a network.

## Run and verify

Start PostGIS and apply the additive migration from PowerShell:

```powershell
docker compose up -d database
docker compose exec -T database psql -v ON_ERROR_STOP=1 -U disaster -d disaster -f /docker-entrypoint-initdb.d/002_vehicle_telemetry.sql
docker compose exec -T database psql -v ON_ERROR_STOP=1 -U disaster -d disaster -f /docker-entrypoint-initdb.d/003_sitl_missions.sql
$env:DATABASE_URL='postgresql://disaster:local-development-only@127.0.0.1:55432/disaster'
npm.cmd --prefix backend start
```

In the environment that receives UDP 14540:

```bash
export VEHICLE_PROVIDER=mavsdk
export VEHICLE_SOURCE=px4_sitl
export MAVSDK_SYSTEM_ADDRESS=udpin://0.0.0.0:14540
export BACKEND_URL=http://WINDOWS_PC_IP:3000/api/detections
python3 scripts/vehicle_telemetry.py --count 3
```

Each printed record must say `"vehicle_source": "px4_sitl"`. Verify the backend from PowerShell:

```powershell
Invoke-RestMethod http://127.0.0.1:3000/api/health | ConvertTo-Json -Depth 5
Invoke-RestMethod 'http://127.0.0.1:3000/api/telemetry?limit=3' | ConvertTo-Json -Depth 5
```

Open `/telemetry`, `/status`, and `/map` in the dashboard. SITL records and map markers are explicitly labeled **SIMULATION**. Null positions are never plotted at `(0,0)`.

To run the Hawkeye detector on the Pi with SITL state attached:

```bash
cd /home/trushal/Disaster
source .venv/bin/activate
export VEHICLE_PROVIDER=mavsdk
export VEHICLE_SOURCE=px4_sitl
export MAVSDK_SYSTEM_ADDRESS=udpin://0.0.0.0:14540
export BACKEND_URL=http://WINDOWS_PC_IP:3000/api/detections
python ai/person_detection.py
```

Without SITL, omit those exports or set `VEHICLE_PROVIDER=none`; camera, YOLO, evidence, and retry behavior stay unchanged and coordinates stay null.

Stop the detector/client with `Ctrl+C`, stop SITL with `Ctrl+C` in its WSL terminal, and use `docker compose down` when finished. Do not add `-v` unless database deletion is intentional.

## Manual Gazebo waypoint-flight validation (required)

Automated tests do not complete this milestone. Perform the following in a clear SITL session and confirm takeoff, all waypoints, and RTL from PX4 plus the live telemetry/map (and Gazebo visually when not running headless). The example waypoints must be entered from the current simulated home shown by `/api/telemetry`; do not copy a survivor coordinate and do not hardcode coordinates from an old session.

### 1. Windows PowerShell — database and backend

```powershell
Set-Location 'C:\Users\paltr\OneDrive\Dokumen\New project\Disaster'
docker compose up -d database
docker compose exec -T database psql -v ON_ERROR_STOP=1 -U disaster -d disaster -f /docker-entrypoint-initdb.d/003_sitl_missions.sql
$env:DATABASE_URL='postgresql://disaster:local-development-only@127.0.0.1:55432/disaster'
$env:MISSION_EXECUTION_ENVIRONMENT='px4_sitl'
npm.cmd --prefix backend start
```

In a second PowerShell window:

```powershell
Set-Location 'C:\Users\paltr\OneDrive\Dokumen\New project\Disaster'
$env:NEXT_PUBLIC_API_BASE_URL='http://127.0.0.1:3000/api'
npm.cmd --prefix dashboard run dev
```

Open `http://127.0.0.1:3001/missions` (or the port printed by Next.js if different).

### 2. WSL terminal 1 — PX4 Gazebo X500

```bash
cd ~/PX4-Autopilot
HEADLESS=1 make px4_sitl gz_x500
```

Wait for PX4 to report that the simulator is ready. The proven onboard MAVLink stream targets UDP 14540.

### 3. WSL terminal 2 — mission worker

```bash
cd '/mnt/c/Users/paltr/OneDrive/Dokumen/New project/Disaster'
source .venv-sitl/bin/activate
export WINDOWS_HOST="$(ip route show default | awk '{print $3; exit}')"
export BACKEND_URL="http://${WINDOWS_HOST}:3000/api/detections"
export VEHICLE_PROVIDER=mavsdk
export VEHICLE_SOURCE=px4_sitl
export MAVSDK_SYSTEM_ADDRESS=udpin://0.0.0.0:14540
unset MISSION_MAVSDK_SYSTEM_ADDRESS
python scripts/mission_worker.py
```

If Windows Firewall prompts, allow the backend only on the development/private network. The worker must print `REFUSING MISSION EXECUTION` and exit if `VEHICLE_SOURCE=px4_hardware` or the provider is not `mavsdk`.

### 4. Create and execute the route

1. Read the current connected SITL latitude/longitude from `http://127.0.0.1:3000/api/telemetry?limit=1` or `/telemetry`.
2. In `/missions`, create three nearby aircraft waypoints around that home, using conservative relative altitudes (for example 10–15 m), 2 m acceptance radius, and 3–5 m/s speed.
3. Save the draft and verify `/map` shows a cyan dashed route labelled `SIMULATION MISSION PATH`, distinct from aircraft and detection markers.
4. Select **Queue SITL flight**. Observe states `ready → uploading → uploaded → starting → active → completed` and progress advancing.
5. Confirm PX4 and live telemetry show takeoff, waypoint A, B, C, and RTL. When using a visible Gazebo session, confirm the same motion visually. Confirm the vehicle lands/disarms according to the active PX4 RTL settings.
6. Run a second short mission and press **Cancel / RTL** while active. Confirm the state becomes `cancelled` and PX4/telemetry show pause followed by RTL.

Verify persistence from PowerShell:

```powershell
Invoke-RestMethod 'http://127.0.0.1:3000/api/missions' | ConvertTo-Json -Depth 8
Invoke-RestMethod 'http://127.0.0.1:3000/api/telemetry?limit=3' | ConvertTo-Json -Depth 5
```

### Concurrent live telemetry

Do not start two MAVSDK processes on the same UDP listen port. For simultaneous `scripts/vehicle_telemetry.py` and mission execution, add a second PX4 MAVLink UDP stream targeting port `14541` (using the reviewed PX4 `mavlink start` configuration for the running SITL version), then set:

```bash
export MAVSDK_SYSTEM_ADDRESS=udpin://0.0.0.0:14540
export MISSION_MAVSDK_SYSTEM_ADDRESS=udpin://0.0.0.0:14541
```

Run the telemetry process with the first address and the mission worker with the second. If a second stream has not been configured and verified, run the mission worker alone on 14540; do not rely on UDP port sharing. Existing database telemetry remains intact, but the aircraft marker will become stale until telemetry sampling resumes.

Stop the worker with `Ctrl+C`; if a mission is active, its cancellation path attempts pause → RTL. Still verify the aircraft state in Gazebo/PX4 rather than treating process exit as proof of a safe terminal state.

## Later physical Pixhawk replacement

The read-only telemetry provider can later be configured as `px4_hardware` after hardware review. The mission worker intentionally rejects that source; enabling physical autonomous missions requires a separate reviewed milestone, authentication, authorization, airworthiness checks, and new code—not an environment-variable change.

## Troubleshooting

- `ModuleNotFoundError: mavsdk_grpc`: install `requirements-vehicle.txt`; it is intentionally optional.
- Always disconnected: confirm SITL is running, UDP 14540 reaches the client namespace, and the address begins with `udpin://`.
- Telemetry queued but absent in PostgreSQL: run `python scripts/deliver_outbox.py` and verify `BACKEND_URL` ends in `/api/detections`.
- Values become unavailable: the last snapshot exceeded `VEHICLE_STATE_MAX_AGE_SECONDS`; stale coordinates are intentionally not attached.
- Backend remains healthy while vehicle is unavailable: this is expected. Vehicle status is a degraded subsystem, not backend health.
