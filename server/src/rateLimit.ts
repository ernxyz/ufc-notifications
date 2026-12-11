import { Elysia } from "elysia";
import { config } from "./config";

/**
 * In-memory sliding-window-ish (fixed window per key) rate limiter.
 * Good enough for a single instance; buckets are keyed by client IP + rule name.
 */

interface Rule {
  name: string;
  max: number;
  windowMs: number;
}

const buckets = new Map<string, { count: number; reset: number }>();

setInterval(() => {
  const now = Date.now();
  for (const [k, b] of buckets) if (b.reset <= now) buckets.delete(k);
}, 60_000).unref?.();

export function clientIp(request: Request, server: { requestIP(r: Request): { address: string } | null } | null) {
  if (config.trustProxy) {
    const h = request.headers;
    const fwd =
      h.get("cf-connecting-ip") ??
      h.get("fly-client-ip") ??
      h.get("x-real-ip") ??
      h.get("x-forwarded-for")?.split(",")[0]?.trim();
    if (fwd) return fwd;
  }
  return server?.requestIP(request)?.address ?? "unknown";
}

export function hit(key: string, rule: Rule) {
  const now = Date.now();
  const k = `${rule.name}:${key}`;
  let b = buckets.get(k);
  if (!b || b.reset <= now) {
    b = { count: 0, reset: now + rule.windowMs };
    buckets.set(k, b);
  }
  b.count++;
  return { ok: b.count <= rule.max, remaining: Math.max(0, rule.max - b.count), reset: b.reset, limit: rule.max };
}

/**
 * Elysia plugin. `pick` chooses which rules apply to a request (most specific first);
 * every matching rule must pass.
 */
export const rateLimit = (pick: (req: Request, path: string) => Rule[]) =>
  new Elysia({ name: "rate-limit" }).onBeforeHandle({ as: "global" }, ({ request, server, set, path }) => {
    if (request.method === "OPTIONS") return;
    const rules = pick(request, path);
    if (!rules.length) return;
    const ip = clientIp(request, server);
    let tightest: ReturnType<typeof hit> | null = null;
    for (const rule of rules) {
      const r = hit(ip, rule);
      if (!tightest || r.remaining < tightest.remaining) tightest = r;
      if (!r.ok) {
        const retry = Math.ceil((r.reset - Date.now()) / 1000);
        set.status = 429;
        set.headers["retry-after"] = String(retry);
        set.headers["ratelimit-limit"] = String(r.limit);
        set.headers["ratelimit-remaining"] = "0";
        set.headers["ratelimit-reset"] = String(retry);
        return { error: "too_many_requests", message: `Easy, champ. Try again in ${retry}s.`, retryAfter: retry };
      }
    }
    if (tightest) {
      set.headers["ratelimit-limit"] = String(tightest.limit);
      set.headers["ratelimit-remaining"] = String(tightest.remaining);
      set.headers["ratelimit-reset"] = String(Math.ceil((tightest.reset - Date.now()) / 1000));
    }
  });

export const RULES = {
  /** every API call */
  global: { name: "global", max: 300, windowMs: 60_000 },
  /** following / unfollowing fights */
  writes: { name: "writes", max: 60, windowMs: 60_000 },
  /** creating anonymous devices (generous: a whole bar of fans can share one IP) */
  devices: { name: "devices", max: 30, windowMs: 60 * 60_000 },
  /** registering push subscriptions */
  push: { name: "push", max: 20, windowMs: 60 * 60_000 },
  /** test notifications */
  testPush: { name: "test-push", max: 3, windowMs: 10 * 60_000 },
} satisfies Record<string, Rule>;
