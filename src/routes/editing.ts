import { z } from 'zod';
import { OFFICE_CATALOGUE } from '../access';
import { Refusal } from '../http/errors';
import { input } from '../http/input';
import { route, type RouteDefinition } from '../http/route';
import { enterBusiness, findBusiness } from '../services/businesses';
import { findDocument, maySee, noSuchDocument } from '../services/documents';
import { OFFICE_SETTINGS, SETTING_DEFAULTS, readSetting } from '../services/settings';
import { lockPaper } from './working';
import { leave, sayHere, whoIsHere } from '../services/presence';

/**
 * Who is working on a paper now, and the note each leaves when they finish (Batch 17, Sri: "when they
 * close they have to give the closing note, so that each other have the clarity").
 *
 * Opening a paper to edit (`POST /documents/:id/open-edit`) starts a session with the person and the role
 * they work as. Everyone who may open the paper sees who is working on it. To finish, the person writes
 * what they did; the note closes their session and is a line in the paper's history. A session left
 * without a note stops showing as "working now" after `edit.visit_hours`.
 */
const editSessions = (tx: Parameters<typeof findDocument>[0]) =>
  tx.withSchema('office').table('edit_sessions');
const editNotes = (tx: Parameters<typeof findDocument>[0]) =>
  tx.withSchema('office').table('edit_notes');

export const EDITING_ROUTES: RouteDefinition[] = [
  route({
    method: 'get',
    path: '/documents/:id/editing',
    permission: 'office.document.view',
    kind: 'read',
    input: { params: z.object({ id: input.id() }) },
    async work({ tx, user, now, params, access }) {
      const paper = await findDocument(tx, params.id);
      const business = await findBusiness(tx, paper.business_id);
      enterBusiness(access, business);
      if (!maySee(access, paper, business)) throw noSuchDocument();
      const hours =
        (await readSetting(
          tx,
          OFFICE_SETTINGS,
          'edit.visit_hours',
          { campusId: paper.campus_id, businessId: paper.business_id },
          now,
        )) ?? SETTING_DEFAULTS['edit.visit_hours'];
      const open = await editSessions(tx)
        .leftJoin('edit_notes', 'edit_notes.session_id', 'edit_sessions.id')
        .leftJoin('shadow_users', 'shadow_users.id', 'edit_sessions.user_id')
        .where('edit_sessions.document_id', paper.id)
        .whereNull('edit_notes.id')
        .where('edit_sessions.opened_at', '>', new Date(now.getTime() - hours * 3_600_000))
        .orderBy('edit_sessions.opened_at', 'desc')
        .select<
          {
            id: string;
            user_id: string;
            name: string | null;
            role: string | null;
            opened_at: Date;
          }[]
        >(
          'edit_sessions.id',
          'edit_sessions.user_id',
          'shadow_users.display_name as name',
          'edit_sessions.role',
          'edit_sessions.opened_at',
        );
      // One line for each person: their newest open session.
      const seen = new Set<string>();
      const rows = open.filter((each) =>
        seen.has(each.user_id) ? false : (seen.add(each.user_id), true),
      );
      // Who was on it before, and what they said when they finished: the newest three notes.
      const notes = await editNotes(tx)
        .join('edit_sessions', 'edit_sessions.id', 'edit_notes.session_id')
        .leftJoin('shadow_users', 'shadow_users.id', 'edit_notes.user_id')
        .where('edit_notes.document_id', paper.id)
        .orderBy('edit_notes.closed_at', 'desc')
        .limit(3)
        .select<
          {
            user_id: string;
            name: string | null;
            role: string | null;
            note: string;
            closed_at: Date;
          }[]
        >(
          'edit_notes.user_id',
          'shadow_users.display_name as name',
          'edit_sessions.role',
          'edit_notes.note',
          'edit_notes.closed_at',
        );
      return {
        status: 200,
        body: {
          notes: notes.map((each) => ({
            name: each.name ?? 'A person who has left',
            role: each.role ? (OFFICE_CATALOGUE.labelOf(each.role) ?? each.role) : null,
            note: each.note,
            at: each.closed_at.toISOString(),
            mine: each.user_id === user.userId,
          })),
          rows: rows.map((each) => ({
            sessionId: each.id,
            name: each.name ?? 'A person who has left',
            role: each.role ? (OFFICE_CATALOGUE.labelOf(each.role) ?? each.role) : null,
            since: each.opened_at.toISOString(),
            mine: each.user_id === user.userId,
          })),
        },
      };
    },
  }),

  route({
    method: 'post',
    path: '/documents/:id/close-edit',
    permission: 'office.document.edit',
    kind: 'act',
    input: {
      params: z.object({ id: input.id() }),
      body: z.strictObject({
        note: z
          .string({ error: 'Write what you did, in a line or two.' })
          .trim()
          .min(3, { error: 'Write what you did, in a line or two.' })
          .max(1000, { error: 'Keep the note under 1,000 letters.' }),
      }),
    },
    async work({ tx, user, now, params, body, access, record }) {
      const { paper, place } = await lockPaper(tx, params.id, access);
      const open = await editSessions(tx)
        .leftJoin('edit_notes', 'edit_notes.session_id', 'edit_sessions.id')
        .where({ 'edit_sessions.document_id': paper.id, 'edit_sessions.user_id': user.userId })
        .whereNull('edit_notes.id')
        .orderBy('edit_sessions.opened_at', 'desc')
        .select<{ id: string }[]>('edit_sessions.id');
      const newest = open[0];
      if (newest === undefined) {
        throw new Refusal(
          409,
          'NOT_EDITING',
          'You have not opened this paper to work on it. Open it first.',
        );
      }
      // The note closes every session of this person on this paper that was left open.
      for (const each of open) {
        await editNotes(tx).insert({
          org_id: paper.org_id,
          campus_id: paper.campus_id,
          session_id: each.id,
          document_id: paper.id,
          user_id: user.userId,
          note: body.note,
          closed_at: now,
        });
      }
      await record({
        place,
        recordType: 'document',
        recordId: paper.id,
        change: { editClosed: { sessionId: newest.id, note: body.note } },
      });
      return { status: 201, body: null };
    },
  }),

  // Live presence (Batch 17, E3): "I am here, on this paragraph"; the answer is everyone else here.
  route({
    method: 'post',
    path: '/documents/:id/here',
    permission: 'office.document.view',
    // An act that writes nothing: where a person is reading is a glance, never a record.
    kind: 'act',
    input: {
      params: z.object({ id: input.id() }),
      body: z.strictObject({
        paragraph: z.number().int().min(0).max(100_000).nullable(),
        mode: z.enum(['reading', 'editing']),
        gone: z.boolean().optional(),
      }),
    },
    async work({ tx, user, now, params, body, access, actingAt, unchanged }) {
      const paper = await findDocument(tx, params.id);
      const business = await findBusiness(tx, paper.business_id);
      const place = enterBusiness(access, business);
      if (!maySee(access, paper, business)) throw noSuchDocument();
      unchanged();
      if (body.gone === true) {
        leave(paper.campus_id, paper.id, user.userId);
        return { status: 200, body: { others: [] } };
      }
      const grant = actingAt(place);
      const name =
        (
          await tx
            .withSchema('office')
            .table('shadow_users')
            .where('id', user.userId)
            .first<{ display_name: string } | undefined>('display_name')
        )?.display_name ?? 'Someone';
      sayHere(paper.campus_id, paper.id, {
        userId: user.userId,
        name,
        role: OFFICE_CATALOGUE.labelOf(grant.role) ?? grant.role,
        paragraph: body.paragraph,
        mode: body.mode,
        at: now.getTime(),
      });
      return {
        status: 200,
        body: {
          others: whoIsHere(paper.campus_id, paper.id, user.userId, now.getTime()).map((each) => ({
            name: each.name,
            role: each.role,
            paragraph: each.paragraph,
            mode: each.mode,
            since: new Date(each.at).toISOString(),
          })),
        },
      };
    },
  }),
];
