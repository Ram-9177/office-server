import { route } from '../http/route';

/**
 * `GET /me`: who the caller is in the office: their name, and the roles they hold now, each with the
 * campus and office it is held in and what it lets them do. The web app builds the role switcher and
 * the menu from it. A person with no office role is refused, like on every other route.
 *
 * The name comes from the platform's copy of people. If the copy does not hold the person yet, the
 * name is empty and the screen says it is waiting; it is never made up.
 */
export const me = route({
  method: 'get',
  path: '/me',
  permission: 'office.me.view',
  kind: 'read',
  // About the caller, not about a office.
  place: 'anywhere',
  async work({ tx, user, access, now, clockStands }) {
    const held = access.roles();
    const person = await tx
      .withSchema('office')
      .table('shadow_users')
      .where('id', user.userId)
      .first<{ display_name: string } | undefined>('display_name');
    const campuses = await tx
      .withSchema('office')
      .table('shadow_campuses')
      .whereIn('id', [...new Set(held.map((role) => role.campusId))])
      .select<{ id: string; name: string }[]>('id', 'name');
    const campusName = new Map(campuses.map((campus) => [campus.id, campus.name]));
    // A role that names a Business says which: the switcher shows it by its name.
    const named = await tx
      .withSchema('office')
      .table('businesses')
      .whereIn(
        'id',
        held.flatMap((role) => role.businessId ?? []),
      )
      .select<{ id: string; code: string; name: string }[]>('id', 'code', 'name');
    const business = new Map(named.map((each) => [each.id, { code: each.code, name: each.name }]));

    return {
      status: 200,
      body: {
        person: { id: user.userId, name: person?.display_name ?? null },
        // Office's time, for the screen to show: never the time of the phone it is read on.
        time: { now: now.toISOString(), stands: clockStands },
        roles: held.map((role) => ({
          assignmentId: role.assignmentId,
          role: role.role,
          label: role.label,
          campusId: role.campusId,
          campusName: campusName.get(role.campusId) ?? null,
          businessId: role.businessId,
          business: role.businessId === null ? null : (business.get(role.businessId) ?? null),
          permissions: role.permissions,
        })),
      },
    };
  },
});
