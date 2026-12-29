import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';

import securityConfigDefault from '../../core/security/security-config.example.json' with { type: 'json' };
import type { SecurityConfig } from '../../core/security/index.ts';
import { createControlPlaneApp } from '../server/create-control-plane-app.ts';
import { buildMissionReport } from '../missions/mission-report-service.ts';
import type { MissionDetail } from '../missions/mission-types.ts';

const OWNER_PASS = 'TejauraOwnerPass!987654';

async function startHarness(options: { ollama?: boolean } = {}) {
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tejaura-owner-hq-'));
  const securityConfig: SecurityConfig = {
    ...(securityConfigDefault as SecurityConfig),
    argon2id: {
      ...(securityConfigDefault as SecurityConfig).argon2id,
      memoryCostKiB: 19456,
      timeCost: 2,
      parallelism: 1,
    },
  };
  const bundle = createControlPlaneApp({
    stateDir,
    masterKeyMaterial: 'synthetic-owner-hq-control-plane-master-key',
    securityConfig,
    environment: 'development',
    clock: () => new Date('2026-12-25T08:00:00.000Z'),
    missionRuntimeIntervalMs: 60_000,
    trustedEndpoints: options.ollama
      ? [
          {
            endpoint_id: 'ollama_test',
            runtime_type: 'ollama',
            base_url: 'http://127.0.0.1:11434',
            node_id: 'local_host_ollama',
            enabled: true,
            requires_auth: false,
          },
        ]
      : [],
  });
  const server = http.createServer(bundle.app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Failed to bind test server');
  return {
    baseUrl: `http://127.0.0.1:${address.port}`,
    bundle,
    close: async () => {
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      );
      bundle.close();
      fs.rmSync(stateDir, { recursive: true, force: true });
    },
  };
}

function headers(cookie?: string, csrf = false): Record<string, string> {
  const value: Record<string, string> = {};
  if (cookie) value.Cookie = cookie;
  if (csrf) {
    value['Content-Type'] = 'application/json';
    value['X-TEJAURA-CSRF'] = '1';
  }
  return value;
}

async function login(baseUrl: string): Promise<string> {
  const setup = await fetch(`${baseUrl}/api/auth/setup`, {
    method: 'POST',
    headers: headers(undefined, true),
    body: JSON.stringify({
      owner_id: 'owner_hq',
      username: 'owner_hq',
      email: 'owner_hq@example.com',
      password: OWNER_PASS,
    }),
  });
  assert.equal(setup.status, 201);
  const loginResponse = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: headers(undefined, true),
    body: JSON.stringify({ identifier: 'owner_hq', password: OWNER_PASS }),
  });
  assert.equal(loginResponse.status, 200);
  return (loginResponse.headers.getSetCookie()[0] ?? '').split(';')[0] ?? '';
}

async function compileMission(
  baseUrl: string,
  cookie: string,
  instruction: string,
  idempotencyKey: string,
  requirePlanApproval = true,
) {
  const response = await fetch(`${baseUrl}/api/missions/compile`, {
    method: 'POST',
    headers: headers(cookie, true),
    body: JSON.stringify({
      instruction,
      idempotency_key: idempotencyKey,
      require_plan_approval: requirePlanApproval,
      use_local_model: true,
    }),
  });
  assert.equal(response.status, 201);
  return (await response.json()) as {
    mission: {
      mission_id: string;
      version: number;
      status: string;
      checkpoint: Record<string, unknown> | null;
      parent_mission_id: string | null;
      plan: {
        delegation_requests: Array<{ key: string; input: Record<string, unknown> }>;
      };
    };
    clarification_questions: string[];
  };
}

describe('Owner HQ autonomous mission loop', () => {
  const cleanups: Array<() => Promise<void>> = [];
  after(async () => {
    while (cleanups.length > 0) await cleanups.pop()!();
  });

  it('requires owner plan approval before a mission can start', async () => {
    const harness = await startHarness();
    cleanups.push(harness.close);
    const cookie = await login(harness.baseUrl);
    const compiled = await compileMission(
      harness.baseUrl,
      cookie,
      'Research the local AI market and produce an evidence brief with metrics',
      'hq-plan-approval-1',
    );
    assert.equal(compiled.mission.status, 'compiled');
    assert.equal(compiled.mission.checkpoint?.plan_approval_required, true);
    const research = compiled.mission.plan.delegation_requests.find(
      (request) => request.key === 'research',
    );
    assert.equal(research?.input.use_model, undefined);

    const blocked = await fetch(
      `${harness.baseUrl}/api/missions/${compiled.mission.mission_id}/start`,
      {
        method: 'POST',
        headers: headers(cookie, true),
        body: JSON.stringify({ expected_version: compiled.mission.version }),
      },
    );
    assert.equal(blocked.status, 409);
    const blockedJson = (await blocked.json()) as { code: string };
    assert.equal(blockedJson.code, 'MISSION_PLAN_APPROVAL_REQUIRED');

    const approved = await fetch(
      `${harness.baseUrl}/api/missions/${compiled.mission.mission_id}/plan/approve`,
      {
        method: 'POST',
        headers: headers(cookie, true),
        body: JSON.stringify({ expected_version: compiled.mission.version }),
      },
    );
    assert.equal(approved.status, 200);
    const approvedJson = (await approved.json()) as {
      mission: { version: number; checkpoint: { plan_approval: { status: string } } };
    };
    assert.equal(approvedJson.mission.checkpoint.plan_approval.status, 'approved');

    const started = await fetch(
      `${harness.baseUrl}/api/missions/${compiled.mission.mission_id}/start`,
      {
        method: 'POST',
        headers: headers(cookie, true),
        body: JSON.stringify({ expected_version: approvedJson.mission.version }),
      },
    );
    assert.equal(started.status, 202);
  });

  it('requests local model assistance only when a model worker is available', async () => {
    const harness = await startHarness({ ollama: true });
    cleanups.push(harness.close);
    const cookie = await login(harness.baseUrl);
    const compiled = await compileMission(
      harness.baseUrl,
      cookie,
      'Research the local AI market and produce an evidence brief with metrics',
      'hq-model-assist-1',
    );
    const research = compiled.mission.plan.delegation_requests.find(
      (request) => request.key === 'research',
    );
    assert.equal(research?.input.use_model, true);
  });

  it('serves an evidence report from persisted mission state', async () => {
    const harness = await startHarness();
    cleanups.push(harness.close);
    const cookie = await login(harness.baseUrl);
    const compiled = await compileMission(
      harness.baseUrl,
      cookie,
      'Research the local AI market and produce an evidence brief with metrics',
      'hq-report-1',
    );
    const response = await fetch(
      `${harness.baseUrl}/api/missions/${compiled.mission.mission_id}/report`,
      { headers: headers(cookie) },
    );
    assert.equal(response.status, 200);
    const payload = (await response.json()) as {
      report: {
        mission_id: string;
        markdown: string;
        limitations: string[];
        test_results: unknown[];
      };
    };
    assert.equal(payload.report.mission_id, compiled.mission.mission_id);
    assert.match(payload.report.markdown, /Mission report/);
    assert.equal(payload.report.test_results.length, 0);
    assert.ok(payload.report.limitations.some((item) => item.includes('test execution evidence')));
  });

  it('records plan rejection and blocks execution', async () => {
    const harness = await startHarness();
    cleanups.push(harness.close);
    const cookie = await login(harness.baseUrl);
    const compiled = await compileMission(
      harness.baseUrl,
      cookie,
      'Research the local AI market and produce an evidence brief with metrics',
      'hq-plan-rejection-1',
    );
    const rejected = await fetch(
      `${harness.baseUrl}/api/missions/${compiled.mission.mission_id}/plan/reject`,
      {
        method: 'POST',
        headers: headers(cookie, true),
        body: JSON.stringify({
          reason: 'The plan does not include the required source evidence.',
          expected_version: compiled.mission.version,
        }),
      },
    );
    assert.equal(rejected.status, 200);
    const rejectedJson = (await rejected.json()) as {
      mission: { checkpoint: { plan_approval: { status: string; rejection_reason: string } } };
    };
    assert.equal(rejectedJson.mission.checkpoint.plan_approval.status, 'rejected');

    const detail = await fetch(
      `${harness.baseUrl}/api/missions/${compiled.mission.mission_id}`,
      { headers: headers(cookie) },
    );
    assert.equal(detail.status, 200);
    const detailJson = (await detail.json()) as { events: Array<{ event_type: string }> };
    assert.ok(detailJson.events.some((event) => event.event_type === 'mission.plan_rejected'));

    const blocked = await fetch(
      `${harness.baseUrl}/api/missions/${compiled.mission.mission_id}/start`,
      {
        method: 'POST',
        headers: headers(cookie, true),
        body: JSON.stringify({ expected_version: compiled.mission.version + 1 }),
      },
    );
    assert.equal(blocked.status, 409);
  });

  it('answers clarifications into a corrected mission and owner-confirmed memory', async () => {
    const harness = await startHarness({ ollama: true });
    cleanups.push(harness.close);
    const cookie = await login(harness.baseUrl);
    const ambiguous = await compileMission(
      harness.baseUrl,
      cookie,
      'Research it',
      'hq-clarification-1',
    );
    assert.equal(ambiguous.mission.status, 'needs_clarification');
    assert.ok(ambiguous.clarification_questions.length > 0);

    const clarified = await fetch(
      `${harness.baseUrl}/api/missions/${ambiguous.mission.mission_id}/clarify`,
      {
        method: 'POST',
        headers: headers(cookie, true),
        body: JSON.stringify({
          answers: [
            {
              question: ambiguous.clarification_questions[0],
              answer: 'Research the local AI market and produce an evidence brief with metrics.',
            },
          ],
        }),
      },
    );
    assert.equal(clarified.status, 201);
    const clarifiedJson = (await clarified.json()) as {
      mission: {
        mission_id: string;
        parent_mission_id: string | null;
        status: string;
        plan: {
          delegation_requests: Array<{ key: string; input: Record<string, unknown> }>;
        };
      };
    };
    assert.notEqual(clarifiedJson.mission.mission_id, ambiguous.mission.mission_id);
    assert.equal(
      clarifiedJson.mission.parent_mission_id,
      ambiguous.mission.mission_id,
    );

    const clarifiedResearch = clarifiedJson.mission.plan.delegation_requests.find(
      (request) => request.key === 'research',
    );
    assert.equal(clarifiedResearch?.input.use_model, true);

    const events = harness.bundle.missionStore.listMissionEvents(
      clarifiedJson.mission.mission_id,
    );
    assert.ok(events.some((event) => event.event_type === 'mission.clarified'));

    const entries = harness.bundle.missionStore.listContextEntries({
      ownerId: 'owner_hq',
      scopes: ['mission'],
      missionId: clarifiedJson.mission.mission_id,
      limit: 10,
    });
    assert.ok(
      entries.some(
        (entry) =>
          entry.authority === 'owner_confirmed' &&
          entry.title.includes(ambiguous.mission.mission_id),
      ),
    );
  });

  it('builds a report that reports missing evidence and redacts sensitive values', () => {
    const detail = {
      mission: {
        mission_id: 'mission_report_test',
        owner_id: 'owner_hq',
        parent_mission_id: null,
        project_id: null,
        delegation_project_id: null,
        objective: 'Build and verify a sample project',
        instruction: 'Build and verify a sample project',
        mission_type: 'website',
        status: 'completed',
        confidence: 0.9,
        environment: 'local',
        autonomy_level: 'L2',
        plan: {
          objective: 'Build and verify a sample project',
          project_id: null,
          project_name: null,
          mission_type: 'website',
          priority: 0,
          deadline_at: null,
          budget: { max_cost_usd: 0, paid_api_allowed: false, max_steps: 8, max_parallel_tasks: 2 },
          workspace_file_count: 0,
          test_command: 'npm test',
          requirements: [],
          constraints: [],
          required_capabilities: [],
          available_agents: [],
          selected_tools: [],
          dependencies: [],
          execution_steps: [],
          parallel_groups: [],
          expected_outputs: [],
          acceptance_criteria: [],
          required_permissions: [],
          approval_checkpoints: [],
          assumptions: [],
          context_snapshot: { entries: [], total_chars: 0, truncated: false },
          delegation_requests: [],
          recurrence: { detected: false, interval_seconds: null, reason: '' },
        },
        clarification_questions: [],
        assumptions: [],
        required_capabilities: [],
        required_permissions: [],
        approval_checkpoints: [],
        acceptance_criteria: [],
        expected_outputs: [],
        context_snapshot: { entries: [], total_chars: 0, truncated: false },
        result: {
          final_report: {
            summary: 'Completed with evidence.',
            files_changed: ['src/App.tsx'],
            test_evidence: {
              executed: true,
              exit_code: 0,
              passed: 3,
              failed: 0,
              command: 'npm test',
              evidence: ['artifacts/test.txt'],
            },
            security_findings: ['Contact owner at owner@example.com'],
          },
        },
        error: null,
        checkpoint: null,
        idempotency_key: null,
        version: 1,
        created_at: '2026-12-25T08:00:00.000Z',
        updated_at: '2026-12-25T08:10:00.000Z',
        compiled_at: '2026-12-25T08:00:00.000Z',
        started_at: '2026-12-25T08:00:10.000Z',
        finished_at: '2026-12-25T08:10:00.000Z',
      },
      steps: [
        {
          step_id: 'mstep_report_1',
          mission_id: 'mission_report_test',
          key: 'qa',
          sequence: 1,
          title: 'Verify',
          description: 'Verify output',
          department: 'quality',
          agent_id: 'qa_reviewer',
          action: 'agent:review',
          depends_on: [],
          parallelizable: false,
          expected_output: 'Verdict',
          acceptance_criteria: [],
          required_permissions: [],
          approval_checkpoint: false,
          selected_tools: [],
          context_entry_ids: [],
          status: 'succeeded',
          delegation_task_id: null,
          orchestration_task_id: null,
          result: { summary: 'All checks passed.' },
          error: null,
          started_at: null,
          finished_at: null,
          created_at: '2026-12-25T08:00:00.000Z',
          updated_at: '2026-12-25T08:00:00.000Z',
        },
      ],
      events: [],
      checkpoints: [],
      progress: {
        total_steps: 1,
        succeeded: 1,
        failed: 0,
        running: 0,
        queued: 0,
        waiting_for_approval: 0,
        blocked: 0,
        cancelled: 0,
        percent_complete: 100,
        current_step_keys: [],
        blockers: [],
      },
      delegation_tasks: [],
      final_report: {},
    } as unknown as MissionDetail;

    const report = buildMissionReport(detail, new Date('2026-12-25T09:00:00.000Z'));
    assert.equal(report.test_results.length, 1);
    assert.equal(report.changed_files[0], 'src/App.tsx');
    assert.ok(report.markdown.includes('Tests executed'));
    assert.ok(!report.markdown.includes('owner@example.com'));
    assert.ok(report.limitations.some((item) => item.includes('git commit')));
  });
});
