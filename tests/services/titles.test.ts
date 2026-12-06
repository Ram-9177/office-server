import { describe, expect, it } from 'vitest';
import { Refusal } from '../../src/http/errors';
import { refuseStateMarks, suggestFromName } from '../../src/services/titles';

const refused = (title: string): string => {
  try {
    refuseStateMarks(title);
    return 'allowed';
  } catch (err) {
    if (err instanceof Refusal) return err.message;
    throw err;
  }
};

describe('a title says what the paper is, never its state', () => {
  it('"final" is refused: Final is a stamp', () => {
    for (const title of ['Hostel DPR final', 'FINAL Hostel DPR', 'Hostel DPR (Finalised).']) {
      expect(refused(title), title).toMatch(/Final is a stamp, not part of the name\.$/);
    }
    expect(refused('Hostel DPR final')).toBe(
      'Leave "final" out of the title. Final is a stamp, not part of the name.',
    );
  });

  it('a version mark or a copy number is refused: the app keeps every version itself', () => {
    for (const title of [
      'Hostel DPR v3',
      'Loan letter V2.1',
      'Board note Rev2',
      'Bank reply (2)',
      'Minutes version3',
    ]) {
      expect(refused(title), title).toMatch(/The app keeps every version itself\.$/);
    }
    expect(refused('Hostel DPR v3')).toBe(
      'Leave "v3" out of the title. The app keeps every version itself.',
    );
  });

  it('words that only look like a mark are allowed', () => {
    for (const title of [
      'Hostel Block DPR',
      'Finality of the arbitration award',
      'Draft Rules 2026',
      'Certified copy of the sale deed',
      'New hostel block',
      'Vendor list V',
      'Review of fees',
      'Phase 2 - Civil works',
      'Route R12 survey',
    ]) {
      expect(refused(title), title).toBe('allowed');
    }
  });
});

describe('what the app offers from the name a file arrived with', () => {
  const codes = ['SRU', 'SET', 'CO'];

  it("the plan's first example: the Business is a tag, Final is a stamp, v3 is in the history", () => {
    expect(suggestFromName('SRU hostel DPR final v3.docx', codes)).toEqual({
      title: 'Hostel DPR',
      businessCode: 'SRU',
    });
  });

  it("the plan's second example: a name that says nothing offers no title", () => {
    expect(suggestFromName('Document1.docx', codes)).toEqual({ title: '' });
    for (const name of [
      'Book1.xlsx',
      'scan0042.pdf',
      'IMG_2231.jpg',
      'Untitled.docx',
      'New.docx',
    ]) {
      expect(suggestFromName(name, codes).title, name).toBe('');
    }
  });

  it("the plan's third example: the date is kept as a tag, and the copy number is dropped", () => {
    expect(suggestFromName('bank reply 12-11-26 (2).pdf', codes)).toEqual({
      title: 'Bank reply',
      docDate: '2026-11-12',
    });
  });

  it('reads a date day first, with two or four digits of the year, or year first; never a date that is not one', () => {
    expect(suggestFromName('Sanction letter 03.12.2026.pdf', codes).docDate).toBe('2026-12-03');
    expect(suggestFromName('2026-11-30 Trust minutes.docx', codes)).toEqual({
      title: 'Trust minutes',
      docDate: '2026-11-30',
    });
    expect(suggestFromName('Invoice 31-02-26.pdf', codes)).toEqual({ title: 'Invoice 31 02 26' });
    expect(suggestFromName('Plot 12-14 survey.pdf', codes)).toEqual({ title: 'Plot 12 14 survey' });
  });

  it('underscores, dashes and dots between words become spaces; the first letter is a capital', () => {
    expect(suggestFromName('loan_request-letter.to.bank_FINAL_v2.docx', codes)).toEqual({
      title: 'Loan request letter to bank',
    });
  });

  it('a code is read as the Business only at the front, and only when something follows it', () => {
    expect(suggestFromName('co board note.docx', codes)).toEqual({
      title: 'Board note',
      businessCode: 'CO',
    });
    expect(suggestFromName('Letter to SET.docx', codes)).toEqual({ title: 'Letter to SET' });
    expect(suggestFromName('SET.docx', codes)).toEqual({ title: 'SET' });
    expect(suggestFromName('XYZ note.docx', codes)).toEqual({ title: 'XYZ note' });
  });

  it('a file with no extension, or with only marks in its name, is still answered', () => {
    expect(suggestFromName('Affidavit of the trustee', codes)).toEqual({
      title: 'Affidavit of the trustee',
    });
    expect(suggestFromName('final v2 (3).pdf', codes)).toEqual({ title: '' });
  });
});
