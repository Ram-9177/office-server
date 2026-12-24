import { createHash, randomUUID } from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Secret } from '../../src/secret';
import { fingerprintOf, VaultError, type Vault } from '../../src/vault';
import { microsoftGraphVaults } from '../../src/vault/graph';

interface StoredVersion {
  id: string;
  bytes: Buffer;
  savedAt: string;
}

interface StoredNode {
  id: string;
  path: string; // e.g. "offices/org/campus/inbox/letter.txt"
  isFolder: boolean;
  versions: StoredVersion[];
  webUrl: string;
}

interface ChangeEvent {
  seq: number;
  kind: 'saved' | 'removed';
  path: string;
  itemId: string;
}

/**
 * In-memory HTTP stand-in of Microsoft Entra OAuth2 + Microsoft Graph Drive v1.0 endpoints
 * used to verify `microsoftGraphVaults` end-to-end over real HTTP calls.
 */
function startMockGraphServer() {
  const nodesByPath = new Map<string, StoredNode>(); // keyed lowercase path
  const nodesById = new Map<string, StoredNode>();
  const uploadSessions = new Map<string, { path: string; chunks: Buffer[] }>();
  const copyJobs = new Map<string, { status: string; resourceId: string }>();
  const changeLog: ChangeEvent[] = [];
  let seq = 0;

  const keyFor = (p: string) => p.replace(/^\/+|\/+$/g, '').toLowerCase();
  const parentPathOf = (p: string) => {
    const clean = p.replace(/^\/+|\/+$/g, '');
    const idx = clean.lastIndexOf('/');
    return idx === -1 ? '' : clean.slice(0, idx);
  };
  const baseNameOf = (p: string) => {
    const clean = p.replace(/^\/+|\/+$/g, '');
    const idx = clean.lastIndexOf('/');
    return idx === -1 ? clean : clean.slice(idx + 1);
  };

  function toGraphJson(node: StoredNode) {
    const latest = node.versions.at(-1);
    const parentPath = parentPathOf(node.path);
    const bytes = latest?.bytes ?? Buffer.alloc(0);
    return {
      id: node.id,
      name: baseNameOf(node.path),
      size: bytes.length,
      webUrl: node.webUrl,
      lastModifiedDateTime: latest?.savedAt ?? new Date().toISOString(),
      createdDateTime: node.versions[0]?.savedAt ?? new Date().toISOString(),
      ...(node.isFolder
        ? { folder: {} }
        : { file: { hashes: { sha256Hash: createHash('sha256').update(bytes).digest('hex') } } }),
      parentReference: {
        id: nodesByPath.get(keyFor(parentPath))?.id ?? 'root',
        path: parentPath === '' ? '/drives/drive-1/root:' : `/drives/drive-1/root:/${parentPath}`,
      },
    };
  }

  function ensureFolderSync(folderPath: string) {
    const clean = folderPath.replace(/^\/+|\/+$/g, '');
    if (clean === '') return;
    const parts = clean.split('/');
    let cur = '';
    for (const part of parts) {
      cur = cur === '' ? part : `${cur}/${part}`;
      const existing = nodesByPath.get(keyFor(cur));
      if (existing === undefined) {
        const id = randomUUID();
        const folder: StoredNode = {
          id,
          path: cur,
          isFolder: true,
          versions: [],
          webUrl: `https://sharepoint.example.com/${encodeURI(cur)}`,
        };
        nodesByPath.set(keyFor(cur), folder);
        nodesById.set(id, folder);
      }
    }
  }

  function putFileSync(filePath: string, bytes: Buffer): StoredNode {
    const k = keyFor(filePath);
    const existing = nodesByPath.get(k);
    const nowIso = new Date().toISOString();
    if (existing !== undefined) {
      const nextVer = `${existing.versions.length + 1}.0`;
      existing.versions.push({ id: nextVer, bytes, savedAt: nowIso });
      existing.path = filePath;
      seq += 1;
      changeLog.push({ seq, kind: 'saved', path: existing.path, itemId: existing.id });
      return existing;
    }
    ensureFolderSync(parentPathOf(filePath));
    const id = randomUUID();
    const created: StoredNode = {
      id,
      path: filePath,
      isFolder: false,
      versions: [{ id: '1.0', bytes, savedAt: nowIso }],
      webUrl: `https://sharepoint.example.com/_layouts/Doc.aspx?sourcedoc=${id}`,
    };
    nodesByPath.set(k, created);
    nodesById.set(id, created);
    seq += 1;
    changeLog.push({ seq, kind: 'saved', path: created.path, itemId: created.id });
    return created;
  }

  const readBody = (req: http.IncomingMessage): Promise<Buffer> =>
    new Promise((resolve, reject) => {
      const parts: Buffer[] = [];
      req.on('data', (chunk: Buffer) => parts.push(chunk));
      req.on('end', () => resolve(Buffer.concat(parts)));
      req.on('error', reject);
    });

  const sendJson = (res: http.ServerResponse, status: number, body: unknown) => {
    res.statusCode = status;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify(body));
  };

  let tokenCount = 0;
  // 23 Dec review: Microsoft answers a big folder in pages, and sometimes says "slow down".
  const knobs = { deltaPage: 1000, throttle: 0 };

  const server = http.createServer((req, res) => {
    void (async () => {
      const parsed = new URL(req.url ?? '/', 'http://127.0.0.1');
      const pathname = parsed.pathname;

      if (req.method === 'POST' && pathname.endsWith('/oauth2/v2.0/token')) {
        tokenCount += 1;
        sendJson(res, 200, {
          access_token: `mock-token-${tokenCount}`,
          expires_in: 3600,
        });
        return;
      }

      // Batch 37: the drive itself, with its quota.
      if (req.method === 'GET' && pathname === '/drives/drive-1') {
        sendJson(res, 200, {
          id: 'drive-1',
          quota: { used: 322_122_547_200, total: 1_099_511_627_776, state: 'normal' },
        });
        return;
      }
      if (knobs.throttle > 0 && pathname.startsWith('/drives/')) {
        knobs.throttle -= 1;
        res.writeHead(429, { 'Content-Type': 'application/json', 'Retry-After': '0' });
        res.end(JSON.stringify({ error: { code: 'activityLimitReached' } }));
        return;
      }
      const authHeader = req.headers.authorization ?? '';
      if (!pathname.startsWith('/upload/') && !pathname.startsWith('/monitor/')) {
        if (!authHeader.startsWith('Bearer mock-token-')) {
          sendJson(res, 401, { error: 'Unauthorized' });
          return;
        }
      }

      if (req.method === 'PUT' && pathname.startsWith('/upload/')) {
        const sid = pathname.slice('/upload/'.length);
        const sess = uploadSessions.get(sid);
        if (sess === undefined) {
          sendJson(res, 404, { error: 'Upload session not found' });
          return;
        }
        const chunk = await readBody(req);
        sess.chunks.push(chunk);
        const range = req.headers['content-range'] ?? '';
        const match = /^bytes \d+-(\d+)\/(\d+)$/.exec(String(range));
        const done = match === null || Number(match[1]) + 1 >= Number(match[2]);
        if (!done) {
          sendJson(res, 202, { nextExpectedRanges: [] });
          return;
        }
        const full = Buffer.concat(sess.chunks);
        uploadSessions.delete(sid);
        const created = putFileSync(sess.path, full);
        sendJson(res, 201, toGraphJson(created));
        return;
      }

      if (req.method === 'GET' && pathname.startsWith('/monitor/')) {
        const jid = pathname.slice('/monitor/'.length);
        const job = copyJobs.get(jid);
        if (job === undefined) {
          sendJson(res, 404, { error: 'Job not found' });
          return;
        }
        sendJson(res, 200, job);
        return;
      }

      // Drive endpoints under /drives/{driveId}/...
      const driveMatch = /^\/drives\/[^/]+(.*)$/.exec(pathname);
      if (driveMatch === null) {
        sendJson(res, 404, { error: 'Unknown route' });
        return;
      }
      const sub = driveMatch[1] ?? '';

      // Path-based root:/...:/action or root:/...
      const rootPathMatch =
        /^\/root:\/(.+?)(?::\/(content|createUploadSession|children|delta))?$/.exec(sub);
      if (rootPathMatch !== null) {
        const targetPath = decodeURIComponent(rootPathMatch[1]!);
        const action = rootPathMatch[2];
        const k = keyFor(targetPath);

        if (req.method === 'PUT' && action === 'content') {
          const bytes = await readBody(req);
          const item = putFileSync(targetPath, bytes);
          sendJson(res, 201, toGraphJson(item));
          return;
        }
        if (req.method === 'POST' && action === 'createUploadSession') {
          const sid = randomUUID();
          uploadSessions.set(sid, { path: targetPath, chunks: [] });
          const addr = server.address() as AddressInfo;
          sendJson(res, 200, { uploadUrl: `http://127.0.0.1:${addr.port}/upload/${sid}` });
          return;
        }
        if (req.method === 'POST' && action === 'children') {
          const body = JSON.parse((await readBody(req)).toString('utf8')) as { name: string };
          const childPath = `${targetPath}/${body.name}`;
          if (nodesByPath.has(keyFor(childPath))) {
            sendJson(res, 409, { error: 'Exists' });
            return;
          }
          ensureFolderSync(childPath);
          const node = nodesByPath.get(keyFor(childPath))!;
          sendJson(res, 201, toGraphJson(node));
          return;
        }
        if (req.method === 'GET' && action === 'delta') {
          const tokenRaw = parsed.searchParams.get('token');
          if (tokenRaw !== null && (!/^\d+$/.test(tokenRaw) || Number(tokenRaw) > seq)) {
            sendJson(res, 410, { error: 'Resync required' });
            return;
          }
          const since = tokenRaw === null ? 0 : Number(tokenRaw);
          const latestByItem = new Map<string, ChangeEvent>();
          for (const ev of changeLog) {
            if (ev.seq > since && keyFor(ev.path).startsWith(`${k}/`)) {
              latestByItem.set(ev.itemId, ev);
            }
          }
          const items: unknown[] = [];
          for (const ev of latestByItem.values()) {
            if (ev.kind === 'removed') {
              items.push({
                id: ev.itemId,
                name: baseNameOf(ev.path),
                deleted: { state: 'deleted' },
              });
            } else {
              const node = nodesById.get(ev.itemId);
              if (node !== undefined) items.push(toGraphJson(node));
            }
          }
          const skip = Number(parsed.searchParams.get('skip') ?? '0');
          const page = items.slice(skip, skip + knobs.deltaPage);
          if (skip + knobs.deltaPage < items.length) {
            const next = new URLSearchParams();
            if (tokenRaw !== null) next.set('token', tokenRaw);
            next.set('skip', String(skip + knobs.deltaPage));
            sendJson(res, 200, {
              value: page,
              '@odata.nextLink': `http://${req.headers.host}${parsed.pathname}?${next.toString()}`,
            });
            return;
          }
          sendJson(res, 200, {
            value: page,
            '@odata.deltaLink': `http://127.0.0.1/delta?token=${seq}`,
          });
          return;
        }
        if (req.method === 'GET' && action === undefined) {
          const existing = nodesByPath.get(k);
          if (existing === undefined) {
            sendJson(res, 404, { error: 'Not found' });
            return;
          }
          sendJson(res, 200, toGraphJson(existing));
          return;
        }
      }

      if (req.method === 'POST' && sub === '/root/children') {
        const body = JSON.parse((await readBody(req)).toString('utf8')) as { name: string };
        ensureFolderSync(body.name);
        const node = nodesByPath.get(keyFor(body.name))!;
        sendJson(res, 201, toGraphJson(node));
        return;
      }

      // Item-id endpoints: /items/{id}...
      const itemMatch =
        /^\/items\/([^/]+)(?:\/(content|versions|copy))?(?:\/([^/]+)\/content)?$/.exec(sub);
      if (itemMatch !== null) {
        const id = decodeURIComponent(itemMatch[1]!);
        const op = itemMatch[2];
        const verId = itemMatch[3];
        const node = nodesById.get(id);

        if (req.method === 'DELETE' && op === undefined) {
          if (node === undefined) {
            sendJson(res, 404, { error: 'Not found' });
            return;
          }
          nodesByPath.delete(keyFor(node.path));
          nodesById.delete(node.id);
          seq += 1;
          changeLog.push({ seq, kind: 'removed', path: node.path, itemId: node.id });
          res.statusCode = 204;
          res.end();
          return;
        }

        if (node === undefined) {
          sendJson(res, 404, { error: 'Not found' });
          return;
        }

        if (req.method === 'GET' && op === undefined) {
          sendJson(res, 200, toGraphJson(node));
          return;
        }
        if (req.method === 'GET' && op === 'content') {
          const bytes = node.versions.at(-1)?.bytes ?? Buffer.alloc(0);
          res.statusCode = 200;
          res.end(bytes);
          return;
        }
        if (req.method === 'GET' && op === 'versions' && verId === undefined) {
          // Graph returns newest first.
          sendJson(res, 200, {
            value: [...node.versions].reverse().map((v) => ({
              id: v.id,
              size: v.bytes.length,
              lastModifiedDateTime: v.savedAt,
            })),
          });
          return;
        }
        if (req.method === 'GET' && op === 'versions' && verId !== undefined) {
          const foundVer = node.versions.find((v) => v.id === verId);
          if (foundVer === undefined) {
            sendJson(res, 404, { error: 'Version not found' });
            return;
          }
          res.statusCode = 200;
          res.end(foundVer.bytes);
          return;
        }
        if (req.method === 'PUT' && op === 'content') {
          const bytes = await readBody(req);
          const updated = putFileSync(node.path, bytes);
          sendJson(res, 200, toGraphJson(updated));
          return;
        }
        if (req.method === 'POST' && op === 'copy') {
          const body = JSON.parse((await readBody(req)).toString('utf8')) as {
            name: string;
            parentReference: { id: string };
          };
          const parent = nodesById.get(body.parentReference.id);
          if (parent === undefined) {
            sendJson(res, 404, { error: 'Target folder missing' });
            return;
          }
          const destPath = `${parent.path}/${body.name}`;
          const newId = randomUUID();
          const copied: StoredNode = {
            id: newId,
            path: destPath,
            isFolder: false,
            versions: node.versions.map((v) => ({ ...v, bytes: Buffer.from(v.bytes) })),
            webUrl: `https://sharepoint.example.com/_layouts/Doc.aspx?sourcedoc=${newId}`,
          };
          nodesByPath.set(keyFor(destPath), copied);
          nodesById.set(newId, copied);
          seq += 1;
          changeLog.push({ seq, kind: 'saved', path: copied.path, itemId: copied.id });
          const jid = randomUUID();
          copyJobs.set(jid, { status: 'completed', resourceId: newId });
          const addr = server.address() as AddressInfo;
          res.statusCode = 202;
          res.setHeader('Location', `http://127.0.0.1:${addr.port}/monitor/${jid}`);
          res.end();
          return;
        }
        if (req.method === 'PATCH' && op === undefined) {
          const body = JSON.parse((await readBody(req)).toString('utf8')) as {
            name: string;
            parentReference: { id: string };
          };
          const parent = nodesById.get(body.parentReference.id);
          if (parent === undefined) {
            sendJson(res, 404, { error: 'Target folder missing' });
            return;
          }
          const nextPath = `${parent.path}/${body.name}`;
          const clash = nodesByPath.get(keyFor(nextPath));
          if (clash !== undefined && clash.id !== node.id) {
            sendJson(res, 409, { error: 'Name taken' });
            return;
          }
          nodesByPath.delete(keyFor(node.path));
          node.path = nextPath;
          nodesByPath.set(keyFor(nextPath), node);
          sendJson(res, 200, toGraphJson(node));
          return;
        }
      }

      sendJson(res, 404, { error: 'Unhandled route' });
    })();
  });

  return { server, getTokenCount: () => tokenCount, knobs };
}

const SITE = {
  orgId: '0a000000-0000-4000-8000-000000000001',
  campusId: '0a100000-0000-4000-8000-000000000001',
};
const OTHER = { ...SITE, campusId: '0a100000-0000-4000-8000-000000000002' };
const AT = new Date('2026-11-11T08:50:00+05:30');
const LATER = new Date('2026-11-11T09:20:00+05:30');
const bytes = (text: string) => Buffer.from(text);

let server: http.Server;
let baseUrl: string;
let getTokenCount: () => number;
let knobs: { deltaPage: number; throttle: number };
let vaults: ReturnType<typeof microsoftGraphVaults>;
const vault = (): Vault => vaults.of(SITE);

const code = async (act: () => Promise<unknown>): Promise<string> => {
  try {
    await act();
    return 'done';
  } catch (err) {
    return err instanceof VaultError ? err.code : `not a vault error: ${String(err)}`;
  }
};

beforeAll(async () => {
  const mock = startMockGraphServer();
  server = mock.server;
  getTokenCount = mock.getTokenCount;
  knobs = mock.knobs;
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as AddressInfo;
  baseUrl = `http://127.0.0.1:${addr.port}`;
  vaults = microsoftGraphVaults({
    tenantId: 'tenant-1',
    clientId: 'client-1',
    clientSecret: new Secret('secret-1'),
    driveId: 'drive-1',
    graphBaseUrl: baseUrl,
    authBaseUrl: baseUrl,
  });
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

describe('Microsoft Graph Drive vault contract', () => {
  it('puts files (small and >4MB upload session), reads byte-for-byte, stats, finds case-insensitively, and caches OAuth tokens', async () => {
    const put = await vault().put(
      { room: 'inbox', folder: '', name: 'letter.txt' },
      bytes('Dear Sir'),
      AT,
    );
    expect(put).toMatchObject({
      room: 'inbox',
      folder: '',
      name: 'letter.txt',
      size: 8,
      fingerprint: fingerprintOf(bytes('Dear Sir')),
    });
    expect((await vault().read(put.itemId)).toString()).toBe('Dear Sir');
    expect(await vault().stat(put.itemId)).toEqual(put);
    expect(await vault().find({ room: 'inbox', folder: '', name: 'LETTER.TXT' })).toEqual(put);
    expect(await vault().editLink(put.itemId)).toContain('Doc.aspx');

    // Enforces duplicate name conflict and allows other folders/rooms.
    expect(
      await code(() =>
        vault().put({ room: 'inbox', folder: '', name: 'LETTER.TXT' }, bytes('x'), AT),
      ),
    ).toBe('NAME_TAKEN');

    // Large file > 4MB exercises createUploadSession chunked PUTs.
    const big = Buffer.alloc(4 * 1024 * 1024 + 512, 0x41);
    const bigPut = await vault().put(
      { room: 'working', folder: 'SRU/Big', name: 'bundle.bin' },
      big,
      AT,
    );
    expect(bigPut.size).toBe(big.length);
    expect((await vault().read(bigPut.itemId)).equals(big)).toBe(true);

    // OAuth token was cached across all calls.
    expect(getTokenCount()).toBe(1);
  });

  it('saves versions, reads historical versions, copies with and without history, renames, removes, and isolates campuses', async () => {
    const draft = await vault().put(
      { room: 'inbox', folder: '', name: 'note.txt' },
      bytes('first'),
      AT,
    );
    const saved = await vault().save(draft.itemId, bytes('second'), LATER);
    expect(saved.size).toBe(6);

    const vers = await vault().versions(draft.itemId);
    expect(vers).toHaveLength(2);
    expect((await vault().read(draft.itemId, vers[0]!.versionId)).toString()).toBe('first');
    expect((await vault().read(draft.itemId)).toString()).toBe('second');

    // Copy withHistory: true preserves both versions.
    const filed = await vault().copy(
      draft.itemId,
      { room: 'working', folder: 'CO/General', name: 'Note.txt' },
      { withHistory: true },
      LATER,
    );
    expect(await vault().versions(filed.itemId)).toHaveLength(2);

    // Copy withHistory: false freezes a single-version stamped copy.
    const frozen = await vault().copy(
      filed.itemId,
      { room: 'records', folder: 'CO', name: 'CO_Note_Rev01.txt' },
      { withHistory: false },
      LATER,
    );
    expect(await vault().versions(frozen.itemId)).toHaveLength(1);

    // Rename refuses duplicate and permits case-only rename.
    await vault().put({ room: 'library', folder: '', name: 'other.txt' }, bytes('other'), AT);
    const libFile = await vault().put(
      { room: 'library', folder: '', name: 'old.txt' },
      bytes('lib'),
      AT,
    );
    expect(
      await code(() => vault().rename(libFile.itemId, { folder: '', name: 'OTHER.txt' })),
    ).toBe('NAME_TAKEN');
    const renamed = await vault().rename(libFile.itemId, { folder: 'Research', name: 'Final.txt' });
    expect(renamed).toMatchObject({ room: 'library', folder: 'Research', name: 'Final.txt' });

    // Remove and NOT_FOUND checks.
    await vault().remove(draft.itemId);
    expect(await vault().stat(draft.itemId)).toBeUndefined();
    expect(await code(() => vault().read('missing-id'))).toBe('NOT_FOUND');

    // Cross-campus isolation and path-traversal refusal.
    expect(await vaults.of(OTHER).stat(filed.itemId)).toBeUndefined();
    expect(await code(() => vaults.of(OTHER).read(filed.itemId))).toBe('NOT_FOUND');
    expect(() => vaults.of({ orgId: '../..', campusId: SITE.campusId })).toThrow(VaultError);
  });

  it('tracks delta changes with cursor and resets cleanly on bad/expired cursor', async () => {
    const start = await vault().changes('inbox', null);
    const created = await vault().put(
      { room: 'inbox', folder: '', name: 'delta-test.txt' },
      bytes('delta'),
      AT,
    );
    const afterPut = await vault().changes('inbox', start.cursor);
    expect(afterPut.changes.some((c) => c.itemId === created.itemId && c.kind === 'saved')).toBe(
      true,
    );

    await vault().remove(created.itemId);
    const afterRemove = await vault().changes('inbox', afterPut.cursor);
    expect(afterRemove.changes).toEqual([{ itemId: created.itemId, kind: 'removed' }]);

    // Expired/bad cursor (410 Gone) triggers clean reset scan.
    const recovered = await vault().changes('inbox', '999999');
    expect(recovered.cursor).not.toBe('999999');
  });

  // 23 Dec review: an old-files folder of 500 GB comes back in pages of 200. Only the first page was
  // ever read, and the walk started again from the top every minute.
  it('reads a big folder page after page, and the next look starts where the last one stopped', async () => {
    const start = await vault().changes('legacy', null);
    const names = ['a', 'b', 'c', 'd', 'e'].map((n) => `page-${n}.txt`);
    for (const name of names) {
      await vault().put({ room: 'legacy', folder: 'SRU/2015', name }, bytes(name), AT);
    }
    knobs.deltaPage = 2;
    try {
      const seen = new Set<string>();
      let cursor = start.cursor;
      for (let look = 0; look < 6; look += 1) {
        const got = await vault().changes('legacy', cursor);
        for (const change of got.changes) if (change.file) seen.add(change.file.name);
        cursor = got.cursor;
      }
      expect([...seen].sort()).toEqual(names);
      const after = await vault().changes('legacy', cursor);
      expect(after.changes).toEqual([]);
    } finally {
      knobs.deltaPage = 1000;
    }
  });

  it('waits and tries again when Microsoft says "slow down", instead of failing', async () => {
    knobs.throttle = 2;
    const put = await vault().put(
      { room: 'inbox', folder: '', name: 'slow-down.txt' },
      bytes('patience'),
      AT,
    );
    expect(put.name).toBe('slow-down.txt');
    expect(knobs.throttle).toBe(0);
  });

  it('says how full the OneDrive is, from the quota Microsoft keeps on the drive (Batch 37)', async () => {
    expect(await vault().space?.()).toEqual({
      usedBytes: 322_122_547_200,
      totalBytes: 1_099_511_627_776,
    });
  });
});
