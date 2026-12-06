"""Bounded-retry HTTP client for companion mission command state."""

from __future__ import annotations

import json
import os
import time
from typing import Any
from urllib import error, request

from .model import Mission


def api_root(backend_url: str) -> str:
    value = backend_url.rstrip("/")
    for suffix in ("/detections", "/telemetry"):
        if value.endswith(suffix):
            return value[: -len(suffix)]
    return value


class MissionApiError(RuntimeError):
    pass


class MissionApiClient:
    def __init__(self, backend_url: str, *, timeout_seconds: float = 5, attempts: int = 3, backoff_seconds: float = 0.5) -> None:
        self.base_url = api_root(backend_url)
        self.timeout_seconds = max(0.1, timeout_seconds)
        self.attempts = max(1, attempts)
        self.backoff_seconds = max(0, backoff_seconds)

    def claim(self) -> Mission | None:
        payload = self._request("POST", "/missions/claim", {"environment": "px4_sitl"}, empty_ok=True)
        return None if payload is None else Mission.from_dict(payload)

    def get(self, mission_id: str) -> dict[str, Any]:
        payload = self._request("GET", f"/missions/{mission_id}")
        if not isinstance(payload, dict):
            raise MissionApiError("mission response was not an object")
        return payload

    def update_status(
        self, mission: Mission, status: str, *, current: int = 0, total: int | None = None, error_message: str | None = None,
    ) -> dict[str, Any]:
        payload = self._request("PATCH", f"/missions/{mission.id}/status", {
            "execution_token": mission.execution_token, "status": status,
            "progress_current": current, "progress_total": len(mission.waypoints) if total is None else total,
            "error": error_message,
        })
        if not isinstance(payload, dict):
            raise MissionApiError("status response was not an object")
        return payload

    def _request(self, method: str, path: str, body: dict[str, Any] | None = None, *, empty_ok: bool = False) -> Any:
        encoded = None if body is None else json.dumps(body).encode("utf-8")
        headers = {} if encoded is None else {"Content-Type": "application/json"}
        token = os.environ.get("BACKEND_INGEST_TOKEN", "").strip()
        if token:
            headers["Authorization"] = f"Bearer {token}"
        last_error: Exception | None = None
        for attempt in range(self.attempts):
            try:
                response = request.urlopen(
                    request.Request(f"{self.base_url}{path}", data=encoded, headers=headers, method=method),
                    timeout=self.timeout_seconds,
                )
                with response:
                    if response.status == 204 and empty_ok:
                        return None
                    return json.loads(response.read().decode("utf-8"))
            except error.HTTPError as exc:
                details = exc.read().decode("utf-8", errors="replace")
                if 400 <= exc.code < 500:
                    raise MissionApiError(f"mission API rejected request ({exc.code}): {details}") from exc
                last_error = exc
            except (error.URLError, TimeoutError, json.JSONDecodeError) as exc:
                last_error = exc
            if attempt + 1 < self.attempts:
                time.sleep(self.backoff_seconds * (2 ** attempt))
        raise MissionApiError(f"mission API unavailable after {self.attempts} attempts: {last_error}")
