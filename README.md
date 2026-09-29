# Disaster Response Drone

Software for an offline-first disaster-response drone companion computer. The Raspberry Pi performs perception, evidence capture, telemetry processing, and high-level mission decisions. A Pixhawk/PX4-class flight controller remains responsible for stabilization, motor control, and flight-critical failsafes.

## Current state

The project now has tested Hawkeye/YOLO event contracts, durable detection/evidence/telemetry delivery, PostgreSQL/PostGIS persistence, a live operations dashboard, and a **SITL-only** waypoint mission control path. Camera and real-aircraft behavior retain their separately documented hardware-validation status.

See [docs/IMPLEMENTATION_STATUS.md](docs/IMPLEMENTATION_STATUS.md) for the evidence-based status matrix and [docs/RECOVERY.md](docs/RECOVERY.md) before using the suspect SD card.

## PC tests

```powershell
.\.venv\Scripts\python.exe -m unittest discover -s ai\tests -v
npm.cmd --prefix backend install
npm.cmd --prefix backend test
```

See [docs/TESTING.md](docs/TESTING.md) for the exact live PostgreSQL/PostGIS and end-to-end pipeline commands. The project database uses host port `55432` by default to avoid colliding with other local PostgreSQL services.

See [docs/EVIDENCE_TRANSFER.md](docs/EVIDENCE_TRANSFER.md) for the offline-safe JPG upload flow and exact Windows/Pi verification commands.

See [docs/PX4_SITL.md](docs/PX4_SITL.md) for the optional, default-off MAVSDK vehicle provider, WSL2/PX4 SITL setup, telemetry and waypoint-flight verification, explicit simulation labeling, and the hard physical-aircraft boundary.

The backend uses an in-memory repository only when `DATABASE_URL` is absent and prints a warning because that mode loses data on restart.

## Safety boundary

This repository must not directly drive flight motors from Raspberry Pi GPIO. Mission execution fails closed unless the backend and companion worker are independently configured for `px4_sitl`; `px4_hardware` is rejected. Real-aircraft commands, storage repair, firmware flashing, and flight-controller parameter changes require deliberate human review.

