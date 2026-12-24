#!/usr/bin/env bash
# Тесты сервера на одноразовом PostgreSQL.
set -euo pipefail
cd "$(dirname "$0")/.."
engine=$(command -v podman || command -v docker)
pod=oel-test-$$
trap '"$engine" rm -fv "$pod" >/dev/null 2>&1' EXIT
"$engine" build -q --target dev -t oel-dev server >/dev/null
"$engine" run -d --name "$pod" --tmpfs /var/lib/postgresql -e POSTGRES_PASSWORD=test docker.io/library/postgres:18-alpine -c fsync=off >/dev/null
until "$engine" exec "$pod" pg_isready -q -h 127.0.0.1 -U postgres; do sleep 0.3; done
"$engine" run --rm --network "container:$pod" --security-opt label=disable \
  -e OEL_DATABASE_URL=postgresql://postgres:test@127.0.0.1/postgres \
  -v "$PWD/server:/srv" -v "$PWD/fixtures:/fixtures:ro" oel-dev \
  sh -c 'ruff check . && ruff format --check . && mypy app && pytest -q -p no:cacheprovider "$@"' -- "$@"
