import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { applyStage3Migrations } from '../db/migrations.ts';
import type {
  IdentityDocumentRecord,
  IdentityDocumentSummary,
  SelfKnowledgeDocumentType,
  SelfKnowledgeVerificationRecord,
} from './self-knowledge-types.ts';

interface IdentityRow {
  document_id: string;
  document_type: SelfKnowledgeDocumentType;
  version: number;
  content_md: string;
  content_hash: string;
  status: IdentityDocumentRecord['status'];
  created_by: string;
  created_at: string;
  activated_by: string | null;
  activated_at: string | null;
  change_reason: string;
}

interface SnapshotRow {
  snapshot_id: string;
  generated_at: string;
  overall_status: SelfKnowledgeVerificationRecord['overall_status'];
  snapshot_hash: string;
  trigger: string;
}

function hashContent(content: string): string {
  return crypto.createHash('sha256').update(content, 'utf8').digest('hex');
}

function parseCreator(content: string): string {
  const match = content.match(/^\*\*Creator:\*\*\s*(.+)$/m);
  return match?.[1]?.trim() || 'Ritesh Poddar';
}

function parseOwner(content: string): string {
  const match = content.match(/^\*\*Human Owner:\*\*\s*(.+)$/m);
  return match?.[1]?.trim() || 'Ritesh Poddar';
}

function summarize(row: IdentityRow): IdentityDocumentSummary {
  return {
    document_id: row.document_id,
    document_type: row.document_type,
    version: row.version,
    content_hash: row.content_hash,
    status: row.status,
    created_by: row.created_by,
    created_at: row.created_at,
    activated_by: row.activated_by,
    activated_at: row.activated_at,
    change_reason: row.change_reason,
    creator: parseCreator(row.content_md),
    owner: parseOwner(row.content_md),
    preview: row.content_md.slice(0, 280),
  };
}

function mapRow(row: IdentityRow): IdentityDocumentRecord {
  return { ...row };
}

export class SqliteSelfKnowledgeStore {
  private readonly db: DatabaseSync;

  constructor(options: { dbPath: string }) {
    this.db = new DatabaseSync(options.dbPath);
    applyStage3Migrations(this.db);
  }

  close(): void {
    this.db.close();
  }

  ensureIdentityDocuments(repoRoot: string): void {
    const definitions: Array<{
      type: SelfKnowledgeDocumentType;
      file: string;
    }> = [
      { type: 'identity', file: 'core/identity/IDENTITY.md' },
      { type: 'constitution', file: 'core/constitution/TEJAURA_CONSTITUTION.md' },
    ];
    const now = new Date().toISOString();
    for (const definition of definitions) {
      const active = this.getActive(definition.type);
      if (active) continue;
      const filePath = path.join(repoRoot, definition.file);
      if (!fs.existsSync(filePath)) continue;
      const content = fs.readFileSync(filePath, 'utf8');
      this.insertDocument({
        document_id: `selfdoc_${crypto.randomUUID()}`,
        document_type: definition.type,
        version: 1,
        content_md: content,
        content_hash: hashContent(content),
        status: 'active',
        created_by: 'repository_bootstrap',
        created_at: now,
        activated_by: 'repository_bootstrap',
        activated_at: now,
        change_reason: `Seeded from ${definition.file}.`,
      });
    }
  }

  private insertDocument(record: IdentityDocumentRecord): void {
    this.db
      .prepare(
        `INSERT INTO self_identity_documents (
          document_id, document_type, version, content_md, content_hash, status,
          created_by, created_at, activated_by, activated_at, change_reason
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        record.document_id,
        record.document_type,
        record.version,
        record.content_md,
        record.content_hash,
        record.status,
        record.created_by,
        record.created_at,
        record.activated_by,
        record.activated_at,
        record.change_reason,
      );
  }

  listDocuments(
    documentType: SelfKnowledgeDocumentType,
  ): IdentityDocumentSummary[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM self_identity_documents
         WHERE document_type = ?
         ORDER BY version DESC`,
      )
      .all(documentType) as unknown as IdentityRow[];
    return rows.map(summarize);
  }

  getActive(
    documentType: SelfKnowledgeDocumentType,
  ): IdentityDocumentRecord | null {
    const row = this.db
      .prepare(
        `SELECT * FROM self_identity_documents
         WHERE document_type = ? AND status = 'active'
         LIMIT 1`,
      )
      .get(documentType) as IdentityRow | undefined;
    return row ? mapRow(row) : null;
  }

  getVersion(
    documentType: SelfKnowledgeDocumentType,
    version: number,
  ): IdentityDocumentRecord | null {
    const row = this.db
      .prepare(
        `SELECT * FROM self_identity_documents
         WHERE document_type = ? AND version = ?`,
      )
      .get(documentType, version) as IdentityRow | undefined;
    return row ? mapRow(row) : null;
  }

  createDraft(input: {
    document_type: SelfKnowledgeDocumentType;
    content_md: string;
    created_by: string;
    change_reason: string;
    now: string;
  }): IdentityDocumentRecord {
    const next = this.db
      .prepare(
        `SELECT COALESCE(MAX(version), 0) + 1 AS next
         FROM self_identity_documents WHERE document_type = ?`,
      )
      .get(input.document_type) as { next: number };
    const record: IdentityDocumentRecord = {
      document_id: `selfdoc_${crypto.randomUUID()}`,
      document_type: input.document_type,
      version: Number(next.next),
      content_md: input.content_md,
      content_hash: hashContent(input.content_md),
      status: 'draft',
      created_by: input.created_by,
      created_at: input.now,
      activated_by: null,
      activated_at: null,
      change_reason: input.change_reason,
    };
    this.insertDocument(record);
    return record;
  }

  activateVersion(input: {
    document_type: SelfKnowledgeDocumentType;
    version: number;
    activated_by: string;
    now: string;
  }): IdentityDocumentRecord {
    const draft = this.getVersion(input.document_type, input.version);
    if (!draft) throw new Error('DOCUMENT_VERSION_NOT_FOUND');
    if (draft.status === 'superseded') throw new Error('DOCUMENT_VERSION_SUPERSEDED');

    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.db
        .prepare(
          `UPDATE self_identity_documents
           SET status = 'superseded'
           WHERE document_type = ? AND status = 'active'`,
        )
        .run(input.document_type);
      this.db
        .prepare(
          `UPDATE self_identity_documents
           SET status = 'active', activated_by = ?, activated_at = ?
           WHERE document_id = ?`,
        )
        .run(input.activated_by, input.now, draft.document_id);
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
    return this.getVersion(input.document_type, input.version)!;
  }

  insertSnapshot(input: {
    snapshot_id: string;
    owner_id: string;
    generated_at: string;
    overall_status: SelfKnowledgeVerificationRecord['overall_status'];
    snapshot_hash: string;
    snapshot_json: string;
    trigger: string;
  }): void {
    this.db
      .prepare(
        `INSERT INTO self_knowledge_snapshots (
          snapshot_id, owner_id, generated_at, overall_status,
          snapshot_hash, snapshot_json, trigger, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        input.snapshot_id,
        input.owner_id,
        input.generated_at,
        input.overall_status,
        input.snapshot_hash,
        input.snapshot_json,
        input.trigger,
        input.generated_at,
      );
  }

  listSnapshots(ownerId: string, limit: number): SelfKnowledgeVerificationRecord[] {
    const rows = this.db
      .prepare(
        `SELECT snapshot_id, generated_at, overall_status, snapshot_hash, trigger
         FROM self_knowledge_snapshots
         WHERE owner_id = ?
         ORDER BY generated_at DESC
         LIMIT ?`,
      )
      .all(ownerId, limit) as unknown as SnapshotRow[];
    return rows.map((row) => ({ ...row }));
  }

  tableExists(table: string): boolean {
    if (!/^[a-z0-9_]+$/.test(table)) return false;
    const row = this.db
      .prepare(
        `SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?`,
      )
      .get(table) as { name: string } | undefined;
    return Boolean(row);
  }

  count(table: string, where?: string): number {
    if (!/^[a-z0-9_]+$/.test(table)) return 0;
    if (where && !/^[a-zA-Z0-9_ =?'"()_-]+$/.test(where)) {
      throw new Error('UNSAFE_SELF_KNOWLEDGE_QUERY');
    }
    const row = this.db
      .prepare(`SELECT COUNT(*) AS count FROM ${table}${where ? ` WHERE ${where}` : ''}`)
      .get() as { count: number };
    return Number(row.count);
  }

  groupCount(table: string, column: string): Record<string, number> {
    if (!/^[a-z0-9_]+$/.test(table) || !/^[a-z0-9_]+$/.test(column)) return {};
    const rows = this.db
      .prepare(`SELECT ${column} AS key, COUNT(*) AS count FROM ${table} GROUP BY ${column}`)
      .all() as unknown as Array<{ key: string; count: number }>;
    return Object.fromEntries(rows.map((row) => [String(row.key), Number(row.count)]));
  }

  latestMigration(): { version: number; name: string } | null {
    const row = this.db
      .prepare(
        `SELECT version, name FROM schema_migrations ORDER BY version DESC LIMIT 1`,
      )
      .get() as { version: number; name: string } | undefined;
    return row ? { version: Number(row.version), name: row.name } : null;
  }
}
