export interface EnvSecretProviderOptions {
  env?: Readonly<Record<string, string | undefined>>;
}

/**
 * Read-only secret lookup backed by process.env (or an explicit injected map in tests).
 * Values are never mutated, logged, or persisted by this provider.
 */
export class EnvSecretProvider {
  private readonly env: Readonly<Record<string, string | undefined>>;

  constructor(options: EnvSecretProviderOptions = {}) {
    this.env = options.env ?? process.env;
  }

  get(key: string): string | undefined {
    if (typeof key !== "string" || key.trim().length === 0) {
      return undefined;
    }
    const raw = this.env[key];
    if (typeof raw !== "string" || raw.length === 0) {
      return undefined;
    }
    return raw;
  }

  has(key: string): boolean {
    return this.get(key) !== undefined;
  }
}
