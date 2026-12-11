import type { EventSummary, Me, UfcEvent } from './types'

const BASE = (import.meta.env.VITE_API_URL as string | undefined)?.replace(/\/$/, '') ?? ''
const TOKEN_KEY = 'fna.device'

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public retryAfter?: number,
  ) {
    super(message)
  }
}

async function request<T>(path: string, init: RequestInit & { auth?: boolean } = {}): Promise<T> {
  const headers = new Headers(init.headers)
  if (init.body) headers.set('content-type', 'application/json')
  if (init.auth) headers.set('authorization', `Bearer ${await deviceToken()}`)

  // 'no-cache' = always revalidate with the server's ETag: a cheap 304 when nothing changed,
  // but a live fight shows up on the very next poll instead of after max-age expires.
  const res = await fetch(BASE + path, { cache: 'no-cache', ...init, headers })
  if (!res.ok) {
    const body = await res.json().catch(() => ({}))
    throw new ApiError(
      res.status,
      body.error ?? 'error',
      body.message ?? `Request failed (${res.status})`,
      Number(res.headers.get('retry-after')) || undefined,
    )
  }
  return res.json()
}

/* ---------------------------------------------------------------- device --- */

let pending: Promise<string> | null = null

/** Anonymous device identity, created on first use and kept in localStorage. */
export function deviceToken(): Promise<string> {
  const saved = localStorage.getItem(TOKEN_KEY)
  if (saved) return Promise.resolve(saved)
  pending ??= request<{ token: string }>('/api/devices', { method: 'POST' })
    .then(({ token }) => {
      localStorage.setItem(TOKEN_KEY, token)
      return token
    })
    .finally(() => (pending = null))
  return pending
}

/** Retries once with a fresh device if the server forgot ours (e.g. database reset). */
async function authed<T>(path: string, init: RequestInit = {}): Promise<T> {
  try {
    return await request<T>(path, { ...init, auth: true })
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) {
      localStorage.removeItem(TOKEN_KEY)
      return request<T>(path, { ...init, auth: true })
    }
    throw e
  }
}

export const hasDevice = () => !!localStorage.getItem(TOKEN_KEY)

/* ------------------------------------------------------------------- api --- */

export interface TestPushResult {
  sent: boolean
  error?: 'subscription_expired' | 'push_rejected' | 'push_unreachable' | 'payload_too_large' | 'push_failed'
  status?: number | null
  message?: string
  detail?: string | null
}

export const api = {
  currentEvent: () => request<UfcEvent>('/api/events/current'),
  event: (id: string) => request<UfcEvent>(`/api/events/${encodeURIComponent(id)}`),
  events: () => request<EventSummary[]>('/api/events?when=upcoming&limit=8'),
  publicKey: () => request<{ publicKey: string }>('/api/push/public-key'),

  me: () => authed<Me>('/api/me'),
  follow: (fightId: string) => authed(`/api/me/follows/${fightId}`, { method: 'PUT' }),
  unfollow: (fightId: string) => authed(`/api/me/follows/${fightId}`, { method: 'DELETE' }),
  savePush: (sub: PushSubscriptionJSON) => authed('/api/me/push', { method: 'PUT', body: JSON.stringify(sub) }),
  removePush: () => authed('/api/me/push', { method: 'DELETE' }),
  testPush: () => authed<TestPushResult>('/api/me/test-push', { method: 'POST' }),
}
