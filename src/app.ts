import { setupRouter, type SetupParts } from './setup/routes';
import { signInRouter, type SignInParts } from './signin/routes';
import { COSTLY, limiter, USUAL_LIMITS, type Limits } from './http/limits';
import express, { type Express } from 'express';
import type { Knex } from 'knex';
import { OFFICE_CATALOGUE, type Catalogue } from './access';
import { requirePass, type PassSettings, type RefusedBecause } from './auth';
import { benchRouter } from './dev/bench-routes';
import { benchVaultRouter } from './dev/bench-vault';
import { devRouter, type DevParts } from './dev/routes';
import { systemClock, type Clock } from './clock';
import { createErrorHandler, notFound } from './http/errors';
import { mountRoutes, type RouteDefinition } from './http/route';
import { OFFICE_ROUTES } from './routes';
import { healthRouter } from './routes/health';
import type { Vaults } from './vault';

/** What the app is built from. The tests give it their own parts; `index.ts` gives it the real ones. */
export interface AppParts {
  /** The connection of the app login. Every route works through it, inside the transaction of its request. */
  db: Knex;
  /** What a pass is checked against: the platform's public key, and Office's own module id. */
  auth: PassSettings;
  /** Where "now" comes from. The real time unless a test says otherwise. */
  clock?: Clock;
  /** Receives any failure a route did not handle. By default it goes to the console. */
  report?: (err: unknown) => void;
  /** Told why a pass was refused: the reason only, never the pass. By default nobody is told. */
  onRefusedPass?: (because: RefusedBecause) => void;
  /** The permissions and roles. Office's own unless a test brings a feature of its own. */
  catalogue?: Catalogue;
  /** The routes. Office's own unless a test brings a feature of its own. */
  routes?: readonly RouteDefinition[];
  /** Where the files live. Without it, a route that needs a file answers that the vault is away. */
  vault?: Vaults;
  /** The office's own sign-in. Without it, `/signin` does not exist and passes come from elsewhere. */
  signIn?: SignInParts;
  /** The first-visit setup page's addresses (Batch 16). Without it, `/setup` does not exist. */
  setup?: SetupParts;
  /** The stand-in for UOS's sign-in. Given only by a development server; see `src/dev/routes.ts`. */
  dev?: DevParts;
  /** How often one caller may knock (Batch 21). The usual counts unless a test gives its own. */
  limits?: Limits;
  /**
   * How many proxies stand in front of the server, so the caller's own address is read from
   * X-Forwarded-For: 1 behind nginx alone, 2 behind CloudFront and nginx. None in the tests.
   */
  proxies?: number;
}

/** The most a caller may send in one request. */
const BODY_LIMIT = '100kb';
/**
 * The editor's two saves only: a paper with its pictures (Batch 34). At most 20 pictures and 20 MB of
 * them are allowed in one paper (src/editor/picture.ts), as text 4/3 their size, plus the words.
 */
const EDITOR_BODY_LIMIT = '30mb';
const EDITOR_SAVES = [
  '/documents/:id/editable',
  '/inbox/written',
  '/documents/:id/draft',
  '/drafts/new',
];
/** The most one file may weigh on its way in. The office's own limit, a setting, is below this. */
export const FILE_LIMIT = '100mb';

/**
 * Builds the Express app without opening a port, so the tests can call it directly.
 *
 * The order matters. `GET /health` comes first: it is the only route that needs no pass.
 * Then the pass check. Everything after it can only be reached with a good pass, so an address
 * that does not exist answers 401 to a stranger and 404 only to someone who is signed in.
 * What a caller sent is read only after the pass check, and only up to a limit.
 * Then the routes, every one through `mountRoutes`, which gives each its permission check.
 */
export function buildApp(parts: AppParts): Express {
  const app = express();
  app.disable('x-powered-by');
  // Only the proxies we put there are believed about who is calling, never the caller itself.
  if (parts.proxies !== undefined && parts.proxies > 0) app.set('trust proxy', parts.proxies);
  const limits = parts.limits ?? USUAL_LIMITS;
  const byAddress = limiter('sign-in', limits.signIn, (req) => req.ip ?? 'unknown');
  // Signing in and the first password: only wrong tries count, so a whole office behind one address
  // is never locked out by people signing in well (UAT, 20 Dec 2026). The forgotten-password mail and
  // the setup page still count every call.
  const wrongTriesByAddress = limiter(
    'sign-in',
    limits.signIn,
    (req) => req.ip ?? 'unknown',
    Date.now,
    true,
  );

  app.use(healthRouter);
  if (parts.dev !== undefined) {
    // Development only: the dev page has no pass yet, so these two addresses come before the pass check.
    app.use(
      '/dev',
      devRouter({
        ...parts.dev,
        moduleId: parts.auth.moduleId,
        clock: parts.clock ?? systemClock,
      }),
    );
  }

  if (parts.setup !== undefined) {
    // The first-visit setup: nobody has a pass before the office exists, so it comes before the pass check.
    app.use('/setup', byAddress, setupRouter(parts.setup));
  }

  if (parts.signIn !== undefined) {
    // The office's own sign-in: whoever calls it has no pass yet, so it comes before the pass check.
    app.use(
      '/signin',
      (req, res, next) => {
        if (req.method !== 'POST') return next();
        return req.path === '/' || req.path === '/first'
          ? wrongTriesByAddress(req, res, next)
          : byAddress(req, res, next);
      },
      signInRouter({
        ...parts.signIn,
        db: parts.db,
        moduleId: parts.auth.moduleId,
        clock: parts.clock ?? systemClock,
      }),
    );
  }

  app.use(
    requirePass({
      ...parts.auth,
      clock: parts.clock ?? systemClock,
      onRefused: parts.onRefusedPass,
    }),
  );

  // Per person, after the pass check: every call, and the costly ones more tightly.
  app.use(limiter('every call', limits.everyCall, (req) => req.user?.userId ?? null));
  app.use(
    limiter('costly', limits.costly, (req) =>
      (req.method !== 'GET' || req.path.endsWith('/pdf')) && COSTLY.test(req.path)
        ? (req.user?.userId ?? null)
        : null,
    ),
  );
  app.use(EDITOR_SAVES, express.json({ limit: EDITOR_BODY_LIMIT }));
  app.use(express.json({ limit: BODY_LIMIT }));
  // A file comes in as its bytes, on the routes that take one, and as nothing else.
  app.use(express.raw({ type: 'application/octet-stream', limit: FILE_LIMIT }));
  if (parts.dev?.bench !== undefined) {
    // Development only: the test bench. It sits behind the pass check, like everything below.
    app.use(
      '/bench',
      benchRouter({
        ...parts.dev.bench,
        db: parts.db,
        privateKey: parts.dev.privateKey,
        moduleId: parts.auth.moduleId,
      }),
    );
  }
  if (parts.dev?.bench !== undefined && parts.vault !== undefined) {
    // Development only: the bench saves files as Word would, into the stand-in for the shared account.
    app.use(
      '/bench/vault',
      benchVaultRouter({ db: parts.db, vault: parts.vault, clock: parts.clock ?? systemClock }),
    );
  }
  mountRoutes(app, parts.routes ?? OFFICE_ROUTES, {
    db: parts.db,
    catalogue: parts.catalogue ?? OFFICE_CATALOGUE,
    clock: parts.clock ?? systemClock,
    vault: parts.vault,
    report: parts.report,
  });

  app.use(notFound);
  app.use(createErrorHandler(parts.report ?? ((err) => console.error(err))));
  return app;
}
