import { renderBuildBrief } from './build-brief.ts';
import type {
  BuilderClient,
  BuilderSubmitInput,
  BuilderSubmitResult,
} from './self-build-types.ts';

export class HumanTriggeredBuilderClient implements BuilderClient {
  readonly mode = 'human_triggered' as const;
  readonly providerId = 'human_triggered_builder_v1';

  async submit(input: BuilderSubmitInput): Promise<BuilderSubmitResult> {
    return {
      ok: true,
      status: 'blocked',
      external_ref: null,
      detail: `Owner action required: review build brief ${input.brief.brief_id} and start the builder manually.`,
    };
  }
}

export class LocalBuilderClient implements BuilderClient {
  readonly mode = 'local' as const;
  readonly providerId = 'local_builder_v1';

  async submit(input: BuilderSubmitInput): Promise<BuilderSubmitResult> {
    return {
      ok: true,
      status: 'queued',
      external_ref: `local_builder:${input.brief.brief_id}`,
      detail: 'Queued for the local builder.',
    };
  }
}

export class UnavailableBuilderClient implements BuilderClient {
  readonly mode = 'external' as const;
  readonly providerId = 'external_builder_unavailable';

  async submit(): Promise<BuilderSubmitResult> {
    return {
      ok: false,
      status: 'failed',
      code: 'BUILDER_NOT_CONFIGURED',
      error: 'No builder client is configured.',
    };
  }
}

export interface ExternalBuilderClientOptions {
  tokenReader: () => string | null | Promise<string | null>;
  endpoint?: string;
  repo?: string;
  fetchImpl?: typeof fetch;
}

export class ExternalBuilderClient implements BuilderClient {
  readonly mode = 'external' as const;
  readonly providerId = 'external_builder_v1';
  private readonly options: ExternalBuilderClientOptions;

  constructor(options: ExternalBuilderClientOptions) {
    this.options = options;
  }

  async submit(input: BuilderSubmitInput): Promise<BuilderSubmitResult> {
    const token = await this.options.tokenReader();
    if (!token) {
      return {
        ok: false,
        status: 'failed',
        code: 'BUILDER_TOKEN_UNAVAILABLE',
        error: 'The builder token is not available in the vault.',
      };
    }
    const endpoint = this.options.endpoint;
    if (!endpoint) {
      return {
        ok: false,
        status: 'failed',
        code: 'BUILDER_ENDPOINT_NOT_CONFIGURED',
        error: 'The builder endpoint is not configured.',
      };
    }
    try {
      const response = await (this.options.fetchImpl ?? fetch)(endpoint, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${token}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          repo: this.options.repo,
          brief_id: input.brief.brief_id,
          problem: input.brief.problem,
          acceptance_tests: input.brief.acceptance_tests,
          files_likely_touched: input.brief.files_likely_touched,
          rollback_plan: input.brief.rollback_plan,
        }),
      });
      if (!response.ok) {
        return {
          ok: false,
          status: 'failed',
          code: 'BUILDER_REQUEST_FAILED',
          error: `The builder request failed with status ${response.status}.`,
        };
      }
      const body = (await response.json().catch(() => ({}))) as Record<string, unknown>;
      return {
        ok: true,
        status: 'queued',
        external_ref: typeof body.id === 'string' ? body.id : null,
        detail: 'Submitted to the external builder.',
      };
    } catch {
      return {
        ok: false,
        status: 'failed',
        code: 'BUILDER_REQUEST_FAILED',
        error: 'The builder request failed.',
      };
    }
  }
}

export interface GitHubIssueBuilderClientOptions {
  tokenReader: () => string | null | Promise<string | null>;
  repo: string;
  endpoint?: string;
  fetchImpl?: typeof fetch;
}

export class GitHubIssueBuilderClient implements BuilderClient {
  readonly mode = 'external' as const;
  readonly providerId = 'github_issue_builder_v1';
  private readonly options: GitHubIssueBuilderClientOptions;

  constructor(options: GitHubIssueBuilderClientOptions) {
    this.options = options;
  }

  async submit(input: BuilderSubmitInput): Promise<BuilderSubmitResult> {
    const token = await this.options.tokenReader();
    if (!token) {
      return {
        ok: false,
        status: 'failed',
        code: 'BUILDER_TOKEN_UNAVAILABLE',
        error: 'The builder token is not available in the vault.',
      };
    }
    const endpoint =
      this.options.endpoint ??
      `https://api.github.com/repos/${this.options.repo}/issues`;
    try {
      const response = await (this.options.fetchImpl ?? fetch)(endpoint, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${token}`,
          accept: 'application/vnd.github+json',
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          title: `Build brief ${input.brief.brief_id}`,
          body: renderBuildBrief(input.brief),
        }),
      });
      if (!response.ok) {
        return {
          ok: false,
          status: 'failed',
          code: 'BUILDER_REQUEST_FAILED',
          error: `The GitHub issue request failed with status ${response.status}.`,
        };
      }
      const body = (await response.json().catch(() => ({}))) as Record<string, unknown>;
      return {
        ok: true,
        status: 'queued',
        external_ref:
          typeof body.number === 'number' ? `issue:${body.number}` : null,
        detail: 'Opened a GitHub issue for the build brief.',
      };
    } catch {
      return {
        ok: false,
        status: 'failed',
        code: 'BUILDER_REQUEST_FAILED',
        error: 'The GitHub issue request failed.',
      };
    }
  }
}
