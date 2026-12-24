/**
 * The catalogue: every permission Office knows, and the roles that bundle them (build guide §3.3).
 *
 * A permission is a string, `office.<thing>.<action>`: `office.document.stamp`.
 * A role is a bundle of permissions with a name a person reads: "Records owner".
 * Code never asks "is this person the records owner?". It asks "may this person do this, here?",
 * and the catalogue is how a role turns into the answer.
 */
export type Permission = `office.${string}.${string}`;

/** What a catalogue is made from. */
export interface CatalogueSource {
  /** Each permission, with what it allows in a few words. */
  permissions: Readonly<Record<string, string>>;
  /** Each role: the name a person reads, and the permissions it bundles. */
  roles: Readonly<Record<string, { label: string; permissions: readonly string[] }>>;
}

export interface Catalogue {
  /** Every permission, in the order it was listed. */
  readonly permissions: readonly Permission[];
  /** Every role, in the order it was listed. */
  readonly roles: readonly string[];
  /** Is this a permission of the catalogue? */
  knows(permission: string): permission is Permission;
  /** Does this role bundle this permission? A role or a permission it does not know: no. */
  holds(role: string, permission: string): boolean;
  /** The permissions a role bundles. A role it does not know bundles nothing. */
  permissionsOf(role: string): readonly Permission[];
  /** The name a person reads for a role, or nothing if the catalogue does not know the role. */
  labelOf(role: string): string | undefined;
}

/** A catalogue that cannot be used as it is written. It says every problem at once. */
export class CatalogueError extends Error {
  constructor(readonly problems: string[]) {
    super(`The catalogue of permissions is not right:\n- ${problems.join('\n- ')}`);
    this.name = 'CatalogueError';
  }
}

const PERMISSION = /^office\.[a-z][a-z0-9]*\.[a-z][a-z0-9]*$/;
const ROLE = /^[a-z][a-z0-9_]*$/;

/**
 * Checks a catalogue and makes it. It is checked once, here, so that a slip in a name is found
 * when the server starts and when the tests run, and never when someone presses a button.
 */
export function defineCatalogue(source: CatalogueSource): Catalogue {
  const problems: string[] = [];
  const listed = Object.keys(source.permissions);
  const held = new Set<string>();

  for (const permission of listed) {
    if (!PERMISSION.test(permission)) {
      problems.push(`The permission "${permission}" is not written office.<thing>.<action>.`);
    } else if ((source.permissions[permission] ?? '').trim() === '') {
      problems.push(`The permission "${permission}" does not say what it allows.`);
    }
  }

  const bundles = new Map<string, { label: string; permissions: readonly Permission[] }>();
  for (const [role, { label, permissions }] of Object.entries(source.roles)) {
    if (!ROLE.test(role)) {
      problems.push(
        `The role "${role}" must be written in lower-case letters, digits and "_", like "records_owner".`,
      );
    }
    if (label.trim() === '') {
      problems.push(`The role "${role}" has no name for a person to read.`);
    }
    const seen = new Set<string>();
    for (const permission of permissions) {
      if (seen.has(permission)) {
        problems.push(`The role "${role}" names "${permission}" twice.`);
      } else if (!listed.includes(permission)) {
        problems.push(
          `The role "${role}" bundles "${permission}", which is not in the list of permissions.`,
        );
      }
      seen.add(permission);
      held.add(permission);
    }
    bundles.set(role, {
      label,
      permissions: Object.freeze([...seen]) as readonly Permission[],
    });
  }

  for (const permission of listed) {
    if (PERMISSION.test(permission) && !held.has(permission)) {
      problems.push(`No role holds the permission "${permission}".`);
    }
  }

  if (problems.length > 0) throw new CatalogueError(problems);

  const permissions = Object.freeze([...listed]) as readonly Permission[];
  const known = new Set<string>(permissions);
  const nothing: readonly Permission[] = Object.freeze([]);
  return Object.freeze({
    permissions,
    roles: Object.freeze([...bundles.keys()]),
    knows: (permission: string): permission is Permission => known.has(permission),
    holds: (role: string, permission: string) =>
      (bundles.get(role)?.permissions as readonly string[] | undefined)?.includes(permission) ??
      false,
    permissionsOf: (role: string) => bundles.get(role)?.permissions ?? nothing,
    labelOf: (role: string) => bundles.get(role)?.label,
  });
}

/** Every role lets its holder into the app, to see who they are and the roles they hold. */
const enter = ['office.me.view'];

/** What office staff may do. The records owner may do all of it too. */
const staffWork = [
  ...enter,
  'office.business.view',
  'office.matter.view',
  'office.matter.create',
  'office.inbox.view',
  'office.inbox.add',
  'office.inbox.file',
  'office.document.view',
  'office.document.edit',
  'office.document.stamp',
  'office.draft.delete',
  'office.revision.withdraw',
  'office.copy.make',
  'office.print.make',
  'office.paper.share',
  'office.scan.attach',
  'office.register.view',
  'office.register.add',
  'office.submission.record',
  'office.search.use',
  'office.mail.connect',
  'office.mail.view',
  'office.mail.hide',
  'office.ai.view',
  'office.ai.connect',
  'office.research.check',
  'office.assistant.use',
];

/** What everyone except the admin may do (Sri, 6 Dec 2026): what office staff did, and the records owner's work. */
const work = [
  ...staffWork,
  'office.business.manage',
  'office.matter.manage',
  'office.role.view',
  'office.history.view',
  'office.document.refile',
  'office.draft.deleteany',
  'office.revision.withdrawany',
  'office.register.strike',
  'office.legacy.manage',
  'office.letterhead.manage',
];

/**
 * The Office's own catalogue.
 *
 * The three working roles are those of the plan ("Roles and privileges"): office staff, the records
 * owner and the admin. Since 6 Dec the first two and the Chairman hold the same work (Sri's ruling).
 * The last two are not posts: each names one thing a person is trusted with, on the Chairman's word.
 * Each step adds the lines of what it builds: its permissions here, and each one into the bundles of
 * the roles that hold it. The whole list is section 3 of `docs/build-plan/00_Plan_on_one_page.md`.
 */
export const OFFICE_CATALOGUE: Catalogue = defineCatalogue({
  permissions: {
    'office.me.view': 'Enter the app, and see your own name and roles',
    'office.business.view': 'See the Businesses open to you',
    'office.business.manage': 'Create, rename, close or reopen a Business',
    'office.business.limit':
      'Limit a Business to named people, or open it to the whole office, and see every Business by name',
    'office.limited.reach': 'Reach every limited Business without being named for it',
    'office.matter.view': 'See the Matters of a Business',
    'office.matter.create': 'Create a Matter',
    'office.matter.manage': 'Rename, close, reopen or merge a Matter',
    'office.role.view': 'See who holds which role',
    'office.role.give': 'Give a role, or end one',
    'office.history.view': 'Read the record of every act',
    'office.inbox.view': 'See what is waiting in the Inbox',
    'office.inbox.add': 'Drop a file into the Inbox',
    'office.inbox.file': 'File a paper from the Inbox, or remove what is not a paper',
    'office.document.view': 'See and open the papers of the Businesses open to you',
    'office.document.refile': 'Move a paper to another Matter or another room',
    'office.confidential.open': 'Open the Confidential room',
    'office.document.edit': 'Save a new version of a working paper, and change the tags of a paper',
    'office.document.stamp': 'Mark a working paper Final: a new revision or a small correction',
    'office.draft.delete': 'Delete your own draft',
    'office.draft.deleteany': "Delete anybody's draft",
    'office.revision.withdraw': 'Withdraw a stamped copy you stamped yourself',
    'office.revision.withdrawany': 'Withdraw any stamped copy',
    'office.copy.make': 'Make a clean copy of the current final, for outside the office',
    'office.print.make': 'Print a stamped copy with a code for signature',
    'office.scan.attach': 'Attach a signed or received scan onto the stamped copy it belongs to',
    'office.register.view': 'See the inward and outward registers',
    'office.register.add': 'Write a line in a register, and strike a line you wrote yourself',
    'office.register.strike': 'Strike any line of a register',
    'office.submission.record': 'Record where a final went',
    'office.search.use': 'Search the papers and the registers open to you',
    'office.mail.connect': 'Connect or disconnect your own mailbox',
    'office.mail.view': 'Search and read accessible office mail',
    'office.mail.hide': 'Hide a mail from shared office search',
    'office.mail.chairman': 'Read mail from the Chairman mailbox',
    'office.ai.view': 'See allowed AI tools and connections',
    'office.ai.connect': 'Connect an allowed AI tool and call read/file MCP tools',
    'office.ai.manage': 'Allow or block external AI apps and switch off connections',
    'office.research.check': 'Mark AI-saved Library research notes as checked',
    'office.login.manage': 'Give a login, reset it, unlock it or switch it off',
    'office.person.manage': 'Add a person, change their details, or mark them as left',
    'office.connection.manage':
      'Connect Microsoft 365 and AI: paste their keys, test them, switch them on or off',
    'office.legacy.manage': 'Bring old files in, and merge papers that are exact twins',
    'office.letterhead.manage': 'Add the office letterheads, and retire one that is no longer used',
    'office.paper.share': 'Share the app’s link to a paper by mail, WhatsApp or its QR code',
    'office.setting.manage': 'Change the office’s settings: the limits and choices its rules use',
    'office.assistant.use':
      'Chat with the office’s AI Assistant: your own chats, with papers you may open or your own files',
  },
  roles: {
    // Sri, 6 Dec 2026: everyone except the admin has the same features. The three posts differ only in
    // name; what reaches further (the Confidential room, the Chairman's mailbox, a limited Business) is
    // given to a person by name, by the admin.
    staff: { label: 'Office staff', permissions: work },
    records_owner: { label: 'Records owner', permissions: work },
    // The admin runs the system and does not read the papers: no document permission is ever added here.
    admin: {
      label: 'Admin',
      permissions: [
        ...enter,
        'office.business.view',
        'office.business.manage',
        'office.business.limit',
        'office.role.view',
        'office.role.give',
        'office.history.view',
        'office.ai.view',
        'office.ai.manage',
        'office.login.manage',
        'office.person.manage',
        'office.connection.manage',
        'office.letterhead.manage',
        'office.setting.manage',
      ],
    },
    // The Chairman works like everyone else, and his post also reaches every Business, the Confidential
    // room and his own mailbox.
    chairman: {
      label: 'Chairman',
      permissions: [
        ...work,
        'office.limited.reach',
        'office.confidential.open',
        'office.mail.chairman',
      ],
    },
    // A trust, not a post: it opens the Confidential room wherever the person's other roles reach.
    confidential_reader: {
      label: 'Confidential room',
      permissions: [...enter, 'office.confidential.open'],
    },
    chairman_mail_reader: {
      label: "Chairman's mailbox",
      permissions: [...enter, 'office.mail.view', 'office.mail.chairman'],
    },
  },
});
