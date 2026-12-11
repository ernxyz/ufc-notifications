<script lang="ts">
  import { prefs } from '../lib/prefs.svelte'
  import type { Fight } from '../lib/types'

  let { fight }: { fight: Fight } = $props()
</script>

{#if fight.state === 'in'}
  <span class="inline-flex items-center gap-1.5 rounded-full bg-blood-500 px-2.5 py-1 text-[11px] font-bold tracking-widest text-white uppercase shadow-[0_0_20px_-2px] shadow-blood-500/70">
    <span class="relative flex size-2">
      <span class="absolute inline-flex size-full animate-live-ping rounded-full bg-white"></span>
      <span class="relative inline-flex size-2 rounded-full bg-white"></span>
    </span>
    Live{#if fight.round}<span class="font-semibold opacity-80">· R{fight.round}</span>{/if}
  </span>
{:else if fight.isUpNext}
  <span class="inline-flex items-center gap-1 rounded-full bg-gold-400/15 px-2.5 py-1 text-[11px] font-bold tracking-widest text-gold-400 uppercase ring-1 ring-gold-400/40">
    Up next
  </span>
{:else if fight.state === 'post'}
  <span class="inline-flex items-center rounded-full bg-ink-800 px-2.5 py-1 text-[11px] font-bold tracking-widest text-ink-300 uppercase">
    {prefs.hideResults ? 'Done' : 'Final'}
  </span>
{/if}
