import { createMicrosoftTokenProvider, externalApiHeaders, type FetchLike } from '../auth/external';
import type { MicrosoftVaultSettings } from '../config';
import {
  fingerprintOf,
  safeName,
  VaultError,
  type Room,
  type Site,
  type Vault,
  type VaultChange,
  type VaultFile,
  type Vaults,
  type VaultVersion,
  type Where,
} from './index';

const ID_PATTERN = /^[A-Za-z0-9-]+$/;
const SIMPLE_UPLOAD_LIMIT = 4 * 1024 * 1024;
const LOCATION_HEADER = 'location';

interface GraphDriveItem {
  id: string;
  name: string;
  size?: number;
  webUrl?: string;
  lastModifiedDateTime?: string;
  createdDateTime?: string;
  lastModifiedBy?: GraphIdentitySet;
  deleted?: { state?: string };
  file?: {
    hashes?: { sha256Hash?: string };
  };
  parentReference?: {
    id?: string;
    path?: string;
  };
}

interface GraphVersionItem {
  id: string;
  size?: number;
  lastModifiedDateTime?: string;
  lastModifiedBy?: GraphIdentitySet;
}

/** Who Microsoft says saved an item: a person's display name and, for a work account, its mail. */
interface GraphIdentitySet {
  user?: { displayName?: string; email?: string };
}

/** Adds `savedBy` only when Microsoft named someone (strict optional properties). */
function withSavedBy(set: GraphIdentitySet | undefined): Pick<VaultVersion, 'savedBy'> {
  const savedBy = savedByOf(set);
  return savedBy === undefined ? {} : { savedBy };
}

/** The account that saved a version, as the vault reports it, or nothing when Microsoft says nothing. */
function savedByOf(set: GraphIdentitySet | undefined): VaultVersion['savedBy'] {
  const user = set?.user;
  if (user === undefined || (user.displayName === undefined && user.email === undefined))
    return undefined;
  return { name: user.displayName ?? null, email: user.email ?? null };
}

function siteKey(site: Site): string {
  if (!ID_PATTERN.test(site.orgId) || !ID_PATTERN.test(site.campusId)) {
    throw new VaultError(
      'BAD_NAME',
      'A site needs clean orgId and campusId identifiers before accessing Microsoft 365.',
    );
  }
  return `offices/${site.orgId}/${site.campusId}`;
}

function cleanFolder(folder: string): string {
  return folder
    .split('/')
    .map((p) => p.trim())
    .filter((p) => p !== '')
    .map((p) => safeName(p))
    .join('/');
}

function fullPathOf(prefix: string, where: Where): string {
  const folder = cleanFolder(where.folder);
  const name = safeName(where.name);
  return folder === ''
    ? `${prefix}/${where.room}/${name}`
    : `${prefix}/${where.room}/${folder}/${name}`;
}

function encodeGraphPath(path: string): string {
  return path
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/');
}

function whereFromParentPath(prefix: string, item: GraphDriveItem): Where | undefined {
  const rawParent = item.parentReference?.path ?? '';
  // Graph parentReference.path looks like "/drives/{driveId}/root:/offices/{org}/{campus}/{room}/{folder}"
  const marker = 'root:/';
  const idx = rawParent.indexOf(marker);
  const relParent = idx === -1 ? '' : rawParent.slice(idx + marker.length);
  if (!relParent.startsWith(`${prefix}/`)) return undefined;
  const insideSite = relParent.slice(prefix.length + 1);
  const parts = insideSite.split('/').filter((s) => s !== '');
  const room = parts[0] as Room | undefined;
  if (room === undefined) return undefined;
  return {
    room,
    folder: parts.slice(1).join('/'),
    name: item.name,
  };
}

/**
 * Microsoft Graph Drive vault: stores all files in the configured SharePoint/OneDrive document library,
 * partitioned cleanly under `offices/{orgId}/{campusId}/{room}/...`.
 */
export function microsoftGraphVaults(
  settings: MicrosoftVaultSettings,
  fetchFn: FetchLike = fetch,
): Vaults {
  const baseUrl = settings.graphBaseUrl.replace(/\/+$/, '');
  const driveBase = `${baseUrl}/drives/${encodeURIComponent(settings.driveId)}`;
  const graphOrigin = new URL(baseUrl).origin;
  const getToken = createMicrosoftTokenProvider(
    {
      tenantId: settings.tenantId,
      clientId: settings.clientId,
      clientSecret: settings.clientSecret,
      authBaseUrl: settings.authBaseUrl,
    },
    fetchFn,
  );

  async function graphRequest(
    url: string,
    init: { method?: string; headers?: Record<string, string>; body?: string | Uint8Array } = {},
  ): Promise<Response> {
    // Microsoft says "slow down" (429) or "busy" (503) with the seconds to wait: wait, then try again,
    // a few times at most, never in a loop (23 Dec review: at 500 GB this happens).
    for (let tries = 1; ; tries += 1) {
      const token = await getToken();
      const res = await fetchFn(url, {
        ...init,
        headers: externalApiHeaders(token, init.headers ?? {}),
      });
      if ((res.status !== 429 && res.status !== 503) || tries >= MOST_TRIES) return res;
      const asked = Number(res.headers.get(RETRY_AFTER));
      const seconds = Number.isFinite(asked) && asked >= 0 ? Math.min(asked, LONGEST_WAIT_S) : 5;
      await new Promise((done) => setTimeout(done, seconds * 1000));
    }
  }

  async function graphJson<T>(
    url: string,
    init: { method?: string; headers?: Record<string, string>; body?: string | Uint8Array } = {},
  ): Promise<T> {
    const res = await graphRequest(url, init);
    if (!res.ok) {
      if (res.status === 404) {
        throw new VaultError('NOT_FOUND', 'That file is not in Microsoft 365.');
      }
      if (res.status === 409) {
        throw new VaultError(
          'NAME_TAKEN',
          'Another file with that name is already in that folder.',
        );
      }
      throw new Error(`Microsoft Graph returned status ${res.status}.`);
    }
    return (await res.json()) as T;
  }

  async function itemBytes(itemId: string, versionId?: string): Promise<Buffer> {
    const endpoint =
      versionId === undefined
        ? `${driveBase}/items/${encodeURIComponent(itemId)}/content`
        : `${driveBase}/items/${encodeURIComponent(itemId)}/versions/${encodeURIComponent(versionId)}/content`;
    const res = await graphRequest(endpoint);
    if (res.status === 404) {
      throw new VaultError('NOT_FOUND', 'That file is not in Microsoft 365.');
    }
    if (!res.ok) {
      throw new Error(`Microsoft Graph download returned status ${res.status}.`);
    }
    return Buffer.from(await res.arrayBuffer());
  }

  async function toVaultFile(
    prefix: string,
    item: GraphDriveItem,
    knownBytes?: Buffer,
  ): Promise<VaultFile> {
    const parsedWhere = whereFromParentPath(prefix, item);
    if (parsedWhere === undefined) {
      throw new VaultError('NOT_FOUND', 'That file does not belong to this office.');
    }
    const verList = await listVersionsRaw(item.id);
    const latestVer = verList.at(-1);
    const rawHash = item.file?.hashes?.sha256Hash;
    const fingerprint =
      knownBytes !== undefined
        ? fingerprintOf(knownBytes)
        : rawHash !== undefined && rawHash !== ''
          ? rawHash.toLowerCase()
          : fingerprintOf(await itemBytes(item.id));
    return {
      itemId: item.id,
      versionId: latestVer?.id ?? '1.0',
      room: parsedWhere.room,
      folder: parsedWhere.folder,
      name: item.name,
      size: item.size ?? knownBytes?.length ?? 0,
      fingerprint,
      savedAt: new Date(item.lastModifiedDateTime ?? item.createdDateTime ?? Date.now()),
      ...withSavedBy(item.lastModifiedBy),
    };
  }

  async function listVersionsRaw(itemId: string): Promise<GraphVersionItem[]> {
    const res = await graphRequest(`${driveBase}/items/${encodeURIComponent(itemId)}/versions`);
    if (res.status === 404) {
      throw new VaultError('NOT_FOUND', 'That file is not in Microsoft 365.');
    }
    if (!res.ok) {
      throw new Error(`Microsoft Graph versions returned status ${res.status}.`);
    }
    const data = (await res.json()) as { value?: GraphVersionItem[] };
    const items = [...(data.value ?? [])];
    // Graph returns newest first; return oldest first to match Vault contract.
    return items.reverse();
  }

  async function statRaw(prefix: string, itemId: string): Promise<GraphDriveItem | undefined> {
    const res = await graphRequest(`${driveBase}/items/${encodeURIComponent(itemId)}`);
    if (res.status === 404) return undefined;
    if (!res.ok) throw new Error(`Microsoft Graph stat returned status ${res.status}.`);
    const item = (await res.json()) as GraphDriveItem;
    if (whereFromParentPath(prefix, item) === undefined) return undefined;
    return item;
  }

  async function uploadToPath(fullPath: string, bytes: Buffer): Promise<GraphDriveItem> {
    const encoded = encodeGraphPath(fullPath);
    if (bytes.length <= SIMPLE_UPLOAD_LIMIT) {
      return graphJson<GraphDriveItem>(`${driveBase}/root:/${encoded}:/content`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/octet-stream' },
        body: new Uint8Array(bytes),
      });
    }
    const session = await graphJson<{ uploadUrl: string }>(
      `${driveBase}/root:/${encoded}:/createUploadSession`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ item: { '@microsoft.graph.conflictBehavior': 'replace' } }),
      },
    );
    const chunkSize = SIMPLE_UPLOAD_LIMIT;
    let uploaded: GraphDriveItem | undefined;
    for (let start = 0; start < bytes.length; start += chunkSize) {
      const end = Math.min(bytes.length, start + chunkSize);
      const chunk = bytes.subarray(start, end);
      const res = await fetchFn(session.uploadUrl, {
        method: 'PUT',
        headers: {
          'Content-Length': String(chunk.length),
          'Content-Range': `bytes ${start}-${end - 1}/${bytes.length}`,
        },
        body: new Uint8Array(chunk),
      });
      if (!res.ok) {
        throw new Error(`Microsoft Graph upload session failed at byte ${start}: ${res.status}.`);
      }
      if (res.status === 200 || res.status === 201) {
        uploaded = (await res.json()) as GraphDriveItem;
      }
    }
    if (uploaded === undefined) {
      throw new Error('Upload session finished without returning the drive item.');
    }
    return uploaded;
  }

  async function ensureParentFolder(fullFolderPath: string): Promise<GraphDriveItem> {
    const existingRes = await graphRequest(`${driveBase}/root:/${encodeGraphPath(fullFolderPath)}`);
    if (existingRes.ok) {
      return (await existingRes.json()) as GraphDriveItem;
    }
    const parts = fullFolderPath.split('/').filter((p) => p !== '');
    let currentPath = '';
    let currentItem: GraphDriveItem | undefined;
    for (const part of parts) {
      const nextPath = currentPath === '' ? part : `${currentPath}/${part}`;
      const probe = await graphRequest(`${driveBase}/root:/${encodeGraphPath(nextPath)}`);
      if (probe.ok) {
        currentItem = (await probe.json()) as GraphDriveItem;
      } else {
        const parentEndpoint =
          currentPath === ''
            ? `${driveBase}/root/children`
            : `${driveBase}/root:/${encodeGraphPath(currentPath)}:/children`;
        currentItem = await graphJson<GraphDriveItem>(parentEndpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name: part,
            folder: {},
            '@microsoft.graph.conflictBehavior': 'fail',
          }),
        });
      }
      currentPath = nextPath;
    }
    if (currentItem === undefined) {
      throw new Error('Failed to resolve folder in Microsoft Graph.');
    }
    return currentItem;
  }

  function folderPathForWhere(prefix: string, room: Room, folder: string): string {
    const cleaned = cleanFolder(folder);
    return cleaned === '' ? `${prefix}/${room}` : `${prefix}/${room}/${cleaned}`;
  }

  function of(site: Site): Vault {
    const prefix = siteKey(site);

    const find: Vault['find'] = async (where) => {
      const full = fullPathOf(prefix, where);
      const res = await graphRequest(`${driveBase}/root:/${encodeGraphPath(full)}`);
      if (res.status === 404) return undefined;
      if (!res.ok) throw new Error(`Microsoft Graph lookup returned status ${res.status}.`);
      const item = (await res.json()) as GraphDriveItem;
      return toVaultFile(prefix, item);
    };

    const put: Vault['put'] = async (where, bytes) => {
      const taken = await find(where);
      if (taken !== undefined) {
        throw new VaultError(
          'NAME_TAKEN',
          `"${safeName(where.name)}" is already in that folder under Microsoft 365.`,
        );
      }
      const item = await uploadToPath(fullPathOf(prefix, where), bytes);
      return toVaultFile(prefix, item, bytes);
    };

    const save: Vault['save'] = async (itemId, bytes) => {
      const current = await statRaw(prefix, itemId);
      if (current === undefined) {
        throw new VaultError('NOT_FOUND', 'That file is not in Microsoft 365.');
      }
      const updated = await graphJson<GraphDriveItem>(
        `${driveBase}/items/${encodeURIComponent(itemId)}/content`,
        {
          method: 'PUT',
          headers: { 'Content-Type': 'application/octet-stream' },
          body: new Uint8Array(bytes),
        },
      );
      return toVaultFile(prefix, updated, bytes);
    };

    const read: Vault['read'] = async (itemId, versionId) => {
      const current = await statRaw(prefix, itemId);
      if (current === undefined) {
        throw new VaultError('NOT_FOUND', 'That file is not in Microsoft 365.');
      }
      return itemBytes(itemId, versionId);
    };

    const stat: Vault['stat'] = async (itemId) => {
      const item = await statRaw(prefix, itemId);
      if (item === undefined) return undefined;
      return toVaultFile(prefix, item);
    };

    const versions: Vault['versions'] = async (itemId) => {
      const current = await statRaw(prefix, itemId);
      if (current === undefined) {
        throw new VaultError('NOT_FOUND', 'That file is not in Microsoft 365.');
      }
      const raw = await listVersionsRaw(itemId);
      const out: VaultVersion[] = [];
      for (const v of raw) {
        const bytes = await itemBytes(itemId, v.id);
        out.push({
          versionId: v.id,
          size: v.size ?? bytes.length,
          fingerprint: fingerprintOf(bytes),
          savedAt: new Date(v.lastModifiedDateTime ?? current.lastModifiedDateTime ?? Date.now()),
          ...withSavedBy(v.lastModifiedBy),
        });
      }
      return out;
    };

    const copy: Vault['copy'] = async (itemId, to, opts, at) => {
      const source = await statRaw(prefix, itemId);
      if (source === undefined) {
        throw new VaultError('NOT_FOUND', 'That file is not in Microsoft 365.');
      }
      const clash = await find(to);
      if (clash !== undefined) {
        throw new VaultError('NAME_TAKEN', `"${safeName(to.name)}" is already in that folder.`);
      }

      if (!opts.withHistory) {
        const currentBytes = await itemBytes(itemId);
        return put(to, currentBytes, at);
      }

      const targetFolder = await ensureParentFolder(folderPathForWhere(prefix, to.room, to.folder));
      const res = await graphRequest(`${driveBase}/items/${encodeURIComponent(itemId)}/copy`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: safeName(to.name),
          parentReference: { driveId: settings.driveId, id: targetFolder.id },
        }),
      });
      if (res.status === 202) {
        const monitorUrl = res.headers.get(LOCATION_HEADER);
        if (monitorUrl !== null) {
          for (let attempt = 0; attempt < 20; attempt += 1) {
            const mon = await fetchFn(monitorUrl);
            if (!mon.ok) break;
            const status = (await mon.json()) as { status?: string; resourceId?: string };
            if (status.status === 'completed' && status.resourceId !== undefined) {
              const copied = await statRaw(prefix, status.resourceId);
              if (copied !== undefined) return toVaultFile(prefix, copied);
            }
            if (status.status === 'failed') {
              throw new Error('Microsoft Graph file copy failed.');
            }
          }
        }
      } else if (res.ok) {
        const copied = (await res.json()) as GraphDriveItem;
        return toVaultFile(prefix, copied);
      } else {
        throw new Error(`Microsoft Graph copy returned status ${res.status}.`);
      }

      const fallback = await find(to);
      if (fallback === undefined) {
        throw new Error('Microsoft Graph copy did not finish cleanly.');
      }
      return fallback;
    };

    const rename: Vault['rename'] = async (itemId, to) => {
      const current = await statRaw(prefix, itemId);
      if (current === undefined) {
        throw new VaultError('NOT_FOUND', 'That file is not in Microsoft 365.');
      }
      const existingWhere = whereFromParentPath(prefix, current);
      if (existingWhere === undefined) {
        throw new VaultError('NOT_FOUND', 'That file is not in Microsoft 365.');
      }
      const targetName = safeName(to.name);
      const clash = await find({ room: existingWhere.room, folder: to.folder, name: targetName });
      if (clash !== undefined && clash.itemId !== itemId) {
        throw new VaultError('NAME_TAKEN', `"${targetName}" is already in that folder.`);
      }
      const targetFolder = await ensureParentFolder(
        folderPathForWhere(prefix, existingWhere.room, to.folder),
      );
      const patched = await graphJson<GraphDriveItem>(
        `${driveBase}/items/${encodeURIComponent(itemId)}`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name: targetName,
            parentReference: { id: targetFolder.id },
          }),
        },
      );
      return toVaultFile(prefix, patched);
    };

    const remove: Vault['remove'] = async (itemId) => {
      const res = await graphRequest(`${driveBase}/items/${encodeURIComponent(itemId)}`, {
        method: 'DELETE',
      });
      if (res.status === 404) return;
      if (!res.ok) {
        throw new Error(`Microsoft Graph delete returned status ${res.status}.`);
      }
    };

    const changes: Vault['changes'] = async (room, cursor) => {
      const roomRoot = encodeGraphPath(`${prefix}/${room}`);
      // A cursor is a token, or the link to the next page of a walk not yet finished (23 Dec review:
      // a big folder comes in pages; only the first was ever read). A link is followed only when it
      // points at Microsoft itself.
      const urlFor = (token: string | null) =>
        token === null
          ? `${driveBase}/root:/${roomRoot}:/delta`
          : token.startsWith(`${graphOrigin}/`)
            ? token
            : `${driveBase}/root:/${roomRoot}:/delta?token=${encodeURIComponent(token)}`;

      let res = await graphRequest(urlFor(cursor));
      if (res.status === 410 || res.status === 400) {
        // Stale or unusable cursor resets cleanly from zero, matching Microsoft Graph delta contract.
        res = await graphRequest(urlFor(null));
      }
      if (res.status === 404) {
        return { changes: [], cursor: '0' };
      }
      const out: VaultChange[] = [];
      let nextCursor = cursor ?? '0';
      for (let pages = 1; ; pages += 1) {
        if (!res.ok) {
          throw new Error(`Microsoft Graph delta returned status ${res.status}.`);
        }
        const data = (await res.json()) as {
          value?: GraphDriveItem[];
          '@odata.deltaLink'?: string;
          '@odata.nextLink'?: string;
          token?: string;
        };
        await keep(room, data.value ?? [], out);
        const more = data['@odata.nextLink'];
        if (more === undefined || !more.startsWith(`${graphOrigin}/`)) {
          nextCursor = data.token ?? extractTokenFromLink(data['@odata.deltaLink']) ?? '0';
          break;
        }
        // A few pages a look, so a heartbeat stays short; the next look goes on from this page.
        if (pages >= MOST_PAGES_A_LOOK) {
          nextCursor = more;
          break;
        }
        res = await graphRequest(more);
      }
      return { changes: out, cursor: nextCursor };
    };

    const keep = async (room: Room, items: GraphDriveItem[], out: VaultChange[]): Promise<void> => {
      for (const item of items) {
        if (item.deleted !== undefined) {
          out.push({ itemId: item.id, kind: 'removed' });
          continue;
        }
        if (item.file === undefined) continue;
        const parsedWhere = whereFromParentPath(prefix, item);
        if (parsedWhere === undefined || parsedWhere.room !== room) continue;
        out.push({
          itemId: item.id,
          kind: 'saved',
          file: await toVaultFile(prefix, item),
        });
      }
    };

    // A link that opens the file in Word or Excel online for anyone signed in to the organisation: the
    // person edits with their own work account, and the heartbeat ties the save back to them (Batch 17).
    // Where Microsoft does not give such a link, the file's own address.
    const editLink: Vault['editLink'] = async (itemId) => {
      const res = await graphRequest(
        `${driveBase}/items/${encodeURIComponent(itemId)}/createLink`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ type: 'edit', scope: 'organization' }),
        },
      );
      if (res.ok) {
        const made = (await res.json()) as { link?: { webUrl?: string } };
        if (typeof made.link?.webUrl === 'string') return made.link.webUrl;
      }
      const item = await statRaw(prefix, itemId);
      return item?.webUrl ?? null;
    };

    // How full the OneDrive is (Batch 37): Microsoft keeps the drive's quota on the drive itself.
    const space: NonNullable<Vault['space']> = async () => {
      const res = await graphRequest(driveBase);
      if (!res.ok) return null;
      const drive = (await res.json()) as { quota?: { used?: unknown; total?: unknown } };
      const used = drive.quota?.used;
      const total = drive.quota?.total;
      return typeof used === 'number' && typeof total === 'number' && total > 0
        ? { usedBytes: used, totalBytes: total }
        : null;
    };

    // Microsoft's own search of the drive, by name and by the words it has indexed (Batch 37). Only the
    // files under this office's folder count; the rest of the drive is not the office's.
    const search: NonNullable<Vault['search']> = async (words) => {
      const asked = words.replace(/'/g, "''");
      const res = await graphRequest(
        `${driveBase}/root/search(q='${encodeURIComponent(asked)}')?$top=50&$select=id,name,parentReference`,
      );
      if (!res.ok) return [];
      const found = (await res.json()) as { value?: GraphDriveItem[] };
      return (found.value ?? [])
        .filter((item) => whereFromParentPath(prefix, item) !== undefined)
        .map((item) => item.id);
    };

    return {
      put,
      save,
      read,
      stat,
      find,
      versions,
      copy,
      rename,
      remove,
      changes,
      editLink,
      space,
      search,
    };
  }

  return { of };
}

/** Tries of one call to Microsoft when it says "slow down"; the longest wait it may ask for, in seconds. */
const MOST_TRIES = 4;
/** The header in which Microsoft says how long to wait. */
const RETRY_AFTER = 'retry-after';
const LONGEST_WAIT_S = 30;
/** Pages of a folder walk read in one look (200 files each): the next look goes on from there. */
const MOST_PAGES_A_LOOK = 10;

function extractTokenFromLink(link: string | undefined): string | undefined {
  if (link === undefined || link === '') return undefined;
  try {
    const parsed = new URL(link);
    const paramKey = 'token';
    return parsed.searchParams.get(paramKey) ?? undefined;
  } catch {
    return undefined;
  }
}
