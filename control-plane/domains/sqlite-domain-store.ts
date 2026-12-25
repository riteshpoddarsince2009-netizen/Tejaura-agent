import { DatabaseSync } from 'node:sqlite';

import { applyStage3Migrations } from '../db/migrations.ts';
import type {
  DomainPackInstallRecord,
  DomainPackInstallStatus,
  DomainPackManifest,
  DomainPackRecord,
  DomainPackStore,
} from './domain-types.ts';

function packFromRow(row: Record<string, unknown>): DomainPackRecord {
  return {
    pack_id: String(row.pack_id),
    name: String(row.name),
    version: String(row.version),
    manifest: JSON.parse(String(row.manifest_json)) as DomainPackManifest,
    source_path: row.source_path ? String(row.source_path) : null,
    checksum: String(row.checksum),
    created_at: String(row.created_at),
    updated_at: String(row.updated_at),
  };
}

function installFromRow(row: Record<string, unknown>): DomainPackInstallRecord {
  return {
    install_id: String(row.install_id),
    pack_id: String(row.pack_id),
    owner_id: String(row.owner_id),
    status: String(row.status) as DomainPackInstallStatus,
    installed_at: String(row.installed_at),
    enabled_at: row.enabled_at ? String(row.enabled_at) : null,
    disabled_at: row.disabled_at ? String(row.disabled_at) : null,
    uninstalled_at: row.uninstalled_at ? String(row.uninstalled_at) : null,
    updated_at: String(row.updated_at),
  };
}

export class SqliteDomainPackStore implements DomainPackStore {
  private readonly db: DatabaseSync;

  constructor(options: { dbPath: string }) {
    if (!options.dbPath || options.dbPath.includes('\0')) {
      throw new Error('Domain pack store requires a safe database path.');
    }
    this.db = new DatabaseSync(options.dbPath);
    applyStage3Migrations(this.db);
  }

  close(): void {
    this.db.close();
  }

  upsertPack(pack: DomainPackRecord): DomainPackRecord {
    this.db
      .prepare(
        `INSERT INTO domain_packs
          (pack_id, name, version, manifest_json, source_path, checksum, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (pack_id) DO UPDATE SET
           name = excluded.name,
           version = excluded.version,
           manifest_json = excluded.manifest_json,
           source_path = excluded.source_path,
           checksum = excluded.checksum,
           updated_at = excluded.updated_at`,
      )
      .run(
        pack.pack_id,
        pack.name,
        pack.version,
        JSON.stringify(pack.manifest),
        pack.source_path,
        pack.checksum,
        pack.created_at,
        pack.updated_at,
      );
    return this.getPack(pack.pack_id)!;
  }

  getPack(packId: string): DomainPackRecord | null {
    const row = this.db
      .prepare('SELECT * FROM domain_packs WHERE pack_id = ?')
      .get(packId) as Record<string, unknown> | undefined;
    return row ? packFromRow(row) : null;
  }

  listPacks(): DomainPackRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM domain_packs ORDER BY name ASC')
      .all() as Record<string, unknown>[];
    return rows.map(packFromRow);
  }

  upsertInstall(install: DomainPackInstallRecord): DomainPackInstallRecord {
    this.db
      .prepare(
        `INSERT INTO domain_pack_installs
          (install_id, pack_id, owner_id, status, installed_at, enabled_at, disabled_at,
           uninstalled_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (owner_id, pack_id) DO UPDATE SET
           status = excluded.status,
           enabled_at = excluded.enabled_at,
           disabled_at = excluded.disabled_at,
           uninstalled_at = excluded.uninstalled_at,
           updated_at = excluded.updated_at`,
      )
      .run(
        install.install_id,
        install.pack_id,
        install.owner_id,
        install.status,
        install.installed_at,
        install.enabled_at,
        install.disabled_at,
        install.uninstalled_at,
        install.updated_at,
      );
    return this.getInstall(install.owner_id, install.pack_id)!;
  }

  getInstall(ownerId: string, packId: string): DomainPackInstallRecord | null {
    const row = this.db
      .prepare('SELECT * FROM domain_pack_installs WHERE owner_id = ? AND pack_id = ?')
      .get(ownerId, packId) as Record<string, unknown> | undefined;
    return row ? installFromRow(row) : null;
  }

  listInstalls(ownerId: string): DomainPackInstallRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM domain_pack_installs WHERE owner_id = ? ORDER BY updated_at DESC')
      .all(ownerId) as Record<string, unknown>[];
    return rows.map(installFromRow);
  }
}
