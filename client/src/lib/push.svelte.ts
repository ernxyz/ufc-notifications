import { api } from './api'

const ua = typeof navigator !== 'undefined' ? navigator.userAgent : ''
const isIOS = /iPad|iPhone|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)
const isStandalone = () =>
  matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true

function urlBase64ToUint8Array(base64: string) {
  const padding = '='.repeat((4 - (base64.length % 4)) % 4)
  const raw = atob((base64 + padding).replace(/-/g, '+').replace(/_/g, '/'))
  return Uint8Array.from(raw, (c) => c.charCodeAt(0))
}

/** Was this subscription created with the server's current VAPID key? */
function sameKey(sub: PushSubscription, key: Uint8Array) {
  const current = sub.options?.applicationServerKey
  if (!current) return true // browser doesn't expose it: assume fine
  const a = new Uint8Array(current)
  return a.length === key.length && a.every((b, i) => b === key[i])
}

type Status = 'unsupported' | 'needs-install' | 'default' | 'denied' | 'granted'

/** Reactive push-notification state for the whole app. */
class PushState {
  status = $state<Status>('default')
  subscribed = $state(false)
  busy = $state(false)

  /** iOS only supports Web Push for apps added to the home screen. */
  readonly ios = isIOS

  constructor() {
    if (typeof window === 'undefined') return
    const supported = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window
    if (!supported) this.status = isIOS && !isStandalone() ? 'needs-install' : 'unsupported'
    else this.status = Notification.permission as Status
  }

  get canEnable() {
    return this.status === 'default' || this.status === 'granted'
  }

  /**
   * Makes sure this browser has a subscription made with the server's *current* key, and that
   * the server has it. A subscription left over from older keys (e.g. before the database moved)
   * is replaced: the push service would reject every message sent to it.
   */
  async #ensureSubscription(opts: { forceSave: boolean; forceNew?: boolean }) {
    const reg = await navigator.serviceWorker.ready
    const key = urlBase64ToUint8Array((await api.publicKey()).publicKey)
    let sub = await reg.pushManager.getSubscription()
    let changed = false
    if (sub && (opts.forceNew || !sameKey(sub, key))) {
      await sub.unsubscribe().catch(() => {})
      sub = null
    }
    if (!sub) {
      sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key })
      changed = true
    }
    if (changed || opts.forceSave) await api.savePush(sub.toJSON())
    this.subscribed = true
  }

  /** On app start: repair the subscription silently if permission was already granted. */
  async sync(serverHasPush: boolean) {
    if (this.status !== 'granted') return
    try {
      await this.#ensureSubscription({ forceSave: !serverHasPush })
    } catch (e) {
      console.warn('push sync failed', e)
      this.subscribed = false
    }
  }

  /** Asks for permission (must run from a user gesture) and registers the subscription. */
  async enable(): Promise<boolean> {
    if (this.status === 'unsupported' || this.status === 'needs-install' || this.status === 'denied') return false
    this.busy = true
    try {
      const permission = await Notification.requestPermission()
      this.status = permission as Status
      if (permission !== 'granted') return false
      await this.#ensureSubscription({ forceSave: true })
      return true
    } finally {
      this.busy = false
    }
  }

  /** Throw away this browser's subscription and make a brand new one. */
  async resubscribe() {
    this.busy = true
    try {
      await this.#ensureSubscription({ forceSave: true, forceNew: true })
    } finally {
      this.busy = false
    }
  }

  async disable() {
    this.busy = true
    try {
      const reg = await navigator.serviceWorker.ready
      const sub = await reg.pushManager.getSubscription()
      await sub?.unsubscribe()
      await api.removePush()
      this.subscribed = false
    } finally {
      this.busy = false
    }
  }
}

export const push = new PushState()

export function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch((e) => console.warn('SW registration failed', e))
  })
}
