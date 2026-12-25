export const RESEARCH_TRUTH_CLASSES = [
  'official',
  'primary',
  'secondary',
  'unverified',
] as const;

export type ResearchTruthClass = (typeof RESEARCH_TRUTH_CLASSES)[number];

export interface ResearchSourceRecord {
  source_id: string;
  owner_id: string;
  url: string;
  domain: string;
  title: string;
  content_hash: string;
  fetched_at: string;
  truth_class: ResearchTruthClass;
  confidence: number;
  created_at: string;
}

export interface ResearchEvidenceRecord {
  evidence_id: string;
  owner_id: string;
  project_id: string | null;
  source_id: string;
  excerpt: string;
  claim: string;
  truth_class: ResearchTruthClass;
  confidence: number;
  created_at: string;
}

export interface EgressResponse {
  status: number;
  final_url: string;
  content_type: string;
  body: string;
  bytes: number;
}

export interface EgressFetcher {
  fetch(
    url: string,
    options: { timeout_ms: number; signal?: AbortSignal },
  ): Promise<EgressResponse>;
}

export interface ResearchStore {
  close(): void;
  getSourceByHash(ownerId: string, contentHash: string): ResearchSourceRecord | null;
  createSource(source: ResearchSourceRecord): ResearchSourceRecord;
  createEvidence(evidence: ResearchEvidenceRecord): ResearchEvidenceRecord;
  listEvidence(params: {
    ownerId: string;
    projectId?: string | null;
    claim?: string;
    limit?: number;
  }): ResearchEvidenceRecord[];
  listSources(ownerId: string, limit?: number): ResearchSourceRecord[];
}

export interface ResearchServiceOptions {
  store: ResearchStore;
  fetcher: EgressFetcher;
  auditLogger: {
    logEvent: (input: {
      actor_type: 'owner' | 'agent' | 'system' | 'policy_engine' | 'adapter';
      actor_id: string;
      event_type: string;
      resource_type:
        | 'task'
        | 'agent'
        | 'tool'
        | 'approval'
        | 'model'
        | 'configuration'
        | 'governance'
        | 'conversation'
        | 'mission'
        | 'context'
        | 'provider'
        | 'project'
        | 'business'
        | 'system';
      resource_id: string;
      action: string;
      outcome: 'success' | 'failure' | 'denied' | 'pending' | 'cancelled';
      approval_id?: string | null;
      metadata?: Record<string, unknown>;
      correlation_id: string;
    }) => { ok: boolean; error?: string };
  };
  clock?: () => Date;
  allowedDomains?: string[];
  maxBytes?: number;
  timeoutMs?: number;
  onEvent?: (eventType: string, payload: Record<string, unknown>) => void;
}
