import { z } from 'zod';
import { Refusal } from '../http/errors';
import { input } from '../http/input';
import { route, type RouteDefinition } from '../http/route';
import { reasonsOf } from '../services/reasons';
import { OFFICE_SETTINGS, readSetting, SETTING_DEFAULTS } from '../services/settings';
import { cleanFile } from '../text/clean';
import {
  ALIGN_SYSTEM,
  ALIGNS,
  alignByRules,
  alignPrompt,
  fitParagraphsOf,
  readAlignPlan,
} from '../text/fit';
import { LayoutRefused } from '../text/layout';
import { runtimeCompleter } from './ai';
import { outgoingFile, readablePaper } from './outgoing';

/**
 * Printing on a letterhead, fitted and aligned (Batch 19, Sri, 6 December):
 * - `GET /share-reasons`: the office's list of reasons a paper leaves, for the download, print, mail and
 *   share boxes.
 * - `POST /documents/:id/fit-plan`: how each paragraph should sit on the page. The AI decides when it is
 *   on (and may read the paper); else the office's rules. Words are never changed: only alignment.
 * - `POST /documents/:id/fit-look`: the paper on the picked letterhead, fitted and aligned as planned, as a
 *   PDF to look at before it is printed or sent. A look is not a leaving: nothing is recorded.
 */
export const FIT_ROUTES: RouteDefinition[] = [
  route({
    method: 'get',
    path: '/share-reasons',
    permission: 'office.document.view',
    kind: 'read',
    async work({ tx, user, now, access }) {
      access.reachIn(user.campusId);
      return { status: 200, body: { reasons: await reasonsOf(tx, user.campusId, now) } };
    },
  }),

  route({
    method: 'post',
    path: '/documents/:id/fit-plan',
    permission: 'office.copy.make',
    kind: 'act',
    input: {
      params: z.object({ id: input.id() }),
      body: z.strictObject({
        model: z
          .string()
          .regex(/^[A-Za-z0-9._:-]{2,80}$/, { error: 'Pick a model from the list.' })
          .optional(),
        // The person may ask for the rules alone, without the AI.
        useAi: z.boolean().default(true),
      }),
    },
    async work({ tx, user, now, params, body, access, vault, unchanged }) {
      const { paper } = await readablePaper(tx, params.id, access);
      unchanged();
      if (paper.ext.toLowerCase() !== 'docx') {
        throw new Refusal(
          409,
          'WORD_ONLY',
          'Only a Word paper is fitted to a letterhead. Send this file as it is.',
        );
      }
      let paragraphs: string[];
      try {
        paragraphs = fitParagraphsOf(
          await cleanFile(await vault.read(paper.vault_item_id), 'docx'),
        );
      } catch (err) {
        if (err instanceof LayoutRefused) throw new Refusal(409, 'LAYOUT_REFUSED', err.message);
        throw err;
      }
      const rules = alignByRules(paragraphs);
      const confidentialAllowed =
        (await readSetting(
          tx,
          OFFICE_SETTINGS,
          'ai.confidential',
          { campusId: paper.campus_id, businessId: null },
          now,
        )) ?? SETTING_DEFAULTS['ai.confidential'];
      const aiMay = body.useAi && (paper.room !== 'confidential' || confidentialAllowed);
      const ai = aiMay
        ? await runtimeCompleter(tx, paper.campus_id, body.model, {
            ...user,
            at: now,
            what: 'align',
          })
        : null;
      if (ai === null) {
        return {
          status: 200,
          body: {
            paragraphs,
            align: rules,
            by: 'rules',
            note: !body.useAi
              ? null
              : aiMay
                ? 'The AI is off, so the office’s rules set the alignment.'
                : 'Papers of the Confidential room are not sent to the AI, so the office’s rules set the alignment.',
          },
        };
      }
      let planned: ReturnType<typeof readAlignPlan> = null;
      try {
        planned = readAlignPlan(
          await ai.complete(ALIGN_SYSTEM, alignPrompt(paragraphs)),
          paragraphs.length,
        );
      } catch {
        planned = null;
      }
      if (planned === null) {
        return {
          status: 200,
          body: {
            paragraphs,
            align: rules,
            by: 'rules',
            note: 'The AI did not answer clearly, so the office’s rules set the alignment.',
          },
        };
      }
      // An empty paragraph stays as it is, whatever was answered for it.
      const align = planned.map((each, i) => ((paragraphs[i] ?? '').trim() === '' ? null : each));
      return {
        status: 200,
        body: { paragraphs, align, by: 'ai', model: ai.settings.model, note: null },
      };
    },
  }),

  route({
    method: 'post',
    path: '/documents/:id/fit-look',
    permission: 'office.copy.make',
    kind: 'act',
    input: {
      params: z.object({ id: input.id() }),
      body: z.strictObject({
        letterheadId: input.id('Pick a letterhead from the list.').nullable().default(null),
        align: z.array(z.enum(ALIGNS).nullable()).max(5000).nullable().default(null),
      }),
    },
    async work({ tx, user, params, body, access, vault, unchanged }) {
      const { paper } = await readablePaper(tx, params.id, access);
      unchanged();
      const file = await outgoingFile(tx, vault, user.campusId, paper, {
        letterheadId: body.letterheadId,
        format: 'pdf',
        align: body.align,
      });
      return {
        status: 200,
        body: null,
        file: { bytes: file.bytes, name: file.name, type: file.type },
      };
    },
  }),
];
