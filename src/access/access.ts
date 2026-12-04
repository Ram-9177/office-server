import { Refusal } from '../http/errors';
import type { Catalogue, Permission } from './catalogue';

/**
 * Where something is done: an office (the campus of the pass), and one Business of it, or the office
 * as a whole (`businessId` empty).
 *
 * A Business can be limited to named people (the plan, "Who can see what"). Whoever asks about a
 * limited Business says so here, from the Business's own row. A role held for the whole office does
 * not reach a limited Business: only a role that names that Business does.
 */
export interface Place {
  campusId: string;
  businessId: string | null;
  /** True when the Business is limited to named people. Left out, or false, for an open Business. */
  limited?: boolean;
}

/** One role a person holds now: which assignment, which role, in which office, for which Business. */
export interface Grant {
  /** The id of the assignment: the row that gave the person this role. */
  assignmentId: string;
  /** The key of the role in the catalogue. */
  role: string;
  campusId: string;
  /** One Business, or empty: the office as a whole, and every Business of it that is not limited. */
  businessId: string | null;
}

/**
 * How far a permission reaches in an office.
 * A list is cut to it: an open Business if `open` or named; a limited one if `limited` or named.
 */
export interface Reach {
  /** Held for the office as a whole: every Business that is not limited. */
  open: boolean;
  /** Held for the office as a whole by a role that also reaches every limited Business. */
  limited: boolean;
  /** The Businesses a role of theirs names, each once, limited or not. */
  named: readonly string[];
}

/**
 * The one permission that takes a role held for the whole office into every limited Business, without
 * being named for each. It is the Chairman's: every Business is his.
 */
export const REACH_LIMITED = 'office.limited.reach';

/** A role a person holds now, with the name a person reads and what it lets them do. */
export interface HeldRole extends Grant {
  label: string;
  permissions: readonly Permission[];
}

/**
 * What a person may do, worked out from the roles they hold now.
 * Nothing here knows the name of a role: every question is "this permission, at this place".
 */
export interface Access {
  /** May the person do this at this place, under any role they hold now? */
  may(permission: Permission, place: Place): boolean;
  /** Does the person hold this permission at any place at all? Holding it somewhere is not holding it here. */
  holdsAnywhere(permission: Permission): boolean;
  /** The roles the person holds now, for the role switcher. A role the catalogue does not know is left out. */
  roles(): readonly HeldRole[];
  /** Refuses, in a sentence a person reads, unless the person may do this at this place. */
  mustAllow(permission: Permission, place: Place): void;
  /**
   * The Businesses of an office where the person may do this: `every`, or the Businesses, each once.
   * `every` means every Business that is not limited: for the limited ones, see `namedIn`.
   */
  businessesIn(permission: Permission, campusId: string): 'every' | readonly string[];
  /** How far the person may do this in an office: for a list, which shows only what they may see. */
  reachIn(permission: Permission, campusId: string): Reach;
  /**
   * The role an act is done as: the act is stamped with it.
   * It is the role the person picked, if that role can do this here; or, when none was picked, the only
   * role of theirs that can. Nobody is guessed: with several and none picked, the act is refused.
   */
  actingAs(permission: Permission, place: Place): Grant;
}

const notAllowedHere = () =>
  new Refusal(403, 'NOT_ALLOWED_HERE', 'You are not allowed to do this in this Business.');

const covers = (catalogue: Catalogue, grant: Grant, place: Place): boolean =>
  grant.campusId === place.campusId &&
  (grant.businessId === null
    ? place.limited !== true ||
      place.businessId === null ||
      catalogue.holds(grant.role, REACH_LIMITED)
    : grant.businessId === place.businessId);

/**
 * @param grants the roles the person holds now (`liveGrants`)
 * @param pickedAssignmentId the role the person is working in, if they said so
 */
export function accessOf(
  catalogue: Catalogue,
  grants: readonly Grant[],
  pickedAssignmentId?: string,
): Access {
  const fitting = (permission: Permission, place: Place): Grant[] =>
    grants.filter(
      (grant) => covers(catalogue, grant, place) && catalogue.holds(grant.role, permission),
    );

  const holdsAnywhere = (permission: Permission): boolean =>
    grants.some((grant) => catalogue.holds(grant.role, permission));

  return {
    may: (permission, place) => fitting(permission, place).length > 0,

    holdsAnywhere,

    roles: () =>
      grants.flatMap((grant) => {
        const label = catalogue.labelOf(grant.role);
        return label === undefined
          ? []
          : [{ ...grant, label, permissions: catalogue.permissionsOf(grant.role) }];
      }),

    mustAllow: (permission, place) => {
      if (fitting(permission, place).length === 0) throw notAllowedHere();
    },

    businessesIn: (permission, campusId) => {
      const there = grants.filter(
        (grant) => grant.campusId === campusId && catalogue.holds(grant.role, permission),
      );
      if (there.some((grant) => grant.businessId === null)) return 'every';
      return [...new Set(there.map((grant) => grant.businessId as string))];
    },

    reachIn: (permission, campusId) => {
      const there = grants.filter(
        (grant) => grant.campusId === campusId && catalogue.holds(grant.role, permission),
      );
      const whole = there.filter((grant) => grant.businessId === null);
      return {
        open: whole.length > 0,
        limited: whole.some((grant) => catalogue.holds(grant.role, REACH_LIMITED)),
        named: [...new Set(there.flatMap((grant) => grant.businessId ?? []))],
      };
    },

    actingAs: (permission, place) => {
      const able = fitting(permission, place);

      if (pickedAssignmentId !== undefined) {
        const picked = able.find((grant) => grant.assignmentId === pickedAssignmentId);
        if (picked !== undefined) return picked;
        if (!grants.some((grant) => grant.assignmentId === pickedAssignmentId)) {
          throw new Refusal(
            403,
            'ROLE_NOT_YOURS',
            'The role you picked is not yours any more. Pick your role again.',
          );
        }
        throw new Refusal(
          403,
          'WRONG_ROLE',
          'The role you are working in cannot do this here. If another of your roles can, switch to it and try again.',
        );
      }

      const [only, ...others] = able;
      if (only === undefined) throw notAllowedHere();
      if (others.length > 0) {
        throw new Refusal(
          400,
          'CHOOSE_ROLE',
          'You hold more than one role that can do this here. Pick the role you are working in, then try again.',
        );
      }
      return only;
    },
  };
}
