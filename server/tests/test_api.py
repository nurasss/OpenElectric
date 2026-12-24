import json
import os
from concurrent.futures import ThreadPoolExecutor

import pytest
from conftest import World, fixture

from app import checks, main, worker
from app.core import BlobStore, connect, migrate, new_id, org_tx

ROUTES = ["X21", "X22", "X23", "X24", "X25", "X28", "X48", "X49"]


def refused(r, status, code):
    assert (r.status_code, r.json().get("code")) == (status, code), r.text
    assert r.headers["content-type"] == "application/problem+json"
    body = r.json()
    assert body["traceId"] == r.headers["x-trace-id"] and body["action"]


# ── API-02, SYNC-12 ──
def test_revision_replay_mismatch_and_conflict(w):
    key = new_id("op")
    first = w.push(key=key)
    assert first.status_code == 201 and first.json()["rev"] == 1
    assert w.push(key=key).json() == first.json()
    refused(w.push(key=key, doc=w.doc() | {"name": "другое"}), 409, "OP_MISMATCH")
    refused(w.push(base=0), 412, "BASE_CHANGED")
    assert w.push(base=1).json()["rev"] == 2
    # Точный повтор возвращает прежний результат, хотя база уже изменилась.
    assert w.push(key=key).json() == first.json()
    op = w.call("editor", "GET", f"/v1/operations/{key}").json()
    assert op == {"operationId": key, "status": "done", "result": first.json()}
    got = w.call("editor", "GET", f"/v1/artifacts/{w.artifact}/revisions/1")
    assert got.json() == w.doc() and got.headers["etag"] == '"1"'


def test_expired_key_is_unverified(w):
    key = new_id("op")
    w.push(key=key)
    with connect() as conn:
        conn.execute("UPDATE operations SET fingerprint = NULL WHERE key = %s", (key,))
    refused(w.push(key=key), 409, "OP_UNVERIFIED")


def test_concurrent_writers_only_one_wins(w):
    w.push()
    with ThreadPoolExecutor(8) as ex:
        codes = sorted(r.status_code for r in ex.map(lambda _: w.push(base=1), range(8)))
    assert codes == [201] + [412] * 7
    key = new_id("op")
    with ThreadPoolExecutor(8) as ex:
        same = [r.json() for r in ex.map(lambda _: w.push(base=2, key=key), range(8))]
    assert all(s == same[0] for s in same) and same[0]["rev"] == 3


def test_bad_documents(w):
    refused(w.push(doc=w.doc() | {"schemaVersion": 99}), 422, "SCHEMA_UNSUPPORTED")
    refused(w.push(doc=w.doc() | {"wires": [1]}), 422, "BAD_FIELD")
    refused(w.push(doc=w.doc() | {"artifactId": "x"}), 422, "BAD_FIELD")
    r = w.call(
        "editor",
        "POST",
        f"/v1/artifacts/{w.artifact}/revisions",
        json={"projectId": w.project, "snapshot": "[" * 200000},
        headers={"If-Match": "0", "Idempotency-Key": new_id("op")},
    )
    refused(r, 422, "BAD_FIELD")


# ── Роли, REV-01 ──
def test_state_machine_roles_and_history(w):
    w.push()
    for who in ("reader", "commenter", "editor", "publisher", "auditor"):
        assert w.state(who, "approve").status_code == 403
    refused(w.state("reviewer", "approve"), 409, "BAD_STATE")
    assert w.state("editor", "submit").status_code == 200
    refused(w.state("reviewer", "reject"), 422, "REASON_REQUIRED")
    assert w.state("reviewer", "reject", reason="нет узла").json()["state"] == "draft"
    refused(w.call("reader", "GET", f"/v1/artifacts/{w.artifact}/revisions/1"), 404, "NOT_FOUND")
    w.publish()
    assert w.call("reader", "GET", f"/v1/artifacts/{w.artifact}/revisions/1").status_code == 200
    w.push(base=1)
    assert [r["rev"] for r in w.call("reader", "GET", f"/v1/artifacts/{w.artifact}").json()["revisions"]] == [
        1
    ]
    assert w.state("publisher", "withdraw", reason="отзыв").json()["state"] == "archived"
    d = w.call("editor", "GET", f"/v1/artifacts/{w.artifact}").json()["decisions"]
    assert d[-1]["reason"] == "отзыв" and d[0]["action"] == "submit"


def test_critical_errors_block_approval(w):
    w.push(doc=w.doc("relay-broken-port"))
    w.state("editor", "submit")
    r = w.state("reviewer", "approve")
    refused(r, 409, "CRITICAL_ERRORS")
    assert "PORT_BROKEN" in r.json()["codes"]


@pytest.mark.parametrize("name", ["relay", "relay-broken-port", "relay-duplicate-tags"])
def test_checks_match_core(name):
    assert sorted(checks.critical(fixture(name))) == fixture("expected-critical")[name]


@pytest.mark.parametrize("who", ["reader", "commenter", "reviewer", "publisher", "auditor"])
def test_only_editor_writes(w, who):
    refused(w.push(who=who), 403, "FORBIDDEN")


def test_authentication(w, client):
    refused(client.get("/v1/me"), 401, "UNAUTHENTICATED")
    refused(client.post("/v1/session", json={"login": "нет", "password": "x"}), 401, "BAD_CREDENTIALS")
    with connect() as conn:
        conn.execute(
            "UPDATE users SET password = %s WHERE login = %s",
            (main.hash_password("пароль-для-теста"), w.admin),
        )
    r = client.post("/v1/session", json={"login": w.admin, "password": "пароль-для-теста"})
    assert r.status_code == 200 and "httponly" in r.headers["set-cookie"].lower() and "token" not in r.json()
    assert client.get("/v1/me").json()["isAdmin"] is True
    refused(client.post("/v1/projects", json={"projectId": "p", "name": "x"}), 403, "CSRF")
    assert client.delete("/v1/session", headers={"X-OEL-Client": "1"}).status_code == 204
    client.cookies.clear()


# ── SEC-03, SEC-04 ──
def test_organisations_are_isolated(w, client):
    other = World(client)
    w.push()
    for who in ("admin", "editor"):
        refused(other.call(who, "GET", f"/v1/artifacts/{w.artifact}"), 404, "NOT_FOUND")
        refused(other.call(who, "GET", f"/v1/projects/{w.project}/artifacts"), 404, "NOT_FOUND")
    refused(w.call("outsider", "GET", f"/v1/artifacts/{w.artifact}"), 404, "NOT_FOUND")
    with connect() as conn:
        for t in ("artifacts", "revisions", "audit", "operations", "users"):
            with org_tx(conn, other.org):
                assert (
                    conn.execute(f"SELECT count(*) AS n FROM {t} WHERE org = %s", (w.org,)).fetchone()["n"]
                    == 0
                )
        with pytest.raises(Exception, match="row-level security"), org_tx(conn, other.org):
            conn.execute("INSERT INTO projects VALUES (%s,'z','z')", (w.org,))
        with pytest.raises(Exception, match="permission denied"), org_tx(conn, w.org):
            conn.execute("UPDATE audit SET outcome = 'x'")
    # Тот же ID в другой организации независим.
    other.artifact = w.artifact
    assert other.push().json()["rev"] == 1


def test_audit_scope_and_export_job(w):
    w.push(doc=w.doc() | {"name": "СЕКРЕТНОЕ"})
    refused(w.push(who="reader"), 403, "FORBIDDEN")
    url = f"/v1/projects/{w.project}"
    refused(w.call("editor", "GET", f"{url}/audit"), 403, "FORBIDDEN")
    rows = w.call("auditor", "GET", f"{url}/audit").json()
    created = next(r for r in rows if r["action"] == "revision.create")
    assert created["newRev"] == 1 and created["outcome"] == "ok" and created["traceId"]
    assert any(r["outcome"] == "FORBIDDEN" for r in rows)
    assert "СЕКРЕТНОЕ" not in json.dumps(rows, ensure_ascii=False)
    key = new_id("op")
    job = {"json": {"kind": "audit_csv"}, "headers": {"Idempotency-Key": key}}
    r = w.call("auditor", "POST", f"{url}/jobs", **job)
    assert r.status_code == 202 and w.call("auditor", "POST", f"{url}/jobs", **job).json() == r.json()
    with connect() as conn:
        conn.autocommit = True
        while worker.step(conn, BlobStore()):
            pass
    done = w.call("auditor", "GET", f"/v1/operations/{key}").json()
    assert done["status"] == "done"
    link = done["result"]["download"]
    assert "revision.create" in w.call("auditor", "GET", link).text
    refused(w.call("editor", "GET", link), 404, "NOT_FOUND")
    assert any(r["action"] == "export.audit_csv" for r in w.call("auditor", "GET", f"{url}/audit").json())


def test_failed_job_is_reported(w):
    w.push()
    key = new_id("op")
    r = w.call(
        "editor",
        "POST",
        f"/v1/projects/{w.project}/jobs",
        headers={"Idempotency-Key": key},
        json={"kind": "artifact_check", "artifactId": w.artifact, "rev": 7},
    )
    assert r.status_code == 202
    with connect() as conn:
        conn.autocommit = True
        while worker.step(conn, BlobStore()):
            pass
    assert w.call("editor", "GET", f"/v1/operations/{key}").json()["status"] == "failed"


def test_limits(w, monkeypatch):
    monkeypatch.setattr(main, "RATE", 3)
    main.limiter.items.clear()
    codes = [w.call("reader", "GET", "/v1/me").status_code for _ in range(5)]
    assert codes == [200, 200, 200, 429, 429]
    monkeypatch.setattr(main, "RATE", 100000)
    main.limiter.items.clear()
    monkeypatch.setattr(main, "MAX_BODY", 1000)
    refused(w.push(), 413, "LIMIT")


def test_damaged_blob_is_not_served(w):
    r = w.push().json()
    path = BlobStore().path(w.org, r["sha256"])
    path.write_bytes(b"{}")
    refused(w.call("editor", "GET", f"/v1/artifacts/{w.artifact}/revisions/1"), 503, "CHECKSUM")
    path.unlink()
    refused(w.call("editor", "GET", f"/v1/artifacts/{w.artifact}/revisions/1"), 503, "SOURCE_UNAVAILABLE")


# ── Маршруты: успех, повтор, схема, доступ, опоздание, недоступный источник ──
@pytest.mark.parametrize("route", ROUTES)
def test_route(w, route):
    w.push()
    w.push(base=1)
    w.publish(1)
    w.publish(2)
    before = w.call("editor", "GET", f"/v1/artifacts/{w.artifact}/revisions/2").content
    env = w.envelope(route, 2)
    r = w.call("editor", "POST", "/v1/transfers", json=env)
    assert r.status_code == 201 and r.json()["route"] == route, r.text
    assert w.call("editor", "POST", "/v1/transfers", json=env).json() == r.json()
    refused(
        w.call("editor", "POST", "/v1/transfers", json=env | {"source": env["source"] | {"rev": 1}}),
        409,
        "OP_MISMATCH",
    )
    refused(
        w.call("editor", "POST", "/v1/transfers", json=w.envelope(route) | {"payload": {}}), 422, "BAD_FIELD"
    )
    refused(w.call("reader", "POST", "/v1/transfers", json=w.envelope(route)), 403, "FORBIDDEN")
    refused(w.call("outsider", "POST", "/v1/transfers", json=w.envelope(route)), 404, "NOT_FOUND")
    refused(w.call("editor", "POST", "/v1/transfers", json=w.envelope(route, 1)), 409, "LATE_REVISION")
    if env["source"]["app"] == "OpenElectric":
        refused(
            w.call("editor", "POST", "/v1/transfers", json=w.envelope(route, 9)), 404, "SOURCE_UNAVAILABLE"
        )
        w.grant("editor", ["editor"], False)
        refused(w.call("editor", "POST", "/v1/transfers", json=w.envelope(route, 2)), 403, "EXPORT_FORBIDDEN")
        w.grant("editor", ["editor"], True)
    url = f"/v1/transfers/{r.json()['transferId']}"
    refused(w.call("editor", "POST", f"{url}/accept", json={"decision": "pin"}), 422, "REASON_REQUIRED")
    a = w.call("editor", "POST", f"{url}/accept", json={"decision": "accept"})
    assert a.json()["status"] == "accepted" and a.json()["url"] == url
    assert w.call("editor", "POST", f"{url}/accept", json={"decision": "accept"}).json() == a.json()
    refused(w.call("editor", "POST", f"{url}/accept", json={"decision": "postpone"}), 409, "BAD_STATE")
    got = w.call("editor", "GET", url).json()
    assert got["envelope"] == env
    assert w.call("editor", "GET", f"/v1/artifacts/{w.artifact}/revisions/2").content == before


def test_unreleased_revision_cannot_be_issued(w):
    w.push()
    refused(w.call("editor", "POST", "/v1/transfers", json=w.envelope("X23", 1)), 409, "NOT_RELEASED")
    assert w.call("editor", "POST", "/v1/transfers", json=w.envelope("X22", 1)).status_code == 201


def test_unknown_profile_is_kept_for_diagnostics(w):
    r = w.call("editor", "POST", "/v1/transfers", json=w.envelope("X21") | {"schemaVersion": 9})
    refused(r, 422, "PROFILE_UNKNOWN")
    kept = w.call("editor", "GET", f"/v1/transfers/{r.json()['transferId']}").json()
    assert kept["status"] == "quarantined"
    refused(w.call("editor", "POST", f"/v1/transfers/{kept['transferId']}/accept", json={}), 409, "BAD_STATE")


def test_units_rejected(w):
    e = w.envelope("X28")
    e["payload"]["values"][0]["unit"] = "V"
    refused(w.call("editor", "POST", "/v1/transfers", json=e), 422, "UNIT_MISMATCH")


def test_demand_is_not_doubled_through_estimate(w):
    w.push()
    w.publish()
    out = []
    for route in ("X23", "X24"):
        t = w.call("editor", "POST", "/v1/transfers", json=w.envelope(route, 1)).json()
        out.append(w.call("editor", "POST", f"{t['url']}/accept", json={}).json())
    assert out[0]["repeated"] == [] and len(out[0]["fresh"]) == 7
    assert out[1]["fresh"] == [] and out[1]["repeated"] == out[0]["fresh"]


# ── E03 (тестовый заменитель) ──
def test_e03_topic_sent_twice_is_one_task(w):
    w.push()
    topic = {
        "id": new_id("rem"),
        "rev": 1,
        "text": "K17 пересекает стену",
        "deviceId": "d",
        "viewpoint": {"x": 1, "y": 2, "zoom": 1},
    }
    url = f"/v1/artifacts/{w.artifact}/remarks"
    assert [w.call("editor", "POST", url, json=topic).json()["created"] for _ in range(2)] == [True, False]
    refused(w.call("editor", "POST", url, json=topic | {"text": "иное"}), 409, "OP_MISMATCH")
    w.push(base=1)
    rows = w.call("reviewer", "GET", url).json()
    assert len(rows) == 1 and rows[0]["body"]["viewpoint"] == {"x": 1, "y": 2, "zoom": 1}
    close = f"/v1/remarks/{topic['id']}/close"
    refused(w.call("editor", "POST", close), 403, "FORBIDDEN")
    assert w.call("reviewer", "POST", close).json()["status"] == "closed"
    refused(w.call("reader", "POST", url, json=topic), 403, "FORBIDDEN")


# ── CI-01: миграция и откат ──
def test_migration_rollback_and_reapply():
    url = os.environ["OEL_DATABASE_URL"]
    name = new_id("mig")
    with connect() as conn:
        conn.autocommit = True
        conn.execute(f"CREATE DATABASE {name}")
        os.environ["OEL_DATABASE_URL"] = url.rsplit("/", 1)[0] + f"/{name}"
        try:
            with connect() as db:
                assert migrate(db) == 1
                assert migrate(db, 0) == 0
                left = db.execute(
                    "SELECT count(*) AS n FROM pg_tables WHERE schemaname = 'public'"
                ).fetchone()["n"]
                assert left == 1
                assert migrate(db) == 1
        finally:
            os.environ["OEL_DATABASE_URL"] = url
            conn.execute(f"DROP DATABASE {name}")
