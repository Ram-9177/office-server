import { randomBytes } from 'node:crypto';

/** Matches an opaque print code: 12 to 64 URL-safe characters, holding no document, Business or revision. */
export const PRINT_CODE = /^[A-Za-z0-9_-]{12,64}$/;

/** Makes a random opaque code for one printed copy. Holds only an id, nothing else. */
export function newPrintCode(): string {
  return randomBytes(15).toString('base64url');
}

/**
 * Extracts the opaque print code from what a QR reader saw: either the bare code or a `/p/<code>` path/URL.
 * Returns null if the value is not a valid code.
 */
export function extractPrintCode(raw: string): string | null {
  const trimmed = raw.trim();
  if (PRINT_CODE.test(trimmed)) return trimmed;
  const match = /\/p\/([A-Za-z0-9_-]{12,64})(?:[/?#]|$)/.exec(trimmed);
  const found = match?.[1];
  return found !== undefined && PRINT_CODE.test(found) ? found : null;
}
