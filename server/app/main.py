"""Командный API OpenElectric: API-02, API-03, SYNC-12, роли и журнал."""

import base64
import hashlib
import hmac
import json
import logging
import os
import re
import secrets
import time
from collections import OrderedDict
from collections.abc import AsyncIterator, Iterator
from contextlib import asynccontextmanager
from threading import Lock
from typing import Annotated, Any, Literal

from fastapi import Body, Depends, FastAPI, Header, Request, Response
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from psycopg.types.json import Jsonb
from pydantic import BaseModel, Field
from starlette.exceptions import HTTPException

from . import checks, exchange
from .core import ApiError, BlobStore, Conn, audit, canonical, make_pool, new_id, org_tx, sha256

log = logging.getLogger("openelectric")
MAX_BODY = int(os.environ.get("OEL_MAX_BODY", 25 * 1024 * 1024))
RATE = int(os.environ.get("OEL_RATE_PER_MIN", 600))
LOGIN_RATE = int(os.environ.get("OEL_LOGIN_RATE_PER_MIN", 10))
SESSION_HOURS = int(os.environ.get("OEL_SESSION_HOURS", 12))
COOKIE_SECURE = os.environ.get("OEL_COOKIE_SECURE", "1") == "1"
COOKIE = "oel_session"
Id = Annotated[str, Field(pattern=r"^[\w-]{1,80}$")]
ROLES = {"reader", "commenter", "editor", "reviewer", "publisher", "admin", "auditor"}
DRAFT_ROLES = {"editor", "reviewer", "publisher", "admin"}
TRANSITIONS = {
    "submit": ("draft", "review", "editor", False),
    "approve": ("review", "approved", "reviewer", False),
    "reject": ("review", "draft", "reviewer", True),
    "publish": ("approved", "published", "publisher", False),
    "withdraw": ("published", "archived", "publisher", True),
    "archive": ("published", "archived", "publisher", False),
}
pool = make_pool()


@asynccontextmanager
async def lifespan(_: FastAPI) -> AsyncIterator[None]:
    pool.open()
    yield
    pool.close()


app = FastAPI(title="OpenElectric API", version="1.0.0", lifespan=lifespan, docs_url=None, redoc_url=None)


# ── Пароли, лимиты ──────────────────────────────────────────────────────
def hash_password(password: str) -> str:
    salt = secrets.token_bytes(16)
    key = hashlib.scrypt(password.encode(), salt=salt, n=2**15, r=8, p=1, maxmem=2**26)
    return base64.b64encode(salt + key).decode()


def check_password(password: str, stored: str) -> bool:
    raw = base64.b64decode(stored)
    key = hashlib.scrypt(password.encode(), salt=raw[:16], n=2**15, r=8, p=1, maxmem=2**26)
    return hmac.compare_digest(key, raw[16:])


DUMMY = hash_password(secrets.token_hex(16))


class Limiter:
    """Корзина токенов в памяти процесса: API запускается одним процессом."""

    def __init__(self) -> None:
        self.items: OrderedDict[str, tuple[float, float]] = OrderedDict()
        self.lock = Lock()

    def hit(self, key: str, per_min: int) -> None:
        now = time.monotonic()
        with self.lock:
            tokens, at = self.items.pop(key, (float(per_min), now))
            tokens = min(per_min, tokens + (now - at) * per_min / 60)
            self.items[key] = (max(0.0, tokens - 1), now)
            if len(self.items) > 50_000:
                self.items.popitem(last=False)
        if tokens < 1:
            raise ApiError(429, "RATE_LIMIT", "retry_later")


limiter = Limiter()


# ── Ошибки ──────────────────────────────────────────────────────────────
def problem(request: Request, status: int, code: str, action: str, **extra: Any) -> JSONResponse:
    trace = getattr(request.state, "trace", "")
    body = {"type": f"urn:openelectric:{code}", "title": code, "status": status, "code": code,
            "traceId": trace, "action": action, **extra}  # fmt: skip
    headers = {"Retry-After": "60"} if status == 429 else None
    return JSONResponse(body, status, headers=headers, media_type="application/problem+json")


@app.exception_handler(ApiError)
def on_api_error(request: Request, e: ApiError) -> JSONResponse:
    user: User | None = getattr(request.state, "user", None)
    if e.status == 403 and user:
        with pool.connection() as conn, org_tx(conn, user.org):
            audit(conn, user.org, getattr(request.state, "project", None), user.login,
                  f"{request.method} {route_name(request)}", request.url.path, request.state.trace, e.code)  # fmt: skip
    return problem(request, e.status, e.code, e.action, **e.extra)


@app.exception_handler(RequestValidationError)
def on_validation(request: Request, e: RequestValidationError) -> JSONResponse:
    path = ".".join(str(x) for x in e.errors()[0]["loc"]) if e.errors() else ""
    return problem(request, 422, "BAD_FIELD", "fix_request", path=path)


@app.exception_handler(HTTPException)
def on_http(request: Request, e: HTTPException) -> JSONResponse:
    if getattr(request.state, "too_large", False):
        return problem(request, 413, "LIMIT", "reduce_size")
    return problem(
        request, e.status_code, {404: "NOT_FOUND", 405: "METHOD"}.get(e.status_code, "HTTP"), "check_request"
    )


@app.exception_handler(Exception)
def on_crash(request: Request, e: Exception) -> JSONResponse:
    log.error("trace=%s crash=%s", getattr(request.state, "trace", ""), type(e).__name__, exc_info=e)
    return problem(request, 500, "INTERNAL", "retry_same_key")


def route_name(request: Request) -> str:
    return getattr(request.scope.get("route"), "path", "?")


class Guard:
    """Трассировка и предел размера тела, включая потоковую передачу без Content-Length."""

    def __init__(self, inner: Any) -> None:
        self.inner = inner

    async def __call__(self, scope: Any, receive: Any, send: Any) -> None:
        if scope["type"] != "http":
            return await self.inner(scope, receive, send)
        trace = secrets.token_hex(16)
        scope.setdefault("state", {})["trace"] = trace
        size, started = 0, False

        async def limited() -> Any:
            nonlocal size
            msg = await receive()
            size += len(msg.get("body", b""))
            if size > MAX_BODY:
                # FastAPI превращает сбой чтения тела в 400, поэтому причина сохраняется отдельно.
                scope["state"]["too_large"] = True
                raise ApiError(413, "LIMIT", "reduce_size")
            return msg

        async def traced(msg: Any) -> None:
            nonlocal started
            if msg["type"] == "http.response.start":
                started = True
                msg["headers"] = [*msg["headers"], (b"x-trace-id", trace.encode()), (b"cache-control", b"no-store"),
                                  (b"x-content-type-options", b"nosniff")]  # fmt: skip
            await send(msg)

        try:
            await self.inner(scope, limited, traced)
        except ApiError as e:
            if started:
                raise
            await problem(Request(scope), e.status, e.code, e.action)(scope, receive, traced)


app.add_middleware(Guard)
# Desktop-клиент работает с собственного origin и передаёт токен в заголовке, cookie ему не нужны.
app.add_middleware(
    CORSMiddleware,
    allow_origins=["tauri://localhost", "http://tauri.localhost"],
    allow_methods=["GET", "POST", "PUT", "DELETE"],
    allow_headers=["Authorization", "Content-Type", "If-Match", "Idempotency-Key", "X-OEL-Client"],
    expose_headers=["ETag", "X-Trace-Id", "X-Content-SHA256"],
)


# ── Сеанс и права ───────────────────────────────────────────────────────
class User(BaseModel):
    id: str
    org: str
    login: str
    is_admin: bool


def current_user(request: Request, authorization: Annotated[str, Header()] = "") -> User:
    token = authorization[7:] if authorization.startswith("Bearer ") else ""
    if not token:
        token = request.cookies.get(COOKIE, "")
        # Защита от CSRF: простая форма с чужого сайта такой заголовок отправить не может.
        if token and request.method not in ("GET", "HEAD") and request.headers.get("x-oel-client") != "1":
            raise ApiError(403, "CSRF", "use_client")
    if not token:
        raise ApiError(401, "UNAUTHENTICATED", "sign_in")
    with pool.connection() as conn:
        row = conn.execute(
            "SELECT u.id, u.org, u.login, u.is_admin FROM sessions s JOIN users u ON u.id = s.user_id"
            " WHERE s.token_hash = %s AND s.expires_at > now() AND u.active",
            (sha256(token),),
        ).fetchone()
    if not row:
        raise ApiError(401, "UNAUTHENTICATED", "sign_in")
    user = User(**row)
    request.state.user = user
    limiter.hit(user.id, RATE)
    return user


Auth = Annotated[User, Depends(current_user)]


def org_conn(user: Auth) -> Iterator[Conn]:
    with pool.connection() as conn, org_tx(conn, user.org):
        yield conn


# scope="function": транзакция фиксируется до отправки ответа, 201 никогда не опережает запись.
Db = Annotated[Conn, Depends(org_conn, scope="function")]


def blobs() -> BlobStore:
    return BlobStore()


Blobs = Annotated[BlobStore, Depends(blobs)]


class Access(BaseModel):
    roles: set[str]
    can_export: bool


def access(request: Request, conn: Conn, user: User, project: str, *need: str) -> Access:
    """Проверка прав всегда идёт первой; чужой проект неотличим от отсутствующего."""
    row = conn.execute(
        "SELECT roles, can_export FROM members WHERE project = %s AND user_id = %s", (project, user.id)
    ).fetchone()
    if not row:
        raise ApiError(404, "NOT_FOUND", "check_id")
    request.state.project = project
    acc = Access(roles=set(row["roles"]), can_export=row["can_export"])
    if need and not acc.roles & set(need):
        raise ApiError(403, "FORBIDDEN", "request_role", need=sorted(need))
    return acc


def artifact(conn: Conn, id_: str) -> dict[str, Any]:
    row = conn.execute("SELECT * FROM artifacts WHERE id = %s", (id_,)).fetchone()
    if not row:
        raise ApiError(404, "NOT_FOUND", "check_id")
    return row


def known_operation(conn: Conn, key: str, fingerprint: str) -> dict[str, Any] | None:
    """SYNC-12: точный повтор возвращает прежний результат."""
    row = conn.execute("SELECT * FROM operations WHERE key = %s", (key,)).fetchone()
    if not row:
        return None
    if row["fingerprint"] is None:
        raise ApiError(409, "OP_UNVERIFIED", "use_new_key")
    if not hmac.compare_digest(row["fingerprint"], fingerprint):
        raise ApiError(409, "OP_MISMATCH", "use_new_key")
    return row["result"]


def record(
    conn: Conn, user: User, key: str, project: str, kind: str, fp: str, result: dict[str, Any]
) -> None:
    conn.execute(
        "INSERT INTO operations (org, key, project, actor, kind, fingerprint, status, result)"
        " VALUES (%s,%s,%s,%s,%s,%s,'done',%s)",
        (user.org, key, project, user.login, kind, fp, Jsonb(result)),
    )


def emit(conn: Conn, user: User, project: str, kind: str, body: dict[str, Any]) -> None:
    event = {"eventId": new_id("evt"), "kind": kind, **body}
    conn.execute(
        "INSERT INTO outbox (org, project, event) VALUES (%s,%s,%s)", (user.org, project, Jsonb(event))
    )


def lock(conn: Conn, user: User, *names: str) -> None:
    for name in sorted(names):
        conn.execute("SELECT pg_advisory_xact_lock(hashtextextended(%s, 0))", (f"{user.org}/{name}",))


# ── Сеанс ───────────────────────────────────────────────────────────────
class Login(BaseModel):
    login: str = Field(max_length=200)
    password: str = Field(max_length=500)
    cookie: bool = True


@app.post("/v1/session")
def sign_in(body: Login, request: Request, response: Response) -> dict[str, Any]:
    ip = request.client.host if request.client else "?"
    limiter.hit(f"login:{ip}", LOGIN_RATE * 3)
    limiter.hit(f"login:{body.login.lower()}", LOGIN_RATE)
    with pool.connection() as conn:
        row = conn.execute(
            "SELECT * FROM users WHERE login = %s AND active", (body.login.lower(),)
        ).fetchone()
    ok = check_password(body.password, row["password"] if row else DUMMY)
    if not row or not ok:
        if row:
            with pool.connection() as conn, org_tx(conn, row["org"]):
                audit(
                    conn,
                    row["org"],
                    None,
                    row["login"],
                    "session.create",
                    "",
                    request.state.trace,
                    "BAD_CREDENTIALS",
                )
        raise ApiError(401, "BAD_CREDENTIALS", "check_password")
    token = secrets.token_urlsafe(32)
    with pool.connection() as conn:
        with conn.transaction():
            conn.execute("DELETE FROM sessions WHERE expires_at < now()")
            conn.execute(
                "INSERT INTO sessions VALUES (%s,%s, now() + make_interval(hours => %s))",
                (sha256(token), row["id"], SESSION_HOURS),
            )
        with org_tx(conn, row["org"]):
            audit(conn, row["org"], None, row["login"], "session.create", "", request.state.trace)
    out: dict[str, Any] = {"login": row["login"], "isAdmin": row["is_admin"]}
    if body.cookie:
        response.set_cookie(COOKIE, token, max_age=SESSION_HOURS * 3600, httponly=True, secure=COOKIE_SECURE,
                            samesite="strict", path="/v1")  # fmt: skip
    else:
        out["token"] = token
    return out


@app.delete("/v1/session", status_code=204)
def sign_out(
    user: Auth, request: Request, response: Response, authorization: Annotated[str, Header()] = ""
) -> None:
    token = authorization[7:] or request.cookies.get(COOKIE, "")
    with pool.connection() as conn:
        conn.execute("DELETE FROM sessions WHERE token_hash = %s AND user_id = %s", (sha256(token), user.id))
    response.delete_cookie(COOKIE, path="/v1")


@app.get("/v1/me")
def me(user: Auth, conn: Db) -> dict[str, Any]:
    rows = conn.execute(
        "SELECT p.id, p.name, m.roles, m.can_export FROM members m JOIN projects p ON p.id = m.project"
        " WHERE m.user_id = %s ORDER BY p.name", (user.id,),
    ).fetchall()  # fmt: skip
    projects = [
        {"projectId": r["id"], "name": r["name"], "roles": r["roles"], "canExport": r["can_export"]}
        for r in rows
    ]
    return {"login": user.login, "isAdmin": user.is_admin, "projects": projects}


# ── Проекты и участники ─────────────────────────────────────────────────
class ProjectIn(BaseModel):
    projectId: Id
    name: str = Field(min_length=1, max_length=300)


@app.post("/v1/projects", status_code=201)
def create_project(body: ProjectIn, user: Auth, conn: Db, request: Request) -> dict[str, Any]:
    if not user.is_admin:
        raise ApiError(403, "FORBIDDEN", "request_role", need=["admin"])
    row = conn.execute(
        "INSERT INTO projects VALUES (%s,%s,%s) ON CONFLICT DO NOTHING RETURNING id",
        (user.org, body.projectId, body.name),
    ).fetchone()
    if not row:
        raise ApiError(409, "PROJECT_EXISTS", "open_existing")
    conn.execute(
        "INSERT INTO members VALUES (%s,%s,%s,%s,true)",
        (user.org, body.projectId, user.id, ["admin", "editor"]),
    )
    audit(conn, user.org, body.projectId, user.login, "project.create", body.projectId, request.state.trace)
    return {"projectId": body.projectId}


class MemberIn(BaseModel):
    roles: list[Literal["reader", "commenter", "editor", "reviewer", "publisher", "admin", "auditor"]]
    canExport: bool = False


@app.put("/v1/projects/{project}/members/{login}")
def put_member(
    project: Id, login: str, body: MemberIn, user: Auth, conn: Db, request: Request
) -> dict[str, Any]:
    access(request, conn, user, project, "admin")
    target = conn.execute("SELECT id FROM users WHERE login = %s", (login.lower(),)).fetchone()
    if not target:
        raise ApiError(404, "NOT_FOUND", "check_id")
    if target["id"] == user.id and "admin" not in body.roles:
        raise ApiError(409, "LAST_ADMIN", "ask_other_admin")
    if body.roles:
        conn.execute(
            "INSERT INTO members VALUES (%s,%s,%s,%s,%s) ON CONFLICT (org, project, user_id)"
            " DO UPDATE SET roles = excluded.roles, can_export = excluded.can_export",
            (user.org, project, target["id"], sorted(set(body.roles)), body.canExport),
        )
    else:
        conn.execute("DELETE FROM members WHERE project = %s AND user_id = %s", (project, target["id"]))
    audit(
        conn,
        user.org,
        project,
        user.login,
        "member.set",
        f"{login}: {','.join(sorted(body.roles))}",
        request.state.trace,
    )
    return {"login": login.lower(), "roles": body.roles, "canExport": body.canExport}


@app.get("/v1/projects/{project}/members")
def list_members(project: Id, user: Auth, conn: Db, request: Request) -> list[dict[str, Any]]:
    access(request, conn, user, project, "admin")
    return conn.execute(
        'SELECT u.login, m.roles, m.can_export AS "canExport" FROM members m JOIN users u ON u.id = m.user_id'
        " WHERE m.project = %s ORDER BY u.login", (project,),
    ).fetchall()  # fmt: skip


@app.get("/v1/projects/{project}/artifacts")
def list_artifacts(project: Id, user: Auth, conn: Db, request: Request) -> list[dict[str, Any]]:
    drafts = bool(access(request, conn, user, project).roles & DRAFT_ROLES)
    return conn.execute(
        'SELECT a.id AS "artifactId", a.name, max(r.rev) AS rev FROM artifacts a JOIN revisions r ON r.artifact = a.id'
        " WHERE a.project = %s AND (%s OR r.state = 'published') GROUP BY a.id, a.name ORDER BY a.name",
        (project, drafts),
    ).fetchall()


# ── Ревизии (API-02) ────────────────────────────────────────────────────
class RevisionIn(BaseModel):
    projectId: Id
    # Канонический текст снимка: отпечаток считается по тем же байтам, что у клиента.
    snapshot: str


Key = Annotated[str, Header(alias="Idempotency-Key", pattern=r"^[\w-]{8,100}$")]


@app.post("/v1/artifacts/{id_}/revisions", status_code=201)
def create_revision(
    id_: Id, body: RevisionIn, user: Auth, conn: Db, store: Blobs, request: Request, key: Key,
    if_match: Annotated[str, Header()],
) -> dict[str, Any]:  # fmt: skip
    access(request, conn, user, body.projectId, "editor")
    m = re.fullmatch(r'"?(\d{1,9})"?', if_match)
    if not m:
        raise ApiError(422, "BAD_FIELD", "fix_request", path="If-Match")
    base = int(m[1])
    lock(conn, user, f"artifact/{id_}", f"op/{key}")
    data = body.snapshot.encode()
    sha = sha256(data)
    fp = sha256(canonical(["revision", id_, body.projectId, base, sha]))
    if prior := known_operation(conn, key, fp):
        return prior
    row = conn.execute("SELECT project, rev FROM artifacts WHERE id = %s", (id_,)).fetchone()
    if row and row["project"] != body.projectId:
        raise ApiError(404, "NOT_FOUND", "check_id")
    head = row["rev"] if row else 0
    if base != head:
        raise ApiError(412, "BASE_CHANGED", "compare_and_merge", rev=head)
    try:
        doc = json.loads(data)
    except (ValueError, RecursionError):
        raise ApiError(422, "BAD_FIELD", "fix_document", path="snapshot") from None
    checks.validate_doc(doc, id_, body.projectId)
    store.put(user.org, data)
    rev = head + 1
    conn.execute(
        "INSERT INTO artifacts VALUES (%s,%s,%s,%s,%s) ON CONFLICT (org, id) DO UPDATE SET rev = excluded.rev, name = excluded.name",
        (user.org, id_, body.projectId, doc["name"][:300], rev),
    )
    conn.execute(
        "INSERT INTO revisions (org, artifact, rev, sha256, author) VALUES (%s,%s,%s,%s,%s)",
        (user.org, id_, rev, sha, user.login),
    )
    result = {"operationId": key, "artifactId": id_, "rev": rev, "sha256": sha}
    record(conn, user, key, body.projectId, "revision", fp, result)
    emit(conn, user, body.projectId, "revision.created", {"artifactId": id_, "rev": rev})
    audit(
        conn,
        user.org,
        body.projectId,
        user.login,
        "revision.create",
        id_,
        request.state.trace,
        prev=head or None,
        new=rev,
    )
    return result


@app.get("/v1/artifacts/{id_}")
def get_artifact(id_: Id, user: Auth, conn: Db, request: Request) -> dict[str, Any]:
    a = artifact(conn, id_)
    drafts = bool(access(request, conn, user, a["project"]).roles & DRAFT_ROLES)
    revs = conn.execute(
        "SELECT rev, state, author, at, sha256 FROM revisions WHERE artifact = %s AND (%s OR state = 'published')"
        " ORDER BY rev DESC", (id_, drafts),
    ).fetchall()  # fmt: skip
    decisions = conn.execute(
        "SELECT rev, action, actor, reason, at FROM decisions WHERE artifact = %s AND rev = ANY(%s) ORDER BY id",
        (id_, [r["rev"] for r in revs]),
    ).fetchall()
    return {"artifactId": id_, "projectId": a["project"], "name": a["name"], "rev": revs[0]["rev"] if revs else None,
            "revisions": revs, "decisions": decisions}  # fmt: skip


@app.get("/v1/artifacts/{id_}/revisions/{rev}")
def get_revision(id_: Id, rev: int, user: Auth, conn: Db, store: Blobs, request: Request) -> Response:
    a = artifact(conn, id_)
    acc = access(request, conn, user, a["project"])
    row = conn.execute(
        "SELECT sha256, state FROM revisions WHERE artifact = %s AND rev = %s", (id_, rev)
    ).fetchone()
    if not row or (row["state"] != "published" and not acc.roles & DRAFT_ROLES):
        raise ApiError(404, "NOT_FOUND", "check_id")
    data = store.get(user.org, row["sha256"])
    return Response(
        data, media_type="application/json", headers={"ETag": f'"{rev}"', "X-Content-SHA256": row["sha256"]}
    )


class StateIn(BaseModel):
    rev: int = Field(ge=1)
    action: Literal["submit", "approve", "reject", "publish", "withdraw", "archive"]
    reason: str = Field("", max_length=2000)


@app.post("/v1/artifacts/{id_}/state")
def change_state(
    id_: Id, body: StateIn, user: Auth, conn: Db, store: Blobs, request: Request
) -> dict[str, Any]:
    a = artifact(conn, id_)
    src, dst, role, need_reason = TRANSITIONS[body.action]
    access(request, conn, user, a["project"], role)
    row = conn.execute(
        "SELECT sha256, state FROM revisions WHERE artifact = %s AND rev = %s FOR UPDATE", (id_, body.rev)
    ).fetchone()
    if not row:
        raise ApiError(404, "NOT_FOUND", "check_id")
    if row["state"] != src:
        raise ApiError(409, "BAD_STATE", "refresh", state=row["state"])
    if need_reason and not body.reason.strip():
        raise ApiError(422, "REASON_REQUIRED", "add_reason")
    if body.action in ("approve", "publish"):
        errors = checks.critical(json.loads(store.get(user.org, row["sha256"])))
        if errors:
            raise ApiError(
                409, "CRITICAL_ERRORS", "fix_document", count=len(errors), codes=sorted(set(errors))
            )
    conn.execute("UPDATE revisions SET state = %s WHERE artifact = %s AND rev = %s", (dst, id_, body.rev))
    conn.execute(
        "INSERT INTO decisions (org, artifact, rev, action, actor, reason) VALUES (%s,%s,%s,%s,%s,%s)",
        (user.org, id_, body.rev, body.action, user.login, body.reason.strip()),
    )
    emit(conn, user, a["project"], "revision.state", {"artifactId": id_, "rev": body.rev, "state": dst})
    audit(
        conn,
        user.org,
        a["project"],
        user.login,
        f"state.{body.action}",
        id_,
        request.state.trace,
        new=body.rev,
    )
    return {"artifactId": id_, "rev": body.rev, "state": dst}


@app.get("/v1/operations/{id_}")
def get_operation(id_: Id, user: Auth, conn: Db, request: Request) -> dict[str, Any]:
    for sql in (
        "SELECT project, actor, status, result FROM operations WHERE key = %s",
        "SELECT project, actor, status, result FROM jobs WHERE id = %s",
    ):
        row = conn.execute(sql, (id_,)).fetchone()
        if row:
            acc = access(request, conn, user, row["project"])
            if row["actor"] != user.login and not acc.roles & {"admin", "auditor"}:
                raise ApiError(404, "NOT_FOUND", "check_id")
            result = dict(row["result"] or {})
            if row["actor"] != user.login:
                result.pop("download", None)
            return {"operationId": id_, "status": row["status"], "result": result}
    raise ApiError(404, "NOT_FOUND", "retry_same_key")


# ── Замечания ───────────────────────────────────────────────────────────
class RemarkIn(BaseModel):
    id: Id
    rev: int = Field(ge=1)
    text: str = Field(min_length=1, max_length=4000)
    deviceId: str | None = Field(None, max_length=80)
    viewpoint: dict[str, float] | None = None


@app.post("/v1/artifacts/{id_}/remarks", status_code=201)
def add_remark(id_: Id, body: RemarkIn, user: Auth, conn: Db, request: Request) -> dict[str, Any]:
    """Повторная отправка той же темы не создаёт вторую задачу (E03)."""
    a = artifact(conn, id_)
    acc = access(request, conn, user, a["project"], "commenter", "editor", "reviewer")
    rev = conn.execute(
        "SELECT state FROM revisions WHERE artifact = %s AND rev = %s", (id_, body.rev)
    ).fetchone()
    if not rev or (rev["state"] != "published" and not acc.roles & DRAFT_ROLES):
        raise ApiError(404, "NOT_FOUND", "check_id")
    data = body.model_dump()
    new = conn.execute(
        "INSERT INTO remarks (org, id, artifact, rev, author, body) VALUES (%s,%s,%s,%s,%s,%s)"
        " ON CONFLICT DO NOTHING RETURNING id",
        (user.org, body.id, id_, body.rev, user.login, Jsonb(data)),
    ).fetchone()
    if new:
        audit(conn, user.org, a["project"], user.login, "remark.create", body.id, request.state.trace)
        return {"id": body.id, "created": True}
    old = conn.execute("SELECT artifact, author, body FROM remarks WHERE id = %s", (body.id,)).fetchone()
    if not old or old["artifact"] != id_ or old["author"] != user.login or old["body"] != data:
        raise ApiError(409, "OP_MISMATCH", "use_new_key")
    return {"id": body.id, "created": False}


@app.get("/v1/artifacts/{id_}/remarks")
def list_remarks(id_: Id, user: Auth, conn: Db, request: Request) -> list[dict[str, Any]]:
    a = artifact(conn, id_)
    drafts = bool(access(request, conn, user, a["project"]).roles & DRAFT_ROLES)
    return conn.execute(
        "SELECT m.id, m.rev, m.author, m.body, m.status, m.closed_by, m.at FROM remarks m"
        " JOIN revisions r ON r.artifact = m.artifact AND r.rev = m.rev"
        " WHERE m.artifact = %s AND (%s OR r.state = 'published') ORDER BY m.at", (id_, drafts),
    ).fetchall()  # fmt: skip


@app.post("/v1/remarks/{id_}/close")
def close_remark(id_: Id, user: Auth, conn: Db, request: Request) -> dict[str, Any]:
    row = conn.execute(
        "SELECT a.project, m.status FROM remarks m JOIN artifacts a ON a.id = m.artifact WHERE m.id = %s FOR UPDATE OF m",
        (id_,),
    ).fetchone()
    if not row:
        raise ApiError(404, "NOT_FOUND", "check_id")
    access(request, conn, user, row["project"], "reviewer")
    if row["status"] == "open":
        conn.execute("UPDATE remarks SET status = 'closed', closed_by = %s WHERE id = %s", (user.login, id_))
        audit(conn, user.org, row["project"], user.login, "remark.close", id_, request.state.trace)
    return {"id": id_, "status": "closed"}


# ── Обмен (PKG-02) ──────────────────────────────────────────────────────
@app.post("/v1/transfers", status_code=201)
def create_transfer(
    user: Auth, conn: Db, request: Request, env: Annotated[dict[str, Any], Body()]
) -> Response:
    project = env.get("projectId")
    if not isinstance(project, str):
        raise exchange.bad("projectId")
    acc = access(request, conn, user, project, "editor")
    try:
        route, kind = exchange.validate(env)
    except ApiError as e:
        if e.code != "PROFILE_UNKNOWN":
            raise
        tid = new_id("trf")
        src = env["source"]
        conn.execute(
            "INSERT INTO transfers (org, id, project, source_app, source_artifact, source_rev, status, author, envelope, reason)"
            " VALUES (%s,%s,%s,%s,%s,%s,'quarantined',%s,%s,%s)",
            (
                user.org,
                tid,
                project,
                src["app"],
                src["artifactId"],
                src["rev"],
                user.login,
                Jsonb(env),
                e.code,
            ),
        )
        audit(conn, user.org, project, user.login, "transfer.quarantine", tid, request.state.trace, e.code)
        # Ответ, а не исключение: сохранённый для диагностики пакет не должен откатиться.
        return problem(request, 422, e.code, e.action, transferId=tid)
    source, op = env["source"], env["operationId"]
    if not re.fullmatch(r"[\w-]{8,100}", op):
        raise exchange.bad("operationId")
    outbound = source["app"] == exchange.APP
    if outbound and not acc.can_export:
        raise ApiError(403, "EXPORT_FORBIDDEN", "request_export_permission")
    lock(conn, user, f"op/{op}", f"source/{project}/{route}/{source['artifactId']}")
    fp = sha256(canonical(["transfer", project, source, env["target"], env["kind"], env["payload"]]))
    if prior := known_operation(conn, op, fp):
        return JSONResponse(prior, 201)
    if outbound:
        row = conn.execute(
            "SELECT r.state FROM revisions r JOIN artifacts a ON a.id = r.artifact"
            " WHERE a.project = %s AND r.artifact = %s AND r.rev = %s",
            (project, source["artifactId"], source["rev"]),
        ).fetchone()
        if not row:
            raise ApiError(404, "SOURCE_UNAVAILABLE", "check_source")
        if kind in ("release", "request") and row["state"] != "published":
            raise ApiError(409, "NOT_RELEASED", "publish_revision", state=row["state"])
    late = conn.execute(
        "SELECT max(source_rev) AS rev FROM transfers WHERE project = %s AND route = %s AND source_app = %s"
        " AND source_artifact = %s AND status IN ('proposed','accepted')",
        (project, route, source["app"], source["artifactId"]),
    ).fetchone()
    if late and late["rev"] and late["rev"] > source["rev"]:
        raise ApiError(409, "LATE_REVISION", "send_latest", rev=late["rev"])
    tid = new_id("trf")
    result = {"transferId": tid, "status": "proposed", "route": route, "url": f"/v1/transfers/{tid}"}
    conn.execute(
        "INSERT INTO transfers (org, id, project, route, source_app, source_artifact, source_rev, status, author, envelope)"
        " VALUES (%s,%s,%s,%s,%s,%s,%s,'proposed',%s,%s)",
        (
            user.org,
            tid,
            project,
            route,
            source["app"],
            source["artifactId"],
            source["rev"],
            user.login,
            Jsonb(env),
        ),
    )
    record(conn, user, op, project, "transfer", fp, result)
    emit(conn, user, project, "transfer.proposed", {"transferId": tid, "route": route})
    audit(
        conn, user.org, project, user.login, f"transfer.{route}", tid, request.state.trace, new=source["rev"]
    )
    return JSONResponse(result, 201)


@app.get("/v1/projects/{project}/transfers")
def list_transfers(project: Id, user: Auth, conn: Db, request: Request) -> list[dict[str, Any]]:
    access(request, conn, user, project, *DRAFT_ROLES)
    return conn.execute(
        'SELECT id AS "transferId", route, source_app AS "sourceApp", source_rev AS "sourceRev", status, author, at, reason'
        " FROM transfers WHERE project = %s ORDER BY at DESC LIMIT 200", (project,),
    ).fetchall()  # fmt: skip


def load_transfer(conn: Conn, id_: str, suffix: Literal["", " FOR UPDATE"] = "") -> dict[str, Any]:
    row = conn.execute("SELECT * FROM transfers WHERE id = %s" + suffix, (id_,)).fetchone()
    if not row:
        raise ApiError(404, "NOT_FOUND", "check_id")
    return row


@app.get("/v1/transfers/{id_}")
def get_transfer(id_: Id, user: Auth, conn: Db, request: Request) -> dict[str, Any]:
    t = load_transfer(conn, id_)
    access(request, conn, user, t["project"], *DRAFT_ROLES)
    return {"transferId": id_, "route": t["route"], "status": t["status"], "reason": t["reason"],
            "envelope": t["envelope"], "result": t["result"]}  # fmt: skip


class AcceptIn(BaseModel):
    decision: Literal["accept", "postpone", "pin"] = "accept"
    reason: str = Field("", max_length=2000)


@app.post("/v1/transfers/{id_}/accept")
def accept_transfer(id_: Id, body: AcceptIn, user: Auth, conn: Db, request: Request) -> dict[str, Any]:
    t = load_transfer(conn, id_, " FOR UPDATE")
    access(request, conn, user, t["project"], "editor", "reviewer")
    status = {"accept": "accepted", "postpone": "postponed", "pin": "pinned"}[body.decision]
    if t["status"] == status:
        return t["result"]
    if t["status"] not in ("proposed", "postponed"):
        raise ApiError(409, "BAD_STATE", "refresh", state=t["status"])
    if body.decision == "pin" and not body.reason.strip():
        raise ApiError(422, "REASON_REQUIRED", "add_reason")
    result: dict[str, Any] = {"transferId": id_, "status": status, "url": f"/v1/transfers/{id_}"}
    if body.decision == "accept" and t["route"] in ("X23", "X24"):
        fresh: list[str] = []
        repeated: list[str] = []
        for line in t["envelope"]["payload"]["lines"]:
            new = conn.execute(
                "INSERT INTO demand VALUES (%s,%s,%s,%s) ON CONFLICT DO NOTHING RETURNING key",
                (user.org, t["project"], line["demandKey"], id_),
            ).fetchone()
            (fresh if new else repeated).append(line["demandKey"])
        result |= {"fresh": fresh, "repeated": repeated}
    conn.execute(
        "UPDATE transfers SET status = %s, result = %s, reason = %s WHERE id = %s",
        (status, Jsonb(result), body.reason.strip(), id_),
    )
    emit(conn, user, t["project"], "transfer.decided", {"transferId": id_, "status": status})
    audit(conn, user.org, t["project"], user.login, f"transfer.{body.decision}", id_, request.state.trace)
    return result


# ── Журнал, задания, временные ссылки ───────────────────────────────────
@app.get("/v1/projects/{project}/audit")
def read_audit(
    project: Id, user: Auth, conn: Db, request: Request, before: int = 2**62
) -> list[dict[str, Any]]:
    access(request, conn, user, project, "auditor")
    return conn.execute(
        'SELECT id, at, actor, action, target, prev_rev AS "prevRev", new_rev AS "newRev", trace_id AS "traceId", outcome'
        " FROM audit WHERE project = %s AND id < %s ORDER BY id DESC LIMIT 200", (project, before),
    ).fetchall()  # fmt: skip


class JobIn(BaseModel):
    kind: Literal["audit_csv", "artifact_check"]
    artifactId: Id | None = None
    rev: int | None = None


@app.post("/v1/projects/{project}/jobs", status_code=202)
def create_job(project: Id, body: JobIn, user: Auth, conn: Db, request: Request, key: Key) -> dict[str, Any]:
    acc = access(request, conn, user, project, *(["auditor"] if body.kind == "audit_csv" else DRAFT_ROLES))
    if not acc.can_export:
        raise ApiError(403, "EXPORT_FORBIDDEN", "request_export_permission")
    if body.kind == "artifact_check" and (
        not body.artifactId or artifact(conn, body.artifactId)["project"] != project or not body.rev
    ):
        raise ApiError(404, "NOT_FOUND", "check_id")
    lock(conn, user, f"op/{key}")
    args = body.model_dump()
    old = conn.execute("SELECT project, actor, args, status FROM jobs WHERE id = %s", (key,)).fetchone()
    if old:
        if (old["project"], old["actor"], old["args"]) != (project, user.login, args):
            raise ApiError(409, "OP_MISMATCH", "use_new_key")
        return {"operationId": key, "status": old["status"]}
    conn.execute(
        "INSERT INTO jobs (org, id, project, actor, kind, args) VALUES (%s,%s,%s,%s,%s,%s)",
        (user.org, key, project, user.login, body.kind, Jsonb(args)),
    )
    audit(conn, user.org, project, user.login, f"export.{body.kind}", key, request.state.trace)
    return {"operationId": key, "status": "queued"}


@app.get("/v1/downloads/{token}")
def download(token: str, user: Auth, conn: Db, store: Blobs) -> Response:
    row = conn.execute(
        "SELECT sha256, name FROM downloads WHERE token_hash = %s AND user_id = %s AND expires_at > now()",
        (sha256(token), user.id),
    ).fetchone()
    if not row:
        raise ApiError(404, "NOT_FOUND", "request_new_link")
    headers = {"Content-Disposition": f'attachment; filename="{row["name"]}"'}
    return Response(
        store.get(user.org, row["sha256"]), media_type="application/octet-stream", headers=headers
    )


@app.get("/v1/health")
def health() -> dict[str, str]:
    with pool.connection() as conn:
        conn.execute("SELECT 1 FROM schema_version LIMIT 1")
    return {"status": "ok"}
