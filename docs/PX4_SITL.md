# PX4 SITL and MAVSDK telemetry

This milestone adds read-only vehicle telemetry. It does not arm, command, flash, or control a vehicle.

## Architecture and safety boundary

```text
PX4 SITL --MAVLink/UDP--> MAVSDK provider --thread-safe snapshot--+
                                                               +--> detection event (aircraft position)
                                                               +--> telemetry SQLite outbox --> API --> PostGIS
Hawkeye --> YOLO11n --> evidence/detection SQLite outbox --------+
```

`NullVehicleProvider` is the default and has no MAVSDK dependency. `MavsdkVehicleProvider` runs its asyncio client in a background thread, reconnects after loss, and exposes sanitized immutable snapshots. Telemetry uses a separate SQLite table so it cannot block detection metadata or evidence retry state.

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

## Later physical Pixhawk replacement

No detection/backend/dashboard rewrite is required. Install the optional dependency on the Pi, set `VEHICLE_PROVIDER=mavsdk`, explicitly set `VEHICLE_SOURCE=px4_hardware`, and configure `MAVSDK_SYSTEM_ADDRESS` for the reviewed serial or UDP link (for example a reviewed `serial:///dev/ttyACM0:57600`). Actual port, baud rate, PX4 parameters, MAVLink signing, power, failsafes, and airworthiness require hardware-specific review and real bench/flight validation.

## Troubleshooting

- `ModuleNotFoundError: mavsdk_grpc`: install `requirements-vehicle.txt`; it is intentionally optional.
- Always disconnected: confirm SITL is running, UDP 14540 reaches the client namespace, and the address begins with `udpin://`.
- Telemetry queued but absent in PostgreSQL: run `python scripts/deliver_outbox.py` and verify `BACKEND_URL` ends in `/api/detections`.
- Values become unavailable: the last snapshot exceeded `VEHICLE_STATE_MAX_AGE_SECONDS`; stale coordinates are intentionally not attached.
- Backend remains healthy while vehicle is unavailable: this is expected. Vehicle status is a degraded subsystem, not backend health.
