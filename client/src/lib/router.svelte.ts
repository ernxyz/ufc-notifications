/** Tiny hash router: `#/` (current event) and `#/event/:id?fight=:fightId`. */

interface Route {
  eventId: string | null
  fightId: string | null
}

function parse(): Route {
  const hash = location.hash.replace(/^#/, '') || '/'
  const [path = '/', qs = ''] = hash.split('?')
  const m = /^\/event\/(\d+)/.exec(path)
  return { eventId: m?.[1] ?? null, fightId: new URLSearchParams(qs).get('fight') }
}

class Router {
  current = $state<Route>(parse())

  constructor() {
    window.addEventListener('hashchange', () => (this.current = parse()))
  }

  go(eventId: string | null, fightId?: string) {
    const hash = eventId ? `#/event/${eventId}${fightId ? `?fight=${fightId}` : ''}` : '#/'
    if (location.hash !== hash) location.hash = hash
  }
}

export const router = new Router()
