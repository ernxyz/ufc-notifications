import { SQL } from "bun";
import { config } from "./config";

/**
 * Postgres access.
 *  - DATABASE_URL set (Supabase in production) → Bun's built-in Postgres client.
 *  - otherwise → PGlite, an embedded Postgres, so local dev and tests need no setup.
 * Both speak the same SQL, so the rest of the app doesn't care which one it got.
 *
 * Every table lives in the `fight_alerts` schema, which Supabase does not expose through its
 * auto-generated REST API, and row level security is on as a second lock. Only this server,
 * connecting as the database owner, can read device push keys.
 */

export interface Queryable {
  query<T = Record<string, unknown>>(text: string, params?: unknown[]): Promise<T[]>;
}
export interface Db extends Queryable {
  exec(text: string): Promise<void>;
  tx<T>(fn: (q: Queryable) => Promise<T>): Promise<T>;
  close(): Promise<void>;
  kind: "postgres" | "pglite";
}

/** Timestamps come back as Date: hand the app ISO strings, like the API returns. */
function normalize<T>(rows: Record<string, unknown>[]): T[] {
  for (const row of rows) for (const k in row) if (row[k] instanceof Date) row[k] = (row[k] as Date).toISOString();
  return rows as T[];
}

/**
 * TLS for remote databases. Supabase signs with its own root CA, so:
 *  - DATABASE_CA_CERT=path/to/prod-ca-2021.crt → encrypted and certificate verified (verify-full)
 *  - otherwise → encrypted ("require"), like Supabase's own connection strings
 *  - an explicit ?sslmode= in the URL always wins; localhost gets no TLS.
 */
function tlsFor(url: string) {
  if (/[?&]sslmode=/.test(url)) return undefined;
  if (config.databaseCaCert) return Bun.file(config.databaseCaCert);
  if (/@(localhost|127\.0\.0\.1)[:/]/.test(url)) return false;
  return "require" as const;
}

async function connectPostgres(url: string): Promise<Db> {
  const sql = new SQL({
    url,
    max: config.dbPoolSize,
    // Supabase's transaction pooler (port 6543) can't use named prepared statements
    prepare: false,
    idleTimeout: 30,
    connectionTimeout: 15,
    tls: tlsFor(url),
  });
  const wrap = (s: SQL): Queryable => ({
    query: async (text, params = []) => normalize(await s.unsafe(text, params as any[])),
  });
  await sql.unsafe("SELECT 1");
  return {
    kind: "postgres",
    ...wrap(sql),
    exec: async (text) => void (await sql.unsafe(text)),
    tx: (fn) => sql.begin((tx) => fn(wrap(tx as unknown as SQL))) as Promise<any>,
    close: () => sql.close(),
  };
}

async function connectPglite(dataDir: string | undefined): Promise<Db> {
  const { PGlite } = await import("@electric-sql/pglite");
  const pg = new PGlite(dataDir);
  await pg.waitReady;
  const wrap = (q: { query: typeof pg.query }): Queryable => ({
    query: async (text, params = []) => normalize((await q.query(text, params)).rows as Record<string, unknown>[]),
  });
  return {
    kind: "pglite",
    ...wrap(pg),
    exec: async (text) => void (await pg.exec(text)),
    tx: (fn) => pg.transaction((tx) => fn(wrap(tx))),
    close: () => pg.close(),
  };
}

const SCHEMA = `
  CREATE SCHEMA IF NOT EXISTS fight_alerts;

  CREATE TABLE IF NOT EXISTS fight_alerts.meta (
    key   text PRIMARY KEY,
    value text NOT NULL
  );

  CREATE TABLE IF NOT EXISTS fight_alerts.events (
    id          text PRIMARY KEY,
    name        text NOT NULL,
    short_name  text,
    start_at    timestamptz NOT NULL,
    end_at      timestamptz,
    state       text NOT NULL DEFAULT 'pre' CHECK (state IN ('pre', 'in', 'post')),
    venue       jsonb,
    broadcast   text,
    link        text,
    has_card    boolean NOT NULL DEFAULT false,
    synced_at   timestamptz
  );
  CREATE INDEX IF NOT EXISTS events_start ON fight_alerts.events (start_at);

  CREATE TABLE IF NOT EXISTS fight_alerts.fights (
    id            text PRIMARY KEY,
    event_id      text NOT NULL REFERENCES fight_alerts.events (id) ON DELETE CASCADE,
    position      integer NOT NULL,
    segment       text NOT NULL,
    weight_class  text,
    rounds        integer,
    start_at      timestamptz,
    state         text NOT NULL DEFAULT 'pre' CHECK (state IN ('pre', 'in', 'post')),
    status_detail text,
    period        integer,
    clock         text,
    red           jsonb NOT NULL,
    blue          jsonb NOT NULL,
    winner        text,
    method        text,
    live_at       timestamptz,
    ended_at      timestamptz,
    updated_at    timestamptz NOT NULL DEFAULT now()
  );
  CREATE INDEX IF NOT EXISTS fights_event ON fight_alerts.fights (event_id, position);

  CREATE TABLE IF NOT EXISTS fight_alerts.devices (
    id          uuid PRIMARY KEY,
    token_hash  text NOT NULL,
    endpoint    text UNIQUE,
    p256dh      text,
    auth        text,
    created_at  timestamptz NOT NULL DEFAULT now(),
    seen_at     timestamptz NOT NULL DEFAULT now()
  );

  -- No foreign key to fights on purpose: when ESPN reshuffles a card we keep people's picks.
  CREATE TABLE IF NOT EXISTS fight_alerts.follows (
    device_id         uuid NOT NULL REFERENCES fight_alerts.devices (id) ON DELETE CASCADE,
    fight_id          text NOT NULL,
    created_at        timestamptz NOT NULL DEFAULT now(),
    next_notified_at  timestamptz,
    live_notified_at  timestamptz,
    PRIMARY KEY (device_id, fight_id)
  );
  CREATE INDEX IF NOT EXISTS follows_fight ON fight_alerts.follows (fight_id);

  ALTER TABLE fight_alerts.meta    ENABLE ROW LEVEL SECURITY;
  ALTER TABLE fight_alerts.events  ENABLE ROW LEVEL SECURITY;
  ALTER TABLE fight_alerts.fights  ENABLE ROW LEVEL SECURITY;
  ALTER TABLE fight_alerts.devices ENABLE ROW LEVEL SECURITY;
  ALTER TABLE fight_alerts.follows ENABLE ROW LEVEL SECURITY;
`;

async function connect(): Promise<Db> {
  const d = config.databaseUrl
    ? await connectPostgres(config.databaseUrl)
    : await connectPglite(config.pgliteDir === ":memory:" ? undefined : config.pgliteDir);
  await d.exec(SCHEMA);
  const where = d.kind === "postgres" ? new URL(config.databaseUrl!).hostname : (config.pgliteDir ?? "memory");
  console.log(`🗄️  Database: ${d.kind} (${where})`);
  return d;
}

export const db = await connect();

export const getMeta = async (key: string) =>
  (await db.query<{ value: string }>("SELECT value FROM fight_alerts.meta WHERE key = $1", [key]))[0]?.value;

export const setMeta = (key: string, value: string) =>
  db.query(
    "INSERT INTO fight_alerts.meta (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = excluded.value",
    [key, value],
  );

/** Insert-only variant: the first writer wins (used so two instances never generate different VAPID keys). */
export const setMetaIfMissing = async (key: string, value: string) => {
  await db.query("INSERT INTO fight_alerts.meta (key, value) VALUES ($1, $2) ON CONFLICT (key) DO NOTHING", [key, value]);
  return (await getMeta(key))!;
};

/** jsonb arrives parsed from both drivers, but be defensive. */
export const json = <T>(v: unknown): T => (typeof v === "string" ? JSON.parse(v) : v) as T;

export const nowIso = () => new Date().toISOString();
