import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import type {
  SandboxExperimentAdapter,
  SandboxExperimentOutcome,
  SandboxExperimentRunInput,
} from "../../evolution/evolution-experiment-adapter.ts";

const TEST_COMMANDS: Record<string, { executable: string; args: string[] }> = {
  "node --test": { executable: "node", args: ["--test"] },
  "python -m unittest": { executable: "python3", args: ["-m", "unittest", "discover", "-v"] },
  pytest: { executable: "pytest", args: ["-q"] },
};

function safePath(root: string, relativePath: string): string {
  const normalized = path.normalize(relativePath);
  if (
    normalized === ".." ||
    normalized.startsWith(`..${path.sep}`) ||
    path.isAbsolute(normalized)
  ) {
    throw new Error("BENCHMARK_PATH_TRAVERSAL");
  }
  const resolved = path.resolve(root, normalized);
  if (resolved !== root && !resolved.startsWith(`${root}${path.sep}`)) {
    throw new Error("BENCHMARK_PATH_TRAVERSAL");
  }
  return resolved;
}

/**
 * Test-only benchmark executor. It runs real Node/Python test commands in a temporary
 * directory. It is NOT an isolation boundary and must never be wired into production;
 * production experiments use ContainerSandboxExperimentAdapter.
 */
export class LocalProcessExperimentAdapter implements SandboxExperimentAdapter {
  async run(input: SandboxExperimentRunInput): Promise<SandboxExperimentOutcome> {
    const command = TEST_COMMANDS[input.test_command];
    if (!command) {
      return {
        ok: false,
        exit_code: null,
        duration_ms: 0,
        output: "",
        sandbox_provider: "local_process_test_only",
        os_isolated: false,
        error_code: "TEST_COMMAND_NOT_ALLOWED",
        error_message: `Test command "${input.test_command}" is not allowlisted.`,
      };
    }
    const workspace = fs.mkdtempSync(path.join(os.tmpdir(), "tejaura-evo-test-"));
    try {
      for (const file of input.files) {
        const target = safePath(workspace, file.path);
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(target, file.content, { encoding: "utf8", mode: 0o600 });
      }
      return await new Promise<SandboxExperimentOutcome>((resolve) => {
        const started = Date.now();
        let stdout = "";
        let stderr = "";
        let settled = false;
        const child = spawn(command.executable, command.args, {
          cwd: workspace,
          shell: false,
          env: {
            PATH: process.env.PATH ?? "/usr/local/bin:/usr/bin:/bin",
            HOME: workspace,
            CI: "1",
            NODE_ENV: "test",
            TEJAURA_SANDBOX: "1",
          },
          stdio: ["ignore", "pipe", "pipe"],
        });
        const timer = setTimeout(() => child.kill("SIGKILL"), input.timeout_ms);
        child.stdout.on("data", (chunk) => {
          stdout = (stdout + chunk.toString()).slice(0, 64 * 1024);
        });
        child.stderr.on("data", (chunk) => {
          stderr = (stderr + chunk.toString()).slice(0, 64 * 1024);
        });
        child.on("error", (err) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          resolve({
            ok: true,
            exit_code: null,
            duration_ms: Date.now() - started,
            output: `${stdout}\n${stderr}\n${err.message}`.trim(),
            sandbox_provider: "local_process_test_only",
            os_isolated: false,
          });
        });
        child.on("close", (code) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          resolve({
            ok: true,
            exit_code: code,
            duration_ms: Date.now() - started,
            output: `${stdout}\n${stderr}`.trim(),
            sandbox_provider: "local_process_test_only",
            os_isolated: false,
          });
        });
      });
    } catch (err) {
      return {
        ok: false,
        exit_code: null,
        duration_ms: 0,
        output: "",
        sandbox_provider: "local_process_test_only",
        os_isolated: false,
        error_code: "LOCAL_PROCESS_EXPERIMENT_FAILED",
        error_message: err instanceof Error ? err.message : "Local process experiment failed.",
      };
    } finally {
      fs.rmSync(workspace, { recursive: true, force: true });
    }
  }
}
