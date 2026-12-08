import { z } from 'zod';
import { keyFrom } from './connections/seal';
import { Secret } from './secret';

/** The names the server itself reads from the environment. */
export const SERVER_ENV_NAMES = [
  'NODE_ENV',
  'PORT',
  'DB_HOST',
  'DB_PORT',
  'DB_NAME',
  'DB_APP_PASSWORD',
  'AUTH_PUBLIC_KEY_PATH',
  'MODULE_ID',
  'VAULT',
  'VAULT_DIR',
  'OFFICE_STAGE',
  'OFFICE_URL',
  'SIGNIN_PRIVATE_KEY_PATH',
  'OFFICE_ORG_ID',
  'OFFICE_CAMPUS_ID',
  'SIGNIN_PASS_MINUTES',
  'MS_TENANT_ID',
  'MS_CLIENT_ID',
  'MS_CLIENT_SECRET',
  'MS_SITE_ID',
  'MS_DRIVE_ID',
  'MS_GRAPH_BASE_URL',
  'MS_AUTH_BASE_URL',
  'AI_PROVIDER',
  'AI_API_KEY',
  'AI_MODEL',
  'AI_BASE_URL',
  'SETTINGS_KEY',
  'SETUP_TOKEN',
] as const;
/** The names only the `db:` commands and the tests read. The server never sees them. */
export const TOOL_ENV_NAMES = [
  'DB_TEST_NAME',
  'DB_ADMIN_PASSWORD',
  'DB_SUPERUSER_PASSWORD',
] as const;
/** Every name read from the environment. `.env.example` lists exactly these. */
export const ENV_NAMES = [...SERVER_ENV_NAMES, ...TOOL_ENV_NAMES] as const;
type EnvName = (typeof ENV_NAMES)[number];
type Env = Record<string, string | undefined>;

export type NodeEnv = 'development' | 'test' | 'production';

/** Where the database is. */
export interface DbAddress {
  host: string;
  port: number;
  name: string;
}

/** What the server needs to reach the database: the address, and the password of the app login. */
export interface DbSettings extends DbAddress {
  appPassword: Secret;
}

/** What a migration needs: the address, and the password of the admin login. */
export interface DbAdminSettings extends DbAddress {
  adminPassword: Secret;
}

/** What the practice database of a laptop or a test machine needs: all three logins and both databases. */
export interface DbLocalSettings extends DbAddress {
  testName: string;
  appPassword: Secret;
  adminPassword: Secret;
  superuserPassword: Secret;
}

/** What the server needs to check a pass (build guide §3.1). */
export interface AuthSettings {
  /** The file that holds the public key passes are checked against. */
  publicKeyPath: string;
  /** Office's own module id. A pass must carry it. */
  moduleId: string;
}

/**
 * Where the files live. `standin` keeps them in a folder of this machine, for development and tests.
 * `microsoft` is the one shared Microsoft 365 account's SharePoint site (its own batch).
 */
export type VaultSettings = { kind: 'standin'; dir: string } | { kind: 'microsoft' };

/**
 * The office's own sign-in. Off when its private key is not named: then passes come only from the
 * platform (or, on a laptop, from the dev page). One server serves one office.
 */
export interface SignInSettings {
  privateKeyPath: string;
  /** The office, when the server's file names it. Otherwise it comes from the setup in the app. */
  orgId?: string;
  campusId?: string;
  passMinutes: number;
}

export interface MicrosoftVaultSettings {
  tenantId: string;
  clientId: string;
  clientSecret: Secret;
  siteId?: string;
  driveId: string;
  graphBaseUrl: string;
  authBaseUrl: string;
}

export interface AiSettings {
  provider: 'standin' | 'claude' | 'openai' | 'gemini';
  apiKey?: Secret;
  model: string;
  baseUrl?: string;
}

export interface Config {
  nodeEnv: NodeEnv;
  port: number;
  db: DbSettings;
  auth: AuthSettings;
  vault: VaultSettings;
  microsoft?: MicrosoftVaultSettings;
  ai: AiSettings;
  signIn?: SignInSettings;
  /** Seals what an admin pastes in Admin → Connections. Never leaves the server. */
  settingsKey: Secret;
  /** The office's own https address (`OFFICE_URL`), for links the app mails. */
  officeUrl?: string;
  /** Opens the first-visit setup page. Without it, the office cannot be set up from the app. */
  setupToken?: Secret;
}

/** Thrown when the environment is wrong. The message names what to fix and never repeats a value. */
export class ConfigError extends Error {
  constructor(problems: string[], what = 'The server cannot start.') {
    super(
      [
        `${what} Fix these settings (the names are in .env.example):`,
        ...problems.map((problem) => `  - ${problem}`),
      ].join('\n'),
    );
    this.name = 'ConfigError';
  }
}

/** A fresh copy on a laptop sets only its passwords, so development and test fall back to these. */
const LOCAL = {
  port: 3000,
  dbHost: '127.0.0.1',
  dbPort: 5432,
  dbName: 'office_dev',
  dbTestName: 'office_test',
  // The public half of the key pair "npm run auth:keys" makes on a laptop.
  publicKeyPath: 'keys/dev-public.pem',
  // What a laptop calls Office. The real value comes from the platform (question 9 in docs/README.md).
  moduleId: 'office',
  // On a laptop the files are kept in this folder, which is never in Git.
  vault: 'standin' as const,
  vaultDir: '.vault',
  // Seals pasted keys on a laptop and in the tests. A real server makes its own at install.
  settingsKey: Buffer.alloc(32, 7).toString('base64'),
};
const TOOLS = 'The database command cannot run.';
const NAME_RULE = 'a plain name: a small letter, then small letters, digits and underscores';

const nodeEnvSchema = z.enum(['development', 'test', 'production']);
const portSchema = z
  .string()
  .regex(/^\d{1,5}$/)
  .transform(Number)
  .pipe(z.number().int().min(1).max(65535));
/** A host name or an address: letters, digits, dots, hyphens, colons. No space, no slash, no scheme. */
const hostSchema = z.string().regex(/^[A-Za-z0-9.:-]{1,253}$/);
/** A path to a file. Any text on one line; whether the file is right is checked when it is read. */
const pathSchema = z.string().regex(/^[^\r\n]{1,1024}$/);
const vaultSchema = z.enum(['standin', 'microsoft']);
/** A module id: letters, digits, dots, hyphens, underscores and colons, with no space. */
const moduleIdSchema = z.string().regex(/^[A-Za-z0-9._:-]{1,128}$/);
/** A plain PostgreSQL name: a small letter, then small letters, digits and underscores, 63 at most. */
const dbNameSchema = z.string().regex(/^[a-z][a-z0-9_]{0,62}$/);

/** Reads one environment and collects every problem, so they can be fixed in one go. */
class Reader {
  readonly problems: string[] = [];
  readonly nodeEnv: NodeEnv;

  constructor(private readonly env: Env) {
    const parsed = nodeEnvSchema.safeParse(this.read('NODE_ENV') ?? 'development');
    if (!parsed.success) {
      this.problems.push('NODE_ENV must be development, test or production.');
    }
    this.nodeEnv = parsed.success ? parsed.data : 'development';
  }

  /** An empty value counts as not set, as in a copied `.env.example`. */
  read(name: EnvName): string | undefined {
    const value = this.env[name]?.trim();
    return value === undefined || value === '' ? undefined : value;
  }

  /** A value that has a local default. In production nothing is assumed. */
  value<T>(name: EnvName, schema: z.ZodType<T>, local: T, mustBe: string): T {
    const raw = this.read(name);
    if (raw === undefined) {
      if (this.nodeEnv === 'production') {
        this.problems.push(`${name} is missing. In production nothing is assumed.`);
      }
      return local;
    }
    const parsed = schema.safeParse(raw);
    if (!parsed.success) {
      this.problems.push(`${name} must be ${mustBe}.`);
      return local;
    }
    return parsed.data;
  }

  /** A value that is never needed in production, so it has a default everywhere. */
  optional<T>(name: EnvName, schema: z.ZodType<T>, usual: T, mustBe: string): T {
    const raw = this.read(name);
    if (raw === undefined) return usual;
    const parsed = schema.safeParse(raw);
    if (!parsed.success) {
      this.problems.push(`${name} must be ${mustBe}.`);
      return usual;
    }
    return parsed.data;
  }

  /** A password. It has no default anywhere: no password is ever written in the code or in Git. */
  password(name: EnvName): Secret {
    const raw = this.read(name);
    if (raw === undefined) {
      this.problems.push(
        this.nodeEnv === 'production'
          ? `${name} is missing. In production nothing is assumed.`
          : `${name} is missing. On a laptop, run "npm run db:up": it writes .env with a password for that machine.`,
      );
    }
    return new Secret(raw ?? '');
  }

  address(): DbAddress {
    return {
      host: this.value(
        'DB_HOST',
        hostSchema,
        LOCAL.dbHost,
        'a host name or an address, with no space and no slash',
      ),
      port: this.value('DB_PORT', portSchema, LOCAL.dbPort, 'a whole number from 1 to 65535'),
      name: this.value('DB_NAME', dbNameSchema, LOCAL.dbName, NAME_RULE),
    };
  }

  done(what?: string): void {
    if (this.problems.length > 0) {
      throw new ConfigError(this.problems, what);
    }
  }
}

const uuidSchema = z.uuid();
const minutesSchema = z
  .string()
  .regex(/^\d{1,4}$/)
  .transform(Number)
  .pipe(z.number().int().min(5).max(1440));

const urlSchema = z.string().url();

/** Reads Microsoft Graph credentials when any Microsoft setting is configured. */
function readMicrosoft(reader: Reader): MicrosoftVaultSettings | undefined {
  const tenantId = reader.read('MS_TENANT_ID');
  const clientId = reader.read('MS_CLIENT_ID');
  const clientSecret = reader.read('MS_CLIENT_SECRET');
  const driveId = reader.read('MS_DRIVE_ID');
  const siteId = reader.read('MS_SITE_ID');
  const graphBaseUrl = reader.optional(
    'MS_GRAPH_BASE_URL',
    urlSchema,
    'https://graph.microsoft.com/v1.0',
    'a full URL',
  );
  const authBaseUrl = reader.optional(
    'MS_AUTH_BASE_URL',
    urlSchema,
    'https://login.microsoftonline.com',
    'a full URL',
  );
  const anySet =
    tenantId !== undefined ||
    clientId !== undefined ||
    clientSecret !== undefined ||
    driveId !== undefined ||
    siteId !== undefined;
  if (!anySet) return undefined;
  if (tenantId === undefined) reader.problems.push('MS_TENANT_ID is missing.');
  if (clientId === undefined) reader.problems.push('MS_CLIENT_ID is missing.');
  if (clientSecret === undefined) reader.problems.push('MS_CLIENT_SECRET is missing.');
  if (driveId === undefined) reader.problems.push('MS_DRIVE_ID is missing.');
  return {
    tenantId: tenantId ?? '',
    clientId: clientId ?? '',
    clientSecret: new Secret(clientSecret ?? ''),
    driveId: driveId ?? '',
    ...(siteId === undefined ? {} : { siteId }),
    graphBaseUrl,
    authBaseUrl,
  };
}

const aiProviderSchema = z.enum(['standin', 'claude', 'openai', 'gemini']);

function readAi(reader: Reader): AiSettings {
  const provider = reader.optional(
    'AI_PROVIDER',
    aiProviderSchema,
    'standin',
    'standin, claude, openai or gemini',
  );
  const rawKey = reader.read('AI_API_KEY');
  const model = reader.optional('AI_MODEL', pathSchema, 'gpt-4o-mini', 'a valid model name');
  const baseUrl = reader.read('AI_BASE_URL');
  if (baseUrl !== undefined && !urlSchema.safeParse(baseUrl).success) {
    reader.problems.push('AI_BASE_URL must be a full URL.');
  }
  if (provider !== 'standin' && rawKey === undefined) {
    reader.problems.push('AI_API_KEY is missing when AI_PROVIDER is not standin.');
  }
  return {
    provider,
    ...(rawKey === undefined ? {} : { apiKey: new Secret(rawKey) }),
    model,
    ...(baseUrl === undefined ? {} : { baseUrl }),
  };
}

/** The sign-in's settings: all of them, or none. Its key, when named, must sit beside the public key's pair. */
function readSignIn(reader: Reader): SignInSettings | undefined {
  const privateKeyPath = reader.read('SIGNIN_PRIVATE_KEY_PATH');
  if (privateKeyPath === undefined) {
    for (const name of ['OFFICE_ORG_ID', 'OFFICE_CAMPUS_ID', 'SIGNIN_PASS_MINUTES'] as const) {
      if (reader.read(name) !== undefined) {
        reader.problems.push(
          `${name} is set, but SIGNIN_PRIVATE_KEY_PATH is not: set both, or neither.`,
        );
      }
    }
    return undefined;
  }
  const orgId = reader.read('OFFICE_ORG_ID');
  const campusId = reader.read('OFFICE_CAMPUS_ID');
  // Both, or neither: with neither, the office comes from the setup in the app.
  if ((orgId === undefined) !== (campusId === undefined)) {
    reader.problems.push('Set OFFICE_ORG_ID and OFFICE_CAMPUS_ID together, or neither.');
  }
  for (const [name, raw] of [
    ['OFFICE_ORG_ID', orgId],
    ['OFFICE_CAMPUS_ID', campusId],
  ] as const) {
    if (raw !== undefined && !uuidSchema.safeParse(raw).success) {
      reader.problems.push(`${name} must be the id of the office, as a UUID.`);
    }
  }
  const named = orgId !== undefined && campusId !== undefined;
  return {
    privateKeyPath: pathSchema.safeParse(privateKeyPath).success ? privateKeyPath : '',
    ...(named ? { orgId, campusId } : {}),
    passMinutes: reader.optional(
      'SIGNIN_PASS_MINUTES',
      minutesSchema,
      480,
      'a whole number of minutes from 5 to 1440',
    ),
  };
}

/**
 * Reads and checks the environment of the server. Call it once, at start.
 * In development and test a missing value falls back to a local default; a password never does.
 * In production nothing is assumed: a missing value refuses to start.
 */
export function loadConfig(env: Env): Config {
  const reader = new Reader(env);
  const port = reader.value('PORT', portSchema, LOCAL.port, 'a whole number from 1 to 65535');
  const db: DbSettings = { ...reader.address(), appPassword: reader.password('DB_APP_PASSWORD') };
  const auth: AuthSettings = {
    publicKeyPath: reader.value(
      'AUTH_PUBLIC_KEY_PATH',
      pathSchema,
      LOCAL.publicKeyPath,
      'the path of one file',
    ),
    moduleId: reader.value(
      'MODULE_ID',
      moduleIdSchema,
      LOCAL.moduleId,
      'letters, digits, dots, hyphens, underscores or colons, with no space',
    ),
  };
  const kind = reader.value('VAULT', vaultSchema, LOCAL.vault, 'standin or microsoft');
  const dir = reader.optional('VAULT_DIR', pathSchema, LOCAL.vaultDir, 'the path of one folder');
  // Staging alone may keep its made-up files on its own disk (6 Dec, Sri): its database is refilled
  // with made-up papers, which would otherwise have nowhere to live until Microsoft is connected.
  const staging = reader.read('OFFICE_STAGE') === 'staging';
  if (kind === 'standin' && reader.nodeEnv === 'production' && !staging) {
    reader.problems.push(
      'VAULT is standin. In production the files must live in the Microsoft 365 account: set VAULT to microsoft.',
    );
  }
  const microsoft = readMicrosoft(reader);
  const ai = readAi(reader);
  const signIn = readSignIn(reader);
  const rawKey = reader.value('SETTINGS_KEY', z.string(), LOCAL.settingsKey, '32 bytes in base64');
  if (keyFrom(rawKey) === undefined) {
    reader.problems.push('SETTINGS_KEY must be 32 bytes in base64 (openssl rand -base64 32).');
  }
  // The office's own address, for links the app mails (8 Dec): https only, a site and nothing else.
  const officeUrl = reader.read('OFFICE_URL');
  if (officeUrl !== undefined && !/^https:\/\/[a-z0-9.-]+(:\d+)?\/?$/i.test(officeUrl)) {
    reader.problems.push(
      'OFFICE_URL must be the office’s own https address and nothing more, like https://office.smru.edu.in',
    );
  }
  const setupToken = reader.read('SETUP_TOKEN');
  if (setupToken !== undefined && setupToken.length < 32) {
    reader.problems.push('SETUP_TOKEN must be at least 32 letters long (openssl rand -hex 24).');
  }
  reader.done();
  return {
    nodeEnv: reader.nodeEnv,
    port,
    db,
    auth,
    vault: kind === 'standin' ? { kind, dir } : { kind },
    ...(microsoft === undefined ? {} : { microsoft }),
    ai,
    ...(signIn === undefined ? {} : { signIn }),
    settingsKey: new Secret(rawKey),
    ...(officeUrl === undefined ? {} : { officeUrl }),
    ...(setupToken === undefined ? {} : { setupToken: new Secret(setupToken) }),
  };
}

/** What `npm run db:migrate` reads: the admin login. It may run anywhere, production included. */
export function loadDbAdminSettings(env: Env): DbAdminSettings {
  const reader = new Reader(env);
  const settings: DbAdminSettings = {
    ...reader.address(),
    adminPassword: reader.password('DB_ADMIN_PASSWORD'),
  };
  reader.done(TOOLS);
  return settings;
}

/**
 * What the practice database reads: `db:up`, `db:seed`, `db:reset` and the tests.
 * It refuses production: made-up data and a database that may be wiped do not belong there.
 * The test database is wiped at the start of every test run, so its name must end in `_test`
 * and must not be the practice database.
 */
export function loadDbLocalSettings(env: Env): DbLocalSettings {
  const reader = new Reader(env);
  if (reader.nodeEnv === 'production') {
    throw new ConfigError(
      [
        'NODE_ENV is production. The practice database, its made-up data and its reset never run there.',
      ],
      TOOLS,
    );
  }
  const address = reader.address();
  const testName = reader.value('DB_TEST_NAME', dbNameSchema, LOCAL.dbTestName, NAME_RULE);
  if (!testName.endsWith('_test')) {
    reader.problems.push(
      'DB_TEST_NAME must end in _test: the tests wipe that database at every run.',
    );
  } else if (testName === address.name) {
    reader.problems.push(
      'DB_TEST_NAME must not be the same as DB_NAME: the tests wipe that database at every run.',
    );
  }
  const settings: DbLocalSettings = {
    ...address,
    testName,
    appPassword: reader.password('DB_APP_PASSWORD'),
    adminPassword: reader.password('DB_ADMIN_PASSWORD'),
    superuserPassword: reader.password('DB_SUPERUSER_PASSWORD'),
  };
  reader.done(TOOLS);
  return settings;
}
