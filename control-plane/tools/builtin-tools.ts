import { execFile } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";

import { DESKTOP_TOOL_DEFINITIONS, desktopToolRecords } from "../desktop/desktop-tool-catalogue.ts";
import type { ToolExecutor, ToolRecord, ToolStore } from "./tool-types.ts";

const execFileAsync = promisify(execFile);

const MAX_FILE_BYTES = 200_000;
const MAX_COMMAND_MS = 30_000;
const SHELL_ALLOWLIST = new Set(["ls", "cat", "grep", "node", "npm", "npx", "sh"]);

class SandboxUnavailableError extends Error {
  readonly code = "SANDBOX_UNAVAILABLE";
}

async function dockerAvailable(): Promise<boolean> {
  try {
    await execFileAsync("docker", ["version", "--format", "{{.Server.Version}}"], {
      timeout: 5_000,
    });
    return true;
  } catch {
    return false;
  }
}

async function runInContainer(params: {
  image: string;
  command: string;
  args: string[];
  workspaceRoot: string;
  timeout: number;
}): Promise<{ stdout: string; stderr: string; exit_code: number }> {
  if (!(await dockerAvailable())) {
    throw new SandboxUnavailableError(
      "Docker sandbox is unavailable; shell and code execution are disabled.",
    );
  }
  const uid = typeof process.getuid === "function" ? process.getuid() : 1000;
  const dockerArgs = [
    "run",
    "--rm",
    "--network=none",
    "--read-only",
    "--tmpfs",
    "/tmp:rw,noexec,nosuid,size=64m",
    "--cap-drop",
    "ALL",
    "--security-opt",
    "no-new-privileges",
    "--user",
    String(uid),
    "-v",
    `${path.resolve(params.workspaceRoot)}:/workspace:rw`,
    "-w",
    "/workspace",
    params.image,
    params.command,
    ...params.args,
  ];
  try {
    const result = await execFileAsync("docker", dockerArgs, {
      timeout: params.timeout,
      maxBuffer: 1_000_000,
    });
    return { stdout: result.stdout, stderr: result.stderr, exit_code: 0 };
  } catch (err) {
    const error = err as { code?: number; stdout?: string; stderr?: string; message?: string };
    return {
      stdout: error.stdout ?? "",
      stderr: error.stderr ?? error.message ?? "Container command failed.",
      exit_code: typeof error.code === "number" ? error.code : 1,
    };
  }
}

function tool(
  name: string,
  description: string,
  risk_level: ToolRecord["risk_level"],
  permission_scope: string,
  policy_action: string,
  environment: ToolRecord["environment"],
  input_schema: Record<string, unknown>,
  options: { destructive?: boolean; requires_approval?: boolean } = {},
  nowIso: string,
): ToolRecord {
  return {
    tool_id: `tool_${name}`,
    name,
    description,
    risk_level,
    permission_scope,
    policy_action,
    environment,
    input_schema,
    destructive: options.destructive ?? false,
    requires_approval: options.requires_approval ?? false,
    enabled: true,
    allowed_agent_ids: [],
    created_at: nowIso,
    updated_at: nowIso,
  };
}

export function builtinTools(nowIso: string): ToolRecord[] {
  return [
    tool(
      "fs_read",
      "Read a UTF-8 text file inside the owner workspace.",
      "low",
      "fs:read:workspace",
      "workspace:read",
      "sandbox",
      {
        type: "object",
        additionalProperties: false,
        required: ["path"],
        properties: { path: { type: "string", minLength: 1, maxLength: 300 } },
      },
      {},
      nowIso,
    ),
    tool(
      "fs_write",
      "Write a UTF-8 text file inside the owner workspace.",
      "medium",
      "fs:write:sandbox",
      "sandbox:write",
      "sandbox",
      {
        type: "object",
        additionalProperties: false,
        required: ["path", "content"],
        properties: {
          path: { type: "string", minLength: 1, maxLength: 300 },
          content: { type: "string", maxLength: MAX_FILE_BYTES },
        },
      },
      { requires_approval: true },
      nowIso,
    ),
    tool(
      "shell",
      "Run one allowlisted command inside the owner workspace.",
      "high",
      "exec:run:sandbox",
      "sandbox:execute",
      "sandbox",
      {
        type: "object",
        additionalProperties: false,
        required: ["command"],
        properties: {
          command: { type: "string", minLength: 1, maxLength: 40 },
          args: {
            type: "array",
            maxItems: 20,
            items: { type: "string", maxLength: 300 },
          },
          timeout_ms: { type: "integer", minimum: 1000, maximum: MAX_COMMAND_MS },
        },
      },
      { destructive: true, requires_approval: true },
      nowIso,
    ),
    tool(
      "code_exec",
      "Run a short Python or Node snippet inside the owner workspace.",
      "high",
      "exec:run:sandbox",
      "sandbox:execute",
      "sandbox",
      {
        type: "object",
        additionalProperties: false,
        required: ["language", "code"],
        properties: {
          language: { type: "string", enum: ["python", "node"] },
          code: { type: "string", minLength: 1, maxLength: 20_000 },
          timeout_ms: { type: "integer", minimum: 1000, maximum: MAX_COMMAND_MS },
        },
      },
      { destructive: true, requires_approval: true },
      nowIso,
    ),
    tool(
      "http_fetch",
      "Fetch one allowlisted URL through the isolated egress worker.",
      "high",
      "net:egress:approved",
      "net:fetch",
      "local",
      {
        type: "object",
        additionalProperties: false,
        required: ["url"],
        properties: {
          url: { type: "string", minLength: 8, maxLength: 2_000 },
          project_id: { type: "string", maxLength: 128 },
        },
      },
      { requires_approval: true },
      nowIso,
    ),
    tool(
      "research_fetch",
      "Research a topic through allowlisted sources and store cited evidence.",
      "high",
      "net:egress:approved",
      "net:fetch",
      "local",
      {
        type: "object",
        additionalProperties: false,
        required: ["url"],
        properties: {
          url: { type: "string", minLength: 8, maxLength: 2_000 },
          claim: { type: "string", maxLength: 500 },
          project_id: { type: "string", maxLength: 128 },
        },
      },
      { requires_approval: true },
      nowIso,
    ),
    tool(
      "publish_content",
      "Publish owner-approved content to one official platform channel.",
      "high",
      "content:publish",
      "content:publish",
      "local",
      {
        type: "object",
        additionalProperties: false,
        required: ["content_id"],
        properties: { content_id: { type: "string", minLength: 3, maxLength: 128 } },
      },
      { requires_approval: true },
      nowIso,
    ),
    tool(
      "support_send",
      "Send an owner-approved support draft through its official channel.",
      "high",
      "support:send",
      "support:send",
      "local",
      {
        type: "object",
        additionalProperties: false,
        required: ["draft_id"],
        properties: { draft_id: { type: "string", minLength: 3, maxLength: 128 } },
      },
      { requires_approval: true },
      nowIso,
    ),
    tool(
      "schedule_create",
      "Create a recurring operation schedule for the owner.",
      "medium",
      "schedule:create",
      "schedule:create",
      "local",
      {
        type: "object",
        additionalProperties: false,
        required: ["name", "interval_seconds", "action"],
        properties: {
          name: { type: "string", minLength: 2, maxLength: 120 },
          interval_seconds: { type: "integer", minimum: 60, maximum: 2_592_000 },
          action: { type: "object" },
        },
      },
      { requires_approval: true },
      nowIso,
    ),
    ...desktopToolRecords(nowIso),
  ];
}

export function seedBuiltinTools(store: ToolStore, nowIso: string): void {
  for (const entry of builtinTools(nowIso)) store.seed(entry);
}

function resolveInside(root: string, relative: string): string {
  if (path.isAbsolute(relative) || relative.includes("\0")) {
    throw new Error("Path must be relative and must not contain NUL bytes.");
  }
  const resolvedRoot = path.resolve(root);
  const resolved = path.resolve(resolvedRoot, relative);
  if (resolved !== resolvedRoot && !resolved.startsWith(`${resolvedRoot}${path.sep}`)) {
    throw new Error("Path escapes the owner workspace.");
  }
  return resolved;
}

function boundedText(value: unknown, max: number): string {
  const text = String(value);
  return text.length > max ? `${text.slice(0, max)}\n[TRUNCATED]` : text;
}

export const BUILTIN_RUNTIME_TOOL_EXECUTORS: ReadonlySet<string> = new Set([
  "fs_read",
  "fs_write",
  "shell",
  "code_exec",
]);

export function createBuiltinExecutors(): Record<string, ToolExecutor> {
  const executors: Record<string, ToolExecutor> = {
    fs_read: {
      async execute(args, context) {
        const target = resolveInside(context.workspace_root, String(args.path));
        const stat = await fs.stat(target);
        if (!stat.isFile()) throw new Error("Path is not a regular file.");
        if (stat.size > MAX_FILE_BYTES) throw new Error("File exceeds the 200KB read limit.");
        const content = await fs.readFile(target, "utf8");
        return {
          path: String(args.path),
          content: boundedText(content, MAX_FILE_BYTES),
          bytes: stat.size,
        };
      },
    },
    fs_write: {
      async execute(args, context) {
        const target = resolveInside(context.workspace_root, String(args.path));
        const content = String(args.content);
        if (Buffer.byteLength(content, "utf8") > MAX_FILE_BYTES) {
          throw new Error("File exceeds the 200KB write limit.");
        }
        await fs.mkdir(path.dirname(target), { recursive: true });
        await fs.writeFile(target, content, { encoding: "utf8", mode: 0o600 });
        return { path: String(args.path), bytes: Buffer.byteLength(content, "utf8") };
      },
    },
    shell: {
      async execute(args, context) {
        const command = String(args.command);
        if (!SHELL_ALLOWLIST.has(command)) {
          throw new Error(`Command "${command}" is not allowlisted.`);
        }
        const argv = Array.isArray(args.args) ? args.args.map(String) : [];
        const timeout = Math.min(
          Math.max(Number(args.timeout_ms ?? 10_000), 1_000),
          MAX_COMMAND_MS,
        );
        const result = await runInContainer({
          image: "node:22-alpine",
          command,
          args: argv,
          workspaceRoot: context.workspace_root,
          timeout,
        });
        return {
          command,
          exit_code: result.exit_code,
          stdout: boundedText(result.stdout, 20_000),
          stderr: boundedText(result.stderr, 20_000),
        };
      },
    },
    code_exec: {
      async execute(args, context) {
        const language = String(args.language);
        const code = String(args.code);
        const timeout = Math.min(
          Math.max(Number(args.timeout_ms ?? 10_000), 1_000),
          MAX_COMMAND_MS,
        );
        const file = path.join(
          context.workspace_root,
          `.tejaura_exec_${crypto.randomUUID()}.${language === "python" ? "py" : "mjs"}`,
        );
        await fs.writeFile(file, code, { encoding: "utf8", mode: 0o600 });
        try {
          const result = await runInContainer({
            image: language === "python" ? "python:3.12-alpine" : "node:22-alpine",
            command: language === "python" ? "python3" : "node",
            args: [path.basename(file)],
            workspaceRoot: context.workspace_root,
            timeout,
          });
          return {
            language,
            exit_code: result.exit_code,
            stdout: boundedText(result.stdout, 20_000),
            stderr: boundedText(result.stderr, 20_000),
          };
        } finally {
          await fs.rm(file, { force: true });
        }
      },
    },
  };
  for (const tool of DESKTOP_TOOL_DEFINITIONS) {
    executors[tool.name] = {
      async execute() {
        const error = new Error(
          "Desktop tools are executed only by the paired companion after owner approval.",
        ) as Error & { code: string };
        error.code = "DESKTOP_CLIENT_REQUIRED";
        throw error;
      },
    };
  }
  return executors;
}
