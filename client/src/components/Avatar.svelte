<script lang="ts">
  import type { Fighter } from '../lib/types'

  let { fighter, size = 'md', dim = false }: { fighter: Fighter; size?: 'md' | 'lg' | 'xl'; dim?: boolean } = $props()

  let failed = $state(false)
  let loaded = $state(false)
  const initials = $derived(
    fighter.name
      .split(/\s+/)
      .map((p) => p[0])
      .slice(0, 2)
      .join('')
      .toUpperCase(),
  )
  const box = $derived(size === 'xl' ? 'size-28 sm:size-36' : size === 'lg' ? 'size-14 sm:size-20' : 'size-12 sm:size-14')
</script>

<div
  class="relative shrink-0 overflow-hidden rounded-full bg-gradient-to-b from-ink-700 to-ink-850 ring-1 ring-white/10 transition duration-500 {box}"
  class:grayscale={dim}
  class:opacity-50={dim}
>
  {#if !failed}
    <img
      src={fighter.headshot}
      alt={fighter.name}
      loading="lazy"
      decoding="async"
      class="absolute inset-0 size-full scale-[1.35] object-cover object-[50%_20%] transition-opacity duration-500"
      class:opacity-0={!loaded}
      onload={() => (loaded = true)}
      onerror={() => (failed = true)}
    />
  {/if}
  {#if failed || !loaded}
    <span class="absolute inset-0 grid place-items-center font-display text-lg font-bold text-ink-400">{initials}</span>
  {/if}
</div>
