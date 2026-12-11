import { db, json, type Queryable } from "./db";
import type { CalendarEntry, EventData, Fighter, Segment, State } from "./espn";

/* ----------------------------------------------------------------------------
 * Writes
 * Bulk statements (jsonb_to_recordset) keep a sync tick to a handful of round
 * trips, which matters once the database is a remote Supabase instance.
 * ------------------------------------------------------------------------- */

export async function saveCalendar(entries: CalendarEntry[]) {
  if (!entries.length) return;
  await db.query(
    `INSERT INTO fight_alerts.events (id, name, start_at, end_at)
     SELECT c.id, c.name, c.start_at, c.end_at
     FROM jsonb_to_recordset(($1::text)::jsonb) AS c(id text, name text, start_at timestamptz, end_at timestamptz)
     ON CONFLICT (id) DO UPDATE SET
       name     = CASE WHEN events.has_card THEN events.name ELSE excluded.name END,
       start_at = CASE WHEN events.has_card THEN events.start_at ELSE excluded.start_at END,
       end_at   = COALESCE(events.end_at, excluded.end_at)`,
    [JSON.stringify(entries.map((e) => ({ id: e.id, name: e.name, start_at: e.startAt, end_at: e.endAt })))],
  );
}

export interface Transition {
  fightId: string;
  eventId: string;
  from: State | null;
  to: State;
}

/** Saves a full event + card. Returns the fights whose state changed. */
export function saveEvent(e: EventData): Promise<Transition[]> {
  return db.tx(async (q) => {
    await q.query(
      `INSERT INTO fight_alerts.events (id, name, short_name, start_at, end_at, state, venue, broadcast, link, has_card, synced_at)
       VALUES ($1, $2, $3, $4, $5, $6, ($7::text)::jsonb, $8, $9, true, now())
       ON CONFLICT (id) DO UPDATE SET
         name = excluded.name, short_name = excluded.short_name, start_at = excluded.start_at,
         end_at = COALESCE(excluded.end_at, events.end_at), state = excluded.state, venue = excluded.venue,
         broadcast = excluded.broadcast, link = excluded.link, has_card = true, synced_at = now()`,
      [e.id, e.name, e.shortName, e.startAt, e.endAt, e.state, e.venue ? JSON.stringify(e.venue) : null, e.broadcast, e.link],
    );
    if (!e.fights?.length) return [];

    const ids = JSON.stringify(e.fights.map((f) => f.id));
    const prev = new Map(
      (
        await q.query<{ id: string; state: State }>(
          "SELECT id, state FROM fight_alerts.fights WHERE id IN (SELECT jsonb_array_elements_text(($1::text)::jsonb))",
          [ids],
        )
      ).map((r) => [r.id, r.state]),
    );

    const rows = e.fights.map((f) => ({
      id: f.id,
      position: f.position,
      segment: f.segment,
      weight_class: f.weightClass,
      rounds: f.rounds,
      start_at: f.startAt,
      state: f.state,
      status_detail: f.statusDetail,
      period: f.period,
      clock: f.clock,
      red: f.red,
      blue: f.blue,
      winner: f.winner,
      method: f.method,
    }));
    await q.query(
      `INSERT INTO fight_alerts.fights (id, event_id, position, segment, weight_class, rounds, start_at, state, status_detail,
                                        period, clock, red, blue, winner, method, live_at, ended_at, updated_at)
       SELECT f.id, $2, f.position, f.segment, f.weight_class, f.rounds, f.start_at, f.state, f.status_detail,
              f.period, f.clock, f.red, f.blue, f.winner, f.method,
              CASE WHEN f.state = 'in' THEN now() END, CASE WHEN f.state = 'post' THEN now() END, now()
       FROM jsonb_to_recordset(($1::text)::jsonb) AS f(
         id text, position int, segment text, weight_class text, rounds int, start_at timestamptz, state text,
         status_detail text, period int, clock text, red jsonb, blue jsonb, winner text, method text)
       ON CONFLICT (id) DO UPDATE SET
         event_id = excluded.event_id, position = excluded.position, segment = excluded.segment,
         weight_class = excluded.weight_class, rounds = excluded.rounds, start_at = excluded.start_at,
         state = excluded.state, status_detail = excluded.status_detail, period = excluded.period,
         clock = excluded.clock, red = excluded.red, blue = excluded.blue, winner = excluded.winner,
         method = excluded.method, live_at = COALESCE(fights.live_at, excluded.live_at),
         ended_at = COALESCE(fights.ended_at, excluded.ended_at), updated_at = excluded.updated_at`,
      [JSON.stringify(rows), e.id],
    );

    // Bouts that fell off the card (cancelled / replaced). Follows are kept on purpose.
    await q.query(
      "DELETE FROM fight_alerts.fights WHERE event_id = $1 AND id NOT IN (SELECT jsonb_array_elements_text(($2::text)::jsonb))",
      [e.id, ids],
    );

    return e.fights
      .filter((f) => prev.get(f.id) !== f.state)
      .map((f) => ({ fightId: f.id, eventId: e.id, from: prev.get(f.id) ?? null, to: f.state }));
  });
}

export const touchEvent = (id: string) => db.query("UPDATE fight_alerts.events SET synced_at = now() WHERE id = $1", [id]);

/* ----------------------------------------------------------------------------
 * Reads (API shapes)
 * ------------------------------------------------------------------------- */

interface EventRow {
  id: string;
  name: string;
  short_name: string | null;
  start_at: string;
  end_at: string | null;
  state: State;
  venue: unknown;
  broadcast: string | null;
  link: string | null;
  has_card: boolean;
  synced_at: string | null;
}

interface FightRow {
  id: string;
  event_id: string;
  position: number;
  segment: Segment;
  weight_class: string | null;
  rounds: number | null;
  start_at: string | null;
  state: State;
  status_detail: string | null;
  period: number | null;
  clock: string | null;
  red: unknown;
  blue: unknown;
  winner: "red" | "blue" | null;
  method: string | null;
  live_at: string | null;
  followers: number;
}

export interface ApiFight {
  id: string;
  eventId: string;
  order: number; // 1 = main event
  segment: Segment;
  weightClass: string | null;
  rounds: number | null;
  startAt: string | null;
  state: State;
  statusDetail: string | null;
  round: number | null;
  clock: string | null;
  red: Fighter;
  blue: Fighter;
  winner: "red" | "blue" | null;
  method: string | null;
  liveSince: string | null;
  isMainEvent: boolean;
  isUpNext: boolean;
  followers: number;
}

export interface ApiEventSummary {
  id: string;
  name: string;
  shortName: string | null;
  startAt: string;
  endAt: string | null;
  state: State;
  hasCard: boolean;
}

export interface ApiEvent extends ApiEventSummary {
  venue: { name: string; city: string | null; country: string | null } | null;
  broadcast: string | null;
  link: string | null;
  syncedAt: string | null;
  segments: { key: Segment; label: string; startAt: string | null; fights: number }[];
  liveFightId: string | null;
  upNextFightId: string | null;
  fights: ApiFight[];
}

const SEGMENT_LABEL: Record<Segment, string> = { main: "Main Card", prelims: "Prelims", early: "Early Prelims" };

const summary = (r: EventRow): ApiEventSummary => ({
  id: r.id,
  name: r.name,
  shortName: r.short_name,
  startAt: r.start_at,
  endAt: r.end_at,
  state: r.state,
  hasCard: !!r.has_card,
});

/** First fight of the night that hasn't started, once the event is underway (or about to be). */
export function upNextPosition(fights: { position: number; state: State }[], eventStartAt: string): number | null {
  const sorted = [...fights].sort((a, b) => a.position - b.position);
  const started = sorted.some((f) => f.state !== "pre");
  if (!started && Date.parse(eventStartAt) - Date.now() > 60 * 60_000) return null;
  const lastStarted = sorted.findLastIndex((f) => f.state !== "pre");
  const next = sorted.slice(lastStarted + 1).find((f) => f.state === "pre");
  return next?.position ?? null;
}

export async function getEvent(id: string): Promise<ApiEvent | null> {
  const [row] = await db.query<EventRow>("SELECT * FROM fight_alerts.events WHERE id = $1", [id]);
  if (!row) return null;
  const rows = await db.query<FightRow>(
    `SELECT f.*, (SELECT count(*)::int FROM fight_alerts.follows WHERE fight_id = f.id) AS followers
     FROM fight_alerts.fights f WHERE f.event_id = $1 ORDER BY f.position`,
    [id],
  );
  const nextPos = upNextPosition(rows, row.start_at);
  const last = rows.length - 1;

  const fights: ApiFight[] = rows
    .map((f) => ({
      id: f.id,
      eventId: f.event_id,
      order: last - f.position + 1,
      segment: f.segment,
      weightClass: f.weight_class,
      rounds: f.rounds,
      startAt: f.start_at,
      state: f.state,
      statusDetail: f.status_detail,
      round: f.period,
      clock: f.clock,
      red: json<Fighter>(f.red),
      blue: json<Fighter>(f.blue),
      winner: f.winner,
      method: f.method,
      liveSince: f.state === "in" ? f.live_at : null,
      isMainEvent: f.position === last,
      isUpNext: f.position === nextPos,
      followers: Number(f.followers),
    }))
    .reverse(); // main event first

  const segments = (["main", "prelims", "early"] as Segment[])
    .map((key) => {
      const fs = fights.filter((f) => f.segment === key);
      const startAt = fs.map((f) => f.startAt).filter(Boolean).sort()[0] ?? null;
      return { key, label: SEGMENT_LABEL[key], startAt, fights: fs.length };
    })
    .filter((s) => s.fights > 0);

  return {
    ...summary(row),
    venue: row.venue ? json(row.venue) : null,
    broadcast: row.broadcast,
    link: row.link,
    syncedAt: row.synced_at,
    segments,
    liveFightId: fights.find((f) => f.state === "in")?.id ?? null,
    upNextFightId: fights.find((f) => f.isUpNext)?.id ?? null,
    fights,
  };
}

/** The event that is live right now, otherwise the next one on the calendar. */
export async function getCurrentEventId(): Promise<string | null> {
  // An event stays "current" until a few hours after it ends so people can see results.
  const cutoff = new Date(Date.now() - 6 * 3600_000).toISOString();
  const [row] = await db.query<{ id: string }>(
    `SELECT id FROM fight_alerts.events
     WHERE state = 'in' OR COALESCE(end_at, start_at) >= $1
     ORDER BY (state = 'in') DESC, start_at LIMIT 1`,
    [cutoff],
  );
  return row?.id ?? null;
}

export async function listEvents(opts: { upcoming: boolean; limit: number }): Promise<ApiEventSummary[]> {
  const cutoff = new Date(Date.now() - 12 * 3600_000).toISOString();
  const rows = await db.query<EventRow>(
    opts.upcoming
      ? "SELECT * FROM fight_alerts.events WHERE COALESCE(end_at, start_at) >= $1 ORDER BY start_at ASC LIMIT $2"
      : "SELECT * FROM fight_alerts.events WHERE COALESCE(end_at, start_at) < $1 ORDER BY start_at DESC LIMIT $2",
    [cutoff, opts.limit],
  );
  return rows.map(summary);
}

/** Events worth refreshing: live ones, plus the next few upcoming. */
export interface RefreshRow {
  id: string;
  name: string;
  start_at: string;
  end_at: string | null;
  state: State;
  has_card: boolean;
  synced_at: string | null;
}

export function eventsToRefresh(limit = 3): Promise<RefreshRow[]> {
  const cutoff = new Date(Date.now() - 8 * 3600_000).toISOString();
  return db.query<RefreshRow>(
    `SELECT id, name, start_at, end_at, state, has_card, synced_at FROM fight_alerts.events
     WHERE state = 'in' OR (state = 'pre' AND COALESCE(end_at, start_at) >= $1)
     ORDER BY start_at ASC LIMIT $2`,
    [cutoff, limit],
  );
}

export const fightExists = async (id: string) =>
  (await db.query<{ state: State }>("SELECT state FROM fight_alerts.fights WHERE id = $1", [id]))[0];

export interface NotifyFight {
  id: string;
  position: number;
  state: State;
  red: Fighter;
  blue: Fighter;
  weight_class: string | null;
}

export async function fightsInEvent(eventId: string, q: Queryable = db): Promise<NotifyFight[]> {
  const rows = await q.query<NotifyFight>(
    "SELECT id, position, state, red, blue, weight_class FROM fight_alerts.fights WHERE event_id = $1 ORDER BY position",
    [eventId],
  );
  return rows.map((r) => ({ ...r, red: json<Fighter>(r.red), blue: json<Fighter>(r.blue) }));
}
