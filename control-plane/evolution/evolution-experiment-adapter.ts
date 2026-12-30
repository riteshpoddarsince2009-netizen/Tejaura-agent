import type { EvolutionBenchmarkFile, EvolutionBenchmarkTestCommand } from "./evolution-types.ts";

export interface SandboxExperimentRunInput {
  experiment_id: string;
  variant: "baseline" | "candidate";
  case_id: string;
  files: EvolutionBenchmarkFile[];
  test_command: EvolutionBenchmarkTestCommand;
  timeout_ms: number;
}

export interface SandboxExperimentOutcome {
  ok: boolean;
  exit_code: number | null;
  duration_ms: number;
  output: string;
  sandbox_provider: string | null;
  os_isolated: boolean;
  error_code?: string;
  error_message?: string;
}

export interface SandboxExperimentAdapter {
  run(input: SandboxExperimentRunInput): Promise<SandboxExperimentOutcome>;
}
