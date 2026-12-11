import { Elysia, t } from "elysia";
import { config } from "./config";
import { timingSafeEqual } from "node:crypto";
import { db, nowIso } from "./db";
import { fetchScoreboardFor } from "./espn";
import { sendPush, vapidPublicKey } from "./push";
import { RULES, rateLimit } from "./rateLimit";
import { fightExists, getCurrentEventId, getEvent, listEvents, saveEvent } from "./repo";
import { syncStatus } from "./sync";

/* ----------------------------------------------------------------------------
 * Helpers
 * ------------------------------------------------------------------------- */

/** JSON with a weak ETag so polling clients (and CDNs) get cheap 304s. */
function cachedJson(request: Request, data: unknown, maxAge: number) {
  const body = JSON.stringify(data);
  const etag = `W/"${Bun.hash(body).toString(36)}"`;
  const headers = {
    "content-type": "application/json; charset=utf-8",
    etag,
    "cache-control": `public, max-age=${maxAge}, stale-while-revalidate=${maxAge * 3}`,
  };
  if (request.headers.get("if-none-match") === etag) return new Response(null, { status: 304, headers });
  return new Response(body, { headers });
}

const err = (status: number, error: string, message: string) =>
  new Response(JSON.stringify({ error, message }), { status, headers: { "content-type": "application/json" } });

const sha256 = (s: string) => new Bun.CryptoHasher("sha256").update(s).digest("hex");

function randomToken() {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return Buffer.from(bytes).toString("base64url");
}

/** Only real browser push services: stops the server from being used to POST to arbitrary URLs. */
const PUSH_HOSTS = [
  "fcm.googleapis.com",
  "android.googleapis.com",
  "updates.push.services.mozilla.com",
  "push.services.mozilla.com",
  "notify.windows.com",
  "push.apple.com",
];
function isPushEndpoint(endpoint: string) {
  try {
    const u = new URL(endpoint);
    return u.protocol === "https:" && PUSH_HOSTS.some((h) => u.hostname === h || u.hostname.endsWith(`.${h}`));
  } catch {
    return false;
  }
}

interface DeviceRow {
  id: string;
  token_hash: string;
  endpoint: string | null;
  p256dh: string | null;
  auth: string | null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Lazily load a card that we know about from the calendar but haven't fetched yet (max once per 10 min). */
const lazyLoads = new Map<string, number>();
async function ensureCard(id: string) {
  const ev = await getEvent(id);
  if (!ev || ev.hasCard) return ev;
  const last = lazyLoads.get(id) ?? 0;
  if (Date.now() - last < 10 * 60_000) return ev;
  lazyLoads.set(id, Date.now());
  try {
    const day = await fetchScoreboardFor(ev.startAt);
    const match = day.events.find((e) => e.id === id);
    if (match) await saveEvent(match);
  } catch (e) {
    console.warn("lazy card load failed", (e as Error).message);
  }
  return getEvent(id);
}

/* ----------------------------------------------------------------------------
 * Device auth: anonymous devices identified by `Authorization: Bearer <id>.<token>`
 * ------------------------------------------------------------------------- */

const sameHash = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

const deviceAuth = new Elysia({ name: "device-auth" }).derive({ as: "scoped" }, async ({ headers }) => {
  const raw = headers.authorization?.replace(/^Bearer\s+/i, "") ?? "";
  const dot = raw.indexOf(".");
  const id = raw.slice(0, dot);
  const token = raw.slice(dot + 1);
  if (dot < 0 || !UUID.test(id) || !token || token.length > 128) return { device: null };
  const [d] = await db.query<DeviceRow>(
    "SELECT id::text AS id, token_hash, endpoint, p256dh, auth FROM fight_alerts.devices WHERE id = $1",
    [id],
  );
  if (!d || !sameHash(d.token_hash, sha256(token))) return { device: null };
  return { device: d };
});

/* ----------------------------------------------------------------------------
 * Routes
 * ------------------------------------------------------------------------- */

const publicRoutes = new Elysia()
  .get("/health", () => ({ ok: true, database: db.kind, sync: syncStatus(), time: nowIso() }))

  .get(
    "/events",
    async ({ query, request }) =>
      cachedJson(request, await listEvents({ upcoming: query.when !== "past", limit: query.limit ?? 12 }), 60),
    {
      query: t.Object({
        when: t.Optional(t.Union([t.Literal("upcoming"), t.Literal("past")])),
        limit: t.Optional(t.Numeric({ minimum: 1, maximum: 50 })),
      }),
    },
  )

  .get("/events/current", async ({ request }) => {
    const id = await getCurrentEventId();
    if (!id) return err(404, "not_found", "No upcoming UFC event found yet. Check back soon.");
    const ev = await ensureCard(id);
    const live = ev?.state === "in" || ev?.liveFightId;
    return cachedJson(request, ev, live ? 5 : 30);
  })

  .get(
    "/events/:id",
    async ({ params, request }) => {
      const ev = await ensureCard(params.id);
      if (!ev) return err(404, "not_found", "Event not found");
      return cachedJson(request, ev, ev.state === "in" ? 5 : 30);
    },
    { params: t.Object({ id: t.String({ pattern: "^[0-9]{1,20}$" }) }) },
  )

  .get("/push/public-key", () => ({ publicKey: vapidPublicKey }));

const deviceRoutes = new Elysia()
  .use(deviceAuth)

  .post("/devices", async () => {
    const id = crypto.randomUUID();
    const token = randomToken();
    await db.query("INSERT INTO fight_alerts.devices (id, token_hash) VALUES ($1, $2)", [id, sha256(token)]);
    return { id, token: `${id}.${token}` };
  })

  // everything registered below requires a known device
  .onBeforeHandle(({ device }) => {
    if (!device) return err(401, "unauthorized", "Unknown device. Register again.");
  })

  .get("/me", async ({ device, set }) => {
    set.headers["cache-control"] = "private, no-store";
    const d = device!;
    // keep "last seen" roughly fresh without a write on every request
    await db.query(
      "UPDATE fight_alerts.devices SET seen_at = now() WHERE id = $1 AND seen_at < now() - interval '1 hour'",
      [d.id],
    );
    const follows = (
      await db.query<{ fight_id: string }>(
        "SELECT fight_id FROM fight_alerts.follows WHERE device_id = $1 ORDER BY created_at",
        [d.id],
      )
    ).map((r) => r.fight_id);
    return { id: d.id, push: !!d.endpoint, follows };
  })

  .put(
    "/me/push",
    async ({ device, body }) => {
      if (!isPushEndpoint(body.endpoint)) return err(400, "bad_endpoint", "That doesn't look like a browser push endpoint.");
      // an endpoint belongs to exactly one browser: move it if it was registered by another device id
      await db.tx(async (q) => {
        await q.query(
          "UPDATE fight_alerts.devices SET endpoint = NULL, p256dh = NULL, auth = NULL WHERE endpoint = $1 AND id <> $2",
          [body.endpoint, device!.id],
        );
        await q.query(
          "UPDATE fight_alerts.devices SET endpoint = $1, p256dh = $2, auth = $3, seen_at = now() WHERE id = $4",
          [body.endpoint, body.keys.p256dh, body.keys.auth, device!.id],
        );
      });
      return { push: true };
    },
    {
      body: t.Object({
        endpoint: t.String({ maxLength: 1024 }),
        keys: t.Object({
          p256dh: t.String({ minLength: 16, maxLength: 256 }),
          auth: t.String({ minLength: 8, maxLength: 64 }),
        }),
      }),
    },
  )

  .delete("/me/push", async ({ device }) => {
    await db.query("UPDATE fight_alerts.devices SET endpoint = NULL, p256dh = NULL, auth = NULL WHERE id = $1", [device!.id]);
    return { push: false };
  })

  .put(
    "/me/follows/:fightId",
    async ({ device, params }) => {
      const fight = await fightExists(params.fightId);
      if (!fight) return err(404, "not_found", "Fight not found");
      if (fight.state === "post") return err(409, "fight_over", "That fight is already over.");
      const [{ n }] = (await db.query<{ n: number }>(
        "SELECT count(*)::int AS n FROM fight_alerts.follows WHERE device_id = $1",
        [device!.id],
      )) as [{ n: number }];
      if (n >= config.maxFollowsPerDevice) return err(409, "too_many", "You're following a lot of fights already.");
      await db.query(
        "INSERT INTO fight_alerts.follows (device_id, fight_id) VALUES ($1, $2) ON CONFLICT DO NOTHING",
        [device!.id, params.fightId],
      );
      return { fightId: params.fightId, following: true };
    },
    { params: t.Object({ fightId: t.String({ pattern: "^[0-9]{1,20}$" }) }) },
  )

  .delete(
    "/me/follows/:fightId",
    async ({ device, params }) => {
      await db.query("DELETE FROM fight_alerts.follows WHERE device_id = $1 AND fight_id = $2", [device!.id, params.fightId]);
      return { fightId: params.fightId, following: false };
    },
    { params: t.Object({ fightId: t.String({ pattern: "^[0-9]{1,20}$" }) }) },
  )

  .post("/me/test-push", async ({ device }) => {
    const d = device!;
    if (!d.endpoint || !d.p256dh || !d.auth) return err(409, "no_push", "Notifications aren't enabled on this device.");
    const { sent, failures } = await sendPush([{ id: d.id, endpoint: d.endpoint, p256dh: d.p256dh, auth: d.auth }], {
      kind: "test",
      title: "🥊 You're all set",
      body: "This is what it looks like when one of your fights is about to start.",
      tag: "test",
      url: "/",
    });
    if (sent > 0) return { sent: true };

    // Tell the app *why*, so it can repair itself or show something useful.
    const f = failures[0];
    const status = f?.status ?? null;
    const code =
      status === 404 || status === 410
        ? "subscription_expired" // already removed on our side: the app should subscribe again
        : status === 401 || status === 403
          ? "push_rejected" // usually: subscription was made with different VAPID keys
          : status === 413
            ? "payload_too_large"
            : status === null
              ? "push_unreachable"
              : "push_failed";
    const host = new URL(d.endpoint).host;
    const message =
      code === "subscription_expired"
        ? "This device's notification subscription expired. Turn notifications on again."
        : code === "push_rejected"
          ? `The push service (${host}) rejected the message. If notifications were enabled before the server's keys changed, turn them off and on again.`
          : code === "push_unreachable"
            ? `Couldn't reach the push service (${host}).`
            : `The push service (${host}) answered ${status}.`;
    return { sent: false, error: code, status, message, detail: f?.reason ?? null };
  });

export const api = new Elysia({ prefix: "/api" })
  .use(
    rateLimit((req, path) => {
      const rules = [RULES.global];
      const m = req.method;
      if (m === "POST" && path === "/api/devices") rules.push(RULES.devices);
      else if (path === "/api/me/push" && m === "PUT") rules.push(RULES.push);
      else if (path === "/api/me/test-push") rules.push(RULES.testPush);
      else if (m !== "GET" && m !== "HEAD") rules.push(RULES.writes);
      return rules;
    }),
  )
  .use(publicRoutes)
  .use(deviceRoutes);
