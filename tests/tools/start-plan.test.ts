import { describe, expect, it } from 'vitest';
import { planStart } from '../../scripts/db/lib/start-plan';

describe('how db:up finds a database', () => {
  it('starts nothing when a database already answers on the port', () => {
    expect(planStart({ portOpen: true, hasDocker: true, hasMachinePostgres: true })).toEqual({
      tries: [],
    });
  });

  it('tries Docker first, as the build guide says', () => {
    expect(planStart({ portOpen: false, hasDocker: true, hasMachinePostgres: false })).toEqual({
      tries: ['docker'],
    });
  });

  it("then the machine's own PostgreSQL, for a cloud session where Docker cannot start or pull", () => {
    expect(planStart({ portOpen: false, hasDocker: true, hasMachinePostgres: true })).toEqual({
      tries: ['docker', 'machine'],
    });
    expect(planStart({ portOpen: false, hasDocker: false, hasMachinePostgres: true })).toEqual({
      tries: ['machine'],
    });
  });

  it('says what to do when there is nothing to start', () => {
    const plan = planStart({ portOpen: false, hasDocker: false, hasMachinePostgres: false });

    expect(plan.tries).toEqual([]);
    expect(plan.problem).toMatch(/Docker/);
    expect(plan.problem).toMatch(/npm run db:up/);
  });
});
