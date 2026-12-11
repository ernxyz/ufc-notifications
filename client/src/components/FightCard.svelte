<script lang="ts">
  import { scale } from 'svelte/transition'
  import { prefs } from '../lib/prefs.svelte'
  import { fmtTime } from '../lib/time.svelte'
  import type { Fight, Fighter } from '../lib/types'
  import Avatar from './Avatar.svelte'
  import Icon from './Icon.svelte'
  import StatusBadge from './StatusBadge.svelte'

  let {
    fight,
    following,
    highlighted = false,
    coMain = false,
    onToggle,
  }: { fight: Fight; following: boolean; highlighted?: boolean; coMain?: boolean; onToggle: () => void } = $props()

  const showResult = $derived(fight.state === 'post' && !prefs.hideResults)
  const live = $derived(fight.state === 'in')
  const label = $derived(fight.isMainEvent ? 'Main event' : coMain ? 'Co-main event' : null)

  const split = (f: Fighter) => {
    const parts = f.name.split(' ')
    return parts.length > 1 ? { first: parts.slice(0, -1).join(' '), last: parts.at(-1)! } : { first: '', last: f.name }
  }
</script>

{#snippet side(f: Fighter, corner: 'red' | 'blue')}
  {@const n = split(f)}
  {@const won = showResult && fight.winner === corner}
  {@const lost = showResult && !!fight.winner && fight.winner !== corner}
  <div class="flex min-w-0 items-center gap-2 sm:gap-3 {corner === 'blue' ? 'flex-row-reverse text-right' : ''}">
    <div class="relative">
      <Avatar fighter={f} size={fight.isMainEvent ? 'lg' : 'md'} dim={lost} />
      {#if won}
        <span
          in:scale={{ duration: 300, start: 0.4 }}
          class="absolute -bottom-1 {corner === 'blue' ? '-left-1' : '-right-1'} grid size-6 place-items-center rounded-full bg-gold-400 font-display text-sm font-extrabold text-ink-950 ring-2 ring-ink-900"
          >W</span
        >
      {/if}
    </div>
    <div class="min-w-0 transition-opacity duration-500" class:opacity-50={lost}>
      <p class="truncate text-xs text-ink-400">{n.first}</p>
      <p class="font-display text-lg leading-none font-bold tracking-wide break-words uppercase min-[400px]:text-xl sm:text-2xl">{n.last}</p>
      <p class="mt-0.5 flex items-center gap-1.5 text-xs text-ink-400 {corner === 'blue' ? 'justify-end' : ''}">
        {#if f.flag}<img src={f.flag} alt={f.country ?? ''} title={f.country ?? ''} class="h-3 w-auto rounded-[2px]" loading="lazy" />{/if}
        {#if f.record}<span class="tabular-nums">{f.record}</span>{/if}
      </p>
    </div>
  </div>
{/snippet}

<article
  id="fight-{fight.id}"
  class="group relative overflow-hidden rounded-2xl border bg-ink-900/80 p-4 backdrop-blur transition-all duration-500 sm:p-5
    {live ? 'animate-glow border-transparent bg-gradient-to-b from-blood-500/10 to-ink-900' : fight.isUpNext ? 'border-gold-400/30' : 'border-ink-800 hover:border-ink-700'}
    {highlighted ? 'ring-2 ring-white/60' : ''}"
>
  {#if fight.isMainEvent}
    <div class="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-blood-500 to-transparent"></div>
  {/if}

  <header class="flex items-center justify-between gap-2">
    <div class="flex min-w-0 items-center gap-2 text-[11px] font-semibold tracking-[0.14em] text-ink-400 uppercase">
      {#if label}<span class="text-blood-400">{label}</span><span class="text-ink-600">•</span>{/if}
      <span class="truncate">{fight.weightClass ?? 'Bout'}</span>
      {#if fight.rounds}<span class="text-ink-600">•</span><span>{fight.rounds} rds</span>{/if}
    </div>
    <StatusBadge {fight} />
  </header>

  <div class="mt-4 grid grid-cols-[1fr_auto_1fr] items-center gap-2 sm:gap-4">
    {@render side(fight.red, 'red')}
    <span class="font-display text-lg font-bold text-ink-600 italic">VS</span>
    {@render side(fight.blue, 'blue')}
  </div>

  <footer class="mt-4 flex items-center justify-between gap-3 border-t border-white/5 pt-3">
    <p class="min-w-0 truncate text-xs text-ink-400">
      {#if live}
        <span class="font-semibold text-blood-400">In the cage now</span>
        {#if fight.round && fight.clock}· Round {fight.round}, {fight.clock}{/if}
      {:else if fight.state === 'post'}
        {#if showResult}
          <span class="text-ink-300">{fight.method ?? 'Result'}</span>{#if fight.round}{` · R${fight.round}${fight.clock ? ` ${fight.clock}` : ''}`}{/if}
        {:else}
          Result hidden
        {/if}
      {:else if fight.followers > 0}
        <span class="inline-flex items-center gap-1"><Icon name="users" class="size-3.5" />{fight.followers.toLocaleString()} watching for this</span>
      {:else if fight.startAt}
        Card starts {fmtTime(fight.startAt)}
      {/if}
    </p>

    {#if fight.state !== 'post'}
      <button
        onclick={onToggle}
        aria-pressed={following}
        class="relative inline-flex shrink-0 items-center gap-1.5 rounded-full px-3.5 py-2 text-xs font-bold tracking-wide uppercase transition-all duration-300 active:scale-95
          {following
          ? 'bg-blood-500 text-white shadow-lg shadow-blood-500/30 hover:bg-blood-400'
          : 'bg-white/5 text-ink-300 ring-1 ring-white/10 hover:bg-white/10 hover:text-white'}"
      >
        {#key following}
          <span in:scale={{ duration: 250, start: 0.5 }} class="inline-flex">
            <Icon name={following ? 'bell-ring' : 'bell'} class="size-4" />
          </span>
        {/key}
        {following ? 'Notifying' : 'Notify me'}
      </button>
    {/if}
  </footer>
</article>
