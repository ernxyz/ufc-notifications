<script lang="ts">
  import { clock, countdown, pad } from '../lib/time.svelte'

  let { to, label }: { to: string; label: string } = $props()
  const c = $derived(countdown(to, clock.now))
  const units = $derived(
    [
      c.days > 0 ? { v: String(c.days), l: c.days === 1 ? 'day' : 'days' } : null,
      { v: pad(c.hours), l: 'hrs' },
      { v: pad(c.minutes), l: 'min' },
      { v: pad(c.seconds), l: 'sec' },
    ].filter((u) => u !== null),
  )
</script>

<div>
  <p class="text-[11px] font-semibold tracking-[0.18em] text-ink-400 uppercase">{label}</p>
  <div class="mt-2 flex gap-2">
    {#each units as u (u.l)}
      <div class="min-w-16 rounded-xl bg-white/[0.04] px-3 py-2 text-center ring-1 ring-white/10">
        <div class="font-display text-3xl leading-none font-bold tabular-nums">{u.v}</div>
        <div class="mt-1 text-[10px] tracking-widest text-ink-400 uppercase">{u.l}</div>
      </div>
    {/each}
  </div>
</div>
