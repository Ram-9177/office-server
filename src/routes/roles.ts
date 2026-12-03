import { z } from 'zod';
import { OFFICE_CATALOGUE, refuseOwnWork } from '../access';
import { Refusal } from '../http/errors';
import { input, paged } from '../http/input';
import { route, type RouteDefinition } from '../http/route';
import { businesses, officeAsAWhole, type BusinessRow } from '../services/businesses';
import { pageOf } from '../services/reach';

/**
 * Who holds which role (the plan, "Roles and privileges").
 *
 * Only the admin gives a role or ends one, and every change is in the history. A role is held for the
 * whole office, or it names one Business: naming is how a person gets into a limited Business.
 * Nobody gives a role to themselves, and the office is never left without someone who can give roles.
 */
interface RoleRow {
  id: string;
  campus_id: string;
  user_id: string;
  role: string;
  business_id: string | null;
  starts_at: Date | null;
  ends_at: Date | null;
  display_name: string | null;
  business_code: string | null;
  business_name: string | null;
}

const isLive = (row: Pick<RoleRow, 'starts_at' | 'ends_at'>, now: Date): boolean =>
  (row.starts_at === null || row.starts_at <= now) && (row.ends_at === null || row.ends_at > now);

const show = (row: RoleRow, now: Date) => ({
  assignmentId: row.id,
  userId: row.user_id,
  name: row.display_name,
  role: row.role,
  label: OFFICE_CATALOGUE.labelOf(row.role) ?? row.role,
  business:
    row.business_id === null
      ? null
      : { id: row.business_id, code: row.business_code, name: row.business_name },
  startsAt: row.starts_at?.toISOString() ?? null,
  endsAt: row.ends_at?.toISOString() ?? null,
  live: isLive(row, now),
});

const moment = (sentence: string) => z.iso.datetime({ offset: true, error: sentence });
const roleKey = z.enum(OFFICE_CATALOGUE.roles as [string, ...string[]], {
  error: 'Pick a role from the list.',
});

export const ROLE_ROUTES: RouteDefinition[] = [
  route({
    method: 'get',
    path: '/people',
    permission: 'office.role.view',
    kind: 'read',
    input: {
      query: paged({
        q: z.string().trim().max(60, { error: 'Type fewer letters to search by.' }).optional(),
      }),
    },
    async work({ tx, user, query, access }) {
      access.requireAt(officeAsAWhole(user.campusId));
      const found = tx
        .withSchema('office')
        .table('shadow_users')
        .where('campus_id', user.campusId)
        .modify((q) => {
          if (query.q !== undefined && query.q !== '') {
            void q.whereRaw("display_name ilike '%' || ? || '%'", [
              query.q.replace(/[\\%_]/g, (special) => `\\${special}`),
            ]);
          }
        });
      const { total, rows } = await pageOf<{ id: string; display_name: string }>(
        found,
        query,
        ['display_name', 'id'],
        ['id', 'display_name'],
      );
      return {
        status: 200,
        body: {
          page: query.page,
          pageSize: query.pageSize,
          total,
          rows: rows.map((row) => ({ id: row.id, name: row.display_name })),
        },
      };
    },
  }),

  route({
    method: 'get',
    path: '/roles',
    permission: 'office.role.view',
    kind: 'read',
    input: {
      query: paged({
        userId: input.id('Pick a person from the list.').optional(),
        businessId: input.id('Pick a Business from the list.').optional(),
        show: z.enum(['live', 'all'], { error: 'Pick live or all.' }).default('live'),
      }),
    },
    async work({ tx, user, now, query, access }) {
      access.requireAt(officeAsAWhole(user.campusId));
      const found = tx
        .withSchema('office')
        .table('user_roles')
        .leftJoin('shadow_users', 'shadow_users.id', 'user_roles.user_id')
        .leftJoin('businesses', 'businesses.id', 'user_roles.business_id')
        .where('user_roles.campus_id', user.campusId)
        .modify((q) => {
          if (query.userId !== undefined) void q.where('user_roles.user_id', query.userId);
          if (query.businessId !== undefined) {
            void q.where('user_roles.business_id', query.businessId);
          }
          if (query.show === 'live') {
            void q
              .andWhere((dates) => {
                void dates
                  .whereNull('user_roles.starts_at')
                  .orWhere('user_roles.starts_at', '<=', now);
              })
              .andWhere((dates) => {
                void dates.whereNull('user_roles.ends_at').orWhere('user_roles.ends_at', '>', now);
              });
          }
        });
      const { total, rows } = await pageOf<RoleRow>(
        found,
        query,
        ['shadow_users.display_name', 'user_roles.created_at', 'user_roles.id'],
        [
          'user_roles.id',
          'user_roles.campus_id',
          'user_roles.user_id',
          'user_roles.role',
          'user_roles.business_id',
          'user_roles.starts_at',
          'user_roles.ends_at',
          'shadow_users.display_name',
          'businesses.code as business_code',
          'businesses.name as business_name',
        ],
      );
      return {
        status: 200,
        body: {
          page: query.page,
          pageSize: query.pageSize,
          total,
          roles: OFFICE_CATALOGUE.roles.map((key) => ({
            role: key,
            label: OFFICE_CATALOGUE.labelOf(key) ?? key,
          })),
          rows: rows.map((row) => show(row, now)),
        },
      };
    },
  }),

  route({
    method: 'post',
    path: '/roles',
    permission: 'office.role.give',
    kind: 'act',
    input: {
      body: z.strictObject({
        userId: input.id('Pick a person from the list.'),
        role: roleKey,
        businessId: input.id('Pick a Business from the list.').nullable().default(null),
        startsAt: moment('Give the moment the role starts as a date and a time.').optional(),
        endsAt: moment('Give the moment the role ends as a date and a time.').optional(),
      }),
    },
    async work({ tx, user, now, body, access, record }) {
      const office = officeAsAWhole(user.campusId);
      access.requireAt(office);
      refuseOwnWork(
        user.userId,
        body.userId,
        'You cannot give a role to yourself. Another admin must give it.',
      );

      const person = await tx
        .withSchema('office')
        .table('shadow_users')
        .where({ id: body.userId, campus_id: user.campusId })
        .first<{ id: string; display_name: string } | undefined>('id', 'display_name');
      if (person === undefined) {
        throw new Refusal(404, 'NOT_FOUND', 'There is no such person in this office.');
      }
      let business: BusinessRow | undefined;
      if (body.businessId !== null) {
        business = await businesses(tx)
          .where({ id: body.businessId, campus_id: user.campusId })
          .first<BusinessRow | undefined>();
        if (business === undefined) {
          throw new Refusal(404, 'NOT_FOUND', 'There is no such Business.');
        }
      }
      const startsAt = body.startsAt === undefined ? null : new Date(body.startsAt);
      const endsAt = body.endsAt === undefined ? null : new Date(body.endsAt);
      if (endsAt !== null && endsAt <= (startsAt ?? now)) {
        throw new Refusal(400, 'INVALID_INPUT', 'The role must end after it starts.');
      }

      const roles = () => tx.withSchema('office').table('user_roles');
      const same = await roles()
        .where({ user_id: body.userId, role: body.role, campus_id: user.campusId })
        .modify((q) => {
          if (body.businessId === null) void q.whereNull('business_id');
          else void q.where('business_id', body.businessId);
        })
        .andWhere((dates) => {
          void dates.whereNull('ends_at').orWhere('ends_at', '>', now);
        })
        .first<{ id: string } | undefined>('id');
      if (same !== undefined) {
        throw new Refusal(
          409,
          'ALREADY_EXISTS',
          `${person.display_name} already holds this role${business === undefined ? '' : ` for ${business.name}`}.`,
        );
      }

      const [made] = await roles()
        .insert({
          org_id: user.orgId,
          campus_id: user.campusId,
          user_id: body.userId,
          role: body.role,
          business_id: body.businessId,
          starts_at: startsAt,
          ends_at: endsAt,
        })
        .returning<{ id: string }[]>('id');
      if (made === undefined) throw new Error('The role was not written.');
      await record({
        place: office,
        recordType: 'role',
        recordId: made.id,
        change: {
          after: {
            userId: body.userId,
            role: body.role,
            businessId: body.businessId,
            startsAt: startsAt?.toISOString() ?? null,
            endsAt: endsAt?.toISOString() ?? null,
          },
        },
      });

      return {
        status: 201,
        body: show(
          {
            id: made.id,
            campus_id: user.campusId,
            user_id: body.userId,
            role: body.role,
            business_id: body.businessId,
            starts_at: startsAt,
            ends_at: endsAt,
            display_name: person.display_name,
            business_code: business?.code ?? null,
            business_name: business?.name ?? null,
          },
          now,
        ),
      };
    },
  }),

  route({
    method: 'post',
    path: '/roles/:id/end',
    permission: 'office.role.give',
    kind: 'act',
    input: { params: z.object({ id: input.id() }) },
    async work({ tx, user, now, params, access, record, unchanged }) {
      const office = officeAsAWhole(user.campusId);
      access.requireAt(office);

      const roles = () => tx.withSchema('office').table('user_roles');
      const found = await roles().where({ id: params.id, campus_id: user.campusId }).first<
        | {
            id: string;
            user_id: string;
            role: string;
            business_id: string | null;
            ends_at: Date | null;
          }
        | undefined
      >();
      if (found === undefined) throw new Refusal(404, 'NOT_FOUND', 'There is no such role.');
      if (found.ends_at !== null && found.ends_at <= now) {
        // It has ended already: the answer is the same, and nothing new is written.
        unchanged();
        return {
          status: 200,
          body: { assignmentId: found.id, endsAt: found.ends_at.toISOString() },
        };
      }

      // The office is never left without someone who can give roles.
      if (found.business_id === null && OFFICE_CATALOGUE.holds(found.role, 'office.role.give')) {
        const givers = OFFICE_CATALOGUE.roles.filter((key) =>
          OFFICE_CATALOGUE.holds(key, 'office.role.give'),
        );
        const others = await roles()
          .where('campus_id', user.campusId)
          .whereNull('business_id')
          .whereIn('role', givers)
          .whereNot('id', found.id)
          .andWhere((dates) => {
            void dates.whereNull('starts_at').orWhere('starts_at', '<=', now);
          })
          .andWhere((dates) => {
            void dates.whereNull('ends_at').orWhere('ends_at', '>', now);
          })
          .forUpdate()
          .select<{ id: string }[]>('id');
        if (others.length === 0) {
          throw new Refusal(
            409,
            'LAST_ADMIN',
            'This is the last role in the office that can give roles. Give it to someone else first.',
          );
        }
      }

      const [ended] = await roles()
        .where('id', found.id)
        .andWhere((dates) => {
          void dates.whereNull('ends_at').orWhere('ends_at', '>', now);
        })
        .update({ ends_at: now, updated_at: tx.fn.now() })
        .returning<{ id: string }[]>('id');
      if (ended === undefined) {
        unchanged();
        return { status: 200, body: { assignmentId: found.id, endsAt: now.toISOString() } };
      }
      await record({
        place: office,
        recordType: 'role',
        recordId: found.id,
        change: {
          before: { endsAt: found.ends_at?.toISOString() ?? null },
          after: { endsAt: now.toISOString() },
          userId: found.user_id,
          role: found.role,
          businessId: found.business_id,
        },
      });
      return { status: 200, body: { assignmentId: found.id, endsAt: now.toISOString() } };
    },
  }),
];
