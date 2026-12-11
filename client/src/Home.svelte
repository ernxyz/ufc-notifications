<script lang="ts">
  import { useQueryClient } from '@tanstack/svelte-query'
  import { flip } from 'svelte/animate'
  import { fade, fly } from 'svelte/transition'
  import EventHero from './components/EventHero.svelte'
  import FightCard from './components/FightCard.svelte'
  import Icon from './components/Icon.svelte'
  import NotifySheet from './components/NotifySheet.svelte'
  import Toasts from './components/Toasts.svelte'
  import { ApiError } from './lib/api'
  import { toasts } from './lib/prefs.svelte'
  import { push } from './lib/push.svelte'
  import { useEvent, useEvents, useMe, useToggleFollow } from './lib/queries.svelte'
  import { router } from './lib/router.svelte'
  import { fmtDay, fmtTime } from './lib/time.svelte'
  import type { Fight, Segment } from './lib/types'

  const qc = useQueryClient()
  const event = useEvent(() => router.current.eventId)
  const events = useEvents()
  const me = useMe()
  const toggleFollow = useToggleFollow()

  let sheetOpen = $state(false)
  let onlyMine = $state(false)

  const ev = $derived(event.data)
  const follows = $derived(new Set(me.data?.follows ?? []))
  const myFightsHere = $derived(ev?.fights.filter((f) => follows.has(f.id)) ?? [])
  const bellActive = $derived(push.subscribed && follows.size > 0)

  const sections = $derived(
    (ev?.segments ?? []).map((s) => ({
      ...s,
      fights: ev!.fights.filter((f) => f.segment === s.key && (!onlyMine || follows.has(f.id))),
    })),
  )
  const coMainId = (seg: Segment, fights: Fight[]) => (seg === 'main' ? fights.find((f) => !f.isMainEvent)?.id : undefined)

  async function toggle(f: Fight) {
    const following = follows.has(f.id)
    if (!following) {
      if (push.status === 'needs-install') {
        sheetOpen = true
      } else if (!push.subscribed && push.canEnable) {
        // first follow doubles as the permission prompt (needs the click gesture)
        try {
          await push.enable()
        } catch (e) {
          toasts.show(e instanceof ApiError ? e.message : 'Could not turn on notifications', 'error')
        }
      }
      if (push.status === 'denied') toasts.show('Notifications are blocked, so we can only mark it for you here.', 'error', 4500)
    }
    toggleFollow.mutate(
      { fightId: f.id, follow: !following },
      {
        onSuccess: () => {
          if (!following && push.subscribed)
            toasts.show(`We'll ping you when ${f.red.shortName} vs ${f.blue.shortName} is up.`, 'success')
        },
      },
    )
  }

  function jump(fightId: string) {
    document.getElementById(`fight-${fightId}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' })
  }

  // Deep link from a notification: scroll to the fight once the card is loaded
  let scrolledFor = ''
  $effect(() => {
    const target = router.current.fightId
    if (!ev || !target || scrolledFor === target) return
    scrolledFor = target
    requestAnimationFrame(() => jump(target))
  })

  // Service worker messages: refresh on push, follow notification clicks
  $effect(() => {
    if (!('serviceWorker' in navigator)) return
    const onMsg = (e: MessageEvent) => {
      if (e.data?.type === 'push') qc.invalidateQueries({ queryKey: ['event'] })
      if (e.data?.type === 'navigate' && typeof e.data.url === 'string') location.href = e.data.url
    }
    navigator.serviceWorker.addEventListener('message', onMsg)
    return () => navigator.serviceWorker.removeEventListener('message', onMsg)
  })

  $effect(() => {
    const live = ev?.fights.find((f) => f.id === ev.liveFightId)
    document.title = live
      ? `🔴 LIVE · ${live.red.shortName} vs ${live.blue.shortName}`
      : ev
        ? `${ev.shortName ?? ev.name} · Fight Night Alerts`
        : 'Fight Night Alerts'
  })
</script>

<header class="pt-safe sticky top-0 z-30 border-b border-white/5 bg-ink-950/75 backdrop-blur-xl">
  <div class="mx-auto flex h-14 max-w-2xl items-center justify-between px-4">
    <button class="flex items-center gap-2" onclick={() => router.go(null)}>
      <img src="/favicon.svg" alt="" class="size-7" />
      <span class="font-display text-lg font-bold tracking-wider uppercase">Fight Night <span class="text-blood-500">Alerts</span></span>
    </button>
    <button
      class="relative inline-flex items-center gap-2 rounded-full bg-white/5 py-2 pr-3 pl-2.5 text-xs font-semibold ring-1 ring-white/10 transition hover:bg-white/10"
      onclick={() => (sheetOpen = true)}
      aria-label="Notification settings"
    >
      <Icon name={bellActive ? 'bell-ring' : push.status === 'denied' ? 'bell-off' : 'bell'} class="size-4 {bellActive ? 'text-blood-400' : ''}" />
      <span class="tabular-nums">{follows.size || ''}</span>
      {#if push.subscribed}
        <span class="absolute top-1.5 right-1.5 size-1.5 rounded-full bg-emerald-400"></span>
      {/if}
    </button>
  </div>
</header>

<main class="mx-auto max-w-2xl px-4 pb-24">
  {#if (events.data?.length ?? 0) > 1}
    <nav class="-mx-4 mt-4 flex gap-2 overflow-x-auto px-4 pb-1 [scrollbar-width:none]" aria-label="Upcoming events">
      {#each events.data! as e (e.id)}
        {@const active = ev?.id === e.id}
        <button
          class="shrink-0 rounded-full px-3.5 py-1.5 text-xs font-semibold whitespace-nowrap ring-1 transition
            {active ? 'bg-white text-ink-950 ring-white' : 'bg-white/5 text-ink-300 ring-white/10 hover:bg-white/10'}"
          onclick={() => router.go(e.id)}
        >
          {e.shortName ?? e.name.split(':')[0]} · {fmtDay(e.startAt)}
        </button>
      {/each}
    </nav>
  {/if}

  {#if event.isPending}
    <div class="space-y-4 pt-8" out:fade={{ duration: 150 }}>
      <div class="skeleton h-4 w-40 rounded"></div>
      <div class="skeleton h-14 w-64 rounded-lg"></div>
      <div class="skeleton h-6 w-52 rounded"></div>
      <div class="skeleton mt-6 h-52 rounded-3xl"></div>
      {#each [1, 2, 3] as i (i)}<div class="skeleton h-36 rounded-2xl"></div>{/each}
    </div>
  {:else if event.isError && !ev}
    <div class="grid place-items-center py-24 text-center" in:fade>
      <p class="font-display text-4xl font-bold uppercase">
        {event.error instanceof ApiError && event.error.status === 404 ? 'No fights yet' : 'Ding ding, error'}
      </p>
      <p class="mt-2 max-w-sm text-ink-400">{event.error?.message}</p>
      <button class="mt-6 rounded-full bg-white/10 px-5 py-2.5 text-sm font-semibold hover:bg-white/15" onclick={() => event.refetch()}>Try again</button>
    </div>
  {:else if ev}
    {#key ev.id}
      <EventHero event={ev} onJump={jump} />

      <!-- Card navigation -->
      <div class="sticky top-[calc(3.5rem+env(safe-area-inset-top))] z-20 -mx-4 mt-6 border-b border-white/5 bg-ink-950/80 px-4 py-2.5 backdrop-blur-xl">
        <div class="flex items-center gap-2">
         <div class="flex min-w-0 flex-1 items-center gap-2 overflow-x-auto [scrollbar-width:none]">
          {#each ev.segments as s (s.key)}
            <a
              href="#seg-{s.key}"
              onclick={(e) => {
                e.preventDefault()
                document.getElementById(`seg-${s.key}`)?.scrollIntoView({ behavior: 'smooth' })
              }}
              class="shrink-0 rounded-full bg-white/5 px-3 py-1.5 text-xs font-semibold whitespace-nowrap text-ink-300 ring-1 ring-white/10 transition hover:bg-white/10 hover:text-white"
            >
              {s.key === 'early' ? 'Early' : s.label}{#if s.startAt}<span class="ml-1 hidden font-normal text-ink-400 sm:inline">{fmtTime(s.startAt)}</span>{/if}
            </a>
          {/each}
         </div>
          <button
            class="inline-flex shrink-0 items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold whitespace-nowrap ring-1 transition
              {onlyMine ? 'bg-blood-500 text-white ring-blood-500' : 'bg-white/5 text-ink-300 ring-white/10 hover:bg-white/10'}"
            onclick={() => (onlyMine = !onlyMine)}
            aria-pressed={onlyMine}
          >
            <Icon name="bell" class="size-3.5" /> Mine{myFightsHere.length ? ` (${myFightsHere.length})` : ''}
          </button>
        </div>
      </div>

      {#if onlyMine && myFightsHere.length === 0}
        <p class="py-16 text-center text-sm text-ink-400" in:fade>
          You're not following any fights on this card yet.<br />Tap <b class="text-white">Notify me</b> on the ones you want to catch.
        </p>
      {/if}

      {#each sections as s (s.key)}
        {#if s.fights.length}
          <section id="seg-{s.key}" class="mt-8" in:fly={{ y: 16, duration: 400 }}>
            <div class="mb-3 flex items-baseline justify-between">
              <h2 class="font-display text-2xl font-bold tracking-wide uppercase">{s.label}</h2>
              {#if s.startAt}<span class="text-xs text-ink-400">{fmtDay(s.startAt)} · {fmtTime(s.startAt)}</span>{/if}
            </div>
            <div class="space-y-3">
              {#each s.fights as f (f.id)}
                <div animate:flip={{ duration: 350 }} in:fly={{ y: 12, duration: 300 }}>
                  <FightCard
                    fight={f}
                    following={follows.has(f.id)}
                    highlighted={router.current.fightId === f.id}
                    coMain={coMainId(s.key, ev.fights.filter((x) => x.segment === 'main')) === f.id}
                    onToggle={() => toggle(f)}
                  />
                </div>
              {/each}
            </div>
          </section>
        {/if}
      {/each}

      {#if !ev.fights.length}
        <p class="py-16 text-center text-sm text-ink-400">The fight card hasn't been announced yet. Check back soon.</p>
      {/if}

      <footer class="mt-12 space-y-1 text-center text-xs text-ink-600">
        <p>
          {#if ev.syncedAt}Card updated {fmtTime(ev.syncedAt)}.{/if}
          {#if event.isFetching}<span class="text-ink-400"> Refreshing…</span>{/if}
        </p>
        <p>Fan-made and unofficial. Not affiliated with the UFC. Fight data via ESPN.</p>
      </footer>
    {/key}
  {/if}
</main>

<NotifySheet bind:open={sheetOpen} followCount={follows.size} />
<Toasts />
