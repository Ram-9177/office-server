import type { Knex } from 'knex';
import { setScope } from '../../src/db/scope';
import { BUSINESS, MATTER } from '../../src/db/seeds/businesses';
import { CAMPUS, PERSON } from '../../src/db/seeds/people-and-structure';

/**
 * The office at its real size (Batch 37, Sri, 23 Dec 2026: "300 GB … the related stuff should come within
 * 15 seconds"): about 80,000 papers spread over the Businesses and their subfolders, each with a version
 * and the words read from it, all made up. Words follow the spread of real writing: a few very common
 * ("the office", "hostel"), most rare, so that the hardest searches (a word in half the papers) are
 * measured too. Papers have no file in the vault: they are found and listed, not opened.
 */
const OFFICE_WORDS =
  'hostel loan sanction board minutes circular fee mess budget audit trust deed lease agreement tender quotation salary approval report inspection visit university college admission building contractor payment invoice reply notice order committee meeting agenda library land survey insurance renewal bank interest moratorium construction furniture canteen transport collector guntur vijayawada chebrolu tenali hyderabad aicte ugc naac affiliation principal chairman registrar vice chancellor government district revenue municipal electricity water property tax gst income account statement cheque transfer scholarship examination result syllabus faculty recruitment appointment resignation leave pension gratuity provident fund court case petition affidavit legal counsel'.split(
    ' ',
  );
const SYLLABLES = 'ka ri son tel mar du pa ve lo ni sha ra man gi to be na chi vi ro'.split(' ');

/** Where the papers go: a Business and one of its subfolders. */
const PLACES = [
  [BUSINESS.uni.id, MATTER.uniGeneral.id],
  [BUSINESS.uni.id, MATTER.hostelDpr.id],
  [BUSINESS.uni.id, MATTER.banking.id],
  [BUSINESS.trust.id, MATTER.trustGeneral.id],
  [BUSINESS.co.id, MATTER.coGeneral.id],
] as const;

export async function fillRealSize(trx: Knex.Transaction, papers: number): Promise<void> {
  await setScope(trx, {
    orgId: CAMPUS.aMain.orgId,
    campusId: CAMPUS.aMain.id,
    campusScope: 'SINGLE',
    allowedCampuses: [],
  });
  // About 8,000 words: the office's own first (so they are the common ones), then made-up rare ones.
  // (The admin login may not make temporary tables, so the words come as a WITH part of each query.)
  const syllables = `array[${SYLLABLES.map((s) => `'${s}'`).join(',')}]`;
  const realWords = `real_words as (
      select i::int, w from (
        select row_number() over () as i, w
        from unnest(array[${OFFICE_WORDS.map((w) => `'${w}'`).join(',')}]) w
      ) office
      union all
      select ${OFFICE_WORDS.length} + 1 + g, (${syllables})[1 + g % 20] || (${syllables})[1 + (g / 20) % 20] || (${syllables})[1 + (g / 400) % 20]
      from generate_series(0, 7999) g
    )`;
  const placeIds = (n: 0 | 1) => `array[${PLACES.map((p) => `'${p[n]}'::uuid`).join(',')}]`;
  await trx.raw(
    `insert into office.documents (org_id, campus_id, business_id, matter_id, room, title, ext,
           doc_type, status, origin, vault_item_id, fingerprint, size, created_by, created_at, updated_at)
         with ${realWords}
         select ?, ?, (${placeIds(0)})[1 + g % ${PLACES.length}], (${placeIds(1)})[1 + g % ${PLACES.length}],
           (array['working','records','library'])[1 + g % 3],
           initcap(w1.w) || ' ' || w2.w || ' ' || g,
           (array['docx','pdf','pdf','xlsx','jpg'])[1 + g % 5], 'letter',
           (array['draft','record','reference'])[1 + g % 3], 'upload',
           'real-' || g, md5(g::text) || md5((g + 1)::text), 40000, ?,
           now() - (g % 1500) * interval '1 day', now() - (g % 1500) * interval '1 day'
         from generate_series(1, ?) g
         join real_words w1 on w1.i = 1 + g % ${OFFICE_WORDS.length}
         join real_words w2 on w2.i = 1 + (g * 7919) % 8000`,
    [CAMPUS.aMain.orgId, CAMPUS.aMain.id, PERSON.anand.id, papers],
  );
  await trx.raw(
    `insert into office.versions (org_id, campus_id, document_id, n, vault_version_id, fingerprint, size, saved_at, saved_by, how)
         select org_id, campus_id, id, 1, vault_item_id || '-v1', fingerprint, size, created_at, created_by, 'inbox'
         from office.documents where vault_item_id like 'real-%'`,
  );
  // The words of each paper: 100 to 1,300 of them, picked the way real writing spreads them (Zipf).
  await trx.raw(
    `insert into office.document_texts (org_id, campus_id, document_id, fingerprint, state, body, chars, read_at)
       with ${realWords}, arr as (select array_agg(w order by i) as a, count(*)::float as n from real_words)
       select d.org_id, d.campus_id, d.id, d.fingerprint, 'read', t.body, length(t.body), now()
       from office.documents d, arr
       cross join lateral (
         select string_agg(arr.a[greatest(1, least(arr.n, floor(power(arr.n, random()))))::int + 0 * g], ' ') as body
         from generate_series(1, 100 + (abs(hashtext(d.id::text)) % 1200)) g where d.id is not null
       ) t
       where d.vault_item_id like 'real-%'`,
  );
  await trx.raw(
    `insert into office.version_texts (org_id, campus_id, document_id, version_id, state, body, summary, summary_by, read_at)
       select v.org_id, v.campus_id, v.document_id, v.id, 'read', t.body,
              'About ' || left(t.body, 120) || '.', 'made-up', now()
       from office.versions v join office.document_texts t on t.document_id = v.document_id
       where v.vault_version_id like 'real-%'`,
  );
  await trx.raw(
    'analyze office.documents; analyze office.versions; analyze office.document_texts; analyze office.version_texts;',
  );
}
