import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  createLocalOcrRunner,
  createLocalVideoTools,
  sha256Hex,
} from "../control-plane/files/index.ts";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const artifactsDir = path.join(root, "artifacts", "phase27-live-media");
const imagePath = path.join(root, "control-plane/tests/fixtures/live/ocr-sample.png");
const videoPath = path.join(root, "control-plane/tests/fixtures/live/video-sample.mp4");

interface Check {
  name: string;
  ok: boolean;
  detail: string;
}

function writeArtifact(
  name: string,
  bytes: Buffer,
): { name: string; bytes: number; sha256: string } {
  fs.writeFileSync(path.join(artifactsDir, name), bytes);
  return { name, bytes: bytes.length, sha256: sha256Hex(bytes) };
}

async function waitForWorker(
  port: number,
  token: string,
  child: ReturnType<typeof spawn>,
): Promise<void> {
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`Voice worker exited with ${child.exitCode}.`);
    try {
      const response = await fetch(`http://127.0.0.1:${port}/internal/health`, {
        headers: { "X-TEJAURA-Worker-Token": token },
        signal: AbortSignal.timeout(1_000),
      });
      if (response.ok) return;
    } catch {
      // Worker is still starting.
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error("Voice worker did not become healthy.");
}

async function main(): Promise<void> {
  fs.mkdirSync(artifactsDir, { recursive: true });
  const checks: Check[] = [];
  const startedAt = new Date().toISOString();

  if (!fs.existsSync(imagePath) || !fs.existsSync(videoPath)) {
    throw new Error("Phase 27 live media fixtures are missing.");
  }

  const ocr = createLocalOcrRunner();
  if (!ocr.configured) {
    checks.push({
      name: "OCR engine discovery",
      ok: false,
      detail: "tesseract not found; set TEJAURA_TESSERACT_PATH.",
    });
  } else {
    const ocrStarted = Date.now();
    const result = await ocr.run(imagePath, "image/png");
    const text = result?.text ?? "";
    checks.push({
      name: "OCR engine discovery",
      ok: true,
      detail: `engine=${result?.engine ?? "none"} executable=${ocr.executable ?? "unknown"}`,
    });
    checks.push({
      name: "Real image OCR",
      ok: /TEJAURA PHASE 27 OCR EVIDENCE/i.test(text),
      detail: `text=${JSON.stringify(text)} latency_ms=${Date.now() - ocrStarted}`,
    });
  }

  const video = createLocalVideoTools();
  checks.push({
    name: "FFmpeg engine discovery",
    ok: video.configured,
    detail: `ffmpeg=${video.ffmpeg ?? "missing"} ffprobe=${video.ffprobe ?? "missing"}`,
  });
  let audioPath: string | null = null;
  if (video.configured) {
    const probeStarted = Date.now();
    const probe = await video.probe(videoPath);
    checks.push({
      name: "Real video probe",
      ok: Boolean(probe && typeof (probe as { format?: unknown }).format === "object"),
      detail: `latency_ms=${Date.now() - probeStarted} metadata=${JSON.stringify(probe).slice(0, 800)}`,
    });
    const frameStarted = Date.now();
    const frame = await video.extractFrame(videoPath, 1);
    checks.push({
      name: "Real video frame extraction",
      ok: Boolean(frame && frame.bytes.length > 100),
      detail: `latency_ms=${Date.now() - frameStarted} bytes=${frame?.bytes.length ?? 0} mime=${frame?.mime_type ?? "none"}`,
    });
    if (frame) writeArtifact("video-frame.jpg", frame.bytes);
    const audioStarted = Date.now();
    const audio = await video.extractAudio(videoPath, 120);
    if (audio) {
      audioPath = path.join(artifactsDir, "video-audio.wav");
      fs.writeFileSync(audioPath, audio);
    }
    checks.push({
      name: "Real video audio extraction",
      ok: Boolean(audio && audio.length > 1_000),
      detail: `latency_ms=${Date.now() - audioStarted} bytes=${audio?.length ?? 0}`,
    });
  }

  const whisperBin = process.env.TEJAURA_WHISPER_BIN?.trim() ?? "";
  const whisperModel = process.env.TEJAURA_WHISPER_MODEL?.trim() ?? "";
  let transcript: Record<string, unknown> | null = null;
  if (!whisperBin || !whisperModel || !audioPath) {
    checks.push({
      name: "Real local speech transcription",
      ok: false,
      detail: "Set TEJAURA_WHISPER_BIN and TEJAURA_WHISPER_MODEL; extracted audio is required.",
    });
  } else {
    const token = `phase27-${crypto.randomUUID()}`;
    const child = spawn(
      "python3",
      ["workers/voice/server.py", "--host", "127.0.0.1", "--port", "0", "--mode", "local"],
      {
        cwd: root,
        env: {
          ...process.env,
          TEJAURA_VOICE_WORKER_TOKEN: token,
          TEJAURA_WHISPER_BIN: whisperBin,
          TEJAURA_WHISPER_MODEL: whisperModel,
          TEJAURA_WHISPER_LANGUAGE: process.env.TEJAURA_WHISPER_LANGUAGE ?? "en",
        },
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    try {
      const line = await new Promise<string>((resolve, reject) => {
        const timer = setTimeout(
          () => reject(new Error("Voice worker startup timed out.")),
          15_000,
        );
        child.stdout!.on("data", (chunk: Buffer) => {
          const match = chunk.toString("utf8").match(/http:\/\/127\.0\.0\.1:(\d+)/);
          if (match) {
            clearTimeout(timer);
            resolve(match[1]!);
          }
        });
        child.on("error", reject);
      });
      const port = Number.parseInt(line, 10);
      await waitForWorker(port, token, child);
      const started = Date.now();
      const response = await fetch(`http://127.0.0.1:${port}/internal/stt`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "X-TEJAURA-Worker-Token": token,
        },
        body: JSON.stringify({
          audio_base64: fs.readFileSync(audioPath).toString("base64"),
          mime_type: "audio/wav",
        }),
        signal: AbortSignal.timeout(180_000),
      });
      transcript = (await response.json()) as Record<string, unknown>;
      checks.push({
        name: "Real local speech transcription",
        ok: response.ok && typeof transcript.text === "string" && transcript.text.length > 0,
        detail: `latency_ms=${Date.now() - started} response=${JSON.stringify(transcript).slice(0, 1_500)}`,
      });
      checks.push({
        name: "Speech timestamp segments",
        ok: Array.isArray(transcript.segments) && transcript.segments.length > 0,
        detail: Array.isArray(transcript.segments)
          ? JSON.stringify(transcript.segments).slice(0, 1_000)
          : "No timestamp segments were returned.",
      });
    } finally {
      child.kill("SIGTERM");
      await new Promise((resolve) => setTimeout(resolve, 300));
      if (child.exitCode === null) child.kill("SIGKILL");
    }
  }

  const passed = checks.filter((check) => check.ok).length;
  const evidence = {
    phase: 27,
    generated_at: new Date().toISOString(),
    started_at: startedAt,
    host: {
      platform: process.platform,
      arch: process.arch,
      release: process.release,
    },
    engines: {
      tesseract: ocr.executable,
      ffmpeg: video.ffmpeg,
      ffprobe: video.ffprobe,
      whisper_bin: whisperBin || null,
      whisper_model: whisperModel || null,
    },
    artifacts: [
      writeArtifact("ocr-sample.png", fs.readFileSync(imagePath)),
      writeArtifact("video-sample.mp4", fs.readFileSync(videoPath)),
    ],
    checks,
    transcript,
    summary: {
      checks: checks.length,
      passed,
      failed: checks.length - passed,
      status: passed === checks.length ? "VERIFIED OPERATIONAL" : "PARTIALLY OPERATIONAL",
    },
  };
  const output = path.join(artifactsDir, "phase-27-live-media-evidence.json");
  fs.writeFileSync(output, `${JSON.stringify(evidence, null, 2)}\n`);
  process.stdout.write(`${JSON.stringify(evidence.summary)} evidence=${output}\n`);
  if (passed !== checks.length) process.exitCode = 1;
}

main().catch((error: unknown) => {
  process.stderr.write(
    `${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`,
  );
  process.exitCode = 1;
});
