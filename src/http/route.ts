import { VaultError, type Vault, type Vaults } from '../vault';
import type { Express, RequestHandler } from 'express';
import type { Knex } from 'knex';
import type { ZodType } from 'zod';
import {
  accessOf,
  liveGrants,
  refusalAtTheGate,
  type Catalogue,
  type Grant,
  type HeldRole,
  type Permission,
  type Place,
  type Reach,
} from '../access';
import type { PassUser } from '../auth';
import type { Clock } from '../clock';
import { writeHistory } from '../services/history';
import { OFFICE_SETTINGS, readSetting, SETTING_DEFAULTS } from '../services/settings';
import { Refusal } from './errors';
import { input, parseInput } from './input';
import { transactional, type Reply } from './transaction';

/**
 * A route is a definition, and this file is the only way one reaches the app (build guide §3.3: a check
 * on every route, and no open route except `/health`).
 *
 * A definition names the one permission the route asks for, says whether it reads or acts, gives the
 * shape of what it takes, and holds its work. `mountRoutes` wraps the work, in this order:
 *
 *   1. the pass check has already run, for every route, before any of this;
 *   2. the one transaction of the request, in the organisation and campus of the pass;
 *   3. the roles the person holds now, read fresh, by Office's clock;
 *   4. the gate: whoever holds the permission nowhere gets 403, before anything they sent is read;
 *   5. the input check: what was sent must fit the shape, or the person is told what to put right;
 *   6. the work. It asks "here?" for the office its record is in; an act also writes the history;
 *   7. two tripwires, so that a slip in a route fails loudly in its first test instead of leaking:
 *      a route that answers without having asked "here?", and an act that answers without a history row.
 */
export type Method = 'get' | 'post' | 'put' | 'patch' | 'delete';

/** "May the person do what this route does, here?" — asked by the work, for the place of its record. */
export interface RouteAccess {
  /** Refuses unless the person may do this route's thing at this place. For an act, it also settles the role it is done as. */
  requireAt: (place: Place) => void;
  /** The businesses of a campus where the person may do this route's thing: `every`, or the businesses. For lists. */
  businessesIn: (campusId: string) => 'every' | readonly string[];
  /** How far the person may do this route's thing in an office: open Businesses, limited ones, named ones. For lists. */
  reachIn: (campusId: string) => Reach;
  /** May the person do some other thing at a place? For a part of a record that only some may see. */
  may: (permission: Permission, place: Place) => boolean;
  /** The roles the person holds now, each with its name and what it lets them do. */
  roles: () => readonly HeldRole[];
}

/** What an act tells the history. Who, the role used, when and what was done are added by the wrapper. */
export interface Recorded {
  place: Place;
  /** The kind of record, as a key: `requisition`. */
  recordType: string;
  recordId: string;
  /** What changed, as names and values. */
  change: Record<string, unknown>;
}

export interface RouteContext<Params, Query, Body> {
  /** The transaction of this request. Every query goes through it. */
  tx: Knex.Transaction;
  /** Who is calling: the checked fields of the pass. */
  user: PassUser;
  /** The moment of this request, by Office's clock. One moment for the whole request. */
  now: Date;
  /** True only on the test bench, while its clock stands at a moment someone set. */
  clockStands: boolean;
  /** What was sent, checked: the ids in the address, the query, and the body. */
  params: Params;
  query: Query;
  body: Body;
  access: RouteAccess;
  /** For an act: writes its row in the history. The place must have been asked for with `requireAt`. */
  record: (entry: Recorded) => Promise<void>;
  /** For an act that found its work already done by the same person: says so, in place of a history row. */
  unchanged: () => void;
  /** For an act: the role it is done as at a place that was asked for with `requireAt`. */
  actingAt: (place: Place) => Grant;
  /** The vault of the caller's office: where its files live. */
  vault: Vault;
  /** Work to do once this request's changes are saved for good, and never if they were undone. */
  afterCommit: (later: () => Promise<void>) => void;
}

interface RouteSource<Params, Query, Body> {
  method: Method;
  /** The address, as Express writes it: `/requisitions/:id`. */
  path: string;
  /** The one permission this route asks for. It must be in the catalogue. */
  permission: Permission;
  /** `read` changes nothing and is a GET. `act` changes something: it is done as one role, and written in the history. */
  kind: 'read' | 'act';
  /**
   * `in-work` (the usual case): the work asks "here?" for the office or the campus of its record.
   * `anywhere`: holding the permission at any place is enough, because the route is about no office.
   */
  place?: 'in-work' | 'anywhere';
  /** The shape of what the route takes. Whatever is not named here is not taken. */
  input?: { params?: ZodType<Params>; query?: ZodType<Query>; body?: ZodType<Body> };
  work(context: RouteContext<Params, Query, Body>): Promise<Reply>;
}

/** What the wrapper is given once, for every route. */
export interface RouteParts {
  db: Knex;
  catalogue: Catalogue;
  clock: Clock;
  /** Where the files live. Without it, a route that needs a file answers that the vault is away. */
  vault?: Vaults;
  /** Told of a failure in work done after a request was saved. */
  report?: (err: unknown) => void;
  /**
   * Security, 10 Dec 2026: a login that can give logins or roles must have an authenticator. Until it
   * has one, only its own sign-in page (`/me...`) answers. On in production; tests switch it on.
   */
  adminsNeedAuthenticator?: boolean;
}

/** The permissions that can give someone else a way in: a login, a person, a role. */
const KEYS_TO_THE_OFFICE = [
  'office.login.manage',
  'office.person.manage',
  'office.role.give',
] as const;

/** A route, ready to be mounted. It is made by `route` and by nothing else. */
export interface RouteDefinition {
  readonly method: Method;
  readonly path: string;
  readonly permission: Permission;
  readonly kind: 'read' | 'act';
  readonly place: 'in-work' | 'anywhere';
  /** Does it say how the ids in its address are checked? */
  readonly checksParams: boolean;
  /** The handler Express runs for it. */
  handler(parts: RouteParts): RequestHandler;
}

/** The header in which the web app says which of the person's roles they are working in: the id of the assignment. */
export const ROLE_HEADER = 'x-office-role';

const key = (place: Place): string => `${place.campusId}/${place.businessId ?? ''}`;

/** Makes a route from its definition. The types of `params`, `query` and `body` follow the shapes given. */
export function route<Params = unknown, Query = unknown, Body = unknown>(
  source: RouteSource<Params, Query, Body>,
): RouteDefinition {
  const { method, path, permission, kind } = source;
  const place = source.place ?? 'in-work';
  const name = `${method.toUpperCase()} ${path}`;

  return {
    method,
    path,
    permission,
    kind,
    place,
    checksParams: source.input?.params !== undefined,
    handler: ({ db, catalogue, clock, vault: vaults, report, adminsNeedAuthenticator }) =>
      transactional(
        db,
        async ({ tx, user, req, afterCommit }) => {
          const now = clock.now();
          const sent = req.get(ROLE_HEADER);
          const picked =
            sent === undefined
              ? undefined
              : parseInput(
                  input.id('The role sent with this request cannot be read. Pick your role again.'),
                  sent,
                );
          const access = accessOf(catalogue, await liveGrants(tx, user.userId, now), picked);

          if (!access.holdsAnywhere(permission)) {
            throw await refusalAtTheGate(tx, catalogue, user.userId, permission, now);
          }

          if (
            adminsNeedAuthenticator === true &&
            path !== '/me' &&
            !path.startsWith('/me/') &&
            KEYS_TO_THE_OFFICE.some((each) => access.holdsAnywhere(each))
          ) {
            // A login of the office's own sign-in with no authenticator. A pass from elsewhere has no
            // login row here, and its own sign-in answers for it.
            const login = await tx
              .withSchema('office')
              .table('logins')
              .where('user_id', user.userId)
              .first<{ totp_secret: string | null } | undefined>('totp_secret');
            // Sri, 10 Dec: the office's choice, off unless the admin switches it on in Settings.
            const asked =
              login !== undefined && login.totp_secret === null
                ? ((await readSetting(
                    tx,
                    OFFICE_SETTINGS,
                    'signin.admin_needs_authenticator',
                    { campusId: user.campusId, businessId: null },
                    now,
                  )) ?? SETTING_DEFAULTS['signin.admin_needs_authenticator'])
                : false;
            if (asked) {
              throw new Refusal(
                403,
                'AUTHENTICATOR_NEEDED',
                'Your login can let people into the office, so it needs an authenticator app first. Open "Your sign-in" and set one up.',
              );
            }
          }

          const shapes = source.input ?? {};
          let params: unknown;
          if (shapes.params !== undefined) {
            const read = shapes.params.safeParse(req.params);
            // An id in the address that is not an id names nothing: the same answer as an address nobody has.
            if (!read.success)
              throw new Refusal(404, 'NOT_FOUND', 'There is nothing at this address.');
            params = read.data;
          }
          // What a route has no shape for never reaches its work.
          const query =
            shapes.query === undefined ? undefined : parseInput(shapes.query, req.query);
          const body = shapes.body === undefined ? undefined : parseInput(shapes.body, req.body);

          let asked = place === 'anywhere';
          let written = 0;
          let saidUnchanged = false;
          const roles = new Map<string, Grant>();
          const onlyAnAct = (what: string) => {
            if (kind !== 'act') throw new Error(`${name} is a read: ${what} is for an act.`);
          };
          const roleAt = (at: Place): Grant => {
            const grant = roles.get(key(at));
            if (grant === undefined) {
              throw new Error(`${name} used a place it had not asked for with requireAt.`);
            }
            return grant;
          };

          const reply = await source.work({
            tx,
            user,
            now,
            clockStands: clock.stands?.() ?? false,
            params: params as Params,
            query: query as Query,
            body: body as Body,
            access: {
              requireAt: (at) => {
                if (kind === 'act') roles.set(key(at), access.actingAs(permission, at));
                else access.mustAllow(permission, at);
                asked = true;
              },
              businessesIn: (campusId) => {
                asked = true;
                return access.businessesIn(permission, campusId);
              },
              reachIn: (campusId) => {
                asked = true;
                return access.reachIn(permission, campusId);
              },
              may: (other, at) => access.may(other, at),
              roles: () => access.roles(),
            },
            record: async (entry) => {
              onlyAnAct('record()');
              await writeHistory(tx, {
                orgId: user.orgId,
                place: entry.place,
                at: now,
                actorId: user.userId,
                as: roleAt(entry.place),
                act: permission,
                recordType: entry.recordType,
                recordId: entry.recordId,
                change: entry.change,
              });
              written += 1;
            },
            unchanged: () => {
              onlyAnAct('unchanged()');
              saidUnchanged = true;
            },
            actingAt: (at) => {
              onlyAnAct('actingAt()');
              return roleAt(at);
            },
            afterCommit,
            get vault(): Vault {
              if (vaults === undefined) {
                throw new VaultError('AWAY', 'This server was started without a vault.');
              }
              return vaults.of({ orgId: user.orgId, campusId: user.campusId });
            },
          });

          // Thrown, so the transaction is rolled back: nothing a faulty route did is kept.
          if (!asked) {
            throw new Error(`${name} answered without asking whether the person may do this here.`);
          }
          if (kind === 'act' && written === 0 && !saidUnchanged) {
            throw new Error(`${name} is an act, and answered without writing the history.`);
          }
          return reply;
        },
        report,
      ),
  };
}

/** A list of routes that cannot be mounted as it is. It says every problem at once. */
export class RouteError extends Error {
  constructor(readonly problems: string[]) {
    super(`The routes are not right:\n- ${problems.join('\n- ')}`);
    this.name = 'RouteError';
  }
}

const MARK = Symbol.for('office.route');

/** The definition a handler was made from, if this file made it. A test uses it to find a route nobody guards. */
export function definitionOf(handler: unknown): RouteDefinition | undefined {
  return typeof handler === 'function'
    ? (handler as { [MARK]?: RouteDefinition })[MARK]
    : undefined;
}

/**
 * Mounts the routes on the app. It refuses the whole list, before the server starts, if any route asks
 * for a permission the catalogue does not hold, reads with anything but a GET or acts with a GET,
 * acts on no place, takes an id in its address without saying how it is checked, takes the address of
 * `/health`, or has the same method and address as another.
 */
export function mountRoutes(
  app: Express,
  routes: readonly RouteDefinition[],
  parts: RouteParts,
): void {
  const problems: string[] = [];
  const seen = new Set<string>();
  for (const each of routes) {
    const name = `${each.method.toUpperCase()} ${each.path}`;
    const asksFor: string = each.permission;
    if (!parts.catalogue.knows(asksFor)) {
      problems.push(`${name} asks for "${asksFor}", which is not in the catalogue.`);
    }
    if (!each.path.startsWith('/') || each.path === '/health') {
      problems.push(`${name} cannot have that address.`);
    }
    if ((each.method === 'get') !== (each.kind === 'read')) {
      problems.push(`${name}: a read is a GET, and an act is never a GET.`);
    }
    if (each.kind === 'act' && each.place === 'anywhere') {
      problems.push(
        `${name} is an act, and an act always has a place: it cannot be for "anywhere".`,
      );
    }
    if (each.path.includes(':') && !each.checksParams) {
      problems.push(`${name} has an id in its address and does not say how it is checked.`);
    }
    // Two addresses that differ only in the name they give an id are the same address.
    const same = `${each.method} ${each.path.replace(/:[^/]+/g, ':')}`;
    if (seen.has(same)) problems.push(`${name} is there twice.`);
    seen.add(same);
  }
  if (problems.length > 0) throw new RouteError(problems);

  for (const each of routes) {
    const handler = each.handler(parts);
    Object.defineProperty(handler, MARK, { value: each });
    app[each.method](each.path, handler);
  }
}
