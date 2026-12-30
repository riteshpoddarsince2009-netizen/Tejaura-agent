import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { createControlPlaneApp } from '../control-plane/server/create-control-plane-app.ts';

async function main(): Promise<void> {
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tejaura-role-readiness-'));
  process.env.TEJAURA_AIRLLM_WORKER_TOKEN =
    process.env.TEJAURA_AIRLLM_WORKER_TOKEN ?? 'synthetic-role-readiness-token';
  const bundle = createControlPlaneApp({ stateDir, environment: 'development' });
  try {
    const agents = bundle.organisation.listAgents();
    const rows = agents.map((agent) => {
      const readiness = bundle.organisationExecution.checkAgent(agent.agent_id);
      const blockers = readiness.ok ? readiness.data.blockers : [readiness.code];
      const dedicatedSecurityDivision =
        agent.runtime_binding === 'security_division' &&
        blockers.length === 1 &&
        blockers[0] === 'RUNTIME_BINDING_SECURITY_DIVISION';
      return {
        agent_id: agent.agent_id,
        department_id: agent.department_id,
        role: agent.role,
        is_ceo: agent.is_ceo,
        runtime_binding: agent.runtime_binding,
        execution_agent_id: agent.execution_agent_id,
        mission_ready: readiness.ok && readiness.data.ready,
        execution_route: dedicatedSecurityDivision
          ? 'dedicated_security_division'
          : readiness.ok && readiness.data.ready
            ? 'mission_handler'
            : 'blocked',
        blockers,
      };
    });
    const summary = rows.reduce<Record<string, number>>((acc, row) => {
      acc[row.execution_route] = (acc[row.execution_route] ?? 0) + 1;
      return acc;
    }, {});
    const output = {
      generated_at: new Date().toISOString(),
      total_agents: rows.length,
      departments: new Set(rows.map((row) => row.department_id)).size,
      summary,
      blocked: rows.filter((row) => row.execution_route === 'blocked'),
      rows,
    };
    console.log(JSON.stringify(output, null, 2));
    const writePath = process.argv.find((arg) => arg.startsWith('--write='))?.slice('--write='.length);
    if (writePath) {
      fs.mkdirSync(path.dirname(writePath), { recursive: true });
      fs.writeFileSync(writePath, `${JSON.stringify(output, null, 2)}\n`);
    }
    if (output.blocked.length > 0) process.exitCode = 2;
  } finally {
    bundle.close();
    fs.rmSync(stateDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.stack ?? err.message : String(err));
  process.exitCode = 1;
});
