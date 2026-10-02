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
class PendingEvidence:
    detection_id: str
    payload: str
    evidence_path: str
    attempts: int


@dataclass(frozen=True)
class OutboxState:
    detection_id: str
    attempts: int
    next_attempt_at: str
    delivered_at: str | None
    last_error: str | None
    evidence_path: str | None
    evidence_attempts: int
    evidence_next_attempt_at: str | None
    evidence_delivered_at: str | None
    evidence_last_error: str | None
    evidence_status: str
    evidence_quarantined_at: str | None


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
                        last_error TEXT,
                        evidence_path TEXT,
                        evidence_attempts INTEGER NOT NULL DEFAULT 0,
                        evidence_next_attempt_at TEXT,
                        evidence_delivered_at TEXT,
                        evidence_last_error TEXT,
                        evidence_status TEXT NOT NULL DEFAULT 'pending',
                        evidence_quarantined_at TEXT
                    )
                    """
                )
                columns = {
                    row["name"]
                    for row in connection.execute("PRAGMA table_info(outbox)").fetchall()
                }
                migrations = {
                    "evidence_path": "TEXT",
                    "evidence_attempts": "INTEGER NOT NULL DEFAULT 0",
                    "evidence_next_attempt_at": "TEXT",
                    "evidence_delivered_at": "TEXT",
                    "evidence_last_error": "TEXT",
                    "evidence_status": "TEXT NOT NULL DEFAULT 'pending'",
                    "evidence_quarantined_at": "TEXT",
                }
                for name, definition in migrations.items():
                    if name not in columns:
                        connection.execute(f"ALTER TABLE outbox ADD COLUMN {name} {definition}")
                connection.execute(
                    """
                    UPDATE outbox
                    SET evidence_status = 'delivered'
                    WHERE evidence_delivered_at IS NOT NULL
                      AND evidence_status = 'pending'
                    """
                )

    def enqueue(
        self,
        event: DetectionEvent | Mapping[str, Any],
        evidence_path: str | Path | None = None,
    ) -> bool:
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
                        (detection_id, payload, next_attempt_at, evidence_path, evidence_next_attempt_at)
                    VALUES (?, ?, ?, ?, ?)
                    """,
                    (
                        detection_id,
                        payload,
                        now,
                        str(evidence_path) if evidence_path is not None else None,
                        now if evidence_path is not None else None,
                    ),
                )
                if evidence_path is not None:
                    connection.execute(
                        """
                        UPDATE outbox
                        SET evidence_path = COALESCE(evidence_path, ?),
                            evidence_next_attempt_at = COALESCE(evidence_next_attempt_at, ?)
                        WHERE detection_id = ?
                        """,
                        (str(evidence_path), now, detection_id),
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

    def pending_evidence(
        self,
        limit: int = 50,
        now: datetime | None = None,
    ) -> list[PendingEvidence]:
        due_at = (now or datetime.now(timezone.utc)).isoformat()
        with closing(self._connect()) as connection:
            rows = connection.execute(
                """
                SELECT detection_id, payload, evidence_path, evidence_attempts AS attempts
                FROM outbox
                WHERE delivered_at IS NOT NULL
                  AND evidence_path IS NOT NULL
                  AND evidence_delivered_at IS NULL
                  AND evidence_status = 'pending'
                  AND evidence_next_attempt_at IS NOT NULL
                  AND evidence_next_attempt_at <= ?
                ORDER BY evidence_next_attempt_at, detection_id
                LIMIT ?
                """,
                (due_at, limit),
            ).fetchall()
        return [PendingEvidence(**dict(row)) for row in rows]

    def state(self, detection_id: str) -> OutboxState | None:
        with closing(self._connect()) as connection:
            row = connection.execute(
                """SELECT detection_id, attempts, next_attempt_at, delivered_at, last_error,
                          evidence_path, evidence_attempts, evidence_next_attempt_at,
                          evidence_delivered_at, evidence_last_error,
                          evidence_status, evidence_quarantined_at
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

    def mark_evidence_delivered(self, detection_id: str) -> None:
        now = datetime.now(timezone.utc).isoformat()
        with closing(self._connect()) as connection:
            with connection:
                connection.execute(
                    """
                    UPDATE outbox
                    SET evidence_delivered_at = ?, evidence_last_error = NULL,
                        evidence_status = 'delivered', evidence_quarantined_at = NULL
                    WHERE detection_id = ? AND evidence_status = 'pending'
                    """,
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

    def mark_evidence_failed(
        self,
        detection_id: str,
        error: str,
        max_delay_seconds: int = 300,
        now: datetime | None = None,
    ) -> None:
        with closing(self._connect()) as connection:
            with connection:
                row = connection.execute(
                    "SELECT evidence_attempts FROM outbox WHERE detection_id = ?",
                    (detection_id,),
                ).fetchone()
                if row is None:
                    raise KeyError(detection_id)
                attempts = int(row["evidence_attempts"]) + 1
                delay = min(2 ** min(attempts, 16), max_delay_seconds)
                next_attempt = (now or datetime.now(timezone.utc)) + timedelta(seconds=delay)
                connection.execute(
                    """
                    UPDATE outbox
                    SET evidence_attempts = ?, evidence_next_attempt_at = ?, evidence_last_error = ?
                    WHERE detection_id = ? AND evidence_status = 'pending'
                    """,
                    (attempts, next_attempt.isoformat(), error[:1000], detection_id),
                )

    def mark_evidence_permanent_failure(
        self,
        detection_id: str,
        error: str,
        now: datetime | None = None,
    ) -> None:
        """Logically quarantine invalid local evidence without altering delivered metadata."""
        failed_at = (now or datetime.now(timezone.utc)).isoformat()
        with closing(self._connect()) as connection:
            with connection:
                cursor = connection.execute(
                    """
                    UPDATE outbox
                    SET evidence_attempts = evidence_attempts + 1,
                        evidence_next_attempt_at = NULL,
                        evidence_last_error = ?,
                        evidence_status = 'quarantined',
                        evidence_quarantined_at = ?
                    WHERE detection_id = ? AND evidence_status = 'pending'
                    """,
                    (error[:1000], failed_at, detection_id),
                )
                if cursor.rowcount == 0:
                    row = connection.execute(
                        "SELECT 1 FROM outbox WHERE detection_id = ?", (detection_id,)
                    ).fetchone()
                    if row is None:
                        raise KeyError(detection_id)


