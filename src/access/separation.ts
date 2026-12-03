import { Refusal } from '../http/errors';

/**
 * Nobody checks their own work (build guide §3.3; BRD section 3, "always blocked").
 *
 * Refuses when the person who is about to do the second act is the one who did the first: approve what
 * they raised, verify what they released, accept what they requested. It looks at the person, never at
 * the role: someone who holds both roles is refused all the same, and someone else must do it.
 *
 * @param sentence what the person reads, in the words of that act:
 *   "You raised this requisition yourself. Someone else must approve it."
 */
export function refuseOwnWork(actorId: string, earlierActorId: string, sentence: string): void {
  if (actorId === earlierActorId) throw new Refusal(403, 'OWN_WORK', sentence);
}
