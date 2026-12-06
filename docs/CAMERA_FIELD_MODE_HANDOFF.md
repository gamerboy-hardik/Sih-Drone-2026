# Camera recovery and offline Field Mode handoff

Status: Pi application changes are on disk in `/home/trushal/Disaster`; activation in the running agent is **not verified**. No services were restarted, networking changed, credentials overwritten, packages installed, database volumes deleted, or Git operations performed. This workspace exposes no Git metadata, Windows backend/dashboard, launcher validation module/configuration, or `docs/FULL_SYSTEM_HANDOFF.md`.

## Implemented Pi changes

- `ai/camera_source.py`: `RecoveringCapture` lazily opens one client at a time. Snapshot reads have one five-second attempt per reopen. HTTP MJPEG uses FFmpeg open/read timeout properties (five seconds each), with no unbounded fallback. Six consecutive attempts sleep 1, 2, 4, 8, 8 seconds between failures. A decoded frame resets the failure budget; exhaustion ends capture. V4L2 selection is preserved.
- Camera state messages distinguish `source_unavailable`, `temporary_frame_failure`, `recovering`, `running`, and `permanently_failed`. The authenticated agent health response reads only its current detector's bounded log tail. An open handle alone no longer establishes camera health.
- `ai/person_detection.py`: exhausted acquisition returns exit code 2, with cleanup. Agent-launched detection remains headless. ONNX preprocessing/inference/postprocessing and nullable/stale vehicle coordinates remain unchanged. JPEG encoder success plus readable start/end JPEG signatures are required before logging/enqueueing an evidence event. Save failures are reported and throttled by the normal save interval. IDs now use UUID4, already accepted by the Pi event contract; verify Windows backend acceptance before activation.
- `ai/transport/worker.py`, `scripts/deliver_outbox.py`, `ai/agent/service.py`: a separately supervised, allowlisted `deliver_outbox.py --watch` process drains existing queues even after detector exit. Each cycle attempts at most 10 metadata events, 5 telemetry events, then 1 JPEG; it skips JPEGs when compact-event delivery fails and waits five seconds between cycles. Existing per-event exponential retry backoff remains capped at 300 seconds. The existing single-cycle CLI is retained. Direct detector invocation uses a background delivery thread; for delivery after that process exits, use the supervised worker or standalone `--watch` worker.
- Agent health retains existing keys and adds metadata/telemetry queue counts and delivery heartbeat/staleness. Delivery `online`/`offline` means the last attempted delivery result, not a continuous connectivity probe; `idle` means no result yet. A heartbeat older than 60 seconds or an exited worker is stale. This heartbeat describes delivery worker liveness, not aircraft telemetry freshness. Existing telemetry timestamps and nullable stale positions are preserved.
- `ai/transport/http_delivery.py`: injected retry time is now propagated to metadata failure scheduling for deterministic fault injection.
- Existing agent bearer authentication is unchanged. No flight, mission, or hardware safety code changed. `scripts/install_launcher.ps1` still separates SITL telemetry UDP 14550 and missions UDP 14540. No installer was executed.

The old camera preflight helper remains for compatibility, but network startup no longer calls it from the agent request. Acquisition and reconnection happen in the detector child. Android USB preparation retains its existing bounded ADB device/forward commands.

## Validation and actual evidence

Final validation: **80 passed, 2 database tests skipped**, with the two separately documented sandbox-limited cases excluded. See `/tmp/raksha-validated-tests.log`. The sandbox-compatible test runner is `/tmp/raksha-run-validation.py`; run `.venv/bin/python -B /tmp/raksha-run-validation.py` in this session. New regression tests live in `ai/tests/test_camera_recovery.py` and `ai/tests/test_delivery_recovery.py`; existing detector/agent tests were updated for the changed lifecycle.

Software tests cover connection refusal, reopen after temporary outage, timeout arguments, release-before-reopen (one client), persistent failure, recovery-budget reset, exit code/cleanup, encoder false/exception/missing/truncated files, independent delivery after camera exit, heartbeat/staleness, authentication, queue retry cap, compact-event priority, SQLite reopen/migration, duplicate enqueue and lost acknowledgements at both `192.168.1.9` and `10.10.10.1` endpoints. The fault-injected receiver deliberately implements idempotency and retains one logical metadata record and one evidence object. This validates Pi replay behavior, **not** the inaccessible Windows backend implementation. HTTP transport remains at least once; logical exactly-once requires backend uniqueness/upsert by detection ID and idempotent evidence storage.

Two PostgreSQL pipeline tests are skipped without `TEST_DATABASE_URL` and psycopg. The localhost telemetry HTTP server test was attempted and failed at socket creation with `PermissionError: [Errno 1] Operation not permitted`. A full suite attempt timed out after 35 seconds during shutdown following the existing async mission-worker test, which had printed `ok`; no mission code was altered. These two sandbox-limited cases are excluded by the temporary runner, not silently marked passed. Backend tests, frontend checks, launcher configuration migration, and actual PostgreSQL deduplication cannot run without the Windows source/test environment.

Read-only actual data checks found two metadata rows delivered and two evidence rows delivered. Both existing JPEGs decode (71,932 and 70,104 bytes). Existing detector logs show two metadata acknowledgements and two JPEG acknowledgements followed by connection refusal. Re-running CPU ONNX inference against the saved first image produced shape `(1, 84, 8400)`, one person, maximum confidence 0.889. This reused a stored genuine image; it was **not a new camera detection or dashboard check**.

Temporary write/flush/fsync checks passed in `logs`, `logs/evidence`, and `logs/launcher`; existing data was not modified. Storage showed approximately 47 GiB free. The readable kernel error log showed no EXT4/MMC/I/O errors at the time checked. It did contain unrelated USB HID, firmware-query and Wi-Fi errors; their causes were not investigated. Systemd access is denied, `vcgencmd get_throttled` cannot open `/dev/vcio_gencmd`, and TCP attempts to Pi SSH, Pi agent and Windows backend are denied by sandbox policy. These restrictions do not establish hardware or service failure. Live agent credentials are inaccessible, so actual authenticated health cannot be reconfirmed here; deterministic authentication tests pass.

No requests were sent to the phone: operator confirmation that IP Webcam is active has not arrived.

## Field Mode integration still requiring the Windows project

Preserve the existing Normal/Field schema; do not invent a replacement or overwrite the saved configuration. The available installer explicitly references `network.mode == 'field'` and runtime Pi address `10.10.10.2`, but the backend validation/defaults/dispatch implementation and saved configuration are unavailable here.

The approved dedicated plan is ground station **10.10.10.1/24**, Pi **10.10.10.2/24**. Once an operator separately approves and establishes the physical local IP link, Field runtime requests should use `http://10.10.10.2:8765` and delivery should use `http://10.10.10.1:3000/api/detections`. Retain the server-side agent token. No interface addresses, DHCP, routing, firewall or working 192.168.1.x configuration were changed. Endpoint transport is software-tested for both LAN and Field addresses; physical reachability and the Windows mode switch are not verified.

The phone must also remain reachable from the Pi. Do not assume the current `http://192.168.1.8:8080/shot.jpg` becomes reachable on a dedicated 10.10.10.x link. A separately reachable camera LAN or the existing Android USB forwarding path may provide that connection; make no automatic phone/network changes.

Pi inference/outbox operation uses local assets and requires no public internet. Full dashboard offline readiness still needs audit of Windows assets/map tiles/fonts, local PostgreSQL, binding/configuration validation, online/offline UI, heartbeat presentation and stale telemetry indicators. Missing coordinates must remain null. Validate Normal-to-Field-to-Normal migration without losing existing settings or secrets.

## Radio interface and estimated bandwidth

Prefer a transparent **IP radio bridge** presented as Ethernet or USB networking so the existing HTTP agent and durable delivery queues remain the application interface. Keep compact telemetry/metadata ahead of evidence; a raw serial MAVLink telemetry link alone does not carry the current HTTP/JPEG pipeline. Do not add MQTT or LoRa to production as part of this work.

Observed compact metadata is about 726 bytes/event. At the maximum existing save cadence of one event every two seconds, that is about **2.9 kbit/s** payload. A representative test telemetry JSON is 358 bytes every five seconds: about **0.57 kbit/s** payload. Observed JPEGs average about 71 kB: at one every two seconds they require about **284 kbit/s** before HTTP/TCP/radio overhead, retries, and any separate MAVLink stream. These are estimates, not measured radio throughput. A usable link budget around **1 Mbit/s or more** leaves margin for this illustrative evidence rate; actual sizing must use measured event rates and loss. Severe bandwidth constraints require slower/deferred JPEG uploads; this implementation limits batches and yields on compact-event failure but does not implement radio QoS or strict byte-rate shaping.

For a separate MAVLink budget, framing adds 12 bytes per MAVLink 2 packet (25 with signing), in addition to payload and network/radio overhead: https://mavlink.io/en/about/faq.html . Measure the configured message rates rather than assuming a fixed telemetry bandwidth.

A 5 km target requires two physical compatible radios, appropriate antennas/mounting/power, an established IP link, sufficient measured link margin/line of sight, and field measurements of throughput, loss and latency. No 5 km test or range achievement is claimed.

## Operator next actions

1. Make the Windows backend/dashboard/launcher source and test environment accessible. Review new camera state values, additive health fields and UUID event acceptance; finish config migration, backend deduplication and offline UI tests there.
2. Review the Pi-only changes before activation. Existing services were left running, and no agent restart/reconcile/start/stop action was issued. Use an operator-controlled maintenance window to load the updated agent; do not restart a working service merely to complete this handoff. Preserve credentials and saved launcher configuration. Review current children first because the agent's process registry is in memory and it does not adopt old children after restart.
3. Confirm IP Webcam is active at `http://192.168.1.8:8080/shot.jpg` and no competing client is capturing. Use the existing authenticated launcher profile with ground station `192.168.1.9`, confirm `[CAMERA] running`, and verify one **new** real detection ID, metadata acknowledgement, evidence upload, PostgreSQL record and dashboard JPEG. Avoid simultaneous capture clients and extended phone stress tests.
4. From an authorized host, rerun `.venv/bin/python -B -m unittest discover -s ai/tests -v`, backend/database tests against an isolated test database, frontend checks, authenticated `/v1/health`, firmware throttling and kernel storage-error checks. Do not repair a mounted root filesystem.
5. Only after separate interface-change approval, establish the dedicated Field link and verify the existing mode switch end to end. Keep the working LAN path until remote access through the dedicated link has been verified. Radio testing remains a later physical validation step.

## Files changed

1. `ai/camera_source.py`
2. `ai/person_detection.py`
3. `ai/agent/service.py`
4. `ai/transport/http_delivery.py`
5. `ai/transport/worker.py` (new)
6. `scripts/deliver_outbox.py`
7. `ai/tests/test_person_detection.py`
8. `ai/tests/test_pi_agent.py`
9. `ai/tests/test_camera_recovery.py` (new)
10. `ai/tests/test_delivery_recovery.py` (new)
11. `docs/CAMERA_FIELD_MODE_HANDOFF.md` (new)

A review patch is stored at `/tmp/raksha-review/pi-changes.patch`; original versions of the seven edited existing files are retained beside it for this session. New files are included in the patch. Existing files retain their original CRLF convention.

## Windows integration review — 2026-10-20

The 11-file Pi handoff was read from source and merged into the current Windows tree without replacing newer launcher/dashboard work. Review found two integration hazards and corrected them:

- The Pi camera health vocabulary (`source_unavailable`, `temporary_frame_failure`, `recovering`, `permanently_failed`) is now translated into the launcher's supported state vocabulary, so reconciliation cannot throw on a valid recovery state and a decoded frame immediately restores `running`.
- The camera-independent delivery loop now holds an OS advisory lock tied to the SQLite outbox. This prevents a manual detector and the Pi-agent worker from concurrently sending the same queue; the operating system releases the lock after a crash.

Field mode now applies `10.10.10.2:8765` to authenticated Pi-agent calls and `10.10.10.1:3000/api/detections` to Pi and WSL workers at runtime without overwriting the saved Normal-mode endpoints. The launcher status exposes queue counts, last metadata acknowledgement, Pi latency and conservative online/degraded/offline state. It still does not configure Windows/Pi network interfaces or prove a 5 km radio link; those remain explicit field-installation and hardware-validation tasks.

Verified results after integration:

- Windows Python suite: 86 passed, including 2 live PostgreSQL pipeline tests.
- Raspberry Pi Python suite: 86 passed, 2 skipped because the Pi test process was not given the Windows `TEST_DATABASE_URL`.
- Backend/API/launcher suite: 48 passed.
- PostgreSQL/PostGIS suite: 12 passed.
- Dashboard ESLint and production build/typecheck: passed.
- `git diff --check`: passed (line-ending warnings only).

At the time of the integration review, the synchronized source was present on the Pi but the systemd agent had deliberately not yet been restarted. The subsequent bounded live attempt is recorded below.

### Bounded live attempt — 2026-10-20

After operator approval, only `disaster-pi-agent.service` was restarted and authenticated health returned HTTP 200 with the new queue/delivery schema. The Windows backend/dashboard PIDs and the WSL PX4, telemetry and mission-worker PIDs remained unchanged.

One network-camera run was started for `http://192.168.1.8:8080/shot.jpg`. The detector reported `source_unavailable`, entered `recovering`, exhausted exactly one six-attempt recovery budget, reported `permanently_failed`, and exited with its intended failure state. The independent delivery worker remained running until the authenticated Pi stop action ended the bounded test. No second camera run or service restart was attempted.

No new frame was decoded, so no genuine new detection could be created. The Pi outbox remained at 2 rows/2 evidence JPEGs, PostgreSQL remained at 972 detections with `20261020_165933_597923` still latest, and that existing evidence continued to return HTTP 200. The dashboard routes remained HTTP 200, but a new dashboard detection could not be verified because none was generated. After cleanup the Pi agent remained active, no detector/delivery child remained, power throttling was `0x0`, and no matching EXT4/MMC/I/O error was found.

### Successful bounded end-to-end attempt — 2026-10-20

After the operator confirmed that IP Webcam was reachable, authenticated Pi-agent health and Windows backend/database health passed. Only the Pi detector and independent delivery worker were started. The first decoded frame changed camera recovery state from `source_unavailable` to `running`; the genuine ONNX detector then reported one person and created exactly one new event, `b894ff05-09c2-4981-a120-f1c8ad4a39ea`. A bounded watcher stopped the detector immediately after that first SQLite insertion.

The Pi outbox delivered both metadata and evidence with zero failed attempts. The evidence file is a valid 1024×768 JPEG of 86,488 bytes. PostgreSQL contains exactly one detection row and one detection-object row for the ID, with `person_count=1`. The evidence API returned HTTP 200 and its SHA-256 exactly matched the Pi file. A deliberate retry of the same metadata received HTTP 200 with `duplicate=true`; PostgreSQL still contained one logical detection. The production dashboard `/detections` page visibly showed this ID as its newest card with `PEOPLE 1` and `RGB EVIDENCE · TRANSFERRED`.

Cleanup used the authenticated Pi stop endpoint. No detector or delivery-worker child remains; the Pi agent is active, throttling is `0x0`, and no matching EXT4/MMC/I/O error was found. Windows backend/dashboard and the existing PX4, telemetry, and mission-worker processes retained their original PIDs throughout the test.
