import type { PolicyActor } from "../../core/policy/index.ts";
import type { DelegationEngine } from "../delegation-engine.ts";
import { getOrganisationAgent } from "../organisation-catalogue.ts";
import type { AgentMessageExecutionResult, AgentMessageRecord } from "./agent-message-types.ts";

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

export class DelegationMessageExecutor {
  private readonly engine: DelegationEngine;

  constructor(options: { engine: DelegationEngine }) {
    this.engine = options.engine;
  }

  async execute(
    message: AgentMessageRecord,
    signal: AbortSignal,
  ): Promise<AgentMessageExecutionResult> {
    if (signal.aborted) {
      return {
        status: "failed",
        error: { code: "MESSAGE_CANCELLED", message: "Delivery was cancelled.", retryable: false },
      };
    }
    const recipient = getOrganisationAgent(message.recipient_agent_id);
    if (!recipient) {
      return {
        status: "failed",
        error: {
          code: "UNKNOWN_RECIPIENT",
          message: "Recipient is not registered.",
          retryable: false,
        },
      };
    }
    const agentId = recipient.execution_agent_id ?? recipient.agent_id;
    if (!this.engine.getAgentDefinition(agentId)) {
      return {
        status: "failed",
        error: {
          code: "NO_EXECUTABLE_BINDING",
          message: `Recipient "${recipient.agent_id}" has no delegation execution binding.`,
          retryable: false,
        },
      };
    }
    const action = asString(message.payload.action);
    if (!action) {
      return {
        status: "failed",
        error: {
          code: "ACTION_REQUIRED",
          message: "Task message has no action.",
          retryable: false,
        },
      };
    }
    const baseInput = isPlainObject(message.payload.input) ? message.payload.input : {};
    let title =
      asString(message.payload.title) ||
      asString(message.payload.objective) ||
      `${message.message_type} ${action}`;
    if (title.trim().length < 2) title = `${message.message_type} ${action}`;
    title = title.trim().slice(0, 200);
    const rawDescription =
      asString(message.payload.description) ||
      asString(message.payload.objective) ||
      asString(message.payload.title) ||
      `Delegated ${action} for message ${message.message_id}.`;
    const description = (
      rawDescription.trim().length >= 8
        ? rawDescription.trim()
        : `${rawDescription.trim()} [${message.message_id}]`
    ).slice(0, 4_000);
    const taskInput: Record<string, unknown> = {
      ...baseInput,
      objective:
        asString(message.payload.objective) || asString(baseInput.objective) || description,
      project_context: isPlainObject(message.payload.project_context)
        ? message.payload.project_context
        : baseInput.project_context,
      upstream_outputs: Array.isArray(message.payload.upstream_outputs)
        ? message.payload.upstream_outputs
        : baseInput.upstream_outputs,
      acceptance_criteria: Array.isArray(message.payload.acceptance_criteria)
        ? message.payload.acceptance_criteria
        : baseInput.acceptance_criteria,
      message_id: message.message_id,
      correlation_id: message.correlation_id,
    };
    for (const key of Object.keys(taskInput)) {
      if (taskInput[key] === undefined) delete taskInput[key];
    }
    const actor: PolicyActor = {
      id: message.sender_agent_id,
      type: "agent",
      trusted_autonomy_level: recipient.max_autonomy,
      trusted_authenticated: true,
    };
    const enqueued = this.engine.enqueueTask(
      {
        project_id: message.project_id ?? "",
        agent_id: agentId,
        action,
        title,
        description,
        input: taskInput,
        actor_id: message.sender_agent_id,
        owner_id: message.owner_id,
        correlation_id: message.correlation_id,
        environment: "sandbox",
        idempotency_key: `interop:${message.message_id}`,
        resource_id: message.task_id ?? message.project_id ?? message.message_id,
      },
      { actor, correlation_id: message.correlation_id },
    );
    if (!enqueued.ok) {
      return {
        status: "failed",
        error: { code: enqueued.code, message: enqueued.error, retryable: false },
      };
    }
    const taskId = enqueued.data.task.task_id;
    if (signal.aborted) {
      return {
        status: "failed",
        error: { code: "MESSAGE_CANCELLED", message: "Delivery was cancelled.", retryable: false },
        task_id: taskId,
      };
    }
    await this.engine.processQueue(3);
    const task = this.engine.getTask(taskId);
    if (!task) {
      return {
        status: "failed",
        error: { code: "TASK_NOT_FOUND", message: "Delegated task disappeared.", retryable: true },
        task_id: taskId,
      };
    }
    if (task.status === "COMPLETED") {
      return {
        status: "completed",
        task_id: taskId,
        result: {
          task_id: taskId,
          task_status: task.status,
          agent_id: task.agent_id,
          action: task.action,
          output: task.output ?? {},
        },
      };
    }
    if (task.status === "WAITING_FOR_APPROVAL") {
      return {
        status: "needs_approval",
        task_id: taskId,
        approval_id: task.approval_id ?? undefined,
        result: {
          task_id: taskId,
          task_status: task.status,
          approval_id: task.approval_id,
        },
      };
    }
    if (["FAILED", "CANCELLED"].includes(task.status)) {
      return {
        status: "failed",
        task_id: taskId,
        error: {
          code: task.error?.code ?? `TASK_${task.status}`,
          message: task.error?.message ?? `Task ended as ${task.status}.`,
          retryable: task.error?.retryable === true,
        },
      };
    }
    return {
      status: "failed",
      task_id: taskId,
      error: {
        code: "TASK_NOT_PROCESSED",
        message: `Task is still "${task.status}" after a delivery attempt.`,
        retryable: true,
      },
    };
  }
}
