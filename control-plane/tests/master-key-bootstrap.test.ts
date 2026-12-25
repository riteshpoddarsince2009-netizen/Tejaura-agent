import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, it } from 'node:test';

import { EncryptedFileIdentityStoreBackend } from '../../core/auth/index.ts';
import type { IdentityStoreSnapshot } from '../../core/security/index.ts';
import { createControlPlaneApp } from '../server/create-control-plane-app.ts';

const dirs: string[] = [];
const originalMasterKey = process.env.TEJAURA_SECRETS_MASTER_KEY;

function tempStateDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tejaura-master-key-'));
  dirs.push(dir);
  return dir;
}

function clearMasterKeyEnv(): void {
  delete process.env.TEJAURA_SECRETS_MASTER_KEY;
}

afterEach(() => {
  if (originalMasterKey === undefined) {
    delete process.env.TEJAURA_SECRETS_MASTER_KEY;
  } else {
    process.env.TEJAURA_SECRETS_MASTER_KEY = originalMasterKey;
  }
  for (const dir of dirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('development master key bootstrap', () => {
  it('refuses to overwrite an existing invalid dev master key', () => {
    clearMasterKeyEnv();
    const stateDir = tempStateDir();
    const keyPath = path.join(stateDir, 'dev-master.key');
    fs.writeFileSync(keyPath, 'short\n', { mode: 0o600 });

    assert.throws(
      () => createControlPlaneApp({ stateDir, environment: 'development' }),
      /Refusing to overwrite it/,
    );
    assert.equal(fs.readFileSync(keyPath, 'utf8'), 'short\n');
  });

  it('refuses to generate a new key when an identity store already exists', () => {
    clearMasterKeyEnv();
    const stateDir = tempStateDir();
    fs.writeFileSync(path.join(stateDir, 'identity.enc.json'), '{}', { mode: 0o600 });

    assert.throws(
      () => createControlPlaneApp({ stateDir, environment: 'development' }),
      /dev-master\.key is missing/,
    );
  });

  it('reports a clear error when the identity store cannot be decrypted', () => {
    const stateDir = tempStateDir();
    const snapshot: IdentityStoreSnapshot = {
      schemaVersion: '1.0.0',
      owner: null,
      sessions: [],
      roleAssignments: {},
    };
    new EncryptedFileIdentityStoreBackend({
      stateDir,
      masterKeyMaterial: 'a'.repeat(32),
    }).save(snapshot);

    const wrongKeyStore = new EncryptedFileIdentityStoreBackend({
      stateDir,
      masterKeyMaterial: 'b'.repeat(32),
    });
    assert.throws(
      () => wrongKeyStore.load(),
      /could not be decrypted with the current master key/,
    );
  });
});
