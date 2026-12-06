/**
 * The kinds of paper the office files, and the kinds of file it keeps.
 *
 * The list of paper kinds is the office's own and will be the admin's to manage (the plan, "Admin":
 * document types). Until that screen is built it is this list.
 */
export const DOC_TYPES = {
  letter: 'Letter',
  note: 'Note',
  agreement: 'Agreement',
  dpr: 'DPR',
  report: 'Report',
  minutes: 'Minutes',
  order: 'Order',
  certificate: 'Certificate',
  bill: 'Bill or invoice',
  notice: 'Notice',
  research: 'Research',
  other: 'Other',
} as const;
export type DocType = keyof typeof DOC_TYPES;
export const DOC_TYPE_KEYS = Object.keys(DOC_TYPES) as [DocType, ...DocType[]];

/** Programs and scripts are not papers. A file of one of these kinds is not taken in. */
const NOT_KEPT = new Set([
  'exe',
  'msi',
  'bat',
  'cmd',
  'com',
  'scr',
  'pif',
  'cpl',
  'js',
  'jse',
  'vbs',
  'vbe',
  'wsf',
  'wsh',
  'ps1',
  'psm1',
  'jar',
  'lnk',
  'reg',
  'dll',
  'sys',
  'hta',
  'apk',
  'app',
  'sh',
  'iso',
  'img',
]);
export const isKept = (ext: string): boolean => !NOT_KEPT.has(ext);

const TYPES: Record<string, string> = {
  pdf: 'application/pdf',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  ppt: 'application/vnd.ms-powerpoint',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  txt: 'text/plain; charset=utf-8',
  csv: 'text/csv; charset=utf-8',
  md: 'text/markdown; charset=utf-8',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  tif: 'image/tiff',
  tiff: 'image/tiff',
  zip: 'application/zip',
  eml: 'message/rfc822',
  msg: 'application/vnd.ms-outlook',
};
/** What a browser is told a file is. A kind it is not sure of is plain bytes, so nothing is run. */
export const typeOf = (ext: string): string => TYPES[ext] ?? 'application/octet-stream';
