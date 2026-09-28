"""HTTP delivery worker for the durable SQLite outbox."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime
import hashlib
import json
from pathlib import Path
import re
import urllib.error
import urllib.parse
import urllib.request
import uuid

try:
    from ai.transport.outbox import Outbox
except ImportError:  # Supports imports from directly executed ai scripts.
    from transport.outbox import Outbox


@dataclass(frozen=True)
class DeliverySummary:
    attempted: int = 0
    delivered: int = 0
    failed: int = 0


@dataclass(frozen=True)
class EvidenceDeliverySummary:
    attempted: int = 0
    delivered: int = 0
    failed: int = 0


def deliver_pending(
    outbox: Outbox,
    backend_url: str,
    *,
    timeout: float = 2.0,
    limit: int = 50,
    now: datetime | None = None,
) -> DeliverySummary:
    attempted = delivered = failed = 0
    for item in outbox.pending(limit=limit, now=now):
        attempted += 1
        request = urllib.request.Request(
            backend_url,
            data=item.payload.encode("utf-8"),
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        try:
            with urllib.request.urlopen(request, timeout=timeout) as response:
                if not 200 <= response.status < 300:
                    raise RuntimeError(f"backend returned HTTP {response.status}")
            outbox.mark_delivered(item.detection_id)
            delivered += 1
        except (OSError, RuntimeError, urllib.error.URLError) as error:
            outbox.mark_failed(item.detection_id, str(error))
            failed += 1
    return DeliverySummary(attempted, delivered, failed)


def _evidence_url(backend_url: str, filename: str) -> str:
    detection_url = backend_url.rstrip("/")
    if not detection_url.endswith("/detections"):
        raise ValueError("backend_url must end with /detections")
    api_base = detection_url.rsplit("/", 1)[0]
    return f"{api_base}/evidence/{urllib.parse.quote(filename, safe='')}"


def _multipart_jpeg(filename: str, content: bytes) -> tuple[bytes, str]:
    if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_.-]{0,126}\.(?:jpg|jpeg)", filename, re.IGNORECASE):
        raise ValueError("invalid evidence filename")
    if ".." in filename:
        raise ValueError("invalid evidence filename")
    boundary = f"disaster-drone-{uuid.uuid4().hex}"
    prefix = (
        f"--{boundary}\r\n"
        f'Content-Disposition: form-data; name="evidence"; filename="{filename}"\r\n'
        "Content-Type: image/jpeg\r\n\r\n"
    ).encode("ascii")
    suffix = f"\r\n--{boundary}--\r\n".encode("ascii")
    return prefix + content + suffix, boundary


def deliver_evidence_pending(
    outbox: Outbox,
    backend_url: str,
    *,
    timeout: float = 10.0,
    limit: int = 10,
    now: datetime | None = None,
) -> EvidenceDeliverySummary:
    attempted = delivered = failed = 0
    for item in outbox.pending_evidence(limit=limit, now=now):
        attempted += 1
        try:
            payload = json.loads(item.payload)
            filename = payload["evidence_image"]
            if not isinstance(filename, str) or not filename:
                raise ValueError("event has no evidence filename")
            content = Path(item.evidence_path).read_bytes()
            body, boundary = _multipart_jpeg(filename, content)
            request = urllib.request.Request(
                _evidence_url(backend_url, filename),
                data=body,
                headers={
                    "Content-Type": f"multipart/form-data; boundary={boundary}",
                    "Content-Length": str(len(body)),
                    "X-Evidence-SHA256": hashlib.sha256(content).hexdigest(),
                },
                method="PUT",
            )
            with urllib.request.urlopen(request, timeout=timeout) as response:
                if not 200 <= response.status < 300:
                    raise RuntimeError(f"backend returned HTTP {response.status}")
            outbox.mark_evidence_delivered(item.detection_id)
            delivered += 1
        except (KeyError, OSError, ValueError, RuntimeError, urllib.error.URLError) as error:
            outbox.mark_evidence_failed(item.detection_id, str(error), now=now)
            failed += 1
    return EvidenceDeliverySummary(attempted, delivered, failed)

