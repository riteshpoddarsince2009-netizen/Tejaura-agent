#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
TMP="$(mktemp -d)"
cleanup() { rm -rf "$TMP"; }
trap cleanup EXIT

export TEJAURA_STATE_DIR="$TMP/state"
export TEJAURA_BACKUP_DIR="$TMP/backups"
export TEJAURA_BACKUP_RETENTION=3
export TEJAURA_DB_FILE="tejaura-control-plane.db"

mkdir -p "$TEJAURA_STATE_DIR"
python3 - "$TEJAURA_STATE_DIR/$TEJAURA_DB_FILE" <<'PY'
import sqlite3
import sys

db = sqlite3.connect(sys.argv[1])
db.execute("CREATE TABLE evidence (id INTEGER PRIMARY KEY, note TEXT NOT NULL)")
db.execute("INSERT INTO evidence (note) VALUES ('backup drill')")
db.commit()
db.close()
PY
printf '{"event":"audit"}\n' > "$TEJAURA_STATE_DIR/audit.jsonl"
printf '{"identity":"synthetic"}\n' > "$TEJAURA_STATE_DIR/identity.enc.json"
printf '{"vault":"synthetic"}\n' > "$TEJAURA_STATE_DIR/secrets.vault.json"
printf 'synthetic-master-key-do-not-use\n' > "$TEJAURA_STATE_DIR/dev-master.key"

(
  cd "$TEJAURA_STATE_DIR"
  find . -maxdepth 1 -type f ! -name "$TEJAURA_DB_FILE" -print0 \
    | sort -z \
    | xargs -0 sha256sum > "$TMP/before.sha256"
)

bash "$ROOT_DIR/scripts/backup-state.sh" --with-key
ARCHIVE="$(find "$TEJAURA_BACKUP_DIR" -maxdepth 1 -type f -name 'tejaura-state-*.tar.gz' | head -1)"
if [ -z "$ARCHIVE" ]; then
  echo "Backup archive was not created." >&2
  exit 1
fi

printf 'tampered\n' > "$TEJAURA_STATE_DIR/audit.jsonl"
if bash "$ROOT_DIR/scripts/restore-state.sh" "$ARCHIVE" >/dev/null 2>&1; then
  echo "Restore should have refused to overwrite existing state without --force." >&2
  exit 1
fi

bash "$ROOT_DIR/scripts/restore-state.sh" "$ARCHIVE" --force >/dev/null

(
  cd "$TEJAURA_STATE_DIR"
  sha256sum -c "$TMP/before.sha256"
)

python3 - "$TEJAURA_STATE_DIR/$TEJAURA_DB_FILE" <<'PY'
import sqlite3
import sys

db = sqlite3.connect(sys.argv[1])
try:
    row = db.execute("SELECT note FROM evidence").fetchone()
    check = db.execute("PRAGMA integrity_check").fetchone()
finally:
    db.close()
if row != ("backup drill",) or not check or check[0] != "ok":
    raise SystemExit("Restored database content or integrity check failed")
PY

# Retention: three more backups must leave only the configured number.
for _ in 1 2 3; do
  sleep 1
  bash "$ROOT_DIR/scripts/backup-state.sh" --with-key >/dev/null
done
COUNT="$(find "$TEJAURA_BACKUP_DIR" -maxdepth 1 -type f -name 'tejaura-state-*.tar.gz' | wc -l | tr -d ' ')"
if [ "$COUNT" -ne 3 ]; then
  echo "Expected 3 retained backups, found $COUNT." >&2
  exit 1
fi

echo "Backup/restore drill passed."
