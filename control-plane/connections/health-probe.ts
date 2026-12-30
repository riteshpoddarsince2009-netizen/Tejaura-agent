import type { ConnectionHealth } from "./connection-types.ts";

export interface HealthProbeInput {
  endpoint: string;
  token?: string | null;
}

export interface HealthProbeResult {
  health: ConnectionHealth;
  detail: string;
}

export interface HealthProber {
  probe(input: HealthProbeInput): Promise<HealthProbeResult>;
}

export class HttpHealthProber implements HealthProber {
  private readonly fetchImpl: typeof fetch;

  constructor(options: { fetchImpl?: typeof fetch } = {}) {
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  async probe(input: HealthProbeInput): Promise<HealthProbeResult> {
    try {
      const response = await this.fetchImpl(input.endpoint, {
        method: "GET",
        headers: input.token ? { authorization: `Bearer ${input.token}` } : {},
      });
      if (response.status === 401 || response.status === 403) {
        return { health: "invalid", detail: `Credential rejected with status ${response.status}.` };
      }
      if (response.status >= 500) {
        return { health: "unreachable", detail: `Endpoint returned status ${response.status}.` };
      }
      if (!response.ok) {
        return { health: "degraded", detail: `Endpoint returned status ${response.status}.` };
      }
      return { health: "healthy", detail: "Endpoint responded successfully." };
    } catch {
      return { health: "unreachable", detail: "Endpoint did not respond." };
    }
  }
}
