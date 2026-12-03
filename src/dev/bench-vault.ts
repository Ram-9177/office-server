import { Router, type RequestHandler } from 'express';
import type { Knex } from 'knex';
import { z } from 'zod';
import type { PassUser } from '../auth';
import type { Clock } from '../clock';
import { inScope } from '../db/scope';
import { Refusal } from '../http/errors';
import { input, parseInput } from '../http/input';
import { safeName, type Vaults } from '../vault';

/**
 * The bench's hands on the shared Microsoft account, for development only.
 *
 * In the office, Word and Excel save straight into the one shared account, where nobody is signed in to
 * the app. On a laptop there is no such account, so the bench plays it: it saves a file into the Inbox
 * folder, or saves over a working file, exactly as Word would, without telling the app. The app then
 * finds it at its next look. It never ships.
 */
const saved = z.strictObject({
  name: z.string().trim().min(1).max(200),
  text: z.string().min(1).max(20000),
});
const edited = z.strictObject({ documentId: input.id(), text: z.string().min(1).max(20000) });

export function benchVaultRouter(parts: { db: Knex; vault: Vaults; clock: Clock }): Router {
  const router = Router();
  const run =
    (work: (user: PassUser, body: unknown) => Promise<unknown>): RequestHandler =>
    (req, res, next) => {
      if (req.user === undefined) {
        next(new Error('The bench must sit behind the pass check.'));
        return;
      }
      work(req.user, req.body)
        .then((answer) => res.json(answer))
        .catch(next);
    };

  router.post(
    '/inbox',
    run(async (user, body) => {
      const { name, text } = parseInput(saved, body);
      const file = await parts.vault
        .of({ orgId: user.orgId, campusId: user.campusId })
        .put(
          { room: 'inbox', folder: '', name: safeName(name, 200) },
          Buffer.from(text),
          parts.clock.now(),
        );
      return { itemId: file.itemId, name: file.name };
    }),
  );

  router.post(
    '/working',
    run(async (user, body) => {
      const { documentId, text } = parseInput(edited, body);
      const paper = await inScope(parts.db, user, (tx) =>
        tx
          .withSchema('office')
          .table('documents')
          .where({ id: documentId, room: 'working' })
          .whereNull('removed_at')
          .first<{ vault_item_id: string } | undefined>('vault_item_id'),
      );
      if (paper === undefined)
        throw new Refusal(404, 'NOT_FOUND', 'There is no such working paper.');
      const file = await parts.vault
        .of({ orgId: user.orgId, campusId: user.campusId })
        .save(paper.vault_item_id, Buffer.from(text), parts.clock.now());
      return { itemId: file.itemId, size: file.size };
    }),
  );

  return router;
}
