import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

// Git gives a pre-push hook one line for each branch being pushed:
//   <local ref> <local commit> <remote ref> <remote commit>
// The remote commit is all zeros when the branch does not exist on GitHub yet.
const root = path.resolve(__dirname, '..');
const OLD = 'a'.repeat(40);
const NEW = 'b'.repeat(40);
const NONE = '0'.repeat(40);

function push(...lines: string[]) {
  const result = spawnSync('sh', ['scripts/push-guard.sh', 'origin', 'https://example.invalid/x'], {
    cwd: root,
    input: lines.map((line) => line + '\n').join(''),
    encoding: 'utf8',
  });
  return { refused: result.status !== 0, status: result.status, said: result.stderr };
}

describe('the push guard refuses a push that would change a branch that stays', () => {
  it.each(['main', 'development', 'release/1.0.0', 'release/2.3.10'])('%s', (branch) => {
    const result = push(`refs/heads/work ${NEW} refs/heads/${branch} ${OLD}`);

    expect(result.status).toBe(1);
    expect(result.said).toContain(branch);
    expect(result.said).toContain('pull request');
  });

  it('and one that would delete it', () => {
    const result = push(`(delete) ${NONE} refs/heads/development ${OLD}`);

    expect(result.status).toBe(1);
    expect(result.said).toContain('development');
  });

  it('even when it travels with other branches', () => {
    const result = push(
      `refs/heads/feat/0-1-repos ${NEW} refs/heads/feat/0-1-repos ${NONE}`,
      `refs/heads/development ${NEW} refs/heads/development ${OLD}`,
    );

    expect(result.status).toBe(1);
    expect(result.said).toContain('development');
    expect(result.said).not.toContain('feat/0-1-repos');
  });
});

describe('the push guard allows', () => {
  it('creating a branch that stays: it happens once, in step 0.1 and when a release is cut', () => {
    expect(push(`refs/heads/main ${NEW} refs/heads/development ${NONE}`).refused).toBe(false);
    expect(push(`refs/heads/development ${NEW} refs/heads/release/1.0.0 ${NONE}`).refused).toBe(
      false,
    );
  });

  it('a new and an updated feat branch', () => {
    expect(push(`refs/heads/feat/0-2-db ${NEW} refs/heads/feat/0-2-db ${NONE}`).refused).toBe(
      false,
    );
    expect(push(`refs/heads/feat/0-2-db ${NEW} refs/heads/feat/0-2-db ${OLD}`).refused).toBe(false);
  });

  it('a fix and a hotfix branch', () => {
    expect(push(`refs/heads/fix/typo ${NEW} refs/heads/fix/typo ${OLD}`).refused).toBe(false);
    expect(push(`refs/heads/hotfix/tap ${NEW} refs/heads/hotfix/tap ${OLD}`).refused).toBe(false);
  });

  it('branches whose names only look like the three', () => {
    for (const branch of ['mainline', 'feat/main', 'development-notes', 'releases/1.0.0']) {
      expect(push(`refs/heads/${branch} ${NEW} refs/heads/${branch} ${OLD}`).refused).toBe(false);
    }
  });

  it('a tag: tagging a release is not a push to a branch', () => {
    expect(push(`refs/tags/v1.0.0 ${NEW} refs/tags/v1.0.0 ${NONE}`).refused).toBe(false);
  });

  it('a push with nothing in it', () => {
    expect(push().refused).toBe(false);
  });

  it('creating a branch in a repository that uses the longer commit ids', () => {
    const none64 = '0'.repeat(64);
    const new64 = 'c'.repeat(64);

    expect(push(`refs/heads/main ${new64} refs/heads/development ${none64}`).refused).toBe(false);
  });
});
