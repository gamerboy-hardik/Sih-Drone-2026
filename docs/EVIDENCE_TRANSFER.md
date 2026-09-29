# Offline-Safe Evidence Transfer

Detection metadata keeps its existing `POST /api/detections` JSON contract. Each new outbox row also records the local JPG path and an independent evidence-delivery state.

The delivery order is:

1. Persist the detection event and local evidence path in SQLite.
2. Deliver metadata through the existing idempotent detection endpoint.
3. After metadata acknowledgement, upload the JPG with multipart `PUT /api/evidence/:filename`.
4. Mark evidence delivered only after a 2xx response.
5. Before upload, require a regular, non-empty file with JPEG `FFD8` start and `FFD9` end signatures.
6. On a network/server failure for valid evidence, retain the row and apply the existing bounded exponential-backoff policy.
7. If local evidence is missing, zero bytes, corrupt, or has an invalid filename, mark it logically `quarantined` with a timestamp and reason. It is excluded from future retries and is never marked uploaded.

The backend accepts JPEG files up to 10 MiB by default. It validates the URL filename, extension, multipart MIME type, JPEG signature, and optional SHA-256 header. A retry with the same filename and bytes returns a duplicate acknowledgement without writing another file. The same filename with different bytes returns HTTP 409 and does not overwrite the original. `GET /api/evidence/:filename` is unchanged and serves the same backend evidence directory used by the dashboard.

No PostgreSQL migration is required. Existing SQLite outboxes gain `evidence_status` and `evidence_quarantined_at` automatically when `Outbox` next opens them. Quarantine does not delete or move a file and does not alter the already-delivered detection metadata.

## Windows backend

Run in PowerShell:

```powershell
Set-Location 'C:\Users\paltr\OneDrive\Dokumen\New project\Disaster'
docker compose up -d database
npm.cmd --prefix backend install
$env:DATABASE_URL='postgresql://disaster:local-development-only@127.0.0.1:55432/disaster'
$env:MAX_EVIDENCE_BYTES='10485760'
npm.cmd --prefix backend start
```

When `EVIDENCE_DIR` is unset, the backend uses the existing project directory at `logs/evidence`. If an override is needed, set it to an absolute path.

## Raspberry Pi real Hawkeye check

First verify the camera device rather than assuming it permanently:

```bash
cd /home/trushal/Disaster
v4l2-ctl --list-devices
source venv/bin/activate
export CAMERA_DEVICE=/dev/video0
export BACKEND_URL=http://192.168.1.9:3000/api/detections
python ai/person_detection.py
```

Replace `/dev/video0` with the verified Hawkeye V4L2 device and replace `192.168.1.9` if the Windows PC address differs. Present one person to the camera, wait for the detection/evidence delivery messages, then press `q` in the OpenCV window.

If the backend was unavailable or an upload remains queued, retry without rerunning inference:

```bash
cd /home/trushal/Disaster
source venv/bin/activate
export BACKEND_URL=http://192.168.1.9:3000/api/detections
python scripts/deliver_outbox.py
```

The command prints separate `evidence_failed` (transient, still queued) and `evidence_quarantined` (permanent local failure) counts. It exits non-zero for either condition. Inspect quarantined reasons without changing the database:

```bash
sqlite3 logs/outbox.sqlite3 \
  "SELECT detection_id, evidence_path, evidence_status, evidence_quarantined_at, evidence_last_error FROM outbox WHERE evidence_status = 'quarantined';"
```

The two known zero-byte JPG cases will transition to `quarantined` the next time they become due for evidence delivery. Their detection metadata remains delivered; no replacement image is fabricated.

## Verify on Windows and in the dashboard

In another PowerShell window:

```powershell
$latest = (Invoke-RestMethod 'http://127.0.0.1:3000/api/detections?limit=1').detections[0]
$latest | Format-List detection_id,timestamp,evidence_image
$evidenceUrl = "http://127.0.0.1:3000/api/evidence/$($latest.evidence_image)"
Invoke-WebRequest $evidenceUrl -OutFile (Join-Path $env:TEMP $latest.evidence_image)
Get-Item (Join-Path $env:TEMP $latest.evidence_image)
```

To verify the existing dashboard rendering:

```powershell
Set-Location 'C:\Users\paltr\OneDrive\Dokumen\New project\Disaster'
$env:NEXT_PUBLIC_API_BASE_URL='http://127.0.0.1:3000/api'
npm.cmd --prefix dashboard install
npm.cmd --prefix dashboard run dev -- --port 3001
```

Open `http://127.0.0.1:3001/detections/<detection_id>` using the `detection_id` printed above. The detail page uses the preserved `GET /api/evidence/:filename` route.

