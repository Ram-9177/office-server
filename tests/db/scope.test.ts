import { describe, expect, it } from 'vitest';
import { sourceFilesWith } from '../support/source';

/**
 * Whose rows a transaction may see is decided in one place, from the pass, by the wrapper of a request.
 * A feature never sets it, and never widens it. This test holds that as the code grows: a new file
 * that sets a scope has to be added to these lists, where a reviewer sees it.
 */
describe('who sets the scope', () => {
  it('only src/db/scope.ts writes the four values the database reads', () => {
    expect(sourceFilesWith(/\bset_config\b/)).toEqual(['db/scope.ts']);
  });

  it('the four values are named in two places only: where they are written, and where the database reads them', () => {
    expect(sourceFilesWith(/app\.(org_id|campus_id|campus_scope|allowed_campuses)/)).toEqual([
      'db/migrations/20261125140000_row_level_security.ts',
      'db/scope.ts',
    ]);
  });

  it('a scope is opened only by the wrapper of a request, the sign-in, the seeds, and the dev-only bench', () => {
    expect(sourceFilesWith(/\b(setScope|inScope)\s*\(/)).toEqual([
      // The vault reads its own office's Microsoft connection, in that office's scope only (Batch 16).
      'connections/store.ts',
      'db/scope.ts',
      'db/seeds/businesses.ts',
      'db/seeds/people-and-structure.ts',
      'db/seeds/roles.ts',
      'dev/bench-routes.ts',
      'dev/bench-vault.ts',
      'http/transaction.ts',
      // The setup of a real office, run once by hand with the admin login: it makes the office itself.
      'setup/office.ts',
      // The sign-in has no pass yet: it opens the one office this server serves, named in its settings.
      'signin/routes.ts',
      // The heartbeat has no pass: it opens the one office this server serves, once a minute (Batch 17).
      'tick.ts',
    ]);
  });

  it('the inbox, the outbox and the door log are touched in one place, and read by the dev-only bench', () => {
    // The three tables of the doors, by name: not the Inbox room of the vault, nor a permission.
    expect(
      sourceFilesWith(/table\('(inbox|outbox|door_log)'\)|office\.(inbox|outbox|door_log)\b(?!\.)/),
    ).toEqual([
      'db/migrations/20261125160000_doors.ts',
      'dev/bench-routes.ts',
      'services/doors.ts',
    ]);
  });
});

/**
 * The same care for the three tables of step 0.5: each is touched in one place, behind a few functions,
 * so that who may do what, the history and the settings can each be replaced without touching a route.
 */
describe('who touches the roles, the history and the settings', () => {
  const names = (table: string) =>
    sourceFilesWith(new RegExp(`['"\`.]${table}\\b`)).filter(
      (file) => !file.startsWith('db/migrations/'),
    );

  it('only src/access reads who holds which role for a request; the seeds and the roles screen write one', () => {
    expect(names('user_roles')).toEqual([
      'access/grants.ts',
      'db/seeds/roles.ts',
      // The admin's People screen reads a person's roles, and gives or ends them (5 December).
      'routes/people.ts',
      'routes/roles.ts',
      'services/people.ts',
      // The setup of a real office gives its first admin the admin role, once.
      'setup/office.ts',
    ]);
  });

  it('only the history service writes the history; only its own screen reads it', () => {
    // The table, by its name: not the permission `office.history.view`, which the catalogue lists.
    expect(
      sourceFilesWith(/table\('history'\)|office\.history\b(?!\.)/).filter(
        (file) => !file.startsWith('db/migrations/'),
      ),
      // A paper's own history (Batch 17) reads the lines of that one paper, for who may open it.
    ).toEqual(['routes/file-history.ts', 'routes/history.ts', 'services/history.ts']);
    expect(sourceFilesWith(/table\('history'\)\s*\.insert/)).toEqual(['services/history.ts']);
  });

  it('only the settings service reads and adds the values of settings', () => {
    expect(names('setting_values')).toEqual(['services/settings.ts']);
  });

  it('no code asks for a role by its name: it asks "may this person do this, here?"', () => {
    expect(sourceFilesWith(/\brole\s*(===|!==|==|!=)|(===|!==|==|!=)\s*\w+\.role\b/)).toEqual([]);
  });
});
