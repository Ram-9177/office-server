import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const script = readFileSync('deploy/update.sh', 'utf8');

describe('deploy/update.sh', () => {
  it('makes sure a staging .env says OFFICE_STAGE=staging before it seeds (7 Dec)', () => {
    const line = script.indexOf("echo 'OFFICE_STAGE=staging'");
    expect(line).toBeGreaterThan(0);
    expect(line).toBeLessThan(script.indexOf('npm run staging:seed'));
    // Only on staging: live never gets the line.
    expect(script.slice(script.lastIndexOf('if [ "$env" = staging ]', line), line)).toContain(
      'staging',
    );
  });
});

describe('the office address', () => {
  it('update.sh and first-install.sh write OFFICE_URL from the host, on live and staging (8 Dec)', () => {
    expect(script).toContain('echo "OFFICE_URL=https://$host"');
    expect(readFileSync('deploy/first-install.sh', 'utf8')).toContain('OFFICE_URL=https://$host');
  });
});

describe('deploy/office-server-staging.service', () => {
  it('lets staging write its stand-in vault (7 Dec: every upload failed outside the sandbox)', () => {
    const unit = readFileSync('deploy/office-server-staging.service', 'utf8');
    expect(unit).toMatch(/^ReadWritePaths=.*\/srv\/office-staging\/vault/m);
  });
});
