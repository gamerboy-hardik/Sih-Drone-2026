"""Separate SQLite queue for telemetry; detection/evidence state remains isolated."""

from __future__ import annotations

from contextlib import closing
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
import sqlite3
from pathlib import Path

from .event import TelemetryEvent


@dataclass(frozen=True)
class PendingTelemetry:
    telemetry_id: str
    payload: str
    attempts: int


class TelemetryOutbox:
    def __init__(self, path: str | Path) -> None:
        self.path = str(path)
        with closing(self._connect()) as connection:
            with connection:
                connection.execute(
                    """
                    CREATE TABLE IF NOT EXISTS telemetry_outbox (
                        telemetry_id TEXT PRIMARY KEY,
                        payload TEXT NOT NULL,
                        attempts INTEGER NOT NULL DEFAULT 0,
                        next_attempt_at TEXT NOT NULL,
                        delivered_at TEXT,
                        last_error TEXT
                    )
                    """
                )

    def _connect(self) -> sqlite3.Connection:
        connection = sqlite3.connect(self.path, timeout=5)
        connection.row_factory = sqlite3.Row
        return connection

    def enqueue(self, event: TelemetryEvent) -> bool:
        now = datetime.now(timezone.utc).isoformat()
        with closing(self._connect()) as connection:
            with connection:
                cursor = connection.execute(
                    "INSERT OR IGNORE INTO telemetry_outbox (telemetry_id, payload, next_attempt_at) VALUES (?, ?, ?)",
                    (event.telemetry_id, event.to_json(), now),
                )
                return cursor.rowcount == 1

    def pending(self, limit: int = 20, now: datetime | None = None) -> list[PendingTelemetry]:
        due = (now or datetime.now(timezone.utc)).isoformat()
        with closing(self._connect()) as connection:
            rows = connection.execute(
                """SELECT telemetry_id, payload, attempts FROM telemetry_outbox
                   WHERE delivered_at IS NULL AND next_attempt_at <= ?
                   ORDER BY next_attempt_at, telemetry_id LIMIT ?""",
                (due, limit),
            ).fetchall()
        return [PendingTelemetry(**dict(row)) for row in rows]

    def mark_delivered(self, telemetry_id: str) -> None:
        with closing(self._connect()) as connection:
            with connection:
                connection.execute(
                    "UPDATE telemetry_outbox SET delivered_at = ?, last_error = NULL WHERE telemetry_id = ?",
                    (datetime.now(timezone.utc).isoformat(), telemetry_id),
                )

    def mark_failed(self, telemetry_id: str, error: str, now: datetime | None = None) -> None:
        with closing(self._connect()) as connection:
            with connection:
                row = connection.execute(
                    "SELECT attempts FROM telemetry_outbox WHERE telemetry_id = ?", (telemetry_id,)
                ).fetchone()
                if row is None:
                    raise KeyError(telemetry_id)
                attempts = int(row["attempts"]) + 1
                retry_at = (now or datetime.now(timezone.utc)) + timedelta(seconds=min(2 ** min(attempts, 16), 300))
                connection.execute(
                    """UPDATE telemetry_outbox SET attempts = ?, next_attempt_at = ?, last_error = ?
                       WHERE telemetry_id = ?""",
                    (attempts, retry_at.isoformat(), error[:1000], telemetry_id),
                )

    def is_delivered(self, telemetry_id: str) -> bool:
        with closing(self._connect()) as connection:
            row = connection.execute(
                "SELECT delivered_at FROM telemetry_outbox WHERE telemetry_id = ?", (telemetry_id,)
            ).fetchone()
        return bool(row and row["delivered_at"])
