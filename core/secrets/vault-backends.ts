import fs from "node:fs";
import path from "node:path";

import type { EncryptedVaultBackend, EncryptedVaultDocument } from "./secret-types.ts";

const FORBIDDEN_PUBLIC_DIR_NAMES = new Set(["public", "dist", "build", "src", "static", "www"]);

function emptyVaultDocument(): EncryptedVaultDocument {
  return {
    schemaVersion: "1.0.0",
    entries: {},
  };
}

function cloneVaultDocument(doc: EncryptedVaultDocument): EncryptedVaultDocument {
  return JSON.parse(JSON.stringify(doc)) as EncryptedVaultDocument;
}

export class InMemoryEncryptedVaultBackend implements EncryptedVaultBackend {
  private doc: EncryptedVaultDocument = emptyVaultDocument();

  load(): EncryptedVaultDocument {
    return cloneVaultDocument(this.doc);
  }

  save(doc: EncryptedVaultDocument): void {
    this.doc = cloneVaultDocument(doc);
  }
}

export class FileEncryptedVaultBackend implements EncryptedVaultBackend {
  private readonly resolvedDir: string;
  private readonly resolvedFilePath: string;

  constructor(vaultDir: string, fileName = "secrets.vault.json") {
    if (typeof vaultDir !== "string" || vaultDir.trim().length === 0) {
      throw new Error("Vault directory path must be a non-empty string.");
    }
    if (
      typeof fileName !== "string" ||
      fileName.includes("\0") ||
      fileName.includes("..") ||
      path.basename(fileName) !== fileName ||
      !fileName.endsWith(".json")
    ) {
      throw new Error("Vault file name must be a plain .json filename.");
    }

    const resolvedDir = path.resolve(vaultDir);
    const segments = resolvedDir
      .split(path.sep)
      .map((s) => s.toLowerCase())
      .filter(Boolean);

    if (
      segments.some((segment) => FORBIDDEN_PUBLIC_DIR_NAMES.has(segment)) ||
      fs.existsSync(path.join(resolvedDir, "index.html"))
    ) {
      throw new Error("Refusing to store encrypted secret vault inside a public web directory.");
    }

    const resolvedFilePath = path.resolve(resolvedDir, fileName);
    if (!resolvedFilePath.startsWith(resolvedDir + path.sep)) {
      throw new Error("Vault file path escaped the configured vault directory.");
    }

    this.resolvedDir = resolvedDir;
    this.resolvedFilePath = resolvedFilePath;
  }

  load(): EncryptedVaultDocument {
    if (!fs.existsSync(this.resolvedFilePath)) {
      return emptyVaultDocument();
    }

    const stat = fs.lstatSync(this.resolvedFilePath);
    if (stat.isSymbolicLink() || !stat.isFile()) {
      throw new Error("Vault file must be a regular file, not a symlink.");
    }

    const raw = fs.readFileSync(this.resolvedFilePath, "utf8");
    const parsed = JSON.parse(raw) as Partial<EncryptedVaultDocument>;
    if (!parsed || typeof parsed !== "object" || typeof parsed.entries !== "object" || !parsed.entries) {
      throw new Error("Encrypted vault file is malformed.");
    }

    return {
      schemaVersion: "1.0.0",
      entries: parsed.entries,
    };
  }

  save(doc: EncryptedVaultDocument): void {
    fs.mkdirSync(this.resolvedDir, { recursive: true, mode: 0o700 });

    const realDir = fs.realpathSync(this.resolvedDir);
    if (realDir !== this.resolvedDir) {
      throw new Error("Vault directory must not resolve through a symlink.");
    }

    if (fs.existsSync(this.resolvedFilePath)) {
      const stat = fs.lstatSync(this.resolvedFilePath);
      if (stat.isSymbolicLink() || !stat.isFile()) {
        throw new Error("Vault target must be a regular file, not a symlink.");
      }
    }

    const tmpPath = `${this.resolvedFilePath}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(doc, null, 2), {
      encoding: "utf8",
      mode: 0o600,
    });
    fs.renameSync(tmpPath, this.resolvedFilePath);
  }
}
