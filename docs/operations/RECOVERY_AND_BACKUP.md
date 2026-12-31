# TEJAURA — Recovery and Backup Guide

## State & Persistence Layout
- SQLite control-plane database (WAL mode, additive idempotent migrations) stored in the configured state directory alongside `kill-switch.json` and audit JSONL logs.
- Studio persistent state (threads, messages, memories, notes, skills, traces) stored inside `StudioStore` under `stateDir`.
- Secrets are held strictly in environment variables / encrypted vault — never in plaintext JSON backups or frontend bundles.

## Existing Scripts
- `scripts/backup-state.sh` — creates a point-in-time backup archive of TEJAURA state files (including SQLite DB and `kill-switch.json`).
- `scripts/restore-state.sh` — restores state from a backup archive into a target directory.
- `scripts/test-backup-restore.sh` — smoke-tests backup and restore round-trip integrity.

## Safe Database Migration & Rollback Policy
1. All schema migrations are additive and idempotent; **never** run destructive migrations without explicit `L4` owner approval and a verified backup.
2. Before upgrading production:
   - Enable the kill switch (`POST /api/operations/kill-switch`).
   - Run `scripts/backup-state.sh` and verify archive checksum.
   - Start the updated build and confirm `GET /api/health` returns `200`.
   - Disable the kill switch only after owner verification.
3. If rollback is needed: stop the process, restore the pre-upgrade snapshot via `scripts/restore-state.sh`, restart the previous release, and inspect audit logs.

## Git Recovery Checkpoint (Run on Local Clone)
Because `/app/applet` has no `.git` metadata, create a checkpoint branch before applying changes locally:
```bash
git status
git checkout -b feature/tejaura-full-ecosystem-remediation
git add -A
git commit -m "chore: backend strict TS, routeParam guard, split CI jobs, and docs suite"
git push -u origin feature/tejaura-full-ecosystem-remediation
```
