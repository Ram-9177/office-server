import { route } from '../http/route';
import { BUSINESS_KINDS } from '../services/businesses';
import { FILING_ROOMS } from '../services/documents';
import { DOC_TYPES } from '../services/kinds';
import { MATTER_KINDS } from '../services/matters';
import { MODES } from '../services/registers';

/**
 * `GET /lists`: the pick lists every screen shares, with the words a person reads, so that no screen
 * keeps a list of its own that could drift from the server's.
 */
const ROOMS: Record<(typeof FILING_ROOMS)[number], { label: string; says: string }> = {
  working: { label: 'Working', says: 'A draft the office is still writing. Pencil.' },
  records: {
    label: 'Records',
    says: 'A paper kept as it came: a letter received, a signed copy. Ink.',
  },
  library: { label: 'Library', says: 'Reference and research, to read and to quote.' },
  confidential: { label: 'Confidential', says: 'Opens only for the people named for this room.' },
};
const BUSINESS_KIND_LABELS: Record<(typeof BUSINESS_KINDS)[number], string> = {
  institution: 'Institution',
  company: 'Company',
  trust: 'Trust',
  office: 'Office',
};
const MATTER_KIND_LABELS: Record<(typeof MATTER_KINDS)[number], string> = {
  standing: 'Standing: it never ends',
  project: 'Project: closed when the work is done',
};

export const lists = route({
  method: 'get',
  path: '/lists',
  permission: 'office.me.view',
  kind: 'read',
  // The same lists for everyone who may enter: they are about no Business.
  place: 'anywhere',
  work() {
    return Promise.resolve({
      status: 200,
      body: {
        docTypes: Object.entries(DOC_TYPES).map(([key, label]) => ({ key, label })),
        rooms: FILING_ROOMS.map((key) => ({ key, ...ROOMS[key] })),
        businessKinds: BUSINESS_KINDS.map((key) => ({ key, label: BUSINESS_KIND_LABELS[key] })),
        matterKinds: MATTER_KINDS.map((key) => ({ key, label: MATTER_KIND_LABELS[key] })),
        modes: Object.entries(MODES).map(([key, label]) => ({ key, label })),
      },
    });
  },
});
