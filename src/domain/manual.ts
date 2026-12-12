import type { Flight, FlightInput } from './types'
import type { RefData } from './refdata'
import { isSameFlight, toFlight } from './importPlan'
import { splitFlightNumber, normalizeFlightNumber } from './flight'

/** Most recent previously logged flight with this number, to prefill route/times/airline. */
export function suggestFromHistory(flights: Flight[], flightNumber: string | null): Flight | null {
  const fn = normalizeFlightNumber(flightNumber)
  if (!fn) return null
  return flights.filter((f) => f.flightNumber === fn).sort((a, b) => b.departureDateLocal.localeCompare(a.departureDateLocal))[0] ?? null
}

/** Airline implied by a flight number's prefix on that date (same resolution rules as import). */
export function airlineFromFlightNumber(ref: RefData, flightNumber: string | null, date: string) {
  const p = splitFlightNumber(normalizeFlightNumber(flightNumber))
  return p ? ref.resolveAirline(p, date).airline : null
}

/** Existing flights the candidate would duplicate (same rules as CSV dedupe). */
export function findDuplicates(input: FlightInput, existing: Flight[], ref: RefData, selfId?: string): Flight[] {
  const { flight } = toFlight(input, ref, 'candidate', null)
  return existing.filter((f) => f.id !== selfId && isSameFlight(f, flight))
}
