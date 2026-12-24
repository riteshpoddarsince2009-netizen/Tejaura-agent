export type MissionExecutionStatus =
  | 'REAL PASS'
  | 'REAL PARTIAL PASS'
  | 'REAL FAIL'
  | 'BLOCKED';

export interface DeliverableEvidence {
  path: string;
  exists: boolean;
  bytes: number;
  sha256: string | null;
  read_back_verified: boolean;
  parsed: boolean;
  provenance: Record<string, unknown> | null;
}

const DATA_CLASSES = new Set(['A', 'B', 'C', 'D']);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function isRealLocalModelProvenance(value: unknown): boolean {
  if (!isRecord(value)) return false;
  return (
    value.kind === 'real_local_model' &&
    value.mock === false &&
    value.provider_scope === 'local' &&
    value.external_transmission === false &&
    typeof value.data_class === 'string' &&
    DATA_CLASSES.has(value.data_class)
  );
}

export function isVerifiedDeliverable(value: DeliverableEvidence): boolean {
  if (
    !value.exists ||
    !value.parsed ||
    value.bytes <= 0 ||
    !value.read_back_verified ||
    typeof value.sha256 !== 'string' ||
    !/^[a-f0-9]{64}$/.test(value.sha256) ||
    !isRecord(value.provenance)
  ) {
    return false;
  }
  return (
    value.provenance.file_path === value.path &&
    value.provenance.sha256 === value.sha256 &&
    value.provenance.read_back_verified === true
  );
}

export function classifyMissionExecution(input: {
  mission_status: string | null;
  step_statuses: Record<string, string>;
  research_provenance: unknown;
  analytics_provenance: unknown;
  deliverable: DeliverableEvidence;
  qa_verdict: string | null;
}): MissionExecutionStatus {
  if (!input.mission_status) return 'BLOCKED';
  if (input.mission_status === 'failed') return 'REAL FAIL';
  if (input.mission_status !== 'completed') return 'REAL PARTIAL PASS';

  const requiredSteps = ['research', 'analytics', 'deliverable', 'qa'];
  if (requiredSteps.some((key) => input.step_statuses[key] !== 'succeeded')) {
    return 'REAL PARTIAL PASS';
  }
  if (
    !isRealLocalModelProvenance(input.research_provenance) ||
    !isRealLocalModelProvenance(input.analytics_provenance)
  ) {
    return 'REAL PARTIAL PASS';
  }
  if (!isVerifiedDeliverable(input.deliverable)) return 'REAL PARTIAL PASS';
  if (!['pass', 'pass_with_findings'].includes(input.qa_verdict ?? '')) {
    return 'REAL PARTIAL PASS';
  }
  return 'REAL PASS';
}

export function classifyResearchEvidence(
  evidenceMode: unknown,
  externalCollectionExecuted: unknown,
): 'REAL PASS' | 'REAL PARTIAL PASS' | 'REAL FAIL' {
  if (externalCollectionExecuted === true) return 'REAL FAIL';
  if (
    evidenceMode === 'model_synthesis_of_supplied_synthetic_instruction' ||
    evidenceMode === 'supplied_sources_only'
  ) {
    return 'REAL PARTIAL PASS';
  }
  if (evidenceMode === 'model_synthesis_of_supplied_sources') {
    return 'REAL PARTIAL PASS';
  }
  return 'REAL PARTIAL PASS';
}
