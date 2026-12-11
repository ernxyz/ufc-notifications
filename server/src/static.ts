import { Elysia } from "elysia";
import { existsSync, statSync } from "node:fs";
import { join, normalize, resolve, sep } from "node:path";
import { config } from "./config";

/** Serves the built Svelte client so the whole app can be deployed as one process. */
export function staticClient() {
  const root = resolve(config.clientDist);
  const index = join(root, "index.html");
  if (!existsSync(index)) {
    console.log(`ℹ️  No client build at ${root}; serving the API only.`);
    return new Elysia({ name: "static" });
  }

  const cacheFor = (p: string) =>
    p.includes(`${sep}assets${sep}`)
      ? "public, max-age=31536000, immutable"
      : /(sw\.js|index\.html|manifest\.webmanifest)$/.test(p)
        ? "no-cache"
        : "public, max-age=86400";

  const serve = (file: string) =>
    new Response(Bun.file(file), { headers: { "cache-control": cacheFor(file) } });

  console.log(`🗂️  Serving client from ${root}`);
  return new Elysia({ name: "static" }).get("/*", ({ path }) => {
    if (path.startsWith("/api/"))
      return Response.json({ error: "not_found", message: "Not found" }, { status: 404 });
    const file = normalize(join(root, decodeURIComponent(path)));
    if (file.startsWith(root + sep) && existsSync(file) && statSync(file).isFile()) return serve(file);
    return serve(index); // SPA fallback
  });
}
