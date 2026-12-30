import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import { redactSensitiveData } from "../../core/privacy/index.ts";
import { fenceUntrustedContent, scanUntrustedContent } from "../../core/security/index.ts";

const DEFAULT_MAX_FILES = 2_000;
const DEFAULT_MAX_FILE_BYTES = 512 * 1024;
const DEFAULT_MAX_TOTAL_BYTES = 24 * 1024 * 1024;
const DEFAULT_MAX_CONTEXT_FILES = 8;
const DEFAULT_MAX_CONTEXT_CHARS = 12_000;
const MAX_EXCERPT_CHARS = 1_800;
const MAX_SYMBOLS = 40;
const MAX_IMPORTS = 40;

const ALLOWED_EXTENSIONS = new Set([
  ".ts",
  ".tsx",
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
  ".json",
  ".css",
  ".html",
  ".md",
  ".py",
  ".sh",
  ".yaml",
  ".yml",
  ".sql",
  ".toml",
  ".xml",
  ".svg",
]);

const IGNORED_DIRS = new Set([
  ".git",
  "node_modules",
  "dist",
  "build",
  "coverage",
  ".next",
  ".nuxt",
  ".venv",
  "venv",
  "__pycache__",
  ".cache",
  "artifacts",
  "test-results",
  "playwright-report",
  ".agent_tmp",
  ".turbo",
  "tmp",
  "logs",
]);

const BLOCKED_FILE_NAMES = new Set([
  ".env",
  ".npmrc",
  ".pypirc",
  ".netrc",
  ".git-credentials",
  "id_rsa",
  "id_ed25519",
  "credentials",
  "secrets",
]);

const BLOCKED_EXTENSIONS = new Set([
  ".pem",
  ".key",
  ".p12",
  ".pfx",
  ".keystore",
  ".jks",
  ".sqlite",
  ".db",
]);

const SECRET_PATTERNS: Array<[RegExp, string]> = [
  [/\bBearer\s+[A-Za-z0-9._~+/=-]+/gi, "Bearer [redacted]"],
  [/\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b/g, "[redacted-token]"],
  [/\bsk-[A-Za-z0-9_-]{16,}\b/g, "[redacted-key]"],
  [/\bAKIA[0-9A-Z]{16}\b/g, "[redacted-key]"],
  [/\bAIza[0-9A-Za-z_-]{35}\b/g, "[redacted-key]"],
  [/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g, "[redacted-jwt]"],
  [/https?:\/\/[^\s/@]+:[^\s/@]+@/gi, "https://[redacted]@"],
  [
    /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
    "[redacted-private-key]",
  ],
  [
    /\b(api[_-]?key|access[_-]?token|refresh[_-]?token|client[_-]?secret|password|secret)\b\s*[:=]\s*['"][^'"]+['"]/gi,
    "$1=[redacted]",
  ],
];

const STOPWORDS = new Set([
  "the",
  "a",
  "an",
  "and",
  "or",
  "to",
  "of",
  "in",
  "on",
  "for",
  "with",
  "from",
  "by",
  "is",
  "are",
  "be",
  "this",
  "that",
  "it",
  "as",
  "at",
  "we",
  "you",
  "i",
  "can",
  "should",
  "would",
  "could",
  "please",
  "make",
  "add",
]);

export interface RepositoryIndexedFile {
  path: string;
  size: number;
  lines: number;
  sha256: string;
  language: string;
  symbols: string[];
  imports: string[];
  exports: string[];
  content: string;
}

export interface RepositoryIndex {
  files: RepositoryIndexedFile[];
  skipped: number;
  bytes: number;
  duration_ms: number;
}

export interface RepositoryContextFile {
  path: string;
  score: number;
  reasons: string[];
  language: string;
  symbols: string[];
  imports: string[];
  start_line: number;
  end_line: number;
  excerpt: string;
  prompt_text: string;
  truncated: boolean;
  untrusted: true;
  injection_flags: string[];
}

export interface RepositoryContextBundle {
  objective: string;
  files: RepositoryContextFile[];
  total_chars: number;
  truncated: boolean;
  index: {
    files: number;
    skipped: number;
    bytes: number;
    duration_ms: number;
  };
  warnings: string[];
}

export interface RepositoryIndexOptions {
  maxFiles?: number;
  maxFileBytes?: number;
  maxTotalBytes?: number;
}

export interface RepositoryContextOptions extends RepositoryIndexOptions {
  maxContextFiles?: number;
  maxContextChars?: number;
}

function languageFor(extension: string): string {
  switch (extension) {
    case ".ts":
      return "typescript";
    case ".tsx":
      return "tsx";
    case ".js":
    case ".mjs":
    case ".cjs":
      return "javascript";
    case ".jsx":
      return "jsx";
    case ".json":
      return "json";
    case ".css":
      return "css";
    case ".html":
      return "html";
    case ".md":
      return "markdown";
    case ".py":
      return "python";
    case ".sh":
      return "shell";
    case ".yaml":
    case ".yml":
      return "yaml";
    case ".sql":
      return "sql";
    case ".toml":
      return "toml";
    case ".xml":
    case ".svg":
      return "xml";
    default:
      return "text";
  }
}

function redactCodeSecrets(value: string): string {
  let text = value;
  for (const [pattern, replacement] of SECRET_PATTERNS) {
    text = text.replace(pattern, replacement);
  }
  return text;
}

function isBlockedFile(name: string): boolean {
  const lower = name.toLowerCase();
  if (BLOCKED_FILE_NAMES.has(lower)) return true;
  if (lower.startsWith(".env")) return true;
  if (/^(secrets?|credentials?)(\.[a-z0-9]+)?$/.test(lower)) return true;
  return BLOCKED_EXTENSIONS.has(path.extname(lower));
}

function collectUnique(target: string[], pattern: RegExp, content: string, limit: number): void {
  for (const match of content.matchAll(pattern)) {
    const value = match[1];
    if (value && !target.includes(value) && target.length < limit) target.push(value);
  }
}

export function extractSymbols(content: string): string[] {
  const symbols: string[] = [];
  collectUnique(
    symbols,
    /\bexport\s+(?:default\s+)?(?:async\s+)?(?:function|class|interface|type|enum|const|let|var)\s+([A-Za-z_$][\w$]*)/g,
    content,
    MAX_SYMBOLS,
  );
  collectUnique(symbols, /\b(?:function|class)\s+([A-Za-z_$][\w$]*)/g, content, MAX_SYMBOLS);
  collectUnique(
    symbols,
    /^\s*(?:export\s+)?const\s+([A-Za-z_$][\w$]*)\s*=/gm,
    content,
    MAX_SYMBOLS,
  );
  collectUnique(symbols, /^\s*def\s+([A-Za-z_]\w*)/gm, content, MAX_SYMBOLS);
  collectUnique(symbols, /^\s*class\s+([A-Za-z_]\w*)/gm, content, MAX_SYMBOLS);
  return symbols;
}

export function extractImports(content: string): string[] {
  const imports: string[] = [];
  collectUnique(imports, /\bfrom\s+['"]([^'"]+)['"]/g, content, MAX_IMPORTS);
  collectUnique(imports, /\brequire\(\s*['"]([^'"]+)['"]\s*\)/g, content, MAX_IMPORTS);
  collectUnique(imports, /^\s*import\s+['"]([^'"]+)['"]/gm, content, MAX_IMPORTS);
  collectUnique(imports, /^\s*from\s+(\S+)\s+import/gm, content, MAX_IMPORTS);
  return imports;
}

export function extractExports(content: string): string[] {
  const exports: string[] = [];
  collectUnique(
    exports,
    /\bexport\s+(?:default\s+)?(?:async\s+)?(?:function|class|interface|type|enum|const|let|var)\s+([A-Za-z_$][\w$]*)/g,
    content,
    MAX_SYMBOLS,
  );
  collectUnique(exports, /\bexport\s*\{([^}]+)\}/g, content, MAX_SYMBOLS);
  return exports;
}

export function buildRepositoryIndex(
  root: string,
  options: RepositoryIndexOptions = {},
): RepositoryIndex {
  const started = Date.now();
  const resolvedRoot = path.resolve(root);
  const stat = fs.statSync(resolvedRoot);
  if (!stat.isDirectory()) throw new Error("REPOSITORY_ROOT_NOT_DIRECTORY");
  const maxFiles = Math.max(1, options.maxFiles ?? DEFAULT_MAX_FILES);
  const maxFileBytes = Math.max(1, options.maxFileBytes ?? DEFAULT_MAX_FILE_BYTES);
  const maxTotalBytes = Math.max(1, options.maxTotalBytes ?? DEFAULT_MAX_TOTAL_BYTES);
  const files: RepositoryIndexedFile[] = [];
  let skipped = 0;
  let bytes = 0;

  const walk = (dir: string): void => {
    if (files.length >= maxFiles || bytes >= maxTotalBytes) return;
    const entries = fs
      .readdirSync(dir, { withFileTypes: true })
      .sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      if (files.length >= maxFiles || bytes >= maxTotalBytes) return;
      const abs = path.join(dir, entry.name);
      if (entry.isSymbolicLink()) {
        skipped += 1;
        continue;
      }
      if (entry.isDirectory()) {
        if (IGNORED_DIRS.has(entry.name) || entry.name.startsWith(".git")) {
          skipped += 1;
          continue;
        }
        walk(abs);
        continue;
      }
      if (!entry.isFile()) {
        skipped += 1;
        continue;
      }
      if (isBlockedFile(entry.name)) {
        skipped += 1;
        continue;
      }
      const extension = path.extname(entry.name).toLowerCase();
      if (!ALLOWED_EXTENSIONS.has(extension)) {
        skipped += 1;
        continue;
      }
      const size = fs.statSync(abs).size;
      if (size > maxFileBytes || bytes + size > maxTotalBytes) {
        skipped += 1;
        continue;
      }
      const buffer = fs.readFileSync(abs);
      if (buffer.subarray(0, 8_192).includes(0)) {
        skipped += 1;
        continue;
      }
      const content = buffer.toString("utf8");
      bytes += size;
      files.push({
        path: path.relative(resolvedRoot, abs).split(path.sep).join("/"),
        size,
        lines: content.split("\n").length,
        sha256: crypto.createHash("sha256").update(buffer).digest("hex"),
        language: languageFor(extension),
        symbols: extractSymbols(content),
        imports: extractImports(content),
        exports: extractExports(content),
        content,
      });
    }
  };

  walk(resolvedRoot);
  return { files, skipped, bytes, duration_ms: Date.now() - started };
}

function tokenize(value: string): string[] {
  const expanded = value.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/[_\-/.]/g, " ");
  const tokens = expanded
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((token) => token.length >= 2 && !STOPWORDS.has(token));
  return [...new Set(tokens)].slice(0, 16);
}

function scoreFile(
  file: RepositoryIndexedFile,
  terms: string[],
  phrase: string,
): { score: number; reasons: string[] } {
  const reasons: string[] = [];
  let score = 0;
  const pathLower = file.path.toLowerCase();
  const baseLower = path.basename(file.path).toLowerCase();
  const symbolText = file.symbols.join(" ").toLowerCase();
  const exportText = file.exports.join(" ").toLowerCase();
  const importText = file.imports.join(" ").toLowerCase();
  const contentLower = file.content.toLowerCase();

  for (const term of terms) {
    if (baseLower.includes(term)) {
      score += 8;
      reasons.push(`filename:${term}`);
    } else if (pathLower.includes(term)) {
      score += 4;
      reasons.push(`path:${term}`);
    }
    if (symbolText.includes(term)) {
      score += 6;
      reasons.push(`symbol:${term}`);
    }
    if (exportText.includes(term)) {
      score += 4;
      reasons.push(`export:${term}`);
    }
    if (importText.includes(term)) {
      score += 2;
      reasons.push(`import:${term}`);
    }
    const occurrences = contentLower.split(term).length - 1;
    if (occurrences > 0) {
      score += Math.min(occurrences, 8);
      reasons.push(`content:${term}`);
    }
  }
  if (phrase.length >= 4 && contentLower.includes(phrase)) {
    score += 10;
    reasons.push("exact_phrase");
  }
  return { score, reasons: [...new Set(reasons)].slice(0, 6) };
}

function resolveImport(fromPath: string, specifier: string): string | null {
  if (!specifier.startsWith(".")) return null;
  const base = path.posix.normalize(path.posix.join(path.posix.dirname(fromPath), specifier));
  const candidates = [base];
  for (const extension of [".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".json"]) {
    candidates.push(`${base}${extension}`);
    candidates.push(`${base}/index${extension}`);
  }
  return candidates.find((candidate) => candidate.length > 0) ?? null;
}

function excerptFor(
  file: RepositoryIndexedFile,
  terms: string[],
  maxChars: number,
): { excerpt: string; start: number; end: number; truncated: boolean } {
  const lines = file.content.split("\n");
  const lowerLines = lines.map((line) => line.toLowerCase());
  let match = -1;
  for (const term of terms) {
    match = lowerLines.findIndex((line) => line.includes(term));
    if (match >= 0) break;
  }
  const center = match >= 0 ? match : 0;
  const start = Math.max(0, center - 20);
  const end = Math.min(lines.length, center + 21);
  const raw = lines.slice(start, end).join("\n");
  const redacted = redactSensitiveData(redactCodeSecrets(raw));
  if (redacted.length <= maxChars) {
    return { excerpt: redacted, start: start + 1, end, truncated: end < lines.length || start > 0 };
  }
  return {
    excerpt: `${redacted.slice(0, maxChars)}\n[TRUNCATED]`,
    start: start + 1,
    end,
    truncated: true,
  };
}

export function searchRepositoryIndex(
  index: RepositoryIndex,
  objective: string,
  limit = DEFAULT_MAX_CONTEXT_FILES,
): Array<{ file: RepositoryIndexedFile; score: number; reasons: string[] }> {
  const terms = tokenize(objective);
  if (terms.length === 0) return [];
  const phrase = objective.trim().toLowerCase();
  return index.files
    .map((file) => ({ file, ...scoreFile(file, terms, phrase) }))
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score || a.file.path.localeCompare(b.file.path))
    .slice(0, Math.max(1, limit));
}

export function buildRepositoryContext(
  root: string,
  objective: string,
  options: RepositoryContextOptions = {},
): RepositoryContextBundle {
  const trimmed = objective.trim();
  if (trimmed.length < 3) throw new Error("REPOSITORY_CONTEXT_OBJECTIVE_TOO_SHORT");
  const index = buildRepositoryIndex(root, options);
  const terms = tokenize(trimmed);
  const maxFiles = Math.max(1, options.maxContextFiles ?? DEFAULT_MAX_CONTEXT_FILES);
  const maxChars = Math.max(500, options.maxContextChars ?? DEFAULT_MAX_CONTEXT_CHARS);
  const ranked = searchRepositoryIndex(index, trimmed, Math.min(maxFiles * 2, 40));
  const selected = ranked.slice(0, maxFiles);
  const warnings: string[] = [];
  let totalChars = 0;
  let truncated = false;
  const files: RepositoryContextFile[] = [];
  const selectedPaths = new Set(selected.map((entry) => entry.file.path));

  const addNeighbors = (): void => {
    if (selected.length === 0 || files.length >= maxFiles) return;
    const byPath = new Map(index.files.map((file) => [file.path, file]));
    for (const entry of [...selected]) {
      for (const specifier of entry.file.imports) {
        const target = resolveImport(entry.file.path, specifier);
        if (!target || !byPath.has(target) || selectedPaths.has(target)) continue;
        selectedPaths.add(target);
        selected.push({
          file: byPath.get(target)!,
          score: Math.max(1, Math.floor(entry.score / 3)),
          reasons: ["dependency:import"],
        });
        if (selected.length >= maxFiles) return;
      }
    }
  };
  addNeighbors();

  for (const entry of selected) {
    if (files.length >= maxFiles) break;
    if (maxChars - totalChars < 200) {
      truncated = true;
      break;
    }
    const excerpt = excerptFor(
      entry.file,
      terms,
      Math.min(MAX_EXCERPT_CHARS, maxChars - totalChars),
    );
    if (excerpt.excerpt.length === 0) continue;
    const scan = scanUntrustedContent(excerpt.excerpt);
    const fenced = fenceUntrustedContent(excerpt.excerpt, {
      maxChars: Math.min(MAX_EXCERPT_CHARS, Math.max(1, maxChars - totalChars)),
      sourceLabel: entry.file.path,
    });
    const promptText = fenced.text;
    if (totalChars + promptText.length > maxChars) {
      truncated = true;
      break;
    }
    totalChars += promptText.length;
    files.push({
      path: entry.file.path,
      score: entry.score,
      reasons: entry.reasons,
      language: entry.file.language,
      symbols: entry.file.symbols.slice(0, 12),
      imports: entry.file.imports.slice(0, 12),
      start_line: excerpt.start,
      end_line: excerpt.end,
      excerpt: excerpt.excerpt,
      prompt_text: promptText,
      truncated: excerpt.truncated || fenced.truncated,
      untrusted: true,
      injection_flags: scan.matches,
    });
    if (scan.suspicious)
      warnings.push(`INJECTION_FLAG:${entry.file.path}:${scan.matches.join(",")}`);
  }

  return {
    objective: trimmed,
    files,
    total_chars: totalChars,
    truncated,
    index: {
      files: index.files.length,
      skipped: index.skipped,
      bytes: index.bytes,
      duration_ms: index.duration_ms,
    },
    warnings,
  };
}
