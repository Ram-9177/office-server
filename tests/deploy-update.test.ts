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
