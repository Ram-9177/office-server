import { setScope } from '../../src/db/scope';
import { connectAsAdmin } from '../../src/db/knex';
import { loadConfig, loadDbAdminSettings } from '../../src/config';
import { BUSINESS, MATTER } from '../../src/db/seeds/businesses';
import { CAMPUS, PERSON } from '../../src/db/seeds/people-and-structure';
import { loadEnv, run } from '../db/lib/run';

/**
 * `npm run load:year` — fills the practice database with about a year of a busy office, to measure the
 * API on real amounts (batch 14): 20,000 papers with their words, and 6,000 register lines, all made up,
 * in the Head Office. Refused in production. `npm run db:reset` takes it all away again.
 */
const WORDS =
  'hostel loan sanction board minutes circular fee mess budget audit trust deed lease agreement tender quotation salary approval report inspection visit university college admission building contractor payment invoice reply notice order committee meeting agenda library land survey insurance renewal bank interest moratorium construction furniture canteen transport'.split(
    ' ',
  );

async function main(): Promise<void> {
  loadEnv();
  if (loadConfig(process.env).nodeEnv === 'production') {
    throw new Error('load:year writes made-up papers. It never runs in production.');
  }
  const db = connectAsAdmin(loadDbAdminSettings(process.env));
  const papers = Number(process.argv[process.argv.indexOf('--papers') + 1]) || 20_000;
  try {
    await db.transaction(async (trx) => {
      await setScope(trx, {
        orgId: CAMPUS.aMain.orgId,
        campusId: CAMPUS.aMain.id,
        campusScope: 'SINGLE',
        allowedCampuses: [],
      });
      const words = `array[${WORDS.map((w) => `'${w}'`).join(',')}]`;
      await trx.raw(
        `insert into office.documents (org_id, campus_id, business_id, matter_id, room, title, ext,
           doc_type, status, origin, vault_item_id, fingerprint, size, created_by, created_at, updated_at)
         select ?, ?, ?, (array[?::uuid, ?::uuid])[1 + g % 2], (array['working','records','library'])[1 + g % 3],
           initcap((${words})[1 + g % ${WORDS.length}]) || ' ' || (${words})[1 + (g / 7) % ${WORDS.length}] || ' ' || g,
           'docx', 'letter', (array['draft','record','reference'])[1 + g % 3], 'upload',
           'year-' || g, md5(g::text) || md5((g + 1)::text), 20000, ?,
           now() - (g % 365) * interval '1 day', now() - (g % 365) * interval '1 day'
         from generate_series(1, ?) g`,
        [
          CAMPUS.aMain.orgId,
          CAMPUS.aMain.id,
          BUSINESS.uni.id,
          MATTER.banking.id,
          MATTER.uniGeneral.id,
          PERSON.anand.id,
          papers,
        ],
      );
      await trx.raw(
        `insert into office.document_texts (org_id, campus_id, document_id, fingerprint, state, body, chars, read_at)
         select d.org_id, d.campus_id, d.id, d.fingerprint, 'read', t.body, length(t.body), now()
         from office.documents d
         cross join lateral (
           select string_agg((${words})[1 + floor(random() * ${WORDS.length})::int], ' ') as body
           from generate_series(1, 250 + (hashtext(d.id::text) & 255)) where d.id is not null
         ) t
         where d.vault_item_id like 'year-%'`,
      );
      await trx.raw(
        `insert into office.register_entries (org_id, campus_id, business_id, direction, fin_year, seq, number,
           entry_date, party, subject, mode, entered_by, entered_at)
         select ?, ?, ?, (array['inward','outward'])[1 + g % 2], '2025-26', 100000 + g,
           (array['IN','OUT'])[1 + g % 2] || '/2025-26/Y' || g, current_date - (g % 365),
           initcap((${words})[1 + g % ${WORDS.length}]) || ' office', 'Year line ' || g || ' ' || (${words})[1 + (g / 3) % ${WORDS.length}],
           'post', ?, now() - (g % 365) * interval '1 day'
         from generate_series(1, 6000) g`,
        [CAMPUS.aMain.orgId, CAMPUS.aMain.id, BUSINESS.uni.id, PERSON.anand.id],
      );
      await trx.raw(
        'analyze office.documents; analyze office.document_texts; analyze office.register_entries;',
      );
    });
    console.log(`A year is in: ${papers} papers with their words, and 6,000 register lines.`);
  } finally {
    await db.destroy();
  }
}

run(main);
