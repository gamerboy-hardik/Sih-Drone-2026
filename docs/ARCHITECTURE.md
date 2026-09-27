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

## Intended boundaries

- `ai/camera`: discovery and frame acquisition.
- `ai/detection`: ONNX preprocessing, inference, post-processing, and drawing.
- `ai/telemetry`: common telemetry types plus simulated and real adapters.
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

