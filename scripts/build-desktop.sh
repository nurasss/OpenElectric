#!/usr/bin/env bash
# Сборка пакетов Desktop для Ubuntu 24.04 x64 в контейнере. Нужен собранный интерфейс (npm run build).
set -euo pipefail
cd "$(dirname "$0")/.."
engine=$(command -v podman || command -v docker)
"$engine" build -q -t oel-tauri src-tauri >/dev/null
"$engine" run --rm --security-opt label=disable -e CARGO_BUILD_JOBS="${JOBS:-3}" -e APPIMAGE_EXTRACT_AND_RUN=1 -e NO_STRIP=1 \
  -v "$PWD:/w" -v oel-cargo:/root/.cargo/registry -v oel-target:/target -e CARGO_TARGET_DIR=/target \
  -v "${NODE_DIR:-$(dirname "$(dirname "$(readlink -f "$(command -v node)")")")}:/node:ro" \
  oel-tauri sh -ec '
    cd src-tauri
    cargo fmt --check
    cargo clippy -q --release --all-targets -- -D warnings
    cargo test -q --release
    cd ..
    node node_modules/.bin/tauri build --bundles "${BUNDLES:-deb,appimage}"
    mkdir -p /w/dist-desktop
    find /target/release/bundle -maxdepth 2 -type f \( -name "*.deb" -o -name "*.AppImage" \) -exec cp {} /w/dist-desktop/ \;'
ls -l dist-desktop
