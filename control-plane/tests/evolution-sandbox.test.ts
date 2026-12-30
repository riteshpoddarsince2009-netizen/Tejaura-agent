import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, describe, it } from "node:test";

import { ContainerSandboxAdapter } from "../../execution/container-sandbox-adapter.ts";
import { ContainerSandboxExperimentAdapter } from "../evolution/index.ts";

const cleanups: Array<() => void> = [];

const CASE_FILES = [
  {
    path: "config.mjs",
    content: "export const expected = 7;\n",
  },
  {
    path: "case.test.mjs",
    content: `import test from 'node:test';
import assert from 'node:assert/strict';
import { expected } from './config.mjs';
import { value } from './solution.mjs';
test('value matches expected', () => assert.equal(value, expected));
`,
  },
];

describe("Evolution Phase 3 — real container sandbox", () => {
  it("runs baseline and candidate tests in the isolated container sandbox", async (t) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tejaura-evolution-sandbox-"));
    cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
    let sandbox: ContainerSandboxAdapter | null = null;
    let capabilities: Awaited<ReturnType<ContainerSandboxAdapter["getCapabilities"]>> | null = null;
    for (const dockerCommand of [["docker"], ["sudo", "-n", "docker"]]) {
      const candidate = new ContainerSandboxAdapter({
        sandboxRoot: path.join(dir, "sandbox"),
        dockerCommand,
      });
      const result = await candidate.getCapabilities();
      if (result.available) {
        sandbox = candidate;
        capabilities = result;
        break;
      }
      capabilities = result;
    }
    if (!sandbox || !capabilities?.available) {
      t.skip(`Container sandbox unavailable: ${capabilities?.reasons.join(" ") ?? "unknown"}`);
      return;
    }

    const adapter = new ContainerSandboxExperimentAdapter({ adapter: sandbox });
    const baseline = await adapter.run({
      experiment_id: "exp_sandbox_test",
      variant: "baseline",
      case_id: "case_sandbox_test",
      files: [...CASE_FILES, { path: "solution.mjs", content: "export const value = -1;\n" }],
      test_command: "node --test",
      timeout_ms: 20_000,
    });
    assert.equal(baseline.ok, true);
    assert.equal(baseline.os_isolated, true);
    assert.notEqual(baseline.exit_code, 0);

    const candidate = await adapter.run({
      experiment_id: "exp_sandbox_test",
      variant: "candidate",
      case_id: "case_sandbox_test",
      files: [...CASE_FILES, { path: "solution.mjs", content: "export const value = 7;\n" }],
      test_command: "node --test",
      timeout_ms: 20_000,
    });
    assert.equal(candidate.ok, true);
    assert.equal(candidate.os_isolated, true);
    assert.equal(candidate.exit_code, 0);
  });
});

after(() => {
  for (const cleanup of cleanups.reverse()) cleanup();
});
