"""Отдельный процесс фоновых заданий: таблица jobs, повтор после сбоя, область одной организации."""

import csv
import io
import json
import logging
import os
import secrets
import signal
import time
from typing import Any

from psycopg.types.json import Jsonb

from . import checks
from .core import ApiError, BlobStore, Conn, audit, connect, org_tx, sha256

log = logging.getLogger("openelectric.worker")
MAX_ATTEMPTS = 3
stopping = False


def safe_cell(value: Any) -> str:
    text = "" if value is None else str(value)
    return f"'{text}" if text[:1] in "=+-@\t\r" and text else text


def run_job(conn: Conn, store: BlobStore, job: dict[str, Any]) -> dict[str, Any]:
    if job["kind"] == "artifact_check":
        row = conn.execute(
            "SELECT sha256 FROM revisions WHERE artifact = %s AND rev = %s",
            (job["args"]["artifactId"], job["args"]["rev"]),
        ).fetchone()
        if not row:
            raise ApiError(404, "NOT_FOUND", "check_id")
        return {"critical": checks.critical(json.loads(store.get(job["org"], row["sha256"])))}
    fields = ["at", "actor", "action", "target", "prev_rev", "new_rev", "trace_id", "outcome"]
    buf = io.StringIO()
    out = csv.writer(buf, delimiter=";")
    out.writerow(fields)
    for r in conn.execute("SELECT * FROM audit WHERE project = %s ORDER BY id", (job["project"],)):
        out.writerow([safe_cell(r[f]) for f in fields])
    sha = store.put(job["org"], b"\xef\xbb\xbf" + buf.getvalue().encode())
    token = secrets.token_urlsafe(32)
    conn.execute(
        "INSERT INTO downloads SELECT %s, %s, id, %s, 'audit.csv', now() + interval '15 minutes' FROM users WHERE login = %s",
        (sha256(token), job["org"], sha, job["actor"]),
    )
    return {"download": f"/v1/downloads/{token}"}


def step(conn: Conn, store: BlobStore) -> bool:
    """Берёт одно задание. Застрявшее после падения процесса возвращается в очередь через 10 минут."""
    with conn.transaction():
        job = conn.execute(
            "UPDATE jobs SET status = 'running', attempts = attempts + 1, run_at = now() + interval '10 minutes'"
            " WHERE (org, id) = (SELECT org, id FROM jobs WHERE status IN ('queued','running') AND run_at <= now()"
            " ORDER BY run_at FOR UPDATE SKIP LOCKED LIMIT 1) RETURNING *"
        ).fetchone()
    if not job:
        return False
    status, result = "done", {}
    try:
        with org_tx(conn, job["org"]):
            result = run_job(conn, store, job)
            audit(conn, job["org"], job["project"], job["actor"], f"job.{job['kind']}", job["id"], job["id"])
            conn.execute(
                "UPDATE jobs SET status = 'done', result = %s WHERE id = %s", (Jsonb(result), job["id"])
            )
        return True
    except Exception as e:
        log.exception("job %s failed", job["id"])
        status = "failed" if job["attempts"] >= MAX_ATTEMPTS or isinstance(e, ApiError) else "queued"
        result = {"code": e.code if isinstance(e, ApiError) else "INTERNAL"}
    with conn.transaction():
        conn.execute(
            "UPDATE jobs SET status = %s, result = %s, run_at = now() + interval '30 seconds' WHERE org = %s AND id = %s",
            (status, Jsonb(result), job["org"], job["id"]),
        )
    return True


def cleanup(conn: Conn) -> None:
    """Сроки хранения задаёт владелец развёртывания; 0 — не удалять."""
    with conn.transaction():
        conn.execute("DELETE FROM downloads WHERE expires_at < now()")
        conn.execute("DELETE FROM sessions WHERE expires_at < now()")
        days = int(os.environ.get("OEL_AUDIT_RETENTION_DAYS", "0"))
        if days > 0:
            conn.execute("DELETE FROM audit WHERE at < now() - make_interval(days => %s)", (days,))
        keys = int(os.environ.get("OEL_KEY_RETENTION_DAYS", "0"))
        if keys > 0:
            conn.execute(
                "UPDATE operations SET fingerprint = NULL WHERE fingerprint IS NOT NULL AND at < now() - make_interval(days => %s)",
                (keys,),
            )


def stop(*_: object) -> None:
    global stopping
    stopping = True


def main() -> None:
    logging.basicConfig(level=logging.INFO)
    signal.signal(signal.SIGTERM, stop)
    signal.signal(signal.SIGINT, stop)
    store, next_cleanup = BlobStore(), 0.0
    while not stopping:
        try:
            with connect() as conn:
                conn.autocommit = True
                while not stopping:
                    if time.monotonic() >= next_cleanup:
                        cleanup(conn)
                        next_cleanup = time.monotonic() + 3600
                    if not step(conn, store):
                        time.sleep(1)
        except Exception:
            log.exception("worker reconnect")
            time.sleep(5)


if __name__ == "__main__":
    main()
