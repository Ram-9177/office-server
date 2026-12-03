import dotenv from 'dotenv';
import { buildApp, type AppParts } from './app';
import { loadPublicKey } from './auth';
import { ConfigError, loadConfig, loadDbLocalSettings, type Config } from './config';
import { connectAsAdmin, connectAsApp } from './db/knex';
import { devPartsFor } from './dev/routes';

/** Starts the server. Everything else lives in `app.ts`, so the tests need no port. */
function main(): void {
  dotenv.config({ quiet: true });

  let config: Config;
  let parts: AppParts;
  try {
    config = loadConfig(process.env);
    parts = {
      auth: { publicKey: loadPublicKey(config.auth.publicKeyPath), moduleId: config.auth.moduleId },
      // No connection is opened here: the first request that needs the database opens one.
      db: connectAsApp(config.db),
    };
    // Development only: the dev page's sign-in stand-in and the test bench, whose clock the server then runs by.
    parts.dev = devPartsFor(config.nodeEnv, process.cwd(), () =>
      connectAsAdmin(loadDbLocalSettings(process.env)),
    );
    parts.clock = parts.dev?.bench?.bench.clock;
  } catch (err) {
    if (err instanceof ConfigError) {
      console.error(err.message);
      process.exit(1);
    }
    throw err;
  }

  const server = buildApp(parts).listen(config.port, () => {
    console.log(`office-server is listening on port ${config.port} (${config.nodeEnv})`);
  });

  // When the server is asked to stop: take no new calls, let the ones in hand finish, close the database.
  const stop = (): void => {
    server.close(() => {
      void Promise.all([parts.db.destroy(), parts.dev?.bench?.admin.destroy()]).finally(() =>
        process.exit(0),
      );
    });
  };
  process.once('SIGTERM', stop);
  process.once('SIGINT', stop);
}

main();
