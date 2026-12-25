import { redactSensitiveData } from '../../core/privacy/index.ts';
import type { MissionDetail, MissionStepRecord } from './mission-types.ts';

export interface MissionReportTestResult {
  name: string;
  status: string;
  exit_code: number | null;
  passed: number | null;
  failed: number | null;
  command: string | null;
  evidence_refs: string[];
}

export interface MissionReport {
  mission_id: string;
  objective: string;
  status: string;
  mission_type: string;
  project_id: string | null;
  generated_at: string;
  executive_summary: string;
  completed_tasks: Array<{
    key: string;
    title: string;
    agent_id: string;
    status: string;
    summary: string | null;
  }>;
  changed_files: string[];
  test_results: MissionReportTestResult[];
  failed_tests: string[];
  security_findings: string[];
  architecture_decisions: string[];
  blockers: string[];
  remaining_work: string[];
  next_tasks: string[];
  evidence_refs: string[];
  git_commit: string | null;
  limitations: string[];
  markdown: string;
}

const FILE_KEYS = new Set([
  'files',
  'files_changed',
  'changed_files',
  'deliverables',
  'artifacts',
  'output_files',
]);
const SECURITY_KEYS = new Set(['security', 'security_findings', 'security_checks']);
const DECISION_KEYS = new Set(['decisions', 'architecture_decisions', 'design_decisions']);
const EVIDENCE_KEYS = new Set(['evidence', 'evidence_refs', 'references', 'citations']);
const BLOCKER_KEYS = new Set(['blockers', 'errors', 'failures']);
const REMAINING_KEYS = new Set(['remaining_work', 'remaining', 'follow_ups']);
const NEXT_KEYS = new Set(['next_tasks', 'next_steps', 'recommendations']);
const LIMITATION_KEYS = new Set(['limitations', 'known_limits', 'constraints']);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function clean(value: string): string {
  return redactSensitiveData(value.trim()).slice(0, 4_000);
}

function pushUnique(target: string[], value: string): void {
  const cleaned = clean(value);
  if (cleaned.length > 0 && !target.includes(cleaned) && target.length < 100) {
    target.push(cleaned);
  }
}

function stringValue(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0 ? value : null;
}

function numberValue(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function collectByKeys(
  value: unknown,
  keys: Set<string>,
  depth = 0,
  target: string[] = [],
): string[] {
  if (depth > 4 || value === null || value === undefined) return target;
  if (Array.isArray(value)) {
    for (const entry of value) collectByKeys(entry, keys, depth + 1, target);
    return target;
  }
  if (!isRecord(value)) return target;
  for (const [key, entry] of Object.entries(value)) {
    if (keys.has(key)) {
      if (typeof entry === 'string') {
        pushUnique(target, entry);
      } else if (Array.isArray(entry)) {
        for (const item of entry) {
          if (typeof item === 'string') pushUnique(target, item);
          else if (isRecord(item)) {
            const path =
              stringValue(item.path) ??
              stringValue(item.file) ??
              stringValue(item.name) ??
              stringValue(item.reference);
            if (path) pushUnique(target, path);
          }
        }
      } else if (isRecord(entry)) {
        const path =
          stringValue(entry.path) ??
          stringValue(entry.file) ??
          stringValue(entry.name) ??
          stringValue(entry.reference);
        if (path) pushUnique(target, path);
      }
    }
    collectByKeys(entry, keys, depth + 1, target);
  }
  return target;
}

function extractTestResults(
  value: unknown,
  depth = 0,
  target: MissionReportTestResult[] = [],
): MissionReportTestResult[] {
  if (depth > 4 || value === null || value === undefined) return target;
  if (Array.isArray(value)) {
    for (const entry of value) extractTestResults(entry, depth + 1, target);
    return target;
  }
  if (!isRecord(value)) return target;
  const executed =
    value.executed === true ||
    value.executed === 'true' ||
    typeof value.exit_code === 'number' ||
    typeof value.passed === 'number' ||
    typeof value.failed === 'number';
  if (executed) {
    const evidence = collectByKeys(value, EVIDENCE_KEYS);
    target.push({
      name:
        stringValue(value.name) ??
        stringValue(value.test) ??
        stringValue(value.command) ??
        'Test execution',
      status:
        stringValue(value.status) ??
        (numberValue(value.exit_code) === 0 && numberValue(value.failed) === 0
          ? 'passed'
          : 'reported'),
      exit_code: numberValue(value.exit_code),
      passed: numberValue(value.passed),
      failed: numberValue(value.failed),
      command: stringValue(value.command),
      evidence_refs: evidence.slice(0, 20),
    });
  }
  for (const entry of Object.values(value)) {
    extractTestResults(entry, depth + 1, target);
  }
  return target;
}

function stepSummary(step: MissionStepRecord): string | null {
  if (isRecord(step.result)) {
    const summary =
      stringValue(step.result.summary) ??
      stringValue(step.result.verdict) ??
      stringValue(step.result.status);
    if (summary) return clean(summary).slice(0, 1_000);
  }
  return step.error?.message ? clean(step.error.message).slice(0, 1_000) : null;
}

function buildMarkdown(report: Omit<MissionReport, 'markdown'>): string {
  const lines: string[] = [
    `# Mission report — ${report.objective}`,
    '',
    `- Mission: \`${report.mission_id}\``,
    `- Status: **${report.status}**`,
    `- Type: ${report.mission_type}`,
    `- Project: ${report.project_id ?? 'none'}`,
    `- Generated: ${report.generated_at}`,
    `- Git commit: ${report.git_commit ?? 'not recorded'}`,
    '',
    '## Executive summary',
    '',
    report.executive_summary,
    '',
    '## Completed tasks',
    '',
    ...(report.completed_tasks.length > 0
      ? report.completed_tasks.map(
          (task) =>
            `- ${task.key} — ${task.title} (${task.agent_id}, ${task.status})${task.summary ? `: ${task.summary}` : ''}`,
        )
      : ['- No completed task evidence was recorded.']),
    '',
    '## Changed files',
    '',
    ...(report.changed_files.length > 0
      ? report.changed_files.map((file) => `- \`${file}\``)
      : ['- No changed-file evidence was recorded by the mission engine.']),
    '',
    '## Tests executed',
    '',
    ...(report.test_results.length > 0
      ? report.test_results.map(
          (test) =>
            `- ${test.name}: ${test.status} (exit ${test.exit_code ?? 'n/a'}, passed ${test.passed ?? 'n/a'}, failed ${test.failed ?? 'n/a'})`,
        )
      : ['- No test execution evidence was recorded.']),
    '',
    '## Failed tests',
    '',
    ...(report.failed_tests.length > 0
      ? report.failed_tests.map((test) => `- ${test}`)
      : ['- None recorded.']),
    '',
    '## Security findings',
    '',
    ...(report.security_findings.length > 0
      ? report.security_findings.map((finding) => `- ${finding}`)
      : ['- None recorded.']),
    '',
    '## Architecture decisions',
    '',
    ...(report.architecture_decisions.length > 0
      ? report.architecture_decisions.map((decision) => `- ${decision}`)
      : ['- None recorded.']),
    '',
    '## Blockers',
    '',
    ...(report.blockers.length > 0
      ? report.blockers.map((blocker) => `- ${blocker}`)
      : ['- None recorded.']),
    '',
    '## Remaining work',
    '',
    ...(report.remaining_work.length > 0
      ? report.remaining_work.map((item) => `- ${item}`)
      : ['- None recorded.']),
    '',
    '## Next tasks',
    '',
    ...(report.next_tasks.length > 0
      ? report.next_tasks.map((item) => `- ${item}`)
      : ['- None recorded.']),
    '',
    '## Evidence references',
    '',
    ...(report.evidence_refs.length > 0
      ? report.evidence_refs.map((item) => `- ${item}`)
      : ['- No evidence references were recorded.']),
    '',
    '## Limitations',
    '',
    ...(report.limitations.length > 0
      ? report.limitations.map((item) => `- ${item}`)
      : ['- None recorded.']),
    '',
    '_Generated from persisted mission state. Missing evidence is reported as missing, not inferred._',
  ];
  return lines.join('\n');
}

export function buildMissionReport(detail: MissionDetail, now: Date = new Date()): MissionReport {
  const { mission, steps } = detail;
  const changedFiles: string[] = [];
  const securityFindings: string[] = [];
  const decisions: string[] = [];
  const evidence: string[] = [];
  const blockers: string[] = [];
  const remaining: string[] = [];
  const nextTasks: string[] = [];
  const limitations: string[] = [];
  const testResults: MissionReportTestResult[] = [];
  let gitCommit =
    stringValue(mission.checkpoint?.git_commit) ??
    stringValue(mission.checkpoint?.commit) ??
    null;

  for (const step of steps) {
    if (!step.result) continue;
    collectByKeys(step.result, FILE_KEYS, 0, changedFiles);
    collectByKeys(step.result, SECURITY_KEYS, 0, securityFindings);
    collectByKeys(step.result, DECISION_KEYS, 0, decisions);
    collectByKeys(step.result, EVIDENCE_KEYS, 0, evidence);
    collectByKeys(step.result, BLOCKER_KEYS, 0, blockers);
    collectByKeys(step.result, REMAINING_KEYS, 0, remaining);
    collectByKeys(step.result, NEXT_KEYS, 0, nextTasks);
    collectByKeys(step.result, LIMITATION_KEYS, 0, limitations);
    extractTestResults(step.result, 0, testResults);
    gitCommit =
      gitCommit ??
      stringValue(step.result.git_commit) ??
      stringValue(step.result.commit) ??
      null;
  }

  const finalReport = isRecord(mission.result?.final_report)
    ? mission.result.final_report
    : null;
  if (finalReport) {
    collectByKeys(finalReport, FILE_KEYS, 0, changedFiles);
    collectByKeys(finalReport, SECURITY_KEYS, 0, securityFindings);
    collectByKeys(finalReport, DECISION_KEYS, 0, decisions);
    collectByKeys(finalReport, EVIDENCE_KEYS, 0, evidence);
    collectByKeys(finalReport, BLOCKER_KEYS, 0, blockers);
    collectByKeys(finalReport, REMAINING_KEYS, 0, remaining);
    collectByKeys(finalReport, NEXT_KEYS, 0, nextTasks);
    collectByKeys(finalReport, LIMITATION_KEYS, 0, limitations);
    extractTestResults(finalReport, 0, testResults);
  }

  for (const step of steps) {
    if (step.error?.message) pushUnique(blockers, `${step.key}: ${step.error.message}`);
  }
  if (mission.error?.message) pushUnique(blockers, mission.error.message);

  const failedTests = testResults
    .filter(
      (test) =>
        (test.failed ?? 0) > 0 ||
        (test.exit_code !== null && test.exit_code !== 0) ||
        ['failed', 'fail', 'error'].includes(test.status.toLowerCase()),
    )
    .map((test) => test.name);
  if (testResults.length === 0) {
    pushUnique(limitations, 'No test execution evidence was recorded by the mission engine.');
  }
  if (!gitCommit) {
    pushUnique(limitations, 'No git commit or checkpoint commit was recorded for this mission.');
  }
  if (changedFiles.length === 0) {
    pushUnique(limitations, 'No changed-file evidence was recorded.');
  }

  const completedTasks = steps
    .filter((step) => step.status === 'succeeded')
    .map((step) => ({
      key: step.key,
      title: step.title,
      agent_id: step.agent_id,
      status: step.status,
      summary: stepSummary(step),
    }));

  const summarySource =
    stringValue(finalReport?.summary) ??
    stringValue(finalReport?.executive_summary) ??
    stringValue(mission.result?.summary);
  const executiveSummary = summarySource
    ? clean(summarySource).slice(0, 2_000)
    : `${mission.objective} finished with status ${mission.status}. ${completedTasks.length} of ${steps.length} mission steps succeeded. ${blockers.length} blocker(s) and ${testResults.length} test evidence record(s) were found.`;

  const report: Omit<MissionReport, 'markdown'> = {
    mission_id: mission.mission_id,
    objective: clean(mission.objective),
    status: mission.status,
    mission_type: mission.mission_type,
    project_id: mission.project_id,
    generated_at: now.toISOString(),
    executive_summary: executiveSummary,
    completed_tasks: completedTasks,
    changed_files: changedFiles.slice(0, 100),
    test_results: testResults.slice(0, 100),
    failed_tests: failedTests.slice(0, 100),
    security_findings: securityFindings.slice(0, 100),
    architecture_decisions: decisions.slice(0, 100),
    blockers: blockers.slice(0, 100),
    remaining_work: remaining.slice(0, 100),
    next_tasks: nextTasks.slice(0, 100),
    evidence_refs: evidence.slice(0, 100),
    git_commit: gitCommit,
    limitations: limitations.slice(0, 100),
  };
  return { ...report, markdown: buildMarkdown(report) };
}
