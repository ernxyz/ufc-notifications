<script lang="ts">
  import { flip } from 'svelte/animate'
  import { fly } from 'svelte/transition'
  import { toasts } from '../lib/prefs.svelte'
</script>

<div class="pointer-events-none fixed inset-x-0 bottom-0 z-[60] flex flex-col items-center gap-2 px-4 pb-6" aria-live="polite">
  {#each toasts.items as t (t.id)}
    <div
      animate:flip={{ duration: 250 }}
      in:fly={{ y: 24, duration: 300 }}
      out:fly={{ y: 12, duration: 200 }}
      class="pointer-events-auto max-w-sm rounded-2xl px-4 py-3 text-sm font-medium shadow-2xl ring-1 backdrop-blur
        {t.tone === 'error'
        ? 'bg-blood-600/90 ring-blood-400/40'
        : t.tone === 'success'
          ? 'bg-emerald-600/90 ring-emerald-400/40'
          : 'bg-ink-800/95 ring-white/10'}"
    >
      {t.text}
    </div>
  {/each}
</div>
