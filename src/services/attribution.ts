import type { Knex } from 'knex';
import { liveGrants } from '../access';
import type { VaultVersion } from '../vault';
import type { SavedAs } from './documents';
import { OFFICE_SETTINGS, SETTING_DEFAULTS, readSetting } from './settings';

/**
 * Whose save is it? (Batch 17, Sri: "edited by account user name should come".)
 *
 * A version that Word saved is given, in this order (Sri, 5 Dec: "as accurate as can be"):
 * 1. to the person whose own work mail is the Microsoft account Word saved under: a named account is
 *    the surest sign of who typed. Their role is the one they opened the paper as, when they did within
 *    `edit.visit_hours`; else the one role they hold that day (several: "role not chosen");
 * 2. else, for a save from a shared account, to the person who pressed "Open in Word" for this paper
 *    most recently within `edit.visit_hours`, with the role they opened it as, unless they had already
 *    finished with a closing note before the save: a closed session claims nothing after it;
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

  const sessions = (userId?: string) =>
    tx
      .withSchema('office')
      .table('edit_sessions')
      .leftJoin('edit_notes', 'edit_notes.session_id', 'edit_sessions.id')
      .where({ 'edit_sessions.campus_id': paper.campus_id, 'edit_sessions.document_id': paper.id })
      .modify((q) => {
        if (userId !== undefined) void q.where('edit_sessions.user_id', userId);
      })
      .andWhere('edit_sessions.opened_at', '<=', file.savedAt)
      .andWhere(
        'edit_sessions.opened_at',
        '>',
        new Date(file.savedAt.getTime() - hours * 3_600_000),
      )
      // A session its person closed with a note before this save claims nothing.
      .andWhere((open) => {
        void open.whereNull('edit_notes.id').orWhere('edit_notes.closed_at', '>', file.savedAt);
      })
      .orderBy('edit_sessions.opened_at', 'desc')
      .first<SessionRow | undefined>(
        'edit_sessions.user_id',
        'edit_sessions.assignment_id',
        'edit_sessions.role',
        'edit_sessions.opened_at',
      );

  const email = file.savedBy?.email ?? null;
  if (email !== null && email.includes('@')) {
    const person = await tx
      .withSchema('office')
      .table('shadow_users')
      .where('campus_id', paper.campus_id)
      .whereRaw('lower(email) = lower(?)', [email])
      .first<{ id: string } | undefined>('id');
    if (person !== undefined) {
      const own = await sessions(person.id);
      if (own !== undefined) {
        return {
          how: 'word',
          savedBy: person.id,
          role: own.role,
          assignmentId: own.assignment_id,
          wordAccount: account,
        };
      }
      const live = (await liveGrants(tx, person.id, file.savedAt)).filter(
        (grant) => grant.campusId === paper.campus_id,
      );
      const only = live.length === 1 ? live[0] : undefined;
      return {
        how: 'word',
        savedBy: person.id,
        role: only?.role ?? null,
        assignmentId: only?.assignmentId ?? null,
        wordAccount: account,
      };
    }
  }

  const session = await sessions();
  if (session !== undefined) {
    return {
      how: 'word',
      savedBy: session.user_id,
      role: session.role,
      assignmentId: session.assignment_id,
      wordAccount: account,
    };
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
