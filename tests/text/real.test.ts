import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { extractText } from '../../src/text/extract';

/**
 * Files made by other programs, not by our own writer: python-docx, openpyxl, python-pptx and
 * LibreOffice. Our reader must read what the world writes, not only what we write ourselves.
 * (No file here was made by Microsoft Word itself: that is checked on Sri's computer.)
 */
const read = (name: string) =>
  extractText(readFileSync(path.join(__dirname, 'real', name)), name.split('.').pop() ?? '');

describe('files made by other programs', () => {
  it('a Word file from python-docx: heading, paragraph, table cells and the header', () => {
    const { state, text } = read('python-docx.docx');

    expect(state).toBe('read');
    expect(text).toContain('Sanction of term loan');
    expect(text).toContain('twelve crore for the new hostel block & mess.');
    expect(text).toContain('Furniture');
    expect(text).toContain('₹ 42,00,000');
    expect(text).toContain('Sunrise University — letterhead');
  });

  it('a Word file saved by LibreOffice', () => {
    const { state, text } = read('libreoffice.docx');

    expect(state).toBe('read');
    expect(text).toContain('The moratorium we seek is eighteen months.');
    expect(text).toContain('Second paragraph about the basement.');
  });

  it('an Excel file from openpyxl, and the same one saved again by LibreOffice', () => {
    for (const name of ['openpyxl.xlsx', 'libreoffice.xlsx']) {
      const { state, text } = read(name);
      expect(state, name).toBe('read');
      expect(text, name).toContain('Fees 2026');
      expect(text, name).toContain('Hostel fee');
      expect(text, name).toContain('Mess deposit');
    }
  });

  it('a PowerPoint file from python-pptx', () => {
    const { state, text } = read('python-pptx.pptx');

    expect(state).toBe('read');
    expect(text).toContain('Board meeting');
    expect(text).toContain('Agenda: the hostel loan');
  });
});
