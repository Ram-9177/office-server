import { rmSync } from 'node:fs';
import { afterAll, describe, expect, it } from 'vitest';
import { extensionOf, fingerprintOf, safeName, VaultError, type Vault } from '../../src/vault';
import { standinVaults } from '../../src/vault/standin';
import { scratchFolder } from '../support/passes';

/**
 * What the app relies on from any vault. The stand-in is proved here; Microsoft's vault must pass the
 * same list when it is built (batch 10), against the proof steps of the Microsoft setup page.
 */
const dir = scratchFolder();
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const SITE = {
  orgId: '0a000000-0000-4000-8000-000000000001',
  campusId: '0a100000-0000-4000-8000-000000000001',
};
const OTHER = { ...SITE, campusId: '0a100000-0000-4000-8000-000000000002' };
const vault = (): Vault => standinVaults(dir).of(SITE);
const AT = new Date('2026-11-11T08:50:00+05:30');
const LATER = new Date('2026-11-11T09:20:00+05:30');
const bytes = (text: string) => Buffer.from(text);
const code = async (act: () => Promise<unknown>): Promise<string> => {
  try {
    await act();
    return 'done';
  } catch (err) {
    return err instanceof VaultError ? err.code : `not a vault error: ${String(err)}`;
  }
};

describe('a file in the vault', () => {
  it('is put in a room, and read back byte for byte, with its fingerprint', async () => {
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
      savedAt: AT,
    });
    expect((await vault().read(put.itemId)).toString()).toBe('Dear Sir');
    expect(await vault().stat(put.itemId)).toEqual(put);
    expect(await vault().find({ room: 'inbox', folder: '', name: 'LETTER.TXT' })).toEqual(put);
  });

  it('a name is taken once in a folder, whatever its capitals; another folder or room may have it', async () => {
    const where = { room: 'working', folder: 'SRU/Banking', name: 'Loan request.docx' } as const;
    await vault().put(where, bytes('one'), AT);

    expect(
      await code(() => vault().put({ ...where, name: 'loan REQUEST.docx' }, bytes('two'), AT)),
    ).toBe('NAME_TAKEN');
    expect(
      await code(() => vault().put({ ...where, folder: 'SRU/General' }, bytes('two'), AT)),
    ).toBe('done');
    expect(await code(() => vault().put({ ...where, room: 'records' }, bytes('two'), AT))).toBe(
      'done',
    );
  });

  it('every save is a new version of the same file, and each old version stays readable', async () => {
    const put = await vault().put(
      { room: 'working', folder: 'SRU', name: 'dpr.txt' },
      bytes('draft one'),
      AT,
    );
    const saved = await vault().save(put.itemId, bytes('draft two, longer'), LATER);

    expect(saved.itemId).toBe(put.itemId);
    expect(saved.versionId).not.toBe(put.versionId);
    expect(saved).toMatchObject({ size: 17, savedAt: LATER });
    const versions = await vault().versions(put.itemId);
    expect(versions.map((each) => each.size)).toEqual([9, 17]);
    expect((await vault().read(put.itemId, versions[0]?.versionId)).toString()).toBe('draft one');
    expect((await vault().read(put.itemId)).toString()).toBe('draft two, longer');
  });

  it('a file that is not there: reading, saving and listing its versions each say so', async () => {
    const nowhere = '00000000-0000-4000-8000-000000000000';

    expect(await code(() => vault().read(nowhere))).toBe('NOT_FOUND');
    expect(await code(() => vault().save(nowhere, bytes('x'), AT))).toBe('NOT_FOUND');
    expect(await code(() => vault().versions(nowhere))).toBe('NOT_FOUND');
    expect(await vault().stat(nowhere)).toBeUndefined();
    expect(await code(() => vault().remove(nowhere))).toBe('done');
  });
});

describe('moving a file between rooms', () => {
  it('is a copy with its history, then a removal: the copy has every version, and an id of its own', async () => {
    const draft = await vault().put(
      { room: 'inbox', folder: '', name: 'note v1.txt' },
      bytes('first'),
      AT,
    );
    await vault().save(draft.itemId, bytes('second'), LATER);

    const filed = await vault().copy(
      draft.itemId,
      { room: 'working', folder: 'CO/General', name: 'Note.txt' },
      { withHistory: true },
      LATER,
    );
    await vault().remove(draft.itemId);

    expect(filed.itemId).not.toBe(draft.itemId);
    expect(filed).toMatchObject({ room: 'working', folder: 'CO/General', name: 'Note.txt' });
    expect(filed.fingerprint).toBe(fingerprintOf(bytes('second')));
    expect((await vault().versions(filed.itemId)).map((each) => each.savedAt)).toEqual([AT, LATER]);
    expect(await vault().stat(draft.itemId)).toBeUndefined();
  });

  it('a copy without its history is one new version: the frozen copy of a stamp', async () => {
    const draft = await vault().put(
      { room: 'working', folder: 'CO', name: 'Order.txt' },
      bytes('one'),
      AT,
    );
    await vault().save(draft.itemId, bytes('two'), AT);

    const frozen = await vault().copy(
      draft.itemId,
      { room: 'records', folder: 'CO', name: 'CO_Order_Rev01_2026-11-11.txt' },
      { withHistory: false },
      LATER,
    );

    expect(await vault().versions(frozen.itemId)).toHaveLength(1);
    expect(frozen).toMatchObject({ fingerprint: fingerprintOf(bytes('two')), savedAt: LATER });
    // The living file is untouched.
    expect(await vault().versions(draft.itemId)).toHaveLength(2);
  });

  it('a rename stays inside the room; a taken name is refused there too', async () => {
    const a = await vault().put({ room: 'library', folder: '', name: 'a.txt' }, bytes('a'), AT);
    await vault().put({ room: 'library', folder: '', name: 'b.txt' }, bytes('b'), AT);

    expect(await code(() => vault().rename(a.itemId, { folder: '', name: 'B.txt' }))).toBe(
      'NAME_TAKEN',
    );
    const renamed = await vault().rename(a.itemId, { folder: 'Research', name: 'c.txt' });
    expect(renamed).toMatchObject({
      itemId: a.itemId,
      room: 'library',
      folder: 'Research',
      name: 'c.txt',
    });
    // The same name, in other capitals, is its own name: that is not a clash.
    expect(await code(() => vault().rename(a.itemId, { folder: 'Research', name: 'C.txt' }))).toBe(
      'done',
    );
  });
});

describe('what changed in a room', () => {
  it('is reported in order since a cursor, one line for each file, and nothing twice', async () => {
    const mine = standinVaults(scratchFolder()).of(SITE);
    const start = await mine.changes('inbox', null);
    expect(start.changes).toEqual([]);

    const one = await mine.put({ room: 'inbox', folder: '', name: 'one.txt' }, bytes('1'), AT);
    const two = await mine.put({ room: 'inbox', folder: '', name: 'two.txt' }, bytes('2'), AT);
    await mine.put({ room: 'working', folder: '', name: 'elsewhere.txt' }, bytes('3'), AT);
    await mine.save(one.itemId, bytes('1 again'), LATER);

    const first = await mine.changes('inbox', start.cursor);
    expect(first.changes.map((each) => [each.kind, each.file?.name])).toEqual([
      ['saved', 'two.txt'],
      ['saved', 'one.txt'],
    ]);
    expect((await mine.changes('inbox', first.cursor)).changes).toEqual([]);

    await mine.remove(two.itemId);
    const second = await mine.changes('inbox', first.cursor);
    expect(second.changes).toEqual([{ itemId: two.itemId, kind: 'removed' }]);
  });

  it('a cursor that cannot be used gives everything again, as Microsoft does', async () => {
    const mine = standinVaults(scratchFolder()).of(SITE);
    await mine.put({ room: 'inbox', folder: '', name: 'one.txt' }, bytes('1'), AT);

    expect((await mine.changes('inbox', 'not-a-cursor')).changes).toHaveLength(1);
    expect((await mine.changes('inbox', '999')).changes).toHaveLength(1);
  });
});

describe('one vault for each office', () => {
  it('a file of one office is not in another', async () => {
    const put = await vault().put(
      { room: 'inbox', folder: '', name: 'ours.txt' },
      bytes('ours'),
      AT,
    );

    expect(await standinVaults(dir).of(OTHER).stat(put.itemId)).toBeUndefined();
    expect(await code(() => standinVaults(dir).of(OTHER).read(put.itemId))).toBe('NOT_FOUND');
  });

  it('an office that is not named by two ids is refused: nothing is read outside the vault folder', () => {
    expect(() => standinVaults(dir).of({ orgId: '../..', campusId: SITE.campusId })).toThrow(
      VaultError,
    );
  });
});

describe('names the vault accepts', () => {
  it('a name is cleaned of what SharePoint refuses', () => {
    expect(safeName('  Loan request: "final"? ')).toBe('Loan request-final');
    expect(safeName('Phase 1 - Civil works')).toBe('Phase 1 - Civil works');
    expect(safeName('a/b\\c|d*e<f>g')).toBe('a-b-c-d-e-f-g');
    expect(safeName('Board   note.')).toBe('Board note');
    expect(safeName('~$temp.docx')).toBe('temp.docx');
    expect(safeName('x'.repeat(300))).toHaveLength(120);
  });

  it('a name it keeps for itself, or nothing at all, is refused', () => {
    for (const bad of ['', '   ', '...', 'CON', 'lpt1', 'desktop.ini', 'my_vti_folder']) {
      expect(() => safeName(bad), bad).toThrow(VaultError);
    }
  });

  it('the extension is the last part of the name, in small letters', () => {
    expect(extensionOf('Hostel DPR final v3.DOCX')).toBe('docx');
    expect(extensionOf('archive.tar.gz')).toBe('gz');
    expect(extensionOf('no extension')).toBe('');
    expect(extensionOf('.hidden')).toBe('');
    expect(extensionOf('ends with dot.')).toBe('');
    expect(extensionOf('odd.ex t')).toBe('');
  });
});
