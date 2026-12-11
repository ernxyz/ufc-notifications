# Fight Night Alerts

See the next UFC card, watch fights go **LIVE** in real time, and get a push notification on your phone
when the fights *you* picked are up next and when they start.

- `server/`: Bun + Elysia REST API on Supabase Postgres. Polls ESPN's public MMA feed, tracks fight state, and sends Web Push.
- `client/`: Svelte 5 (CSR) + Tailwind v4 + TanStack Svelte Query. Installable PWA with a service worker for push and offline.

## Run it locally

No database setup needed: without `DATABASE_URL`, the server uses an embedded Postgres (PGlite) stored in
`server/data/pglite`. Add your Supabase URL to `server/.env` whenever you want to use the real thing.

```powershell
cd server; bun install; bun run dev     # API on http://localhost:3000
```

```powershell
cd client; bun install; bun run dev     # app on http://localhost:5173 (proxies /api to :3000)
```

Notifications work on `localhost` in Chrome, Edge and Firefox. On iPhone they only work over HTTPS, once the app is
added to the Home Screen (iOS 16.4+).

## How it works

1. **Sync loop** (`server/src/sync.ts`): every 10 minutes normally, every **20 seconds** from 45 minutes before an
   event until it ends. Each card is stored in Postgres.
2. **Live detection**: ESPN marks each bout `pre`, `in` or `post`. The API exposes `state`, `isUpNext`, `liveFightId`
   and `upNextFightId`, and the client polls every 8 to 15 seconds on fight night (ETag 304s keep this cheap).
3. **Notifications**: on each fast tick the server sends:
   - **Up next**: when the fight before yours starts (or about 15 minutes before the first bell),
   - **LIVE NOW**: when your fight starts.

   Each one is claimed atomically in Postgres (`UPDATE … RETURNING`), so nobody ever gets the same alert twice,
   even if two server instances run at once. There are no result notifications on purpose: no spoilers.
   The app also has a "Hide results" switch.
4. **No accounts**: a device gets an anonymous id and token the first time it follows a fight (stored hashed on the server).

## Supabase (where the data lives)

Devices, push subscriptions, followed fights, the VAPID keys and the cached fight cards are all stored in Supabase,
so restarts and redeploys never wipe anyone's notification settings.

1. Create a Supabase project (the free tier is plenty).
2. Click **Connect** and copy a pooler connection string. **Session pooler** (port 5432) suits a long-running server;
   **Transaction pooler** (port 6543) also works. The direct connection is IPv6-only, which many hosts don't support.
3. Put it in `server/.env` (Bun loads it automatically) or in your host's secrets, with your database password filled in:

   ```
   DATABASE_URL=postgresql://postgres.<project-ref>:<password>@aws-0-<region>.pooler.supabase.com:5432/postgres
   ```

4. Start the server. It creates its tables on boot (`CREATE … IF NOT EXISTS`), so there's no SQL to run by hand.
   `/api/health` reports `"database": "postgres"` when it's connected to Supabase.

**Security:** everything lives in a dedicated `fight_alerts` schema. Supabase does **not** expose that schema through
its auto-generated REST API, and row level security is on for every table as a second lock. Only this server,
connecting as the database owner, can read push subscriptions. Don't add `fight_alerts` to "Exposed schemas"
in Supabase's API settings, and never put the connection string in the client.

TLS is always on for remote databases. For full certificate verification, download Supabase's CA certificate
(Project Settings → Database → SSL Configuration) and set `DATABASE_CA_CERT` to its path.

Data from the embedded database isn't copied to Supabase. Devices re-register automatically the next time someone
opens the app and follows a fight.

## API

| Method | Path | Notes |
| --- | --- | --- |
| GET | `/api/events/current` | Live event, or the next one, with the full card |
| GET | `/api/events?when=upcoming\|past&limit=` | Event list |
| GET | `/api/events/:id` | One event with its card |
| GET | `/api/push/public-key` | VAPID public key |
| POST | `/api/devices` | Creates an anonymous device and returns `{ id, token }` |
| GET | `/api/me` | Your follows and push status (`Authorization: Bearer <token>`) |
| PUT / DELETE | `/api/me/follows/:fightId` | Follow or unfollow a fight |
| PUT / DELETE | `/api/me/push` | Save or remove the browser's push subscription |
| POST | `/api/me/test-push` | Sends a test notification |
| GET | `/api/health` | Sync status and which database is in use |

### Abuse protection (it's free and public)

- Per-IP rate limits (`server/src/rateLimit.ts`): 300 requests/min overall, 60 writes/min, 30 new devices/hour,
  20 push registrations/hour, 3 test pushes per 10 min. Responses carry `RateLimit-*` and `Retry-After` headers.
- Push endpoints must belong to a real browser push service (Google, Mozilla, Apple, Microsoft), so the server
  can't be used to POST to arbitrary URLs.
- 16 KB request body cap, 150 follows per device, input validation on every route, and on-demand ESPN lookups
  are throttled per event.
- Behind a proxy or CDN (Cloudflare, Fly, Render…) set `TRUST_PROXY=1` so limits apply to the real client IP.
  Without a proxy, leave it off, since the header could be spoofed.

## Deploy (one process serves the API and the app)

```powershell
cd client; bun run build
```

```powershell
cd server; bun run start
```

The server serves `client/dist` with proper caching. Or use the Dockerfile (works on Fly.io, Railway, Render, etc.):

```powershell
docker build -t fight-alerts .
```

```powershell
docker run -p 3000:3000 -e DATABASE_URL="postgresql://..." -e TRUST_PROXY=1 fight-alerts
```

With Supabase the container is stateless, so it needs no volume. The VAPID keys are generated once and kept in the
database; you can pin them instead with `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` (generate a pair with
`bunx web-push generate-vapid-keys`). See `server/.env.example`.

### Testing the Postgres driver without Supabase

`bun scripts/pg-wire.ts` (in `server/`) serves an in-memory Postgres over the real wire protocol on port 55432.
Set `DATABASE_URL=postgres://postgres@127.0.0.1:55432/postgres` to run the exact code path Supabase uses.

---

Fan-made and unofficial. Not affiliated with the UFC or ESPN. ESPN's feed is undocumented and could change at any time.
