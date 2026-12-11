/**
 * Thin client for ESPN's public MMA scoreboard feed.
 * It is unofficial, so everything is parsed defensively and normalized here,
 * the rest of the app only ever sees the shapes exported from this file.
 */

const BASE = "https://site.api.espn.com/apis/site/v2/sports/mma/ufc/scoreboard";

export type State = "pre" | "in" | "post";
export type Segment = "main" | "prelims" | "early";

export interface Fighter {
  id: string;
  name: string;
  shortName: string;
  record: string | null;
  country: string | null;
  flag: string | null;
  headshot: string;
}

export interface FightData {
  id: string;
  position: number;
  segment: Segment;
  weightClass: string | null;
  rounds: number | null;
  startAt: string | null;
  state: State;
  statusDetail: string | null;
  period: number | null;
  clock: string | null;
  red: Fighter;
  blue: Fighter;
  winner: "red" | "blue" | null;
  method: string | null;
}

export interface EventData {
  id: string;
  name: string;
  shortName: string | null;
  startAt: string;
  endAt: string | null;
  state: State;
  venue: { name: string; city: string | null; country: string | null } | null;
  broadcast: string | null;
  link: string | null;
  fights: FightData[] | null; // null = card not included in this payload
}

const asState = (s: unknown): State => (s === "in" || s === "post" ? s : "pre");
const iso = (s: unknown) => {
  if (typeof s !== "string") return null;
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
};

async function get(url: string): Promise<any> {
  const res = await fetch(url, {
    headers: { accept: "application/json", "user-agent": "ufc-notifications/1.0" },
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new Error(`ESPN ${res.status} for ${url}`);
  return res.json();
}

function fighter(c: any): Fighter {
  const a = c?.athlete ?? {};
  const id = String(c?.id ?? "");
  return {
    id,
    name: a.displayName ?? a.fullName ?? "TBA",
    shortName: a.shortName ?? a.displayName ?? "TBA",
    record: c?.records?.find((r: any) => r?.type === "total")?.summary ?? c?.records?.[0]?.summary ?? null,
    country: a.flag?.alt ?? null,
    flag: a.flag?.href ?? null,
    headshot: `https://a.espncdn.com/i/headshots/mma/players/full/${id}.png`,
  };
}

function method(details: any[] | undefined): string | null {
  const t: string | undefined = details
    ?.map((d) => d?.type?.text as string)
    .find((x) => typeof x === "string" && /^unofficial winner/i.test(x));
  if (!t) return null;
  const m = t.replace(/^unofficial winner\s*/i, "").trim();
  if (/^(ko|tko|kotko|ko\/tko)/i.test(m)) return "KO/TKO";
  if (/^sub/i.test(m)) return "Submission";
  if (/^dec/i.test(m)) return "Decision";
  return m || null;
}

/** ESPN lists fights early-prelims first; the card segments are grouped by scheduled start time. */
function segmentsFor(times: (string | null)[]): Segment[] {
  const distinct = [...new Set(times.filter(Boolean) as string[])].sort();
  const order: Segment[] =
    distinct.length >= 3 ? ["early", "prelims", "main"] : distinct.length === 2 ? ["prelims", "main"] : ["main"];
  return times.map((t) => {
    if (!t) return "main";
    const idx = distinct.indexOf(t);
    // collapse any extra groups into early prelims
    return order[Math.max(0, order.length - (distinct.length - idx))] ?? "early";
  });
}

function parseEvent(e: any): EventData {
  const comps: any[] = Array.isArray(e?.competitions) ? e.competitions : [];
  const times = comps.map((c) => iso(c?.startDate ?? c?.date));
  const segs = segmentsFor(times);
  const fights: FightData[] = comps.map((c, i) => {
    const sorted = [...(c?.competitors ?? [])].sort((a: any, b: any) => (a?.order ?? 0) - (b?.order ?? 0));
    const [r, b] = sorted;
    const st = c?.status ?? {};
    const state = asState(st?.type?.state);
    return {
      id: String(c.id),
      position: i,
      segment: segs[i]!,
      weightClass: c?.type?.abbreviation ?? null,
      rounds: c?.format?.regulation?.periods ?? null,
      startAt: times[i] ?? null,
      state,
      statusDetail: st?.type?.shortDetail ?? st?.type?.detail ?? null,
      period: typeof st?.period === "number" && st.period > 0 ? st.period : null,
      clock: st?.displayClock && st.displayClock !== "-" ? st.displayClock : null,
      red: fighter(r),
      blue: fighter(b),
      winner: r?.winner ? "red" : b?.winner ? "blue" : null,
      method: state === "post" ? method(c?.details) : null,
    };
  });

  const v = e?.venues?.[0] ?? comps[0]?.venue;
  return {
    id: String(e.id),
    name: e?.name ?? "UFC Event",
    shortName: e?.shortName ?? null,
    startAt: iso(e?.date) ?? times.find(Boolean) ?? new Date().toISOString(),
    // per-fight endDate equals its start, so the real end comes from the season calendar instead
    endAt: null,
    state: asState(e?.status?.type?.state),
    venue: v ? { name: v.fullName ?? "", city: v.address?.city ?? null, country: v.address?.country ?? null } : null,
    broadcast: comps.at(-1)?.broadcast ?? null,
    link: e?.links?.[0]?.href ?? null,
    fights,
  };
}

export interface CalendarEntry {
  id: string;
  name: string;
  startAt: string;
  endAt: string | null;
}

export interface Scoreboard {
  calendar: CalendarEntry[];
  events: EventData[];
}

function parseScoreboard(d: any): Scoreboard {
  const calendar: CalendarEntry[] = (d?.leagues?.[0]?.calendar ?? [])
    .map((c: any) => {
      const id = /events\/(\d+)/.exec(c?.event?.$ref ?? "")?.[1];
      const startAt = iso(c?.startDate);
      return id && startAt ? { id, name: String(c.label ?? "UFC Event"), startAt, endAt: iso(c?.endDate) } : null;
    })
    .filter(Boolean);
  return { calendar, events: (d?.events ?? []).filter((e: any) => e?.id).map(parseEvent) };
}

/** The "current" scoreboard: whatever ESPN considers the current/next event, plus the season calendar. */
export const fetchScoreboard = async () => parseScoreboard(await get(BASE));

/** Scoreboard for a given day. ESPN buckets events by US Eastern date. */
export async function fetchScoreboardFor(startAt: string) {
  const ymd = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/New_York",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  })
    .format(new Date(startAt))
    .replaceAll("-", "");
  return parseScoreboard(await get(`${BASE}?dates=${ymd}`));
}
