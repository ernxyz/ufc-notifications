// Mirrors the server's API shapes (server/src/repo.ts)

export type State = 'pre' | 'in' | 'post'
export type Segment = 'main' | 'prelims' | 'early'

export interface Fighter {
  id: string
  name: string
  shortName: string
  record: string | null
  country: string | null
  flag: string | null
  headshot: string
}

export interface Fight {
  id: string
  eventId: string
  order: number
  segment: Segment
  weightClass: string | null
  rounds: number | null
  startAt: string | null
  state: State
  statusDetail: string | null
  round: number | null
  clock: string | null
  red: Fighter
  blue: Fighter
  winner: 'red' | 'blue' | null
  method: string | null
  liveSince: string | null
  isMainEvent: boolean
  isUpNext: boolean
  followers: number
}

export interface EventSummary {
  id: string
  name: string
  shortName: string | null
  startAt: string
  endAt: string | null
  state: State
  hasCard: boolean
}

export interface UfcEvent extends EventSummary {
  venue: { name: string; city: string | null; country: string | null } | null
  broadcast: string | null
  link: string | null
  syncedAt: string | null
  segments: { key: Segment; label: string; startAt: string | null; fights: number }[]
  liveFightId: string | null
  upNextFightId: string | null
  fights: Fight[]
}

export interface Me {
  id: string
  push: boolean
  follows: string[]
}
