import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync, backup } from "node:sqlite";

import { applyStage3Migrations } from "../db/migrations.ts";

export interface OperationalBackupRecord {
  backup_id: string;
  owner_id: string;
  archive_path: string;
  status: "created" | "verified" | "failed";
  created_at: string;
  db_size_bytes: number;
  archive_size_bytes: number;
  sha256: string;
  manifest: Record<string, unknown>;
  verified_at: string | null;
  restore_tested_at: string | null;
  restore_status: "passed" | "failed" | null;
  notes: string;
}

interface BackupManifest {
  backup_id: string;
  owner_id: string;
  created_at: string;
  database: { file: string; sha256: string; size_bytes: number; integrity: "ok" | "failed" };
  files: Array<{ file: string; sha256: string; size_bytes: number }>;
  included_secrets: false;
  notes: string[];
}

const EXCLUDED_FILE_PATTERN =
  /(^|\.)env($|\.)|identity\.enc\.json|secrets\.vault\.json|dev-master\.key|id_rsa|id_ed25519|secret|vault|token|credential|\.pem$|\.key$|\.p12$|\.pfx$/i;

function safePath(value: string, label: string): string {
  if (typeof value !== "string" || value.trim().length === 0 || value.includes("\0")) {
    throw new Error(`${label} must be a safe path.`);
  }
  return path.resolve(value);
}

function safeId(value: string): string {
  if (!/^[A-Za-z0-9._:-]{1,120}$/.test(value)) {
    throw new Error("Invalid backup identifier.");
  }
  return value;
}

function sha256File(filePath: string): string {
  return crypto.createHash("sha256").update(fs.readFileSync(filePath)).digest("hex");
}

function directorySize(dir: string): number {
  let total = 0;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const child = path.join(dir, entry.name);
    total += entry.isDirectory() ? directorySize(child) : fs.statSync(child).size;
  }
  return total;
}

function copyIfExists(source: string, destination: string): void {
  if (!fs.existsSync(source) || !fs.statSync(source).isFile()) return;
  fs.copyFileSync(source, destination);
  fs.chmodSync(destination, 0o600);
}

function integrityCheck(dbPath: string): "ok" | "failed" {
  const db = new DatabaseSync(dbPath);
  try {
    const result = db.prepare("PRAGMA integrity_check").all() as Array<Record<string, unknown>>;
    return result.length === 1 && Object.values(result[0])[0] === "ok" ? "ok" : "failed";
  } finally {
    db.close();
  }
}

function parseManifest(value: unknown): Record<string, unknown> {
  if (typeof value !== "string") return {};
  try {
    const parsed = JSON.parse(value) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

export interface BackupStore {
  close(): void;
  reconnect?(): void;
  insert(record: OperationalBackupRecord): OperationalBackupRecord;
  update(record: OperationalBackupRecord): OperationalBackupRecord;
  get(ownerId: string, backupId: string): OperationalBackupRecord | null;
  list(ownerId: string, limit?: number): OperationalBackupRecord[];
  latest(ownerId: string): OperationalBackupRecord | null;
}

export class SqliteOperationalBackupStore implements BackupStore {
  private readonly dbPath: string;
  private db: DatabaseSync;

  constructor(options: { dbPath: string }) {
    this.dbPath = safePath(options.dbPath, "Backup store database path");
    this.db = new DatabaseSync(this.dbPath);
    this.db.exec("PRAGMA busy_timeout = 5000; PRAGMA synchronous = NORMAL;");
    applyStage3Migrations(this.db);
  }

  close(): void {
    this.db.close();
  }

  reconnect(): void {
    this.db.close();
    this.db = new DatabaseSync(this.dbPath);
    this.db.exec("PRAGMA busy_timeout = 5000; PRAGMA synchronous = NORMAL;");
    applyStage3Migrations(this.db);
  }

  insert(record: OperationalBackupRecord): OperationalBackupRecord {
    this.db
      .prepare(
        `INSERT INTO operational_backups (
          backup_id, owner_id, archive_path, status, created_at, db_size_bytes,
          archive_size_bytes, sha256, manifest_json, verified_at, restore_tested_at,
          restore_status, notes
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        record.backup_id,
        record.owner_id,
        record.archive_path,
        record.status,
        record.created_at,
        record.db_size_bytes,
        record.archive_size_bytes,
        record.sha256,
        JSON.stringify(record.manifest),
        record.verified_at,
        record.restore_tested_at,
        record.restore_status,
        record.notes,
      );
    return record;
  }

  update(record: OperationalBackupRecord): OperationalBackupRecord {
    this.db
      .prepare(
        `UPDATE operational_backups SET
          archive_path = ?, status = ?, db_size_bytes = ?, archive_size_bytes = ?,
          sha256 = ?, manifest_json = ?, verified_at = ?, restore_tested_at = ?,
          restore_status = ?, notes = ?
         WHERE backup_id = ? AND owner_id = ?`,
      )
      .run(
        record.archive_path,
        record.status,
        record.db_size_bytes,
        record.archive_size_bytes,
        record.sha256,
        JSON.stringify(record.manifest),
        record.verified_at,
        record.restore_tested_at,
        record.restore_status,
        record.notes,
        record.backup_id,
        record.owner_id,
      );
    return record;
  }

  get(ownerId: string, backupId: string): OperationalBackupRecord | null {
    const row = this.db
      .prepare("SELECT * FROM operational_backups WHERE owner_id = ? AND backup_id = ?")
      .get(ownerId, backupId) as Record<string, unknown> | undefined;
    return row ? this.toRecord(row) : null;
  }

  list(ownerId: string, limit = 50): OperationalBackupRecord[] {
    const rows = this.db
      .prepare(
        "SELECT * FROM operational_backups WHERE owner_id = ? ORDER BY created_at DESC LIMIT ?",
      )
      .all(ownerId, Math.min(Math.max(limit, 1), 200)) as Record<string, unknown>[];
    return rows.map((row) => this.toRecord(row));
  }

  latest(ownerId: string): OperationalBackupRecord | null {
    return this.list(ownerId, 1)[0] ?? null;
  }

  private toRecord(row: Record<string, unknown>): OperationalBackupRecord {
    return {
      backup_id: String(row.backup_id),
      owner_id: String(row.owner_id),
      archive_path: String(row.archive_path),
      status: row.status as OperationalBackupRecord["status"],
      created_at: String(row.created_at),
      db_size_bytes: Number(row.db_size_bytes),
      archive_size_bytes: Number(row.archive_size_bytes),
      sha256: String(row.sha256),
      manifest: parseManifest(row.manifest_json),
      verified_at: row.verified_at === null ? null : String(row.verified_at),
      restore_tested_at: row.restore_tested_at === null ? null : String(row.restore_tested_at),
      restore_status:
        row.restore_status === null ? null : (row.restore_status as "passed" | "failed"),
      notes: String(row.notes ?? ""),
    };
  }
}

export interface OperationalBackupServiceOptions {
  store: BackupStore;
  stateDir: string;
  backupRoot?: string;
  dbFileName?: string;
  retention?: number;
  clock?: () => Date;
}

export class OperationalBackupService {
  private readonly store: BackupStore;
  private readonly stateDir: string;
  private readonly backupRoot: string;
  private readonly dbFileName: string;
  private readonly retention: number;
  private readonly clock: () => Date;

  constructor(options: OperationalBackupServiceOptions) {
    this.store = options.store;
    this.stateDir = safePath(options.stateDir, "State directory");
    this.backupRoot = safePath(
      options.backupRoot ?? path.join(this.stateDir, "..", "backups"),
      "Backup root",
    );
    this.dbFileName = options.dbFileName ?? "tejaura-control-plane.db";
    this.retention = Math.max(1, options.retention ?? 14);
    this.clock = options.clock ?? (() => new Date());
  }

  async create(ownerId: string, notes = ""): Promise<OperationalBackupRecord> {
    const dbPath = path.join(this.stateDir, this.dbFileName);
    if (!fs.existsSync(dbPath)) {
      throw new Error(`Database not found: ${dbPath}`);
    }
    fs.mkdirSync(this.backupRoot, { recursive: true, mode: 0o700 });
    const now = this.clock().toISOString();
    const backupId = `backup_${now.replace(/[-:.TZ]/g, "")}_${crypto.randomUUID().slice(0, 8)}`;
    const targetDir = path.join(this.backupRoot, safeId(backupId));
    fs.mkdirSync(targetDir, { recursive: false, mode: 0o700 });
    const databaseFile = path.join(targetDir, "database.db");
    const source = new DatabaseSync(dbPath);
    try {
      await backup(source, databaseFile);
    } finally {
      source.close();
    }
    fs.chmodSync(databaseFile, 0o600);

    const files: BackupManifest["files"] = [];
    for (const entry of fs.readdirSync(this.stateDir, { withFileTypes: true })) {
      if (!entry.isFile()) continue;
      if (entry.name === this.dbFileName || entry.name.startsWith(`${this.dbFileName}-`)) continue;
      if (EXCLUDED_FILE_PATTERN.test(entry.name)) continue;
      const sourceFile = path.join(this.stateDir, entry.name);
      const destination = path.join(targetDir, "config", entry.name);
      fs.mkdirSync(path.dirname(destination), { recursive: true, mode: 0o700 });
      copyIfExists(sourceFile, destination);
      files.push({
        file: path.relative(targetDir, destination),
        sha256: sha256File(destination),
        size_bytes: fs.statSync(destination).size,
      });
    }

    const integrity = integrityCheck(databaseFile);
    const manifest: BackupManifest = {
      backup_id: backupId,
      owner_id: ownerId,
      created_at: now,
      database: {
        file: "database.db",
        sha256: sha256File(databaseFile),
        size_bytes: fs.statSync(databaseFile).size,
        integrity,
      },
      files,
      included_secrets: false,
      notes: [
        "Encrypted identity, secrets vault, and master key files are excluded by design.",
        "A restore requires the matching key outside this backup for encrypted identity or vault data.",
      ],
    };
    fs.writeFileSync(path.join(targetDir, "manifest.json"), JSON.stringify(manifest, null, 2), {
      mode: 0o600,
    });
    const record: OperationalBackupRecord = {
      backup_id: backupId,
      owner_id: ownerId,
      archive_path: targetDir,
      status: integrity === "ok" ? "created" : "failed",
      created_at: now,
      db_size_bytes: manifest.database.size_bytes,
      archive_size_bytes: directorySize(targetDir),
      sha256: manifest.database.sha256,
      manifest: manifest as unknown as Record<string, unknown>,
      verified_at: null,
      restore_tested_at: null,
      restore_status: null,
      notes: notes.trim().slice(0, 500),
    };
    this.store.insert(record);
    this.enforceRetention(ownerId);
    return record;
  }

  verify(ownerId: string, backupId: string): OperationalBackupRecord | null {
    const record = this.store.get(ownerId, safeId(backupId));
    if (!record) return null;
    try {
      const manifestPath = path.join(record.archive_path, "manifest.json");
      const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8")) as BackupManifest;
      if (manifest.included_secrets !== false) {
        throw new Error("Backup manifest does not prove secret exclusion.");
      }
      for (const file of manifest.files) {
        const target = path.join(record.archive_path, file.file);
        if (!fs.existsSync(target) || sha256File(target) !== file.sha256) {
          throw new Error(`Backup file checksum failed: ${file.file}`);
        }
      }
      const dbPath = path.join(record.archive_path, manifest.database.file);
      if (sha256File(dbPath) !== manifest.database.sha256) {
        throw new Error("Backup database checksum failed.");
      }
      const integrity = integrityCheck(dbPath);
      if (integrity !== "ok") throw new Error("Backup database integrity check failed.");
      const updated: OperationalBackupRecord = {
        ...record,
        status: "verified",
        verified_at: this.clock().toISOString(),
        notes: record.notes,
      };
      this.store.update(updated);
      return updated;
    } catch (error) {
      const updated: OperationalBackupRecord = {
        ...record,
        status: "failed",
        notes: `${record.notes}${record.notes ? " " : ""}Verification failed: ${
          error instanceof Error ? error.message : "unknown error"
        }`.slice(0, 1_000),
      };
      this.store.update(updated);
      return updated;
    }
  }

  restore(
    ownerId: string,
    backupId: string,
    options: { confirm: string; force?: boolean },
  ): OperationalBackupRecord | null {
    if (options.confirm !== "RESTORE") {
      throw new Error("Restore requires explicit confirmation.");
    }
    const record = this.store.get(ownerId, safeId(backupId));
    if (!record) return null;
    const verified = record.status === "verified" ? record : this.verify(ownerId, backupId);
    if (!verified || verified.status !== "verified") {
      throw new Error("Backup must pass verification before restore.");
    }
    const manifest = verified.manifest as unknown as BackupManifest;
    const dbSource = path.join(verified.archive_path, manifest.database.file);
    const dbTarget = path.join(this.stateDir, this.dbFileName);
    if (fs.existsSync(dbTarget) && options.force !== true) {
      throw new Error("Existing database present. Restore requires force=true.");
    }
    fs.mkdirSync(this.stateDir, { recursive: true, mode: 0o700 });
    const quarantine = path.join(this.stateDir, `.pre-restore-${Date.now()}`);
    if (fs.existsSync(dbTarget)) {
      fs.mkdirSync(quarantine, { recursive: true, mode: 0o700 });
      fs.renameSync(dbTarget, path.join(quarantine, this.dbFileName));
    }
    copyIfExists(dbSource, dbTarget);
    for (const file of manifest.files) {
      const source = path.join(verified.archive_path, file.file);
      const destination = path.join(this.stateDir, path.basename(file.file));
      if (fs.existsSync(destination)) {
        fs.mkdirSync(quarantine, { recursive: true, mode: 0o700 });
        fs.renameSync(destination, path.join(quarantine, path.basename(file.file)));
      }
      copyIfExists(source, destination);
    }
    this.store.reconnect?.();
    const integrity = integrityCheck(dbTarget);
    const updated: OperationalBackupRecord = {
      ...verified,
      restore_tested_at: this.clock().toISOString(),
      restore_status: integrity === "ok" ? "passed" : "failed",
      notes: `${verified.notes}${verified.notes ? " " : ""}Restore ${
        integrity === "ok" ? "passed" : "failed"
      }; restart the control plane before resuming work.`,
    };
    // The restored snapshot predates this backup record, so reinsert it when absent.
    if (this.store.get(ownerId, backupId)) this.store.update(updated);
    else this.store.insert(updated);
    return updated;
  }

  list(ownerId: string, limit = 50): OperationalBackupRecord[] {
    return this.store.list(ownerId, limit);
  }

  latest(ownerId: string): OperationalBackupRecord | null {
    return this.store.latest(ownerId);
  }

  private enforceRetention(ownerId: string): void {
    const records = this.store.list(ownerId, 200);
    for (const record of records.slice(this.retention)) {
      try {
        fs.rmSync(record.archive_path, { recursive: true, force: true });
      } catch {
        // Retention cleanup must not hide the backup that was just created.
      }
    }
  }
}
