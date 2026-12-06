import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import {
  fingerprintOf,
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

/**
 * The stand-in vault: files in a local folder, for development and tests only. It is refused in
 * production (`config.ts`). It follows Microsoft's own rules where they matter to the app:
 *
 *   - a name is taken once in a folder, whatever its capitals;
 *   - every save makes a new version, and the old ones stay readable;
 *   - a copy may carry the whole history; a move between rooms is refused;
 *   - a room reports what changed since a cursor, in order.
 *
 * Each office has a folder of its own: an index of what is there, and one file for each version.
 * Every change reads the index, changes it and writes it back without a pause in between, so two
 * requests in the one server cannot cross.
 */
interface Kept {
  room: Room;
  folder: string;
  name: string;
  versions: {
    versionId: string;
    size: number;
    fingerprint: string;
    savedAt: string;
    savedBy?: { name: string | null; email: string | null };
  }[];
}

interface Index {
  seq: number;
  items: Record<string, Kept>;
  log: { seq: number; itemId: string; room: Room; kind: 'saved' | 'removed' }[];
}

const noSuchFile = () => new VaultError('NOT_FOUND', 'There is no such file in the vault.');
const sameName = (a: Where, b: Where): boolean =>
  a.room === b.room &&
  a.folder.toLowerCase() === b.folder.toLowerCase() &&
  a.name.toLowerCase() === b.name.toLowerCase();

function standinVault(root: string): Vault {
  const indexFile = path.join(root, 'index.json');
  const blob = (itemId: string, versionId: string) =>
    path.join(root, 'blobs', `${itemId}.${versionId}`);

  const load = (): Index => {
    if (!existsSync(indexFile)) return { seq: 0, items: {}, log: [] };
    return JSON.parse(readFileSync(indexFile, 'utf8')) as Index;
  };
  const keep = (index: Index): void => {
    mkdirSync(root, { recursive: true });
    writeFileSync(`${indexFile}.new`, JSON.stringify(index));
    renameSync(`${indexFile}.new`, indexFile);
  };
  const writeBlob = (itemId: string, versionId: string, bytes: Buffer): void => {
    mkdirSync(path.join(root, 'blobs'), { recursive: true });
    writeFileSync(blob(itemId, versionId), bytes);
  };

  const show = (itemId: string, kept: Kept): VaultFile => {
    const newest = kept.versions[kept.versions.length - 1];
    if (newest === undefined) throw noSuchFile();
    return {
      itemId,
      room: kept.room,
      folder: kept.folder,
      name: kept.name,
      versionId: newest.versionId,
      size: newest.size,
      fingerprint: newest.fingerprint,
      savedAt: new Date(newest.savedAt),
      ...(newest.savedBy === undefined ? {} : { savedBy: newest.savedBy }),
    };
  };
  const taken = (index: Index, where: Where, butNot?: string): boolean =>
    Object.entries(index.items).some(([id, kept]) => id !== butNot && sameName(kept, where));
  const refuseTaken = (index: Index, where: Where, butNot?: string): void => {
    if (taken(index, where, butNot)) {
      throw new VaultError('NAME_TAKEN', `"${where.name}" is already in that folder of the vault.`);
    }
  };
  const logged = (index: Index, itemId: string, room: Room, kind: 'saved' | 'removed'): void => {
    index.seq += 1;
    index.log.push({ seq: index.seq, itemId, room, kind });
  };
  const version = (bytes: Buffer, at: Date) => ({
    versionId: randomUUID(),
    size: bytes.length,
    fingerprint: fingerprintOf(bytes),
    savedAt: at.toISOString(),
  });

  return {
    put(where, bytes, at) {
      const index = load();
      refuseTaken(index, where);
      const itemId = randomUUID();
      const first = version(bytes, at);
      writeBlob(itemId, first.versionId, bytes);
      const kept: Kept = { ...where, versions: [first] };
      index.items[itemId] = kept;
      logged(index, itemId, where.room, 'saved');
      keep(index);
      return Promise.resolve(show(itemId, kept));
    },

    save(itemId, bytes, at, by) {
      const index = load();
      const kept = index.items[itemId];
      if (kept === undefined) return Promise.reject(noSuchFile());
      const next = { ...version(bytes, at), ...(by === undefined ? {} : { savedBy: by }) };
      writeBlob(itemId, next.versionId, bytes);
      kept.versions.push(next);
      logged(index, itemId, kept.room, 'saved');
      keep(index);
      return Promise.resolve(show(itemId, kept));
    },

    read(itemId, versionId) {
      const kept = load().items[itemId];
      if (kept === undefined) return Promise.reject(noSuchFile());
      const wanted =
        versionId === undefined
          ? kept.versions[kept.versions.length - 1]
          : kept.versions.find((each) => each.versionId === versionId);
      if (wanted === undefined) return Promise.reject(noSuchFile());
      return Promise.resolve(readFileSync(blob(itemId, wanted.versionId)));
    },

    stat(itemId) {
      const kept = load().items[itemId];
      return Promise.resolve(kept === undefined ? undefined : show(itemId, kept));
    },

    find(where) {
      const found = Object.entries(load().items).find(([, kept]) => sameName(kept, where));
      return Promise.resolve(found === undefined ? undefined : show(found[0], found[1]));
    },

    versions(itemId) {
      const kept = load().items[itemId];
      if (kept === undefined) return Promise.reject(noSuchFile());
      return Promise.resolve(
        kept.versions.map((each): VaultVersion => ({ ...each, savedAt: new Date(each.savedAt) })),
      );
    },

    copy(itemId, to, options, at) {
      const index = load();
      const from = index.items[itemId];
      if (from === undefined) return Promise.reject(noSuchFile());
      refuseTaken(index, to);
      const newId = randomUUID();
      const carried = options.withHistory ? from.versions : from.versions.slice(-1);
      const versions = carried.map((each) => {
        const bytes = readFileSync(blob(itemId, each.versionId));
        // With its history, each version keeps the moment it was saved. Alone, the copy is new now.
        const made = options.withHistory
          ? { ...each, versionId: randomUUID() }
          : version(bytes, at);
        writeBlob(newId, made.versionId, bytes);
        return made;
      });
      const kept: Kept = { ...to, versions };
      index.items[newId] = kept;
      logged(index, newId, to.room, 'saved');
      keep(index);
      return Promise.resolve(show(newId, kept));
    },

    rename(itemId, to) {
      const index = load();
      const kept = index.items[itemId];
      if (kept === undefined) return Promise.reject(noSuchFile());
      refuseTaken(index, { room: kept.room, ...to }, itemId);
      kept.folder = to.folder;
      kept.name = to.name;
      logged(index, itemId, kept.room, 'saved');
      keep(index);
      return Promise.resolve(show(itemId, kept));
    },

    remove(itemId) {
      const index = load();
      const kept = index.items[itemId];
      if (kept === undefined) return Promise.resolve();
      for (const each of kept.versions) rmSync(blob(itemId, each.versionId), { force: true });
      delete index.items[itemId];
      logged(index, itemId, kept.room, 'removed');
      keep(index);
      return Promise.resolve();
    },

    changes(room, cursor) {
      const index = load();
      const since = cursor === null ? 0 : Number(cursor);
      if (!Number.isInteger(since) || since < 0 || since > index.seq) {
        // A cursor that cannot be used: everything is reported again, as Microsoft does.
        return this.changes(room, null);
      }
      // One line for each file, at its newest change, in the order of those changes.
      const newest = new Map<string, 'saved' | 'removed'>();
      for (const each of index.log) {
        if (each.seq > since && each.room === room) {
          newest.delete(each.itemId);
          newest.set(each.itemId, each.kind);
        }
      }
      const changes = [...newest].map(([itemId, kind]): VaultChange => {
        const kept = index.items[itemId];
        return kept === undefined || kind === 'removed'
          ? { itemId, kind: 'removed' }
          : { itemId, kind: 'saved', file: show(itemId, kept) };
      });
      return Promise.resolve({ changes, cursor: String(index.seq) });
    },

    editLink() {
      // The stand-in has no Word or Excel on the web.
      return Promise.resolve(null);
    },
  };
}

/** The stand-in vaults under one folder of this machine: one for each office, made when first used. */
export function standinVaults(dir: string): Vaults {
  const open = new Map<string, Vault>();
  const plain = /^[0-9a-f-]{36}$/;
  return {
    of(site: Site): Vault {
      if (!plain.test(site.orgId) || !plain.test(site.campusId)) {
        throw new VaultError('AWAY', 'The vault was asked for an office it cannot name.');
      }
      const key = `${site.orgId}/${site.campusId}`;
      let vault = open.get(key);
      if (vault === undefined) {
        vault = standinVault(path.join(dir, site.orgId, site.campusId));
        open.set(key, vault);
      }
      return vault;
    },
  };
}
