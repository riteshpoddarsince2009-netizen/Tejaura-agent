export interface GeneratedFile {
  path: string;
  content: string;
}

export interface GeneratedFileValidation {
  ok: boolean;
  files: GeneratedFile[];
  errors: string[];
}

const MAX_FILE_BYTES = 200_000;
const MAX_TOTAL_BYTES = 500_000;

export function validateGeneratedFiles(
  raw: unknown,
  options: { existingPaths?: string[]; allowProtectedTestChanges?: boolean } = {},
): GeneratedFileValidation {
  const existing = new Set((options.existingPaths ?? []).map((item) => normalizePath(item)));
  const errors: string[] = [];
  const files: GeneratedFile[] = [];
  const seen = new Set<string>();
  let total = 0;
  if (!Array.isArray(raw)) {
    return { ok: false, files: [], errors: ["Generated files must be an array."] };
  }
  for (const entry of raw.slice(0, 20)) {
    if (!entry || typeof entry !== "object") {
      errors.push("Each generated file must be an object.");
      continue;
    }
    const record = entry as Record<string, unknown>;
    if (typeof record.path !== "string" || typeof record.content !== "string") {
      errors.push("Each generated file needs a string path and content.");
      continue;
    }
    const normalized = normalizePath(record.path);
    if (!isSafePath(normalized)) {
      errors.push(`Unsafe generated path: ${record.path}`);
      continue;
    }
    if (seen.has(normalized)) {
      errors.push(`Duplicate generated path: ${normalized}`);
      continue;
    }
    if (!options.allowProtectedTestChanges && existing.has(normalized) && isTestPath(normalized)) {
      errors.push(`Protected test file cannot be changed: ${normalized}`);
      continue;
    }
    const bytes = Buffer.byteLength(record.content, "utf8");
    if (bytes > MAX_FILE_BYTES) {
      errors.push(`Generated file is too large: ${normalized}`);
      continue;
    }
    total += bytes;
    if (total > MAX_TOTAL_BYTES) {
      errors.push("Generated files exceed the total size limit.");
      break;
    }
    seen.add(normalized);
    files.push({ path: normalized, content: record.content });
  }
  return { ok: files.length > 0 && errors.length === 0, files, errors };
}

function normalizePath(value: string): string {
  return value.replace(/\\/g, "/").replace(/^\.\//, "").trim();
}

function isSafePath(value: string): boolean {
  if (!value || value.length > 240) return false;
  if (value.startsWith("/") || value.startsWith("~")) return false;
  if (value.includes("..") || value.includes("\0")) return false;
  if (value.startsWith(".git/") || value.includes("node_modules/")) return false;
  if (value.split("/").some((part) => part === "" || part === "." || part === "..")) return false;
  const name = value.split("/").pop() ?? "";
  if (name === ".env" || name.startsWith(".env.")) return false;
  return true;
}

function isTestPath(value: string): boolean {
  return (
    value.startsWith("test/") ||
    value.startsWith("tests/") ||
    /\.(test|spec)\.[a-z0-9]+$/i.test(value)
  );
}
