import { describe, expect, it } from 'vitest';
import { diffParagraphs, makeDocxWithChanges, readWordTrackedChanges } from '../../src/text/diff';

describe('reading Word tracked changes and comparing paragraphs', () => {
  it('reads insertions and deletions with author names and timestamps from .docx XML', () => {
    const docx = makeDocxWithChanges([
      {
        runs: [
          { kind: 'text', text: 'We request the bank to sanction ' },
          { kind: 'del', author: 'Ravi', date: '2026-12-01T10:12:00Z', text: '9.5' },
          { kind: 'ins', author: 'Ravi', date: '2026-12-01T10:12:00Z', text: '10.2' },
          { kind: 'text', text: ' crore for the hostel block.' },
        ],
      },
      {
        runs: [
          {
            kind: 'ins',
            author: 'Lakshmi',
            date: '2026-12-01T15:40:00Z',
            text: 'Repaid in 32 quarters.',
          },
        ],
      },
    ]);

    const summary = readWordTrackedChanges(docx);
    expect(summary.supported).toBe(true);
    expect(summary.totalChanges).toBe(3);
    expect(summary.authors).toEqual([
      { author: 'Ravi', count: 2 },
      { author: 'Lakshmi', count: 1 },
    ]);
    expect(summary.paragraphs[0]).toMatchObject({
      index: 1,
      acceptedText: 'We request the bank to sanction 10.2 crore for the hostel block.',
      originalText: 'We request the bank to sanction 9.5 crore for the hostel block.',
    });
    expect(summary.paragraphs[1]?.acceptedText).toBe('Repaid in 32 quarters.');
  });

  it('handles non-docx or broken bytes safely without throwing', () => {
    expect(readWordTrackedChanges(Buffer.from('not-a-zip'))).toEqual({
      supported: false,
      paragraphs: [],
      authors: [],
      totalChanges: 0,
    });
  });

  it('compares paragraph arrays into same, changed, added, and removed entries', () => {
    const before = ['Sub: Term loan', 'Amount: 9.5 crore', 'Old annexure A'];
    const after = [
      'Sub: Term loan',
      'Amount: 10.2 crore',
      'Old annexure A',
      'Board resolution enclosed',
    ];

    expect(diffParagraphs(before, after)).toEqual([
      { kind: 'same', index: 1, before: 'Sub: Term loan', after: 'Sub: Term loan' },
      { kind: 'changed', index: 2, before: 'Amount: 9.5 crore', after: 'Amount: 10.2 crore' },
      { kind: 'same', index: 3, before: 'Old annexure A', after: 'Old annexure A' },
      { kind: 'added', index: 4, before: null, after: 'Board resolution enclosed' },
    ]);
  });
});
