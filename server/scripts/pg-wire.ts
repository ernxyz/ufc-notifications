// Dev tool: an in-memory Postgres (PGlite) on 127.0.0.1:55432, speaking the real wire protocol.
// Lets you exercise the DATABASE_URL code path (what Supabase uses) without a Supabase project:
//   bun scripts/pg-wire.ts   then   DATABASE_URL=postgres://postgres@127.0.0.1:55432/postgres bun run dev
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
const db = await PGlite.create();
const server = new PGLiteSocketServer({ db, port: 55432, host: "127.0.0.1", maxConnections: 10 });
await server.start();
console.log("pg wire ready on 55432");
