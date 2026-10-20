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
.\scripts\install_launcher.ps1 -PiHost '<normal-pi-ip-or-hostname>'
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

The backend automatically reads `config/launcher-secrets.env`. No routine token export, copy, or portal entry is required. Select the profile and press **Start System**. If DHCP changes the Pi IP, change only **Raspberry Pi agent URL** in the portal; the persistent credential remains valid. The configured WSL backend URL must be reachable from `Ubuntu-24.04`—use the Windows LAN address or a resolvable ground-station hostname, not WSL loopback.

## Laptop-only presentation mode

This profile deliberately bypasses the Raspberry Pi and any vehicle runtime. It uses the existing Windows backend/dashboard, real YOLO11n ONNX model, SQLite durable outbox, evidence directory, and PostgreSQL/PostGIS persistence.

One-time Windows inference setup:

```powershell
.\.venv\Scripts\python.exe -m pip install -r requirements-pi.txt
```

In `/launcher`, select:

- Camera: **Laptop + Android IP Webcam (no Pi)**
- Camera stream URL: the phone's current `http://<phone-ip>:8080/video` MJPEG endpoint
- Vehicle: **No vehicle / laptop presentation**

Press **Start System**. The portal includes a raw phone-stream preview so the operator can distinguish camera reachability from AI output. The detector runs headlessly on Windows with `VEHICLE_PROVIDER=none`; it never invents GPS or telemetry. Only actual YOLO inference produces detection rows and evidence. If the phone is unavailable, startup continues with backend/dashboard healthy, camera/AI visibly degraded or waiting, and existing evidence remains accessible. Correct the URL and use **Recover Failed / Changed** or press **Start System** again.

The launcher credential file is optional for this profile. A missing credential disables Pi-controlled modes but no longer blocks the Windows control plane.

On every backend start, the log reports whether the Pi credential was loaded from the ignored local secret file, inherited only as an environment fallback, or missing. It never logs the credential value. The launcher log also reports the selected network profile and effective Pi target. Normal mode uses the saved Pi URL; Field mode intentionally overrides it with `http://10.10.10.2:8765`.

`waiting` means an expected signal has not arrived; `degraded` means useful services run but a health check is incomplete. A WSL service is reported `running` only after its launcher-owned child survives a startup grace period. Runtime polling turns exited owned processes into `failed` with the exit reason. **Stop System** clears only launcher-owned process records; the next start creates fresh children with current configuration. **Recover Failed / Changed** restarts only dead or configuration-stale workers while reusing healthy launcher-owned workers. `.\scripts\stop_launcher.ps1` closes the Windows control plane itself.

### Restart reconciliation

The launcher rediscovers actual liveness after a backend/control-plane restart; it does not restore old service cards from persisted state. The authenticated Pi agent checks only the fixed detector and telemetry scripts under the configured Pi project root, probes the configured camera, and reads pending/quarantined evidence counts from the durable outbox. WSL discovery requires both a unique expected command signature and the configured working directory before PX4, telemetry, or mission-worker processes can be adopted. Discovered processes are marked `owned`, `reconciled`, or `external`. Stop System can terminate owned or safely reconciled processes, but never ambiguous or unrelated external matches. Temporary Pi/WSL inspection failures show waiting/degraded and recover automatically on a later successful health refresh.

## Field network (offline/disaster mode)

Select **Network Mode → Field** to use the dedicated private link. This profile is deterministic and does not depend on DHCP, DNS, cloud services, or Internet access:

| Role | Address / endpoint |
|---|---|
| Windows ground station | `10.10.10.1/24` |
| Raspberry Pi / drone | `10.10.10.2/24` |
| Authenticated Pi agent | `http://10.10.10.2:8765` |
| Pi and SITL detection delivery | `http://10.10.10.1:3000/api/detections` |

The selector leaves the editable Normal endpoints intact. Field endpoints are resolved at runtime and displayed read-only. The existing Pi-agent bearer credential is still mandatory. MAVSDK telemetry and mission listeners remain exactly `udpin://0.0.0.0:14550` and `udpin://0.0.0.0:14540`.

Field mode prioritizes telemetry and detection metadata, then drains evidence JPEGs in small batches. Live video is disabled so it cannot contend with durable delivery. Detector inference and SQLite enqueueing never wait on HTTP: if the link disappears, new events and evidence remain local under `logs/outbox.sqlite3` and `logs/evidence/`; the background delivery worker continues exponential retry. After the link returns it drains metadata before evidence, using the existing `detection_id` and evidence digest idempotency rules to avoid duplicates. Invalid evidence remains quarantined rather than blocking the queue.

The launcher shows ground/Pi reachability, Pi-to-backend reachability, approximate probe latency, queued metadata/evidence counts, quarantine count, last successful metadata acknowledgement, and one of `ONLINE`, `DEGRADED`, or `OFFLINE`. `STORE-AND-FORWARD ACTIVE` confirms the durable path is selected; it does not mean an item is currently queued.

### One-time private-interface setup

Use a dedicated Ethernet/USB-Ethernet adapter or an isolated access point. Do not apply these addresses to an adapter that must retain Internet or corporate-network access. Run Windows PowerShell as Administrator, replacing the interface alias with the dedicated adapter:

```powershell
Get-NetAdapter
New-NetIPAddress -InterfaceAlias '<dedicated-field-adapter>' -IPAddress 10.10.10.1 -PrefixLength 24
New-NetFirewallRule -DisplayName 'Disaster Drone Backend (field)' -Direction Inbound -Action Allow -Protocol TCP -LocalPort 3000 -RemoteAddress 10.10.10.2
New-NetFirewallRule -DisplayName 'Disaster Drone Dashboard (field)' -Direction Inbound -Action Allow -Protocol TCP -LocalPort 3001 -RemoteAddress 10.10.10.0/24
```

On Raspberry Pi OS with NetworkManager, identify the dedicated connection and assign the Pi address without adding a gateway or DNS server:

```bash
nmcli connection show
sudo nmcli connection modify '<dedicated-field-connection>' ipv4.method manual ipv4.addresses 10.10.10.2/24 ipv4.gateway '' ipv4.dns ''
sudo nmcli connection up '<dedicated-field-connection>'
```

The exact adapter/connection names are host-specific, so the launcher deliberately does not mutate OS routing. Keep the agent bound to the private interface or restrict TCP 8765 to `10.10.10.1` with the Pi firewall.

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
- Pi returns HTTP 401/403: the network path is working but the Windows and Pi credentials do not match. Rerun the installer; do not paste the token into a terminal or UI.
- Pi request times out: check the effective target shown in the launcher error. If the Pi currently uses a DHCP/LAN address, select Normal; Field always targets `10.10.10.2`.
- Correct authenticated Pi health endpoint: `GET /v1/health`. The launcher reconciliation endpoint is authenticated `POST /v1/system/reconcile`; plain `/health` is not a supported route.
- Pi IP changed: edit only the Raspberry Pi agent URL in the portal; do not regenerate credentials.
- Pi service failure: inspect `sudo journalctl -u disaster-pi-agent.service -n 100 --no-pager`.
- AI detector code `-6`: inspect `tail -n 200 /home/trushal/Disaster/logs/launcher/pi-ai_detector.log`. The Pi agent always sets `DISASTER_HEADLESS=1`, so the detector does not initialize Qt/OpenCV windows under systemd. Do not reinstall ML packages.
- WSL telemetry cannot deliver in Normal mode: from `Ubuntu-24.04`, verify `curl http://<ground-station-lan-ip>:3000/api/health`; then confirm the worker environment contains the configured LAN URL rather than `127.0.0.1`.
- Field mode shows offline: verify `ping 10.10.10.2`, `Test-NetConnection 10.10.10.2 -Port 8765`, and on the Pi run `curl --max-time 3 http://10.10.10.1:3000/api/health`. Internet reachability is irrelevant.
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

## Manual field-network validation

Keep the aircraft disarmed and do not connect motors for this network test.

1. Configure only the dedicated adapters as above, disconnect Internet access, and verify `ping 10.10.10.2` from Windows plus `ping 10.10.10.1` from the Pi.
2. Start the Windows launcher, select **Field**, choose the intended camera/vehicle profile, and press **Start System**. Confirm the portal shows `FIELD NETWORK`, Pi/backend reachable, and `ONLINE`.
3. On the Pi, confirm the detector environment and fixed destination: `sudo systemctl status disaster-pi-agent.service` and `tr '\0' '\n' </proc/$(pgrep -f 'ai/person_detection.py' | head -1)/environ | grep -E 'BACKEND_URL|DISASTER_NETWORK_MODE|DISASTER_LIVE_VIDEO_ENABLED'`.
4. Create one ordinary test detection with the existing camera procedure. Verify it appears in `GET http://10.10.10.1:3000/api/detections?limit=1` and its JPEG loads through `/api/evidence/<filename>`.
5. Disconnect the field cable/access point. Confirm inference continues, the outbox pending count grows, the portal changes to `OFFLINE`/`DEGRADED`, and no detector process exits.
6. Reconnect the link. Confirm the portal returns to `ONLINE`, pending metadata reaches zero before evidence reaches zero, and last successful delivery advances.
7. Retry the same `detection_id` through the existing delivery path and query PostgreSQL to confirm one logical detection row remains. Do not exercise physical arming, takeoff, motor, or mission controls during this validation.
