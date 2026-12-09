/**
 * The office's own web address (`OFFICE_URL`, for example https://office.smru.edu.in), set once at start.
 * Every link the app mails (the sign-in page, a "choose a new password" link) is built on it, never on an
 * address taken from a request: a request can say it came from anywhere, and a mailed link that pointed
 * at a lookalike site would hand someone's new password to a stranger (8 Dec 2026).
 */
let address: string | undefined;

export function useOfficeUrl(url: string | undefined): void {
  address = url?.replace(/\/+$/, '');
}

/** The address, or undefined while the server was given none: nothing that needs a link is mailed then. */
export const officeUrl = (): string | undefined => address;
