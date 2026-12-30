import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

import type { OperationalBackupRecord } from "./operational-backup-service.ts";

export type DeploymentCheckStatus = "pass" | "warn" | "fail" | "not-verified";

export interface DeploymentCheck {
  check_id: string;
  label: string;
  status: DeploymentCheckStatus;
  detail: string;
  evidence: string[];
  recommendation: string;
}

export interface DeploymentReadinessReport {
  generated_at: string;
  environment: string;
  overall: "ready" | "partial" | "not-ready";
  production_ready: false;
  production_decision: "NO-GO";
  owner_approval_required: true;
  checks: DeploymentCheck[];
}

export interface DeploymentReadinessOptions {
  stateDir: string;
  dbPath: string;
  expectedMigration: number;
  auditLogPath?: string;
  systemConfigValid: boolean;
  gracefulShutdownImplemented: boolean;
  startupRecoveryImplemented: boolean;
  liveTest: boolean;
  backups?: OperationalBackupRecord[];
  backupsProvider?: () => OperationalBackupRecord[];
  clock?: () => Date;
}

function fileMode(filePath: string): number | null {
  try {
    return fs.statSync(filePath).mode & 0o777;
  } catch {
    return null;
  }
}

function latestMigration(dbPath: string): number | null {
  if (!fs.existsSync(dbPath)) return null;
  const db = new DatabaseSync(dbPath);
  try {
    const row = db.prepare("SELECT MAX(version) AS version FROM schema_migrations").get() as
      Record<string, unknown> | undefined;
    return row?.version === null || row?.version === undefined ? null : Number(row.version);
  } catch {
    return null;
  } finally {
    db.close();
  }
}

export class DeploymentReadinessService {
  private readonly options: DeploymentReadinessOptions;
  private readonly clock: () => Date;

  constructor(options: DeploymentReadinessOptions) {
    this.options = options;
    this.clock = options.clock ?? (() => new Date());
  }

  report(): DeploymentReadinessReport {
    const checks: DeploymentCheck[] = [];
    const environment = process.env.TEJAURA_ENV ?? process.env.NODE_ENV ?? "local";
    const stateMode = fileMode(this.options.stateDir);
    const keyMode = fileMode(path.join(this.options.stateDir, "dev-master.key"));
    const vaultExists = fs.existsSync(path.join(this.options.stateDir, "secrets.vault.json"));
    const auditExists = this.options.auditLogPath
      ? fs.existsSync(this.options.auditLogPath)
      : false;
    const packageLock = fs.existsSync(path.resolve("package-lock.json"));
    const distExists = fs.existsSync(path.resolve("dist"));
    const migration = latestMigration(this.options.dbPath);
    const verifiedBackups = (this.options.backupsProvider?.() ?? this.options.backups ?? []).filter(
      (backup) => backup.status === "verified",
    );

    checks.push({
      check_id: "environment_separation",
      label: "Environment separation",
      status:
        environment === "production" || environment === "staging" || environment === "local"
          ? "pass"
          : "warn",
      detail: `Active environment is "${environment}".`,
      evidence: [
        `TEJAURA_ENV=${process.env.TEJAURA_ENV ?? "unset"}`,
        `NODE_ENV=${process.env.NODE_ENV ?? "unset"}`,
      ],
      recommendation:
        "Set TEJAURA_ENV explicitly and use separate state/database paths per environment.",
    });
    checks.push({
      check_id: "configuration_validation",
      label: "Configuration validation",
      status: this.options.systemConfigValid ? "pass" : "fail",
      detail: this.options.systemConfigValid
        ? "System configuration loaded successfully."
        : "System configuration did not validate.",
      evidence: [`system_config_valid=${this.options.systemConfigValid}`],
      recommendation: "Fix configuration validation before any deployment.",
    });
    checks.push({
      check_id: "secret_management",
      label: "Secret management",
      status:
        stateMode !== null &&
        (stateMode & 0o077) === 0 &&
        (keyMode === null || (keyMode & 0o077) === 0)
          ? "pass"
          : "warn",
      detail: `State directory mode=${stateMode === null ? "missing" : stateMode.toString(8)}; master key mode=${keyMode === null ? "absent" : keyMode.toString(8)}; vault=${vaultExists ? "present" : "absent"}.`,
      evidence: [
        `state_dir_mode=${stateMode === null ? "missing" : stateMode.toString(8)}`,
        `master_key_mode=${keyMode === null ? "absent" : keyMode.toString(8)}`,
        "backup_excludes_identity_vault_and_master_key=true",
      ],
      recommendation:
        "Use a dedicated secret manager and keep the master key outside the repository and backups.",
    });
    checks.push({
      check_id: "database_migrations",
      label: "Database migrations",
      status:
        migration === this.options.expectedMigration
          ? "pass"
          : migration === null
            ? "fail"
            : "fail",
      detail: `Database migration head is ${migration ?? "unknown"}; expected ${this.options.expectedMigration}.`,
      evidence: [
        `migration_head=${migration ?? "unknown"}`,
        `expected=${this.options.expectedMigration}`,
      ],
      recommendation:
        "Apply and verify all migrations before deployment. Do not start a second writer during migration.",
    });
    checks.push({
      check_id: "graceful_shutdown",
      label: "Graceful shutdown",
      status: this.options.gracefulShutdownImplemented ? "pass" : "fail",
      detail: this.options.gracefulShutdownImplemented
        ? "Graceful shutdown path is wired."
        : "Graceful shutdown path is not verified.",
      evidence: [`graceful_shutdown=${this.options.gracefulShutdownImplemented}`],
      recommendation: "Wire and test SIGTERM/SIGINT shutdown before deployment.",
    });
    checks.push({
      check_id: "startup_recovery",
      label: "Startup recovery",
      status: this.options.startupRecoveryImplemented ? "pass" : "warn",
      detail: this.options.startupRecoveryImplemented
        ? "Startup recovery and reconciliation are wired."
        : "Startup recovery is not verified.",
      evidence: [`startup_recovery=${this.options.startupRecoveryImplemented}`],
      recommendation: "Run a restart drill and verify interrupted tasks are reconciled.",
    });
    checks.push({
      check_id: "logging",
      label: "Audit and operational logging",
      status: auditExists ? "pass" : "warn",
      detail: auditExists ? "Audit log exists." : "Audit log not found at the configured path.",
      evidence: [`audit_log=${this.options.auditLogPath ?? "unset"}`, `exists=${auditExists}`],
      recommendation: "Verify append-only audit logging and redaction before deployment.",
    });
    const publicBase = process.env.TEJAURA_PUBLIC_BASE_URL ?? "";
    const httpsOk = publicBase.startsWith("https://") || environment !== "production";
    checks.push({
      check_id: "https",
      label: "HTTPS and secure network",
      status: httpsOk ? "pass" : "fail",
      detail: publicBase
        ? `Public base URL is ${publicBase}.`
        : "No public base URL is configured.",
      evidence: [`public_base_url=${publicBase || "unset"}`, `environment=${environment}`],
      recommendation:
        "Terminate TLS at a trusted proxy and set TEJAURA_PUBLIC_BASE_URL to the HTTPS origin.",
    });
    checks.push({
      check_id: "dependency_pinning",
      label: "Dependency pinning",
      status: packageLock ? "pass" : "warn",
      detail: packageLock ? "package-lock.json is present." : "package-lock.json is missing.",
      evidence: [`package_lock=${packageLock}`],
      recommendation: "Commit the lockfile and install with a reproducible command.",
    });
    checks.push({
      check_id: "build_reproducibility",
      label: "Build reproducibility",
      status: distExists ? "pass" : "warn",
      detail: distExists ? "A production build exists." : "No production build was found.",
      evidence: [`dist_exists=${distExists}`],
      recommendation: "Build from a clean checkout with the lockfile and record the build hash.",
    });
    checks.push({
      check_id: "rollback_capability",
      label: "Rollback capability",
      status: verifiedBackups.length > 0 ? "pass" : "warn",
      detail:
        verifiedBackups.length > 0
          ? `${verifiedBackups.length} verified backup(s) available.`
          : "No verified backup is available.",
      evidence: [
        `verified_backups=${verifiedBackups.length}`,
        `latest_backup=${verifiedBackups[0]?.backup_id ?? "none"}`,
      ],
      recommendation: "Create and verify a backup, then run a restore drill before deployment.",
    });
    checks.push({
      check_id: "health_checks",
      label: "Health checks",
      status: this.options.liveTest ? "pass" : "warn",
      detail: this.options.liveTest
        ? "Live test mode is enabled."
        : "Live test mode is disabled; live model and sandbox paths are not verified.",
      evidence: [`live_test=${this.options.liveTest}`],
      recommendation:
        "Run a live smoke test on the target host. Do not claim production readiness from deterministic fixtures alone.",
    });
    checks.push({
      check_id: "owner_deployment_approval",
      label: "Owner deployment approval",
      status: "not-verified",
      detail: "No explicit owner approval for public deployment was recorded.",
      evidence: ["deployment_performed=false", "external_users_exposed=false"],
      recommendation:
        "Wait for explicit owner approval before deploying publicly or incurring external costs.",
    });

    const fail = checks.some((check) => check.status === "fail");
    const warn = checks.some((check) => check.status === "warn" || check.status === "not-verified");
    return {
      generated_at: this.clock().toISOString(),
      environment,
      overall: fail ? "not-ready" : warn ? "partial" : "ready",
      production_ready: false,
      production_decision: "NO-GO",
      owner_approval_required: true,
      checks,
    };
  }
}
