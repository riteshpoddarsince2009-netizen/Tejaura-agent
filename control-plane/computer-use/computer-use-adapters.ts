import { execFile } from "node:child_process";
import { promisify } from "node:util";

import type { ComputerUseAdapter, ComputerUseScreenshot } from "./computer-use-types.ts";

const execFileAsync = promisify(execFile);

function errorMessage(err: unknown): string {
  if (err && typeof err === "object" && "stderr" in err) {
    const stderr = String((err as { stderr?: unknown }).stderr ?? "").trim();
    if (stderr) return stderr.slice(0, 500);
  }
  return err instanceof Error ? err.message : "Computer-use command failed.";
}

export class LocalDisplayComputerUseAdapter implements ComputerUseAdapter {
  readonly providerId = "local_display_v1";
  readonly isolation = "host_display" as const;

  async isDisplayAvailable(display: string): Promise<boolean> {
    if (!display.trim()) return false;
    try {
      await execFileAsync("xdotool", ["getdisplaygeometry"], {
        env: { ...process.env, DISPLAY: display },
        timeout: 5_000,
      });
      return true;
    } catch {
      return false;
    }
  }

  async captureScreenshot(display: string): Promise<ComputerUseScreenshot> {
    const { stdout } = await execFileAsync("import", ["-window", "root", "png:-"], {
      env: { ...process.env, DISPLAY: display },
      encoding: "buffer",
      maxBuffer: 24 * 1024 * 1024,
      timeout: 15_000,
    });
    const buffer = Buffer.isBuffer(stdout) ? stdout : Buffer.from(stdout);
    const size = await this.geometry(display);
    return {
      image_base64: buffer.toString("base64"),
      mime_type: "image/png",
      width: size.width,
      height: size.height,
    };
  }

  async click(input: {
    display: string;
    x: number;
    y: number;
    button: "left" | "middle" | "right";
    count: number;
  }): Promise<Record<string, unknown>> {
    const button = input.button === "right" ? "3" : input.button === "middle" ? "2" : "1";
    await this.xdotool(input.display, [
      "mousemove",
      String(input.x),
      String(input.y),
      "click",
      "--repeat",
      String(input.count),
      button,
    ]);
    return { clicked: true, x: input.x, y: input.y, button: input.button, count: input.count };
  }

  async typeText(input: { display: string; text: string }): Promise<Record<string, unknown>> {
    await this.xdotool(input.display, ["type", "--clearmodifiers", "--", input.text]);
    return { typed: true, length: input.text.length };
  }

  async pressKey(input: { display: string; key: string }): Promise<Record<string, unknown>> {
    await this.xdotool(input.display, ["key", "--clearmodifiers", input.key]);
    return { pressed: input.key };
  }

  async scroll(input: {
    display: string;
    x: number;
    y: number;
    amount: number;
  }): Promise<Record<string, unknown>> {
    const button = input.amount < 0 ? "4" : "5";
    const repeats = Math.max(1, Math.min(50, Math.abs(Math.round(input.amount))));
    await this.xdotool(input.display, [
      "mousemove",
      String(input.x),
      String(input.y),
      "click",
      "--repeat",
      String(repeats),
      button,
    ]);
    return { scrolled: input.amount, x: input.x, y: input.y };
  }

  async move(input: { display: string; x: number; y: number }): Promise<Record<string, unknown>> {
    await this.xdotool(input.display, ["mousemove", String(input.x), String(input.y)]);
    return { moved: true, x: input.x, y: input.y };
  }

  private async xdotool(display: string, args: string[]): Promise<void> {
    try {
      await execFileAsync("xdotool", args, {
        env: { ...process.env, DISPLAY: display },
        timeout: 10_000,
        maxBuffer: 1024 * 1024,
      });
    } catch (err) {
      throw new Error(errorMessage(err));
    }
  }

  private async geometry(display: string): Promise<{ width: number; height: number }> {
    try {
      const { stdout } = await execFileAsync("xdotool", ["getdisplaygeometry"], {
        env: { ...process.env, DISPLAY: display },
        timeout: 5_000,
      });
      const [width, height] = String(stdout).trim().split(/\s+/).map(Number);
      return {
        width: Number.isFinite(width) ? width : 0,
        height: Number.isFinite(height) ? height : 0,
      };
    } catch {
      return { width: 0, height: 0 };
    }
  }
}

export class MockComputerUseAdapter implements ComputerUseAdapter {
  readonly providerId = "mock_computer_use_v1";
  readonly isolation = "mock" as const;
  readonly calls: Array<{ method: string; input: Record<string, unknown> }> = [];
  private readonly displayAvailable: boolean;
  private readonly screenshot: ComputerUseScreenshot;

  constructor(
    options: {
      display_available?: boolean;
      screenshot?: Partial<ComputerUseScreenshot>;
    } = {},
  ) {
    this.displayAvailable = options.display_available ?? true;
    this.screenshot = {
      image_base64:
        options.screenshot?.image_base64 ??
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAFgwJ/lK3Q6wAAAABJRU5ErkJggg==",
      mime_type: options.screenshot?.mime_type ?? "image/png",
      width: options.screenshot?.width ?? 1,
      height: options.screenshot?.height ?? 1,
    };
  }

  async isDisplayAvailable(): Promise<boolean> {
    return this.displayAvailable;
  }

  async captureScreenshot(): Promise<ComputerUseScreenshot> {
    this.calls.push({ method: "screenshot", input: {} });
    return this.screenshot;
  }

  async click(input: {
    display: string;
    x: number;
    y: number;
    button: "left" | "middle" | "right";
    count: number;
  }): Promise<Record<string, unknown>> {
    this.calls.push({ method: "click", input: { ...input } });
    return { clicked: true, ...input };
  }

  async typeText(input: { display: string; text: string }): Promise<Record<string, unknown>> {
    this.calls.push({ method: "type", input: { ...input } });
    return { typed: true };
  }

  async pressKey(input: { display: string; key: string }): Promise<Record<string, unknown>> {
    this.calls.push({ method: "key", input: { ...input } });
    return { pressed: input.key };
  }

  async scroll(input: {
    display: string;
    x: number;
    y: number;
    amount: number;
  }): Promise<Record<string, unknown>> {
    this.calls.push({ method: "scroll", input: { ...input } });
    return { scrolled: input.amount };
  }

  async move(input: { display: string; x: number; y: number }): Promise<Record<string, unknown>> {
    this.calls.push({ method: "move", input: { ...input } });
    return { moved: true };
  }
}

export class UnavailableComputerUseAdapter implements ComputerUseAdapter {
  readonly providerId = "computer_use_unavailable";
  readonly isolation = "unavailable" as const;

  constructor(private readonly reason = "No isolated computer-use worker is configured.") {}

  async isDisplayAvailable(): Promise<boolean> {
    return false;
  }

  async captureScreenshot(): Promise<ComputerUseScreenshot> {
    throw new Error(this.reason);
  }

  async click(): Promise<Record<string, unknown>> {
    throw new Error(this.reason);
  }

  async typeText(): Promise<Record<string, unknown>> {
    throw new Error(this.reason);
  }

  async pressKey(): Promise<Record<string, unknown>> {
    throw new Error(this.reason);
  }

  async scroll(): Promise<Record<string, unknown>> {
    throw new Error(this.reason);
  }

  async move(): Promise<Record<string, unknown>> {
    throw new Error(this.reason);
  }
}
