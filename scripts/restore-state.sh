#!/usr/bin/env bash
set -euo pipefail

umask 077

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
STATE_DIR="${TEJAURA_STATE_DIR:-$ROOT_DIR/.tejaura-state}"
DB_FILE="${TEJAURA_DB_FILE:-tejaura-control-plane.db}"
ARCHIVE=""
FORCE=0

for arg in "$@"; do
  case "$arg" in
    --force) FORCE=1 ;;
    -h|--help)
      echo "Usage: $0 <archive.tar.gz> [--force]"
      echo "  --force  Move existing state files aside before restoring."
      exit 0
      ;;
    -*)
      echo "Unknown argument: $arg" >&2
      exit 2
      ;;
    *)
      if [ -n "$ARCHIVE" ]; then
        echo "Only one archive may be restored at a time." >&2
        exit 2
      fi
      ARCHIVE="$arg"
      ;;
  esac
done

if [ -z "$ARCHIVE" ] || [ ! -f "$ARCHIVE" ]; then
  echo "Usage: $0 <archive.tar.gz> [--force]" >&2
  exit 2
fi

WORK="$(mktemp -d)"
cleanup() { rm -rf "$WORK"; }
trap cleanup EXIT

tar -xzf "$ARCHIVE" -C "$WORK"
if [ ! -f "$WORK/manifest.sha256" ]; then
  echo "Archive has no manifest.sha256; refusing to restore." >&2
  exit 1
fi

(
  cd "$WORK"
  sha256sum -c manifest.sha256
)

if [ ! -d "$WORK/state" ]; then
  echo "Archive has no state/ directory; refusing to restore." >&2
  exit 1
fi

EXISTING=0
for file in "$WORK"/state/*; do
  [ -f "$file" ] || continue
  if [ -e "$STATE_DIR/$(basename "$file")" ]; then
    EXISTING=1
  fi
done

if [ "$EXISTING" -eq 1 ] && [ "$FORCE" -ne 1 ]; then
  echo "State files already exist in $STATE_DIR. Re-run with --force to move them aside." >&2
  exit 1
fi

mkdir -p "$STATE_DIR"
chmod 700 "$STATE_DIR"

STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
QUARANTINE="$STATE_DIR/.pre-restore-$STAMP"
if [ "$EXISTING" -eq 1 ]; then
  mkdir -p "$QUARANTINE"
  chmod 700 "$QUARANTINE"
fi

for file in "$WORK"/state/*; do
  [ -f "$file" ] || continue
  name="$(basename "$file")"
  if [ -e "$STATE_DIR/$name" ]; then
    mv "$STATE_DIR/$name" "$QUARANTINE/$name"
  fi
  cp -p "$file" "$STATE_DIR/$name"
  chmod 600 "$STATE_DIR/$name"
done

if [ ! -f "$STATE_DIR/$DB_FILE" ]; then
  echo "Restored archive did not contain $DB_FILE; refusing to declare success." >&2
  exit 1
fi

python3 - "$STATE_DIR/$DB_FILE" <<'PY'
import sqlite3
import sys

db = sqlite3.connect(sys.argv[1])
try:
    result = db.execute("PRAGMA integrity_check").fetchone()
finally:
    db.close()
if not result or result[0] != "ok":
    raise SystemExit(f"Restored database failed integrity_check: {result}")
PY

if [ ! -f "$STATE_DIR/dev-master.key" ]; then
  echo "Warning: dev-master.key is not in the restored state." >&2
  echo "Restore the matching key separately, or encrypted identity and vault files will not decrypt." >&2
fi

echo "Restore complete: $STATE_DIR"
if [ "$EXISTING" -eq 1 ]; then
  echo "Previous files moved to: $QUARANTINE"
fi
