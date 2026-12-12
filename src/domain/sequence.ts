import { DateTime } from 'luxon'
import type { Flight } from './types'
import { addDays, effectiveArrivalUtc } from './time'

type SeqFlight = Pick<Flight, 'id' | 'originId' | 'destinationId' | 'departureDateLocal' | 'departureUtc' | 'arrivalUtc' | 'durationMinutes' | 'status'>

export interface SequenceIssue {
  flightId: string // the flight we think is wrong
  otherId: string
  message: string
  suggestedDate: string | null
}

const ms = (iso: string) => new Date(iso).getTime()
const shiftIso = (iso: string | null, days: number) => (iso ? DateTime.fromISO(iso).plus({ days }).toUTC().toISO({ suppressMilliseconds: true }) : null)
const shift = (f: SeqFlight, days: number): SeqFlight => ({
  ...f,
  departureDateLocal: addDays(f.departureDateLocal, days),
  departureUtc: shiftIso(f.departureUtc, days),
  arrivalUtc: shiftIso(f.arrivalUtc, days),
})

function timeline(flights: SeqFlight[]) {
  return flights.filter((f) => f.status !== 'cancelled' && f.departureUtc).sort((a, b) => ms(a.departureUtc!) - ms(b.departureUtc!))
}

/** Overlap = a flight departs before the previous flight (by departure instant) has landed. */
function overlaps(list: SeqFlight[]): [SeqFlight, SeqFlight][] {
  const out: [SeqFlight, SeqFlight][] = []
  for (let i = 1; i < list.length; i++) {
    const arr = effectiveArrivalUtc(list[i - 1])
    if (arr && ms(list[i].departureUtc!) < ms(arr)) out.push([list[i - 1], list[i]])
  }
  return out
}

/** Score a candidate fix: must remove overlaps around `id`; +1 per airport-continuity match with neighbours. */
function scoreFix(all: SeqFlight[], fixed: SeqFlight): number {
  const list = timeline(all.map((f) => (f.id === fixed.id ? fixed : f)))
  if (overlaps(list).some(([a, b]) => a.id === fixed.id || b.id === fixed.id)) return -1
  const i = list.findIndex((f) => f.id === fixed.id)
  let s = 0
  if (i > 0 && list[i - 1].destinationId === fixed.originId) s++
  if (i < list.length - 1 && list[i + 1].originId === fixed.destinationId) s++
  return s
}

export function findSequenceIssues(flights: SeqFlight[]): SequenceIssue[] {
  const list = timeline(flights)
  const issues: SequenceIssue[] = []
  for (const [prev, cur] of overlaps(list)) {
    const candidates: [SeqFlight, number][] = [[cur, 1], [prev, -1], [cur, -1], [prev, 1]]
    let best: { f: SeqFlight; days: number; score: number } | null = null
    for (const [f, days] of candidates) {
      const score = scoreFix(list, shift(f, days))
      if (score > 0 && (!best || score > best.score)) best = { f, days, score }
    }
    const blamed = best?.f ?? cur
    const other = blamed.id === cur.id ? prev : cur
    issues.push({
      flightId: blamed.id,
      otherId: other.id,
      message: `departs before the previous flight lands (overlaps flight on ${other.departureDateLocal})`,
      suggestedDate: best ? addDays(blamed.departureDateLocal, best.days) : null,
    })
  }
  return issues
}
