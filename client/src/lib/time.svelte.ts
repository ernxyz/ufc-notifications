/** A shared 1s clock so every countdown ticks together without each owning a timer. */
class Clock {
  now = $state(Date.now())
  constructor() {
    setInterval(() => (this.now = Date.now()), 1000)
  }
}
export const clock = new Clock()

export function countdown(target: string | number, now: number) {
  const ms = Math.max(0, (typeof target === 'string' ? Date.parse(target) : target) - now)
  const s = Math.floor(ms / 1000)
  return {
    done: ms === 0,
    days: Math.floor(s / 86400),
    hours: Math.floor((s % 86400) / 3600),
    minutes: Math.floor((s % 3600) / 60),
    seconds: s % 60,
  }
}

const dayFmt = new Intl.DateTimeFormat(undefined, { weekday: 'short', month: 'short', day: 'numeric' })
const timeFmt = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' })
const longFmt = new Intl.DateTimeFormat(undefined, { weekday: 'long', month: 'long', day: 'numeric' })

export const fmtDay = (iso: string) => dayFmt.format(new Date(iso))
export const fmtLongDay = (iso: string) => longFmt.format(new Date(iso))
export const fmtTime = (iso: string) => timeFmt.format(new Date(iso))

export function relative(iso: string, now: number) {
  const diff = Date.parse(iso) - now
  const mins = Math.round(diff / 60000)
  if (Math.abs(mins) < 1) return 'now'
  if (mins > 0 && mins < 60) return `in ${mins} min`
  if (mins < 0 && mins > -60) return `${-mins} min ago`
  const hrs = Math.round(mins / 60)
  if (hrs > 0 && hrs < 24) return `in ${hrs}h`
  return fmtDay(iso)
}

export const pad = (n: number) => String(n).padStart(2, '0')
