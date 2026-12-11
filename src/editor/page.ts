import { z } from 'zod';

/**
 * The page a paper is written on (Batch 33, part 2 of the editor): its size and way up, its margins,
 * a line of words at the top and the bottom of every page, and page numbers. Kept beside the editor's
 * paper and written into the Word file's own page settings, so Word, print and the clean copy show
 * the same page. The letterhead is not here: it is chosen when a paper is sent out (Batch 19).
 */

/** Word's page sizes and margins, in twentieths of a point ("twips"). */
export const PAGE_SIZES = {
  A4: { width: 11906, height: 16838 },
  Letter: { width: 12240, height: 15840 },
} as const;
export const MARGINS = { narrow: 720, normal: 1440, wide: 2160 } as const;

const line = z
  .string()
  .max(200, { error: 'Keep the top and bottom lines under 200 letters.' })
  .refine((text) => ![...text].some((letter) => letter.charCodeAt(0) < 32), {
    error: 'The top and bottom lines hold plain words only.',
  });

export const pageLayout = z.strictObject({
  size: z.enum(['A4', 'Letter']),
  orientation: z.enum(['portrait', 'landscape']),
  margins: z.enum(['narrow', 'normal', 'wide']),
  header: line,
  footer: line,
  pageNumbers: z.boolean(),
});
export type PageLayout = z.infer<typeof pageLayout>;

/** A new paper: A4, upright, Word's usual margins, nothing at the top or bottom. */
export const PLAIN_PAGE: PageLayout = {
  size: 'A4',
  orientation: 'portrait',
  margins: 'normal',
  header: '',
  footer: '',
  pageNumbers: false,
};
