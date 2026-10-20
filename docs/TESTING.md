# Testing the Perception-to-Database Pipeline

Run these commands in PowerShell from the `Disaster` project root.

## One-time development setup

```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements-dev.txt
npm.cmd --prefix backend install
```

Start Docker Desktop, then start this project's isolated PostGIS service:

```powershell
docker compose up -d database
```

Migrations are applied automatically when the named development volume is first initialized. For an existing volume, apply new additive migrations explicitly:

```powershell
docker compose exec -T database psql -v ON_ERROR_STOP=1 -U disaster -d disaster -f /docker-entrypoint-initdb.d/003_sitl_missions.sql
```

The default host port is `55432`; the container still uses port `5432` internally.

## All milestone tests

```powershell
$env:TEST_DATABASE_URL='postgresql://disaster:local-development-only@127.0.0.1:55432/disaster'
.\.venv\Scripts\python.exe -W error::ResourceWarning -m unittest discover -s ai\tests -v
npm.cmd --prefix backend test
npm.cmd --prefix backend run test:integration
npm.cmd --prefix dashboard run lint
npm.cmd --prefix dashboard run build
npm.cmd --prefix backend audit --omit=dev
npm.cmd --prefix dashboard audit
```

The Python suite includes the live detection/evidence and telemetry outbox → Express → PostgreSQL tests when `TEST_DATABASE_URL` is set. Without it, those two integration tests are skipped; camera hardware is never required.

## Run the API with PostgreSQL

```powershell
$env:DATABASE_URL='postgresql://disaster:local-development-only@127.0.0.1:55432/disaster'
npm.cmd --prefix backend start
```

In a separate PowerShell window, retry due events without starting the camera:

```powershell
.\.venv\Scripts\python.exe scripts\deliver_outbox.py
```

## Stop the development service

```powershell
docker compose down
```

Do not add `-v` unless you intentionally want to delete the development database volume. None of these commands accesses physical disks, camera hardware, or flight hardware.

## Vehicle provider regression without PX4

The normal Python suite creates the default provider, snapshots it, and shuts it down without importing MAVSDK or opening a vehicle connection. This is the automated no-PX4 regression boundary; the camera script itself is not launched on a PC that has no Hawkeye device.

Optional live PX4 SITL telemetry and autonomous waypoint validation steps are in [PX4_SITL.md](PX4_SITL.md). They are manual because this repository does not install PX4/Gazebo or alter OS-level simulation dependencies. Automated MAVSDK tests use fakes and never arm a real or simulated vehicle.

