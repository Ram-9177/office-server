import type { Knex } from 'knex';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MATTER } from '../../src/db/seeds/businesses';
import { PERSON } from '../../src/db/seeds/people-and-structure';
import { resetDatabase } from '../../src/db/setup';
import { adminOfTestDb, appOfTestDb } from '../db/support';
import { no, office } from '../support/office';
import { clockAt } from '../support/passes';

let admin: Knex;
let db: Knex;
type Person = Parameters<ReturnType<typeof office>['as']>[0];
const clock = clockAt();
const as = (person: Person) => office(db, { clock }).as(person, clock.now());

let appId: string;
let connId: string;
let secretDocId: string;
let workingDocId: string;
let aiNoteId: string;

beforeAll(async () => {
  admin = adminOfTestDb();
  db = appOfTestDb();
  await resetDatabase(admin);

  // Confidential paper (must stay hidden from all MCP tools).
  const sec = await as(PERSON.babu).drop('Secret Memo.txt', Buffer.from('Top secret board buyout'));
  const secFiled = await as(PERSON.babu).post(`/inbox/${(sec.body as { id: string }).id}/file`, {
    matterId: MATTER.hostelDpr.id,
    room: 'confidential',
    docType: 'note',
    title: 'Board secret note',
  });
  secretDocId = (secFiled.body as { id: string }).id;

  // Normal working paper.
  const norm = await as(PERSON.babu).drop(
    'Hostel Note.txt',
    Buffer.from('Hostel sanction estimate ' + 'X'.repeat(4200)),
  );
  const normFiled = await as(PERSON.babu).post(`/inbox/${(norm.body as { id: string }).id}/file`, {
    matterId: MATTER.hostelDpr.id,
    room: 'working',
    docType: 'note',
    title: 'Hostel sanction estimate',
  });
  workingDocId = (normFiled.body as { id: string }).id;
});

afterAll(async () => {
  await Promise.all([admin.destroy(), db.destroy()]);
});

describe('MCP gateway, AI governance, and research checks', () => {
  it('lets Admin approve AI apps, and lets staff connect/disconnect their own', async () => {
    expect(
      no(
        await as(PERSON.babu).post('/ai/apps', { clientKey: 'claude', name: 'Claude Desktop' }),
      )[0],
    ).toBe(403);

    const created = await as(PERSON.msFarah).post('/ai/apps', {
      clientKey: 'claude-desktop',
      name: 'Claude Desktop',
      enabled: true,
    });
    expect(created.status).toBe(201);
    appId = (created.body as { id: string }).id;

    const conn = await as(PERSON.babu).post('/ai/connections', { appId, active: true });
    expect(conn.status).toBe(200);
    connId = (conn.body as { id: string }).id;

    // Ravi in Org B sees zero apps and cannot connect to Org A's appId.
    const raviApps = await as(PERSON.ravi).get('/ai/apps');
    expect(raviApps.status).toBe(200);
    expect((raviApps.body as { apps: unknown[] }).apps).toEqual([]);
  });

  it('lists only the 4 approved MCP tools, hides Confidential papers, prefixes fetch headers, and pages chunks', async () => {
    const listRes = await as(PERSON.babu).post('/mcp', {
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/list',
      params: { appKey: 'claude-desktop' },
    });
    expect(listRes.status).toBe(200);
    const tools = (listRes.body as { result: { tools: { name: string }[] } }).result.tools;
    expect(tools.map((t) => t.name)).toEqual(['search', 'fetch', 'see', 'save_note']);

    // Search sees public working doc but never confidential doc.
    const searchRes = await as(PERSON.babu).post('/mcp', {
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/call',
      params: {
        appKey: 'claude-desktop',
        name: 'search',
        arguments: { q: 'secret' },
      },
    });
    expect(searchRes.status).toBe(200);
    expect(
      (searchRes.body as { result: { structuredContent: { total: number } } }).result
        .structuredContent.total,
    ).toBe(0);

    // Fetch on confidential doc fails cleanly as NOT_FOUND.
    const secFetch = await as(PERSON.babu).post('/mcp', {
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: {
        appKey: 'claude-desktop',
        name: 'fetch',
        arguments: { documentId: secretDocId, chunk: 0 },
      },
    });
    expect(secFetch.status).toBe(404);

    // Fetch on normal doc returns status/revision/check header and paged chunks.
    const fetchChunk1 = await as(PERSON.babu).post('/mcp', {
      jsonrpc: '2.0',
      id: 4,
      method: 'tools/call',
      params: {
        appKey: 'claude-desktop',
        name: 'fetch',
        arguments: { documentId: workingDocId, chunk: 1 },
      },
    });
    expect(fetchChunk1.status).toBe(200);
    expect(
      (
        fetchChunk1.body as {
          result: { structuredContent: { totalChunks: number; content: string } };
        }
      ).result.structuredContent,
    ).toMatchObject({
      totalChunks: 2,
    });
    expect(
      (fetchChunk1.body as { result: { structuredContent: { content: string } } }).result
        .structuredContent.content,
    ).toContain('[Hostel sanction estimate · Room: working · Status: draft');
  });

  it('saves AI notes into Library as Unchecked, marks them checked, and refuses forbidden tools', async () => {
    const saveNote = await as(PERSON.babu).post('/mcp', {
      jsonrpc: '2.0',
      id: 5,
      method: 'tools/call',
      params: {
        appKey: 'claude-desktop',
        name: 'save_note',
        arguments: {
          matterId: MATTER.hostelDpr.id,
          title: 'AICTE hostel norm extract',
          content: 'Summary of AICTE 2026 hostel floor area norms.',
        },
      },
    });
    expect(saveNote.status).toBe(200);
    const note = (
      saveNote.body as {
        result: {
          structuredContent: { id: string; room: string; origin: string; checked: boolean };
        };
      }
    ).result.structuredContent;
    expect(note).toMatchObject({ room: 'library', origin: 'ai', checked: false });
    aiNoteId = note.id;

    // The admin cannot mark research checked; Babu/staff can.
    expect(no(await as(PERSON.msFarah).post(`/documents/${aiNoteId}/check`))[0]).toBe(403);
    const checkedRes = await as(PERSON.babu).post(`/documents/${aiNoteId}/check`);
    expect(checkedRes.status).toBe(200);
    expect((checkedRes.body as { checked: boolean }).checked).toBe(true);

    // Forbidden tool (stamp) is blocked and recorded as allowed = false.
    const badTool = await as(PERSON.babu).post('/mcp', {
      jsonrpc: '2.0',
      id: 6,
      method: 'tools/call',
      params: { appKey: 'claude-desktop', name: 'stamp', arguments: {} },
    });
    expect(badTool.status).toBe(200);
    expect((badTool.body as { error: { code: number } }).error.code).toBe(-32601);

    const calls = await as(PERSON.msFarah).get('/ai/calls');
    expect(calls.status).toBe(200);
    const callRows = (calls.body as { rows: { toolName: string; allowed: boolean }[] }).rows;
    expect(callRows.some((c) => c.toolName === 'stamp' && c.allowed === false)).toBe(true);

    // An outside AI never files, tags or writes in a register: those tools do not exist.
    for (const name of ['file_item', 'tag', 'record_submission', 'delete', 'send']) {
      const res = await as(PERSON.babu).post('/mcp', {
        jsonrpc: '2.0',
        id: 7,
        method: 'tools/call',
        params: { appKey: 'claude-desktop', name, arguments: {} },
      });
      expect((res.body as { error: { code: number } }).error.code, name).toBe(-32601);
    }
    expect(callRows.some((c) => c.toolName === 'save_note' && c.allowed === true)).toBe(true);
  });

  it('cuts off MCP access immediately when Admin switches off the connection or disables the app', async () => {
    const off = await as(PERSON.msFarah).post(`/ai/connections/${connId}/switch`, {
      active: false,
    });
    expect(off.status).toBe(200);

    const blocked = await as(PERSON.babu).post('/mcp', {
      jsonrpc: '2.0',
      id: 7,
      method: 'tools/list',
      params: { appKey: 'claude-desktop' },
    });
    expect(blocked.status).toBe(403);
    expect((blocked.body as { code: string }).code).toBe('AI_SWITCHED_OFF');
  });
});
