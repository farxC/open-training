#!/bin/sh
# Daily backup of the Coach database with `sqlite3 .backup` (safe while the API is writing).
# Runs once at start and then every 24 h; copies older than BACKUP_KEEP_DAYS (14) are deleted.
# Set BACKUP_ONCE=1 to run a single backup and exit (useful for a manual run or a host cron).
set -eu
umask 077

DB="${OT_DB_PATH:-/data/opentraining.db}"
OUT="${BACKUP_DIR:-/backups}"
KEEP="${BACKUP_KEEP_DAYS:-14}"

# `set -e` does not apply inside a function called as `backup_once || ...`, so every
# step is checked by hand. A bad copy is deleted and the old copies are NOT pruned:
# a failing backup must never eat the good ones.
backup_once() {
  if [ ! -f "$DB" ]; then
    echo "backup: $DB ainda não existe; nada a copiar (nenhuma cópia apagada)" >&2
    return 0
  fi
  stamp="$(date -u +%Y%m%d-%H%M%S)"
  tmp="$OUT/.opentraining-$stamp.tmp"
  dest="$OUT/opentraining-$stamp.db"
  rm -f "$tmp"
  if ! sqlite3 "$DB" ".timeout 10000" ".backup '$tmp'"; then
    rm -f "$tmp"
    echo "backup: ERRO: sqlite3 .backup falhou em $DB; cópia descartada, cópias antigas mantidas" >&2
    return 1
  fi
  if [ ! -s "$tmp" ]; then
    rm -f "$tmp"
    echo "backup: ERRO: a cópia saiu vazia; descartada, cópias antigas mantidas" >&2
    return 1
  fi
  check="$(sqlite3 "$tmp" 'PRAGMA integrity_check;' 2>/dev/null || true)"
  tables="$(sqlite3 "$tmp" "SELECT count(*) FROM sqlite_master WHERE type = 'table' AND name = 'users';" 2>/dev/null || true)"
  if [ "$check" != "ok" ] || [ "$tables" != "1" ]; then
    rm -f "$tmp"
    echo "backup: ERRO: a cópia não passou na verificação (integridade='$check', tabela users='$tables'); descartada, cópias antigas mantidas" >&2
    return 1
  fi
  if ! mv "$tmp" "$dest"; then
    rm -f "$tmp"
    echo "backup: ERRO: não foi possível gravar $dest; cópias antigas mantidas" >&2
    return 1
  fi
  echo "backup: gravado $dest"
  # Old copies go away only after a good one exists: the app tells people that deleted
  # data can stay in backups for $KEEP days.
  find "$OUT" -maxdepth 1 -name 'opentraining-*.db' -mtime "+$((KEEP - 1))" -print -delete | sed 's/^/backup: apagado /'
}

while true; do
  if backup_once; then rc=0; else rc=1; echo "backup: falhou, tenta de novo em 24 h" >&2; fi
  [ "${BACKUP_ONCE:-0}" = "1" ] && exit "$rc"
  sleep 86400
done
