export const LIFECYCLE_HOOK_POINTS = [
  "pre_tool_use",
  "post_tool_use",
  "pre_mission_compile",
  "post_mission_verify",
  "session_start",
  "session_end",
] as const;

export type LifecycleHookPoint = (typeof LIFECYCLE_HOOK_POINTS)[number];

export interface LifecycleHookContext {
  point: LifecycleHookPoint;
  actorId?: string;
  toolId?: string;
  missionId?: string;
  payload?: unknown;
}

export interface LifecycleHookResult {
  allow: boolean;
  reason?: string;
  warnings?: string[];
}

export interface LifecycleHookDefinition {
  id: string;
  point: LifecycleHookPoint;
  description: string;
  critical: boolean;
  run: (ctx: LifecycleHookContext) => LifecycleHookResult;
}

export interface LifecycleHookEvaluation {
  allow: boolean;
  blocked_by: string | null;
  reason: string | null;
  warnings: string[];
  executed_hooks: string[];
}

const SECRET_PATTERNS: ReadonlyArray<{ name: string; regex: RegExp }> = [
  { name: "private_key", regex: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/ },
  { name: "openai_key", regex: /\bsk-[A-Za-z0-9]{20,}\b/ },
  { name: "github_pat", regex: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b/ },
  { name: "google_api_key", regex: /\bAIza[0-9A-Za-z_-]{35}\b/ },
  { name: "aws_access_key", regex: /\bAKIA[0-9A-Z]{16}\b/ },
];

export function detectSecretPatterns(value: unknown): string[] {
  if (value === undefined || value === null) return [];
  let serialized = "";
  try {
    serialized = typeof value === "string" ? value : JSON.stringify(value);
  } catch {
    return ["unserializable_payload"];
  }
  const matches: string[] = [];
  for (const pattern of SECRET_PATTERNS) {
    if (pattern.regex.test(serialized)) {
      matches.push(pattern.name);
    }
  }
  return matches;
}

export class LifecycleHookRegistry {
  private readonly hooks: LifecycleHookDefinition[] = [];

  register(hook: LifecycleHookDefinition): void {
    const existingIdx = this.hooks.findIndex((item) => item.id === hook.id);
    if (existingIdx >= 0) {
      this.hooks[existingIdx] = hook;
      return;
    }
    this.hooks.push(hook);
  }

  list(point?: LifecycleHookPoint): LifecycleHookDefinition[] {
    return point ? this.hooks.filter((h) => h.point === point) : [...this.hooks];
  }

  evaluate(ctx: LifecycleHookContext): LifecycleHookEvaluation {
    const matching = this.hooks.filter((h) => h.point === ctx.point);
    const warnings: string[] = [];
    const executedHooks: string[] = [];

    for (const hook of matching) {
      executedHooks.push(hook.id);
      try {
        const result = hook.run(ctx);
        if (result.warnings && result.warnings.length > 0) {
          warnings.push(...result.warnings);
        }
        if (!result.allow) {
          return {
            allow: false,
            blocked_by: hook.id,
            reason: result.reason ?? `Blocked by lifecycle hook "${hook.id}".`,
            warnings,
            executed_hooks: executedHooks,
          };
        }
      } catch (err) {
        // Fail closed if a hook throws
        return {
          allow: false,
          blocked_by: hook.id,
          reason: `Lifecycle hook "${hook.id}" threw an error: ${err instanceof Error ? err.message : String(err)}`,
          warnings,
          executed_hooks: executedHooks,
        };
      }
    }

    return {
      allow: true,
      blocked_by: null,
      reason: null,
      warnings,
      executed_hooks: executedHooks,
    };
  }
}

export function createDefaultLifecycleHookRegistry(): LifecycleHookRegistry {
  const registry = new LifecycleHookRegistry();

  registry.register({
    id: "secret_leak_guard_pre_tool",
    point: "pre_tool_use",
    description: "Blocks tool execution if raw secret patterns appear in arguments.",
    critical: true,
    run: (ctx) => {
      const hits = detectSecretPatterns(ctx.payload);
      if (hits.length > 0) {
        return {
          allow: false,
          reason: `SECRET_PATTERN_DETECTED: ${hits.join(", ")}`,
        };
      }
      return { allow: true };
    },
  });

  registry.register({
    id: "secret_leak_guard_post_tool",
    point: "post_tool_use",
    description: "Blocks tool output if raw secret patterns appear in results.",
    critical: true,
    run: (ctx) => {
      const hits = detectSecretPatterns(ctx.payload);
      if (hits.length > 0) {
        return {
          allow: false,
          reason: `SECRET_PATTERN_DETECTED: ${hits.join(", ")}`,
        };
      }
      return { allow: true };
    },
  });

  registry.register({
    id: "mission_compile_secret_guard",
    point: "pre_mission_compile",
    description:
      "Blocks mission compilation when the owner instruction contains raw secret patterns.",
    critical: true,
    run: (ctx) => {
      const payload = ctx.payload as { instruction?: unknown } | undefined;
      const hits = detectSecretPatterns(payload?.instruction);
      if (hits.length > 0) {
        return {
          allow: false,
          reason: `SECRET_PATTERN_DETECTED: ${hits.join(", ")}`,
        };
      }
      return { allow: true };
    },
  });

  registry.register({
    id: "mission_verification_guard",
    point: "post_mission_verify",
    description:
      "Blocks mission release verification if engineering_protocol is not ready_for_release.",
    critical: true,
    run: (ctx) => {
      const payload = ctx.payload as
        { ready_for_release?: boolean; overall_status?: string } | undefined;
      if (!payload || payload.ready_for_release !== true) {
        return {
          allow: false,
          reason: `MISSION_VERIFICATION_BLOCKED: overall_status=${payload?.overall_status ?? "unknown"}`,
        };
      }
      return { allow: true };
    },
  });

  registry.register({
    id: "agent_session_actor_guard",
    point: "session_start",
    description: "Requires a non-empty actor identity before an agent session may start.",
    critical: true,
    run: (ctx) => {
      if (!ctx.actorId || ctx.actorId.trim().length === 0) {
        return { allow: false, reason: "SESSION_START_REQUIRES_ACTOR" };
      }
      return { allow: true };
    },
  });

  registry.register({
    id: "agent_session_context_guard",
    point: "session_end",
    description: "Warns when an agent session ends without mission context for traceability.",
    critical: false,
    run: (ctx) => {
      if (!ctx.missionId) {
        return { allow: true, warnings: ["SESSION_END_WITHOUT_MISSION_CONTEXT"] };
      }
      return { allow: true };
    },
  });

  return registry;
}
