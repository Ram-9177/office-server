import { createPrivateKey, type KeyObject } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { Vaults } from './vault';
import { microsoftGraphVaults } from './vault/graph';
import { standinVaults } from './vault/standin';
import { proxiesFrom } from './http/limits';
import dotenv from 'dotenv';
import { buildApp, type AppParts } from './app';
import { loadPublicKey } from './auth';
import { ConfigError, loadConfig, loadDbLocalSettings, type Config } from './config';
import { connectAsAdmin, connectAsApp } from './db/knex';
import { CAMPUS, ORG } from './db/seeds/people-and-structure';
import { devPartsFor } from './dev/routes';
import type { SignInParts } from './signin/routes';
import { findTextTools, useTextTools } from './text/tools';
import type { Knex } from 'knex';
import { systemClock } from './clock';
import { keyFrom } from './connections/seal';
import { useSealingKey } from './connections/store';
import { useOfficeUrl } from './signin/address';
import { connectedVaults } from './connections/vault';
import { instanceReader } from './setup/instance';
import { startTick } from './tick';
import { afterEachBeat } from './services/beat-jobs';
import { searchCanUseItsIndex } from './services/word-search';
import type { Office } from './signin/routes';

/**
 * The vault this server runs with: a folder on a laptop; Microsoft 365 as the server's file names it;
 * or, on a real server since Batch 16, as an admin connected it in Admin → Connections.
 */
function vaultFor(config: Config, db: Knex): Vaults {
  if (config.vault.kind === 'standin') {
    return standinVaults(path.resolve(process.cwd(), config.vault.dir));
  }
  if (config.microsoft !== undefined) return microsoftGraphVaults(config.microsoft);
  return connectedVaults(db);
}

/** The sign-in's parts, or nothing when it is off. The office: from the server's file, else the setup in the app. */
function signInFor(
  config: Config,
  devKey: KeyObject | undefined,
  instance: () => Promise<Office | undefined>,
): SignInParts | undefined {
  if (config.signIn !== undefined) {
    const { orgId, campusId } = config.signIn;
    const named = orgId !== undefined && campusId !== undefined ? { orgId, campusId } : undefined;
    return {
      privateKey: createPrivateKey(readFileSync(config.signIn.privateKeyPath, 'utf8')),
      office: named === undefined ? instance : () => Promise.resolve(named),
      passMinutes: config.signIn.passMinutes,
    };
  }
  if (devKey === undefined) return undefined;
  return {
    privateKey: devKey,
    office: () => Promise.resolve({ orgId: ORG.a, campusId: CAMPUS.aMain.id }),
    passMinutes: 480,
  };
}

/** Starts the server. Everything else lives in `app.ts`, so the tests need no port. */
function main(): void {
  dotenv.config({ quiet: true });

  let config: Config;
  let parts: AppParts;
  try {
    config = loadConfig(process.env);
    // What an admin pastes in Admin → Connections is sealed with the server's own key.
    const sealingKey = keyFrom(config.settingsKey.reveal());
    if (sealingKey === undefined)
      throw new ConfigError(['SETTINGS_KEY must be 32 bytes in base64.']);
    useSealingKey(sealingKey);
    useOfficeUrl(config.officeUrl);
    // No connection is opened here: the first request that needs the database opens one.
    const db = connectAsApp(config.db);
    const instance = instanceReader(db);
    parts = {
      auth: { publicKey: loadPublicKey(config.auth.publicKeyPath), moduleId: config.auth.moduleId },
      db,
      // The files: a folder of this machine on a laptop. Production's vault is Microsoft's.
      vault: vaultFor(config, db),
      // Batch 21: the proxies in front of the server, so a caller's own address is known for the limits:
      // 1 behind nginx (the usual in production), 2 behind CloudFront and nginx. OFFICE_PROXIES says.
      proxies: proxiesFrom(process.env.OFFICE_PROXIES, config.nodeEnv),
      // The first-visit setup page: the office and its first admin, made from the browser.
      setup: {
        db,
        clock: systemClock,
        instance,
        ...(config.setupToken === undefined ? {} : { token: config.setupToken }),
      },
    };
    // Development only: the dev page's sign-in stand-in and the test bench, whose clock the server then runs by.
    parts.dev = devPartsFor(config.nodeEnv, process.cwd(), () =>
      connectAsAdmin(loadDbLocalSettings(process.env)),
    );
    parts.clock = parts.dev?.bench?.bench.clock;
    // The office's own sign-in: from its settings; on a laptop, with the practice key, for the Head Office.
    parts.signIn = signInFor(config, parts.dev?.privateKey, instance);
    if (parts.clock !== undefined) parts.setup = { ...parts.setup!, clock: parts.clock };
    // OCR and old Office files: the programs this machine has (Tesseract, Poppler, LibreOffice).
    // Missing ones are simply not used: those files are then found by their title and tags.
    void findTextTools().then((tools) => {
      useTextTools(tools);
      const has = Object.entries(tools)
        .filter(([key, value]) => key !== 'languages' && value !== undefined)
        .map(([key]) => key);
      console.log(
        `Reading files with: ${has.join(', ') || 'no programs'}; OCR languages: ${tools.languages.join(', ') || 'none'}.`,
      );
    });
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
  // Batch 37: search uses its word indexes only when the database marks the word match leak-proof
  // (deploy/update.sh does it). Without it every search reads every paper: said once, loud, at start.
  if (parts.db !== undefined) {
    void searchCanUseItsIndex(parts.db).then((can) => {
      if (!can)
        console.warn(
          'Search will be slow: this database does not mark the word match leak-proof. ' +
            'Run deploy/update.sh as root (it does it), or ask the database superuser to run: ' +
            'alter function pg_catalog.ts_match_vq(tsvector, tsquery) leakproof',
        );
    });
  }

  // The heartbeat: Word saves come in by themselves, once a minute (Batch 17).
  const office = parts.signIn?.office;
  const heartbeat =
    parts.vault === undefined || office === undefined
      ? undefined
      : startTick({
          db: parts.db,
          vaults: parts.vault,
          clock: parts.clock ?? systemClock,
          office,
          afterBeat: afterEachBeat,
        });

  // When the server is asked to stop: take no new calls, let the ones in hand finish, close the database.
  const stop = (): void => {
    heartbeat?.stop();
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
