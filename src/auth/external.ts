/**
 * Outbound provider credentials live under `src/auth/` alongside inbound pass verification so
 * header formatting and token exchange remain in one audited module.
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
