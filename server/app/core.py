"""Общие части: настройки, ошибки, БД, хранилище версий."""

import hashlib
import json
import os
import secrets
import tempfile
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path
from typing import Any

import psycopg
from psycopg.rows import DictRow, dict_row
from psycopg_pool import ConnectionPool

MIGRATIONS = Path(__file__).parent.parent / "migrations"
Conn = psycopg.Connection[DictRow]


def database_url() -> str:
    return os.environ["OEL_DATABASE_URL"]


def blob_root() -> Path:
    return Path(os.environ.get("OEL_BLOB_DIR", "/data/blobs"))


class ApiError(Exception):
    """Отказ API-03: код, HTTP-статус и допустимое следующее действие."""

    def __init__(self, status: int, code: str, action: str, **extra: Any) -> None:
        super().__init__(code)
        self.status, self.code, self.action, self.extra = status, code, action, extra


def new_id(prefix: str) -> str:
    return f"{prefix}_{secrets.token_hex(10)}"


def sha256(data: bytes | str) -> str:
    return hashlib.sha256(data.encode() if isinstance(data, str) else data).hexdigest()


def canonical(value: Any) -> str:
    return json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=False)


def connect() -> Conn:
    return psycopg.connect(database_url(), row_factory=dict_row)


def make_pool() -> ConnectionPool[Conn]:
    return ConnectionPool(
        database_url(), min_size=1, max_size=20, kwargs={"row_factory": dict_row}, open=False, timeout=10
    )


@contextmanager
def org_tx(conn: Conn, org: str) -> Iterator[Conn]:
    """Транзакция в области одной организации: политики RLS действуют на все запросы."""
    with conn.transaction():
        conn.execute("SELECT set_config('app.org', %s, true)", (org,))
        conn.execute("SET LOCAL ROLE oel_app")
        yield conn


class BlobStore:
    """Неизменяемые версии файлов, адресуемые содержимым и разделённые по организации."""

    def __init__(self, root: Path | None = None) -> None:
        self.root = root or blob_root()

    def path(self, org: str, sha: str) -> Path:
        return self.root / sha256(org)[:24] / sha[:2] / sha

    def put(self, org: str, data: bytes) -> str:
        sha = sha256(data)
        path = self.path(org, sha)
        if path.exists():
            return sha
        path.parent.mkdir(parents=True, exist_ok=True)
        fd, tmp = tempfile.mkstemp(dir=path.parent)
        try:
            with os.fdopen(fd, "wb") as f:
                f.write(data)
                f.flush()
                os.fsync(f.fileno())
            os.replace(tmp, path)
        except BaseException:
            Path(tmp).unlink(missing_ok=True)
            raise
        return sha

    def get(self, org: str, sha: str) -> bytes:
        try:
            data = self.path(org, sha).read_bytes()
        except FileNotFoundError:
            raise ApiError(503, "SOURCE_UNAVAILABLE", "restore_from_backup") from None
        if sha256(data) != sha:
            raise ApiError(503, "CHECKSUM", "restore_from_backup")
        return data


def migrate(conn: Conn, target: int | None = None) -> int:
    """Применяет или откатывает миграции до версии target (по умолчанию — последняя)."""
    with conn.transaction():
        conn.execute("SELECT pg_advisory_xact_lock(724001)")
        conn.execute("CREATE TABLE IF NOT EXISTS schema_version (v int NOT NULL)")
        row = conn.execute("SELECT max(v) AS v FROM schema_version").fetchone()
        current = (row and row["v"]) or 0
        ups = sorted(MIGRATIONS.glob("*.up.sql"))
        goal = len(ups) if target is None else target
        while current < goal:
            conn.execute(ups[current].read_bytes())
            current += 1
            conn.execute("INSERT INTO schema_version VALUES (%s)", (current,))
        while current > goal:
            down = ups[current - 1].with_name(ups[current - 1].name.replace(".up.", ".down."))
            conn.execute(down.read_bytes())
            conn.execute("DELETE FROM schema_version WHERE v = %s", (current,))
            current -= 1
    return current


def audit(
    conn: Conn, org: str, project: str | None, actor: str, action: str, target: str, trace: str,
    outcome: str = "ok", prev: int | None = None, new: int | None = None,
) -> None:  # fmt: skip
    """SEC-04: без секретов и содержимого документов."""
    conn.execute(
        "INSERT INTO audit (org, project, actor, action, target, prev_rev, new_rev, trace_id, outcome)"
        " VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s)",
        (org, project, actor, action, target[:200], prev, new, trace, outcome),
    )
