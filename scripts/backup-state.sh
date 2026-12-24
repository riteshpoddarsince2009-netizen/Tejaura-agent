#!/usr/bin/env bash
set -euo pipefail

umask 077

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
STATE_DIR="${TEJAURA_STATE_DIR:-$ROOT_DIR/.tejaura-state}"
BACKUP_DIR="${TEJAURA_BACKUP_DIR:-$ROOT_DIR/backups}"
DB_FILE="${TEJAURA_DB_FILE:-tejaura-control-plane.db}"
RETENTION="${TEJAURA_BACKUP_RETENTION:-14}"
WITH_KEY=0

for arg in "$@"; do
  case "$arg" in
    --with-key) WITH_KEY=1 ;;
    -h|--help)
      echo "Usage: $0 [--with-key]"
      echo "  --with-key  Include dev-master.key in the archive (sensitive; store it offline)."
      exit 0
      ;;
    *)
      echo "Unknown argument: $arg" >&2
      exit 2
      ;;
  esac
done

if ! [[ "$RETENTION" =~ ^[0-9]+$ ]] || [ "$RETENTION" -lt 1 ]; then
  echo "TEJAURA_BACKUP_RETENTION must be a positive integer." >&2
  exit 2
fi

if [ ! -d "$STATE_DIR" ]; then
  echo "State directory does not exist: $STATE_DIR" >&2
  exit 1
fi

if [ ! -f "$STATE_DIR/$DB_FILE" ]; then
  echo "Database not found: $STATE_DIR/$DB_FILE" >&2
  exit 1
fi

mkdir -p "$BACKUP_DIR"
chmod 700 "$BACKUP_DIR"

STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
WORK="$(mktemp -d "$BACKUP_DIR/.backup.XXXXXX")"
ARCHIVE="$BACKUP_DIR/tejaura-state-$STAMP.tar.gz"
cleanup() { rm -rf "$WORK"; }
trap cleanup EXIT

mkdir -p "$WORK/state"

# Use SQLite's online backup API so a live WAL database is captured consistently.
python3 - "$STATE_DIR/$DB_FILE" "$WORK/state/$DB_FILE" <<'PY'
import sqlite3
import sys

source = sqlite3.connect(f"file:{sys.argv[1]}?mode=ro", uri=True)
destination = sqlite3.connect(sys.argv[2])
try:
    source.backup(destination)
finally:
    destination.close()
    source.close()
PY

for file in audit.jsonl identity.enc.json secrets.vault.json; do
  if [ -f "$STATE_DIR/$file" ]; then
    cp -p "$STATE_DIR/$file" "$WORK/state/$file"
  fi
done

if [ "$WITH_KEY" -eq 1 ]; then
  if [ -f "$STATE_DIR/dev-master.key" ]; then
    cp -p "$STATE_DIR/dev-master.key" "$WORK/state/dev-master.key"
  else
    echo "Warning: --with-key requested but $STATE_DIR/dev-master.key is missing." >&2
  fi
else
  cat > "$WORK/KEY-NOT-INCLUDED.txt" <<'EOF'
dev-master.key was not included in this archive.

Without the matching key, identity.enc.json and secrets.vault.json cannot be
decrypted. Store the key separately in an offline secret manager, or re-run
this script with --with-key and protect the resulting archive as a secret.
EOF
fi

{
  echo "created_at=$STAMP"
  echo "state_dir=$STATE_DIR"
  echo "db_file=$DB_FILE"
  echo "included_master_key=$WITH_KEY"
} > "$WORK/backup-info.txt"

(
  cd "$WORK"
  find . -type f ! -name manifest.sha256 -print0 \
    | sort -z \
    | xargs -0 sha256sum > manifest.sha256
)

tar -czf "$ARCHIVE.partial" -C "$WORK" .
mv "$ARCHIVE.partial" "$ARCHIVE"
chmod 600 "$ARCHIVE"

find "$BACKUP_DIR" -maxdepth 1 -type f -name 'tejaura-state-*.tar.gz' \
  | sort -r \
  | tail -n +"$((RETENTION + 1))" \
  | while read -r old; do
      rm -f "$old"
    done

echo "Backup created: $ARCHIVE"
if [ "$WITH_KEY" -eq 0 ]; then
  echo "Master key not included. Keep a separate offline key backup for disaster recovery." >&2
fi
