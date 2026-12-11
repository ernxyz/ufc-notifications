import * as webpush from "web-push";
import { config } from "./config";
import { db, getMeta, setMetaIfMissing } from "./db";

/* VAPID keys: taken from env, otherwise generated once and kept in the database so
 * existing browser subscriptions keep working across restarts and redeploys. */
async function loadVapid(): Promise<{ publicKey: string; privateKey: string }> {
  if (config.vapidPublicKey && config.vapidPrivateKey) {
    return { publicKey: config.vapidPublicKey, privateKey: config.vapidPrivateKey };
  }
  const stored = await getMeta("vapid");
  if (stored) return JSON.parse(stored);
  // insert-if-missing: if two instances boot at once, both end up with the same keys
  const saved = await setMetaIfMissing("vapid", JSON.stringify(webpush.generateVAPIDKeys()));
  console.log("🔑 Generated VAPID keys (stored in the database)");
  return JSON.parse(saved);
}

const vapid = await loadVapid();
webpush.setVapidDetails(config.vapidSubject, vapid.publicKey, vapid.privateKey);

export const vapidPublicKey = vapid.publicKey;

export interface PushPayload {
  title: string;
  body: string;
  tag: string;
  url: string;
  kind: "live" | "next" | "test";
  fightId?: string;
}

interface Target {
  id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
}

const dropSubscription = (id: string) =>
  db.query("UPDATE fight_alerts.devices SET endpoint = NULL, p256dh = NULL, auth = NULL WHERE id = $1", [id]);

export interface PushFailure {
  deviceId: string;
  /** HTTP status from the push service (Google / Apple / Mozilla / Microsoft), if it answered */
  status: number | null;
  /** what the push service said, trimmed */
  reason: string;
}

export async function sendPush(targets: Target[], payload: PushPayload, ttlSeconds = 15 * 60) {
  const body = JSON.stringify(payload);
  const dropped: string[] = [];
  const failures: PushFailure[] = [];
  let sent = 0;
  // small batches so a big fight night doesn't open thousands of sockets at once
  for (let i = 0; i < targets.length; i += 50) {
    const batch = targets.slice(i, i + 50);
    const results = await Promise.allSettled(
      batch.map((t) =>
        webpush.sendNotification({ endpoint: t.endpoint, keys: { p256dh: t.p256dh, auth: t.auth } }, body, {
          TTL: ttlSeconds,
          urgency: "high",
          topic: payload.tag.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 32),
        }),
      ),
    );
    results.forEach((r, j) => {
      if (r.status === "fulfilled") return void sent++;
      const e = r.reason as { statusCode?: number; body?: string; message?: string };
      const status = e?.statusCode ?? null;
      const reason = String(e?.body || e?.message || e).trim().slice(0, 300);
      const target = batch[j]!;
      failures.push({ deviceId: target.id, status, reason });
      // 404/410: the browser unsubscribed or the subscription expired, so it can never work again.
      // Anything else (e.g. 403) is logged, not deleted: a config problem on our side would
      // otherwise wipe every subscriber at once.
      if (status === 404 || status === 410) dropped.push(target.id);
      else console.warn(`push failed (${status ?? "no response"}) to ${new URL(target.endpoint).host}: ${reason}`);
    });
  }
  for (const id of dropped) await dropSubscription(id);
  return { sent, failures };
}

const CLAIM = {
  live: `UPDATE fight_alerts.follows SET live_notified_at = now()
         WHERE fight_id = $1 AND live_notified_at IS NULL
         RETURNING device_id::text AS id`,
  next: `UPDATE fight_alerts.follows SET next_notified_at = now()
         WHERE fight_id = $1 AND next_notified_at IS NULL AND live_notified_at IS NULL
         RETURNING device_id::text AS id`,
};

/**
 * Notify everyone following a fight, at most once per kind.
 * Rows are claimed first (UPDATE ... RETURNING) so overlapping syncs can never double-send.
 */
export async function notifyFollowers(fightId: string, kind: "live" | "next", payload: Omit<PushPayload, "kind" | "fightId">) {
  const claimed = (await db.query<{ id: string }>(CLAIM[kind], [fightId])).map((r) => r.id);
  if (!claimed.length) return 0;
  const targets = await db.query<Target>(
    `SELECT id::text AS id, endpoint, p256dh, auth FROM fight_alerts.devices
     WHERE id::text IN (SELECT jsonb_array_elements_text(($1::text)::jsonb)) AND endpoint IS NOT NULL`,
    [JSON.stringify(claimed)],
  );
  if (!targets.length) return 0;
  return (await sendPush(targets, { ...payload, kind, fightId })).sent;
}
