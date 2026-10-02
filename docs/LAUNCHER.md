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

Configuration is stored in ignored `logs/launcher-config.json`. The shared Pi credential is stored in ignored `config/launcher-secrets.env` on Windows and root-owned `/etc/disaster-drone/pi-agent.env` on the Pi. Neither file is committed. Logs are under ignored `logs/launcher/`.

## One-time installation

The Pi repository and Python environment must already exist at `/home/trushal/Disaster`. From Windows PowerShell in the repository root, run:

```powershell
npm.cmd --prefix backend install
npm.cmd --prefix dashboard install
.\scripts\install_launcher.ps1 -PiHost '192.168.1.10'
```

The installer performs these one-time operations:

- Generates one 256-bit random credential, or reuses the existing local credential on rerun.
- Restricts the Windows secret file to the current Windows identity when supported.
- Transfers the credential over SSH without placing it in the SSH command line.
- Installs `/etc/disaster-drone/pi-agent.env` as root-owned mode `0600`.
- Installs and enables `disaster-pi-agent.service`, which starts `scripts/pi_agent.py` at Pi boot.
- Saves the Pi agent URL in the ignored launcher configuration.

The SSH and `sudo` password prompts are expected only during installation. The raw credential is not displayed. Allow TCP 8765 only from the Windows host or trusted LAN.

Verify once from the Pi if needed:

```bash
sudo systemctl status disaster-pi-agent.service
sudo journalctl -u disaster-pi-agent.service -n 100 --no-pager
sudo stat -c '%U %G %a %n' /etc/disaster-drone/pi-agent.env
```

## Normal startup

Power on the Pi; systemd starts the agent automatically. On Windows:

```powershell
Set-Location 'C:\Users\paltr\OneDrive\Dokumen\New project\Disaster'
.\scripts\start_launcher.ps1
Start-Process 'http://127.0.0.1:3001/launcher'
```

The backend automatically reads `config/launcher-secrets.env`. No routine token export, copy, or portal entry is required. Select the profile and press **Start System**. If DHCP changes the Pi IP, change only **Raspberry Pi agent URL** in the portal; the persistent credential remains valid. The configured WSL backend URL must be reachable from `Ubuntu-24.04`—use the Windows LAN address (currently `http://192.168.1.9:3000/api/detections`), not WSL loopback.

`waiting` means an expected signal has not arrived; `degraded` means useful services run but a health check is incomplete. A WSL service is reported `running` only after its launcher-owned child survives a startup grace period. Runtime polling turns exited owned processes into `failed` with the exit reason. **Stop System** clears only launcher-owned process records; the next start creates fresh children with current configuration. **Recover Failed / Changed** restarts only dead or configuration-stale workers while reusing healthy launcher-owned workers. `.\scripts\stop_launcher.ps1` closes the Windows control plane itself.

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

The orchestrator starts, in order, the existing WSL PX4/Gazebo command, `scripts/vehicle_telemetry.py`, and `scripts/mission_worker.py`. Mission endpoints become executable only while the launcher-owned SITL mission worker is active. The validated endpoints are fixed so an in-progress UI edit cannot be persisted: telemetry receives `MAVSDK_SYSTEM_ADDRESS=udpin://0.0.0.0:14550`, while the mission worker receives `MAVSDK_SYSTEM_ADDRESS=udpin://0.0.0.0:14540`. PX4 owns UDP 18570 and sends telemetry to 14550; its 14580 stream sends to 14540. See `docs/PX4_SITL.md` for detailed setup.

The Pi is optional for no-camera SITL. With a camera, Pi perception uses `VEHICLE_PROVIDER=none`; WSL remains the telemetry source.

## Physical Pixhawk mode

Physical mode is **monitor only**. Startup never starts the mission worker and never issues arm, takeoff, movement, motor, or mission commands. With a camera, the detector collects read-only MAVSDK telemetry. Without a camera, the Pi starts the existing telemetry worker. Backend mission execution remains fail-closed as `unavailable`. Flight actions require the existing separate explicit safety flow and are outside launcher startup.

## Troubleshooting

- Missing Windows credential: rerun `.\scripts\install_launcher.ps1 -PiHost '<pi-ip>'`; it reuses the credential when the local file exists.
- Pi authentication failure: rerun the same installer to reinstall the matching credential and systemd unit.
- Pi IP changed: edit only the Raspberry Pi agent URL in the portal; do not regenerate credentials.
- Pi service failure: inspect `sudo journalctl -u disaster-pi-agent.service -n 100 --no-pager`.
- AI detector code `-6`: inspect `tail -n 200 /home/trushal/Disaster/logs/launcher/pi-ai_detector.log`. The Pi agent always sets `DISASTER_HEADLESS=1`, so the detector does not initialize Qt/OpenCV windows under systemd. Do not reinstall ML packages.
- WSL telemetry cannot deliver: from `Ubuntu-24.04`, verify `curl http://192.168.1.9:3000/api/health`; then confirm the worker environment contains the configured LAN URL rather than `127.0.0.1`.
- Android unauthorized: unlock the phone, accept its ADB fingerprint, and run `adb devices` on the Pi.
- Database failed: run `docker compose up -d database`, `docker compose ps`, then inspect `docker compose logs database`.
- Dashboard failed: inspect `logs/launcher/dashboard.stderr.log`; the default port is 3001.
- SITL waiting/degraded: verify WSL paths and MAVLink streams using `docs/PX4_SITL.md`.
- Detector exits: inspect `logs/launcher/pi-ai_detector.log` on the Pi. The existing SQLite retries and evidence quarantine remain intact.

The Windows installer attempts user-only DACL hardening with `icacls /inheritance:r /grant:r`. This does not require `SeSecurityPrivilege`. Failure remains a warning rather than blocking startup; keep the ignored secret file within the current user's protected profile.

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

Manual execution preserves the interactive preview by default. Set `DISASTER_PREVIEW=1` explicitly to request it, or `DISASTER_HEADLESS=1` for a terminal/service run with no `imshow`, `waitKey`, or window cleanup calls.

For SITL fallback, use the commands in `docs/PX4_SITL.md`. Never use the SITL mission-worker commands for a physical aircraft.
