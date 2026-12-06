"""Allowlisted process supervision for the Raspberry Pi launcher agent."""

from __future__ import annotations

from contextlib import closing
from dataclasses import dataclass
from datetime import datetime, timezone
import json
import os
from pathlib import Path
import re
import sqlite3
import subprocess
import sys
import threading
import time
from typing import Callable
from urllib.parse import urlsplit, urlunsplit
from urllib.request import Request, urlopen

CAMERA_MODES = {"v4l2", "android_usb", "network", "none"}
VEHICLE_MODES = {"px4_sitl", "px4_hardware"}
MAVSDK_ADDRESS = re.compile(r"^(?:udpin|udpout|serial)://[A-Za-z0-9._:/?=&-]+$")
MAX_CAMERA_PROBE_BYTES = 10 * 1024 * 1024


def validate_start_request(value: object) -> dict:
    if not isinstance(value, dict):
        raise ValueError("request body must be an object")
    camera = value.get("camera")
    vehicle = value.get("vehicle")
    backend_url = value.get("backend_url")
    if not isinstance(camera, dict) or camera.get("mode") not in CAMERA_MODES:
        raise ValueError("camera.mode is unsupported")
    if camera["mode"] == "v4l2" and not re.fullmatch(r"/dev/video\d+", str(camera.get("device", ""))):
        raise ValueError("camera.device must be a /dev/videoN path")
    if camera["mode"] in {"android_usb", "network"} and not str(camera.get("url", "")).startswith(("http://", "https://")):
        raise ValueError("camera.url must be HTTP(S)")
    if not isinstance(vehicle, dict) or vehicle.get("mode") not in VEHICLE_MODES:
        raise ValueError("vehicle.mode is unsupported")
    if not MAVSDK_ADDRESS.fullmatch(str(vehicle.get("system_address", ""))):
        raise ValueError("vehicle.system_address is invalid")
    if not isinstance(backend_url, str) or not backend_url.startswith(("http://", "https://")):
        raise ValueError("backend_url must be HTTP(S)")
    return {
        "camera": {
            "mode": camera["mode"],
            "device": str(camera.get("device", "/dev/video0")),
            "url": str(camera.get("url", "http://127.0.0.1:8080/video")),
        },
        "vehicle": {"mode": vehicle["mode"], "system_address": vehicle["system_address"]},
        "backend_url": backend_url.rstrip("/"),
    }


@dataclass(frozen=True)
class ProcessSpec:
    name: str
    argv: tuple[str, ...]
    env: dict[str, str]


def build_process_specs(config: dict, project_root: Path, python: str = sys.executable) -> list[ProcessSpec]:
    """Build only known project processes. Physical mode intentionally has no mission process."""
    camera = config["camera"]
    vehicle = config["vehicle"]
    common = {"BACKEND_URL": config["backend_url"]}
    ingestion_token = os.environ.get("BACKEND_INGEST_TOKEN", "").strip()
    if ingestion_token:
        common["BACKEND_INGEST_TOKEN"] = ingestion_token
    specs: list[ProcessSpec] = []
    if camera["mode"] != "none":
        source = camera["device"] if camera["mode"] == "v4l2" else camera["url"]
        env = {**common, "CAMERA_DEVICE": source, "DISASTER_HEADLESS": "1", "DISASTER_EXTERNAL_DELIVERY": "1"}
        if vehicle["mode"] == "px4_hardware":
            env.update({
                "VEHICLE_PROVIDER": "mavsdk",
                "VEHICLE_SOURCE": "px4_hardware",
                "MAVSDK_SYSTEM_ADDRESS": vehicle["system_address"],
            })
        else:
            env["VEHICLE_PROVIDER"] = "none"
        specs.append(ProcessSpec("ai_detector", (python, str(project_root / "ai" / "person_detection.py")), env))
    elif vehicle["mode"] == "px4_hardware":
        specs.append(ProcessSpec("telemetry", (python, str(project_root / "scripts" / "vehicle_telemetry.py")), {
            **common,
            "VEHICLE_PROVIDER": "mavsdk",
            "VEHICLE_SOURCE": "px4_hardware",
            "MAVSDK_SYSTEM_ADDRESS": vehicle["system_address"],
        }))
    if camera["mode"] != "none":
        specs.append(ProcessSpec("evidence_pipeline", (
            python, str(project_root / "scripts" / "deliver_outbox.py"), "--watch"
        ), common))
    return specs


class PiServiceManager:
    def __init__(
        self,
        project_root: Path,
        run: Callable = subprocess.run,
        popen: Callable = subprocess.Popen,
        probe: Callable[[str], None] | None = None,
    ):
        self.root = project_root.resolve()
        self.run = run
        self.popen = popen
        self.probe = probe or self._probe_url
        self.processes: dict[str, subprocess.Popen] = {}
        self.log_handles: dict[str, object] = {}
        self.log_paths: dict[str, Path] = {}
        self.log_offsets: dict[str, int] = {}
        self.services = self._initial_services()
        self.lock = threading.Lock()

    @staticmethod
    def _initial_services() -> dict:
        return {name: {"state": "stopped", "message": "Not started"} for name in (
            "camera", "vehicle", "ai_detector", "evidence_pipeline", "telemetry"
        )}

    def start(self, request: object) -> dict:
        config = validate_start_request(request)
        with self.lock:
            try:
                self._prepare_camera(config["camera"])
            except (OSError, RuntimeError, subprocess.SubprocessError) as error:
                self._set("camera", "failed", str(error))
                raise
            for spec in build_process_specs(config, self.root):
                self._start_spec(spec)
            if config["camera"]["mode"] == "none":
                self._set("ai_detector", "waiting", "No-camera simulation selected")
                self._set("evidence_pipeline", "waiting", "No detector events in no-camera mode")
            else:
                self._set("evidence_pipeline", "running", "Durable SQLite evidence outbox is enabled")
            if config["vehicle"]["mode"] == "px4_sitl":
                self._set("vehicle", "waiting", "SITL vehicle is managed by the Windows/WSL launcher")
                self._set("telemetry", "waiting", "SITL telemetry worker is managed in WSL")
            else:
                self._set("vehicle", "waiting", "Physical Pixhawk monitor-only connection; no flight commands started")
                if config["camera"]["mode"] != "none":
                    self._set("telemetry", "running", "Read-only physical telemetry collection runs inside the detector")
            return self.status()

    def stop(self) -> dict:
        with self.lock:
            for name, process in list(self.processes.items()):
                if process.poll() is None:
                    process.terminate()
                    try:
                        process.wait(timeout=5)
                    except subprocess.TimeoutExpired:
                        process.kill()
                        process.wait(timeout=2)
                self._set(name, "stopped", "Launcher-owned process stopped")
                handle = self.log_handles.pop(name, None)
                if handle:
                    handle.close()
            self.processes.clear()
            for name in ("camera", "vehicle", "ai_detector", "evidence_pipeline", "telemetry"):
                self._set(name, "stopped", "Launcher-owned service stopped")
            return self.status()

    def restart_failed(self) -> dict:
        # A full, validated profile is required for starts; never infer or execute shell text here.
        return self.status()

    def reconcile(self) -> dict:
        """Return live state after an authenticated control-plane restart.

        The Pi agent is the owner of processes it launched, so its in-memory process
        registry remains authoritative. This fixed action intentionally accepts no
        command text and never starts, adopts, or kills an arbitrary process.
        """
        with self.lock:
            return self.status()

    def status(self) -> dict:
        detector = self.processes.get("ai_detector")
        path = self.log_paths.get("ai_detector")
        if detector is not None and path is not None:
            try:
                with path.open("rb") as log:
                    log.seek(0, 2)
                    end = log.tell()
                    log.seek(max(self.log_offsets.get("ai_detector", 0), end - 8192))
                    lines = log.read(8192).decode("utf-8", errors="replace").splitlines()
                states = {"source_unavailable", "temporary_frame_failure", "recovering",
                          "running", "permanently_failed"}
                for line in reversed(lines):
                    if line.startswith("[CAMERA] ") and line[9:] in states:
                        self._set("camera", line[9:], "Detector capture state")
                        break
            except OSError:
                pass
            if detector.poll() is not None:
                self._set("camera", "permanently_failed", "Detector exited; inspect detector log")
        for name, process in self.processes.items():
            if process.poll() is not None and self.services[name]["state"] == "running":
                log_path = self.log_paths.get(name, self.root / "logs" / "launcher" / f"pi-{name}.log")
                self._set(name, "failed", f"Process exited with code {process.returncode}; inspect {log_path}")
        evidence = self._evidence_counts()
        if evidence and self.services["evidence_pipeline"]["state"] == "running":
            self.services["evidence_pipeline"]["message"] = (
                f"Durable outbox: {evidence['metadata_pending']} pending metadata, {evidence['pending']} pending evidence, {evidence['quarantined']} quarantined"
            )
        return {"services": dict(self.services), "evidence": evidence, "delivery": self._delivery_health()}

    def _delivery_health(self) -> dict:
        health = {"state": "unknown", "heartbeat": None, "stale": True}
        process = self.processes.get("evidence_pipeline")
        path = self.log_paths.get("evidence_pipeline")
        if process is None or path is None:
            return health
        try:
            with path.open("rb") as log:
                log.seek(0, 2)
                end = log.tell()
                log.seek(max(self.log_offsets.get("evidence_pipeline", 0), end - 4096))
                lines = log.read(4096).decode("utf-8", errors="replace").splitlines()
            for line in reversed(lines):
                if line.startswith("[DELIVERY] "):
                    state, stamp = line[11:].split(" heartbeat=", 1)
                    if state not in {"offline", "online", "idle"}:
                        continue
                    age = (datetime.now(timezone.utc) - datetime.fromisoformat(stamp)).total_seconds()
                    return {"state": state, "heartbeat": stamp,
                            "stale": age < 0 or age > 60 or process.poll() is not None}
        except (OSError, ValueError, TypeError):
            pass
        return health

    def _prepare_camera(self, camera: dict) -> None:
        mode = camera["mode"]
        if mode == "none":
            self._set("camera", "waiting", "No-camera simulation selected")
            return
        if mode == "v4l2":
            if not Path(camera["device"]).exists():
                self._set("camera", "failed", f"Camera device does not exist: {camera['device']}")
                raise RuntimeError(self.services["camera"]["message"])
            self._set("camera", "source_unavailable", "V4L2 device exists; awaiting decoded frame")
            return
        if mode == "android_usb":
            result = self.run(["adb", "devices"], capture_output=True, text=True, timeout=10, check=True)
            authorized = [line for line in result.stdout.splitlines()[1:] if line.strip().endswith("\tdevice")]
            if not authorized:
                raise RuntimeError("No authorized Android USB device reported by adb")
            self.run(["adb", "forward", "tcp:8080", "tcp:8080"], capture_output=True, text=True, timeout=10, check=True)
        label = "ADB-forwarded Android USB camera" if mode == "android_usb" else "Network camera"
        self._set("camera", "source_unavailable", f"{label} configured; awaiting decoded frame")

    def _start_spec(self, spec: ProcessSpec) -> None:
        existing = self.processes.get(spec.name)
        if existing and existing.poll() is None:
            return
        old_handle = self.log_handles.pop(spec.name, None)
        if old_handle:
            old_handle.close()
        log_dir = self.root / "logs" / "launcher"
        log_dir.mkdir(parents=True, exist_ok=True)
        log_path = log_dir / f"pi-{spec.name}.log"
        self.log_offsets[spec.name] = log_path.stat().st_size if log_path.exists() else 0
        handle = log_path.open("a", encoding="utf-8")
        environment = {**os.environ, "PYTHONUNBUFFERED": "1", "PYTHONFAULTHANDLER": "1", **spec.env}
        process = self.popen(
            list(spec.argv), cwd=self.root, env=environment, stdout=handle, stderr=subprocess.STDOUT,
            start_new_session=True,
        )
        self.processes[spec.name] = process
        self.log_handles[spec.name] = handle
        self.log_paths[spec.name] = log_path
        self._set(spec.name, "running", f"Started PID {process.pid}; log: {log_path}")

    def _evidence_counts(self) -> dict | None:
        database = self.root / "logs" / "outbox.sqlite3"
        if not database.exists():
            return None
        try:
            with closing(sqlite3.connect(f"{database.resolve().as_uri()}?mode=ro", uri=True, timeout=0.1)) as connection:
                rows = connection.execute("SELECT evidence_status, COUNT(*) FROM outbox WHERE evidence_path IS NOT NULL GROUP BY evidence_status").fetchall()
                has_telemetry = connection.execute(
                    "SELECT 1 FROM sqlite_master WHERE type='table' AND name='telemetry_outbox'"
                ).fetchone()
                telemetry_pending = connection.execute(
                    "SELECT COUNT(*) FROM telemetry_outbox WHERE delivered_at IS NULL"
                ).fetchone()[0] if has_telemetry else 0
                metadata_pending = connection.execute("SELECT COUNT(*) FROM outbox WHERE delivered_at IS NULL").fetchone()[0]
                last_delivery = connection.execute(
                    "SELECT MAX(delivered_at) FROM outbox WHERE delivered_at IS NOT NULL"
                ).fetchone()[0]
            values = dict(rows)
            return {
                "metadata_pending": metadata_pending,
                "telemetry_pending": telemetry_pending,
                "pending": values.get("pending", 0),
                "delivered": values.get("delivered", 0),
                "quarantined": values.get("quarantined", 0),
                "last_successful_detection_delivery": last_delivery,
            }
        except sqlite3.Error:
            return None

    @staticmethod
    def _probe_url(url: str) -> None:
        parsed = urlsplit(url)
        path = parsed.path.lower()
        snapshot = path.endswith(("/shot.jpg", "/photo.jpg"))
        streaming = path.endswith(("/video", "/videofeed"))
        probe_url = urlunsplit((parsed.scheme, parsed.netloc, "/", "", "")) if streaming else url
        attempts = 15 if snapshot else 1
        for attempt in range(attempts):
            try:
                request = Request(probe_url)
                with urlopen(request, timeout=5) as response:
                    if response.status >= 400:
                        raise RuntimeError(f"camera returned HTTP {response.status}")
                    if snapshot:
                        data = response.read(MAX_CAMERA_PROBE_BYTES + 1)
                        if len(data) > MAX_CAMERA_PROBE_BYTES:
                            raise RuntimeError("camera snapshot exceeds the size limit")
                        if len(data) < 4 or not data.startswith(b"\xff\xd8") or not data.endswith(b"\xff\xd9"):
                            raise RuntimeError("camera returned an invalid JPEG snapshot")
                    elif not response.read(1):
                        raise RuntimeError("camera returned an empty response")
                return
            except (OSError, RuntimeError):
                if attempt + 1 >= attempts:
                    raise
                time.sleep(1)

    def _set(self, name: str, state: str, message: str) -> None:
        self.services[name] = {"state": state, "message": message}
