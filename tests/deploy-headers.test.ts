import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/** Batch 21: every answer of the live and staging sites carries the security headers. */
const read = (name: string) => readFileSync(path.join(__dirname, '..', 'deploy', name), 'utf8');
const headers = read('nginx-security-headers.conf');

describe('the security headers', () => {
  it('let only the app’s own scripts run, and nothing frame the app', () => {
    const csp = /Content-Security-Policy "([^"]+)"/.exec(headers)?.[1] ?? '';
    expect(csp).toContain("script-src 'self'");
    expect(csp).not.toMatch(/script-src[^;]*'unsafe-(inline|eval)'/);
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("object-src 'none'");
    expect(headers).toMatch(/Strict-Transport-Security "max-age=\d{8,}/);
    expect(headers).toContain('X-Content-Type-Options nosniff');
    expect(headers).toContain('microphone=(self)');
  });

  it.each(['nginx.conf', 'nginx-staging.conf'])(
    'are in every location of %s, which nginx would otherwise drop',
    (site) => {
      const text = read(site);
      const locations = [...text.matchAll(/location [^{]+\{([^}]*)\}/g)];
      expect(locations.length).toBeGreaterThanOrEqual(3);
      for (const [, body] of locations) {
        expect(body).toContain('include snippets/office-security-headers.conf;');
      }
      // The API is never kept by a browser or CloudFront.
      expect(/location \/api\/ \{([^}]*)\}/.exec(text)?.[1]).toContain('private, no-store');
    },
  );
});
