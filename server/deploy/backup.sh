#!/bin/sh
# Daily backup of the Coach database with `sqlite3 .backup` (safe while the API is writing).
# Runs once at start and then every 24 h; copies older than BACKUP_KEEP_DAYS (14) are deleted.
# Set BACKUP_ONCE=1 to run a single backup and exit (useful for a manual run or a host cron).
set -eu
umask 077

DB="${OT_DB_PATH:-/data/opentraining.db}"
OUT="${BACKUP_DIR:-/backups}"
KEEP="${BACKUP_KEEP_DAYS:-14}"

backup_once() {
  if [ ! -f "$DB" ]; then
    echo "backup: $DB ainda não existe; nada a copiar" >&2
    return 0
  fi
  stamp="$(date -u +%Y%m%d-%H%M%S)"
  tmp="$OUT/.opentraining-$stamp.tmp"
  dest="$OUT/opentraining-$stamp.db"
  rm -f "$tmp"
  sqlite3 "$DB" ".timeout 10000" ".backup '$tmp'"
  if [ "$(sqlite3 "$tmp" 'PRAGMA integrity_check;')" != "ok" ]; then
    rm -f "$tmp"
    echo "backup: a cópia falhou na verificação de integridade" >&2
    return 1
  fi
  mv "$tmp" "$dest"
  echo "backup: gravado $dest"
  # Old copies go away: the app tells people that deleted data can stay in backups for $KEEP days.
  find "$OUT" -maxdepth 1 -name 'opentraining-*.db' -mtime "+$((KEEP - 1))" -print -delete | sed 's/^/backup: apagado /'
}

while true; do
  backup_once || echo "backup: falhou, tenta de novo em 24 h" >&2
  [ "${BACKUP_ONCE:-0}" = "1" ] && exit 0
  sleep 86400
done
