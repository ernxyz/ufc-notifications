import { beforeAll, describe, expect, test } from "bun:test";
import { createECDH, randomBytes } from "node:crypto";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Isolated in-memory database, no background polling.
delete process.env.DATABASE_URL;
process.env.PGLITE_DIR = ":memory:";
process.env.NO_SYNC = "1";

const { db } = await import("../src/db");
const repo = await import("../src/repo");
const { notifyEvent } = await import("../src/sync");
import type { EventData, FightData, State } from "../src/espn";

const fighter = (id: string, name: string) => ({
  id,
  name,
  shortName: name,
  record: "10-0-0",
  country: null,
  flag: null,
  headshot: "",
});

function card(states: State[]): EventData {
  const fights: FightData[] = states.map((state, i) => ({
    id: String(100 + i),
    position: i,
    segment: i >= states.length - 2 ? "main" : "prelims",
    weightClass: "Lightweight",
    rounds: 3,
    startAt: new Date(Date.now() - 3600_000).toISOString(),
    state,
    statusDetail: null,
    period: null,
    clock: null,
    red: fighter(`r${i}`, `Red ${i}`),
    blue: fighter(`b${i}`, `Blue ${i}`),
    winner: null,
    method: null,
  }));
  return {
    id: "1",
    name: "UFC Test: Red vs Blue",
    shortName: "UFC Test",
    startAt: new Date(Date.now() - 3600_000).toISOString(),
    endAt: null,
    state: states.includes("in") ? "in" : "pre",
    venue: null,
    broadcast: null,
    link: null,
    fights,
  };
}

describe("up next", () => {
  test("is the fight after the one in the cage", () => {
    const fights = (["post", "in", "pre", "pre"] as State[]).map((state, position) => ({ state, position }));
    expect(repo.upNextPosition(fights, new Date().toISOString())).toBe(2);
  });
  test("is the first fight shortly before the event", () => {
    const fights = (["pre", "pre"] as State[]).map((state, position) => ({ state, position }));
    expect(repo.upNextPosition(fights, new Date(Date.now() + 10 * 60_000).toISOString())).toBe(0);
    expect(repo.upNextPosition(fights, new Date(Date.now() + 5 * 3600_000).toISOString())).toBeNull();
  });
});

describe("api shape", () => {
  beforeAll(() => repo.saveEvent(card(["post", "in", "pre", "pre"])));
  test("main event first, live and up-next flagged", async () => {
    const ev = (await repo.getEvent("1"))!;
    expect(ev.fights[0]!.isMainEvent).toBe(true);
    expect(ev.liveFightId).toBe("101");
    expect(ev.upNextFightId).toBe("102");
    expect(ev.segments.map((s) => s.key)).toEqual(["main", "prelims"]);
  });
  test("transitions are reported", async () => {
    const t = await repo.saveEvent(card(["post", "post", "in", "pre"]));
    expect(t.map((x) => `${x.fightId}:${x.from}->${x.to}`).sort()).toEqual(["101:in->post", "102:pre->in"]);
  });
});

/** web-push only speaks HTTPS, so the fake push service gets a throwaway self-signed cert. */
function selfSignedCert() {
  const dir = mkdtempSync(join(tmpdir(), "push-test-"));
  const key = join(dir, "key.pem");
  const cert = join(dir, "cert.pem");
  // minimal config so a broken system OPENSSL_CONF can't get in the way
  const conf = join(dir, "openssl.cnf");
  writeFileSync(conf, "[req]\ndistinguished_name=dn\n[dn]\n");
  const r = Bun.spawnSync(
    ["openssl", "req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1", "-nodes",
     "-keyout", key, "-out", cert, "-days", "1", "-subj", "/CN=localhost"],
    { stderr: "ignore", env: { ...process.env, OPENSSL_CONF: conf } },
  );
  return r.exitCode === 0 ? { key: Bun.file(key), cert: Bun.file(cert) } : null;
}
const tls = Bun.which("openssl") ? selfSignedCert() : null;

describe("push delivery (real Web Push encryption to a fake push service)", () => {
  test.skipIf(!tls)("followers get LIVE and UP NEXT exactly once", async () => {
    const received: { path: string; ttl: string | null; encoding: string | null; auth: string | null }[] = [];
    process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0";
    const fakePushService = Bun.serve({
      port: 0,
      tls: tls!,
      fetch(req) {
        received.push({
          path: new URL(req.url).pathname,
          ttl: req.headers.get("ttl"),
          encoding: req.headers.get("content-encoding"),
          auth: req.headers.get("authorization"),
        });
        return new Response(null, { status: 201 });
      },
    });

    // A browser-like subscription: P-256 public key + 16 byte auth secret
    const ecdh = createECDH("prime256v1");
    ecdh.generateKeys();
    const devLive = crypto.randomUUID();
    const devNext = crypto.randomUUID();
    for (const id of [devLive, devNext])
      await db.query(
        "INSERT INTO fight_alerts.devices (id, token_hash, endpoint, p256dh, auth) VALUES ($1, 'x', $2, $3, $4)",
        [id, `https://localhost:${fakePushService.port}/push/${id}`, ecdh.getPublicKey().toString("base64url"), randomBytes(16).toString("base64url")],
      );
    await db.query("INSERT INTO fight_alerts.follows (device_id, fight_id) VALUES ($1, '102'), ($2, '103')", [devLive, devNext]);

    const row = (await repo.eventsToRefresh(3)).find((e) => e.id === "1")!;
    await notifyEvent(row);
    await notifyEvent(row); // second tick must not re-send

    fakePushService.stop(true);
    expect(received.map((r) => r.path).sort()).toEqual([`/push/${devLive}`, `/push/${devNext}`].sort());
    for (const r of received) {
      expect(r.encoding).toBe("aes128gcm");
      expect(r.auth).toStartWith("vapid t=");
    }
  });
});

describe("device api", () => {
  test("register, save push subscription, follow, read back", async () => {
    const { api } = await import("../src/routes");
    const call = (method: string, path: string, token?: string, body?: unknown) =>
      api.handle(
        new Request(`http://localhost/api${path}`, {
          method,
          headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body ? { "content-type": "application/json" } : {}) },
          body: body ? JSON.stringify(body) : undefined,
        }),
      );

    const { token } = await (await call("POST", "/devices")).json();
    expect(token).toContain(".");

    const sub = { endpoint: "https://fcm.googleapis.com/fcm/send/abc123", keys: { p256dh: "x".repeat(87), auth: "y".repeat(22) } };
    expect((await call("PUT", "/me/push", token, sub)).status).toBe(200);
    expect((await call("PUT", "/me/push", token, { ...sub, endpoint: "https://evil.example/x" })).status).toBe(400);

    expect((await call("PUT", "/me/follows/103", token)).status).toBe(200);
    expect((await call("PUT", "/me/follows/103", token)).status).toBe(200); // idempotent
    expect((await call("PUT", "/me/follows/100", token)).status).toBe(409); // already over
    expect((await call("PUT", "/me/follows/999", token)).status).toBe(404);

    const me = await (await call("GET", "/me", token)).json();
    expect(me).toMatchObject({ push: true, follows: ["103"] });

    expect((await call("GET", "/me", "00000000-0000-0000-0000-000000000000.nope")).status).toBe(401);
    expect((await call("GET", "/me", "not-a-uuid.nope")).status).toBe(401);
  });
});

describe("push failures are reported, not hidden", () => {
  test.skipIf(!tls)("403 is reported and kept, 410 is reported and the subscription removed", async () => {
    const { sendPush } = await import("../src/push");
    process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0";
    const fake = Bun.serve({
      port: 0,
      tls: tls!,
      fetch(req) {
        const code = Number(new URL(req.url).pathname.split("/").pop());
        return new Response(code === 403 ? "the VAPID credentials don't match" : "gone", { status: code });
      },
    });

    const ecdh = createECDH("prime256v1");
    ecdh.generateKeys();
    const mk = async (code: number) => {
      const id = crypto.randomUUID();
      const endpoint = `https://localhost:${fake.port}/push/${code}`;
      const p256dh = ecdh.getPublicKey().toString("base64url");
      const auth = randomBytes(16).toString("base64url");
      await db.query(
        "INSERT INTO fight_alerts.devices (id, token_hash, endpoint, p256dh, auth) VALUES ($1, 'x', $2, $3, $4)",
        [id, endpoint, p256dh, auth],
      );
      return { id, endpoint, p256dh, auth };
    };
    const rejected = await mk(403);
    const gone = await mk(410);

    const res = await sendPush([rejected, gone], { kind: "test", title: "t", body: "b", tag: "test", url: "/" });
    fake.stop(true);

    expect(res.sent).toBe(0);
    expect(res.failures.map((f) => f.status).sort()).toEqual([403, 410]);
    expect(res.failures.find((f) => f.status === 403)!.reason).toContain("VAPID");

    const endpointOf = async (id: string) =>
      (await db.query<{ endpoint: string | null }>("SELECT endpoint FROM fight_alerts.devices WHERE id = $1", [id]))[0]!.endpoint;
    expect(await endpointOf(rejected.id)).not.toBeNull(); // a 403 may be our config: never wipe on it
    expect(await endpointOf(gone.id)).toBeNull(); // expired for good
  });
});
