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

  /** Checks the browser's current subscription and makes sure the server has it. */
  async sync(serverHasPush: boolean) {
    if (this.status !== 'granted') return
    const reg = await navigator.serviceWorker.ready
    const sub = await reg.pushManager.getSubscription()
    this.subscribed = !!sub
    if (sub && !serverHasPush) await api.savePush(sub.toJSON()).catch(() => {})
  }

  /** Asks for permission (must run from a user gesture) and registers the subscription. */
  async enable(): Promise<boolean> {
    if (this.status === 'unsupported' || this.status === 'needs-install' || this.status === 'denied') return false
    this.busy = true
    try {
      const permission = await Notification.requestPermission()
      this.status = permission as Status
      if (permission !== 'granted') return false

      const reg = await navigator.serviceWorker.ready
      let sub = await reg.pushManager.getSubscription()
      if (!sub) {
        const { publicKey } = await api.publicKey()
        sub = await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(publicKey),
        })
      }
      await api.savePush(sub.toJSON())
      this.subscribed = true
      return true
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
