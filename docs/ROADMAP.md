# Roadmap

Progress is evidence-based. “Code complete” and “hardware verified” are separate gates.

## Phase 0 — storage recovery

- Human performs offline filesystem repair.
- Replace suspect storage before operational use.
- Record model and backup checksums on reliable media.

## Phase 1 — repository recovery

- Inventory restored artifacts and exclude generated/dependency directories.
- Preserve the proven event schema and ONNX math with regression tests.
- Rebuild environments from manifests.

## Phase 2 — reliable first milestone

- Modular V4L2 discovery/capture and YOLO preprocessing/post-processing.
- Atomic evidence/event persistence.
- Durable offline outbox with retry and idempotent delivery.
- Validated Express API.
- PostgreSQL/PostGIS migrations and repository tests.
- Deterministic PC simulator.
- Dashboard for health, missions, detections, evidence, map, and telemetry.

Exit gate: the end-to-end flow works on a PC in simulation and is separately re-verified on the Pi with the Hawkeye camera. Each status is recorded independently.

## Phase 3 — telemetry and flight-controller integration

- Common telemetry interface with null/no-fix semantics.
- NEO-M8N integration and real-fix testing.
- PX4 SITL plus MAVSDK high-level commands.
- Hardware-in-the-loop tests before any restrained real-aircraft tests.

## Phase 4 — additional perception and autonomy

- Select and validate thermal hardware before implementing fusion.
- Add hazard models with explicit datasets and evaluation criteria.
- Introduce navigation only after perception, telemetry, and failsafe contracts are stable.

## Phase 5 — reporting

- Generate incident and mission reports from stored evidence.
- Consider pgvector only if semantic retrieval has a measured benefit; PostGIS remains the spatial system.

