import { describe, expect, it } from 'vitest';
import { codeOf, explain } from '../../scripts/db/lib/run';

const where = { host: '127.0.0.1', port: 5432, name: 'office_dev' };
const failed = (code: string, message = 'something technical') =>
  Object.assign(new Error(message), { code });

describe('what a db: command says when it fails', () => {
  it('no database answers: how to start it', () => {
    expect(explain(failed('ECONNREFUSED'), where)).toBe(
      'No database answers at 127.0.0.1:5432. Start it with: npm run db:up',
    );
  });

  it('a connection that failed on every address of the host is read the same way', () => {
    const bundle = Object.assign(new Error(''), {
      errors: [failed('ECONNREFUSED'), failed('ECONNREFUSED')],
    });

    expect(codeOf(bundle)).toBe('ECONNREFUSED');
    expect(explain(bundle, where)).toContain('npm run db:up');
  });

  it('the password is not accepted: what puts it right', () => {
    const message = explain(
      failed('28P01', 'password authentication failed for user "office_admin"'),
      where,
    );

    expect(message).toContain('does not accept the password in .env');
    expect(message).toContain('npm run db:up');
  });

  it('the database does not exist yet: how to make it', () => {
    expect(explain(failed('3D000'), where)).toBe(
      'The database "office_dev" does not exist yet. Make it with: npm run db:up',
    );
  });

  it("anything else: PostgreSQL's own words, so nothing is hidden", () => {
    expect(explain(failed('42P01', 'relation "office.nothing" does not exist'), where)).toBe(
      'relation "office.nothing" does not exist',
    );
    expect(explain('a bare text', where)).toBe('a bare text');
  });
});
