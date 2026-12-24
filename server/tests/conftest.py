import json
import os
from pathlib import Path

os.environ.setdefault("OEL_COOKIE_SECURE", "0")
os.environ.setdefault("OEL_RATE_PER_MIN", "100000")
os.environ.setdefault("OEL_LOGIN_RATE_PER_MIN", "100000")

import pytest
from fastapi.testclient import TestClient

from app import main
from app.core import connect, migrate, new_id, sha256

FIXTURES = Path(os.environ.get("OEL_FIXTURES", "/fixtures"))
ROLES = ("reader", "commenter", "editor", "reviewer", "publisher", "auditor", "outsider")


def fixture(name: str):
    return json.loads((FIXTURES / f"{name}.json").read_text())


@pytest.fixture(scope="session")
def client(tmp_path_factory):
    os.environ["OEL_BLOB_DIR"] = str(tmp_path_factory.mktemp("blobs"))
    with connect() as conn:
        migrate(conn)
    with TestClient(main.app, raise_server_exceptions=False) as c:
        yield c


class World:
    """Своя организация и проект на каждый тест."""

    def __init__(self, client: TestClient):
        self.c, self.tokens = client, {}
        self.org, self.project = new_id("org"), new_id("prj")
        self.artifact = new_id("art")
        self.admin = self.user("admin", admin=True)
        assert (
            self.call(
                "admin", "POST", "/v1/projects", json={"projectId": self.project, "name": "П"}
            ).status_code
            == 201
        )
        for r in ROLES:
            self.user(r)
            if r != "outsider":
                self.grant(r, [r], r in ("editor", "auditor"))

    def user(self, name, admin=False):
        token = new_id("tok") * 2
        with connect() as conn:
            conn.execute("INSERT INTO orgs VALUES (%s,'x') ON CONFLICT DO NOTHING", (self.org,))
            uid, login = new_id("usr"), f"{name}@{self.org}"
            conn.execute(
                "INSERT INTO users VALUES (%s,%s,%s,%s,%s)", (uid, self.org, login, main.DUMMY, admin)
            )
            conn.execute(
                "INSERT INTO sessions VALUES (%s,%s, now() + interval '1 hour')", (sha256(token), uid)
            )
        self.tokens[name] = token
        return login

    def grant(self, name, roles, export=False):
        r = self.call(
            "admin",
            "PUT",
            f"/v1/projects/{self.project}/members/{name}@{self.org}",
            json={"roles": roles, "canExport": export},
        )
        assert r.status_code == 200, r.text

    def call(self, who, method, url, **kw):
        headers = {"Authorization": f"Bearer {self.tokens[who]}", **kw.pop("headers", {})}
        return self.c.request(method, url, headers=headers, **kw)

    def doc(self, name="relay"):
        return fixture(name) | {"projectId": self.project, "artifactId": self.artifact}

    def push(self, base=0, doc=None, key=None, who="editor"):
        body = {"projectId": self.project, "snapshot": json.dumps(doc or self.doc(), ensure_ascii=False)}
        return self.call(
            who,
            "POST",
            f"/v1/artifacts/{self.artifact}/revisions",
            json=body,
            headers={"If-Match": f'"{base}"', "Idempotency-Key": key or new_id("op")},
        )

    def state(self, who, action, rev=1, reason=""):
        return self.call(
            who,
            "POST",
            f"/v1/artifacts/{self.artifact}/state",
            json={"rev": rev, "action": action, "reason": reason},
        )

    def publish(self, rev=1):
        for who, action in (("editor", "submit"), ("reviewer", "approve"), ("publisher", "publish")):
            assert self.state(who, action, rev).status_code == 200

    def envelope(self, route, rev=None):
        e = fixture(f"exchange/{route}") | {"projectId": self.project, "operationId": new_id("op")}
        if e["source"]["app"] == "OpenElectric":
            e["source"] = e["source"] | {"artifactId": self.artifact}
        if rev:
            e["source"] = e["source"] | {"rev": rev}
        return e


@pytest.fixture
def w(client):
    return World(client)
