"""SQLite-backed detection outbox with idempotent local enqueueing."""

from __future__ import annotations

from contextlib import closing
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
import json
import sqlite3
from pathlib import Path
from typing import Any, Mapping

try:
    from ai.events import DetectionEvent
except ImportError:  # Supports imports from directly executed ai scripts.
    from events import DetectionEvent


@dataclass(frozen=True)
class PendingItem:
    detection_id: str
    payload: str
    attempts: int


@dataclass(frozen=True)
class OutboxState:
    detection_id: str
    attempts: int
    next_attempt_at: str
    delivered_at: str | None
    last_error: str | None


class Outbox:
    def __init__(self, path: str | Path) -> None:
        self.path = str(path)
        self._initialize()

    def _connect(self) -> sqlite3.Connection:
        connection = sqlite3.connect(self.path)
        connection.row_factory = sqlite3.Row
        return connection

    def _initialize(self) -> None:
        with closing(self._connect()) as connection:
            with connection:
                connection.execute(
                    """
                    CREATE TABLE IF NOT EXISTS outbox (
                        detection_id TEXT PRIMARY KEY,
                        payload TEXT NOT NULL,
                        attempts INTEGER NOT NULL DEFAULT 0,
                        next_attempt_at TEXT NOT NULL,
                        delivered_at TEXT,
                        last_error TEXT
                    )
                    """
                )

    def enqueue(self, event: DetectionEvent | Mapping[str, Any]) -> bool:
        if isinstance(event, DetectionEvent):
            detection_id = event.detection_id
            payload = event.to_json()
        else:
            detection_id = str(event["detection_id"])
            payload = json.dumps(dict(event), separators=(",", ":"))
        now = datetime.now(timezone.utc).isoformat()
        with closing(self._connect()) as connection:
            with connection:
                cursor = connection.execute(
                    """
                    INSERT OR IGNORE INTO outbox
                        (detection_id, payload, next_attempt_at)
                    VALUES (?, ?, ?)
                    """,
                    (detection_id, payload, now),
                )
                return cursor.rowcount == 1

    def pending(self, limit: int = 50, now: datetime | None = None) -> list[PendingItem]:
        due_at = (now or datetime.now(timezone.utc)).isoformat()
        with closing(self._connect()) as connection:
            rows = connection.execute(
                """
                SELECT detection_id, payload, attempts
                FROM outbox
                WHERE delivered_at IS NULL AND next_attempt_at <= ?
                ORDER BY next_attempt_at, detection_id
                LIMIT ?
                """,
                (due_at, limit),
            ).fetchall()
        return [PendingItem(**dict(row)) for row in rows]

    def state(self, detection_id: str) -> OutboxState | None:
        with closing(self._connect()) as connection:
            row = connection.execute(
                """SELECT detection_id, attempts, next_attempt_at, delivered_at, last_error
                   FROM outbox WHERE detection_id = ?""",
                (detection_id,),
            ).fetchone()
        return OutboxState(**dict(row)) if row else None

    def mark_delivered(self, detection_id: str) -> None:
        now = datetime.now(timezone.utc).isoformat()
        with closing(self._connect()) as connection:
            with connection:
                connection.execute(
                    "UPDATE outbox SET delivered_at = ?, last_error = NULL WHERE detection_id = ?",
                    (now, detection_id),
                )

    def mark_failed(
        self,
        detection_id: str,
        error: str,
        max_delay_seconds: int = 300,
        now: datetime | None = None,
    ) -> None:
        with closing(self._connect()) as connection:
            with connection:
                row = connection.execute(
                    "SELECT attempts FROM outbox WHERE detection_id = ?",
                    (detection_id,),
                ).fetchone()
                if row is None:
                    raise KeyError(detection_id)
                attempts = int(row["attempts"]) + 1
                delay = min(2 ** min(attempts, 16), max_delay_seconds)
                next_attempt = (now or datetime.now(timezone.utc)) + timedelta(seconds=delay)
                connection.execute(
                    """
                    UPDATE outbox
                    SET attempts = ?, next_attempt_at = ?, last_error = ?
                    WHERE detection_id = ?
                    """,
                    (attempts, next_attempt.isoformat(), error[:1000], detection_id),
                )


