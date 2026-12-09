# Railway Deployment

The cloud deployment hosts the web dashboard, API, PostGIS database, and uploaded evidence. PX4 SITL and the camera/detector remain on the PC and Raspberry Pi; Railway cannot reach private hotspot IP addresses or run the local WSL simulator.

## Services

Create three services in one Railway environment:

1. **Postgres** — use Railway's Postgres service and enable the `postgis` extension.
2. **Backend** — use the repository root as the source directory and set `RAILWAY_DOCKERFILE_PATH=Dockerfile.backend`. Reference `DATABASE_URL` from the Postgres service. Mount a persistent Railway volume at `/data` so JPEG evidence under `/data/evidence` survives deployments. Set `BACKEND_INGEST_TOKEN` to a random secret and `CORS_ORIGIN` to the dashboard domain.
3. **Dashboard** — use the repository root and set `RAILWAY_DOCKERFILE_PATH=Dockerfile.dashboard`. Set `NEXT_PUBLIC_API_BASE_URL` to `https://<backend-domain>/api` before building. Generate a public domain for this service.

The backend listens on Railway's injected `PORT`, runs the numbered SQL migrations at startup, and exposes `/api/health` as its health endpoint. The dashboard listens on the injected `PORT`.

`DEPLOYMENT_MODE=cloud` is set in the Railway backend image. In this mode status reports edge services as local-only and rejects launcher start/stop/configuration requests. Railway is not a host for WSL, the Pi camera, or PX4 SITL. Mission drafts and stored records remain available on the web; mission execution requires the local ground-station runtime.

## Data and access boundary

The upload endpoint accepts detection JSON and JPEG evidence only when the request includes the configured bearer token. Do not set the Raspberry Pi's backend URL to Railway until its `BACKEND_INGEST_TOKEN` matches the Railway value and the operator approves cloud transfer of camera evidence. Existing Windows/Pi evidence is not included in Railway deploy archives. The dashboard's read APIs are public; do not upload personal or sensitive evidence until dashboard access control is enabled.

The backend's launcher does not make Railway a flight-control host. Keep mission execution on the local SITL PC, and leave physical flight control disabled.

## Cost and persistence

Railway bills for service usage, storage, and egress according to the account plan. The database and evidence volume persist independently of application container deployments. Review the account usage limits and configure backups before relying on Railway as the only copy of evidence.
