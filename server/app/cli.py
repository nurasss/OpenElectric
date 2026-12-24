"""Обслуживание: миграции, учётные записи, проверка целостности. Пароль читается из stdin."""

import argparse
import sys

from .core import BlobStore, connect, migrate, new_id
from .main import hash_password


def main() -> int:
    p = argparse.ArgumentParser(prog="openelectric")
    sub = p.add_subparsers(dest="cmd", required=True)
    m = sub.add_parser("migrate")
    m.add_argument("--to", type=int)
    u = sub.add_parser("create-user")
    u.add_argument("login")
    u.add_argument("--org", required=True)
    u.add_argument("--admin", action="store_true")
    sub.add_parser("verify")
    a = p.parse_args()
    with connect() as conn:
        if a.cmd == "migrate":
            print("schema", migrate(conn, a.to))
        elif a.cmd == "create-user":
            password = sys.stdin.readline().rstrip("\n")
            if len(password) < 12:
                print("Пароль короче 12 символов", file=sys.stderr)
                return 2
            conn.execute("INSERT INTO orgs VALUES (%s,%s) ON CONFLICT DO NOTHING", (a.org, a.org))
            conn.execute(
                "INSERT INTO users (id, org, login, password, is_admin) VALUES (%s,%s,%s,%s,%s)",
                (new_id("usr"), a.org, a.login.lower(), hash_password(password), a.admin),
            )
            print("ok")
        else:
            # Каждая ревизия должна читаться и совпадать с контрольной суммой.
            store, n, bad = BlobStore(), 0, 0
            for r in conn.execute(
                "SELECT org, artifact, rev, sha256 FROM revisions ORDER BY org, artifact, rev"
            ):
                n += 1
                try:
                    store.get(r["org"], r["sha256"])
                except Exception as e:
                    bad += 1
                    print(f"BAD {r['artifact']} rev {r['rev']}: {e}")
            print(f"revisions={n} bad={bad}")
            return 1 if bad else 0
    return 0


if __name__ == "__main__":
    sys.exit(main())
