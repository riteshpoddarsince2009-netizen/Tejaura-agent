import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

import { validateVoiceWorkerUrl } from '../voice/voice-service.ts';

const DEFAULT_OCR_TIMEOUT_MS = 30_000;
const DEFAULT_SCAN_TIMEOUT_MS = 30_000;
const MAX_TOOL_OUTPUT_BYTES = 5 * 1024 * 1024;

function findExecutable(explicit: string | undefined, name: string): string | null {
  if (explicit && explicit.trim().length > 0) {
    const candidate = path.resolve(explicit.trim());
    try {
      fs.accessSync(candidate, fs.constants.X_OK);
      return candidate;
    } catch {
      return null;
    }
  }
  const pathValue = process.env.PATH ?? '';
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
      stdio: ['ignore', 'pipe', 'pipe'],
      env: {
        PATH: process.env.PATH ?? '/usr/local/bin:/usr/bin:/bin',
        HOME: process.env.HOME ?? '/tmp',
        LANG: 'C.UTF-8',
      },
    });
    let stdout = '';
    let stderr = '';
    let settled = false;
    const finish = (fn: () => void): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      fn();
    };
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      finish(() => reject(new Error('LOCAL_TOOL_TIMEOUT')));
    }, timeoutMs);
    timer.unref?.();
    child.stdout.on('data', (chunk: Buffer) => {
      if (stdout.length < MAX_TOOL_OUTPUT_BYTES) stdout += chunk.toString('utf8');
      if (stdout.length > MAX_TOOL_OUTPUT_BYTES) child.kill('SIGKILL');
    });
    child.stderr.on('data', (chunk: Buffer) => {
      if (stderr.length < 64_000) stderr += chunk.toString('utf8');
    });
    child.on('error', (error) => finish(() => reject(error)));
    child.on('close', (code) => {
      finish(() => resolve({ code: code ?? -1, stdout, stderr }));
    });
  });
}

export interface LocalOcrRunner {
  configured: boolean;
  executable: string | null;
  run: (absolutePath: string, mimeType: string) => Promise<{ text: string; engine: string } | null>;
}

export function createLocalOcrRunner(): LocalOcrRunner {
  const executable = findExecutable(process.env.TEJAURA_TESSERACT_PATH, 'tesseract');
  return {
    configured: Boolean(executable),
    executable,
    run: async (absolutePath: string, _mimeType: string) => {
      if (!executable) return null;
      const result = await runTool(executable, [absolutePath, 'stdout', '-l', 'eng'], DEFAULT_OCR_TIMEOUT_MS);
      if (result.code !== 0) {
        throw new Error(`OCR_FAILED: tesseract exited with code ${result.code}.`);
      }
      const text = result.stdout.trim();
      return text.length > 0 ? { text, engine: 'tesseract' } : null;
    },
  };
}

export interface LocalMalwareScanner {
  configured: boolean;
  executable: string | null;
  run: (absolutePath: string) => Promise<{ clean: boolean; status: string; detail?: string }>;
}

export function createLocalMalwareScanner(): LocalMalwareScanner {
  const executable = findExecutable(process.env.TEJAURA_CLAMSCAN_PATH, 'clamdscan');
  return {
    configured: Boolean(executable),
    executable,
    run: async (absolutePath: string) => {
      if (!executable) return { clean: true, status: 'not_configured' };
      const result = await runTool(executable, ['--no-summary', absolutePath], DEFAULT_SCAN_TIMEOUT_MS);
      if (result.code === 0) return { clean: true, status: 'clean' };
      if (result.code === 1) {
        return {
          clean: false,
          status: 'infected',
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
    return ['localhost', '127.0.0.1', '[::1]', '::1'].includes(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}
