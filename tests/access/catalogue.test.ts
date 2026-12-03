import { describe, expect, it } from 'vitest';
import { CatalogueError, defineCatalogue, OFFICE_CATALOGUE } from '../../src/access';

const source = () => ({
  permissions: {
    'office.request.view': 'See requests',
    'office.request.raise': 'Raise a request',
    'office.request.approve': 'Approve a request',
  } as Record<string, string>,
  roles: {
    manager: {
      label: 'Manager',
      permissions: ['office.request.view', 'office.request.raise', 'office.request.approve'],
    },
    cook: { label: 'Cook', permissions: ['office.request.view', 'office.request.raise'] },
  } as Record<string, { label: string; permissions: string[] }>,
});

/** The problems a catalogue is refused for, or none. */
function problemsOf(change: (draft: ReturnType<typeof source>) => void): string[] {
  const draft = source();
  change(draft);
  try {
    defineCatalogue(draft);
    return [];
  } catch (err) {
    if (err instanceof CatalogueError) return err.problems;
    throw err;
  }
}

describe('a catalogue of permissions and roles', () => {
  it('knows which permissions a role bundles, and whether a role holds one', () => {
    const catalogue = defineCatalogue(source());

    expect(catalogue.permissionsOf('cook')).toEqual([
      'office.request.view',
      'office.request.raise',
    ]);
    expect(catalogue.holds('cook', 'office.request.raise')).toBe(true);
    expect(catalogue.holds('cook', 'office.request.approve')).toBe(false);
    expect(catalogue.holds('manager', 'office.request.approve')).toBe(true);
  });

  it('lists its permissions and its roles, and gives a role the name a person reads', () => {
    const catalogue = defineCatalogue(source());

    expect(catalogue.permissions).toEqual([
      'office.request.view',
      'office.request.raise',
      'office.request.approve',
    ]);
    expect(catalogue.roles).toEqual(['manager', 'cook']);
    expect(catalogue.labelOf('manager')).toBe('Manager');
    expect(catalogue.knows('office.request.view')).toBe(true);
    expect(catalogue.knows('office.request.delete')).toBe(false);
  });

  it('a role it does not know holds nothing, and a permission it does not know is held by nobody', () => {
    const catalogue = defineCatalogue(source());

    expect(catalogue.permissionsOf('owner')).toEqual([]);
    expect(catalogue.labelOf('owner')).toBeUndefined();
    expect(catalogue.holds('owner', 'office.request.view')).toBe(false);
    expect(catalogue.holds('manager', 'office.request.delete')).toBe(false);
    // Not even the words every object answers to.
    expect(catalogue.permissionsOf('constructor')).toEqual([]);
    expect(catalogue.holds('toString', 'office.request.view')).toBe(false);
  });

  it('is refused when a permission is not written office.<thing>.<action>', () => {
    for (const wrong of [
      'office.request',
      'hostel.request.view',
      'office.Request.view',
      'office.request.view.all',
      'office..view',
      'office.request.view ',
    ]) {
      const problems = problemsOf((draft) => {
        draft.permissions[wrong] = 'Something';
        draft.roles.manager?.permissions.push(wrong);
      });

      expect(problems, wrong).toEqual([
        `The permission "${wrong}" is not written office.<thing>.<action>.`,
      ]);
    }
  });

  it('is refused when a role bundles a permission that is not in the list', () => {
    const problems = problemsOf((draft) => {
      draft.roles.cook?.permissions.push('office.request.cancel');
    });

    expect(problems).toEqual([
      'The role "cook" bundles "office.request.cancel", which is not in the list of permissions.',
    ]);
  });

  it('is refused when no role holds a permission: nobody could ever do it', () => {
    const problems = problemsOf((draft) => {
      draft.permissions['office.request.cancel'] = 'Cancel a request';
    });

    expect(problems).toEqual(['No role holds the permission "office.request.cancel".']);
  });

  it('is refused when a role names the same permission twice', () => {
    const problems = problemsOf((draft) => {
      draft.roles.cook?.permissions.push('office.request.view');
    });

    expect(problems).toEqual(['The role "cook" names "office.request.view" twice.']);
  });

  it('is refused when a role has no name a person can read, or a key that is not plain lower-case words', () => {
    const problems = problemsOf((draft) => {
      draft.roles['Head Cook'] = { label: 'Office staff', permissions: ['office.request.view'] };
      draft.roles.helper = { label: '  ', permissions: ['office.request.view'] };
    });

    expect(problems).toEqual([
      'The role "Head Cook" must be written in lower-case letters, digits and "_", like "records_owner".',
      'The role "helper" has no name for a person to read.',
    ]);
  });

  it('is refused when a permission does not say what it allows', () => {
    const problems = problemsOf((draft) => {
      draft.permissions['office.request.view'] = '';
    });

    expect(problems).toEqual(['The permission "office.request.view" does not say what it allows.']);
  });

  it('says every problem at once', () => {
    const problems = problemsOf((draft) => {
      draft.permissions['office.request.cancel'] = 'Cancel a request';
      draft.roles.cook?.permissions.push('office.request.close');
    });

    expect(problems).toHaveLength(2);
  });

  it('cannot be changed after it is made, not even through what it was made from', () => {
    const draft = source();
    const catalogue = defineCatalogue(draft);

    draft.roles.cook?.permissions.push('office.request.approve');
    expect(() =>
      (catalogue.permissionsOf('cook') as string[]).push('office.request.approve'),
    ).toThrow();

    expect(catalogue.holds('cook', 'office.request.approve')).toBe(false);
  });
});

describe("Office's own catalogue", () => {
  it('for each role: it holds every permission of its bundle and no other', () => {
    for (const role of OFFICE_CATALOGUE.roles) {
      const bundle = OFFICE_CATALOGUE.permissionsOf(role);

      expect(OFFICE_CATALOGUE.labelOf(role), role).toBeTruthy();
      for (const permission of OFFICE_CATALOGUE.permissions) {
        expect(OFFICE_CATALOGUE.holds(role, permission), `${role} · ${permission}`).toBe(
          bundle.includes(permission),
        );
      }
    }
  });

  it('every permission of it is held by at least one role', () => {
    for (const permission of OFFICE_CATALOGUE.permissions) {
      const holders = OFFICE_CATALOGUE.roles.filter((role) =>
        OFFICE_CATALOGUE.holds(role, permission),
      );

      expect(holders, permission).not.toEqual([]);
    }
  });
});
