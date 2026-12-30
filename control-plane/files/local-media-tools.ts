import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

import { validateVoiceWorkerUrl } from "../voice/voice-service.ts";

const DEFAULT_OCR_TIMEOUT_MS = 30_000;
const DEFAULT_SCAN_TIMEOUT_MS = 30_000;
const MAX_TOOL_OUTPUT_BYTES = 5 * 1024 * 1024;
const MAX_FRAME_BYTES = 6 * 1024 * 1024;
const MAX_AUDIO_BYTES = 25 * 1024 * 1024;

export function findExecutable(explicit: string | undefined, name: string): string | null {
  if (explicit && explicit.trim().length > 0) {
    const candidate = path.resolve(explicit.trim());
    try {
      fs.accessSync(candidate, fs.constants.X_OK);
      return candidate;
    } catch {
      return null;
    }
  }
  const pathValue = process.env.PATH ?? "";
  for (const directory of pathValue.split(path.delimiter)) {
    if (!directory) continue;
    const candidate = path.join(directory, name);
    try {
      fs.accessSync(candidate, fs.constants.X_OK);
      return candidate;
    } catch {
      continue;
    }
  }
  return null;
}

function runTool(
  executable: string,
  args: string[],
  timeoutMs: number,
): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(executable, args, {
      shell: false,
      stdio: ["ignore", "pipe", "pipe"],
      env: {
        PATH: process.env.PATH ?? "/usr/local/bin:/usr/bin:/bin",
        HOME: process.env.HOME ?? "/tmp",
        LANG: "C.UTF-8",
      },
    });
    let stdout = "";
    let stderr = "";
    let settled = false;
    const finish = (fn: () => void): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      fn();
    };
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      finish(() => reject(new Error("LOCAL_TOOL_TIMEOUT")));
    }, timeoutMs);
    timer.unref?.();
    child.stdout.on("data", (chunk: Buffer) => {
      if (stdout.length < MAX_TOOL_OUTPUT_BYTES) stdout += chunk.toString("utf8");
      if (stdout.length > MAX_TOOL_OUTPUT_BYTES) child.kill("SIGKILL");
    });
    child.stderr.on("data", (chunk: Buffer) => {
      if (stderr.length < 64_000) stderr += chunk.toString("utf8");
    });
    child.on("error", (error) => finish(() => reject(error)));
    child.on("close", (code) => {
      finish(() => resolve({ code: code ?? -1, stdout, stderr }));
    });
  });
}

function runBinary(
  executable: string,
  args: string[],
  timeoutMs: number,
  maxBytes: number,
): Promise<{ code: number; stdout: Buffer; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(executable, args, {
      shell: false,
      stdio: ["ignore", "pipe", "pipe"],
      env: {
        PATH: process.env.PATH ?? "/usr/local/bin:/usr/bin:/bin",
        HOME: process.env.HOME ?? "/tmp",
        LANG: "C.UTF-8",
      },
    });
    const chunks: Buffer[] = [];
    let total = 0;
    let stderr = "";
    let settled = false;
    const finish = (fn: () => void): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      fn();
    };
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      finish(() => reject(new Error("LOCAL_TOOL_TIMEOUT")));
    }, timeoutMs);
    timer.unref?.();
    child.stdout.on("data", (chunk: Buffer) => {
      total += chunk.length;
      if (total > maxBytes) {
        child.kill("SIGKILL");
        finish(() => reject(new Error("LOCAL_TOOL_OUTPUT_LIMIT")));
        return;
      }
      chunks.push(chunk);
    });
    child.stderr.on("data", (chunk: Buffer) => {
      if (stderr.length < 64_000) stderr += chunk.toString("utf8");
    });
    child.on("error", (error) => finish(() => reject(error)));
    child.on("close", (code) => {
      finish(() => resolve({ code: code ?? -1, stdout: Buffer.concat(chunks), stderr }));
    });
  });
}

export interface LocalVideoTools {
  configured: boolean;
  ffmpeg: string | null;
  ffprobe: string | null;
  probe: (absolutePath: string) => Promise<Record<string, unknown> | null>;
  extractFrame: (
    absolutePath: string,
    atSeconds?: number,
  ) => Promise<{ bytes: Buffer; mime_type: "image/jpeg"; at_seconds: number } | null>;
  extractAudio: (absolutePath: string, maxSeconds?: number) => Promise<Buffer | null>;
}

export function createLocalVideoTools(): LocalVideoTools {
  const ffmpeg = findExecutable(process.env.TEJAURA_FFMPEG_PATH, "ffmpeg");
  const ffprobe = findExecutable(process.env.TEJAURA_FFPROBE_PATH, "ffprobe");
  const configured = Boolean(ffmpeg && ffprobe);
  return {
    configured,
    ffmpeg,
    ffprobe,
    probe: async (absolutePath) => {
      if (!ffprobe) return null;
      const result = await runTool(
        ffprobe,
        ["-v", "error", "-print_format", "json", "-show_format", "-show_streams", absolutePath],
        30_000,
      );
      if (result.code !== 0)
        throw new Error(`VIDEO_PROBE_FAILED: ffprobe exited with ${result.code}.`);
      try {
        const parsed = JSON.parse(result.stdout) as unknown;
        return parsed && typeof parsed === "object" && !Array.isArray(parsed)
          ? (parsed as Record<string, unknown>)
          : null;
      } catch {
        throw new Error("VIDEO_PROBE_INVALID: ffprobe returned invalid JSON.");
      }
    },
    extractFrame: async (absolutePath, atSeconds = 1) => {
      if (!ffmpeg) return null;
      const at = Math.max(0, Math.min(Number.isFinite(atSeconds) ? atSeconds : 1, 3_600));
      const result = await runBinary(
        ffmpeg,
        [
          "-v",
          "error",
          "-ss",
          String(at),
          "-i",
          absolutePath,
          "-frames:v",
          "1",
          "-vf",
          "scale=w=min(1280\\,iw):h=-2",
          "-f",
          "image2pipe",
          "-vcodec",
          "mjpeg",
          "pipe:1",
        ],
        60_000,
        MAX_FRAME_BYTES,
      );
      if (result.code !== 0)
        throw new Error(`VIDEO_FRAME_FAILED: ffmpeg exited with ${result.code}.`);
      return result.stdout.length > 0
        ? { bytes: result.stdout, mime_type: "image/jpeg", at_seconds: at }
        : null;
    },
    extractAudio: async (absolutePath, maxSeconds = 120) => {
      if (!ffmpeg) return null;
      const seconds = Math.max(1, Math.min(Number.isFinite(maxSeconds) ? maxSeconds : 120, 600));
      const result = await runBinary(
        ffmpeg,
        [
          "-v",
          "error",
          "-i",
          absolutePath,
          "-t",
          String(seconds),
          "-vn",
          "-ac",
          "1",
          "-ar",
          "16000",
          "-f",
          "wav",
          "pipe:1",
        ],
        120_000,
        MAX_AUDIO_BYTES,
      );
      if (result.code !== 0)
        throw new Error(`VIDEO_AUDIO_FAILED: ffmpeg exited with ${result.code}.`);
      return result.stdout.length > 0 ? result.stdout : null;
    },
  };
}

export interface LocalOcrRunner {
  configured: boolean;
  executable: string | null;
  run: (absolutePath: string, mimeType: string) => Promise<{ text: string; engine: string } | null>;
}

export function createLocalOcrRunner(): LocalOcrRunner {
  const executable = findExecutable(process.env.TEJAURA_TESSERACT_PATH, "tesseract");
  return {
    configured: Boolean(executable),
    executable,
    run: async (absolutePath: string, _mimeType: string) => {
      if (!executable) return null;
      const result = await runTool(
        executable,
        [absolutePath, "stdout", "-l", "eng"],
        DEFAULT_OCR_TIMEOUT_MS,
      );
      if (result.code !== 0) {
        throw new Error(`OCR_FAILED: tesseract exited with code ${result.code}.`);
      }
      const text = result.stdout.trim();
      return text.length > 0 ? { text, engine: "tesseract" } : null;
    },
  };
}

export interface LocalMalwareScanner {
  configured: boolean;
  executable: string | null;
  run: (absolutePath: string) => Promise<{ clean: boolean; status: string; detail?: string }>;
}

export function createLocalMalwareScanner(): LocalMalwareScanner {
  const executable = findExecutable(process.env.TEJAURA_CLAMSCAN_PATH, "clamdscan");
  return {
    configured: Boolean(executable),
    executable,
    run: async (absolutePath: string) => {
      if (!executable) return { clean: true, status: "not_configured" };
      const result = await runTool(
        executable,
        ["--no-summary", absolutePath],
        DEFAULT_SCAN_TIMEOUT_MS,
      );
      if (result.code === 0) return { clean: true, status: "clean" };
      if (result.code === 1) {
        return {
          clean: false,
          status: "infected",
          detail: result.stdout.slice(0, 500),
        };
      }
      throw new Error(`MALWARE_SCANNER_FAILED: clamdscan exited with code ${result.code}.`);
    },
  };
}

export function localVoiceWorkerConfigured(baseUrl: string | undefined): boolean {
  if (!baseUrl || baseUrl.trim().length === 0) return false;
  try {
    const parsed = new URL(validateVoiceWorkerUrl(baseUrl));
    return ["localhost", "127.0.0.1", "[::1]", "::1"].includes(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}
