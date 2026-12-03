import knex, { type Knex } from 'knex';
import type { DbAddress, DbAdminSettings, DbSettings } from '../config';
import type { Secret } from '../secret';

/** Every table of Office lives in this one schema. Nothing goes in `public`. */
export const SCHEMA = 'office';

/** The two logins of Nihal's build guide (§3.2). Their names are fixed; their passwords come from the environment. */
export const LOGIN = {
  /** What the API uses for requests: it reads and writes rows, and cannot change a table. */
  app: 'office_app',
  /** Owns the tables and runs the migrations. The API never connects as this login. */
  admin: 'office_admin',
} as const;

/**
 * Knex prints a line of its own, with a stack, every time a connection cannot be made. The same failure
 * also reaches whoever asked for the connection, who reports it once, in plain words. So that one line of
 * Knex is dropped here. Everything else Knex has to say still shows.
 */
export const knexLog: Knex.Logger = {
  warn(message: unknown) {
    if (typeof message === 'string' && message.startsWith('Acquire connection error')) return;
    console.warn(message);
  },
};

/**
 * How long one statement of the API may run, and how long it may wait for a lock, before PostgreSQL
 * stops it. Without a limit, a statement that hangs holds one of the API's few connections until it
 * ends, and the office waits behind it. A statement that is stopped undoes its whole request.
 * Proposed to Nihal (question 22): the platform may set these on the login instead.
 */
export interface RequestLimits {
  statementMs: number;
  lockMs: number;
}
export const REQUEST_LIMITS: RequestLimits = { statementMs: 5000, lockMs: 2000 };

/** The part of a PostgreSQL connection that is used when one is opened. */
interface NewConnection {
  query(statement: string, done: (err: Error | null) => void): void;
}

function connect(
  address: DbAddress,
  user: string,
  password: Secret,
  label: string,
  most: number,
  limits?: RequestLimits,
): Knex {
  return knex({
    client: 'pg',
    log: knexLog,
    connection: {
      host: address.host,
      port: address.port,
      database: address.name,
      user,
      password: password.reveal(),
      // Shown in PostgreSQL's list of connections, so it is clear who holds each one.
      application_name: label,
    },
    // An unqualified table name is looked for in `office` and nowhere else.
    searchPath: [SCHEMA],
    // No connection is kept open while nothing is happening.
    pool: {
      min: 0,
      max: most,
      // Each new connection is given the limits once; every request on it then runs inside them.
      ...(limits === undefined
        ? {}
        : {
            afterCreate: (
              connection: NewConnection,
              done: (err: Error | null, connection: NewConnection) => void,
            ) => {
              connection.query(
                `set statement_timeout = ${Math.trunc(limits.statementMs)}; ` +
                  `set lock_timeout = ${Math.trunc(limits.lockMs)}`,
                (err) => done(err, connection),
              );
            },
          }),
    },
  });
}

/** The connection the API works through: the app login. One per server; close it with `destroy()`. */
export function connectAsApp(db: DbSettings, limits: RequestLimits = REQUEST_LIMITS): Knex {
  return connect(db, LOGIN.app, db.appPassword, 'office-server', 10, limits);
}

/** The connection for migrations and seeds: the admin login. Used by the `db:` commands and the tests only. */
export function connectAsAdmin(db: DbAdminSettings): Knex {
  return connect(db, LOGIN.admin, db.adminPassword, 'office-migrations', 2);
}
