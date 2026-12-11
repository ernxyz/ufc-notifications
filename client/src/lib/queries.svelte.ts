import { createMutation, createQuery, keepPreviousData, useQueryClient } from '@tanstack/svelte-query'
import { ApiError, api, hasDevice } from './api'
import { toasts } from './prefs.svelte'
import { push } from './push.svelte'
import type { Me, UfcEvent } from './types'

const MIN = 60_000

/** Poll fast while fights are happening (or about to), slowly otherwise. */
function pollInterval(ev: UfcEvent | undefined) {
  if (!ev) return 60_000
  if (ev.state === 'in' || ev.liveFightId) return 8_000
  const untilStart = Date.parse(ev.startAt) - Date.now()
  if (untilStart < 60 * MIN && ev.state !== 'post') return 15_000
  return 5 * MIN
}

export const eventKey = (id: string | null) => ['event', id ?? 'current'] as const

export function useEvent(getId: () => string | null) {
  return createQuery(() => {
    const id = getId()
    return {
      queryKey: eventKey(id),
      queryFn: () => (id ? api.event(id) : api.currentEvent()),
      refetchInterval: (q) => pollInterval(q.state.data),
      placeholderData: keepPreviousData,
      retry: (n, e) => !(e instanceof ApiError && (e.status === 404 || e.status === 429)) && n < 3,
    }
  })
}

export function useEvents() {
  return createQuery(() => ({ queryKey: ['events'], queryFn: api.events, staleTime: 10 * MIN }))
}

const EMPTY_ME: Me = { id: '', push: false, follows: [] }

export function useMe() {
  return createQuery(() => ({
    queryKey: ['me'],
    // No device until the user follows something: keeps anonymous visitors free.
    queryFn: async () => {
      if (!hasDevice()) return EMPTY_ME
      const me = await api.me()
      void push.sync(me.push)
      return me
    },
    staleTime: MIN,
  }))
}

/** Follow / unfollow with optimistic updates (the bell flips instantly). */
export function useToggleFollow() {
  const qc = useQueryClient()

  const bump = (fightId: string, delta: number) => {
    for (const [key, ev] of qc.getQueriesData<UfcEvent>({ queryKey: ['event'] })) {
      if (!ev?.fights.some((f) => f.id === fightId)) continue
      qc.setQueryData<UfcEvent>(key, {
        ...ev,
        fights: ev.fights.map((f) => (f.id === fightId ? { ...f, followers: Math.max(0, f.followers + delta) } : f)),
      })
    }
  }

  return createMutation(() => ({
    mutationFn: async ({ fightId, follow }: { fightId: string; follow: boolean }) =>
      follow ? api.follow(fightId) : api.unfollow(fightId),
    onMutate: async ({ fightId, follow }) => {
      await qc.cancelQueries({ queryKey: ['me'] })
      const prev = qc.getQueryData<Me>(['me'])
      const base = prev ?? EMPTY_ME
      qc.setQueryData<Me>(['me'], {
        ...base,
        follows: follow ? [...new Set([...base.follows, fightId])] : base.follows.filter((id) => id !== fightId),
      })
      bump(fightId, follow ? 1 : -1)
      return { prev }
    },
    onError: (e, { fightId, follow }, ctx) => {
      qc.setQueryData(['me'], ctx?.prev)
      bump(fightId, follow ? -1 : 1)
      toasts.show(e instanceof ApiError ? e.message : 'Could not reach the server', 'error')
    },
    onSettled: () => qc.invalidateQueries({ queryKey: ['me'] }),
  }))
}
