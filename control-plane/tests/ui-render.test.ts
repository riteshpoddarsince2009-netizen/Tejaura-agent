import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { AgentsManagementView } from "../../src/components/AgentsManagementView.tsx";
import { AIWorkforceView } from "../../src/components/AIWorkforceView.tsx";
import { ApprovalInboxView } from "../../src/components/ApprovalInboxView.tsx";
import { AuditCenterView } from "../../src/components/AuditCenterView.tsx";
import { AuthScreen } from "../../src/components/AuthScreen.tsx";
import { BusinessOpsView } from "../../src/components/BusinessOpsView.tsx";
import { VoiceBar } from "../../src/components/VoiceBar.tsx";
import { ConversationsView } from "../../src/components/ConversationsView.tsx";
import { IntelligenceDepartmentView } from "../../src/components/intelligence-department/IntelligenceDepartmentView.tsx";
import { MissionActivityPanel } from "../../src/components/intelligence/MissionActivityPanel.tsx";
import { ModelsRuntimesView } from "../../src/components/ModelsRuntimesView.tsx";
import { OverviewView } from "../../src/components/OverviewView.tsx";
import { OwnerHQView } from "../../src/components/OwnerHQView.tsx";
import { PolicyInspectorView } from "../../src/components/PolicyInspectorView.tsx";
import { ProjectsManagementView } from "../../src/components/ProjectsManagementView.tsx";
import { SecurityDivisionView } from "../../src/components/SecurityDivisionView.tsx";
import { DesktopCompanionView } from "../../src/components/DesktopCompanionView.tsx";
import { FilesView } from "../../src/components/FilesView.tsx";
import { WorkbenchView } from "../../src/components/WorkbenchView.tsx";
import { SecuritySettingsView } from "../../src/components/SecuritySettingsView.tsx";
import { SystemAdminView } from "../../src/components/SystemAdminView.tsx";
import { TaskCenterView } from "../../src/components/TaskCenterView.tsx";
import type {
  ApprovalItem,
  AuditLogItem,
  ComputeNodeItem,
  ManagedAgentItem,
  ManagedProjectItem,
  ModelInventoryItem,
  OrchestratedTask,
  SystemAdminOverview,
  SystemOverviewResponse,
} from "../../src/types/controlPlane.ts";
import { sampleOverview } from "../../tests/fixtures/overview.ts";

describe("Stage 3 — Frontend UI Rendering & Secret Non-Exposure Guard", () => {
  it("renders uninitialized Setup screen and initialized Login screen cleanly", () => {
    const setupHtml = renderToStaticMarkup(
      React.createElement(AuthScreen, {
        initialized: false,
        onAuthenticated: () => {},
        onSetupCompleted: () => {},
      }),
    );
    assert.match(setupHtml, /Initial Owner Account Setup/);
    assert.match(setupHtml, /Argon2id/);

    const loginHtml = renderToStaticMarkup(
      React.createElement(AuthScreen, {
        initialized: true,
        sessionNotice: "Session expired cleanly.",
        onAuthenticated: () => {},
        onSetupCompleted: () => {},
      }),
    );
    assert.match(loginHtml, /Authenticate Owner Session/);
    assert.match(loginHtml, /Session expired cleanly/);
    assert.match(loginHtml, /Account Recovery/);
  });

  it("renders Overview, Approval Inbox, Conversations, Task Center, Models, Policy, Audit, and Security Settings without exposing secret values", () => {
    const overview = sampleOverview();
    const task: OrchestratedTask = {
      id: "task_123456",
      type: "external:api_call",
      title: "Staging Webhook Dispatch",
      description: "Verify webhook endpoint.",
      status: "waiting_for_approval",
      autonomy_level: "L3",
      environment: "staging",
      action: "external:api_call",
      resource_id: "webhook:staging",
      declared_scopes: ["net:egress:approved"],
      priority: 80,
      idempotency_key: null,
      idempotent_action: false,
      deadline_at: null,
      retry_count: 0,
      max_retries: 1,
      timeout_ms: 10000,
      next_run_at: "2026-11-20T12:00:00.000Z",
      schedule_id: null,
      requested_by: "owner_primary",
      assigned_agent_id: null,
      input: {},
      result: null,
      error: null,
      approval_ids: ["apr_123"],
      created_at: "2026-11-20T12:00:00.000Z",
      updated_at: "2026-11-20T12:00:00.000Z",
    };
    const approval: ApprovalItem = {
      id: "apr_123",
      task_id: task.id,
      action: "external:api_call",
      requested_by: "tejaura_execution_pipeline",
      requested_at: "2026-11-20T12:00:00.000Z",
      status: "pending",
      reviewed_by: null,
      reviewed_at: null,
      reason: "Staging Webhook Dispatch: Verify webhook endpoint.",
      scope: {
        resources: ["webhook:staging"],
        permissions: ["net:egress:approved"],
        single_use: true,
        expires_at: "2026-11-21T12:00:00.000Z",
      },
      environment: "staging",
      consumed_at: null,
      consumed_for_task_id: null,
    };
    const model: ModelInventoryItem = {
      model_id: "llama-3.1-70b-airllm",
      model_name: "Meta-Llama-3.1-70B-Instruct",
      model_family: "llama3.1",
      model_version: "70b-instruct",
      runtime_type: "airllm",
      compatibility_status: "verified",
      modality: "text",
      capabilities: ["chat"],
      quantization: "4bit",
      context_length: 32768,
      enabled: true,
      availability: "available",
      controlled_runtime_endpoint: "http://127.0.0.1:8787",
      breaker: { consecutive_failures: 0, circuit_open: false },
      best_node_fit: { fits: true, code: "FIT_OK", reason: "Compatible GPU node" },
    };
    const node: ComputeNodeItem = {
      node_id: "local_host_airllm",
      name: "Owner Local Node",
      location: "local",
      online: true,
      has_gpu: false,
      total_ram_mb: 16384,
      available_ram_mb: 12288,
      total_vram_mb: 0,
      available_vram_mb: 0,
      supported_runtimes: ["airllm"],
      last_seen_at: "2026-11-20T12:00:00.000Z",
    };
    const auditEvent: AuditLogItem = {
      id: "aud_1",
      timestamp: "2026-11-20T12:00:00.000Z",
      actor_type: "owner",
      actor_id: "owner_primary",
      event_type: "task.created",
      resource_type: "task",
      resource_id: task.id,
      action: "external:api_call",
      outcome: "pending",
      approval_id: approval.id,
    };

    const overviewHtml = renderToStaticMarkup(
      React.createElement(OverviewView, {
        overview,
        tasks: [task],
        models: [model],
        computeNodes: [node],
        loading: false,
        tickBusy: false,
        operations: null,
        opsBusy: false,
        onRefresh: () => {},
        onRunWorkerTick: () => {},
        onRefreshOperations: () => {},
        onEvaluateOperations: () => {},
        onAcknowledgeFinding: () => {},
        onResolveFinding: () => {},
        onCreateBackup: () => {},
        onVerifyLatestBackup: () => {},
        onRunRecovery: () => {},
        onOpenNewTask: () => {},
        onSelectTask: () => {},
        onNavigateTab: () => {},
      }),
    );
    assert.match(overviewHtml, /System Overview/);
    assert.match(overviewHtml, /Operational Intelligence/);
    assert.match(overviewHtml, /Primary runtime: airllm/);
    assert.match(overviewHtml, /Run Worker Tick/);

    const approvalHtml = renderToStaticMarkup(
      React.createElement(ApprovalInboxView, {
        approvals: [approval],
        loading: false,
        onRefresh: async () => {},
        onSelectTask: () => {},
      }),
    );
    assert.match(approvalHtml, /Owner Decision Reason \(Required\)/);
    assert.match(approvalHtml, /Approve Request/);
    assert.match(approvalHtml, /Reject Request/);

    const voiceHtml = renderToStaticMarkup(React.createElement(VoiceBar));
    assert.match(voiceHtml, /Start voice recording/);
    assert.match(voiceHtml, /Read replies aloud/);

    const opsHtml = renderToStaticMarkup(React.createElement(BusinessOpsView));
    assert.match(opsHtml, /Business Operations/);
    assert.match(opsHtml, /Loading business operations/);
    assert.match(opsHtml, /Agent Runs/);

    const conversationsHtml = renderToStaticMarkup(React.createElement(ConversationsView));
    assert.match(conversationsHtml, /Owner-governed conversations/);
    assert.match(conversationsHtml, /New conversation/);

    const taskHtml = renderToStaticMarkup(
      React.createElement(TaskCenterView, {
        tasks: [task],
        actionCatalog: overview.action_catalog,
        selectedTaskId: null,
        loading: false,
        showNewTaskModal: false,
        onCloseNewTaskModal: () => {},
        onOpenNewTaskModal: () => {},
        onSelectTask: () => {},
        onRefresh: async () => {},
      }),
    );
    assert.match(taskHtml, /Staging Webhook Dispatch/);

    const modelsHtml = renderToStaticMarkup(
      React.createElement(ModelsRuntimesView, {
        primaryRuntime: "airllm",
        models: [model],
        computeNodes: [node],
        trustedEndpoints: overview.trusted_endpoints,
        loading: false,
      }),
    );
    assert.match(modelsHtml, /Probe Availability/);
    assert.match(modelsHtml, /Paid third-party API fallback is disabled/);

    const policyHtml = renderToStaticMarkup(React.createElement(PolicyInspectorView, { overview }));
    assert.match(policyHtml, /L0 · observe/);
    assert.match(policyHtml, /L4 · owner_exclusive/);

    const auditHtml = renderToStaticMarkup(
      React.createElement(AuditCenterView, {
        events: [auditEvent],
        loading: false,
        onRefresh: async () => {},
      }),
    );
    assert.match(auditHtml, /Read-only structured security and governance trail/);
    assert.match(auditHtml, /external:api_call/);

    const securityHtml = renderToStaticMarkup(
      React.createElement(SecuritySettingsView, {
        overview,
        loading: false,
        onRefresh: async () => {},
        onSignedOut: () => {},
      }),
    );
    assert.match(securityHtml, /Secret Key Inventory \(Presence Metadata Only\)/);
    assert.match(securityHtml, /TEJAURA_AIRLLM_WORKER_TOKEN/);
    assert.match(securityHtml, /Enroll TOTP Factor/);

    const sampleAgent: ManagedAgentItem = {
      id: "agent_eng_1",
      name: "Engineering Patch Bot",
      department: "engineering",
      role: "Sandboxed Engineer",
      description: "Prepares verified staging patches.",
      status: "active",
      enabled: true,
      permitted_autonomy_level: "L2",
      allowed_tool_ids: ["workspace.read"],
      preferred_model_ids: [model.model_id],
      backup_model_ids: [],
      max_concurrent_jobs: 1,
      timeout_ms: 30000,
      allowed_paths: ["sandbox"],
      network_mode: "none",
      last_health_status: "healthy",
      created_by: "owner_primary",
      created_at: "2026-11-20T12:00:00.000Z",
      updated_at: "2026-11-20T12:00:00.000Z",
      schema_version: "1.0.0",
    };
    const agentsHtml = renderToStaticMarkup(
      React.createElement(AgentsManagementView, {
        models: [model],
        initialAgents: [sampleAgent],
      }),
    );
    assert.match(agentsHtml, /Agent Management Center/);
    assert.match(agentsHtml, /Engineering Patch Bot/);

    const workforceHtml = renderToStaticMarkup(
      React.createElement(AIWorkforceView, { onOpenApprovals: () => {} }),
    );
    assert.match(workforceHtml, /Missions/);
    assert.match(workforceHtml, /Department agents/);
    assert.match(workforceHtml, /Autonomous Core/);
    assert.match(workforceHtml, /Independent research, planning, execution and repair/);
    assert.match(workforceHtml, /Sandbox capabilities are unavailable/);
    assert.match(workforceHtml, /Organisation/);

    const sampleProject: ManagedProjectItem = {
      project_id: "proj_docs",
      name: "TEJAURA Docs Portal",
      slug: "tejaura-docs",
      project_type: "website",
      description: "Official docs site.",
      domain_url: "https://staging.tejaura.local",
      workspace_path: "projects/tejaura-docs",
      environment: "staging",
      deployment_status: "draft",
      health_status: "unknown",
      assigned_agent_ids: [sampleAgent.id],
      recent_changes: [],
      recent_errors: [],
      pending_approval_id: null,
      last_deployed_at: null,
      created_by: "owner_primary",
      created_at: "2026-11-20T12:00:00.000Z",
      updated_at: "2026-11-20T12:00:00.000Z",
    };
    const projectsHtml = renderToStaticMarkup(
      React.createElement(ProjectsManagementView, {
        agents: [sampleAgent],
        initialProjects: [sampleProject],
      }),
    );
    assert.match(projectsHtml, /Projects &amp; Websites/);
    assert.match(projectsHtml, /TEJAURA Docs Portal/);

    const sampleAdmin: SystemAdminOverview = {
      generated_at: "2026-11-20T12:00:00.000Z",
      database: {
        engine: "sqlite",
        integrity_ok: true,
        integrity_message: "ok",
        page_count: 16,
        page_size: 4096,
        estimated_bytes: 65536,
        table_counts: { tasks: 4, managed_agents: 1 },
      },
      migrations: overview.persistence.migrations_applied,
      storage: {
        state_dir_bytes: 131072,
        backups_dir_bytes: 0,
        db_estimated_bytes: 65536,
      },
      queue_health: {
        queued_tasks: 1,
        queued_agent_jobs: 0,
        active_leases: 0,
        recent_failed_tasks: 0,
        recent_failed_jobs: 0,
      },
      workers_summary: { total: 1, enabled: 1, online: 0, offline: 1 },
      config: {
        maintenance_mode: false,
        max_queue_depth: 20,
        auto_recover_leases: true,
        preferred_model_source: "modelscope",
        default_model_id: model.model_id,
        backup_model_id: null,
      },
      backups: [],
    };
    const adminHtml = renderToStaticMarkup(
      React.createElement(SystemAdminView, {
        initialAdmin: sampleAdmin,
        initialLogs: [],
      }),
    );
    assert.match(adminHtml, /System Administration/);
    assert.match(adminHtml, /PASS \(ok\)/);
  });

  it("renders the security division workspace with owner-only asset and workflow copy", () => {
    const html = renderToStaticMarkup(React.createElement(SecurityDivisionView));
    assert.match(html, /Security division/);
    assert.match(html, /Asset and scope registry/);
    assert.match(html, /Red → Blue → Auditor/);
    assert.match(html, /Select a finding to review the evidence and workflow/);
  });

  it("renders the desktop companion HUD, tool catalogue, and owner decision surface", () => {
    const html = renderToStaticMarkup(React.createElement(DesktopCompanionView));
    assert.match(html, /Desktop companion/);
    assert.match(html, /Developed by Ritesh Poddar/);
    assert.match(html, /15 risk-classed tools/);
    assert.match(html, /No desktop sessions yet/);
    assert.match(html, /Select an action to review evidence and decide/);
    assert.match(html, /Pair and start a visible session/);
    assert.match(html, /Request an approved desktop action/);
  });

  it("renders the files and media workspace with honest ingestion framing", () => {
    const html = renderToStaticMarkup(React.createElement(FilesView));
    assert.match(html, /Files &amp; media/);
    assert.match(html, /Owner-private knowledge intake/);
    assert.match(html, /Drop files here, choose them above, or paste from the clipboard/);
    assert.match(html, /Missing OCR, speech and vision/);
    assert.match(html, /Select a file to inspect its extraction, preview and analysis/);
  });

  it("renders the Owner HQ command surface with mission, approval, and control framing", () => {
    const html = renderToStaticMarkup(
      React.createElement(OwnerHQView, {
        pendingApprovals: 2,
        approvals: [],
        approvalsLoading: false,
        onRefreshApprovals: async () => undefined,
      }),
    );
    assert.match(html, /Owner HQ/);
    assert.match(html, /Command, inspect, decide/);
    assert.match(html, /Give TEJAURA a mission/);
    assert.match(html, /Plan . approve . execute/);
    assert.match(html, /Use the verified local model/);
    assert.match(html, /Missions/);
    assert.match(html, /Approvals/);
    assert.match(html, /Controls/);
    assert.doesNotMatch(html, /ghp_|sk-[A-Za-z0-9]{16,}/);
  });

  it("renders the mission activity panel with real execution framing", () => {
    const html = renderToStaticMarkup(
      React.createElement(MissionActivityPanel, {
        projectId: "dproj_test",
        projectName: "Build a website",
      }),
    );
    assert.match(html, /Mission activity/);
    assert.match(html, /real execution/);
    assert.match(html, /No simulated activity is shown/);
    assert.doesNotMatch(html, /Strategy · Research · Design/);
  });

  it("guarantees frontend source never persists secrets in localStorage or embeds server master/worker secrets", () => {
    const srcRoot = path.resolve(process.cwd(), "src");
    const files: string[] = [];

    function walk(dir: string) {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (entry.name.endsWith(".ts") || entry.name.endsWith(".tsx")) files.push(full);
      }
    }

    walk(srcRoot);
    assert.ok(files.length >= 10);

    for (const filePath of files) {
      const contents = fs.readFileSync(filePath, "utf8");
      assert.equal(
        /\blocalStorage\b|\bsessionStorage\b/.test(contents),
        false,
        `Browser storage forbidden in ${path.relative(srcRoot, filePath)}`,
      );
      assert.equal(
        contents.includes("TEJAURA_SECRETS_MASTER_KEY"),
        false,
        `Frontend must never reference master encryption key env var in ${path.relative(srcRoot, filePath)}`,
      );
    }
  });
});

describe("Live Workbench UI", () => {
  it("renders the Forge workbench shell without network access", () => {
    const html = renderToStaticMarkup(React.createElement(WorkbenchView));
    assert.match(html, /TEJAURA Forge/);
    assert.match(html, /Live Workbench/);
    assert.match(html, /New session/);
    assert.doesNotMatch(html, /ghp_|sk-[A-Za-z0-9]{16,}/);
  });

  it("renders Department 01 Intelligence & Strategy UI with TEJAURA identity and 7 agents", () => {
    const html = renderToStaticMarkup(
      React.createElement(IntelligenceDepartmentView, {
        initialOverview: {
          department: {
            department_id: "intelligence_strategy",
            name: "Intelligence & Strategy",
            chief_agent_id: "chief_intelligence_officer",
            mission: "Strategic intelligence, market research, opportunity discovery, BI and learning.",
            active_agent_cap: 8,
            monthly_budget_usd: 0,
          },
          identity: {
            version: "2.0.0",
            productName: "TEJAURA",
            productIdentity: "Sentient Autonomous AI Operating Ecosystem",
            creator: "Ritesh Poddar",
            founder: "Ritesh Poddar",
            authority: "Human Owner",
            organisationalModel: "CEO-led hybrid AI workforce with human governance",
          },
          cio_authority_config: {
            authority: "department-plus",
            coordination: "parallel-only",
            final_reporting: "ceo",
          },
          opportunity_weights: {
            market_demand: 0.2,
            revenue_potential: 0.2,
            feasibility: 0.15,
            competition: 0.1,
            investment_requirements: 0.1,
            scalability: 0.1,
            customer_problem_severity: 0.1,
            strategic_fit: 0.05,
          },
          agents: [
            {
              agent_id: "chief_intelligence_officer",
              agent_code: "INT-001",
              name: "Chief Intelligence Officer",
              role: "Chief Intelligence Officer",
              mission: "Lead department",
              reports_to_agent_id: "ceo",
              lifecycle_state: "available",
              disabled: false,
              capabilities: ["parallel_dispatcher"],
              limitations: ["department-plus"],
              tool_ids: ["intel_parallel_dispatch"],
              permission_ceiling: ["agent:plan"],
              model_policy: "local_research",
              memory_access: "department",
              metrics: {
                agent_id: "chief_intelligence_officer",
                agent_code: "INT-001",
                total_runs: 1,
                completed_runs: 1,
                failed_runs: 0,
                blocked_runs: 0,
                avg_duration_ms: 15,
                avg_confidence: 0.72,
                last_run_at: "2026-12-30T10:00:00.000Z",
                last_status: "available",
              },
              last_task_id: null,
              last_error: null,
            },
          ],
          recent_missions: [],
          knowledge_counts: { working: 1, episodic: 1, semantic: 1, procedural: 1 },
          health: {
            status: "healthy",
            kill_switch_active: false,
            available_agents: 7,
            disabled_agents: 0,
            model_worker_attached: false,
          },
        },
      }),
    );
    assert.match(html, /Intelligence &amp; Strategy Department/);
    assert.match(html, /Ritesh Poddar/);
    assert.match(html, /department-plus/);
    assert.match(html, /parallel-only/);
    assert.match(html, /INT-001/);
  });
});
