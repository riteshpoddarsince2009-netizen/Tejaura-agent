import type { PolicyActor } from '../../core/policy/index.ts';

export type PackRiskLevel = 'low' | 'medium' | 'high';

export interface DomainPackTool {
  tool_id: string;
  risk_level: PackRiskLevel;
  permission_scope: string;
}

export interface DomainPackPolicy {
  policy_id: string;
  action: string;
  requires_approval: boolean;
}

export interface DomainPackKpi {
  metric_id: string;
  unit: string;
  source_required: boolean;
}

export interface DomainPackView {
  view_id: string;
  title: string;
}

export interface DomainPackManifest {
  id: string;
  name: string;
  version: string;
  departments: string[];
  required_connections: string[];
  tools: DomainPackTool[];
  policies: DomainPackPolicy[];
  playbooks: string[];
  brief_extension: { keys: string[] };
  kpis: DomainPackKpi[];
  views: DomainPackView[];
  migrations: string[];
}

export type DomainPackInstallStatus = 'installed' | 'enabled' | 'disabled' | 'uninstalled';

export interface DomainPackRecord {
  pack_id: string;
  name: string;
  version: string;
  manifest: DomainPackManifest;
  source_path: string | null;
  checksum: string;
  created_at: string;
  updated_at: string;
}

export interface DomainPackInstallRecord {
  install_id: string;
  pack_id: string;
  owner_id: string;
  status: DomainPackInstallStatus;
  installed_at: string;
  enabled_at: string | null;
  disabled_at: string | null;
  uninstalled_at: string | null;
  updated_at: string;
}

export interface DomainPackViewRecord extends DomainPackRecord {
  install: DomainPackInstallRecord | null;
}

export interface DomainPackStore {
  close(): void;
  upsertPack(pack: DomainPackRecord): DomainPackRecord;
  getPack(packId: string): DomainPackRecord | null;
  listPacks(): DomainPackRecord[];
  upsertInstall(install: DomainPackInstallRecord): DomainPackInstallRecord;
  getInstall(ownerId: string, packId: string): DomainPackInstallRecord | null;
  listInstalls(ownerId: string): DomainPackInstallRecord[];
}

export interface DomainContext {
  actor: PolicyActor;
  owner_id: string;
  correlation_id: string;
}

export type DomainOutcome<T> =
  | { ok: true; data: T }
  | { ok: false; code: string; error: string };

export type DomainPackValidation =
  | { valid: true; data: DomainPackManifest }
  | { valid: false; code: string; error: string };
