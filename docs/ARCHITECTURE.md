# Architecture

## Safety split

```text
Hawkeye / future thermal / GPS
              |
              v
 Raspberry Pi companion computer
 perception -> durable outbox -> API sync -> reporting
              |
       high-level MAVLink/MAVSDK commands
              |
              v
       Pixhawk / PX4 flight controller
 stabilization | motor output | flight failsafes
```

The companion computer may request high-level mission actions, but it is not the primary motor controller. Real-aircraft integration must default to disabled; simulator/SITL is the development target.

## Data path

1. A camera adapter discovers or opens an explicitly configured V4L2 device.
2. The ONNX detector preprocesses a frame, runs `CPUExecutionProvider`, and post-processes person detections.
3. Evidence and a validated event are persisted locally before network delivery.
4. A durable outbox attempts delivery with bounded exponential backoff.
5. The API validates the event and idempotently inserts it using `detection_id`.
6. PostgreSQL stores relational data; PostGIS stores real geographic fixes. Null remains the correct value when no GPS fix exists.
7. The dashboard reads stable API contracts. Simulation data is visibly identified as simulated.

## Vehicle telemetry path

`VehicleProvider` is the only interface used by detection code. The default `NullVehicleProvider` returns an unavailable snapshot and does not import MAVSDK. The optional `MavsdkVehicleProvider` owns a background asyncio loop, reconnects, and publishes immutable state snapshots from either an explicitly labeled `px4_sitl` or `px4_hardware` source.

Fresh vehicle state can enrich a detection with the aircraft latitude, longitude, and absolute altitude. Stale, disconnected, malformed, or partial fixes remain null. These coordinates locate the aircraft at detection time; they are not a projection of a person onto the ground.

Telemetry is sampled at a configurable low rate into a separate `telemetry_outbox` table in the existing SQLite file. It has independent acknowledgements and backoff, so telemetry failure cannot alter detection/evidence delivery state. `telemetry_id` makes HTTP and PostgreSQL retries idempotent.

## SITL mission command path

```text
Dashboard /missions
  -> validated Express state machine
  -> PostgreSQL mission + ordered PostGIS waypoints
  -> atomic SITL worker claim + execution token
  -> companion mission worker
  -> MAVSDK Mission API
  -> MAVLink/UDP
  -> PX4 SITL / Gazebo X500
```

Mission states are `draft`, `ready`, `uploading`, `uploaded`, `starting`, `active`, `completed`, `failed`, and `cancelled`. Drafts alone are editable. Execution request, claim, and cancellation are idempotent; worker transitions require the current execution token. The API queues commands only when `MISSION_EXECUTION_ENVIRONMENT=px4_sitl`, and the worker independently requires `VEHICLE_PROVIDER=mavsdk` plus `VEHICLE_SOURCE=px4_sitl` before it creates a MAVSDK system. This is a simulation authorization boundary, not physical-flight authorization.

The worker waits for a connection plus PX4 global/home position health, uploads ordered Mission items, arms, starts, reports progress, and configures PX4 to RTL after completion. Active cancellation uses MAVSDK pause followed by RTL. PX4 remains responsible for stabilization and failsafes. Detection coordinates never become mission waypoints automatically.

## Intended boundaries

- `ai/camera`: discovery and frame acquisition.
- `ai/detection`: ONNX preprocessing, inference, post-processing, and drawing.
- `ai/vehicle`: provider interface, sanitized state, null adapter, and optional MAVSDK adapter.
- `ai/missions`: validated mission model, bounded-retry API client, SITL guard, MAVSDK executor, and worker.
- `ai/telemetry`: telemetry wire events, separate durable queue, delivery, and rate-limited reporting.
- `ai/transport`: local outbox, retry policy, and API client.
- `backend/src`: validation, HTTP routes, services, and repositories.
- `database/migrations`: PostgreSQL/PostGIS schema managed independently of application startup.
- `shared/schemas`: versioned wire-contract documentation or generated schemas.
- `simulator`: deterministic PC-only inputs clearly marked as simulated.

## Identity and coordinates

The restored timestamp-based `detection_id` format remains supported for compatibility and is the ingestion idempotency key. New internal database rows use UUIDs. Latitude and longitude must either both be null or both be valid. A PostGIS point is created only for a real/simulated fix explicitly identified by its source.

## Deployment profiles

- **PC development:** API, PostgreSQL/PostGIS, tests, simulator, and dashboard.
- **Raspberry Pi hardware:** system OpenCV, project virtual environment with ONNX Runtime CPU, discovered V4L2 device, local outbox, and optional API sync.
- **Flight integration:** SITL by default; real serial/UDP endpoints require explicit configuration and review.

