<script lang="ts">
  import { fade, fly } from 'svelte/transition'
  import { clock, fmtLongDay, fmtTime } from '../lib/time.svelte'
  import type { UfcEvent } from '../lib/types'
  import Avatar from './Avatar.svelte'
  import Countdown from './Countdown.svelte'
  import Icon from './Icon.svelte'

  let { event, onJump }: { event: UfcEvent; onJump: (fightId: string) => void } = $props()

  const title = $derived.by(() => {
    const [a, ...rest] = event.name.split(':')
    return rest.length ? { kicker: a!.trim(), headline: rest.join(':').trim() } : { kicker: 'UFC', headline: event.name }
  })
  const main = $derived(event.fights.find((f) => f.isMainEvent))
  const live = $derived(event.fights.find((f) => f.id === event.liveFightId))
  const upNext = $derived(event.fights.find((f) => f.id === event.upNextFightId))
  const nextSegment = $derived(
    [...event.segments]
      .filter((s) => s.startAt && Date.parse(s.startAt) > clock.now)
      .sort((a, b) => a.startAt!.localeCompare(b.startAt!))[0],
  )
  const firstBell = $derived(event.segments.map((s) => s.startAt).filter(Boolean).sort()[0] ?? event.startAt)
</script>

<section class="relative pt-6 pb-2" in:fade={{ duration: 300 }}>
  <div class="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] font-semibold tracking-[0.2em] uppercase">
    {#if event.state === 'in' || live}
      <span class="inline-flex items-center gap-1.5 text-blood-400">
        <span class="relative flex size-2"
          ><span class="absolute inline-flex size-full animate-live-ping rounded-full bg-blood-500"></span><span
            class="relative inline-flex size-2 rounded-full bg-blood-500"
          ></span></span
        >
        Live now
      </span>
    {:else if event.state === 'post'}
      <span class="text-ink-400">Event complete</span>
    {:else}
      <span class="text-blood-400">Next event</span>
    {/if}
    <span class="text-ink-400">{fmtLongDay(firstBell)}</span>
  </div>

  <h1 class="mt-3 font-display text-6xl leading-[0.85] font-extrabold tracking-tight uppercase sm:text-7xl">
    {title.kicker}
  </h1>
  <p class="mt-1 font-display text-2xl font-semibold tracking-wide text-ink-300 uppercase sm:text-3xl">{title.headline}</p>

  <div class="mt-4 flex flex-wrap gap-2 text-xs text-ink-300">
    {#if event.venue}
      <span class="inline-flex items-center gap-1.5 rounded-full bg-white/5 px-3 py-1.5 ring-1 ring-white/10">
        <Icon name="pin" class="size-3.5 text-ink-400" />
        {event.venue.name}{event.venue.city ? `, ${event.venue.city}` : ''}
      </span>
    {/if}
    {#if event.broadcast}
      <span class="inline-flex items-center gap-1.5 rounded-full bg-white/5 px-3 py-1.5 ring-1 ring-white/10">
        <Icon name="tv" class="size-3.5 text-ink-400" />{event.broadcast}
      </span>
    {/if}
  </div>

  {#if main}
    <!-- Main event face-off -->
    <button
      class="group mt-6 block w-full overflow-hidden rounded-3xl border border-ink-800 bg-gradient-to-br from-ink-850 via-ink-900 to-ink-950 p-5 text-left transition hover:border-ink-700"
      onclick={() => onJump(main.id)}
    >
      <div class="flex items-center justify-between">
        <div class="flex flex-col items-center gap-2 text-center">
          <Avatar fighter={main.red} size="xl" />
          <div>
            <p class="font-display text-xl font-bold uppercase sm:text-2xl">{main.red.name.split(' ').at(-1)}</p>
            <p class="text-xs text-ink-400 tabular-nums">{main.red.record ?? ''}</p>
          </div>
        </div>
        <div class="flex flex-col items-center gap-1">
          <span class="font-display text-4xl font-extrabold text-blood-500 italic">VS</span>
          <span class="text-center text-[10px] font-semibold tracking-[0.18em] text-ink-400 uppercase">
            {main.weightClass ?? ''}<br />{main.rounds ? `${main.rounds} rounds` : ''}
          </span>
        </div>
        <div class="flex flex-col items-center gap-2 text-center">
          <Avatar fighter={main.blue} size="xl" />
          <div>
            <p class="font-display text-xl font-bold uppercase sm:text-2xl">{main.blue.name.split(' ').at(-1)}</p>
            <p class="text-xs text-ink-400 tabular-nums">{main.blue.record ?? ''}</p>
          </div>
        </div>
      </div>
    </button>
  {/if}

  <!-- What's happening now / next -->
  <div class="mt-4">
    {#if live}
      <button
        in:fly={{ y: 8, duration: 300 }}
        onclick={() => onJump(live.id)}
        class="flex w-full animate-glow items-center justify-between gap-3 rounded-2xl bg-blood-500/10 px-4 py-3 text-left"
      >
        <div class="min-w-0">
          <p class="text-[11px] font-bold tracking-[0.18em] text-blood-400 uppercase">
            In the cage{live.round ? ` · Round ${live.round}` : ''}
          </p>
          <p class="truncate font-display text-xl font-bold uppercase">{live.red.shortName} vs {live.blue.shortName}</p>
        </div>
        <span class="shrink-0 text-xs font-semibold text-ink-300">Jump ↓</span>
      </button>
      {#if upNext}
        <p class="mt-2 px-1 text-xs text-ink-400">
          Up next: <button class="font-semibold text-gold-400 hover:underline" onclick={() => onJump(upNext.id)}
            >{upNext.red.shortName} vs {upNext.blue.shortName}</button
          >
        </p>
      {/if}
    {:else if nextSegment}
      <div class="flex flex-wrap items-end justify-between gap-4">
        <Countdown to={nextSegment.startAt!} label="{nextSegment.label} start in" />
        <div class="flex gap-4 text-xs text-ink-400 sm:block sm:text-right">
          {#each [...event.segments].sort((a, b) => (a.startAt ?? '').localeCompare(b.startAt ?? '')) as s (s.key)}
            <p class="whitespace-nowrap" class:text-white={s.key === nextSegment.key}>
              <span class="font-semibold">{s.label}</span>
              {s.startAt ? fmtTime(s.startAt) : 'TBA'}
            </p>
          {/each}
        </div>
      </div>
    {:else if upNext}
      <button
        onclick={() => onJump(upNext.id)}
        class="flex w-full items-center justify-between rounded-2xl bg-gold-400/10 px-4 py-3 text-left ring-1 ring-gold-400/30"
      >
        <div>
          <p class="text-[11px] font-bold tracking-[0.18em] text-gold-400 uppercase">Up next</p>
          <p class="font-display text-xl font-bold uppercase">{upNext.red.shortName} vs {upNext.blue.shortName}</p>
        </div>
        <span class="text-xs font-semibold text-ink-300">Jump ↓</span>
      </button>
    {/if}
  </div>
</section>
