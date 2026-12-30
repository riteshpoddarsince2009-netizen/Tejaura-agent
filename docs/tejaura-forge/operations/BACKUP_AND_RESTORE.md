# Backup and restore

Status: implemented and drilled on 2026-12-20.

## What is backed up

The backup captures the state directory, not the source tree:

| File                       | Why                                                                         |
| -------------------------- | --------------------------------------------------------------------------- |
| `tejaura-control-plane.db` | missions, conversations, approvals, audit-linked records, all SQLite stores |
| `audit.jsonl`              | append-only audit trail                                                     |
| `identity.enc.json`        | owner identity and authentication state                                     |
| `secrets.vault.json`       | encrypted connector and provider secrets, when present                      |
| `dev-master.key`           | only with `--with-key`; required to decrypt identity and vault              |

The SQLite file is copied with SQLite's online backup API, so a running database
is captured consistently. Other files are copied as-is.

## Create a backup

```bash
npm run backup:state
```

This writes `backups/tejaura-state-<UTC timestamp>.tar.gz` with mode `0600`,
plus a SHA-256 manifest. The default retention is 14 archives.

For disaster recovery that includes the master key:

```bash
npm run backup:state -- --with-key
```

An archive with the key is as sensitive as the key itself. Store it offline or
in a secret manager, not in the repository and not in cloud file sync.

## Restore a backup

Stop the control-plane process first.

```bash
npm run restore:state -- backups/tejaura-state-20261122T070000Z.tar.gz --force
```

The restore script:

1. verifies every file against `manifest.sha256`;
2. refuses to overwrite existing state without `--force`;
3. moves existing files to `.tejaura-state/.pre-restore-<timestamp>/`;
4. restores files with mode `0600`;
5. runs `PRAGMA integrity_check` on the restored database.

If the archive does not include `dev-master.key`, restore the matching key
separately before starting the app. Without it, `identity.enc.json` and
`secrets.vault.json` cannot be decrypted.

## Daily schedule

Cron example, running at 02:15 UTC:

```cron
15 2 * * * cd /opt/tejaura && TEJAURA_STATE_DIR=/opt/tejaura/.tejaura-state TEJAURA_BACKUP_DIR=/var/backups/tejaura npm run backup:state >> /var/log/tejaura-backup.log 2>&1
```

Keep the key backup on a different schedule and a different medium. A backup
that contains the key next to the encrypted files is not a key-recovery plan.

Systemd timer equivalent:

```ini
# /etc/systemd/system/tejaura-backup.service
[Unit]
Description=TEJAURA state backup

[Service]
Type=oneshot
WorkingDirectory=/opt/tejaura
Environment=TEJAURA_STATE_DIR=/opt/tejaura/.tejaura-state
Environment=TEJAURA_BACKUP_DIR=/var/backups/tejaura
ExecStart=/usr/bin/npm run backup:state
```

```ini
# /etc/systemd/system/tejaura-backup.timer
[Unit]
Description=Daily TEJAURA state backup

[Timer]
OnCalendar=*-*-* 02:15:00
Persistent=true

[Install]
WantedBy=timers.target
```

## Restore drill

Run this after any change to the backup or database schema:

```bash
npm run test:backup
```

The drill creates a synthetic state directory, writes a real SQLite database,
backs it up with the key, attempts an unsafe overwrite (must fail), restores
with `--force`, verifies file checksums, verifies database content and
`integrity_check`, and verifies retention.

## Known limits

- The archive is encrypted only if the operator encrypts it. File mode `0600`
  is not encryption at rest.
- `audit.jsonl` is copied, not snapshotted. An append during the copy is not
  included; the next backup will include it.
- The backup does not include `node_modules`, build output, or the source tree.
- Off-host replication is an operator responsibility. A backup on the same
  disk does not survive disk loss.
