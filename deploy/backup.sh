#!/bin/sh
# Согласованная точка: сначала снимок БД, затем неизменяемые вложения, на которые он ссылается.
set -eu
once() {
  stamp=$(date -u +%Y%m%dT%H%M%SZ)
  mkdir -p /backup/points /backup/blobs /backup/full
  pg_dump -Fc -f "/backup/points/.$stamp.tmp" "$OEL_DATABASE_URL"
  # Файлы адресуются содержимым, поэтому копируются только новые.
  (cd /data/blobs && find . -type f ! -name 'tmp*') | while read -r f; do
    [ -e "/backup/blobs/$f" ] && continue
    mkdir -p "/backup/blobs/$(dirname "$f")"
    cp "/data/blobs/$f" "/backup/blobs/$f.part" && mv "/backup/blobs/$f.part" "/backup/blobs/$f"
  done
  sync
  mv "/backup/points/.$stamp.tmp" "/backup/points/$stamp.dump"
  day=/backup/full/$(date -u +%Y%m%d)
  if [ ! -d "$day" ]; then
    mkdir "$day.part" && cp "/backup/points/$stamp.dump" "$day.part/db.dump" && cp -al /backup/blobs "$day.part/blobs"
    mv "$day.part" "$day"
  fi
  find /backup/points -name '*.dump' -mtime +"${OEL_POINT_DAYS:-7}" -delete
  find /backup/full -mindepth 1 -maxdepth 1 -type d -mtime +"${OEL_FULL_DAYS:-30}" -exec rm -rf {} +
  echo "backup $stamp"
}
[ "${1:-}" = once ] && { once; exit; }
trap 'exit 0' TERM INT
while :; do
  once || echo "BACKUP FAILED" >&2
  sleep "${OEL_BACKUP_SECONDS:-600}" & wait $!
done
