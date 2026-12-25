import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { createControlPlaneApp } from '../control-plane/server/create-control-plane-app.ts';

const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tejaura-ecosystem-verify-'));
const dbPath = path.join(stateDir, 'verify.sqlite');
const outPath = path.resolve('docs/tejaura-forge/evidence/ecosystem-verification.json');

function gitCommit(): string {
  try {
    return execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  } catch {
    return 'unknown';
  }
}

async function main(): Promise<void> {
  const bundle = createControlPlaneApp({
    stateDir,
    dbPath,
    environment: 'development',
  });

  const departments = bundle.organisation.listDepartments();
  const agents = bundle.organisation.listAgents();
  const models = bundle.registry.listModels();
  const skills = bundle.skills.list('owner_primary');
  const division = bundle.securityDivision.getOverview({
    actor: {
      id: 'owner_primary',
      type: 'owner',
      trusted_autonomy_level: 'L4',
      trusted_authenticated: true,
    },
    owner_id: 'owner_primary',
    correlation_id: 'ecosystem_verify',
  });
  const activeDivisionRoles = new Set<string>(
    division.ok
      ? division.data.staff
          .filter((entry) => entry.employee.status === 'active')
          .map((entry) => entry.role_id)
      : [],
  );

  const rows = agents.map((agent) => {
    const readiness = bundle.organisationExecution.checkAgent(agent.agent_id);
    const data = readiness.ok ? readiness.data : null;
    const ready = data?.ready ?? false;
    const operational =
      ready ||
      (agent.runtime_binding === 'security_division' &&
        agent.status !== 'retired' &&
        agent.execution_agent_id !== null &&
        activeDivisionRoles.has(agent.execution_agent_id));
    return {
      agent_id: agent.agent_id,
      name: agent.name,
      department_id: agent.department_id,
      status: agent.status,
      runtime_binding: agent.runtime_binding,
      requires_model: agent.requires_model,
      execution_agent_id: agent.execution_agent_id,
      permission_ceiling: agent.permission_ceiling,
      max_autonomy: agent.max_autonomy,
      ready,
      operational,
      readiness_path: ready
        ? 'delegation'
        : operational
          ? 'security_division'
          : 'blocked',
      blockers: data?.blockers ?? [readiness.ok ? 'UNKNOWN' : readiness.code],
    };
  });

  const blockers = new Map<string, number>();
  const delegationBlockers = new Map<string, number>();
  for (const row of rows) {
    for (const blocker of row.blockers) {
      delegationBlockers.set(blocker, (delegationBlockers.get(blocker) ?? 0) + 1);
      if (!row.operational) blockers.set(blocker, (blockers.get(blocker) ?? 0) + 1);
    }
  }
  const byDepartment = departments.map((department) => {
    const owned = rows.filter((row) => row.department_id === department.department_id);
    return {
      department_id: department.department_id,
      name: department.name,
      agents: owned.length,
      ready: owned.filter((row) => row.ready).length,
      operational: owned.filter((row) => row.operational).length,
      blocked: owned.filter((row) => !row.operational).length,
    };
  });

  const report = {
    generated_at: new Date().toISOString(),
    commit: gitCommit(),
    environment: {
      docker_available: (() => {
        for (const [command, args] of [
          ['docker', ['info']],
          ['sudo', ['-n', 'docker', 'info']],
        ] as const) {
          try {
            execFileSync(command, [...args], { stdio: 'ignore' });
            return true;
          } catch {
            // Try the next supported access path.
          }
        }
        return false;
      })(),
      node: process.version,
    },
    counts: {
      departments: departments.length,
      agents: rows.length,
      ready_agents: rows.filter((row) => row.ready).length,
      operational_agents: rows.filter((row) => row.operational).length,
      blocked_agents: rows.filter((row) => !row.operational).length,
      local_models: models.length,
      enabled_models: models.filter((model) => model.enabled).length,
      verified_models: models.filter(
        (model) => model.compatibility_status === 'verified',
      ).length,
      skills: skills.length,
    },
    blocker_histogram: Object.fromEntries(
      [...blockers.entries()].sort((a, b) => b[1] - a[1]),
    ),
    delegation_blocker_histogram: Object.fromEntries(
      [...delegationBlockers.entries()].sort((a, b) => b[1] - a[1]),
    ),
    readiness_paths: {
      delegation: rows.filter((row) => row.readiness_path === 'delegation').length,
      security_division: rows.filter((row) => row.readiness_path === 'security_division').length,
      blocked: rows.filter((row) => row.readiness_path === 'blocked').length,
    },
    departments: byDepartment,
    agents: rows,
  };

  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, `${JSON.stringify(report, null, 2)}\n`);

  console.log(JSON.stringify({ counts: report.counts, by_department: byDepartment }, null, 2));
  console.log(`blockers: ${JSON.stringify(report.blocker_histogram)}`);
  console.log(`evidence: ${outPath}`);

  await bundle.shutdown({ drainTimeoutMs: 1_000, abortAfterMs: 2_000 });
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => {
    fs.rmSync(stateDir, { recursive: true, force: true });
  });
