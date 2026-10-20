"""Minimal authenticated HTTP API for allowlisted Pi service actions."""

from __future__ import annotations

import hmac
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path

from .service import PiServiceManager


def create_handler(manager: PiServiceManager, token: str):
    class Handler(BaseHTTPRequestHandler):
        server_version = "DisasterDronePiAgent/1.0"

        def _authorized(self) -> bool:
            supplied = self.headers.get("Authorization", "").removeprefix("Bearer ")
            return hmac.compare_digest(supplied, token)

        def _send(self, status: int, payload: dict) -> None:
            body = json.dumps(payload).encode("utf-8")
            self.send_response(status)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def do_GET(self) -> None:  # noqa: N802
            if not self._authorized():
                return self._send(401, {"error": "authorization_required"})
            if self.path != "/v1/health":
                return self._send(404, {"error": "not_found"})
            self._send(200, manager.status())

        def do_POST(self) -> None:  # noqa: N802
            if not self._authorized():
                return self._send(401, {"error": "authorization_required"})
            try:
                length = int(self.headers.get("Content-Length", "0"))
                if length > 32_768:
                    return self._send(413, {"error": "request_too_large"})
                body = json.loads(self.rfile.read(length) or b"{}")
                actions = {
                    "/v1/system/start": lambda: manager.start(body),
                    "/v1/system/reconcile": manager.reconcile,
                    "/v1/system/stop": manager.stop,
                    "/v1/system/restart-failed": manager.restart_failed,
                }
                action = actions.get(self.path)
                if action is None:
                    return self._send(404, {"error": "not_found"})
                self._send(200, action())
            except (ValueError, RuntimeError, OSError) as error:
                self._send(400, {"error": str(error)})

        def log_message(self, message: str, *args) -> None:
            print(f"[pi-agent] {self.address_string()} {message % args}")

    return Handler


def serve(project_root: Path, host: str, port: int, token: str) -> None:
    if len(token) < 32:
        raise ValueError("PI_AGENT_TOKEN must contain at least 32 characters")
    server = ThreadingHTTPServer((host, port), create_handler(PiServiceManager(project_root), token))
    print(f"Pi agent listening on http://{host}:{port}; fixed launcher actions only")
    server.serve_forever()
