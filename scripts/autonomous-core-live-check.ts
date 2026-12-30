import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import systemConfig from "../core/configuration/system.json" with { type: "json" };
import { ApprovalService } from "../core/approvals/index.ts";
import { AuditLogger, InMemoryAuditStorage } from "../core/audit/index.ts";
import type { PolicyActor } from "../core/policy/index.ts";
import { DelegationEngine, SqliteDelegationStore, ToolSelector } from "../agents/index.ts";
import {
  AutonomousCoreService,
  SqliteAutonomousCoreStore,
  WikipediaSearchProvider,
} from "../control-plane/autonomous-core/index.ts";
import { ContextService } from "../control-plane/context/index.ts";
import {
  HttpEgressFetcher,
  ResearchService,
  SqliteResearchStore,
} from "../control-plane/research/index.ts";
import {
  CeoOrchestrator,
  MissionCompiler,
  MissionRuntime,
  SqliteMissionStore,
} from "../control-plane/missions/index.ts";

const OWNER_ID = "owner_autonomous_live";
const actor: PolicyActor = {
  id: OWNER_ID,
  type: "owner",
  trusted_authenticated: true,
  trusted_autonomy_level: "L4",
};

async function main(): Promise<void> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tejaura-acore-live-"));
  const clock = () => new Date();
  let seq = 0;
  const auditLogger = new AuditLogger({
    storage: new InMemoryAuditStorage(),
    clock,
    idGenerator: () => `evt_acore_live_${++seq}`,
  });
  const approvals = new ApprovalService({
    designatedOwnerId: OWNER_ID,
    auditLogger,
    clock,
    idGenerator: () => `apr_acore_live_${++seq}`,
  });
  const delegationStore = new SqliteDelegationStore({
    dbPath: path.join(dir, "delegation.db"),
  });
  const missionStore = new SqliteMissionStore({ dbPath: path.join(dir, "mission.db") });
  const researchStore = new SqliteResearchStore({
    dbPath: path.join(dir, "research.db"),
  });
  const coreStore = new SqliteAutonomousCoreStore({
    dbPath: path.join(dir, "autonomous.db"),
  });
  try {
    const delegationEngine = new DelegationEngine({
      store: delegationStore,
      approvals,
      auditLogger,
      systemConfig,
      clock,
      maxConcurrentTasks: 4,
    });
    const contextService = new ContextService({ store: missionStore, clock, auditLogger });
    const compiler = new MissionCompiler({
      store: missionStore,
      contextService,
      toolSelector: new ToolSelector(),
      clock,
      auditLogger,
      modelAssistAvailable: false,
      listProjects: () => [],
    });
    const ceo = new CeoOrchestrator({
      store: missionStore,
      delegationEngine,
      compiler,
      auditLogger,
      clock,
    });
    const runtime = new MissionRuntime({
      delegationEngine,
      ceoOrchestrator: ceo,
      ownerId: () => OWNER_ID,
      auditLogger,
      clock,
      maxTasksPerTick: 20,
    });
    const research = new ResearchService({
      store: researchStore,
      fetcher: new HttpEgressFetcher({ allowedDomains: ["en.wikipedia.org"] }),
      auditLogger,
      clock,
    });
    const core = new AutonomousCoreService({
      store: coreStore,
      compiler,
      ceo,
      runtime,
      auditLogger,
      research,
      context: contextService,
      search: new WikipediaSearchProvider({
        fetcher: new HttpEgressFetcher({ allowedDomains: ["en.wikipedia.org"] }),
      }),
      clock,
      defaults: {
        use_local_model: process.env.TEJAURA_AUTONOMOUS_USE_MODEL === "1",
        engineering_model: process.env.TEJAURA_AUTONOMOUS_USE_MODEL === "1",
        live_test: process.env.TEJAURA_AUTONOMOUS_USE_MODEL === "1",
        auto_approve_plan: false,
        research_limit: 3,
      },
    });
    const ctx = { actor, correlation_id: "corr_autonomous_live" };
    const created = core.ingest(
      {
        objective:
          "Research the trade-offs of local-first software and produce an evidence brief with adoption risks and a clear recommendation.",
        research_query: "local-first software architecture",
      },
      ctx,
    );
    if (!created.ok) throw new Error(`${created.code}: ${created.error}`);
    const started = await core.start(created.data.task_id, {}, ctx);
    if (!started.ok) throw new Error(`${started.code}: ${started.error}`);

    let terminal = false;
    for (let tick = 0; tick < 40; tick += 1) {
      await runtime.tick();
      await core.reconcile(OWNER_ID);
      const current = coreStore.getTask(OWNER_ID, created.data.task_id);
      if (
        current &&
        ["completed", "completed_with_findings", "failed", "cancelled"].includes(current.status)
      ) {
        terminal = true;
        break;
      }
    }
    const detail = core.getTask(OWNER_ID, created.data.task_id);
    if (!detail.ok) throw new Error(`${detail.code}: ${detail.error}`);
    const evidence = {
      generated_at: new Date().toISOString(),
      status: terminal ? detail.data.task.status : "timeout",
      task_id: detail.data.task.task_id,
      mission_ids: detail.data.task.mission_ids,
      research: {
        performed: detail.data.task.research.performed,
        sources: detail.data.task.research.evidence.map((entry) => ({
          url: entry.url,
          domain: entry.domain,
          title: entry.title,
          truth_class: entry.truth_class,
          injection_flags: entry.injection_flags,
        })),
        gaps: detail.data.task.research.gaps,
      },
      verification: detail.data.task.result.verification ?? null,
      error: detail.data.task.error,
      memory_entries: contextService.list(OWNER_ID, { scopes: ["research", "mission", "lesson"] })
        .length,
      events: detail.data.events.length,
      checkpoints: detail.data.checkpoints.length,
    };
    console.log(JSON.stringify(evidence, null, 2));
    const output = process.argv.find((arg) => arg.startsWith("--write="))?.slice("--write=".length);
    if (output) {
      fs.mkdirSync(path.dirname(output), { recursive: true });
      fs.writeFileSync(output, `${JSON.stringify(evidence, null, 2)}\n`);
    }
    if (!terminal || !["completed", "completed_with_findings"].includes(detail.data.task.status)) {
      process.exitCode = 2;
    }
  } finally {
    coreStore.close();
    researchStore.close();
    delegationStore.close();
    missionStore.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? (err.stack ?? err.message) : String(err));
  process.exitCode = 1;
});
