import crypto from 'node:crypto';

export interface PkcePair {
  verifier: string;
  challenge: string;
  method: 'S256';
}

export interface OAuthTokenSet {
  access_token: string;
  refresh_token?: string;
  expires_in?: number;
  scope?: string;
  token_type?: string;
}

export function createPkcePair(): PkcePair {
  const verifier = crypto.randomBytes(48).toString('base64url');
  const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
  return { verifier, challenge, method: 'S256' };
}

export function buildAuthorizationUrl(input: {
  authorize_url: string;
  client_id: string;
  redirect_uri: string;
  scopes: string[];
  state: string;
  code_challenge: string;
}): string {
  const url = new URL(input.authorize_url);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('client_id', input.client_id);
  url.searchParams.set('redirect_uri', input.redirect_uri);
  url.searchParams.set('scope', input.scopes.join(' '));
  url.searchParams.set('state', input.state);
  url.searchParams.set('code_challenge', input.code_challenge);
  url.searchParams.set('code_challenge_method', 'S256');
  return url.toString();
}

async function tokenRequest(
  input: {
    token_url: string;
    client_id: string;
    grant: Record<string, string>;
    fetchImpl?: typeof fetch;
  },
): Promise<OAuthTokenSet> {
  const body = new URLSearchParams({ client_id: input.client_id, ...input.grant });
  const response = await (input.fetchImpl ?? fetch)(input.token_url, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  });
  if (!response.ok) {
    throw new Error(`OAuth token request failed with status ${response.status}.`);
  }
  const parsed = (await response.json()) as Record<string, unknown>;
  if (typeof parsed.access_token !== 'string') {
    throw new Error('OAuth token response did not include an access token.');
  }
  return {
    access_token: parsed.access_token,
    ...(typeof parsed.refresh_token === 'string' ? { refresh_token: parsed.refresh_token } : {}),
    ...(typeof parsed.expires_in === 'number' ? { expires_in: parsed.expires_in } : {}),
    ...(typeof parsed.scope === 'string' ? { scope: parsed.scope } : {}),
    ...(typeof parsed.token_type === 'string' ? { token_type: parsed.token_type } : {}),
  };
}

export function exchangeAuthorizationCode(input: {
  token_url: string;
  client_id: string;
  code: string;
  code_verifier: string;
  redirect_uri: string;
  fetchImpl?: typeof fetch;
}): Promise<OAuthTokenSet> {
  return tokenRequest({
    token_url: input.token_url,
    client_id: input.client_id,
    fetchImpl: input.fetchImpl,
    grant: {
      grant_type: 'authorization_code',
      code: input.code,
      code_verifier: input.code_verifier,
      redirect_uri: input.redirect_uri,
    },
  });
}

export function refreshAccessToken(input: {
  token_url: string;
  client_id: string;
  refresh_token: string;
  fetchImpl?: typeof fetch;
}): Promise<OAuthTokenSet> {
  return tokenRequest({
    token_url: input.token_url,
    client_id: input.client_id,
    fetchImpl: input.fetchImpl,
    grant: {
      grant_type: 'refresh_token',
      refresh_token: input.refresh_token,
    },
  });
}

export async function revokeToken(input: {
  revoke_url: string;
  client_id: string;
  token: string;
  fetchImpl?: typeof fetch;
}): Promise<void> {
  const body = new URLSearchParams({ client_id: input.client_id, token: input.token });
  await (input.fetchImpl ?? fetch)(input.revoke_url, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  });
}
