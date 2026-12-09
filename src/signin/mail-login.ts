import { personOf } from '../services/people';
import { officeUrl } from './address';
import { logins } from './logins';
import { sendNotice } from './mailer';

type Tx = Parameters<typeof logins>[0];

/**
 * A login given or reset, sent to the person's own address when the admin asks (Sri, 8 Dec 2026).
 * When it goes, the password is not shown on the screen; when it cannot go, it is shown once as before,
 * with the reason, so nobody is left without a way in. The history says it was mailed, never the password.
 */
export async function mailLogin(
  tx: Tx,
  campusId: string,
  userId: string,
  login: string,
  password: string,
  reset: boolean,
): Promise<{ mailedTo: string | null; mailProblem?: string }> {
  const person = await personOf(tx, campusId, userId);
  if (person.email === null) {
    return {
      mailedTo: null,
      mailProblem: `${person.display_name} has no email address. Add one in People and roles, or hand the password over in person.`,
    };
  }
  const where = officeUrl();
  const sent = await sendNotice(tx, campusId, {
    to: person.email,
    subject: reset
      ? 'Your login to the Chairman’s Office was reset'
      : 'Your login to the Chairman’s Office',
    body: [
      `Dear ${person.display_name},`,
      '',
      reset
        ? 'Your login to the Chairman’s Office was reset by the admin.'
        : 'The admin has given you a login to the Chairman’s Office.',
      '',
      `Login name: ${login}`,
      `First password: ${password}`,
      '',
      where === undefined ? 'Sign in at the office’s address.' : `Sign in at ${where}/signin`,
      'This password works once: the app asks you to choose your own at the first sign-in.',
      '',
      'If you did not expect this mail, tell the office admin.',
    ].join('\n'),
  });
  return sent.sent
    ? { mailedTo: person.email }
    : {
        mailedTo: null,
        mailProblem: `The mail did not go: ${sent.problem}. Hand the password over in person.`,
      };
}
