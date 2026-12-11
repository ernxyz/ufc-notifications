import { config } from "./config";
import { db } from "./db";
import { fetchScoreboard, fetchScoreboardFor } from "./espn";
import { notifyFollowers } from "./push";
import { eventsToRefresh, fightsInEvent, saveCalendar, saveEvent, touchEvent, upNextPosition, type NotifyFight, type RefreshRow } from "./repo";

const MIN = 60_000;

/** An event is "hot" from 45 min before it starts until it's over: that's when we poll fast. */
function isHot(e: RefreshRow, now = Date.now()) {
  if (e.state === "in") return true;
  if (e.state === "post") return false;
  const start = Date.parse(e.start_at);
  const end = e.end_at ? Date.parse(e.end_at) : start + 8 * 60 * MIN;
  return now >= start - 45 * MIN && now <= end + 2 * 60 * MIN;
}

const fightLabel = ({ red: r, blue: b, weight_class }: NotifyFight) => ({
  title: `${r.name} vs ${b.name}`,
  short: `${r.shortName} vs ${b.shortName}`,
  wc: weight_class,
});

export async function notifyEvent(e: RefreshRow) {
  const fights = await fightsInEvent(e.id);
  if (!fights.length) return;
  const url = (fightId: string) => `/#/event/${e.id}?fight=${fightId}`;
  let sent = 0;

  for (const f of fights.filter((f) => f.state === "in")) {
    const l = fightLabel(f);
    sent += await notifyFollowers(f.id, "live", {
      title: `🔴 LIVE NOW · ${l.short}`,
      body: `${l.title}${l.wc ? ` (${l.wc})` : ""} is starting. ${e.name}`,
      tag: `fight-${f.id}`,
      url: url(f.id),
    });
  }

  const nextPos = upNextPosition(fights, e.start_at);
  const next = fights.find((f) => f.position === nextPos);
  const anyStarted = fights.some((f) => f.state !== "pre");
  // Before the first bell only warn ~15 minutes ahead.
  if (next && (anyStarted || Date.parse(e.start_at) - Date.now() <= 15 * MIN)) {
    const l = fightLabel(next);
    sent += await notifyFollowers(next.id, "next", {
      title: `⏱️ Up next · ${l.short}`,
      body: anyStarted
        ? `${l.title} is the next fight on the card. Get to a screen!`
        : `${e.name} starts soon and ${l.title} opens the night.`,
      tag: `fight-${next.id}`,
      url: url(next.id),
    });
  }
  if (sent) console.log(`📣 ${sent} notification(s) sent for ${e.name}`);
}

let running = false;
let lastStatus: { at: string | null; ok: boolean; error: string | null; nextInMs: number } = {
  at: null,
  ok: false,
  error: null,
  nextInMs: 0,
};
export const syncStatus = () => lastStatus;

export async function syncOnce() {
  if (running) return;
  running = true;
  try {
    const sb = await fetchScoreboard();
    await saveCalendar(sb.calendar);
    const fresh = new Set<string>();
    for (const e of sb.events) {
      await saveEvent(e);
      fresh.add(e.id);
    }

    // Load full cards for the next few events, refreshing hot ones every tick and others hourly.
    for (const e of await eventsToRefresh(3)) {
      if (fresh.has(e.id)) continue;
      const stale = !e.synced_at || Date.now() - Date.parse(e.synced_at) > 60 * MIN;
      if (!isHot(e) && !stale) continue;
      try {
        const day = await fetchScoreboardFor(e.start_at);
        const match = day.events.find((x) => x.id === e.id);
        if (match) await saveEvent(match);
        else await touchEvent(e.id);
      } catch (err) {
        console.warn(`could not load card for ${e.name}:`, (err as Error).message);
      }
    }

    for (const e of (await eventsToRefresh(3)).filter((e) => isHot(e))) await notifyEvent(e);
    lastStatus = { ...lastStatus, at: new Date().toISOString(), ok: true, error: null };
  } catch (err) {
    lastStatus = { ...lastStatus, at: new Date().toISOString(), ok: false, error: (err as Error).message };
    console.error("sync failed:", (err as Error).message);
  } finally {
    running = false;
  }
}

async function nextDelay() {
  const refresh = await eventsToRefresh(3).catch(() => []);
  if (refresh.some((e) => isHot(e))) return config.livePollMs;
  // wake up right when the next event becomes hot
  const soonest = refresh
    .map((e) => Date.parse(e.start_at) - 45 * MIN - Date.now())
    .filter((ms) => ms > 0)
    .sort((a, b) => a - b)[0];
  return Math.max(config.livePollMs, Math.min(config.idlePollMs, soonest ?? Infinity));
}

let timer: ReturnType<typeof setTimeout> | undefined;

export function startSync() {
  const tick = async () => {
    await syncOnce();
    const delay = lastStatus.ok ? await nextDelay() : Math.min(2 * MIN, config.idlePollMs);
    lastStatus.nextInMs = delay;
    timer = setTimeout(tick, delay);
  };
  void tick();

  // housekeeping: forget devices that never subscribed / follow nothing for 30 days
  setInterval(
    () =>
      db
        .query(
          `DELETE FROM fight_alerts.devices
           WHERE seen_at < now() - interval '30 days'
             AND (endpoint IS NULL OR id NOT IN (SELECT device_id FROM fight_alerts.follows))`,
        )
        .catch((e) => console.warn("cleanup failed", e.message)),
    6 * 60 * MIN,
  );
}

export const stopSync = () => clearTimeout(timer);
