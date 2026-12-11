const num = (v: string | undefined, fallback: number) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : fallback;
};

export const config = {
  port: num(process.env.PORT, 3000),
  /** Interface to listen on. 0.0.0.0 = reachable from other devices on your network (and in containers). */
  host: process.env.HOST ?? "0.0.0.0",
  /** Supabase / Postgres connection string. When unset, an embedded Postgres (PGlite) is used. */
  databaseUrl: process.env.DATABASE_URL || undefined,
  /** Folder for the embedded Postgres when DATABASE_URL is not set (":memory:" for tests). */
  pgliteDir: process.env.PGLITE_DIR ?? "data/pglite",
  dbPoolSize: num(process.env.DB_POOL_SIZE, 5),
  /** Optional CA certificate (Supabase: Project Settings → Database → SSL) for full TLS verification. */
  databaseCaCert: process.env.DATABASE_CA_CERT || undefined,
  /** Comma separated list of allowed origins for CORS. Empty = same origin only (plus localhost in dev). */
  corsOrigins: (process.env.CORS_ORIGINS ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean),
  /** Set to 1 when running behind a reverse proxy / CDN so the real client IP is read from headers. */
  trustProxy: process.env.TRUST_PROXY === "1",
  /** Contact for push services (required by the Web Push spec). */
  vapidSubject: process.env.VAPID_SUBJECT ?? "mailto:admin@example.com",
  vapidPublicKey: process.env.VAPID_PUBLIC_KEY,
  vapidPrivateKey: process.env.VAPID_PRIVATE_KEY,
  /** Folder with the built client (served by this server in production). */
  clientDist: process.env.CLIENT_DIST ?? "../client/dist",
  /** How often to poll ESPN when nothing is happening (ms). */
  idlePollMs: num(process.env.IDLE_POLL_MS, 10 * 60_000),
  /** How often to poll ESPN while an event is live or about to start (ms). */
  livePollMs: num(process.env.LIVE_POLL_MS, 20_000),
  /** Max fights a single device can follow. */
  maxFollowsPerDevice: 150,
  isDev: process.env.NODE_ENV !== "production",
};
