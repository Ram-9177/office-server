import type { Secret } from '../secret';

/**
 * Outbound provider credentials live under `src/auth/` alongside inbound pass verification so
 * header formatting and OAuth client-credentials token exchange stay in one audited module.
 */
export function externalApiHeaders(
  token: string,
  extra: Record<string, string> = {},
): Record<string, string> {
  return {
    Authorization: `Bearer ${token}`,
    ...extra,
  };
}

export interface MicrosoftOAuthSettings {
  tenantId: string;
  clientId: string;
  clientSecret: Secret;
  authBaseUrl?: string;
}

export type FetchLike = typeof fetch;

/**
 * Fetches and caches an app-only Microsoft Graph access token using OAuth 2.0 client credentials.
 */
export function createMicrosoftTokenProvider(
  settings: MicrosoftOAuthSettings,
  fetchFn: FetchLike = fetch,
  nowMs: () => number = () => Date.now(),
): () => Promise<string> {
  let cachedToken: string | null = null;
  let expiresAtMs = 0;

  return async () => {
    if (cachedToken !== null && nowMs() < expiresAtMs - 60_000) {
      return cachedToken;
    }
    const base = (settings.authBaseUrl ?? 'https://login.microsoftonline.com').replace(/\/+$/, '');
    const url = `${base}/${encodeURIComponent(settings.tenantId)}/oauth2/v2.0/token`;
    const body = new URLSearchParams({
      client_id: settings.clientId,
      client_secret: settings.clientSecret.reveal(),
      scope: 'https://graph.microsoft.com/.default',
      grant_type: 'client_credentials',
    });
    const res = await fetchFn(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    });
    if (!res.ok) {
      throw new Error(`Microsoft token request failed with status ${res.status}.`);
    }
    const data = (await res.json()) as { access_token?: string; expires_in?: number };
    if (typeof data.access_token !== 'string' || data.access_token === '') {
      throw new Error('Microsoft token response did not include an access_token.');
    }
    const expiresInSec = typeof data.expires_in === 'number' ? data.expires_in : 3600;
    cachedToken = data.access_token;
    expiresAtMs = nowMs() + expiresInSec * 1000;
    return cachedToken;
  };
}
