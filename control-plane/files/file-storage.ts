import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f]/g;
const WINDOWS_RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;

export interface SafeFilename {
  original: string;
  safe: string;
  extension: string;
}

export function sanitizeFilename(input: string): SafeFilename {
  if (typeof input !== "string") throw new Error("FILENAME_REQUIRED");
  const original = input.normalize("NFKC").replace(CONTROL_CHARACTERS, "").trim();
  if (original.length === 0) throw new Error("FILENAME_REQUIRED");
  if (original.length > 240) throw new Error("FILENAME_TOO_LONG");
  const base = path.basename(original.replace(/\\/g, "/"));
  if (base === "." || base === ".." || base.length === 0) throw new Error("FILENAME_INVALID");
  if (base.includes("/") || base.includes("\\")) throw new Error("FILENAME_INVALID");
  if (WINDOWS_RESERVED.test(base)) throw new Error("FILENAME_RESERVED");
  const safe = base
    .replace(/[^a-zA-Z0-9._()\- ]/g, "_")
    .replace(/\s+/g, " ")
    .trim();
  if (safe.length === 0 || safe === "." || safe === "..") throw new Error("FILENAME_INVALID");
  const index = safe.lastIndexOf(".");
  const extension = index > 0 && index < safe.length - 1 ? safe.slice(index + 1).toLowerCase() : "";
  return { original, safe, extension };
}

export function sha256Hex(bytes: Buffer): string {
  return crypto.createHash("sha256").update(bytes).digest("hex");
}

export class FileStorage {
  private readonly root: string;

  constructor(root: string) {
    this.root = path.resolve(root);
    fs.mkdirSync(this.root, { recursive: true, mode: 0o700 });
    fs.chmodSync(this.root, 0o700);
  }

  getRoot(): string {
    return this.root;
  }

  write(fileId: string, extension: string, bytes: Buffer): string {
    if (!/^file_[a-f0-9-]{8,}$/i.test(fileId)) throw new Error("FILE_ID_INVALID");
    if (!/^[a-z0-9]{1,12}$/.test(extension)) throw new Error("FILE_EXTENSION_INVALID");
    const directory = path.join(this.root, fileId);
    fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
    fs.chmodSync(directory, 0o700);
    const relative = path.join(fileId, `original.${extension}`);
    const absolute = path.resolve(this.root, relative);
    if (!absolute.startsWith(`${this.root}${path.sep}`)) throw new Error("STORAGE_PATH_INVALID");
    const temporary = `${absolute}.tmp-${process.pid}-${crypto.randomUUID().slice(0, 8)}`;
    fs.writeFileSync(temporary, bytes, { mode: 0o600, flag: "wx" });
    fs.renameSync(temporary, absolute);
    fs.chmodSync(absolute, 0o600);
    return relative.split(path.sep).join("/");
  }

  writeDerived(fileId: string, name: string, bytes: Buffer): string {
    if (!/^file_[a-f0-9-]{8,}$/i.test(fileId)) throw new Error("FILE_ID_INVALID");
    if (!/^[a-z0-9][a-z0-9._-]{0,63}$/i.test(name)) throw new Error("DERIVED_NAME_INVALID");
    const directory = path.join(this.root, fileId);
    fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
    fs.chmodSync(directory, 0o700);
    const relative = path.join(fileId, name);
    const absolute = path.resolve(this.root, relative);
    if (!absolute.startsWith(`${this.root}${path.sep}`)) throw new Error("STORAGE_PATH_INVALID");
    const temporary = `${absolute}.tmp-${process.pid}-${crypto.randomUUID().slice(0, 8)}`;
    fs.writeFileSync(temporary, bytes, { mode: 0o600, flag: "wx" });
    fs.renameSync(temporary, absolute);
    fs.chmodSync(absolute, 0o600);
    return relative.split(path.sep).join("/");
  }

  deleteDerived(fileId: string, name: string): void {
    if (!/^file_[a-f0-9-]{8,}$/i.test(fileId)) return;
    if (!/^[a-z0-9][a-z0-9._-]{0,63}$/i.test(name)) return;
    const absolute = path.resolve(this.root, fileId, name);
    if (!absolute.startsWith(`${this.root}${path.sep}`)) return;
    try {
      fs.rmSync(absolute, { force: true });
    } catch {
      // Derived files are best-effort; the database row stays authoritative.
    }
  }

  resolve(relative: string): string {
    const absolute = path.resolve(this.root, relative);
    if (!absolute.startsWith(`${this.root}${path.sep}`)) throw new Error("STORAGE_PATH_INVALID");
    return absolute;
  }

  exists(relative: string): boolean {
    try {
      return fs.statSync(this.resolve(relative)).isFile();
    } catch {
      return false;
    }
  }

  size(relative: string): number {
    return fs.statSync(this.resolve(relative)).size;
  }

  read(relative: string): Buffer {
    return fs.readFileSync(this.resolve(relative));
  }

  delete(relative: string): void {
    const absolute = this.resolve(relative);
    try {
      fs.rmSync(absolute, { force: true });
    } catch {
      // A missing file is already deleted; the database row is the authority.
    }
    const directory = path.dirname(absolute);
    if (directory.startsWith(`${this.root}${path.sep}`)) {
      try {
        fs.rmdirSync(directory);
      } catch {
        // Keep the directory when other files remain or removal is not possible.
      }
    }
  }

  cleanupTemporaryFiles(): void {
    const walk = (directory: string, depth: number): void => {
      if (depth > 2) return;
      let entries: fs.Dirent[] = [];
      try {
        entries = fs.readdirSync(directory, { withFileTypes: true });
      } catch {
        return;
      }
      for (const entry of entries) {
        const full = path.join(directory, entry.name);
        if (entry.isDirectory()) {
          walk(full, depth + 1);
          continue;
        }
        if (entry.name.includes(".tmp-")) {
          try {
            fs.rmSync(full, { force: true });
          } catch {
            // Best effort only; startup must not fail on a stale temporary file.
          }
        }
      }
    };
    walk(this.root, 0);
  }
}
