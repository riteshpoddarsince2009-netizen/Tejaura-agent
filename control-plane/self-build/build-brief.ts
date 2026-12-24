import type {
  BuildBriefInput,
  BuildBriefRecord,
  SelfBuildOutcome,
} from './self-build-types.ts';

function strings(value: unknown, max: number): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((entry): entry is string => typeof entry === 'string')
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0 && entry.length <= max);
}

export function validateBuildBrief(input: BuildBriefInput): SelfBuildOutcome<BuildBriefInput> {
  if (!input || typeof input !== 'object') {
    return { ok: false, code: 'BUILD_BRIEF_REQUIRED', error: 'A build brief is required.' };
  }
  const problem = typeof input.problem === 'string' ? input.problem.trim() : '';
  if (problem.length < 10 || problem.length > 4_000) {
    return {
      ok: false,
      code: 'BUILD_BRIEF_INVALID',
      error: 'problem must be between 10 and 4,000 characters.',
    };
  }
  const acceptanceTests = strings(input.acceptance_tests, 2_000);
  if (acceptanceTests.length === 0) {
    return {
      ok: false,
      code: 'ACCEPTANCE_TESTS_REQUIRED',
      error: 'At least one acceptance test is required.',
    };
  }
  const evidenceRefs = strings(input.evidence_refs, 1_000);
  if (evidenceRefs.length === 0) {
    return {
      ok: false,
      code: 'EVIDENCE_REFS_REQUIRED',
      error: 'At least one evidence reference is required.',
    };
  }
  const files = strings(input.files_likely_touched, 500);
  if (files.length === 0) {
    return {
      ok: false,
      code: 'FILES_REQUIRED',
      error: 'At least one likely file path is required.',
    };
  }
  const rollbackPlan =
    typeof input.rollback_plan === 'string' ? input.rollback_plan.trim() : '';
  if (rollbackPlan.length < 10 || rollbackPlan.length > 4_000) {
    return {
      ok: false,
      code: 'ROLLBACK_PLAN_REQUIRED',
      error: 'A rollback plan between 10 and 4,000 characters is required.',
    };
  }
  if (
    input.budget_usd !== undefined &&
    (typeof input.budget_usd !== 'number' ||
      !Number.isFinite(input.budget_usd) ||
      input.budget_usd < 0 ||
      input.budget_usd > 10_000)
  ) {
    return {
      ok: false,
      code: 'BUDGET_INVALID',
      error: 'budget_usd must be between 0 and 10,000.',
    };
  }
  return {
    ok: true,
    data: {
      problem,
      capability_gap:
        typeof input.capability_gap === 'string' ? input.capability_gap.trim().slice(0, 2_000) : '',
      evidence_refs: evidenceRefs,
      acceptance_tests: acceptanceTests,
      files_likely_touched: files,
      rollback_plan: rollbackPlan,
      project_id:
        typeof input.project_id === 'string' && input.project_id.trim()
          ? input.project_id.trim().slice(0, 200)
          : undefined,
      budget_usd: input.budget_usd,
    },
  };
}

export function composeBuildBrief(
  input: BuildBriefInput,
): SelfBuildOutcome<BuildBriefInput> {
  return validateBuildBrief(input);
}

export function renderBuildBrief(record: BuildBriefRecord): string {
  return [
    `# Build brief ${record.brief_id}`,
    '',
    `## Problem`,
    record.problem,
    '',
    `## Capability gap`,
    record.capability_gap || 'Not specified.',
    '',
    `## Evidence`,
    ...record.evidence_refs.map((entry) => `- ${entry}`),
    '',
    `## Acceptance tests`,
    ...record.acceptance_tests.map((entry) => `- ${entry}`),
    '',
    `## Files likely touched`,
    ...record.files_likely_touched.map((entry) => `- ${entry}`),
    '',
    `## Rollback plan`,
    record.rollback_plan,
    '',
  ].join('\n');
}
