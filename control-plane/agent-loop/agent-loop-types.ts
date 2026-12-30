import type { PolicyActor } from '../../core/policy/index.ts';
import type { BusinessService } from '../business/business-service.ts';
import type { ContextService } from '../context/context-service.ts';
import type { ContextMemoryAccess } from '../context/context-types.ts';
import type { SkillCatalogEntry } from '../skills/skill-types.ts';
import type { AgentLoopGuardOptions } from './loop-guard.ts';

export const AGENT_RUN_STATUSES = [
  'queued',
  'running',
  'done',
  'needs_owner_input',
  'approval_required',
  'budget_exhausted',
  'blocked',
  'cancelled',
] as const;

export type AgentRunStatus = (typeof AGENT_RUN_STATUSES)[number];

export const AGENT_STEP_STATUSES = [
  'running',
  'complete',
  'failed',
  'blocked',
] as const;

export type AgentStepStatus = (typeof AGENT_STEP_STATUSES)[number];

export interface AgentRunRecord {
  run_id: string;
  owner_id: string;
  agent_id: string;
  project_id: string | null;
  mission_id: string | null;
  objective: string;
  status: AgentRunStatus;
  current_step: number;
  max_steps: number;
  deadline_at: string | null;
  result: Record<string, unknown> | null;
  error: { code: string; message: string } | null;
  checkpoint: Record<string, unknown>;
  version: number;
  created_at: string;
  updated_at: string;
  finished_at: string | null;
}

export interface AgentStepRecord {
  step_id: string;
  run_id: string;
  step_number: number;
  status: AgentStepStatus;
  decision: Record<string, unknown> | null;
  tool_name: string | null;
  tool_args: Record<string, unknown> | null;
  observation: Record<string, unknown> | null;
  error: { code: string; message: string } | null;
  started_at: string;
  finished_at: string | null;
}

export interface AgentEventRecord {
  event_id: number;
  run_id: string;
  event_type: string;
  payload: Record<string, unknown>;
  created_at: string;
}

export type AgentDecision =
  | {
      type: 'tool';
      tool: string;
      args: Record<string, unknown>;
      rationale: string;
    }
  | {
      type: 'final';
      answer: string;
    }
  | {
      type: 'needs_owner_input';
      question: string;
    };

export interface AgentRepositoryContext {
  prompt_text: string;
  paths: string[];
  warnings: string[];
  evidence: Record<string, unknown> | null;
}

export type AgentRepositoryContextProvider = (
  run: AgentRunRecord,
) => Promise<AgentRepositoryContext | null> | AgentRepositoryContext | null;

export interface AgentBrainInput {
  run: AgentRunRecord;
  stepNumber: number;
  tools: AgentToolDescriptor[];
  observations: Array<{
    step_number: number;
    tool_name: string | null;
    status: AgentStepStatus;
    observation: Record<string, unknown> | null;
    error: { code: string; message: string } | null;
  }>;
  business_grounding: string;
  lessons: string;
  available_skills?: SkillCatalogEntry[];
  repository_context?: string | null;
}

export interface AgentBrain {
  decide(input: AgentBrainInput): Promise<AgentDecision>;
}

export interface AgentToolDescriptor {
  tool_id: string;
  name: string;
  description: string;
  risk_level: 'low' | 'medium' | 'high' | 'destructive';
  input_schema: Record<string, unknown>;
  destructive: boolean;
  requires_approval: boolean;
}

export type ToolExecutionStatus =
  | 'success'
  | 'error'
  | 'denied'
  | 'approval_required';

export interface ToolExecutionResult {
  status: ToolExecutionStatus;
  observation: Record<string, unknown>;
  error?: { code: string; message: string };
  approval_id?: string;
  retryable?: boolean;
  destructive?: boolean;
}

export interface ToolExecutionRequest {
  run_id: string | null;
  tool_name: string;
  args: Record<string, unknown>;
  actor: PolicyActor;
  owner_id: string;
  correlation_id: string;
  approval_id?: string | null;
  environment?: 'sandbox' | 'local' | 'staging' | 'production';
  signal?: AbortSignal;
}

export interface AgentToolGateway {
  listTools(
    agentId: string,
    context?: {
      actor: PolicyActor;
      owner_id: string;
      correlation_id: string;
    },
  ): AgentToolDescriptor[];
  execute(request: ToolExecutionRequest): Promise<ToolExecutionResult>;
}

export interface AgentLoopStore {
  close(): void;
  createRun(run: AgentRunRecord): AgentRunRecord;
  getRun(runId: string, ownerId: string): AgentRunRecord | null;
  listRuns(params: { ownerId: string; limit?: number }): AgentRunRecord[];
  updateRun(params: {
    runId: string;
    ownerId: string;
    status?: AgentRunStatus;
    currentStep?: number;
    result?: Record<string, unknown> | null;
    error?: { code: string; message: string } | null;
    checkpoint?: Record<string, unknown>;
    finishedAt?: string | null;
    updatedAt: string;
  }): AgentRunRecord | null;
  createStep(step: AgentStepRecord): AgentStepRecord;
  updateStep(params: {
    stepId: string;
    status: AgentStepStatus;
    decision?: Record<string, unknown> | null;
    toolName?: string | null;
    toolArgs?: Record<string, unknown> | null;
    observation?: Record<string, unknown> | null;
    error?: { code: string; message: string } | null;
    finishedAt: string;
  }): AgentStepRecord | null;
  listSteps(runId: string): AgentStepRecord[];
  appendEvent(event: Omit<AgentEventRecord, 'event_id'>): AgentEventRecord;
  listEvents(runId: string, afterEventId?: number, limit?: number): AgentEventRecord[];
}

export interface AgentAuditLogger {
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
}

export interface AgentLoopOptions {
  store: AgentLoopStore;
  brain: AgentBrain;
  tools: AgentToolGateway;
  auditLogger: AgentAuditLogger;
  businessService?: BusinessService;
  contextService?: ContextService;
  memoryAccessResolver?: (agentId: string) => ContextMemoryAccess | null;
  skillCatalog?: { listForAgent(ownerId: string, agentId: string, objective?: string): SkillCatalogEntry[] } | null;
  clock?: () => Date;
  defaultMaxSteps?: number;
  defaultDeadlineMs?: number;
  maxConsecutiveErrors?: number;
  loopGuard?: AgentLoopGuardOptions;
  lifecycleHooks?: import('../../core/hooks/index.ts').LifecycleHookRegistry;
  onRunCompleted?: (run: AgentRunRecord, steps: AgentStepRecord[]) => void;
  repositoryContextProvider?: AgentRepositoryContextProvider | null;
}

export interface StartAgentRunInput {
  owner_id: string;
  agent_id: string;
  objective: string;
  project_id?: string | null;
  mission_id?: string | null;
  max_steps?: number;
  deadline_ms?: number;
  correlation_id: string;
}
