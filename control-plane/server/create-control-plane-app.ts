import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import express, { type Express, type NextFunction, type Request, type Response } from "express";

import type {
  Agent,
  AutonomyLevel,
  ExecutionEnvironment,
  TaskStatus,
} from "../../contracts/types/index.ts";
import {
  EncryptedFileIdentityStoreBackend,
  TejauraAuthService,
  type AuthRequestContext,
  type AuthenticatedSessionContext,
  type IdentityStoreBackend,
} from "../../core/auth/index.ts";
import {
  AuditLogger,
  InMemoryAuditStorage,
  JsonlAuditStorage,
  type AuditStorage,
} from "../../core/audit/index.ts";
import systemConfigDefault from "../../core/configuration/system.json" with { type: "json" };
import { McpRegistry } from "../mcp/index.ts";
import { InstinctService, INSTINCT_REVIEW_STATUSES, INSTINCT_SCOPES } from "../instincts/index.ts";
import { VoiceService } from "../voice/index.ts";
import { OperationalKillSwitch } from "../../core/operations/index.ts";
import { POLICY_ACTION_CATALOG } from "../../core/policy/index.ts";
import {
  ROLE_PERMISSIONS,
  authorizeRbac,
  principalToPolicyActor,
  principalToTrustedReviewerContext,
  type RbacPrincipal,
} from "../../core/rbac/index.ts";
import {
  EnvSecretProvider,
  FileEncryptedVaultBackend,
  SecretsManager,
  type EncryptedVaultBackend,
} from "../../core/secrets/index.ts";
import securityConfigDefault from "../../core/security/security-config.example.json" with { type: "json" };
import { validateSecurityConfig, type SecurityConfig } from "../../core/security/index.ts";
import { HardwareManager, type ComputeNode } from "../../intelligence/hardware/index.ts";
import { ModelLifecycleManager } from "../../intelligence/lifecycle/index.ts";
import localModelsDefault from "../../intelligence/model-registry/local-models.json" with { type: "json" };
import {
  LocalModelRegistry,
  type LocalModelRegistryDocument,
} from "../../intelligence/model-registry/local-model-registry.ts";
import { resolveModelPolicyReadiness } from "../../intelligence/model-registry/model-policy-resolver.ts";
import { ModelRouter } from "../../intelligence/router/index.ts";
import {
  PRIMARY_LOCAL_RUNTIME,
  RuntimeManager,
  type TrustedRuntimeEndpoint,
} from "../../intelligence/runtime/index.ts";
import {
  LATEST_MIGRATION_VERSION,
  SqliteOrchestrationStore,
  type OrchestrationStore,
  type ScheduleTaskTemplate,
} from "../db/index.ts";
import {
  AgentExecutionEngine,
  ContainerSandboxAdapter,
  MockSandboxAdapter,
} from "../../execution/index.ts";
import {
  AgentSandboxExecutor,
  AirLlmModelWorker,
  OllamaModelWorker,
  AgentInteropService,
  DelegationEngine,
  DelegationMessageExecutor,
  SqliteAgentMessageStore,
  SqliteDelegationStore,
  ToolSelector,
  toDepartmentAgentDefinitions,
  type DelegationSkillExecutor,
  type DelegationStore,
  type ModelWorkerClient,
  type RepositoryContextBuilder,
} from "../../agents/index.ts";
import { ManagementService } from "../management/index.ts";
import {
  ConversationService,
  SqliteConversationStore,
  type ConversationStore,
} from "../conversations/index.ts";
import { buildRepositoryContextPackage, ContextService } from "../context/index.ts";
import type { ContextMemoryAccess } from "../context/index.ts";
import { PersonalizationService, SqlitePersonalizationStore } from "../personalization/index.ts";
import { BusinessService, SqliteBusinessStore } from "../business/index.ts";
import {
  CeoOrchestrator,
  MissionCompiler,
  MissionRuntime,
  SqliteMissionStore,
} from "../missions/index.ts";
import { ProviderIntelligence } from "../../intelligence/providers/index.ts";
import {
  EmbeddingService,
  OpenAiCompatibleEmbeddingProvider,
} from "../../intelligence/memory/embedding-service.ts";
import {
  PROJECT_STATUSES,
  ProjectService,
  SqliteProjectStore,
  type ProjectRecord,
  type ProjectStore,
} from "../projects/index.ts";
import { registerM2Routes } from "./m2-routes.ts";
import { registerM3Routes } from "./m3-routes.ts";
import { registerBusinessRoutes } from "./business-routes.ts";
import { BillingService, SqliteBillingStore } from "../billing/index.ts";
import { registerBillingRoutes } from "./billing-routes.ts";
import { RevenueService, SqliteRevenueStore } from "../revenue/index.ts";
import { registerRevenueRoutes } from "./revenue-routes.ts";
import { AssuranceService } from "../assurance/index.ts";
import { registerAssuranceRoutes } from "./assurance-routes.ts";
import { registerBusinessOpsRoutes } from "./business-ops-routes.ts";
import { registerOperationsIntelligenceRoutes } from "./operations-intelligence-routes.ts";
import { registerAgentInteropRoutes } from "./agent-interop-routes.ts";
import { registerDomainRoutes } from "./domain-routes.ts";
import { registerPhoneRoutes } from "./phone-routes.ts";
import { registerDesktopRoutes } from "./desktop-routes.ts";
import { registerWorkforceRoutes } from "./workforce-routes.ts";
import { registerOrganisationRoutes } from "./organisation-routes.ts";
import { registerIntelligenceDepartmentRoutes } from "./intelligence-department-routes.ts";
import { registerStudioRoutes } from "../studio/studio-routes.ts";
import {
  createIntelligenceDepartmentToolExecutors,
  IntelligenceDepartmentService,
  seedIntelligenceDepartmentTools,
  SqliteIntelligenceDepartmentStore,
} from "../intelligence-department/index.ts";
import { registerSecurityDivisionRoutes } from "./security-division-routes.ts";
import { registerEvolutionRoutes } from "./evolution-routes.ts";
import { registerMcpRoutes } from "./mcp-routes.ts";
import { registerVoiceRoutes } from "./voice-routes.ts";
import {
  createLocalMalwareScanner,
  createLocalOcrRunner,
  createLocalVideoTools,
  FileIngestionService,
  localVoiceWorkerConfigured,
  SqliteFileStore,
} from "../files/index.ts";
import { registerFileRoutes } from "./file-routes.ts";
import {
  GEMINI_MAX_INLINE_BYTES,
  generateGeminiFileAnalysis,
  getGeminiStatus,
  isGeminiConfigured,
  streamGeminiInteraction,
} from "../gemini/index.ts";
import { registerPersonalizationRoutes } from "./personalization-routes.ts";
import { registerEccRoutes } from "./ecc-routes.ts";
import { EccService } from "../ecc/index.ts";
import { SelfKnowledgeService, SqliteSelfKnowledgeStore } from "../self-knowledge/index.ts";
import { registerSelfKnowledgeRoutes } from "./self-knowledge-routes.ts";
import { registerWorkbenchRoutes } from "./workbench-routes.ts";
import { registerAutonomousCoreRoutes } from "./autonomous-core-routes.ts";
import { WorkbenchService } from "../workbench/index.ts";
import { registerWebhookRoutes } from "./webhook-routes.ts";
import {
  DailyBriefService,
  DeploymentReadinessService,
  ExecutionTraceService,
  HealthService,
  MetricService,
  OperationalBackupService,
  OperationalIntelligenceService,
  OperationalSnapshotBuilder,
  RecoveryService,
  SqliteDailyBriefStore,
  SqliteExecutionTraceStore,
  SqliteHealthStore,
  SqliteMetricStore,
  SqliteOperationalBackupStore,
  SqliteOperationalFindingStore,
  SqliteRecoveryStore,
} from "../operations/index.ts";
import {
  AutonomousCoreService,
  SearxngSearchProvider,
  SqliteAutonomousCoreStore,
  WikipediaSearchProvider,
  type AutonomousSearchProvider,
} from "../autonomous-core/index.ts";
import { HttpEgressFetcher, ResearchService, SqliteResearchStore } from "../research/index.ts";
import {
  InstagramPublisher,
  PublishingService,
  SqlitePublishingStore,
  XPublisher,
  YouTubePublisher,
} from "../publishing/index.ts";
import { SqliteSupportStore, SupportService } from "../support/index.ts";
import { SkillService, SqliteSkillStore } from "../skills/index.ts";
import { SqliteTriggerStore, TriggerService } from "../triggers/index.ts";
import {
  ImprovementDetectorService,
  ImprovementService,
  SqliteImprovementSignalReader,
  SqliteImprovementStore,
} from "../improvement/index.ts";
import {
  ContainerSandboxExperimentAdapter,
  EvolutionAnalysisService,
  EvolutionCapabilityService,
  EvolutionExperimentService,
  EvolutionIntegrationService,
  EvolutionSenseService,
  SqliteEvolutionStore,
  createEvolutionMonitorTriggerHandler,
} from "../evolution/index.ts";
import { ConnectorService, SqliteConnectorStore } from "../connectors/index.ts";
import {
  ComputerUseService,
  type ComputerUseAdapter,
  LocalDisplayComputerUseAdapter,
  MockComputerUseAdapter,
  SqliteComputerUseStore,
  UnavailableComputerUseAdapter,
} from "../computer-use/index.ts";
import {
  SecurityScopeService,
  SqliteSecurityScopeStore,
  UnavailableSecurityScanner,
  type SecurityScanner,
} from "../security-testing/index.ts";
import {
  HumanTriggeredBuilderClient,
  SelfBuildService,
  SqliteSelfBuildStore,
  type BuilderClient,
} from "../self-build/index.ts";
import {
  ConnectionService,
  SqliteConnectionStore,
  type HealthProber,
} from "../connections/index.ts";
import { DeviceService, SqliteDeviceStore } from "../devices/index.ts";
import { PhoneAgentService, SqlitePhoneStore } from "../phone/index.ts";
import { DesktopCompanionService, SqliteDesktopStore } from "../desktop/index.ts";
import {
  SecurityDivisionService,
  SqliteSecurityDivisionStore,
} from "../security-division/index.ts";
import {
  SqliteWorkforceStore,
  WorkforceAssignmentService,
  WorkforceDepartmentService,
  WorkforceEmployeeService,
  WorkforceReviewService,
} from "../workforce/index.ts";
import {
  buildCeoModelAnalyzer,
  CeoRoutingService,
  OrganisationExecutionService,
  OrganisationService,
  OrganisationWorkforceService,
  SqliteOrganisationStore,
} from "../organisation/index.ts";
import { SettingsService, SqliteSettingsStore } from "../settings/index.ts";
import {
  createDomainPackExecutors,
  DomainPackService,
  DomainPackToolRuntime,
  SqliteDomainPackStore,
} from "../domains/index.ts";
import { OperatingModeService, SqliteOperatingModeStore } from "../modes/index.ts";
import { DecisionService, SqliteDecisionStore } from "../decisions/index.ts";
import { StudyModeService } from "../study-mode/index.ts";
import { ReactAgentLoop, RouterAgentBrain, SqliteAgentLoopStore } from "../agent-loop/index.ts";
import {
  SqliteToolStore,
  ToolGateway,
  createBuiltinExecutors,
  createDepartmentToolExecutors,
  seedBuiltinTools,
  seedDepartmentTools,
} from "../tools/index.ts";
import { TaskOrchestrator, type ExternalTaskActionHandler } from "../orchestrator/index.ts";

function envPositiveInt(name: string, fallback: number): number {
  const raw = process.env[name];
  if (typeof raw !== "string" || raw.trim().length === 0) return fallback;
  const value = Number(raw);
  return Number.isFinite(value) && value > 0 ? Math.round(value) : fallback;
}

export interface ControlPlaneServerOptions {
  stateDir?: string;
  dbPath?: string;
  masterKeyMaterial?: Buffer | string;
  securityConfig?: SecurityConfig;
  systemConfig?: unknown;
  environment?: AuthRequestContext["environment"];
  store?: OrchestrationStore;
  conversationStore?: ConversationStore;
  projectStore?: ProjectStore;
  identityStore?: IdentityStoreBackend;
  vaultBackend?: EncryptedVaultBackend;
  auditStorage?: AuditStorage;
  auditLogPath?: string;
  registry?: LocalModelRegistry;
  hardware?: HardwareManager;
  runtime?: RuntimeManager;
  trustedEndpoints?: TrustedRuntimeEndpoint[];
  maxConcurrentRunning?: number;
  leaseDurationMs?: number;
  externalHandlers?: Record<string, ExternalTaskActionHandler>;
  rateLimitMaxRequestsPerMinute?: number;
  computerUseAdapter?: ComputerUseAdapter;
  securityScanner?: SecurityScanner;
  selfBuildBuilder?: BuilderClient;
  selfBuildAllowExternalBuilder?: boolean;
  selfBuildDailyLimit?: number;
  selfBuildMaxBudgetUsd?: number;
  connectionHealthProber?: HealthProber;
  clock?: () => Date;
  sandboxProvider?: string;
  sandboxDockerCommand?: string[];
  sandboxImage?: string;
  sandboxRoot?: string;
  allowSimulatedSandbox?: boolean;
  maxConcurrentDelegationTasks?: number;
  maxTotalDelegationTasksPerProject?: number;
  missionRuntimeIntervalMs?: number;
  missionMaxTasksPerTick?: number;
  maxConcurrentMissions?: number;
  liveTest?: boolean;
  disableLoginGate?: boolean;
}

export interface ControlPlaneShutdownReport {
  mission_runtime_drained: boolean;
  mission_runtime_timed_out: boolean;
  execution: import("../../execution/execution-types.ts").AgentExecutionShutdownReport;
  delegation: import("../../agents/delegation-types.ts").DelegationShutdownReport;
  errors: string[];
}

export interface ControlPlaneAppBundle {
  app: Express;
  liveTest: boolean;
  allowSimulatedSandbox: boolean;
  store: OrchestrationStore;
  auth: TejauraAuthService;
  secretsManager: SecretsManager;
  auditLogger: AuditLogger;
  registry: LocalModelRegistry;
  hardware: HardwareManager;
  runtime: RuntimeManager;
  lifecycle: ModelLifecycleManager;
  router: ModelRouter;
  orchestrator: TaskOrchestrator;
  executionEngine: AgentExecutionEngine;
  delegationStore: DelegationStore;
  delegationEngine: DelegationEngine;
  agentMessageStore: SqliteAgentMessageStore;
  agentInterop: AgentInteropService;
  sandboxAdapter: ContainerSandboxAdapter;
  modelWorker: ModelWorkerClient | null;
  management: ManagementService;
  conversationStore: ConversationStore;
  conversationService: ConversationService;
  missionStore: SqliteMissionStore;
  projectStore: ProjectStore;
  projectService: ProjectService;
  businessStore: SqliteBusinessStore;
  businessService: BusinessService;
  revenue: RevenueService;
  assurance: AssuranceService;
  metrics: MetricService;
  health: HealthService;
  dailyBriefs: DailyBriefService;
  traces: ExecutionTraceService;
  intelligence: OperationalIntelligenceService;
  snapshots: OperationalSnapshotBuilder;
  backups: OperationalBackupService;
  readiness: DeploymentReadinessService;
  recovery: RecoveryService;
  research: ResearchService;
  publishing: PublishingService;
  support: SupportService;
  skills: SkillService;
  triggers: TriggerService;
  improvement: ImprovementService;
  improvementDetector: ImprovementDetectorService;
  evolution: EvolutionSenseService;
  evolutionAnalysis: EvolutionAnalysisService;
  evolutionExperiments: EvolutionExperimentService;
  evolutionIntegration: EvolutionIntegrationService;
  evolutionCapabilities: EvolutionCapabilityService;
  connectors: ConnectorService;
  computerUse: ComputerUseService;
  securityScope: SecurityScopeService;
  selfBuild: SelfBuildService;
  connections: ConnectionService;
  devices: DeviceService;
  workforceStore: SqliteWorkforceStore;
  workforceEmployees: WorkforceEmployeeService;
  workforceAssignments: WorkforceAssignmentService;
  workforceReviews: WorkforceReviewService;
  workforceDepartments: WorkforceDepartmentService;
  organisationStore: SqliteOrganisationStore;
  organisation: OrganisationService;
  organisationExecution: OrganisationExecutionService;
  organisationWorkforce: OrganisationWorkforceService;
  ceoRouting: CeoRoutingService;
  intelligenceDepartmentStore: SqliteIntelligenceDepartmentStore;
  intelligenceDepartment: IntelligenceDepartmentService;
  securityDivisionStore: SqliteSecurityDivisionStore;
  securityDivision: SecurityDivisionService;
  desktopStore: SqliteDesktopStore;
  desktop: DesktopCompanionService;
  settings: SettingsService;
  studyMode: StudyModeService;
  agentLoop: ReactAgentLoop;
  agentStore: SqliteAgentLoopStore;
  toolGateway: ToolGateway;
  mcpRegistry: McpRegistry;
  voice: VoiceService;
  fileStore: SqliteFileStore;
  fileIngestion: FileIngestionService;
  killSwitch: OperationalKillSwitch;
  contextService: ContextService;
  instinctService: InstinctService;
  selfKnowledgeStore: SqliteSelfKnowledgeStore;
  selfKnowledge: SelfKnowledgeService;
  ecc: EccService;
  workbench: WorkbenchService;
  personalizationStore: SqlitePersonalizationStore;
  personalization: PersonalizationService;
  toolSelector: ToolSelector;
  missionCompiler: MissionCompiler;
  ceoOrchestrator: CeoOrchestrator;
  missionRuntime: MissionRuntime;
  autonomousCore: AutonomousCoreService;
  autonomousCoreStore: SqliteAutonomousCoreStore;
  providerIntelligence: ProviderIntelligence;
  close: () => void;
  shutdown: (options?: {
    drainTimeoutMs?: number;
    abortAfterMs?: number;
  }) => Promise<ControlPlaneShutdownReport>;
}

interface AuthedRequest extends Request {
  tejauraSession?: AuthenticatedSessionContext;
  tejauraCorrelationId?: string;
}

const DEFAULT_STATE_DIR = ".tejaura-state";
const VALID_TASK_STATUSES = new Set<TaskStatus>([
  "queued",
  "running",
  "waiting_for_approval",
  "succeeded",
  "failed",
  "cancelled",
]);
const VALID_ENVIRONMENTS = new Set<ExecutionEnvironment>([
  "sandbox",
  "local",
  "staging",
  "production",
]);
const VALID_AUTONOMY = new Set<AutonomyLevel>(["L0", "L1", "L2", "L3", "L4"]);

const DEFAULT_WORKER_SERVICE_PRINCIPAL: RbacPrincipal = {
  actor_id: "airllm_worker_client",
  actor_type: "system",
  role: "worker_service",
  authenticated: true,
  auth_source: "tejaura-worker-runtime",
};

const PROVIDER_SECRET_PRINCIPAL: RbacPrincipal = {
  actor_id: "provider_runtime",
  actor_type: "system",
  role: "owner",
  authenticated: true,
  auth_source: "tejaura-provider-runtime",
};

function resolveMasterKeyMaterial(
  explicitKey: Buffer | string | undefined,
  stateDir: string,
  envMode: AuthRequestContext["environment"],
): Buffer | string {
  if (explicitKey) {
    return explicitKey;
  }

  const fromEnv = process.env.TEJAURA_SECRETS_MASTER_KEY;
  if (typeof fromEnv === "string" && fromEnv.trim().length >= 16) {
    return fromEnv.trim();
  }

  if (envMode === "production") {
    throw new Error(
      "TEJAURA_SECRETS_MASTER_KEY environment variable (at least 16 chars) is required in production.",
    );
  }

  const resolvedState = path.resolve(stateDir);
  fs.mkdirSync(resolvedState, { recursive: true, mode: 0o700 });
  const keyFile = path.join(resolvedState, "dev-master.key");
  const identityFile = path.join(resolvedState, "identity.enc.json");
  if (fs.existsSync(keyFile)) {
    const existing = fs.readFileSync(keyFile, "utf8").trim();
    if (existing.length >= 32) {
      return existing;
    }
    throw new Error(
      `Existing ${keyFile} is invalid. Refusing to overwrite it because that would make the encrypted identity store unrecoverable. Restore the matching key or move the state directory aside.`,
    );
  }
  if (fs.existsSync(identityFile)) {
    throw new Error(
      `Identity store exists at ${identityFile} but ${keyFile} is missing. Restore the matching dev master key or move the state directory aside before starting.`,
    );
  }
  const generated = crypto.randomBytes(32).toString("hex");
  fs.writeFileSync(keyFile, `${generated}\n`, {
    encoding: "utf8",
    mode: 0o600,
  });
  fs.chmodSync(keyFile, 0o600);
  return generated;
}

function buildDefaultComputeNodes(): ComputeNode[] {
  return [
    {
      node_id: "local_host_airllm",
      name: "Owner Local / Remote AirLLM Compute Node",
      location: "local",
      online: true,
      has_gpu: false,
      total_ram_mb: 16384,
      available_ram_mb: 12288,
      total_vram_mb: 0,
      available_vram_mb: 0,
      total_storage_mb: 102400,
      available_storage_mb: 65536,
      supported_runtimes: ["airllm", "ollama", "llama_cpp"],
      installed_model_ids: [],
      last_seen_at: new Date().toISOString(),
    },
  ];
}

function getDefaultTrustedEndpoints(): TrustedRuntimeEndpoint[] {
  const endpoints: TrustedRuntimeEndpoint[] = [];
  const airllmUrl = process.env.TEJAURA_AIRLLM_WORKER_URL;
  if (typeof airllmUrl === "string" && airllmUrl.trim().length > 0) {
    endpoints.push({
      endpoint_id: "airllm_primary_worker",
      runtime_type: "airllm",
      base_url: airllmUrl.trim(),
      node_id: "local_host_airllm",
      enabled: true,
      requires_auth: true,
      auth_token_env_var: "TEJAURA_AIRLLM_WORKER_TOKEN",
    });
  }
  const ollamaUrl = process.env.TEJAURA_OLLAMA_URL;
  if (typeof ollamaUrl === "string" && ollamaUrl.trim().length > 0) {
    endpoints.push({
      endpoint_id: "ollama_local",
      runtime_type: "ollama",
      base_url: ollamaUrl.trim(),
      node_id: "local_host_ollama",
      enabled: true,
      requires_auth: false,
    });
  }
  return endpoints;
}

function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) {
    return `[${value.map((entry) => stableStringify(entry)).join(",")}]`;
  }
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record).sort();
  return `{${keys
    .map((key) => `${JSON.stringify(key)}:${stableStringify(record[key])}`)
    .join(",")}}`;
}

function sha256Hex(value: string): string {
  return crypto.createHash("sha256").update(value, "utf8").digest("hex");
}

function parseIfMatchVersion(header: string | undefined): number | null {
  if (typeof header !== "string" || header.trim().length === 0) return null;
  const raw = header.trim().replace(/^W\//, "").replace(/^"|"$/g, "");
  const versionPart = raw.includes(":") ? raw.slice(raw.lastIndexOf(":") + 1) : raw;
  const version = Number(versionPart);
  return Number.isInteger(version) && version >= 1 ? version : null;
}

function formatEtag(resourceId: string, version: number): string {
  return `"${resourceId}:${version}"`;
}

function parseIdempotencyResponse(responseJson: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(responseJson);
    return isPlainObject(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function sanitizeString(value: unknown, minLen: number, maxLen: number): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (trimmed.length < minLen || trimmed.length > maxLen) return null;
  return trimmed;
}

function normalizeHostPort(hostHeader: string | undefined): string {
  return (hostHeader ?? "").trim().toLowerCase();
}

function buildAutonomousSearch(): AutonomousSearchProvider | null {
  if (process.env.TEJAURA_RESEARCH_SEARCH_DISABLED === "1") return null;
  const endpoint = process.env.TEJAURA_SEARXNG_URL?.trim() ?? "";
  if (endpoint) {
    try {
      const host = new URL(endpoint).hostname;
      if (host) {
        return new SearxngSearchProvider({
          endpoint,
          fetcher: new HttpEgressFetcher({ allowedDomains: [host], timeoutMs: 12_000 }),
        });
      }
    } catch {
      // A malformed endpoint falls back to the bounded Wikipedia provider.
    }
  }
  return new WikipediaSearchProvider({
    fetcher: new HttpEgressFetcher({
      allowedDomains: ["en.wikipedia.org"],
      timeoutMs: 12_000,
    }),
  });
}

export function createControlPlaneApp(
  options: ControlPlaneServerOptions = {},
): ControlPlaneAppBundle {
  const stateDir = options.stateDir ?? DEFAULT_STATE_DIR;
  const envMode: AuthRequestContext["environment"] =
    options.environment ?? (process.env.NODE_ENV === "production" ? "production" : "development");
  const liveTest = options.liveTest ?? process.env.TEJAURA_LIVE_TEST === "1";

  const configCheck = validateSecurityConfig(options.securityConfig ?? securityConfigDefault);
  if (!configCheck.valid) {
    throw new Error(
      `Invalid Stage 2B SecurityConfig: ${configCheck.errors.map((e) => e.message).join("; ")}`,
    );
  }
  const securityConfig = configCheck.data;
  const systemConfig = options.systemConfig ?? systemConfigDefault;
  const clock = options.clock ?? (() => new Date());
  const triggerEvents: {
    emit: (eventType: string, payload: Record<string, unknown>) => void;
  } = { emit: () => undefined };
  const emitTriggerEvent = (eventType: string, payload: Record<string, unknown>): void => {
    try {
      triggerEvents.emit(eventType, payload);
    } catch {
      // Event delivery is advisory and must not change the source operation.
    }
  };

  const masterKeyMaterial = resolveMasterKeyMaterial(options.masterKeyMaterial, stateDir, envMode);

  const auditFilePath = options.auditLogPath ?? path.resolve(stateDir, "audit.jsonl");
  const auditStorage: AuditStorage =
    options.auditStorage ??
    new JsonlAuditStorage({
      auditDir: path.dirname(auditFilePath),
      fileName: path.basename(auditFilePath),
    });
  const auditLogger = new AuditLogger({
    storage: auditStorage,
    clock,
  });

  const secretsManager = new SecretsManager({
    masterKeyMaterial,
    envProvider: new EnvSecretProvider(),
    vaultBackend:
      options.vaultBackend ?? new FileEncryptedVaultBackend(stateDir, "secrets.vault.json"),
    auditLogger,
    clock,
  });

  const identityStore: IdentityStoreBackend =
    options.identityStore ??
    new EncryptedFileIdentityStoreBackend({
      stateDir,
      masterKeyMaterial,
      fileName: "identity.enc.json",
    });

  const auth = new TejauraAuthService({
    securityConfig,
    masterKeyMaterial,
    store: identityStore,
    secretsManager,
    auditLogger,
    clock,
  });

  const resolvedDbPath = options.dbPath ?? path.resolve(stateDir, "tejaura-control-plane.db");
  const store: OrchestrationStore =
    options.store ?? new SqliteOrchestrationStore({ dbPath: resolvedDbPath });
  const evolutionStore = new SqliteEvolutionStore({ dbPath: resolvedDbPath });

  const registry =
    options.registry ?? new LocalModelRegistry(localModelsDefault as LocalModelRegistryDocument);
  const hardware = options.hardware ?? new HardwareManager(buildDefaultComputeNodes());
  const trustedEndpoints = options.trustedEndpoints ?? getDefaultTrustedEndpoints();
  const runtime =
    options.runtime ??
    new RuntimeManager({
      trustedEndpoints,
      authTokenResolver: (endpoint) => {
        if (endpoint.runtime_type !== "airllm") {
          return undefined;
        }
        const tokRes = secretsManager.getAirLlmWorkerToken({
          principal: DEFAULT_WORKER_SERVICE_PRINCIPAL,
          correlation_id: `corr_worker_tok_${Date.now()}`,
        });
        return tokRes.ok ? tokRes.value : undefined;
      },
    });
  const lifecycle = new ModelLifecycleManager({
    registry,
    hardware,
    runtime,
  });
  const router = new ModelRouter({
    registry,
    hardware,
    lifecycle,
    runtime,
    performance: ({ modelId, taskType, ownerId }) => {
      if (!taskType || !ownerId) return null;
      const record = evolutionStore.getModelPerformance(ownerId, modelId, taskType);
      if (!record || record.sample_size < 3) return null;
      return {
        score: record.quality_score ?? record.success_rate,
        sample_size: record.sample_size,
      };
    },
  });

  const existingIdentity = identityStore.load();
  const orchestrator = new TaskOrchestrator({
    store,
    designatedOwnerId: existingIdentity.owner?.owner_id ?? "owner_primary",
    systemConfig,
    auditLogger,
    registry,
    hardware,
    lifecycle,
    runtime,
    router,
    maxConcurrentRunning: options.maxConcurrentRunning ?? 2,
    leaseDurationMs: options.leaseDurationMs ?? 60_000,
    externalHandlers: options.externalHandlers,
    onApprovalDecision: (record, input) => {
      emitTriggerEvent("approval.decided", {
        approval_id: record.id,
        decision: input.decision,
        task_id: record.task_id,
        action: record.action,
        status: record.status,
        reviewer_id: input.reviewer.actor_id,
      });
    },
    clock,
  });

  const requestedSandboxProvider =
    options.sandboxProvider ??
    process.env.TEJAURA_SANDBOX_PROVIDER ??
    (envMode === "production" ? "isolated_container_v1" : "mock_sandbox_v1");
  const allowSimulatedSandbox =
    options.allowSimulatedSandbox ?? (!liveTest && envMode !== "production");
  if (liveTest && allowSimulatedSandbox) {
    throw new Error("LIVE_TEST forbids simulated sandbox execution.");
  }
  if (liveTest && requestedSandboxProvider === "mock_sandbox_v1") {
    throw new Error("LIVE_TEST forbids the mock sandbox provider.");
  }
  if (envMode === "production" && requestedSandboxProvider === "mock_sandbox_v1") {
    throw new Error(
      "Production requires TEJAURA_SANDBOX_PROVIDER=isolated_container_v1. The mock sandbox is not production-safe.",
    );
  }
  if (
    envMode === "production" &&
    allowSimulatedSandbox &&
    requestedSandboxProvider !== "isolated_container_v1"
  ) {
    throw new Error(
      "Production requires the isolated_container_v1 sandbox provider; simulated execution is not permitted.",
    );
  }
  const sandboxDockerCommand =
    options.sandboxDockerCommand ??
    (typeof process.env.TEJAURA_CONTAINER_COMMAND === "string" &&
    process.env.TEJAURA_CONTAINER_COMMAND.trim().length > 0
      ? process.env.TEJAURA_CONTAINER_COMMAND.trim().split(/\s+/)
      : ["docker"]);
  const sandboxRoot = options.sandboxRoot ?? path.resolve(stateDir, "sandbox", "executions");
  fs.mkdirSync(sandboxRoot, { recursive: true, mode: 0o700 });
  const mockSandboxAdapter = new MockSandboxAdapter({ router, systemConfig });
  const containerSandboxAdapter = new ContainerSandboxAdapter({
    dockerCommand: sandboxDockerCommand,
    image: options.sandboxImage ?? process.env.TEJAURA_SANDBOX_IMAGE ?? "node:22-alpine",
    sandboxRoot,
    knownSecretValues: [
      process.env.TEJAURA_SECRETS_MASTER_KEY ?? "",
      process.env.TEJAURA_AIRLLM_WORKER_TOKEN ?? "",
    ].filter((value) => value.length >= 8),
    clock,
  });

  const executionEngine = new AgentExecutionEngine({
    store,
    approvals: orchestrator.getApprovalService(),
    auditLogger,
    systemConfig,
    policyConfig: {
      workspaceRoot: process.cwd(),
      allowedRelativePaths: ["sandbox"],
      defaultNetworkMode: "none",
      defaultBrowserMode: "disabled",
    },
    adapters: [mockSandboxAdapter, containerSandboxAdapter],
    defaultSandboxProvider: requestedSandboxProvider,
    clock,
  });
  executionEngine.recoverOnStartup();

  const delegationStore = new SqliteDelegationStore({ dbPath: resolvedDbPath });
  const airllmEndpoint = trustedEndpoints.find(
    (endpoint) => endpoint.runtime_type === "airllm" && endpoint.enabled,
  );
  const ollamaEndpoint = trustedEndpoints.find(
    (endpoint) => endpoint.runtime_type === "ollama" && endpoint.enabled,
  );
  const liveModelName =
    process.env.TEJAURA_LOCAL_MODEL ?? process.env.TEJAURA_LIVE_MODEL ?? "qwen2.5:7b";
  const liveModelAgent: Agent = {
    id: "live_model_executor",
    name: "Live Local Model Executor",
    department: "executive",
    role: "Bounded local model inference",
    description: "Executes local model inference for LIVE_TEST missions.",
    status: "active",
    enabled: true,
    permitted_autonomy_level: "L2",
    allowed_tool_ids: [],
    preferred_model_ids: [liveModelName],
    created_at: clock().toISOString(),
    schema_version: "1.0.0",
  };
  const modelWorker: ModelWorkerClient | null = airllmEndpoint
    ? new AirLlmModelWorker({
        worker_id: "airllm_primary_worker",
        runtime,
        endpoint: airllmEndpoint,
        modelName: "tejaura-reasoning-primary",
        agent: {
          id: "ceo_strategy",
          name: "CEO Strategy Agent",
          department: "executive",
          role: "Chief Executive / Strategy",
          description: "Stage 4.6 model worker caller.",
          status: "active",
          enabled: true,
          permitted_autonomy_level: "L2",
          allowed_tool_ids: ["ceo_planner"],
          preferred_model_ids: ["tejaura-reasoning-primary"],
          created_at: clock().toISOString(),
          schema_version: "1.0.0",
        },
        auditLogger,
        systemConfig,
        correlationId: "corr_stage46_model_worker",
        knownSecretValues: [
          process.env.TEJAURA_SECRETS_MASTER_KEY ?? "",
          process.env.TEJAURA_AIRLLM_WORKER_TOKEN ?? "",
        ].filter((value) => value.length >= 8),
      })
    : ollamaEndpoint
      ? new OllamaModelWorker({
          worker_id: "ollama_live_worker",
          runtime,
          endpoint: ollamaEndpoint,
          modelName: liveModelName,
          agent: liveModelAgent,
          auditLogger,
          systemConfig,
          correlationId: "corr_live_model_worker",
          maxContextLength: 32768,
          knownSecretValues: [
            process.env.TEJAURA_SECRETS_MASTER_KEY ?? "",
            process.env.TEJAURA_AIRLLM_WORKER_TOKEN ?? "",
          ].filter((value) => value.length >= 8),
        })
      : null;
  if (liveTest && !modelWorker) {
    throw new Error("LIVE_TEST requires a trusted Ollama endpoint or an AirLLM worker endpoint.");
  }
  const workspaceRoot = path.resolve(stateDir, "workspace");
  fs.mkdirSync(workspaceRoot, { recursive: true });
  const workbenchProjectsRoot = path.resolve(stateDir, "workbench-projects");
  fs.mkdirSync(workbenchProjectsRoot, { recursive: true });
  const repositoryContextAllowedRoots = [
    workspaceRoot,
    workbenchProjectsRoot,
    ...(process.env.TEJAURA_WORKBENCH_ROOTS ?? "")
      .split(path.delimiter)
      .map((root) => root.trim())
      .filter(Boolean),
  ];
  const repositoryContextBuilder: RepositoryContextBuilder = (request) => {
    const built = buildRepositoryContextPackage(request.root_path, request.objective, {
      allowedRoots: repositoryContextAllowedRoots,
      profile: request.profile,
      maxFiles: request.max_files,
      maxChars: request.max_chars,
    });
    if (!built.ok) return built;
    const pkg = built.package;
    return {
      ok: true,
      context: {
        version: pkg.version,
        profile: pkg.profile,
        objective: pkg.objective,
        root_label: pkg.root_label,
        paths: pkg.paths,
        prompt_text: pkg.prompt_text,
        total_chars: pkg.total_chars,
        files_included: pkg.files_included,
        truncated: pkg.truncated,
        warnings: pkg.warnings,
        injection_flags: pkg.injection_flags,
        evidence: pkg.evidence,
      },
    };
  };
  const sandboxExecutor = new AgentSandboxExecutor({
    executionEngine,
    providerId: requestedSandboxProvider,
    allowSimulatedProvider: allowSimulatedSandbox,
    correlationId: "corr_stage46_engineering",
  });
  let skillServiceRef: SkillService | null = null;
  const delegationSkillExecutor: DelegationSkillExecutor = {
    execute: async (request) =>
      skillServiceRef
        ? skillServiceRef.executeForAgent(request)
        : {
            ok: false,
            code: "SKILL_SERVICE_UNAVAILABLE",
            error: "Skill service is not initialized.",
          },
  };
  const delegationEngine = new DelegationEngine({
    store: delegationStore,
    agentDefinitions: toDepartmentAgentDefinitions(),
    approvals: orchestrator.getApprovalService(),
    auditLogger,
    systemConfig,
    clock,
    modelWorker,
    sandboxExecutor,
    skillExecutor: delegationSkillExecutor,
    repositoryContextBuilder,
    liveTest,
    maxConcurrentTasks: options.maxConcurrentDelegationTasks ?? 2,
    maxTotalTasksPerProject: options.maxTotalDelegationTasksPerProject ?? 40,
    executionJobLookup: (taskId) => {
      const job = executionEngine.listJobs({ taskId, limit: 1 })[0] ?? null;
      return job ? { status: job.status, result: job.result, error: job.error } : null;
    },
  });
  delegationEngine.recoverOnStartup();

  const agentMessageStore = new SqliteAgentMessageStore({ dbPath: resolvedDbPath });
  const agentInterop = new AgentInteropService({
    store: agentMessageStore,
    auditLogger,
    executor: new DelegationMessageExecutor({ engine: delegationEngine }),
    taskLookup: (taskId) => {
      const task = delegationEngine.getTask(taskId);
      return task
        ? {
            task_id: task.task_id,
            project_id: task.project_id,
            agent_id: task.agent_id,
            status: task.status,
          }
        : null;
    },
    projectLookup: (projectId) => {
      const project = delegationEngine.getProject(projectId);
      return project
        ? {
            project_id: project.project_id,
            owner_id: project.owner_id,
            allowed_agent_ids: project.allowed_agent_ids,
          }
        : null;
    },
    approvalService: orchestrator.getApprovalService(),
    delegationOverview: (ownerId, projectId) => ({
      owner_id: ownerId,
      project_id: projectId ?? null,
      tasks: delegationEngine
        .listTasks({ projectId: projectId ?? undefined, limit: 100 })
        .map((task) => ({
          task_id: task.task_id,
          agent_id: task.agent_id,
          action: task.action,
          status: task.status,
          approval_required: task.approval_required,
          approval_id: task.approval_id,
        })),
    }),
    onCancelTask: (taskId, ctx, reason) =>
      delegationEngine.cancelTask(
        taskId,
        { actor: ctx.actor, correlation_id: ctx.correlation_id },
        reason,
      ),
    clock,
  });
  agentInterop.recoverOnStartup();

  const management = new ManagementService({
    store,
    registry,
    hardware,
    runtime,
    auditLogger,
    auditStorage,
    approvalsProvider: () => orchestrator.getApprovalService(),
    systemConfig,
    stateDir,
    clock,
  });
  management.syncFromPersistenceOnStartup();

  const ownsConversationStore = !options.conversationStore;
  const conversationStore =
    options.conversationStore ?? new SqliteConversationStore({ dbPath: resolvedDbPath });
  conversationStore.deleteExpiredApiIdempotencyRecords(clock().toISOString());

  const missionStore = new SqliteMissionStore({ dbPath: resolvedDbPath });
  const ownsProjectStore = !options.projectStore;
  const projectStore = options.projectStore ?? new SqliteProjectStore({ dbPath: resolvedDbPath });
  const projectService = new ProjectService({
    store: projectStore,
    auditLogger,
    clock,
    legacySources: {
      getManagedProject: (projectId) => store.getManagedProject(projectId),
      getDelegationProject: (projectId) => delegationEngine.getProject(projectId),
    },
  });
  const businessStore = new SqliteBusinessStore({ dbPath: resolvedDbPath });
  const businessService = new BusinessService({
    store: businessStore,
    auditLogger,
    clock,
  });
  const billingStore = new SqliteBillingStore({ dbPath: resolvedDbPath });
  const billingService = new BillingService({
    store: billingStore,
    auditLogger,
    clock,
    systemConfig,
  });
  const revenueStore = new SqliteRevenueStore({ dbPath: resolvedDbPath });
  const revenue = new RevenueService({
    store: revenueStore,
    auditLogger,
    clock,
  });
  const assurance = new AssuranceService({
    dbPath: resolvedDbPath,
    auditLogger,
    clock,
  });
  management.setProductionAssuranceGate((input) => assurance.assertApprovedForDeploy(input));
  const embeddingBaseUrl = process.env.TEJAURA_EMBEDDING_BASE_URL?.trim();
  const embeddingModelId = process.env.TEJAURA_EMBEDDING_MODEL?.trim();
  const embeddingSecretResolver = (name: string): string | undefined => {
    const fromEnv = process.env[name];
    if (typeof fromEnv === "string" && fromEnv.trim().length >= 4) {
      return fromEnv.trim();
    }
    const fromVault = secretsManager.getSecret({
      principal: PROVIDER_SECRET_PRINCIPAL,
      key: name,
      correlation_id: `corr_embedding_secret_${Date.now()}`,
    });
    return fromVault.ok ? fromVault.value : undefined;
  };
  const embeddingService = new EmbeddingService({
    remote:
      embeddingBaseUrl && embeddingModelId
        ? new OpenAiCompatibleEmbeddingProvider({
            baseUrl: embeddingBaseUrl,
            modelId: embeddingModelId,
            dimensions: envPositiveInt("TEJAURA_EMBEDDING_DIMENSIONS", 384),
            secretName: process.env.TEJAURA_EMBEDDING_SECRET_NAME?.trim() || null,
            secretResolver: embeddingSecretResolver,
          })
        : undefined,
  });
  const contextService = new ContextService({
    store: missionStore,
    auditLogger,
    clock,
    embeddings: embeddingService,
    workspaceRoot,
  });
  const instinctService = new InstinctService({
    dbPath: resolvedDbPath,
    auditLogger,
    clock,
  });
  orchestrator.bindContextService(contextService);
  const personalizationStore = new SqlitePersonalizationStore({ dbPath: resolvedDbPath });
  const personalization = new PersonalizationService({
    store: personalizationStore,
    contextService,
    auditLogger,
    clock,
  });
  let fileIngestion: FileIngestionService | null = null;
  const conversationService = new ConversationService({
    store: conversationStore,
    router,
    auditLogger,
    systemConfig,
    clock,
    validateAgentId: (agentId) => store.getManagedAgent(agentId) !== null,
    validateProjectId: (projectId) => store.getManagedProject(projectId) !== null,
    contextService,
    businessService,
    personalization,
    fileContextProvider: (input) => {
      if (!fileIngestion) return null;
      return fileIngestion.retrieveContext(
        input as unknown as Parameters<FileIngestionService["retrieveContext"]>[0],
        input.query,
        6,
      );
    },
    attachmentResolver: (input) => {
      if (!fileIngestion) return null;
      const ctx = {
        actor: input.actor,
        owner_id: input.owner_id,
        correlation_id: input.correlation_id,
      };
      const dl = fileIngestion.getDownload(
        ctx as unknown as Parameters<FileIngestionService["getDownload"]>[0],
        input.file_id,
      );
      if (!dl.ok) return null;
      const file = dl.data.file;
      let bytes: Buffer | undefined;
      if (input.include_bytes && file.size_bytes <= GEMINI_MAX_INLINE_BYTES) {
        try {
          bytes = fs.readFileSync(dl.data.absolutePath);
        } catch {
          bytes = undefined;
        }
      }
      const passagesOutcome = fileIngestion.passages(
        ctx as unknown as Parameters<FileIngestionService["passages"]>[0],
        input.file_id,
        "",
        20,
      );
      const extractedText = passagesOutcome.ok
        ? passagesOutcome.data
            .map((p) => p.snippet)
            .join("\n\n")
            .slice(0, 24_000)
        : undefined;
      return {
        file_id: file.file_id,
        original_name: file.original_name,
        kind: file.kind,
        mime_type: file.detected_mime,
        size_bytes: file.size_bytes,
        bytes,
        extracted_text: extractedText,
      };
    },
    geminiResponder: {
      isConfigured: () => isGeminiConfigured(),
      stream: async (input) =>
        streamGeminiInteraction({
          system_instruction: input.system_instruction,
          turns: input.turns,
          signal: input.signal,
          onToken: input.onToken,
        }),
    },
  });
  const toolSelector = new ToolSelector();

  const killSwitch = new OperationalKillSwitch({
    filePath: path.join(stateDir, "kill-switch.json"),
    clock,
  });
  const metricStore = new SqliteMetricStore({ dbPath: resolvedDbPath });
  const metrics = new MetricService({ store: metricStore, clock });
  const healthStore = new SqliteHealthStore({ dbPath: resolvedDbPath });
  const health = new HealthService({ store: healthStore, clock });
  const dailyBriefStore = new SqliteDailyBriefStore({ dbPath: resolvedDbPath });
  const dailyBriefs = new DailyBriefService({
    store: dailyBriefStore,
    metrics,
    health,
    clock,
  });
  const traceStore = new SqliteExecutionTraceStore({ dbPath: resolvedDbPath });
  const traces = new ExecutionTraceService({ store: traceStore, clock });
  const findingStore = new SqliteOperationalFindingStore({ dbPath: resolvedDbPath });
  const intelligence = new OperationalIntelligenceService({ store: findingStore, clock });
  const snapshots = new OperationalSnapshotBuilder({
    dbPath: resolvedDbPath,
    stateDir,
    auditLogPath: auditFilePath,
    clock,
  });
  const backupStore = new SqliteOperationalBackupStore({ dbPath: resolvedDbPath });
  const backups = new OperationalBackupService({
    store: backupStore,
    stateDir,
    dbFileName: path.basename(resolvedDbPath),
    clock,
  });
  const readiness = new DeploymentReadinessService({
    stateDir,
    dbPath: resolvedDbPath,
    expectedMigration: LATEST_MIGRATION_VERSION,
    auditLogPath: auditFilePath,
    systemConfigValid: true,
    gracefulShutdownImplemented: true,
    startupRecoveryImplemented: true,
    liveTest,
    backupsProvider: () => backups.list(ownerId()),
    clock,
  });
  const recoveryStore = new SqliteRecoveryStore({ dbPath: resolvedDbPath });
  const recovery = new RecoveryService({
    store: recoveryStore,
    clock,
    healthRecheck: () => {
      const owner = ownerId();
      const snapshot = snapshots.build(owner);
      const databaseStatus = snapshot.storage.integrity === "ok" ? "healthy" : "unhealthy";
      health.record(
        owner,
        "database",
        databaseStatus,
        `Owner-triggered recheck: integrity=${snapshot.storage.integrity}`,
      );
      health.record(owner, "api", "healthy", "Owner-triggered recheck: API is responding.");
      health.record(
        owner,
        "mission_runtime",
        snapshot.scheduler.last_tick_at ? "healthy" : "unknown",
        snapshot.scheduler.last_tick_at
          ? `Last tick ${snapshot.scheduler.last_tick_at}`
          : "No runtime tick trace has been recorded yet.",
      );
      return {
        database: snapshot.storage.integrity,
        api: "healthy",
        last_runtime_tick_at: snapshot.scheduler.last_tick_at,
      };
    },
    reconcileTasks: () => {
      const recovered = delegationEngine.recoverOnStartup();
      const alerts = delegationEngine.watchdogScan();
      return {
        requeued: recovered.requeued,
        failed: recovered.failed,
        watchdog_alerts: alerts.length,
      };
    },
    reconcileMissions: () => {
      const owner = ownerId();
      const correlation = `corr_recovery_missions_${Date.now()}`;
      const recovered = ceoOrchestrator.recoverIncompleteMissionStarts(owner, correlation);
      const reconciled = ceoOrchestrator.reconcileActiveMissions(owner, correlation);
      return { recovered, reconciled: reconciled.length };
    },
    verifyBackup: () => {
      const owner = ownerId();
      const latest = backups.latest(owner);
      if (!latest) return { verified: false, reason: "NO_BACKUP" };
      const verified = backups.verify(owner, latest.backup_id);
      return { verified: verified?.status === "verified", backup_id: latest.backup_id };
    },
  });

  const researchAllowedDomains = (process.env.TEJAURA_RESEARCH_ALLOWED_DOMAINS ?? "")
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean);
  const researchStore = new SqliteResearchStore({ dbPath: resolvedDbPath });
  const research = new ResearchService({
    store: researchStore,
    fetcher: new HttpEgressFetcher({ allowedDomains: researchAllowedDomains }),
    auditLogger,
    clock,
    allowedDomains: researchAllowedDomains,
    onEvent: emitTriggerEvent,
  });

  const publishingStore = new SqlitePublishingStore({ dbPath: resolvedDbPath });
  const publishingSecretResolver = (name: string): string | null => {
    const fromEnv = process.env[name];
    if (typeof fromEnv === "string" && fromEnv.trim().length >= 4) return fromEnv.trim();
    const fromVault = secretsManager.getSecret({
      principal: PROVIDER_SECRET_PRINCIPAL,
      key: name,
      correlation_id: `corr_publishing_secret_${Date.now()}`,
    });
    return fromVault.ok ? fromVault.value : null;
  };
  let modesForExternalSends: OperatingModeService | null = null;
  const publishing = new PublishingService({
    store: publishingStore,
    approvals: orchestrator.getApprovalService(),
    auditLogger,
    businessGate: businessService,
    publishers: {
      x: new XPublisher(),
      instagram: new InstagramPublisher(),
      youtube: new YouTubePublisher(undefined, workspaceRoot),
    },
    secretResolver: publishingSecretResolver,
    killSwitch,
    clock,
    onEvent: emitTriggerEvent,
    modeGuard: {
      canAct: (ctx, action) =>
        modesForExternalSends?.canAct(
          {
            actor: {
              ...ctx.actor,
              trusted_autonomy_level: ctx.actor.type === "owner" ? "L4" : "L3",
            },
            owner_id: ctx.owner_id,
            correlation_id: ctx.correlation_id,
          },
          action,
        ) ?? {
          allowed: true,
          requires_approval: false,
          code: null,
          reason: "Operating mode is not initialized yet.",
        },
    },
  });

  const supportStore = new SqliteSupportStore({ dbPath: resolvedDbPath });
  const support = new SupportService({
    store: supportStore,
    approvals: orchestrator.getApprovalService(),
    auditLogger,
    briefs: {
      getApprovedBrief: (ownerId) => {
        const brief = businessService.getApprovedBrief(ownerId);
        if (!brief) return null;
        return {
          version: brief.version,
          pricing: brief.pricing,
          refund_policy: brief.refund_policy,
          shipping_policy: brief.shipping_policy,
          escalation_rules: brief.escalation_rules,
          legal_policy: brief.legal_policy,
        };
      },
    },
    killSwitch,
    clock,
    onEvent: emitTriggerEvent,
    modeGuard: {
      canAct: (ctx, action) =>
        modesForExternalSends?.canAct(
          {
            actor: {
              ...ctx.actor,
              trusted_autonomy_level: ctx.actor.type === "owner" ? "L4" : "L3",
            },
            owner_id: ctx.owner_id,
            correlation_id: ctx.correlation_id,
          },
          action,
        ) ?? {
          allowed: true,
          requires_approval: false,
          code: null,
          reason: "Operating mode is not initialized yet.",
        },
    },
  });

  const eccService = new EccService({ auditLogger, clock });

  const workbench = new WorkbenchService({
    stateDir: path.resolve(stateDir, "workbench"),
    allowedRoots: repositoryContextAllowedRoots,
    projectsRoot: workbenchProjectsRoot,
    auditLogger,
    clock,
    commandIsolation:
      process.env.TEJAURA_WORKBENCH_ISOLATION === "container" ||
      (envMode === "production" && process.env.TEJAURA_WORKBENCH_ISOLATION !== "host")
        ? "container"
        : "host",
    requireIsolation:
      envMode === "production" || process.env.TEJAURA_WORKBENCH_REQUIRE_ISOLATION === "1",
    dockerCommand: (process.env.TEJAURA_CONTAINER_COMMAND ?? "docker").split(/\s+/).filter(Boolean),
    containerImage: process.env.TEJAURA_CONTAINER_IMAGE ?? "node:22-alpine",
    modelWorker,
    modelName: process.env.TEJAURA_LOCAL_MODEL ?? "qwen2.5:7b",
    modelTimeoutMs: Number(process.env.TEJAURA_WORKBENCH_MODEL_TIMEOUT_MS ?? 180_000),
    guard: (input) => {
      const result = eccService.evaluate(input.point, {
        actorId: input.actorId,
        toolId: input.toolId,
        payload: input.payload,
      });
      return {
        allow: result.allow,
        reason: result.reason,
        blocked_by: result.blocked_by,
      };
    },
  });

  const toolStore = new SqliteToolStore({ dbPath: resolvedDbPath });
  seedBuiltinTools(toolStore, clock().toISOString());
  seedDepartmentTools(toolStore, clock().toISOString());
  let modesForTools: OperatingModeService | null = null;
  let domainsForTools: DomainPackService | null = null;
  const toolGateway = new ToolGateway({
    store: toolStore,
    approvals: orchestrator.getApprovalService(),
    auditLogger,
    systemConfig,
    executors: {
      ...createBuiltinExecutors(),
      ...createDepartmentToolExecutors({ metrics, support }),
    },
    workspaceRoot,
    clock,
    lifecycleHooks: eccService.hooks,
    modeGuard: {
      canAct: (ctx, action) =>
        modesForTools?.canAct(ctx, action) ?? {
          allowed: true,
          requires_approval: false,
          code: null,
          reason: "Operating mode is not initialized yet.",
        },
    },
    packAccess: {
      resolve: (toolName, ownerId) => domainsForTools?.resolveToolPack(toolName, ownerId) ?? null,
    },
  });
  const domainPackRuntime = new DomainPackToolRuntime({
    toolStore,
    registerExecutor: (name, executor) => toolGateway.registerExecutor(name, executor),
    executors: createDomainPackExecutors({
      publishing,
      support,
      research,
      metrics,
      business: businessService,
    }),
    clock,
  });
  const mcpRegistry = new McpRegistry({
    filePath: path.join(stateDir, "mcp-servers.json"),
    secretResolver: publishingSecretResolver,
    toolStore,
    toolGateway,
    auditLogger,
    clock,
  });
  const voiceWorkerUrl = process.env.TEJAURA_VOICE_WORKER_URL?.trim() || "http://127.0.0.1:8766";
  const voice = new VoiceService({
    baseUrl: voiceWorkerUrl,
    token: process.env.TEJAURA_VOICE_WORKER_TOKEN?.trim() || "",
    timeoutMs: envPositiveInt("TEJAURA_VOICE_TIMEOUT_MS", 180_000),
  });
  const fileStore = new SqliteFileStore({ dbPath: resolvedDbPath });
  const ocrRunner = createLocalOcrRunner();
  const videoTools = createLocalVideoTools();
  const malwareScanner = createLocalMalwareScanner();
  const voiceWorkerConfigured =
    localVoiceWorkerConfigured(voiceWorkerUrl) &&
    Boolean(process.env.TEJAURA_VOICE_WORKER_TOKEN?.trim());
  fileIngestion = new FileIngestionService({
    store: fileStore,
    storageRoot: path.join(stateDir, "files"),
    auditLogger,
    router,
    systemConfig,
    environment: envMode === "development" || envMode === "test" ? "local" : envMode,
    clock,
    maxFileBytes: envPositiveInt("TEJAURA_FILE_MAX_BYTES", 25 * 1024 * 1024),
    maxTextChars: envPositiveInt("TEJAURA_FILE_MAX_TEXT_CHARS", 2_000_000),
    ocrConfigured: ocrRunner.configured,
    ocr: ocrRunner.run,
    videoToolsConfigured: videoTools.configured,
    probeVideo: videoTools.probe,
    extractVideoFrame: videoTools.extractFrame,
    extractVideoAudio: videoTools.extractAudio,
    transcriptionConfigured: voiceWorkerConfigured,
    transcribeAudio: voiceWorkerConfigured
      ? async (bytes, mimeType) => {
          if (bytes.length > 8 * 1024 * 1024) return null;
          const response = await voice.transcribe({
            audio_base64: bytes.toString("base64"),
            mime_type: mimeType,
          });
          const text = typeof response.text === "string" ? response.text.trim() : "";
          const segments = Array.isArray(response.segments)
            ? response.segments
                .filter(
                  (segment): segment is Record<string, unknown> =>
                    Boolean(segment) && typeof segment === "object",
                )
                .map((segment) => ({
                  start_ms: typeof segment.start_ms === "number" ? segment.start_ms : null,
                  end_ms: typeof segment.end_ms === "number" ? segment.end_ms : null,
                  text: typeof segment.text === "string" ? segment.text : "",
                }))
                .filter((segment) => segment.text.length > 0)
            : undefined;
          return text.length > 0 ? { text, engine: "local-voice-worker", segments } : null;
        }
      : undefined,
    malwareScannerConfigured: malwareScanner.configured,
    malwareScanner: malwareScanner.run,
  });
  const agentStore = new SqliteAgentLoopStore({ dbPath: resolvedDbPath });
  const skillStore = new SqliteSkillStore({ dbPath: resolvedDbPath });
  const skills = new SkillService({
    store: skillStore,
    tools: toolGateway,
    traceSource: agentStore,
    auditLogger,
    clock,
  });
  skillServiceRef = skills;
  let organisationMemoryAccessResolver: (agentId: string) => ContextMemoryAccess | null = () =>
    null;

  const agentLoop = new ReactAgentLoop({
    store: agentStore,
    brain: new RouterAgentBrain({
      router,
      systemConfig,
      auditLogger,
      actor: {
        id: "agent_runtime",
        type: "agent",
        trusted_autonomy_level: "L3",
        trusted_authenticated: false,
      },
    }),
    tools: toolGateway,
    auditLogger,
    businessService,
    contextService,
    memoryAccessResolver: (agentId) => organisationMemoryAccessResolver(agentId),
    skillCatalog: skills,
    clock,
    lifecycleHooks: eccService.hooks,
    repositoryContextProvider: (run) => {
      if (!run.project_id) return null;
      const session = workbench
        .listSessions(run.owner_id)
        .find((item) => item.project_id === run.project_id);
      if (!session) return null;
      const built = buildRepositoryContextPackage(session.root_path, run.objective, {
        allowedRoots: repositoryContextAllowedRoots,
        profile: "engineering",
      });
      if (!built.ok) return null;
      return {
        prompt_text: built.package.prompt_text,
        paths: built.package.paths,
        warnings: built.package.warnings,
        evidence: { ...built.package.evidence },
      };
    },
    onRunCompleted: (run, steps) => {
      const toolSteps = steps.filter(
        (step) => step.status === "complete" && step.tool_name !== null,
      ).length;
      if (toolSteps < 2) return;
      skills.learnFromRun(
        {
          actor: {
            id: run.owner_id,
            type: "owner",
            trusted_autonomy_level: "L4",
            trusted_authenticated: true,
          },
          owner_id: run.owner_id,
          correlation_id: `corr_skill_${run.run_id}`,
        },
        run.run_id,
      );
    },
  });

  const improvementStore = new SqliteImprovementStore({ dbPath: resolvedDbPath });
  const improvement = new ImprovementService({ store: improvementStore, auditLogger, clock });
  const improvementSignalReader = new SqliteImprovementSignalReader({
    dbPath: resolvedDbPath,
    clock,
  });
  const improvementDetector = new ImprovementDetectorService({
    improvement,
    reader: improvementSignalReader,
    auditLogger,
    clock,
  });
  const evolution = new EvolutionSenseService({ store: evolutionStore, auditLogger, clock });
  const evolutionAnalysis = new EvolutionAnalysisService({
    store: evolutionStore,
    auditLogger,
    contextService,
    clock,
  });
  const evolutionExperiments = new EvolutionExperimentService({
    store: evolutionStore,
    adapter: new ContainerSandboxExperimentAdapter({ adapter: containerSandboxAdapter }),
    auditLogger,
    clock,
    artifactDir: path.join(stateDir, "evolution", "experiments"),
  });
  const evolutionIntegration = new EvolutionIntegrationService({
    store: evolutionStore,
    approvalsProvider: () => orchestrator.getApprovalService(),
    auditLogger,
    contextService,
    clock,
  });
  const evolutionCapabilities = new EvolutionCapabilityService({
    store: evolutionStore,
    auditLogger,
    clock,
  });

  const triggerStore = new SqliteTriggerStore({ dbPath: resolvedDbPath });
  const triggerMaxMissedSlots = Number.parseInt(
    process.env.TEJAURA_TRIGGER_MAX_MISSED_SLOTS ?? "",
    10,
  );
  const triggers = new TriggerService({
    store: triggerStore,
    auditLogger,
    maxMissedSlots:
      Number.isFinite(triggerMaxMissedSlots) && triggerMaxMissedSlots > 0
        ? triggerMaxMissedSlots
        : undefined,
    handlers: {
      generate_daily_brief: async ({ trigger }) => {
        const brief = dailyBriefs.generate(trigger.owner_id);
        return { outcome: "success", detail: `Generated daily brief for ${brief.brief_date}.` };
      },
      evolution_monitor: createEvolutionMonitorTriggerHandler(evolutionIntegration),
      detect_improvements: async ({ trigger }) => {
        const scan = improvementDetector.scan(
          {
            actor: {
              id: "agent_improvement_detector",
              type: "system",
              trusted_autonomy_level: "L3",
              trusted_authenticated: true,
            },
            owner_id: trigger.owner_id,
            correlation_id: `corr_trigger_${trigger.trigger_id}`,
          },
          {
            window_hours: Number(trigger.action.window_hours ?? 168),
            limit: Number(trigger.action.limit ?? 50),
          },
        );
        return {
          outcome: "success",
          detail: `Scanned ${scan.scanned} failure signals; created ${scan.created} proposals and deduplicated ${scan.deduplicated}.`,
        };
      },
      run_agent: async ({ trigger }) => {
        const objective = String(trigger.action.objective ?? "").trim();
        if (objective.length < 8 || objective.length > 8_000) {
          return {
            outcome: "failed",
            detail: "run_agent requires an action objective of 8-8,000 characters.",
          };
        }
        const run = await agentLoop.start({
          owner_id: trigger.owner_id,
          agent_id: "agent_trigger",
          objective,
          correlation_id: `corr_trigger_${trigger.trigger_id}`,
        });
        return {
          outcome: run.status === "done" ? "success" : "failed",
          detail: `Agent run ${run.run_id} ended with status ${run.status}.`,
        };
      },
    },
    killSwitch,
    clock,
  });
  triggerEvents.emit = (eventType, payload) => {
    void triggers.emit(eventType, payload).catch((error) => {
      console.error("[TEJAURA Control Plane] Trigger event delivery failed:", error);
    });
  };

  const connectorStore = new SqliteConnectorStore({ dbPath: resolvedDbPath });
  const connectors = new ConnectorService({
    store: connectorStore,
    auditLogger,
    dispatcher: async (input) => {
      const run = await agentLoop.start({
        owner_id: input.owner_id,
        agent_id: "agent_connector",
        objective: input.text,
        correlation_id: input.correlation_id,
      });
      return {
        reply: String(run.result?.answer ?? "The agent is processing this request."),
        status:
          run.status === "done"
            ? "ok"
            : run.status === "approval_required"
              ? "approval_required"
              : run.status === "needs_owner_input"
                ? "needs_owner_input"
                : "error",
        run_id: run.run_id,
        ...(typeof run.result?.approval_id === "string"
          ? { approval_id: run.result.approval_id }
          : {}),
      };
    },
    clock,
  });
  const computerUseStore = new SqliteComputerUseStore({ dbPath: resolvedDbPath });
  const computerUseProvider = process.env.TEJAURA_COMPUTER_USE_PROVIDER;
  const computerUseAdapter =
    options.computerUseAdapter ??
    (computerUseProvider === "local_display" &&
    process.env.TEJAURA_COMPUTER_USE_ALLOW_HOST_DISPLAY === "1"
      ? new LocalDisplayComputerUseAdapter()
      : computerUseProvider === "mock" &&
          (process.env.NODE_ENV === "test" || process.env.NODE_ENV === "development")
        ? new MockComputerUseAdapter()
        : new UnavailableComputerUseAdapter(
            "Set TEJAURA_COMPUTER_USE_PROVIDER=local_display and TEJAURA_COMPUTER_USE_ALLOW_HOST_DISPLAY=1 for local use, or run an isolated worker.",
          ));
  const computerUse = new ComputerUseService({
    store: computerUseStore,
    adapter: computerUseAdapter,
    recordingDir: path.resolve(stateDir, "computer-use-recordings"),
    auditLogger,
    clock,
    approvalVerifier: {
      verify: ({ approval_id, session_id, actor_id, correlation_id }) => {
        const result = orchestrator.getApprovalService().verifyAndConsumeApproval({
          approval_id,
          task_id: session_id,
          action: "computer_use:destructive_click",
          resource_id: session_id,
          required_scope: "computer_use:click",
          environment: "sandbox",
          actor_id,
          correlation_id,
        });
        return result.ok ? { ok: true } : { ok: false, code: result.code, error: result.error };
      },
    },
  });
  const securityScopeStore = new SqliteSecurityScopeStore({ dbPath: resolvedDbPath });
  const securityScope = new SecurityScopeService({
    store: securityScopeStore,
    scanner: options.securityScanner ?? new UnavailableSecurityScanner(),
    auditLogger,
    clock,
  });
  const connectionStore = new SqliteConnectionStore({ dbPath: resolvedDbPath });
  const connections = new ConnectionService({
    store: connectionStore,
    auditLogger,
    healthProber: options.connectionHealthProber,
    credentialWriter: {
      write: ({ key, value, scope }) => {
        const result = secretsManager.setSecret({
          principal: PROVIDER_SECRET_PRINCIPAL,
          key,
          value,
          scope,
          correlation_id: `corr_connection_secret_${Date.now()}`,
        });
        if (!result.ok) throw new Error("The vault rejected the connection credential.");
      },
    },
    credentialReader: (key) => {
      const result = secretsManager.getSecret({
        principal: PROVIDER_SECRET_PRINCIPAL,
        key,
        correlation_id: `corr_connection_secret_read_${Date.now()}`,
      });
      return result.ok ? result.value : null;
    },
    clock,
  });
  const deviceStore = new SqliteDeviceStore({ dbPath: resolvedDbPath });
  const devices = new DeviceService({ store: deviceStore, auditLogger, clock });
  const phoneStore = new SqlitePhoneStore({ dbPath: resolvedDbPath });
  const workforceStore = new SqliteWorkforceStore({ dbPath: resolvedDbPath });
  const workforceEmployees = new WorkforceEmployeeService({
    store: workforceStore,
    auditLogger,
    clock,
  });
  const workforceAssignments = new WorkforceAssignmentService({
    store: workforceStore,
    auditLogger,
    clock,
  });
  const workforceReviews = new WorkforceReviewService({
    store: workforceStore,
    auditLogger,
    clock,
  });
  const workforceDepartments = new WorkforceDepartmentService({
    store: workforceStore,
    employees: workforceEmployees,
    assignments: workforceAssignments,
    auditLogger,
    clock,
  });
  const organisationStore = new SqliteOrganisationStore({ dbPath: resolvedDbPath });
  const organisation = new OrganisationService({
    store: organisationStore,
    auditLogger,
    clock,
  });
  const organisationValidation = organisation.ensureSeeded();
  if (!organisationValidation.valid) {
    throw new Error(
      `Organisation registry is invalid: ${organisationValidation.errors.join("; ")}`,
    );
  }
  const organisationExecution = new OrganisationExecutionService({
    organisation,
    store: organisationStore,
    delegationEngine,
    auditLogger,
    clock,
    linkDelegationProject: (projectId, delegationProjectId, ctx) => {
      const linked = projectService.attachDelegationProject(
        {
          project_id: projectId,
          delegation_project_id: delegationProjectId,
        },
        { actor: ctx.actor, correlation_id: ctx.correlation_id },
      );
      return linked.ok
        ? { ok: true, data: linked.data }
        : { ok: false, code: linked.code, error: linked.error };
    },
    modelVerifier: (modelIds) => {
      const result = resolveModelPolicyReadiness(registry, modelIds);
      return { ready: result.ready, blockers: result.blockers };
    },
    modelExecution: modelWorker
      ? {
          enabled: true,
          worker_id: modelWorker.worker_id,
          runtime_type: modelWorker.runtime_type,
          model_name: airllmEndpoint ? "tejaura-reasoning-primary" : liveModelName,
          health: (timeoutMs) => modelWorker.health(timeoutMs),
        }
      : undefined,
    contextProvider: (request) => {
      try {
        const selection = contextService.retrieve(
          {
            actor: {
              id: request.agent_id,
              type: "agent",
              trusted_autonomy_level: request.max_autonomy,
              trusted_authenticated: false,
            },
            owner_id: request.ctx.owner_id,
            correlation_id: request.ctx.correlation_id,
            memory_access: request.memory_access as ContextMemoryAccess,
          },
          {
            query: request.objective,
            project_id: request.project_id,
            mission_id: request.mission_id,
            agent_id: request.agent_id,
            strategy: "hybrid",
            memory_access: request.memory_access as ContextMemoryAccess,
            include_restricted: false,
            include_observed: true,
            limit: 5,
            max_chars: 4_000,
          },
        );
        return {
          status: "available",
          memory_access: request.memory_access,
          entries: selection.entries.map((entry) => ({
            entry_id: entry.entry_id,
            title: entry.title,
            content: entry.content,
            authority: entry.authority,
            confidence: entry.confidence,
            entry_scope: entry.scope,
            source_reference: entry.source_reference,
          })),
          total_chars: selection.total_chars,
          truncated: selection.truncated,
          excluded_count: selection.excluded.length,
          error_code: null,
        };
      } catch {
        return {
          status: "unavailable",
          memory_access: request.memory_access,
          entries: [],
          total_chars: 0,
          truncated: false,
          excluded_count: 0,
          error_code: "CONTEXT_RETRIEVAL_FAILED",
        };
      }
    },
  });

  const intelligenceDepartmentStore = new SqliteIntelligenceDepartmentStore({
    dbPath: resolvedDbPath,
  });
  const dept01ModelWorker: ModelWorkerClient | null =
    modelWorker && !modelWorker.runtime_type.toLowerCase().includes("external")
      ? modelWorker
      : null;
  const intelligenceDepartment = new IntelligenceDepartmentService({
    store: intelligenceDepartmentStore,
    organisation,
    auditLogger,
    systemConfig,
    killSwitch,
    researchService: research,
    contextService,
    businessService,
    revenueService: revenue,
    billingService,
    metricService: metrics,
    modelWorker: dept01ModelWorker,
    modelRouter: router,
    toolStore,
    clock,
  });
  intelligenceDepartment.recoverInterruptedMissions();
  seedIntelligenceDepartmentTools(toolStore, clock().toISOString());
  const intelToolExecutors = createIntelligenceDepartmentToolExecutors(
    (owner) => ({
      ownerId: owner,
      clock,
      researchService: research,
      contextService,
      businessService,
      revenueService: revenue,
      billingService,
      metricService: metrics,
      modelWorker: dept01ModelWorker,
      modelRouter: router,
      listStoredKnowledge: (id) => intelligenceDepartmentStore.listKnowledge(id, { limit: 150 }),
      listVerifiedExpenses: (id, windowStartIso) =>
        intelligenceDepartmentStore.listVerifiedBillingExpenses(id, windowStartIso),
      listToolInvocations: (runId) => toolStore.listInvocations({ runId }),
      listPastMissions: (id) =>
        intelligenceDepartmentStore.listMissions(id, 10).map((m) => {
          const full = intelligenceDepartmentStore.getMissionReport(id, m.mission_id);
          return {
            mission_id: m.mission_id,
            objective: m.objective,
            status: m.status,
            recommendations: full?.recommended_next_actions ?? [],
          };
        }),
    }),
    research,
  );
  for (const [toolName, executor] of Object.entries(intelToolExecutors)) {
    toolGateway.registerExecutor(toolName, executor);
  }
  organisationExecution.setIntelligenceMissionRunner(async ({ ctx, objective, project_id }) => {
    const outcome = await intelligenceDepartment.executeCioMission(
      {
        actor: ctx.actor,
        owner_id: ctx.owner_id,
        correlation_id: ctx.correlation_id,
      },
      { objective, project_id },
    );
    if (!outcome.ok) return { ok: false, error: outcome.error };
    return {
      ok: true,
      mission_id: outcome.data.report.mission_id,
      status: outcome.data.report.status,
      executive_summary: outcome.data.report.executive_summary,
    };
  });
  const organisationWorkforce = new OrganisationWorkforceService({
    organisation,
    execution: organisationExecution,
    store: organisationStore,
    delegationEngine,
    toolGateway,
    clock,
  });
  organisationMemoryAccessResolver = (agentId) =>
    (organisation.getAgent(agentId)?.memory_access as ContextMemoryAccess | undefined) ?? null;
  dailyBriefs.setOrganisationHealthProvider((ownerId) =>
    organisationExecution.healthSnapshot(ownerId),
  );
  dailyBriefs.setOperationalFindingsProvider((ownerId) => intelligence.summary(ownerId));
  organisation.setExecutionReadinessResolver((agentId) => {
    const readiness = organisationExecution.checkAgent(agentId);
    return readiness.ok && readiness.data.ready;
  });
  const ceoRouting = new CeoRoutingService({
    organisation,
    store: organisationStore,
    auditLogger,
    clock,
    ...(modelWorker
      ? {
          modelAnalyzer: buildCeoModelAnalyzer(
            modelWorker,
            airllmEndpoint ? "tejaura-reasoning-primary" : liveModelName,
          ),
        }
      : {}),
    clarificationContextProvider: (ctx, projectId, missionId) => {
      if (!projectId && !missionId) return [];
      try {
        const retrieved = contextService.retrieve(
          {
            actor: ctx.actor,
            owner_id: ctx.owner_id,
            correlation_id: ctx.correlation_id,
            memory_access: "owner",
          },
          {
            query: "owner approved plan clarification acceptance criteria deadline",
            project_id: projectId,
            mission_id: missionId,
            strategy: "hybrid",
            memory_access: "owner",
            include_restricted: false,
            include_observed: false,
            limit: 5,
          },
        );
        return retrieved.entries.map((entry) => `${entry.title}: ${entry.content}`.slice(0, 1_500));
      } catch {
        return [];
      }
    },
    clarificationContextWriter: (plan, answers, ctx) => {
      const content = answers
        .map((item) => `Q: ${item.question}\nA: ${item.answer ?? ""}`)
        .join("\n")
        .slice(0, 19_000);
      const remembered = contextService.remember(
        {
          scope: plan.project_id ? "project" : "decision",
          project_id: plan.project_id,
          mission_id: plan.mission_id,
          title: `Owner clarifications for ${plan.objective}`.slice(0, 200),
          content,
          tags: ["organisation-plan", "owner-clarification", plan.plan_id],
          source: "owner:organisation_plan_clarification",
          source_reference: plan.plan_id,
          authority: "owner_confirmed",
          confidence: 1,
          memory_category: "project",
          verification_status: "confirmed",
          sensitivity: "internal",
        },
        {
          actor: ctx.actor,
          owner_id: ctx.owner_id,
          correlation_id: ctx.correlation_id,
        },
      );
      if (!remembered.ok) {
        return { ok: false, code: remembered.code, error: remembered.error };
      }
      return { ok: true, data: { entry_ids: [remembered.entry.entry_id] } };
    },
    executionCheck: (agent) => {
      const readiness = organisationExecution.checkAgent(agent.agent_id);
      return readiness.ok ? readiness.data : { ready: false, blockers: [readiness.code] };
    },
    projectResolver: (projectId, ctx) => {
      const checked = projectService.validateProjectExecution(
        projectId,
        { actor: ctx.actor, correlation_id: ctx.correlation_id },
        "compile",
      );
      return checked.ok
        ? { ok: true, data: { project_id: checked.data.project_id } }
        : { ok: false, code: checked.code, error: checked.error };
    },
  });
  const securityDivisionStore = new SqliteSecurityDivisionStore({ dbPath: resolvedDbPath });
  const securityDivision = new SecurityDivisionService({
    store: securityDivisionStore,
    securityScope,
    workforce: workforceEmployees,
    auditLogger,
    clock,
  });
  const phone = new PhoneAgentService({
    store: phoneStore,
    auditLogger,
    clock,
    deviceLookup: (deviceId, ownerId) => deviceStore.getDevice(deviceId, ownerId),
  });
  const desktopStore = new SqliteDesktopStore({ dbPath: resolvedDbPath });
  const desktop = new DesktopCompanionService({
    store: desktopStore,
    auditLogger,
    approvals: orchestrator.getApprovalService(),
    deviceLookup: (deviceId, ownerId) => deviceStore.getDevice(deviceId, ownerId),
    clock,
  });
  const settingsStore = new SqliteSettingsStore({ dbPath: resolvedDbPath });
  const settings = new SettingsService({ store: settingsStore, auditLogger, clock });
  const studyMode = new StudyModeService({ settings, auditLogger, clock });
  const domainStore = new SqliteDomainPackStore({ dbPath: resolvedDbPath });
  const domains = new DomainPackService({
    store: domainStore,
    auditLogger,
    runtime: domainPackRuntime,
    clock,
  });
  domainsForTools = domains;
  const modeStore = new SqliteOperatingModeStore({ dbPath: resolvedDbPath });
  const modes = new OperatingModeService({
    store: modeStore,
    auditLogger,
    studyMode,
    domains,
    clock,
  });
  modesForTools = modes;
  modesForExternalSends = modes;
  const decisionStore = new SqliteDecisionStore({ dbPath: resolvedDbPath });
  const decisions = new DecisionService({ store: decisionStore, auditLogger, clock });
  const selfBuildStore = new SqliteSelfBuildStore({ dbPath: resolvedDbPath });
  const selfBuild = new SelfBuildService({
    store: selfBuildStore,
    builderClient: options.selfBuildBuilder ?? new HumanTriggeredBuilderClient(),
    allowExternalBuilder: options.selfBuildAllowExternalBuilder,
    dailyLimit: options.selfBuildDailyLimit,
    maxBudgetUsd: options.selfBuildMaxBudgetUsd,
    killSwitch,
    auditLogger,
    clock,
  });
  let selfKnowledgeContext: (() => string) | null = null;
  const missionCompiler = new MissionCompiler({
    store: missionStore,
    contextService,
    toolSelector,
    auditLogger,
    skillCatalog: skills,
    lifecycleHooks: eccService.hooks,
    clock,
    modelAssistAvailable: modelWorker !== null,
    selfKnowledgeContext: () => selfKnowledgeContext?.() ?? "",
    listProjects: (ctx) => {
      if (!ctx) return [];
      const listed = projectService.listProjects(
        { limit: 100 },
        { actor: ctx.actor, correlation_id: ctx.correlation_id },
      );
      return listed.ok
        ? listed.data.projects.map((project) => ({
            project_id: project.project_id,
            name: project.name,
            slug: project.slug,
            description: project.description,
            project_type: project.project_type,
            environment: project.environment,
            workspace_path: project.workspace_path ?? undefined,
            status: project.status,
          }))
        : [];
    },
    resolveProject: (projectId, ctx) => {
      const resolved = projectService.resolveProject(projectId, {
        actor: ctx.actor,
        correlation_id: ctx.correlation_id,
      });
      if (!resolved.ok) return null;
      const project = resolved.data;
      return {
        project_id: project.project_id,
        name: project.name,
        slug: project.slug,
        description: project.description,
        project_type: project.project_type,
        environment: project.environment,
        workspace_path: project.workspace_path ?? undefined,
        status: project.status,
      };
    },
  });
  const providerIntelligence = new ProviderIntelligence({
    store: missionStore,
    registry,
    hardware,
    lifecycle,
    runtime,
    router,
    clock,
    secretResolver: (name) => {
      const fromEnv = process.env[name];
      if (typeof fromEnv === "string" && fromEnv.trim().length >= 4) {
        return fromEnv.trim();
      }
      const fromVault = secretsManager.getSecret({
        principal: PROVIDER_SECRET_PRINCIPAL,
        key: name,
        correlation_id: `corr_provider_secret_${Date.now()}`,
      });
      return fromVault.ok ? fromVault.value : undefined;
    },
    budget: {
      daily_requests: envPositiveInt("TEJAURA_PROVIDER_DAILY_REQUESTS", 500),
      daily_tokens: envPositiveInt("TEJAURA_PROVIDER_DAILY_TOKENS", 250_000),
      mission_requests: envPositiveInt("TEJAURA_PROVIDER_MISSION_REQUESTS", 60),
      mission_tokens: envPositiveInt("TEJAURA_PROVIDER_MISSION_TOKENS", 50_000),
    },
  });
  const selfKnowledgeStore = new SqliteSelfKnowledgeStore({ dbPath: resolvedDbPath });
  const selfKnowledge = new SelfKnowledgeService({
    store: selfKnowledgeStore,
    auditLogger,
    registry,
    providerIntelligence,
    systemConfig,
    repoRoot: process.cwd(),
    environment: envMode,
    buildCommit: process.env.TEJAURA_BUILD_COMMIT ?? null,
    sandboxProvider: requestedSandboxProvider,
    isOwnerInitialized: () => Boolean(identityStore.load().owner),
    isKillSwitchPaused: () => killSwitch.isPaused(),
    fileCapabilities: () => fileIngestion?.getCapabilities() ?? null,
    clock,
  });
  selfKnowledgeContext = () => selfKnowledge.controlContext();
  const ceoOrchestrator = new CeoOrchestrator({
    store: missionStore,
    delegationEngine,
    compiler: missionCompiler,
    auditLogger,
    clock,
    maxConcurrentMissions: options.maxConcurrentMissions ?? 4,
    onEvent: emitTriggerEvent,
    verifyMissionCompletion: (mission, steps, qaVerdict) =>
      eccService.verifyMissionCompletion(mission, steps, qaVerdict),
    validateProjectForStart: (projectId, actor, correlation_id) => {
      const checked = projectService.validateProjectExecution(
        projectId,
        { actor, correlation_id },
        "start",
      );
      return checked.ok
        ? { ok: true }
        : {
            ok: false,
            code: checked.code,
            error: checked.error,
            http_status: checked.http_status,
          };
    },
    onDelegationProjectLinked: ({ project, mission, actor, correlation_id }) => {
      const linked = mission.project_id
        ? projectService.attachDelegationProject(
            {
              project_id: mission.project_id,
              delegation_project_id: project.project_id,
            },
            { actor, correlation_id },
          )
        : projectService.ensureDelegationProject(project, {
            actor,
            correlation_id,
          });
      if (!linked.ok) {
        throw new Error(`${linked.code}: ${linked.error}`);
      }
    },
  });
  const ownerId = () => identityStore.load().owner?.owner_id ?? "owner_primary";
  const autonomousCoreRef: { current: AutonomousCoreService | null } = {
    current: null,
  };
  const missionRuntime = new MissionRuntime({
    delegationEngine,
    ceoOrchestrator,
    ownerId,
    auditLogger,
    clock,
    intervalMs: options.missionRuntimeIntervalMs ?? 2_000,
    maxTasksPerTick: options.missionMaxTasksPerTick ?? 6,
    pauseTaskWorker: () => orchestrator.stopWorkerLoop(),
    resumeTaskWorker: () => orchestrator.startWorkerLoop(1_500),
    deliverInteropMessages: (limit) => agentInterop.deliverDue(limit, ownerId()),
    reconcileOrganisationDispatches: () =>
      organisationExecution.reconcilePendingDispatches(ownerId()),
    reconcileAutonomousTasks: async (reconcileOwnerId) =>
      autonomousCoreRef.current?.reconcile(reconcileOwnerId) ?? {
        scanned: 0,
        updated: 0,
        completed: 0,
        failed: 0,
        awaiting_approval: 0,
        skipped: 0,
      },
    traceRecorder: traces,
  });
  const autonomousCoreStore = new SqliteAutonomousCoreStore({
    dbPath: resolvedDbPath,
  });
  const autonomousSearch = buildAutonomousSearch();
  const autonomousCore = new AutonomousCoreService({
    store: autonomousCoreStore,
    compiler: missionCompiler,
    ceo: ceoOrchestrator,
    runtime: missionRuntime,
    auditLogger,
    research,
    context: contextService,
    search: autonomousSearch,
    clock,
    isPaused: () => killSwitch.isPaused(),
    resolveOwnerActor: (reconcileOwnerId) => ({
      id: reconcileOwnerId,
      type: "owner",
      trusted_authenticated: true,
      trusted_autonomy_level: "L4",
    }),
    defaults: {
      use_local_model: modelWorker !== null,
      engineering_model: modelWorker !== null,
      live_test: liveTest,
      auto_approve_plan: false,
      research_limit: envPositiveInt("TEJAURA_AUTONOMOUS_RESEARCH_LIMIT", 3),
    },
    maxAttempts: envPositiveInt("TEJAURA_AUTONOMOUS_MAX_ATTEMPTS", 2),
  });
  autonomousCoreRef.current = autonomousCore;

  const app = express();
  app.disable("x-powered-by");
  const isDeployment = envMode === "production";
  if (securityConfig.transport.trustProxyProtoHeader) {
    app.set("trust proxy", 1);
  }

  // Sliding-window API rate limiter (in-memory per IP, bounded memory)
  const maxReqsPerMin = Math.max(20, options.rateLimitMaxRequestsPerMinute ?? 180);
  const rateWindows = new Map<string, { windowStartMs: number; count: number }>();

  app.use((req: Request, res: Response, next: NextFunction) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
    if (req.secure || req.header("x-forwarded-proto")?.split(",")[0]?.trim() === "https") {
      res.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
    }
    // The Forge preview is the only API surface the owner may frame. It is
    // served with a sandbox CSP so project code runs in an opaque origin.
    const isWorkbenchPreview = /^\/api\/v1\/workbench\/sessions\/[^/]+\/preview\//.test(req.path);
    if (req.path.startsWith("/api/") && !isWorkbenchPreview) {
      res.setHeader("X-Frame-Options", "DENY");
      res.setHeader("Cache-Control", "no-store, max-age=0");
      res.setHeader("Pragma", "no-cache");
    }
    if (isDeployment && !isWorkbenchPreview) {
      // Deployment UI is never embeddable; local preview keeps iframe support.
      res.setHeader("X-Frame-Options", "DENY");
      res.setHeader("Content-Security-Policy", "frame-ancestors 'none'");
    }
    next();
  });

  const apiErrorBody = (
    req: Request & { tejauraCorrelationId?: string },
    code: string,
    message: string,
    recovery: string,
  ): Record<string, unknown> => ({
    ok: false,
    code,
    error: message,
    component: "control-plane-api",
    timestamp: clock().toISOString(),
    diagnostic_id: req.tejauraCorrelationId ?? null,
    recovery,
  });

  app.use("/api", (req: AuthedRequest, res: Response, next: NextFunction) => {
    req.tejauraCorrelationId = `corr_http_${crypto.randomUUID().slice(0, 12)}`;
    res.setHeader("X-TEJAURA-DIAGNOSTIC", req.tejauraCorrelationId);
    res.setHeader("X-TEJAURA-COMPONENT", "control-plane-api");
    const trace = traces.startTrace({
      owner_id: req.tejauraSession?.owner_id ?? "anonymous",
      correlation_id: req.tejauraCorrelationId,
      root_kind: "owner_request",
      root_id: `${req.method} ${req.path}`,
      input_summary: `${req.method} ${req.path}`,
    });
    let traceFinished = false;
    const finishTrace = () => {
      if (traceFinished) return;
      traceFinished = true;
      const status =
        res.statusCode >= 500
          ? "failed"
          : res.statusCode === 401 || res.statusCode === 403 || res.statusCode === 429
            ? "blocked"
            : "completed";
      traces.finishTrace(trace.trace_id, {
        owner_id: req.tejauraSession?.owner_id ?? "anonymous",
        status,
        output_summary: `HTTP ${res.statusCode} ${req.method} ${req.path}`,
        verification_status: status === "failed" ? "failed" : "not_required",
        metadata: {
          method: req.method,
          path: req.path,
          status_code: res.statusCode,
        },
      });
    };
    res.on("finish", finishTrace);
    res.on("close", finishTrace);
    const ip = req.ip || req.socket.remoteAddress || "unknown";
    const nowMs = clock().getTime();
    const current = rateWindows.get(ip);
    if (!current || nowMs - current.windowStartMs >= 60_000) {
      if (rateWindows.size > 2000) {
        rateWindows.clear();
      }
      rateWindows.set(ip, { windowStartMs: nowMs, count: 1 });
    } else {
      current.count += 1;
      if (current.count > maxReqsPerMin) {
        res.setHeader("Retry-After", "60");
        res.status(429).json({
          ok: false,
          code: "RATE_LIMITED",
          error: "API rate limit exceeded. Please wait briefly before retrying.",
        });
        return;
      }
    }
    next();
  });

  app.use("/api/voice/transcribe", express.json({ limit: "12mb", strict: true }));
  // Workbench file writes can carry up to 512KB of source, above the global 64KB cap.
  app.use("/api/v1/workbench", express.json({ limit: "2mb", strict: true }));

  app.use(
    "/api",
    express.json({
      limit: "64kb",
      strict: true,
      // The file upload route owns its binary body, including .json files, after owner auth.
      // Skipping it here keeps an uploaded JSON document a Buffer instead of a parsed object.
      type: (req) => {
        if (req.method === "POST" && (req as Request).originalUrl.split("?")[0] === "/api/v1/files")
          return false;
        return "application/json";
      },
      verify: (req, _res, buffer) => {
        (req as Request & { rawBody?: string }).rawBody = buffer.toString("utf8");
      },
    }),
  );

  // Convert body parser syntax/size failures into deterministic sanitized JSON errors.
  app.use((err: unknown, req: Request, res: Response, next: NextFunction) => {
    if (!req.path.startsWith("/api")) {
      next(err);
      return;
    }
    const typed = err as { type?: string; status?: number };
    if (typed?.type === "entity.too.large" || typed?.status === 413) {
      res
        .status(413)
        .json(
          apiErrorBody(
            req,
            "PAYLOAD_TOO_LARGE",
            "Request JSON payload exceeds the 64KB control plane limit.",
            "Reduce the request body and retry. Large source files belong in the workbench file route.",
          ),
        );
      return;
    }
    if (err instanceof SyntaxError || typed?.status === 400) {
      res
        .status(400)
        .json(
          apiErrorBody(
            req,
            "INVALID_JSON",
            "Malformed JSON request body.",
            "Send a valid JSON object with a Content-Type of application/json.",
          ),
        );
      return;
    }
    res
      .status(500)
      .json(
        apiErrorBody(
          req,
          "INTERNAL_CONTROL_PLANE_ERROR",
          "Internal control plane error.",
          "Retry once. If it persists, quote the diagnostic reference when reporting it.",
        ),
      );
  });

  // CSRF protection on all state-changing API routes.
  app.use("/api", (req: Request, res: Response, next: NextFunction) => {
    if (
      req.originalUrl.startsWith("/api/webhooks/") ||
      req.originalUrl.startsWith("/api/v1/phone/device/") ||
      req.originalUrl === "/api/v1/phone/pair"
    ) {
      next();
      return;
    }
    const method = req.method.toUpperCase();
    if (method === "GET" || method === "HEAD" || method === "OPTIONS") {
      next();
      return;
    }

    if (req.get("x-tejaura-csrf") !== "1") {
      res.status(403).json({
        ok: false,
        code: "CSRF_HEADER_REQUIRED",
        error: "State-changing requests require the X-TEJAURA-CSRF header.",
      });
      return;
    }

    const candidateHosts = new Set<string>();
    const rawFwdHost = req.get("x-forwarded-host");
    if (rawFwdHost) {
      for (const part of rawFwdHost.split(",")) {
        const normalized = normalizeHostPort(part);
        if (normalized) candidateHosts.add(normalized);
      }
    }
    const rawHost = normalizeHostPort(req.get("host"));
    if (rawHost) candidateHosts.add(rawHost);

    const originHeader = req.get("origin");
    const refererHeader = req.get("referer");

    if (originHeader) {
      try {
        const parsedOrigin = new URL(originHeader);
        if (!candidateHosts.has(normalizeHostPort(parsedOrigin.host))) {
          res.status(403).json({
            ok: false,
            code: "CSRF_ORIGIN_MISMATCH",
            error: "Request Origin does not match the control plane host.",
          });
          return;
        }
      } catch {
        res.status(403).json({
          ok: false,
          code: "CSRF_ORIGIN_INVALID",
          error: "Malformed Origin header.",
        });
        return;
      }
    } else if (refererHeader) {
      try {
        const parsedRef = new URL(refererHeader);
        if (!candidateHosts.has(normalizeHostPort(parsedRef.host))) {
          res.status(403).json({
            ok: false,
            code: "CSRF_REFERER_MISMATCH",
            error: "Request Referer does not match the control plane host.",
          });
          return;
        }
      } catch {
        res.status(403).json({
          ok: false,
          code: "CSRF_REFERER_INVALID",
          error: "Malformed Referer header.",
        });
        return;
      }
    }

    next();
  });

  function buildAuthContext(req: Request): AuthRequestContext {
    return {
      protocol: req.protocol,
      encrypted: Boolean((req.socket as { encrypted?: boolean } | undefined)?.encrypted),
      host: req.get("host"),
      forwardedHost: req.get("x-forwarded-host"),
      forwardedProto: req.get("x-forwarded-proto"),
      secFetchSite: req.get("sec-fetch-site"),
      secFetchDest: req.get("sec-fetch-dest"),
      clientIp: req.ip || req.socket.remoteAddress,
      userAgent: req.get("user-agent"),
      origin: req.get("origin"),
      environment: envMode,
    };
  }

  const disableLoginGate = options.disableLoginGate === true;

  function buildDirectOwnerSession(): AuthenticatedSessionContext {
    const snap = identityStore.load();
    const ownerId = snap.owner?.owner_id ?? "owner_primary";
    const username = snap.owner?.username ?? "owner";
    const sessionId = "sess_direct_owner";
    const nowMs = clock().getTime();
    const expiresAt = new Date(nowMs + 24 * 60 * 60 * 1000).toISOString();
    const toPrincipal = (): RbacPrincipal => ({
      actor_id: ownerId,
      actor_type: "owner",
      role: "owner",
      authenticated: true,
      auth_source: "tejaura-owner-session",
      session_id: sessionId,
    });
    return {
      session_id: sessionId,
      owner_id: ownerId,
      username,
      role: "owner",
      expires_at: expiresAt,
      idle_expires_at: expiresAt,
      toPrincipal,
      toPolicyActor: () => principalToPolicyActor(toPrincipal()),
      toTrustedReviewerContext: () => principalToTrustedReviewerContext(toPrincipal()),
    };
  }

  function requireOwnerAuth(permission: Parameters<typeof authorizeRbac>[0]["permission"]) {
    return (req: AuthedRequest, res: Response, next: NextFunction): void => {
      const authRes = auth.authenticateSessionFromCookieHeader(
        req.headers.cookie,
        buildAuthContext(req),
      );
      let activeSession: AuthenticatedSessionContext;
      if (authRes.ok) {
        activeSession = authRes.session;
      } else if (disableLoginGate) {
        activeSession = buildDirectOwnerSession();
      } else {
        const status = authRes.code === "HTTPS_REQUIRED" ? 426 : 401;
        res.status(status).json({
          ok: false,
          code: authRes.code,
          error: authRes.error,
        });
        return;
      }

      const authz = authorizeRbac({
        principal: activeSession.toPrincipal(),
        permission,
        resource_id: req.path,
        correlation_id: req.tejauraCorrelationId ?? "corr_rbac",
        auditLogger,
      });

      if (!authz.allowed) {
        res.status(403).json({
          ok: false,
          code: authz.reason_code,
          error: authz.reason,
        });
        return;
      }

      req.tejauraSession = activeSession;
      next();
    };
  }

  function sendManagementError(
    res: Response,
    outcome: { code: string; error: string; http_status: number; approval?: unknown },
  ): void {
    const payload: Record<string, unknown> = {
      ok: false,
      code: outcome.code,
      error: outcome.error,
    };
    if (outcome.approval) {
      payload.approval = outcome.approval;
      payload.requires_approval = true;
    }
    res.status(outcome.http_status).json(payload);
  }

  // -------------------- Public / Auth Routes --------------------

  app.get("/api/health", (_req: Request, res: Response) => {
    res.json({
      ok: true,
      status: "ok",
      service: "tejaura-control-plane",
      primary_runtime: PRIMARY_LOCAL_RUNTIME,
    });
  });

  app.get("/api/auth/status", (req: Request, res: Response) => {
    const initialized = auth.isOwnerInitialized();
    const embeddedFrame =
      (req.get("sec-fetch-dest") ?? "").toLowerCase() === "iframe" ||
      (req.get("sec-fetch-site") ?? "").toLowerCase() === "cross-site";
    const authRes = auth.authenticateSessionFromCookieHeader(
      req.headers.cookie,
      buildAuthContext(req),
    );
    if (!authRes.ok) {
      if (disableLoginGate) {
        const direct = buildDirectOwnerSession();
        res.json({
          ok: true,
          initialized: true,
          authenticated: true,
          embedded_frame: embeddedFrame,
          owner: {
            owner_id: direct.owner_id,
            username: direct.username,
            role: direct.role,
            session_id: direct.session_id,
            expires_at: direct.expires_at,
            idle_expires_at: direct.idle_expires_at,
          },
        });
        return;
      }
      res.json({
        ok: true,
        initialized,
        authenticated: false,
        embedded_frame: embeddedFrame,
        transport_error: authRes.code === "HTTPS_REQUIRED" ? authRes.error : undefined,
      });
      return;
    }

    res.json({
      ok: true,
      initialized: true,
      authenticated: true,
      embedded_frame: embeddedFrame,
      owner: {
        owner_id: authRes.session.owner_id,
        username: authRes.session.username,
        role: authRes.session.role,
        session_id: authRes.session.session_id,
        expires_at: authRes.session.expires_at,
        idle_expires_at: authRes.session.idle_expires_at,
      },
    });
  });

  app.post("/api/auth/setup", async (req: AuthedRequest, res: Response) => {
    if (!isPlainObject(req.body)) {
      res.status(400).json({
        ok: false,
        code: "INVALID_BODY",
        error: "Request body must be a JSON object.",
      });
      return;
    }

    const ownerId = sanitizeString(req.body.owner_id, 2, 64) ?? "owner_primary";
    const username = sanitizeString(req.body.username, 3, 32);
    const email = sanitizeString(req.body.email, 5, 160);
    const password = typeof req.body.password === "string" ? req.body.password : "";

    if (!username || !email || !password) {
      res.status(400).json({
        ok: false,
        code: "MISSING_SETUP_FIELDS",
        error: "username, email, and password are required.",
      });
      return;
    }

    const result = await auth.setupInitialOwner({
      owner_id: ownerId,
      username,
      email,
      password,
      correlation_id: req.tejauraCorrelationId ?? "corr_setup",
      request: buildAuthContext(req),
    });

    if (!result.ok) {
      const status =
        result.code === "HTTPS_REQUIRED"
          ? 426
          : result.code === "OWNER_ALREADY_INITIALIZED"
            ? 409
            : 400;
      res.status(status).json(result);
      return;
    }

    orchestrator.bindDesignatedOwnerId(result.owner_id);
    executionEngine.bindApprovalService(orchestrator.getApprovalService());

    res.status(201).json({
      ok: true,
      owner_id: result.owner_id,
      username: result.username,
      recovery_codes: result.recovery_codes,
    });
  });

  app.post("/api/auth/login", async (req: AuthedRequest, res: Response) => {
    if (!isPlainObject(req.body)) {
      res.status(400).json({
        ok: false,
        code: "INVALID_BODY",
        error: "Request body must be a JSON object.",
      });
      return;
    }

    const identifier = sanitizeString(req.body.identifier, 1, 160);
    const password = typeof req.body.password === "string" ? req.body.password : "";
    const mfaCode =
      typeof req.body.mfa_code === "string" && req.body.mfa_code.trim().length > 0
        ? req.body.mfa_code.trim()
        : undefined;

    if (!identifier || !password) {
      res.status(400).json({
        ok: false,
        code: "MISSING_CREDENTIALS",
        error: "Identifier and password are required.",
      });
      return;
    }

    const result = await auth.login({
      identifier,
      password,
      mfa_code: mfaCode,
      correlation_id: req.tejauraCorrelationId ?? "corr_login",
      request: buildAuthContext(req),
    });

    if (!result.ok) {
      const status =
        result.code === "HTTPS_REQUIRED" ? 426 : result.code === "RATE_LIMITED" ? 429 : 401;
      if (result.retry_after_seconds) {
        res.setHeader("Retry-After", String(result.retry_after_seconds));
      }
      res.status(status).json(result);
      return;
    }

    res.setHeader("Set-Cookie", result.set_cookie_header);
    res.json({
      ok: true,
      transport_mode: result.transport_mode,
      owner: {
        owner_id: result.session.owner_id,
        username: result.session.username,
        role: result.session.role,
        session_id: result.session.session_id,
        expires_at: result.session.expires_at,
        idle_expires_at: result.session.idle_expires_at,
      },
    });
  });

  app.post("/api/auth/logout", (req: AuthedRequest, res: Response) => {
    const out = auth.logout({
      cookieHeader: req.headers.cookie,
      correlation_id: req.tejauraCorrelationId ?? "corr_logout",
      request: buildAuthContext(req),
    });
    res.setHeader("Set-Cookie", out.clear_cookie_headers);
    res.json({ ok: true });
  });

  app.post("/api/auth/recover", async (req: AuthedRequest, res: Response) => {
    if (!isPlainObject(req.body)) {
      res.status(400).json({
        ok: false,
        code: "INVALID_BODY",
        error: "Request body must be a JSON object.",
      });
      return;
    }

    const identifier = sanitizeString(req.body.identifier, 1, 160);
    const recoveryCode = sanitizeString(req.body.recovery_code, 4, 64);
    const newPassword = typeof req.body.new_password === "string" ? req.body.new_password : "";

    if (!identifier || !recoveryCode || !newPassword) {
      res.status(400).json({
        ok: false,
        code: "MISSING_RECOVERY_FIELDS",
        error: "identifier, recovery_code, and new_password are required.",
      });
      return;
    }

    const result = await auth.recoverAccount({
      identifier,
      recovery_code: recoveryCode,
      new_password: newPassword,
      correlation_id: req.tejauraCorrelationId ?? "corr_recover",
      request: buildAuthContext(req),
    });

    if (!result.ok) {
      const status =
        result.code === "HTTPS_REQUIRED" ? 426 : result.code === "RATE_LIMITED" ? 429 : 400;
      res.status(status).json(result);
      return;
    }

    res.json(result);
  });

  // -------------------- Protected Owner Control Plane Routes --------------------

  app.post(
    "/api/auth/mfa/enroll",
    requireOwnerAuth("auth:admin"),
    (req: AuthedRequest, res: Response) => {
      const label =
        isPlainObject(req.body) && typeof req.body.label === "string"
          ? req.body.label.trim().slice(0, 64)
          : "Owner Authenticator";
      const result = auth.enrollTotpMfa({
        principal: req.tejauraSession!.toPrincipal(),
        label,
        correlation_id: req.tejauraCorrelationId ?? "corr_mfa_enroll",
      });
      if (!result.ok) {
        res.status(400).json(result);
        return;
      }
      res.status(201).json(result);
    },
  );

  app.post(
    "/api/auth/sessions/revoke-all",
    requireOwnerAuth("auth:admin"),
    (req: AuthedRequest, res: Response) => {
      const result = auth.revokeAllSessions({
        principal: req.tejauraSession!.toPrincipal(),
        correlation_id: req.tejauraCorrelationId ?? "corr_revoke_all",
      });
      if (!result.ok) {
        res.status(400).json(result);
        return;
      }
      res.setHeader("Set-Cookie", result.clear_cookie_header);
      res.json({ ok: true, revoked_count: result.revoked_count });
    },
  );

  app.get(
    "/api/auth/profile",
    requireOwnerAuth("auth:admin"),
    (req: AuthedRequest, res: Response) => {
      const result = auth.getOwnerProfile({
        principal: req.tejauraSession!.toPrincipal(),
        correlation_id: req.tejauraCorrelationId ?? "corr_profile_get",
      });
      if (!result.ok) {
        res.status(400).json(result);
        return;
      }
      res.json(result);
    },
  );

  app.patch(
    "/api/auth/profile",
    requireOwnerAuth("auth:admin"),
    (req: AuthedRequest, res: Response) => {
      if (!isPlainObject(req.body)) {
        res.status(400).json({
          ok: false,
          code: "INVALID_BODY",
          error: "Profile payload must be a JSON object.",
        });
        return;
      }
      const result = auth.updateOwnerProfile({
        principal: req.tejauraSession!.toPrincipal(),
        display_name: typeof req.body.display_name === "string" ? req.body.display_name : undefined,
        email: typeof req.body.email === "string" ? req.body.email : undefined,
        timezone: typeof req.body.timezone === "string" ? req.body.timezone : undefined,
        correlation_id: req.tejauraCorrelationId ?? "corr_profile_update",
      });
      if (!result.ok) {
        res.status(400).json(result);
        return;
      }
      res.json(result);
    },
  );

  app.post(
    "/api/auth/password",
    requireOwnerAuth("auth:admin"),
    async (req: AuthedRequest, res: Response) => {
      if (!isPlainObject(req.body)) {
        res.status(400).json({
          ok: false,
          code: "INVALID_BODY",
          error: "Password update payload must be a JSON object.",
        });
        return;
      }
      const currentPassword =
        typeof req.body.current_password === "string" ? req.body.current_password : "";
      const newPassword = typeof req.body.new_password === "string" ? req.body.new_password : "";
      if (!currentPassword || !newPassword) {
        res.status(400).json({
          ok: false,
          code: "MISSING_PASSWORD_FIELDS",
          error: "current_password and new_password are required.",
        });
        return;
      }

      const result = await auth.changePassword({
        principal: req.tejauraSession!.toPrincipal(),
        current_password: currentPassword,
        new_password: newPassword,
        keep_session_id: req.tejauraSession!.session_id,
        correlation_id: req.tejauraCorrelationId ?? "corr_pw_change",
      });
      if (!result.ok) {
        res.status(result.code === "INVALID_CURRENT_PASSWORD" ? 401 : 400).json(result);
        return;
      }
      res.json(result);
    },
  );

  app.get(
    "/api/auth/sessions",
    requireOwnerAuth("auth:admin"),
    (req: AuthedRequest, res: Response) => {
      const includeRevoked = req.query.include_revoked === "true";
      const result = auth.listSessions({
        principal: req.tejauraSession!.toPrincipal(),
        current_session_id: req.tejauraSession!.session_id,
        include_revoked: includeRevoked,
        correlation_id: req.tejauraCorrelationId ?? "corr_sessions_list",
      });
      if (!result.ok) {
        res.status(400).json(result);
        return;
      }
      res.json(result);
    },
  );

  app.post(
    "/api/auth/sessions/revoke-others",
    requireOwnerAuth("auth:admin"),
    (req: AuthedRequest, res: Response) => {
      const result = auth.revokeOtherSessions({
        principal: req.tejauraSession!.toPrincipal(),
        keep_session_id: req.tejauraSession!.session_id,
        correlation_id: req.tejauraCorrelationId ?? "corr_revoke_others",
      });
      if (!result.ok) {
        res.status(400).json(result);
        return;
      }
      res.json(result);
    },
  );

  app.post(
    "/api/auth/sessions/:id/revoke",
    requireOwnerAuth("auth:admin"),
    (req: AuthedRequest, res: Response) => {
      const targetId = sanitizeString(req.params.id, 3, 128);
      if (!targetId) {
        res.status(400).json({
          ok: false,
          code: "INVALID_SESSION_ID",
          error: "Valid target session ID is required.",
        });
        return;
      }
      const result = auth.revokeSession({
        principal: req.tejauraSession!.toPrincipal(),
        target_session_id: targetId,
        correlation_id: req.tejauraCorrelationId ?? "corr_revoke_one",
      });
      if (!result.ok) {
        res.status(result.code === "SESSION_NOT_FOUND_OR_REVOKED" ? 404 : 400).json(result);
        return;
      }
      res.json({
        ok: true,
        revoked_current: targetId === req.tejauraSession!.session_id,
      });
    },
  );

  app.get("/api/auth/mfa", requireOwnerAuth("auth:admin"), (req: AuthedRequest, res: Response) => {
    const result = auth.listMfaFactors({
      principal: req.tejauraSession!.toPrincipal(),
      correlation_id: req.tejauraCorrelationId ?? "corr_mfa_list",
    });
    if (!result.ok) {
      res.status(400).json(result);
      return;
    }
    res.json(result);
  });

  app.post(
    "/api/auth/mfa/:id/toggle",
    requireOwnerAuth("auth:admin"),
    async (req: AuthedRequest, res: Response) => {
      const factorId = sanitizeString(req.params.id, 3, 64);
      if (
        !factorId ||
        !isPlainObject(req.body) ||
        typeof req.body.enabled !== "boolean" ||
        typeof req.body.current_password !== "string"
      ) {
        res.status(400).json({
          ok: false,
          code: "INVALID_MFA_TOGGLE",
          error: "factor_id, boolean enabled, and current_password are required.",
        });
        return;
      }
      const result = await auth.toggleMfaFactor({
        principal: req.tejauraSession!.toPrincipal(),
        factor_id: factorId,
        enabled: req.body.enabled,
        current_password: req.body.current_password,
        correlation_id: req.tejauraCorrelationId ?? "corr_mfa_toggle",
      });
      if (!result.ok) {
        res.status(result.code === "INVALID_CURRENT_PASSWORD" ? 401 : 400).json(result);
        return;
      }
      res.json(result);
    },
  );

  app.delete(
    "/api/auth/mfa/:id",
    requireOwnerAuth("auth:admin"),
    async (req: AuthedRequest, res: Response) => {
      const factorId = sanitizeString(req.params.id, 3, 64);
      const currentPassword =
        isPlainObject(req.body) && typeof req.body.current_password === "string"
          ? req.body.current_password
          : "";
      if (!factorId || !currentPassword) {
        res.status(400).json({
          ok: false,
          code: "MISSING_MFA_DELETE_FIELDS",
          error: "factor_id and current_password are required.",
        });
        return;
      }
      const result = await auth.removeMfaFactor({
        principal: req.tejauraSession!.toPrincipal(),
        factor_id: factorId,
        current_password: currentPassword,
        correlation_id: req.tejauraCorrelationId ?? "corr_mfa_delete",
      });
      if (!result.ok) {
        res.status(result.code === "INVALID_CURRENT_PASSWORD" ? 401 : 400).json(result);
        return;
      }
      res.json(result);
    },
  );

  app.post(
    "/api/auth/recovery-codes/regenerate",
    requireOwnerAuth("auth:admin"),
    async (req: AuthedRequest, res: Response) => {
      const currentPassword =
        isPlainObject(req.body) && typeof req.body.current_password === "string"
          ? req.body.current_password
          : "";
      if (!currentPassword) {
        res.status(400).json({
          ok: false,
          code: "CURRENT_PASSWORD_REQUIRED",
          error: "Current password is required to regenerate recovery codes.",
        });
        return;
      }
      const result = await auth.regenerateRecoveryCodes({
        principal: req.tejauraSession!.toPrincipal(),
        current_password: currentPassword,
        correlation_id: req.tejauraCorrelationId ?? "corr_recovery_regen",
      });
      if (!result.ok) {
        res.status(result.code === "INVALID_CURRENT_PASSWORD" ? 401 : 400).json(result);
        return;
      }
      res.json(result);
    },
  );

  // -------------------- M1 Owner Conversations --------------------

  app.get(
    "/api/v1/conversations",
    requireOwnerAuth("governance:read"),
    (req: AuthedRequest, res: Response) => {
      const rawLimit = typeof req.query.limit === "string" ? Number(req.query.limit) : 30;
      const outcome = conversationService.listConversations(
        {
          query: typeof req.query.q === "string" ? req.query.q : undefined,
          archived: req.query.archived === "true",
          project_id: typeof req.query.project_id === "string" ? req.query.project_id : undefined,
          limit: Number.isFinite(rawLimit) ? rawLimit : 30,
          cursor: typeof req.query.cursor === "string" ? req.query.cursor : undefined,
        },
        {
          actor: req.tejauraSession!.toPolicyActor(),
          correlation_id: req.tejauraCorrelationId ?? "corr_conv_list",
        },
      );
      if (!outcome.ok) {
        res
          .status(outcome.http_status)
          .json({ ok: false, code: outcome.code, error: outcome.error });
        return;
      }
      res.json({ ok: true, ...outcome.data });
    },
  );

  app.post(
    "/api/v1/conversations",
    requireOwnerAuth("governance:write"),
    (req: AuthedRequest, res: Response) => {
      const session = req.tejauraSession!;
      const idempotencyKey = req.header("Idempotency-Key")?.trim();
      if (!idempotencyKey || idempotencyKey.length < 8 || idempotencyKey.length > 128) {
        res.status(400).json({
          ok: false,
          code: "IDEMPOTENCY_KEY_REQUIRED",
          error: "Idempotency-Key header is required (8-128 characters).",
        });
        return;
      }
      if (!isPlainObject(req.body)) {
        res.status(400).json({
          ok: false,
          code: "INVALID_BODY",
          error: "Conversation payload must be a JSON object.",
        });
        return;
      }

      const routeKey = "POST /api/v1/conversations";
      const keyHash = sha256Hex(`${session.owner_id}\n${routeKey}\n${idempotencyKey}`);
      const requestHash = sha256Hex(stableStringify(req.body));
      const now = clock();
      const nowIso = now.toISOString();
      const reserved = conversationStore.reserveApiIdempotencyRecord(
        {
          key_hash: keyHash,
          owner_id: session.owner_id,
          route: routeKey,
          request_hash: requestHash,
          created_at: nowIso,
          expires_at: new Date(now.getTime() + 24 * 60 * 60 * 1000).toISOString(),
        },
        nowIso,
      );
      if (!reserved) {
        const replay = conversationStore.getApiIdempotencyRecord(keyHash, nowIso);
        if (
          !replay ||
          replay.owner_id !== session.owner_id ||
          replay.route !== routeKey ||
          replay.request_hash !== requestHash
        ) {
          res.status(409).json({
            ok: false,
            code: "IDEMPOTENCY_KEY_REUSED",
            error: "Idempotency-Key was already used with a different request.",
          });
          return;
        }
        if (replay.response_status === 0) {
          res.status(409).json({
            ok: false,
            code: "IDEMPOTENCY_IN_PROGRESS",
            error: "An identical request is still in progress. Retry shortly.",
          });
          return;
        }
        const replayBody = parseIdempotencyResponse(replay.response_json);
        if (!replayBody) {
          res.status(500).json({
            ok: false,
            code: "IDEMPOTENCY_RECORD_CORRUPT",
            error: "Stored idempotent response is not valid JSON.",
          });
          return;
        }
        res.setHeader("Idempotent-Replayed", "true");
        res.status(replay.response_status).json(replayBody);
        return;
      }

      let outcome: ReturnType<typeof conversationService.createConversation>;
      try {
        outcome = conversationService.createConversation(
          {
            title: typeof req.body.title === "string" ? req.body.title : undefined,
            project_id: typeof req.body.project_id === "string" ? req.body.project_id : null,
            agent_id: typeof req.body.agent_id === "string" ? req.body.agent_id : null,
          },
          {
            actor: session.toPolicyActor(),
            correlation_id: req.tejauraCorrelationId ?? "corr_conv_create",
          },
        );
      } catch (err) {
        conversationStore.deleteApiIdempotencyRecord(keyHash);
        throw err;
      }
      if (!outcome.ok) {
        conversationStore.deleteApiIdempotencyRecord(keyHash);
        res
          .status(outcome.http_status)
          .json({ ok: false, code: outcome.code, error: outcome.error });
        return;
      }

      const body = { ok: true, conversation: outcome.data };
      conversationStore.completeApiIdempotencyRecord(keyHash, 201, JSON.stringify(body));
      res.setHeader("ETag", formatEtag(outcome.data.conversation_id, outcome.data.version));
      res.status(201).json(body);
    },
  );

  app.get(
    "/api/v1/conversations/:id",
    requireOwnerAuth("governance:read"),
    (req: AuthedRequest, res: Response) => {
      const conversationId = sanitizeString(req.params.id, 2, 128);
      if (!conversationId) {
        res
          .status(400)
          .json({ ok: false, code: "INVALID_CONVERSATION_ID", error: "Invalid conversation ID." });
        return;
      }
      const outcome = conversationService.getConversation(conversationId, {
        actor: req.tejauraSession!.toPolicyActor(),
        correlation_id: req.tejauraCorrelationId ?? "corr_conv_get",
      });
      if (!outcome.ok) {
        res
          .status(outcome.http_status)
          .json({ ok: false, code: outcome.code, error: outcome.error });
        return;
      }
      res.setHeader("ETag", formatEtag(outcome.data.conversation_id, outcome.data.version));
      res.json({ ok: true, conversation: outcome.data });
    },
  );

  app.get(
    "/api/v1/conversations/:id/summary",
    requireOwnerAuth("governance:read"),
    (req: AuthedRequest, res: Response) => {
      const conversationId = sanitizeString(req.params.id, 2, 128);
      if (!conversationId) {
        res
          .status(400)
          .json({ ok: false, code: "INVALID_CONVERSATION_ID", error: "Invalid conversation ID." });
        return;
      }
      const outcome = conversationService.getConversationSummary(conversationId, {
        actor: req.tejauraSession!.toPolicyActor(),
        correlation_id: req.tejauraCorrelationId ?? "corr_conv_summary",
      });
      if (!outcome.ok) {
        res
          .status(outcome.http_status)
          .json({ ok: false, code: outcome.code, error: outcome.error });
        return;
      }
      res.json({ ok: true, data: { summary: outcome.data } });
    },
  );

  app.patch(
    "/api/v1/conversations/:id",
    requireOwnerAuth("governance:write"),
    (req: AuthedRequest, res: Response) => {
      const conversationId = sanitizeString(req.params.id, 2, 128);
      const expectedVersion = parseIfMatchVersion(req.header("If-Match"));
      if (!conversationId || !isPlainObject(req.body)) {
        res.status(400).json({
          ok: false,
          code: "INVALID_CONVERSATION_UPDATE",
          error: "Conversation ID and JSON body are required.",
        });
        return;
      }
      if (expectedVersion === null) {
        res.status(428).json({
          ok: false,
          code: "PRECONDITION_REQUIRED",
          error: "If-Match header with the conversation version is required.",
        });
        return;
      }
      const outcome = conversationService.updateConversation(
        conversationId,
        {
          title: typeof req.body.title === "string" ? req.body.title : undefined,
          status:
            req.body.status === "active" || req.body.status === "archived"
              ? req.body.status
              : undefined,
          project_id:
            req.body.project_id === null
              ? null
              : typeof req.body.project_id === "string"
                ? req.body.project_id
                : undefined,
          agent_id:
            req.body.agent_id === null
              ? null
              : typeof req.body.agent_id === "string"
                ? req.body.agent_id
                : undefined,
        },
        expectedVersion,
        {
          actor: req.tejauraSession!.toPolicyActor(),
          correlation_id: req.tejauraCorrelationId ?? "corr_conv_update",
        },
      );
      if (!outcome.ok) {
        res
          .status(outcome.http_status)
          .json({ ok: false, code: outcome.code, error: outcome.error });
        return;
      }
      res.setHeader("ETag", formatEtag(outcome.data.conversation_id, outcome.data.version));
      res.json({ ok: true, conversation: outcome.data });
    },
  );

  app.delete(
    "/api/v1/conversations/:id",
    requireOwnerAuth("governance:write"),
    (req: AuthedRequest, res: Response) => {
      const conversationId = sanitizeString(req.params.id, 2, 128);
      const expectedVersion = parseIfMatchVersion(req.header("If-Match"));
      if (!conversationId) {
        res
          .status(400)
          .json({ ok: false, code: "INVALID_CONVERSATION_ID", error: "Invalid conversation ID." });
        return;
      }
      if (expectedVersion === null) {
        res.status(428).json({
          ok: false,
          code: "PRECONDITION_REQUIRED",
          error: "If-Match header with the conversation version is required.",
        });
        return;
      }
      const outcome = conversationService.deleteConversation(conversationId, expectedVersion, {
        actor: req.tejauraSession!.toPolicyActor(),
        correlation_id: req.tejauraCorrelationId ?? "corr_conv_delete",
      });
      if (!outcome.ok) {
        res
          .status(outcome.http_status)
          .json({ ok: false, code: outcome.code, error: outcome.error });
        return;
      }
      res.json({ ok: true, ...outcome.data });
    },
  );

  app.get(
    "/api/v1/conversations/:id/messages",
    requireOwnerAuth("governance:read"),
    (req: AuthedRequest, res: Response) => {
      const conversationId = sanitizeString(req.params.id, 2, 128);
      if (!conversationId) {
        res
          .status(400)
          .json({ ok: false, code: "INVALID_CONVERSATION_ID", error: "Invalid conversation ID." });
        return;
      }
      const rawLimit = typeof req.query.limit === "string" ? Number(req.query.limit) : 50;
      const outcome = conversationService.listMessages(
        conversationId,
        {
          limit: Number.isFinite(rawLimit) ? rawLimit : 50,
          after_message_id:
            typeof req.query.after_message_id === "string" ? req.query.after_message_id : undefined,
        },
        {
          actor: req.tejauraSession!.toPolicyActor(),
          correlation_id: req.tejauraCorrelationId ?? "corr_msg_list",
        },
      );
      if (!outcome.ok) {
        res
          .status(outcome.http_status)
          .json({ ok: false, code: outcome.code, error: outcome.error });
        return;
      }
      res.json({ ok: true, ...outcome.data });
    },
  );

  app.post(
    "/api/v1/conversations/:id/messages",
    requireOwnerAuth("governance:write"),
    (req: AuthedRequest, res: Response) => {
      const session = req.tejauraSession!;
      const conversationId = sanitizeString(req.params.id, 2, 128);
      const idempotencyKey = req.header("Idempotency-Key")?.trim();
      if (!conversationId || !isPlainObject(req.body)) {
        res.status(400).json({
          ok: false,
          code: "INVALID_MESSAGE_REQUEST",
          error: "Conversation ID and JSON body are required.",
        });
        return;
      }
      if (!idempotencyKey || idempotencyKey.length < 8 || idempotencyKey.length > 128) {
        res.status(400).json({
          ok: false,
          code: "IDEMPOTENCY_KEY_REQUIRED",
          error: "Idempotency-Key header is required (8-128 characters).",
        });
        return;
      }
      if (typeof req.body.content !== "string") {
        res
          .status(400)
          .json({ ok: false, code: "INVALID_MESSAGE", error: "Message content is required." });
        return;
      }

      const routeKey = `POST /api/v1/conversations/${conversationId}/messages`;
      const keyHash = sha256Hex(`${session.owner_id}\n${routeKey}\n${idempotencyKey}`);
      const requestHash = sha256Hex(stableStringify(req.body));
      const now = clock();
      const nowIso = now.toISOString();
      const reserved = conversationStore.reserveApiIdempotencyRecord(
        {
          key_hash: keyHash,
          owner_id: session.owner_id,
          route: routeKey,
          request_hash: requestHash,
          created_at: nowIso,
          expires_at: new Date(now.getTime() + 24 * 60 * 60 * 1000).toISOString(),
        },
        nowIso,
      );
      if (!reserved) {
        const replay = conversationStore.getApiIdempotencyRecord(keyHash, nowIso);
        if (
          !replay ||
          replay.owner_id !== session.owner_id ||
          replay.route !== routeKey ||
          replay.request_hash !== requestHash
        ) {
          res.status(409).json({
            ok: false,
            code: "IDEMPOTENCY_KEY_REUSED",
            error: "Idempotency-Key was already used with a different request.",
          });
          return;
        }
        if (replay.response_status === 0) {
          res.status(409).json({
            ok: false,
            code: "IDEMPOTENCY_IN_PROGRESS",
            error: "An identical request is still in progress. Retry shortly.",
          });
          return;
        }
        const replayBody = parseIdempotencyResponse(replay.response_json);
        if (!replayBody) {
          res.status(500).json({
            ok: false,
            code: "IDEMPOTENCY_RECORD_CORRUPT",
            error: "Stored idempotent response is not valid JSON.",
          });
          return;
        }
        res.setHeader("Idempotent-Replayed", "true");
        res.status(replay.response_status).json(replayBody);
        return;
      }

      let outcome: ReturnType<typeof conversationService.appendMessage>;
      try {
        outcome = conversationService.appendMessage(
          conversationId,
          {
            content: req.body.content,
            requested_agent_id:
              typeof req.body.requested_agent_id === "string" ? req.body.requested_agent_id : null,
            client_message_id:
              typeof req.body.client_message_id === "string"
                ? req.body.client_message_id
                : idempotencyKey,
            attachment_ids: Array.isArray(req.body.attachment_ids)
              ? req.body.attachment_ids.filter(
                  (id: unknown): id is string => typeof id === "string",
                )
              : undefined,
          },
          {
            actor: session.toPolicyActor(),
            correlation_id: req.tejauraCorrelationId ?? "corr_msg_append",
          },
        );
      } catch (err) {
        conversationStore.deleteApiIdempotencyRecord(keyHash);
        throw err;
      }
      if (!outcome.ok) {
        conversationStore.deleteApiIdempotencyRecord(keyHash);
        res
          .status(outcome.http_status)
          .json({ ok: false, code: outcome.code, error: outcome.error });
        return;
      }

      const body = { ok: true, ...outcome.data };
      conversationStore.completeApiIdempotencyRecord(keyHash, 202, JSON.stringify(body));
      res.status(202).json(body);
    },
  );

  app.post(
    "/api/v1/messages/:id/stop",
    requireOwnerAuth("governance:write"),
    (req: AuthedRequest, res: Response) => {
      const messageId = sanitizeString(req.params.id, 2, 128);
      if (!messageId) {
        res
          .status(400)
          .json({ ok: false, code: "INVALID_MESSAGE_ID", error: "Invalid message ID." });
        return;
      }
      const outcome = conversationService.stopMessage(messageId, {
        actor: req.tejauraSession!.toPolicyActor(),
        correlation_id: req.tejauraCorrelationId ?? "corr_msg_stop",
      });
      if (!outcome.ok) {
        res
          .status(outcome.http_status)
          .json({ ok: false, code: outcome.code, error: outcome.error });
        return;
      }
      res.json({ ok: true, message: outcome.data.message });
    },
  );

  // GET only attaches to persisted execution state. It must never start a model call.
  app.get(
    "/api/v1/messages/:id/stream",
    requireOwnerAuth("governance:read"),
    (req: AuthedRequest, res: Response) => {
      const messageId = sanitizeString(req.params.id, 2, 128);
      if (!messageId) {
        res
          .status(400)
          .json({ ok: false, code: "INVALID_MESSAGE_ID", error: "Invalid message ID." });
        return;
      }
      const rawAfter = req.header("Last-Event-ID") ?? req.query.after;
      const parsedAfter =
        typeof rawAfter === "string" && Number.isFinite(Number(rawAfter))
          ? Math.max(0, Math.floor(Number(rawAfter)))
          : 0;

      const ctx = {
        actor: req.tejauraSession!.toPolicyActor(),
        correlation_id: req.tejauraCorrelationId ?? "corr_msg_stream",
      };
      const initial = conversationService.getStreamSnapshot(messageId, parsedAfter, ctx);
      if (!initial.ok) {
        res
          .status(initial.http_status)
          .json({ ok: false, code: initial.code, error: initial.error });
        return;
      }

      res.status(200);
      res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
      res.setHeader("Cache-Control", "no-cache, no-transform");
      res.setHeader("Connection", "keep-alive");
      res.setHeader("X-Accel-Buffering", "no");
      res.flushHeaders();

      let lastEventId = parsedAfter;
      let closed = false;
      let terminalSent = false;
      let pollTimer: ReturnType<typeof setInterval> | undefined;
      let heartbeatTimer: ReturnType<typeof setInterval> | undefined;
      let deadline: ReturnType<typeof setTimeout> | undefined;
      const writeEvent = (eventId: number, eventType: string, data: unknown) => {
        res.write(`id: ${eventId}\nevent: ${eventType}\ndata: ${JSON.stringify(data)}\n\n`);
      };
      const cleanup = () => {
        if (closed) return;
        closed = true;
        if (pollTimer) clearInterval(pollTimer);
        if (heartbeatTimer) clearInterval(heartbeatTimer);
        if (deadline) clearTimeout(deadline);
      };
      const finish = (status: string) => {
        if (terminalSent || closed) return;
        terminalSent = true;
        res.write(
          `event: stream.end\ndata: ${JSON.stringify({ message_id: messageId, status })}\n\n`,
        );
        res.end();
        cleanup();
      };
      const poll = () => {
        if (closed) return;
        const snapshot = conversationService.getStreamSnapshot(messageId, lastEventId, ctx);
        if (!snapshot.ok) {
          finish("error");
          return;
        }
        for (const event of snapshot.data.events) {
          lastEventId = Math.max(lastEventId, event.event_id);
          writeEvent(event.event_id, event.event_type, event.data);
        }
        if (snapshot.data.terminal) {
          finish(snapshot.data.message.status);
        }
      };

      res.write(": connected\n\n");
      poll();
      if (closed || terminalSent) return;

      pollTimer = setInterval(poll, 300);
      heartbeatTimer = setInterval(() => {
        if (!closed) res.write(": heartbeat\n\n");
      }, 15_000);
      deadline = setTimeout(() => finish("timeout"), 5 * 60_000);

      req.on("close", cleanup);
    },
  );

  app.get(
    "/api/system/overview",
    requireOwnerAuth("governance:read"),
    (req: AuthedRequest, res: Response) => {
      const session = req.tejauraSession!;
      const nowIso = clock().toISOString();
      const tasks = orchestrator.listTasks({ limit: 500 });
      const taskCounts: Record<TaskStatus, number> = {
        queued: 0,
        running: 0,
        waiting_for_approval: 0,
        succeeded: 0,
        failed: 0,
        cancelled: 0,
      };
      for (const task of tasks) {
        taskCounts[task.status] = (taskCounts[task.status] ?? 0) + 1;
      }

      const approvals = orchestrator.listApprovals();
      const pendingApprovals = approvals.filter((a) => a.status === "pending").length;
      const schedules = orchestrator.listSchedules();
      const models = registry.listModels();
      const nodes = hardware.listNodes();
      const trustedEndpoints = runtime.listTrustedEndpoints();
      const lifecycleStats = lifecycle.getStats();
      const secretsMeta = secretsManager.listMetadata({
        principal: session.toPrincipal(),
        correlation_id: req.tejauraCorrelationId ?? "corr_sec_meta",
      });
      const identitySnap = identityStore.load();
      const activeSessionsCount = identitySnap.sessions.filter(
        (s) => s.revoked_at === null && new Date(s.expires_at).getTime() > clock().getTime(),
      ).length;
      const sysCfg = systemConfig as Record<string, unknown>;

      res.json({
        ok: true,
        generated_at: nowIso,
        owner: {
          owner_id: session.owner_id,
          username: session.username,
          role: session.role,
          session_id: session.session_id,
          expires_at: session.expires_at,
          idle_expires_at: session.idle_expires_at,
        },
        persistence: {
          engine: "sqlite",
          migrations_applied: store.getAppliedMigrations(),
        },
        worker: {
          worker_id: orchestrator.getWorkerId(),
          active_leases: store.countActiveLeases(nowIso),
          lifecycle: lifecycleStats,
          primary_runtime: PRIMARY_LOCAL_RUNTIME,
          paid_api_fallback_enabled: false,
        },
        counts: {
          tasks_by_status: taskCounts,
          total_tasks: tasks.length,
          pending_approvals: pendingApprovals,
          active_schedules: schedules.filter((s) => s.enabled).length,
          total_schedules: schedules.length,
          registered_models: models.length,
          verified_enabled_models: models.filter(
            (m) => m.enabled && m.compatibility_status === "verified",
          ).length,
          online_compute_nodes: nodes.filter((n) => n.online).length,
          trusted_endpoints: trustedEndpoints.length,
        },
        action_catalog: Object.values(POLICY_ACTION_CATALOG).map((spec) => ({
          action: spec.action,
          required_autonomy: spec.required_autonomy,
          required_scope: spec.required_scope,
          owner_exclusive: spec.owner_exclusive,
          allowed_environments: spec.allowed_environments,
          description: spec.description,
        })),
        trusted_endpoints: trustedEndpoints.map((ep) => ({
          endpoint_id: ep.endpoint_id,
          runtime_type: ep.runtime_type,
          base_url: ep.base_url,
          node_id: ep.node_id,
          enabled: ep.enabled,
          requires_auth: ep.requires_auth ?? false,
          auth_token_env_var: ep.auth_token_env_var ?? null,
        })),
        secrets_inventory: secretsMeta.ok ? secretsMeta.value : [],
        system_governance: {
          system: sysCfg.system ?? null,
          principles: sysCfg.principles ?? null,
          governance: sysCfg.governance ?? null,
          approval_gates: sysCfg.approvalGates ?? null,
          security: sysCfg.security ?? null,
        },
        rbac_roles: ROLE_PERMISSIONS,
        auth_posture: {
          mfa_enrolled_count: identitySnap.owner?.mfa_factors.filter((f) => f.enabled).length ?? 0,
          recovery_codes_remaining:
            identitySnap.owner?.recovery_codes.filter((c) => c.used_at === null).length ?? 0,
          active_sessions_count: activeSessionsCount,
          cookie_name: securityConfig.session.cookieName,
          same_site: securityConfig.session.sameSite,
          http_only: securityConfig.session.httpOnly,
          secure_cookie: securityConfig.session.secure,
          enforce_https_in_deployment: securityConfig.transport.enforceHttpsInDeployment,
        },
      });
    },
  );

  app.get("/api/tasks", requireOwnerAuth("governance:read"), (req: Request, res: Response) => {
    const rawStatus = typeof req.query.status === "string" ? req.query.status.trim() : undefined;
    let statusFilter: TaskStatus | undefined;
    if (rawStatus) {
      if (!VALID_TASK_STATUSES.has(rawStatus as TaskStatus)) {
        res.status(400).json({
          ok: false,
          code: "INVALID_STATUS_FILTER",
          error: `Unsupported task status filter "${rawStatus}".`,
        });
        return;
      }
      statusFilter = rawStatus as TaskStatus;
    }

    const rawLimit = typeof req.query.limit === "string" ? Number(req.query.limit) : 100;
    const limit = Number.isFinite(rawLimit)
      ? Math.min(250, Math.max(1, Math.round(rawLimit)))
      : 100;

    res.json({
      ok: true,
      tasks: orchestrator.listTasks({ status: statusFilter, limit }),
    });
  });

  app.post(
    "/api/tasks",
    requireOwnerAuth("governance:write"),
    (req: AuthedRequest, res: Response) => {
      if (!isPlainObject(req.body)) {
        res.status(400).json({
          ok: false,
          code: "INVALID_BODY",
          error: "Task payload must be a JSON object.",
        });
        return;
      }

      const title = sanitizeString(req.body.title, 2, 160);
      const description = sanitizeString(req.body.description, 2, 2000);
      const action = sanitizeString(req.body.action, 2, 80);
      const resourceId = sanitizeString(req.body.resource_id, 2, 160);
      const taskType = sanitizeString(req.body.type, 2, 64) ?? action?.replace(/:/g, ".") ?? null;
      const environment = req.body.environment as ExecutionEnvironment;
      const autonomyLevel = req.body.autonomy_level as AutonomyLevel;

      if (
        !title ||
        !description ||
        !action ||
        !resourceId ||
        !taskType ||
        !VALID_ENVIRONMENTS.has(environment) ||
        !VALID_AUTONOMY.has(autonomyLevel)
      ) {
        res.status(400).json({
          ok: false,
          code: "INVALID_TASK_FIELDS",
          error:
            "Valid title, description, action, resource_id, environment, and autonomy_level are required.",
        });
        return;
      }

      const declaredScopes = Array.isArray(req.body.declared_scopes)
        ? req.body.declared_scopes.filter(
            (s): s is string => typeof s === "string" && s.trim().length > 0,
          )
        : [];

      const priority =
        typeof req.body.priority === "number" && Number.isFinite(req.body.priority)
          ? req.body.priority
          : 50;
      const maxRetries =
        typeof req.body.max_retries === "number" && Number.isFinite(req.body.max_retries)
          ? req.body.max_retries
          : 0;
      const timeoutMs =
        typeof req.body.timeout_ms === "number" && Number.isFinite(req.body.timeout_ms)
          ? req.body.timeout_ms
          : 30_000;
      const idempotencyKey =
        typeof req.body.idempotency_key === "string" && req.body.idempotency_key.trim().length > 0
          ? req.body.idempotency_key.trim().slice(0, 128)
          : undefined;
      const deadlineAt =
        typeof req.body.deadline_at === "string" && req.body.deadline_at.trim().length > 0
          ? req.body.deadline_at.trim()
          : null;
      const inputObj = isPlainObject(req.body.input) ? req.body.input : {};

      const result = orchestrator.submitTask(
        {
          type: taskType,
          title,
          description,
          action,
          resource_id: resourceId,
          environment,
          autonomy_level: autonomyLevel,
          declared_scopes: declaredScopes,
          priority,
          idempotency_key: idempotencyKey,
          idempotent_action:
            typeof req.body.idempotent_action === "boolean" ? req.body.idempotent_action : true,
          deadline_at: deadlineAt,
          max_retries: maxRetries,
          timeout_ms: timeoutMs,
          input: inputObj,
        },
        {
          actor: req.tejauraSession!.toPolicyActor(),
          correlation_id: req.tejauraCorrelationId ?? "corr_task_create",
        },
      );

      if (!result.ok) {
        const status =
          result.code === "CONTRACT_VALIDATION_FAILED" ||
          result.code === "UNKNOWN_ACTION" ||
          result.code === "INVALID_DEADLINE"
            ? 400
            : 403;
        res.status(status).json(result);
        return;
      }

      res.status(result.duplicate ? 200 : 201).json(result);
    },
  );

  app.get("/api/tasks/:id", requireOwnerAuth("governance:read"), (req: Request, res: Response) => {
    const taskId = sanitizeString(req.params.id, 3, 128);
    if (!taskId) {
      res.status(400).json({
        ok: false,
        code: "INVALID_TASK_ID",
        error: "Invalid task ID.",
      });
      return;
    }
    const detail = orchestrator.getTaskDetail(taskId);
    if (!detail) {
      res.status(404).json({
        ok: false,
        code: "TASK_NOT_FOUND",
        error: `Task "${taskId}" was not found.`,
      });
      return;
    }
    res.json({ ok: true, ...detail });
  });

  app.post(
    "/api/tasks/:id/cancel",
    requireOwnerAuth("governance:write"),
    (req: AuthedRequest, res: Response) => {
      const taskId = sanitizeString(req.params.id, 3, 128);
      if (!taskId) {
        res.status(400).json({
          ok: false,
          code: "INVALID_TASK_ID",
          error: "Invalid task ID.",
        });
        return;
      }
      const reason =
        isPlainObject(req.body) && typeof req.body.reason === "string"
          ? req.body.reason.trim().slice(0, 300)
          : "Cancelled by owner from control plane.";

      const result = orchestrator.cancelTask({
        taskId,
        actor: req.tejauraSession!.toPolicyActor(),
        reason,
        correlation_id: req.tejauraCorrelationId ?? "corr_task_cancel",
      });
      if (!result.ok) {
        const status =
          result.code === "TASK_NOT_FOUND"
            ? 404
            : result.code === "TASK_ALREADY_TERMINAL"
              ? 409
              : 403;
        res.status(status).json(result);
        return;
      }
      res.json(result);
    },
  );

  app.post(
    "/api/tasks/:id/retry",
    requireOwnerAuth("governance:write"),
    (req: AuthedRequest, res: Response) => {
      const taskId = sanitizeString(req.params.id, 3, 128);
      if (!taskId) {
        res.status(400).json({
          ok: false,
          code: "INVALID_TASK_ID",
          error: "Invalid task ID.",
        });
        return;
      }
      const confirmNonIdempotent =
        isPlainObject(req.body) && req.body.confirm_non_idempotent_retry === true;
      const result = orchestrator.retryTask({
        taskId,
        actor: req.tejauraSession!.toPolicyActor(),
        confirmNonIdempotentRetry: confirmNonIdempotent,
        correlation_id: req.tejauraCorrelationId ?? "corr_task_retry",
      });
      if (!result.ok) {
        const status =
          result.code === "TASK_NOT_FOUND"
            ? 404
            : result.code === "NON_IDEMPOTENT_CONFIRMATION_REQUIRED" ||
                result.code === "TASK_NOT_RETRYABLE_STATUS"
              ? 409
              : 403;
        res.status(status).json(result);
        return;
      }
      res.json(result);
    },
  );

  app.get("/api/schedules", requireOwnerAuth("governance:read"), (_req: Request, res: Response) => {
    res.json({ ok: true, schedules: orchestrator.listSchedules() });
  });

  app.post(
    "/api/schedules",
    requireOwnerAuth("governance:write"),
    (req: AuthedRequest, res: Response) => {
      if (!isPlainObject(req.body) || !isPlainObject(req.body.task_template)) {
        res.status(400).json({
          ok: false,
          code: "INVALID_SCHEDULE_PAYLOAD",
          error: "Schedule payload and task_template object are required.",
        });
        return;
      }

      const name = sanitizeString(req.body.name, 2, 120);
      const description = sanitizeString(req.body.description, 2, 500);
      const intervalSeconds =
        typeof req.body.interval_seconds === "number" ? Math.round(req.body.interval_seconds) : 0;
      const tmplRaw = req.body.task_template;
      const tmplAction = sanitizeString(tmplRaw.action, 2, 80);
      const tmplTitle = sanitizeString(tmplRaw.title, 2, 140);
      const tmplDesc = sanitizeString(tmplRaw.description, 2, 1000);
      const tmplResource = sanitizeString(tmplRaw.resource_id, 2, 160);
      const tmplEnv = tmplRaw.environment as ExecutionEnvironment;
      const tmplAutonomy = tmplRaw.autonomy_level as AutonomyLevel;

      if (
        !name ||
        !description ||
        !tmplAction ||
        !tmplTitle ||
        !tmplDesc ||
        !tmplResource ||
        !VALID_ENVIRONMENTS.has(tmplEnv) ||
        !VALID_AUTONOMY.has(tmplAutonomy)
      ) {
        res.status(400).json({
          ok: false,
          code: "INVALID_SCHEDULE_FIELDS",
          error: "Invalid schedule or task_template fields.",
        });
        return;
      }

      const template: ScheduleTaskTemplate = {
        type: sanitizeString(tmplRaw.type, 2, 64) ?? tmplAction.replace(/:/g, "."),
        title: tmplTitle,
        description: tmplDesc,
        action: tmplAction,
        resource_id: tmplResource,
        environment: tmplEnv,
        autonomy_level: tmplAutonomy,
        declared_scopes: Array.isArray(tmplRaw.declared_scopes)
          ? tmplRaw.declared_scopes.filter(
              (s): s is string => typeof s === "string" && s.trim().length > 0,
            )
          : [],
        priority:
          typeof tmplRaw.priority === "number" && Number.isFinite(tmplRaw.priority)
            ? Math.min(100, Math.max(0, Math.round(tmplRaw.priority)))
            : 50,
        idempotent_action:
          typeof tmplRaw.idempotent_action === "boolean" ? tmplRaw.idempotent_action : true,
        max_retries:
          typeof tmplRaw.max_retries === "number" && Number.isFinite(tmplRaw.max_retries)
            ? Math.min(5, Math.max(0, Math.round(tmplRaw.max_retries)))
            : 0,
        timeout_ms:
          typeof tmplRaw.timeout_ms === "number" && Number.isFinite(tmplRaw.timeout_ms)
            ? Math.min(300_000, Math.max(500, Math.round(tmplRaw.timeout_ms)))
            : 30_000,
        input: isPlainObject(tmplRaw.input) ? tmplRaw.input : {},
      };

      const result = orchestrator.createSchedule(
        {
          name,
          description,
          interval_seconds: intervalSeconds,
          enabled: typeof req.body.enabled === "boolean" ? req.body.enabled : true,
          task_template: template,
        },
        req.tejauraSession!.toPolicyActor(),
        req.tejauraCorrelationId ?? "corr_sched_create",
      );

      if (!result.ok) {
        res.status(400).json(result);
        return;
      }
      res.status(201).json(result);
    },
  );

  app.post(
    "/api/schedules/:id/toggle",
    requireOwnerAuth("governance:write"),
    (req: AuthedRequest, res: Response) => {
      const scheduleId = sanitizeString(req.params.id, 3, 128);
      if (!scheduleId || !isPlainObject(req.body) || typeof req.body.enabled !== "boolean") {
        res.status(400).json({
          ok: false,
          code: "INVALID_SCHEDULE_TOGGLE",
          error: "Schedule ID and boolean enabled flag are required.",
        });
        return;
      }

      const result = orchestrator.toggleSchedule({
        scheduleId,
        enabled: req.body.enabled,
        actor: req.tejauraSession!.toPolicyActor(),
        correlation_id: req.tejauraCorrelationId ?? "corr_sched_toggle",
      });
      if (!result.ok) {
        res.status(result.code === "SCHEDULE_NOT_FOUND" ? 404 : 403).json(result);
        return;
      }
      res.json(result);
    },
  );

  app.get("/api/approvals", requireOwnerAuth("governance:read"), (_req: Request, res: Response) => {
    res.json({
      ok: true,
      approvals: orchestrator.listApprovals(),
    });
  });

  app.post(
    "/api/approvals/:id/decide",
    requireOwnerAuth("approval:decide"),
    (req: AuthedRequest, res: Response) => {
      const approvalId = sanitizeString(req.params.id, 3, 128);
      if (!approvalId || !isPlainObject(req.body)) {
        res.status(400).json({
          ok: false,
          code: "INVALID_APPROVAL_DECISION",
          error: "Approval ID and JSON decision body are required.",
        });
        return;
      }

      const decision = req.body.decision;
      const reason = sanitizeString(req.body.reason, 2, 500);
      if ((decision !== "approved" && decision !== "rejected") || !reason) {
        res.status(400).json({
          ok: false,
          code: "INVALID_APPROVAL_FIELDS",
          error: 'decision ("approved" | "rejected") and non-empty reason are required.',
        });
        return;
      }

      const existingApr = orchestrator.getApprovalService().getApproval(approvalId);
      const expectedVersion = parseIfMatchVersion(req.header("If-Match"));
      if (existingApr && expectedVersion !== null && expectedVersion !== existingApr.version) {
        res.status(409).json({
          ok: false,
          code: "VERSION_CONFLICT",
          error: `Approval version ${existingApr.version} does not match expected version ${expectedVersion}.`,
        });
        return;
      }
      if (existingApr && existingApr.task_id.startsWith("dtask_")) {
        const delegationRes = delegationEngine.decideDelegationApproval({
          approval_id: approvalId,
          decision,
          reviewer: req.tejauraSession!.toTrustedReviewerContext(),
          reason,
          decision_reason: reason,
          expected_version: expectedVersion ?? undefined,
          correlation_id: req.tejauraCorrelationId ?? "corr_approval_decide",
        });
        if (!delegationRes.ok) {
          res.status(delegationRes.code === "APPROVAL_NOT_FOUND" ? 404 : 409).json(delegationRes);
          return;
        }
        res.json({
          ok: true,
          approval: delegationRes.approval,
          delegation_task: delegationRes.task,
          task: null,
        });
        return;
      }
      if (existingApr && existingApr.task_id.startsWith("proj_")) {
        const projRes = management.decideProjectApproval({
          approval_id: approvalId,
          decision,
          reviewer: req.tejauraSession!.toTrustedReviewerContext(),
          reason,
          decision_reason: reason,
          expected_version: expectedVersion ?? undefined,
          correlation_id: req.tejauraCorrelationId ?? "corr_approval_decide",
        });
        if (!projRes.ok) {
          res.status(projRes.http_status).json({
            ok: false,
            code: projRes.code,
            error: projRes.error,
          });
          return;
        }
        res.json({
          ok: true,
          approval: projRes.data.approval,
          project: projRes.data.project,
          task: null,
        });
        return;
      }

      const result = orchestrator.decideApprovalAndResumeTask({
        approval_id: approvalId,
        decision,
        reviewer: req.tejauraSession!.toTrustedReviewerContext(),
        reason,
        decision_reason: reason,
        expected_version: expectedVersion ?? undefined,
        correlation_id: req.tejauraCorrelationId ?? "corr_approval_decide",
      });

      if (!result.ok) {
        const status =
          result.code === "APPROVAL_NOT_FOUND"
            ? 404
            : result.code === "APPROVAL_ALREADY_DECIDED" ||
                result.code === "APPROVAL_EXPIRED" ||
                result.code === "VERSION_CONFLICT"
              ? 409
              : 403;
        res.status(status).json(result);
        return;
      }

      if (result.approval) {
        res.setHeader("ETag", formatEtag(result.approval.id, result.approval.version ?? 1));
      }
      res.json(result);
    },
  );

  app.get("/api/models", requireOwnerAuth("governance:read"), (req: Request, res: Response) => {
    const rawLimit = typeof req.query.limit === "string" ? Number(req.query.limit) : 100;
    const rawOffset = typeof req.query.offset === "string" ? Number(req.query.offset) : 0;
    const limit = Number.isFinite(rawLimit)
      ? Math.min(250, Math.max(1, Math.round(rawLimit)))
      : 100;
    const offset = Number.isFinite(rawOffset) ? Math.max(0, Math.round(rawOffset)) : 0;
    const runtimeFilter =
      typeof req.query.runtime === "string" ? req.query.runtime.trim() : undefined;

    const paged = management.listManagedModels({
      runtimeType: runtimeFilter || undefined,
      limit,
      offset,
    });
    const models = paged.items.map((model) => ({
      ...model,
      breaker: lifecycle.getBreakerState(model.model_id),
    }));

    res.json({
      ok: true,
      primary_runtime: PRIMARY_LOCAL_RUNTIME,
      models,
      total: paged.total,
      limit,
      offset,
      compute_nodes: hardware.listNodes(),
      trusted_endpoints: runtime.listTrustedEndpoints().map((ep) => ({
        endpoint_id: ep.endpoint_id,
        runtime_type: ep.runtime_type,
        base_url: ep.base_url,
        node_id: ep.node_id,
        enabled: ep.enabled,
        requires_auth: ep.requires_auth ?? false,
        auth_token_env_var: ep.auth_token_env_var ?? null,
      })),
      lifecycle_stats: lifecycle.getStats(),
    });
  });

  app.post(
    "/api/models",
    requireOwnerAuth("model:registry:write"),
    (req: AuthedRequest, res: Response) => {
      if (!isPlainObject(req.body)) {
        res
          .status(400)
          .json({ ok: false, code: "INVALID_BODY", error: "Model payload must be a JSON object." });
        return;
      }
      const outcome = management.addOrUpdateModel(req.body, {
        actor: req.tejauraSession!.toPolicyActor(),
        correlation_id: req.tejauraCorrelationId ?? "corr_model_create",
      });
      if (!outcome.ok) {
        res
          .status(outcome.http_status)
          .json({ ok: false, code: outcome.code, error: outcome.error });
        return;
      }
      res.status(201).json({ ok: true, model: outcome.data });
    },
  );

  app.patch(
    "/api/models/:id",
    requireOwnerAuth("model:registry:write"),
    (req: AuthedRequest, res: Response) => {
      const modelId = sanitizeString(req.params.id, 2, 128);
      if (!modelId || !isPlainObject(req.body)) {
        res.status(400).json({
          ok: false,
          code: "INVALID_MODEL_UPDATE",
          error: "Valid model ID and JSON body required.",
        });
        return;
      }
      const currentModel = store.getManagedModel(modelId);
      const expectedVersion = parseIfMatchVersion(req.header("If-Match"));
      if (currentModel && expectedVersion !== null && expectedVersion !== currentModel.version) {
        res.status(409).json({
          ok: false,
          code: "VERSION_CONFLICT",
          error: `Model version ${currentModel.version} does not match expected version ${expectedVersion}.`,
        });
        return;
      }
      const outcome = management.addOrUpdateModel(
        req.body,
        {
          actor: req.tejauraSession!.toPolicyActor(),
          correlation_id: req.tejauraCorrelationId ?? "corr_model_update",
        },
        modelId,
      );
      if (!outcome.ok) {
        res
          .status(outcome.http_status)
          .json({ ok: false, code: outcome.code, error: outcome.error });
        return;
      }
      res.setHeader("ETag", formatEtag(outcome.data.model_id, outcome.data.version));
      res.json({ ok: true, model: outcome.data });
    },
  );

  app.delete(
    "/api/models/:id",
    requireOwnerAuth("model:registry:write"),
    (req: AuthedRequest, res: Response) => {
      const modelId = sanitizeString(req.params.id, 2, 128);
      if (!modelId) {
        res.status(400).json({ ok: false, code: "INVALID_MODEL_ID", error: "Invalid model ID." });
        return;
      }
      const currentModel = store.getManagedModel(modelId);
      const expectedVersion = parseIfMatchVersion(req.header("If-Match"));
      if (currentModel && expectedVersion !== null && expectedVersion !== currentModel.version) {
        res.status(409).json({
          ok: false,
          code: "VERSION_CONFLICT",
          error: `Model version ${currentModel.version} does not match expected version ${expectedVersion}.`,
        });
        return;
      }
      const outcome = management.deleteModel(modelId, {
        actor: req.tejauraSession!.toPolicyActor(),
        correlation_id: req.tejauraCorrelationId ?? "corr_model_delete",
      });
      if (!outcome.ok) {
        res
          .status(outcome.http_status)
          .json({ ok: false, code: outcome.code, error: outcome.error });
        return;
      }
      res.json({ ok: true, ...outcome.data });
    },
  );

  app.post(
    "/api/models/:id/toggle",
    requireOwnerAuth("model:registry:write"),
    (req: AuthedRequest, res: Response) => {
      const modelId = sanitizeString(req.params.id, 2, 128);
      if (!modelId || !isPlainObject(req.body) || typeof req.body.enabled !== "boolean") {
        res.status(400).json({
          ok: false,
          code: "INVALID_MODEL_TOGGLE",
          error: "Model ID and boolean enabled flag required.",
        });
        return;
      }
      const currentModel = store.getManagedModel(modelId);
      const expectedVersion = parseIfMatchVersion(req.header("If-Match"));
      if (currentModel && expectedVersion !== null && expectedVersion !== currentModel.version) {
        res.status(409).json({
          ok: false,
          code: "VERSION_CONFLICT",
          error: `Model version ${currentModel.version} does not match expected version ${expectedVersion}.`,
        });
        return;
      }
      const outcome = management.toggleModel(modelId, req.body.enabled, {
        actor: req.tejauraSession!.toPolicyActor(),
        correlation_id: req.tejauraCorrelationId ?? "corr_model_toggle",
      });
      if (!outcome.ok) {
        res
          .status(outcome.http_status)
          .json({ ok: false, code: outcome.code, error: outcome.error });
        return;
      }
      res.setHeader("ETag", formatEtag(outcome.data.model_id, outcome.data.version));
      res.json({ ok: true, model: outcome.data });
    },
  );

  app.post(
    "/api/models/:id/role",
    requireOwnerAuth("model:registry:write"),
    (req: AuthedRequest, res: Response) => {
      const modelId = sanitizeString(req.params.id, 2, 128);
      const role = isPlainObject(req.body) ? req.body.role : null;
      if (!modelId || (role !== "default" && role !== "backup")) {
        res.status(400).json({
          ok: false,
          code: "INVALID_MODEL_ROLE",
          error: 'Model ID and role ("default" | "backup") required.',
        });
        return;
      }
      const currentModel = store.getManagedModel(modelId);
      const expectedVersion = parseIfMatchVersion(req.header("If-Match"));
      if (currentModel && expectedVersion !== null && expectedVersion !== currentModel.version) {
        res.status(409).json({
          ok: false,
          code: "VERSION_CONFLICT",
          error: `Model version ${currentModel.version} does not match expected version ${expectedVersion}.`,
        });
        return;
      }
      const outcome = management.setModelRole(modelId, role, {
        actor: req.tejauraSession!.toPolicyActor(),
        correlation_id: req.tejauraCorrelationId ?? "corr_model_role",
      });
      if (!outcome.ok) {
        res
          .status(outcome.http_status)
          .json({ ok: false, code: outcome.code, error: outcome.error });
        return;
      }
      res.setHeader("ETag", formatEtag(outcome.data.model_id, outcome.data.version));
      res.json({ ok: true, model: outcome.data });
    },
  );

  app.post(
    "/api/models/:id/verify-install",
    requireOwnerAuth("model:registry:write"),
    async (req: AuthedRequest, res: Response) => {
      const modelId = sanitizeString(req.params.id, 2, 128);
      if (!modelId) {
        res.status(400).json({ ok: false, code: "INVALID_MODEL_ID", error: "Invalid model ID." });
        return;
      }
      const outcome = await management.verifyModelInstall(modelId, {
        actor: req.tejauraSession!.toPolicyActor(),
        correlation_id: req.tejauraCorrelationId ?? "corr_model_verify",
      });
      if (!outcome.ok) {
        res
          .status(outcome.http_status)
          .json({ ok: false, code: outcome.code, error: outcome.error });
        return;
      }
      res.json({ ok: true, model: outcome.data });
    },
  );

  app.post(
    "/api/models/:id/probe",
    requireOwnerAuth("model:discover:local"),
    async (req: Request, res: Response) => {
      const modelId = sanitizeString(req.params.id, 2, 128);
      if (!modelId) {
        res.status(400).json({
          ok: false,
          code: "INVALID_MODEL_ID",
          error: "Invalid model ID.",
        });
        return;
      }
      const probe = await lifecycle.checkAvailability(modelId, {
        probeRuntime: true,
        timeoutMs: 5000,
      });
      res.status(probe.code === "MODEL_NOT_FOUND" ? 404 : 200).json({
        ok: true,
        probe,
      });
    },
  );

  app.post(
    "/api/worker/tick",
    requireOwnerAuth("governance:write"),
    async (_req: Request, res: Response) => {
      const report = await orchestrator.runWorkerTick();
      res.json({ ok: true, report });
    },
  );

  app.get("/api/audit", requireOwnerAuth("audit:read"), (_req: Request, res: Response) => {
    if (auditStorage instanceof InMemoryAuditStorage) {
      const events = auditStorage.getEvents();
      res.json({
        ok: true,
        events: events.slice(-100).reverse(),
      });
      return;
    }

    if (auditStorage instanceof JsonlAuditStorage) {
      const filePath = auditStorage.getFilePath();
      if (!filePath || !fs.existsSync(filePath)) {
        res.json({ ok: true, events: [] });
        return;
      }
      const raw = fs.readFileSync(filePath, "utf8");
      const lines = raw
        .split("\n")
        .map((l) => l.trim())
        .filter(Boolean)
        .slice(-100)
        .reverse();
      const events = lines.map((line) => JSON.parse(line) as unknown);
      res.json({ ok: true, events });
      return;
    }

    res.json({ ok: true, events: [] });
  });

  // -------------------- Stage 4 Sandboxed Agent Execution Routes --------------------

  app.get(
    "/api/execution/adapters",
    requireOwnerAuth("governance:read"),
    (_req: Request, res: Response) => {
      res.json({
        ok: true,
        adapters: executionEngine.listAdapters(),
      });
    },
  );

  app.get(
    "/api/execution/jobs",
    requireOwnerAuth("governance:read"),
    (req: Request, res: Response) => {
      const statusParam =
        typeof req.query.status === "string" ? req.query.status.trim() : undefined;
      const taskId = typeof req.query.task_id === "string" ? req.query.task_id.trim() : undefined;
      const agentId =
        typeof req.query.agent_id === "string" ? req.query.agent_id.trim() : undefined;
      const rawLimit = typeof req.query.limit === "string" ? Number(req.query.limit) : 100;
      const limit = Number.isFinite(rawLimit)
        ? Math.min(250, Math.max(1, Math.round(rawLimit)))
        : 100;

      const validStatuses = new Set(["queued", "running", "completed", "failed", "cancelled"]);
      if (statusParam && !validStatuses.has(statusParam)) {
        res.status(400).json({
          ok: false,
          code: "INVALID_JOB_STATUS",
          error: `Unsupported execution job status "${statusParam}".`,
        });
        return;
      }

      res.json({
        ok: true,
        jobs: executionEngine.listJobs({
          status: statusParam as Parameters<AgentExecutionEngine["listJobs"]>[0] extends infer F
            ? F extends { status?: infer S }
              ? S
              : never
            : never,
          taskId,
          agentId,
          limit,
        }),
      });
    },
  );

  app.get(
    "/api/execution/jobs/:id",
    requireOwnerAuth("governance:read"),
    (req: Request, res: Response) => {
      const jobId = sanitizeString(req.params.id, 3, 128);
      if (!jobId) {
        res.status(400).json({
          ok: false,
          code: "INVALID_JOB_ID",
          error: "Invalid execution job ID.",
        });
        return;
      }
      const job = executionEngine.getJob(jobId);
      if (!job) {
        res.status(404).json({
          ok: false,
          code: "JOB_NOT_FOUND",
          error: `Execution job "${jobId}" was not found.`,
        });
        return;
      }
      res.json({
        ok: true,
        job,
        logs: executionEngine.listExecutionLogs({ jobId }),
      });
    },
  );

  app.post(
    "/api/execution/jobs/:id/cancel",
    requireOwnerAuth("governance:write"),
    (req: AuthedRequest, res: Response) => {
      const jobId = sanitizeString(req.params.id, 3, 128);
      if (!jobId) {
        res.status(400).json({
          ok: false,
          code: "INVALID_JOB_ID",
          error: "Invalid execution job ID.",
        });
        return;
      }
      const reason =
        isPlainObject(req.body) && typeof req.body.reason === "string"
          ? req.body.reason.trim().slice(0, 300)
          : "Cancelled by owner from control plane.";

      const result = executionEngine.cancelJob({
        jobId,
        actor: req.tejauraSession!.toPolicyActor(),
        reason,
        correlation_id: req.tejauraCorrelationId ?? "corr_exec_job_cancel",
      });
      if (!result.ok) {
        const status =
          result.code === "JOB_NOT_FOUND"
            ? 404
            : result.code === "JOB_ALREADY_TERMINAL"
              ? 409
              : 403;
        res.status(status).json(result);
        return;
      }
      res.json(result);
    },
  );

  app.get("/api/execution/logs", requireOwnerAuth("audit:read"), (req: Request, res: Response) => {
    const jobId = typeof req.query.job_id === "string" ? req.query.job_id.trim() : undefined;
    const taskId = typeof req.query.task_id === "string" ? req.query.task_id.trim() : undefined;
    const agentId = typeof req.query.agent_id === "string" ? req.query.agent_id.trim() : undefined;
    const rawLimit = typeof req.query.limit === "string" ? Number(req.query.limit) : 100;
    const limit = Number.isFinite(rawLimit)
      ? Math.min(250, Math.max(1, Math.round(rawLimit)))
      : 100;

    res.json({
      ok: true,
      logs: executionEngine.listExecutionLogs({
        jobId,
        taskId,
        agentId,
        limit,
      }),
    });
  });

  // -------------------- Stage 4.5 Owner Management Center Routes --------------------

  app.get("/api/agents", requireOwnerAuth("governance:read"), (req: Request, res: Response) => {
    const department =
      typeof req.query.department === "string" ? req.query.department.trim() : undefined;
    const status = typeof req.query.status === "string" ? req.query.status.trim() : undefined;
    const rawLimit = typeof req.query.limit === "string" ? Number(req.query.limit) : 50;
    const rawOffset = typeof req.query.offset === "string" ? Number(req.query.offset) : 0;
    const limit = Number.isFinite(rawLimit) ? Math.min(250, Math.max(1, Math.round(rawLimit))) : 50;
    const offset = Number.isFinite(rawOffset) ? Math.max(0, Math.round(rawOffset)) : 0;
    const paged = management.listAgents({ department, status, limit, offset });
    res.json({
      ok: true,
      agents: paged.items,
      total: paged.total,
      limit,
      offset,
    });
  });

  app.post(
    "/api/agents",
    requireOwnerAuth("governance:write"),
    (req: AuthedRequest, res: Response) => {
      if (!isPlainObject(req.body)) {
        res
          .status(400)
          .json({ ok: false, code: "INVALID_BODY", error: "Agent payload must be a JSON object." });
        return;
      }
      const outcome = management.createOrUpdateAgent(req.body, {
        actor: req.tejauraSession!.toPolicyActor(),
        correlation_id: req.tejauraCorrelationId ?? "corr_agent_create",
      });
      if (!outcome.ok) {
        res
          .status(outcome.http_status)
          .json({ ok: false, code: outcome.code, error: outcome.error });
        return;
      }
      res.status(201).json({ ok: true, agent: outcome.data });
    },
  );

  app.patch(
    "/api/agents/:id",
    requireOwnerAuth("governance:write"),
    (req: AuthedRequest, res: Response) => {
      const agentId = sanitizeString(req.params.id, 2, 128);
      if (!agentId || !isPlainObject(req.body)) {
        res.status(400).json({
          ok: false,
          code: "INVALID_AGENT_UPDATE",
          error: "Valid agent ID and JSON body required.",
        });
        return;
      }
      const currentAgent = store.getManagedAgent(agentId);
      const expectedVersion = parseIfMatchVersion(req.header("If-Match"));
      if (currentAgent && expectedVersion !== null && expectedVersion !== currentAgent.version) {
        res.status(409).json({
          ok: false,
          code: "VERSION_CONFLICT",
          error: `Agent version ${currentAgent.version} does not match expected version ${expectedVersion}.`,
        });
        return;
      }
      const outcome = management.createOrUpdateAgent(
        req.body,
        {
          actor: req.tejauraSession!.toPolicyActor(),
          correlation_id: req.tejauraCorrelationId ?? "corr_agent_update",
        },
        agentId,
      );
      if (!outcome.ok) {
        res
          .status(outcome.http_status)
          .json({ ok: false, code: outcome.code, error: outcome.error });
        return;
      }
      res.setHeader("ETag", formatEtag(outcome.data.id, outcome.data.version));
      res.json({ ok: true, agent: outcome.data });
    },
  );

  app.post(
    "/api/agents/:id/status",
    requireOwnerAuth("governance:write"),
    (req: AuthedRequest, res: Response) => {
      const agentId = sanitizeString(req.params.id, 2, 128);
      if (!agentId || !isPlainObject(req.body) || typeof req.body.status !== "string") {
        res.status(400).json({
          ok: false,
          code: "INVALID_AGENT_STATUS",
          error: "Agent ID and status required.",
        });
        return;
      }
      const enabled =
        typeof req.body.enabled === "boolean" ? req.body.enabled : req.body.status === "active";
      const currentAgent = store.getManagedAgent(agentId);
      const expectedVersion = parseIfMatchVersion(req.header("If-Match"));
      if (currentAgent && expectedVersion !== null && expectedVersion !== currentAgent.version) {
        res.status(409).json({
          ok: false,
          code: "VERSION_CONFLICT",
          error: `Agent version ${currentAgent.version} does not match expected version ${expectedVersion}.`,
        });
        return;
      }
      const outcome = management.setAgentStatus(
        agentId,
        req.body.status as Parameters<ManagementService["setAgentStatus"]>[1],
        enabled,
        {
          actor: req.tejauraSession!.toPolicyActor(),
          correlation_id: req.tejauraCorrelationId ?? "corr_agent_status",
        },
      );
      if (!outcome.ok) {
        res
          .status(outcome.http_status)
          .json({ ok: false, code: outcome.code, error: outcome.error });
        return;
      }
      res.setHeader("ETag", formatEtag(outcome.data.id, outcome.data.version));
      res.json({ ok: true, agent: outcome.data });
    },
  );

  app.get(
    "/api/agents/:id/history",
    requireOwnerAuth("governance:read"),
    (req: Request, res: Response) => {
      const agentId = sanitizeString(req.params.id, 2, 128);
      if (!agentId) {
        res.status(400).json({ ok: false, code: "INVALID_AGENT_ID", error: "Invalid agent ID." });
        return;
      }
      const outcome = management.getAgentHistory(agentId);
      if (!outcome.ok) {
        res
          .status(outcome.http_status)
          .json({ ok: false, code: outcome.code, error: outcome.error });
        return;
      }
      res.json({ ok: true, ...outcome.data });
    },
  );

  app.get("/api/workers", requireOwnerAuth("governance:read"), (req: Request, res: Response) => {
    const rawLimit = typeof req.query.limit === "string" ? Number(req.query.limit) : 50;
    const rawOffset = typeof req.query.offset === "string" ? Number(req.query.offset) : 0;
    const limit = Number.isFinite(rawLimit) ? Math.min(250, Math.max(1, Math.round(rawLimit))) : 50;
    const offset = Number.isFinite(rawOffset) ? Math.max(0, Math.round(rawOffset)) : 0;
    const paged = management.listWorkers(limit, offset);
    res.json({
      ok: true,
      workers: paged.items,
      total: paged.total,
      limit,
      offset,
    });
  });

  app.post(
    "/api/workers",
    requireOwnerAuth("governance:write"),
    (req: AuthedRequest, res: Response) => {
      if (!isPlainObject(req.body)) {
        res.status(400).json({
          ok: false,
          code: "INVALID_BODY",
          error: "Worker payload must be a JSON object.",
        });
        return;
      }
      const outcome = management.registerOrUpdateWorker(
        req.body,
        {
          actor: req.tejauraSession!.toPolicyActor(),
          correlation_id: req.tejauraCorrelationId ?? "corr_worker_create",
        },
        undefined,
        typeof req.body.approval_id === "string" ? req.body.approval_id : undefined,
      );
      if (!outcome.ok) {
        sendManagementError(res, outcome);
        return;
      }
      res.status(201).json({ ok: true, worker: outcome.data });
    },
  );

  app.patch(
    "/api/workers/:id",
    requireOwnerAuth("governance:write"),
    (req: AuthedRequest, res: Response) => {
      const workerId = sanitizeString(req.params.id, 2, 128);
      if (!workerId || !isPlainObject(req.body)) {
        res.status(400).json({
          ok: false,
          code: "INVALID_WORKER_UPDATE",
          error: "Worker ID and JSON body required.",
        });
        return;
      }
      const outcome = management.registerOrUpdateWorker(
        req.body,
        {
          actor: req.tejauraSession!.toPolicyActor(),
          correlation_id: req.tejauraCorrelationId ?? "corr_worker_update",
        },
        workerId,
        typeof req.body.approval_id === "string" ? req.body.approval_id : undefined,
      );
      if (!outcome.ok) {
        sendManagementError(res, outcome);
        return;
      }
      res.json({ ok: true, worker: outcome.data });
    },
  );

  app.post(
    "/api/workers/:id/toggle",
    requireOwnerAuth("governance:write"),
    (req: AuthedRequest, res: Response) => {
      const workerId = sanitizeString(req.params.id, 2, 128);
      if (!workerId || !isPlainObject(req.body) || typeof req.body.enabled !== "boolean") {
        res.status(400).json({
          ok: false,
          code: "INVALID_WORKER_TOGGLE",
          error: "Worker ID and boolean enabled flag required.",
        });
        return;
      }
      const outcome = management.toggleWorker(
        workerId,
        req.body.enabled,
        {
          actor: req.tejauraSession!.toPolicyActor(),
          correlation_id: req.tejauraCorrelationId ?? "corr_worker_toggle",
        },
        typeof req.body.approval_id === "string" ? req.body.approval_id : undefined,
      );
      if (!outcome.ok) {
        sendManagementError(res, outcome);
        return;
      }
      res.json({ ok: true, worker: outcome.data });
    },
  );

  app.post(
    "/api/workers/:id/probe",
    requireOwnerAuth("model:discover:local"),
    async (req: AuthedRequest, res: Response) => {
      const workerId = sanitizeString(req.params.id, 2, 128);
      if (!workerId) {
        res.status(400).json({ ok: false, code: "INVALID_WORKER_ID", error: "Invalid worker ID." });
        return;
      }
      const outcome = await management.probeWorker(workerId, {
        actor: req.tejauraSession!.toPolicyActor(),
        correlation_id: req.tejauraCorrelationId ?? "corr_worker_probe",
      });
      if (!outcome.ok) {
        res
          .status(outcome.http_status)
          .json({ ok: false, code: outcome.code, error: outcome.error });
        return;
      }
      res.json({ ok: true, worker: outcome.data });
    },
  );

  app.delete(
    "/api/workers/:id",
    requireOwnerAuth("governance:write"),
    (req: AuthedRequest, res: Response) => {
      const workerId = sanitizeString(req.params.id, 2, 128);
      if (!workerId) {
        res.status(400).json({ ok: false, code: "INVALID_WORKER_ID", error: "Invalid worker ID." });
        return;
      }
      const approvalId =
        typeof req.query.approval_id === "string"
          ? req.query.approval_id
          : isPlainObject(req.body) && typeof req.body.approval_id === "string"
            ? req.body.approval_id
            : undefined;
      const outcome = management.deleteWorker(
        workerId,
        {
          actor: req.tejauraSession!.toPolicyActor(),
          correlation_id: req.tejauraCorrelationId ?? "corr_worker_delete",
        },
        approvalId,
      );
      if (!outcome.ok) {
        sendManagementError(res, outcome);
        return;
      }
      res.json({ ok: true, ...outcome.data });
    },
  );

  app.get(
    "/api/projects",
    requireOwnerAuth("governance:read"),
    (req: AuthedRequest, res: Response) => {
      const environment =
        typeof req.query.environment === "string" ? req.query.environment.trim() : undefined;
      const rawLimit = typeof req.query.limit === "string" ? Number(req.query.limit) : 50;
      const rawOffset = typeof req.query.offset === "string" ? Number(req.query.offset) : 0;
      const limit = Number.isFinite(rawLimit)
        ? Math.min(250, Math.max(1, Math.round(rawLimit)))
        : 50;
      const offset = Number.isFinite(rawOffset) ? Math.max(0, Math.round(rawOffset)) : 0;
      const paged = management.listProjects({ environment, limit, offset });
      const ownerId = req.tejauraSession!.owner_id;
      res.json({
        ok: true,
        projects: paged.items.map((project) => {
          const canonical = projectStore.getProjectByManagedId(ownerId, project.project_id);
          return {
            ...project,
            canonical_project_id: canonical?.project_id ?? null,
            canonical_status: canonical?.status ?? null,
          };
        }),
        total: paged.total,
        limit,
        offset,
      });
    },
  );

  app.post(
    "/api/projects",
    requireOwnerAuth("governance:write"),
    (req: AuthedRequest, res: Response) => {
      if (!isPlainObject(req.body)) {
        res.status(400).json({
          ok: false,
          code: "INVALID_BODY",
          error: "Project payload must be a JSON object.",
        });
        return;
      }
      const outcome = management.createOrUpdateProject(req.body, {
        actor: req.tejauraSession!.toPolicyActor(),
        correlation_id: req.tejauraCorrelationId ?? "corr_proj_create",
      });
      if (!outcome.ok) {
        res
          .status(outcome.http_status)
          .json({ ok: false, code: outcome.code, error: outcome.error });
        return;
      }
      const canonical = projectService.ensureManagedProject(outcome.data, {
        actor: req.tejauraSession!.toPolicyActor(),
        correlation_id: req.tejauraCorrelationId ?? "corr_proj_canonical",
      });
      res.status(201).json({
        ok: true,
        project: outcome.data,
        canonical_project: canonical.ok ? canonical.data : null,
      });
    },
  );

  app.patch(
    "/api/projects/:id",
    requireOwnerAuth("governance:write"),
    (req: AuthedRequest, res: Response) => {
      const projectId = sanitizeString(req.params.id, 2, 128);
      if (!projectId || !isPlainObject(req.body)) {
        res.status(400).json({
          ok: false,
          code: "INVALID_PROJECT_UPDATE",
          error: "Project ID and JSON body required.",
        });
        return;
      }
      const currentProject = store.getManagedProject(projectId);
      const expectedVersion = parseIfMatchVersion(req.header("If-Match"));
      if (
        currentProject &&
        expectedVersion !== null &&
        expectedVersion !== currentProject.version
      ) {
        res.status(409).json({
          ok: false,
          code: "VERSION_CONFLICT",
          error: `Project version ${currentProject.version} does not match expected version ${expectedVersion}.`,
        });
        return;
      }
      const canonicalStatus = req.body.canonical_status;
      if (
        canonicalStatus !== undefined &&
        !PROJECT_STATUSES.includes(canonicalStatus as ProjectRecord["status"])
      ) {
        res.status(400).json({
          ok: false,
          code: "INVALID_PROJECT_STATUS",
          error: "canonical_status is not supported.",
        });
        return;
      }
      const outcome = management.createOrUpdateProject(
        req.body,
        {
          actor: req.tejauraSession!.toPolicyActor(),
          correlation_id: req.tejauraCorrelationId ?? "corr_proj_update",
        },
        projectId,
      );
      if (!outcome.ok) {
        res
          .status(outcome.http_status)
          .json({ ok: false, code: outcome.code, error: outcome.error });
        return;
      }
      const canonical = projectService.ensureManagedProject(outcome.data, {
        actor: req.tejauraSession!.toPolicyActor(),
        correlation_id: req.tejauraCorrelationId ?? "corr_proj_canonical",
      });
      let canonicalProject = canonical.ok ? canonical.data : null;
      if (canonicalProject && canonicalStatus !== undefined) {
        const statusUpdate = projectService.updateProject(
          {
            project_id: canonicalProject.project_id,
            expected_version: canonicalProject.version,
            status: canonicalStatus as ProjectRecord["status"],
          },
          {
            actor: req.tejauraSession!.toPolicyActor(),
            correlation_id: req.tejauraCorrelationId ?? "corr_proj_canonical_status",
          },
        );
        if (!statusUpdate.ok) {
          res.status(statusUpdate.http_status).json({
            ok: false,
            code: statusUpdate.code,
            error: statusUpdate.error,
          });
          return;
        }
        canonicalProject = statusUpdate.data;
      }
      res.setHeader("ETag", formatEtag(outcome.data.project_id, outcome.data.version));
      res.json({
        ok: true,
        project: outcome.data,
        canonical_project: canonicalProject,
      });
    },
  );

  app.post(
    "/api/projects/:id/deploy",
    requireOwnerAuth("governance:write"),
    (req: AuthedRequest, res: Response) => {
      const projectId = sanitizeString(req.params.id, 2, 128);
      if (!projectId) {
        res
          .status(400)
          .json({ ok: false, code: "INVALID_PROJECT_ID", error: "Invalid project ID." });
        return;
      }
      const bodyObj = isPlainObject(req.body) ? req.body : {};
      const currentProject = store.getManagedProject(projectId);
      const expectedVersion = parseIfMatchVersion(req.header("If-Match"));
      if (
        currentProject &&
        expectedVersion !== null &&
        expectedVersion !== currentProject.version
      ) {
        res.status(409).json({
          ok: false,
          code: "VERSION_CONFLICT",
          error: `Project version ${currentProject.version} does not match expected version ${expectedVersion}.`,
        });
        return;
      }
      const targetEnvironment =
        typeof bodyObj.target_environment === "string"
          ? (bodyObj.target_environment as ExecutionEnvironment)
          : currentProject?.environment;
      if (targetEnvironment === "production") {
        const releaseId =
          typeof bodyObj.assurance_release_id === "string" ? bodyObj.assurance_release_id : "";
        if (!releaseId) {
          res.status(403).json({
            ok: false,
            code: "ASSURANCE_GATE_REQUIRED",
            error:
              "Production deployment requires an approved production assurance release (assurance_release_id).",
          });
          return;
        }
        const gate = assurance.assertApprovedForDeploy({
          ownerId: req.tejauraSession!.owner_id,
          releaseId,
          projectId,
          artifactHash: typeof bodyObj.artifact_hash === "string" ? bodyObj.artifact_hash : null,
        });
        if (!gate.ok) {
          res.status(gate.http_status ?? 403).json({
            ok: false,
            code: gate.code,
            error: gate.error,
          });
          return;
        }
      }
      const outcome = management.deployProject(
        projectId,
        {
          target_environment: targetEnvironment,
          notes: typeof bodyObj.notes === "string" ? bodyObj.notes : undefined,
          approval_id: typeof bodyObj.approval_id === "string" ? bodyObj.approval_id : undefined,
          assurance_release_id:
            typeof bodyObj.assurance_release_id === "string"
              ? bodyObj.assurance_release_id
              : undefined,
          artifact_hash:
            typeof bodyObj.artifact_hash === "string" ? bodyObj.artifact_hash : undefined,
        },
        {
          actor: req.tejauraSession!.toPolicyActor(),
          correlation_id: req.tejauraCorrelationId ?? "corr_proj_deploy",
        },
      );
      if (!outcome.ok) {
        res
          .status(outcome.http_status)
          .json({ ok: false, code: outcome.code, error: outcome.error });
        return;
      }
      res.setHeader(
        "ETag",
        formatEtag(outcome.data.project.project_id, outcome.data.project.version),
      );
      res.json({ ok: true, ...outcome.data });
    },
  );

  app.delete(
    "/api/projects/:id",
    requireOwnerAuth("governance:write"),
    (req: AuthedRequest, res: Response) => {
      const projectId = sanitizeString(req.params.id, 2, 128);
      if (!projectId) {
        res
          .status(400)
          .json({ ok: false, code: "INVALID_PROJECT_ID", error: "Invalid project ID." });
        return;
      }
      const currentProject = store.getManagedProject(projectId);
      const expectedVersion = parseIfMatchVersion(req.header("If-Match"));
      if (
        currentProject &&
        expectedVersion !== null &&
        expectedVersion !== currentProject.version
      ) {
        res.status(409).json({
          ok: false,
          code: "VERSION_CONFLICT",
          error: `Project version ${currentProject.version} does not match expected version ${expectedVersion}.`,
        });
        return;
      }
      const canonical = projectService.resolveProject(projectId, {
        actor: req.tejauraSession!.toPolicyActor(),
        correlation_id: req.tejauraCorrelationId ?? "corr_proj_delete_canonical",
      });
      if (canonical.ok) {
        const activeMissions = missionStore
          .listActiveMissions(req.tejauraSession!.owner_id)
          .filter(
            (mission) =>
              mission.project_id === canonical.data.project_id ||
              mission.project_id === canonical.data.managed_project_id,
          );
        if (activeMissions.length > 0) {
          res.status(409).json({
            ok: false,
            code: "PROJECT_HAS_ACTIVE_MISSIONS",
            error: `Project has ${activeMissions.length} active mission(s). Cancel or complete them first.`,
          });
          return;
        }
        if (canonical.data.status !== "archived") {
          const archived = projectService.updateProject(
            {
              project_id: canonical.data.project_id,
              expected_version: canonical.data.version,
              status: "archived",
            },
            {
              actor: req.tejauraSession!.toPolicyActor(),
              correlation_id: req.tejauraCorrelationId ?? "corr_proj_delete_archive",
            },
          );
          if (!archived.ok) {
            res.status(archived.http_status).json({
              ok: false,
              code: archived.code,
              error: archived.error,
            });
            return;
          }
        }
      }
      const outcome = management.deleteProject(projectId, {
        actor: req.tejauraSession!.toPolicyActor(),
        correlation_id: req.tejauraCorrelationId ?? "corr_proj_delete",
      });
      if (!outcome.ok) {
        res
          .status(outcome.http_status)
          .json({ ok: false, code: outcome.code, error: outcome.error });
        return;
      }
      res.json({ ok: true, ...outcome.data });
    },
  );

  app.get(
    "/api/system/admin",
    requireOwnerAuth("governance:read"),
    (_req: Request, res: Response) => {
      res.json({
        ok: true,
        admin: management.getSystemAdminOverview(),
      });
    },
  );

  app.patch(
    "/api/system/config",
    requireOwnerAuth("governance:write"),
    (req: AuthedRequest, res: Response) => {
      if (!isPlainObject(req.body)) {
        res.status(400).json({
          ok: false,
          code: "INVALID_BODY",
          error: "System configuration payload must be a JSON object.",
        });
        return;
      }
      const outcome = management.updateRuntimeSystemConfig(req.body, {
        actor: req.tejauraSession!.toPolicyActor(),
        correlation_id: req.tejauraCorrelationId ?? "corr_sys_cfg",
      });
      if (!outcome.ok) {
        res
          .status(outcome.http_status)
          .json({ ok: false, code: outcome.code, error: outcome.error });
        return;
      }
      res.json({ ok: true, config: outcome.data });
    },
  );

  app.get(
    "/api/stage46/overview",
    requireOwnerAuth("governance:read"),
    async (_req: Request, res: Response) => {
      try {
        const overview = await delegationEngine.getOverview();
        res.json({ ok: true, ...overview });
      } catch (err) {
        res.status(500).json({
          ok: false,
          code: "STAGE46_OVERVIEW_FAILED",
          error: "Unable to load Stage 4.6 overview.",
        });
      }
    },
  );

  app.get(
    "/api/stage46/agents",
    requireOwnerAuth("governance:read"),
    async (_req: Request, res: Response) => {
      try {
        res.json({
          ok: true,
          agents: delegationEngine.listAgents(),
          sandbox: await delegationEngine.getSandboxCapabilities(),
        });
      } catch {
        res.status(500).json({
          ok: false,
          code: "STAGE46_AGENTS_FAILED",
          error: "Unable to load Stage 4.6 agent and sandbox state.",
        });
      }
    },
  );

  app.get(
    "/api/stage46/metrics",
    requireOwnerAuth("governance:read"),
    (_req: Request, res: Response) => {
      res.json({
        ok: true,
        metrics: delegationEngine.getQueueMetrics(),
        alerts: delegationEngine.listAlerts(50),
        workers: delegationEngine.listWorkerHeartbeats(),
      });
    },
  );

  app.get(
    "/api/stage46/projects",
    requireOwnerAuth("governance:read"),
    (_req: Request, res: Response) => {
      res.json({ ok: true, projects: delegationEngine.listProjects(50) });
    },
  );

  app.post(
    "/api/stage46/projects",
    requireOwnerAuth("governance:write"),
    (req: AuthedRequest, res: Response) => {
      if (!isPlainObject(req.body)) {
        res.status(400).json({
          ok: false,
          code: "INVALID_OBJECTIVE_BODY",
          error: "JSON body is required.",
        });
        return;
      }
      const name = sanitizeString(req.body.name, 2, 160);
      const objective = sanitizeString(req.body.objective, 8, 4000);
      if (!name || !objective) {
        res.status(400).json({
          ok: false,
          code: "INVALID_OBJECTIVE_FIELDS",
          error: "Project name (2-160 chars) and objective (8-4000 chars) are required.",
        });
        return;
      }
      const environment =
        req.body.environment === "sandbox" ||
        req.body.environment === "local" ||
        req.body.environment === "staging" ||
        req.body.environment === "production"
          ? req.body.environment
          : "local";
      if (environment === "production") {
        res.status(400).json({
          ok: false,
          code: "OBJECTIVE_PRODUCTION_NOT_SUPPORTED",
          error:
            "Stage 4.6 objectives run in sandbox/local. Production actions require separate approval.",
        });
        return;
      }
      const requestContext = isPlainObject(req.body.context) ? { ...req.body.context } : {};
      const ownerId = req.tejauraSession!.owner_id;
      const ownerPreferences = personalization.missionPreferences(ownerId);
      if (Object.keys(ownerPreferences).length > 0) {
        requestContext.owner_preferences = ownerPreferences;
      }
      try {
        const selection = contextService.retrieve(
          {
            actor: req.tejauraSession!.toPolicyActor(),
            owner_id: ownerId,
            correlation_id: req.tejauraCorrelationId ?? "corr_stage46_objective",
          },
          {
            query: objective,
            limit: 8,
            max_chars: 4_000,
            include_restricted: true,
            categories: ["owner", "project", "business"],
          },
        );
        if (selection.entries.length > 0) {
          requestContext.relevant_memory = selection.entries.map((entry) => ({
            entry_id: entry.entry_id,
            category: entry.memory_category,
            title: entry.title,
            content: entry.content,
            verification: entry.verification_status,
            confidence: entry.confidence,
            project_id: entry.project_id,
          }));
        }
      } catch {
        // Mission creation must not depend on memory availability.
      }
      const result = delegationEngine.createObjective(
        {
          name,
          objective,
          context: requestContext,
          environment,
          idempotency_key:
            typeof req.body.idempotency_key === "string"
              ? req.body.idempotency_key.slice(0, 128)
              : undefined,
        },
        {
          actor: req.tejauraSession!.toPolicyActor(),
          correlation_id: req.tejauraCorrelationId ?? "corr_stage46_objective",
        },
      );
      if (!result.ok) {
        res.status(400).json(result);
        return;
      }
      try {
        personalization.observe(
          {
            actor: req.tejauraSession!.toPolicyActor(),
            owner_id: ownerId,
            correlation_id: req.tejauraCorrelationId ?? "corr_stage46_objective",
          },
          { category: "workflow", key: "workflow.mission", value: "created" },
        );
      } catch {
        // Personalisation signals are best-effort.
      }
      res.status(201).json({ ok: true, ...result.data });
    },
  );

  app.get(
    "/api/stage46/projects/:id",
    requireOwnerAuth("governance:read"),
    (req: Request, res: Response) => {
      const projectId = sanitizeString(req.params.id, 3, 128);
      if (!projectId) {
        res
          .status(400)
          .json({ ok: false, code: "INVALID_PROJECT_ID", error: "Invalid project ID." });
        return;
      }
      const project = delegationEngine.getProject(projectId);
      if (!project) {
        res.status(404).json({ ok: false, code: "PROJECT_NOT_FOUND", error: "Project not found." });
        return;
      }
      res.json({
        ok: true,
        project,
        tasks: delegationEngine.listTasks({ projectId, limit: 200 }),
      });
    },
  );

  app.get(
    "/api/stage46/projects/:id/orchestration",
    requireOwnerAuth("governance:read"),
    (req: Request, res: Response) => {
      const projectId = sanitizeString(req.params.id, 3, 128);
      if (!projectId) {
        res
          .status(400)
          .json({ ok: false, code: "INVALID_PROJECT_ID", error: "Invalid project ID." });
        return;
      }
      const snapshot = delegationEngine.getProjectOrchestrationSnapshot(projectId);
      if (!snapshot) {
        res.status(404).json({ ok: false, code: "PROJECT_NOT_FOUND", error: "Project not found." });
        return;
      }
      res.json({
        ok: true,
        orchestration: snapshot,
      });
    },
  );

  app.get(
    "/api/v1/instincts",
    requireOwnerAuth("governance:read"),
    (req: AuthedRequest, res: Response) => {
      const ownerId = req.tejauraSession!.owner_id;
      const scope =
        typeof req.query.scope === "string" &&
        (INSTINCT_SCOPES as readonly string[]).includes(req.query.scope)
          ? (req.query.scope as (typeof INSTINCT_SCOPES)[number])
          : undefined;
      const reviewStatus =
        typeof req.query.review_status === "string" &&
        (INSTINCT_REVIEW_STATUSES as readonly string[]).includes(req.query.review_status)
          ? (req.query.review_status as (typeof INSTINCT_REVIEW_STATUSES)[number])
          : undefined;
      const projectId =
        typeof req.query.project_id === "string" && req.query.project_id.trim().length > 0
          ? req.query.project_id.trim()
          : undefined;
      const instincts = instinctService.listInstincts({
        owner_id: ownerId,
        scope,
        project_id: projectId,
        review_status: reviewStatus,
      });
      res.json({ ok: true, instincts });
    },
  );

  app.post(
    "/api/v1/instincts",
    requireOwnerAuth("governance:write"),
    (req: AuthedRequest, res: Response) => {
      if (!isPlainObject(req.body)) {
        res.status(400).json({ ok: false, code: "INVALID_BODY", error: "JSON body required." });
        return;
      }
      const ownerId = req.tejauraSession!.owner_id;
      const scope =
        typeof req.body.scope === "string" &&
        (INSTINCT_SCOPES as readonly string[]).includes(req.body.scope)
          ? (req.body.scope as (typeof INSTINCT_SCOPES)[number])
          : null;
      if (!scope) {
        res
          .status(400)
          .json({ ok: false, code: "INVALID_SCOPE", error: "Valid scope is required." });
        return;
      }
      const evidenceRefs = Array.isArray(req.body.evidence_refs)
        ? req.body.evidence_refs.filter((item): item is string => typeof item === "string")
        : [];
      const result = instinctService.recordOrReinforce({
        owner_id: ownerId,
        scope,
        project_id: typeof req.body.project_id === "string" ? req.body.project_id : null,
        domain: typeof req.body.domain === "string" ? req.body.domain : "",
        pattern: typeof req.body.pattern === "string" ? req.body.pattern : "",
        action: typeof req.body.action === "string" ? req.body.action : "",
        evidence_refs: evidenceRefs,
        initial_confidence:
          typeof req.body.initial_confidence === "number" ? req.body.initial_confidence : undefined,
        decay_rate: typeof req.body.decay_rate === "number" ? req.body.decay_rate : undefined,
      });
      if (!result.ok) {
        res.status(400).json(result);
        return;
      }
      res.status(result.reinforced ? 200 : 201).json(result);
    },
  );

  app.post(
    "/api/v1/instincts/decay",
    requireOwnerAuth("governance:write"),
    (req: AuthedRequest, res: Response) => {
      const ownerId = req.tejauraSession!.owner_id;
      const nowIso =
        isPlainObject(req.body) && typeof req.body.now_iso === "string"
          ? req.body.now_iso
          : undefined;
      const report = instinctService.applyDecay(ownerId, nowIso);
      res.json({ ok: true, report });
    },
  );

  app.post(
    "/api/v1/instincts/:id/review",
    requireOwnerAuth("governance:write"),
    (req: AuthedRequest, res: Response) => {
      if (!isPlainObject(req.body)) {
        res.status(400).json({ ok: false, code: "INVALID_BODY", error: "JSON body required." });
        return;
      }
      const instinctId = sanitizeString(req.params.id, 3, 128);
      if (!instinctId) {
        res
          .status(400)
          .json({ ok: false, code: "INVALID_INSTINCT_ID", error: "Invalid instinct ID." });
        return;
      }
      const decision =
        req.body.decision === "approved" || req.body.decision === "rejected"
          ? req.body.decision
          : null;
      if (!decision) {
        res.status(400).json({
          ok: false,
          code: "INVALID_DECISION",
          error: 'Decision must be "approved" or "rejected".',
        });
        return;
      }
      const result = instinctService.reviewInstinct({
        instinct_id: instinctId,
        owner_id: req.tejauraSession!.owner_id,
        decision,
        reason: typeof req.body.reason === "string" ? req.body.reason : "",
        actor_id: req.tejauraSession!.owner_id,
      });
      if (!result.ok) {
        res.status(result.code === "INSTINCT_NOT_FOUND" ? 404 : 400).json(result);
        return;
      }
      res.json(result);
    },
  );

  app.get(
    "/api/stage46/tasks",
    requireOwnerAuth("governance:read"),
    (req: Request, res: Response) => {
      const rawLimit = typeof req.query.limit === "string" ? Number(req.query.limit) : 50;
      const limit = Number.isFinite(rawLimit)
        ? Math.max(1, Math.min(200, Math.round(rawLimit)))
        : 50;
      const status =
        typeof req.query.status === "string" &&
        [
          "CREATED",
          "VALIDATING",
          "QUEUED",
          "ASSIGNED",
          "RUNNING",
          "WAITING_FOR_APPROVAL",
          "RETRYING",
          "COMPLETED",
          "FAILED",
          "CANCELLED",
        ].includes(req.query.status)
          ? (req.query.status as import("../../agents/index.ts").DelegationTaskStatus)
          : undefined;
      const tasks = delegationEngine.listTasks({
        projectId: typeof req.query.project_id === "string" ? req.query.project_id : undefined,
        agentId: typeof req.query.agent_id === "string" ? req.query.agent_id : undefined,
        status,
        limit,
      });
      res.json({ ok: true, tasks, metrics: delegationEngine.getQueueMetrics() });
    },
  );

  app.get(
    "/api/stage46/tasks/:id",
    requireOwnerAuth("governance:read"),
    (req: Request, res: Response) => {
      const taskId = sanitizeString(req.params.id, 3, 128);
      if (!taskId) {
        res.status(400).json({ ok: false, code: "INVALID_TASK_ID", error: "Invalid task ID." });
        return;
      }
      const detail = delegationEngine.getTaskDetail(taskId);
      if (!detail) {
        res
          .status(404)
          .json({ ok: false, code: "DELEGATION_TASK_NOT_FOUND", error: "Task not found." });
        return;
      }
      res.json({ ok: true, ...detail });
    },
  );

  app.post(
    "/api/stage46/tasks/:id/cancel",
    requireOwnerAuth("governance:write"),
    (req: AuthedRequest, res: Response) => {
      const taskId = sanitizeString(req.params.id, 3, 128);
      const reason = sanitizeString(isPlainObject(req.body) ? req.body.reason : undefined, 2, 500);
      if (!taskId || !reason) {
        res.status(400).json({
          ok: false,
          code: "INVALID_CANCEL_REQUEST",
          error: "Task ID and a 2-500 character reason are required.",
        });
        return;
      }
      const result = delegationEngine.cancelTask(
        taskId,
        {
          actor: req.tejauraSession!.toPolicyActor(),
          correlation_id: req.tejauraCorrelationId ?? "corr_stage46_cancel",
        },
        reason,
      );
      if (!result.ok) {
        res.status(result.code === "TASK_NOT_FOUND" ? 404 : 409).json(result);
        return;
      }
      res.json(result);
    },
  );

  app.post(
    "/api/stage46/queue/process",
    requireOwnerAuth("sandbox:execute"),
    async (req: Request, res: Response) => {
      const rawLimit = isPlainObject(req.body) ? Number(req.body.limit) : 5;
      const limit = Number.isFinite(rawLimit) ? Math.max(1, Math.min(20, Math.round(rawLimit))) : 5;
      try {
        await delegationEngine.refreshWorkerHealth();
        delegationEngine.watchdogScan();
        const summary = await delegationEngine.processQueue(limit);
        res.json({
          ok: true,
          summary,
          metrics: delegationEngine.getQueueMetrics(),
        });
      } catch (err) {
        res.status(500).json({
          ok: false,
          code: "DELEGATION_QUEUE_PROCESS_FAILED",
          error: "Stage 4.6 queue processing failed.",
        });
      }
    },
  );

  app.post(
    "/api/stage46/alerts/:id/ack",
    requireOwnerAuth("governance:write"),
    (req: AuthedRequest, res: Response) => {
      const alertId = sanitizeString(req.params.id, 3, 128);
      if (!alertId) {
        res.status(400).json({ ok: false, code: "INVALID_ALERT_ID", error: "Invalid alert ID." });
        return;
      }
      const acknowledged = delegationEngine.acknowledgeAlert(
        alertId,
        req.tejauraSession!.toPolicyActor().id,
      );
      if (!acknowledged) {
        res.status(404).json({
          ok: false,
          code: "ALERT_NOT_FOUND",
          error: "Alert not found or already acknowledged.",
        });
        return;
      }
      res.json({ ok: true, alert_id: alertId });
    },
  );

  app.get(
    "/api/stage46/sandbox",
    requireOwnerAuth("governance:read"),
    async (_req: Request, res: Response) => {
      try {
        res.json({ ok: true, sandbox: await delegationEngine.getSandboxCapabilities() });
      } catch {
        res.status(500).json({
          ok: false,
          code: "STAGE46_SANDBOX_FAILED",
          error: "Unable to load Stage 4.6 sandbox capabilities.",
        });
      }
    },
  );

  app.get("/api/system/logs", requireOwnerAuth("audit:read"), (req: Request, res: Response) => {
    const source =
      req.query.source === "audit" ||
      req.query.source === "task_event" ||
      req.query.source === "agent_execution"
        ? req.query.source
        : "all";
    const severity =
      req.query.severity === "info" ||
      req.query.severity === "warn" ||
      req.query.severity === "error"
        ? req.query.severity
        : "all";
    const rawLimit = typeof req.query.limit === "string" ? Number(req.query.limit) : 40;
    const rawOffset = typeof req.query.offset === "string" ? Number(req.query.offset) : 0;
    const limit = Number.isFinite(rawLimit) ? Math.min(100, Math.max(1, Math.round(rawLimit))) : 40;
    const offset = Number.isFinite(rawOffset) ? Math.max(0, Math.round(rawOffset)) : 0;
    const logs = management.querySystemLogs({ source, severity, limit, offset });
    res.json({
      ok: true,
      logs: logs.items,
      total: logs.total,
      limit,
      offset,
    });
  });

  app.get(
    "/api/system/backups",
    requireOwnerAuth("governance:read"),
    (_req: Request, res: Response) => {
      res.json({
        ok: true,
        backups: store.listSystemBackups(25),
      });
    },
  );

  app.post(
    "/api/system/backups",
    requireOwnerAuth("governance:write"),
    (req: AuthedRequest, res: Response) => {
      const outcome = management.createSystemBackup({
        actor: req.tejauraSession!.toPolicyActor(),
        correlation_id: req.tejauraCorrelationId ?? "corr_backup_create",
      });
      if (!outcome.ok) {
        res
          .status(outcome.http_status)
          .json({ ok: false, code: outcome.code, error: outcome.error });
        return;
      }
      res.status(201).json({ ok: true, backup: outcome.data });
    },
  );

  app.post(
    "/api/system/backups/:id/restore",
    requireOwnerAuth("governance:write"),
    (req: AuthedRequest, res: Response) => {
      const backupId = sanitizeString(req.params.id, 3, 128);
      if (!backupId) {
        res.status(400).json({ ok: false, code: "INVALID_BACKUP_ID", error: "Invalid backup ID." });
        return;
      }
      const outcome = management.restoreSystemBackup(backupId, {
        actor: req.tejauraSession!.toPolicyActor(),
        correlation_id: req.tejauraCorrelationId ?? "corr_backup_restore",
      });
      if (!outcome.ok) {
        res
          .status(outcome.http_status)
          .json({ ok: false, code: outcome.code, error: outcome.error });
        return;
      }
      res.json({ ok: true, backup: outcome.data });
    },
  );

  registerPersonalizationRoutes({
    app,
    requireOwnerAuth,
    personalization,
  });

  registerWorkbenchRoutes({ app, requireOwnerAuth, workbench });

  registerAutonomousCoreRoutes({
    app,
    requireOwnerAuth,
    autonomousCore,
  });

  registerSelfKnowledgeRoutes({ app, requireOwnerAuth, selfKnowledge });

  registerEccRoutes({
    app,
    requireOwnerAuth,
    ecc: eccService,
    collectScanInput: (ownerId) => ({
      hooks: eccService.hooks,
      tools: toolStore.listTools().map((tool) => ({
        id: tool.name,
        permission_scope: tool.permission_scope,
        enabled: tool.enabled,
      })),
      mcpServers: mcpRegistry.list(ownerId).map((server) => ({
        id: server.server_id,
        endpoint: server.url,
      })),
    }),
  });

  registerM2Routes({
    app,
    requireOwnerAuth,
    missionCompiler,
    ceoOrchestrator,
    missionRuntime,
    missionStore,
    contextService,
    toolSelector,
    providerIntelligence,
    getApproval: (approvalId) => orchestrator.getApprovalService().getApproval(approvalId),
    auditLogger,
    systemConfig,
    clock,
  });

  registerM3Routes({
    app,
    requireOwnerAuth,
    projectService,
    store,
    delegationEngine,
    missionStore,
  });

  registerBusinessRoutes({
    app,
    requireOwnerAuth,
    businessService,
  });

  registerBillingRoutes({
    app,
    requireOwnerAuth,
    billingService,
  });

  registerAssuranceRoutes({
    app,
    requireOwnerAuth,
    assurance,
  });

  registerRevenueRoutes({
    app,
    requireOwnerAuth,
    revenue,
  });

  registerDomainRoutes({
    app,
    requireOwnerAuth,
    domains,
    modes,
    decisions,
  });

  registerPhoneRoutes({
    app,
    requireOwnerAuth,
    phone,
    devices,
  });

  registerDesktopRoutes({
    app,
    requireOwnerAuth,
    desktop,
    devices,
    voice,
  });

  registerWorkforceRoutes({
    app,
    requireOwnerAuth,
    employees: workforceEmployees,
    assignments: workforceAssignments,
    reviews: workforceReviews,
    departments: workforceDepartments,
  });

  registerOrganisationRoutes({
    app,
    requireOwnerAuth,
    organisation,
    organisationExecution,
    organisationWorkforce,
    ceoRouting,
  });

  registerIntelligenceDepartmentRoutes({
    app,
    requireOwnerAuth,
    intelligenceDepartment,
  });

  const studioStore = registerStudioRoutes({
    app,
    stateDir,
    requireOwnerAuth,
    auditLogger,
    authRequired: !disableLoginGate,
  });

  registerSecurityDivisionRoutes({
    app,
    requireOwnerAuth,
    securityDivision,
  });

  registerAgentInteropRoutes({
    app,
    requireOwnerAuth,
    interop: agentInterop,
    store: agentMessageStore,
  });

  registerOperationsIntelligenceRoutes({
    app,
    requireOwnerAuth,
    auditLogger,
    traces,
    intelligence,
    snapshots,
    backups,
    readiness,
    recovery,
  });

  registerBusinessOpsRoutes({
    app,
    requireOwnerAuth,
    metrics,
    health,
    dailyBriefs,
    killSwitch,
    auditLogger,
    research,
    publishing,
    support,
    skills,
    triggers,
    improvement,
    improvementDetector,
    connectors,
    computerUse,
    securityScope,
    selfBuild,
    connections,
    devices,
    settings,
    studyMode,
    modes,
    agentLoop,
    agentStore,
  });

  registerEvolutionRoutes({
    app,
    requireOwnerAuth,
    evolution,
    analysis: evolutionAnalysis,
    experiments: evolutionExperiments,
    integration: evolutionIntegration,
    capabilities: evolutionCapabilities,
  });

  registerMcpRoutes({
    app,
    requireOwnerAuth,
    registry: mcpRegistry,
  });

  registerVoiceRoutes({ app, requireOwnerAuth, voice });

  app.get(
    "/api/v1/ai/status",
    requireOwnerAuth("governance:read"),
    (_req: Request, res: Response) => {
      const gemini = getGeminiStatus();
      res.json({
        ok: true,
        active_provider: gemini.configured ? "gemini" : "local",
        gemini,
      });
    },
  );

  registerFileRoutes({
    app,
    requireOwnerAuth,
    files: fileIngestion!,
    geminiAnalyzer: async (input) => {
      const result = await generateGeminiFileAnalysis({
        attachment: {
          file_id: input.file_id,
          original_name: input.original_name,
          kind: input.kind,
          mime_type: input.mime_type,
          size_bytes: input.size_bytes,
          bytes: input.bytes.length > 0 ? input.bytes : undefined,
          extracted_text: input.extracted_text || undefined,
        },
        instruction: input.instruction,
      });
      if (!result.ok) {
        const httpStatus =
          result.code === "GEMINI_KEY_MISSING"
            ? 503
            : result.code === "GEMINI_QUOTA_EXHAUSTED"
              ? 429
              : result.code === "GEMINI_API_KEY_INVALID"
                ? 401
                : 502;
        return {
          ok: false,
          code: result.code,
          error: result.error,
          http_status: httpStatus,
        };
      }
      return {
        ok: true,
        output_text: result.output_text,
        model_id: result.model_id,
        runtime_type: result.runtime_type,
      };
    },
  });

  registerWebhookRoutes({
    app,
    connectors,
  });

  // Any unmatched /api route fails closed with JSON 404.
  app.use("/api", (req: Request, res: Response) => {
    res
      .status(404)
      .json(
        apiErrorBody(
          req,
          "API_ROUTE_NOT_FOUND",
          "Control plane API endpoint not found.",
          "Check the endpoint path and method against the owner API contract.",
        ),
      );
  });

  app.use((err: unknown, req: Request, res: Response, next: (error?: unknown) => void) => {
    if (res.headersSent) {
      next(err);
      return;
    }
    res
      .status(500)
      .json(
        apiErrorBody(
          req,
          "INTERNAL_CONTROL_PLANE_ERROR",
          "Internal control-plane error.",
          "Retry once. If it persists, quote the diagnostic reference when reporting it.",
        ),
      );
  });

  let storesClosed = false;
  const closeStores = (): void => {
    if (storesClosed) return;
    storesClosed = true;
    delegationStore.close();
    conversationService.close();
    if (ownsConversationStore) conversationStore.close();
    missionStore.close();
    instinctService.close();
    selfKnowledgeStore.close();
    personalizationStore.close();
    if (ownsProjectStore) projectStore.close();
    businessStore.close();
    billingStore.close();
    revenueStore.close();
    assurance.close();
    metricStore.close();
    healthStore.close();
    dailyBriefStore.close();
    traceStore.close();
    findingStore.close();
    snapshots.close();
    backupStore.close();
    recoveryStore.close();
    researchStore.close();
    publishingStore.close();
    supportStore.close();
    skillStore.close();
    triggerStore.close();
    improvementStore.close();
    improvementSignalReader.close();
    evolutionStore.close();
    connectorStore.close();
    computerUseStore.close();
    securityScopeStore.close();
    selfBuildStore.close();
    settingsStore.close();
    domainStore.close();
    modeStore.close();
    decisionStore.close();
    phoneStore.close();
    desktopStore.close();
    workforceStore.close();
    organisationStore.close();
    intelligenceDepartmentStore.close();
    securityDivisionStore.close();
    deviceStore.close();
    connectionStore.close();
    agentStore.close();
    toolStore.close();
    agentMessageStore.close();
    store.close();
  };

  return {
    app,
    liveTest,
    allowSimulatedSandbox,
    store,
    auth,
    secretsManager,
    auditLogger,
    registry,
    hardware,
    runtime,
    lifecycle,
    router,
    orchestrator,
    executionEngine,
    delegationStore,
    delegationEngine,
    agentMessageStore,
    agentInterop,
    sandboxAdapter: containerSandboxAdapter,
    modelWorker,
    management,
    conversationStore,
    conversationService,
    missionStore,
    projectStore,
    projectService,
    businessStore,
    businessService,
    revenue,
    assurance,
    metrics,
    health,
    dailyBriefs,
    traces,
    intelligence,
    snapshots,
    backups,
    readiness,
    recovery,
    killSwitch,
    research,
    publishing,
    support,
    skills,
    triggers,
    improvement,
    improvementDetector,
    evolution,
    evolutionAnalysis,
    evolutionExperiments,
    evolutionIntegration,
    evolutionCapabilities,
    connectors,
    computerUse,
    securityScope,
    selfBuild,
    connections,
    devices,
    workforceStore,
    workforceEmployees,
    workforceAssignments,
    workforceReviews,
    workforceDepartments,
    organisationStore,
    organisation,
    organisationExecution,
    organisationWorkforce,
    ceoRouting,
    intelligenceDepartmentStore,
    intelligenceDepartment,
    securityDivisionStore,
    securityDivision,
    desktopStore,
    desktop,
    settings,
    studyMode,
    agentLoop,
    agentStore,
    toolGateway,
    mcpRegistry,
    voice,
    fileStore,
    fileIngestion,
    contextService,
    instinctService,
    selfKnowledgeStore,
    selfKnowledge,
    ecc: eccService,
    workbench,
    personalizationStore,
    personalization,
    toolSelector,
    missionCompiler,
    ceoOrchestrator,
    missionRuntime,
    autonomousCore,
    autonomousCoreStore,
    providerIntelligence,
    close: () => {
      missionRuntime.stop();
      orchestrator.stopWorkerLoop();
      autonomousCoreStore.close();
      workbench.close();
      studioStore.close();
      fileIngestion?.close();
      closeStores();
    },
    shutdown: async (shutdownOptions = {}) => {
      missionRuntime.stop();
      orchestrator.stopWorkerLoop();
      const errors: string[] = [];
      let missionDrain = { drained: true, timed_out: false };
      try {
        missionDrain = await missionRuntime.drain(shutdownOptions.drainTimeoutMs);
      } catch (err) {
        errors.push(err instanceof Error ? err.message : "mission runtime drain failed");
      }
      let delegation: ControlPlaneShutdownReport["delegation"] = {
        accepted_new_work: false,
        aborted_task_ids: [],
        drained_task_ids: [],
        timed_out_task_ids: [],
      };
      try {
        delegation = await delegationEngine.shutdown({
          abortAfterMs: shutdownOptions.abortAfterMs,
        });
      } catch (err) {
        errors.push(err instanceof Error ? err.message : "delegation shutdown failed");
      }
      let execution: ControlPlaneShutdownReport["execution"] = {
        accepted_new_work: false,
        aborted_job_ids: [],
        drained_job_ids: [],
        timed_out_job_ids: [],
        cleanup_failures: [],
      };
      try {
        execution = await executionEngine.shutdown({
          abortAfterMs: shutdownOptions.abortAfterMs,
        });
      } catch (err) {
        errors.push(err instanceof Error ? err.message : "execution shutdown failed");
      }
      workbench.close();
      studioStore.close();
      fileIngestion?.close();
      closeStores();
      return {
        mission_runtime_drained: missionDrain.drained,
        mission_runtime_timed_out: missionDrain.timed_out,
        execution,
        delegation,
        errors,
      };
    },
  };
}
