import type { Knex } from 'knex';
import type { VaultVersion } from '../vault';
import type { SavedAs } from './documents';
import { OFFICE_SETTINGS, SETTING_DEFAULTS, readSetting } from './settings';

/**
 * Whose save is it? (Batch 17, Sri: "edited by account user name should come".)
 *
 * A version that Word saved is given, in this order:
 * 1. to the person who pressed "Open in Word" for this paper in the app, with the role they opened it
 *    as, when the save came within `edit.visit_hours` of that;
 * 2. else to the person whose work mail is the Microsoft account Word saved under, with their role when
 *    they hold exactly one on that day (several: "role not chosen", never a guess);
 * 3. else to nobody: the account's own name is kept, and the screen says the app does not know them.
 * The Microsoft account is kept in every case, so the line can say "saved in Word by …".
 */
export interface Attributed extends SavedAs {
  savedBy: string | null;
}

interface SessionRow {
  user_id: string;
  assignment_id: string | null;
  role: string | null;
  opened_at: Date;
}

export async function attributeWordSave(
  tx: Knex.Transaction,
  paper: { id: string; campus_id: string; business_id: string },
  file: Pick<VaultVersion, 'savedAt' | 'savedBy'>,
): Promise<Attributed> {
  const account = accountOf(file.savedBy);
  const hours =
    (await readSetting(
      tx,
      OFFICE_SETTINGS,
      'edit.visit_hours',
      { campusId: paper.campus_id, businessId: paper.business_id },
      file.savedAt,
    )) ?? SETTING_DEFAULTS['edit.visit_hours'];

  const session = await tx
    .withSchema('office')
    .table('edit_sessions')
    .where({ campus_id: paper.campus_id, document_id: paper.id })
    .andWhere('opened_at', '<=', file.savedAt)
    .andWhere('opened_at', '>', new Date(file.savedAt.getTime() - hours * 3_600_000))
    .orderBy('opened_at', 'desc')
    .first<SessionRow | undefined>('user_id', 'assignment_id', 'role', 'opened_at');
  if (session !== undefined) {
    return {
      how: 'word',
      savedBy: session.user_id,
      role: session.role,
      assignmentId: session.assignment_id,
      wordAccount: account,
    };
  }

  const email = file.savedBy?.email ?? null;
  if (email !== null && email.includes('@')) {
    const person = await tx
      .withSchema('office')
      .table('shadow_users')
      .where('campus_id', paper.campus_id)
      .whereRaw('lower(email) = lower(?)', [email])
      .first<{ id: string } | undefined>('id');
    if (person !== undefined) {
      const live = await tx
        .withSchema('office')
        .table('user_roles')
        .where({ campus_id: paper.campus_id, user_id: person.id })
        .andWhere((starts) => {
          void starts.whereNull('starts_at').orWhere('starts_at', '<=', file.savedAt);
        })
        .andWhere((ends) => {
          void ends.whereNull('ends_at').orWhere('ends_at', '>', file.savedAt);
        })
        .select<{ id: string; role: string }[]>('id', 'role');
      const only = live.length === 1 ? live[0] : undefined;
      return {
        how: 'word',
        savedBy: person.id,
        role: only?.role ?? null,
        assignmentId: only?.id ?? null,
        wordAccount: account,
      };
    }
  }
  return { how: 'word', savedBy: null, role: null, assignmentId: null, wordAccount: account };
}

/** "Name <mail>", the name alone or the mail alone, as Microsoft gave them. */
export function accountOf(by: VaultVersion['savedBy']): string | null {
  if (by === undefined) return null;
  const name = by.name?.trim() ?? '';
  const mail = by.email?.trim() ?? '';
  if (name !== '' && mail !== '') return `${name} <${mail}>`;
  return name !== '' ? name : mail !== '' ? mail : null;
}
