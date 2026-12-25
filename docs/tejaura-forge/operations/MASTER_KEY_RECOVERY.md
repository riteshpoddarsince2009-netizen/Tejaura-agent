# Master key recovery runbook

Status: implemented on 2026-12-20. This runbook covers the development
`dev-master.key` and the production `TEJAURA_MASTER_KEY` path.

## What the key protects

The master key derives the encryption key for:

- `identity.enc.json` — owner identity and authentication state;
- `secrets.vault.json` — connector and provider credentials.

The key is not a database encryption key. SQLite data is protected by file
permissions and host controls, not by this key.

## Prevention

1. Back up the key separately from the state archive. Use `npm run
   backup:state -- --with-key` only when the resulting archive is stored
   offline or encrypted.
2. Record a key fingerprint in the owner runbook, never the key itself:

   ```bash
   sha256sum .tejaura-state/dev-master.key
   ```

3. Production must set `TEJAURA_MASTER_KEY` from a secret manager. Do not rely
   on the development auto-generated file.
4. Test the restore drill after any key or state change:

   ```bash
   npm run test:backup
   ```

## Symptom

The app refuses to start and logs an identity-store decryption error similar
to:

```text
Identity store at .../identity.enc.json could not be decrypted with the current master key.
Restore the matching key, or back up and remove the identity store to run owner setup again.
```

This means the key on disk does not match the key used to encrypt the identity
store. It does not mean the data is corrupt.

## Recovery when the matching key is available

1. Stop the control-plane process.
2. Back up the current state directory before changing anything:

   ```bash
   npm run backup:state -- --with-key
   ```

3. Restore the matching key from the offline key backup:

   ```bash
   install -m 600 /path/to/offline/dev-master.key .tejaura-state/dev-master.key
   ```

4. Start the app and verify the health endpoint:

   ```bash
   curl -fsS http://127.0.0.1:3000/api/health
   ```

5. Confirm the owner can authenticate and the vault opens.

## Recovery when the matching key is lost

The encrypted identity and vault contents are unrecoverable. Do not overwrite
them before preserving a copy for forensics.

1. Stop the control-plane process.
2. Move the encrypted files aside:

   ```bash
   QUARANTINE=".tejaura-state/quarantine-$(date -u +%Y%m%dT%H%M%SZ)"
   mkdir -p "$QUARANTINE"
   mv .tejaura-state/identity.enc.json "$QUARANTINE"/
   mv .tejaura-state/secrets.vault.json "$QUARANTINE"/ 2>/dev/null || true
   ```

3. Start the app with a new key. In development, remove `dev-master.key` so a
   new one is generated. In production, rotate `TEJAURA_MASTER_KEY` in the
   secret manager.
4. Run owner setup again.
5. Re-enter connector and provider secrets into the vault.
6. Rotate every credential that was stored in the lost vault: OAuth refresh
   tokens, bot tokens, webhook secrets, provider API keys, and device keys.
7. Record the incident and the credential rotation in the audit trail.

## What not to do

- Do not delete `identity.enc.json` while the process is running.
- Do not copy the key into the repository, a shell history, or a log.
- Do not restore a backup without checking whether it includes the matching
  key. A state restore with the wrong key produces the same startup failure.
- Do not treat a successful process start as proof of recovery. Verify owner
  login, vault access, and one external-send approval path.
