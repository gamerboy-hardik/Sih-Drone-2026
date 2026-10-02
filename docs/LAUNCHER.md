# One-click startup

The launcher is a control plane over the existing detector, SQLite outbox, Express API, PostgreSQL/PostGIS, PX4 SITL workers, and dashboard. It does not replace their APIs or data paths. The dashboard and backend stay available after **Stop System** so the operator can inspect status and start again.

## Architecture

```text
Windows /launcher -> Express orchestrator -> Docker PostgreSQL/PostGIS
                         |              -> WSL2 PX4/Gazebo + existing workers
                         `-> authenticated fixed-action API -> Raspberry Pi
                                                              | camera/ADB health
                                                              | person_detection.py
                                                              ` physical telemetry
```

Configuration is stored in ignored `logs/launcher-config.json`. Tokens are never written there or to Git; the control token can be retained transiently in the browser tab's session storage. Logs are under ignored `logs/launcher/`.

## Setup and normal startup

Windows PowerShell, from the repository root:

```powershell
npm.cmd --prefix backend install
npm.cmd --prefix dashboard install
$env:PI_AGENT_TOKEN='<same-random-32+-character-token-used-on-pi>'
$env:LAUNCHER_CONTROL_TOKEN='<different-random-32+-character-token>'
.\scripts\start_launcher.ps1
```

On the Pi:

```bash
cd /home/trushal/Disaster
export PI_AGENT_TOKEN='<same-random-32+-character-token-used-on-windows>'
export PI_AGENT_HOST=0.0.0.0
.venv/bin/python scripts/pi_agent.py
```

Allow TCP 8765 only from the trusted LAN/Windows host. For unattended use, create a systemd unit with `ExecStart=/home/trushal/Disaster/.venv/bin/python /home/trushal/Disaster/scripts/pi_agent.py` and supply `PI_AGENT_TOKEN` from a root-readable environment file outside Git. The agent requires bearer authentication, caps request bodies, validates all fields, and provides no arbitrary-command endpoint.

Open `http://127.0.0.1:3001/launcher`, enter `LAUNCHER_CONTROL_TOKEN`, select a profile, and press **Start System**. When no token is configured, mutations fail closed to non-loopback clients and are available only on the same PC; production/LAN use should always configure the token. `waiting` means an expected signal has not arrived; `degraded` means useful services run but a health check is incomplete. **Stop System** stops only launcher-owned runtime processes. **Restart Failed** retries the validated profile. `.\scripts\stop_launcher.ps1` closes the Windows control plane itself.

## Camera profiles and Android USB

- **Hawkeye / V4L2:** the Pi validates `/dev/video0` (or another `/dev/videoN`) and passes it through the existing `CAMERA_DEVICE` mechanism.
- **Android USB:** the Pi—not Windows—checks `adb devices`, requires an authorized phone, applies `adb forward tcp:8080 tcp:8080`, probes the stream, then supplies its URL through `CAMERA_DEVICE`.
- **Network/IP camera:** the Pi probes the configured HTTP(S) URL and passes the same URL to OpenCV.
- **No camera:** no detector or evidence producer starts; those states intentionally show `waiting`.

Pi-side USB diagnostics:

```bash
adb devices
adb forward tcp:8080 tcp:8080
curl --max-time 5 --range 0-1 http://127.0.0.1:8080/video
```

## PX4 SITL mode

The orchestrator starts, in order, the existing WSL PX4/Gazebo command, `scripts/vehicle_telemetry.py`, and `scripts/mission_worker.py`. Mission endpoints become executable only while the launcher-owned SITL mission worker is active. Defaults use telemetry UDP 14550 and mission UDP 14540; adjust Advanced settings to match the streams validated on this machine. See `docs/PX4_SITL.md` for detailed setup.

The Pi is optional for no-camera SITL. With a camera, Pi perception uses `VEHICLE_PROVIDER=none`; WSL remains the telemetry source.

## Physical Pixhawk mode

Physical mode is **monitor only**. Startup never starts the mission worker and never issues arm, takeoff, movement, motor, or mission commands. With a camera, the detector collects read-only MAVSDK telemetry. Without a camera, the Pi starts the existing telemetry worker. Backend mission execution remains fail-closed as `unavailable`. Flight actions require the existing separate explicit safety flow and are outside launcher startup.

## Troubleshooting

- `401 launcher_authorization_required`: use loopback or enter the backend's `LAUNCHER_CONTROL_TOKEN`.
- Pi authentication failure: set the exact same 32+ character `PI_AGENT_TOKEN` on Windows and Pi and restart both.
- Android unauthorized: unlock the phone, accept its ADB fingerprint, and run `adb devices` on the Pi.
- Database failed: run `docker compose up -d database`, `docker compose ps`, then inspect `docker compose logs database`.
- Dashboard failed: inspect `logs/launcher/dashboard.stderr.log`; the default port is 3001.
- SITL waiting/degraded: verify WSL paths and MAVLink streams using `docs/PX4_SITL.md`.
- Detector exits: inspect `logs/launcher/pi-ai_detector.log` on the Pi. The existing SQLite retries and evidence quarantine remain intact.

## Manual fallback commands

```powershell
docker compose up -d database
$env:DATABASE_URL='postgresql://disaster:local-development-only@localhost:55432/disaster'
npm.cmd --prefix backend start
npm.cmd --prefix dashboard run dev -- -p 3001
```

Pi Hawkeye fallback:

```bash
cd /home/trushal/Disaster
export CAMERA_DEVICE=/dev/video0
export BACKEND_URL=http://WINDOWS_PC_IP:3000/api/detections
.venv/bin/python ai/person_detection.py
```

For SITL fallback, use the commands in `docs/PX4_SITL.md`. Never use the SITL mission-worker commands for a physical aircraft.
