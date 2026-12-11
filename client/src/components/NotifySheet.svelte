<script lang="ts">
  import { useQueryClient } from '@tanstack/svelte-query'
  import { fade, fly } from 'svelte/transition'
  import { ApiError, api } from '../lib/api'
  import { prefs, toasts } from '../lib/prefs.svelte'
  import { push } from '../lib/push.svelte'
  import Icon from './Icon.svelte'

  let { open = $bindable(false), followCount }: { open: boolean; followCount: number } = $props()
  const qc = useQueryClient()

  async function enable() {
    try {
      const ok = await push.enable()
      if (ok) {
        toasts.show("Notifications on. We'll ping you when your fights start.", 'success')
        qc.invalidateQueries({ queryKey: ['me'] })
      } else if (push.status === 'denied') toasts.show('Notifications are blocked. Allow them in your browser settings.', 'error', 5000)
    } catch (e) {
      toasts.show(e instanceof ApiError ? e.message : 'Could not turn on notifications', 'error')
    }
  }

  async function disable() {
    await push.disable().catch(() => {})
    qc.invalidateQueries({ queryKey: ['me'] })
    toasts.show('Notifications turned off on this device')
  }

  let testing = $state(false)

  async function test() {
    testing = true
    try {
      let r = await api.testPush()
      // A stale or rejected subscription: make a fresh one and try once more.
      if (!r.sent && (r.error === 'subscription_expired' || r.error === 'push_rejected')) {
        await push.resubscribe()
        r = await api.testPush()
      }
      if (r.sent) {
        toasts.show('Sent! If nothing shows up, check your phone isn\'t in Do Not Disturb.', 'success', 5000)
      } else {
        console.warn('test push failed', r)
        toasts.show(r.message ?? 'The push service rejected the test.', 'error', 8000)
      }
    } catch (e) {
      toasts.show(e instanceof ApiError ? e.message : 'Could not send a test', 'error')
    } finally {
      testing = false
    }
  }

  const onKey = (e: KeyboardEvent) => e.key === 'Escape' && (open = false)
</script>

<svelte:window onkeydown={onKey} />

{#if open}
  <button
    class="fixed inset-0 z-40 bg-black/60 backdrop-blur-sm"
    aria-label="Close"
    transition:fade={{ duration: 200 }}
    onclick={() => (open = false)}
  ></button>
  <div
    role="dialog"
    aria-modal="true"
    aria-label="Notification settings"
    class="pb-safe fixed inset-x-0 bottom-0 z-50 mx-auto max-w-lg rounded-t-3xl border border-ink-800 bg-ink-900 px-5 pt-3 shadow-2xl sm:bottom-6 sm:rounded-3xl sm:pb-5"
    transition:fly={{ y: 400, duration: 350, opacity: 1 }}
  >
    <div class="mx-auto mb-4 h-1 w-10 rounded-full bg-ink-700 sm:hidden"></div>
    <div class="flex items-start justify-between">
      <div>
        <h2 class="font-display text-2xl font-bold uppercase">Fight alerts</h2>
        <p class="mt-1 text-sm text-ink-400">
          {followCount
            ? `You're following ${followCount} fight${followCount === 1 ? '' : 's'}.`
            : 'Tap “Notify me” on any fight to follow it.'}
          You get a heads-up when your fight is next, and another the moment it starts.
        </p>
      </div>
      <button class="-mr-2 rounded-full p-2 text-ink-400 hover:bg-white/5 hover:text-white" onclick={() => (open = false)} aria-label="Close">
        <Icon name="x" />
      </button>
    </div>

    <div class="mt-5 space-y-3">
      {#if push.status === 'needs-install'}
        <div class="rounded-2xl bg-white/5 p-4 text-sm ring-1 ring-white/10">
          <p class="font-semibold">Add to your Home Screen first</p>
          <p class="mt-1 text-ink-400">
            On iPhone, notifications only work for installed web apps. Tap
            <Icon name="share" class="inline size-4 align-text-bottom" /> <b>Share</b> then <b>Add to Home Screen</b>, then open the app from your
            home screen.
          </p>
        </div>
      {:else if push.status === 'unsupported'}
        <div class="rounded-2xl bg-white/5 p-4 text-sm text-ink-400 ring-1 ring-white/10">
          This browser doesn't support push notifications. Try Chrome, Edge, Firefox, or Safari 16.4+.
        </div>
      {:else if push.status === 'denied'}
        <div class="rounded-2xl bg-blood-500/10 p-4 text-sm ring-1 ring-blood-500/30">
          <p class="font-semibold text-blood-400">Notifications are blocked</p>
          <p class="mt-1 text-ink-300">Allow notifications for this site in your browser settings, then come back.</p>
        </div>
      {:else if push.subscribed}
        <div class="flex items-center justify-between rounded-2xl bg-emerald-500/10 p-4 ring-1 ring-emerald-500/30">
          <div class="flex items-center gap-3">
            <span class="grid size-9 place-items-center rounded-full bg-emerald-500/20 text-emerald-400"><Icon name="check" /></span>
            <div>
              <p class="font-semibold">Notifications are on</p>
              <p class="text-xs text-ink-400">For this device</p>
            </div>
          </div>
          <button class="text-xs font-semibold text-ink-400 hover:text-white" onclick={disable} disabled={push.busy}>Turn off</button>
        </div>
        <button
          class="flex w-full items-center justify-center gap-2 rounded-2xl bg-white/5 py-3 text-sm font-semibold ring-1 ring-white/10 transition hover:bg-white/10"
          onclick={test}
          disabled={testing}
        >
          <Icon name="zap" class="size-4" /> {testing ? 'Sending…' : 'Send me a test notification'}
        </button>
      {:else}
        <button
          class="flex w-full items-center justify-center gap-2 rounded-2xl bg-blood-500 py-3.5 text-sm font-bold tracking-wide uppercase shadow-lg shadow-blood-500/30 transition hover:bg-blood-400 active:scale-[0.98] disabled:opacity-60"
          onclick={enable}
          disabled={push.busy}
        >
          <Icon name="bell-ring" class="size-4" />
          {push.busy ? 'Turning on…' : 'Turn on notifications'}
        </button>
      {/if}

      <button
        class="flex w-full items-center justify-between rounded-2xl bg-white/5 p-4 text-left ring-1 ring-white/10 transition hover:bg-white/10"
        onclick={() => prefs.toggleResults()}
        role="switch"
        aria-checked={prefs.hideResults}
      >
        <div class="flex items-center gap-3">
          <Icon name={prefs.hideResults ? 'eye-off' : 'eye'} class="size-5 text-ink-400" />
          <div>
            <p class="text-sm font-semibold">Hide results</p>
            <p class="text-xs text-ink-400">No spoilers if you're watching later</p>
          </div>
        </div>
        <span class="relative h-6 w-11 rounded-full transition-colors {prefs.hideResults ? 'bg-blood-500' : 'bg-ink-700'}">
          <span class="absolute top-0.5 left-0.5 size-5 rounded-full bg-white shadow transition-transform {prefs.hideResults ? 'translate-x-5' : ''}"></span>
        </span>
      </button>
    </div>
  </div>
{/if}
