import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

/**
 * Sealing a key an admin pasted (Batch 16). A key goes into the database only sealed, with AES-256-GCM
 * under the server's own `SETTINGS_KEY`, which never leaves the machine. Opened only at the moment a
 * call needs it; never shown, logged or sent back.
 *
 * The sealed text is `v1.<nonce>.<tag>.<sealed bytes>`, each part in base64url.
 */
const VERSION = 'v1';

/** The server's sealing key from its setting: 32 bytes, written in base64. Undefined when it is not. */
export function keyFrom(raw: string): Buffer | undefined {
  const bytes = Buffer.from(raw, 'base64');
  return bytes.length === 32 && bytes.toString('base64') === raw.replace(/\s/g, '')
    ? bytes
    : undefined;
}

export function seal(plain: string, key: Buffer): string {
  const nonce = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, nonce);
  const body = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [VERSION, nonce, tag, body]
    .map((part) => (typeof part === 'string' ? part : part.toString('base64url')))
    .join('.');
}

/** The key again, or undefined when the text was changed, or sealed under another server key. */
export function unseal(sealed: string, key: Buffer): string | undefined {
  const parts = sealed.split('.');
  if (parts.length !== 4 || parts[0] !== VERSION) return undefined;
  try {
    const [nonce, tag, body] = parts.slice(1).map((part) => Buffer.from(part, 'base64url'));
    if (nonce?.length !== 12 || tag?.length !== 16 || body === undefined) return undefined;
    const decipher = createDecipheriv('aes-256-gcm', key, nonce);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(body), decipher.final()]).toString('utf8');
  } catch {
    return undefined;
  }
}

/** What the screen may show of a key: its last four letters. */
export function hintOf(plain: string): string {
  const trimmed = plain.trim();
  return trimmed.length <= 8 ? '' : trimmed.slice(-4);
}
