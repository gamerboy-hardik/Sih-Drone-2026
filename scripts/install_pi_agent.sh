#!/usr/bin/env bash
set -euo pipefail

PROJECT_ROOT="/home/trushal/Disaster"
SERVICE_SOURCE="$PROJECT_ROOT/deploy/systemd/disaster-pi-agent.service"
SECRET_DIRECTORY="/etc/disaster-drone"
SECRET_TARGET="$SECRET_DIRECTORY/pi-agent.env"
CREDENTIAL_FILE=""

if [[ "${1:-}" == "--credential-file" && -n "${2:-}" && $# -eq 2 ]]; then
  CREDENTIAL_FILE="$2"
else
  echo "Usage: sudo $0 --credential-file /path/to/pi-agent.env" >&2
  exit 2
fi

if [[ "${EUID}" -ne 0 ]]; then
  echo "This installer must run as root (use sudo)." >&2
  exit 1
fi
if [[ ! -f "$CREDENTIAL_FILE" ]]; then
  echo "Credential file does not exist: $CREDENTIAL_FILE" >&2
  exit 1
fi
if [[ ! -f "$SERVICE_SOURCE" ]]; then
  echo "Systemd service template does not exist: $SERVICE_SOURCE" >&2
  exit 1
fi

TOKEN_LINE="$(grep -E '^PI_AGENT_TOKEN=[A-Za-z0-9_-]{32,}$' "$CREDENTIAL_FILE" || true)"
TOKEN_COUNT="$(grep -Ec '^PI_AGENT_TOKEN=' "$CREDENTIAL_FILE" || true)"
BACKEND_TOKEN_LINE="$(grep -E '^BACKEND_INGEST_TOKEN=[A-Za-z0-9_-]{32,}$' "$CREDENTIAL_FILE" || true)"
BACKEND_TOKEN_COUNT="$(grep -Ec '^BACKEND_INGEST_TOKEN=' "$CREDENTIAL_FILE" || true)"
if [[ -z "$TOKEN_LINE" || "$TOKEN_COUNT" -ne 1 || -z "$BACKEND_TOKEN_LINE" || "$BACKEND_TOKEN_COUNT" -ne 1 ]]; then
  echo "Credential file must contain exactly one valid Pi-agent token and one valid backend-ingestion token." >&2
  exit 1
fi

install -d -m 700 -o root -g root "$SECRET_DIRECTORY"
{
  printf '%s\n' "$TOKEN_LINE"
  printf '%s\n' "$BACKEND_TOKEN_LINE"
  printf '%s\n' 'PI_AGENT_HOST=0.0.0.0'
  printf '%s\n' 'PI_AGENT_PORT=8765'
} > "$SECRET_TARGET"
chmod 600 "$SECRET_TARGET"
chown root:root "$SECRET_TARGET"
install -m 644 -o root -g root "$SERVICE_SOURCE" /etc/systemd/system/disaster-pi-agent.service
rm -f -- "$CREDENTIAL_FILE"

systemctl daemon-reload
systemctl enable --now disaster-pi-agent.service
systemctl --no-pager --full status disaster-pi-agent.service
echo "Pi agent installed. Credential is root-readable at $SECRET_TARGET."
