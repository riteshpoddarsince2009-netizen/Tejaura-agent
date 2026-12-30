import fs from "node:fs";
import path from "node:path";

export interface KillSwitchSnapshot {
  paused: boolean;
  reason: string | null;
  updated_at: string | null;
  updated_by: string | null;
}

export interface OperationalKillSwitchOptions {
  filePath: string;
  clock?: () => Date;
}

const UNPAUSED: KillSwitchSnapshot = {
  paused: false,
  reason: null,
  updated_at: null,
  updated_by: null,
};

function isSnapshot(value: unknown): value is KillSwitchSnapshot {
  if (typeof value !== "object" || value === null) return false;
  const record = value as Record<string, unknown>;
  return (
    typeof record.paused === "boolean" &&
    (record.reason === null || typeof record.reason === "string") &&
    (record.updated_at === null || typeof record.updated_at === "string") &&
    (record.updated_by === null || typeof record.updated_by === "string")
  );
}

export class OperationalKillSwitch {
  private readonly filePath: string;
  private readonly clock: () => Date;

  constructor(options: OperationalKillSwitchOptions) {
    if (
      typeof options.filePath !== "string" ||
      options.filePath.trim().length === 0 ||
      options.filePath.includes("\0")
    ) {
      throw new Error("Kill switch requires a safe file path.");
    }
    this.filePath = path.resolve(options.filePath);
    this.clock = options.clock ?? (() => new Date());
  }

  read(): KillSwitchSnapshot {
    try {
      const raw = fs.readFileSync(this.filePath, "utf8");
      const parsed = JSON.parse(raw) as unknown;
      if (isSnapshot(parsed)) return parsed;
      return {
        paused: true,
        reason: "Kill switch state is malformed. Fail closed.",
        updated_at: null,
        updated_by: null,
      };
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") return UNPAUSED;
      return {
        paused: true,
        reason: "Kill switch state is unreadable. Fail closed.",
        updated_at: null,
        updated_by: null,
      };
    }
  }

  isPaused(): boolean {
    return this.read().paused;
  }

  pause(input: { reason: string; actor_id: string }): KillSwitchSnapshot {
    const reason = input.reason.trim();
    if (reason.length < 3 || reason.length > 500) {
      throw new Error("Kill switch reason must be 3-500 characters.");
    }
    return this.write({
      paused: true,
      reason,
      updated_at: this.clock().toISOString(),
      updated_by: input.actor_id,
    });
  }

  resume(input: { actor_id: string }): KillSwitchSnapshot {
    return this.write({
      paused: false,
      reason: null,
      updated_at: this.clock().toISOString(),
      updated_by: input.actor_id,
    });
  }

  private write(snapshot: KillSwitchSnapshot): KillSwitchSnapshot {
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true, mode: 0o700 });
    const temporary = `${this.filePath}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(temporary, `${JSON.stringify(snapshot, null, 2)}\n`, {
      encoding: "utf8",
      mode: 0o600,
    });
    fs.renameSync(temporary, this.filePath);
    return snapshot;
  }
}
