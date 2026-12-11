import { cors } from "@elysiajs/cors";
import { Elysia } from "elysia";
import { networkInterfaces } from "node:os";
import { config } from "./config";
import { db } from "./db";
import { api } from "./routes";
import { staticClient } from "./static";
import { startSync, stopSync } from "./sync";

// dev: localhost plus private network addresses (testing from a phone on the same Wi-Fi)
const devOrigin =
  /^http:\/\/(localhost|127\.0\.0\.1|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+)(:\d+)?$/;

const app = new Elysia({ serve: { maxRequestBodySize: 16 * 1024 } })
  .use(
    cors({
      origin: (req) => {
        const origin = req.headers.get("origin");
        if (!origin) return true;
        if (config.corsOrigins.includes(origin)) return true;
        return config.isDev && devOrigin.test(origin);
      },
      methods: ["GET", "POST", "PUT", "DELETE", "OPTIONS"],
      allowedHeaders: ["content-type", "authorization", "if-none-match"],
      exposeHeaders: ["etag", "retry-after", "ratelimit-remaining", "ratelimit-reset"],
      maxAge: 86400,
    }),
  )
  .onAfterHandle({ as: "global" }, ({ set }) => {
    set.headers["x-content-type-options"] = "nosniff";
    set.headers["referrer-policy"] = "strict-origin-when-cross-origin";
    set.headers["x-frame-options"] = "DENY";
  })
  .onError(({ code, error, set }) => {
    if (code === "VALIDATION") {
      set.status = 400;
      return { error: "bad_request", message: "Invalid request" };
    }
    if (code === "NOT_FOUND") {
      set.status = 404;
      return { error: "not_found", message: "Not found" };
    }
    console.error(error);
    set.status = 500;
    return { error: "internal", message: "Something went wrong" };
  })
  .use(api)
  .use(staticClient())
  .listen({ port: config.port, hostname: config.host });

console.log(`🥊 UFC notifications API on http://localhost:${app.server?.port}`);
if (config.host === "0.0.0.0" || config.host === "::") {
  const lan = Object.values(networkInterfaces())
    .flat()
    .filter((i) => i && i.family === "IPv4" && !i.internal && !i.address.startsWith("169.254."))
    .map((i) => `http://${i!.address}:${app.server?.port}`);
  if (lan.length) console.log(`📱 On your network: ${lan.join("  ")}`);
}

if (process.env.NO_SYNC !== "1") startSync();

for (const sig of ["SIGINT", "SIGTERM"] as const) {
  process.on(sig, async () => {
    stopSync();
    await app.stop();
    await db.close().catch(() => {});
    process.exit(0);
  });
}

export type App = typeof app;
