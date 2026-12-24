import analyticsPack from '../../packs/analytics/pack.json' with { type: 'json' };
import marketingPack from '../../packs/marketing/pack.json' with { type: 'json' };
import strategyPack from '../../packs/strategy/pack.json' with { type: 'json' };
import supportPack from '../../packs/support/pack.json' with { type: 'json' };

import type { ModulePackage } from './redesign-data.ts';

const CATEGORY: Record<string, string> = {
  marketing: 'Content and Social Media',
  support: 'Customer Support',
  analytics: 'Analytics and Finance',
  strategy: 'Business and Strategy',
};

const RISK: Record<string, 'low' | 'medium' | 'high'> = {
  low: 'low',
  medium: 'medium',
  high: 'high',
};

const PACKS = [marketingPack, supportPack, analyticsPack, strategyPack];

export const DOMAIN_MODULES: ModulePackage[] = PACKS.map((pack) => ({
  id: `domain-${pack.id}`,
  name: pack.name,
  category: CATEGORY[pack.id] ?? 'Business and Strategy',
  publisher: 'TEJAURA local pack',
  version: pack.version,
  state: 'installed',
  summary: `${pack.name} domain pack with ${pack.playbooks.length} playbooks and ${pack.kpis.length} source-backed KPIs.`,
  capabilities: pack.playbooks,
  permissions: pack.tools.map((tool) => ({
    label: tool.permission_scope,
    risk: RISK[tool.risk_level] ?? 'low',
  })),
  compatibility: 'Control plane 0.4+ · local pack',
  source: `packs/${pack.id}`,
  integrity: 'validated against domain-pack.schema.json',
  dependencies: pack.required_connections,
  lastTest: 'Schema and loader validation passed',
  size: 'Local files',
  projectScope: pack.departments.join(', '),
}));

export const OPERATING_MODE_OPTIONS = [
  { id: 'business_ops', label: 'Business operations' },
  { id: 'content', label: 'Content' },
  { id: 'research', label: 'Research' },
  { id: 'study', label: 'Study' },
  { id: 'security_audit', label: 'Security audit' },
  { id: 'chill', label: 'Chill' },
] as const;
