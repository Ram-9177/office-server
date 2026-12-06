import { OFFICE_CATALOGUE } from '../access';
import { route, type RouteDefinition } from '../http/route';
import { businesses, placeOfBusiness, type BusinessRow } from '../services/businesses';
import { documents } from '../services/documents';
import { withinReach } from '../services/reach';
import { registerEntries } from '../services/registers';

/**
 * The morning page (Batch 17): what a person, the Chairman above all, needs at the start of the day,
 * without opening a Business or a Matter. What came in, what went out in the office's name, and which
 * papers changed, each within the person's reach: a limited Business only for the people named, the
 * Confidential room only where it opens for them.
 */
const DAY = 24 * 3_600_000;

/** The name a person reads for a role, or nothing when none was chosen. */
const labelOfRole = (key: string | null) => (key ? (OFFICE_CATALOGUE.labelOf(key) ?? key) : null);
const MOST = 8;

export const TODAY_ROUTES: RouteDefinition[] = [
  route({
    method: 'get',
    path: '/today',
    permission: 'office.document.view',
    kind: 'read',
    async work({ tx, user, now, access }) {
      const reach = access.reachIn(user.campusId);
      const within = await withinReach(
        businesses(tx).where('campus_id', user.campusId),
        reach,
        'id',
        'limited',
      ).select<BusinessRow[]>('*');
      const ids = within.map((each) => each.id);
      const openRooms = within
        .filter((each) => access.may('office.confidential.open', placeOfBusiness(each)))
        .map((each) => each.id);
      const withRegister = within
        .filter((each) => access.may('office.register.view', placeOfBusiness(each)))
        .map((each) => each.id);
      const visible = (q: ReturnType<typeof documents>) =>
        q
          .where('documents.campus_id', user.campusId)
          .whereNull('documents.removed_at')
          .whereIn('documents.business_id', ids)
          .andWhere((either) => {
            void either
              .whereNot('documents.room', 'confidential')
              .orWhereIn('documents.business_id', openRooms);
          });

      // Papers this person opened to work on and left without a closing note, newest first, for a
      // fortnight (Batch 17: "need reminder"). One line a paper.
      const leftOpen = await visible(documents(tx))
        .join('edit_sessions', 'edit_sessions.document_id', 'documents.id')
        .leftJoin('edit_notes', 'edit_notes.session_id', 'edit_sessions.id')
        .where('edit_sessions.user_id', user.userId)
        .whereNull('edit_notes.id')
        .where('edit_sessions.opened_at', '>', new Date(now.getTime() - 14 * DAY))
        // Not one they finished later, from another session.
        .whereNotExists(function laterNote() {
          void this.from('office.edit_notes as n')
            .whereRaw('n.document_id = documents.id')
            .where('n.user_id', user.userId)
            .whereRaw('n.closed_at > edit_sessions.opened_at');
        })
        .groupBy('documents.id', 'documents.title')
        .orderByRaw('max(edit_sessions.opened_at) desc')
        .limit(10)
        .select<{ id: string; title: string; opened_at: Date }[]>(
          'documents.id',
          'documents.title',
          tx.raw('max(edit_sessions.opened_at) as opened_at'),
        );

      const cameIn = await visible(documents(tx))
        .join('businesses', 'businesses.id', 'documents.business_id')
        .leftJoin('shadow_users', 'shadow_users.id', 'documents.created_by')
        .where('documents.created_at', '>', new Date(now.getTime() - 2 * DAY))
        .orderBy('documents.created_at', 'desc')
        .limit(MOST)
        .select<
          {
            id: string;
            title: string;
            party: string | null;
            created_at: Date;
            by: string | null;
            code: string;
          }[]
        >(
          'documents.id',
          'documents.title',
          'documents.party',
          'documents.created_at',
          'shadow_users.display_name as by',
          'businesses.code',
        );

      const changed = await visible(documents(tx))
        .join('versions', 'versions.document_id', 'documents.id')
        .leftJoin('shadow_users', 'shadow_users.id', 'versions.saved_by')
        .where('versions.saved_at', '>', new Date(now.getTime() - 2 * DAY))
        .whereNot('versions.how', 'inbox')
        .distinctOn('documents.id')
        .orderBy([{ column: 'documents.id' }, { column: 'versions.saved_at', order: 'desc' }])
        .select<
          {
            id: string;
            title: string;
            status: string;
            current_revision: string | null;
            saved_at: Date;
            by: string | null;
            role: string | null;
            how: string | null;
          }[]
        >(
          'documents.id',
          'documents.title',
          'documents.status',
          'documents.current_revision',
          'versions.saved_at',
          'shadow_users.display_name as by',
          'versions.saved_role as role',
          'versions.how',
        );

      const wentOut =
        withRegister.length === 0
          ? []
          : await registerEntries(tx)
              .where('register_entries.campus_id', user.campusId)
              .whereIn('register_entries.business_id', withRegister)
              .where('register_entries.direction', 'outward')
              .whereNull('register_entries.struck_at')
              .andWhere((either) => {
                void either
                  .where('register_entries.confidential', false)
                  .orWhereIn('register_entries.business_id', openRooms);
              })
              .where('register_entries.entered_at', '>', new Date(now.getTime() - 7 * DAY))
              .leftJoin('shadow_users', 'shadow_users.id', 'register_entries.entered_by')
              .orderBy('register_entries.entered_at', 'desc')
              .limit(MOST)
              .select<
                {
                  id: string;
                  number: string;
                  party: string;
                  subject: string;
                  entered_at: Date;
                  by: string | null;
                }[]
              >(
                'register_entries.id',
                'register_entries.number',
                'register_entries.party',
                'register_entries.subject',
                'register_entries.entered_at',
                'shadow_users.display_name as by',
              );

      // What falls due: register lines with a date to answer or act by, from today on (the next 30 days).
      const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(now);
      const fallsDue =
        withRegister.length === 0
          ? []
          : await registerEntries(tx)
              .where('register_entries.campus_id', user.campusId)
              .whereIn('register_entries.business_id', withRegister)
              .whereNull('register_entries.struck_at')
              .whereNotNull('register_entries.due_date')
              .andWhere((either) => {
                void either
                  .where('register_entries.confidential', false)
                  .orWhereIn('register_entries.business_id', openRooms);
              })
              .whereRaw('register_entries.due_date between ?::date and ?::date + 30', [
                today,
                today,
              ])
              .orderBy('register_entries.due_date', 'asc')
              .limit(MOST)
              .select<
                {
                  id: string;
                  number: string;
                  party: string;
                  subject: string;
                  due: string;
                  direction: string;
                }[]
              >(
                'register_entries.id',
                'register_entries.number',
                'register_entries.party',
                'register_entries.subject',
                tx.raw("to_char(register_entries.due_date, 'YYYY-MM-DD') as due"),
                'register_entries.direction',
              );

      // How many in all (6 Dec): the lists show the newest few, the tiles on Today the whole count.
      const lines = () =>
        registerEntries(tx)
          .where('register_entries.campus_id', user.campusId)
          .whereIn('register_entries.business_id', withRegister)
          .whereNull('register_entries.struck_at')
          .andWhere((either) => {
            void either
              .where('register_entries.confidential', false)
              .orWhereIn('register_entries.business_id', openRooms);
          });
      const howMany = async (q: { count: (c: string) => unknown }) =>
        Number(((await q.count('* as n')) as { n: string | number }[])[0]?.n ?? 0);
      const totals = {
        cameIn: await howMany(
          visible(documents(tx)).where(
            'documents.created_at',
            '>',
            new Date(now.getTime() - 2 * DAY),
          ),
        ),
        changed: changed.length,
        wentOut:
          withRegister.length === 0
            ? 0
            : await howMany(
                lines()
                  .where('register_entries.direction', 'outward')
                  .where('register_entries.entered_at', '>', new Date(now.getTime() - 7 * DAY)),
              ),
        fallsDue:
          withRegister.length === 0
            ? 0
            : await howMany(
                lines()
                  .whereNotNull('register_entries.due_date')
                  .whereRaw('register_entries.due_date between ?::date and ?::date + 30', [
                    today,
                    today,
                  ]),
              ),
        fallsDueThisWeek:
          withRegister.length === 0
            ? 0
            : await howMany(
                lines()
                  .whereNotNull('register_entries.due_date')
                  .whereRaw('register_entries.due_date between ?::date and ?::date + 7', [
                    today,
                    today,
                  ]),
              ),
      };

      return {
        status: 200,
        body: {
          at: now.toISOString(),
          totals,
          leftOpen: leftOpen.map((each) => ({
            id: each.id,
            title: each.title,
            openedAt: new Date(each.opened_at).toISOString(),
          })),
          fallsDue: fallsDue.map((each) => ({
            ...each,
            daysLeft: Math.round((Date.parse(each.due) - Date.parse(today)) / DAY),
          })),
          cameIn: cameIn.map((each) => ({
            id: each.id,
            title: each.title,
            party: each.party,
            at: each.created_at.toISOString(),
            by: each.by,
            business: each.code,
          })),
          changed: changed
            .sort((a, b) => b.saved_at.getTime() - a.saved_at.getTime())
            .slice(0, MOST)
            .map((each) => ({
              id: each.id,
              title: each.title,
              final: each.status === 'final' ? each.current_revision : null,
              at: each.saved_at.toISOString(),
              by: each.by,
              role: labelOfRole(each.role),
              how: each.how,
            })),
          wentOut: wentOut.map((each) => ({
            id: each.id,
            number: each.number,
            party: each.party,
            subject: each.subject,
            at: each.entered_at.toISOString(),
            by: each.by,
          })),
        },
      };
    },
  }),
];
